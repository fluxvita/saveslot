// The rows a write allocates IDs for are applied without reading them, at their first event only
// (apply's `FreshRows`). A replay never skips a read, so each case ends with the log replayed
// into an empty storage: the business, version and source tables, the origins and the external
// keys row for row as the write left them. Fixed cases:
//
// - the same entity key twice in one write: the second op finds the first's entity, read as usual
//   (the same external key twice is refused, `duplicate_external_key`);
// - an entity key used again after its entity's only source was deleted and the deletion carried
//   out: the entity is gone, its deletion record stays under its ID, and the write allocates a new
//   one (03-deletion: a write by `entity_key` creates the entity as usual);
// - a `ref` and a premise naming (by `as`) a row an earlier op of the same write created;
// - an ID a row already holds, allocated again: the write fails, the row as it was.
//
// Fictional names and values.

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
  readBufferOf,
  reconcileLog,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { writeInTx } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;

const ORDERS = {
  name: "orders",
  kind: "base",
  description: "one row per order",
  time: { type: "event", field: "placed" },
  external_key: ["origin", "order_id"],
  fields: [
    { name: "origin", type: "text", description: "where it came from", required: true },
    { name: "order_id", type: "text", description: "the order's ID", required: true },
    { name: "placed", type: "date", description: "when placed", required: true },
    { name: "status", type: "text", description: "its status" },
  ],
};
const BUDGETS = {
  name: "budgets",
  kind: "base",
  description: "a budget by category over time",
  time: { type: "state", granularity: "date" },
  fields: [
    { name: "category", type: "text", required: true, description: "the category" },
    { name: "amount", type: "text", required: true, description: "how much" },
  ],
  entity_key: ["category"],
};
const ITEMS = {
  name: "items",
  kind: "base",
  description: "one row per item",
  time: { type: "none" },
  fields: [
    { name: "sku", type: "text", description: "the item", required: true },
    { name: "price", type: "decimal", scale: 2, description: "its price" },
    {
      name: "order",
      type: "ref",
      description: "its order",
      ref: { table: "orders", target: "row" },
    },
  ],
};

let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
const now = () => `2026-12-10T09:${String(++minute % 60).padStart(2, "0")}:00.000Z`;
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
const key = (order_id: string) => ({ origin: "web", order_id });
const byKey = (order_id: string, set: Record<string, unknown>, more: object = {}) => ({
  intent: "update",
  table: "orders",
  external_key: key(order_id),
  set,
  ...more,
});
const budget = (category: string, amount: string, valid_from = "2026-10-01") => ({
  intent: "update",
  table: "budgets",
  entity_key: { category },
  set: { amount },
  valid_from,
});
const replaysTheSame = async () => {
  await scratch.reset();
  const r = await reconcileLog({ live: s.store, scratch: scratch.store });
  expect(r.mismatches).toEqual([]);
};
const sourceId = async (text: string) =>
  (
    await rows(
      `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%${text}%`],
    )
  )[0]?.["source_id"] as string;
/** The table's rows as `query` gives them: ID and fields. */
const read = async (table: string): Promise<Any[]> =>
  ((await query(s.store, ctx(), { table })) as Any).rows;

