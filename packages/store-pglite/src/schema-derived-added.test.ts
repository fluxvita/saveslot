// A derived table added to a slot that has data (07-schema-evolution «改动分类与迁移手段»
// add_derived_table; 06-derived «派生规则与派生缓存»; 09-event-format §4.5, §5.5, §5.7): filled in
// the switch's operation, one `write.derived` per group with its `key`, applied at once or on
// confirmation; a rule failing on the data refuses the draft or the confirmation and logs nothing;
// the log replayed into an empty storage gives the same state. Fictional names.

import {
  applyEvents,
  createOpsContext,
  createTenant,
  KERNEL_TABLES,
  query,
  readEvents,
  readTail,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore, snapshot } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;

const EXPENSES = {
  name: "expenses",
  kind: "base",
  description: "one row per expense",
  time: { type: "event", field: "date" },
  fields: [
    { name: "date", type: "date", required: true, description: "the day" },
    { name: "category", type: "text", description: "what kind" },
    { name: "pieces", type: "integer", description: "how many" },
  ],
};
const DOCUMENT = {
  slot: "ledger",
  base_version: null,
  timezone: "Asia/Shanghai",
  tables: [EXPENSES],
};

const BY_CATEGORY =
  "SELECT category AS c, count(*) AS n, sum(pieces) AS p FROM expenses GROUP BY category";
/** Overflows 64 bits once a category's pieces pass about 2.3e9. */
const SCALED =
  "SELECT category AS c, count(*) AS n, sum(pieces * 4000000000) AS p FROM expenses GROUP BY category";
const derived = (sql = BY_CATEGORY) => ({
  name: "by_category",
  kind: "derived",
  description: "expenses by category",
  rule: { sql, time_dependency: "none" },
  fields: [
    { name: "c", description: "the category" },
    { name: "n", description: "how many" },
    { name: "p", description: "pieces" },
  ],
});
/** A draft on version 1 adding the derived table; with `rename`, the note of the base table too. */
const adding = (sql?: string, o: { rename?: boolean } = {}) => ({
  slot: "ledger",
  base_version: 1,
  timezone: "Asia/Shanghai",
  tables: [
    ...(o.rename === true ? [{ ...EXPENSES, id: "t1", description: "every expense" }] : []),
    derived(sql),
  ],
  // A rename always waits for confirmation in this version: the draft waits with it.
  ...(o.rename === true ? { rename_to: "books" } : {}),
});

let s: ReusableStore;
let minute = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" } as never,
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-05T03:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: receipts read as JSON
const draft = (document: unknown): Promise<any> => schemaDraft(s.store, ctx(), { document });
const tail = async () => s.store.read(async (tx) => (await readTail(tx))?.seq ?? 0);
const rows = async (sql: string, params: unknown[] = []) =>
  (await s.store.read((tx) => tx.query(sql, params as never))).rows as Record<string, unknown>[];
const expense = (sv: number, date: string, category: string, pieces: number | string) =>
  write(s.store, ctx(), {
    sv,
    ops: [{ intent: "insert", table: "expenses", set: { date, category, pieces } }],
  });
/** The derived table as query reads it: [category, count, pieces], by category. */
const byCategory = async () =>
  (await query(s.store, ctx(), { table: "by_category" })).rows
    .map((x) => x.values as Record<string, unknown>)
    .map((v) => [v["c"], v["n"], v["p"]])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
/** The last operation's events: type, and the `target` and `key` blocks. */
const lastOp = async () => {
  const evs = await rows(
    "SELECT seq, type FROM events WHERE op = (SELECT max(op) FROM events) ORDER BY seq",
  );
  const blocks = await rows(
    `SELECT c.seq, c.path, c.body FROM content c JOIN events e ON e.seq = c.seq
     WHERE e.op = (SELECT max(op) FROM events) AND c.path IN ('target', 'key')`,
  );
  const block = (seq: unknown, path: string) => {
    const b = blocks.find((x) => x["seq"] === seq && x["path"] === path)?.["body"];
    return typeof b === "string" ? (JSON.parse(b) as Record<string, unknown>) : undefined;
  };
  return evs.map((e) => ({
    seq: Number(e["seq"]),
    type: e["type"] as string,
    target: block(e["seq"], "target"),
    key: block(e["seq"], "key"),
  }));
};
async function refused(f: () => Promise<unknown>) {
  const before = await tail();
  const snap = await s.store.read(snapshot);
  try {
    await f();
  } catch (e) {
    const x = e as { code?: string; detail?: Record<string, unknown> };
    if (x.code === undefined) throw e;
    // A refusal logs nothing and changes nothing.
    expect(await tail()).toBe(before);
    expect(await s.store.read(snapshot)).toEqual(snap);
    return { code: x.code, ...(x.detail ?? {}) };
  }
  throw new Error("not refused");
}

