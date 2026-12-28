// A whole slot's deletion made up in the log at a restore (03-deletion «The deletion register:
// restoring a backup does not bring deletions back», «An entry for a whole-slot deletion», "Other
// deletions in the same slot, and the order of the backfill"; 09-event-format «Deleting a whole
// slot»; 02-architecture §8): the restore table for a whole slot's row, each row restored from a
// backup end to end, the order with the slot's privacy deletions and with an earlier whole-slot
// deletion withdrawn, the refusal of a block past `upto`, re-entry after each write, the order
// search left as it was. The backup is the live log up to its end, copied into a second store and
// replayed there (the slots a tombstone deleted whole not applied). Fictional names.

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  applyEvents,
  cancelDeletion,
  cancelSlotDeletion,
  confirmDeletion,
  confirmSlotDeletion,
  createOpsContext,
  createTenant,
  type DeletionEntry,
  executeDeletion,
  executeSlotDeletion,
  isMetaBlock,
  LOG_DELETION_STATES,
  previewDeletion,
  previewSlotDeletion,
  RestoreError,
  readEvents,
  readTail,
  reconcileDeletionRegistry,
  reconcileLog,
  restoreRowsOf,
  restoreTenant,
  runDueDeletions,
  schemaDraft,
  slotInRestoredLog,
  slotRestoreStep,
  type TenantStore,
  wholeSlotTombstones,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { restoreOrderSearchForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { insertRows } from "./testing/copy-log.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"2".repeat(26)}`;
const DAY = 24 * 60 * 60 * 1000;
/** When the restore runs. */
const LATER = "2026-12-03T10:00:00.000Z";
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

const table = (name: string, keyed = false) => ({
  name,
  kind: "base",
  description: `one row per ${name}`,
  time: { type: "none" },
  ...(keyed ? { duplicate_keys: [["what"]] } : {}),
  fields: [{ name: "what", type: "text", required: true, description: "what it was" }],
});

let live: ReusableStore;
let put: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
const now = () =>
  `2026-12-01T${String(9 + Math.floor(++minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}:00.000Z`;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "tidy",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });

beforeAll(async () => {
  live = await openReusable("saveslot-slot-deletion-restore-live-");
  put = await openReusable("saveslot-slot-deletion-restore-put-");
  scratch = await openReusable("saveslot-slot-deletion-restore-scratch-");
}, T);
afterAll(async () => {
  await live?.close();
  await put?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await live.reset();
  minute = 0;
  backups.clear();
  dir = mkdtempSync(join(tmpdir(), "saveslot-slot-deletion-restore-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(live.store, ctx());
  await slotOf("diary", table("notes", true), table("moods"));
  await slotOf("home", table("lunches"));
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const slotOf = (name: string, ...tables: object[]) =>
  schemaDraft(live.store, ctx(), {
    document: { slot: name, base_version: null, timezone: "UTC", tables },
  });
const rows = <R = Any>(store: TenantStore, sql: string, params: unknown[] = []) =>
  store.read(async (tx) => (await tx.query<R>(sql, params as never)).rows);
const slotId = async (name: string, store = live.store) =>
  (await rows<{ id: string }>(store, "SELECT id FROM slots WHERE name = $1", [name]))[0]
    ?.id as string;
/** A row of `slot.table` written, `said` its evidence. */
const note = (at: string, what: string, said?: string) =>
  write(live.store, ctx(), {
    sv: 1,
    ...(said !== undefined ? { evidence: [{ kind: "user_message", text: said }] } : {}),
    ops: [{ intent: "insert", table: at, set: { what } }],
  });
const sourceId = async (text: string) =>
  (
    await rows<{ source_id: string }>(
      live.store,
      `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%${text}%`],
    )
  )[0]?.source_id as string;
/** A privacy deletion of the source said as `text`, confirmed: its ID. */
const privacy = async (text: string): Promise<string> => {
  const { binding } = await previewDeletion(live.store, { sources: [await sourceId(text)] });
  return (await confirmDeletion(live.store, anchor, ctx(), { binding, handle: `dc_${text}` }))
    .deletion.id;
};
/** The whole slot `name` confirmed for deletion: its ID. */
const whole = async (name: string): Promise<string> => {
  const { binding } = await previewSlotDeletion(live.store, ctx(), {
    slot_id: await slotId(name),
  });
  return (await confirmSlotDeletion(live.store, anchor, ctx(), { binding, handle: `dc_${name}` }))
    .deletion.id;
};
const withdrawWhole = (id: string) =>
  cancelSlotDeletion(live.store, anchor, ctx(), { deletion: id });
const carryOutWhole = (id: string) =>
  executeSlotDeletion(live.store, anchor, { tenant: TENANT as never, id, now: now() });
const cancelPrivacy = (id: string) =>
  cancelDeletion(live.store, anchor, ctx(), { id, request: { content: `cancel ${id}` } });
const carryOut = (id: string) =>
  executeDeletion(live.store, anchor, { tenant: TENANT as never, id, now: now() });
const entryOf = async (id: string) =>
  (await anchor.read(TENANT as never)).deletions.find((e) => e.deletion === id) as DeletionEntry;
const openItems = async (store: TenantStore, slot: string) =>
  (
    await rows<{ id: string }>(
      store,
      "SELECT id FROM pending_items WHERE slot_id = $1 AND state = 'open' AND type <> 'deletion' ORDER BY id",
      [slot],
    )
  ).map((x) => x.id);

/** The live log as backups took it, by where each ends. */
const backups = new Map<
  number,
  { events: readonly Record<string, unknown>[]; content: readonly Record<string, unknown>[] }
>();
const liveEnd = async () => (await live.store.read((tx) => readTail(tx)))?.seq ?? 0;
/** A backup taken now: where it ends. */
async function backup(of: TenantStore = live.store): Promise<number> {
  const upto = (await of.read((tx) => readTail(tx)))?.seq ?? 0;
  backups.set(
    upto,
    await of.read(async (tx) => ({
      events: (await tx.query("SELECT * FROM log_events WHERE seq <= $1 ORDER BY seq", [upto]))
        .rows,
      content: (
        await tx.query("SELECT * FROM log_content WHERE seq <= $1 ORDER BY seq, path", [upto])
      ).rows,
    })),
  );
  return upto;
}
/**
 * The tenant's database put back from the backup that ended at `upto`, replayed as a replay is (the
 * slots a tombstone in it deleted whole not applied but their tombstones); the high water mark the
 * live tenant's end.
 */
async function putBack(upto: number): Promise<TenantStore> {
  await put.reset();
  const taken = backups.get(upto);
  if (taken === undefined) throw new Error(`no backup ends at ${upto}`);
  await put.store.write(async (tx) => {
    await insertRows(tx, "log_events", taken.events);
    await insertRows(tx, "log_content", taken.content);
    await applyEvents(tx, await readEvents(tx, 1, upto), {
      deletedSlots: await wholeSlotTombstones(tx),
    });
  });
  await anchor.advanceHighWater(TENANT as never, await liveEnd());
  return put.store;
}
const restore = (store: TenantStore, over: AnchorStore = anchor, at = LATER) =>
  restoreTenant({ store, anchor: over, tenant: TENANT as never, now: at as never });

/**
 * The same refusal once a restore is in progress (an earlier run stopped partway): not said to be
 * before anything was written, and this run changes nothing.
 */
async function refusedOnceBegun(store: TenantStore, refusal: Record<string, unknown>) {
  const begun = `rs_${"A".repeat(16)}`;
  await anchor.beginRestore(TENANT as never, begun as never);
  const before = await anchor.read(TENANT as never);
  const e = await restore(store).catch((x: unknown) => x);
  expect(e).toBeInstanceOf(RestoreError);
  expect(e).toMatchObject({ ...refusal, beforeWriting: false });
  expect(await anchor.read(TENANT as never)).toEqual(before);
  expect(before.restoreInProgress).toBe(begun);
}

/** The events after `from` in `store`'s log, but the restore's own: what the test looks at. */
async function appended(store: TenantStore, from: number) {
  const tail = (await store.read((tx) => readTail(tx)))?.seq ?? 0;
  const events = await store.read((tx) => readEvents(tx, from + 1, tail));
  return events
    .filter((e) => e.header["type"] !== "tenant.restored")
    .map((e) => ({
      seq: e.seq,
      type: e.header["type"],
      v: e.header["v"],
      actor: e.header["actor"],
      trigger: e.header["trigger"],
      slot: e.header["slot"],
      blocks: Object.fromEntries(
        [...e.blocks].flatMap(([path, b]) => (b.state === "present" ? [[path, b.value]] : [])),
      ) as Any,
    }));
}
/** The metadata and data blocks of event `seq` of `store` as they are. */
const blocksOf = async (store: TenantStore, seq: number): Promise<Any> => {
  const [e] = await store.read((tx) => readEvents(tx, seq, seq));
  return Object.fromEntries(
    [...(e?.blocks ?? [])].flatMap(([path, b]) => (b.state === "present" ? [[path, b.value]] : [])),
  );
};
/** The live events of `type` naming deletion `id` in their `target`. */
const liveEvent = async (type: string, id: string) => {
  const r = await rows<{ seq: unknown }>(
    live.store,
    "SELECT seq FROM log_events WHERE type = $1 ORDER BY seq",
    [type],
  );
  for (const x of r) {
    const b = await blocksOf(live.store, Number(x.seq));
    if (b.target?.deletion === id) return { seq: Number(x.seq), blocks: b };
  }
  throw new Error(`no ${type} of ${id}`);
};
/** Whether a data block of `slot` up to `upto` holds a body. */
const slotBlocksHeld = async (store: TenantStore, slot: string, upto: number) =>
  (
    await rows<{ type: string; path: string }>(
      store,
      `SELECT e.type, c.path FROM log_events e JOIN log_content c ON c.seq = e.seq
       WHERE e.slot = $1 AND e.seq <= $2 AND c.body IS NOT NULL`,
      [slot, upto],
    )
  ).filter((x) => !isMetaBlock(x.type, x.path)).length;

/** The next opening of the restored tenant reconciles quietly: nothing corrected, no restore. */
async function quietOpen(store: TenantStore) {
  const before = await anchor.read(TENANT as never);
  expect(await reconcileDeletionRegistry({ store, anchor, tenant: TENANT as never })).toEqual({
    kind: "agrees",
    corrected: [],
    connections: [],
  });
  expect(await anchor.read(TENANT as never)).toEqual(before);
}
/** The restored log replayed from empty gives the same tables (K12). */
async function replaysTheSame(store: TenantStore) {
  await scratch.reset();
  expect((await reconcileLog({ live: store, scratch: scratch.store })).mismatches).toEqual([]);
}
const nothingElse = { confirmed: [], executed: [], cancelled: [], marked: [], corrected: [] };
const inSevenDays = new Date(Date.parse(LATER) + 7 * DAY).toISOString();

describe("the restore table for a whole slot's deletion, as designed", () => {
  it("every row, by the registry, the restored log and whether the slot is in it", () => {
    const want = {
      absent: { pending: "add", cancelled: "add", executed: "add", none: "none" },
      executed: { pending: "tombstone", cancelled: "impossible", executed: "none", none: "erase" },
      pending: { pending: "none", cancelled: "set_state", executed: "set_state", none: "confirm" },
      intent: {
        pending: "set_state",
        cancelled: "set_state",
        executed: "set_state",
        none: "confirm",
      },
      cancelled: { pending: "cancel", cancelled: "none", executed: "impossible", none: "mark" },
    } as const;
    for (const [registry, row] of Object.entries(want)) {
      for (const log of LOG_DELETION_STATES) {
        expect(slotRestoreStep(registry as never, log, true).kind, `${registry} × ${log}`).toBe(
          row[log],
        );
      }
    }
    expect(slotRestoreStep("pending", "none", true)).toEqual({
      kind: "confirm",
      origin: "restored_pending",
    });
    expect(slotRestoreStep("intent", "none", true)).toEqual({
      kind: "confirm",
      origin: "restored_unconfirmed",
    });
    expect(slotRestoreStep("executed", "none", true)).toEqual({ kind: "erase", slotInLog: true });
  });

  it("the restored log without the slot: confirmation and tombstone at once, a cancelled entry marked", () => {
    for (const registry of ["executed", "pending", "intent"] as const) {
      expect(slotRestoreStep(registry, "none", false)).toEqual({ kind: "erase", slotInLog: false });
    }
    expect(slotRestoreStep("cancelled", "none", false)).toEqual({
      kind: "mark",
      state: "cancelled",
    });
    for (const registry of ["absent", "executed", "pending", "intent", "cancelled"] as const) {
      for (const log of ["pending", "cancelled", "executed"] as const) {
        expect(slotRestoreStep(registry, log, false)).toEqual(slotRestoreStep(registry, log, true));
      }
    }
  });
});

describe("whether the restored log has a slot", () => {
  it(
    "a slot some event header names is there; one none names is not",
    async () => {
      const diary = await slotId("diary");
      expect(await live.store.read((tx) => slotInRestoredLog(tx, diary))).toBe(true);
      expect(await live.store.read((tx) => slotInRestoredLog(tx, `sl_${"5".repeat(26)}`))).toBe(
        false,
      );
    },
    T,
  );
});

describe("a register of a release before 0.6.0, without source IDs", () => {
  it(
    "a whole slot's deletion is recognized by its slot, and carries out the deletion it lists: no grace period for either",
    async () => {
      await note("diary.notes", "tea", "tea at the station");
      await note("home.lunches", "soup", "soup at noon");
      const diary = await slotId("diary");
      const b = await backup();
      const p = await privacy("tea at the station");
      const w = await whole("diary");
      for (const id of [p, w]) {
        const { sourceIds: _, ...old } = await entryOf(id);
        await anchor.putDeletion(TENANT as never, { ...old, state: "executed" } as never);
      }
      const store = await putBack(b);
      const r = await restore(store);
      expect([...r.deletions.executed].sort()).toEqual([p, w].sort());
      expect(r.deletions.confirmed).toEqual([]);
      expect([(await entryOf(p)).state, (await entryOf(w)).state]).toEqual([
        "executed",
        "executed",
      ]);
      expect(await rows(store, "SELECT id FROM slots WHERE id = $1", [diary])).toEqual([]);
      await quietOpen(store);
      await replaysTheSame(store);
    },
    T,
  );
});

describe("each row of the table, restored from a backup", () => {
  /** Two notes with the same `what` (an open item), and one said: the diary as backed up. */
  const written = async () => {
    await note("diary.notes", "tea", "tea at the station");
    await note("diary.notes", "tea", "tea again with a friend");
    await note("diary.notes", "walk", "a long walk by the river");
    await note("home.lunches", "soup", "soup at noon");
  };

  it.each([
    ["intent", "restored_unconfirmed"],
    ["pending", "restored_pending"],
  ] as const)(
    "%s × none, the slot in the backup: the confirmation made up (%s), of a live one's shape, the entry pending",
    async (state, origin) => {
      await written();
      const diary = await slotId("diary");
      const items = await openItems(live.store, diary);
      expect(items).toHaveLength(1);
      const b = await backup();
      const w = await whole("diary");
      const entry = await entryOf(w);
      if (state === "intent") await anchor.putDeletion(TENANT as never, { ...entry, state });
      const first = await liveEvent("deletion.confirmed", w);
      const store = await putBack(b);
      const r = await restore(store);
      const due = state === "intent" ? inSevenDays : entry.dueAt;
      const [made, ...rest] = await appended(store, b);
      expect(made).toMatchObject({
        type: "deletion.confirmed",
        v: 2,
        actor: "system",
        trigger: "restore",
        slot: diary,
      });
      const seq = made?.seq as number;
      // The confirmation and one item.superseded for each open item: the same shape as live.
      expect(rest.map((e) => [e.type, e.blocks.target])).toEqual(
        items.map((item) => ["item.superseded", { item, reason: "deleted", by_event: seq }]),
      );
      expect(Object.keys(made?.blocks).sort()).toEqual(Object.keys(first.blocks).sort());
      expect(made?.blocks).toMatchObject({
        target: {
          deletion: w,
          kind: "slot",
          due_at: due,
          sources: [],
          origin,
          upto: seq + items.length,
        },
        positions: [],
        superseded_items: first.blocks.superseded_items,
        max_ids: first.blocks.max_ids,
        deletions: first.blocks.deletions,
      });
      // Its summary, a data block of the slot (pending deletion now, as live): a hash, as live.
      expect(
        (
          await rows<{ body: string }>(
            store,
            "SELECT body FROM log_content WHERE seq = $1 AND path = 'summary'",
            [seq],
          )
        ).map((x) => Object.keys(JSON.parse(x.body))),
      ).toEqual([["hash"]]);
      expect(r.deletions).toEqual({
        ...nothingElse,
        confirmed: [w],
        slots: [{ deletion: w, slotId: diary, did: "confirmed", slotInLog: true, dueAt: due }],
      });
      expect(await entryOf(w)).toEqual({
        ...entry,
        state: "pending",
        dueAt: due,
        confirmedSeq: seq,
      });
      expect(await rows(store, "SELECT frozen_by FROM slots WHERE id = $1", [diary])).toEqual([
        { frozen_by: w },
      ]);
      expect(await openItems(store, diary)).toEqual([]);
      await quietOpen(store);
      await replaysTheSame(store);
    },
    T,
  );

  it(
    "executed × confirmed only: the tombstone (restore_backfill), its upto the confirmation's in the log, listing the slot's privacy deletion as the register has it",
    async () => {
      await written();
      const diary = await slotId("diary");
      const p = await privacy("a long walk by the river");
      const w = await whole("diary");
      const confirmation = await liveEvent("deletion.confirmed", w);
      // An open item closed: `upto` is past the confirmation's own `seq`.
      expect(confirmation.blocks.target.upto).toBeGreaterThan(confirmation.seq);
      const b = await backup();
      expect((await carryOutWhole(w))?.execution).toBe("executed");
      const tombstone = await liveEvent("deletion.executed", w);
      const store = await putBack(b);
      const r = await restore(store);
      const made = await appended(store, b);
      expect(made.map((e) => [e.type, e.v, e.actor, e.trigger])).toEqual([
        ["deletion.executed", 2, "system", "restore_backfill"],
      ]);
      expect(made[0]?.blocks).toEqual({
        ...tombstone.blocks,
        target: { deletion: w, reason: "restore_backfill", upto: confirmation.blocks.target.upto },
      });
      expect(made[0]?.blocks["deletions/0"]).toMatchObject({ deletion: p, state: "executed" });
      expect(r.deletions).toEqual({
        ...nothingElse,
        executed: [w, p],
        slots: [
          { deletion: w, slotId: diary, did: "executed", slotInLog: true, alsoExecuted: [p] },
        ],
      });
      expect(await rows(store, "SELECT 1 FROM slots WHERE id = $1", [diary])).toEqual([]);
      expect(await slotBlocksHeld(store, diary, confirmation.blocks.target.upto)).toBe(0);
      expect((await entryOf(w)).state).toBe("executed");
      expect(await entryOf(p)).toMatchObject({ state: "executed" });
      await quietOpen(store);
      await replaysTheSame(store);
    },
    T,
  );

  it(
    "executed × none, the slot in the backup: the confirmation made up (restored_executed, max_ids from the restored log) and its tombstone at once; the privacy deletion it lists gets no event",
    async () => {
      await written();
      const diary = await slotId("diary");
      const b = await backup();
      const p = await privacy("a long walk by the river");
      const w = await whole("diary");
      const live1 = await liveEvent("deletion.confirmed", w);
      await carryOutWhole(w);
      const floor = await rows(live.store, "SELECT * FROM deleted_slot_ids");
      const store = await putBack(b);
      const r = await restore(store, anchor);
      const made = await appended(store, b);
      const confirmed = made[0]?.seq as number;
      const upto = made.at(-2)?.seq as number;
      expect(made.map((e) => [e.type, e.trigger, e.blocks.target?.deletion ?? null])).toEqual([
        ["deletion.confirmed", "restore", w],
        ...live1.blocks.superseded_items.map(() => ["item.superseded", undefined, null]),
        ["deletion.executed", "restore_backfill", w],
      ]);
      expect(made[0]?.blocks).toMatchObject({
        target: { deletion: w, due_at: LATER, origin: "restored_executed", upto },
        max_ids: live1.blocks.max_ids,
        // Not in the restored log: the tombstone lists it, the confirmation does not.
        deletions: [],
      });
      expect(made.at(-1)?.blocks).toMatchObject({
        target: { deletion: w, reason: "restore_backfill", upto },
        confirmed: { seq: confirmed, due_at: LATER },
        max_ids: live1.blocks.max_ids,
        "deletions/0": {
          deletion: p,
          kind: "privacy",
          seq: (await entryOf(p)).confirmedSeq,
          state: "executed",
        },
      });
      expect(r.deletions).toEqual({
        ...nothingElse,
        executed: [w, p],
        slots: [
          { deletion: w, slotId: diary, did: "executed", slotInLog: true, alsoExecuted: [p] },
        ],
      });
      // The numbers the slot used are the floor, as live.
      expect(await rows(store, "SELECT * FROM deleted_slot_ids")).toEqual(floor);
      expect(await slotBlocksHeld(store, diary, upto)).toBe(0);
      expect(await entryOf(w)).toMatchObject({ state: "executed", confirmedSeq: confirmed });
      expect(await entryOf(p)).toMatchObject({ state: "executed" });
      expect((await entryOf(p)).absentAtRestore).toBeUndefined();
      await quietOpen(store);
      await replaysTheSame(store);
    },
    T,
  );

  it.each(["executed", "pending", "intent"] as const)(
    "%s × none, the slot not in the backup at all: its confirmation (upto its own seq, max_ids empty) and its tombstone at once, then the entry executed; it and the listed privacy deletion marked with their due times kept, but where really carried out",
    async (state) => {
      const b = await backup();
      await slotOf("attic", table("boxes"));
      const attic = await slotId("attic");
      await note("attic.boxes", "lamp", "an old lamp in the attic");
      const p = await privacy("an old lamp in the attic");
      const w = await whole("attic");
      if (state === "executed") await carryOutWhole(w);
      if (state === "intent")
        await anchor.putDeletion(TENANT as never, { ...(await entryOf(w)), state });
      const due = { w: (await entryOf(w)).dueAt, p: (await entryOf(p)).dueAt };
      const store = await putBack(b);
      const r = await restore(store);
      const made = await appended(store, b);
      const seq = made[0]?.seq as number;
      expect(made.map((e) => [e.type, e.v, e.trigger])).toEqual([
        ["deletion.confirmed", 2, "restore"],
        ["deletion.executed", 2, "restore_backfill"],
      ]);
      expect(made[0]?.blocks).toMatchObject({
        target: { deletion: w, origin: "restored_executed", due_at: LATER, upto: seq },
        max_ids: { table: null, rule: null },
        // Not in the restored log: the tombstone lists it, the confirmation does not.
        deletions: [],
      });
      expect(made[0]?.blocks.superseded_items).toBeUndefined();
      expect(made[1]?.blocks).toMatchObject({
        target: { deletion: w, reason: "restore_backfill", upto: seq },
        confirmed: { seq, due_at: LATER },
        "deletions/0": { deletion: p, state: "executed" },
      });
      expect(r.deletions).toEqual({
        ...nothingElse,
        executed: [w, p],
        slots: [
          { deletion: w, slotId: attic, did: "executed", slotInLog: false, alsoExecuted: [p] },
        ],
      });
      expect(await entryOf(w)).toMatchObject({
        state: "executed",
        confirmedSeq: seq,
        dueAt: due.w,
      });
      expect(await entryOf(p)).toMatchObject({ state: "executed", dueAt: due.p });
      const mark = state === "executed" ? undefined : r.restoreCount;
      expect((await entryOf(w)).absentAtRestore).toBe(mark);
      expect((await entryOf(p)).absentAtRestore).toBe(mark);
      expect(await rows(store, "SELECT slot_id, max_table FROM deleted_slot_ids")).toEqual([
        { slot_id: attic, max_table: null },
      ]);
      await quietOpen(store);
      await replaysTheSame(store);
    },
    T,
  );

  it(
    "a listed privacy deletion marked absent and not due: carried out with its slot, never pending again",
    async () => {
      await written();
      const p = await privacy("a long walk by the river");
      const b = await backup();
      const w = await whole("diary");
      await carryOutWhole(w);
      // Marked by hand: carried out with the slot, before its own due time.
      await anchor.putDeletion(TENANT as never, { ...(await entryOf(p)), absentAtRestore: 1 });
      const store = await putBack(b);
      const soon = now();
      expect(Date.parse((await entryOf(p)).dueAt)).toBeGreaterThan(Date.parse(soon));
      const row = (await restoreRowsOf(store, anchor, TENANT as never, soon as never)).find(
        (x) => x.deletion === p,
      );
      expect(row).toMatchObject({ registry: "executed", log: "pending", coveredBy: w });
      const r = await restore(store, anchor, soon);
      expect(r.deletions).toMatchObject({ ...nothingElse, executed: [w, p] });
      expect(await entryOf(p)).toMatchObject({ state: "executed" });
      expect(await entryOf(p)).not.toHaveProperty("absentAtRestore");
      await quietOpen(store);
    },
    T,
  );

  it(
    "cancelled × none, the slot in the backup: no event, the entry marked",
    async () => {
      await written();
      const b = await backup();
      const w = await whole("diary");
      await withdrawWhole(w);
      const store = await putBack(b);
      const r = await restore(store);
      expect(await appended(store, b)).toEqual([]);
      expect(r.deletions).toEqual({
        ...nothingElse,
        marked: [w],
        slots: [{ deletion: w, slotId: await slotId("diary"), did: "marked", slotInLog: true }],
      });
      expect(await entryOf(w)).toMatchObject({ state: "cancelled", absentAtRestore: 1 });
      await quietOpen(store);
    },
    T,
  );

  it(
    "cancelled × none, the slot not in the backup: no event, the entry marked",
    async () => {
      const b = await backup();
      await slotOf("attic", table("boxes"));
      await note("attic.boxes", "lamp");
      const w = await whole("attic");
      await withdrawWhole(w);
      const store = await putBack(b);
      const r = await restore(store);
      expect(await appended(store, b)).toEqual([]);
      expect(r.deletions.slots).toEqual([
        { deletion: w, slotId: await slotId("attic"), did: "marked", slotInLog: false },
      ]);
      expect(await entryOf(w)).toMatchObject({ state: "cancelled", absentAtRestore: 1 });
      await quietOpen(store);
    },
    T,
  );

  it(
    "cancelled × pending: the withdrawal appended (restore_cancel), the slot open again with its items",
    async () => {
      await written();
      const diary = await slotId("diary");
      const items = await openItems(live.store, diary);
      const w = await whole("diary");
      const b = await backup();
      await withdrawWhole(w);
      const store = await putBack(b);
      expect(await openItems(store, diary)).toEqual([]);
      const r = await restore(store);
      const made = await appended(store, b);
      expect(made.map((e) => [e.type, e.actor, e.trigger, e.blocks.target])).toEqual([
        ["deletion.cancelled", "system", "restore", { deletion: w, origin: "restore_cancel" }],
      ]);
      expect(made[0]?.blocks.restored_items).toEqual(items);
      expect(r.deletions).toEqual({
        ...nothingElse,
        cancelled: [w],
        slots: [{ deletion: w, slotId: diary, did: "cancelled", slotInLog: true }],
      });
      expect(await rows(store, "SELECT frozen_by FROM slots WHERE id = $1", [diary])).toEqual([
        { frozen_by: null },
      ]);
      expect(await openItems(store, diary)).toEqual(items);
      await quietOpen(store);
      await replaysTheSame(store);
    },
    T,
  );
});

describe("a whole slot marked absent at restore, on a later restore", () => {
  /** Before any due time here: the privacy deletion's on December 2nd, the slot's on the 8th. */
  const SOON = "2026-12-01T20:00:00.000Z";
  const PAST = "2026-12-09T10:00:00.000Z";
  /** Past the due time of a deletion of the slot confirmed again at SOON. */
  const PAST_AGAIN = "2026-12-10T10:00:00.000Z";
  const texts = async (store: TenantStore) =>
    (
      await rows<{ body: string }>(
        store,
        "SELECT body FROM log_content WHERE path = 'text' AND body IS NOT NULL ORDER BY seq",
      )
    ).map((x) => x.body);
  const frozenBy = async (store: TenantStore, slot: string) =>
    (await rows(store, "SELECT frozen_by FROM slots WHERE id = $1", [slot]))[0]?.frozen_by;
  const due = (store: TenantStore, at: string) =>
    runDueDeletions(store, anchor, { tenant: TENANT as never, now: at as never });

  /**
   * The attic, with one box and one said, a privacy deletion of what was said and the slot's own,
   * both pending; backups before the slot, before its deletion and with it; the first put back.
   */
  async function marked() {
    const before = await backup();
    await slotOf("attic", table("boxes"));
    const attic = await slotId("attic");
    await note("attic.boxes", "lamp", "an old lamp in the attic");
    await note("attic.boxes", "rug", "a rug from the market");
    const p = await privacy("an old lamp in the attic");
    const unconfirmed = await backup();
    const w = await whole("attic");
    const pendingInLog = await backup();
    const was = { w: await entryOf(w), p: await entryOf(p) };
    const absent = await putBack(before);
    const r = await restore(absent, anchor, SOON);
    expect(r.deletions.executed).toEqual([w, p]);
    return { before, attic, p, w, was, unconfirmed, pendingInLog, absent };
  }
  type Marked = Awaited<ReturnType<typeof marked>>;

  /** Both pending as before the first restore; carried out each when due, not before. */
  async function waits(store: TenantStore, m: Marked) {
    for (const k of ["w", "p"] as const) {
      const e = await entryOf(m[k]);
      expect(e).toMatchObject({ state: "pending", dueAt: m.was[k].dueAt });
      expect(e).not.toHaveProperty("absentAtRestore");
    }
    expect(await frozenBy(store, m.attic)).toBe(m.w);
    expect(await texts(store)).toEqual(
      expect.arrayContaining([
        expect.stringContaining("an old lamp"),
        expect.stringContaining("a rug from the market"),
      ]),
    );
    await quietOpen(store);
    await replaysTheSame(store);
    expect((await due(store, SOON)).executed).toEqual([]);
    expect((await due(store, LATER)).executed.map((x) => x.id)).toEqual([m.p]);
    expect((await due(store, PAST)).executed.map((x) => x.id)).toEqual([m.w]);
    expect((await texts(store)).join()).not.toMatch(/lamp|rug/);
    await quietOpen(store);
    await replaysTheSame(store);
  }

  it.each(["pendingInLog", "unconfirmed"] as const)(
    "the slot back before it is due (%s): pending again, frozen, its due time kept, then carried out",
    async (which) => {
      const m = await marked();
      const store = await putBack(m[which]);
      const r = await restore(store, anchor, SOON);
      expect(r.deletions).toMatchObject({
        executed: [],
        confirmed: which === "unconfirmed" ? [m.w] : [],
      });
      const seq = (
        await rows(store, "SELECT confirmed_seq FROM deletions WHERE id = $1", [m.w])
      )[0];
      expect((await entryOf(m.w)).confirmedSeq).toBe(Number(seq?.confirmed_seq));
      await waits(store, m);
    },
    T,
  );

  it.each(["pendingInLog", "unconfirmed"] as const)(
    "the slot back past its due time (%s): carried out at once",
    async (which) => {
      const m = await marked();
      const store = await putBack(m[which]);
      const r = await restore(store, anchor, PAST);
      expect([...r.deletions.executed].sort()).toEqual([m.p, m.w].sort());
      expect((await texts(store)).join()).not.toMatch(/lamp|rug/);
      expect(await entryOf(m.w)).toMatchObject({ state: "executed" });
      expect(await entryOf(m.w)).not.toHaveProperty("absentAtRestore");
      await quietOpen(store);
      await replaysTheSame(store);
    },
    T,
  );

  it.each(["pendingInLog", "unconfirmed"] as const)(
    "cancelled after the slot is back (%s): open again with what it had, never carried out",
    async (which) => {
      const m = await marked();
      const store = await putBack(m[which]);
      await restore(store, anchor, SOON);
      await cancelSlotDeletion(store, anchor, { ...ctx(), now: SOON }, { deletion: m.w });
      expect(await frozenBy(store, m.attic)).toBeNull();
      expect(await entryOf(m.w)).toMatchObject({ state: "cancelled" });
      expect((await due(store, PAST)).executed.map((x) => x.id)).toEqual([m.p]);
      expect((await texts(store)).join()).toContain("a rug from the market");
      await quietOpen(store);
      await replaysTheSame(store);
    },
    T,
  );

  it(
    "while the slot is absent its deletion cannot be cancelled: there is nothing to bring back",
    async () => {
      const m = await marked();
      const before = await entryOf(m.w);
      await expect(
        cancelSlotDeletion(m.absent, anchor, { ...ctx(), now: SOON }, { deletion: m.w }),
      ).rejects.toThrow();
      expect(await entryOf(m.w)).toEqual(before);
    },
    T,
  );

  it.each([SOON, PAST])(
    "withdrawn in the log, the register behind it (restored at %s): the log's withdrawal stands",
    async (at) => {
      const m = await marked();
      await anchor.putDeletion(TENANT as never, m.was.w);
      await anchor.putDeletion(TENANT as never, m.was.p);
      await withdrawWhole(m.w);
      const withdrawal = await backup();
      await anchor.putDeletion(TENANT as never, m.was.w);
      await restore(await putBack(m.before), anchor, SOON);
      expect(await entryOf(m.w)).toMatchObject({ state: "executed" });

      const store = await putBack(withdrawal);
      const r = await restore(store, anchor, at);
      expect(r.deletions.corrected).toContain(m.w);
      expect(await entryOf(m.w)).toMatchObject({ state: "cancelled" });
      expect(await frozenBy(store, m.attic)).toBeNull();
      expect((await texts(store)).join()).toContain("a rug from the market");
      await quietOpen(store);
      await replaysTheSame(store);
    },
    T,
  );

  it.each(["pendingInLog", "unconfirmed"] as const)(
    "three restores, absent twice, then the slot back (%s): pending again",
    async (which) => {
      const m = await marked();
      const again = await restore(await putBack(m.before), anchor, SOON);
      expect(await entryOf(m.w)).toMatchObject({
        state: "executed",
        absentAtRestore: again.restoreCount,
        dueAt: m.was.w.dueAt,
      });
      const store = await putBack(m[which]);
      await restore(store, anchor, SOON);
      await waits(store, m);
    },
    T,
  );

  it.each(["pendingInLog", "unconfirmed"] as const)(
    "three restores, the second a backup taken after the first, its tombstone in the log, then the slot back (%s): pending again",
    async (which) => {
      const m = await marked();
      const upto = await backup(m.absent);
      const between = await putBack(upto);
      const r = await restore(between, anchor, SOON);
      expect(r.deletions).toMatchObject(nothingElse);
      expect((await entryOf(m.w)).absentAtRestore).toBeDefined();
      expect((await entryOf(m.p)).absentAtRestore).toBeDefined();
      await quietOpen(between);
      const store = await putBack(m[which]);
      await restore(store, anchor, SOON);
      await waits(store, m);
    },
    T,
  );

  /**
   * The slot back and pending, then its deletion and the privacy deletion it lists both withdrawn;
   * `absentUpto`, a backup taken while the slot was absent, its tombstone made up in it.
   */
  async function withdrawnAfterBack() {
    const m = await marked();
    const absentUpto = await backup(m.absent);
    const store = await putBack(m.pendingInLog);
    await restore(store, anchor, SOON);
    const at = { ...ctx(), now: SOON as never };
    await cancelSlotDeletion(store, anchor, at, { deletion: m.w });
    await cancelDeletion(store, anchor, at, { id: m.p, request: { content: `cancel ${m.p}` } });
    return { ...m, absentUpto, back: store };
  }

  it.each([SOON, PAST])(
    "back, withdrawn, then the backup taken while it was absent (restored at %s): taken, both stay withdrawn; then the slot back again",
    async (at) => {
      const m = await withdrawnAfterBack();
      const withdrawal = await backup(m.back);
      const absent = await putBack(m.absentUpto);
      const r = await restore(absent, anchor, at);
      expect(r.deletions).toMatchObject({ ...nothingElse, marked: expect.any(Array) });
      expect([...r.deletions.marked].sort()).toEqual([m.p, m.w].sort());
      expect(r.deletions.slots).toEqual([
        { deletion: m.w, slotId: m.attic, did: "marked", slotInLog: false },
      ]);
      expect(await appended(absent, m.absentUpto)).toEqual([]);
      for (const id of [m.w, m.p])
        expect(await entryOf(id)).toMatchObject({
          state: "cancelled",
          absentAtRestore: r.restoreCount,
        });
      await quietOpen(absent);
      await replaysTheSame(absent);
      for (const b of [m.pendingInLog, withdrawal]) {
        const store = await putBack(b);
        await restore(store, anchor, at);
        for (const id of [m.w, m.p]) {
          expect(await entryOf(id)).toMatchObject({ state: "cancelled" });
          expect(await entryOf(id)).not.toHaveProperty("absentAtRestore");
        }
        expect(await frozenBy(store, m.attic)).toBeNull();
        expect((await texts(store)).join()).toMatch(/lamp.*rug/s);
        await quietOpen(store);
        await replaysTheSame(store);
      }
    },
    T,
  );

  it.each([false, true])(
    "back, withdrawn, deleted whole again (carried out: %s), then the backup taken while it was absent, then the slot back",
    async (carriedOut) => {
      const m = await withdrawnAfterBack();
      const at = { ...ctx(), now: SOON as never };
      const { binding } = await previewSlotDeletion(m.back, at, { slot_id: m.attic });
      const w2 = (
        await confirmSlotDeletion(m.back, anchor, at, { binding, handle: "dc_attic_again" })
      ).deletion.id;
      if (carriedOut)
        await executeSlotDeletion(m.back, anchor, {
          tenant: TENANT as never,
          id: w2,
          now: PAST_AGAIN as never,
        });
      const when = carriedOut ? PAST_AGAIN : SOON;
      const absent = await putBack(m.absentUpto);
      const r = await restore(absent, anchor, when);
      expect(r.deletions.slots).toEqual(
        expect.arrayContaining([expect.objectContaining({ deletion: w2, slotInLog: false })]),
      );
      expect(await entryOf(w2)).toMatchObject({ state: "executed" });
      // Nothing appended: the log has a tombstone of the slot already.
      expect(await appended(absent, m.absentUpto)).toEqual([]);
      expect((await entryOf(w2)).absentAtRestore).toBe(r.restoreCount);
      for (const id of [m.w, m.p]) expect(await entryOf(id)).toMatchObject({ state: "cancelled" });
      expect(await rows(absent, "SELECT id FROM slots WHERE id = $1", [m.attic])).toEqual([]);
      await quietOpen(absent);
      await replaysTheSame(absent);

      const store = await putBack(m.pendingInLog);
      await restore(store, anchor, when);
      if (carriedOut) expect((await texts(store)).join()).not.toMatch(/lamp|rug/);
      else {
        expect(await frozenBy(store, m.attic)).toBe(w2);
        expect(await entryOf(w2)).toMatchObject({ state: "pending" });
        expect((await texts(store)).join()).toMatch(/lamp.*rug/s);
      }
      await quietOpen(store);
      await replaysTheSame(store);
    },
    T,
  );

  it(
    "pending in the register, really carried out in the log: executed with no mark",
    async () => {
      await slotOf("attic", table("boxes"));
      await note("attic.boxes", "lamp", "an old lamp in the attic");
      const p = await privacy("an old lamp in the attic");
      const w = await whole("attic");
      const was = { w: await entryOf(w), p: await entryOf(p) };
      await carryOutWhole(w);
      const b = await backup();
      await anchor.putDeletion(TENANT as never, was.w);
      await anchor.putDeletion(TENANT as never, was.p);
      const store = await putBack(b);
      const r = await restore(store, anchor, SOON);
      expect([...r.deletions.corrected].sort()).toEqual([p, w].sort());
      for (const id of [w, p]) {
        expect(await entryOf(id)).toMatchObject({ state: "executed" });
        expect(await entryOf(id)).not.toHaveProperty("absentAtRestore");
      }
      await quietOpen(store);
    },
    T,
  );

  it(
    "absent again past its due time, stopped at the register's write before the commit: the mark is there after the run that takes it up",
    async () => {
      const m = await marked();
      const store = await putBack(m.before);
      const stops = new Proxy(anchor, {
        get(target, key) {
          const v = Reflect.get(target, key) as unknown;
          if (key === "putDeletion")
            return async (...x: Parameters<AnchorStore["putDeletion"]>) => {
              await target.putDeletion(...x);
              throw new Error("stopped before the commit");
            };
          return typeof v === "function" ? (v as (...y: unknown[]) => unknown).bind(target) : v;
        },
      });
      await expect(restore(store, stops, PAST)).rejects.toThrow("before the commit");
      const r = await restore(store, anchor, PAST);
      expect(r.resumed).toBe(true);
      expect(await entryOf(m.w)).toMatchObject({
        state: "executed",
        absentAtRestore: r.restoreCount,
      });
      await quietOpen(store);
    },
    T,
  );

  it(
    "really carried out, then absent, then the slot back: carried out at once, as before",
    async () => {
      const before = await backup();
      await slotOf("attic", table("boxes"));
      await note("attic.boxes", "lamp", "an old lamp in the attic");
      const b = await backup();
      const w = await whole("attic");
      await carryOutWhole(w);
      await restore(await putBack(before), anchor, SOON);
      expect(await entryOf(w)).not.toHaveProperty("absentAtRestore");
      const store = await putBack(b);
      const r = await restore(store, anchor, SOON);
      expect(r.deletions.executed).toEqual([w]);
      expect((await texts(store)).join()).not.toContain("lamp");
      await quietOpen(store);
      await replaysTheSame(store);
    },
    T,
  );

  it(
    "a privacy deletion of the slot carried out before it: carried out again at once, the slot pending",
    async () => {
      const before = await backup();
      await slotOf("attic", table("boxes"));
      const attic = await slotId("attic");
      await note("attic.boxes", "lamp", "an old lamp in the attic");
      await note("attic.boxes", "rug", "a rug from the market");
      const b = await backup();
      const p = await privacy("an old lamp in the attic");
      await carryOut(p);
      const w = await whole("attic");
      await restore(await putBack(before), anchor, SOON);
      expect(await entryOf(p)).not.toHaveProperty("absentAtRestore");
      const store = await putBack(b);
      const r = await restore(store, anchor, SOON);
      expect(r.deletions).toMatchObject({ executed: [p], confirmed: [w] });
      expect((await texts(store)).join()).toContain("rug");
      expect((await texts(store)).join()).not.toContain("lamp");
      expect(await frozenBy(store, attic)).toBe(w);
      await quietOpen(store);
      await replaysTheSame(store);
    },
    T,
  );
});

describe("the order of the backfill in a slot", () => {
  /** The privacy deletions of the diary, one pending and one carried out, then its whole-slot deletion. */
  const history = async () => {
    await note("diary.notes", "walk", "a long walk by the river");
    await note("diary.notes", "swim", "a swim in the cold lake");
    await note("diary.notes", "tea", "tea at the station");
    const b = await backup();
    const p1 = await privacy("a long walk by the river");
    const p2 = await privacy("a swim in the cold lake");
    await carryOut(p2);
    const w = await whole("diary");
    return { b, p1, p2, w };
  };
  /** Each deletion's events in the order appended, by name. */
  const order = (made: Awaited<ReturnType<typeof appended>>, names: Record<string, string>) =>
    made
      .filter((e) => String(e.type).startsWith("deletion."))
      .map((e) => `${e.type} ${names[e.blocks.target.deletion]}`);

  it.each([false, true])(
    "the slot's privacy deletions made up first, the whole slot's confirmation last, its upto past theirs (its entry first in the registry: %s)",
    async (wholeFirst) => {
      const { b, p1, p2, w } = await history();
      if (wholeFirst) {
        for (const id of [p1, p2]) {
          const e = await entryOf(id);
          await anchor.removeDeletion(TENANT as never, e.deletion);
          await anchor.putDeletion(TENANT as never, e);
        }
        expect((await anchor.read(TENANT as never)).deletions.map((e) => e.deletion)).toEqual([
          w,
          p1,
          p2,
        ]);
      }
      const store = await putBack(b);
      const r = await restore(store);
      const made = await appended(store, b);
      expect(order(made, { [p1]: "p1", [p2]: "p2", [w]: "w" })).toEqual([
        "deletion.confirmed p1",
        "deletion.confirmed p2",
        "deletion.executed p2",
        "deletion.confirmed w",
      ]);
      const confirmation = made.find(
        (e) => e.type === "deletion.confirmed" && e.blocks.target.deletion === w,
      );
      expect(confirmation?.blocks.target.upto).toBe(made.at(-1)?.seq);
      expect(confirmation?.blocks.deletions).toEqual([
        { deletion: p1, kind: "privacy" },
        { deletion: p2, kind: "privacy" },
      ]);
      // In the order made.
      expect(r.deletions.confirmed).toEqual([p1, w]);
      await quietOpen(store);
      await replaysTheSame(store);
    },
    T,
  );

  it.each([false, true])(
    "an earlier whole-slot deletion withdrawn after the backup: its withdrawal before the later one's confirmation (the later one's entry first in the registry: %s)",
    async (laterFirst) => {
      await note("diary.notes", "tea", "tea at the station");
      const w1 = await whole("diary");
      const b = await backup();
      await withdrawWhole(w1);
      await note("diary.notes", "walk", "a walk after it was withdrawn");
      const w2 = await whole("diary");
      expect((await entryOf(w2)).deletions).toEqual([{ deletion: w1, kind: "slot" }]);
      if (laterFirst) {
        const e = await entryOf(w1);
        await anchor.removeDeletion(TENANT as never, w1 as never);
        await anchor.putDeletion(TENANT as never, e);
      }
      const store = await putBack(b);
      // The rows' own order is right: the first try, the registry's order (the search off),
      // takes it.
      restoreOrderSearchForTests(false);
      const r = await restore(store).finally(() => restoreOrderSearchForTests(true));
      const made = await appended(store, b);
      expect(order(made, { [w1]: "w1", [w2]: "w2" })).toEqual([
        "deletion.cancelled w1",
        "deletion.confirmed w2",
      ]);
      expect(r.deletions).toMatchObject({ cancelled: [w1], confirmed: [w2] });
      await quietOpen(store);
      await replaysTheSame(store);
    },
    T,
  );

  it(
    "the slot not in the backup, an earlier whole-slot deletion withdrawn before a later one: the later one's tombstone lists it cancelled, its entry not marked (seed 4057)",
    async () => {
      const b = await backup();
      await slotOf("attic", table("boxes"));
      const w1 = await whole("attic");
      await withdrawWhole(w1);
      await note("attic.boxes", "lamp");
      const w2 = await whole("attic");
      const store = await putBack(b);
      const r = await restore(store);
      const made = await appended(store, b);
      expect(made.map((e) => [e.type, e.blocks.target.deletion])).toEqual([
        ["deletion.confirmed", w2],
        ["deletion.executed", w2],
      ]);
      expect(made[1]?.blocks["deletions/0"]).toMatchObject({
        deletion: w1,
        kind: "slot",
        state: "cancelled",
      });
      expect(r.deletions).toMatchObject({ executed: [w2], marked: [] });
      expect(await entryOf(w1)).toMatchObject({ state: "cancelled" });
      expect((await entryOf(w1)).absentAtRestore).toBeUndefined();
      expect(await rows(store, "SELECT state FROM deletions WHERE id = $1", [w1])).toEqual([
        { state: "cancelled" },
      ]);
      await quietOpen(store);
      await replaysTheSame(store);
    },
    T,
  );

  it(
    "a privacy deletion to make up in a slot whose whole-slot confirmation the restored log has and keeps: refused before anything is written (registry_log_impossible, block_past_upto)",
    async () => {
      await note("diary.notes", "walk", "a long walk by the river");
      const source = Number(
        (
          await rows<{ seq: unknown }>(live.store, "SELECT seq FROM sources WHERE source_id = $1", [
            await sourceId("a long walk by the river"),
          ])
        )[0]?.seq,
      );
      const w = await whole("diary");
      const b = await backup();
      // A register no timeline leaves: a privacy deletion of the frozen slot's source, unknown to
      // the log, confirmed after the whole slot's.
      const ghost = `pi_${"G".repeat(16)}`;
      await anchor.putDeletion(TENANT as never, {
        deletion: ghost as never,
        kind: "privacy",
        state: "intent",
        dueAt: "2026-12-05T00:00:00.000Z" as never,
        confirmedSeq: (b + 1) as never,
        sources: [source as never],
        positions: [],
      });
      const store = await putBack(b);
      const before = await anchor.read(TENANT as never);
      const e = await restore(store).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(RestoreError);
      expect(e).toMatchObject({
        code: "registry_log_impossible",
        kind: "block_past_upto",
        deletions: [ghost],
        beforeWriting: true,
      });
      expect(await anchor.read(TENANT as never)).toEqual(before);
      expect(await appended(store, b)).toEqual([]);
      expect(w).toBeDefined();
      await refusedOnceBegun(store, { code: "registry_log_impossible", kind: "block_past_upto" });
    },
    T,
  );
});

/** A row of the diary with two sources: written, then corrected. */
async function rowSaidTwice() {
  await note("diary.notes", "walk", "a long walk by the river");
  const [row] = await rows<{ row_id: string }>(live.store, "SELECT row_id FROM row_origins");
  await write(live.store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: "it was a run along the canal" }],
    ops: [{ intent: "correct", table: "diary.notes", row: row?.row_id, set: { what: "run" } }],
  } as never);
}