beforeAll(async () => {
  s = await openReusable("saveslot-fresh-rows-");
  scratch = await openReusable("saveslot-fresh-rows-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-fresh-rows-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "shop",
      base_version: null,
      timezone: "UTC",
      tables: [ORDERS, BUDGETS, ITEMS],
    },
  });
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("a write's new rows applied without reading them", () => {
  it(
    "the same entity key twice in one write: one entity, the second op on the first's; replayed the same",
    async () => {
      const r = await w(
        [budget("food", "300"), budget("food", "320", "2026-11-01")],
        "food 300 from October, 320 from November",
      );
      const entity = r.ops[0].target.entity as string;
      expect(r.ops[1].target.entity).toBe(entity);
      expect(
        (await rows("SELECT row_id FROM row_origins WHERE row_id = $1", [entity])).length,
      ).toBe(1);
      await replaysTheSame();
    },
    T,
  );

  it(
    "an entity key used again after its only source was deleted and the deletion carried out: a new entity; replayed the same",
    async () => {
      const first = await w([budget("rent", "500")], "rent is 500");
      const old = first.ops[0].target.entity as string;
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("rent is 500")],
      });
      const receipt: Any = await confirmDeletion(s.store, anchor, ctx(), {
        binding,
        handle: "dc_rent",
      });
      await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: receipt.deletion.id,
        now: now(),
      });
      expect(await read("budgets")).toEqual([]);
      // What is left under the old ID: the deletion's record of the entity, nothing to settle on.
      expect((await rows("SELECT 1 FROM deletion_versions WHERE row_id = $1", [old])).length).toBe(
        1,
      );
      expect((await rows("SELECT 1 FROM row_origins WHERE row_id = $1", [old])).length).toBe(0);
      const again = await w([budget("rent", "600")], "rent is 600 now");
      const entity = again.ops[0].target.entity as string;
      expect(entity).not.toBe(old);
      expect((await read("budgets")).map((x) => [x.entity, x.values.amount])).toEqual([
        [entity, "600"],
      ]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a ref and a premise naming a row an earlier op of the write created: written as usual; replayed the same",
    async () => {
      const r = await w(
        [
          byKey("C1", { placed: "2026-12-04", status: "new" }, { as: "o" }),
          { intent: "insert", table: "items", set: { sku: "cup", price: "3.50", order: "@o" } },
          {
            intent: "insert",
            table: "items",
            set: { sku: "saucer", price: "2.00", order: "@o" },
            premises: [{ table: "orders", row: "@o" }],
          },
        ],
        "order C1: a cup and a saucer",
      );
      const order = r.ops[0].target.row as string;
      expect((await read("items")).map((x) => x.values.order)).toEqual([order, order]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "an entity created by key and applied without reads has its key indexed: entity_keys as the write gave it; replayed the same",
    async () => {
      const r = await w([budget("travel", "80")], "travel 80 from October");
      const entity = r.ops[0].target.entity as string;
      const base = await rows(
        "SELECT seq FROM log_events WHERE type = 'write.base' AND target_row = $1",
        [entity],
      );
      expect(
        await rows(
          "SELECT entity_id, key_token, origin_seq::int AS origin, last_ver::int AS last FROM entity_keys WHERE entity_id = $1",
          [entity],
        ),
      ).toEqual([
        {
          entity_id: entity,
          key_token: '["travel"]',
          origin: Number(base[0]?.["seq"]),
          last: r.seq,
        },
      ]);
      // Found by its key afterwards: the next write by the same key is on this entity.
      const again = await w([budget("travel", "90", "2026-11-01")], "travel 90 from November");
      expect(again.ops[0].target.entity).toBe(entity);
      await replaysTheSame();
    },
    T,
  );

  it(
    "one write changing one row and leaving another as it was: each row's receipt ver is its own",
    async () => {
      const first = await w(
        [
          { intent: "insert", table: "items", set: { sku: "fork", price: "1.00" } },
          { intent: "insert", table: "items", set: { sku: "knife", price: "2.00" } },
        ],
        "a fork and a knife",
      );
      const [fork, knife] = first.ops.map((o: Any) => o.target.row as string);
      const before = first.ops.map((o: Any) => o.ver as string);
      expect(before[0]).toBe(before[1]);
      // The fork's price changed, the knife written with the value it has: no change to it.
      const r = await w(
        [
          { intent: "correct", table: "items", row: fork, ver: before[0], set: { price: "1.50" } },
          { intent: "correct", table: "items", row: knife, ver: before[1], set: { price: "2.00" } },
        ],
        "the fork was 1.50, the knife 2.00",
      );
      expect(r.ops.map((o: Any) => [o.target.row, o.ver])).toEqual([
        [fork, `v${r.seq}.0`],
        [knife, before[1]],
      ]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "an ID a row holds already, allocated again: the write fails, the row as it was",
    async () => {
      const first = await w(
        [{ intent: "insert", table: "items", set: { sku: "plate", price: "4.00" } }],
        "a plate",
      );
      const held = first.ops[0].target.row as string;
      const before = await rows("SELECT * FROM t_t3_v1 ORDER BY row_id");
      let n = 0;
      const e = await s.store
        .write((tx) =>
          writeInTx(tx, {
            actor: USER as never,
            task: null,
            now: now(),
            windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
            visibility: { kind: "all" },
            params: {
              sv: 1,
              ops: [{ intent: "insert", table: "items", set: { sku: "bowl", price: "5.00" } }],
            },
            newId: (kind: string) =>
              kind === "row"
                ? held
                : `${kind === "source" ? "s_" : "p_"}${String(++n).padStart(16, "9")}`,
            reads: readBufferOf(s.store),
          }),
        )
        .then(
          () => undefined,
          (x: unknown) => x,
        );
      expect(e).toBeDefined();
      expect(String(e)).toContain("row_origins");
      expect(await rows("SELECT * FROM t_t3_v1 ORDER BY row_id")).toEqual(before);
      await replaysTheSame();
    },
    T,
  );
});
