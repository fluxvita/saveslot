// The step from storage format 5 to 6 on a store with data (docs/zh-CN/process/decisions/
// table-indexes-format-6.md §5 "怎么验"; 02-architecture §8 «内核按 schema 建的索引»): a text value
// near the limit in a group of duplicate keys, a step that fails half way, and a switch that changes
// `duplicate_keys` on a table already written. Fictional data.

import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  confirmDeletion,
  createOpsContext,
  createTenant,
  META_KEYS,
  physicalDefinitions,
  previewDeletion,
  query,
  reconcileLog,
  resolve,
  STORAGE_FORMAT_VERSION,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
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
import { toFormat5 } from "./testing/format-5.fixture.ts";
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
    // Part 7: the columns, in order at the end of their tables, with their types and collations
    // (`frozen_by` is `COLLATE "C"`), the table, and the key.
    deletion:
      // In column order; the positions are not compared (a dropped column keeps its number).
      (
        await tx.query<{ t: string; c: string; ty: string; co: string | null }>(
          `SELECT table_name AS t, column_name AS c, data_type AS ty, collation_name AS co
          FROM information_schema.columns
          WHERE table_schema = 'public' AND (table_name IN ('slots', 'deletions', 'deleted_slot_ids'))
          ORDER BY table_name, ordinal_position`,
        )
      ).rows,
    requestKey: (
      await tx.query<{ c: string }>(
        // In the key's own order: `(op, key)` is another key.
        `SELECT a.attname AS c FROM pg_constraint k JOIN pg_attribute a
           ON a.attrelid = k.conrelid AND a.attnum = ANY(k.conkey)
          WHERE k.conrelid = 'request_keys'::regclass AND k.contype = 'p'
          ORDER BY array_position(k.conkey, a.attnum)`,
      )
    ).rows.map((r) => r.c),
    functions: (
      await tx.query<{ f: string }>(
        "SELECT proname AS f FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'saveslot_text_sha256'",
      )
    ).rows.map((r) => r.f),
    // read_log's last column: the step adds fetched_rows last, as a store made at 6 has it.
    readLogLast: (
      await tx.query<{ c: string }>(
        `SELECT column_name AS c FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'read_log'
          ORDER BY ordinal_position DESC LIMIT 1`,
      )
    ).rows[0]?.c,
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
            `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'duplicate'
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
        const back = await added(after);
        expect(back).toEqual({
          format: 5,
          indexes: [{ i: name, d: expect.stringContaining("(row_id)") }],
          lastVer: [],
          functions: [],
          readLogLast: "evaluated_at",
          deletion: back.deletion,
          requestKey: ["key"],
          entityKeys: [],
        });
        // Nothing of part 7 either: no new column, no new table.
        expect(back.deletion.map((x) => x.c)).not.toContain("frozen_by");
        expect(back.deletion.map((x) => x.c)).not.toContain("closed_by");
        expect(back.deletion.some((x) => x.t === "deleted_slot_ids")).toBe(false);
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
        expect(now.readLogLast).toBe("fetched_rows");
        expect(now.entityKeys).toEqual(["entity_keys"]);
      } finally {
        await t.close();
      }
    },
    T,
  );
});

describe("a tombstone in a format 5 log", () => {
  it(
    "refused: upgrade_failed, the store left at format 5 with nothing of the step (02-architecture §8 «升级机制»)",
    async () => {
      const { dir, s } = await made([MEALS]);
      await w(s, [meal({ day: "2026-11-01", note: "noodles" })]);
      await toFormat5(s);
      // A format 5 store holds no tombstone; one is put in its log as a row of the index columns,
      // the step reading no more of it than its type.
      const five = await atFormat5().open(ref(dir));
      try {
        await five.write((tx) =>
          tx.query(
            `INSERT INTO events (seq, header, header_hash, type, actor, at, op)
             SELECT max(seq) + 1, '{}', '', 'deletion.executed', 'system', max(at), max(seq) + 1
             FROM events`,
          ),
        );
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
      // Refused for the tombstone, not for anything else the step meets.
      expect(String((failed as Error).message) + String((failed as Error).cause ?? "")).toMatch(
        /a tombstone in a format 5 log/,
      );

      const after = await atFormat5().open(ref(dir));
      try {
        const back = await added(after);
        expect(back).toEqual({
          format: 5,
          indexes: [],
          lastVer: [],
          functions: [],
          readLogLast: "evaluated_at",
          deletion: back.deletion,
          requestKey: ["key"],
        });
        expect(back.deletion.map((x) => x.c)).not.toContain("frozen_by");
        const stretches = await after.read((tx) =>
          tx.query("SELECT to_regclass('erased_stretches') AS t"),
        );
        expect(stretches.rows).toEqual([{ t: null }]);
        const versions = await after.read((tx) =>
          tx.query("SELECT to_regclass('deletion_versions') AS t"),
        );
        expect(versions.rows).toEqual([{ t: null }]);
      } finally {
        await after.close();
      }
    },
    T,
  );
});

describe("part 7: a whole slot's deletion", () => {
  it(
    "upgraded, the store has the columns (last, in order), the table and the request keys' key a store made in format 6 has",
    async () => {
      const { dir, s } = await made([MEALS]);
      await w(s, [meal({ day: "2026-11-01", note: "noodles" })]);
      const fresh = await added(s);
      expect(fresh.requestKey).toEqual(["key", "op"]);
      expect(fresh.deletion.some((x) => x.t === "deleted_slot_ids")).toBe(true);
      await toFormat5(s);
      const t = await current().open(ref(dir));
      try {
        const now = await added(t);
        expect(now.format).toBe(F);
        expect(now.deletion).toEqual(fresh.deletion);
        expect(now.requestKey).toEqual(fresh.requestKey);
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

describe("deletion_versions", () => {
  const BUDGETS = {
    name: "budgets",
    kind: "base",
    description: "a budget over time",
    time: { type: "state", granularity: "date" },
    fields: [
      { name: "amount", type: "text", required: true, description: "how much" },
      { name: "note", type: "text", description: "a note" },
    ],
  };
  const NOTES = {
    name: "notes",
    kind: "base",
    description: "notes",
    time: { type: "none" },
    fields: [{ name: "what", type: "text", required: true, description: "what" }],
  };

  it(
    "filled from the log by the step as apply fills it, before last_ver: the same rows and the same vers after an upgrade, and as a replay gives them",
    async () => {
      const { dir, s } = await made([BUDGETS, NOTES]);
      const anchor = openFileAnchorStore(join(dirname(dir), "anchor.json"));
      let k = 0;
      const say = (ops: unknown[], text: string): Promise<Any> =>
        write(s, ctx("w"), {
          sv: 1,
          idempotency_key: `k-${++k}`,
          evidence: [{ kind: "user_message", text }],
          ops,
        });
      const deleteSaid = async (text: string) => {
        const id = (
          await s.read((tx) =>
            tx.query<{ source_id: string }>(
              `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
                WHERE c.path = 'text' AND c.body LIKE $1`,
              [`%${JSON.stringify(text)}%`],
            ),
          )
        ).rows[0]?.source_id as string;
        const { binding } = await previewDeletion(s, { sources: [id] });
        return (await confirmDeletion(s, anchor, ctx("delete"), {
          binding,
          handle: `dc_${++k}`,
        })) as Any;
      };
      // A state entity changed by a deletion that opens no cell (01-objects «版本标记 `ver`»): an
      // insert (S), revoked whole, refilled, the revoke's undo changing nothing; S deleted. That
      // deletion leaves the values as they were, so its outcome is `sources_changed` (09 §5.9); an
      // earlier version recorded it as `resegmented`, telling an item of no value apart from
      // nothing, and no history the operations reach gives `resegmented` with no cell moved. So the log an earlier
      // version wrote for this history is put in the stored state, below: its result target says
      // `resegmented`, and the entity has the deletion version apply records.
      const a = await say(
        [
          {
            intent: "insert",
            table: "budgets",
            valid_from: "2026-11-01",
            set: { amount: "12", note: "home" },
          },
        ],
        "S0",
      );
      const entity = a.ops[0].target.entity as string;
      const b = await say(
        [{ intent: "revoke", table: "budgets", entity, ver: a.ops[0].ver }],
        "S1",
      );
      const r = await say(
        [
          {
            intent: "update",
            table: "budgets",
            entity,
            ver: b.ops[0].ver,
            valid_from: "2026-11-01",
            set: { amount: "20" },
          },
        ],
        "S2",
      );
      await say([{ table: "budgets", entity, ver: r.ops[0].ver, revert: { undo: b.seq } }], "S3");
      const d1 = await deleteSaid("S0");
      await s.write(async (tx) => {
        const body = (
          await tx.query<{ body: string }>(
            "SELECT body FROM log_content WHERE seq = $1 AND path = 'results/0/target'",
            [d1.seq],
          )
        ).rows[0]?.body as string;
        const changed = body.replace('"outcome":"sources_changed"', '"outcome":"resegmented"');
        expect(changed).not.toBe(body);
        await tx.query(
          "UPDATE log_content SET body = $2, checksum = decode($3, 'hex'), checksum_text = NULL WHERE seq = $1 AND path = 'results/0/target'",
          [d1.seq, changed, createHash("sha256").update(changed).digest("hex")],
        );
        await tx.query("INSERT INTO deletion_versions (table_id, row_id, op) VALUES ($1, $2, $3)", [
          (JSON.parse(changed) as { table: string }).table,
          entity,
          d1.seq,
        ]);
      });
      // A timeless row whose value a deletion takes back (a change), and one whose giver only is
      // swapped (`sources_changed`: no version).
      const n = await say([{ intent: "insert", table: "notes", set: { what: "one" } }], "N0");
      const nRow = n.ops[0].target.row as string;
      await say([{ intent: "correct", table: "notes", row: nRow, set: { what: "two" } }], "N1");
      const d2 = await deleteSaid("N1");
      const m = await say([{ intent: "insert", table: "notes", set: { what: "same" } }], "M0");
      await say(
        [
          {
            intent: "update",
            table: "notes",
            row: m.ops[0].target.row,
            ver: m.ops[0].ver,
            set: { what: "same" },
          },
        ],
        "M1",
      );
      await deleteSaid("M1");

      const versions = (t: PgliteTenantStore) =>
        t.read(
          async (tx) =>
            (
              await tx.query<{ table_id: string; row_id: string; op: string }>(
                "SELECT table_id, row_id, op::text FROM deletion_versions ORDER BY 1, 2, 3",
              )
            ).rows,
        );
      const vers = async (t: PgliteTenantStore) => {
        const out: Record<string, string[]> = {};
        for (const table of ["budgets", "notes"])
          out[table] = (
            (await query(t, ctx(), { table, include_revoked: true } as never)) as Any
          ).rows.map((x: Any) => String(x.ver));
        return out;
      };
      const live = await versions(s);
      // The entity at d1 and the note at d2; the swapped giver gives none.
      expect(live.map((x) => [x.row_id, Number(x.op)])).toEqual(
        [
          [entity, Number(d1.seq)],
          [nRow, Number(d2.seq)],
        ].sort((x, y) => String(x[0]).localeCompare(String(y[0]))),
      );
      const before = await vers(s);
      expect(before["budgets"]?.every((v) => v === `v${d1.seq}.0`)).toBe(true);

      await toFormat5(s);
      const t = await current().open(ref(dir));
      const scratch = await openReusable("saveslot-format-6-deletion-versions-");
      try {
        expect(await versions(t)).toEqual(live);
        expect(await vers(t)).toEqual(before);
        const rec = await reconcileLog({ live: t, scratch: scratch.store });
        expect(rec.mismatches).toEqual([]);
      } finally {
        await t.close();
        await scratch.close();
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

// Part 8 of the step: a store of format 5 whose deletions restated items as having no value. 0.3.0
// wrote such an item's source rows from the `sources` block it was written with; `apply` now reads
// none for it (03-deletion «删除执行时的版本表», "replay"). The store is made by this build, those
// items' rows written back as 0.3.0 wrote them, and it is taken back to format 5.
describe("a store of format 5 whose deletions restated items as having no value", () => {
  const LUNCH = {
    name: "lunches",
    kind: "base",
    description: "one row per lunch",
    time: { type: "none" },
    fields: [
      { name: "amount", type: "text", required: true, description: "what it cost" },
      { name: "place", type: "text", description: "where" },
    ],
  };
  const BUDGET = {
    name: "budget",
    kind: "base",
    description: "the monthly budget over time",
    time: { type: "state", granularity: "date" },
    fields: [{ name: "amount", type: "text", required: true, description: "how much" }],
  };
  let scratch: ReusableStore;
  beforeAll(async () => {
    scratch = await openReusable("saveslot-format-6-no-value-scratch-");
  }, T);
  afterAll(async () => {
    await scratch?.close();
  }, T);

  /** The source table's rows, each as JSON, keyed by their item. */
  const sourceRows = async (t: PgliteTenantStore) =>
    (
      await t.read((tx) =>
        tx.query<{ item: string; j: string }>(
          `SELECT concat_ws('/', event_seq, row_id, field_id, k) AS item, to_jsonb(b)::text AS j
             FROM base_sources b ORDER BY event_seq, row_id, field_id, k, n`,
        ),
      )
    ).rows;
  /**
   * The items a deletion's restatement gives as having no value, told from the restatements
   * themselves and the rows of their writes (not as the step tells them, from the source rows'
   * `given_*`): `restated/<k>` blocks with `no_value` or `uncovered`, of an item of a field.
   */
  const restatedNoValue = async (t: PgliteTenantStore) =>
    (
      await t.read((tx) =>
        tx.query<{ item: string }>(
          `SELECT DISTINCT concat_ws('/', c.body::jsonb ->> 'event', e.target_row,
                  c.body::jsonb ->> 'field', c.body::jsonb ->> 'k') AS item
             FROM log_content c JOIN log_events e ON e.seq = (c.body::jsonb ->> 'event')::bigint
            WHERE c.path LIKE 'restated/%' AND c.body IS NOT NULL
              AND c.body::jsonb ->> 'field' IS NOT NULL
              AND (c.body::jsonb ? 'no_value' OR c.body::jsonb ? 'uncovered') ORDER BY 1`,
        ),
      )
    ).rows.map((r) => r.item);

  it(
    "the step writes their source rows as apply does now and leaves every other row as it was; a replay gives the same",
    async () => {
      const { dir, s } = await made([LUNCH, BUDGET]);
      const anchor = openFileAnchorStore(join(dirname(dir), "anchor.json"));
      let k = 0;
      const say = (ops: unknown[], text: string | string[]): Promise<Any> =>
        write(s, ctx("w"), {
          sv: 1,
          idempotency_key: `k-${++k}`,
          evidence: (Array.isArray(text) ? text : [text]).map((x) => ({
            kind: "user_message",
            text: x,
          })),
          ops,
        });
      const verOf = async (table: string, id: string) =>
        ((await query(s, ctx(), { table, include_revoked: true } as never)) as Any).rows.find(
          (x: Any) => JSON.stringify(x).includes(id),
        ).ver;
      const deleteSaid = async (text: string) => {
        const id = (
          await s.read((tx) =>
            tx.query<{ source_id: string }>(
              `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
                WHERE c.path = 'text' AND c.body LIKE $1`,
              [`%${JSON.stringify(text)}%`],
            ),
          )
        ).rows[0]?.source_id as string;
        const { binding } = await previewDeletion(s, { sources: [id] });
        await confirmDeletion(s, anchor, ctx("delete"), { binding, handle: `dc_${++k}` });
      };
      const undoCarried = async (a: string | string[], b: string, c: string) => {
        const x = await say([{ intent: "insert", table: "lunches", set: { amount: "20" } }], a);
        const row = x.ops[0].target.row as string;
        const y = await say(
          [{ intent: "correct", table: "lunches", row, set: { amount: "35" } }],
          b,
        );
        await say(
          [{ table: "lunches", row, ver: await verOf("lunches", row), revert: { undo: y.seq } }],
          c,
        );
      };
      // An undo carrying the insert's value, the insert's words deleted: the write-back is
      // restated as having no value (the rows part 8 writes).
      await undoCarried("U0", "U1", "U2 undo");
      await deleteSaid("U0");
      // An undo carrying a correction's value, that correction's words deleted: the write-back
      // falls back to the insert's value and is restated with it and its sources (a restatement
      // that gives a value; not touched).
      const m = await say([{ intent: "insert", table: "lunches", set: { amount: "10" } }], "M0");
      const mRow = m.ops[0].target.row as string;
      await say([{ intent: "correct", table: "lunches", row: mRow, set: { amount: "20" } }], "M1");
      const m2 = await say(
        [{ intent: "correct", table: "lunches", row: mRow, set: { amount: "35" } }],
        "M2",
      );
      await say(
        [
          {
            table: "lunches",
            row: mRow,
            ver: await verOf("lunches", mRow),
            revert: { undo: m2.seq },
          },
        ],
        "M3 undo",
      );
      await deleteSaid("M1");
      // A revoked row whose insert was said twice, one piece deleted (existence items; not touched).
      const r = await say(
        [{ intent: "insert", table: "lunches", set: { amount: "7" } }],
        ["R0a", "R0b"],
      );
      await say([{ intent: "revoke", table: "lunches", row: r.ops[0].target.row }], "R1");
      await deleteSaid("R0a");
      // A state entity, a later stretch's words deleted (ordinary items; not touched).
      const e = await say(
        [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
        "S0",
      );
      await say(
        [
          {
            intent: "update",
            table: "budget",
            entity: e.ops[0].target.entity,
            valid_from: "2026-10-10",
            valid_to: "2026-10-20",
            set: { amount: "4000" },
          },
        ],
        "S1",
      );
      await deleteSaid("S1");

      const affected = await restatedNoValue(s);
      expect(affected.length).toBeGreaterThan(0);
      // The rows as `apply` writes them now: what part 8 must give.
      const now = await sourceRows(s);
      const givesValue = await s.read((tx) =>
        tx.query(
          `SELECT 1 FROM base_sources b JOIN log_content c ON c.seq = b.given_seq AND c.path = b.given_path
            WHERE c.body::jsonb ? 'value'`,
        ),
      );
      expect(givesValue.rows.length).toBeGreaterThan(0);
      expect(now.some((x) => x.item.endsWith("/existence/0"))).toBe(true);

      // Written back as 0.3.0 wrote them: the value sources from the item's own `sources` block
      // first, then the operation's sources (never a row with no source), then the interval's.
      await s.write(async (tx) => {
        for (const item of affected) {
          const [ev, row, field, kk] = item.split("/") as [string, string, string, string];
          const key = [Number(ev), row, field, Number(kk)];
          const cur = (
            await tx.query<Record<string, unknown>>(
              `SELECT * FROM base_sources
                WHERE event_seq = $1 AND row_id = $2 AND field_id = $3 AND k = $4 ORDER BY n`,
              key as never,
            )
          ).rows;
          const own = JSON.parse(
            (
              await tx.query<{ body: string }>(
                "SELECT body FROM log_content WHERE seq = $1 AND path = $2",
                [Number(ev), `sources/${field}/${kk}`] as never,
              )
            ).rows[0]?.body ?? "[]",
          ) as Any[];
          expect(own.length).toBeGreaterThan(0);
          const base = cur[0] as Record<string, unknown>;
          const values = own.map((x) => ({
            ...base,
            source_kind: x.kind === "schema_const" ? "schema_const" : "value",
            source_seq: x.carried === undefined && x.kind !== "schema_const" ? x.source : null,
            carried_event: x.carried?.event ?? null,
            carried_field: x.carried?.field ?? null,
            carried_k: x.carried?.k ?? null,
            schema_const_sv: x.kind === "schema_const" ? x.sv : null,
          }));
          const rest = cur.filter(
            (x) =>
              x["source_kind"] === "interval" ||
              (x["source_kind"] === "operation" && x["source_seq"] !== null),
          );
          await tx.query(
            "DELETE FROM base_sources WHERE event_seq = $1 AND row_id = $2 AND field_id = $3 AND k = $4",
            key as never,
          );
          for (const [n, x] of [...values, ...rest].entries()) {
            const cols = Object.keys(x);
            await tx.query(
              `INSERT INTO base_sources (${cols.join(", ")})
               VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})`,
              cols.map((c) => (c === "n" ? n : (x as Record<string, unknown>)[c])) as never,
            );
          }
        }
      });
      const before = await sourceRows(s);
      expect(before.filter((x) => affected.includes(x.item))).not.toEqual(
        now.filter((x) => affected.includes(x.item)),
      );
      await toFormat5(s);

      const t = await current().open(ref(dir));
      try {
        const after = await sourceRows(t);
        // The items restated as having no value: as `apply` writes them now.
        expect(after.filter((x) => affected.includes(x.item))).toEqual(
          now.filter((x) => affected.includes(x.item)),
        );
        // Every other row, byte for byte as it was.
        expect(after.filter((x) => !affected.includes(x.item))).toEqual(
          before.filter((x) => !affected.includes(x.item)),
        );
        // K12: the same as a replay from an empty storage.
        await scratch.reset();
        expect((await reconcileLog({ live: t, scratch: scratch.store })).mismatches).toEqual([]);
      } finally {
        await t.close();
      }
    },
    T,
  );
});
