// A privacy deletion refused because it would put awaiting revokes into effect on a table that may
// be referred to (`revoke_awaiting_now_effective`, 07-scope-v1 §7): one refusal names every such
// item of the row (`items`), the first as `item`, so that a user resolves them all before deleting
// again rather than one refusal at a time. The deletion records nothing. Fictional IDs and values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  pending,
  policySet,
  previewDeletion,
  type ReadTx,
  readTail,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { registerActors } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const A = `ci_${"2".repeat(26)}`;
const B = `ci_${"3".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

/** A state table `bookings.room` refers to. */
const ROOMS = {
  name: "rooms",
  kind: "base",
  description: "a room over time",
  time: { type: "state", granularity: "date" },
  fields: [
    { name: "name", type: "text", required: true, description: "what it is called" },
    { name: "note", type: "text", description: "more" },
  ],
};
const BOOKINGS = {
  name: "bookings",
  kind: "base",
  description: "a booking",
  time: { type: "none" },
  fields: [
    { name: "who", type: "text", required: true, description: "for whom" },
    { name: "room", type: "ref", description: "where", ref: { table: "rooms", target: "entity" } },
  ],
};

let s: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
const ctx = (actor: string = USER) =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-10T0${Math.floor(++minute / 60) % 10}:${String(minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
const w = (actor: string, ops: unknown[], evidence: string): Promise<Any> =>
  write(s.store, ctx(actor), { sv: 1, evidence: [{ kind: "user_message", text: evidence }], ops });
const tail = async () => s.store.read(async (tx) => (await readTail(tx))?.seq ?? 0);
const sourceId = (text: string) =>
  s.store.read(async (tx: ReadTx) => {
    const r = await tx.query<{ source_id: string }>(
      `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%${text}%`],
    );
    return r.rows[0]?.source_id as string;
  });
const preview = async (...texts: string[]) =>
  previewDeletion(s.store, { sources: await Promise.all(texts.map(sourceId)) });
const ver = (r: Any) => r.ops[0]?.ver as string;
const itemOf = (r: Any) => r.pending?.[0]?.id as string | undefined;

beforeAll(async () => {
  s = await openReusable("saveslot-deletion-refusal-items-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-deletion-refusal-items-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await registerActors(s.store, [A, B]);
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [ROOMS, BOOKINGS] },
  });
  await policySet(s.store, ctx(), { slot: "home", undo_revoke_others: "user_confirms" });
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/**
 * A room A added from 10-01; B wrote its note over two stretches; A revokes each stretch, each
 * revoke awaiting for B's values in it (`other_writer`). Deleting B's words leaves A's values only:
 * both revokes would take effect, on a table referred to.
 */
async function twoRevokes() {
  const a = await w(
    A,
    [
      {
        intent: "insert",
        table: "rooms",
        valid_from: "2026-10-01",
        set: { name: "blue", note: "a" },
      },
    ],
    "A added the blue room",
  );
  const entity = a.ops[0].target.entity as string;
  let v = ver(a);
  for (const [from, to, text] of [
    ["2026-10-05", "2026-10-10", "B noted the first week"],
    ["2026-10-20", "2026-10-25", "B noted the third week"],
  ]) {
    const b = await w(
      B,
      [
        {
          intent: "update",
          table: "rooms",
          entity,
          ver: v,
          valid_from: from,
          valid_to: to,
          set: { note: "b" },
        },
      ],
      text as string,
    );
    v = ver(b) ?? v;
  }
  const items: string[] = [];
  for (const [from, to, text] of [
    ["2026-10-05", "2026-10-10", "A closes the first week"],
    ["2026-10-20", "2026-10-25", "A closes the third week"],
  ]) {
    const r = await w(
      A,
      [{ intent: "revoke", table: "rooms", entity, ver: v, valid_from: from, valid_to: to }],
      text as string,
    );
    expect(r.pending?.[0]?.reason).toBe("other_writer");
    items.push(itemOf(r) as string);
    v = ver(r) ?? v;
  }
  return { entity, items };
}

it(
  "two awaiting revokes on one entity both put into effect: one refusal names both, the first as item, nothing recorded",
  async () => {
    const { items } = await twoRevokes();
    const at = await tail();
    const e = await preview("B noted the first week", "B noted the third week").then(
      () => undefined,
      (x: Any) => x,
    );
    expect([e?.code, e?.detail?.reason, e?.detail?.kind]).toEqual([
      "internal",
      "not_implemented",
      "revoke_awaiting_now_effective",
    ]);
    expect({ item: e?.detail?.item, items: e?.detail?.items }).toEqual({ item: items[0], items });
    expect(await tail()).toBe(at);
  },
  T,
);

it(
  "both confirmed in a user session, the same deletion goes through",
  async () => {
    const { items } = await twoRevokes();
    for (const id of items) {
      const d = (await pending(s.store, ctx(), { id })) as Any;
      await resolve(s.store, ctx(), { id, decision: "confirm", item_ver: d.item_ver });
    }
    const p = await preview("B noted the first week", "B noted the third week");
    await confirmDeletion(s.store, anchor, ctx(), { binding: p.binding, handle: "dc_test" });
  },
  T,
);
