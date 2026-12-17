// A derived table's rule changed on a slot with data (03-data-model/06-derived.md «schema
// 切换时怎么填», «When the rule changes»; 09-event-format.md §4.5, §5.5, §5.7; 07-schema-evolution.md
// `change_rule`, «Dependent side»): the change waits for confirmation (`change_rule`); confirmed, the switch
// fills the table under the new rule in its own operation, one `write.derived` per group right
// after `schema.switched`, each with its `key`; a group whose key the table held a mapping for
// before the switch keeps its `partition_id`, every other gets a new one, and a group the new rule
// has no row for has no mapping after the switch. A table made computed at read time is not
// filled; made cached again, it is. A field a rule reads changed on a table never written
// recompiles the rule (its version one more). Replayed into an empty storage, the log gives the
// same state. Deleting what a derived rule reads is refused as a whole in this version (#359), so
// no deletion is tried here. Fictional names.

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
import { setRecheckRecomputed } from "@fluxvita/saveslot-kernel/testing";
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
  fields: [{ name: "km", type: "decimal", scale: 1, description: "how far, planned" }],
};
/** `plans` with `km` to two decimal places: a change of precision, read by the rule `planned`. */
const PLANS_FINER = {
  ...PLANS,
  fields: [{ name: "km", type: "decimal", scale: 2, description: "how far, planned" }],
};
const derived = (name: string, sql: string, timeDependency: string, fields: string[]) => ({
  name,
  kind: "derived",
  description: `${name}, derived`,
  rule: { sql, time_dependency: timeDependency },
  fields: fields.map((f) => ({ name: f, description: `the ${f}` })),
});
const DAILY_SQL = "SELECT date AS d, sum(km) AS total FROM runs GROUP BY date";
const daily = (sql = DAILY_SQL, td = "bucketed") => derived("daily", sql, td, ["d", "total"]);
const WHOLE_SQL = "SELECT sum(km) AS total FROM runs";
const whole = (sql = WHOLE_SQL, td = "none") => derived("overall", sql, td, ["total"]);
const PLANNED_SQL = "SELECT sum(km) AS total FROM plans";
const planned = () => derived("planned", PLANNED_SQL, "none", ["total"]);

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
const run = (sv: number, date: string, km: number) =>
  w({ sv, ops: [{ intent: "insert", table: "runs", set: { date, km } }] });
const changing = (baseVersion: number, ...tables: unknown[]) => ({
  slot: "ledger",
  base_version: baseVersion,
  timezone: "Asia/Shanghai",
  tables,
});
/** A derived table's held mappings: group key (JCS) → partition ID. */
async function mappings(table: string): Promise<Map<string, string>> {
  const r = await rows(
    "SELECT group_key, partition_id FROM partitions WHERE derived_table_id = $1",
    [table],
  );
  return new Map(r.map((x) => [x["group_key"] as string, x["partition_id"] as string]));
}
/** The events after `seq`: type, the `op` they belong to, and the blocks named. */
async function eventsAfter(seq: number) {
  const out = await rows(
    `SELECT e.seq, e.type, e.op,
            (SELECT c.body FROM log_content c WHERE c.seq = e.seq AND c.path = 'target') AS target,
            (SELECT c.body FROM log_content c WHERE c.seq = e.seq AND c.path = 'key') AS key
     FROM log_events e WHERE e.seq > $1 ORDER BY e.seq`,
    [seq],
  );
  return out.map((x) => ({
    seq: Number(x["seq"]),
    type: x["type"] as string,
    op: Number(x["op"]),
    target: x["target"] === null ? undefined : JSON.parse(x["target"] as string),
    key: x["key"] === null ? undefined : JSON.parse(x["key"] as string),
  }));
}
const values = async (table: string) =>
  ((await query(s.store, ctx("r"), { table })) as Any).rows
    .map((x: Any) => x.values)
    .sort((a: Any, b: Any) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
const replayedClean = async () => {
  const r = await reconcileLog({ live: s.store, scratch: scratch.store });
  expect(r.mismatches).toEqual([]);
  expect(r.mismatches_total).toBe(0);
};

beforeAll(async () => {
  s = await openReusable("saveslot-schema-derived-rule-");
  scratch = await openReusable("saveslot-schema-derived-rule-scratch-");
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
    tables: [RUNS, PLANS, daily(), whole(), planned()],
  });
}, T);