/** A history restored below, stopped at each write too: its backup's end, and its deletions. */
async function twoOfOneRowBesideWholeSlots() {
  await rowSaidTwice();
  await note("home.lunches", "soup", "soup at noon");
  const b = await backup();
  const d1 = await privacy("it was a run along the canal");
  const d2 = await privacy("a long walk by the river");
  await carryOut(d1);
  await carryOut(d2);
  const home = await whole("home");
  await carryOutWhole(home);
  return { b, d1, d2, home, diary: await whole("diary") };
}

describe("privacy deletions carried out, made up in two steps, beside whole slots' deletions", () => {
  it(
    "two of one row carried out, their slot confirmed whole after them, another slot carried out whole: both confirmations before both tombstones, the slot's confirmation last, the other slot's two events together",
    async () => {
      const { b, d1, d2, home, diary } = await twoOfOneRowBesideWholeSlots();
      const store = await putBack(b);
      const r = await restore(store);
      expect(r.deletions.executed.toSorted()).toEqual([d1, d2, home].toSorted());
      const made = (await appended(store, b))
        .filter((e) => String(e.type).startsWith("deletion."))
        .map((e) => [e.type, e.blocks.target.deletion]);
      expect(made.filter(([, id]) => id !== home)).toEqual([
        ["deletion.confirmed", d1],
        ["deletion.confirmed", d2],
        ["deletion.executed", d1],
        ["deletion.executed", d2],
        ["deletion.confirmed", diary],
      ]);
      const at = made.findIndex(([, id]) => id === home);
      expect(made.slice(at, at + 2)).toEqual([
        ["deletion.confirmed", home],
        ["deletion.executed", home],
      ]);
      expect((await entryOf(diary)).state).toBe("pending");
      await quietOpen(store);
      await replaysTheSame(store);
    },
    T,
  );
});

