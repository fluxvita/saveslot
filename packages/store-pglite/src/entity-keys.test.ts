// The entity key index `entity_keys` on PGlite (02-architecture §8 «Storage format v1»;
// docs/zh-CN/process/decisions/table-indexes-format-6.md §3 "内核自己的表", §5 "怎么验"): after each
// kind of change `apply` makes to it, locating by key, `existing_keys` and `similar_keys` answer as
// the whole-table reading they replace (the reference, ../../kernel/src/write/keys-whole.fixture.ts),
// and the table is the one a replay from an empty store builds. Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  clearBlocks,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  previewDeletion,
  readTail,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import {
  createKeyCache,
  entitiesByKey,
  entitiesByKeyWhole,
  entityKeysAfterClear,
  existingKeys,
  existingKeysWhole,
  keyOf,
  keyOfWhole,
  similarKeys,
  similarKeysWhole,
  tableKeys,
} from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cancelDeletion } from "./testing/deletion.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"4".repeat(26)}`;
const USER = `u_${"2".repeat(26)}`;

const state = { type: "state", granularity: "date" };
const text = (name: string, required = true) => ({
  name,
  type: "text",
  required,
  description: name,
});
const BUDGETS = {
  name: "budgets",
  kind: "base",
  description: "a budget by category over time",
  time: state,
  fields: [text("category"), text("amount")],
  entity_key: ["category"],
};
const LIMITS = {
  name: "limits",
  kind: "base",
  description: "a limit by region and level over time",
  time: state,
  fields: [text("region"), text("level"), text("amount")],
  entity_key: ["region", "level"],
};

let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-12T0${Math.floor(++minute / 60) % 10}:${String(minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
let n = 0;
const w = async (words: string, ops: unknown[]): Promise<Any> => {
  const r = (await write(s.store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: words }],
    idempotency_key: `k-${++n}`,
    ops,
  })) as Any;
  expect(r.status, JSON.stringify(r)).toBe("saved");
  return r;
};
const budget = (category: string, amount: string, more: Record<string, unknown> = {}) => ({
  intent: "update",
  table: "budgets",
  entity_key: { category },
  set: { amount },
  valid_from: "2026-10-01",
  ...more,
});
const limit = (region: string, level: string, amount: string) => ({
  intent: "update",
  table: "limits",
  entity_key: { region, level },
  set: { amount },
  valid_from: "2026-10-01",
});

const compiled = () =>
  s.store.read(async (tx) => {
    const r = await tx.query<{ body: string; slot_id: string }>(
      `SELECT c.body, v.slot_id FROM schema_versions v
       JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled' WHERE v.state = 'current'`,
    );
    const tables = JSON.parse(r.rows[0]?.body as string).tables as Any[];
    const by = (name: string) => tables.find((t) => t.name === name);
    return { budgets: by("budgets"), limits: by("limits"), slot: r.rows[0]?.slot_id as string };
  });
const sourceOf = (words: string) =>
  s.store.read(async (tx) => {
    const r = await tx.query<{ source_id: string; seq: unknown }>(
      `SELECT so.source_id, so.seq FROM sources so JOIN log_content c ON c.seq = so.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%${words}%`],
    );
    return { id: r.rows[0]?.source_id as string, seq: Number(r.rows[0]?.seq) };
  });
/** The index's rows, by entity. */
const rows = () =>
  s.store.read(
    async (tx) =>
      (
        await tx.query<{
          entity_id: string;
          table_id: string;
          key_token: string | null;
          key_values: string;
          origin_seq: string;
          last_ver: string;
        }>(
          `SELECT entity_id, table_id, key_token, key_values, origin_seq::text AS origin_seq,
                  last_ver::text AS last_ver FROM entity_keys ORDER BY entity_id`,
        )
      ).rows,
  );
const originOf = async (entity: string) =>
  Number(
    (
      await s.store.read((tx) =>
        tx.query<{ o: unknown }>("SELECT origin_seq AS o FROM row_origins WHERE row_id = $1", [
          entity,
        ]),
      )
    ).rows[0]?.o,
  );

