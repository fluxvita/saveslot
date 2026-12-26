// Derived tables added on a slot with data, or made from a base table never written
// (03-data-model/06-derived.md «How they are filled at a schema switch»; 09-event-format.md §4.5 «Derived tables at a switch»;
// 04-contract «resolve» step 5): the switch fills them in its own operation, one `write.derived`
// per group right after `schema.switched`, each with its `key`, `read_pos` the switch; a rule
// failing on the data refuses the draft when submitted (`rule_sql_rejected`) and the confirmation
// when confirmed (`draft_outdated`, `rule_eval_failed`), nothing logged. A base table written is
// not made derived (`table_written`). Apply takes the partitions the fill computed instead of
// evaluating them again (rechecked here: a difference stops it). Replayed into an empty storage,
// the log gives the same state.
// Fictional names.

import {
  catalog,
  createOpsContext,
  createTenant,
  query,
  readTail,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { recomputedTaken, setRecheckRecomputed } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"2".repeat(26)}`;

const RUNS = {
  name: "runs",
  kind: "base",
  description: "one row per run",
  time: { type: "event", field: "date" },
  fields: [
    { name: "date", type: "date", required: true, description: "the day" },
    { name: "km", type: "integer", description: "how far" },
  ],
};
const PLANS = {
  name: "plans",
  kind: "base",
  description: "planned distances",
  time: { type: "none" },
  fields: [{ name: "note", type: "text", description: "a note" }],
};
const daily = (name: string) => ({
  name,
  kind: "derived",
  description: "distance by day",
  rule: {
    sql: "SELECT date AS d, sum(km) AS total FROM runs GROUP BY date",
    time_dependency: "bucketed",
  },
  fields: [
    { name: "d", description: "the day" },
    { name: "total", description: "how far that day" },
  ],
});
const whole = {
  name: "overall",
  kind: "derived",
  description: "all runs",
  rule: { sql: "SELECT sum(km) AS total FROM runs", time_dependency: "none" },
  fields: [{ name: "total", description: "how far in all" }],
};
// A value whose square is past a 64-bit integer: a rule squaring it fails on the data (11
// «Evaluation does not fail because of data»).
const BIG = "9223372036854775000";
const squared = (name: string) => ({
  ...daily(name),
  rule: {
    sql: "SELECT date AS d, sum(km * km) AS total FROM runs GROUP BY date",
    time_dependency: "bucketed",
  },
});

let s: ReusableStore;
/** An empty storage the log is replayed into (K12). */
let scratch: ReusableStore;
let minute = 0;
const ctx = (task: string | null = null) =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-06T04:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
async function answer(f: () => Promise<unknown>): Promise<Any> {
  try {
    return await f();
  } catch (e) {
    const x = e as { code?: string; detail?: Record<string, unknown> };
    if (x.code === undefined) throw e;
    return { code: x.code, ...(x.detail ?? {}) };
  }
}
const rows = async (q: string, params: unknown[] = []) =>
  (await s.store.read((tx) => tx.query(q, params as never))).rows as Record<string, unknown>[];
const tail = async () => s.store.read(async (tx) => (await readTail(tx))?.seq ?? 0);
const w = (params: unknown): Promise<Any> => write(s.store, ctx("w"), params);
const draft = (document: unknown): Promise<Any> =>
  answer(() => schemaDraft(s.store, ctx("schema"), { document }));
const confirm = (d: Any): Promise<Any> =>
  answer(() =>
    resolve(s.store, ctx("schema"), {
      id: d.item.id,
      decision: "confirm",
      item_ver: d.item.item_ver,
    }),
  );
async function tableId(name: string): Promise<string> {
  const c = (await catalog(s.store, ctx("schema"), { level: "schema", slot: "ledger" })) as Any;
  return c.document.tables.find((t: Any) => t.name === name).id;
}
const run = (sv: number, date: string, km: string | number) =>
  w({ sv, ops: [{ intent: "insert", table: "runs", set: { date, km } }] });
const adding = (...tables: unknown[]) => ({
  slot: "ledger",
  base_version: 1,
  timezone: "Asia/Shanghai",
  tables,
});
/** The events after `seq`: type, the `op` they belong to, and the blocks named. */
async function eventsAfter(seq: number) {
  const out = await rows(
    `SELECT e.seq, e.type, e.op, e.actor,
            (SELECT c.body FROM log_content c WHERE c.seq = e.seq AND c.path = 'target') AS target,
            (SELECT c.body FROM log_content c WHERE c.seq = e.seq AND c.path = 'key') AS key,
            (SELECT c.body FROM log_content c WHERE c.seq = e.seq AND c.path = 'checksum') AS checksum
     FROM log_events e WHERE e.seq > $1 ORDER BY e.seq`,
    [seq],
  );
  return out.map((x) => ({
    seq: Number(x["seq"]),
    type: x["type"] as string,
    op: Number(x["op"]),
    actor: x["actor"] as string,
    target: x["target"] === null ? undefined : JSON.parse(x["target"] as string),
    key: x["key"] === null ? undefined : JSON.parse(x["key"] as string),
    checksum: x["checksum"] !== null,
  }));
}
const replayedClean = async () => {
  const r = await reconcileLog({ live: s.store, scratch: scratch.store });
  expect(r.mismatches).toEqual([]);
  expect(r.mismatches_total).toBe(0);
};

beforeAll(async () => {
  s = await openReusable("saveslot-schema-derived-on-data-");
  scratch = await openReusable("saveslot-schema-derived-on-data-scratch-");
  setRecheckRecomputed(true);
}, T);
afterAll(async () => {
  setRecheckRecomputed(false);
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  await scratch.reset();
  minute = 0;
  await createTenant(s.store, ctx());
  await draft({
    slot: "ledger",
    base_version: null,
    timezone: "Asia/Shanghai",
    tables: [RUNS, PLANS],
  });
}, T);

describe("a derived table added on a slot with data", () => {
  it(
    "applies at once; the switch fills it, one write.derived per group with its key",
    async () => {
      await run(1, "2026-11-01", 5);
      await run(1, "2026-11-01", 3);
      await run(1, "2026-11-02", 10);
      const before = await tail();
      const taken = recomputedTaken();
      const r = await draft(adding(daily("daily"), whole));
      expect(r).toMatchObject({
        outcome: "applied",
        sv: 2,
        changes: [{ change: "add_derived_table" }, { change: "add_derived_table" }],
      });
      // The rows each new table got at the switch (04-contract «schema_draft»).
      expect(r.impact.derived_changed).toEqual([
        { table: "daily", rows: 2 },
        { table: "overall", rows: 1 },
      ]);
      const events = await eventsAfter(before);
      expect(events.map((e) => e.type)).toEqual([
        "schema.draft_submitted",
        "schema.compiled",
        "schema.confirmed",
        "schema.switched",
        "write.derived",
        "write.derived",
        "write.derived",
      ]);
      const switched = events[3] as (typeof events)[number];
      const derived = events.slice(4);
      // One operation: the switch's, by the submitting party; read as of the switch.
      for (const e of derived) {
        expect(e.op).toBe(before + 1);
        expect(e.actor).toBe(USER);
        expect(e.target).toMatchObject({ read_pos: switched.seq, emptied: false, rule_version: 1 });
        expect(e.checksum).toBe(true);
      }
      // Each partition registered by its write; within a table by partition ID, tables in order.
      const dailyId = await tableId("daily");
      const overallId = await tableId("overall");
      expect(derived.map((e) => e.target.table)).toEqual([dailyId, dailyId, overallId]);
      const dailyKeys = derived.slice(0, 2);
      expect(dailyKeys[0]?.target.partition < (dailyKeys[1]?.target.partition as string)).toBe(
        true,
      );
      expect(
        derived
          .map((e) => e.key)
          .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
      ).toEqual([{ values: ["2026-11-01"] }, { values: ["2026-11-02"] }, { values: [] }]);
      // Apply took each partition the fill computed, not evaluated again.
      expect(recomputedTaken()).toBe(taken + 3);
      // Sent again: the same receipt, counted from the switch's writes in the log.
      const again = await draft(adding(daily("daily"), whole));
      expect(again).toMatchObject({ replayed: true });
      expect(again.impact).toEqual(r.impact);

      const read = await query(s.store, ctx("r"), { table: "daily" });
      expect(read.rows.map((x: Any) => [x.values.d, x.values.total]).sort()).toEqual([
        ["2026-11-01", "8"],
        ["2026-11-02", "10"],
      ]);
      expect(
        (await query(s.store, ctx("r"), { table: "overall" })).rows.map((x: Any) => x.values),
      ).toEqual([{ total: "18" }]);

      // Written afterwards: refreshed as any derived table, the partition reused without a key.
      const after = await tail();
      await run(2, "2026-11-02", 1);
      const refresh = (await eventsAfter(after)).filter((e) => e.type === "write.derived");
      const day2 = refresh.find((e) => e.target.table === dailyId);
      expect(day2?.target.partition).toBe(
        derived.find((e) => e.key?.values?.[0] === "2026-11-02")?.target.partition,
      );
      expect(day2?.key).toBeUndefined();
      await replayedClean();
    },
    T,
  );

  it(
    "on a slot with no rows: switched, nothing to fill",
    async () => {
      const before = await tail();
      expect(await draft(adding(daily("daily")))).toMatchObject({
        outcome: "applied",
        sv: 2,
        impact: { derived_changed: [{ table: "daily", rows: 0 }] },
      });
      expect((await eventsAfter(before)).map((e) => e.type)).not.toContain("write.derived");
      expect((await query(s.store, ctx("r"), { table: "daily" })).rows).toEqual([]);
      await run(2, "2026-11-01", 4);
      expect((await query(s.store, ctx("r"), { table: "daily" })).rows).toHaveLength(1);
      await replayedClean();
    },
    T,
  );

  it(
    "a rule failing on the data: the draft is refused at its rule, nothing logged",
    async () => {
      await run(1, "2026-11-01", BIG);
      const before = await tail();
      expect(await draft(adding(squared("daily")))).toEqual({
        code: "validation_failed",
        reason: "schema",
        details: [{ path: "tables/0/rule/sql", code: "rule_sql_rejected", sql_reason: "runtime" }],
      });
      expect(await tail()).toBe(before);
      expect(await rows("SELECT current_sv FROM slots")).toEqual([{ current_sv: 1 }]);
    },
    T,
  );
});

describe("a derived rule of a form not compiled yet", () => {
  const joined = {
    ...whole,
    rule: {
      sql: "SELECT sum(runs.km) AS total FROM runs JOIN plans ON plans.row_id = runs.row_id",
      time_dependency: "none",
    },
  };
  it(
    "is refused in one sentence, on a new slot and on a change",
    async () => {
      await expect(
        schemaDraft(s.store, ctx("schema"), {
          document: { ...adding(RUNS, PLANS, joined), slot: "other", base_version: null },
        }),
      ).rejects.toThrow(/^JOIN in a derived rule is not implemented$/);
      await expect(
        schemaDraft(s.store, ctx("schema"), { document: adding(joined) }),
      ).rejects.toThrow(/^JOIN in a derived rule is not in this version$/);
    },
    T,
  );
});

describe("a derived table reading a base table the same draft adds", () => {
  // The new base table has no rows, and its physical table is made only when the switch applies:
  // the fill reads it empty (06-derived «How they are filled at a schema switch»).
  const NOTES = {
    name: "notes",
    kind: "base",
    description: "free notes",
    time: { type: "none" },
    fields: [{ name: "text", type: "text", description: "the note" }],
  };
  const noteCount = {
    name: "note_count",
    kind: "derived",
    description: "how many notes",
    rule: { sql: "SELECT count(text) AS n FROM notes", time_dependency: "none" },
    fields: [{ name: "n", description: "how many" }],
  };
  const counted = async () =>
    (await query(s.store, ctx("r"), { table: "note_count" })).rows.map((x: Any) => x.values);
  const note = (sv: number, text: string) =>
    w({ sv, ops: [{ intent: "insert", table: "notes", set: { text } }] });

  it(
    "submitted: applies at once, the new table read empty",
    async () => {
      await run(1, "2026-11-01", 5);
      const r = await draft(adding(NOTES, noteCount));
      expect(r).toMatchObject({
        outcome: "applied",
        sv: 2,
        changes: [{ change: "add_table" }, { change: "add_derived_table" }],
      });
      expect(r.impact.derived_changed).toEqual([{ table: "note_count", rows: 0 }]);
      expect(await counted()).toEqual([]);
      await note(2, "first");
      expect(await counted()).toEqual([{ n: "1" }]);
      await replayedClean();
    },
    T,
  );

  it(
    "confirmed: the confirmation fills it in the switch, the new table read empty",
    async () => {
      await run(1, "2026-11-01", 5);
      const plans = { ...daily("plans"), id: await tableId("plans") };
      const d = await draft(adding(NOTES, noteCount, plans));
      expect(d).toMatchObject({ outcome: "pending" });
      expect(await confirm(d)).toMatchObject({ status: "resolved" });
      expect(await counted()).toEqual([]);
      await note(2, "first");
      expect(await counted()).toEqual([{ n: "1" }]);
      expect(
        (await query(s.store, ctx("r"), { table: "plans" })).rows.map((x: Any) => x.values),
      ).toEqual([{ d: "2026-11-01", total: "5" }]);
      await replayedClean();
    },
    T,
  );
});

describe("a derived table added by a draft that rebuilds a written table", () => {
  // A field added to `runs`, which has rows: the confirmation starts a migration, and the derived
  // table is filled in the migration's switch, on the rebuilt table (08 «Building and switching (one write transaction)»).
  const withNote = {
    ...RUNS,
    fields: [...RUNS.fields, { name: "note", type: "text", description: "a note" }],
  };

  it(
    "filled in the migration's switch, right after schema.switched, read as of it",
    async () => {
      await run(1, "2026-11-01", 5);
      await run(1, "2026-11-02", 7);
      const d = await draft(adding(withNote, daily("daily")));
      expect(d).toMatchObject({
        outcome: "pending",
        impact: { derived_changed: [{ table: "daily", rows: 2 }] },
      });
      const before = await tail();
      const taken = recomputedTaken();
      expect(await confirm(d)).toMatchObject({ schema: { switched: true, sv: 2 } });
      const events = await eventsAfter(before);
      const switched = events.find((e) => e.type === "schema.switched");
      expect(switched?.target).toMatchObject({ rebuilt_tables: [await tableId("runs")] });
      const after = events.filter((e) => e.op === switched?.op).map((e) => e.type);
      expect(after).toEqual(["schema.switched", "write.derived", "write.derived"]);
      const dailyId = await tableId("daily");
      for (const e of events.filter((x) => x.type === "write.derived"))
        expect(e.target).toMatchObject({ table: dailyId, read_pos: switched?.seq });
      // Apply took the partitions the trial computed on the rebuilt table.
      expect(recomputedTaken()).toBe(taken + 2);
      expect(
        (await query(s.store, ctx("r"), { table: "daily" })).rows
          .map((x: Any) => [x.values.d, x.values.total])
          .sort(),
      ).toEqual([
        ["2026-11-01", "5"],
        ["2026-11-02", "7"],
      ]);
      await replayedClean();
    },
    T,
  );

  it(
    "its rule reading the field the draft adds: not in this version, nothing logged",
    async () => {
      await run(1, "2026-11-01", 5);
      const before = await tail();
      const byNote = {
        name: "bynote",
        kind: "derived",
        description: "runs by note",
        rule: {
          sql: "SELECT note AS n, count(*) AS c FROM runs GROUP BY note",
          time_dependency: "none",
        },
        fields: [
          { name: "n", description: "the note" },
          { name: "c", description: "how many" },
        ],
      };
      expect(await draft(adding(withNote, byNote))).toEqual({
        code: "not_in_this_version",
        reason: "not_implemented",
        param: "tables/1/rule/sql",
      });
      expect(await tail()).toBe(before);
    },
    T,
  );

  it(
    "its rule reading a field the draft renames: its values are in the current table, filled as usual",
    async () => {
      await run(1, "2026-11-01", 5);
      await run(1, "2026-11-02", 7);
      const c = (await catalog(s.store, ctx("schema"), { level: "schema", slot: "ledger" })) as Any;
      const km = c.document.tables
        .find((t: Any) => t.name === "runs")
        .fields.find((f: Any) => f.name === "km").id;
      const renamed = {
        ...withNote,
        fields: withNote.fields.map((f) =>
          f.name === "km" ? { ...f, id: km, name: "distance", description: "how far, renamed" } : f,
        ),
      };
      const byDistance = {
        ...daily("daily"),
        rule: {
          sql: "SELECT date AS d, sum(distance) AS total FROM runs GROUP BY date",
          time_dependency: "bucketed",
        },
      };
      const d = await draft(adding(renamed, byDistance));
      expect(d).toMatchObject({
        outcome: "pending",
        impact: { derived_changed: [{ table: "daily", rows: 2 }] },
      });
      expect(await confirm(d)).toMatchObject({ schema: { switched: true, sv: 2 } });
      expect(
        (await query(s.store, ctx("r"), { table: "daily" })).rows
          .map((x: Any) => [x.values.d, x.values.total])
          .sort(),
      ).toEqual([
        ["2026-11-01", "5"],
        ["2026-11-02", "7"],
      ]);
      await replayedClean();
    },
    T,
  );

  it(
    "its rule failing on data written while it waits: the build fails (build_failed), version 1 stays",
    async () => {
      await run(1, "2026-11-01", 5);
      const d = await draft(adding(withNote, squared("daily")));
      expect(d).toMatchObject({ outcome: "pending" });
      await run(1, "2026-11-02", BIG);
      const r = await confirm(d);
      expect(r).toMatchObject({ schema: { switched: false } });
      expect(await rows("SELECT sv, state FROM schema_versions ORDER BY sv")).toEqual([
        { sv: 1, state: "current" },
        { sv: 2, state: "failed" },
      ]);
      const failed = (await eventsAfter(0)).find((e) => e.type === "schema.migration_failed");
      expect(failed?.target).toMatchObject({ reason: "build_failed" });
      expect(
        (await eventsAfter(0)).filter(
          (e) => e.type === "schema.switched" && e.target?.to_version === 2,
        ),
      ).toEqual([]);
      await replayedClean();
    },
    T,
  );
});

describe("a base table made derived", () => {
  const madeDerived = async (rule = daily) => ({ ...rule("plans"), id: await tableId("plans") });

  it(
    "never written: waits, and the confirmation fills it in the switch",
    async () => {
      await run(1, "2026-11-01", 5);
      const plans = await tableId("plans");
      const d = await draft(adding(await madeDerived()));
      expect(d).toMatchObject({
        outcome: "pending",
        changes: [{ change: "change_table_kind", class: "metadata", auto: false }],
        // As tried on submission; not logged, so read back it is empty (04-contract «schema_draft»).
        impact: { derived_changed: [{ table: "plans", rows: 1 }] },
      });
      expect(await draft(adding(await madeDerived()))).toMatchObject({
        replayed: true,
        impact: { derived_changed: [] },
      });
      const before = await tail();
      const taken = recomputedTaken();
      expect(await confirm(d)).toMatchObject({ status: "resolved" });
      expect(recomputedTaken()).toBe(taken + 1);
      const events = await eventsAfter(before);
      expect(events.map((e) => e.type)).toEqual([
        "item.resolved",
        "schema.confirmed",
        "schema.switched",
        "write.derived",
      ]);
      expect(events[3]).toMatchObject({
        op: before + 1,
        target: { table: plans, read_pos: before + 3 },
        key: { values: ["2026-11-01"] },
      });
      expect(
        (await query(s.store, ctx("r"), { table: "plans" })).rows.map((x: Any) => x.values),
      ).toEqual([{ d: "2026-11-01", total: "5" }]);
      // A derived table now: not written to.
      expect(
        await answer(() =>
          w({ sv: 2, ops: [{ intent: "insert", table: "plans", set: { d: "2026-11-03" } }] }),
        ),
      ).toMatchObject({ code: "derived_readonly" });
      await replayedClean();
    },
    T,
  );

  it(
    "its rule failing on data written while it waits: draft_outdated, rule_eval_failed, nothing logged",
    async () => {
      const d = await draft(adding(await madeDerived(squared)));
      expect(d).toMatchObject({ outcome: "pending" });
      await run(1, "2026-11-01", BIG);
      const before = await tail();
      expect(await confirm(d)).toMatchObject({
        code: "draft_outdated",
        reason: "rule_eval_failed",
        current_sv: 1,
      });
      expect(await tail()).toBe(before);
      expect(await rows("SELECT state FROM pending_items WHERE id = $1", [d.item.id])).toEqual([
        { state: "open" },
      ]);
    },
    T,
  );

  it(
    "written: not in this version (table_written)",
    async () => {
      await w({ sv: 1, ops: [{ intent: "insert", table: "plans", set: { note: "x" } }] });
      expect(await draft(adding(await madeDerived()))).toMatchObject({
        code: "not_in_this_version",
        reason: "table_written",
        param: "tables/0/kind",
      });
    },
    T,
  );
});
