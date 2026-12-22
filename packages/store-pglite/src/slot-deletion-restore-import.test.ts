// The interface of making a whole slot's deletion up in the log at a restore, and of its import
// tombstone (03-deletion «The deletion register: restoring a backup does not bring deletions back»,
// «An entry for a whole-slot deletion», "Import into an empty tenant"; 09-event-format «Deleting a
// whole slot»): the designed restore table for a whole slot's row, pure and not used by the restore
// yet; whether the restored log has a slot at all; the two kernel entries as stubs answering
// `not_in_this_version`; the restore's refusal unchanged and its result's `slots`, empty; and a
// mismatch of the registry naming a whole slot's deletion by its kind and slot. Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  appendSlotPlaceholderTombstone,
  confirmSlotDeletion,
  createOpsContext,
  createTenant,
  type DeletionEntry,
  LOG_DELETION_STATES,
  previewSlotDeletion,
  RestoreError,
  reapplySlotDeletion,
  reconcileDeletionRegistry,
  restoreStep,
  restoreTenant,
  schemaDraft,
  slotInRestoredLog,
  slotRestoreStep,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { slotDeletionEntriesForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"2".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

const NOTES = {
  name: "notes",
  kind: "base",
  description: "one row per note",
  time: { type: "none" },
  fields: [{ name: "what", type: "text", required: true, description: "what it was" }],
};

let s: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
const now = () => `2026-12-01T09:${String(++minute % 60).padStart(2, "0")}:00.000Z`;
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

let accepting = false;
beforeAll(async () => {
  accepting = slotDeletionEntriesForTests(true);
  s = await openReusable("saveslot-slot-deletion-restore-");
}, T);
afterAll(async () => {
  slotDeletionEntriesForTests(accepting);
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-slot-deletion-restore-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "diary", base_version: null, timezone: "UTC", tables: [NOTES] },
  });
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const slotId = async () =>
  s.store.read(
    async (tx) =>
      (await tx.query<{ id: string }>("SELECT id FROM slots WHERE name = 'diary'")).rows[0]
        ?.id as string,
  );
/** The diary's whole-slot deletion confirmed, with a note in it: its register entry. */
const confirmedWhole = async (): Promise<DeletionEntry> => {
  await write(s.store, ctx(), {
    sv: 1,
    ops: [{ intent: "insert", table: "diary.notes", set: { what: "rain" } }],
  });
  const { binding } = await previewSlotDeletion(s.store, ctx(), { slot_id: await slotId() });
  const r = await confirmSlotDeletion(s.store, anchor, ctx(), { binding, handle: "dc_whole" });
  return (await anchor.read(TENANT as never)).deletions.find(
    (e) => e.deletion === r.deletion.id,
  ) as DeletionEntry;
};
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
    expect(slotRestoreStep("absent", "cancelled", true)).toEqual({
      kind: "add",
      state: "cancelled",
    });
    expect(slotRestoreStep("intent", "pending", true)).toEqual({
      kind: "set_state",
      to: "pending",
    });
  });

  it("the restored log without the slot: confirmation and tombstone at once, a cancelled entry marked", () => {
    for (const registry of ["executed", "pending", "intent"] as const) {
      expect(slotRestoreStep(registry, "none", false)).toEqual({ kind: "erase", slotInLog: false });
    }
    expect(slotRestoreStep("cancelled", "none", false)).toEqual({
      kind: "mark",
      state: "cancelled",
    });
    // The rows where the log has the deletion do not depend on the slot being there.
    for (const registry of ["absent", "executed", "pending", "intent", "cancelled"] as const) {
      for (const log of ["pending", "cancelled", "executed"] as const) {
        expect(slotRestoreStep(registry, log, false)).toEqual(slotRestoreStep(registry, log, true));
      }
    }
  });

  it("the restore's own table still refuses every whole slot's row that writes an event", () => {
    const writes = new Set(["confirm", "cancel", "tombstone", "erase"]);
    for (const registry of ["executed", "pending", "intent", "cancelled"] as const) {
      for (const log of LOG_DELETION_STATES) {
        for (const slotInLog of [true, false]) {
          if (!writes.has(slotRestoreStep(registry, log, slotInLog).kind)) continue;
          expect(restoreStep(registry, log, "none", true).kind, `${registry} × ${log}`).toBe(
            "not_implemented",
          );
        }
      }
    }
  });
});