beforeAll(async () => {
  s = await openReusable("saveslot-schema-derived-added-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  await createTenant(
    s.store,
    createOpsContext({
      tenant: TENANT,
      actor: USER,
      trigger: null,
      task: null,
      visibility: { kind: "all" },
      idempotency_key_window: 86_400_000,
      idempotency_window: 600_000,
      now: "2026-11-05T00:00:00.000Z",
      confirmation: null,
    }),
  );
  await draft(structuredClone(DOCUMENT));
  await expense(1, "2026-11-01", "food", 2);
  await expense(1, "2026-11-02", "food", 3);
  await expense(1, "2026-11-02", "rent", 1);
}, T);

describe("applied at once (add_derived_table in the policy)", () => {
  it(
    "filled in the switch's operation: a write.derived per group, each with its key, read_pos the switch",
    async () => {
      const r = await draft(adding());
      expect(r).toMatchObject({
        outcome: "applied",
        sv: 2,
        impact: { rows_affected: 0, derived_changed: [{ table: "by_category", rows: 2 }] },
      });
      expect(r.changes).toEqual([
        expect.objectContaining({ target: { table: "by_category" }, change: "add_derived_table" }),
      ]);
      const op = await lastOp();
      expect(op.map((e) => e.type)).toEqual([
        "schema.draft_submitted",
        "schema.compiled",
        "schema.confirmed",
        "schema.switched",
        "write.derived",
        "write.derived",
      ]);
      const switched = op[3]?.seq;
      const fills = op.slice(4);
      for (const f of fills) {
        expect(f.target).toMatchObject({
          table: "t2",
          rule_version: 1,
          read_pos: switched,
          reads: [{ table: "t1" }],
          emptied: false,
        });
        expect(f.key).toBeDefined();
      }
      // Within the table by partition ID.
      const partitions = fills.map((f) => f.target?.["partition"] as string);
      expect(partitions).toEqual([...partitions].sort());
      expect(fills.map((f) => f.key?.["values"]).sort()).toEqual([["food"], ["rent"]]);

      expect(await byCategory()).toEqual([
        ["food", "2", "5"],
        ["rent", "1", "1"],
      ]);
      // A write after it refreshes the table as any write does.
      await expense(2, "2026-11-03", "rent", 4);
      expect(await byCategory()).toEqual([
        ["food", "2", "5"],
        ["rent", "2", "5"],
      ]);
    },
    T,
  );

  it(
    "a slot with no rows: the table added empty, no write.derived",
    async () => {
      await s.reset();
      await createTenant(
        s.store,
        createOpsContext({
          tenant: TENANT,
          actor: USER,
          trigger: null,
          task: null,
          visibility: { kind: "all" },
          idempotency_key_window: 86_400_000,
          idempotency_window: 600_000,
          now: "2026-11-05T00:00:00.000Z",
          confirmation: null,
        }),
      );
      await draft(structuredClone(DOCUMENT));
      const r = await draft(adding());
      expect(r.impact.derived_changed).toEqual([]);
      expect((await lastOp()).map((e) => e.type).at(-1)).toBe("schema.switched");
      expect(await byCategory()).toEqual([]);
    },
    T,
  );

  it(
    "a rule failing on the data: validation_failed (rule_sql_rejected, runtime) at its rule, nothing logged",
    async () => {
      await expense(1, "2026-11-03", "food", "9000000000000000000");
      expect(await refused(() => draft(adding(SCALED)))).toEqual({
        code: "validation_failed",
        reason: "schema",
        details: [{ path: "tables/0/rule/sql", code: "rule_sql_rejected", sql_reason: "runtime" }],
      });
    },
    T,
  );

  it(
    "with a table rebuilt in the same draft: not_in_this_version, nothing logged",
    async () => {
      const doc = adding();
      doc.tables.unshift({
        ...EXPENSES,
        id: "t1",
        fields: [...EXPENSES.fields, { name: "shop", type: "text", description: "where" }],
      } as never);
      expect(await refused(() => draft(doc))).toMatchObject({
        code: "not_in_this_version",
        reason: "not_implemented",
        param: "document",
      });
    },
    T,
  );
});