describe("a whole slot's withdrawal before the privacy deletions of its slot", () => {
  it.each([true, false])(
    "9 privacy deletions it listed, withdrawn after it, the backup in its grace period (the search on: %s): its withdrawal first, then theirs",
    async (search) => {
      const said = Array.from({ length: 9 }, (_, i) => `a note number ${i + 1} of the diary`);
      for (const [i, text] of said.entries()) await note("diary.notes", `n${i}`, text);
      const ps: string[] = [];
      for (const text of said) ps.push(await privacy(text));
      const w = await whole("diary");
      expect((await entryOf(w)).deletions?.map((d) => d.deletion)).toEqual(ps);
      const b = await backup();
      await withdrawWhole(w);
      for (const p of ps) await cancelPrivacy(p);
      const store = await putBack(b);
      restoreOrderSearchForTests(search);
      const r = await restore(store).finally(() => restoreOrderSearchForTests(true));
      const made = await appended(store, b);
      expect(made.map((e) => [e.type, e.trigger, e.blocks.target.deletion])).toEqual(
        [w, ...ps].map((id) => ["deletion.cancelled", "restore", id]),
      );
      expect(r.deletions.cancelled).toEqual([w, ...ps]);
      await quietOpen(store);
      await replaysTheSame(store);
    },
    T,
  );

  it(
    "a privacy deletion confirmed after it was withdrawn, before it in the registry (as reconciliation's sort by ID can give): its withdrawal first, then that confirmation",
    async () => {
      await note("diary.notes", "walk", "a long walk by the river");
      const w = await whole("diary");
      const b = await backup();
      await withdrawWhole(w);
      const p = await privacy("a long walk by the river");
      expect((await entryOf(w)).deletions).toEqual([]);
      const e = await entryOf(w);
      await anchor.removeDeletion(TENANT as never, w as never);
      await anchor.putDeletion(TENANT as never, e);
      expect((await anchor.read(TENANT as never)).deletions.map((x) => x.deletion)).toEqual([p, w]);
      const store = await putBack(b);
      const r = await restore(store);
      const made = await appended(store, b);
      expect(
        made
          .filter((x) => String(x.type).startsWith("deletion."))
          .map((x) => [x.type, x.blocks.target.deletion]),
      ).toEqual([
        ["deletion.cancelled", w],
        ["deletion.confirmed", p],
      ]);
      expect(r.deletions).toMatchObject({ cancelled: [w], confirmed: [p] });
      await quietOpen(store);
      await replaysTheSame(store);
    },
    T,
  );
});

