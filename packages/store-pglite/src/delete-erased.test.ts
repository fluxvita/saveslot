// The version table when a deletion is carried out (03-deletion «The version table when a deletion is executed»; the decision
// record version-table-after-erasure.md, its counterexamples one to four): each row the deletion
// touches loses its cells over [o, c) on its version tables, the stretch recorded in
// `erased_stretches`; a replay from an empty storage gives the same tables (K12), whatever the order
// in which deletions confirmed earlier are carried out. Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  previewDeletion,
  query,
  type ReadTx,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { versionOps } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;

const LUNCH = {
  name: "lunches",
  kind: "base",
  description: "one row per lunch",
  time: { type: "none" },
  fields: [
    { name: "amount", type: "text", required: true, description: "what it cost" },
    { name: "place", type: "text", description: "where" },
  ],
};
const MEALS = {
  name: "meals",
  kind: "base",
  description: "one row per meal",
  time: { type: "event", field: "date" },
  fields: [
    { name: "date", type: "date", required: true, description: "the day" },
    { name: "kcal", type: "integer", required: true, description: "energy" },
  ],
};
const BUDGET = {
  name: "budget",
  kind: "base",
  description: "the monthly budget over time",
  time: { type: "state", granularity: "date" },
  fields: [{ name: "amount", type: "text", required: true, description: "how much" }],
};

let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
const now = () => `2026-11-10T08:${String(++minute % 60).padStart(2, "0")}:00.000Z`;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const w = (ops: unknown[], evidence: string): Promise<Any> =>
  write(s.store, ctx(), { sv: 1, evidence: [{ kind: "user_message", text: evidence }], ops });
const rows = async (q: string, params: unknown[] = []) =>
  (await s.store.read((tx: ReadTx) => tx.query(q, params as never))).rows as Record<
    string,
    unknown
  >[];
const sourceId = async (text: string) =>
  (
    await rows(
      `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%${JSON.stringify(text)}%`],
    )
  )[0]?.["source_id"] as string;
