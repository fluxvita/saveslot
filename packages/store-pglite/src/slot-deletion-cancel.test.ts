// A whole slot's deletion cancelled, queried and listed (04-contract «slots.cancel_deletion»,
// «slots.deletion_status», «slots.list_deletions»; 04-contract-types §8.8 to §8.10; 03-deletion
// «Deleting a whole slot», «The deletion register: restoring a backup does not bring deletions
// back»; 09-event-format «Deleting a whole slot»): the cancellation restores the slot as it was and
// opens again the items the confirmation closed, commits before the register entry becomes
// `cancelled`, and answers in the contract's order; a cancellation sent again gets its first result,
// whatever came after. The status and the list in every state, paged. `resolve` takes no whole
// slot's deletion, nor a privacy deletion in a frozen slot. No operation carries out a whole slot's
// deletion yet: its tombstone is appended by hand, from its confirmation. Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  appendOperation,
  applyEvents,
  cancelDeletion,
  cancelSlotDeletion,
  catalog,
  changeConnectionSlots,
  confirmDeletion,
  confirmSlotDeletion,
  createOpsContext,
  createTenant,
  type DeletionEntry,
  deletionKindOf,
  eventsOf,
  issueConnection,
  listConnections,
  listSlotDeletions,
  previewDeletion,
  previewSlotDeletion,
  readMetaBlocks,
  readTail,
  reconcileDeletionRegistry,
  reconcileLog,
  resolve,
  schemaDraft,
  slotDeletionStatus,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"2".repeat(26)}`;
const ABSENT = `pi_${"9".repeat(16)}`;
const DAY = 24 * 60 * 60 * 1000;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

const NOTES = {
  name: "notes",
  kind: "base",
  description: "one row per note",
  time: { type: "none" },
  duplicate_keys: [["what"]],
  fields: [{ name: "what", type: "text", required: true, description: "what it was" }],
};
const MOODS = {
  name: "moods",
  kind: "base",
  description: "one row per mood",
  time: { type: "none" },
  fields: [{ name: "how", type: "text", required: true, description: "how it felt" }],
};
const SPEND = {
  name: "spend",
  kind: "base",
  description: "one row per purchase",
  time: { type: "none" },
  fields: [{ name: "amount", type: "text", required: true, description: "what it cost" }],
};

let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
let agents = 0;
const ctx = (o: { actor?: string; visibility?: Any; now?: string } = {}) =>
  createOpsContext({
    tenant: TENANT,
    actor: o.actor ?? USER,
    trigger: null,
    task: "tidy",
    visibility: o.visibility ?? { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: o.now ?? `2026-12-01T09:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
const later = (instant: string, ms: number) => new Date(Date.parse(instant) + ms).toISOString();

beforeAll(async () => {
  s = await openReusable("saveslot-slot-deletion-cancel-");
  scratch = await openReusable("saveslot-slot-deletion-cancel-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-slot-deletion-cancel-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  for (const [slot, tables] of [
    ["diary", [NOTES, MOODS]],
    ["ledger", [SPEND]],
  ] as const) {
    await schemaDraft(s.store, ctx(), {
      document: { slot, base_version: null, timezone: "UTC", tables },
    });
  }
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const thrown = async (f: () => Promise<unknown>): Promise<Any> => {
  try {
    await f();
  } catch (e) {
    const x = e as { code?: string; detail?: Record<string, unknown> };
    if (x.code === undefined) throw e;
    return { code: x.code, ...(x.detail ?? {}) };
  }
  return undefined;
};
const rows = <R>(sql: string, params: unknown[] = []) =>
  s.store.read(async (tx) => (await tx.query<R>(sql, params as never)).rows);
const slotId = async (name: string) =>
  (await rows<{ id: string }>("SELECT id FROM slots WHERE name = $1", [name]))[0]?.id as string;
const tail = async () => s.store.read(async (tx) => (await readTail(tx))?.seq ?? 0);
const kindOf = (id: string) => s.store.read((tx) => deletionKindOf(tx, id as never));
const note = (what: string, said?: string): Promise<Any> =>
  write(s.store, ctx(), {
    sv: 1,
    ...(said !== undefined ? { evidence: [{ kind: "user_message", text: said }] } : {}),
    ops: [{ intent: "insert", table: "diary.notes", set: { what } }],
  });
const sourceId = async (text: string) =>
  (
    await rows<{ source_id: string }>(
      `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%${text}%`],
    )
  )[0]?.source_id as string;