describe("the group of a whole slot's withdrawal (the order search)", () => {
  it(
    "Q1 listed by W1; after the backup W1 and Q1 withdrawn, Q2 confirmed on Q1's source, P on another; Q2 before Q1 in the registry: P waits for W1's withdrawal in its group, restored",
    async () => {
      await note("diary.notes", "walk", "a long walk by the river");
      await note("diary.notes", "swim", "a swim in the cold lake");
      const q1 = await privacy("a long walk by the river");
      const w1 = await whole("diary");
      expect((await entryOf(w1)).deletions).toEqual([{ deletion: q1, kind: "privacy" }]);
      const b = await backup();
      await withdrawWhole(w1);
      await cancelPrivacy(q1);
      const q2 = await privacy("a long walk by the river");
      const p = await privacy("a swim in the cold lake");
      const e = await entryOf(q1);
      await anchor.removeDeletion(TENANT as never, q1 as never);
      await anchor.putDeletion(TENANT as never, e);
      expect((await anchor.read(TENANT as never)).deletions.map((x) => x.deletion)).toEqual([
        w1,
        q2,
        p,
        q1,
      ]);
      const store = await putBack(b);
      const r = await restore(store);
      const made = await appended(store, b);
      const names: Record<string, string> = { [w1]: "w1", [q1]: "q1", [q2]: "q2", [p]: "p" };
      expect(
        made
          .filter((x) => String(x.type).startsWith("deletion."))
          .map((x) => `${x.type} ${names[x.blocks.target.deletion]}`),
      ).toEqual([
        "deletion.cancelled w1",
        "deletion.cancelled q1",
        "deletion.confirmed q2",
        "deletion.confirmed p",
      ]);
      expect(r.deletions).toMatchObject({ cancelled: [w1, q1] });
      await quietOpen(store);
      await replaysTheSame(store);
    },
    T,
  );
});

