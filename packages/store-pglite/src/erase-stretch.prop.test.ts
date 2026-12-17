// The stretch step as SQL (`eraseStretchIn`) against its pure form (`eraseStretch`), on the same
// generated cells (03-deletion «The version table when a deletion is executed», "applying it"): of one row, on a version table
// of its own built in a transaction rolled back, with business intervals as a state table has them
// and without. Each field and business start holds a run of record intervals that do not overlap,
// the last one open or closed; o < c anywhere around them.

import { eraseStretch, eraseStretchIn } from "@fluxvita/saveslot-kernel/testing";
import { propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

vi.setConfig({ testTimeout: 600_000 });

const RUNS = propRuns(100);
const SEED =
  process.env["PROP_SEED"] !== undefined
    ? Number(process.env["PROP_SEED"])
    : process.env["PROP_COVERAGE"] === undefined
      ? 20261205
      : undefined;

const TABLE = "t_t9_v1__ver";
const STARTS = ["2026-10-01", "2026-11-01"];
const INTENTS = ["insert", "correct", "deletion", "schema_switch"];

interface Cell {
  readonly field: string;
  readonly validFrom: string | null;
  readonly recFrom: number;
  readonly recTo: number | null;
  readonly intent: string;
}
/** What a cell carries besides (the pure rule does not look at it): its business end and value. */
interface Payload {
  readonly validTo: string | null;
  readonly value: string;
}

/** One place's run: increasing bounds, the last open or not. */
const run = fc
  .tuple(
    fc.uniqueArray(fc.integer({ min: 1, max: 30 }), { minLength: 1, maxLength: 5 }),
    fc.boolean(),
    fc.array(fc.constantFrom(...INTENTS), { minLength: 5, maxLength: 5 }),
    fc.array(fc.boolean(), { minLength: 5, maxLength: 5 }),
  )
  .map(([bounds, open, intents, ends]) => {
    const b = [...bounds].sort((x, y) => x - y);
    const cells: { recFrom: number; recTo: number | null; intent: string; ended: boolean }[] = [];
    for (let i = 0; i < b.length; i++) {
      const to = i + 1 < b.length ? (b[i + 1] as number) : open ? null : undefined;
      if (to === undefined) break;
      cells.push({
        recFrom: b[i] as number,
        recTo: to,
        intent: intents[i] as string,
        ended: ends[i] as boolean,
      });
    }
    return cells;
  });

const sample = fc.record({
  state: fc.boolean(),
  places: fc.array(fc.tuple(fc.constantFrom("f1", "f2", "existence"), fc.nat(1), run), {
    minLength: 1,
    maxLength: 4,
  }),
  o: fc.integer({ min: 0, max: 31 }),
  len: fc.integer({ min: 1, max: 31 }),
});

const key = (x: Cell) => `${x.field}|${x.validFrom}|${x.recFrom}|${x.recTo}|${x.intent}`;

let s: ReusableStore;
beforeAll(async () => {
  s = await openReusable("saveslot-erase-stretch-");
}, 120_000);
afterAll(async () => {
  await s?.close();
});

/** The cells after `eraseStretchIn`, read back. */
async function bySql(cells: readonly (Cell & Payload)[], state: boolean, o: number, c: number) {
  let got: string[] = [];
  const done = new Error("rolled back");
  await s.store
    .write(async (tx) => {
      await tx.query(
        `CREATE TABLE "${TABLE}" (row_id TEXT NOT NULL, field_id TEXT NOT NULL,
         ${state ? "valid_from DATE NOT NULL, valid_to DATE," : ""}
         rec_from BIGINT NOT NULL, rec_to BIGINT, intent TEXT NOT NULL, src_event BIGINT, v TEXT,
         PRIMARY KEY (row_id, field_id, ${state ? "valid_from, " : ""}rec_from))`,
      );
      for (const x of cells) {
        await tx.query(
          state
            ? `INSERT INTO "${TABLE}" (row_id, field_id, valid_from, valid_to, rec_from, rec_to, intent, src_event, v)
               VALUES ('r_x', $1, $2, $3, $4, $5, $6, $4, $7)`
            : `INSERT INTO "${TABLE}" (row_id, field_id, rec_from, rec_to, intent, src_event, v)
               VALUES ('r_x', $1, $2, $3, $4, $2, $5)`,
          state
            ? [x.field, x.validFrom, x.validTo, x.recFrom, x.recTo, x.intent, x.value]
            : [x.field, x.recFrom, x.recTo, x.intent, x.value],
        );
      }
      // A cell of another row: left alone.
      await tx.query(
        state
          ? `INSERT INTO "${TABLE}" (row_id, field_id, valid_from, rec_from, rec_to, intent)
             VALUES ('r_other', 'f1', '2026-10-01', 1, NULL, 'insert')`
          : `INSERT INTO "${TABLE}" (row_id, field_id, rec_from, rec_to, intent)
             VALUES ('r_other', 'f1', 1, NULL, 'insert')`,
      );
      await eraseStretchIn(tx as never, TABLE, "r_x", o as never, c as never);
      const r = await tx.query<{
        field_id: string;
        valid_from: string | null;
        rec_from: unknown;
        rec_to: unknown;
        intent: string;
        src_event: unknown;
        row_id: string;
        valid_to: string | null;
        v: string | null;
      }>(
        `SELECT row_id, field_id, ${state ? "valid_from::text" : "NULL"} AS valid_from,
         ${state ? "valid_to::text" : "NULL"} AS valid_to, rec_from, rec_to, intent, src_event, v
         FROM "${TABLE}"`,
      );
      // The cell each one comes from (a copy at c keeps its source's `src_event`): what it carries.
      const from = new Map(cells.map((x) => [`${x.field}|${x.validFrom}|${x.recFrom}`, x]));
      const other = r.rows.filter((x) => x.row_id === "r_other");
      expect(other.map((x) => [Number(x.rec_from), x.rec_to])).toEqual([[1, null]]);
      got = r.rows
        .filter((x) => x.row_id === "r_x")
        .map((x) => {
          // The other columns go with a cell carried over c: the copy keeps its source's business
          // end and value as well as its source.
          expect(x.src_event === null).toBe(false);
          const src = from.get(`${x.field_id}|${x.valid_from}|${Number(x.src_event)}`);
          expect([x.valid_to, x.v]).toEqual([src?.validTo ?? null, src?.value]);
          return key({
            field: x.field_id,
            validFrom: x.valid_from,
            recFrom: Number(x.rec_from),
            recTo: x.rec_to === null ? null : Number(x.rec_to),
            intent: x.intent,
          });
        })
        .sort();
      throw done;
    })
    .catch((e: unknown) => {
      if (e !== done) throw e;
    });
  return got;
}

const seen = { across: 0, within: 0, carried: 0 };

describe("eraseStretchIn against eraseStretch", () => {
  it("gives the cells the pure rule gives, on generated cells of one row", async () => {
    await fc.assert(
      fc.asyncProperty(sample, async ({ state, places, o, len }) => {
        const c = o + len;
        const cells: (Cell & Payload)[] = [];
        const at = new Set<string>();
        for (const [field, start, cellsOf] of places) {
          const validFrom = state ? (STARTS[start] as string) : null;
          if (at.has(`${field}|${validFrom}`)) continue;
          at.add(`${field}|${validFrom}`);
          for (const { ended, ...x } of cellsOf) {
            cells.push({
              field,
              validFrom,
              ...x,
              validTo: state && ended ? "2026-12-15" : null,
              value: `v${x.recFrom}-${field}`,
            });
          }
        }
        const want = eraseStretch(cells as never, o as never, c as never)
          .cells.map((x) => key(x as unknown as Cell))
          .sort();
        expect(await bySql(cells, state, o, c)).toEqual(want);
        for (const x of cells) {
          if (x.recFrom < o && (x.recTo === null || x.recTo > o)) seen.across++;
          if (x.recFrom >= o && x.recFrom < c) seen.within++;
          if (x.recFrom < c && (x.recTo === null || x.recTo > c) && x.recFrom >= o) seen.carried++;
        }
      }),
      {
        numRuns: RUNS,
        ...(SEED !== undefined ? { seed: SEED } : {}),
        ...(process.env["PROP_PATH"] ? { path: process.env["PROP_PATH"], endOnFailure: true } : {}),
      },
    );
    // Every case of the rule is met: across o, born within, carried over c.
    expect(seen.across).toBeGreaterThan(0);
    expect(seen.within).toBeGreaterThan(0);
    expect(seen.carried).toBeGreaterThan(0);
  });
});
