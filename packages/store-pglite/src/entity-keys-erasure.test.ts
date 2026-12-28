// The entity key index `entity_keys` through a deletion's life (02-architecture §8 «Storage format v1», the
// `entity_keys` row; decisions/table-indexes-format-6.md, its 2026-12-09 revision): its `last_ver` is
// the entity's ver, a deletion confirmation or cancellation that changed the entity included, and it
// is set again when one is recorded and when a tombstone erases a stretch of the entity; a tombstone
// that clears a key block leaves no text of it in the index. At each point the index lists the keys
// in the order the whole-table reading gives (each entity's ver as reads define it), and a replay
// from an empty storage gives the same table (K12). Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  physicalDefinitions,
  previewDeletion,
  query,
  type ReadTx,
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
  existingKeys,
  existingKeysWhole,
  similarKeys,
  similarKeysWhole,
  tableKeys,
  versionOps,
  writeChangeForTests,
} from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;

const CONTACTS = {
  name: "contacts",
  kind: "base",
  description: "a contact over time",
  time: { type: "state", granularity: "date" },
  fields: [
    { name: "name", type: "text", required: true, description: "who" },
    { name: "phone", type: "text", description: "a phone number" },
  ],
  entity_key: ["name"],
};

let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
const now = () => `2026-11-10T08:${String(++minute % 60).padStart(2, "0")}:00.000Z`;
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
/** A compiled base table, as `physicalDefinitions` gives it. */
type CompiledBaseTable = NonNullable<
  ReturnType<Awaited<ReturnType<typeof physicalDefinitions>>["get"]>
>;
const w = (ops: unknown[], evidence: string, sv = 1): Promise<Any> =>
  write(s.store, ctx(), { sv, evidence: [{ kind: "user_message", text: evidence }], ops });
const rows = async (q: string, params: unknown[] = []) =>
  (await s.store.read((tx: ReadTx) => tx.query(q, params as never))).rows as Record<
    string,
    unknown
  >[];
const sourceId = async (text: string) =>
  (
    await rows(
      `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%${JSON.stringify(text)}%`],
    )
  )[0]?.["source_id"] as string;