/** A privacy deletion of the source said as `text`, confirmed: its ID. */
const privacy = async (text: string): Promise<string> => {
  const { binding } = await previewDeletion(s.store, { sources: [await sourceId(text)] });
  return (await confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${text}` })).deletion
    .id;
};
/** A draft of diary dropping `moods`: awaiting confirmation as a `schema_change` item. */
const dropMoods = async (): Promise<string> => {
  const doc = ((await catalog(s.store, ctx(), { level: "schema", slot: "diary" })) as Any).document;
  const d = (await schemaDraft(s.store, ctx(), {
    document: {
      ...doc,
      tables: doc.tables.filter((t: Any) => t.name !== "moods"),
      drop_tables: ["moods"],
    },
  })) as Any;
  expect(d.outcome).toBe("pending");
  return d.item.id;
};
const openItems = async (slot: string) =>
  (
    await rows<{ id: string; type: string }>(
      "SELECT id, type FROM pending_items WHERE slot_id = $1 AND state = 'open' ORDER BY id",
      [slot],
    )
  ).map((x) => ({ item: x.id, type: x.type }));
/** The whole slot `name` confirmed for deletion: its receipt and the context it was confirmed in. */
const confirmWhole = async (name: string, a: AnchorStore = anchor) => {
  const c = ctx();
  const { binding } = await previewSlotDeletion(s.store, c, { slot_id: await slotId(name) });
  const r = await confirmSlotDeletion(s.store, a, c, { binding, handle: `dc_${binding.deletion}` });
  return { id: r.deletion.id, due: r.deletion.expires_at, seq: r.seq, at: c.now, slot: r.slot };
};
const cancel = (deletion: string, c = ctx(), a: AnchorStore = anchor) =>
  cancelSlotDeletion(s.store, a, c, { deletion });
const status = (deletion: string, c = ctx(), local?: boolean) =>
  slotDeletionStatus(s.store, c, { deletion, ...(local !== undefined ? { local } : {}) });
const connection = async (slots: string[], scopes = ["saveslot.read", "saveslot.delete"]) => {
  const c = (await issueConnection(s.store, ctx(), {
    name: `agent ${++agents}`,
    scopes,
    slots: [...slots].sort(),
    via: "token",
  } as never)) as Any;
  return (now?: string) =>
    ctx({
      actor: c.id,
      visibility: { kind: "scoped", slots: [...slots].sort().map((slot) => ({ slot })) },
      ...(now !== undefined ? { now } : {}),
    });
};
const replaysTheSame = async () => {
  await scratch.reset();
  const r = await reconcileLog({ live: s.store, scratch: scratch.store });
  expect(r.mismatches).toEqual([]);
};
/** The register's entry of deletion `id`. */
const entryOf = async (id: string) =>
  (await anchor.read(TENANT as never)).deletions.find((e) => e.deletion === id);
/**
 * The tombstone of whole slot deletion `id`, appended by hand from its confirmation as due
 * execution will write it (09-event-format «Deleting a whole slot»): the deletions it lists as
 * they stand, a pending privacy deletion executed with it. Its `seq` and instant.
 */
const execute = async (id: string, at: string) => {
  const [d] = await rows<{ confirmed_seq: unknown; due_at: string; slot: string }>(
    `SELECT d.confirmed_seq, d.due_at, e.slot FROM deletions d
     JOIN log_events e ON e.seq = d.confirmed_seq WHERE d.id = $1`,
    [id],
  );
  const confirmed = Number(d?.confirmed_seq);
  const head = (await s.store.read((tx) => readMetaBlocks(tx, [confirmed as never]))).get(
    confirmed as never,
  ) as Map<string, Any>;
  const listed: Any[] = [];
  for (const x of head.get("deletions") as { deletion: string; kind: string }[]) {
    const [o] = await rows<{ confirmed_seq: unknown; due_at: string; state: string }>(
      "SELECT confirmed_seq, due_at, state FROM deletions WHERE id = $1",
      [x.deletion],
    );
    listed.push({
      deletion: x.deletion,
      kind: x.kind,
      seq: Number(o?.confirmed_seq),
      due_at: o?.due_at,
      state: o?.state === "pending" ? "executed" : o?.state,
    });
  }
  return s.store.write(async (tx) => {
    const op = await appendOperation(tx, {
      actor: "system" as never,
      now: at as never,
      events: [
        {
          type: "deletion.executed",
          v: 2,
          slot: d?.slot as never,
          trigger: "deletion_expiry",
          blocks: {
            target: { deletion: id, reason: "expiry", upto: head.get("target").upto },
            positions: [],
            confirmed: { seq: confirmed, due_at: d?.due_at as string },
            max_ids: head.get("max_ids"),
            ...Object.fromEntries(listed.map((x, k) => [`deletions/${k}`, x])),
          },
        },
      ],
    });
    await applyEvents(tx, eventsOf(op));
    return { seq: op.events[0]?.seq as number, at };
  });
};
/** The materialized state of slot `slot` a cancellation must give back as it was. */
const slotState = async (slot: string) => ({
  slot: await rows(
    "SELECT id, name, current_sv, policy_version, frozen_by FROM slots WHERE id = $1",
    [slot],
  ),
  items: await rows(
    "SELECT id, type, slot_id, target_table, target_row, state, decision, other_writer FROM pending_items WHERE slot_id = $1 ORDER BY id",
    [slot],
  ),
  flags: await rows("SELECT * FROM flags ORDER BY table_id, row_id, flag, item_id"),
  catalog: await rows(
    "SELECT table_id, sv, structure FROM catalog WHERE slot_id = $1 ORDER BY table_id, sv",
    [slot],
  ),
  sources: await rows(
    "SELECT source_id, deletion_state FROM sources WHERE slot_id = $1 ORDER BY source_id",
    [slot],
  ),
});

describe("slots.cancel_deletion", () => {
  it(
    "a connection's range narrowed in the grace period stays narrowed after the cancellation; the range as it was, given again, appends nothing",
    async () => {
      const [diary, ledger] = [await slotId("diary"), await slotId("ledger")];
      const issue = async (name: string) =>
        (
          await issueConnection(s.store, ctx(), {
            name,
            via: "token",
            slots: [diary, ledger],
          } as never)
        ).id;
      const [narrowed, left] = [await issue("laptop"), await issue("phone")];
      const { binding } = await previewSlotDeletion(s.store, ctx(), { slot_id: diary } as never);
      const d = await confirmSlotDeletion(s.store, anchor, ctx(), { binding, handle: "dc_whole" });
      const range = async (id: string) =>
        (await listConnections(s.store, ctx(), {})).connections.find((c: Any) => c.id === id)
          ?.slots;
      const before = await tail();
      await changeConnectionSlots(s.store, anchor, ctx(), {
        id: narrowed,
        slots: [ledger],
      } as never);
      expect(await tail()).toBe(before + 1);
      await changeConnectionSlots(s.store, anchor, ctx(), {
        id: narrowed,
        slots: [ledger],
      } as never);
      expect(await tail()).toBe(before + 1);
      await cancelSlotDeletion(s.store, anchor, ctx(), { deletion: d.deletion.id } as never);
      expect(await range(narrowed)).toEqual([ledger]);
      expect(await range(left)).toEqual([diary, ledger].sort());
      await scratch.reset();
      expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual(
        [],
      );
    },
    T,
  );

  it(
    "restores the slot as it was, opens again the items the confirmation closed, then the register entry is cancelled",
    async () => {
      const diary = await slotId("diary");
      await note("tea", "had tea at the station");
      await note("tea", "tea again with a friend");
      const draft = await dropMoods();
      const items = await openItems(diary);
      expect(items.map((x) => x.type).sort()).toEqual(["flagged", "schema_change"]);
      expect(items.map((x) => x.item)).toContain(draft);
      const before = await slotState(diary);
      const d = await confirmWhole("diary");
      expect(await openItems(diary)).toEqual([]);
      expect((await entryOf(d.id))?.state).toBe("pending");

      const at = await tail();
      const c = ctx();
      const r = await cancel(d.id, c);
      expect(r).toEqual({
        deletion: d.id,
        seq: at + 1,
        slot: { slot_id: diary, name: "diary" },
        items_restored: items,
        items_restored_total: 2,
        cancelled_at: c.now,
      });
      expect(await tail()).toBe(at + 1);
      // The event: the deletion, the items in the confirmation's order (its `superseded_items`).
      const confirmedItems = (await s.store.read((tx) => readMetaBlocks(tx, [d.seq as never])))
        .get(d.seq as never)
        ?.get("superseded_items");
      expect(
        await rows<{ path: string; body: string }>(
          "SELECT path, body FROM log_content WHERE seq = $1 AND path IN ('target', 'restored_items') ORDER BY path",
          [at + 1],
        ),
      ).toEqual([
        { path: "restored_items", body: JSON.stringify(confirmedItems) },
        { path: "target", body: JSON.stringify({ deletion: d.id, origin: "request" }) },
      ]);
      expect(
        await rows("SELECT type, slot, actor FROM log_events WHERE seq = $1", [at + 1]),
      ).toEqual([{ type: "deletion.cancelled", slot: diary, actor: USER }]);
      // Everything as it was: the slot, its items open with their flags, its tables, its sources.
      expect(await slotState(diary)).toEqual(before);
      expect(await rows("SELECT state FROM deletions WHERE id = $1", [d.id])).toEqual([
        { state: "cancelled" },
      ]);
      expect((await entryOf(d.id))?.state).toBe("cancelled");
      expect(JSON.stringify(await catalog(s.store, ctx(), {}))).toContain(diary);
      // The draft's item can be decided again, as before the confirmation.
      expect(await kindOf(d.id)).toBe("slot");
      await replaysTheSame();
    },
    T,
  );

  it(
    "items_restored: the first 50, with the total",
    async () => {
      const diary = await slotId("diary");
      await write(s.store, ctx(), {
        sv: 1,
        ops: Array.from({ length: 51 }, (_, i) => [`n${i}`, `n${i}`])
          .flat()
          .map((what) => ({ intent: "insert", table: "diary.notes", set: { what } })),
      });
      const open = await openItems(diary);
      expect(open).toHaveLength(51);
      const d = await confirmWhole("diary");
      const r = await cancel(d.id);
      expect(r.items_restored).toEqual(open.slice(0, 50));
      expect(r.items_restored_total).toBe(51);
      expect(await openItems(diary)).toEqual(open);
    },
    T,
  );

  it(
    "a slot with no open item: no restored_items block, none restored",
    async () => {
      const diary = await slotId("diary");
      await note("rain");
      const d = await confirmWhole("diary");
      const r = await cancel(d.id);
      expect(r.items_restored).toEqual([]);
      expect(r.items_restored_total).toBe(0);
      expect(
        await rows("SELECT path FROM log_content WHERE seq = $1 ORDER BY path", [r.seq]),
      ).not.toContainEqual({ path: "restored_items" });
      expect(await rows("SELECT frozen_by FROM slots WHERE id = $1", [diary])).toEqual([
        { frozen_by: null },
      ]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "committed first: the register written after the commit; a register down leaves the cancellation standing, reconciliation makes it cancelled",
    async () => {
      const diary = await slotId("diary");
      await note("rain");
      const d = await confirmWhole("diary");
      // At the register's write, another read of the store sees the cancellation committed.
      const seen: Any[] = [];
      const down = { on: true };
      const a: AnchorStore = {
        read: (t) => anchor.read(t),
        removeDeletion: (t, x) => anchor.removeDeletion(t, x),
        putPrincipals: (t, e) => anchor.putPrincipals(t, e),
        advanceHighWater: (t, q) => anchor.advanceHighWater(t, q),
        beginRestore: (t, r) => anchor.beginRestore(t, r),
        endRestore: (t, r, h) => anchor.endRestore(t, r, h),
        beginImport: (...x) => anchor.beginImport(...x),
        endImport: (...x) => anchor.endImport(...x),
        abortImport: (...x) => anchor.abortImport(...x),
        putDeletion: async (t, entry: DeletionEntry) => {
          const read = s.store.read(
            async (tx) =>
              (
                await tx.query<{ state: string; frozen_by: string | null }>(
                  `SELECT d.state, s.frozen_by FROM deletions d, slots s WHERE d.id = $1 AND s.id = $2`,
                  [entry.deletion, diary],
                )
              ).rows[0],
          );
          seen.push(
            await Promise.race([
              read,
              new Promise((r) => setTimeout(() => r("blocked by the open transaction"), 2_000)),
            ]),
          );
          if (down.on) throw new Error("the anchor store is down");
          await anchor.putDeletion(t, entry);
        },
      };
      const r = await cancel(d.id, ctx(), a);
      expect(seen).toEqual([{ state: "cancelled", frozen_by: null }]);
      expect(r.deletion).toBe(d.id);
      expect((await entryOf(d.id))?.state).toBe("pending");
      expect(
        await reconcileDeletionRegistry({ store: s.store, anchor, tenant: TENANT as never }),
      ).toMatchObject({
        kind: "agrees",
        corrected: [{ step: { kind: "set_state", to: "cancelled" } }],
      });
      expect((await entryOf(d.id))?.state).toBe("cancelled");
    },
    T,
  );

  it(
    "a connection: insufficient_scope whatever the ID, before it is looked up",
    async () => {
      const diary = await slotId("diary");
      await note("walk", "a long walk");
      const p = await privacy("a long walk");
      const agent = await connection([diary]);
      const d = await confirmWhole("diary");
      const refused = {
        code: "insufficient_scope",
        required_scope: "user_session",
      };
      for (const id of [ABSENT, p, d.id])
        expect(await thrown(() => cancel(id, agent()))).toEqual(refused);
      await cancel(d.id);
      // Cancelled already: the same answer, not the receipt.
      expect(await thrown(() => cancel(d.id, agent()))).toEqual(refused);
    },
    T,
  );

  it(
    "an ID no deletion has: not_found (deletion); a privacy deletion's: the same with use resolve_cancel, nothing else",
    async () => {
      await note("walk", "a long walk");
      const p = await privacy("a long walk");
      expect(await thrown(() => cancel(ABSENT))).toEqual({
        code: "not_found",
        reason: "deletion",
        param: "deletion",
      });
      expect(await thrown(() => cancel(p))).toEqual({
        code: "not_found",
        reason: "deletion",
        param: "deletion",
        use: "resolve_cancel",
      });
      expect(await rows("SELECT state FROM deletions WHERE id = $1", [p])).toEqual([
        { state: "pending" },
      ]);
    },
    T,
  );

  it(
    "past its expiry, not executed: item_closed (expired) with expires_at only; nothing appended",
    async () => {
      const diary = await slotId("diary");
      await note("rain");
      const d = await confirmWhole("diary");
      const at = await tail();
      expect(await thrown(() => cancel(d.id, ctx({ now: d.due })))).toEqual({
        code: "item_closed",
        reason: "expired",
        expires_at: d.due,
      });
      expect(await tail()).toBe(at);
      // A moment before: still cancellable.
      const r = await cancel(d.id, ctx({ now: later(d.due, -1) }));
      expect(r.slot).toEqual({ slot_id: diary, name: "diary" });
    },
    T,
  );

  it(
    "executed: item_closed (expired) with expires_at only, before or after its expiry instant",
    async () => {
      await note("rain");
      const d = await confirmWhole("diary");
      await execute(d.id, d.due);
      const at = await tail();
      for (const now of [later(d.due, -DAY), later(d.due, DAY)])
        expect(await thrown(() => cancel(d.id, ctx({ now })))).toEqual({
          code: "item_closed",
          reason: "expired",
          expires_at: d.due,
        });
      expect(await tail()).toBe(at);
    },
    T,
  );

  it(
    "cancelled already: the first result, no event, no replayed; past its expiry too",
    async () => {
      const diary = await slotId("diary");
      await note("tea");
      await note("tea");
      const d = await confirmWhole("diary");
      const first = await cancel(d.id);
      const at = await tail();
      expect(await cancel(d.id)).toEqual(first);
      expect(await cancel(d.id, ctx({ now: later(d.due, DAY) }))).toEqual(first);
      expect(await tail()).toBe(at);
      expect(first).not.toHaveProperty("replayed");
      expect(first.items_restored).toEqual(await openItems(diary));
    },
    T,
  );

  it(
    "cancelled, then confirmed again and executed: the first result without the slot's name, past both expiries",
    async () => {
      const diary = await slotId("diary");
      await note("tea");
      await note("tea");
      const d = await confirmWhole("diary");
      const first = await cancel(d.id);
      // Confirmed again: the slot frozen by the later deletion, its name still there.
      const again = await confirmWhole("diary");
      expect(await cancel(d.id)).toEqual(first);
      const tomb = await execute(again.id, again.due);
      const { slot, ...rest } = first;
      const at = await tail();
      expect(await cancel(d.id, ctx({ now: later(again.due, DAY) }))).toEqual({
        ...rest,
        slot: { slot_id: diary },
      });
      expect(await tail()).toBe(at);
      expect(tomb.seq).toBe(at);
      // The later one: executed.
      expect(await thrown(() => cancel(again.id))).toEqual({
        code: "item_closed",
        reason: "expired",
        expires_at: again.due,
      });
    },
    T,
  );

  it(
    "cancelled, then the slot renamed: the first result again, with the slot's current name",
    async () => {
      const diary = await slotId("diary");
      await note("rain");
      const d = await confirmWhole("diary");
      const first = await cancel(d.id);
      expect(first.slot).toEqual({ slot_id: diary, name: "diary" });
      const r = (await schemaDraft(s.store, ctx(), {
        document: {
          slot: "diary",
          base_version: 1,
          timezone: "UTC",
          rename_to: "journal",
          tables: [],
        },
      })) as Any;
      await resolve(s.store, ctx(), {
        id: r.item.id,
        decision: "confirm",
        item_ver: r.item.item_ver,
      } as never);
      expect(await rows("SELECT name FROM slots WHERE id = $1", [diary])).toEqual([
        { name: "journal" },
      ]);
      const at = await tail();
      expect(await cancel(d.id)).toEqual({ ...first, slot: { slot_id: diary, name: "journal" } });
      expect(await tail()).toBe(at);
    },
    T,
  );

  it(
    "after a cancellation the slot can be confirmed again, and that deletion cancelled by its own ID",
    async () => {
      const diary = await slotId("diary");
      await note("tea");
      await note("tea");
      const d = await confirmWhole("diary");
      const first = await cancel(d.id);
      const again = await confirmWhole("diary");
      expect(again.id).not.toBe(d.id);
      const second = await cancel(again.id);
      expect(second.seq).toBeGreaterThan(first.seq);
      expect(second.items_restored).toEqual(first.items_restored);
      expect(await rows("SELECT frozen_by FROM slots WHERE id = $1", [diary])).toEqual([
        { frozen_by: null },
      ]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "privacy deletions in the slot, once its deletion is cancelled: cancelled through resolve, previewed and confirmed as if there had been none",
    async () => {
      await note("walk", "a long walk");
      const p = await privacy("a long walk");
      const d = await confirmWhole("diary");
      await cancel(d.id);
      const r = (await resolve(s.store, ctx(), { id: p, decision: "cancel" } as never, {
        anchor,
      })) as Any;
      expect(r).toMatchObject({ id: p, decision: "cancel", status: "resolved" });
      expect(await rows("SELECT state FROM deletions WHERE id = $1", [p])).toEqual([
        { state: "cancelled" },
      ]);
      // A privacy deletion previewed and confirmed after it, in the slot whose log has the whole
      // slot's deletion and its cancellation.
      await note("swim", "a swim in the lake");
      const q = await privacy("a swim in the lake");
      expect(await rows("SELECT state, kind FROM deletions WHERE id = $1", [q])).toEqual([
        { state: "pending", kind: "privacy" },
      ]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "privacy deletions in the slot while it is frozen: not found by resolve or by the kernel's cancellation, as an ID no deletion has; found again once the slot's deletion is cancelled",
    async () => {
      const diary = await slotId("diary");
      await note("walk", "a long walk");
      const p = await privacy("a long walk");
      const d = await confirmWhole("diary");
      const notFound = { code: "not_found", reason: "item", param: "id" };
      const viaResolve = () =>
        resolve(s.store, ctx(), { id: p, decision: "cancel" } as never, { anchor });
      const at = await tail();
      expect(await thrown(viaResolve)).toEqual(notFound);
      expect(
        await thrown(() =>
          cancelDeletion(s.store, anchor, ctx(), {
            id: p,
            request: { content: JSON.stringify({ id: p }) },
          }),
        ),
      ).toEqual(notFound);
      expect(await tail()).toBe(at);
      expect(await rows("SELECT state FROM deletions WHERE id = $1", [p])).toEqual([
        { state: "pending" },
      ]);
      await cancel(d.id);
      expect(await viaResolve()).toMatchObject({ id: p, decision: "cancel", status: "resolved" });
      expect(await rows("SELECT frozen_by FROM slots WHERE id = $1", [diary])).toEqual([
        { frozen_by: null },
      ]);
    },
    T,
  );

  it(
    "resolve given a whole slot's deletion ID: not_found (item), as an ID no deletion has, pending or cancelled",
    async () => {
      await note("rain");
      const d = await confirmWhole("diary");
      const notFound = { code: "not_found", reason: "item", param: "id" };
      const at = await tail();
      expect(
        await thrown(() =>
          resolve(s.store, ctx(), { id: d.id, decision: "cancel" } as never, { anchor }),
        ),
      ).toEqual(notFound);
      expect(
        await thrown(() =>
          resolve(s.store, ctx(), { id: ABSENT, decision: "cancel" } as never, { anchor }),
        ),
      ).toEqual(notFound);
      expect(await tail()).toBe(at);
      await cancel(d.id);
      expect(
        await thrown(() =>
          resolve(s.store, ctx(), { id: d.id, decision: "cancel" } as never, { anchor }),
        ),
      ).toEqual(notFound);
    },
    T,
  );
});

describe("privacy deletions on a row with an open item, the slot's deletion cancelled before", () => {
  /**
   * Lunch said as 45, corrected to 35 by the user, then changed to 30 from the first version: an
   * open conflict on the row. The deletion of the correction's words takes the 35 away, so the 30
   * comes into effect and the conflict is superseded (`deleted`).
   */
  const lunch = async () => {
    const a = (await write(s.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: "lunch was 45" }],
      ops: [{ intent: "insert", table: "ledger.spend", set: { amount: "45" } }],
    })) as Any;
    const at = { row: a.ops[0].target.row, ver: a.ops[0].ver };
    await write(s.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: "no, lunch was 35" }],
      ops: [{ intent: "update", table: "ledger.spend", ...at, set: { amount: "35" } }],
    });
    const c = (await write(s.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: "said 30" }],
      ops: [{ intent: "update", table: "ledger.spend", ...at, set: { amount: "30" } }],
    })) as Any;
    expect(c.status).toBe("pending");
    return { row: at.row, conflict: c.pending[0].id as string };
  };
  const confirmPrivacy = async (text: string): Promise<Any> => {
    const { binding } = await previewDeletion(s.store, { sources: [await sourceId(text)] });
    return confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${text}` });
  };
  const stateOf = async (item: string) =>
    (await rows<{ state: string }>("SELECT state FROM pending_items WHERE id = $1", [item]))[0]
      ?.state;
  const cancelPrivacy = (id: string) =>
    resolve(s.store, ctx(), { id, decision: "cancel" } as never, { anchor }) as Promise<Any>;

  it(
    "confirmed after: the item superseded and the write in effect, as with no slot deletion; its cancellation opens the item again",
    async () => {
      const { row, conflict } = await lunch();
      const whole = await confirmWhole("ledger");
      await cancel(whole.id);
      expect(await stateOf(conflict)).toBe("open");
      const d = await confirmPrivacy("no, lunch was 35");
      expect(d.superseded).toEqual([{ item: conflict, type: "conflict", reason: "deleted" }]);
      expect(d.now_effective).toEqual([
        expect.objectContaining({
          target: { table: "spend", row },
          fields: { amount: "30" },
          item: conflict,
          item_becomes: "superseded",
        }),
      ]);
      expect(await stateOf(conflict)).toBe("superseded");
      expect((await cancelPrivacy(d.deletion.id)).cancelled.restored).toEqual([conflict]);
      expect(await stateOf(conflict)).toBe("open");
      await replaysTheSame();
    },
    T,
  );

  it(
    "confirmed before: cancelled after the slot's deletion is, and another one on the row confirmed",
    async () => {
      const { conflict } = await lunch();
      const p = await confirmPrivacy("lunch was 45");
      expect(await stateOf(conflict)).toBe("open");
      const whole = await confirmWhole("ledger");
      await cancel(whole.id);
      const q = await confirmPrivacy("no, lunch was 35");
      expect(q.superseded).toEqual([{ item: conflict, type: "conflict", reason: "deleted" }]);
      expect(await cancelPrivacy(p.deletion.id)).toMatchObject({
        decision: "cancel",
        status: "resolved",
      });
      expect(
        await rows("SELECT id, state FROM deletions WHERE kind = 'privacy' ORDER BY id", []),
      ).toEqual(
        [
          { id: p.deletion.id, state: "cancelled" },
          { id: q.deletion.id, state: "pending" },
        ].sort((a, b) => (a.id < b.id ? -1 : 1)),
      );
      await replaysTheSame();
    },
    T,
  );
});

