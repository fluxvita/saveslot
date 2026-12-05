// A migration that rebuilds tables, built in batches and switched in one write transaction
// (03-data-model/08-schema-migration.md «物理做法»: «分批构建», «切换事务», «失败与崩溃»;
// 09-event-format §5.5; the decision record `rebuild-a-table-online-in-batches.md`): after a crash
// that left it started, on opening (`resumeMigrations`, what the host calls before the tenant
// serves); a write with the earlier `sv` between the confirmation and the build, carried over; a
// build that fails, recorded, the earlier version still current and no table left. Each checked
// by replaying the log from empty. Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  advanceMigrations,
  clearEndedBuilds,
  createOpsContext,
  createTenant,
  migrationStep,
  pending,
  query,
  reconcileBuilding,
  reconcileLog,
  resolve,
  restoreTenant,
  resumeMigrations,
  runMigration,
  SWITCH_PLACEHOLDER,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { startMigrationForTests } from "@fluxvita/saveslot-kernel/testing";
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
      expect(r.map((x: Any) => [x.outcome, x.reason, x.cause])).toEqual([
        ["failed", "build_failed", "conversion"],
      ]);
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
      const done: Any = await resolve(
        s.store,
        ctx(),
        {
          id: d.item.id,
          decision: "confirm",
          item_ver: d.item.item_ver,
        } as never,
        { toEnd: true },
      );
      expect(done.schema).toEqual({ switched: true, sv: 2 });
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
      const told: [string, { reason: string; cause?: string; detail?: string }][] = [];
      const done: Any = await resolve(
        s.store,
        ctx(),
        { id: d.item.id, decision: "confirm", item_ver: d.item.item_ver } as never,
        { onMigrationFailed: (m, failed) => told.push([m, failed]), toEnd: true },
      );
      expect(done.schema).toEqual({
        switched: false,
        migration: { target_sv: 2, state: "failed", item: d.item.id, cause: "conversion" },
      });
      // The host is told what failed: its reason and cause, the table, row, field and kind, not
      // the value.
      expect(told).toHaveLength(1);
      expect(told[0]?.[1]).toMatchObject({ reason: "build_failed", cause: "conversion" });
      expect(told[0]?.[1].detail).toMatch(
        new RegExp(`table t1, row ${row}: field f1 .*\\(out_of_range\\)`),
      );
      expect(JSON.stringify(told)).not.toContain("1000000000000000");
      // The item's detail says it too, worked out again as it is read (04-contract-types
      // `MigrationStatus`): by name, with the row and the kind, not the value.
      const detail: Any = await pending(s.store, ctx(), { id: d.item.id });
      expect(detail.migration).toEqual({
        target_sv: 2,
        state: "failed",
        item: d.item.id,
        cause: "conversion",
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
      expect(r.map((x) => [x.outcome, x.reason, x.cause])).toEqual([
        ["failed", "build_failed", "conversion"],
      ]);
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
        resolve(
          s.store,
          ctx(),
          {
            id: d.item.id,
            decision: "confirm",
            item_ver: d.item.item_ver,
            idempotency_key: "confirm-1",
          } as never,
          { toEnd: true },
        ) as Promise<Any>;
      expect((await confirm()).schema).toEqual({ switched: true, sv: 2 });
      const again = await confirm();
      expect([again.replayed, again.schema]).toEqual([true, { switched: true, sv: 2 }]);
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
        return resolve(
          second(how),
          ctx(),
          {
            id: d.item.id,
            decision: "confirm",
            item_ver: d.item.item_ver,
            idempotency_key: "confirm-3",
          } as never,
          { toEnd: true },
        ) as Promise<Any>;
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
      expect([done.replayed, done.schema]).toEqual([true, { switched: true, sv: 2 }]);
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
        resolve(
          s.store,
          ctx(),
          {
            id: d.item.id,
            decision: "confirm",
            item_ver: d.item.item_ver,
            idempotency_key: "confirm-2",
          } as never,
          { toEnd: true },
        ) as Promise<Any>;
      const failed = {
        switched: false,
        migration: { target_sv: 2, state: "failed", item: d.item.id, cause: "conversion" },
      };
      expect((await confirm()).schema).toEqual(failed);
      expect((await confirm()).schema).toEqual(failed);
      await replaysTheSame();
    },
    T,
  );
});

