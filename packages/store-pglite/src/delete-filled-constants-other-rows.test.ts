// Deleting by source where one schema switch filled a constant `backfill` into several rows, of one
// table or of two (09-event-format.md §3.5): what a block names of the constant, the switch, the
// field and which of the row's, is the same on each of them. The rows the deletion takes nothing
// from stay as they were: none of their blocks is listed, they can be written, decided on and
// deleted from, and the log replays and imports to the same. In logs of this version and of release
// 0.7.0-rc.0 (packages/test-backend/fixtures/filled-rows/). Fictional values.

import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import {
  appendImportEvent,
  importIntoStaging,
  pending,
  query,
  resolve,
} from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import {
  type Any,
  clockFrom,
  ctx,
  drop,
  end,
  finish,
  goOnFromVersion,
  HOW,
  now,
  preview,
  rows,
  s,
  same,
  T,
  TENANT,
  USER,
  useFilledConstants,
} from "./testing/filled-constants.fixture.ts";
import {
  type FilledRow,
  filledRows,
  premisedRows,
  sayOf,
  WHERE,
} from "./testing/filled-rows.fixture.ts";

useFilledConstants();

const DIR = new URL("../../test-backend/fixtures/filled-rows/v0.7.0-rc.0/", import.meta.url);
type Where = (typeof WHERE)[number] | "premised rows";
const loaded = async (where: Where): Promise<[FilledRow, FilledRow]> => {
  const file = gunzipSync(readFileSync(new URL(`${where.replace(" ", "-")}.ndjson.gz`, DIR)));
  await s.reset();
  const staged = await importIntoStaging({
    staging: s.store,
    body: bodyOf(file.toString("utf8").trimEnd().split("\n")),
  });
  clockFrom("2026-11-20T09:00:00.000Z");
  await appendImportEvent(s.store, {
    user: USER as never,
    tenant: TENANT as never,
    manifest: staged.manifest,
    placeholders: staged.placeholders,
    now: now() as never,
  });
  await goOnFromVersion();
  return JSON.parse(readFileSync(new URL("rows.json", DIR), "utf8"))[where];
};

/** The kinds of the row's blocks that name a constant and are there. */
const naming = async (row: FilledRow): Promise<string[]> =>
  [
    ...new Set(
      (
        await rows<{ path: string }>(
          `SELECT d.path FROM block_deps d
           JOIN log_events w ON w.seq = d.dep_event AND w.type = 'schema.switched'
           JOIN log_content c ON c.seq = d.seq AND c.path = d.path AND c.body IS NOT NULL
           JOIN log_events e ON e.seq = d.seq
           LEFT JOIN log_content t ON t.seq = e.seq AND t.path = 'target' AND e.type LIKE 'item.%'
           LEFT JOIN pending_items i ON i.id = t.body::jsonb ->> 'item'
         WHERE COALESCE(e.target_row, i.target_row) = $1`,
          [row.entity],
        )
      ).map((x) => x.path.split("/")[0] as string),
    ),
  ].sort();
const open = (row: FilledRow) =>
  rows<{ id: string }>(
    "SELECT id FROM pending_items WHERE target_row = $1 AND state = 'open' ORDER BY id",
    [row.entity],
  );
/** What is read of the row: its stretches, and its open items whole. */
const read = async (row: FilledRow) => {
  const spans: Any = await query(s.store, ctx(), {
    table: row.table,
    entity: row.entity,
    valid_during: ["2026-01-01", null],
  } as never);
  const items: Any[] = [];
  for (const { id } of await open(row)) items.push(await pending(s.store, ctx(), { id } as never));
  return { rows: spans.rows, items };
};

describe.each([
  ["this version", filledRows, ["ack", "current", "impact"]],
  ["0.7.0-rc.0", loaded, ["ack", "current", "impact", "proposed", "scope_valid", "span"]],
] as const)("a log of %s", (_, made, kinds) => {
  describe.each(WHERE)("%s", (where) => {
    // The two alike, so that neither the order of the rows nor that of the tables decides.
    describe.each([
      ["the first", 0, "one", ["2026-03-02", "2026-04-03"]],
      ["the second", 1, "two", ["2026-06-04", "2026-07-05"]],
    ] as const)("what %s was filled for deleted", (_which, at, name, days) => {
      it.each(HOW)(
        "the other row stays as it was, the deletion %s",
        async (how) => {
          const both = await made(where);
          const other = both[1 - at] as FilledRow;
          for (const row of both)
            expect(await naming(row)).toEqual(expect.arrayContaining([...kinds]));
          const [before, named] = [await read(other), await naming(other)];
          expect(before.items).toHaveLength(2);

          // `drop` holds the list to the rows the deletion takes something from.
          const d = await drop(`${name}gap`);
          expect(d.fills).toBe(1);
          expect(await read(other)).toEqual(before);
          await finish(how, d.id, [`${name}gap`, ...days]);
          expect(await read(other)).toEqual(before);
          expect(await naming(other)).toEqual(named);

          for (const { id } of await open(other)) {
            const { item_ver }: Any = await pending(s.store, ctx(), { id } as never);
            await resolve(s.store, ctx(), {
              id,
              item_ver,
              decision:
                before.items.find((x) => x.id === id).type === "conflict"
                  ? "keep_effective"
                  : "reject",
            } as never);
          }
          await sayOf(other, "we said later", { valid_from: "2026-11-01", set: { owner: "hal" } });
          await same();
          const own = await drop(`${name === "one" ? "two" : "one"}gap`);
          await same();
          await end("executed", own.id);
          await same();
        },
        T,
      );
    });
  });
});

// A premise's days are in the head of the operation that declares it, which the list is not held to
// above: no deletion of this version clears one, it is refused instead (07-scope-v1 «7. Deletion»).
// Releases before 0.7.0 named the constant there, and what another row was filled for is no reason
// to refuse.
describe.each([
  ["this version", premisedRows, false],
  ["0.7.0-rc.0", () => loaded("premised rows"), true],
] as const)(
  "a premise's days ending where a filled stretch does, in a log of %s",
  (_, made, named) => {
    const days = async () => {
      const [x] = await rows(
        `SELECT c.body, EXISTS (SELECT 1 FROM block_deps d JOIN log_events w ON w.seq = d.dep_event
         WHERE d.seq = c.seq AND d.path = c.path AND w.type = 'schema.switched') AS named
       FROM log_content c WHERE c.path = 'ops/0/premise_valid/0'`,
      );
      return { during: JSON.parse(x.body).during, named: x.named };
    };
    const as = { during: { from: "2026-03-25", to: "2026-04-03" }, named };

    it.each(HOW)(
      "what another row was filled for is deleted, the premise as it was, the deletion %s",
      async (how) => {
        await made();
        expect(await days()).toEqual(as);
        const d = await drop("twogap");
        expect(d.fills).toBe(1);
        expect(await days()).toEqual(as);
        await finish(how, d.id, ["twogap", "2026-06-04", "2026-07-05"]);
        expect(await days()).toEqual(as);
      },
      T,
    );

    it.each(HOW)(
      "what its own row was filled for is deleted, none of its days left once carried out, the deletion %s",
      async (how) => {
        await made();
        const d = await drop("onegap");
        await finish(how, d.id, ["onegap", "2026-03-02", "2026-04-03"]);
        if (how === "cancelled") expect(await days()).toEqual(as);
      },
      T,
    );
  },
);
