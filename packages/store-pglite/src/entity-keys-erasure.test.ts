// The entity key index `entity_keys` through a deletion's life (02-architecture §8 «存储格式 v1», the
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
      `SELECT s.source_id FROM sources s JOIN content c ON c.seq = s.seq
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