describe("a replayed receipt of a confirmation the restore made up: immediate by what it records", () => {
  /** The store with its bounded statements failing as a lock held past the wait does (55P03). */
  const heldDrop = (store: TenantStore): TenantStore =>
    new Proxy(store, {
      get(target, k) {
        if (k === "write")
          return <R>(fn: (tx: never) => Promise<R>) =>
            target.write((tx) =>
              fn(
                new Proxy(tx, {
                  get(t, m) {
                    if (m === "execBounded")
                      return async (statements: readonly string[]) => {
                        // The lock on the slot's row, before the drop, is had.
                        if (!statements.some((x) => x.startsWith("DROP TABLE"))) {
                          for (const sql of statements) await t.exec(sql);
                          return;
                        }
                        throw Object.assign(new Error("canceling statement due to lock timeout"), {
                          sqlState: "55P03",
                        });
                      };
                    const v = Reflect.get(t, m);
                    return typeof v === "function" ? v.bind(t) : v;
                  },
                }) as never,
              ),
            );
        const v = Reflect.get(target, k);
        return typeof v === "function" ? v.bind(target) : v;
      },
    }) as TenantStore;
  /** The diary previewed, then confirmed by `confirm`: its binding and ID. */
  const confirmedBy = async (immediate: boolean, store: TenantStore = live.store) => {
    const { binding } = await previewSlotDeletion(live.store, ctx(), {
      slot_id: await slotId("diary"),
    });
    const r = await confirmSlotDeletion(store, anchor, ctx(), {
      binding,
      handle: "dc_diary",
      ...(immediate ? { immediate: true } : {}),
    });
    return { binding, id: r.deletion.id, first: r as Any };
  };
  const replayed = async (store: TenantStore, binding: Any): Promise<Any> =>
    confirmSlotDeletion(store, anchor, ctx(), { binding, handle: "dc_diary" });

  it(
    "immediate, its execution deferred, made up as restored_pending already due: no cancel_with, its execution given",
    async () => {
      await note("diary.notes", "tea", "tea at the station");
      const b = await backup();
      const { binding, first } = await confirmedBy(true, heldDrop(live.store));
      expect(first.execution).toBe("deferred");
      const store = await putBack(b);
      await restore(store);
      const [made] = await appended(store, b);
      expect(made?.blocks.target.origin).toBe("restored_pending");
      const r = await replayed(store, binding);
      expect(r.replayed).toBe(true);
      expect(r.deletion.cancel_with).toBeUndefined();
      expect(r.execution).toBe("deferred");
    },
    T,
  );

  it(
    "carried out, made up as restored_executed: no cancel_with, executed",
    async () => {
      await note("diary.notes", "tea", "tea at the station");
      const b = await backup();
      const { binding, id } = await confirmedBy(false);
      await carryOutWhole(id);
      const store = await putBack(b);
      await restore(store);
      const r = await replayed(store, binding);
      expect(r.deletion.cancel_with).toBeUndefined();
      expect(r.execution).toBe("executed");
      expect(r.slot.name).toBeUndefined();
    },
    T,
  );

  it(
    "intent, made up as restored_unconfirmed with a new grace period: cancel_with kept, no execution",
    async () => {
      await note("diary.notes", "tea", "tea at the station");
      const b = await backup();
      const { binding, id } = await confirmedBy(false);
      await anchor.putDeletion(TENANT as never, { ...(await entryOf(id)), state: "intent" });
      const store = await putBack(b);
      await restore(store);
      const r = await replayed(store, binding);
      expect(r.deletion.cancel_with).toEqual({ op: "slots.cancel_deletion", deletion: id });
      expect(r.execution).toBeUndefined();
    },
    T,
  );
});