describe("slots.deletion_status", () => {
  it(
    "pending, overdue past its expiry, cancelled, executed: each with its instants and places",
    async () => {
      const diary = await slotId("diary");
      await note("tea");
      const d = await confirmWhole("diary");
      const pendingStatus = await status(d.id);
      expect(pendingStatus).toEqual({
        kind: "slot",
        deletion: d.id,
        slot_id: diary,
        name: "diary",
        state: "pending",
        confirmed_at: d.at,
        expires_at: d.due,
        states: [
          { place: "store", state: "logically_deleted", since: d.at, due: d.due },
          { place: "backups", state: "retained", since: d.at, managed: false },
        ],
      });
      const overdue = await status(d.id, ctx({ now: d.due }), true);
      expect(overdue).toEqual({
        ...pendingStatus,
        overdue: true,
        states: [
          {
            place: "store",
            state: "logically_deleted",
            since: d.at,
            due: d.due,
            overdue: true,
            deferred_to_next_start: true,
          },
          { place: "backups", state: "retained", since: d.at, managed: false },
        ],
      });
      const c = ctx();
      await cancel(d.id, c);
      expect(await status(d.id)).toEqual({
        kind: "slot",
        deletion: d.id,
        slot_id: diary,
        name: "diary",
        state: "cancelled",
        confirmed_at: d.at,
        expires_at: d.due,
        cancelled_at: c.now,
        states: [],
      });
      const again = await confirmWhole("diary");
      const tomb = await execute(again.id, later(again.due, 4_000));
      expect(await status(again.id, ctx({ now: later(again.due, DAY) }))).toEqual({
        kind: "slot",
        deletion: again.id,
        slot_id: diary,
        state: "executed",
        confirmed_at: again.at,
        expires_at: again.due,
        executed_at: tomb.at,
        states: [
          expect.objectContaining({ place: "store", state: "physically_deleted", since: tomb.at }),
          { place: "backups", state: "retained", since: again.at, managed: false },
          expect.objectContaining({ place: "residue" }),
        ],
      });
      // The one cancelled before: its slot is gone, its name with it.
      const { name: _n, ...gone } = (await status(d.id)) as Any;
      expect(await status(d.id)).toEqual(gone);
      expect(gone).toMatchObject({ state: "cancelled", cancelled_at: c.now });
    },
    T,
  );

  it(
    "a connection: not_found (item) whatever the ID; a user session: not_found (deletion) for an ID that is no whole slot's deletion",
    async () => {
      const diary = await slotId("diary");
      await note("walk", "a long walk");
      const p = await privacy("a long walk");
      const agent = await connection([diary]);
      const d = await confirmWhole("diary");
      for (const id of [ABSENT, p, d.id])
        expect(await thrown(() => status(id, agent()))).toEqual({
          code: "not_found",
          reason: "item",
          param: "id",
        });
      for (const id of [ABSENT, p])
        expect(await thrown(() => status(id))).toEqual({
          code: "not_found",
          reason: "deletion",
          param: "deletion",
        });
    },
    T,
  );
});

