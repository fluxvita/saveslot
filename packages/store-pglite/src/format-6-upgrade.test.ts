// The step from storage format 5 to 6 on a store with data (docs/zh-CN/process/decisions/
// table-indexes-format-6.md §5 "怎么验"; 02-architecture §8 «内核按 schema 建的索引»): a text value
// near the limit in a group of duplicate keys, a step that fails half way, and a switch that changes
// `duplicate_keys` on a table already written. Fictional data.

import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createOpsContext,
  createTenant,
  META_KEYS,
  physicalDefinitions,
  query,
  reconcileLog,
  resolve,
  STORAGE_FORMAT_VERSION,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import {
  createKeyCache,
  entitiesByKey,
  entitiesByKeyWhole,
  existingKeys,
  existingKeysWhole,
  indexSet,
  similarKeys,
  similarKeysWhole,
  tableKeys,
} from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PgliteTenantStore } from "./backend.ts";
import { PgliteStoreError } from "./errors.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";
import { testBackend } from "./testing/test-backend.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"5".repeat(26)}`;
const USER = `u_${"3".repeat(26)}`;
const F = STORAGE_FORMAT_VERSION;

const roots: string[] = [];
function tenantDir(): string {
  const root = mkdtempSync(join(tmpdir(), "saveslot-format-6-"));
  roots.push(root);
  return join(root, "tenant");
}
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
}, T);