/**
 * Every lookup the index serves against the reference, for every keyed table: by each stored key
 * and one no entity holds, the key of each entity, the existing keys at several limits, and the
 * keys written like each stored one (upper-cased, so a match is by folding) and like a new one.
 */
async function sameAsReference(what: string): Promise<void> {
  const c = await compiled();
  await s.store.read(async (tx) => {
    for (const t of [c.budgets, c.limits]) {
      const stored = await tableKeys(tx, t);
      const nobody = Object.fromEntries((t.entity_key as string[]).map((f) => [f, "nobody"]));
      for (const k of [...stored.values(), nobody as never]) {
        // By a whole key only: a request's key has every key field (they are required), and a
        // stored key a pending deletion took a field of is held by nobody.
        if ((t.entity_key as string[]).every((f) => typeof (k as Any)[f] === "string"))
          expect(await entitiesByKey(tx, t, k), `${what}: by key`).toEqual(
            await entitiesByKeyWhole(tx, t, k),
          );
        const loud = Object.fromEntries(
          Object.entries(k).map(([f, v]) => [f, typeof v === "string" ? v.toUpperCase() : v]),
        ) as never;
        for (const probe of [k, loud])
          expect(
            await similarKeys(tx, t, probe, [], createKeyCache()),
            `${what}: similar keys`,
          ).toEqual(await similarKeysWhole(tx, t, probe));
        // With this request's entities first: a stored one by its ID alone (its key read from
        // the index), and a new one with its key.
        const stored0 = [...stored.keys()][0];
        const here = [
          { entity: `e_${"8".repeat(26)}` as never, key: loud, revoked: false },
          ...(stored0 === undefined ? [] : [{ entity: stored0, revoked: true }]),
        ];
        expect(
          await similarKeys(tx, t, loud, here, createKeyCache()),
          `${what}: similar keys with this request's`,
        ).toEqual(await similarKeysWhole(tx, t, loud, here));
      }
      const entities = (
        await tx.query<{ row_id: string }>("SELECT row_id FROM row_origins WHERE table_id = $1", [
          t.id,
        ])
      ).rows.map((x) => x.row_id);
      for (const e of [...entities, `e_${"9".repeat(26)}`])
        expect(await keyOf(tx, t, e as never), `${what}: key of ${e}`).toEqual(
          await keyOfWhole(tx, t, e as never),
        );
      const cache = createKeyCache();
      for (const m of [0, 1, 2, 3, 10, 100])
        expect(await existingKeys(tx, t, m, cache), `${what}: existing keys ${m}`).toEqual(
          await existingKeysWhole(tx, t, m),
        );
    }
  });
}

/** The places a replay from an empty store differs from the live store, of `table` (all: none). */
async function replayDiffers(table?: string): Promise<unknown[]> {
  await scratch.reset();
  const r = await reconcileLog({ live: s.store, scratch: scratch.store });
  return r.mismatches.filter((m) => table === undefined || m.table === table);
}