describe("slots.list_deletions", () => {
  it(
    "every whole slot's deletion, newest confirmation first, filtered by state, paged; a position outdated by a cancellation expires",
    async () => {
      const diary = await slotId("diary");
      const ledger = await slotId("ledger");
      await note("tea");
      await write(s.store, ctx(), {
        sv: 1,
        ops: [{ intent: "insert", table: "ledger.spend", set: { amount: "12" } }],
      });
      // A privacy deletion is no entry of this list.
      await note("walk", "a long walk");
      await privacy("a long walk");
      const first = await confirmWhole("diary");
      const c = ctx();
      await cancel(first.id, c);
      const second = await confirmWhole("diary");
      const third = await confirmWhole("ledger");
      // Carried out at its expiry, after every other event here.
      const tomb = await execute(second.id, later(second.due, 1_000));
      const now = ctx();
      const all = await listSlotDeletions(s.store, now, {});
      expect(all).toEqual({
        total: 3,
        deletions: [
          {
            deletion: third.id,
            slot_id: ledger,
            name: "ledger",
            state: "pending",
            confirmed_at: third.at,
            expires_at: third.due,
          },
          {
            deletion: second.id,
            slot_id: diary,
            state: "executed",
            confirmed_at: second.at,
            expires_at: second.due,
            executed_at: tomb.at,
          },
          {
            deletion: first.id,
            slot_id: diary,
            state: "cancelled",
            confirmed_at: first.at,
            expires_at: first.due,
            cancelled_at: c.now,
          },
        ],
      });
      for (const state of ["pending", "cancelled", "executed"] as const)
        expect(await listSlotDeletions(s.store, ctx(), { state })).toEqual({
          total: 1,
          deletions: all.deletions.filter((x) => x.state === state),
        });
      // Overdue: pending past its expiry.
      expect(
        (await listSlotDeletions(s.store, ctx({ now: third.due }), { state: "pending" })).deletions,
      ).toEqual([{ ...all.deletions[0], overdue: true }]);
      // Paged, one at a time.
      const seen: Any[] = [];
      let position: string | undefined;
      do {
        const page: Any = await listSlotDeletions(s.store, ctx(), {
          limit: 1,
          ...(position !== undefined ? { position } : {}),
        });
        expect(page.total).toBe(3);
        seen.push(...page.deletions);
        position = page.next_position;
      } while (position !== undefined);
      expect(seen).toEqual(all.deletions);
      const p1: Any = await listSlotDeletions(s.store, ctx(), { limit: 1 });
      await cancel(third.id);
      expect(
        await thrown(() =>
          listSlotDeletions(s.store, ctx(), { limit: 1, position: p1.next_position }),
        ),
      ).toMatchObject({ code: "handle_expired", reason: "deletion_changed" });
    },
    T,
  );

  it(
    "a connection: insufficient_scope; a state not known: invalid_argument",
    async () => {
      const diary = await slotId("diary");
      const agent = await connection([diary]);
      expect(await thrown(() => listSlotDeletions(s.store, agent(), {}))).toEqual({
        code: "insufficient_scope",
        required_scope: "user_session",
      });
      expect(
        await thrown(() => listSlotDeletions(s.store, ctx(), { state: "gone" } as never)),
      ).toEqual({ code: "invalid_argument", reason: "malformed", param: "state" });
      expect(await listSlotDeletions(s.store, ctx(), {})).toEqual({ total: 0, deletions: [] });
    },
    T,
  );
});

describe("deletionKindOf", () => {
  it(
    "is slot for a whole slot's deletion, privacy for a privacy deletion, undefined for none",
    async () => {
      await note("walk", "a long walk");
      const p = await privacy("a long walk");
      const d = await confirmWhole("diary");
      expect(await kindOf(d.id)).toBe("slot");
      expect(await kindOf(p)).toBe("privacy");
      expect(await kindOf(ABSENT)).toBeUndefined();
    },
    T,
  );

  it(
    "a kind it does not know: internal (inconsistent)",
    async () => {
      await s.store.write(async (tx) => {
        await tx.query(
          `INSERT INTO deletions (id, kind, state, due_at, confirmed_seq)
           VALUES ($1, 'other', 'pending', '2026-12-08T09:00:00.000Z', 1)`,
          [ABSENT],
        );
      });
      expect(await thrown(() => kindOf(ABSENT))).toEqual({
        code: "internal",
        reason: "inconsistent",
      });
    },
    T,
  );
});
