// What a caller is told of a slot's migration outside its item (04-contract-types `MigrationStatus`):
// `catalog`'s list level while it builds and once it failed, until a draft compiles; the notice
// `migration_failed` within 7 days of the failure (§7); and the `migration` of an `unknown_table` /
// `unknown_field` whose name only the migration's target version has (§9). Fictional names.

import {
  catalog,
  createOpsContext,
  createTenant,
  MIGRATION_FAILED_NOTICE_MS,
  migrationFailedNotices,
  resolve,
  schemaDraft,
  unknownNameMigration,
  write,
} from "@fluxvita/saveslot-kernel";
import { startMigrationForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"5".repeat(26)}`;
const USER = `u_${"2".repeat(26)}`;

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
const NOTES = {
  name: "notes",
  kind: "base",
  description: "one row per note",
  time: { type: "none" },
  fields: [{ name: "text", type: "text", description: "what was noted" }],
};
const WALKS = { ...NOTES, name: "walks", description: "one row per walk" };
const PACE = { name: "pace", type: "text", description: "how fast it felt" };
/** Version 2: the distance in metres, a field `pace`, and a table `walks`. */
const RUNS_2 = { ...RUNS, fields: [{ ...RUNS.fields[0], unit: "m" }, RUNS.fields[1], PACE] };
const V2 = [RUNS_2, NOTES, WALKS];

let s: ReusableStore;
let clock = Date.parse("2026-11-10T08:00:00.000Z");
const now = () => {
  clock += 60_000;
  return new Date(clock).toISOString();
};
const ctx = (visibility: Any = { kind: "all" }) =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility,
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
const one = <R>(sql: string, params: unknown[] = []) =>
  s.store.read(async (tx) => (await tx.query<Any>(sql, params as never)).rows as R[]);
const slotId = async () =>
  ((await one<{ slot_id: string }>("SELECT slot_id FROM schema_versions WHERE sv = 1"))[0] as Any)
    .slot_id as string;
const tableId = async (name: string) =>
  (
    (
      await one<{ id: string }>(
        `SELECT t ->> 'id' AS id FROM schema_versions v
         JOIN content c ON c.seq = v.compiled_seq AND c.path = 'compiled',
         jsonb_array_elements(c.body::jsonb -> 'tables') t
         WHERE v.sv = 1 AND t ->> 'name' = $1`,
        [name],
      )
    )[0] as Any
  ).id as string;
const listed = async (visibility?: Any): Promise<Any> =>
  ((await catalog(s.store, ctx(visibility), { level: "list" })) as Any).slots[0].migration;
const notices = (visibility: Any = { kind: "all" }, at = new Date(clock).toISOString()) =>
  migrationFailedNotices(s.store, visibility, { slots: ["home"] }, at);

/** Version 2 drafted on version 1, pending: its item. */
async function draft2(): Promise<Any> {
  const d: Any = await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: 1, timezone: "UTC", tables: V2 },
  });
  return d.item;
}

/** Migration 1 → 2 confirmed, its build not begun, as a crash right after the confirmation leaves it. */
async function building(): Promise<void> {
  await draft2();
  const slot = await slotId();
  await s.store.write((tx) =>
    startMigrationForTests(tx, {
      slot,
      from: 1,
      to: 2,
      id: `m_${"B".repeat(16)}`,
      actor: USER,
      now: now(),
    }),
  );
}

/** Migration 1 → 2 confirmed and failed on a value that does not convert: its item. */
async function failed(): Promise<Any> {
  // 16 digits of kilometres: 19 of metres, past the 18 a decimal holds, as a candidate.
  const r1 = await w({
    table: "runs",
    intent: "insert",
    set: { distance: { value: "5", unit: "km" } },
  });
  const row = r1.ops[0].target.row;
  const ver = r1.ops[0].ver;
  await w({
    table: "runs",
    intent: "update",
    row,
    ver,
    set: { distance: { value: "6", unit: "km" } },
  });
  await w({
    table: "runs",
    intent: "update",
    row,
    ver,
    set: { distance: { value: "1000000000000000", unit: "km" } },
  });
  const item = await draft2();
  const done: Any = await resolve(
    s.store,
    ctx(),
    { id: item.id, decision: "confirm", item_ver: item.item_ver } as never,
    { toEnd: true },
  );
  expect(done.schema.migration).toMatchObject({ state: "failed", cause: "conversion" });
  return item;
}

beforeAll(async () => {
  s = await openReusable("saveslot-migration-status-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  clock = Date.parse("2026-11-10T08:00:00.000Z");
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [RUNS, NOTES] },
  });
  await w({ table: "runs", intent: "insert", set: { distance: { value: "1", unit: "km" } } });
}, T);

describe("catalog's list level (04-contract §10 catalog)", () => {
  it(
    "no migration: none given",
    async () => {
      expect(await listed()).toBeUndefined();
    },
    T,
  );
  it(
    "a migration building: its target version and item",
    async () => {
      await building();
      expect(await listed()).toEqual({
        target_sv: 2,
        state: "building",
        item: expect.stringMatching(/^pi_/),
      });
    },
    T,
  );
  it(
    "a migration failed: its target version, cause and item, never the failure; a draft compiled since ends it",
    async () => {
      const item = await failed();
      expect(await listed()).toEqual({
        target_sv: 2,
        state: "failed",
        item: item.id,
        cause: "conversion",
      });
      await schemaDraft(s.store, ctx(), {
        document: { slot: "home", base_version: 1, timezone: "UTC", tables: [RUNS, NOTES, WALKS] },
      });
      expect(await listed()).toBeUndefined();
    },
    T,
  );
  it(
    "a caller who sees only some of the slot's tables: the state, without the item",
    async () => {
      await failed();
      const slot = await slotId();
      const notes = await tableId("notes");
      expect(
        await listed({ kind: "scoped", slots: [{ slot, tables: [{ table: notes }] }] }),
      ).toEqual({ target_sv: 2, state: "failed", cause: "conversion" });
    },
    T,
  );
});

describe("the notice migration_failed (04-contract §13)", () => {
  it(
    "within 7 days of the failure: one, with its cause and item; after them, none; a draft compiled since, none",
    async () => {
      const item = await failed();
      expect(await notices()).toEqual([
        {
          code: "migration_failed",
          slot: "home",
          target_sv: 2,
          cause: "conversion",
          item: item.id,
        },
      ]);
      const [f] = await one<{ at: string }>(
        "SELECT at FROM events WHERE type = 'schema.migration_failed'",
      );
      const failedAt = Date.parse((f as Any).at);
      const at = (ms: number) => new Date(failedAt + ms).toISOString();
      expect(await notices(undefined, at(MIGRATION_FAILED_NOTICE_MS))).toHaveLength(1);
      expect(await notices(undefined, at(MIGRATION_FAILED_NOTICE_MS + 1))).toEqual([]);
      await schemaDraft(s.store, ctx(), {
        document: { slot: "home", base_version: 1, timezone: "UTC", tables: [RUNS, NOTES, WALKS] },
      });
      expect(await notices()).toEqual([]);
    },
    T,
  );
  it(
    "a migration building, or a slot the call does not involve: none",
    async () => {
      await building();
      expect(await notices()).toEqual([]);
      expect(
        await migrationFailedNotices(s.store, { kind: "all" }, { slots: ["other"] }, now()),
      ).toEqual([]);
    },
    T,
  );
});

describe("unknown_table / unknown_field with the migration (04-contract-types §9)", () => {
  const field = (name: string, table_id?: string) =>
    unknownNameMigration(
      s.store,
      { kind: "all" },
      {
        code: "unknown_field",
        name,
        ...(table_id !== undefined ? { table_id } : {}),
      },
    );
  const runsId = () => tableId("runs");
  const table = (name: string, visibility: Any = { kind: "all" }) =>
    unknownNameMigration(s.store, visibility, { code: "unknown_table", name });
  it(
    "a field only the target version has, without case: the migration; one it does not have, or no table: none",
    async () => {
      await building();
      const id = await runsId();
      expect(await field("Pace", id)).toEqual({
        target_sv: 2,
        state: "building",
        item: expect.stringMatching(/^pi_/),
      });
      expect(await field("speed", id)).toBeUndefined();
      expect(await field("pace")).toBeUndefined();
    },
    T,
  );
  it(
    "a failed migration's field: the migration with its cause; no migration: none",
    async () => {
      const id = await runsId();
      expect(await field("pace", id)).toBeUndefined();
      const item = await failed();
      expect(await field("pace", id)).toEqual({
        target_sv: 2,
        state: "failed",
        item: item.id,
        cause: "conversion",
      });
    },
    T,
  );
  it(
    "a table only the target version has, bare or with its slot: the migration; neither version's, or another slot's: none",
    async () => {
      await building();
      expect(await table("walks")).toEqual({
        target_sv: 2,
        state: "building",
        item: expect.stringMatching(/^pi_/),
      });
      expect(await table("Home.Walks")).toEqual({
        target_sv: 2,
        state: "building",
        item: expect.stringMatching(/^pi_/),
      });
      expect(await table("home.rides")).toBeUndefined();
      expect(await table("other.walks")).toBeUndefined();
    },
    T,
  );
  it(
    "a slot the caller does not see: none",
    async () => {
      await building();
      expect(await table("walks", { kind: "scoped", slots: [] })).toBeUndefined();
    },
    T,
  );
});