describe("the check that nothing executed holds content (03-deletion, after re-applying deletions)", () => {
  it(
    "a whole slot executed in both, a data block of its slot up to its upto holding content in the restored log: refused before anything is written",
    async () => {
      await note("diary.notes", "walk", "a long walk by the river");
      const diary = await slotId("diary");
      const w = await whole("diary");
      await carryOutWhole(w);
      const b = await backup();
      const store = await putBack(b);
      const { upto } = (await liveEvent("deletion.confirmed", w)).blocks.target;
      // A block the tombstone cleared, back in the database put back (a bad backup).
      const [block] = await rows<{ seq: unknown; path: string }>(
        store,
        `SELECT c.seq, c.path FROM log_content c JOIN log_events e ON e.seq = c.seq
         WHERE e.slot = $1 AND e.seq <= $2 AND e.type = 'source.recorded' AND c.path = 'text'`,
        [diary, upto],
      );
      await store.write((tx) =>
        tx.query(
          "UPDATE log_content SET body = $3, checksum_text = 'x', removed_by = NULL WHERE seq = $1 AND path = $2",
          [Number(block?.seq), block?.path as string, JSON.stringify("a long walk by the river")],
        ),
      );
      const before = await anchor.read(TENANT as never);
      const e = await restore(store).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(RestoreError);
      expect(e).toMatchObject({
        code: "positions_not_cleared",
        deletions: [w],
        beforeWriting: true,
      });
      expect(await anchor.read(TENANT as never)).toEqual(before);
      await refusedOnceBegun(store, { code: "positions_not_cleared", deletions: [w] });
    },
    T,
  );
});

