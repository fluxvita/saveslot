// A whole slot's deletion still in its grace period, imported with its content (03-deletion «Import
// into an empty tenant»; 09-event-format §5.2 `tenant.imported`; 07-scope-v1 §7): it imports pending,
// as any deletion whose pending content the file includes. The slot stays frozen as the log has it,
// step ⑥ makes its `pending` entry, reads see it as they see a live pending one's, and it is
// cancelled or carried out at the target as one confirmed there; a restore from a backup taken
// after the import keeps it so (refused while the anchor stores refuse a whole slot's entry:
// slot-deletion-import.test.ts). The deletion is confirmed through the real operations on a live tenant, the
// file is the kernel's export with the pending content, and the import runs step ③ and step ⑥ on
// the staging storage as swapped in (runImport's seal is not undone by a reusable store's reset on
// PostgreSQL). The anchor stores accept a whole slot's entries here, as from the release that opens
// it (tests only). Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  appendImportEvent,
  applyEvents,
  cancelSlotDeletion,
  confirmSlotDeletion,
  createOpsContext,
  createTenant,
  finishImport,
  importIntoStaging,
  newImportId,
  previewSlotDeletion,
  query,
  readEvents,
  readTail,
  reconcileDeletionRegistry,
  reconcileLog,
  restoreTenant,
  runDueDeletions,
  schemaDraft,
  type TenantStore,
  wholeSlotTombstones,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { slotDeletionEntriesForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { insertRows } from "./testing/copy-log.fixture.ts";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}`;
const TARGET = `tn_${"5".repeat(26)}`;
const USER = `u_${"3".repeat(26)}`;
/** After the grace period of a deletion confirmed on the first of December. */
const AFTER_DUE = "2026-12-20T10:00:00.000Z";
// biome-ignore lint/suspicious/noExplicitAny: receipts and entries read loosely in a test
type Any = any;

const table = (name: string) => ({
  name,
  kind: "base",
  description: `one row per ${name}`,
  time: { type: "none" },
  fields: [{ name: "what", type: "text", required: true, description: "what it was" }],
});

let live: ReusableStore;
let target: ReusableStore;
let put: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
const now = () =>
  `2026-12-01T${String(9 + Math.floor(++minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}:00.000Z`;
const ctxOf = (tenant: string) =>
  createOpsContext({
    tenant,
    actor: USER,
    trigger: null,
    task: "tidy",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });
const ctx = () => ctxOf(TENANT);
const there = () => ctxOf(TARGET);

let accepting = false;
beforeAll(async () => {
  accepting = slotDeletionEntriesForTests(true);
  live = await openReusable("saveslot-slot-deletion-import-pending-live-");
  target = await openReusable("saveslot-slot-deletion-import-pending-target-");
  put = await openReusable("saveslot-slot-deletion-import-pending-put-");
  scratch = await openReusable("saveslot-slot-deletion-import-pending-scratch-");
}, T);
afterAll(async () => {
  slotDeletionEntriesForTests(accepting);
  await live?.close();
  await target?.close();
  await put?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await live.reset();
  await target.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-slot-deletion-import-pending-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(live.store, ctx());
  for (const [slot, t] of [
    ["diary", "notes"],
    ["home", "lunches"],
  ] as const)
    await schemaDraft(live.store, ctx(), {
      document: { slot, base_version: null, timezone: "UTC", tables: [table(t)] },
    });
  await note("diary.notes", "tea at the station");
  await note("home.lunches", "soup at noon");
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const note = (at: string, what: string) =>
  write(live.store, ctx(), { sv: 1, ops: [{ intent: "insert", table: at, set: { what } }] });
const rows = <R = Any>(store: TenantStore, sql: string, params: unknown[] = []) =>
  store.read(async (tx) => (await tx.query<R>(sql, params as never)).rows);
const slotId = async (name: string, store = live.store) =>
  (await rows<{ id: string }>(store, "SELECT id FROM slots WHERE name = $1", [name]))[0]
    ?.id as string;
const end = async (store: TenantStore) => (await store.read((tx) => readTail(tx)))?.seq ?? 0;
const entries = async (tenant: string) => (await anchor.read(tenant as never)).deletions;
/** The code and reason a read is refused with, or the rows it gives. */
const outcome = (p: Promise<unknown>) =>
  p.then(
    (r) => (r as Any).rows.map((x: Any) => x.values.what),
    (e: { code?: string; detail?: { reason?: string } }) => {
      if (e.code === undefined) throw e;
      return [e.code, e.detail?.reason];
    },
  );
const physicalOf = async (store: TenantStore, slot: string) =>
  (
    await rows<{ name: string }>(
      store,
      "SELECT tablename AS name FROM pg_tables WHERE tablename LIKE ANY($1) ORDER BY tablename",
      [
        (
          await rows<{ table_id: string }>(
            store,
            "SELECT DISTINCT table_id FROM catalog WHERE slot_id = $1",
            [slot],
          )
        ).flatMap((t) => [`t\\_${t.table_id}\\_v%`, `d\\_${t.table_id}\\_v%`]),
      ],
    )
  ).map((x) => x.name);

/** The diary confirmed for deletion whole on the live tenant: its ID and confirmation. */
const whole = async () => {
  const { binding } = await previewSlotDeletion(live.store, ctx(), {
    slot_id: await slotId("diary"),
  });
  const r = (await confirmSlotDeletion(live.store, anchor, ctx(), {
    binding,
    handle: "dc_diary",
  })) as Any;
  return { id: r.deletion.id as string, seq: r.seq as number };
};
/** The live tenant's export with the pending content included, into the staging (target) storage. */
const staged = async () => {
  const lines: string[] = [];
  await live.store.read((tx) =>
    writeExport(tx, { exportedAt: now() as never, includePendingDeletion: true }, async (l) => {
      lines.push(l.replace(/\n$/, ""));
    }),
  );
  return importIntoStaging({ staging: target.store, body: bodyOf(lines, 999) });
};
/** Step ③ on the staging storage. */
const importEvent = async (s: Awaited<ReturnType<typeof staged>>) =>
  appendImportEvent(target.store, {
    user: USER as never,
    tenant: TARGET as never,
    manifest: s.manifest,
    placeholders: s.placeholders,
    now: now() as never,
  });
/** Steps ③ and ⑥ on the staging storage as swapped in. */
async function imported(): Promise<void> {
  await importEvent(await staged());
  const importId = newImportId();
  await anchor.beginImport(TARGET as never, importId);
  expect(
    await finishImport({ store: target.store, anchor, tenant: TARGET as never, importId }),
  ).toMatchObject({ finished: true });
}
/** The next opening reconciles quietly: nothing corrected. */
async function quietOpen(store: TenantStore) {
  const before = await entries(TARGET);
  expect(await reconcileDeletionRegistry({ store, anchor, tenant: TARGET as never })).toEqual({
    kind: "agrees",
    corrected: [],
    connections: [],
  });
  expect(await entries(TARGET)).toEqual(before);
}
/** The log replayed from empty gives the same tables (K12). */
async function replaysTheSame(store: TenantStore) {
  await scratch.reset();
  expect((await reconcileLog({ live: store, scratch: scratch.store })).mismatches).toEqual([]);
}
const stateOf = (store: TenantStore) =>
  rows(store, "SELECT id, kind, state, confirmed_seq::int AS seq FROM deletions ORDER BY id");

describe("a whole slot's deletion pending in the file, its content included", () => {
  it(
    "imports pending: the slot frozen, step ⑥ makes the live tenant's pending entry, reads see it as live",
    async () => {
      const diary = await slotId("diary");
      const w = await whole();
      await imported();
      expect(
        await rows(target.store, "SELECT frozen_by FROM slots WHERE id = $1", [diary]),
      ).toEqual([{ frozen_by: w.id }]);
      expect(await stateOf(target.store)).toEqual([
        { id: w.id, kind: "slot", state: "pending", seq: w.seq },
      ]);
      // Step ⑥ alone made it: the same entry as live's, with its slot and list.
      const made = await entries(TARGET);
      expect(made).toEqual(await entries(TENANT));
      expect(made).toMatchObject([
        { deletion: w.id, kind: "slot", state: "pending", confirmedSeq: w.seq, slotId: diary },
      ]);
      await quietOpen(target.store);
      // Reads: the frozen slot as live has it, the other slot as it was.
      const frozen = await outcome(query(live.store, ctx(), { table: "diary.notes" }));
      expect(frozen).not.toEqual(["tea at the station"]);
      expect(await outcome(query(target.store, there(), { table: "diary.notes" }))).toEqual(frozen);
      expect(await outcome(query(target.store, there(), { table: "home.lunches" }))).toEqual([
        "soup at noon",
      ]);
      await replaysTheSame(target.store);
    },
    T,
  );

  it(
    "can be cancelled at the target: the slot back, the entry cancelled, the replay agrees",
    async () => {
      const diary = await slotId("diary");
      const w = await whole();
      await imported();
      const r = (await cancelSlotDeletion(target.store, anchor, there(), {
        deletion: w.id,
      })) as Any;
      expect(r).toMatchObject({ deletion: w.id });
      expect(
        await rows(target.store, "SELECT frozen_by FROM slots WHERE id = $1", [diary]),
      ).toEqual([{ frozen_by: null }]);
      expect(await stateOf(target.store)).toEqual([
        { id: w.id, kind: "slot", state: "cancelled", seq: w.seq },
      ]);
      expect(await entries(TARGET)).toMatchObject([{ deletion: w.id, state: "cancelled" }]);
      expect(await outcome(query(target.store, there(), { table: "diary.notes" }))).toEqual([
        "tea at the station",
      ]);
      await quietOpen(target.store);
      await replaysTheSame(target.store);
    },
    T,
  );

  it(
    "is carried out at the target when due: its tombstone, the tables dropped, the entry executed",
    async () => {
      const diary = await slotId("diary");
      const w = await whole();
      await imported();
      const tables = await physicalOf(target.store, diary);
      expect(tables.length).toBeGreaterThan(0);
      const before = await end(target.store);
      const r = await runDueDeletions(target.store, anchor, {
        tenant: TARGET as never,
        now: AFTER_DUE,
      });
      expect(r).toEqual({ executed: [{ id: w.id, seq: before + 1 }], failed: [] });
      const [tomb] = await target.store.read((tx) => readEvents(tx, before + 1, before + 1));
      expect(tomb?.header).toMatchObject({ type: "deletion.executed", slot: diary });
      expect(await rows(target.store, "SELECT 1 FROM slots WHERE id = $1", [diary])).toEqual([]);
      expect(
        await rows(target.store, "SELECT tablename FROM pg_tables WHERE tablename = ANY($1)", [
          tables,
        ]),
      ).toEqual([]);
      expect(await stateOf(target.store)).toEqual([
        { id: w.id, kind: "slot", state: "executed", seq: w.seq },
      ]);
      expect(await entries(TARGET)).toMatchObject([{ deletion: w.id, state: "executed" }]);
      await quietOpen(target.store);
      await replaysTheSame(target.store);
    },
    T,
  );

  it(
    "restored from a backup taken after the import: as the import left it, the deletion pending, the register agreeing",
    async () => {
      const diary = await slotId("diary");
      const w = await whole();
      await imported();
      const upto = await end(target.store);
      const taken = await target.store.read(async (tx) => ({
        events: (await tx.query("SELECT * FROM log_events ORDER BY seq")).rows,
        content: (await tx.query("SELECT * FROM log_content ORDER BY seq, path")).rows,
      }));
      const registered = await entries(TARGET);
      await put.reset();
      await put.store.write(async (tx) => {
        await insertRows(tx, "log_events", taken.events);
        await insertRows(tx, "log_content", taken.content);
        await applyEvents(tx, await readEvents(tx, 1, upto), {
          deletedSlots: await wholeSlotTombstones(tx),
        });
      });
      const r = (await restoreTenant({
        store: put.store,
        anchor,
        tenant: TARGET as never,
        now: AFTER_DUE.replace("20T", "02T") as never,
      })) as Any;
      expect(r.deletions).toMatchObject({
        confirmed: [],
        executed: [],
        cancelled: [],
        corrected: [],
      });
      expect(await rows(put.store, "SELECT frozen_by FROM slots WHERE id = $1", [diary])).toEqual([
        { frozen_by: w.id },
      ]);
      expect(await stateOf(put.store)).toEqual(await stateOf(target.store));
      expect(await entries(TARGET)).toEqual(registered);
      await quietOpen(put.store);
      await replaysTheSame(put.store);
    },
    T,
  );
});

describe("a whole slot's deletion cancelled in the file, its content included", () => {
  it(
    "imports as the file says: the slot as before, no entry at step ⑥, the opening adds it cancelled",
    async () => {
      const diary = await slotId("diary");
      const w = await whole();
      await cancelSlotDeletion(live.store, anchor, ctx(), { deletion: w.id });
      await imported();
      expect(
        await rows(target.store, "SELECT frozen_by FROM slots WHERE id = $1", [diary]),
      ).toEqual([{ frozen_by: null }]);
      expect(await stateOf(target.store)).toEqual([
        { id: w.id, kind: "slot", state: "cancelled", seq: w.seq },
      ]);
      expect(await entries(TARGET)).toEqual([]);
      expect(
        await reconcileDeletionRegistry({ store: target.store, anchor, tenant: TARGET as never }),
      ).toMatchObject({
        kind: "agrees",
        corrected: [{ deletion: w.id, step: { kind: "add", state: "cancelled" } }],
      });
      await quietOpen(target.store);
      await replaysTheSame(target.store);
    },
    T,
  );
});
