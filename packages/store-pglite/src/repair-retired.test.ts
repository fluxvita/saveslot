// What 0.6.0 left in the tables of a retired schema version when it carried out a deletion a later
// release had confirmed (03-data-model/03-deletion.md «The version table when a deletion is
// executed»), removed when the tenant is opened (02-architecture §4 `openTenant`). The samples are
// the log and the table rows of twelve stores (packages/test-backend/fixtures/retired-leftover):
// a state table, an event table and a timeless one, two writes, an optional field added, one of the
// writes deleted, with and without a write after the field. And the empty cell of an added field
// 0.6.0 opened when it cancelled a deletion: thirty stores more, one write, its deletion confirmed,
// the field added, the deletion cancelled, then what the name says. Fictional data.

import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import {
  applyEvents,
  readEvents,
  reconcileLog,
  repairLeftovers,
  repairRetired,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { insertRows } from "./testing/copy-log.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: rows read as JSON
type Any = any;
const T = 120_000;
interface Sample {
  readonly name: string;
  /** What the deleted write said, in each of its values. */
  readonly text: string;
  readonly tables: Readonly<Record<string, readonly Record<string, unknown>[]>>;
}
const FIXTURES = new URL("../../test-backend/fixtures/retired-leftover/", import.meta.url);
const samplesOf = (file: string) =>
  (JSON.parse(gunzipSync(readFileSync(new URL(file, FIXTURES))).toString("utf8")) as Sample[]).map(
    (x) => [x.name, x] as const,
  );
const samples = samplesOf("0.6.0.json.gz");
const cancelled = samplesOf("0.6.0-cancelled.json.gz");

let s: ReusableStore;
let scratch: ReusableStore;
beforeAll(async () => {
  s = await openReusable("saveslot-retired-");
  scratch = await openReusable("saveslot-retired-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);

const rowsOf = async (sql: string, p: readonly unknown[] = []): Promise<Any[]> => [
  ...(await s.store.read((tx) => tx.query(sql, p as never))).rows,
];
/** A row's hashes as bytes again: the samples have them as PostgreSQL's JSON writes them. */
const bytes = (r: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(r).map(([k, v]) => [
      k,
      typeof v === "string" && /^\\x([0-9a-f]{2})*$/.test(v) ? Buffer.from(v.slice(2), "hex") : v,
    ]),
  );
/** Every row of the slot's tables, by table. */
async function tables(): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const { t } of await rowsOf(
    "SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 't\\_t%' ORDER BY 1",
  ))
    out[t] = (await rowsOf(`SELECT to_jsonb(x) AS r FROM "${t}" x`))
      .map((x) => JSON.stringify(x.r))
      .sort();
  return out;
}
/** The store as 0.6.0 left it; gives the tables a replay of its log makes. */
async function load(x: Sample) {
  await s.reset();
  const { log_events: events = [], log_content: content = [], ...left } = x.tables;
  const end = Number(events.at(-1)?.["seq"]);
  await s.store.write(async (tx) => {
    await insertRows(tx, "log_events", events.map(bytes));
    await insertRows(tx, "log_content", content.map(bytes));
    await applyEvents(tx, await readEvents(tx, 1 as never, end as never));
  });
  const replayed = await tables();
  await s.store.write(async (tx) => {
    for (const [t, rows] of Object.entries(left)) {
      await tx.query(`DELETE FROM "${t}"`);
      await insertRows(tx, t, rows);
    }
    await tx.query("INSERT INTO residue_progress (id, tombstone_seq) VALUES (1, $1)", [end]);
  });
  return { replayed, end };
}
const holding = async (text: string) =>
  Object.entries(await tables()).flatMap(([t, rows]) =>
    rows.some((r) => r.includes(text)) ? [t] : [],
  );
const mismatched = async () => {
  await scratch.reset();
  const r = await reconcileLog({ live: s.store, scratch: scratch.store });
  return [...new Set(r.mismatches.map((x) => x.table))].sort();
};
const progress = async () =>
  Number((await rowsOf("SELECT tombstone_seq AS n FROM residue_progress"))[0].n);

it("twelve stores, and thirty", () => expect([samples.length, cancelled.length]).toEqual([12, 30]));

describe.each(cancelled)("a deletion cancelled over an added field, %s", (_, x) => {
  it(
    "the empty cell goes, or starts at the next write, as in a replay",
    async () => {
      const { replayed, end } = await load(x);
      expect(await mismatched()).not.toEqual([]);
      const { repaired, failed } = await repairLeftovers(s.store);
      expect({ repaired: repaired.length, failed }).toEqual({ repaired: 1, failed: [] });
      expect(await tables()).toEqual(replayed);
      expect(await mismatched()).toEqual([]);
      expect(Number((await rowsOf("SELECT max(seq) AS n FROM log_events"))[0].n)).toBe(end);
      expect(await repairLeftovers(s.store)).toEqual({ repaired: [], failed: [] });
      // Nothing to look for in what a replay makes.
      await load({
        ...x,
        tables: {
          log_events: x.tables["log_events"] ?? [],
          log_content: x.tables["log_content"] ?? [],
        },
      });
      expect(await repairLeftovers(s.store)).toEqual({ repaired: [], failed: [] });
    },
    T,
  );
});

describe.each(samples)("%s", (_, x) => {
  it(
    "the deleted value goes, and the tables are a replay's",
    async () => {
      const { replayed, end } = await load(x);
      const seq = Number(
        (await rowsOf("SELECT seq FROM log_events WHERE type = 'deletion.executed'"))[0].seq,
      );
      expect(await holding(x.text)).toEqual(["t_t1_v1", "t_t1_v1__ver"]);
      expect(await mismatched()).toEqual(["t_t1_v1", "t_t1_v1__ver"]);
      const { repaired, failed } = await repairRetired(s.store);
      expect({ repaired: repaired.length, failed }).toEqual({ repaired: 1, failed: [] });
      expect(await holding(x.text)).toEqual([]);
      expect(await tables()).toEqual(replayed);
      expect(await mismatched()).toEqual([]);
      // No event; the clean-up of residue has the deletion to do again.
      expect(Number((await rowsOf("SELECT max(seq) AS n FROM log_events"))[0].n)).toBe(end);
      expect(await progress()).toBeLessThan(seq);
      // Nothing to do the next time, nor in a store without it.
      expect(await repairRetired(s.store)).toEqual({ repaired: [], failed: [] });
    },
    T,
  );
});

it(
  "two openings at once; and one that cannot remove it says which row",
  async () => {
    const [, x] = samples[0] as (typeof samples)[number];
    await load(x);
    const both = await Promise.all([repairRetired(s.store), repairRetired(s.store)]);
    expect(both.map((r) => r.repaired.length).sort()).toEqual([0, 1]);
    expect(both.flatMap((r) => r.failed)).toEqual([]);

    await load(x);
    const [{ id }] = await rowsOf("SELECT row_id AS id FROM erased_stretches");
    const store = {
      read: (fn: Any) => s.store.read(fn),
      write: async () => {
        throw new Error("no write");
      },
    } as never;
    expect(await repairRetired(store)).toEqual({
      repaired: [],
      failed: [{ id, error: expect.any(Error) }],
    });
    expect(await holding(x.text)).toEqual(["t_t1_v1", "t_t1_v1__ver"]);
  },
  T,
);