describe("confirmed through resolve, the host going on with the build (08 «由谁推进»)", () => {
  /** The scheduler's turns, until no migration is left to go on with: the last turn's results. */
  async function turns(): Promise<Any[]> {
    for (let i = 0; i < 50; i++) {
      const r: Any[] = await advanceMigrations(s.store, { now: now() });
      if (!r.some((x) => x.outcome === "building" && x.waiting !== true)) return r;
    }
    throw new Error("the build did not end in 50 turns");
  }
  it(
    "the confirmation takes the build's first step and reads building; the turns switch it, and the same confirmation sent again reads switched",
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
          idempotency_key: "confirm-step",
        } as never) as Promise<Any>;
      const first = await confirm();
      expect(first.schema).toEqual({
        switched: false,
        migration: { target_sv: 2, state: "building", item: d.item.id },
      });
      expect(await one("SELECT state FROM migrations")).toEqual([{ state: "started" }]);
      expect((await runs()).map((x: Any) => x.values.distance)).toEqual([
        { value: "5", unit: "km" },
      ]);
      expect((await turns()).map((x) => x.outcome)).toEqual(["switched"]);
      const again = await confirm();
      expect([again.replayed, again.schema]).toEqual([true, { switched: true, sv: 2 }]);
      expect((await runs()).map((x: Any) => x.values.distance)).toEqual([
        { value: "5000", unit: "m" },
      ]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "the first step meeting a retried error: the receipt as recorded, building, the migration left started for the turns",
    async () => {
      await w({ table: "runs", intent: "insert", set: { distance: { value: "5", unit: "km" } } });
      const d: Any = await schemaDraft(s.store, ctx(), {
        document: { slot: "home", base_version: 1, timezone: "UTC", tables: [RUNS_M] },
      });
      // The store, each write once the confirmation has started a migration thrown with a retried
      // SQLSTATE (out of memory).
      let refused = 0;
      const failing = new Proxy(s.store, {
        get(t, k) {
          const v = Reflect.get(t, k, t);
          if (k !== "write") return typeof v === "function" ? v.bind(t) : v;
          return async (fn: (tx: unknown) => Promise<unknown>) => {
            const started = await t.read(
              async (tx) => (await tx.query("SELECT 1 FROM migrations")).rows.length,
            );
            if (started === 0) return t.write(fn as never);
            refused++;
            throw Object.assign(new Error("out of memory"), { sqlState: "53200" });
          };
        },
      });
      const r: Any = await resolve(failing, ctx(), {
        id: d.item.id,
        decision: "confirm",
        item_ver: d.item.item_ver,
      } as never);
      expect(refused).toBe(1);
      expect([r.status, r.schema]).toEqual([
        "resolved",
        { switched: false, migration: { target_sv: 2, state: "building", item: d.item.id } },
      ]);
      expect(await one("SELECT state FROM migrations")).toEqual([{ state: "started" }]);
      expect((await turns()).map((x) => x.outcome)).toEqual(["switched"]);
      expect((await runs()).map((x: Any) => x.values.distance)).toEqual([
        { value: "5000", unit: "m" },
      ]);
      await replaysTheSame();
    },
    T,
  );
});

describe("a build made by a newer process (08 «按转换的语义重来，不按程序版本»)", () => {
  it(
    "its conversion semantics newer than this process's: deferred as newer, nothing done or counted",
    async () => {
      await w({ table: "runs", intent: "insert", set: { distance: { value: "5", unit: "km" } } });
      const id = `m_${"N".repeat(16)}`;
      await confirmOnly(await draftMetres(), id);
      expect(await migrationStep(s.store, { id, now: now() })).toMatchObject({
        outcome: "building",
      });
      await s.store.write((tx) =>
        tx.query("UPDATE migration_builds SET semantics = semantics + 1"),
      );
      const before = await one("SELECT * FROM migration_builds");
      expect(await migrationStep(s.store, { id, now: now() })).toEqual({
        outcome: "deferred",
        migration: id,
        newer: true,
      });
      expect(await one("SELECT * FROM migration_builds")).toEqual(before);
      expect(await one("SELECT state FROM migrations")).toEqual([{ state: "started" }]);
    },
    T,
  );
});