beforeAll(async () => {
  s = await openReusable("saveslot-entity-keys-");
  scratch = await openReusable("saveslot-entity-keys-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-entity-keys-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [BUDGETS, LIMITS] },
  });
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("entity_keys after writes", () => {
  it(
    "created and written again by key, one revoked as a whole, one created and revoked by one request: as the reference; as a replay",
    async () => {
      const food = await w("food", [budget("food", "1")]);
      await w("supplies", [budget("Food Supplies", "2")]);
      const travel = await w("travel", [budget("travel", "3")]);
      await w("north", [limit("north", "1", "5"), limit("north", "2", "6")]);
      await w("south", [limit("south", "1", "7")]);
      // Created and revoked by one request: no key cell, but a version all the same.
      const zz = await w("zz", [
        budget("zz", "1"),
        { intent: "revoke", table: "budgets", entity_key: { category: "zz" } },
      ]);
      await w("food again", [budget("food", "10", { ver: food.ops[0].ver })]);
      await w("travel gone", [
        {
          intent: "revoke",
          table: "budgets",
          entity: travel.ops[0].target.entity,
          ver: travel.ops[0].ver,
        },
      ]);
      await w("north again", [limit("north", "1", "8")]);

      await sameAsReference("after writes");
      const c = await compiled();
      const listed = await s.store.read((tx) => existingKeys(tx, c.budgets, 10));
      expect(listed).toEqual(["travel", "food", "zz", "Food Supplies"]);
      const both = (await rows()).find((r) => r.entity_id === zz.ops[0].target.entity);
      expect(both).toMatchObject({
        last_ver: String(zz.seq),
        key_values: expect.stringContaining('"zz"'),
      });
      expect(await replayDiffers()).toEqual([]);
    },
    T,
  );
});

describe("entity_keys through a deletion", () => {
  it(
    "the first creation moves to a later write while the deletion is pending, and back when it is cancelled: as the reference and a replay",
    async () => {
      const first = await w("DELETED-WORDS a budget for food of 500", [budget("food", "500")]);
      const entity = first.ops[0].target.entity as string;
      // Revoked as a whole, then written by its key again: that write gives the key fields (they
      // fill the gap), so it would create the entity on its own.
      const gone = await w("food is gone", [
        { intent: "revoke", table: "budgets", entity, ver: first.ops[0].ver },
      ]);
      await w("food is 600 now", [budget("food", "600", { ver: gone.ops[0].ver })]);
      await w("travel 300", [budget("travel", "300")]);
      const created = await originOf(entity);

      const { binding } = await previewDeletion(s.store, {
        sources: [(await sourceOf("DELETED-WORDS")).id],
      });
      const del = (await confirmDeletion(s.store, anchor, ctx(), {
        binding,
        handle: `dc_${++n}`,
      })) as Any;
      const moved = await originOf(entity);
      expect(moved).toBeGreaterThan(created);
      expect((await rows()).find((r) => r.entity_id === entity)).toMatchObject({
        origin_seq: String(moved),
        key_values: expect.stringContaining('"food"'),
      });
      await sameAsReference("pending");
      expect(await replayDiffers()).toEqual([]);

      const c = await compiled();
      await cancelDeletion(s.store, {
        slot: c.slot,
        table: c.budgets,
        row: entity,
        sources: [(await sourceOf("DELETED-WORDS")).seq],
        id: del.deletion.id,
        actor: USER,
        now: ctx().now,
      });
      expect(await originOf(entity)).toBe(created);
      expect((await rows()).find((r) => r.entity_id === entity)?.origin_seq).toBe(String(created));
      await sameAsReference("cancelled");
      expect(await replayDiffers()).toEqual([]);
    },
    T,
  );

  it(
    "an entity no write creates while the deletion is pending: no row, not found, not listed; back when it is cancelled",
    async () => {
      const made = await w("DELETED-WORDS a budget for SECRET-KEY of 500", [
        budget("SECRET-KEY", "500"),
      ]);
      const entity = made.ops[0].target.entity as string;
      await w("food 300", [budget("food", "300")]);
      const { binding } = await previewDeletion(s.store, {
        sources: [(await sourceOf("DELETED-WORDS")).id],
      });
      const del = (await confirmDeletion(s.store, anchor, ctx(), {
        binding,
        handle: `dc_${++n}`,
      })) as Any;
      expect((await rows()).map((r) => r.entity_id)).not.toContain(entity);
      const c = await compiled();
      await s.store.read(async (tx) => {
        const category = c.budgets.fields.find((f: Any) => f.name === "category").id as string;
        expect(await entitiesByKey(tx, c.budgets, { [category]: "SECRET-KEY" } as never)).toEqual(
          [],
        );
        expect(await existingKeys(tx, c.budgets, 10)).toEqual(["food"]);
      });
      await sameAsReference("pending");
      expect(await replayDiffers()).toEqual([]);

      await cancelDeletion(s.store, {
        slot: c.slot,
        table: c.budgets,
        row: entity,
        sources: [(await sourceOf("DELETED-WORDS")).seq],
        id: del.deletion.id,
        actor: USER,
        now: ctx().now,
      });
      expect((await rows()).map((r) => r.entity_id)).toContain(entity);
      await sameAsReference("cancelled");
      expect(await replayDiffers()).toEqual([]);
    },
    T,
  );

  it(
    "key blocks a pending deletion lists, judged when read: one of two fields shows no value and the key is not found; all of them, the entity is passed over and the next fills its place",
    async () => {
      const a = await w("a", [limit("north", "1", "5")]);
      await w("b", [limit("south", "1", "6")]);
      const x = await w("x", [budget("hidden", "1")]);
      await w("y", [budget("food", "2")]);
      await w("z", [budget("travel", "3")]);
      const c = await compiled();
      const region = c.limits.fields.find((f: Any) => f.name === "region").id as string;
      const level = c.limits.fields.find((f: Any) => f.name === "level").id as string;
      const category = c.budgets.fields.find((f: Any) => f.name === "category").id as string;
      const tail = (await s.store.read((tx) => readTail(tx)))?.seq as number;
      // As a confirmed deletion lists them (09 §5.9): the index is not changed, the blocks are
      // read no more.
      await s.store.write(async (tx) => {
        for (const [entity, path] of [
          [a.ops[0].target.entity, `fields/${region}/0`],
          [x.ops[0].target.entity, `fields/${category}/0`],
        ]) {
          const o = await tx.query<{ o: unknown }>(
            "SELECT origin_seq AS o FROM row_origins WHERE row_id = $1",
            [entity],
          );
          await tx.query(
            "INSERT INTO pending_blocks (seq, path, deletion_seq) VALUES ($1, $2, $3)",
            [Number(o.rows[0]?.o), path, tail],
          );
        }
      });
      await s.store.read(async (tx) => {
        expect(
          await entitiesByKey(tx, c.limits, { [region]: "north", [level]: "1" } as never),
        ).toEqual([]);
        expect(await existingKeys(tx, c.limits, 10)).toEqual([
          { region: "south", level: "1" },
          { region: "", level: "1" },
        ]);
        expect(await existingKeys(tx, c.budgets, 2)).toEqual(["travel", "food"]);
        expect(await existingKeys(tx, c.budgets, 10)).toEqual(["travel", "food"]);
      });
      await sameAsReference("pending blocks");
    },
    T,
  );

  it(
    "a tombstone clears a key block: recomputed, no text of the key left, the token empty; as the reference and a replay",
    async () => {
      const made = await w("a budget for SECRET-KEY", [budget("SECRET-KEY", "500")]);
      const entity = made.ops[0].target.entity as string;
      await w("food 300", [budget("food", "300")]);
      // Another source's deletion, carried out: the tombstone the block is then cleared by, as a log
      // whose content is gone by no deletion in it is refused by a replay.
      await w("OTHER-WORDS", [budget("other", "1")]);
      const { binding } = await previewDeletion(s.store, {
        sources: [(await sourceOf("OTHER-WORDS")).id],
      });
      const del = (await confirmDeletion(s.store, anchor, ctx(), {
        binding,
        handle: `dc_${++n}`,
      })) as Any;
      await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: del.deletion.id,
        now: "2026-11-20T00:00:00.000Z",
      });
      const c = await compiled();
      const category = c.budgets.fields.find((f: Any) => f.name === "category").id as string;
      const positions = [{ seq: (await originOf(entity)) as never, path: `fields/${category}/0` }];
      const secret = () =>
        s.store.read(async (tx) =>
          Number(
            (
              await tx.query<{ n: unknown }>(
                `SELECT count(*) AS n FROM entity_keys
                 WHERE key_values LIKE '%SECRET-KEY%' OR key_token LIKE '%SECRET-KEY%'`,
              )
            ).rows[0]?.n,
          ),
        );
      expect(await secret()).toBe(1);
      await s.store.write(async (tx) => {
        const tail = (await readTail(tx))?.seq as number;
        await clearBlocks(tx, tail as never, positions);
        await entityKeysAfterClear(tx, positions);
      });
      expect(await secret()).toBe(0);
      expect((await rows()).find((r) => r.entity_id === entity)).toMatchObject({
        key_token: null,
        key_values: "{}",
      });
      await s.store.read(async (tx) => {
        expect(await existingKeys(tx, c.budgets, 10)).toEqual(["food"]);
      });
      await sameAsReference("tombstone");
      // The key as a replay from the log with the block cleared gives it. Only the key: this
      // tombstone is made by hand, without clearing the version table as the applying of
      // `deletion.executed` will, so where the entity was last written is not compared.
      expect(
        (await replayDiffers("entity_keys")).filter(
          (m) => (m as { field?: string }).field !== "last_ver",
        ),
      ).toEqual([]);
    },
    T,
  );
});