describe("whether the restored log has a slot", () => {
  it(
    "a slot some event header names is there; one none names is not",
    async () => {
      const diary = await slotId();
      expect(await s.store.read((tx) => slotInRestoredLog(tx, diary))).toBe(true);
      expect(await s.store.read((tx) => slotInRestoredLog(tx, `sl_${"5".repeat(26)}`))).toBe(false);
    },
    T,
  );
});

describe("the stubs", () => {
  it(
    "making a whole slot's deletion up at a restore is not in this version",
    async () => {
      const entry = await confirmedWhole();
      expect(
        await thrown(() =>
          reapplySlotDeletion(
            {
              store: s.store,
              anchor,
              tenant: TENANT as never,
              now: now() as never,
              restoreCount: 1,
            },
            { ...entry, state: "executed" },
            { kind: "tombstone" },
          ),
        ),
      ).toEqual({ code: "not_in_this_version", reason: "operation", operation: "restore" });
    },
    T,
  );

  it(
    "the import tombstone of a whole slot's deletion is not in this version, and appends nothing",
    async () => {
      const entry = await confirmedWhole();
      const end = async () =>
        s.store.read(
          async (tx) =>
            (await tx.query<{ n: unknown }>("SELECT max(seq) AS n FROM log_events")).rows[0]?.n,
        );
      const before = await end();
      expect(
        await thrown(() =>
          s.store.write((tx) =>
            appendSlotPlaceholderTombstone(tx, {
              confirmed: entry.confirmedSeq,
              now: now() as never,
            }),
          ),
        ),
      ).toEqual({ code: "not_in_this_version", reason: "operation", operation: "import" });
      expect(await end()).toEqual(before);
    },
    T,
  );
});

describe("what the outer layer reads", () => {
  it(
    "a restore over a log without the whole slot's deletion is refused as before, nothing changed",
    async () => {
      const entry = await confirmedWhole();
      // A backup from before the diary was made: the register has the deletion, the log nothing.
      await s.reset();
      minute = 0;
      await createTenant(s.store, ctx());
      const before = await anchor.read(TENANT as never);
      const e = await restoreTenant({
        store: s.store,
        anchor,
        tenant: TENANT as never,
        now: now() as never,
      }).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(RestoreError);
      expect(e).toMatchObject({
        code: "deletion_backfill_not_implemented",
        deletions: [entry.deletion],
        beforeWriting: true,
      });
      expect(await anchor.read(TENANT as never)).toEqual(before);
    },
    T,
  );

  it(
    "a registry the log cannot have reached names a whole slot's deletion by its kind and slot",
    async () => {
      const entry = await confirmedWhole();
      const diary = await slotId();
      await s.reset();
      minute = 0;
      await createTenant(s.store, ctx());
      expect(
        await reconcileDeletionRegistry({ store: s.store, anchor, tenant: TENANT as never }),
      ).toEqual({
        kind: "log_behind_registry",
        mismatches: [
          {
            deletion: entry.deletion,
            registry: "pending",
            log: "none",
            kind: "slot",
            slotId: diary,
          },
        ],
      });
    },
    T,
  );

  it(
    "a restore with nothing of a whole slot to make up gives no slots",
    async () => {
      const r = await restoreTenant({
        store: s.store,
        anchor,
        tenant: TENANT as never,
        now: now() as never,
      });
      expect(r.deletions.slots).toEqual([]);
    },
    T,
  );
});