describe("a restore of a tenant with a build under way (02-architecture §8)", () => {
  it(
    "what the backup brings back of the build is dropped; the host sets its directory before the marker is cleared; the build starts again and switches",
    async () => {
      await w({ table: "runs", intent: "insert", set: { distance: { value: "5", unit: "km" } } });
      const tables = () =>
        one<{ n: string }>(
          "SELECT count(*)::text AS n FROM pg_tables WHERE schemaname = current_schema()",
        );
      const before = await tables();
      const id = `m_${"R".repeat(16)}`;
      await confirmOnly(await draftMetres(), id);
      for (let i = 0; i < 2; i++) await migrationStep(s.store, { id, now: now() });
      expect(await one("SELECT migration_id FROM migration_builds")).toEqual([
        { migration_id: id },
      ]);
      expect(await tables()).not.toEqual(before);
      const dir = mkdtempSync(join(tmpdir(), "saveslot-schema-migrate-restore-"));
      try {
        const anchor = openFileAnchorStore(join(dir, "anchor.json"));
        const told: unknown[] = [];
        await restoreTenant({
          store: s.store,
          anchor,
          tenant: TENANT as never,
          now: now() as never,
          beforeEnd: async () => {
            told.push([
              await reconcileBuilding(s.store, async () => {}),
              (await anchor.read(TENANT as never)).restoreInProgress !== undefined,
            ]);
          },
        });
        expect(told).toEqual([[[id], true]]);
        expect((await anchor.read(TENANT as never)).restoreInProgress).toBeUndefined();
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
      expect(await one("SELECT migration_id FROM migration_builds")).toEqual([]);
      expect(await tables()).toEqual(before);
      expect(await one("SELECT state FROM migrations")).toEqual([{ state: "started" }]);
      expect((await resumeMigrations(s.store, { now: now() })).map((x) => x.outcome)).toEqual([
        "switched",
      ]);
      expect((await runs()).map((x: Any) => x.values.distance)).toEqual([
        { value: "5000", unit: "m" },
      ]);
      await replaysTheSame();
    },
    T,
  );
});

describe("the tenant directory's migrations building, as the kernel tells the host (02-architecture §5 `tenants`)", () => {
  it(
    "the confirmation hands the migration over, and the end once switched",
    async () => {
      await w({ table: "runs", intent: "insert", set: { distance: { value: "5", unit: "km" } } });
      const d: Any = await schemaDraft(s.store, ctx(), {
        document: { slot: "home", base_version: 1, timezone: "UTC", tables: [RUNS_M] },
      });
      const started: string[] = [];
      const ended: string[] = [];
      const r: Any = await resolve(
        s.store,
        ctx(),
        { id: d.item.id, decision: "confirm", item_ver: d.item.item_ver } as never,
        {
          toEnd: true,
          onMigrationStarting: async (m) => {
            started.push(m);
          },
          onMigrationEnded: async (m) => {
            ended.push(m);
          },
        },
      );
      expect(r.schema).toEqual({ switched: true, sv: 2 });
      const [m] = (await one<{ id: string }>("SELECT id FROM migrations")).map((x) => x.id);
      expect(started).toEqual([m]);
      expect(ended).toEqual([m]);
    },
    T,
  );
  it(
    "the record failing: the confirmation rolls back, the item still open and no migration started",
    async () => {
      await w({ table: "runs", intent: "insert", set: { distance: { value: "5", unit: "km" } } });
      const d: Any = await schemaDraft(s.store, ctx(), {
        document: { slot: "home", base_version: 1, timezone: "UTC", tables: [RUNS_M] },
      });
      await expect(
        resolve(
          s.store,
          ctx(),
          { id: d.item.id, decision: "confirm", item_ver: d.item.item_ver } as never,
          {
            onMigrationStarting: async () => {
              throw new Error("control database gone");
            },
          },
        ),
      ).rejects.toThrow("control database gone");
      expect(await one("SELECT id FROM migrations")).toEqual([]);
      expect(((await pending(s.store, ctx(), { id: d.item.id })) as Any).status).toBe("open");
      await replaysTheSame();
    },
    T,
  );
  it(
    "a step that leaves it building tells no end; set by the log, the migrations started and only those",
    async () => {
      await w({ table: "runs", intent: "insert", set: { distance: { value: "5", unit: "km" } } });
      const d: Any = await schemaDraft(s.store, ctx(), {
        document: { slot: "home", base_version: 1, timezone: "UTC", tables: [RUNS_M] },
      });
      const ended: string[] = [];
      const r: Any = await resolve(
        s.store,
        ctx(),
        { id: d.item.id, decision: "confirm", item_ver: d.item.item_ver } as never,
        {
          onMigrationEnded: async (m) => {
            ended.push(m);
          },
        },
      );
      expect(r.schema.migration.state).toBe("building");
      expect(ended).toEqual([]);
      const [m] = (await one<{ id: string }>("SELECT id FROM migrations")).map((x) => x.id);
      const set: (readonly string[])[] = [];
      expect(
        await reconcileBuilding(s.store, async (x) => {
          set.push(x);
        }),
      ).toEqual([m]);
      expect(set).toEqual([[m]]);
      await resumeMigrations(s.store, { now: now() });
      expect(await reconcileBuilding(s.store, async () => {})).toEqual([]);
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
  return resolve(
    s.store,
    ctx(),
    {
      id: d.item.id,
      decision: "confirm",
      item_ver: d.item.item_ver,
    } as never,
    { toEnd: true },
  );
}
const budget = (): Promise<Any[]> =>
  query(s.store, ctx(), { table: "budget", valid_during: ["2026-01-01", null] } as never).then(
    (r: Any) => r.rows,
  );

describe("each kind of change on a written table, confirmed (or automatic): the new table as worked out by hand, and replayed the same", () => {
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
      // Automatic by the default policy: built and switched with no confirmation.
      const d: Any = await schemaDraft(
        s.store,
        ctx(),
        {
          document: {
            slot: "home",
            base_version: 1,
            timezone: "UTC",
            tables: [
              {
                ...RUNS,
                fields: [...RUNS.fields, { name: "shoe", type: "text", description: "which shoe" }],
              },
            ],
          },
        },
        { toEnd: true },
      );
      expect(d).toMatchObject({ outcome: "applied", sv: 2 });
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
      expect(r.schema).toEqual({ switched: true, sv: 2 });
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
      expect(r.schema).toEqual({ switched: true, sv: 2 });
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
      expect(r.schema).toEqual({ switched: true, sv: 2 });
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
      expect(r.schema).toEqual({ switched: true, sv: 2 });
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
      expect(r.schema).toEqual({ switched: true, sv: 2 });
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
        "SELECT max(op)::int AS op FROM events WHERE type = 'schema.switched'",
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
      expect((await confirmed([RUNS_M])).schema).toEqual({ switched: true, sv: 2 });
      const d: Any = await schemaDraft(s.store, ctx(), {
        document: {
          slot: "home",
          base_version: 2,
          timezone: "UTC",
          tables: [{ ...RUNS_M, fields: [{ ...RUNS_M.fields[0], scale: 0 }, RUNS_M.fields[1]] }],
        },
      });
      const r: Any = await resolve(
        s.store,
        ctx(),
        {
          id: d.item.id,
          decision: "confirm",
          item_ver: d.item.item_ver,
        } as never,
        { toEnd: true },
      );
      expect(r.schema).toEqual({ switched: true, sv: 3 });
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
        expect(r.map((x: Any) => [x.outcome, x.reason, x.cause])).toEqual([
          ["failed", "build_failed", "other"],
        ]);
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
      expect((await attempt()).map((x: Any) => [x.outcome, x.reason, x.cause])).toEqual([
        ["failed", "build_failed", "no_progress"],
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
    "a step the process does not come back from, three times: its mark counted each time; the fourth step records the failure and serves",
    async () => {
      const slot = await startMetres(`m_${"C".repeat(16)}`);
      const id = `m_${"C".repeat(16)}`;
      // The build started; then each step's mark is begun and nothing after it lands.
      expect((await migrationStep(s.store, { id, now: now() })).outcome).toBe("building");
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
      const failures = () => one("SELECT batch_failures AS n FROM migration_builds");
      for (let i = 0; i < 3; i++) {
        expect(
          (await resumeMigrations(crashing(), { now: now() })).map((x: Any) => x.outcome),
        ).toEqual(["deferred"]);
        expect(await failures()).toEqual([{ n: i }]);
      }
      // The fourth step counts the third mark and builds no more: the failure, the build's tables
      // and state gone, the tenant serving.
      expect(
        (await resumeMigrations(s.store, { now: now() })).map((x: Any) => [
          x.outcome,
          x.reason,
          x.cause,
        ]),
      ).toEqual([["failed", "build_failed", "no_progress"]]);
      expect(await one("SELECT migration_id FROM migration_builds")).toEqual([]);
      await leftAsItWas(slot);
      await replaysTheSame();
    },
    T,
  );
  it(
    "opening clears the build state a migration no longer started left (a crash before its failure was recorded), and keeps a started one's",
    async () => {
      const id = `m_${"C".repeat(16)}`;
      const slot = await startMetres(id);
      expect((await migrationStep(s.store, { id, now: now() })).outcome).toBe("building");
      expect(await clearEndedBuilds(s.store)).toEqual([]);
      expect(await one("SELECT migration_id FROM migration_builds")).toEqual([
        { migration_id: id },
      ]);
      // Its failure recorded with the build state left, as a crash in between would leave it.
      await s.store.write((tx) =>
        tx.exec(`UPDATE migrations SET state = 'failed' WHERE id = '${id}'`),
      );
      await s.store.write((tx) =>
        tx.exec(`UPDATE schema_versions SET state = 'failed' WHERE slot_id = '${slot}' AND sv = 2`),
      );
      expect(await clearEndedBuilds(s.store)).toEqual([id]);
      expect(await one("SELECT migration_id FROM migration_builds")).toEqual([]);
      expect(await one("SELECT migration_id FROM migration_build_rows")).toEqual([]);
    },
    T,
  );
  it(
    "a step that ends with the service stopping: retried, and its mark counted",
    async () => {
      const id = `m_${"S".repeat(16)}`;
      await startMetres(id);
      expect((await migrationStep(s.store, { id, now: now() })).outcome).toBe("building");
      // The step's write transaction (after its mark's) ends as the service stops.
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
      expect(await one("SELECT batch_failures AS n, batch_mark FROM migration_builds")).toEqual([
        { n: 1, batch_mark: null },
      ]);
      expect(await one("SELECT state FROM migrations")).toEqual([{ state: "started" }]);
    },
    T,
  );
  // A write refused because an import in another process sealed the tenant (02-architecture §7
  // «锁与格式核对»): only PostgreSQL seals, so the refusal is the store's error as it raises it.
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
    "each build goes on with the migration it is given, in either order",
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
      expect(await runMigration(s.store, { id: idB, now: now() })).toMatchObject({
        outcome: "switched",
        migration: idB,
        to: 2,
      });
      expect(await one("SELECT id, state FROM migrations ORDER BY id")).toEqual([
        { id: idA, state: "started" },
        { id: idB, state: "switched" },
      ]);
      expect(await runMigration(s.store, { id: idA, now: now() })).toMatchObject({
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
      const again: Any = await resolve(
        s.store,
        ctx(),
        {
          id: item.id,
          decision: "confirm",
          item_ver: d.item_ver,
        } as never,
        { toEnd: true },
      );
      expect(again.schema).toEqual({ switched: true, sv: 2 });
      expect((await runs()).map((x: Any) => x.values.distance)).toEqual([
        { value: "5000", unit: "m" },
      ]);
      await replaysTheSame();
    },
    T,
  );
});

describe("writes between two steps of a build: the rows converted already are converted again", () => {
  /** Migration `id` to `tables` confirmed, built up to its rows converted, not switched. */
  async function convertedNotSwitched(id: string, tables: unknown[]): Promise<void> {
    await schemaDraft(s.store, ctx(), {
      document: { slot: "home", base_version: 1, timezone: "UTC", tables },
    });
    const [v] = await one<{ slot_id: string }>(
      "SELECT slot_id FROM schema_versions WHERE sv = 2 AND state = 'pending'",
    );
    await confirmOnly((v as { slot_id: string }).slot_id, id);
    // The build started, then its rows converted, one step each.
    expect((await migrationStep(s.store, { id, now: now() })).outcome).toBe("building");
    expect((await migrationStep(s.store, { id, now: now() })).outcome).toBe("building");
    expect(await one("SELECT progress FROM migration_builds")).not.toEqual([
      { progress: '{"t1":null}' },
    ]);
  }
  const pendingRows = () =>
    one<{ table_id: string; target: string }>(
      "SELECT table_id, target FROM migration_build_rows WHERE pending ORDER BY 1, 2",
    );

  it(
    "an update and a revoke of converted rows: marked, converted again at the switch, as a replay from empty",
    async () => {
      const r1: Any = await w({
        table: "runs",
        intent: "insert",
        set: { distance: { value: "5", unit: "km" }, note: "easy" },
      });
      const r2: Any = await w({
        table: "runs",
        intent: "insert",
        set: { distance: { value: "10", unit: "km" } },
      });
      const id = `m_${"P".repeat(16)}`;
      await convertedNotSwitched(id, [RUNS_M]);
      await w({
        table: "runs",
        intent: "update",
        row: r1.ops[0].target.row,
        ver: r1.ops[0].ver,
        set: { distance: { value: "7", unit: "km" } },
      });
      await w({ table: "runs", intent: "revoke", row: r2.ops[0].target.row, ver: r2.ops[0].ver });
      expect(await pendingRows()).toEqual(
        [r1.ops[0].target.row, r2.ops[0].target.row]
          .sort()
          .map((target: string) => ({ table_id: "t1", target })),
      );
      expect((await runMigration(s.store, { id, now: now() })).outcome).toBe("switched");
      expect(await one("SELECT migration_id FROM migration_builds")).toEqual([]);
      expect((await runs()).map((x: Any) => x.values)).toEqual([
        { distance: { value: "7000", unit: "m" }, note: "easy" },
      ]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "a row inserted after the build's progress: not marked, converted as its turn comes",
    async () => {
      await w({ table: "runs", intent: "insert", set: { distance: { value: "5", unit: "km" } } });
      const id = `m_${"N".repeat(16)}`;
      await convertedNotSwitched(id, [RUNS_M]);
      const [p] = await one<{ progress: string }>("SELECT progress FROM migration_builds");
      const last = JSON.parse((p as { progress: string }).progress).t1 as string;
      const r: Any = await w({
        table: "runs",
        intent: "insert",
        set: { distance: { value: "2", unit: "km" } },
      });
      const row = r.ops[0].target.row as string;
      expect(await pendingRows()).toEqual(row <= last ? [{ table_id: "t1", target: row }] : []);
      expect((await runMigration(s.store, { id, now: now() })).outcome).toBe("switched");
      expect(
        (await runs())
          .map((x: Any) => x.values.distance.value)
          .sort((a: string, b: string) => Number(a) - Number(b)),
      ).toEqual(["2000", "5000"]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "a state table tightened with a constant, a stretch written again after it was converted: its positions worked out again",
    async () => {
      const b: Any = await w({
        table: "budget",
        intent: "insert",
        valid_from: "2026-10-01",
        set: { amount: "100" },
      });
      const id = `m_${"Z".repeat(16)}`;
      await convertedNotSwitched(id, [
        RUNS,
        {
          ...BUDGET,
          fields: [{ ...BUDGET.fields[0], min: 95, backfill: { const: "95" } }, BUDGET.fields[1]],
        },
      ]);
      // Converted with nothing to fill; then a stretch below the bound, which the constant fills.
      expect(await one("SELECT fills FROM migration_build_rows WHERE fills IS NOT NULL")).toEqual(
        [],
      );
      await w({
        table: "budget",
        intent: "update",
        entity: b.ops[0].target.entity,
        ver: b.ops[0].ver,
        valid_from: "2026-11-01",
        set: { amount: "90.5" },
      });
      expect(await pendingRows()).toEqual([{ table_id: "t2", target: b.ops[0].target.entity }]);
      expect((await runMigration(s.store, { id, now: now() })).outcome).toBe("switched");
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
});

describe("a write sent while a migration builds", () => {
  it(
    "waits for the batch it was sent during, lands on the earlier version before the switch, and is in the new version's table after it",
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
      // Sent while a batch holds the tenant's writer: it waits for that batch.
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
        "SELECT seq FROM events WHERE type = 'schema.switched' ORDER BY seq DESC LIMIT 1",
      );
      // It landed between two steps of the build, on the earlier version.
      expect(Number(r.seq)).toBeLessThan(Number((sw as { seq: unknown }).seq));
      expect(r.sv).toBe(1);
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

/** What a refused write threw: its code, its reason, its details and its migration. */
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => undefined,
    (e: Any) => ({
      code: e.code,
      reason: e.detail?.reason,
      details: e.detail?.details,
      migration: e.detail?.migration,
    }),
  );
const writeCount = async () =>
  Number(
    (
      (
        await one<{ n: unknown }>("SELECT count(*) AS n FROM events WHERE type = 'write.base'")
      )[0] as {
        n: unknown;
      }
    ).n,
  );

describe("writes refused while a migration builds (08 «迁移中的写入»)", () => {
  it(
    "a value that does not convert into the new version: refused (out_of_range), before the build and between its steps; the migration switches",
    async () => {
      await w({ table: "runs", intent: "insert", set: { distance: { value: "5", unit: "km" } } });
      const id = `m_${"W".repeat(16)}`;
      await confirmOnly(await draftMetres(), id);
      // 16 digits of kilometres: 19 of metres, past the 18 a decimal holds.
      const big = {
        table: "runs",
        intent: "insert",
        set: { distance: { value: "1234567890123456", unit: "km" }, note: "far" },
      };
      const before = await writeCount();
      const expected = {
        code: "validation_failed",
        reason: "write",
        details: [
          {
            op: 0,
            table: "home.runs",
            field: "distance",
            path: "ops/0/set/distance",
            code: "migrate_failed",
            reason: "out_of_range",
          },
        ],
        migration: { target_sv: 2, state: "building", item: expect.stringMatching(/^pi_/) },
      };
      // Confirmed, its build not begun.
      expect(await refusal(w(big))).toEqual(expected);
      expect((await migrationStep(s.store, { id, now: now() })).outcome).toBe("building");
      // Between two steps of the build.
      expect(await refusal(w(big))).toEqual(expected);
      expect(await writeCount()).toBe(before);
      // A value that converts is written as ever.
      await w({ table: "runs", intent: "insert", set: { distance: { value: "2", unit: "km" } } });
      expect((await runMigration(s.store, { id, now: now() })).outcome).toBe("switched");
      expect(
        (await runs())
          .map((x: Any) => x.values.distance.value)
          .sort((a: string, b: string) => Number(a) - Number(b)),
      ).toEqual(["2000", "5000"]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "a value breaking a constraint tightened without a backfill: refused (constraint); one inside it written; the migration switches",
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
      const id = `m_${"T".repeat(16)}`;
      await confirmOnly((v as { slot_id: string }).slot_id, id);
      // Valid at the earlier version, breaks the new bound.
      expect(
        await refusal(
          w({
            table: "budget",
            intent: "insert",
            valid_from: "2026-10-01",
            set: { amount: "10", note: "low" },
          }),
        ),
      ).toEqual({
        code: "validation_failed",
        reason: "write",
        details: [
          {
            op: 0,
            table: "home.budget",
            field: "amount",
            path: "ops/0/set/amount",
            code: "migrate_failed",
            reason: "constraint",
          },
        ],
        migration: { target_sv: 2, state: "building", item: expect.stringMatching(/^pi_/) },
      });
      await w({
        table: "budget",
        intent: "insert",
        valid_from: "2026-10-01",
        set: { amount: "95" },
      });
      expect((await runMigration(s.store, { id, now: now() })).outcome).toBe("switched");
      expect((await budget()).map((x: Any) => x.values.amount).sort()).toEqual(["100", "95"]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "a value an undo gives back, breaking the tightened constraint: not refused; the build counts it and fails (build_failed)",
    async () => {
      const r1: Any = await w({
        table: "runs",
        intent: "insert",
        set: { distance: { value: "2", unit: "km" } },
      });
      const r2: Any = await w({
        table: "runs",
        intent: "update",
        row: r1.ops[0].target.row,
        ver: r1.ops[0].ver,
        set: { distance: { value: "5", unit: "km" } },
      });
      // Version 2: at least 3 km, no backfill; the row is at 5.
      const d: Any = await schemaDraft(s.store, ctx(), {
        document: {
          slot: "home",
          base_version: 1,
          timezone: "UTC",
          tables: [{ ...RUNS, fields: [{ ...RUNS.fields[0], min: 3 }, RUNS.fields[1]] }],
        },
      });
      expect(d.outcome).toBe("pending");
      const [v] = await one<{ slot_id: string }>(
        "SELECT slot_id FROM schema_versions WHERE sv = 2 AND state = 'pending'",
      );
      const id = `m_${"V".repeat(16)}`;
      await confirmOnly((v as { slot_id: string }).slot_id, id);
      // The update undone: 2 km back, carried, not a value the undo writes.
      await w({
        table: "runs",
        row: r1.ops[0].target.row,
        ver: r2.ops[0].ver,
        revert: { undo: r2.seq },
      });
      expect((await runs()).map((x: Any) => x.values.distance)).toEqual([
        { value: "2", unit: "km" },
      ]);
      const [undo] = await one<{ op: unknown }>(
        "SELECT op FROM events WHERE seq = (SELECT max(seq) FROM events)",
      );
      const r = await runMigration(s.store, { id, now: now() });
      expect([r.outcome, (r as Any).reason, (r as Any).cause]).toEqual([
        "failed",
        "build_failed",
        "constraint",
      ]);
      // For the service log: where it does not hold and the operation that made it so, no value.
      expect((r as Any).detail).toMatch(
        new RegExp(
          `: table t[0-9]+ field f[0-9]+ row ${r1.ops[0].target.row} by operation ${Number((undo as { op: unknown }).op)}$`,
        ),
      );
      expect((r as Any).detail).not.toContain("km");
      expect(await one("SELECT sv, state FROM schema_versions ORDER BY sv")).toEqual([
        { sv: 1, state: "current" },
        { sv: 2, state: "failed" },
      ]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "a write to a table compiled as never written: refused whole (table_written), no field; the other table's writes go on; the migration switches",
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
      const id = `m_${"N".repeat(16)}`;
      await confirmOnly((v as { slot_id: string }).slot_id, id);
      expect(
        await refusal(
          w({
            table: "budget",
            intent: "insert",
            valid_from: "2026-10-01",
            set: { amount: "12.5" },
          }),
        ),
      ).toEqual({
        code: "validation_failed",
        reason: "write",
        details: [
          {
            op: 0,
            table: "home.budget",
            path: "ops/0",
            code: "migrate_failed",
            reason: "table_written",
          },
        ],
        migration: { target_sv: 2, state: "building", item: expect.stringMatching(/^pi_/) },
      });
      await w({ table: "runs", intent: "insert", set: { distance: { value: "2", unit: "km" } } });
      expect((await runMigration(s.store, { id, now: now() })).outcome).toBe("switched");
      expect(await budget()).toEqual([]);
      expect(
        (await runs())
          .map((x: Any) => x.values.distance.value)
          .sort((a: string, b: string) => Number(a) - Number(b)),
      ).toEqual(["2000", "5000"]);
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

describe("the same idempotency key with other content: the checks of step 1 first (04-write-and-read «判定顺序»)", () => {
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
      // Warnings are not given on a replay (04-contract §14 «重放返回什么»): the rest as it was.
      const { warnings, ...rest } = first;
      expect(warnings).toBeDefined();
      expect(again.warnings).toBeUndefined();
      expect([again.replayed, firstOf(again)]).toEqual([true, rest]);
      expect(again.ops[0].ver).toBe(first.ops[0].ver);
    },
    T,
  );
  it(
    "its table dropped by a switch since: replayed as it was, the dropped table judged by its ID (04-write-and-read «可见范围»)",
    async () => {
      const first: Any = await write(s.store, ctx(), sent("k-dropped") as never);
      const [ids] = await one<{ slot: string; runs: string }>(
        `SELECT s.id AS slot, (SELECT c.body::jsonb -> 'tables' FROM content c WHERE c.seq = v.compiled_seq AND c.path = 'compiled') AS runs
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
      await resolve(
        s.store,
        ctx(),
        {
          id: d.item.id,
          decision: "confirm",
          item_ver: d.item.item_ver,
        } as never,
        { toEnd: true },
      );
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
// (08-schema-migration «失败与崩溃»; 02-architecture §7 «锁与格式核对»): the build goes in batches, each
// step a write transaction under the tenant's write lock and the batch or switch mark of the
// process taking it. The other, finding that mark, leaves the build to it (building, waiting), or,
// coming after the switch, finds the migration over. On PostgreSQL only: PGlite has one connection
// to a database.
describe.skipIf(TEST_BACKEND !== "postgres")(
  "two processes taking up one migration on opening",
  () => {
    it.each([0, 1, 2, 3, 4])(
      "round %i: built and switched once, one of them telling it, the log with one switch, replayed the same",
      async (round) => {
        await w({ table: "runs", intent: "insert", set: { distance: { value: "5", unit: "km" } } });
        const slot = await draftMetres();
        await confirmOnly(slot, `m_${"7".repeat(15)}${round}`);
        const before = (await one<{ seq: number }>("SELECT max(seq)::int AS seq FROM events"))[0]
          ?.seq;
        const other = await testBackend().open({ kind: "pglite", dir: s.dir }, {});
        try {
          const [a, b] = await Promise.all([
            resumeMigrations(s.store, { now: now() }),
            resumeMigrations(other, { now: now() }),
          ]);
          // One built it to the switch; the other found it switched, or left it to that one.
          const told = [...a, ...b].map((x: Any) =>
            x.outcome === "building" && x.waiting === true ? "left" : x.outcome,
          );
          expect(told).toContain("switched");
          expect(told.length).toBe(2);
          expect(told.every((x: string) => x === "switched" || x === "left")).toBe(true);
        } finally {
          await other.close();
        }
        // One switch since the two opened, to version 2.
        expect(
          await one(
            "SELECT count(*)::int AS n FROM events WHERE type = 'schema.switched' AND seq > $1",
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
