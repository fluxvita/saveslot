// A resolve refused with `confirmation_mismatch`, sent again (04-contract «resolve» step 4; §2,
// "What counts as having read item_ver"): the `current` the refusal gives is recorded in the read
// record but is not a read of the item's version, so a resend without `item_ver` is refused again,
// for every item type the version binds (conflict, awaiting, flagged, schema_change); passing the
// `item_ver` the refusal gave, or looking at the item again, goes through. Here the item versions no
// longer match because of a restore since (04-contract «After a backup restore or an import»), which every type
// shares. Fictional names.

import {
  appendOperation,
  createOpsContext,
  createTenant,
  pending,
  readBufferOf,
  readTail,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { registerActors } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const OTHER = `ci_${"2".repeat(26)}`;

const LUNCHES = {
  name: "lunches",
  kind: "base",
  description: "one row per lunch",
  time: { type: "none" },
  duplicate_keys: [["place", "amount"]],
  fields: [
    { name: "amount", type: "text", required: true, description: "what it cost" },
    { name: "place", type: "text", description: "where" },
    { name: "note", type: "text", description: "a note" },
  ],
};
const DOCUMENT = { slot: "home", base_version: null, timezone: "UTC", tables: [LUNCHES] };
/** A draft on version 1 renaming `note`: it waits as a `schema_change` item. */
const RENAME = {
  slot: "home",
  base_version: 1,
  timezone: "UTC",
  tables: [
    {
      ...LUNCHES,
      id: "t1",
      fields: [
        { ...LUNCHES.fields[0], id: "f1" },
        { ...LUNCHES.fields[1], id: "f2" },
        { ...LUNCHES.fields[2], id: "f3", name: "memo" },
      ],
    },
  ],
};

let s: ReusableStore;
let minute = 0;
const ctx = (actor = USER) =>
  createOpsContext({
    tenant: TENANT,
    actor: actor as never,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: new Date(Date.parse("2026-11-10T08:00:00.000Z") + 60_000 * ++minute).toISOString(),
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
let n = 0;
const w = (ops: unknown[], o: { actor?: string } = {}): Promise<Any> =>
  write(s.store, ctx(o.actor), {
    sv: 1,
    idempotency_key: `k-${++n}`,
    ops,
  });
const decide = (params: Record<string, unknown>): Promise<Any> =>
  resolve(s.store, ctx(), params as never);
/** The answer of `f`: its result, or its refusal (code and details). */
async function answer(f: () => Promise<unknown>): Promise<Any> {
  try {
    return await f();
  } catch (e) {
    const x = e as { code?: string; detail?: Record<string, unknown> };
    if (x.code === undefined) throw e;
    return { refused: x.code, ...(x.detail ?? {}) };
  }
}
const tail = () => s.store.read(async (tx) => (await readTail(tx))?.seq ?? 0);
const target = (r: Any) => r.ops[0].target as { row: string };
const ver = (r: Any) => r.ops[0].ver as string;
const itemOf = (r: Any, type: string) => (r.pending as Any[]).find((x) => x.type === type)?.id;

/** A restore of the whole log as it is: every item version given before it no longer matches. */
async function restore() {
  await s.store.write(async (tx) => {
    const at = (await readTail(tx))?.seq ?? 0;
    await appendOperation(tx, {
      actor: "system" as never,
      now: "2026-11-10T07:00:00.000Z" as never,
      events: [
        {
          type: "tenant.restored",
          trigger: "restore",
          node_id: `n_${"5".repeat(26)}`,
          restore_id: `rs_${"9".repeat(16)}`,
          restore_count: 1,
          restored_to: at,
          high_water: at,
          blocks: {},
        } as never,
      ],
    });
  });
}

beforeAll(async () => {
  s = await openReusable("saveslot-resolve-mismatch-resend-", { buffered: true });
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  readBufferOf(s.store).take();
  minute = 0;
  await createTenant(s.store, ctx());
  await registerActors(s.store, [OTHER]);
  await schemaDraft(s.store, ctx(), { document: structuredClone(DOCUMENT) });
}, T);

/** Each type an item version binds, opened by the user, who has read it (the receipt gave it). */
const OPEN = {
  conflict: async () => {
    const a = await w([{ intent: "insert", table: "lunches", set: { amount: "9" } }]);
    const row = target(a).row;
    await w([{ intent: "update", table: "lunches", row, ver: ver(a), set: { amount: "11" } }], {
      actor: OTHER,
    });
    const c = await w([
      { intent: "update", table: "lunches", row, ver: ver(a), set: { amount: "12" } },
    ]);
    return { id: itemOf(c, "conflict"), decision: "keep_effective" };
  },
  awaiting_confirmation: async () => {
    const d = await w([{ intent: "insert", table: "lunches", set: { amount: "30", note: "1" } }]);
    const row = target(d).row;
    const x = await w([
      { intent: "update", table: "lunches", row, ver: ver(d), set: { note: "2" } },
    ]);
    await w([{ intent: "update", table: "lunches", row, ver: ver(x), set: { note: "3" } }], {
      actor: OTHER,
    });
    const u = await w([{ table: "lunches", row, revert: { undo: x.seq, include_later: true } }]);
    return { id: itemOf(u, "awaiting_confirmation"), decision: "reject" };
  },
  flagged: async () => {
    await w([{ intent: "insert", table: "lunches", set: { amount: "50", place: "pier" } }]);
    const f = await w([
      { intent: "insert", table: "lunches", set: { amount: "50", place: "pier" } },
    ]);
    return { id: itemOf(f, "flagged"), decision: "keep" };
  },
  schema_change: async () => {
    const d: Any = await schemaDraft(s.store, ctx(), { document: structuredClone(RENAME) });
    return { id: d.item.id, decision: "reject" };
  },
} satisfies Record<string, () => Promise<{ id: string; decision: string }>>;

describe("a resend after confirmation_mismatch, for every type the item version binds", () => {
  for (const [type, open] of Object.entries(OPEN)) {
    it(
      `${type}: a resend without item_ver is refused again, nothing logged; with the item_ver given, it is resolved`,
      async () => {
        const { id, decision } = await open();
        expect(id).toBeDefined();
        await restore();
        // Left out: the version the receipt gave, before the restore.
        const first = await answer(() => decide({ id, decision }));
        expect(first).toMatchObject({ refused: "confirmation_mismatch", reason: "restored" });
        const given = first.current.item_ver as string;
        expect(given).toMatch(/\.1$/);
        // The same call again, twice: refused each time, with the same item as it is now.
        const at = await tail();
        for (const _ of [1, 2]) {
          const again = await answer(() => decide({ id, decision }));
          expect(again).toMatchObject({ refused: "confirmation_mismatch", reason: "restored" });
          expect(again.current).toEqual(first.current);
        }
        expect(await tail()).toBe(at);
        // With the item version the refusal gave: resolved.
        expect(await answer(() => decide({ id, decision, item_ver: given }))).toMatchObject({
          id,
          decision,
          status: "resolved",
        });
      },
      T,
    );
  }

  it(
    "looked at again after the refusal: a resend without item_ver takes that look",
    async () => {
      const { id, decision } = await OPEN.conflict();
      await restore();
      await answer(() => decide({ id, decision }));
      const detail: Any = await pending(s.store, ctx(), { id });
      expect(await answer(() => decide({ id, decision }))).toMatchObject({
        status: "resolved",
        warnings: [{ code: "item_ver_fallback", item_ver: detail.item_ver }],
      });
    },
    T,
  );
});
