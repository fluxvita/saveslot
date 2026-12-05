// An item's referrers across a switch that dropped a referrer's ref field (04-contract-types
// `AwaitingImpact.referrers`): the item is read in its version. An open one's is the current one, and
// a referrer whose ref field that version no longer has is not listed, as one on a dropped table is
// not; a closed one is read in the version before it closed, and lists the referrer by its field
// there. The switch is appended to the log as a migration writes it, as in
// pending-across-switch.test.ts. Fictional names.

import { createHash } from "node:crypto";
import {
  appendOperation,
  applyEvents,
  createOpsContext,
  createTenant,
  eventsOf,
  pending,
  type ReadTx,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { startMigrationForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const MIGRATION = `m_${"9".repeat(16)}`;

const MEALS = {
  name: "meals",
  kind: "base",
  description: "a meal",
  time: { type: "none" },
  fields: [{ name: "name", type: "text", required: true, description: "what" }],
};
const DISHES = {
  name: "dishes",
  kind: "base",
  description: "a dish of a meal",
  time: { type: "none" },
  fields: [
    { name: "dish", type: "text", required: true, description: "what" },
    { name: "meal", type: "ref", description: "its meal", ref: { table: "meals", target: "row" } },
  ],
};
/** Version 2: the dishes without their meal. */
const DISHES_2 = { ...DISHES, fields: [DISHES.fields[0]], drop_fields: ["meal"] };

let s: ReusableStore;
let minute = 0;
const now = () => `2026-11-12T09:${String(++minute % 60).padStart(2, "0")}:00.000Z`;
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
const read = <R>(fn: (tx: ReadTx) => Promise<R>) => s.store.read(fn);
const w = (params: unknown): Promise<Any> => write(s.store, ctx(), params);

/** JCS of the values these checks hold, and a table's check as 09 §5.13 has it. */
const jcs = (v: unknown): string =>
  v === null || typeof v !== "object"
    ? JSON.stringify(v)
    : `{${Object.keys(v)
        .sort()
        .map((k) => `${JSON.stringify(k)}:${jcs((v as Record<string, unknown>)[k])}`)
        .join(",")}}`;
const check = (rows: { id: string; fields: Record<string, unknown> }[]) => ({
  rows: rows.length,
  checksum: createHash("sha256")
    .update(
      [...rows]
        .sort((a, b) => (a.id < b.id ? -1 : 1))
        .map((r) => jcs(r))
        .join("\n"),
    )
    .digest("hex"),
});

beforeAll(async () => {
  s = await openReusable("saveslot-pending-referrer-dropped-field-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "food", base_version: null, timezone: "UTC", tables: [MEALS, DISHES] },
  });
}, T);

/** Switches `food` to version 2 (the dishes without their meal): `dishes` as pairs of a row and its dish. */
async function switchTo2(...dishes: string[]) {
  await schemaDraft(s.store, ctx(), {
    document: { slot: "food", base_version: 1, timezone: "UTC", tables: [MEALS, DISHES_2] },
  });
  const v2 = await read(async (tx) => {
    const r = await tx.query<{ draft_id: string; slot_id: string; body: string }>(
      `SELECT v.draft_id, v.slot_id, c.body FROM schema_versions v
       JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
       WHERE v.sv = 2 AND v.state = 'pending'`,
    );
    const x = r.rows[0] as { draft_id: string; slot_id: string; body: string };
    return { draft: x.draft_id, slot: x.slot_id, compiled: JSON.parse(x.body) as Any };
  });
  const t = v2.compiled.tables.find((x: Any) => x.name === "dishes");
  const dish = t.fields.find((f: Any) => f.name === "dish").id;
  await s.store.write((tx) =>
    startMigrationForTests(tx, {
      slot: v2.slot,
      from: 1,
      to: 2,
      id: MIGRATION,
      actor: USER,
      now: now(),
    }),
  );
  await s.store.write(async (tx) => {
    const op = await appendOperation(tx, {
      actor: "system" as never,
      now: now() as never,
      events: [
        {
          type: "schema.switched",
          slot: v2.slot,
          trigger: "migration",
          blocks: {
            target: {
              draft_id: v2.draft,
              from_version: 1,
              to_version: 2,
              migration_id: MIGRATION,
              rebuilt_tables: [t.id],
            },
            [`tables/${t.id}`]: check(
              Array.from({ length: dishes.length / 2 }, (_, i) => ({
                id: dishes[2 * i] as string,
                fields: { [dish]: dishes[2 * i + 1] },
              })),
            ),
          },
        },
      ] as never,
    });
    await applyEvents(tx, eventsOf(op));
  });
}

/**
 * An awaiting item from revoking a meal still referred to by a dish, its detail before any switch
 * listing the dish by its `meal` field.
 */
async function awaiting() {
  const m = await w({
    sv: 1,
    ops: [{ intent: "insert", table: "meals", set: { name: "lunch" } }],
  });
  const meal = { row: m.ops[0].target.row as string, ver: m.ops[0].ver as string };
  const d = await w({
    sv: 1,
    ops: [{ intent: "insert", table: "dishes", set: { dish: "soup", meal: meal.row } }],
  });
  const dishRow = d.ops[0].target.row as string;
  const r = await w({
    sv: 1,
    ops: [{ intent: "revoke", table: "meals", row: meal.row, ver: meal.ver }],
  });
  expect(r.status).toBe("pending");
  const item = r.pending.find((p: Any) => p.type === "awaiting_confirmation");
  const before: Any = await pending(s.store, ctx(), { id: item.id } as never);
  expect(before.sv).toBe(1);
  expect(before.impact.referrers).toEqual([{ table: "food.dishes", row: dishRow, field: "meal" }]);
  return { id: item.id as string, itemVer: before.item_ver as string, dishRow };
}

describe("an item's referrers across a switch that dropped a referrer's ref field", () => {
  it(
    "open: the detail is given, without the referrer whose ref field the current version dropped",
    async () => {
      const { id, dishRow } = await awaiting();

      await switchTo2(dishRow, "soup");

      const after: Any = await pending(s.store, ctx(), { id } as never);
      expect(after).toMatchObject({
        type: "awaiting_confirmation",
        reason: "referenced_row",
        status: "open",
        sv: 2,
      });
      expect(after.impact.referrers).toBeUndefined();
    },
    T,
  );

  it(
    "closed before the switch: read in version 1, the referrer listed by its field there",
    async () => {
      const { id, itemVer, dishRow } = await awaiting();
      await resolve(s.store, ctx(), { id, decision: "reject", item_ver: itemVer });

      await switchTo2(dishRow, "soup");

      const after: Any = await pending(s.store, ctx(), { id } as never);
      expect(after).toMatchObject({
        type: "awaiting_confirmation",
        reason: "referenced_row",
        status: "resolved",
        sv: 1,
      });
      expect(after.impact.referrers).toEqual([
        { table: "food.dishes", row: dishRow, field: "meal" },
      ]);
    },
    T,
  );
});
