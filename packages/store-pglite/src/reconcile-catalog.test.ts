// What `log.reconcile` compares of each table's structure (kernel ops/reconcile-log.ts `catalogOf`):
// read for the whole store in three queries, it must give every table the columns, primary key and
// indexes one query per table gives, column for column, in the same order, with the columns the
// comparison leaves out (`catalog`'s `profile` and `samples`) left out. Fictional names.

import {
  createOpsContext,
  createTenant,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { catalogOf } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: rows read as JSON
type Any = any;

let s: ReusableStore;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: "2026-11-10T08:00:00.000Z",
    confirmation: null,
  });

beforeAll(async () => {
  s = await openReusable("saveslot-reconcile-catalog-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);

/** The structure of one table, one query each, as the comparison read it before `catalogOf`. */
async function oneTable(tx: Any, table: string) {
  const left = table === "catalog" ? ["profile", "samples"] : [];
  const columns = (
    await tx.query(
      `SELECT column_name, data_type, numeric_precision, numeric_scale, is_nullable
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`,
      [table],
    )
  ).rows
    .filter((c: Any) => !left.includes(c.column_name))
    .map((c: Any) => ({
      name: c.column_name,
      type: c.data_type,
      shape: `${c.column_name} ${c.data_type}(${c.numeric_precision ?? ""},${c.numeric_scale ?? ""}) ${c.is_nullable}`,
    }));
  const key = (
    await tx.query(
      `SELECT k.column_name
         FROM information_schema.table_constraints c
         JOIN information_schema.key_column_usage k
           ON k.constraint_name = c.constraint_name AND k.table_schema = c.table_schema
              AND k.table_name = c.table_name
         WHERE c.table_schema = 'public' AND c.table_name = $1 AND c.constraint_type = 'PRIMARY KEY'
         ORDER BY k.ordinal_position`,
      [table],
    )
  ).rows.map((x: Any) => x.column_name);
  const indexes = (
    await tx.query(
      "SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = $1",
      [table],
    )
  ).rows
    .map((x: Any) => `INDEX ${x.indexname}: ${x.indexdef}`)
    .sort((a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0));
  return { columns, key, indexes };
}

it(
  "every table's columns, primary key and indexes, read for the store at once, as one table's read alone",
  async () => {
    await createTenant(s.store, ctx());
    // A state table, a timeless one with a key group (its text field indexed by an expression), an
    // event table and a derived table reading it, each written once; then a switch that rebuilds the
    // state table: business and version tables of two versions, the derived table's, the kernel's
    // indexes on them, beside the store's own tables.
    const BUDGET = {
      name: "budget",
      kind: "base",
      description: "the budget over time",
      time: { type: "state", granularity: "date" },
      fields: [{ name: "amount", type: "decimal", required: true, description: "a", scale: 2 }],
    };
    const NOTES = {
      name: "notes",
      kind: "base",
      description: "notes",
      time: { type: "none" },
      duplicate_keys: [["text"]],
      fields: [{ name: "text", type: "text", required: true, description: "t" }],
    };
    const DRINKS = {
      name: "drinks",
      kind: "base",
      description: "one row per drink",
      time: { type: "event", field: "date" },
      fields: [
        { name: "date", type: "date", required: true, description: "the day" },
        { name: "kcal", type: "integer", required: true, description: "energy" },
      ],
    };
    const DAILY = {
      name: "drinks_daily",
      kind: "derived",
      description: "energy from drinks per day",
      rule: {
        sql: "SELECT date, sum(kcal) AS total FROM drinks GROUP BY date",
        time_dependency: "bucketed",
      },
      fields: [
        { name: "date", description: "the day" },
        { name: "total", description: "energy that day" },
      ],
    };
    await schemaDraft(s.store, ctx(), {
      document: {
        slot: "home",
        base_version: null,
        timezone: "UTC",
        tables: [BUDGET, NOTES, DRINKS, DAILY],
      },
    });
    await write(s.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: "the budget is 10, a note, and a drink" }],
      ops: [
        { table: "budget", intent: "insert", valid_from: "2026-10-01", set: { amount: "10" } },
        { table: "notes", intent: "insert", set: { text: "one" } },
        { table: "drinks", intent: "insert", set: { date: "2026-10-02", kcal: 120 } },
      ],
    } as never);
    const d: Any = await schemaDraft(s.store, ctx(), {
      document: {
        slot: "home",
        base_version: 1,
        timezone: "UTC",
        tables: [{ ...BUDGET, fields: [{ ...BUDGET.fields[0], scale: 1 }] }, NOTES, DRINKS, DAILY],
      },
    });
    const done: Any = await resolve(s.store, ctx(), {
      id: d.item.id,
      decision: "confirm",
      item_ver: d.item.item_ver,
    } as never);
    expect(done.schema).toEqual({ switched: true, sv: 2, source_deletion_lost: ["budget"] });
    await s.store.read(async (tx) => {
      const tables = (
        await tx.query<{ tablename: string }>(
          "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
        )
      ).rows.map((x) => x.tablename);
      const cat = await catalogOf(tx);
      for (const t of tables) {
        expect({ t, ...(await oneTable(tx, t)) }).toEqual({
          t,
          columns: cat.columns(t),
          key: cat.key(t),
          indexes: cat.indexes(t),
        });
      }
      // The cases it must hold on: a business table and its version table, with a key and the
      // kernel's indexes; a table with columns left out of the comparison.
      const business = tables.filter((t) => /^t_t\d+_v\d+$/.test(t));
      const version = tables.filter((t) => t.endsWith("__ver"));
      // Two versions of the budget's tables (the switch rebuilt it), the notes' and the drinks'.
      expect([business.length, version.length]).toEqual([4, 4]);
      for (const t of [...business, ...version]) {
        expect(cat.key(t).length).toBeGreaterThan(0);
        expect(cat.indexes(t).length).toBeGreaterThan(1);
      }
      // The derived table's, and the expression index a key group's text field gets.
      const derived = tables.filter((t) => /^d_t\d+_v\d+$/.test(t));
      expect(derived.length).toBe(1);
      expect(cat.key(derived[0] as string).length).toBeGreaterThan(0);
      expect(
        business.flatMap((t) => cat.indexes(t)).filter((x) => x.includes("saveslot_text_sha256(")),
      ).toHaveLength(1);
      const names = cat.columns("catalog").map((c) => c.name);
      expect(names.length).toBeGreaterThan(0);
      expect(names.filter((n) => n === "profile" || n === "samples")).toEqual([]);
      // A table the store does not have: nothing.
      expect([cat.columns("nope"), cat.key("nope"), cat.indexes("nope")]).toEqual([[], [], []]);
    });
  },
  T,
);
