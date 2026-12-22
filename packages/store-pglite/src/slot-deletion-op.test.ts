// A whole slot's deletion previewed and confirmed, the kernel's part (04-contract «deletion_preview»,
// «delete»; 03-deletion «Deleting a whole slot», «The deletion register: restoring a backup does not
// bring deletions back»; 09-event-format «Deleting a whole slot»), on logs the operations make: what
// the preview states, what outdates its handle, the refusals in the contract's order, what the
// confirmation writes to the log and to the register and in which order, what a crash between the
// two leaves, and the log replayed into an empty store after a confirmation. Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  cancelDeletion,
  catalog,
  confirmDeletion,
  confirmSlotDeletion,
  createOpsContext,
  createTenant,
  type DeletionEntry,
  executeDeletion,
  issueConnection,
  pending as pendingItems,
  previewDeletion,
  previewSlotDeletion,
  query,
  readTail,
  reconcileDeletionRegistry,
  reconcileLog,
  repreviewSlotDeletion,
  restoreRowsOf,
  restoreStep,
  revokeConnection,
  type SlotDeletionBinding,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { slotDeletionEntriesForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"2".repeat(26)}`;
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
const now = () => `2026-12-01T09:${String(++minute % 60).padStart(2, "0")}:00.000Z`;
const ctx = (o: { actor?: string; visibility?: Any } = {}) =>
  createOpsContext({
    tenant: TENANT,
    actor: o.actor ?? USER,
    trigger: null,
    task: "tidy",
    visibility: o.visibility ?? { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });

// A whole slot's registry entry is accepted by the anchor stores in tests only (not in this
// version, ../../kernel/src/store/anchor-slot-entries.ts); a case below checks it off.
let accepting = false;
beforeAll(async () => {
  accepting = slotDeletionEntriesForTests(true);
  s = await openReusable("saveslot-slot-deletion-op-");
  scratch = await openReusable("saveslot-slot-deletion-op-scratch-");
}, T);
afterAll(async () => {
  slotDeletionEntriesForTests(accepting);
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-slot-deletion-op-anchor-"));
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

const rows = <R>(sql: string, params: unknown[] = []) =>
  s.store.read(async (tx) => (await tx.query<R>(sql, params as never)).rows);
const slotId = async (name: string) =>
  (await rows<{ id: string }>("SELECT id FROM slots WHERE name = $1", [name]))[0]?.id as string;
const tail = async () => s.store.read(async (tx) => (await readTail(tx))?.seq ?? 0);
const note = (what: string, said?: string): Promise<Any> =>
  write(s.store, ctx(), {
    sv: 1,
    ...(said !== undefined ? { evidence: [{ kind: "user_message", text: said }] } : {}),
    ops: [{ intent: "insert", table: "diary.notes", set: { what } }],
  });
const spend = (amount: string): Promise<Any> =>
  write(s.store, ctx(), {
    sv: 1,
    ops: [{ intent: "insert", table: "ledger.spend", set: { amount } }],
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
const preview = async (slot: string, c = ctx()) =>
  previewSlotDeletion(s.store, c, { slot_id: slot });
const confirm = (
  binding: SlotDeletionBinding,
  o: { c?: ReturnType<typeof ctx>; a?: AnchorStore; immediate?: boolean; handle?: string } = {},
) =>
  confirmSlotDeletion(s.store, o.a ?? anchor, o.c ?? ctx(), {
    binding,
    handle: o.handle ?? "dc_whole",
    ...(o.immediate !== undefined ? { immediate: o.immediate } : {}),
  });
/** The anchor store, every `putDeletion` it is given recorded; `fail` throws after or before it. */
const recording = (fail?: { state: string; after: boolean }) => {
  const puts: DeletionEntry[] = [];
  const a: AnchorStore = {
    read: (t) => anchor.read(t),
    removeDeletion: (t, d) => anchor.removeDeletion(t, d),
    putPrincipal: (t, e) => anchor.putPrincipal(t, e),
    advanceHighWater: (t, q) => anchor.advanceHighWater(t, q),
    beginRestore: (t, r) => anchor.beginRestore(t, r),
    endRestore: (t, r, h) => anchor.endRestore(t, r, h),
    beginImport: (...x) => anchor.beginImport(...x),
    endImport: (...x) => anchor.endImport(...x),
    abortImport: (...x) => anchor.abortImport(...x),
    putDeletion: async (t, entry) => {
      puts.push(entry);
      if (fail?.state === entry.state && !fail.after) throw new Error("the anchor store is down");
      await anchor.putDeletion(t, entry);
      if (fail?.state === entry.state && fail.after) throw new Error("the process went down");
    },
  };
  return { a, puts };
};
const replaysTheSame = async () => {
  await scratch.reset();
  const r = await reconcileLog({ live: s.store, scratch: scratch.store });
  expect(r.mismatches).toEqual([]);
};
const connection = async (slots: string[], scopes = ["saveslot.read", "saveslot.delete"]) => {
  const c = (await issueConnection(s.store, ctx(), {
    name: `agent ${++agents}`,
    scopes,
    slots: [...slots].sort(),
    via: "token",
  } as never)) as Any;
  return ctx({
    actor: c.id,
    visibility: { kind: "scoped", slots: [...slots].sort().map((slot) => ({ slot })) },
  });
};

describe("the preview (04-contract «deletion_preview», kind slot)", () => {
  it(
    "states the slot, its totals, the items it closes, its pending deletions, the connections limited to it",
    async () => {
      const diary = await slotId("diary");
      const ledger = await slotId("ledger");
      await note("tea", "had tea at the station");
      await note("tea", "tea again with a friend");
      await note("walk", "a long walk");
      await spend("12");
      const pending = await privacy("a long walk");
      const draft = await dropMoods();
      const limited = await connection([diary]);
      await connection([diary, ledger]);
      const items = await openItems(diary);
      // The flagged pair of teas and the draft's change, both open.
      expect(items.map((x) => x.type).sort()).toEqual(["flagged", "schema_change"]);
      expect(items.map((x) => x.item)).toContain(draft);
      const c = ctx();
      const { preview: p, binding } = await preview(diary, c);
      expect(p).toEqual({
        kind: "slot",
        slot: { slot_id: diary, name: "diary", sv: 1 },
        // The rows as reads count them: the walk, whose only source is pending deletion, is gone
        // from them already; its source is still held until it is carried out.
        totals: { tables: 2, rows: 2, sources: 3 },
        items_closed: items,
        items_closed_total: 2,
        pending_deletions: [{ deletion: pending, expires_at: expect.any(String) }],
        scoped_connections: [{ id: limited.actor, name: "agent 1" }],
        scoped_connections_total: 1,
        grace_until: new Date(Date.parse(c.now) + 7 * DAY).toISOString(),
        not_deleted: [{ kind: "retained_metadata" }, { kind: "connection_names" }],
      });
      expect(binding).toEqual({
        deletion: expect.stringMatching(/^pi_[0-9A-Z]{16}$/),
        kind: "slot",
        slot: diary,
        hash: expect.stringMatching(/^[0-9a-f]{64}$/),
        seq: Number(
          (
            await rows<{ m: unknown }>("SELECT max(seq) AS m FROM log_events WHERE slot = $1", [
              diary,
            ])
          )[0]?.m,
        ),
        restoreCount: 0,
      });
      // A connection with saveslot.delete over the slot previews too, and gets only the count.
      const { preview: theirs } = await preview(diary, limited);
      expect(theirs).not.toHaveProperty("scoped_connections");
      expect(theirs.scoped_connections_total).toBe(1);
      expect(await anchor.read(TENANT as never)).toMatchObject({
        deletions: [{ deletion: pending, kind: "privacy" }],
      });
    },
    T,
  );

  it(
    "is by slot_id only; a slot not there, out of range, partly in range or frozen is not_found",
    async () => {
      const diary = await slotId("diary");
      const ledger = await slotId("ledger");
      expect(await thrown(() => preview("diary"))).toMatchObject({
        code: "invalid_argument",
        reason: "malformed",
        param: "slot_id",
      });
      expect(
        await thrown(() => previewSlotDeletion(s.store, ctx(), { slot_id: undefined })),
      ).toMatchObject({ code: "invalid_argument", reason: "missing", param: "slot_id" });
      const none = { code: "not_found", reason: "slot" };
      expect(await thrown(() => preview(`sl_${"Z".repeat(16)}`))).toEqual(none);
      const outside = await connection([ledger]);
      expect(await thrown(() => preview(diary, outside))).toEqual(none);
      const tableId = (
        await rows<{ table_id: string }>(
          "SELECT table_id FROM catalog WHERE slot_id = $1 ORDER BY table_id LIMIT 1",
          [diary],
        )
      )[0]?.table_id;
      const partly = ctx({
        visibility: { kind: "scoped", slots: [{ slot: diary, tables: [{ table: tableId }] }] },
      });
      expect(await thrown(() => preview(diary, partly))).toEqual(none);
      await confirm((await preview(diary)).binding);
      expect(await thrown(() => preview(diary))).toEqual(none);
    },
    T,
  );
});

describe("the handle: what outdates it, and the order of the checks", () => {
  it(
    "any new event in the slot outdates it; one in another slot does not",
    async () => {
      const diary = await slotId("diary");
      await note("rain");
      const { binding } = await preview(diary);
      await spend("3");
      // Given again: the same preview, the same handle.
      const again = await repreviewSlotDeletion(s.store, ctx(), { binding });
      expect(again.binding).toEqual(binding);
      await note("sun");
      const e = await thrown(() => confirm(binding));
      expect(e.code).toBe("preview_outdated");
      // Each write records its source, given or not.
      expect(e.preview.totals).toEqual({ tables: 2, rows: 2, sources: 2 });
      expect(e.binding).toMatchObject({ kind: "slot", slot: diary });
      expect(e.binding.deletion).not.toBe(binding.deletion);
      expect(e.binding.seq).toBeGreaterThan(binding.seq);
      expect((await thrown(() => repreviewSlotDeletion(s.store, ctx(), { binding }))).code).toBe(
        "preview_outdated",
      );
      // Nothing written, nothing registered; the new handle confirms.
      expect((await anchor.read(TENANT as never)).deletions).toEqual([]);
      const r = await confirm(e.binding);
      expect(r.deletion.id).toBe(e.binding.deletion);
    },
    T,
  );

  it(
    "a privacy deletion's confirmation, a schema change and a write in the slot outdate it too",
    async () => {
      const diary = await slotId("diary");
      await note("tea", "a cup of tea");
      for (const change of [() => privacy("a cup of tea"), () => dropMoods(), () => note("tea")]) {
        const { binding } = await preview(diary);
        await change();
        expect((await thrown(() => confirm(binding))).code).toBe("preview_outdated");
      }
    },
    T,
  );

  it(
    "a handle on a slot the caller does not see is not one given; expired or restored is handle_expired; a connection is refused after the handle's checks",
    async () => {
      const diary = await slotId("diary");
      const ledger = await slotId("ledger");
      const { binding } = await preview(diary);
      const other = await connection([ledger]);
      expect(await thrown(() => confirm(binding, { c: other }))).toEqual({
        code: "invalid_argument",
        reason: "malformed",
        param: "confirm",
      });
      expect(
        await thrown(() =>
          confirmSlotDeletion(s.store, anchor, ctx(), {
            binding,
            handle: "dc_x",
            expired: true,
          }),
        ),
      ).toEqual({ code: "handle_expired", reason: "expired" });
      expect(await thrown(() => confirm({ ...binding, restoreCount: 1 }))).toEqual({
        code: "handle_expired",
        reason: "restored",
      });
      const agent = await connection([diary]);
      // Outdated first: the handle's checks come before who confirms.
      await note("late");
      expect((await thrown(() => confirm(binding, { c: agent }))).code).toBe("preview_outdated");
      const fresh = (await preview(diary, agent)).binding;
      expect(await thrown(() => confirm(fresh, { c: agent }))).toEqual({
        code: "insufficient_scope",
        required_scope: "user_session",
      });
      expect(await rows("SELECT 1 FROM deletions")).toEqual([]);
      expect((await anchor.read(TENANT as never)).deletions).toEqual([]);
    },
    T,
  );

  it(
    "a migration in progress in the slot refuses it, with immediate too; immediate with a privacy handle is refused",
    async () => {
      const diary = await slotId("diary");
      await note("rain", "it rained all day");
      const { binding } = await preview(diary);
      const before = await tail();
      // A migration running in the slot, as the materialized state has one between its start and
      // its switch (the build is not under test here).
      await s.store.write((tx) =>
        tx.query(
          `INSERT INTO migrations (id, slot_id, draft_id, from_sv, target_sv, state)
           VALUES ('mg_1', $1, 'd_1', 1, 2, 'started')`,
          [diary],
        ),
      );
      expect(await thrown(() => confirm(binding))).toEqual({
        code: "invalid_argument",
        reason: "migration_in_progress",
      });
      expect(await thrown(() => confirm(binding, { immediate: true }))).toEqual({
        code: "invalid_argument",
        reason: "migration_in_progress",
      });
      await s.store.write((tx) => tx.query("UPDATE migrations SET state = 'failed'"));
      expect(await tail()).toBe(before);
      expect((await anchor.read(TENANT as never)).deletions).toEqual([]);
      const p = await previewDeletion(s.store, { sources: [await sourceId("it rained all day")] });
      expect(
        await thrown(() =>
          confirmDeletion(s.store, anchor, ctx(), {
            binding: p.binding,
            handle: "dc_p",
            immediate: true,
          }),
        ),
      ).toEqual({ code: "invalid_argument", reason: "malformed", param: "immediate" });
      // Failed, the migration no longer holds it.
      expect((await confirm(binding)).kind).toBe("slot");
    },
    T,
  );
});

describe("the confirmation (04-contract «delete», kind slot)", () => {
  it(
    "freezes the slot, closes its items with reason deleted, keeps its pending privacy deletions, lists its deletions and registers it intent then pending",
    async () => {
      const diary = await slotId("diary");
      await note("tea", "tea in the morning");
      await note("tea", "tea in the evening");
      await note("walk", "a long walk");
      await note("swim", "a swim in the lake");
      await spend("9");
      const earlier = await privacy("a long walk");
      const pending = await privacy("a swim in the lake");
      const draft = await dropMoods();
      const items = await openItems(diary);
      expect(items).toHaveLength(2);
      const { binding } = await preview(diary);
      const { a, puts } = recording();
      const at = await tail();
      const c = ctx();
      const r = await confirm(binding, { c, a });
      const self = at + 1;
      const upto = self + items.length;
      expect(r).toEqual({
        deletion: {
          id: binding.deletion,
          expires_at: new Date(Date.parse(c.now) + 7 * DAY).toISOString(),
          cancel_with: { op: "slots.cancel_deletion", deletion: binding.deletion },
        },
        seq: self,
        kind: "slot",
        slot: { slot_id: diary, name: "diary" },
        totals: { tables: 2, rows: 2, sources: 4 },
        items_closed: items,
        items_closed_total: 2,
        pending_deletions: [
          { deletion: earlier, expires_at: expect.any(String) },
          { deletion: pending, expires_at: expect.any(String) },
        ],
        scoped_connections: [],
        scoped_connections_total: 0,
        not_deleted: [{ kind: "retained_metadata" }, { kind: "connection_names" }],
        states: [
          expect.objectContaining({ place: "store", state: "logically_deleted", since: c.now }),
          { place: "backups", state: "retained", since: c.now, managed: false },
        ],
        retained_metadata: ["event_headers", "row_existence", "actors_and_intents"],
      });
      // The operation: the confirmation at v = 2, then one item.superseded per item, by ID.
      const events = await rows<{ seq: unknown; type: string; header: string }>(
        "SELECT seq, type, header FROM log_events WHERE seq > $1 ORDER BY seq",
        [at],
      );
      expect(events.map((e) => [Number(e.seq), e.type])).toEqual([
        [self, "deletion.confirmed"],
        ...items.map((_, i) => [self + 1 + i, "item.superseded"]),
      ]);
      expect(JSON.parse(events[0]?.header as string)).toMatchObject({ v: 2, slot: diary });
      const blocks = Object.fromEntries(
        (
          await rows<{ path: string; body: string }>(
            "SELECT path, body FROM log_content WHERE seq = $1",
            [self],
          )
        ).map((x) => [x.path, JSON.parse(x.body)]),
      );
      expect(blocks["target"]).toEqual({
        deletion: binding.deletion,
        kind: "slot",
        due_at: r.deletion.expires_at,
        sources: [],
        origin: "request",
        upto,
      });
      expect(blocks["positions"]).toEqual([]);
      expect(blocks["summary"]).toEqual({ hash: binding.hash });
      expect(blocks["superseded_items"]).toEqual(items.map((x) => x.item));
      // diary's tables are t1 and t2 (ledger's is t3, another slot's), the draft's among them.
      expect(blocks["max_ids"]).toEqual({ table: "t2", rule: null });
      expect(blocks["deletions"]).toEqual([
        { deletion: earlier, kind: "privacy" },
        { deletion: pending, kind: "privacy" },
      ]);
      expect(blocks["task"]).toBe("tidy");
      expect(blocks["request_key"]).toEqual({ key: expect.any(String) });
      for (const i of items.keys()) {
        const t = await rows<{ body: string }>(
          "SELECT body FROM log_content WHERE seq = $1 AND path = 'target'",
          [self + 1 + i],
        );
        expect(JSON.parse(t[0]?.body as string)).toEqual({
          item: items[i]?.item,
          reason: "deleted",
          by_event: self,
        });
      }
      // Applied: frozen, out of the catalog and every read; the items closed, the draft's too.
      expect(await rows("SELECT frozen_by FROM slots WHERE id = $1", [diary])).toEqual([
        { frozen_by: binding.deletion },
      ]);
      expect(await openItems(diary)).toEqual([]);
      expect(
        (await rows<{ state: string }>("SELECT state FROM pending_items WHERE id = $1", [draft]))[0]
          ?.state,
      ).toBe("superseded");
      const list = (await catalog(s.store, ctx(), { level: "list" })) as Any;
      expect(list.slots.map((x: Any) => x.slot)).toEqual(["ledger"]);
      expect(await thrown(() => query(s.store, ctx(), { table: "diary.notes" }))).toMatchObject({
        code: "unknown_table",
      });
      expect(((await query(s.store, ctx(), { table: "ledger.spend" })) as Any).rows.length).toBe(1);
      // The deletions: its own, pending with its slot; the privacy ones as they were.
      expect(
        await rows(
          "SELECT id, kind, state, slot_id, closed_by FROM deletions ORDER BY confirmed_seq",
        ),
      ).toEqual([
        { id: earlier, kind: "privacy", state: "pending", slot_id: null, closed_by: null },
        { id: pending, kind: "privacy", state: "pending", slot_id: null, closed_by: null },
        { id: binding.deletion, kind: "slot", state: "pending", slot_id: diary, closed_by: null },
      ]);
      // The register: intent before the tenant's transaction, pending after it, its slot and list.
      const entry = {
        deletion: binding.deletion,
        kind: "slot",
        dueAt: r.deletion.expires_at,
        confirmedSeq: self,
        sources: [],
        positions: [],
        slotId: diary,
        deletions: [
          { deletion: earlier, kind: "privacy" },
          { deletion: pending, kind: "privacy" },
        ],
      };
      expect(puts).toEqual([
        { ...entry, state: "intent" },
        { ...entry, state: "pending" },
      ]);
      const registered = (await anchor.read(TENANT as never)).deletions;
      expect(registered.map((e) => [e.deletion, e.state])).toEqual([
        [earlier, "pending"],
        [pending, "pending"],
        [binding.deletion, "pending"],
      ]);
      expect(registered[2]).toEqual({ ...entry, state: "pending" });
      // The other slot goes on: written and read; the pending items list nothing of the frozen one.
      expect((await spend("4")).status).toBe("saved");
      const listed = (await pendingItems(s.store, ctx(), {})) as Any;
      expect(JSON.stringify(listed)).not.toContain(diary);
      // The log replayed into an empty store gives the same state; the register agrees with it.
      await replaysTheSame();
      expect(
        await reconcileDeletionRegistry({ store: s.store, anchor, tenant: TENANT as never }),
      ).toEqual({ kind: "agrees", corrected: [], connections: [] });
    },
    T,
  );

  it(
    "sent again: the same deletion, replayed; its handle given again is handle_expired",
    async () => {
      const diary = await slotId("diary");
      await note("tea");
      await note("tea");
      const limited = await connection([diary]);
      const { binding } = await preview(diary);
      const first = await confirm(binding);
      const at = await tail();
      const again = await confirm(binding);
      // Rebuilt from the log (04-contract §14 «What a replay returns»): what the preview worked
      // out at the confirmation is left out and listed, the deletion's states are its current ones.
      const {
        totals: _t,
        pending_deletions: _p,
        scoped_connections: _c,
        scoped_connections_total: _ct,
        not_deleted: _n,
        ...kept
      } = first;
      expect(first.scoped_connections_total).toBe(1);
      expect(again).toEqual({
        ...kept,
        states: again.states,
        replayed: true,
        omitted: [
          "totals",
          "pending_deletions",
          "scoped_connections",
          "affected_artifacts",
          "not_deleted",
        ],
      });
      // What both give comes in the same order.
      const shared = (r: object) => Object.keys(r).filter((k) => k in kept && k !== "states");
      expect(shared(again)).toEqual(shared(first));
      expect(await tail()).toBe(at);
      // Never worked out again on the state at the replay: a connection revoked since changes
      // nothing of it.
      await revokeConnection(s.store, anchor, ctx(), { id: limited.actor as never });
      expect(await confirm(binding)).toEqual(again);
      expect(await thrown(() => repreviewSlotDeletion(s.store, ctx(), { binding }))).toEqual({
        code: "handle_expired",
        reason: "executed",
        deletion: binding.deletion,
      });
    },
    T,
  );

  it(
    "an earlier whole slot's deletion of the slot is listed, and a slot with no items closes none",
    async () => {
      const diary = await slotId("diary");
      await note("rain");
      const { binding: one } = await preview(diary);
      await confirm(one);
      // Cancelled as a cancellation would (step of its own): the slot unfrozen, the row cancelled.
      await s.store.write(async (tx) => {
        await tx.query("UPDATE slots SET frozen_by = NULL WHERE id = $1", [diary]);
        await tx.query("UPDATE deletions SET state = 'cancelled' WHERE id = $1", [one.deletion]);
      });
      const { binding: two } = await preview(diary);
      const at = await tail();
      const r = await confirm(two);
      expect(r.items_closed).toEqual([]);
      expect(await tail()).toBe(at + 1);
      const d = await rows<{ body: string }>(
        "SELECT body FROM log_content WHERE seq = $1 AND path = 'deletions'",
        [r.seq],
      );
      expect(JSON.parse(d[0]?.body as string)).toEqual([{ deletion: one.deletion, kind: "slot" }]);
      expect(
        (await anchor.read(TENANT as never)).deletions.find((e) => e.deletion === two.deletion),
      ).toMatchObject({ deletions: [{ deletion: one.deletion, kind: "slot" }] });
    },
    T,
  );
});

describe("max_ids: the highest table and rule IDs of every version of the slot", () => {
  it(
    "a derived table's rule counts; another slot's numbers do not",
    async () => {
      await schemaDraft(s.store, ctx(), {
        document: {
          slot: "habits",
          base_version: null,
          timezone: "UTC",
          tables: [
            {
              name: "runs",
              kind: "base",
              description: "one row per run",
              time: { type: "event", field: "day" },
              fields: [
                { name: "day", type: "date", required: true, description: "the day" },
                { name: "km", type: "integer", required: true, description: "how far" },
              ],
            },
            {
              name: "daily",
              kind: "derived",
              description: "distance per day",
              rule: {
                sql: "SELECT day, sum(km) AS total FROM runs GROUP BY day",
                time_dependency: "bucketed",
              },
              fields: [
                { name: "day", description: "the day" },
                { name: "total", description: "distance that day" },
              ],
            },
          ],
        },
      });
      // A slot created after it takes higher numbers, not counted for it.
      await schemaDraft(s.store, ctx(), {
        document: { slot: "later", base_version: null, timezone: "UTC", tables: [SPEND] },
      });
      const habits = await slotId("habits");
      const r = await confirm((await preview(habits)).binding);
      const ids = await rows<{ body: string }>(
        "SELECT body FROM log_content WHERE seq = $1 AND path = 'max_ids'",
        [r.seq],
      );
      // diary t1, t2; ledger t3; habits t4, t5 with r1; later t6.
      expect(JSON.parse(ids[0]?.body as string)).toEqual({ table: "t5", rule: "r1" });
      await replaysTheSame();
    },
    T,
  );
});

describe("the register, a crash between it and the tenant's transaction", () => {
  it(
    "intent written, the transaction not committed: nothing in the log, the entry left intent, which reconciliation removes",
    async () => {
      const diary = await slotId("diary");
      await note("rain");
      const { binding } = await preview(diary);
      const at = await tail();
      const { a } = recording({ state: "intent", after: true });
      expect((await thrown(() => confirm(binding, { a })).catch((e) => e))?.message).toBe(
        "the process went down",
      );
      expect(await tail()).toBe(at);
      expect(await rows("SELECT frozen_by FROM slots WHERE id = $1", [diary])).toEqual([
        { frozen_by: null },
      ]);
      expect((await anchor.read(TENANT as never)).deletions.map((e) => e.state)).toEqual([
        "intent",
      ]);
      const r = await reconcileDeletionRegistry({
        store: s.store,
        anchor,
        tenant: TENANT as never,
      });
      expect(r).toMatchObject({ kind: "agrees", corrected: [{ step: { kind: "remove" } }] });
      expect((await anchor.read(TENANT as never)).deletions).toEqual([]);
    },
    T,
  );

  it(
    "intent not written: nothing appended",
    async () => {
      const diary = await slotId("diary");
      const { binding } = await preview(diary);
      const at = await tail();
      const { a } = recording({ state: "intent", after: false });
      expect((await thrown(() => confirm(binding, { a })).catch((e) => e))?.message).toBe(
        "the anchor store is down",
      );
      expect(await tail()).toBe(at);
      expect((await anchor.read(TENANT as never)).deletions).toEqual([]);
    },
    T,
  );

  it(
    "committed, pending not written: the deletion stands, reconciliation makes the entry pending; an entry lost is made again from the log with its list",
    async () => {
      const diary = await slotId("diary");
      await note("walk", "a walk by the river");
      const earlier = await privacy("a walk by the river");
      const { binding } = await preview(diary);
      const { a } = recording({ state: "pending", after: false });
      const r = await confirm(binding, { a });
      const left = (await anchor.read(TENANT as never)).deletions.find(
        (e) => e.deletion === binding.deletion,
      ) as DeletionEntry;
      expect(left.state).toBe("intent");
      expect(
        await reconcileDeletionRegistry({ store: s.store, anchor, tenant: TENANT as never }),
      ).toMatchObject({
        kind: "agrees",
        corrected: [{ step: { kind: "set_state", to: "pending" } }],
      });
      const pendingEntry = { ...left, state: "pending" };
      expect(
        (await anchor.read(TENANT as never)).deletions.find((e) => e.deletion === r.deletion.id),
      ).toEqual(pendingEntry);
      // The anchor lost the entry: made again from the log, its slot and list copied from it.
      await anchor.removeDeletion(TENANT as never, binding.deletion);
      expect(
        await reconcileDeletionRegistry({ store: s.store, anchor, tenant: TENANT as never }),
      ).toMatchObject({ kind: "agrees", corrected: [{ step: { kind: "add", state: "pending" } }] });
      expect(
        (await anchor.read(TENANT as never)).deletions.find((e) => e.deletion === r.deletion.id),
      ).toEqual({ ...pendingEntry, deletions: [{ deletion: earlier, kind: "privacy" }] });
    },
    T,
  );
});

describe("the replay of a confirmed handle (04-contract «delete», kind slot)", () => {
  it(
    "is the user's only: any other caller, in range, is answered as for a handle never given; so is the handle given again",
    async () => {
      const diary = await slotId("diary");
      await note("rain");
      const agent = await connection([diary]);
      const { binding } = await preview(diary);
      const first = await confirm(binding);
      const notGiven = { code: "invalid_argument", reason: "malformed", param: "confirm" };
      expect(await thrown(() => confirm(binding, { c: agent }))).toEqual(notGiven);
      expect(await thrown(() => repreviewSlotDeletion(s.store, agent, { binding }))).toEqual(
        notGiven,
      );
      expect((await confirm(binding)).deletion.id).toBe(first.deletion.id);
    },
    T,
  );

  it(
    "comes before the handle's expiry, and after the range: a confirmed handle out of the caller's range is not replayed",
    async () => {
      const diary = await slotId("diary");
      const ledger = await slotId("ledger");
      await note("rain");
      const { binding } = await preview(diary);
      const first = await confirm(binding);
      const expired = await confirmSlotDeletion(s.store, anchor, ctx(), {
        binding,
        handle: "dc_whole",
        expired: true,
      });
      expect(expired).toMatchObject({ replayed: true, deletion: first.deletion, seq: first.seq });
      // The user with a range of the ledger only (as a narrowed session would be).
      const narrowed = ctx({ visibility: { kind: "scoped", slots: [{ slot: ledger }] } });
      expect(await thrown(() => confirm(binding, { c: narrowed }))).toEqual({
        code: "invalid_argument",
        reason: "malformed",
        param: "confirm",
      });
    },
    T,
  );
});

describe("what the preview counts and lists", () => {
  it(
    "the deletions list holds executed, cancelled and pending privacy deletions; totals leave out removed sources",
    async () => {
      const diary = await slotId("diary");
      await note("walk", "a walk to the hill");
      await note("swim", "a swim at noon");
      await note("run", "a run at dawn");
      const executed = await privacy("a walk to the hill");
      await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: executed,
        now: ctx().now,
      });
      const cancelled = await privacy("a swim at noon");
      await cancelDeletion(s.store, anchor, ctx(), {
        id: cancelled,
        request: { content: `cancel ${cancelled}` },
      });
      const pending = await privacy("a run at dawn");
      const { preview: p, binding } = await preview(diary);
      // The walk's source is removed; the swim's is back; the run's is held until carried out.
      expect(p.totals).toEqual({ tables: 2, rows: 1, sources: 2 });
      expect(p.pending_deletions.map((d) => d.deletion)).toEqual([pending]);
      const r = await confirm(binding);
      const list = [
        { deletion: executed, kind: "privacy" },
        { deletion: cancelled, kind: "privacy" },
        { deletion: pending, kind: "privacy" },
      ];
      const d = await rows<{ body: string }>(
        "SELECT body FROM log_content WHERE seq = $1 AND path = 'deletions'",
        [r.seq],
      );
      expect(JSON.parse(d[0]?.body as string)).toEqual(list);
      expect(
        (await anchor.read(TENANT as never)).deletions.find((e) => e.deletion === r.deletion.id)
          ?.deletions,
      ).toEqual(list);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a revoked connection limited to the slot is not listed",
    async () => {
      const diary = await slotId("diary");
      const kept = await connection([diary]);
      const gone = await connection([diary]);
      await revokeConnection(s.store, anchor, ctx(), { id: gone.actor as never });
      const { preview: p } = await preview(diary);
      expect(p.scoped_connections).toEqual([{ id: kept.actor, name: expect.any(String) }]);
      expect(p.scoped_connections_total).toBe(1);
    },
    T,
  );

  it(
    "max_ids counts a draft awaiting confirmation that took a higher table ID",
    async () => {
      const diary = await slotId("diary");
      const doc = ((await catalog(s.store, ctx(), { level: "schema", slot: "diary" })) as Any)
        .document;
      // Dropping moods waits for the user; the new table takes t4 (ledger's spend is t3).
      const d = (await schemaDraft(s.store, ctx(), {
        document: {
          ...doc,
          tables: [
            ...doc.tables.filter((t: Any) => t.name !== "moods"),
            { ...MOODS, name: "sleep" },
          ],
          drop_tables: ["moods"],
        },
      })) as Any;
      expect(d.outcome).toBe("pending");
      const r = await confirm((await preview(diary)).binding);
      const ids = await rows<{ body: string }>(
        "SELECT body FROM log_content WHERE seq = $1 AND path = 'max_ids'",
        [r.seq],
      );
      expect(JSON.parse(ids[0]?.body as string)).toEqual({ table: "t4", rule: null });
    },
    T,
  );

  it(
    "items_closed: the first 50, with the total; the event closes them all",
    async () => {
      const diary = await slotId("diary");
      // 51 pairs of the same note: one flagged item each.
      await write(s.store, ctx(), {
        sv: 1,
        ops: Array.from({ length: 51 }, (_, i) => [`n${i}`, `n${i}`])
          .flat()
          .map((what) => ({ intent: "insert", table: "diary.notes", set: { what } })),
      });
      const open = await openItems(diary);
      expect(open).toHaveLength(51);
      const { preview: p, binding } = await preview(diary);
      expect(p.items_closed).toEqual(open.slice(0, 50));
      expect(p.items_closed_total).toBe(51);
      const r = await confirm(binding);
      expect(r.items_closed).toEqual(open.slice(0, 50));
      expect(r.items_closed_total).toBe(51);
      const sup = await rows<{ body: string }>(
        "SELECT body FROM log_content WHERE seq = $1 AND path = 'superseded_items'",
        [r.seq],
      );
      expect(JSON.parse(sup[0]?.body as string)).toEqual(open.map((x) => x.item));
      expect(await openItems(diary)).toEqual([]);
    },
    T,
  );
});

describe("a whole slot's registry entry, not accepted in this version", () => {
  it(
    "the confirmation is refused before anything, as the import is: nothing appended, the slot not frozen, no entry",
    async () => {
      const diary = await slotId("diary");
      await note("rain");
      const { binding } = await preview(diary);
      const at = await tail();
      const was = slotDeletionEntriesForTests(false);
      try {
        // Checked at the confirmation's start, whatever anchor store the host gives (the shipped
        // ones refuse such an entry too: anchor-conformance.fixture.ts).
        expect(await thrown(() => confirm(binding))).toEqual({
          code: "not_in_this_version",
          reason: "value",
          param: "kind",
          value: "slot",
        });
      } finally {
        slotDeletionEntriesForTests(was);
      }
      expect(await tail()).toBe(at);
      expect(await rows("SELECT frozen_by FROM slots WHERE id = $1", [diary])).toEqual([
        { frozen_by: null },
      ]);
      expect((await anchor.read(TENANT as never)).deletions).toEqual([]);
    },
    T,
  );
});

describe("the restore flow and a whole slot's entry", () => {
  it(
    "an entry the restored log has nothing of is not marked: made up in the log, by whether the slot is there (the table for refused entries still refuses it)",
    async () => {
      // The table used while the anchor stores refuse a whole slot's entries.
      for (const registry of ["pending", "intent", "executed"] as const) {
        expect(restoreStep(registry, "none", "none", true)).toEqual({
          kind: "not_implemented",
          what: "confirm",
        });
        expect(restoreStep(registry, "none", "none", false)).toEqual({
          kind: "mark",
          state: "executed",
        });
      }
      expect(restoreStep("cancelled", "pending", "none", true)).toEqual({
        kind: "not_implemented",
        what: "cancel",
      });
      // A backup from before the deletion, as the restore finds it: the entry, no such deletion.
      const diary = await slotId("diary");
      await note("rain");
      const { binding } = await preview(diary);
      await confirm(binding);
      const entry = (await anchor.read(TENANT as never)).deletions[0] as DeletionEntry;
      await s.reset();
      minute = 0;
      await createTenant(s.store, ctx());
      // The restored log predates the slot: its confirmation and tombstone at once.
      const absent = (registry: string) => [
        {
          deletion: entry.deletion,
          registry,
          log: "none",
          step: { kind: "erase", slotInLog: false },
          slotId: diary,
        },
      ];
      expect(await restoreRowsOf(s.store, anchor, TENANT as never)).toEqual(absent("pending"));
      await anchor.putDeletion(TENANT as never, { ...entry, state: "executed" });
      expect(await restoreRowsOf(s.store, anchor, TENANT as never)).toEqual(absent("executed"));
      // Then it holds the slot and its data: the confirmation made up, and the tombstone.
      await schemaDraft(s.store, ctx(), {
        document: { slot: "diary", base_version: null, timezone: "UTC", tables: [NOTES, MOODS] },
      });
      await note("rain");
      const again = await slotId("diary");
      await anchor.putDeletion(TENANT as never, { ...entry, state: "executed", slotId: again });
      expect(await restoreRowsOf(s.store, anchor, TENANT as never)).toEqual([
        {
          deletion: entry.deletion,
          registry: "executed",
          log: "none",
          step: { kind: "erase", slotInLog: true },
          slotId: again,
        },
      ]);
    },
    T,
  );
});

describe("while the anchor stores refuse a whole slot's entries (this release, outside tests)", () => {
  it(
    "the restore refuses up front a whole slot's deletion only the log has, as the import does",
    async () => {
      const diary = await slotId("diary");
      await note("rain");
      const { binding } = await preview(diary);
      const r = await confirm(binding);
      // The register lost it: the log has the deletion, the register does not.
      await anchor.removeDeletion(TENANT as never, r.deletion.id as never);
      const row = async () =>
        (await restoreRowsOf(s.store, anchor, TENANT as never)).find(
          (x) => x.deletion === r.deletion.id,
        );
      expect(await row()).toMatchObject({ registry: "absent", step: { kind: "add" } });
      const was = slotDeletionEntriesForTests(false);
      try {
        expect(await row()).toMatchObject({
          registry: "absent",
          step: { kind: "not_implemented", what: "add" },
        });
      } finally {
        slotDeletionEntriesForTests(was);
      }
    },
    T,
  );
});
