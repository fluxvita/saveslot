// An open item's referrers across a switch that dropped a referrer's ref field (04-contract-types
// `AwaitingImpact.referrers`): the item is read in its version, the current one while it is open, and
// a referrer whose ref field that version no longer has is not listed, as one on a dropped table is
// not. The switch is appended to the log as a migration writes it, as in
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
       JOIN content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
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

describe("an open item's referrers across a switch that dropped a referrer's ref field", () => {
  it(
    "the detail is given, without the referrer whose ref field the current version dropped",
    async () => {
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
      expect(before.impact.referrers).toEqual([
        { table: "food.dishes", row: dishRow, field: "meal" },
      ]);

      await switchTo2(dishRow, "soup");

      const after: Any = await pending(s.store, ctx(), { id: item.id } as never);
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
});
