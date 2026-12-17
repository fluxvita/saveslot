// The entity key index `entity_keys` filled by the step from storage format 5 to 6
// (docs/zh-CN/process/decisions/table-indexes-format-6.md §5 "步骤的形状", "怎么验"; 02-architecture
// §8 «Format versions, export, import and restore»), on PGlite and, in the PostgreSQL run, on PostgreSQL: the rows as
// a replay builds them and lookups as the whole-table reading, for a table written and revoked, a
// table rebuilt by a switch with a keyed table it retired (each row from the latest physical table
// of its table), and more entities than two chunks of the fill. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createOpsContext,
  createTenant,
  physicalDefinitions,
  reconcileLog,
  resolve,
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
  similarKeys,
  similarKeysWhole,
  tableKeys,
} from "@fluxvita/saveslot-kernel/testing";
import { afterAll, describe, expect, it } from "vitest";
import type { PgliteTenantStore } from "./backend.ts";
import { toFormat5 } from "./testing/format-5.fixture.ts";
import { testBackend } from "./testing/test-backend.fixture.ts";

const T = 300_000;
const TENANT = `tn_${"5".repeat(26)}`;
const USER = `u_${"3".repeat(26)}`;

const roots: string[] = [];
function tenantDir(): string {
  const root = mkdtempSync(join(tmpdir(), "saveslot-entity-keys-upgrade-"));
  roots.push(root);
  return join(root, "tenant");
}
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
}, T);

const ref = (dir: string) => ({ kind: "pglite", dir }) as const;
/** The kernel's backend: opening a store of format 5 runs the kernel's real step to 6. */
const current = () => testBackend({ analyze: "stale" });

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

  it(
    "1,001 entities in one table, past two chunks of the fill: every row there; as a replay and the whole-table reading, at the chunk boundaries too",
    async () => {
      const PEOPLE = {
        name: "people",
        kind: "base",
        description: "a person by code over time",
        time: { type: "state", granularity: "date" },
        fields: [
          { name: "code", type: "text", required: true, description: "the code" },
          { name: "amount", type: "text", description: "how much" },
        ],
        entity_key: ["code"],
      };
      const { dir, s } = await made([PEOPLE]);
      const N = 1_001;
      const code = (i: number) => `p-${String(i).padStart(4, "0")}`;
      // 100 entities a request: the fill sets them in chunks of 500, so 1,001 crosses two
      // boundaries, and an entity dropped or doubled at one is a row too few or a mismatch.
      for (let i = 0; i < N; i += 100) {
        const ops = [];
        for (let j = i; j < Math.min(i + 100, N); j++)
          ops.push({
            intent: "update",
            table: "people",
            entity_key: { code: code(j) },
            set: { amount: String(j) },
            valid_from: "2026-10-01",
          });
        const r = await w(s, ops);
        expect(r.status, JSON.stringify(r).slice(0, 300)).toBe("saved");
      }
      await toFormat5(s);

      const t = await current().open(ref(dir));
      const scratch = await current().open(ref(tenantDir()), { create: true });
      try {
        const count = await t.read(
          async (tx) =>
            (await tx.query<{ n: unknown }>("SELECT count(*) AS n FROM entity_keys")).rows[0]?.n,
        );
        expect(Number(count)).toBe(N);
        const r = await reconcileLog({ live: t, scratch });
        expect(r.mismatches).toEqual([]);
        expect(r.tables.find((x) => x.name === "entity_keys")?.rows).toBe(N);
        const table = [...(await t.read((tx) => physicalDefinitions(tx))).values()][0] as Any;
        const codeField = table.fields.find((f: Any) => f.name === "code").id as string;
        await t.read(async (tx) => {
          for (const i of [0, 498, 499, 500, 501, 998, 999, 1_000]) {
            const k = { [codeField]: code(i) } as never;
            const found = await entitiesByKey(tx, table, k);
            expect(found, code(i)).toHaveLength(1);
            expect(found).toEqual(await entitiesByKeyWhole(tx, table, k));
          }
          expect(await existingKeys(tx, table, 1_000)).toEqual(
            await existingKeysWhole(tx, table, 1_000),
          );
        });
      } finally {
        await t.close();
        await scratch.close();
      }
    },
    T,
  );
});