let handles = 0;
const deleteSaid = async (...texts: string[]): Promise<Any> => {
  const sources = await Promise.all(texts.map(sourceId));
  const { binding } = await previewDeletion(s.store, { sources });
  return confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${++handles}` });
};
const execute = (id: string) =>
  executeDeletion(s.store, anchor, { tenant: TENANT as never, id, now: now() });

/** The keyed table as the current version defines it. */
const table = async (): Promise<CompiledBaseTable> => {
  const defs = await s.store.read((tx) => physicalDefinitions(tx));
  const all = [...defs.values()].filter((t) => t.name === "contacts");
  return all.sort((a, b) => (a.physical.table < b.physical.table ? 1 : -1))[0] as CompiledBaseTable;
};

/**
 * The index and the whole-table reading agree: the keys listed and their order, each key located,
 * the similar keys; and a replay from an empty storage gives the same `entity_keys` (K12).
 */
const agrees = async (): Promise<string[]> => {
  const t = await table();
  const order = await s.store.read(async (tx) => {
    const listed = await existingKeys(tx, t, 100);
    expect(listed).toEqual(await existingKeysWhole(tx, t, 100));
    for (const k of (await tableKeys(tx, t)).values()) {
      expect(await entitiesByKey(tx, t, k)).toEqual(await entitiesByKeyWhole(tx, t, k));
      expect(await similarKeys(tx, t, k, [], createKeyCache())).toEqual(
        await similarKeysWhole(tx, t, k),
      );
    }
    return listed as string[];
  });
  await scratch.reset();
  const r = await reconcileLog({ live: s.store, scratch: scratch.store });
  expect(r.mismatches).toEqual([]);
  return order;
};

/** Each entity's `last_ver` in the index, by its key. */
const lastVers = async () =>
  Object.fromEntries(
    (await rows("SELECT key_values, last_ver FROM entity_keys ORDER BY entity_id")).map((x) => [
      (JSON.parse(x["key_values"] as string) as Record<string, string>)["f1"] ?? "",
      Number(x["last_ver"]),
    ]),
  );

const fresh = async () => {
  await s.reset();
  minute = 0;
  handles = 0;
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  dir = mkdtempSync(join(tmpdir(), "saveslot-entity-keys-erasure-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [CONTACTS] },
  });
};

beforeAll(async () => {
  s = await openReusable("saveslot-entity-keys-erasure-");
  scratch = await openReusable("saveslot-entity-keys-erasure-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(fresh, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const contact = (name: string, phone: string, more: Record<string, unknown> = {}) => ({
  intent: "update",
  table: "contacts",
  entity_key: { name },
  set: { phone },
  valid_from: "2026-10-01",
  ...more,
});

describe("entity_keys through a deletion's life", () => {
  it(
    "a confirmation, a cancellation and a tombstone: last_ver is the entity's ver at each, the order as the whole-table reading, a replay the same",
    async () => {
      const a = await w([contact("Ada", "100")], "Ada's number is 100");
      const b = await w([contact("Bo", "200")], "Bo's number is 200");
      await w([contact("Cy", "300")], "Cy's number is 300");
      const correct = (x: Any, phone: string) =>
        contact("", phone, {
          entity: x.ops[0].target.entity,
          ver: x.ops[0].ver,
          entity_key: undefined,
        });
      const fix = await w([correct(a, "111")], "no, Ada's number is 111");
      await w([correct(b, "222")], "no, Bo's number is 222");
      expect(await agrees()).toEqual(["Bo", "Ada", "Cy"]);

      // A confirmation that changes Ada (its correction's words deleted): Ada's ver is the
      // confirmation, the latest write of all.
      const d1 = await deleteSaid("no, Ada's number is 111");
      expect((await lastVers())["Ada"]).toBe(Number(d1.seq));
      expect(await agrees()).toEqual(["Ada", "Bo", "Cy"]);

      // One that changes Bo, then cancelled: Bo's ver is the confirmation, then the cancellation.
      const d2 = await deleteSaid("no, Bo's number is 222");
      expect((await lastVers())["Bo"]).toBe(Number(d2.seq));
      expect(await agrees()).toEqual(["Bo", "Ada", "Cy"]);
      await resolve(
        s.store,
        ctx(),
        { id: d2.deletion.id, decision: "cancel" } as never,
        { anchor } as never,
      );
      expect((await lastVers())["Bo"]).toBeGreaterThan(Number(d2.seq));
      expect(await agrees()).toEqual(["Bo", "Ada", "Cy"]);

      // The tombstone of d1: Ada's stretch [fix, d1) erased; its ver stays d1.
      await execute(d1.deletion.id);
      expect((await lastVers())["Ada"]).toBe(Number(d1.seq));
      expect(Number(fix.seq)).toBeLessThan(Number(d1.seq));
      expect(await agrees()).toEqual(["Bo", "Ada", "Cy"]);
    },
    T,
  );

  it(
    "a tombstone that clears a key block: no text of the key in the index, the entity found by no key, as the whole-table reading; a replay the same",
    async () => {
      await w([contact("Secret Corp", "900")], "call Secret Corp at 900");
      await w([contact("Acme", "800")], "Acme is at 800");
      const d = await deleteSaid("call Secret Corp at 900");
      await execute(d.deletion.id);
      const text = await rows(
        "SELECT entity_id FROM entity_keys WHERE coalesce(key_token, '') || key_values LIKE '%Secret Corp%'",
      );
      expect(text).toEqual([]);
      expect(await agrees()).toEqual(["Acme"]);
      const read = (await query(s.store, ctx(), { table: "contacts", include_revoked: true }))
        .rows as Any[];
      expect(JSON.stringify(read)).not.toContain("Secret Corp");
    },
    T,
  );
});

/**
 * States no public operation reaches in this version, made in a transaction rolled back and taken
 * through the change `apply` makes (`writeChangeForTests`, the same code). Each holds a point where
 * `apply` sets `entity_keys` again; a replay from an empty storage and the upgrade's fill compute the
 * same column from the same tables, so the point stays even where the public operations do not lead.
 */
describe("entity_keys at states made by hand", () => {
  class Rollback extends Error {}
  /** Runs `f` in a write transaction and rolls it back. */
  const rolledBack = async (f: (tx: Any) => Promise<void>) => {
    await s.store
      .write(async (tx) => {
        await f(tx);
        throw new Rollback();
      })
      .catch((e: unknown) => {
        if (!(e instanceof Rollback)) throw e;
      });
  };
  const one = async (tx: Any, q: string, p: unknown[] = []) =>
    ((await tx.query(q, p)).rows[0] ?? {}) as Record<string, unknown>;

  it(
    "a tombstone that clears the key block of the event that still creates the entity: its key computed again, no text of it left",
    async () => {
      // Through the public operations the key's evidence deleted takes the creation with it (the
      // confirmation drops the entity's row_origins and entity_keys rows before any tombstone; with
      // the key and the other field on two pieces of evidence alike), so the block is cleared here.
      const made = (await w([contact("Hidden Ltd", "700")], "the firm is Hidden Ltd")) as Any;
      await w([contact("Acme", "800")], "Acme is at 800");
      const entity = made.ops[0].target.entity as string;
      const t = await table();
      await rolledBack(async (tx) => {
        const origin = Number(
          (await one(tx, "SELECT origin_seq FROM row_origins WHERE row_id = $1", [entity]))[
            "origin_seq"
          ],
        );
        const key = (
          await one(
            tx,
            "SELECT path FROM log_content WHERE seq = $1 AND path LIKE 'fields/f1/%' AND body IS NOT NULL",
            [origin],
          )
        )["path"] as string;
        expect(key).toBeDefined();
        const last = Number((await one(tx, "SELECT max(seq) AS m FROM log_events"))["m"]);
        await writeChangeForTests(
          tx,
          last as never,
          {
            kind: "blocks_clear",
            tombstone: last,
            positions: [{ seq: origin, path: key }],
          } as never,
        );
        const row = await one(
          tx,
          "SELECT key_token, key_values FROM entity_keys WHERE entity_id = $1",
          [entity],
        );
        expect(row["key_token"]).toBeNull();
        expect(JSON.stringify(row)).not.toContain("Hidden Ltd");
        expect(await existingKeys(tx, t, 100)).toEqual(await existingKeysWhole(tx, t, 100));
      });
    },
    T,
  );

  it(
    "a stretch erased from an entity whose confirmation gave it no version: its ver moves to c, and last_ver with it",
    async () => {
      // A row the deletion touched with `sources_changed` and a cell carried over c: the execution
      // gives it the version c (03-deletion «The version table when a deletion is executed»). Not reached here through the public
      // operations (a second piece of evidence deleted takes the whole write; the same value written
      // again records nothing), so the erasure is made on a written entity directly.
      const dee = ((await w([contact("Dee", "400")], "Dee is at 400")) as Any).ops[0].target
        .entity as string;
      await w([contact("Eve", "500")], "Eve is at 500");
      const t = await table();
      await rolledBack(async (tx) => {
        const o = Number(
          (
            await one(
              tx,
              `SELECT min(rec_from) AS o FROM "${t.physical.table}__ver" WHERE row_id = $1`,
              [dee],
            )
          )["o"],
        );
        const c = Number((await one(tx, "SELECT max(seq) AS m FROM log_events"))["m"]);
        expect(o).toBeLessThan(c);
        expect(await existingKeys(tx, t, 100)).toEqual(["Eve", "Dee"]);
        await writeChangeForTests(
          tx,
          c as never,
          {
            kind: "stretch_erase",
            table_id: t.id,
            row_id: dee,
            o,
            c,
            physical: [{ name: t.physical.table, timeless: false }],
          } as never,
        );
        const at = Number(
          (await one(tx, "SELECT last_ver FROM entity_keys WHERE entity_id = $1", [dee]))[
            "last_ver"
          ],
        );
        expect(at).toBe(c);
        expect(await existingKeys(tx, t, 100)).toEqual(["Dee", "Eve"]);
        expect(await existingKeys(tx, t, 100)).toEqual(await existingKeysWhole(tx, t, 100));
      });
    },
    T,
  );

  it(
    "an entity left with schema_switch cells only and a deletion that changed it: listed at that deletion, not last (the grouping existing_keys read before)",
    async () => {
      // Likely not reached through the public operations in this version (a switch's
      // cells come only from a constant, and a deletion on a row holding one is refused as
      // schema_const; an erased stretch is carried over c with the intent `deletion`), not proven by
      // exhausting them.
      const dee = ((await w([contact("Dee", "400")], "Dee is at 400")) as Any).ops[0].target
        .entity as string;
      await w([contact("Eve", "500")], "Eve is at 500");
      const t = await table();
      const ver = `"${t.physical.table}__ver"`;
      await rolledBack(async (tx) => {
        const d = Number((await one(tx, "SELECT max(seq) AS m FROM log_events"))["m"]);
        await tx.query(`UPDATE ${ver} SET intent = 'schema_switch' WHERE row_id = $1`, [dee]);
        await tx.query("INSERT INTO deletion_versions (table_id, row_id, op) VALUES ($1, $2, $3)", [
          t.id,
          dee,
          d,
        ]);
        await writeChangeForTests(
          tx,
          d as never,
          {
            kind: "entity_key_last",
            table_id: t.id,
            table: t.physical.table,
            entity: dee,
          } as never,
        );
        // The reading existing_keys had before the index: the version cells filtered first, then
        // grouped by row, so an entity with none comes out with no row, ranked 0.
        const { where, op } = versionOps("v", t.physical.table);
        const grouped = await tx.query(
          `SELECT v.row_id FROM ${ver} v WHERE ${where} GROUP BY v.row_id HAVING max(${op}) IS NOT NULL`,
        );
        expect(grouped.rows.map((x: Any) => x.row_id)).not.toContain(dee);
        // Its ver is the deletion (01-objects «The version mark ver»): first.
        expect(
          Number(
            (await one(tx, "SELECT last_ver FROM entity_keys WHERE entity_id = $1", [dee]))[
              "last_ver"
            ],
          ),
        ).toBe(d);
        expect(await existingKeys(tx, t, 100)).toEqual(["Dee", "Eve"]);
        expect(await existingKeys(tx, t, 100)).toEqual(await existingKeysWhole(tx, t, 100));
      });
    },
    T,
  );
});
