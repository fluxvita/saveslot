// A migration that rebuilds tables, built and switched in one write transaction
// (03-data-model/08-schema-migration.md «The physical approach»: «Building and switching (one write transaction)», «Failure and crash»;
// 09-event-format §5.5; the decision record `schema-migration-one-transaction.md`): after a crash
// that left it started, on opening (`resumeMigrations`, what the host calls before the tenant
// serves); a write with the earlier `sv` between the confirmation and the build, carried over; a
// build that fails, recorded, the earlier version still current and no table left. Each checked
// by replaying the log from empty. Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  migrationStep,
  pending,
  previewDeletion,
  query,
  reconcileLog,
  resolve,
  resumeMigrations,
  SWITCH_PLACEHOLDER,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { registerActors, startMigrationForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { TEST_BACKEND, testBackend } from "../../test-backend/src/index.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"4".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;

const RUNS = {
  name: "runs",
  kind: "base",
  description: "one row per run",
  time: { type: "none" },
  fields: [
    {
      name: "distance",
      type: "quantity",
      required: true,
      description: "how far",
      unit: "km",
      scale: 3,
    },
    { name: "note", type: "text", description: "how it went" },
  ],
};
const BUDGET = {
  name: "budget",
  kind: "base",
  description: "the monthly budget over time",
  time: { type: "state", granularity: "date" },
  fields: [
    { name: "amount", type: "decimal", required: true, description: "how much", scale: 2 },
    { name: "note", type: "text", description: "why" },
  ],
};
/** Version 2: the distance in metres. */
const RUNS_M = { ...RUNS, fields: [{ ...RUNS.fields[0], unit: "m" }, RUNS.fields[1]] };

let s: ReusableStore;
let scratch: ReusableStore;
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
let n = 0;
const w = (op: Record<string, unknown>, sv = 1): Promise<Any> =>
  write(s.store, ctx(), {
    sv,
    evidence: [{ kind: "user_message", text: `said ${++n}` }],
    idempotency_key: `k-${n}`,
    ops: [op],
  });
const runs = (): Promise<Any[]> =>
  query(s.store, ctx(), { table: "runs" } as never).then((r: Any) => r.rows);
const replaysTheSame = async () => {
  await scratch.reset();
  const r = await reconcileLog({ live: s.store, scratch: scratch.store });
  expect(r.mismatches).toEqual([]);
};
const one = <R>(sql: string, params: unknown[] = []) =>
  s.store.read(async (tx) => (await tx.query<Any>(sql, params as never)).rows as R[]);

/** Version 2 (the distance in `unit`, metres unless given) drafted on version 1 and pending: its slot ID. */
async function draftMetres(unit = "m"): Promise<string> {
  const table = { ...RUNS_M, fields: [{ ...RUNS_M.fields[0], unit }, RUNS_M.fields[1]] };
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: 1, timezone: "UTC", tables: [table] },
  });
  const [x] = await one<{ slot_id: string }>(
    "SELECT slot_id FROM schema_versions WHERE sv = 2 AND state = 'pending'",
  );
  return (x as { slot_id: string }).slot_id;
}
/** The confirmation that starts migration `id` to version 2, as a crash right after it leaves it. */
const confirmOnly = (slot: string, id: string) =>
  s.store.write((tx) =>
    startMigrationForTests(tx, { slot, from: 1, to: 2, id, actor: USER, now: now() }),
  );

beforeAll(async () => {
  s = await openReusable("saveslot-schema-migrate-");
  scratch = await openReusable("saveslot-schema-migrate-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [RUNS, BUDGET] },
  });
}, T);