const replaysTheSame = async () => {
  await scratch.reset();
  const r = await reconcileLog({ live: s.store, scratch: scratch.store });
  expect(r.mismatches).toEqual([]);
};
let handles = 0;
/** Previews and confirms the deletion of the sources said as `texts`; its receipt. */
const deleteSaid = async (...texts: string[]): Promise<Any> => {
  const sources = await Promise.all(texts.map(sourceId));
  const { binding } = await previewDeletion(s.store, { sources });
  return confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${++handles}` });
};
const execute = (id: string) =>
  executeDeletion(s.store, anchor, { tenant: TENANT as never, id, now: now() });
const positionsOf = async (seq: number) =>
  JSON.parse(
    ((await rows("SELECT body FROM log_content WHERE seq = $1 AND path = 'positions'", [seq]))[0]?.[
      "body"
    ] as string) ?? "[]",
  ) as { seq: number; path: string }[];

/** The version tables, by name. */
const versionTables = async () =>
  (
    await rows(
      `SELECT tablename AS t FROM pg_tables
       WHERE schemaname = current_schema() AND tablename LIKE 't\\_%\\_\\_ver' ORDER BY 1`,
    )
  ).map((x) => x["t"] as string);
/** A row's cells on every version table, each as JSON (values and record times as stored). */
const cellsOf = async (row: string) => {
  const out: Any[] = [];
  for (const t of await versionTables()) {
    const r = await rows(
      `SELECT to_jsonb(v)::text AS j FROM "${t}" v WHERE row_id = $1 ORDER BY field_id, rec_from`,
      [row],
    );
    out.push(...r.map((x) => JSON.parse(x["j"] as string)));
  }
  return out;
};
const stretches = async () =>
  (
    await rows(
      "SELECT table_id, row_id, rec_from::int AS o, rec_to::int AS c FROM erased_stretches ORDER BY 1, 2, 4",
    )
  ).map((x) => ({ row: x["row_id"], o: x["o"], c: x["c"] }));
/** No cell of the row lives in any part of [o, c): each ends by o or starts at c or later. */
const noCellWithin = (cells: Any[], o: number, c: number) => {
  for (const x of cells) {
    expect([x, Number(x.rec_to) <= o || Number(x.rec_from) >= c]).toEqual([x, true]);
  }
};
/** What the tables a replay compares give, for the same log carried out in another order. */
const dump = async () => {
  const out: Record<string, string[]> = {};
  for (const t of await versionTables()) {
    out[t] = (await rows(`SELECT to_jsonb(v)::text AS j FROM "${t}" v ORDER BY 1`)).map(
      (x) => x["j"] as string,
    );
  }
  out["erased_stretches"] = (
    await rows("SELECT to_jsonb(e)::text AS j FROM erased_stretches e ORDER BY 1")
  ).map((x) => x["j"] as string);
  // Timeless tables' `last_ver`, by row.
  const timeless = (
    await rows(
      `SELECT table_name AS t FROM information_schema.columns
       WHERE table_schema = current_schema() AND column_name = 'last_ver'
         AND table_name LIKE 't\\_%' ORDER BY 1`,
    )
  ).map((x) => x["t"] as string);
  for (const t of timeless) {
    out[`${t}.last_ver`] = (
      await rows(`SELECT jsonb_build_array(row_id, last_ver)::text AS j FROM "${t}" ORDER BY 1`)
    ).map((x) => x["j"] as string);
  }
  // Each keyed entity's `last_ver` in the entity key index, as the same definition gives it.
  out["entity_keys.last_ver"] = (
    await rows(
      "SELECT jsonb_build_array(entity_id, last_ver)::text AS j FROM entity_keys ORDER BY 1",
    )
  ).map((x) => x["j"] as string);
  return out;
};

/** `x` with row IDs, drawn anew on each play, named by their first appearance in the log. */
const byPlace = async (x: unknown): Promise<unknown> => {
  const ids = (
    await rows(
      "SELECT target_row FROM log_events WHERE target_row IS NOT NULL GROUP BY 1 ORDER BY min(seq)",
    )
  ).map((r) => r["target_row"] as string);
  return JSON.parse(ids.reduce((t, id, i) => t.replaceAll(id, `row${i}`), JSON.stringify(x)));
};

const fresh = async () => {
  await s.reset();
  minute = 0;
  handles = 0;
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  dir = mkdtempSync(join(tmpdir(), "saveslot-delete-erased-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [LUNCH, MEALS, BUDGET] },
  });
};

beforeAll(async () => {
  s = await openReusable("saveslot-delete-erased-");
  scratch = await openReusable("saveslot-delete-erased-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(fresh, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("the version table when a deletion is carried out (version-table-after-erasure.md, counterexamples)", () => {
  it(
    "one (K12, an event table): the corrected value's stretch [o, c) has no cell on either side, the row's ver is c",
    async () => {
      const first = await w(
        [{ intent: "insert", table: "meals", set: { date: "2026-11-01", kcal: 9 } }],
        "a meal of 9",
      );
      const row = first.ops[0].target.row as string;
      const second = await w(
        [{ intent: "correct", table: "meals", row, set: { kcal: 7777 } }],
        "no, that meal was 7777",
      );
      const d = await deleteSaid("no, that meal was 7777");
      await execute(d.deletion.id);
      expect(await stretches()).toEqual([{ row, o: second.seq, c: d.seq }]);
      const cells = await cellsOf(row);
      noCellWithin(cells, second.seq, d.seq);
      // The deleted value in no column of any cell, nested values included: compared whole, not as
      // a substring of the cells' JSON, which their IDs and checksums can hold by chance.
      const leaves = (x: unknown): unknown[] =>
        x !== null && typeof x === "object" ? Object.values(x).flatMap(leaves) : [x];
      expect(cells.flatMap(leaves).filter((v) => v === 7777 || v === "7777")).toEqual([]);
      // Before o, as it was; from c, what the confirmation left, intent `deletion` where a cell
      // was carried over c.
      expect(cells.some((x) => Number(x.rec_from) === first.seq && x.rec_to === second.seq)).toBe(
        true,
      );
      const read = (await query(s.store, ctx(), { table: "meals" })).rows as Any[];
      expect(read.map((x) => [x.values.kcal, x.ver])).toEqual([["9", `v${d.seq}.0`]]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "two (nothing missed, a state table): the cells the deleted write cut are gone with their dates",
    async () => {
      const first = await w(
        [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
        "budget is 5000 from october",
      );
      const entity = first.ops[0].target.entity as string;
      const second = await w(
        [
          {
            intent: "update",
            table: "budget",
            entity,
            valid_from: "2026-11-10",
            valid_to: "2026-11-20",
            set: { amount: "4000" },
          },
        ],
        "4000 for ten days",
      );
      const d = await deleteSaid("4000 for ten days");
      await execute(d.deletion.id);
      expect(await stretches()).toEqual([{ row: entity, o: second.seq, c: d.seq }]);
      const cells = await cellsOf(entity);
      expect(cells).not.toEqual([]);
      noCellWithin(cells, second.seq, d.seq);
      // The deleted stretch's ends and value in no column of any cell, compared whole: as a
      // substring of the cells' JSON, their IDs and checksums can hold them by chance.
      const leaves = (x: unknown): unknown[] =>
        x !== null && typeof x === "object" ? Object.values(x).flatMap(leaves) : [x];
      expect(
        cells
          .flatMap(leaves)
          .filter((v) => v === "2026-11-10" || v === "2026-11-20" || v === "4000" || v === 4000),
      ).toEqual([]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "three (a cleared restatement): the next deletion lists the first one's restatement; both stretches go on either side",
    async () => {
      // #1 45; #2 35; #3 45 again, having seen #2. D1 deletes #2's words, restating #3; D2 deletes
      // #3's words and lists D1's restatement of it; both confirmed, then carried out in either
      // order. (The record's order, D2 confirmed after D1 is carried out, is refused at D2's
      // preview in this version: a deletion on a row a deletion carried out touched.)
      const play = async (order: "12" | "21") => {
        await fresh();
        const first = await w(
          [{ intent: "insert", table: "lunches", set: { amount: "45" } }],
          "lunch was 45",
        );
        const row = first.ops[0].target.row as string;
        const second = await w(
          [{ intent: "correct", table: "lunches", row, set: { amount: "35" } }],
          "no, lunch was 35",
        );
        const third = await w(
          [
            {
              intent: "correct",
              table: "lunches",
              row,
              ver: second.ops[0].ver,
              set: { amount: "45" },
            },
          ],
          "back to 45",
        );
        const d1 = await deleteSaid("no, lunch was 35");
        const d2 = await deleteSaid("back to 45");
        expect(
          (await positionsOf(d2.seq)).filter(
            (p) => p.seq === d1.seq && p.path.startsWith("restated/"),
          ),
        ).not.toEqual([]);
        for (const d of order === "12" ? [d1, d2] : [d2, d1]) await execute(d.deletion.id);
        expect(await stretches()).toEqual([
          { row, o: second.seq, c: d1.seq },
          { row, o: third.seq, c: d2.seq },
        ]);
        const cells = await cellsOf(row);
        noCellWithin(cells, second.seq, d1.seq);
        noCellWithin(cells, third.seq, d2.seq);
        await replaysTheSame();
        return byPlace({ tables: await dump(), stretches: await stretches() });
      };
      const a = await play("12");
      expect(await play("21")).toEqual(a);
    },
    T,
  );

  it(
    "after a switch that rebuilt the table: the current and the retired table are both taken, the stretch goes from the current one",
    async () => {
      // A deletion on a row written before such a switch is refused at its preview in this
      // version, so the row is written after it: the retired table is found and erased too, with
      // no cell of the row in it.
      const tables = [
        { ...LUNCH, fields: [...LUNCH.fields, { name: "mood", type: "text", description: "how" }] },
        MEALS,
        BUDGET,
      ];
      const draft = (await schemaDraft(s.store, ctx(), {
        document: { slot: "home", base_version: 1, timezone: "UTC", tables },
      })) as Any;
      if (draft.outcome === "pending")
        await resolve(s.store, ctx(), {
          id: draft.item.id,
          decision: "confirm",
          item_ver: draft.item.item_ver,
        } as never);
      const lunchTables = (await versionTables()).filter((t) => t.startsWith("t_t1_"));
      expect(lunchTables).toEqual(["t_t1_v1__ver", "t_t1_v2__ver"]);
      const at = (ops: unknown[], evidence: string): Promise<Any> =>
        write(s.store, ctx(), { sv: 2, evidence: [{ kind: "user_message", text: evidence }], ops });
      const first = await at(
        [{ intent: "insert", table: "lunches", set: { amount: "45" } }],
        "lunch was 45",
      );
      const row = first.ops[0].target.row as string;
      const second = await at(
        [{ intent: "correct", table: "lunches", row, set: { amount: "35" } }],
        "no, lunch was 35",
      );
      const d = await deleteSaid("no, lunch was 35");
      await execute(d.deletion.id);
      expect(await stretches()).toEqual([{ row, o: second.seq, c: d.seq }]);
      const cells = (
        await rows('SELECT to_jsonb(v)::text AS j FROM "t_t1_v2__ver" v WHERE row_id = $1', [row])
      ).map((x) => JSON.parse(x["j"] as string));
      expect(cells).not.toEqual([]);
      noCellWithin(cells, second.seq, d.seq);
      expect(JSON.stringify(cells)).not.toContain('"35"');
      await replaysTheSame();
    },
    T,
  );

  it(
    "a state entity's later write deleted first, its insert next: replayed from empty after either order, or the later deletion alone",
    async () => {
      // #a inserts from 10-01 (words A); #b sets 10-01..10-15 (words B); D1 deletes B, D2 deletes
      // A, both confirmed. D2 is confirmed after D1, so in a replay D1's confirmation meets A's
      // blocks already cleared by D2's tombstone: its recorded results are not what the replay
      // would recompute there.
      const play = async (order: "12" | "21" | "2") => {
        await fresh();
        const first = await w(
          [
            {
              intent: "insert",
              table: "budget",
              valid_from: "2026-10-01",
              set: { amount: "5000" },
            },
          ],
          "budget is 5000 from october",
        );
        const entity = first.ops[0].target.entity as string;
        await w(
          [
            {
              intent: "update",
              table: "budget",
              entity,
              valid_from: "2026-10-01",
              valid_to: "2026-10-15",
              set: { amount: "4000" },
            },
          ],
          "4000 for two weeks",
        );
        const d1 = await deleteSaid("4000 for two weeks");
        const d2 = await deleteSaid("budget is 5000 from october");
        const runs = { "12": [d1, d2], "21": [d2, d1], "2": [d2] }[order];
        for (const d of runs) await execute(d.deletion.id);
        await replaysTheSame();
        return byPlace({ tables: await dump(), stretches: await stretches() });
      };
      const both = await play("12");
      expect(await play("21")).toEqual(both);
      await play("2");
    },
    T,
  );

  it(
    "the cost: a correction not deleted within the stretch is no longer read as one (marks.corrected)",
    async () => {
      // #1 insert; #2 sets the place (its words deleted, o); #3 corrects the amount (kept, alive at
      // c): its cell is counted from c with intent `deletion`, so the row is not read as corrected.
      const first = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "45" } }],
        "lunch was 45",
      );
      const row = first.ops[0].target.row as string;
      const second = await w(
        [{ intent: "correct", table: "lunches", row, set: { place: "home" } }],
        "it was at home",
      );
      await w(
        [{ intent: "correct", table: "lunches", row, set: { amount: "35" } }],
        "no, lunch was 35",
      );
      const marks = async () =>
        ((await query(s.store, ctx(), { table: "lunches" })).rows as Any[]).map((x) => [
          x.values.amount,
          x.marks,
        ]);
      const d = await deleteSaid("it was at home");
      expect(await marks()).toEqual([
        ["35", { corrected: true, pending_deletion: { item: d.deletion.id } }],
      ]);
      await execute(d.deletion.id);
      expect(await stretches()).toEqual([{ row, o: second.seq, c: d.seq }]);
      expect(await marks()).toEqual([["35", undefined]]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "four (the order of execution, lists sharing a block): either order gives the same tables and stretches",
    async () => {
      const play = async (order: "ab" | "ba") => {
        await fresh();
        // One write on two pieces of evidence, each the value's source: deleting either takes the
        // item away, so both deletions list its block.
        await write(s.store, ctx(), {
          sv: 1,
          evidence: [
            { kind: "user_message", text: "lunch was 45" },
            { kind: "user_message", text: "the receipt says 45" },
          ],
          ops: [{ intent: "insert", table: "lunches", set: { amount: "45" } }],
        });
        const a = await deleteSaid("lunch was 45");
        const b = await deleteSaid("the receipt says 45");
        const listedA = await positionsOf(a.seq);
        const shared = (await positionsOf(b.seq)).filter((p) =>
          listedA.some((q) => q.seq === p.seq && q.path === p.path),
        );
        expect(shared).not.toEqual([]);
        for (const x of order === "ab" ? [a, b] : [b, a]) await execute(x.deletion.id);
        await replaysTheSame();
        return byPlace({ tables: await dump(), stretches: await stretches() });
      };
      const ab = await play("ab");
      const ba = await play("ba");
      expect((ab as Any).stretches).toHaveLength(2);
      expect(ba).toEqual(ab);
    },
    T,
  );
});

describe("a cell a tombstone closed at o (01-objects «The version mark ver»)", () => {
  it(
    "gives the confirmation E at o as a version only when E's results list the row with an outcome other than sources_changed",
    async () => {
      // The read rule alone, on a version table of its own in a transaction rolled back: a cell
      // from #3 closed at #7, where #7 is a deletion confirmation E and a stretch [7, 12) starts.
      const versions = async (outcome: string | null, stretch: boolean, stretchTable = "t1") => {
        let got: unknown;
        const done = new Error("rolled back");
        await s.store
          .write(async (tx) => {
            const at = (await tx.query<{ m: unknown }>("SELECT max(seq) AS m FROM log_events"))
              .rows[0]?.m;
            const e = Number(at) + 1;
            await tx.query(
              `INSERT INTO log_events (seq, header, header_hash, type, actor, at, op)
               VALUES ($1, '{}', sha256('{}'), 'deletion.confirmed', 'system', '2026-11-10T09:00:00.000Z', $1)`,
              [e],
            );
            if (outcome !== null)
              await tx.query(
                "INSERT INTO log_content (seq, path, body, checksum) VALUES ($1, 'results/0/target', $2, sha256(convert_to($2, 'UTF8')))",
                [e, JSON.stringify({ table: "t1", row: "r_x", outcome })],
              );
            if (stretch)
              await tx.query(
                "INSERT INTO erased_stretches (table_id, row_id, rec_from, rec_to) VALUES ($3, 'r_x', $1, $2)",
                [e, e + 5, stretchTable],
              );
            await tx.query(
              "CREATE TEMP TABLE cells (row_id TEXT, rec_from BIGINT, rec_to BIGINT, intent TEXT)",
            );
            await tx.query("INSERT INTO cells VALUES ('r_x', 3, $1, 'insert')", [e]);
            const { where, op } = versionOps("v", "t_t1_v1__ver");
            const r = await tx.query<{ op: unknown }>(
              `SELECT ${op} AS op FROM cells v WHERE ${where} ORDER BY 1`,
            );
            got = r.rows.map((x) =>
              Number(x.op) === e ? "E" : Number(x.op) === 3 ? "opened" : Number(x.op),
            );
            throw done;
          })
          .catch((x: unknown) => {
            if (x !== done) throw x;
          });
        return got;
      };
      expect(await versions("sources_changed", true)).toEqual(["opened"]);
      expect(await versions(null, true)).toEqual(["opened"]);
      expect(await versions("fields_reverted", true)).toEqual(["E"]);
      expect(await versions("sources_changed", false)).toEqual(["E"]);
      // A stretch of the same row ID under another table is not this table's: looked up by both.
      expect(await versions("sources_changed", true, "t2")).toEqual(["E"]);
    },
    T,
  );
});

// 05-time «High-impact writes»: `acknowledge: ["overwrite"]` counts only with the current `ver`,
// and whether it is current is judged once, as the event records it (01-objects «The version mark
// `ver`»). In an erased stretch a write that became a candidate counts as a change, so there the
// version before it is an old one.
describe("an acknowledged overwrite, once a deletion is carried out", () => {
  const overwrite = { acknowledge: ["overwrite"] };
  const outcome = (r: Any) => r.ops[0].fields.amount.map((x: Any) => x.result);
  /** v0 from 10-01, v1 from 11-04; two writes on v0's version, both candidates from 11-04. */
  const history = async () => {
    const first = await w(
      [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "v0" } }],
      "v0",
    );
    const entity = first.ops[0].target.entity as string;
    const update = (ver: string, valid_from: string, amount: string, more: object = {}) => ({
      intent: "update",
      table: "budget",
      entity,
      ver,
      valid_from,
      set: { amount },
      ...more,
    });
    const v0 = first.ops[0].ver as string;
    const second = await w([update(v0, "2026-11-04", "v1")], "v1");
    const one = await w([update(v0, "2026-11-04", "c1")], "c1");
    const two = await w([update(v0, "2026-11-04", "c2")], "c2");
    expect([one, two].map(outcome)).toEqual([["candidate"], ["candidate"]]);
    return { entity, update, v1: second.ops[0].ver as string, seq: second.seq as number };
  };
  const recorded = async (receipt: Any) =>
    JSON.parse(
      (
        await rows("SELECT body FROM log_content WHERE seq = $1 AND path = 'ops/0/target'", [
          receipt.seq,
        ])
      )[0]?.["body"] as string,
    );

  it(
    "with a candidate after the version seen, in the erased stretch: recorded as not current, and waits",
    async () => {
      const h = await history();
      await execute((await deleteSaid("c1")).deletion.id);
      const r = await w(
        [h.update(h.v1, "2026-11-02", "mine", { valid_to: "open", ...overwrite })],
        "mine",
      );
      expect((await recorded(r)).ver.current).toBeUndefined();
      expect(outcome(r)).toEqual(["awaiting"]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "an undo, acknowledged with the same version: waits too",
    async () => {
      const h = await history();
      await execute((await deleteSaid("c1")).deletion.id);
      const undo = { table: "budget", entity: h.entity, ver: h.v1, revert: { undo: h.seq } };
      const r = await w([{ ...undo, ...overwrite }], "never mind v1");
      expect((await recorded(r)).ver.current).toBeUndefined();
      expect(r.pending?.map((p: Any) => p.type)).toContain("awaiting_confirmation");
      await replaysTheSame();
    },
    T,
  );

  it(
    "with the deletion still pending: the version is current, and it takes effect",
    async () => {
      const h = await history();
      await deleteSaid("c1");
      const r = await w(
        [h.update(h.v1, "2026-11-02", "mine", { valid_to: "open", ...overwrite })],
        "mine",
      );
      expect((await recorded(r)).ver.current).toBe(true);
      expect(outcome(r)).toEqual(["applied"]);
      await replaysTheSame();
    },
    T,
  );
});