describe("entity_keys: where an entity was last written", () => {
  it(
    "a deletion's confirmation that closes an entity's cells and opens none puts it first in existing_keys (the operation of its ver, not its latest rec_from): as the reference and a replay, before and after",
    async () => {
      // ann: 2026-10-01 to 10-15 from one source, from 2026-11-01 from a second.
      await w("ann in october", [budget("ann", "1", { valid_to: "2026-10-16" })]);
      const later = await w("DELETED-WORDS ann from november", [
        budget("ann", "2", { valid_from: "2026-11-01" }),
      ]);
      const ann = later.ops[0].target.entity as string;
      await w("bob", [budget("bob", "3")]);
      await w("SECRET-KEY", [budget("SECRET-KEY", "4")]);
      const c = await compiled();
      const listed = () => s.store.read((tx) => existingKeys(tx, c.budgets, 10));
      expect(await listed()).toEqual(["SECRET-KEY", "bob", "ann"]);
      await sameAsReference("before");
      expect(await replayDiffers()).toEqual([]);

      // The second source deleted: ann's cell from 2026-11-01 is closed, and no cell is opened
      // (nothing else gave a value there). Its latest rec_from stays the second write's, before
      // bob's and SECRET-KEY's; the operation of its ver is the confirmation's, after both.
      const { binding } = await previewDeletion(s.store, {
        sources: [(await sourceOf("DELETED-WORDS")).id],
      });
      const del = (await confirmDeletion(s.store, anchor, ctx(), {
        binding,
        handle: `dc_${++n}`,
      })) as Any;
      const opened = await s.store.read(async (tx) =>
        Number(
          (
            await tx.query<{ n: unknown }>(
              `SELECT count(*) AS n FROM "${c.budgets.physical.table}__ver"
                WHERE row_id = $1 AND rec_from >= $2`,
              [ann, del.seq],
            )
          ).rows[0]?.n,
        ),
      );
      expect(opened).toBe(0);
      expect((await rows()).find((r) => r.entity_id === ann)?.last_ver).toBe(String(del.seq));
      expect(await listed()).toEqual(["ann", "SECRET-KEY", "bob"]);
      await sameAsReference("after");
      expect(await replayDiffers()).toEqual([]);
    },
    T,
  );
});