describe("a derived table's rule changed on a slot with data", () => {
  it(
    "waits for confirmation; confirmed, the switch fills it under the new rule, each group keeping its partition ID and registered again with its key",
    async () => {
      await run(1, "2026-11-01", 5);
      await run(1, "2026-11-01", 3);
      await run(1, "2026-11-02", 10);
      const dailyId = await tableId("daily");
      const held = await mappings(dailyId);
      expect([...held.keys()].sort()).toEqual(['["2026-11-01"]', '["2026-11-02"]']);
      const doubled = "SELECT date AS d, sum(km) * 2 AS total FROM runs GROUP BY date";
      const d = await draft(changing(1, daily(doubled)));
      expect(d).toMatchObject({
        outcome: "pending",
        changes: [{ target: { table: "daily", rule: true }, change: "change_rule", auto: false }],
        impact: { derived_changed: [{ table: "daily", rows: 2 }] },
      });
      const before = await tail();
      expect(await confirm(d)).toMatchObject({ status: "resolved" });
      const events = await eventsAfter(before);
      expect(events.map((e) => e.type)).toEqual([
        "item.resolved",
        "schema.confirmed",
        "schema.switched",
        "write.derived",
        "write.derived",
      ]);
      const switched = events[2] as (typeof events)[number];
      for (const e of events.slice(3)) {
        expect(e.op).toBe(before + 1);
        expect(e.target).toMatchObject({
          table: dailyId,
          rule_version: 2,
          read_pos: switched.seq,
          emptied: false,
        });
        // Registered again, under the partition ID its key had.
        expect(e.key).toBeDefined();
        expect(e.target.partition).toBe(held.get(JSON.stringify(e.key.values)));
      }
      expect(await mappings(dailyId)).toEqual(held);
      expect(await values("daily")).toEqual([
        { d: "2026-11-01", total: "16" },
        { d: "2026-11-02", total: "20" },
      ]);
      // The other derived tables are as they were: no write.derived for them.
      expect(await values("overall")).toEqual([{ total: "18" }]);

      // Written afterwards: refreshed as any derived table, under the new rule, without a key.
      const after = await tail();
      await run(2, "2026-11-02", 1);
      const refresh = (await eventsAfter(after)).filter(
        (e) => e.type === "write.derived" && e.target.table === dailyId,
      );
      expect(refresh).toHaveLength(1);
      expect(refresh[0]?.target).toMatchObject({
        partition: held.get('["2026-11-02"]'),
        rule_version: 2,
      });
      expect(refresh[0]?.key).toBeUndefined();
      expect(await values("daily")).toEqual([
        { d: "2026-11-01", total: "16" },
        { d: "2026-11-02", total: "22" },
      ]);
      await replayedClean();
    },
    T,
  );

  it(
    "its group key changed: the groups the new rule has get new partition IDs, and the old groups no mapping",
    async () => {
      await run(1, "2026-11-01", 5);
      await run(1, "2026-11-02", 5);
      await run(1, "2026-11-03", 7);
      const dailyId = await tableId("daily");
      const old = new Set((await mappings(dailyId)).values());
      const byKm = "SELECT km AS d, count(*) AS total FROM runs GROUP BY km";
      const d = await draft(changing(1, daily(byKm, "none")));
      expect(d).toMatchObject({ outcome: "pending", changes: [{ change: "change_rule" }] });
      const before = await tail();
      expect(await confirm(d)).toMatchObject({ status: "resolved" });
      const filled = (await eventsAfter(before)).filter((e) => e.type === "write.derived");
      expect(filled.map((e) => e.key?.values).sort()).toEqual([["5"], ["7"]]);
      for (const e of filled) expect(old.has(e.target.partition)).toBe(false);
      const now = await mappings(dailyId);
      expect([...now.keys()].sort()).toEqual(['["5"]', '["7"]']);
      expect(await values("daily")).toEqual([
        { d: "5", total: "2" },
        { d: "7", total: "1" },
      ]);
      // A new group afterwards: a new partition, registered by its write.
      const after = await tail();
      await run(2, "2026-11-04", 9);
      const added = (await eventsAfter(after)).filter(
        (e) => e.type === "write.derived" && e.target.table === dailyId,
      );
      expect(added).toHaveLength(1);
      expect(added[0]?.key).toEqual({ values: ["9"] });
      await replayedClean();
    },
    T,
  );

  it(
    "made computed at read time: switched with nothing filled and no mapping left; made cached again: filled, its partition new",
    async () => {
      await run(1, "2026-11-01", 5);
      await run(1, "2026-11-02", 4);
      const overallId = await tableId("overall");
      const first = [...(await mappings(overallId)).values()];
      expect(first).toHaveLength(1);
      const today = "SELECT sum(km) AS total FROM runs WHERE date <= saveslot_today()";
      const d = await draft(changing(1, whole(today, "now")));
      expect(d).toMatchObject({ outcome: "pending", changes: [{ change: "change_rule" }] });
      const before = await tail();
      expect(await confirm(d)).toMatchObject({ status: "resolved" });
      expect((await eventsAfter(before)).map((e) => e.type)).toEqual([
        "item.resolved",
        "schema.confirmed",
        "schema.switched",
      ]);
      expect(await mappings(overallId)).toEqual(new Map());
      expect(await values("overall")).toEqual([{ total: "9" }]);
      // Cached again: filled in the switch, under a partition ID of its own.
      const back = await draft(changing(2, whole()));
      expect(back).toMatchObject({ outcome: "pending", changes: [{ change: "change_rule" }] });
      const at = await tail();
      expect(await confirm(back)).toMatchObject({ status: "resolved" });
      const filled = (await eventsAfter(at)).filter((e) => e.type === "write.derived");
      expect(filled).toHaveLength(1);
      expect(filled[0]).toMatchObject({ key: { values: [] }, target: { rule_version: 3 } });
      expect(filled[0]?.target.partition).not.toBe(first[0]);
      expect(await values("overall")).toEqual([{ total: "9" }]);
      await replayedClean();
    },
    T,
  );
});