describe("waiting for confirmation", () => {
  it(
    "filled when confirmed, on the data as it is then; the receipt of the draft gives no rows yet",
    async () => {
      const r = await draft(adding(BY_CATEGORY, { rename: true }));
      expect(r).toMatchObject({ outcome: "pending", impact: { derived_changed: [] } });
      await expense(1, "2026-11-04", "fees", 7);
      const done = await resolve(s.store, ctx(), {
        id: r.item.id,
        decision: "confirm",
        item_ver: r.item.item_ver,
      });
      expect(done).toMatchObject({ status: "resolved", schema: { switched: true, sv: 2 } });
      const op = await lastOp();
      expect(op.map((e) => e.type)).toEqual([
        "item.resolved",
        "schema.confirmed",
        "schema.switched",
        "write.derived",
        "write.derived",
        "write.derived",
      ]);
      for (const f of op.slice(3)) {
        expect(f.target?.["read_pos"]).toBe(op[2]?.seq);
        expect(f.key).toBeDefined();
      }
      expect(await byCategory()).toEqual([
        ["fees", "1", "7"],
        ["food", "2", "5"],
        ["rent", "1", "1"],
      ]);
    },
    T,
  );

  it(
    "tried when submitted: a rule failing on the data then refuses the draft",
    async () => {
      await expense(1, "2026-11-03", "food", "9000000000000000000");
      expect(await refused(() => draft(adding(SCALED, { rename: true })))).toEqual({
        code: "validation_failed",
        reason: "schema",
        details: [{ path: "tables/1/rule/sql", code: "rule_sql_rejected", sql_reason: "runtime" }],
      });
    },
    T,
  );

  it(
    "a rule failing on data written while it waited: draft_outdated (rule_eval_failed), nothing logged, the item open",
    async () => {
      const r = await draft(adding(SCALED, { rename: true }));
      expect(r.outcome).toBe("pending");
      await expense(1, "2026-11-03", "food", "9000000000000000000");
      expect(
        await refused(() =>
          resolve(s.store, ctx(), {
            id: r.item.id,
            decision: "confirm",
            item_ver: r.item.item_ver,
          }),
        ),
      ).toEqual({ code: "draft_outdated", reason: "rule_eval_failed", current_sv: 1 });
      expect(await rows("SELECT state FROM pending_items WHERE id = $1", [r.item.id])).toEqual([
        { state: "open" },
      ]);
    },
    T,
  );
});

describe("the log replayed into an empty storage", () => {
  it(
    "gives the same state, the derived table and its partitions included",
    async () => {
      await draft(adding());
      await expense(2, "2026-11-03", "rent", 4);
      const replica = await openReusable("saveslot-schema-derived-added-replica-");
      try {
        const last = await tail();
        const events = await rows("SELECT * FROM events ORDER BY seq");
        const content = await rows("SELECT * FROM content ORDER BY seq, path");
        await replica.store.write(async (tx) => {
          const insert = async (table: string, all: readonly Record<string, unknown>[]) => {
            for (const e of all) {
              const cols = Object.keys(e);
              const marks = cols.map((_, i) => `$${i + 1}`).join(", ");
              await tx.query(
                `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${marks})`,
                Object.values(e) as never,
              );
            }
          };
          await insert("events", events);
          await insert("content", content);
          await applyEvents(tx, await readEvents(tx, 1, last));
        });
        const kept = new Set(
          KERNEL_TABLES.filter((t) => t.class !== "materialized").map((t) => t.name),
        );
        const state = async (store: typeof s.store) => {
          const all = await store.read(snapshot);
          return Object.fromEntries(Object.entries(all).filter(([name]) => !kept.has(name)));
        };
        const got = await state(replica.store);
        expect(got).toEqual(await state(s.store));
        expect(Object.keys(got)).toContain("partitions");
        expect((got["partitions"] as unknown[]).length).toBe(2);
      } finally {
        await replica.close();
      }
    },
    T,
  );
});