describe("entity_keys read by pages", () => {
  it(
    "more than a page of the latest written with no key field readable: passed over page after page until the older ones fill the places",
    async () => {
      await w("old", [budget("old", "1"), budget("older", "2")]);
      const many = await w(
        "many",
        Array.from({ length: 40 }, (_, i) => budget(`hidden-${String(i).padStart(2, "0")}`, "1")),
      );
      const c = await compiled();
      const category = c.budgets.fields.find((f: Any) => f.name === "category").id as string;
      const tail = (await s.store.read((tx) => readTail(tx)))?.seq as number;
      // Every key block of the 40 listed, as a confirmed deletion lists them.
      await s.store.write(async (tx) => {
        for (const o of many.ops) {
          const r = await tx.query<{ o: unknown }>(
            "SELECT origin_seq AS o FROM row_origins WHERE row_id = $1",
            [o.target.entity],
          );
          await tx.query(
            "INSERT INTO pending_blocks (seq, path, deletion_seq) VALUES ($1, $2, $3)",
            [Number(r.rows[0]?.o), `fields/${category}/0`, tail],
          );
        }
      });
      await s.store.read(async (tx) => {
        expect((await existingKeys(tx, c.budgets, 1)).length).toBe(1);
        expect(await existingKeys(tx, c.budgets, 10)).toEqual(
          await existingKeysWhole(tx, c.budgets, 10),
        );
        expect([...(await existingKeys(tx, c.budgets, 10))].sort()).toEqual(["old", "older"]);
      });
      await sameAsReference("pages");
    },
    T,
  );
});

