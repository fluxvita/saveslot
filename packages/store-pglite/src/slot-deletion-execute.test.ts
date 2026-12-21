// A whole slot's deletion carried out, the kernel's interface (03-data-model/03-deletion.md «Deleting
// a whole slot», "Due execution", "Immediately"): `executeSlotDeletion`, not built yet, answers
// `not_in_this_version` naming `expireDeletions`; `overdueDeletions`, the read behind the overdue
// line of `saveslot status` and `saveslot doctor`, gives the pending deletions past their due time,
// of both kinds, and none cancelled or carried out. The whole slot's events are appended by hand,
// as in ./slot-deletion-apply.test.ts: no operation writes its tombstone yet. Fictional names.

import {
  appendOperation,
  applyEvents,
  confirmDeletion,
  createOpsContext,
  createTenant,
  eventsOf,
  executeSlotDeletion,
  type NewEvent,
  overdueDeletions,
  previewDeletion,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { scratchAnchorStore } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"3".repeat(26)}`;
const DEL = `pi_${"C".repeat(16)}`;
const DUE = "2026-11-12T03:00:00.000Z";
const BEFORE = "2026-11-12T02:59:59.999Z";
const AFTER = "2026-11-20T00:00:00.000Z";

const NOTES = {
  name: "notes",
  kind: "base",
  description: "one row per note",
  time: { type: "none" },
  fields: [{ name: "what", type: "text", required: true, description: "what it was" }],
};

let s: ReusableStore;
let minute = 0;
const now = () => `2026-11-05T03:${String(++minute % 60).padStart(2, "0")}:00.000Z`;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });

beforeAll(async () => {
  s = await openReusable("saveslot-slot-deletion-execute-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  await createTenant(s.store, ctx());
  for (const slot of ["diary", "ledger"]) {
    await schemaDraft(s.store, ctx(), {
      document: { slot, base_version: null, timezone: "UTC", tables: [NOTES] },
    });
  }
}, T);

const rows = <R>(sql: string, params: unknown[] = []) =>
  s.store.read(async (tx) => (await tx.query<R>(sql, params as never)).rows);
const slotId = async (name: string) =>
  (await rows<{ id: string }>("SELECT id FROM slots WHERE name = $1", [name]))[0]?.id as string;
const lastSeq = async () =>
  Number((await rows<{ seq: unknown }>("SELECT max(seq) AS seq FROM log_events"))[0]?.seq);
const overdueAt = (at: string) => s.store.read((tx) => overdueDeletions(tx, at));

/** Appends one operation and applies it, as an operation would. */
const appendApply = (actor: string, events: NewEvent[]) =>
  s.store.write(async (tx) => {
    const op = await appendOperation(tx, { actor: actor as never, now: now() as never, events });
    await applyEvents(tx, eventsOf(op));
    return op;
  });
const ctxBlock = () => {
  const t = now();
  return { now: t, today: t.slice(0, 10), ruleset_version: 1, policy_version: 1 };
};

/** A whole slot's confirmation (09-event-format «Deleting a whole slot»), due at `DUE`. */
const confirmSlot = async (slot: string) => {
  const upto = (await lastSeq()) + 1;
  await appendApply(USER, [
    {
      type: "deletion.confirmed",
      v: 2,
      slot: slot as never,
      blocks: {
        ctx: ctxBlock(),
        target: { deletion: DEL, kind: "slot", due_at: DUE, sources: [], origin: "request", upto },
        positions: [],
        max_ids: { table: "t1", rule: null },
        deletions: [],
      },
    },
  ]);
  return upto;
};
const cancelSlot = (slot: string) =>
  appendApply(USER, [
    {
      type: "deletion.cancelled",
      slot: slot as never,
      blocks: { ctx: ctxBlock(), target: { deletion: DEL, origin: "request" } },
    },
  ]);
const tombstone = (slot: string, confirmed: number) =>
  s.store.write(async (tx) => {
    const op = await appendOperation(tx, {
      actor: "system" as never,
      now: now() as never,
      events: [
        {
          type: "deletion.executed",
          v: 2,
          slot: slot as never,
          trigger: "deletion_expiry",
          blocks: {
            target: { deletion: DEL, reason: "expiry", upto: confirmed },
            positions: [],
            confirmed: { seq: confirmed, due_at: DUE },
            max_ids: { table: "t1", rule: null },
          },
        },
      ],
    });
    await applyEvents(tx, eventsOf(op));
  });

describe("executeSlotDeletion, not built yet", () => {
  it(
    "answers not_in_this_version, naming expireDeletions, and changes nothing",
    async () => {
      const diary = await slotId("diary");
      await confirmSlot(diary);
      const before = await lastSeq();
      let error: { code?: string; detail?: unknown } | undefined;
      try {
        await executeSlotDeletion(s.store, scratchAnchorStore(), {
          tenant: TENANT as never,
          id: DEL,
          now: AFTER,
          ifDueBy: AFTER,
        });
      } catch (e) {
        error = e as typeof error;
      }
      expect({ code: error?.code, ...(error?.detail as object) }).toEqual({
        code: "not_in_this_version",
        reason: "operation",
        operation: "expireDeletions",
      });
      expect(await lastSeq()).toBe(before);
      expect(await rows("SELECT state FROM deletions WHERE id = $1", [DEL])).toEqual([
        { state: "pending" },
      ]);
    },
    T,
  );
});

describe("overdueDeletions", () => {
  it("is empty with no deletion", async () => {
    expect(await overdueAt(AFTER)).toEqual([]);
  });

  it(
    "gives a pending whole slot's deletion from its due time on, not before",
    async () => {
      const diary = await slotId("diary");
      await confirmSlot(diary);
      expect(await overdueAt(BEFORE)).toEqual([]);
      const one = [{ id: DEL, kind: "slot", slotId: diary, dueAt: DUE }];
      expect(await overdueAt(DUE)).toEqual(one);
      expect(await overdueAt(AFTER)).toEqual(one);
    },
    T,
  );

  it(
    "leaves out a cancelled whole slot's deletion",
    async () => {
      const diary = await slotId("diary");
      await confirmSlot(diary);
      await cancelSlot(diary);
      expect(await rows("SELECT state FROM deletions WHERE id = $1", [DEL])).toEqual([
        { state: "cancelled" },
      ]);
      expect(await overdueAt(AFTER)).toEqual([]);
    },
    T,
  );

  it(
    "leaves out a carried out whole slot's deletion",
    async () => {
      const diary = await slotId("diary");
      await tombstone(diary, await confirmSlot(diary));
      expect(await rows("SELECT state FROM deletions WHERE id = $1", [DEL])).toEqual([
        { state: "executed" },
      ]);
      expect(await overdueAt(AFTER)).toEqual([]);
    },
    T,
  );

  it(
    "gives a privacy deletion past its due time too, with its slot, the earliest due first",
    async () => {
      const c = ctx();
      await write(s.store, c, {
        sv: 1,
        evidence: [{ kind: "user_message", text: "bought a lamp" }],
        ops: [{ intent: "insert", table: "ledger.notes", set: { what: "lamp" } }],
      });
      const source = (await rows<{ source_id: string }>("SELECT source_id FROM sources"))[0]
        ?.source_id as string;
      const { binding } = await previewDeletion(s.store, { sources: [source] });
      const privacy = await confirmDeletion(s.store, scratchAnchorStore(), ctx(), {
        binding,
        handle: "dc_p",
      });
      const diary = await slotId("diary");
      await confirmSlot(diary);
      const ledger = await slotId("ledger");
      const privacyDue = privacy.deletion.expires_at;
      // The privacy deletion's due time (24 hours from 2026-11-05) comes before the slot's.
      expect(Date.parse(privacyDue)).toBeLessThan(Date.parse(DUE));
      expect(await overdueAt(BEFORE)).toEqual([
        { id: privacy.deletion.id, kind: "privacy", slotId: ledger, dueAt: privacyDue },
      ]);
      expect(await overdueAt(AFTER)).toEqual([
        { id: privacy.deletion.id, kind: "privacy", slotId: ledger, dueAt: privacyDue },
        { id: DEL, kind: "slot", slotId: diary, dueAt: DUE },
      ]);
    },
    T,
  );
});