describe("re-entry: stopped after each write, taken up again, the result of a run not stopped", () => {
  const path = () => join(dir, "anchor.json");
  const keep = () => (existsSync(path()) ? readFileSync(path()) : undefined);
  const setBack = (kept: Buffer | undefined) => {
    if (kept !== undefined) writeFileSync(path(), kept);
    else rmSync(path(), { force: true });
    anchor = openFileAnchorStore(path());
  };
  /** What a run left: the events it appended, the register, the slots and deletions of the store. */
  /** The register, a place in an event of `store`'s log by its `seq` alone: IDs a run gives differ. */
  const registerIn = async (store: TenantStore) => {
    const a = await anchor.read(TENANT as never);
    const hashes = await rows(store, "SELECT encode(header_hash, 'hex') AS hash FROM log_events");
    const here = new Set(hashes.map((x) => x.hash));
    return {
      ...a,
      deletions: a.deletions.map((e) => ({
        ...e,
        ...(e.places === undefined
          ? {}
          : { places: e.places.map((x) => (here.has(x.hash) ? { ...x, hash: "here" } : x)) }),
      })),
    };
  };
  const outcome = async (store: TenantStore, b: number) => ({
    events: (await appended(store, b)).map((e) => ({
      ...e,
      blocks: undefined,
      deletion: e.blocks.target?.deletion,
    })),
    anchor: await registerIn(store),
    slots: await rows(store, "SELECT id, frozen_by FROM slots ORDER BY id"),
    deletions: await rows(store, "SELECT id, state FROM deletions ORDER BY id"),
  });
  /** The restore stopped after the `k`-th write (to the store or the register) once it began. */
  const stopped = async (b: number, k: number) => {
    const store = await putBack(b);
    let begun = false;
    let writes = 0;
    const STOP = "stopped after a write";
    const tick = () => {
      if (begun && ++writes === k) throw new Error(STOP);
    };
    const a = new Proxy(anchor, {
      get(target, key) {
        const v = Reflect.get(target, key) as unknown;
        if (key === "beginRestore")
          return async (...x: Parameters<AnchorStore["beginRestore"]>) => {
            const r = await target.beginRestore(...x);
            begun = true;
            return r;
          };
        if (key === "putDeletion")
          return async (...x: Parameters<AnchorStore["putDeletion"]>) => {
            await target.putDeletion(...x);
            tick();
          };
        return typeof v === "function" ? (v as (...y: unknown[]) => unknown).bind(target) : v;
      },
    });
    const s = new Proxy(store, {
      get(target, key) {
        const v = Reflect.get(target, key) as unknown;
        if (key === "write")
          return async (...x: Parameters<TenantStore["write"]>) => {
            const r = await target.write(...x);
            tick();
            return r;
          };
        return typeof v === "function" ? (v as (...y: unknown[]) => unknown).bind(target) : v;
      },
    });
    let stop = false;
    try {
      await restore(s, a);
    } catch (e) {
      if (!(e instanceof Error && e.message === STOP)) throw e;
      stop = true;
    }
    if (stop) {
      expect((await anchor.read(TENANT as never)).restoreInProgress).toBeDefined();
      expect((await restore(store)).resumed).toBe(true);
    }
    return { stop, store };
  };

  /** Marked by a restore to before the slot; the backup with the slot, `confirmed` in it or not. */
  const markedThenBack = async (confirmed: boolean) => {
    const before = await backup();
    await slotOf("attic", table("boxes"));
    await note("attic.boxes", "lamp", "an old lamp");
    await note("attic.boxes", "rug", "a rug from the market");
    const p = await privacy("an old lamp");
    const without = await backup();
    const w = await whole("attic");
    const b = confirmed ? await backup() : without;
    await restore(await putBack(before));
    // The restore runs past the privacy deletion's due time and before the slot's.
    expect(await entryOf(w)).toMatchObject({ state: "executed", absentAtRestore: 1 });
    expect(await entryOf(p)).toMatchObject({ state: "executed", absentAtRestore: 1 });
    return b;
  };

  const histories = {
    "the slot's privacy deletions, then its confirmation": async () => {
      await note("diary.notes", "walk", "a long walk by the river");
      await note("diary.notes", "swim", "a swim in the cold lake");
      const b = await backup();
      await privacy("a long walk by the river");
      await carryOut(await privacy("a swim in the cold lake"));
      await anchor.putDeletion(TENANT as never, {
        ...(await entryOf(await whole("diary"))),
        state: "intent",
      });
      return b;
    },
    "an erasure with the privacy deletion it lists": async () => {
      await note("diary.notes", "walk", "a long walk by the river");
      await note("diary.notes", "tea", "tea");
      await note("diary.notes", "tea", "tea again");
      const b = await backup();
      await privacy("a long walk by the river");
      await carryOutWhole(await whole("diary"));
      return b;
    },
    "a slot not in the backup, pending": async () => {
      const b = await backup();
      await slotOf("attic", table("boxes"));
      await note("attic.boxes", "lamp", "an old lamp");
      await privacy("an old lamp");
      await whole("attic");
      return b;
    },
    "a slot marked absent by an earlier restore, back with its confirmation": async () =>
      markedThenBack(true),
    "a slot marked absent by an earlier restore, back without its confirmation": async () =>
      markedThenBack(false),
    "withdrawn since, on a log that has them carried out without the slot, another deletion of the slot after":
      async () => {
        const before = await backup();
        await slotOf("attic", table("boxes"));
        await note("attic.boxes", "lamp", "an old lamp");
        const slot = await slotId("attic");
        const p = await privacy("an old lamp");
        const w = await whole("attic");
        const pending = await backup();
        const at = "2026-12-01T20:00:00.000Z";
        const absent = await putBack(before);
        await restore(absent, anchor, at);
        const b = await backup(absent);
        const back = await putBack(pending);
        await restore(back, anchor, at);
        const c = { ...ctx(), now: at as never };
        await cancelSlotDeletion(back, anchor, c, { deletion: w });
        await cancelDeletion(back, anchor, c, { id: p, request: { content: "cancel" } });
        const { binding } = await previewSlotDeletion(back, c, { slot_id: slot });
        await confirmSlotDeletion(back, anchor, c, { binding, handle: "dc_attic_again" });
        return b;
      },
    "two privacy deletions of one row carried out, their slot confirmed whole, another carried out whole":
      async () => (await twoOfOneRowBesideWholeSlots()).b,
    // Restored as D's confirmation, D's tombstone, E's: stopped between D's two steps, its tombstone
    // still comes before E's, which the registry has first.
    "a privacy deletion E pending in the backup, a later one D of the same row, both carried out, their slot confirmed whole":
      async () => {
        await rowSaidTwice();
        const e = await privacy("it was a run along the canal");
        const b = await backup();
        const d = await privacy("a long walk by the river");
        await carryOut(e);
        await carryOut(d);
        await whole("diary");
        return b;
      },
    "an earlier whole-slot deletion withdrawn, a later one carried out": async () => {
      await note("diary.notes", "tea", "tea");
      const w1 = await whole("diary");
      const b = await backup();
      await withdrawWhole(w1);
      await carryOutWhole(await whole("diary"));
      return b;
    },
  };

  it.each(Object.keys(histories))(
    "%s",
    async (name) => {
      const b = await histories[name as keyof typeof histories]();
      const kept = keep();
      const store = await putBack(b);
      await restore(store);
      const want = await outcome(store, b);
      let stops = 0;
      for (let k = 1; k < 50; k++) {
        setBack(kept);
        const r = await stopped(b, k);
        expect({ k, ...(await outcome(r.store, b)) }).toEqual({ k, ...want });
        if (!r.stop) break;
        stops++;
      }
      expect(stops).toBeGreaterThan(2);
      await quietOpen(put.store);
      await replaysTheSame(put.store);
    },
    T,
  );
});

describe("the order search, left as it was (#1273)", () => {
  it(
    "a whole slot's history restored with the search off and on appends the same events",
    async () => {
      await note("diary.notes", "walk", "a long walk by the river");
      await note("diary.notes", "tea", "tea");
      const w1 = await whole("diary");
      const b = await backup();
      await withdrawWhole(w1);
      await privacy("a long walk by the river");
      await carryOutWhole(await whole("diary"));
      const path = join(dir, "anchor.json");
      const kept = readFileSync(path);
      restoreOrderSearchForTests(false);
      let off: unknown;
      try {
        const store = await putBack(b);
        await restore(store);
        off = (await appended(store, b)).map((e) => ({ ...e, blocks: undefined }));
      } finally {
        restoreOrderSearchForTests(true);
      }
      writeFileSync(path, kept);
      anchor = openFileAnchorStore(path);
      const store = await putBack(b);
      await restore(store);
      expect((await appended(store, b)).map((e) => ({ ...e, blocks: undefined }))).toEqual(off);
    },
    T,
  );
});