describe("entity_keys through a switch that changes the catalog only", () => {
  it(
    "a description changed: where each entity was last written set again, the same; as the reference and a replay, before and after more writes",
    async () => {
      // The latest written is not the first by entity ID (IDs grow with time): an order lost to
      // the switch would show.
      await w("ann", [budget("ann", "1")]);
      const b = await w("bob", [budget("bob", "2")]);
      await w("bob again", [budget("bob", "3", { ver: b.ops[0].ver })]);
      const before = await compiled();
      const was = await s.store.read((tx) => existingKeys(tx, before.budgets, 10));
      expect(was).toEqual(["bob", "ann"]);
      const d = (await schemaDraft(s.store, ctx(), {
        document: {
          slot: "home",
          base_version: 1,
          timezone: "UTC",
          tables: [
            {
              ...BUDGETS,
              id: before.budgets.id,
              description: "a budget by category, over time",
              fields: before.budgets.fields,
            },
            { ...LIMITS, id: before.limits.id, fields: before.limits.fields },
          ],
        },
      })) as Any;
      if (d.outcome === "pending")
        await resolve(s.store, ctx(), {
          id: d.item.id,
          decision: "confirm",
          item_ver: d.item.item_ver,
        } as never);
      const after = await compiled();
      expect(after.budgets.description).toBe("a budget by category, over time");
      expect(after.budgets.physical.table).toBe(before.budgets.physical.table);
      expect(await s.store.read((tx) => existingKeys(tx, after.budgets, 10))).toEqual(was);
      await sameAsReference("catalog only");
      const more = (await write(s.store, ctx(), {
        sv: 2,
        evidence: [{ kind: "user_message", text: "cat" }],
        idempotency_key: `k-${++n}`,
        ops: [budget("cat", "4")],
      })) as Any;
      expect(more.status).toBe("saved");
      expect(await s.store.read((tx) => existingKeys(tx, after.budgets, 10))).toEqual([
        "cat",
        "bob",
        "ann",
      ]);
      await sameAsReference("catalog only, then a write");
      expect(await replayDiffers()).toEqual([]);
    },
    T,
  );
});

describe("entity_keys through a switch that rebuilds the table", () => {
  it(
    "a required field added with a constant: existing keys the same in content and order; as the reference and a replay",
    async () => {
      const a = await w("ann", [budget("ann", "1")]);
      await w("bob", [budget("bob", "2")]);
      await w("cat", [budget("cat", "3")]);
      await w("ann again", [budget("ann", "4", { ver: a.ops[0].ver })]);
      const before = await compiled();
      const keys = () => s.store.read(async (tx) => existingKeys(tx, before.budgets, 10));
      const was = await keys();
      expect(was).toEqual(["ann", "cat", "bob"]);

      const fields = before.budgets.fields.map((f: Any) => ({ ...f }));
      const d = (await schemaDraft(s.store, ctx(), {
        document: {
          slot: "home",
          base_version: 1,
          timezone: "UTC",
          tables: [
            {
              ...BUDGETS,
              id: before.budgets.id,
              fields: [
                ...fields,
                {
                  name: "tier",
                  type: "integer",
                  required: true,
                  description: "tier",
                  backfill: { const: 0 },
                },
              ],
            },
            { ...LIMITS, id: before.limits.id, fields: before.limits.fields },
          ],
        },
      })) as Any;
      if (d.outcome === "pending")
        await resolve(s.store, ctx(), {
          id: d.item.id,
          decision: "confirm",
          item_ver: d.item.item_ver,
        } as never);
      const after = await compiled();
      expect(after.budgets.physical.table).not.toBe(before.budgets.physical.table);
      expect(await s.store.read(async (tx) => existingKeys(tx, after.budgets, 10))).toEqual(was);
      await sameAsReference("rebuilt");
      expect(await replayDiffers()).toEqual([]);
    },
    T,
  );
});