const ref = (dir: string) => ({ kind: "pglite", dir }) as const;
/** The kernel's backend: opening a store of format 5 runs the kernel's real step to 6. */
const current = () => testBackend({ analyze: "stale" });
/** A backend of format 5 with no steps: opens a store of format 5 as it is, upgrading nothing. */
const atFormat5 = () => testBackend({ analyze: "stale", formatUpgrade: { format: 5, steps: [] } });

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
    now: `2026-11-06T06:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

/** `n` characters that do not compress: an index on the value itself could not hold them. */
function noise(seed: string, n: number): string {
  let out = "";
  let h = seed;
  while (out.length < n) {
    h = createHash("sha256").update(h).digest("base64");
    out += h;
  }
  return out.slice(0, n);
}
/** Close to the 8 KB text limit. */
const LONG = 7_900;

const text = (name: string) => ({ name, type: "text", description: name });
/** Meals: the same note is likely written twice. */
const MEALS = {
  name: "meals",
  kind: "base",
  description: "one row per meal",
  time: { type: "event", field: "day" },
  fields: [{ name: "day", type: "date", required: true, description: "the day" }, text("note")],
  duplicate_keys: [["note"]],
};
/** A timeless table: format 6 adds `last_ver` to it. */
const PANTRY = {
  name: "pantry",
  kind: "base",
  description: "what is in the pantry",
  time: { type: "none" },
  fields: [text("item")],
};

async function draft(store: TenantStore, document: Record<string, unknown>): Promise<void> {
  const d = (await schemaDraft(store, ctx("schema"), { document })) as Any;
  if (d.outcome === "pending")
    await resolve(store, ctx(), {
      id: d.item.id,
      decision: "confirm",
      item_ver: d.item.item_ver,
    } as never);
}

/** A new store of the kernel's format, its slot `food` made with `tables`, open. */
async function made(tables: readonly unknown[]): Promise<{ dir: string; s: PgliteTenantStore }> {
  const dir = tenantDir();
  const s = await current().open(ref(dir), { create: true });
  await createTenant(s, ctx());
  await draft(s, { slot: "food", base_version: null, timezone: "Asia/Shanghai", tables });
  return { dir, s };
}

const w = (store: TenantStore, ops: unknown[]): Promise<Any> =>
  write(store, ctx("w"), { sv: 1, ops });
const meal = (set: Record<string, unknown>) => ({ intent: "insert", table: "meals", set });

/**
 * Takes a store of format 6 back to the shape of format 5: format 5's DDL is format 6's minus
 * exactly the kernel's indexes on the base tables and their version tables (`<table>__i_…`), the
 * column `last_ver` of timeless tables, the table `entity_keys` (its indexes with it) and the
 * function `saveslot_text_sha256`. There is no code of
 * format 5 left to make such a store, so it is made of one of format 6. Closes the store.
 */
async function toFormat5(s: PgliteTenantStore): Promise<void> {
  await s.write(async (tx) => {
    const idx = await tx.query<{ i: string }>(
      `SELECT indexname AS i FROM pg_indexes
        WHERE schemaname = 'public' AND tablename LIKE 't\\_%' AND indexname LIKE '%\\_\\_i\\_%'`,
    );
    for (const { i } of idx.rows) await tx.query(`DROP INDEX "${i}"`);
    const cols = await tx.query<{ t: string }>(
      `SELECT table_name AS t FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name LIKE 't\\_%' AND column_name = 'last_ver'`,
    );
    for (const { t } of cols.rows) await tx.query(`ALTER TABLE "${t}" DROP COLUMN last_ver`);
    await tx.query("DROP TABLE entity_keys");
    await tx.query("DROP FUNCTION saveslot_text_sha256(text)");
    await tx.query("UPDATE meta SET value = '5' WHERE key = $1", [META_KEYS.storageFormat]);
  });
  await s.close();
}

/** What the step adds, as the store has it. */
const added = (s: PgliteTenantStore) =>
  s.read(async (tx) => ({
    format: Number(
      (
        await tx.query<{ value: string }>("SELECT value FROM meta WHERE key = $1", [
          META_KEYS.storageFormat,
        ])
      ).rows[0]?.value,
    ),
    indexes: (
      await tx.query<{ i: string; d: string }>(
        `SELECT indexname AS i, indexdef AS d FROM pg_indexes
          WHERE schemaname = 'public' AND indexname LIKE '%\\_\\_i\\_%' ORDER BY 1`,
      )
    ).rows,
    lastVer: (
      await tx.query<{ t: string }>(
        `SELECT table_name AS t FROM information_schema.columns
          WHERE table_schema = 'public' AND column_name = 'last_ver' ORDER BY 1`,
      )
    ).rows.map((r) => r.t),
    functions: (
      await tx.query<{ f: string }>(
        "SELECT proname AS f FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'saveslot_text_sha256'",
      )
    ).rows.map((r) => r.f),
    entityKeys: (
      await tx.query<{ t: string }>(
        "SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' AND tablename = 'entity_keys'",
      )
    ).rows.map((r) => r.t),
  }));

/** The kernel's index set of every physical base table, as the step builds it, in its order. */
const expectedIndexes = (s: PgliteTenantStore) =>
  s.read(async (tx) =>
    [...(await physicalDefinitions(tx)).values()].flatMap((t) => [...indexSet(t)]),
  );

describe("the step from format 5 to 6 on a store with data", () => {
  it(
    "a text value near 8 KB in a group of duplicate keys: upgraded, indexed by its hash; the same value matches, a new long one is written",
    async () => {
      const { dir, s } = await made([MEALS]);
      const long = noise("first note", LONG);
      const first = await w(s, [meal({ day: "2026-11-01", note: long })]);
      expect(first.status).toBe("saved");
      const a = first.ops[0].target.row;
      await toFormat5(s);

      const t = await current().open(ref(dir));
      try {
        const now = await added(t);
        expect(now.format).toBe(F);
        expect(now.indexes.filter((x) => x.d.includes("saveslot_text_sha256("))).toHaveLength(1);
        expect(now.indexes.map((x) => x.i)).toEqual(
          (await expectedIndexes(t)).map(([n]) => n).sort(),
        );

        const again = await w(t, [meal({ day: "2026-11-02", note: long })]);
        expect(again.status).toBe("saved");
        expect(again.pending).toEqual([
          expect.objectContaining({ type: "flagged", reason: "duplicate_keys" }),
        ]);
        const dup = await t.read((tx) =>
          tx.query<{ body: string }>(
            `SELECT c.body FROM events e JOIN content c ON c.seq = e.seq AND c.path = 'duplicate'
              WHERE e.type = 'write.base' AND e.target_row = $1`,
            [again.ops[0].target.row],
          ),
        );
        expect(dup.rows.map((r) => JSON.parse(r.body).matched)).toEqual([[a]]);

        const other = await w(t, [meal({ day: "2026-11-03", note: noise("second note", LONG) })]);
        expect(other.status).toBe("saved");
        expect(other.pending ?? []).toEqual([]);
      } finally {
        await t.close();
      }
    },
    T,
  );

  it(
    "a step failing half way: upgrade_failed, the store of format 5 with nothing of the step; the next open upgrades",
    async () => {
      const { dir, s } = await made([MEALS, PANTRY]);
      await w(s, [meal({ day: "2026-11-01", note: "noodles" })]);
      await w(s, [{ intent: "insert", table: "pantry", set: { item: "rice" } }]);
      const expected = await expectedIndexes(s);
      await toFormat5(s);

      // An index of the name of the last index the step builds, made first: the step fails on it,
      // after the function, the columns and every other index.
      const [name, stmt] = expected.at(-1) as [string, string];
      const on = /ON "([^"]+)"/.exec(stmt)?.[1] as string;
      const five = await atFormat5().open(ref(dir));
      try {
        await five.write((tx) => tx.query(`CREATE INDEX "${name}" ON "${on}" (row_id)`));
      } finally {
        await five.close();
      }

      const failed = await current()
        .open(ref(dir))
        .then(
          () => undefined,
          (e: unknown) => e,
        );
      expect(failed).toBeInstanceOf(PgliteStoreError);
      expect((failed as PgliteStoreError).code).toBe("upgrade_failed");
      // duplicate_table: the index's name is taken.
      expect((failed as PgliteStoreError).sqlState).toBe("42P07");

      const after = await atFormat5().open(ref(dir));
      try {
        expect(await added(after)).toEqual({
          format: 5,
          indexes: [{ i: name, d: expect.stringContaining("(row_id)") }],
          lastVer: [],
          functions: [],
          entityKeys: [],
        });
        await after.write((tx) => tx.query(`DROP INDEX "${name}"`));
      } finally {
        await after.close();
      }

      const t = await current().open(ref(dir));
      try {
        const now = await added(t);
        expect(now.format).toBe(F);
        expect(now.indexes.map((x) => x.i)).toEqual(expected.map(([n]) => n).sort());
        expect(now.lastVer).toHaveLength(1);
        expect(now.functions).toEqual(["saveslot_text_sha256"]);
        expect(now.entityKeys).toEqual(["entity_keys"]);
      } finally {
        await t.close();
      }
    },
    T,
  );
});

describe("a switch on a written table aligns its indexes", () => {
  let s: ReusableStore;
  let scratch: ReusableStore;
  beforeAll(async () => {
    s = await openReusable("saveslot-format-6-switch-");
    scratch = await openReusable("saveslot-format-6-switch-scratch-");
  }, T);
  afterAll(async () => {
    await s?.close();
    await scratch?.close();
  }, T);

  it(
    "duplicate_keys [[a]] to [[b]]: the index on a dropped, the one on b built; replay gives the same",
    async () => {
      const PAIRS = {
        name: "pairs",
        kind: "base",
        description: "two notes a day",
        time: { type: "event", field: "day" },
        fields: [
          { name: "day", type: "date", required: true, description: "the day" },
          text("a"),
          text("b"),
        ],
        duplicate_keys: [["a"]],
      };
      await createTenant(s.store, ctx());
      await draft(s.store, { slot: "food", base_version: null, timezone: "UTC", tables: [PAIRS] });
      const pair = (a: string, b: string) => ({
        intent: "insert",
        table: "pairs",
        set: { day: "2026-11-01", a, b },
      });
      await w(s.store, [pair("tea", "green")]);
      await w(s.store, [pair("tea", "black")]);

      const sets = async () => {
        const defs = await s.store.read((tx) => physicalDefinitions(tx));
        expect(defs.size).toBe(1);
        const t = [...defs.values()][0] as Any;
        const id = (n: string) => t.fields.find((f: Any) => f.name === n).id as string;
        const names = await s.store.read(
          async (tx) =>
            (
              await tx.query<{ i: string; d: string }>(
                `SELECT indexname AS i, indexdef AS d FROM pg_indexes
                WHERE schemaname = 'public' AND indexname LIKE '%\\_\\_i\\_%' ORDER BY 1`,
              )
            ).rows,
        );
        return { set: indexSet(t), a: `f_${id("a")}`, b: `f_${id("b")}`, names };
      };
      const before = await sets();
      const onA = before.names.filter((x) => x.d.includes(`saveslot_text_sha256(${before.a})`));
      expect(onA).toHaveLength(1);
      expect(before.names.map((x) => x.i)).toEqual([...before.set.keys()].sort());

      await draft(s.store, {
        slot: "food",
        base_version: 1,
        timezone: "UTC",
        tables: [{ ...PAIRS, duplicate_keys: [["b"]] }],
      });
      const after = await sets();
      expect(after.a).toBe(before.a);
      // The table is kept, not rebuilt: its definition is that of version 2.
      expect([...after.set.keys()]).not.toEqual([...before.set.keys()]);
      expect(after.names.map((x) => x.i)).toEqual([...after.set.keys()].sort());
      expect(after.names.map((x) => x.i)).not.toContain(onA[0]?.i);
      expect(after.names.filter((x) => x.d.includes(`saveslot_text_sha256(${after.a})`))).toEqual(
        [],
      );
      expect(
        after.names.filter((x) => x.d.includes(`saveslot_text_sha256(${after.b})`)),
      ).toHaveLength(1);

      const r = await reconcileLog({ live: s.store, scratch: scratch.store });
      expect(r.mismatches).toEqual([]);
      expect(r.mismatches_total).toBe(0);
    },
    T,
  );
});

describe("last_ver", () => {
  it(
    "is the operation of the ver a read gives, after an insert, two changes in one request and a revoke, as after an upgrade",
    async () => {
      const { dir, s } = await made([PANTRY]);
      const physical = "t_t1_v1";
      /** Each row: the ver a read gives (`v<operation>.<restores>`) against the stored last_ver. */
      const both = async (store: TenantStore & PgliteTenantStore) => {
        const r = (await query(store, ctx(), { table: "pantry", include_revoked: true })) as Any;
        const read = new Map<string, number>(
          (r.rows as Any[]).map((x) => [
            x.row as string,
            Number(/^v([0-9]+)\./.exec(String(x.ver))?.[1]),
          ]),
        );
        const stored = await store.read((tx) =>
          tx.query<{ row_id: string; last_ver: string | null }>(
            `SELECT row_id, last_ver::text FROM "${physical}"`,
          ),
        );
        return stored.rows.map((x) => [x.row_id, Number(x.last_ver), read.get(x.row_id)]);
      };
      const check = async (store: TenantStore & PgliteTenantStore, what: string) => {
        for (const [row, stored, read] of await both(store))
          expect(stored, `${what}: ${String(row)}`).toBe(read);
      };
      const a = (await w(s, [{ intent: "insert", table: "pantry", set: { item: "rice" } }])).ops[0]
        .target.row;
      await w(s, [{ intent: "insert", table: "pantry", set: { item: "salt" } }]);
      await check(s, "inserted");
      await w(s, [
        { intent: "update", table: "pantry", row: a, set: { item: "brown rice" } },
        { intent: "update", table: "pantry", row: a, set: { item: "black rice" } },
      ]);
      await check(s, "two changes in one request");
      await w(s, [{ intent: "revoke", table: "pantry", row: a }]);
      await check(s, "revoked");
      await toFormat5(s);
      const t = await current().open(ref(dir));
      try {
        await check(t, "upgraded");
      } finally {
        await t.close();
      }
    },
    T,
  );
});

describe("entity_keys", () => {
  it(
    "filled by the upgrade from row_origins and the stored key blocks: as a replay builds it; lookups as the whole-table reading",
    async () => {
      const BUDGETS = {
        name: "budgets",
        kind: "base",
        description: "a budget by category over time",
        time: { type: "state", granularity: "date" },
        fields: [
          { name: "category", type: "text", required: true, description: "the category" },
          { name: "amount", type: "text", description: "how much" },
        ],
        entity_key: ["category"],
      };
      const { dir, s } = await made([BUDGETS]);
      const budget = (category: string, amount: string, more: Record<string, unknown> = {}) => ({
        intent: "update",
        table: "budgets",
        entity_key: { category },
        set: { amount },
        valid_from: "2026-10-01",
        ...more,
      });
      const food = await w(s, [budget("food", "1")]);
      const travel = await w(s, [budget("travel", "2")]);
      await w(s, [budget("Food Supplies", "3")]);
      // Created and revoked by one request: no key cell, a version all the same.
      await w(s, [
        budget("zz", "4"),
        { intent: "revoke", table: "budgets", entity_key: { category: "zz" } },
      ]);
      await w(s, [budget("food", "5", { ver: food.ops[0].ver })]);
      const gone = await w(s, [
        {
          intent: "revoke",
          table: "budgets",
          entity: travel.ops[0].target.entity,
          ver: travel.ops[0].ver,
        },
      ]);
      expect(gone.status).toBe("saved");
      await toFormat5(s);

      const t = await current().open(ref(dir));
      const scratch = await current().open(ref(tenantDir()), { create: true });
      try {
        const rows = await t.read(
          async (tx) =>
            (await tx.query<{ n: unknown }>("SELECT count(*) AS n FROM entity_keys")).rows[0]?.n,
        );
        expect(Number(rows)).toBe(4);
        const r = await reconcileLog({ live: t, scratch });
        expect(r.mismatches).toEqual([]);
        expect(r.tables.find((x) => x.name === "entity_keys")?.rows).toBe(4);
        const defs = await t.read((tx) => physicalDefinitions(tx));
        const table = [...defs.values()][0] as Any;
        await t.read(async (tx) => {
          const stored = await tableKeys(tx, table);
          for (const k of stored.values()) {
            expect(await entitiesByKey(tx, table, k)).toEqual(
              await entitiesByKeyWhole(tx, table, k),
            );
            expect(await similarKeys(tx, table, k, [], createKeyCache())).toEqual(
              await similarKeysWhole(tx, table, k),
            );
          }
          expect(await existingKeys(tx, table, 10)).toEqual(await existingKeysWhole(tx, table, 10));
          expect(await existingKeys(tx, table, 10)).toEqual([
            "travel",
            "food",
            "zz",
            "Food Supplies",
          ]);
        });
      } finally {
        await t.close();
        await scratch.close();
      }
    },
    T,
  );

  it(
    "a table rebuilt by a switch and a keyed table it retired: each row from the latest physical table of its table; as a replay and the whole-table reading",
    async () => {
      const state = { type: "state", granularity: "date" };
      const keyed = (name: string) => ({
        name,
        kind: "base",
        description: name,
        time: state,
        fields: [
          { name: "name", type: "text", required: true, description: "the name" },
          { name: "amount", type: "text", description: "how much" },
        ],
        entity_key: ["name"],
      });
      const { dir, s } = await made([keyed("budgets"), keyed("trips")]);
      const by = (table: string, name: string, amount: string, more: object = {}) => ({
        intent: "update",
        table,
        entity_key: { name },
        set: { amount },
        valid_from: "2026-10-01",
        ...more,
      });
      const food = await w(s, [by("budgets", "food", "1")]);
      await w(s, [by("budgets", "rent", "2")]);
      await w(s, [by("trips", "paris", "3")]);
      await w(s, [by("trips", "rome", "4")]);
      // Version 2: budgets rebuilt (a required field with a constant), trips dropped (retired).
      const defs = await s.read((tx) => physicalDefinitions(tx));
      const budgets = [...defs.values()].find((t) => t.name === "budgets") as Any;
      await draft(s, {
        slot: "food",
        base_version: 1,
        timezone: "Asia/Shanghai",
        tables: [
          {
            ...keyed("budgets"),
            id: budgets.id,
            fields: [
              ...budgets.fields,
              {
                name: "tier",
                type: "integer",
                required: true,
                description: "tier",
                backfill: { const: 0 },
              },
            ],
          },
        ],
        drop_tables: ["trips"],
      });
      const now = await s.read((tx) => physicalDefinitions(tx));
      expect([...now.keys()].sort()).toEqual(["t_t1_v1", "t_t1_v2", "t_t2_v1"]);
      // Written after the switch: only the new physical table has it, so a row taken from the
      // retired one would put food behind rent.
      const later = (await write(s, ctx("w"), {
        sv: 2,
        ops: [by("budgets", "food", "5", { ver: food.ops[0].ver })],
      })) as Any;
      expect(later.status, JSON.stringify(later)).toBe("saved");
      await toFormat5(s);

      const t = await current().open(ref(dir));
      const scratch = await current().open(ref(tenantDir()), { create: true });
      try {
        const r = await reconcileLog({ live: t, scratch });
        expect(r.mismatches).toEqual([]);
        expect(r.tables.find((x) => x.name === "entity_keys")?.rows).toBe(4);
        const all = await t.read((tx) => physicalDefinitions(tx));
        await t.read(async (tx) => {
          for (const name of ["t_t1_v2", "t_t2_v1"]) {
            const def = all.get(name) as Any;
            for (const k of (await tableKeys(tx, def)).values())
              expect(await entitiesByKey(tx, def, k)).toEqual(await entitiesByKeyWhole(tx, def, k));
            expect(await existingKeys(tx, def, 10)).toEqual(await existingKeysWhole(tx, def, 10));
          }
          expect(await existingKeys(tx, all.get("t_t1_v2") as Any, 10)).toEqual(["food", "rent"]);
          expect(await existingKeys(tx, all.get("t_t2_v1") as Any, 10)).toEqual(["rome", "paris"]);
        });
      } finally {
        await t.close();
        await scratch.close();
      }
    },
    T,
  );
});