describe("a migration started and not over, taken up on opening", () => {
  it(
    "a crash after the confirmation, a write with the earlier sv before the build: built and switched on opening, the write converted",
    async () => {
      await w({
        table: "runs",
        intent: "insert",
        set: { distance: { value: "5.123", unit: "km" } },
      });
      const slot = await draftMetres();
      await confirmOnly(slot, `m_${"1".repeat(16)}`);
      // Still at version 1: a write carrying it lands in the earlier version's table.
      const late = await w({
        table: "runs",
        intent: "insert",
        set: { distance: { value: "2.5", unit: "km" } },
      });
      expect(late.ops[0].fields.distance.result).toBe("applied");
      const r = await resumeMigrations(s.store, { now: now() });
      expect(r.map((x: Any) => [x.outcome, x.to])).toEqual([["switched", 2]]);
      expect(
        (await runs())
          .map((x: Any) => x.values.distance)
          .sort((a: Any, b: Any) => Number(a.value) - Number(b.value)),
      ).toEqual([
        { value: "2500", unit: "m" },
        { value: "5123", unit: "m" },
      ]);
      // Nothing left to take up.
      expect(await resumeMigrations(s.store, { now: now() })).toEqual([]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a build that fails (a value past the new unit's digits, in centimetres): recorded, the earlier version current, no table left; not taken up again",
    async () => {
      await w({
        table: "runs",
        intent: "insert",
        set: { distance: { value: "99999999999999.999", unit: "km" } },
      });
      const slot = await draftMetres("cm");
      await confirmOnly(slot, `m_${"2".repeat(16)}`);
      const r = await resumeMigrations(s.store, { now: now() });
      expect(r.map((x: Any) => [x.outcome, x.reason])).toEqual([["failed", "build_failed"]]);
      expect(
        await one("SELECT sv, state FROM schema_versions WHERE slot_id = $1 ORDER BY sv", [slot]),
      ).toEqual([
        { sv: 1, state: "current" },
        { sv: 2, state: "failed" },
      ]);
      expect(await one("SELECT state FROM migrations")).toEqual([{ state: "failed" }]);
      expect(await one("SELECT tablename FROM pg_tables WHERE tablename LIKE 't_t1_v2%'")).toEqual(
        [],
      );
      expect((await runs()).map((x: Any) => x.values.distance)).toEqual([
        { value: "99999999999999.999", unit: "km" },
      ]);
      expect(await resumeMigrations(s.store, { now: now() })).toEqual([]);
      await replaysTheSame();
    },
    T,
  );
});
describe("confirmed through resolve: built and switched at once", () => {
  it(
    "items on a dropped field are superseded at the switch; one on a field converted to another unit of its dimension stays open",
    async () => {
      const r1 = await w({
        table: "runs",
        intent: "insert",
        set: { distance: { value: "5", unit: "km" }, note: "easy" },
      });
      const row = r1.ops[0].target.row as string;
      const ver = r1.ops[0].ver as string;
      // Two conflicts on the row: one on the note, one on the distance (writes from the same ver).
      await w({ table: "runs", intent: "update", row, ver, set: { note: "hard" } });
      const onNote = (
        await w({ table: "runs", intent: "update", row, ver, set: { note: "tired" } })
      ).pending?.[0]?.id as string;
      await w({
        table: "runs",
        intent: "update",
        row,
        ver,
        set: { distance: { value: "6", unit: "km" } },
      });
      const onDistance = (
        await w({
          table: "runs",
          intent: "update",
          row,
          ver,
          set: { distance: { value: "7", unit: "km" } },
        })
      ).pending?.[0]?.id as string;
      expect([onNote, onDistance].every((x) => typeof x === "string")).toBe(true);
      const d: Any = await schemaDraft(s.store, ctx(), {
        document: {
          slot: "home",
          base_version: 1,
          timezone: "UTC",
          tables: [{ ...RUNS_M, fields: [RUNS_M.fields[0]], drop_fields: ["note"] }],
        },
      });
      expect(d.outcome).toBe("pending");
      const done: Any = await resolve(s.store, ctx(), {
        id: d.item.id,
        decision: "confirm",
        item_ver: d.item.item_ver,
      } as never);
      expect(done.schema).toEqual({ switched: true, sv: 2, source_deletion_lost: ["runs"] });
      const state = async (id: string) => ((await pending(s.store, ctx(), { id })) as Any).status;
      expect(await state(onNote)).toBe("superseded");
      expect(await state(onDistance)).toBe("open");
      await replaysTheSame();
    },
    T,
  );
  it(
    "a candidate value that does not fit the new unit (a 16-digit km, 19 digits in m): the build fails, the earlier version current",
    async () => {
      const r1 = await w({
        table: "runs",
        intent: "insert",
        set: { distance: { value: "5", unit: "km" } },
      });
      const row = r1.ops[0].target.row as string;
      const ver = r1.ops[0].ver as string;
      // Two writes from the same ver: the second a candidate, never in a cell.
      await w({
        table: "runs",
        intent: "update",
        row,
        ver,
        set: { distance: { value: "6", unit: "km" } },
      });
      const c: Any = await w({
        table: "runs",
        intent: "update",
        row,
        ver,
        set: { distance: { value: "1000000000000000", unit: "km" } },
      });
      expect(c.pending?.[0]?.id).toBeDefined();
      const d: Any = await schemaDraft(s.store, ctx(), {
        document: { slot: "home", base_version: 1, timezone: "UTC", tables: [RUNS_M, BUDGET] },
      });
      const told: [string, string][] = [];
      const done: Any = await resolve(
        s.store,
        ctx(),
        { id: d.item.id, decision: "confirm", item_ver: d.item.item_ver } as never,
        { onMigrationFailed: (m, detail) => told.push([m, detail]) },
      );
      expect(done.schema).toEqual({
        switched: false,
        migration: { target_sv: 2, state: "failed", item: d.item.id },
      });
      // The host is told what failed: the table, row, field and kind, not the value.
      expect(told).toHaveLength(1);
      expect(told[0]?.[1]).toMatch(
        new RegExp(`table t1, row ${row}: field f1 .*\\(out_of_range\\)`),
      );
      expect(told[0]?.[1]).not.toContain("1000000000000000");
      // The item's detail says it too, worked out again as it is read (04-contract-types
      // `MigrationStatus`): by name, with the row and the kind, not the value.
      const detail: Any = await pending(s.store, ctx(), { id: d.item.id });
      expect(detail.migration).toEqual({
        target_sv: 2,
        state: "failed",
        item: d.item.id,
        failure: { table: "runs", field: "distance", row, reason: "out_of_range" },
      });
      expect(JSON.stringify(detail)).not.toContain("1000000000000000");
      expect(
        await one(
          "SELECT sv, state FROM schema_versions WHERE slot_id = (SELECT slot_id FROM schema_versions WHERE sv = 2) ORDER BY sv",
        ),
      ).toEqual([
        { sv: 1, state: "current" },
        { sv: 2, state: "failed" },
      ]);
      expect((await runs()).map((x: Any) => x.values.distance)).toEqual([
        { value: "6", unit: "km" },
      ]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "a rejected candidate's value that does not fit, the build taken up on opening: failed, the detail names table, row, field and kind, not the value",
    async () => {
      const r1 = await w({
        table: "runs",
        intent: "insert",
        set: { distance: { value: "5", unit: "km" } },
      });
      const row = r1.ops[0].target.row as string;
      const ver = r1.ops[0].ver as string;
      await w({
        table: "runs",
        intent: "update",
        row,
        ver,
        set: { distance: { value: "6", unit: "km" } },
      });
      const c: Any = await w({
        table: "runs",
        intent: "update",
        row,
        ver,
        set: { distance: { value: "1234567890123456", unit: "km" } },
      });
      const item = c.pending?.[0];
      // The candidate rejected: its item over, its value still in the log.
      await resolve(s.store, ctx(), {
        id: item.id,
        decision: "keep_effective",
        item_ver: item.item_ver,
      } as never);
      const slot = await draftMetres();
      await confirmOnly(slot, `m_${"V".repeat(16)}`);
      const r: Any[] = await resumeMigrations(s.store, { now: now() });
      expect(r.map((x) => [x.outcome, x.reason])).toEqual([["failed", "build_failed"]]);
      expect(r[0].detail).toMatch(
        new RegExp(`table t1, row ${row}: field f1 .*\\(out_of_range\\)`),
      );
      expect(r[0].detail).toMatch(
        new RegExp(`operation ${c.seq} \\(event \\d+, sources s_\\w+\\)`),
      );
      expect(r[0].detail).not.toContain("1234567890123456");
      expect((await runs()).map((x: Any) => x.values.distance)).toEqual([
        { value: "6", unit: "km" },
      ]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "the confirmation sent again: the receipt gives how the migration ended, a switch or a failure",
    async () => {
      await w({ table: "runs", intent: "insert", set: { distance: { value: "5", unit: "km" } } });
      const d: Any = await schemaDraft(s.store, ctx(), {
        document: { slot: "home", base_version: 1, timezone: "UTC", tables: [RUNS_M] },
      });
      const confirm = () =>
        resolve(s.store, ctx(), {
          id: d.item.id,
          decision: "confirm",
          item_ver: d.item.item_ver,
          idempotency_key: "confirm-1",
        } as never) as Promise<Any>;
      expect((await confirm()).schema).toEqual({
        switched: true,
        sv: 2,
        source_deletion_lost: ["runs"],
      });
      const again = await confirm();
      expect([again.replayed, again.schema]).toEqual([
        true,
        { switched: true, sv: 2, source_deletion_lost: ["runs"] },
      ]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "a confirmation whose build meets a retried error: the call ends with it; sent again, the build runs once more, and a build not over reads building",
    async () => {
      await w({ table: "runs", intent: "insert", set: { distance: { value: "5", unit: "km" } } });
      const d: Any = await schemaDraft(s.store, ctx(), {
        document: { slot: "home", base_version: 1, timezone: "UTC", tables: [RUNS_M] },
      });
      // The store, with its third write transaction of a call (the confirmation, the build's count,
      // the build)
      // replaced: thrown with a retried SQLSTATE, or left undone as if still running elsewhere.
      let writes = 0;
      let builds = 0;
      const second = (how: "oom" | "undone" | "run") =>
        new Proxy(s.store, {
          get(t, k) {
            const v = Reflect.get(t, k, t);
            if (k !== "write") return typeof v === "function" ? v.bind(t) : v;
            return (fn: (tx: unknown) => Promise<unknown>) => {
              if (++writes !== 3 || how === "run") return t.write(fn as never);
              builds++;
              if (how === "oom")
                return Promise.reject(
                  Object.assign(new Error("out of memory"), { sqlState: "53200" }),
                );
              return Promise.resolve({ outcome: "none" });
            };
          },
        });
      const confirm = (how: "oom" | "undone" | "run") => {
        writes = 0;
        return resolve(second(how), ctx(), {
          id: d.item.id,
          decision: "confirm",
          item_ver: d.item.item_ver,
          idempotency_key: "confirm-3",
        } as never) as Promise<Any>;
      };
      // The confirmation is recorded; the build after it meets out of memory, and the call ends with it.
      expect(await confirm("oom").catch((e: Any) => ({ sqlState: e.sqlState }))).toEqual({
        sqlState: "53200",
      });
      expect(await one("SELECT state FROM migrations")).toEqual([{ state: "started" }]);
      // Sent again: replayed, and the build runs once more; not over, the receipt reads building.
      const building: Any = await confirm("undone");
      expect(builds).toBe(2);
      expect([building.replayed, building.schema]).toEqual([
        true,
        { switched: false, migration: { target_sv: 2, state: "building", item: d.item.id } },
      ]);
      // Sent again once more, the build goes through: switched.
      const done: Any = await confirm("run");
      expect([done.replayed, done.schema]).toEqual([
        true,
        { switched: true, sv: 2, source_deletion_lost: ["runs"] },
      ]);
      expect((await runs()).map((x: Any) => x.values.distance)).toEqual([
        { value: "5000", unit: "m" },
      ]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "a confirmation whose build fails: the receipt says the migration failed, and so does the same confirmation sent again",
    async () => {
      await w({
        table: "runs",
        intent: "insert",
        set: { distance: { value: "99999999999999.999", unit: "km" } },
      });
      const d: Any = await schemaDraft(s.store, ctx(), {
        document: {
          slot: "home",
          base_version: 1,
          timezone: "UTC",
          tables: [{ ...RUNS_M, fields: [{ ...RUNS_M.fields[0], unit: "cm" }, RUNS_M.fields[1]] }],
        },
      });
      const confirm = () =>
        resolve(s.store, ctx(), {
          id: d.item.id,
          decision: "confirm",
          item_ver: d.item.item_ver,
          idempotency_key: "confirm-2",
        } as never) as Promise<Any>;
      const failed = {
        switched: false,
        migration: { target_sv: 2, state: "failed", item: d.item.id },
      };
      expect((await confirm()).schema).toEqual(failed);
      expect((await confirm()).schema).toEqual(failed);
      await replaysTheSame();
    },
    T,
  );
});

/** Drafts `tables` on version 1 and confirms it; returns the confirmation's receipt. */
async function confirmed(tables: unknown[]): Promise<Any> {
  const d: Any = await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: 1, timezone: "UTC", tables },
  });
  expect(d.outcome).toBe("pending");
  return resolve(s.store, ctx(), {
    id: d.item.id,
    decision: "confirm",
    item_ver: d.item.item_ver,
  } as never);
}
const budget = (): Promise<Any[]> =>
  query(s.store, ctx(), { table: "budget", valid_during: ["2026-01-01", null] } as never).then(
    (r: Any) => r.rows,
  );

describe("each kind of change on a written table, confirmed: the new table as worked out by hand, and replayed the same", () => {
  /** Two runs: 5.123 km "easy", 10 km with no note. */
  async function twoRuns() {
    await w({
      table: "runs",
      intent: "insert",
      set: { distance: { value: "5.123", unit: "km" }, note: "easy" },
    });
    await w({ table: "runs", intent: "insert", set: { distance: { value: "10", unit: "km" } } });
  }
  const runRows = async () =>
    (await runs())
      .map((x: Any) => x.values)
      .sort((a: Any, b: Any) => Number(a.distance.value) - Number(b.distance.value));

  it(
    "an optional field added: every row has it empty",
    async () => {
      await twoRuns();
      const r = await confirmed([
        {
          ...RUNS,
          fields: [...RUNS.fields, { name: "shoe", type: "text", description: "which shoe" }],
        },
      ]);
      expect(r.schema).toEqual({ switched: true, sv: 2 });
      expect(await runRows()).toEqual([
        { distance: { value: "5.123", unit: "km" }, note: "easy", shoe: null },
        { distance: { value: "10", unit: "km" }, note: null, shoe: null },
      ]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "a required field added with a constant: every row filled",
    async () => {
      await twoRuns();
      const r = await confirmed([
        {
          ...RUNS,
          fields: [
            ...RUNS.fields,
            {
              name: "who",
              type: "text",
              required: true,
              description: "whose",
              backfill: { const: "me" },
            },
          ],
        },
      ]);
      expect(r.schema).toEqual({ switched: true, sv: 2, source_deletion_lost: ["runs"] });
      expect((await runRows()).map((x: Any) => x.who)).toEqual(["me", "me"]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "a field dropped: gone from every row",
    async () => {
      await twoRuns();
      const r = await confirmed([{ ...RUNS, fields: [RUNS.fields[0]], drop_fields: ["note"] }]);
      expect(r.schema).toEqual({ switched: true, sv: 2, source_deletion_lost: ["runs"] });
      expect(await runRows()).toEqual([
        { distance: { value: "5.123", unit: "km" } },
        { distance: { value: "10", unit: "km" } },
      ]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "a unit changed within its dimension: every value converted",
    async () => {
      await twoRuns();
      const r = await confirmed([RUNS_M]);
      expect(r.schema).toEqual({ switched: true, sv: 2, source_deletion_lost: ["runs"] });
      expect((await runRows()).map((x: Any) => x.distance)).toEqual([
        { value: "5123", unit: "m" },
        { value: "10000", unit: "m" },
      ]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "a precision cut: every value rounded",
    async () => {
      await twoRuns();
      const r = await confirmed([
        { ...RUNS, fields: [{ ...RUNS.fields[0], scale: 1 }, RUNS.fields[1]] },
      ]);
      expect(r.schema).toEqual({ switched: true, sv: 2, source_deletion_lost: ["runs"] });
      expect((await runRows()).map((x: Any) => x.distance)).toEqual([
        { value: "5.1", unit: "km" },
        { value: "10", unit: "km" },
      ]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "a state table's constraint tightened with a constant: the stretch breaking it filled, the rest kept",
    async () => {
      const b = await w({
        table: "budget",
        intent: "insert",
        valid_from: "2026-10-01",
        set: { amount: "100" },
      });
      await w({
        table: "budget",
        intent: "update",
        entity: b.ops[0].target.entity,
        ver: b.ops[0].ver,
        valid_from: "2026-11-01",
        set: { amount: "90.5" },
      });
      const r = await confirmed([
        {
          ...BUDGET,
          fields: [{ ...BUDGET.fields[0], min: 95, backfill: { const: "95" } }, BUDGET.fields[1]],
        },
      ]);
      expect(r.schema).toEqual({ switched: true, sv: 2, source_deletion_lost: ["budget"] });
      expect((await budget()).map((x: Any) => [x.valid_from, x.valid_to, x.values.amount])).toEqual(
        [
          ["2026-10-01", "2026-11-01", "100"],
          ["2026-11-01", null, "95"],
        ],
      );
      await replaysTheSame();
    },
    T,
  );
  it(
    "a timeless and a state table tightened with a constant in one migration: no placeholder left, replayed the same",
    async () => {
      await twoRuns();
      const b = await w({
        table: "budget",
        intent: "insert",
        valid_from: "2026-10-01",
        set: { amount: "100" },
      });
      await w({
        table: "budget",
        intent: "update",
        entity: b.ops[0].target.entity,
        ver: b.ops[0].ver,
        valid_from: "2026-11-01",
        set: { amount: "90.5" },
      });
      const r = await confirmed([
        {
          ...RUNS,
          fields: [
            { ...RUNS.fields[0], min: 6, backfill: { const: { value: "6", unit: "km" } } },
            RUNS.fields[1],
          ],
        },
        {
          ...BUDGET,
          fields: [{ ...BUDGET.fields[0], min: 95, backfill: { const: "95" } }, BUDGET.fields[1]],
        },
      ]);
      expect(r.schema).toEqual({ switched: true, sv: 2 });
      // The run of 5.123 km breaks the bound: its carried cell is closed at the switch.
      expect((await runRows()).map((x: Any) => x.distance)).toEqual([
        { value: "6", unit: "km" },
        { value: "10", unit: "km" },
      ]);
      expect((await budget()).map((x: Any) => [x.valid_from, x.valid_to, x.values.amount])).toEqual(
        [
          ["2026-10-01", "2026-11-01", "100"],
          ["2026-11-01", null, "95"],
        ],
      );
      // Every numeric column of every table of version 2, the placeholder nowhere.
      const cols = await one<{ t: string; c: string }>(
        `SELECT table_name AS t, column_name AS c FROM information_schema.columns
         WHERE table_name LIKE 't\\_t%\\_v2%' AND data_type IN ('bigint', 'integer', 'numeric')
         ORDER BY 1, 2`,
      );
      expect(new Set(cols.map((x) => x.t))).toEqual(
        new Set(["t_t1_v2", "t_t1_v2__ver", "t_t2_v2", "t_t2_v2__ver"]),
      );
      expect(cols.map((x) => `${x.t}.${x.c}`)).toEqual(
        expect.arrayContaining(["t_t1_v2__ver.rec_to", "t_t2_v2__ver.rec_to"]),
      );
      const left = await one<{ n: number }>(
        cols
          .map(
            (x) => `SELECT count(*)::int AS n FROM "${x.t}" WHERE "${x.c}" = ${SWITCH_PLACEHOLDER}`,
          )
          .join(" UNION ALL "),
      );
      expect(left.reduce((a, x) => a + x.n, 0)).toBe(0);
      // The closed cells of both tables name the switch's operation.
      const [op] = await one<{ op: number }>(
        "SELECT max(coalesce(op, seq))::int AS op FROM log_events WHERE type = 'schema.switched'",
      );
      for (const t of ["t_t1_v2__ver", "t_t2_v2__ver"])
        expect(
          (
            await one<{ rec_to: number }>(
              `SELECT DISTINCT rec_to::int AS rec_to FROM "${t}" WHERE rec_to >= $1`,
              [op?.op],
            )
          ).map((x) => x.rec_to),
        ).toEqual([op?.op]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "two migrations in turn, each confirmed: metres, then whole metres",
    async () => {
      await twoRuns();
      expect((await confirmed([RUNS_M])).schema).toEqual({
        switched: true,
        sv: 2,
        source_deletion_lost: ["runs"],
      });
      const d: Any = await schemaDraft(s.store, ctx(), {
        document: {
          slot: "home",
          base_version: 2,
          timezone: "UTC",
          tables: [{ ...RUNS_M, fields: [{ ...RUNS_M.fields[0], scale: 0 }, RUNS_M.fields[1]] }],
        },
      });
      const r: Any = await resolve(s.store, ctx(), {
        id: d.item.id,
        decision: "confirm",
        item_ver: d.item.item_ver,
      } as never);
      expect(r.schema).toEqual({ switched: true, sv: 3, source_deletion_lost: ["runs"] });
      expect((await runRows()).map((x: Any) => x.distance)).toEqual([
        { value: "5123", unit: "m" },
        { value: "10000", unit: "m" },
      ]);
      await replaysTheSame();
    },
    T,
  );
});

describe("a build that fails: recorded in a write transaction of its own, the earlier version current", () => {
  const startMetres = async (id: string) => {
    await w({ table: "runs", intent: "insert", set: { distance: { value: "5", unit: "km" } } });
    const slot = await draftMetres();
    await confirmOnly(slot, id);
    return slot;
  };
  const leftAsItWas = async (slot: string) => {
    expect(
      await one("SELECT sv, state FROM schema_versions WHERE slot_id = $1 ORDER BY sv", [slot]),
    ).toEqual([
      { sv: 1, state: "current" },
      { sv: 2, state: "failed" },
    ]);
    expect(await one("SELECT tablename FROM pg_tables WHERE tablename LIKE 't_t1_v2%'")).toEqual(
      [],
    );
    expect((await runs()).map((x: Any) => x.values.distance)).toEqual([{ value: "5", unit: "km" }]);
    expect(await resumeMigrations(s.store, { now: now() })).toEqual([]);
    // The tenant still takes writes, at the earlier version.
    const w2: Any = await w({
      table: "runs",
      intent: "insert",
      set: { distance: { value: "6", unit: "km" } },
    });
    expect(w2.ops[0].fields.distance.result).toBe("applied");
  };

  for (const point of ["versions", "positions", "build", "switch"] as const)
    it(
      `a statement of the build failing (division by zero) at ${point}: build_failed`,
      async () => {
        const slot = await startMetres(`m_${"5".repeat(15)}${point.length}`);
        const r = await resumeMigrations(s.store, {
          now: now(),
          testing: { at: (p) => (p === point ? "SELECT 1/0" : undefined) },
        });
        expect(r.map((x: Any) => [x.outcome, x.reason])).toEqual([["failed", "build_failed"]]);
        await leftAsItWas(slot);
        await replaysTheSame();
      },
      T,
    );
  it(
    "a rebuilt table that does not match its check (tampered): verify_failed",
    async () => {
      const slot = await startMetres(`m_${"6".repeat(16)}`);
      const r = await resumeMigrations(s.store, {
        now: now(),
        testing: {
          checks: (c) =>
            Object.fromEntries(
              Object.entries(c).map(([k, v]) => [k, { ...(v as Any), rows: (v as Any).rows + 1 }]),
            ),
        },
      });
      expect(r.map((x: Any) => [x.outcome, x.reason])).toEqual([["failed", "verify_failed"]]);
      await leftAsItWas(slot);
      await replaysTheSame();
    },
    T,
  );
  it(
    "an error that is not the build failing (a statement timeout): deferred, the migration still started, taken up later",
    async () => {
      await startMetres(`m_${"7".repeat(16)}`);
      const timeout = "DO $$ BEGIN RAISE EXCEPTION 'timed out' USING ERRCODE = '57014'; END $$";
      const r = await resumeMigrations(s.store, {
        now: now(),
        testing: { at: (p) => (p === "positions" ? timeout : undefined) },
      });
      expect(r.map((x: Any) => [x.outcome, x.sqlState])).toEqual([["deferred", "57014"]]);
      expect(await one("SELECT state FROM migrations")).toEqual([{ state: "started" }]);
      // The tenant serves on its earlier version meanwhile.
      expect((await runs()).map((x: Any) => x.values.distance)).toEqual([
        { value: "5", unit: "km" },
      ]);
      const later = await resumeMigrations(s.store, { now: now() });
      expect(later.map((x: Any) => x.outcome)).toEqual(["switched"]);
      // Counted once before; cleared with the switch.
      expect(await one("SELECT task FROM task_cursors")).toEqual([]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "a retried error that keeps coming back (out of memory): deferred twice, the third time the build fails",
    async () => {
      const slot = await startMetres(`m_${"8".repeat(16)}`);
      const oom = "DO $$ BEGIN RAISE EXCEPTION 'out of memory' USING ERRCODE = '53200'; END $$";
      const attempt = () =>
        resumeMigrations(s.store, {
          now: now(),
          testing: { at: (p) => (p === "build" ? oom : undefined) },
        });
      expect((await attempt()).map((x: Any) => [x.outcome, x.sqlState])).toEqual([
        ["deferred", "53200"],
      ]);
      expect((await attempt()).map((x: Any) => [x.outcome, x.sqlState])).toEqual([
        ["deferred", "53200"],
      ]);
      expect((await attempt()).map((x: Any) => [x.outcome, x.reason])).toEqual([
        ["failed", "build_failed"],
      ]);
      expect(await one("SELECT task FROM task_cursors")).toEqual([]);
      await leftAsItWas(slot);
      await replaysTheSame();
    },
    T,
  );
  it(
    "the store's own error carrying the server's SQLSTATE (connection_lost, 57P01), three times: not counted, the migration still started",
    async () => {
      await startMetres(`m_${"9".repeat(16)}`);
      // The build's write transaction (each step's second, after the count) ends as the server
      // shuts down; the count is given back.
      const failingOver = () => {
        let writes = 0;
        return new Proxy(s.store, {
          get(t, k) {
            const v = Reflect.get(t, k, t);
            if (k !== "write") return typeof v === "function" ? v.bind(t) : v;
            return (fn: (tx: unknown) => Promise<unknown>) =>
              ++writes === 2
                ? Promise.reject(
                    Object.assign(
                      new Error("terminating connection due to administrator command"),
                      {
                        code: "connection_lost",
                        sqlState: "57P01",
                      },
                    ),
                  )
                : t.write(fn as never);
          },
        });
      };
      for (let i = 0; i < 3; i++)
        expect(
          (await resumeMigrations(failingOver(), { now: now() })).map((x: Any) => [
            x.outcome,
            x.sqlState,
          ]),
        ).toEqual([["deferred", "57P01"]]);
      expect(await one("SELECT state FROM migrations")).toEqual([{ state: "started" }]);
      expect(await one("SELECT task FROM task_cursors")).toEqual([]);
      expect((await resumeMigrations(s.store, { now: now() })).map((x: Any) => x.outcome)).toEqual([
        "switched",
      ]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "a build the process does not come back from, three times: counted each time; the fourth opening records the failure and serves",
    async () => {
      const slot = await startMetres(`m_${"C".repeat(16)}`);
      // A crash in the build: the count is written, and nothing after it lands.
      const crashing = () => {
        let writes = 0;
        return new Proxy(s.store, {
          get(t, k) {
            const v = Reflect.get(t, k, t);
            if (k !== "write") return typeof v === "function" ? v.bind(t) : v;
            return (fn: (tx: unknown) => Promise<unknown>) =>
              ++writes === 1
                ? t.write(fn as never)
                : Promise.reject(Object.assign(new Error("gone"), { code: "connection_lost" }));
          },
        });
      };
      for (let i = 1; i <= 3; i++) {
        await resumeMigrations(crashing(), { now: now() });
        expect(await one("SELECT cursor FROM task_cursors")).toEqual([{ cursor: String(i) }]);
      }
      // The fourth opening builds no more: the failure, the count cleared, the tenant serving.
      expect(
        (await resumeMigrations(s.store, { now: now() })).map((x: Any) => [x.outcome, x.reason]),
      ).toEqual([["failed", "build_failed"]]);
      expect(await one("SELECT task FROM task_cursors")).toEqual([]);
      await leftAsItWas(slot);
      await replaysTheSame();
    },
    T,
  );
  it(
    "a build that ends with the service stopping: retried, and its count kept",
    async () => {
      await startMetres(`m_${"S".repeat(16)}`);
      // The build's write transaction (each step's second, after the count) ends as the service stops.
      const stopping = () => {
        let writes = 0;
        return new Proxy(s.store, {
          get(t, k) {
            const v = Reflect.get(t, k, t);
            if (k !== "write") return typeof v === "function" ? v.bind(t) : v;
            return (fn: (tx: unknown) => Promise<unknown>) =>
              ++writes === 2
                ? Promise.reject(Object.assign(new Error("stopping"), { code: "stopping" }))
                : t.write(fn as never);
          },
        });
      };
      expect(
        (await resumeMigrations(stopping(), { now: now() })).map((x: Any) => x.outcome),
      ).toEqual(["deferred"]);
      expect(await one("SELECT cursor FROM task_cursors")).toEqual([{ cursor: "1" }]);
      expect(await one("SELECT state FROM migrations")).toEqual([{ state: "started" }]);
    },
    T,
  );
  // A write refused because an import in another process sealed the tenant (02-architecture §7
  // «Lock and format check»): only PostgreSQL seals, so the refusal is the store's error as it raises it.
  const sealedRefusal = () =>
    Object.assign(new Error("the tenant is sealed by an import in progress"), {
      code: "tenant_sealed",
    });
  const sealedFrom = (n: number) => {
    let writes = 0;
    return new Proxy(s.store, {
      get(t, k) {
        const v = Reflect.get(t, k, t);
        if (k !== "write") return typeof v === "function" ? v.bind(t) : v;
        return (fn: (tx: unknown) => Promise<unknown>) =>
          ++writes >= n ? Promise.reject(sealedRefusal()) : t.write(fn as never);
      },
    });
  };
  it(
    "a tenant sealed before opening: the migration deferred, nothing counted, the tenant serving reads; taken up once the seal is gone",
    async () => {
      await startMetres(`m_${"X".repeat(16)}`);
      const r = await resumeMigrations(sealedFrom(1), { now: now() });
      expect(r.map((x: Any) => [x.outcome, x.sqlState])).toEqual([["deferred", undefined]]);
      expect(await one("SELECT state FROM migrations")).toEqual([{ state: "started" }]);
      expect(await one("SELECT task FROM task_cursors")).toEqual([]);
      expect((await runs()).map((x: Any) => x.values.distance)).toEqual([
        { value: "5", unit: "km" },
      ]);
      expect((await resumeMigrations(s.store, { now: now() })).map((x: Any) => x.outcome)).toEqual([
        "switched",
      ]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "a tenant sealed between the count and the build: deferred, no failure recorded, the count given back",
    async () => {
      await startMetres(`m_${"W".repeat(16)}`);
      // The count lands; the build and anything after it is refused, the count given back too.
      let writes = 0;
      const sealedAfterCount = new Proxy(s.store, {
        get(t, k) {
          const v = Reflect.get(t, k, t);
          if (k !== "write") return typeof v === "function" ? v.bind(t) : v;
          return (fn: (tx: unknown) => Promise<unknown>) =>
            ++writes === 2 ? Promise.reject(sealedRefusal()) : t.write(fn as never);
        },
      });
      const r = await resumeMigrations(sealedAfterCount, { now: now() });
      expect(r.map((x: Any) => x.outcome)).toEqual(["deferred"]);
      expect(await one("SELECT state FROM migrations")).toEqual([{ state: "started" }]);
      expect(await one("SELECT task FROM task_cursors")).toEqual([]);
      expect((await resumeMigrations(s.store, { now: now() })).map((x: Any) => x.outcome)).toEqual([
        "switched",
      ]);
      await replaysTheSame();
    },
    T,
  );
});

describe("two slots' migrations started together", () => {
  it(
    "each step builds the migration it is given, in either order",
    async () => {
      await w({ table: "runs", intent: "insert", set: { distance: { value: "5", unit: "km" } } });
      const a = await draftMetres();
      // A second slot with a table of its own, written.
      await schemaDraft(s.store, ctx(), {
        document: {
          slot: "work",
          base_version: null,
          timezone: "UTC",
          tables: [{ ...RUNS, name: "laps", description: "laps" }],
        },
      });
      await w({ table: "laps", intent: "insert", set: { distance: { value: "2", unit: "km" } } });
      await schemaDraft(s.store, ctx(), {
        document: {
          slot: "work",
          base_version: 1,
          timezone: "UTC",
          tables: [{ ...RUNS_M, name: "laps", description: "laps" }],
        },
      });
      const [b] = await one<{ slot_id: string }>(
        "SELECT slot_id FROM schema_versions WHERE sv = 2 AND state = 'pending' AND slot_id <> $1",
        [a],
      );
      const idA = `m_${"A".repeat(16)}`;
      const idB = `m_${"B".repeat(16)}`;
      await confirmOnly(a, idA);
      await confirmOnly((b as { slot_id: string }).slot_id, idB);
      // B first, then A: each one its own.
      expect(await migrationStep(s.store, { id: idB, now: now() })).toMatchObject({
        outcome: "switched",
        migration: idB,
        to: 2,
      });
      expect(await one("SELECT id, state FROM migrations ORDER BY id")).toEqual([
        { id: idA, state: "started" },
        { id: idB, state: "switched" },
      ]);
      expect(await migrationStep(s.store, { id: idA, now: now() })).toMatchObject({
        outcome: "switched",
        migration: idA,
      });
      expect((await runs()).map((x: Any) => x.values.distance)).toEqual([
        { value: "5000", unit: "m" },
      ]);
      await replaysTheSame();
    },
    T,
  );
});

describe("a confirmation whose build did not run", () => {
  it(
    "the confirmation sent again builds and switches it",
    async () => {
      await w({ table: "runs", intent: "insert", set: { distance: { value: "5", unit: "km" } } });
      const slot = await draftMetres();
      // The confirmation logged, its build not run (a crash between the two).
      await confirmOnly(slot, `m_${"9".repeat(16)}`);
      const item = (
        await one<{ id: string }>("SELECT id FROM pending_items WHERE type = 'schema_change'")
      )[0] as { id: string };
      const d: Any = await pending(s.store, ctx(), { id: item.id });
      expect(d.migration).toEqual({ target_sv: 2, state: "building", item: item.id });
      const again: Any = await resolve(s.store, ctx(), {
        id: item.id,
        decision: "confirm",
        item_ver: d.item_ver,
      } as never);
      expect(again.schema).toEqual({ switched: true, sv: 2, source_deletion_lost: ["runs"] });
      expect((await runs()).map((x: Any) => x.values.distance)).toEqual([
        { value: "5000", unit: "m" },
      ]);
      await replaysTheSame();
    },
    T,
  );
});

describe("a write sent while a migration builds", () => {
  it(
    "queues behind the build and lands after the switch, in the new version's table",
    async () => {
      await w({ table: "runs", intent: "insert", set: { distance: { value: "5", unit: "km" } } });
      const slot = await draftMetres();
      await confirmOnly(slot, `m_${"Q".repeat(16)}`);
      let release = () => {};
      const gate = new Promise<void>((r) => {
        release = r;
      });
      let paused = () => {};
      const reached = new Promise<void>((r) => {
        paused = r;
      });
      const building = resumeMigrations(s.store, {
        now: now(),
        testing: {
          pause: async (p) => {
            if (p !== "build") return;
            paused();
            await gate;
          },
        },
      });
      await reached;
      // Sent while the build holds the tenant's writer: it waits.
      let landed = false;
      const late = w({
        table: "runs",
        intent: "insert",
        set: { distance: { value: "2", unit: "km" } },
      }).then((r: Any) => {
        landed = true;
        return r;
      });
      await new Promise((r) => setTimeout(r, 200));
      expect(landed).toBe(false);
      release();
      expect((await building).map((x: Any) => x.outcome)).toEqual(["switched"]);
      const r: Any = await late;
      const [sw] = await one<{ seq: unknown }>(
        "SELECT seq FROM log_events WHERE type = 'schema.switched' ORDER BY seq DESC LIMIT 1",
      );
      expect(Number(r.seq)).toBeGreaterThan(Number((sw as { seq: unknown }).seq));
      expect(
        (await runs())
          .map((x: Any) => x.values.distance)
          .sort((a: Any, b: Any) => Number(a.value) - Number(b.value)),
      ).toEqual([
        { value: "2000", unit: "m" },
        { value: "5000", unit: "m" },
      ]);
      await replaysTheSame();
    },
    T,
  );
});

describe("a constraint tightened without a backfill, broken by a write between the confirmation and the build", () => {
  it(
    "the build counts the positions again and fails (build_failed), the earlier version current",
    async () => {
      await w({
        table: "budget",
        intent: "insert",
        valid_from: "2026-09-01",
        set: { amount: "100" },
      });
      // Version 2: the amount at least 95, no backfill; nothing breaks it at the draft.
      const d: Any = await schemaDraft(s.store, ctx(), {
        document: {
          slot: "home",
          base_version: 1,
          timezone: "UTC",
          tables: [
            RUNS,
            { ...BUDGET, fields: [{ ...BUDGET.fields[0], min: 95 }, BUDGET.fields[1]] },
          ],
        },
      });
      expect(d.outcome).toBe("pending");
      const [v] = await one<{ slot_id: string }>(
        "SELECT slot_id FROM schema_versions WHERE sv = 2 AND state = 'pending'",
      );
      await confirmOnly((v as { slot_id: string }).slot_id, `m_${"T".repeat(16)}`);
      // Written at the earlier version before the build: valid there, breaks the new bound.
      await w({
        table: "budget",
        intent: "insert",
        valid_from: "2026-10-01",
        set: { amount: "10" },
      });
      const r = await resumeMigrations(s.store, { now: now() });
      expect(r.map((x: Any) => [x.outcome, x.reason])).toEqual([["failed", "build_failed"]]);
      expect(await one("SELECT sv, state FROM schema_versions ORDER BY sv")).toEqual([
        { sv: 1, state: "current" },
        { sv: 2, state: "failed" },
      ]);
      expect((await budget()).map((x: Any) => x.values.amount).sort()).toEqual(["10", "100"]);
      await replaysTheSame();
    },
    T,
  );
});

describe("a table compiled as never written, written between the confirmation and the build", () => {
  it(
    "the build finds it written and fails (build_failed), the earlier version current",
    async () => {
      await w({ table: "runs", intent: "insert", set: { distance: { value: "5", unit: "km" } } });
      // One draft: the runs in metres (written, rebuilt), and the budget's note dropped (never
      // written: compiled as such, nothing to lose).
      const d: Any = await schemaDraft(s.store, ctx(), {
        document: {
          slot: "home",
          base_version: 1,
          timezone: "UTC",
          tables: [
            RUNS_M,
            {
              ...BUDGET,
              fields: [BUDGET.fields[0]],
              drop_fields: ["note"],
            },
          ],
        },
      });
      expect(d.outcome).toBe("pending");
      expect(d.changes.some((c: Any) => c.as_never_written === true)).toBe(true);
      const [v] = await one<{ slot_id: string }>(
        "SELECT slot_id FROM schema_versions WHERE sv = 2 AND state = 'pending'",
      );
      await confirmOnly((v as { slot_id: string }).slot_id, `m_${"N".repeat(16)}`);
      // Written at the earlier version before the build.
      await w({
        table: "budget",
        intent: "insert",
        valid_from: "2026-10-01",
        set: { amount: "12.5", note: "kept" },
      });
      const r = await resumeMigrations(s.store, { now: now() });
      expect(r.map((x: Any) => [x.outcome, x.reason])).toEqual([["failed", "build_failed"]]);
      expect(await one("SELECT state FROM migrations")).toEqual([{ state: "failed" }]);
      expect((await runs()).map((x: Any) => x.values.distance)).toEqual([
        { value: "5", unit: "km" },
      ]);
      expect((await budget()).map((x: Any) => [x.values.amount, x.values.note])).toEqual([
        ["12.5", "kept"],
      ]);
      await replaysTheSame();
    },
    T,
  );
});

describe("a key field of external_key on a table written, its constraint tightened", () => {
  const MEALS = (values: string[], backfill?: string) => ({
    name: "meals",
    kind: "base",
    description: "a meal",
    time: { type: "none" },
    fields: [
      {
        name: "origin",
        type: "enum",
        values,
        description: "the source",
        ...(backfill !== undefined ? { backfill: { const: backfill } } : {}),
      },
      { name: "external_id", type: "text", description: "its ID there" },
      { name: "energy", type: "integer", description: "kcal" },
    ],
    external_key: ["origin", "external_id"],
  });
  it(
    "an enum value removed, backfilled into another in use: refused when compiled, not two rows on one key",
    async () => {
      await schemaDraft(s.store, ctx(), {
        document: {
          slot: "food",
          base_version: null,
          timezone: "UTC",
          tables: [MEALS(["a", "b"])],
        },
      });
      for (const [o, e] of [
        ["a", 100],
        ["b", 200],
      ] as const)
        await write(s.store, ctx(), {
          sv: 1,
          evidence: [{ kind: "user_message", text: `meal ${o}` }],
          ops: [
            {
              table: "meals",
              intent: "update",
              external_key: { origin: o, external_id: "x1" },
              set: { energy: e },
            },
          ],
        } as never);
      const r: Any = await schemaDraft(s.store, ctx(), {
        document: { slot: "food", base_version: 1, timezone: "UTC", tables: [MEALS(["a"], "a")] },
      }).catch((e: Any) => ({ code: e.code, detail: e.detail }));
      expect(r).toMatchObject({
        code: "not_in_this_version",
        detail: { reason: "table_written", param: "tables/0/fields/0/values" },
      });
      expect(await one("SELECT key_values FROM external_keys ORDER BY key_values")).toEqual([
        { key_values: '["a","x1"]' },
        { key_values: '["b","x1"]' },
      ]);
    },
    T,
  );
});

describe("the same idempotency key with other content: the checks of step 1 first (04-write-and-read «The order of judgement»)", () => {
  const first = {
    sv: 1,
    evidence: [{ kind: "user_message", text: "an easy run" }],
    idempotency_key: "k-reuse",
    ops: [{ table: "runs", intent: "insert", set: { distance: { value: "5", unit: "km" } } }],
  };
  const outcome = (p: Promise<unknown>) =>
    p.then(
      (r: Any) => ({ replayed: r.replayed }),
      (e: Any) => ({ code: e.code, reason: e.detail?.reason }),
    );
  const again = async (params: unknown) => {
    await write(s.store, ctx(), first as never);
    return outcome(write(s.store, ctx(), params as never));
  };
  it(
    "an unknown table: unknown_table, not idempotency_key_reuse",
    async () => {
      expect(
        await again({ ...first, ops: [{ table: "nope", intent: "insert", set: {} }] }),
      ).toEqual({ code: "unknown_table", reason: undefined });
    },
    T,
  );
  it(
    "a value in a unit of another dimension: validation_failed",
    async () => {
      expect(
        await again({
          ...first,
          ops: [{ table: "runs", intent: "insert", set: { distance: { value: "5", unit: "kg" } } }],
        }),
      ).toEqual({ code: "validation_failed", reason: "write" });
    },
    T,
  );
  it(
    "an sv the slot does not have: malformed",
    async () => {
      expect(await again({ ...first, sv: 9 })).toEqual({
        code: "invalid_argument",
        reason: "malformed",
      });
    },
    T,
  );
  it(
    "the same content with a malformed task (empty, not a string): malformed, not a replay",
    async () => {
      expect(await again({ ...first, task: "" })).toEqual({
        code: "invalid_argument",
        reason: "malformed",
      });
      expect(await outcome(write(s.store, ctx(), { ...first, task: 5 } as never))).toEqual({
        code: "invalid_argument",
        reason: "malformed",
      });
    },
    T,
  );
  it(
    "a write with no key, sent again with an idempotency_key that is not a string (a number, null, an object): malformed, not a replay",
    async () => {
      const { idempotency_key: _, ...keyless } = first;
      await write(s.store, ctx(), keyless as never);
      for (const key of [5, null, { k: "v" }])
        expect(
          await write(s.store, ctx(), { ...keyless, idempotency_key: key } as never).then(
            (r: Any) => ({ replayed: r.replayed }),
            (e: Any) => ({ code: e.code, reason: e.detail?.reason, param: e.detail?.param }),
          ),
        ).toEqual({ code: "invalid_argument", reason: "malformed", param: "idempotency_key" });
    },
    T,
  );
  it(
    "the same content: replayed; other valid content: idempotency_key_reuse",
    async () => {
      expect(await again(first)).toEqual({ replayed: true });
      expect(
        await outcome(
          write(s.store, ctx(), {
            ...first,
            ops: [
              { table: "runs", intent: "insert", set: { distance: { value: "6", unit: "km" } } },
            ],
          } as never),
        ),
      ).toEqual({ code: "invalid_argument", reason: "idempotency_key_reuse" });
    },
    T,
  );
});

describe("a request sent again across a switch that dropped its field: its first receipt", () => {
  /** A write of a run with a note, as sent: with `key` as its idempotency key, or none. */
  const sent = (key?: string, more: Record<string, unknown> = {}) => ({
    sv: 1,
    evidence: [{ kind: "user_message", text: "an easy run" }],
    ...(key !== undefined ? { idempotency_key: key } : {}),
    ops: [
      {
        table: "runs",
        intent: "insert",
        set: { distance: { value: "5", unit: "km" }, note: "easy" },
        ...more,
      },
    ],
  });
  const dropNote = () => confirmed([{ ...RUNS, fields: [RUNS.fields[0]], drop_fields: ["note"] }]);
  const firstOf = (r: Any) => {
    const { replayed: _, ...rest } = r;
    return rest;
  };

  it(
    "at an earlier sv after a switch that rebuilt its table: replayed as it was, its ver included",
    async () => {
      await w({ table: "runs", intent: "insert", set: { distance: { value: "1", unit: "km" } } });
      await confirmed([RUNS_M, BUDGET]);
      const request = {
        ...sent(),
        ops: [{ ...sent().ops[0], set: { distance: { value: "5", unit: "km" } } }],
      };
      const first: Any = await write(s.store, ctx(), request as never);
      expect(first.ops[0].ver).toBeDefined();
      const again: Any = await write(s.store, ctx(), request as never);
      // Warnings are not given on a replay (04-contract §14 «What a replay returns»): the rest as it was.
      const { warnings, ...rest } = first;
      expect(warnings).toBeDefined();
      expect(again.warnings).toBeUndefined();
      expect([again.replayed, firstOf(again)]).toEqual([true, rest]);
      expect(again.ops[0].ver).toBe(first.ops[0].ver);
    },
    T,
  );
  it(
    "its table dropped by a switch since: replayed as it was, the dropped table judged by its ID (04-write-and-read «Visible scope»)",
    async () => {
      const first: Any = await write(s.store, ctx(), sent("k-dropped") as never);
      const [ids] = await one<{ slot: string; runs: string }>(
        `SELECT s.id AS slot, (SELECT c.body::jsonb -> 'tables' FROM log_content c WHERE c.seq = v.compiled_seq AND c.path = 'compiled') AS runs
         FROM slots s JOIN schema_versions v ON v.slot_id = s.id AND v.sv = 1`,
      );
      const runsId = ((ids as Any).runs as Any[]).find((t: Any) => t.name === "runs").id as string;
      const budgetId = ((ids as Any).runs as Any[]).find((t: Any) => t.name === "budget")
        .id as string;
      const slot = (ids as Any).slot as string;
      const d: Any = await schemaDraft(s.store, ctx(), {
        document: {
          slot: "home",
          base_version: 1,
          timezone: "UTC",
          tables: [BUDGET],
          drop_tables: ["runs"],
        },
      });
      await resolve(s.store, ctx(), {
        id: d.item.id,
        decision: "confirm",
        item_ver: d.item.item_ver,
      } as never);
      const again: Any = await write(s.store, ctx(), sent("k-dropped") as never);
      expect([again.replayed, firstOf(again)]).toEqual([true, firstOf(first)]);
      // A range listing tables: replayed when it lists the dropped one's ID, not otherwise.
      const listing = (table: string) =>
        createOpsContext({
          tenant: TENANT,
          actor: USER,
          trigger: null,
          task: "w",
          visibility: { kind: "scoped", slots: [{ slot, tables: [{ table }] }] } as never,
          idempotency_window: 600_000,
          idempotency_key_window: 86_400_000,
          now: now(),
          confirmation: null,
        });
      const listed: Any = await write(s.store, listing(runsId), sent("k-dropped") as never);
      expect(listed.replayed).toBe(true);
      const other: Any = await write(s.store, listing(budgetId), sent("k-dropped") as never).catch(
        (e: Any) => ({ code: e.code }),
      );
      expect(other.replayed).toBeUndefined();
      expect(other.code).toBeDefined();
    },
    T,
  );
  it(
    "with an idempotency key: replayed as it was, the dropped field named",
    async () => {
      const first: Any = await write(s.store, ctx(), sent("k-resend") as never);
      await dropNote();
      const again: Any = await write(s.store, ctx(), sent("k-resend") as never);
      expect(again.replayed).toBe(true);
      expect(firstOf(again)).toEqual(first);
      expect(again.ops[0].fields.note).toEqual({ result: "applied", after: "easy" });
    },
    T,
  );
  it(
    "by its request key alone (the same request as sent): replayed as it was",
    async () => {
      const first: Any = await write(s.store, ctx(), sent() as never);
      await dropNote();
      const again: Any = await write(s.store, ctx(), sent() as never);
      expect([again.replayed, firstOf(again)]).toEqual([true, first]);
    },
    T,
  );
  it(
    "from a connection that cannot see the slot: refused as before, no receipt of the original",
    async () => {
      await write(s.store, ctx(), sent("k-hidden") as never);
      await dropNote();
      const blind = createOpsContext({
        tenant: TENANT,
        actor: USER,
        trigger: null,
        task: "w",
        visibility: { kind: "scoped", slots: [] },
        idempotency_window: 600_000,
        idempotency_key_window: 86_400_000,
        now: now(),
        confirmation: null,
      });
      const r: Any = await write(s.store, blind, sent("k-hidden") as never).catch((e: Any) => ({
        code: e.code,
        reason: e.detail?.reason,
      }));
      expect(r.replayed).toBeUndefined();
      expect(r.code).toBe("unknown_table");
    },
    T,
  );
  it(
    "with premises and an idempotency key: replayed (an explicit key is the key by itself)",
    async () => {
      const other: Any = await w({
        table: "runs",
        intent: "insert",
        set: { distance: { value: "10", unit: "km" } },
      });
      const premises = [{ table: "runs", row: other.ops[0].target.row, ver: other.ops[0].ver }];
      const first: Any = await write(s.store, ctx(), sent("k-premise", { premises }) as never);
      await dropNote();
      const again: Any = await write(s.store, ctx(), sent("k-premise", { premises }) as never);
      expect([again.replayed, firstOf(again)]).toEqual([true, first]);
    },
    T,
  );
  it(
    "from a connection that sees the slot but not the table written: refused as before",
    async () => {
      await write(s.store, ctx(), sent("k-table") as never);
      await dropNote();
      const [v] = await one<{ slot_id: string }>("SELECT slot_id FROM schema_versions LIMIT 1");
      const slot = (v as { slot_id: string }).slot_id;
      const budgetOnly = createOpsContext({
        tenant: TENANT,
        actor: USER,
        trigger: null,
        task: "w",
        visibility: { kind: "scoped", slots: [{ slot, tables: [{ table: "t2" }] }] } as never,
        idempotency_window: 600_000,
        idempotency_key_window: 86_400_000,
        now: now(),
        confirmation: null,
      });
      const r: Any = await write(s.store, budgetOnly, sent("k-table") as never).catch((e: Any) => ({
        code: e.code,
      }));
      expect(r.replayed).toBeUndefined();
      expect(r.code).toBe("unknown_table");
    },
    T,
  );
  it(
    "with a task named in the request: its key takes that task, replayed as it was",
    async () => {
      const first: Any = await write(s.store, ctx(), { ...sent(), task: "plan" } as never);
      await dropNote();
      const again: Any = await write(s.store, ctx(), { ...sent(), task: "plan" } as never);
      expect([again.replayed, firstOf(again)]).toEqual([true, first]);
    },
    T,
  );
});

// Two processes opening one tenant at once, each taking up the migration a crash left started
// (08-schema-migration «Failure and crash»; 02-architecture §7 «Lock and format check»): the build and switch are one
// write transaction, every write transaction takes the tenant's write lock first, and the second,
// once it holds it, finds the migration over. On PostgreSQL only: PGlite has one connection to a
// database.
describe.skipIf(TEST_BACKEND !== "postgres")(
  "two processes taking up one migration on opening",
  () => {
    it.each([0, 1, 2, 3, 4])(
      "round %i: built and switched once, one of them telling it, the log with one switch, replayed the same",
      async (round) => {
        await w({ table: "runs", intent: "insert", set: { distance: { value: "5", unit: "km" } } });
        const slot = await draftMetres();
        await confirmOnly(slot, `m_${"7".repeat(15)}${round}`);
        const before = (
          await one<{ seq: number }>("SELECT max(seq)::int AS seq FROM log_events")
        )[0]?.seq;
        const other = await testBackend().open({ kind: "pglite", dir: s.dir }, {});
        try {
          const [a, b] = await Promise.all([
            resumeMigrations(s.store, { now: now() }),
            resumeMigrations(other, { now: now() }),
          ]);
          // Each tells how the migration stands once it held the lock: switched, by one of them.
          expect([...a, ...b].map((x: Any) => x.outcome)).toEqual(["switched", "switched"]);
        } finally {
          await other.close();
        }
        // One switch since the two opened, to version 2.
        expect(
          await one(
            "SELECT count(*)::int AS n FROM log_events WHERE type = 'schema.switched' AND seq > $1",
            [before],
          ),
        ).toEqual([{ n: 1 }]);
        expect(await one("SELECT state FROM migrations")).toEqual([{ state: "switched" }]);
        expect(
          await one("SELECT tablename FROM pg_tables WHERE tablename LIKE 't_t1_v2%' ORDER BY 1"),
        ).toEqual([{ tablename: "t_t1_v2" }, { tablename: "t_t1_v2__ver" }]);
        expect((await runs()).map((x: Any) => x.values.distance)).toEqual([
          { value: "5000", unit: "m" },
        ]);
        await replaysTheSame();
      },
      T,
    );
  },
);

describe("a constant backfill on an entity a deletion touched", () => {
  it(
    "carried out: its deps name the item that resolves the stretch as the log last gave it, not the deleted write's",
    async () => {
      // An entity from 10-01 by one statement, corroborated by another principal's; the first
      // statement deleted and the deletion carried out (one still pending holds the switch up,
      // schema-switch-blocked.test.ts): only the corroboration
      // gives the amount and the entity's start now (03-deletion, the replay; 09-event-format
      // §5.9 `restated/<k>`). A switch adding a required field with a constant then records the
      // stretch it fills with the contributions giving its ends (09-event-format §5.5), read as
      // `apply` stored the entity: the corroboration's item of the amount.
      const OTHER = `ci_${"2".repeat(26)}`;
      await registerActors(s.store, [OTHER]);
      const first = await w({
        table: "budget",
        intent: "insert",
        valid_from: "2026-10-01",
        set: { amount: "100.25" },
      });
      const entity = first.ops[0].target.entity as string;
      const again: Any = await write(s.store, { ...ctx(), actor: OTHER } as never, {
        sv: 1,
        evidence: [{ kind: "user_message", text: "the budget is 100.25 from october" }],
        idempotency_key: "k-corroboration",
        ops: [
          {
            table: "budget",
            intent: "update",
            entity,
            ver: first.ops[0].ver,
            valid_from: "2026-10-01",
            set: { amount: "100.25" },
            evidence_by_field: { amount: [0] },
          },
        ],
      });
      const dir = mkdtempSync(join(tmpdir(), "saveslot-schema-migrate-anchor-"));
      try {
        const anchor = openFileAnchorStore(join(dir, "anchor.json"));
        // The first statement's source, by its operation.
        const [src] = await one<{ source_id: string }>(
          "SELECT s.source_id FROM sources s JOIN log_events e ON e.seq = s.seq WHERE e.op = $1",
          [first.seq],
        );
        const { binding } = (await previewDeletion(s.store, {
          sources: [(src as { source_id: string }).source_id],
        })) as Any;
        const d = (await confirmDeletion(s.store, anchor, ctx(), {
          binding,
          handle: "dc_first",
        })) as Any;
        await executeDeletion(s.store, anchor, {
          tenant: TENANT as never,
          id: d.deletion.id,
          now: "2026-11-12T09:00:00.000Z" as never,
        });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
      const r = await confirmed([
        {
          ...BUDGET,
          fields: [
            ...BUDGET.fields,
            {
              name: "owner",
              type: "text",
              required: true,
              description: "whose",
              backfill: { const: "me" },
            },
          ],
        },
      ]);
      expect(r.schema).toEqual({ switched: true, sv: 2, source_deletion_lost: ["budget"] });
      const blocks = await one<{ path: string; body: string }>(
        `SELECT c.path, c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
           WHERE e.type = 'schema.switched' AND c.path LIKE 'backfill/%' ORDER BY c.path`,
      );
      expect(blocks).toHaveLength(1);
      const fill = JSON.parse((blocks[0] as { body: string }).body) as Any;
      // The corroboration's `write.base`, and the amount's field ID in the version switched from.
      const [base] = await one<{ seq: string }>(
        "SELECT seq FROM log_events WHERE op = $1 AND type = 'write.base'",
        [again.seq],
      );
      const [compiled] = await one<{ body: string }>(
        `SELECT c.body FROM schema_versions v JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
           WHERE v.sv = 1`,
      );
      const amount = (JSON.parse((compiled as { body: string }).body) as Any).tables
        .find((t: Any) => t.name === "budget")
        .fields.find((f: Any) => f.name === "amount").id as string;
      expect(fill).toEqual({
        entity,
        valid: { from: "2026-10-01" },
        deps: [{ event: Number((base as { seq: string }).seq), field: amount, k: 0 }],
      });
      await replaysTheSame();
    },
    T,
  );

  it.each([
    { name: "on an entity a deletion gave candidates again: the version switches", lost: false },
    {
      name: "on an entity this version cannot read: the build fails, the earlier version current, and its detail says where, why and what instead",
      lost: true,
    },
  ])(
    "$name",
    async ({ lost }) => {
      // A state table with a field group; a conflict whose one candidate spans both fields, half of
      // its words deleted and the deletion carried out: the deletion gave the item its candidates
      // again (`item.refreshed`), read by index as last given (07-scope-v1 §3.4). `lost`:
      // every interval block and restatement of the log cleared as well, which no version writes;
      // the operator's log then gets the table, the entity, the cause and a way out.
      const PLAN = {
        name: "plan",
        kind: "base",
        description: "two fields over time",
        time: { type: "state", granularity: "date" },
        together: [["a", "b"]],
        fields: [
          { name: "a", type: "text", required: true, description: "one" },
          { name: "b", type: "text", description: "the other" },
        ],
      };
      await schemaDraft(s.store, ctx(), {
        document: { slot: "pairs", base_version: null, timezone: "UTC", tables: [PLAN] },
      });
      const wp = (op: Record<string, unknown>, texts: string[], by?: Record<string, number[]>) =>
        write(s.store, ctx(), {
          sv: 1,
          evidence: texts.map((text) => ({ kind: "user_message", text })),
          idempotency_key: `kp-${++n}`,
          ops: [
            {
              table: "pairs.plan",
              ...op,
              ...(by !== undefined ? { evidence_by_field: by } : {}),
            },
          ],
        } as never) as Promise<Any>;
      const r1 = await wp({ intent: "insert", valid_from: "2026-10-01", set: { a: "1", b: "1" } }, [
        "pair 1",
      ]);
      const entity = r1.ops[0].target.entity as string;
      const ver = r1.ops[0].ver;
      await wp({ intent: "correct", entity, ver, set: { a: "2", b: "2" } }, ["pair 2"]);
      const r3 = await wp(
        { intent: "correct", entity, ver, set: { a: "3", b: "3" } },
        ["a is 3", "b is 3"],
        { a: [0], b: [1] },
      );
      expect(r3.pending?.[0]?.type).toBe("conflict");
      const dir = mkdtempSync(join(tmpdir(), "saveslot-schema-migrate-anchor-"));
      try {
        const anchor = openFileAnchorStore(join(dir, "anchor.json"));
        const [src] = await one<{ source_id: string }>(
          `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
           WHERE c.path = 'text' AND c.body LIKE '%b is 3%'`,
        );
        const { binding } = (await previewDeletion(s.store, {
          sources: [(src as { source_id: string }).source_id],
        })) as Any;
        const d = (await confirmDeletion(s.store, anchor, ctx(), {
          binding,
          handle: "dc_b",
        })) as Any;
        await executeDeletion(s.store, anchor, {
          tenant: TENANT as never,
          id: d.deletion.id,
          now: "2026-11-12T09:00:00.000Z" as never,
        });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
      expect(
        await one("SELECT count(*)::int AS n FROM log_events WHERE type = 'item.refreshed'"),
      ).toEqual([{ n: 1 }]);
      if (lost)
        await s.store.write(async (tx) => {
          await tx.query(
            `UPDATE log_content SET body = NULL, checksum = NULL, checksum_text = NULL,
                    removed_by = (SELECT max(seq) FROM log_events WHERE type = 'deletion.executed')
             WHERE path LIKE 'span/%' OR path LIKE 'restated/%'`,
          );
        });
      await schemaDraft(s.store, ctx(), {
        document: {
          slot: "pairs",
          base_version: 1,
          timezone: "UTC",
          tables: [
            {
              ...PLAN,
              fields: [
                ...PLAN.fields,
                {
                  name: "owner",
                  type: "text",
                  required: true,
                  description: "whose",
                  backfill: { const: "me" },
                },
              ],
            },
          ],
        },
      });
      const [pairs] = await one<{ slot_id: string }>(
        "SELECT slot_id FROM schema_versions WHERE sv = 2 AND state = 'pending'",
      );
      const id = `m_${"5".repeat(16)}`;
      await confirmOnly((pairs as { slot_id: string }).slot_id, id);
      const r: Any = await migrationStep(s.store, { id, now: now() });
      if (!lost) {
        expect(r.outcome).toBe("switched");
        const q: Any = await query(s.store, ctx(), {
          table: "pairs.plan",
          valid_at: "2026-10-15",
        } as never);
        expect(q.rows.map((x: Any) => x.values)).toEqual([{ a: "2", b: "2", owner: "me" }]);
        await replaysTheSame();
        return;
      }
      expect([r.outcome, r.reason]).toEqual(["failed", "build_failed"]);
      expect(r.detail).toContain(`table plan, entity ${entity}: a deletion left this entity`);
      expect(r.detail).toContain("the earlier schema version stays current");
      expect(r.detail).toContain("Switch without the constant backfill");
      expect(
        await one("SELECT sv, state FROM schema_versions WHERE slot_id = $1 ORDER BY sv", [
          (pairs as { slot_id: string }).slot_id,
        ]),
      ).toEqual([
        { sv: 1, state: "current" },
        { sv: 2, state: "failed" },
      ]);
    },
    T,
  );
});