describe("a field a derived rule reads, changed", () => {
  it(
    "on a table never written: the rule compiled again, its version one more, the switch filling it",
    async () => {
      // The rule's output takes the field's precision, so its change is listed too.
      const d = await draft(changing(1, PLANS_FINER));
      expect(d.outcome).toBe("pending");
      expect(d.changes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            target: { table: "planned", rule: true },
            change: "change_rule",
          }),
        ]),
      );
      const before = await tail();
      expect(await confirm(d)).toMatchObject({ status: "resolved" });
      // Nothing to fill: plans has no rows.
      expect((await eventsAfter(before)).map((e) => e.type)).toEqual([
        "item.resolved",
        "schema.confirmed",
        "schema.switched",
      ]);
      await w({ sv: 2, ops: [{ intent: "insert", table: "plans", set: { km: "2.25" } }] });
      const filled = (await eventsAfter(before)).filter((e) => e.type === "write.derived");
      expect(filled.map((e) => e.target.rule_version)).toEqual([2]);
      expect(await values("planned")).toEqual([{ total: "2.25" }]);
      await replayedClean();
    },
    T,
  );

  it(
    "on a table written: not in this version (the rule cannot be tried before the build), nothing logged",
    async () => {
      await w({ sv: 1, ops: [{ intent: "insert", table: "plans", set: { km: "2.5" } }] });
      const before = await tail();
      expect(await draft(changing(1, PLANS_FINER))).toMatchObject({
        code: "not_in_this_version",
        reason: "not_implemented",
      });
      expect(await tail()).toBe(before);
    },
    T,
  );

  it(
    "a base table a rule reads made derived: not in this version (a rule reads base tables only), nothing logged",
    async () => {
      const before = await tail();
      const plansDerived = derived("plans", DAILY_SQL, "bucketed", ["d", "total"]);
      expect(await draft(changing(1, plansDerived))).toMatchObject({
        code: "not_in_this_version",
        reason: "not_implemented",
      });
      expect(await tail()).toBe(before);
    },
    T,
  );
});
