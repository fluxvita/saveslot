// The restore flow's step 4: the deletion registry is the truth, and the log is made up from it
// (docs/zh-CN/spec/03-data-model/03-deletion.md «In the restore procedure the register is authoritative and fills in the log», «Absent at restore»;
// 02-architecture §8). Each entry is judged by the restore table, in the registry's order: what
// the restored log says of the deletion, and whether any of its deleted source data is in it. The
// confirmations, withdrawals and tombstones to append are made in the order the trial run found
// (`trialDeletions`): the registry's, or where that is refused another one live could have had.
//
// - A confirmation the restored log lacks is worked out again from the entry's sources that are in
//   the log and appended as `system` (`trigger: "restore"`), the entry written first (02 §8): a
//   `pending` entry keeps its due time (`restored_pending`); an `intent` one gets a new grace period
//   from the restore (`restored_unconfirmed`), and becomes `pending` once the event is in.
// - A withdrawal the restored log lacks is appended (`restore_cancel`): what the person withdrew
//   stays.
// - An `executed` entry the restored log has confirmed and not executed: its tombstone is appended as
//   `system` (`restore_backfill`), without working the confirmation out again.
// - An `executed` entry the restored log has not even confirmed, some of its sources in it: the
//   confirmation is worked out again on the log (`restored_executed`, due at the event's time), the
//   entry written first (02 §8), and its tombstone appended as a step of its own (`stepsOf`): right
//   after it, or after confirmations and withdrawals of its group that cannot come later
//   (`groupOrder`).
// - None of the deleted source data in the restored log: nothing to delete, no event; the entry is
//   left `executed` (or stays `cancelled`) with the "absent at restore" mark of this restore.
// - Where the registry is one step behind, the log is the truth, as when a tenant opens.
// - Then every position of an `executed` entry is checked to hold no content.
//
// - A whole slot's deletion is made up by the same table in its own form (`slotRestoreStep`,
//   `reapplySlotDeletion`): the privacy deletions of its slot first, its confirmation last; when
//   the restored log has no such slot at all, its confirmation and tombstone at once.
//
// A `pending` deletion whose due time has passed is left pending here, for the run of due
// deletions to carry out.
//
// Re-entry: the flow runs again under the "restore in progress" marker. Each step is found done
// (the log has the confirmation or withdrawal now; the entry has the state and mark) or done again
// with the same result: the confirmation worked out again is a function of the log and the
// deleted sources (03-deletion «An event regenerated on re-entry is the same as the first time»). An erasure's confirmation and
// tombstone are two steps: stopped between them, a re-entry finds the entry `executed` and the
// deletion pending in the log, a row the table answers with the tombstone (`stepsOf`); the
// "restore in progress" marker keeps the tenant from serving, and from its run of due deletions,
// meanwhile.
// A whole slot's confirmation and tombstone commit together: a re-entry finds it executed, or not at
// all.

import type { Instant, Seq } from "@fluxvita/saveslot-contract-core";
import { decisionsDue } from "../apply/confirmation.ts";
import { applyEvents, eventsOf } from "../apply/index.ts";
import { readOperationsCiting } from "../delete/index.ts";
import { appendOperation, readMetaBlocks, readTail } from "../log/log.ts";
import { isMetaBlock } from "../log/verify.ts";
import { loadRsql } from "../rules/index.ts";
import type {
  Anchor,
  AnchorStore,
  BlockPosition,
  DeletionEntry,
  DeletionId,
  ListedDeletionRef,
  TenantId,
} from "../store/anchor.ts";
import { copyEntry } from "../store/anchor-check.ts";
import type { ReadTx, TenantStore, Tx } from "../store/ports.ts";
import { rawContentOf } from "../store/readable-content.ts";
import { WriteError } from "../write/errors.ts";
import { withPositions } from "./clear-left.ts";
import {
  allIdsKnown,
  idsFromConfirmation,
  type SourceInLog,
  sourcesInLog,
  sourcesInLogOf,
} from "./deleted-sources.ts";
import { appendDeletion, GRACE_MS, planWithDerived } from "./deletion.ts";
import { appendCancellation, deletionRow, type SettledAgainListener } from "./deletion-cancel.ts";
import { type DerivedBehindListener, keysDue } from "./deletion-derived.ts";
import { appendTombstone, type ExecutionReason } from "./deletion-execute.ts";
import { type DeletionPlan, planDeletionOf } from "./deletion-plan.ts";
import { entryFromLog, loggedDeletions, slotInRestoredLog } from "./deletion-registry.ts";
import { restoredHighWater } from "./high-water.ts";
import { newNodeId, randomCrockford } from "./ids.ts";
import {
  givenByNobody,
  listedSeqs,
  placesInLog,
  placesNotInLog,
  placesWith,
  withoutPlaces,
} from "./listed-events.ts";
import { failMigrationsOf } from "./migration-build.ts";
import type { LogDeletionState, RegistryState, SettledState } from "./reconcile-deletions.ts";
import { appendRestoredSlotConfirmation, deletionsOf, SLOT_GRACE_MS } from "./slot-deletion.ts";
import { appendRestoredSlotCancellation } from "./slot-deletion-cancel.ts";
import { appendWholeSlotTombstone, type ListedInTombstone } from "./slot-deletion-execute.ts";

/** How much of a deletion's source data the restored log has. */
export type SourcesInLog = "none" | "some";

export type RestoreStep =
  /** Nothing to write. */
  | { readonly kind: "none" }
  /** The registry is behind the log: the log's state is written. */
  | { readonly kind: "set_state"; readonly to: SettledState }
  /** No entry: the log's deletion gets one, as a tenant's opening adds it. */
  | { readonly kind: "add"; readonly state: SettledState }
  /** The confirmation is worked out again and appended. */
  | {
      readonly kind: "confirm";
      readonly origin: "restored_unconfirmed" | "restored_pending";
    }
  /** The withdrawal is appended (`restore_cancel`). */
  | { readonly kind: "cancel" }
  /** Nothing of it in the restored log: the entry takes this state and the mark. */
  | { readonly kind: "mark"; readonly state: "cancelled" | "executed" }
  /** The tombstone is appended (`restore_backfill`), the confirmation as the log has it. */
  | { readonly kind: "tombstone" }
  /**
   * The confirmation is worked out again (`restored_executed`) and its tombstone appended: two
   * steps, made apart (`stepsOf`). A whole slot's (`SlotRestoreStep`), which commit together, says
   * whether the restored log has the slot at all.
   */
  | { readonly kind: "erase"; readonly slotInLog?: boolean }
  /**
   * A combination no timeline leaves: the flow stops, the tenant does not serve. `why`
   * `block_past_upto`: a privacy deletion's step would append an event carrying a block of a slot
   * whose whole-slot confirmation the restored log has, and keeps (03-deletion "When the restored
   * log already has the whole-slot confirmation").
   */
  | { readonly kind: "impossible"; readonly why?: "block_past_upto" };

/**
 * One row of the restore table: the registry's state × what the restored log says of the deletion,
 * and how much of its source data the log has (it decides only the rows where the log has none of
 * the deletion). A whole slot's deletion takes `slotRestoreStep` instead, but where the registry
 * has no entry of it, which this table decides for both kinds.
 */
export function restoreStep(
  registry: RegistryState,
  log: LogDeletionState,
  sources: SourcesInLog,
): RestoreStep {
  switch (registry) {
    case "absent":
      if (log === "none") return { kind: "none" };
      return { kind: "add", state: log };
    case "executed":
      if (log === "executed") return { kind: "none" };
      if (log === "pending") {
        return { kind: "tombstone" };
      }
      if (log === "none") {
        if (sources === "none") return { kind: "mark", state: "executed" };
        return { kind: "erase" };
      }
      // Withdrawn in the log, executed in the registry: a tombstone follows only a pending entry.
      return { kind: "impossible" };
    case "pending":
      if (log === "pending") return { kind: "none" };
      if (log === "none") {
        return sources === "none"
          ? { kind: "mark", state: "executed" }
          : { kind: "confirm", origin: "restored_pending" };
      }
      return { kind: "set_state", to: log };
    case "intent":
      if (log === "none") {
        return sources === "none"
          ? { kind: "mark", state: "executed" }
          : { kind: "confirm", origin: "restored_unconfirmed" };
      }
      return { kind: "set_state", to: log };
    case "cancelled":
      if (log === "pending") return { kind: "cancel" };
      if (log === "cancelled") return { kind: "none" };
      if (log === "none") return { kind: "mark", state: "cancelled" };
      // A tombstone follows only a pending entry.
      return { kind: "impossible" };
  }
}

/**
 * One row of the restore table for a whole slot's deletion (03-deletion «An entry for a whole-slot
 * deletion»; `restoreRowsOf`).
 *
 * A whole slot's entry lists no sources, so the rows a privacy deletion's decide by its sources in
 * the log are decided here by whether the restored log has the slot at all (`slotInLog`,
 * `slotInRestoredLog`). Steps whose names are `RestoreStep`'s mean the same; what the whole-slot
 * form changes is in `reapplySlotDeletion`.
 */
export type SlotRestoreStep =
  | { readonly kind: "none" }
  | { readonly kind: "set_state"; readonly to: SettledState }
  | { readonly kind: "add"; readonly state: SettledState }
  /**
   * The confirmation worked out again in the whole-slot form: `restored_pending` keeps the
   * register's due time, `restored_unconfirmed` gets a new grace period of 7 days from the restore
   * (`SLOT_GRACE_MS`, ./slot-deletion.ts), not a privacy deletion's 24 hours.
   */
  | { readonly kind: "confirm"; readonly origin: "restored_unconfirmed" | "restored_pending" }
  /** The withdrawal appended (`restore_cancel`). */
  | { readonly kind: "cancel" }
  /**
   * No event, the "absent at restore" mark. `cancelled`: with none in the log, whether or not the slot
   * is there, or with a tombstone made up in a log without the slot (`madeUpAbsent`). `executed`: none
   * in the log, whose slot another deletion's tombstone made up so has already; a slot is deleted
   * whole once, and there is nothing of it to delete (`restoreRowsOf`).
   */
  | { readonly kind: "mark"; readonly state: "cancelled" | "executed" }
  /** The tombstone appended (`restore_backfill`), its `upto` the confirmation's in the log. */
  | { readonly kind: "tombstone" }
  /**
   * The confirmation worked out again (`restored_executed`) and its tombstone (`restore_backfill`)
   * in one transaction. `slotInLog` false: the restored log has no such slot at all, for an entry
   * `executed`, `pending` or `intent` alike; the confirmation's `upto` is its own `seq`, and the
   * entry becomes `executed` after the commit.
   */
  | { readonly kind: "erase"; readonly slotInLog: boolean }
  | { readonly kind: "impossible" };

/** `slotRestoreStep`'s kinds that write an event or a mark: what `reapplySlotDeletion` makes. */
export type SlotBackfillStep = Extract<
  SlotRestoreStep,
  { readonly kind: "confirm" | "cancel" | "mark" | "tombstone" | "erase" }
>;

/**
 * The row of the restore table for a whole slot's deletion (`SlotRestoreStep`; 03-deletion «An entry
 * for a whole-slot deletion»): the registry's state × what the restored log says of the deletion,
 * and whether the restored log has the slot at all. Pure.
 */
export function slotRestoreStep(
  registry: RegistryState,
  log: LogDeletionState,
  slotInLog: boolean,
): SlotRestoreStep {
  switch (registry) {
    case "absent":
      return log === "none" ? { kind: "none" } : { kind: "add", state: log };
    case "executed":
      if (log === "executed") return { kind: "none" };
      if (log === "pending") return { kind: "tombstone" };
      if (log === "none") return { kind: "erase", slotInLog };
      return { kind: "impossible" };
    case "pending":
      if (log === "pending") return { kind: "none" };
      if (log === "none") {
        return slotInLog
          ? { kind: "confirm", origin: "restored_pending" }
          : { kind: "erase", slotInLog: false };
      }
      return { kind: "set_state", to: log };
    case "intent":
      if (log === "none") {
        return slotInLog
          ? { kind: "confirm", origin: "restored_unconfirmed" }
          : { kind: "erase", slotInLog: false };
      }
      return { kind: "set_state", to: log };
    case "cancelled":
      if (log === "pending") return { kind: "cancel" };
      if (log === "cancelled") return { kind: "none" };
      if (log === "none") return { kind: "mark", state: "cancelled" };
      return { kind: "impossible" };
  }
}

/** What step 4 made up of one whole slot's deletion (`DeletionsReapplied.slots`). */
export interface SlotReapplied {
  readonly deletion: DeletionId;
  /** Its slot (`sl_…`), from its register entry. */
  readonly slotId: string;
  /**
   * What was made up: `confirmed` (the confirmation worked out again, the deletion pending again),
   * `executed` (a tombstone, or the confirmation and a tombstone), `cancelled` (`restore_cancel`),
   * `marked` (nothing of it in the restored log to delete or withdraw). The deletion is also in
   * the list of `DeletionsReapplied` of the same name.
   */
  readonly did: "confirmed" | "executed" | "cancelled" | "marked";
  /** False: the restored log had no such slot at all (the backup is older than the slot). */
  readonly slotInLog: boolean;
  /**
   * With `confirmed`: its due time, the register's for `restored_pending`, 7 days from the restore
   * for `restored_unconfirmed` (a deletion the person may not know of, to be seen in
   * `slots.list_deletions` and cancelled there).
   */
  readonly dueAt?: Instant;
  /**
   * With `executed`: the privacy deletions of its list the tombstone lists as `executed`, whose
   * register entries this step wrote `executed` with no event of their own (03-deletion "Only when
   * the whole-slot entry is `executed`"), in the list's order. They are counted in the reapplied
   * `executed` list as well, so the report misses none; this field says which whole-slot deletion
   * carried them out.
   */
  readonly alsoExecuted?: readonly DeletionId[];
}

/**
 * Makes up whole slot deletion `entry` in the restored log by `step` (03-deletion «An entry for a
 * whole-slot deletion»; 09-event-format «Deleting a whole slot»), in step 4 of the restore flow.
 *
 * The events are of the whole-slot form, `system`, and nothing is worked out again (no result, no
 * restatement): a confirmation at `v` = 2 of the same shape as a live one: it closes the slot's open
 * items as a live confirmation does (`superseded_items`), so a cancellation can restore them; its
 * `max_ids` worked out on the restored log by the function a live confirmation uses; its list
 * (`deletions`) every other deletion of the slot the log has then (`withListOfLog`); `upto` the operation's last event,
 * as live: its own `seq` when it closes no item, as where the slot is not in the restored log
 * (`appendRestoredSlotConfirmation`). A tombstone at `v` = 2, `trigger: "restore_backfill"`,
 * `target.reason: "restore_backfill"`, its `upto` taken from the confirmation event in the log,
 * never from the register; it lists each deletion of the register entry's list
 * (`tombstoneSlotAgain`). As a
 * privacy deletion's (02 §8), the register is written first for a confirmation (`intent` ×
 * none: the new due time and this restore's count, then the event; the entry `pending` after the
 * commit) and after the log for a tombstone; with `erase` and the slot absent from the restored
 * log, the confirmation and tombstone commit together and the entry, then the listed privacy
 * deletions not `cancelled`, become `executed` after, each that was not really carried out with the
 * "absent at restore" mark and its due time as it was. `mark` writes
 * the entry `cancelled` with this restore's count as its mark, no event.
 *
 * Order, which the caller keeps (03-deletion "Other deletions in the same slot, and the order of the
 * backfill"): the privacy deletions of the slot are made up first, each by its own row (but none of
 * them when the whole-slot entry is `executed`: the tombstone lists them), the whole-slot
 * confirmation last; within a slot, the cancellation of an earlier whole-slot deletion before the
 * confirmation of a later one. When the restored log has the confirmation already, a privacy
 * deletion of the slot that needs an event carrying a block of the slot after it is refused
 * (`registry_log_impossible`, its `kind` naming that case): no block is written past `upto`. The
 * restore's own order search (`trialDeletions`) keeps this order for a whole slot's steps: the slot's
 * privacy deletions first, its confirmation last. Re-entry finds each step done by the
 * same table. After step 4, the check that nothing executed holds content covers, for a whole
 * slot's entry, every data block of the slot up to its confirmation's `upto`.
 *
 * Returns what it made up, or undefined when a re-entry finds it made already.
 */
export async function reapplySlotDeletion(
  o: {
    readonly store: TenantStore;
    readonly anchor: AnchorStore;
    readonly tenant: TenantId;
    readonly now: Instant;
    /** The count of this restore's `tenant.restored`: the mark's, and an `intent` entry's. */
    readonly restoreCount: number;
  },
  entry: DeletionEntry,
  step: SlotBackfillStep,
): Promise<SlotReapplied | undefined> {
  const slotId = entry.slotId;
  if (slotId === undefined)
    throw new RestoreDeletionsError("registry_log_impossible", [entry.deletion]);
  const id = entry.deletion;
  const made = (r: Omit<SlotReapplied, "deletion" | "slotId">): SlotReapplied => ({
    deletion: id,
    slotId,
    ...r,
  });
  switch (step.kind) {
    case "mark":
      await o.anchor.putDeletion(o.tenant, {
        ...unmarked(entry),
        state: step.state,
        absentAtRestore: o.restoreCount,
      });
      return made({
        did: "marked",
        slotInLog: await o.store.read((tx) => slotInRestoredLog(tx, slotId)),
      });
    case "cancel": {
      const seq = await o.store.write((tx) => appendRestoredSlotCancellation(tx, id, o.now));
      if (entry.absentAtRestore !== undefined)
        await o.anchor.putDeletion(o.tenant, unmarked(entry));
      return seq === undefined ? undefined : made({ did: "cancelled", slotInLog: true });
    }
    case "confirm": {
      const dueAt = dueAtOf(entry, step.origin, o.now, o.restoreCount, SLOT_GRACE_MS);
      const written = await o.store.write(async (tx) => {
        if ((await deletionRow(tx, id)) !== undefined) return undefined;
        await readyToFreeze(tx, slotId, id, o.now);
        // The register first, with the seq the event gets (under this lock, the tail's next).
        const next: DeletionEntry = {
          ...unmarked(await withListOfLog(tx, entry)),
          dueAt,
          confirmedSeq: (((await readTail(tx))?.seq ?? 0) + 1) as Seq,
          ...(step.origin === "restored_unconfirmed" ? { confirmedAtRestore: o.restoreCount } : {}),
        };
        await o.anchor.putDeletion(o.tenant, next);
        await confirmSlotAgain(tx, next, step.origin, dueAt, o.now);
        return next;
      });
      if (written === undefined) return undefined;
      // Committed: an `intent` entry is pending now; a failure here is left to the re-entry, which
      // finds `intent` × pending.
      if (written.state === "intent") {
        await o.anchor.putDeletion(o.tenant, unmarked({ ...written, state: "pending" }));
      }
      return made({ did: "confirmed", slotInLog: true, dueAt: dueAt as Instant });
    }
    case "tombstone": {
      if (entry.absentAtRestore !== undefined)
        await o.anchor.putDeletion(o.tenant, unmarked(entry));
      const all = (await o.anchor.read(o.tenant)).deletions;
      const done = await o.store.write((tx) => tombstoneSlotAgain(tx, entry, all, o.now));
      if (done === undefined) return undefined;
      await listedExecuted(o, done.alsoExecuted, false);
      return made({ did: "executed", slotInLog: true, alsoExecuted: done.alsoExecuted });
    }
    case "erase": {
      const all = (await o.anchor.read(o.tenant)).deletions;
      // Nothing of it to carry out here, and not carried out before: marked, its due time kept, for a
      // later restore from a backup that has the slot (03-deletion «Absent at restore»).
      const absent = !step.slotInLog && notCarriedOut(entry);
      const done = await o.store.write(async (tx) => {
        if ((await deletionRow(tx, id)) !== undefined) return undefined;
        await readyToFreeze(tx, slotId, id, o.now);
        // The entry keeps its state and due time (one marked by an earlier restore is `pending`
        // until the mark is written again, so that a stop here does not leave it as carried out); it
        // records the confirmation made now (02 §8, as a privacy deletion's erasure), written before
        // the events commit.
        const whole = await withListOfLog(tx, entry);
        await o.anchor.putDeletion(o.tenant, {
          ...unmarked(whole),
          ...(absent && whole.state === "executed" ? { state: "pending" as const } : {}),
          confirmedSeq: (((await readTail(tx))?.seq ?? 0) + 1) as Seq,
        });
        await confirmSlotAgain(tx, whole, "restored_executed", o.now, o.now);
        return tombstoneSlotAgain(tx, whole, all, o.now);
      });
      if (done === undefined) return undefined;
      // Committed: the entry `executed` (an `intent` or `pending` one whose slot the restored log
      // lacks; the log written first, 03-deletion «The restored log has no such slot at all»), then
      // the privacy deletions the tombstone carried out with it. A failure here is left to the
      // re-entry: `pending` × executed is corrected by the table.
      const now = (await o.anchor.read(o.tenant)).deletions.find((e) => e.deletion === id);
      if (now !== undefined && now.state !== "executed")
        await o.anchor.putDeletion(o.tenant, {
          ...unmarked(now),
          state: "executed",
          ...(absent ? { absentAtRestore: o.restoreCount } : {}),
        });
      await listedExecuted(o, done.alsoExecuted, absent);
      return made({ did: "executed", slotInLog: step.slotInLog, alsoExecuted: done.alsoExecuted });
    }
  }
}

/**
 * Register entry `entry` of a whole slot's deletion, its list with what the log side has in `tx`
 * added (03-deletion «Where the list comes from»): its own deletions in their order, then the slot's
 * others the log has. One the entry lacks was not in the log when the slot was confirmed (restored
 * to before it), and is now that a later restore put back a backup with it. Before the entry is
 * written and its confirmation made up.
 */
async function withListOfLog(tx: ReadTx, entry: DeletionEntry): Promise<DeletionEntry> {
  const own = entry.deletions ?? [];
  const has = new Set<string>(own.map((d) => d.deletion));
  const more = (await deletionsOf(tx, entry.slotId as string))
    .filter((d) => !has.has(d.id) && d.id !== entry.deletion)
    .map((d) => ({ deletion: d.id, kind: d.kind }) as ListedDeletionRef);
  return more.length === 0 ? entry : { ...entry, deletions: [...own, ...more] };
}

/**
 * A whole slot's confirmation made up in `tx` (`appendRestoredSlotConfirmation`). The event lists
 * every other deletion of the slot the log side has now, as a live one does, the ones this restore
 * made up before it among them. One of the entry's list the restored log lacks (marked "absent at restore") is left out: the due execution and an import's
 * tombstone go by the event's list, and find each deletion it lists in the log. The entry keeps it,
 * for a later restore from a backup whose log has it.
 */
async function confirmSlotAgain(
  tx: Tx,
  entry: DeletionEntry,
  origin: "restored_unconfirmed" | "restored_pending" | "restored_executed",
  dueAt: string,
  now: Instant,
): Promise<Seq> {
  const slot = entry.slotId as string;
  const logged = await deletionsOf(tx, slot);
  const r = await appendRestoredSlotConfirmation(tx, {
    id: entry.deletion,
    slot,
    dueAt,
    origin,
    list: logged.map((d) => ({ deletion: d.id, kind: d.kind }) as ListedDeletionRef),
    now,
  });
  return r.seq;
}

/**
 * A slot frozen by another whole slot's deletion pending in the restored log takes no second
 * confirmation (`apply` would stop): the order of the steps put that deletion's withdrawal first, or
 * no timeline leaves this (`registry_log_impossible`). Also a privacy deletion's confirmation or
 * withdrawal made again in a frozen slot: it would carry a block past that deletion's `upto`.
 */
async function notFrozenByAnother(tx: ReadTx, slot: string, id: string): Promise<void> {
  const r = await tx.query<{ frozen_by: string | null }>(
    "SELECT frozen_by FROM slots WHERE id = $1",
    [slot],
  );
  const by = r.rows[0]?.frozen_by;
  if (by !== undefined && by !== null && by !== id)
    throw new RestoreDeletionsError("registry_log_impossible", [id as DeletionId]);
}

/**
 * What comes before a whole slot's confirmation made up in `tx`, with or without its tombstone: the
 * slot is not frozen by another (`notFrozenByAnother`), and a migration of it the restored log has
 * started ends as failed (`failMigrationsOf`; 03-deletion «An entry for a whole-slot deletion»). A
 * live confirmation is refused while a migration is in progress; here there is no one to wait for,
 * and left started it would be built at the next opening, in the frozen slot, its blocks past the
 * confirmation's `upto`. Before the `seq` of the confirmation is worked out.
 */
async function readyToFreeze(tx: Tx, slot: string, id: string, now: Instant): Promise<void> {
  await notFrozenByAnother(tx, slot, id);
  await failMigrationsOf(tx, slot, now);
}

/**
 * The tombstone of whole slot deletion `entry`, pending in the restored log, appended in `tx`
 * (`restore_backfill`; 09-event-format «Deleting a whole slot»): its `upto`, `max_ids` and
 * `confirmed` from its confirmation in the log, never from the register; one `deletions/<k>` for each
 * deletion the register entry lists, in its order, ID and kind from the list, state from that
 * deletion's own entry (`all`): `cancelled` as it is, any other state `executed` (a privacy deletion
 * carried out with the slot); confirmation `seq` and due time from the log where it has that
 * deletion, else from the entry. A listed deletion the register lacks
 * is taken as the log has it; one neither has, or a whole slot's listed not `cancelled`, is a
 * combination no timeline leaves. Undefined when the log has the deletion no longer pending
 * (carried out since the rows were read).
 */
async function tombstoneSlotAgain(
  tx: Tx,
  entry: DeletionEntry,
  all: readonly DeletionEntry[],
  now: Instant,
): Promise<{ readonly seq: Seq; readonly alsoExecuted: DeletionId[] } | undefined> {
  const r = await tx.query<{
    state: string;
    due_at: string;
    confirmed_seq: unknown;
    slot_id: string | null;
  }>(
    "SELECT state, due_at, confirmed_seq, slot_id FROM deletions WHERE id = $1 AND kind = 'slot'",
    [entry.deletion],
  );
  const row = r.rows[0];
  if (row === undefined || row.state !== "pending") return undefined;
  const confirmed = Number(row.confirmed_seq) as Seq;
  const meta = (await readMetaBlocks(tx, [confirmed])).get(confirmed);
  const upto = (meta?.get("target") as { upto?: unknown } | undefined)?.upto;
  const maxIds = meta?.get("max_ids");
  if (row.slot_id === null || typeof upto !== "number" || maxIds === undefined) {
    throw new RestoreDeletionsError("registry_log_impossible", [entry.deletion]);
  }
  const list = entry.deletions ?? [];
  const logged =
    list.length === 0
      ? new Map<string, { state: string; due_at: string; confirmed_seq: unknown }>()
      : new Map(
          (
            await tx.query<{ id: string; state: string; due_at: string; confirmed_seq: unknown }>(
              "SELECT id, state, due_at, confirmed_seq FROM deletions WHERE id = ANY($1)",
              [list.map((d) => d.deletion)] as never,
            )
          ).rows.map((x) => [x.id, x]),
        );
  const listed = list.map((d): ListedInTombstone => {
    const e = all.find((x) => x.deletion === d.deletion);
    const l = logged.get(d.deletion);
    const state = e?.state ?? l?.state;
    if (state === undefined || (d.kind === "slot" && state !== "cancelled"))
      throw new RestoreDeletionsError("registry_log_impossible", [entry.deletion]);
    return {
      deletion: d.deletion,
      kind: d.kind,
      // The log's own where it has the deletion: a replay takes these from the tombstone, and its
      // row in the live table keeps what its confirmation said.
      seq: l !== undefined ? Number(l.confirmed_seq) : (e as DeletionEntry).confirmedSeq,
      due_at: l !== undefined ? l.due_at : (e as DeletionEntry).dueAt,
      state: state === "cancelled" ? "cancelled" : "executed",
    };
  });
  const seq = await appendWholeSlotTombstone(tx, {
    id: entry.deletion,
    slot: row.slot_id,
    now,
    upto: upto as Seq,
    confirmed: { seq: confirmed, due_at: row.due_at },
    maxIds,
    listed,
    why: RESTORE_BACKFILL,
  });
  return {
    seq,
    alsoExecuted: listed
      .filter((b) => b.kind === "privacy" && b.state === "executed")
      .map((b) => b.deletion as DeletionId),
  };
}

/**
 * After a whole slot's tombstone committed: the privacy deletions it lists `executed` have their
 * entries `executed` (03-deletion "Only when the whole-slot entry is `executed`"), with no "absent at
 * restore" mark; but where the slot was `absent` from the restored log and not carried out, those not
 * carried out before it get the mark, as the slot's entry («The restored log has no such slot at
 * all»).
 */
async function listedExecuted(
  o: {
    readonly anchor: AnchorStore;
    readonly tenant: TenantId;
    readonly restoreCount: number;
  },
  ids: readonly DeletionId[],
  absent: boolean,
): Promise<void> {
  if (ids.length === 0) return;
  const entries = (await o.anchor.read(o.tenant)).deletions;
  for (const id of ids) {
    const e = entries.find((x) => x.deletion === id);
    if (e !== undefined && notCarriedOut(e))
      await o.anchor.putDeletion(o.tenant, {
        ...unmarked(e),
        state: "executed",
        ...(absent ? { absentAtRestore: o.restoreCount } : {}),
      });
  }
}

/** One deletion's row of the restore table, as the registry and the restored log have it now. */
export interface RestoreRow {
  readonly deletion: DeletionId;
  readonly registry: RegistryState;
  readonly log: LogDeletionState;
  readonly step: RestoreStep;
  /**
   * A whole slot's deletion: its slot (`sl_…`). Its step
   * is `slotRestoreStep`'s, made by `reapplySlotDeletion`.
   */
  readonly slotId?: string;
  /**
   * A deletion listed by whole slot deletion `coveredBy`, whose step carries that one out
   * (`tombstone`, `erase`): no step of its own (`none`); that tombstone lists it (03-deletion "Only
   * when the whole-slot entry is `executed`", «The restored log has no such slot at all»). A
   * privacy deletion's entry is written `executed` after it, unless `cancelled`; an earlier
   * whole-slot deletion's, withdrawn and not in the restored log, is left as it is, unmarked.
   */
  readonly coveredBy?: DeletionId;
  /**
   * A privacy deletion's confirmation, erasure or withdrawal, where the registry or the log has a
   * whole slot's deletion: the slot its step writes in (its sources' in the restored log, or its
   * confirmation's). Its step comes after the withdrawal of a whole-slot deletion that freezes that
   * slot (`restoreRowsOf`, `groupOrder`). Also an erasure's tombstone left by a restore stopped
   * between its two steps (`part`), as its first run had it.
   */
  readonly inSlot?: string;
  /**
   * Of an `erase` row's two steps (`stepsOf`), which this is: the confirmation worked out again, or
   * its tombstone. On a `tombstone` row, `tombstone` when the log's confirmation is one an erasure
   * made (`restored_executed`), its tombstone not yet appended: a restore stopped between the two
   * (`restoreRowsOf`). Absent otherwise.
   */
  readonly part?: "confirmation" | "tombstone";
  /**
   * The restored log has it `executed` only as made up in a log without its slot
   * (`madeUpAbsent`): its entry keeps the "absent at restore" mark, or gets it.
   */
  readonly madeUpAbsent?: true;
  /**
   * The registry has it carried out or pending and the log has nothing of it but source data with a
   * `seq` of the entry's, whose ID the entry does not have (an earlier release wrote it): it may be
   * another's. Confirmed again as pending with a new grace period, to be withdrawn if it is, never
   * carried out at once (03-deletion «Source data is recognized by its ID»).
   */
  readonly unsure?: true;
}

/**
 * The steps of `rows`, in their order: each row one step, but a privacy deletion's `erase` row two,
 * its confirmation worked out again, then its tombstone. Live never confirms or withdraws a deletion
 * on a row once a deletion of it was carried out, so every confirmation and withdrawal of a row comes
 * before its tombstones; made in one step, the confirmation of a second deletion carried out on the
 * same row would always come after the first one's tombstone, and be refused. As two steps the
 * search may put the tombstone after the group's other confirmations and withdrawals, as it does a
 * tombstone the restored log lacks alone (`groupOrder`), once the orders that keep the two together
 * are refused. A whole slot's erasure stays one step: its two events commit together
 * (`reapplySlotDeletion`).
 *
 * Stopped between the two, a re-entry finds the entry `executed` and the deletion pending in the
 * log, its confirmation `restored_executed`: its row is then a `tombstone` marked as an erasure's
 * second step (`restoreRowsOf`), in the same place among the steps, with its confirmation made, as
 * in the try the first run made at that point.
 *
 * Not covered: the confirmations, worked out again or not, keep the registry's order among
 * themselves. Where the registry lists a deletion before one of the same row live confirmed before
 * it (as an entry the opening of a tenant added back), the later one's confirmation is worked out
 * with the other pending, which live never did, whether or not the two were carried out: the items
 * it opens and closes may differ from live's; where it falls in a shape this version refuses, the
 * restore is refused as a whole, changing nothing. The search does not put confirmations in
 * another order.
 */
export function stepsOf(rows: readonly RestoreRow[]): RestoreRow[] {
  return rows.flatMap((r) =>
    r.step.kind === "erase" && r.slotId === undefined
      ? [
          { ...r, part: "confirmation" as const },
          { ...r, part: "tombstone" as const },
        ]
      : [r],
  );
}

/** Why the confirmation at `seq` was appended (09 §5.9 `target.origin`). */
async function originOf(tx: ReadTx, seq: Seq): Promise<unknown> {
  const r = await tx.query<{ body: string | null }>(
    "SELECT body FROM log_content WHERE seq = $1 AND path = 'target'",
    [seq],
  );
  const body = r.rows[0]?.body;
  return body === null || body === undefined
    ? undefined
    : (JSON.parse(body) as { origin?: unknown }).origin;
}

/**
 * The registry's entries as the restore table takes them (03-deletion «Absent at restore», "A
 * further restore"): a deletion an earlier restore marked was only written `executed`, not carried
 * out, so it is `pending` where it is not due by `asOf`, or where the restored log has it withdrawn
 * (`withdrawn`). First the whole slots'; then the privacy deletions', but those a whole slot's entry
 * still `executed` lists: its tombstone carries them out. Not one the restored log has as made up in
 * a log without its slot (`absent`, `madeUpAbsent`): that log has nothing of it either. The mark stays
 * on it here; the step that writes the entry drops it. `asOf`: when this restore began (`restoreTenant`
 * takes it from its `tenant.restored`), so that one taken up later takes the entries the same.
 */
function restoreEntries(
  entries: readonly DeletionEntry[],
  asOf: Instant,
  withdrawn: ReadonlySet<string>,
  absent: ReadonlySet<string>,
): DeletionEntry[] {
  const pendingAgain = (e: DeletionEntry): boolean =>
    e.state === "executed" &&
    e.absentAtRestore !== undefined &&
    !absent.has(e.deletion) &&
    (Date.parse(e.dueAt) > Date.parse(asOf) || withdrawn.has(e.deletion));
  const withSlot = new Set<string>(
    entries
      .filter((e) => e.state === "executed" && !(e.slotId !== undefined && pendingAgain(e)))
      .flatMap((e) => (e.deletions ?? []).map((d) => d.deletion)),
  );
  return entries.map((e) =>
    pendingAgain(e) && (e.slotId !== undefined || !withSlot.has(e.deletion))
      ? { ...e, state: "pending" }
      : e,
  );
}

/**
 * Whether entry `e` was not really carried out, as far as the register knows: not `executed` yet, or
 * `executed` by a restore alone (its "absent at restore" mark).
 */
const notCarriedOut = (e: DeletionEntry): boolean =>
  e.state !== "executed" || e.absentAtRestore !== undefined;

/**
 * The deletions the restored log has `executed` though they were not carried out: a whole slot's
 * that an earlier run or restore made up in a log without the slot (`erase`, `slotInLog` false: the
 * log has no event of the slot but those of deletions), and the deletions it lists that were not
 * carried out before it. Their entries are `executed` with the mark, or `cancelled` where they were
 * withdrawn since, on a log that had the slot (03-deletion «The restored log has no such slot at
 * all»).
 */
async function madeUpAbsent(
  tx: ReadTx,
  entries: readonly DeletionEntry[],
  logged: ReadonlyMap<string, LogDeletionState>,
): Promise<Set<string>> {
  const whole = entries.filter(
    (e) => e.slotId !== undefined && notCarriedOut(e) && logged.get(e.deletion) === "executed",
  );
  const byId = new Map(entries.map((e) => [e.deletion as string, e]));
  const out = new Set<string>();
  for (const w of whole) {
    if (await slotInRestoredLog(tx, w.slotId as string)) continue;
    out.add(w.deletion);
    for (const d of w.deletions ?? []) {
      const e = byId.get(d.deletion);
      if (e !== undefined && notCarriedOut(e) && logged.get(d.deletion) === "executed")
        out.add(d.deletion);
    }
  }
  return out;
}

/**
 * Every deletion's row of the restore table, the registry's entries in their order, then the log's
 * deletions the registry has no entry for. A whole slot's entry takes its row from `slotRestoreStep`; then (03-deletion "Other deletions in the same
 * slot, and the order of the backfill"):
 *
 * - the privacy deletions a whole slot's tombstone or erasure here lists have no step of their own
 *   (`coveredBy`), nor has an earlier whole-slot deletion it lists that the restored log lacks;
 * - a privacy deletion's confirmation, erasure or withdrawal in a slot whose whole-slot confirmation
 *   the restored log has pending, and keeps (no withdrawal of it here), is a combination no timeline
 *   leaves (`impossible`, `block_past_upto`): no block is written past its `upto`;
 * - a whole slot's withdrawal comes before every confirmation, erasure or withdrawal of a privacy
 *   deletion in the slot it freezes (`inSlot`), listed by it or not: on a frozen slot they are
 *   refused;
 * - a whole slot's confirmation or erasure comes after every step of the privacy deletions it lists
 *   and after every withdrawal of another whole-slot deletion of its slot: it is moved after the
 *   last of them, where the registry has it before (the registry's order is that of the
 *   confirmations, so this keeps it as it is but where an entry was added out of order).
 */
export async function restoreRowsOf(
  store: TenantStore,
  anchor: AnchorStore,
  tenant: TenantId,
  asOf: Instant,
): Promise<RestoreRow[]> {
  return store.read(async (tx) => {
    const all = await loggedDeletions(tx);
    const withdrawnInLog = new Set(all.filter((d) => d.state === "cancelled").map((d) => d.id));
    const logged = new Map<string, LogDeletionState>(all.map((d) => [d.id, d.state]));
    const stored = (await anchor.read(tenant)).deletions;
    const absent = await madeUpAbsent(tx, stored, logged);
    const entries = restoreEntries(stored, asOf, withdrawnInLog, absent);
    const slotWide = new Set(all.filter((d) => d.kind === "slot").map((d) => d.id));
    const slotOfLog = await wholeSlotsOf(tx);
    const confirmedAt = new Map(all.map((d) => [d.id, d.confirmedSeq]));
    // The slots the log has a whole-slot tombstone of: no other deletion of one is made up there.
    const deletedWhole = new Set(
      all
        .filter((d) => d.kind === "slot" && d.state === "executed")
        .flatMap((d) => slotOfLog.get(d.id) ?? []),
    );
    /** Withdrawn, and carried out in the log only as made up without its slot: marked, no event. */
    const keptWithdrawn = (e: DeletionEntry): boolean =>
      e.state === "cancelled" && absent.has(e.deletion);
    let rows: RestoreRow[] = [];
    const sources = await sourcesInLogOf(
      tx,
      entries.filter((e) => (e.kind as string) !== "slot"),
    );
    for (const e of entries) {
      const log = logged.get(e.deletion) ?? "none";
      const wholeSlot = (e.kind as string) === "slot" || slotWide.has(e.deletion);
      if (wholeSlot) {
        const slotId = e.slotId ?? slotOfLog.get(e.deletion);
        rows.push({
          deletion: e.deletion,
          registry: e.state,
          log,
          step:
            slotId === undefined
              ? { kind: "impossible" }
              : keptWithdrawn(e)
                ? { kind: "mark", state: "cancelled" }
                : log === "none" && deletedWhole.has(slotId)
                  ? { kind: "mark", state: e.state === "cancelled" ? "cancelled" : "executed" }
                  : slotRestoreStep(e.state, log, await slotInRestoredLog(tx, slotId)),
          ...(slotId !== undefined ? { slotId } : {}),
          ...(absent.has(e.deletion) ? { madeUpAbsent: true as const } : {}),
        });
        continue;
      }
      const found = sources.get(e.deletion) ?? [];
      // Taken for the entry's by the `seq` alone: not carried out on that, but given a grace period.
      // One a whole slot's tombstone made here lists has no step of its own (`covered` below).
      const unsure =
        log === "none" &&
        (e.state === "executed" || e.state === "pending") &&
        found.some((x) => !x.byId);
      const step: RestoreStep = keptWithdrawn(e)
        ? { kind: "mark", state: "cancelled" }
        : unsure
          ? { kind: "confirm", origin: "restored_unconfirmed" }
          : restoreStep(e.state, log, found.length > 0 ? "some" : "none");
      // An erasure stopped between its two steps (`stepsOf`): the tombstone left is its second.
      const second =
        step.kind === "tombstone" &&
        (await originOf(tx, confirmedAt.get(e.deletion) as Seq)) === "restored_executed";
      rows.push({
        deletion: e.deletion,
        registry: unsure ? "pending" : e.state,
        log,
        step,
        ...(unsure ? { unsure: true as const } : {}),
        ...(second ? { part: "tombstone" as const } : {}),
        ...(absent.has(e.deletion) ? { madeUpAbsent: true as const } : {}),
      });
    }
    const listed = new Set<string>(entries.map((e) => e.deletion));
    for (const [id, state] of [...logged].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      if (listed.has(id)) continue;
      const slotId = slotWide.has(id) ? slotOfLog.get(id) : undefined;
      rows.push({
        deletion: id as DeletionId,
        registry: "absent",
        log: state,
        step: restoreStep("absent", state, "none"),
        ...(slotId !== undefined ? { slotId } : {}),
      });
    }
    const byId = new Map(entries.map((e) => [e.deletion as string, e]));
    const listOf = (r: RestoreRow) =>
      new Set((byId.get(r.deletion)?.deletions ?? []).map((d) => d.deletion as string));
    // The deletions a whole slot's tombstone made here lists, no step of their own: its privacy
    // deletions, and an earlier whole-slot deletion of the slot withdrawn that the restored log has
    // nothing of (it would be marked absent, while the tombstone lists it `cancelled`). One the
    // restored log has pending keeps its withdrawal, which comes before this one's confirmation.
    const covered = new Map<string, DeletionId>();
    for (const r of rows) {
      if (r.slotId === undefined || (r.step.kind !== "tombstone" && r.step.kind !== "erase"))
        continue;
      for (const d of byId.get(r.deletion)?.deletions ?? []) covered.set(d.deletion, r.deletion);
    }
    rows = rows.map((r) => {
      const by = covered.get(r.deletion);
      if (by === undefined) return r;
      const k = r.step.kind;
      const covers = r.slotId === undefined ? k !== "impossible" && k !== "add" : k === "mark";
      return covers ? { ...r, step: { kind: "none" }, coveredBy: by } : r;
    });
    // The slots frozen in the restored log by a whole slot's deletion this restore does not withdraw.
    const withdrawn = new Set(
      rows.filter((r) => r.slotId !== undefined && r.step.kind === "cancel").map((r) => r.deletion),
    );
    const frozen = new Set(
      all
        .filter((d) => d.kind === "slot" && d.state === "pending" && !withdrawn.has(d.id as never))
        .flatMap((d) => slotOfLog.get(d.id) ?? []),
    );
    // The slot each privacy deletion's step writes in, where a whole slot's deletion is about.
    if (rows.some((r) => r.slotId !== undefined)) {
      const next: RestoreRow[] = [];
      for (const r of rows) {
        const k = r.step.kind;
        const second = r.part === "tombstone";
        if (
          r.slotId !== undefined ||
          (k !== "confirm" && k !== "erase" && k !== "cancel" && !second)
        ) {
          next.push(r);
          continue;
        }
        const slot =
          k === "cancel" || second
            ? (await deletionRow(tx, r.deletion))?.slot
            : sources.get(r.deletion)?.[0]?.slot;
        if (slot !== undefined && frozen.has(slot) && !second) {
          next.push({ ...r, step: { kind: "impossible", why: "block_past_upto" } });
        } else next.push(slot === undefined ? r : { ...r, inSlot: slot });
      }
      rows = next;
    }
    // A whole slot's withdrawal before every privacy deletion's step in the slot it freezes
    // (03-deletion "Within a slot": a confirmation or withdrawal on a frozen slot is refused).
    for (const w of [...rows]) {
      if (w.slotId === undefined || w.step.kind !== "cancel") continue;
      const at = rows.indexOf(w);
      const first = rows.findIndex((r) => r.inSlot === w.slotId);
      if (first !== -1 && first < at) {
        rows.splice(at, 1);
        rows.splice(first, 0, w);
      }
    }
    // A whole slot's confirmation or erasure after the steps it must follow.
    for (const w of [...rows]) {
      if (w.slotId === undefined || (w.step.kind !== "confirm" && w.step.kind !== "erase"))
        continue;
      const members = listOf(w);
      const at = rows.indexOf(w);
      let last = at;
      rows.forEach((r, i) => {
        if (i <= at || !APPENDS.has(r.step.kind)) return;
        const before =
          (r.slotId === undefined && members.has(r.deletion)) ||
          (r.slotId === w.slotId && r.step.kind === "cancel");
        if (before) last = i;
      });
      if (last > at) {
        rows.splice(at, 1);
        rows.splice(last, 0, w);
      }
    }
    return rows;
  });
}

/** The log's whole slots' deletions, by ID: their slots. */
async function wholeSlotsOf(tx: ReadTx): Promise<Map<string, string>> {
  const r = await tx.query<{ id: string; slot_id: string | null }>(
    "SELECT id, slot_id FROM deletions WHERE kind = 'slot'",
  );
  return new Map(r.rows.flatMap((x) => (x.slot_id === null ? [] : [[x.id, x.slot_id]])));
}

/** Why the restore flow stops at its deletions. */
export class RestoreDeletionsError extends Error {
  override readonly name = "RestoreDeletionsError";
  readonly code: "registry_log_impossible" | "positions_not_cleared";
  /** The deletions concerned, in the registry's order. */
  readonly deletions: readonly DeletionId[];
  /** For `registry_log_impossible`, the case where it has a name (`block_past_upto`). */
  readonly kind: string | undefined;
  constructor(
    code: RestoreDeletionsError["code"],
    deletions: readonly DeletionId[],
    kind?: string,
  ) {
    super(
      code === "registry_log_impossible"
        ? "the deletion registry and the restored log have a combination no timeline leaves"
        : "an executed deletion's content is still in the log after the restore",
    );
    this.code = code;
    this.deletions = deletions;
    this.kind = kind;
  }
}

/**
 * What step 4 did, each list in the order made: the registry's, but a whole slot's confirmation
 * after the steps of its slot it follows (`restoreRowsOf`), and the order the trial found.
 */
export interface DeletionsReapplied {
  /** Confirmations worked out again and appended. */
  readonly confirmed: readonly DeletionId[];
  /** Executed deletions carried out again: a tombstone, or the confirmation and a tombstone. */
  readonly executed: readonly DeletionId[];
  /** Withdrawals appended. */
  readonly cancelled: readonly DeletionId[];
  /** Entries given the "absent at restore" mark of this restore. */
  readonly marked: readonly DeletionId[];
  /** Entries corrected or added from the log. */
  readonly corrected: readonly DeletionId[];
  /**
   * The whole slots' deletions among the confirmed, executed, cancelled and marked, with what was
   * made up of each (`SlotReapplied`), in the order they were made. The privacy deletions a whole
   * slot's tombstone carried out with it are in `executed` too (`alsoExecuted`).
   */
  readonly slots: readonly SlotReapplied[];
  /** Blocks executed deletions had to clear that are still in the restored log; absent: none. */
  readonly left?: LeftInLog;
}

/**
 * How many blocks the register lists for an executed deletion are still in the restored log, whose
 * own confirmation, an earlier release's, does not list them (`stillDue`): group keys of derived
 * tables, and hashes of decisions. Numbers only.
 */
export interface LeftInLog {
  readonly groupKeys: number;
  readonly decisions: number;
}

/** Why the restore flow appends a tombstone (09 §5.9). */
const RESTORE_BACKFILL: ExecutionReason = {
  reason: "restore_backfill",
  trigger: "restore_backfill",
};

/** The entry as written with no mark: a mark holds only for the rows that write it. */
function unmarked(e: DeletionEntry): DeletionEntry {
  const { absentAtRestore: _, confirmedAtRestore: __, ...rest } = e;
  return rest;
}

/**
 * Step 4 of the restore flow: the registry's entries made up in the log (module comment), with
 * `restoreCount` the count of this restore's `tenant.restored`.
 * Throws `RestoreDeletionsError` for a combination no timeline leaves, for an executed deletion the
 * restored log has not executed, and for an executed deletion's content still in the log; the
 * marker stays, the tenant does not serve.
 */
export async function reapplyDeletions(o: {
  readonly store: TenantStore;
  readonly anchor: AnchorStore;
  readonly tenant: TenantId;
  readonly now: Instant;
  /** When this restore began: what its rows are worked out as of (`restoreEntries`). */
  readonly asOf: Instant;
  readonly restoreCount: number;
  /**
   * The order to append in, as the trial run found it (`trialDeletions`): the deletions of the
   * confirmations, withdrawals and tombstones. Undefined: the registry's.
   */
  readonly order?: readonly DeletionId[] | undefined;
  readonly onPositionsLeftOut?: LeftOutListener | undefined;
  readonly onRowsSettledAgain?: SettledAgainListener | undefined;
  readonly onDerivedBehind?: DerivedBehindListener | undefined;
}): Promise<DeletionsReapplied> {
  // Carrying out a deletion again, or replaying, refreshes derived tables: their rules are
  // evaluated, and a host calls this without having opened the tenant to serve.
  await loadRsql();
  const rows = inOrder(stepsOf(await restoreRowsOf(o.store, o.anchor, o.tenant, o.asOf)), o.order);
  const refused = refusedRows(rows);
  if (refused !== undefined) throw refused;
  const out = {
    confirmed: [] as DeletionId[],
    executed: [] as DeletionId[],
    cancelled: [] as DeletionId[],
    marked: [] as DeletionId[],
    corrected: [] as DeletionId[],
    slots: [] as SlotReapplied[],
  };
  await followLog(o);
  for (const row of rows) {
    // Listed by a whole slot's tombstone made here, which writes its entry. Not that of one withdrawn:
    // it may keep the mark of an earlier restore. An opening looks at the mark of a `cancelled` entry
    // only where the log has nothing of its deletion, or has it `executed` by a tombstone made up
    // without the slot (`reconcileStep`). This log has it `cancelled`, as the tombstone lists it; and
    // one put back to before this restore, but after the one the mark names, is as the mark says.
    if (row.coveredBy !== undefined) continue;
    const stored = (await o.anchor.read(o.tenant)).deletions.find(
      (e) => e.deletion === row.deletion,
    );
    // Taken `pending` by the row though marked `executed` (`restoreEntries`): written as that. A whole
    // slot's was given the `seq` of the confirmation made up without its slot: the log's own again.
    const entry =
      stored !== undefined &&
      row.registry === "pending" &&
      (stored.absentAtRestore !== undefined || row.unsure !== undefined)
        ? {
            ...stored,
            state: row.registry,
            ...(row.slotId !== undefined && row.log !== "none"
              ? { confirmedSeq: await confirmedSeqOf(o.store, row.deletion) }
              : {}),
          }
        : stored;
    const step = row.step;
    if (row.slotId !== undefined && entry !== undefined && isSlotBackfill(step)) {
      const made = await reapplySlotDeletion(o, entry, step);
      if (made === undefined) continue;
      out[made.did].push(row.deletion);
      for (const x of made.alsoExecuted ?? []) if (!out.executed.includes(x)) out.executed.push(x);
      out.slots.push(made);
      continue;
    }
    switch (step.kind) {
      case "none":
        // A mark from an earlier restore holds only while its row is one that writes it.
        if (entry?.absentAtRestore !== undefined && row.madeUpAbsent === undefined)
          await o.anchor.putDeletion(o.tenant, unmarked(entry));
        break;
      case "set_state":
        await o.anchor.putDeletion(o.tenant, {
          ...unmarked(entry as DeletionEntry),
          state: step.to,
          ...(row.madeUpAbsent !== undefined ? { absentAtRestore: o.restoreCount } : {}),
        });
        out.corrected.push(row.deletion);
        break;
      case "add": {
        const added = await o.store.read(async (tx) => {
          const d = (await loggedDeletions(tx)).find((x) => x.id === row.deletion);
          return d === undefined ? undefined : entryFromLog(tx, d, step.state);
        });
        if (added !== undefined) await o.anchor.putDeletion(o.tenant, added);
        out.corrected.push(row.deletion);
        break;
      }
      case "mark":
        await o.anchor.putDeletion(o.tenant, {
          ...unmarked(entry as DeletionEntry),
          state: step.state,
          absentAtRestore: o.restoreCount,
        });
        out.marked.push(row.deletion);
        break;
      case "cancel":
        await withdraw(o, row.deletion);
        if (entry?.absentAtRestore !== undefined)
          await o.anchor.putDeletion(o.tenant, unmarked(entry));
        out.cancelled.push(row.deletion);
        break;
      case "confirm":
        await confirmAgain(o, entry as DeletionEntry, step.origin);
        out.confirmed.push(row.deletion);
        break;
      case "tombstone":
        // The entry is `executed` already; a mark from an earlier restore is dropped.
        if (entry?.absentAtRestore !== undefined)
          await o.anchor.putDeletion(o.tenant, unmarked(entry));
        await o.store.write(async (tx) => {
          const d = await deletionRow(tx, row.deletion);
          // Executed since the rows were read: nothing to append.
          if (d === undefined || d.state !== "pending") return;
          await appendTombstone(tx, { id: row.deletion, now: o.now, why: RESTORE_BACKFILL });
        });
        out.executed.push(row.deletion);
        break;
      case "erase":
        if (row.part === "confirmation") {
          await confirmExecutedAgain(o, entry as DeletionEntry);
          break;
        }
        // Its tombstone, a step of its own (`stepsOf`): as for a tombstone the restored log lacks.
        await o.store.write(async (tx) => {
          const d = await deletionRow(tx, row.deletion);
          if (d === undefined || d.state !== "pending") return;
          await appendTombstone(tx, { id: row.deletion, now: o.now, why: RESTORE_BACKFILL });
        });
        out.executed.push(row.deletion);
        break;
      case "impossible":
        // Refused above.
        break;
    }
  }
  const left = await checkCleared(o);
  return left === undefined ? out : { ...out, left };
}

/**
 * The entries whose confirmation is of another timeline than the log's take the log's `seq` and
 * positions, and the IDs of its sources where it has none (03-deletion «The register entry follows the
 * restored log's confirmation»); state, due
 * time, source data and mark stay. Before the steps, each entry in a write of its own: a run stopped
 * between two finds the first as it should be and goes on.
 */
async function followLog(o: {
  readonly store: TenantStore;
  readonly anchor: AnchorStore;
  readonly tenant: TenantId;
}): Promise<void> {
  const entries = (await o.anchor.read(o.tenant)).deletions;
  const next = await o.store.read(async (tx) => {
    const inLog = await confirmationsInLog(tx, entries);
    const out: DeletionEntry[] = [];
    for (const e of entries) {
      const own = inLog.get(e.deletion);
      if (own === undefined || own === "none") continue;
      const ids = await idsFromConfirmation(tx, e, own.confirmedSeq);
      // Added to the events of the lists it had, which stay for a log of their timelines.
      const next: DeletionEntry = {
        ...withoutPlaces(e),
        confirmedSeq: own.confirmedSeq,
        positions: own.positions,
        ...ids,
        ...(await placesWith(tx, own.positions, own.confirmedSeq, e.places)),
      };
      if (JSON.stringify(copyEntry(next)) !== JSON.stringify(copyEntry(e))) out.push(next);
    }
    return out;
  });
  for (const e of next) await o.anchor.putDeletion(o.tenant, e);
}

/** The `seq` of the confirmation of `id`, which the log has. */
async function confirmedSeqOf(store: TenantStore, id: DeletionId): Promise<Seq> {
  const d = await store.read((tx) => deletionRow(tx, id));
  if (d === undefined) throw new RestoreDeletionsError("registry_log_impossible", [id]);
  return d.confirmed;
}

/** A whole slot's step `reapplySlotDeletion` makes. */
function isSlotBackfill(step: RestoreStep): step is SlotBackfillStep {
  return (
    step.kind === "confirm" ||
    step.kind === "cancel" ||
    step.kind === "tombstone" ||
    step.kind === "erase" ||
    step.kind === "mark"
  );
}

/**
 * The refusal of rows the restore cannot make, or undefined: a combination no timeline leaves first
 * (those without a named case, then those of `block_past_upto`).
 */
export function refusedRows(rows: readonly RestoreRow[]): RestoreDeletionsError | undefined {
  const of = (f: (r: RestoreRow) => boolean) => rows.filter(f).map((r) => r.deletion);
  const plain = of((r) => r.step.kind === "impossible" && r.step.why === undefined);
  if (plain.length > 0) return new RestoreDeletionsError("registry_log_impossible", plain);
  const past = of((r) => r.step.kind === "impossible" && r.step.why === "block_past_upto");
  if (past.length > 0)
    return new RestoreDeletionsError("registry_log_impossible", past, "block_past_upto");
  return undefined;
}

/**
 * Those of `entries` that are of deletions made up to clear blocks an earlier version left
 * (./clear-left.ts): carried out, of the same sources as another one carried out, and, unlike that one,
 * with no position in an event of those sources. Neither changes with a restore: the one made up for
 * lists its sources' content whenever it is worked out again, and a clearing never does. No key of the
 * entry says so, as earlier versions refuse a register with a key they do not know.
 */
export function clearingsAmong(entries: readonly DeletionEntry[]): ReadonlySet<string> {
  const executed = entries.filter(
    (e) => e.state === "executed" && (e.kind as string) !== "slot" && e.sources.length > 0,
  );
  const sourcesOf = (e: DeletionEntry) => [...new Set(e.sources)].sort((a, b) => a - b).join(",");
  const listsSources = (e: DeletionEntry) => {
    const own = new Set<number>(e.sources);
    return [...e.positions, ...(e.places ?? [])].some((p) => own.has(p.seq));
  };
  const whole = new Set(executed.filter(listsSources).map(sourcesOf));
  return new Set(
    executed.filter((e) => !listsSources(e) && whole.has(sourcesOf(e))).map((e) => e.deletion),
  );
}

/**
 * The confirmation the restored log lacks, worked out again from the entry's sources it has, in
 * `tx`; undefined when the log has it already (appended since the rows were read). A source another
 * deletion holds or removed in the restored log is a combination no timeline leaves (one pending
 * deletion holds a source at a time; the registry's order puts back a withdrawal before a later
 * confirmation of the same source). Of a clearing (`clearingsAmong`), whose sources the deletion it
 * made up for removed, it is the blocks its entry lists that are in this log, known by their events,
 * and still there. A shape this version refuses throws as the confirmation does (`not_implemented`,
 * with its kind).
 */
async function planAgain(
  tx: Tx,
  entry: DeletionEntry,
  clearing: boolean,
): Promise<DeletionPlan | undefined> {
  if ((await deletionRow(tx, entry.deletion)) !== undefined) return undefined;
  const sources = await sourcesInLog(tx, entry);
  if (sources.some((s) => s.state !== (clearing ? "removed" : "present"))) {
    throw new RestoreDeletionsError("registry_log_impossible", [entry.deletion]);
  }
  const slots = [...new Set(sources.map((s) => s.slot))];
  if (slots.length !== 1) {
    throw new RestoreDeletionsError("registry_log_impossible", [entry.deletion]);
  }
  await notFrozenByAnother(tx, slots[0] as string, entry.deletion);
  const plan = await planDeletionOf(tx, {
    slot: slots[0] as string,
    sources: sources.map((s) => s.seq),
  });
  if (!clearing) return planWithDerived(tx, plan);
  return withPositions(plan, await holdingContent(tx, await placesInLog(tx, entry.places ?? [])));
}

/**
 * The due time a confirmation worked out again gets. A `pending` entry keeps its own. An `intent`
 * entry gets a new grace period from `now`, the moment this restore writes it, unless this restore
 * (`restoreCount`) wrote it already: a re-entry then keeps the due time the registry holds
 * (03-deletion «The expiry instant is the one recorded in the register»), whatever the log holds by then, and only one already past
 * is given a new grace period from `now`, so that the confirmation is never appended overdue.
 */
const dueAtOf = (
  entry: DeletionEntry,
  origin: "restored_unconfirmed" | "restored_pending",
  now: Instant,
  restoreCount: number | undefined,
  /** The grace period: a privacy deletion's (24 hours), or a whole slot's (7 days). */
  grace: number = GRACE_MS,
): DeletionEntry["dueAt"] => {
  if (origin === "restored_pending") return entry.dueAt;
  const ours = restoreCount !== undefined && entry.confirmedAtRestore === restoreCount;
  if (ours && Date.parse(entry.dueAt) > Date.parse(now)) return entry.dueAt;
  // An entry whose sources are known by their `seq` alone may be due later than that (`unsure`).
  return new Date(
    Math.max(Date.parse(now) + grace, Date.parse(entry.dueAt)),
  ).toISOString() as DeletionEntry["dueAt"];
};

/**
 * `entry` with the confirmation `plan` its deletion gets again in this log: its `seq`, its list, and
 * the events of that in place of all the entry had of this log: the list worked out by the rules in
 * use prevails, as refusing the backup for an earlier one would leave no way on (`leftOut` tells of
 * what it lacks). The events of other timelines stay. A clearing's list keeps all it had: what it
 * finds to clear depends on the log, and the next backup restored may have more of it.
 */
async function listedAgain(
  tx: ReadTx,
  entry: DeletionEntry,
  plan: DeletionPlan,
  clearing: boolean,
): Promise<DeletionEntry> {
  const had = entry.places ?? [];
  const others = clearing ? had : await placesNotInLog(tx, had);
  return {
    ...withoutPlaces(entry),
    confirmedSeq: plan.self,
    positions: plan.positions.map((p) => ({ seq: p.seq, path: p.path })) as never,
    ...(await placesWith(tx, plan.positions, plan.self, others)),
  };
}

/**
 * How many places `entry` lists in events of this log hold content that `plan`, its confirmation
 * worked out again, does not list, and so does not clear: told to the host, as the entry no longer has
 * them from then on (`listedAgain`). Not the blocks nobody gave, which an earlier release listed; nor
 * the places of an entry not known to be of this log.
 */
async function leftOut(tx: ReadTx, entry: DeletionEntry, plan: DeletionPlan): Promise<number> {
  const at = (p: { readonly seq: number; readonly path: string }) => `${p.seq} ${p.path}`;
  const listed = new Set(plan.positions.map(at));
  const others = (await placesInLog(tx, entry.places ?? [])).filter((p) => !listed.has(at(p)));
  const held = await holdingContent(tx, others);
  const nobodys = await givenByNobody(tx, held);
  return held.filter((p) => !nobodys.has(at(p))).length;
}

function tellLeftOut(
  o: { readonly onPositionsLeftOut?: LeftOutListener | undefined },
  entry: DeletionEntry,
  positions: number,
): void {
  if (positions > 0) o.onPositionsLeftOut?.({ deletion: entry.deletion, positions });
}

/** Those of `positions` whose block holds content in the log. */
async function holdingContent(
  tx: ReadTx,
  positions: readonly BlockPosition[],
): Promise<BlockPosition[]> {
  if (positions.length === 0) return [];
  const r = await tx.query<{ seq: unknown; path: string }>(
    `SELECT c.seq, c.path FROM ${rawContentOf("$1")} c WHERE c.body IS NOT NULL`,
    [[...new Set(positions.map((p) => p.seq))]] as never,
  );
  const held = new Set(r.rows.map((x) => `${Number(x.seq)} ${x.path}`));
  return positions.filter((p) => held.has(`${p.seq} ${p.path}`));
}

/**
 * The confirmation the restored log lacks, worked out again (`planAgain`) and appended as
 * `system`; the entry written first, under the tenant's write lock, with the seq the event gets
 * (02 §8).
 */
async function confirmAgain(
  o: {
    readonly store: TenantStore;
    readonly anchor: AnchorStore;
    readonly tenant: TenantId;
    readonly now: Instant;
    readonly restoreCount: number;
    readonly onPositionsLeftOut?: LeftOutListener | undefined;
    readonly onDerivedBehind?: DerivedBehindListener | undefined;
  },
  entry: DeletionEntry,
  origin: "restored_unconfirmed" | "restored_pending",
): Promise<void> {
  const dueAt = dueAtOf(entry, origin, o.now, o.restoreCount);
  const written = await o.store.write(async (tx) => {
    const plan = await planAgain(tx, entry, false);
    if (plan === undefined) return undefined;
    tellLeftOut(o, entry, await leftOut(tx, entry, plan));
    const next: DeletionEntry = {
      ...(await listedAgain(tx, unmarked(entry), plan, false)),
      dueAt,
      ...(origin === "restored_unconfirmed" ? { confirmedAtRestore: o.restoreCount } : {}),
    };
    await o.anchor.putDeletion(o.tenant, next);
    const { behind } = await appendDeletion(tx, plan, {
      id: entry.deletion,
      dueAt,
      actor: "system",
      now: o.now,
      origin,
      newId: () => `pi_${randomCrockford(16)}`,
    });
    return { next, behind: { slot: plan.slot, tables: behind } };
  });
  tellBehind(o, written?.behind);
  // Committed: the entry is pending now, without the restore that gave its due time. A failure here is
  // left to the re-entry (`intent` × pending), or leaves that mark, which no later restore reads.
  if (written?.next.confirmedAtRestore !== undefined) {
    await o.anchor.putDeletion(o.tenant, unmarked({ ...written.next, state: "pending" }));
  }
}

/**
 * An `executed` entry the restored log has not confirmed, carried out again (03-deletion «In the
 * restore procedure the register is authoritative and fills in the log»: worked out by the
 * definition and erased at once, with no grace period), its first step (`stepsOf`): the
 * confirmation worked out again (`planAgain`) and appended as `system` (`restored_executed`, due at
 * its own time), under the tenant's write lock; the entry, still `executed` and keeping its due time
 * (when it was carried out), written first with the confirmation's seq and positions (02 §8). Its
 * tombstone is the next step. A re-entry finds the deletion confirmed in the log, the row then a
 * `tombstone`, or not there at all and does the same.
 */
async function confirmExecutedAgain(
  o: {
    readonly store: TenantStore;
    readonly anchor: AnchorStore;
    readonly tenant: TenantId;
    readonly now: Instant;
    readonly onPositionsLeftOut?: LeftOutListener | undefined;
    readonly onDerivedBehind?: DerivedBehindListener | undefined;
  },
  entry: DeletionEntry,
): Promise<void> {
  const clearing = clearingsAmong((await o.anchor.read(o.tenant)).deletions).has(entry.deletion);
  const behind = await o.store.write(async (tx) => {
    const plan = await planAgain(tx, entry, clearing);
    if (plan === undefined) return undefined;
    tellLeftOut(o, entry, await leftOut(tx, entry, plan));
    await o.anchor.putDeletion(o.tenant, await listedAgain(tx, unmarked(entry), plan, clearing));
    return {
      slot: plan.slot,
      tables: await appendExecutedAgain(tx, entry.deletion, plan, o.now),
    };
  });
  tellBehind(o, behind);
}

/** Tells the host, once its step is committed, of the derived tables it did not compute in full. */
function tellBehind(
  o: { readonly onDerivedBehind?: DerivedBehindListener | undefined },
  x: Parameters<DerivedBehindListener>[0] | undefined,
): void {
  if (x !== undefined && x.tables.length > 0) o.onDerivedBehind?.(x);
}

/**
 * The confirmation of `plan` an `executed` entry gets again (`restored_executed`, due at once), in
 * `tx`; the derived tables it did not compute in full.
 */
async function appendExecutedAgain(
  tx: Tx,
  id: DeletionId,
  plan: DeletionPlan,
  now: Instant,
): Promise<readonly string[]> {
  const { behind } = await appendDeletion(tx, plan, {
    id,
    dueAt: now,
    actor: "system",
    now,
    origin: "restored_executed",
    newId: () => `pi_${randomCrockford(16)}`,
  });
  return behind;
}

/** A confirmation or withdrawal step 4 would make that this version refuses. */
export interface RefusedAgain {
  readonly deletion: DeletionId;
  /** The refused shape (`not_implemented`'s kind), or `registry_log_impossible`. */
  readonly kind: string;
}

/** What the trial run of step 4 found. */
export type TrialOfDeletions =
  /**
   * An order accepted: the deletions of the steps to append, in it (undefined only with the
   * search off, `restoreOrderSearchForTests`: the registry's order, as the real run reads it).
   */
  | { readonly accepted: true; readonly order: readonly DeletionId[] | undefined }
  /**
   * No order tried is accepted: the refusal in the registry's order, the count of the other orders
   * tried, and whether the search stopped at its bound (`ORDERS_TRIED`) before trying them all.
   */
  | {
      readonly accepted: false;
      readonly refused: RefusedAgain;
      readonly tried: number;
      readonly bound: boolean;
      /** The most orders it tries for the group named (`ORDERS_TRIED`; more, `groupOrder`). */
      readonly limit: number;
    };

/** The steps of step 4 that append: tried by the trial run, made in the order it found. */
const APPENDS: ReadonlySet<RestoreStep["kind"]> = new Set([
  "confirm",
  "cancel",
  "tombstone",
  "erase",
]);

/**
 * The most orders, past the registry's, the trial run tries for one group of steps
 * (`searchOrder`) before the restore is refused; for a group with a deletion to carry out again,
 * its confirmation and tombstone kept together, and as many more with them apart (`groupOrder`). Each try is step 4 worked out again, rolled back,
 * from the longest beginning it shares with the try before it.
 */
export const ORDERS_TRIED = 8;

/**
 * Tests only: try the registry's order alone and leave the real run to take it on its own, as
 * before the search (`trialDeletions`).
 */
let searchOrders = true;
export function restoreOrderSearchForTests(on: boolean): void {
  searchOrders = on;
}

/**
 * `rows` with their steps that append in `order` (the deletions'), the others where they are. An
 * erasure's two steps (`stepsOf`) are its deletion's first and second places in `order`: the search
 * never puts its tombstone first (`groupOrder`).
 */
function inOrder(rows: readonly RestoreRow[], order?: readonly DeletionId[]): RestoreRow[] {
  if (order === undefined) return [...rows];
  const appends = rows.filter((r) => APPENDS.has(r.step.kind));
  const by = new Map<string, RestoreRow[]>();
  for (const r of appends) by.set(r.deletion, [...(by.get(r.deletion) ?? []), r]);
  const next = order.flatMap((id) => by.get(id)?.shift() ?? []);
  next.push(...appends.filter((r) => by.get(r.deletion)?.includes(r)));
  let i = 0;
  return rows.map((r) => (APPENDS.has(r.step.kind) ? (next[i++] as RestoreRow) : r));
}

/**
 * Step 4 tried before the restore writes anything (`tenant.restored`, the connection state):
 * every confirmation, withdrawal and tombstone it would append, each on the log the ones before it
 * leave, appended and applied in one transaction, all of it rolled back, as a deletion's derived
 * side is worked out (`planWithDerived`). Nothing is written to the anchor. Then the deletions it
 * carried out are checked to hold no content, as step 4 checks after (`positions_not_cleared`).
 *
 * In the registry's order first: a restore it accepts is made in that order, as without this
 * search. Where it is refused, other orders of the same steps are tried (`searchOrder`), where the
 * restore does not know the order the steps a backup lacks were made in (03-deletion «Cancelling a
 * deletion and the grace period»), each group of steps that touch no row in common alone
 * (`groupsOf`), and the orders found merged and tried whole; then the same by other groups, where
 * every row an operation wrote joins too, where the events listed on every timeline do, and where
 * the events that cite a deletion's sources in this log do (`searchGroups`). When none is accepted, the refusal given is that of the first group not ordered
 * (its first refusal), or of the merged order.
 *
 * Every step is made under a savepoint of its own: a try goes back to the end of the longest
 * beginning it shares with the try before it and works out only the steps after it. A refusal is
 * thrown before the refused step's statements fail (a `not_implemented` or an inconsistency found
 * by reading), so going back to its savepoint leaves the transaction as it was; a statement that
 * fails is not a refusal and stops the restore, its transaction rolled back.
 *
 * The restore's own events come before step 4 in the flow and not here; working out a deletion
 * reads neither (`tenant.restored` is no write; the connection state is not read by a deletion's
 * replay, 03-deletion «Re-applying deletions does not read a principal's current state»), so what is refused here is what step 4 would refuse.
 */
export async function trialDeletions(o: {
  readonly store: TenantStore;
  readonly anchor: AnchorStore;
  readonly tenant: TenantId;
  readonly now: Instant;
  /** When this restore began: what its rows are worked out as of (`restoreEntries`). */
  readonly asOf: Instant;
  /**
   * The log has this restore's `tenant.restored`. Without it the trial appends one like it first, so
   * that its events get the numbers step 4's will: none a `seq` the register names already.
   */
  readonly begun: boolean;
}): Promise<TrialOfDeletions> {
  // Carrying out a deletion again, or replaying, refreshes derived tables: their rules are
  // evaluated, and a host calls this without having opened the tenant to serve.
  await loadRsql();
  const steps = stepsOf(await restoreRowsOf(o.store, o.anchor, o.tenant, o.asOf)).filter((r) =>
    APPENDS.has(r.step.kind),
  );
  if (steps.length === 0) return { accepted: true, order: [] };
  const stored = await o.anchor.read(o.tenant);
  const all = stored.deletions;
  const entries = new Map(all.map((e) => [e.deletion, e]));
  const orderOf = (xs: readonly number[]) => xs.map((i) => (steps[i] as RestoreRow).deletion);
  const found = await o.store.write(async (tx) => {
    await tx.query("SAVEPOINT restore_deletions_trial");
    try {
      const made = await madeByThisRestore(tx, o.anchor, o.tenant);
      // Read on the log as restored, not on what a try left.
      const byEvents = await listedSeqs(tx, all);
      const cited = await citingSeqs(tx, all);
      const withCiting = byEvents.map((x, i) => [...x, ...(cited[i] ?? [])]);
      const rounds = [
        await groupsOf(tx, steps, all, made),
        await groupsOf(tx, steps, all, made, true),
        await groupsOf(tx, steps, all, made, false, byEvents),
        await groupsOf(tx, steps, all, made, true, byEvents),
        await groupsOf(tx, steps, all, made, false, withCiting),
        await groupsOf(tx, steps, all, made, true, withCiting),
      ];
      if (!o.begun) await appendTrialRestored(tx, stored, o.now);
      const trial = new TrialRun(tx, o.now, entries, steps);
      return await searchGroups(steps, entries, rounds, (xs) => trial.run(xs), searchOrders);
    } finally {
      await tx.query("ROLLBACK TO SAVEPOINT restore_deletions_trial");
      await tx.query("RELEASE SAVEPOINT restore_deletions_trial");
    }
  });
  // Tests only: as before the search, the real run then takes the registry's order on its own
  // (but on a re-entry stopped between an erasure's two steps, `restOf`).
  if (!searchOrders && found.order?.every((x, i) => x === i))
    return { accepted: true, order: undefined };
  if (found.order !== undefined) return { accepted: true, order: orderOf(found.order) };
  return {
    accepted: false,
    refused: (found.refused as { readonly refused: RefusedAgain }).refused,
    tried: found.tried,
    bound: found.bound,
    limit: found.limit ?? ORDERS_TRIED,
  };
}

/**
 * For each of `entries`, the `seq` of the writes of this log that cite a source it deletes, and the
 * heads of the decisions and of the writes changing nothing that do. One may cite a sentence given
 * long before: made after the entry's last confirmation, or on a timeline none of its lists was made
 * on, no list names it, and the confirmation made again has positions in it.
 */
async function citingSeqs(
  tx: ReadTx,
  entries: readonly DeletionEntry[],
): Promise<readonly (readonly number[])[]> {
  const inLog = await sourcesInLogOf(tx, entries);
  const of = entries.map((e) => (inLog.get(e.deletion) ?? []).map((x) => x.seq as number));
  const seqs = [...new Set(of.flat())];
  if (seqs.length === 0) return of;
  const r = await tx.query<{ source: unknown; event: unknown }>(
    "SELECT DISTINCT source_seq AS source, event_seq AS event FROM base_sources WHERE source_seq = ANY($1)",
    [seqs] as never,
  );
  const by = new Map<number, number[]>();
  const add = (source: number, at: number) => {
    const has = by.get(source);
    if (has === undefined) by.set(source, [at]);
    else has.push(at);
  };
  for (const x of r.rows) add(Number(x.source), Number(x.event));
  const ofSlot = Map.groupBy([...inLog.values()].flat(), (x) => x.slot);
  for (const [slot, xs] of ofSlot)
    for (const { at, sources } of await readOperationsCiting(
      tx,
      slot,
      new Set(xs.map((x) => x.seq)),
    ))
      for (const source of sources) add(source, at);
  return of.map((xs) => xs.flatMap((x) => by.get(x) ?? []));
}

/** The `tenant.restored` the restore will append, for the trial alone (rolled back with it). */
async function appendTrialRestored(tx: Tx, a: Anchor, now: Instant): Promise<void> {
  const tail = await readTail(tx);
  if (tail === undefined) return;
  const op = await appendOperation(tx, {
    actor: "system",
    now,
    events: [
      {
        type: "tenant.restored",
        trigger: "restore",
        node_id: newNodeId(),
        restore_id: `rs_${randomCrockford(16)}`,
        restore_count: a.restoreCount + 1,
        restored_to: tail.seq,
        high_water: restoredHighWater(a),
        blocks: {},
      },
    ],
  });
  await applyEvents(tx, eventsOf(op));
}

/**
 * The group of each of `steps`: steps whose deletions are joined, directly or through other
 * entries of the registry (`entries`, every one of them, with a step or not), by a row they touch
 * or by source data they delete, or a whole slot's deletion by its slot and by the deletions it
 * lists, are in one group. The rows an entry touches are those of the
 * events its positions are in (the deleted writes' rows, its items'), read from the log's
 * `target_table` and `target_row` index columns, which an erasure leaves (it clears blocks, not
 * events), so a re-entry finds the same groups. Whether a step is refused is taken not to depend on
 * the steps of other groups, and the search orders each group alone (`searchOrder`). Derived values
 * a step appends may still depend on them (a derived partition reading rows of several groups): the
 * order merged from the groups' is tried whole before it is made, and a group drawn too small only
 * leads to a restore refused.
 *
 * `whole`: every row an operation wrote counts for a deletion with a position in it. A position in the
 * operation's head is in an event of each of those rows, which is what refuses a step on one of
 * them once the deletion is carried out: the sentences of one request, each with its own row, and
 * the sentence that revoked a row, which has no position on the row itself.
 *
 * `listed`: for each entry, the `seq` of the events its positions are in. By default those of its
 * list, which is the one it got last: made on another timeline, it may lack events of this log, and
 * its numbers may be other events' here. `listedSeqs` has them by the events themselves, and
 * `citingSeqs` those no list of the entry names.
 */
export async function groupsOf(
  tx: ReadTx,
  steps: readonly RestoreRow[],
  entries: readonly DeletionEntry[],
  /**
   * The whole-slot deletions this restore made a step of already (`madeByThisRestore`): with those
   * it has a step for still, the ones whose slot and list join other deletions.
   */
  made: ReadonlySet<string> = new Set(),
  whole = false,
  listed: readonly (readonly number[])[] = entries.map((e) => e.positions.map((p) => p.seq)),
): Promise<number[]> {
  const parent = entries.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i] as number] as number;
      i = parent[i] as number;
    }
    return i;
  };
  const join = (a: number, b: number) => {
    const x = find(a);
    const y = find(b);
    if (x !== y) parent[Math.max(x, y)] = Math.min(x, y);
  };
  const seqs = [...new Set(listed.flat())];
  const rowOf = new Map<number, string>();
  if (seqs.length > 0) {
    const r = await tx.query<{ seq: unknown; target_table: string; target_row: string }>(
      "SELECT seq, target_table, target_row FROM log_events WHERE seq = ANY($1) AND target_row IS NOT NULL",
      [seqs] as never,
    );
    for (const x of r.rows) rowOf.set(Number(x.seq), `${x.target_table} ${x.target_row}`);
  }
  const written = whole ? await rowsOfOperations(tx, seqs) : new Map<number, readonly string[]>();
  // The whole-slot deletions this restore has a step for, or made one of already: each is joined
  // with the other whole-slot deletions of its slot, the deletions it lists and the privacy
  // deletions of its sources' slot (their steps may wait for its withdrawal, listed by it or not).
  // One with no step in this restore (withdrawn or carried out long before) joins nothing: the
  // privacy deletions of its slot stay apart, each group with a bound of its own. Its steps made,
  // a re-entry finds it among `made`, so the groups stay the first run's.
  const active = new Set<string>([
    ...made,
    ...steps.flatMap((s) => (s.slotId === undefined ? [] : [s.deletion as string])),
  ]);
  const wholeSlots = new Set(
    entries.flatMap((e) => (e.slotId === undefined || !active.has(e.deletion) ? [] : [e.slotId])),
  );
  const slotOfSource = new Map<number, string>();
  const sourceSeqs = [...new Set(entries.flatMap((e) => e.sources.map((x) => x as number)))];
  if (wholeSlots.size > 0 && sourceSeqs.length > 0) {
    const r = await tx.query<{ seq: unknown; slot_id: string }>(
      "SELECT seq, slot_id FROM sources WHERE seq = ANY($1)",
      [sourceSeqs] as never,
    );
    for (const x of r.rows) slotOfSource.set(Number(x.seq), x.slot_id);
  }
  const first = new Map<string, number>();
  const by = (key: string, i: number) => {
    const j = first.get(key);
    if (j === undefined) first.set(key, i);
    else join(i, j);
  };
  for (const [i, e] of entries.entries()) {
    for (const s of e.sources) by(`source ${s}`, i);
    for (const seq of listed[i] ?? []) {
      const row = rowOf.get(seq);
      if (row !== undefined) by(`row ${row}`, i);
      for (const x of written.get(seq) ?? []) by(`row ${x}`, i);
    }
    // A whole slot's deletion with the other whole-slot deletions of its slot and the deletions it
    // lists (03-deletion "Other deletions in the same slot, and the order of the backfill").
    by(`deletion ${e.deletion}`, i);
    if (e.slotId !== undefined && active.has(e.deletion)) {
      by(`slot ${e.slotId}`, i);
      for (const d of e.deletions ?? []) by(`deletion ${d.deletion}`, i);
    }
    for (const x of e.sources) {
      const slot = slotOfSource.get(x as number);
      if (slot !== undefined && wholeSlots.has(slot)) by(`slot ${slot}`, i);
    }
  }
  const at = new Map(entries.map((e, i) => [e.deletion as string, i]));
  // A step's deletion is in the registry (steps are made of its entries); one without is its own.
  return steps.map((s, k) => {
    const i = at.get(s.deletion);
    return i === undefined ? entries.length + k : find(i);
  });
}

/** For each event of `seqs`, the rows its operation wrote, as `rowOf` has them. */
async function rowsOfOperations(
  tx: ReadTx,
  seqs: readonly number[],
): Promise<Map<number, readonly string[]>> {
  if (seqs.length === 0) return new Map();
  const r = await tx.query<{ at: unknown; target_table: string; target_row: string }>(
    `SELECT DISTINCT a.seq AS at, b.target_table, b.target_row
       FROM log_events a JOIN log_events b ON b.op = a.op
      WHERE a.seq = ANY($1) AND b.type = 'write.base' AND b.target_row IS NOT NULL
      ORDER BY 1, 2, 3`,
    [seqs] as never,
  );
  const out = new Map<number, string[]>();
  for (const x of r.rows) {
    const at = Number(x.at);
    out.set(at, [...(out.get(at) ?? []), `${x.target_table} ${x.target_row}`]);
  }
  return out;
}

/**
 * `searchOrder` by the first of `rounds`, the groups of each step, and where it finds no order, by the
 * next, one that differs from those before it. Larger groups have more orders and may reach the
 * bound where smaller ones do not, so a later round never takes an order away. The refusal is then
 * that of the last search.
 *
 * Re-entry: a rest found by a round need not be the rest of the order the first run found by a later
 * one; it is accepted whole, on the log as it is, all the same. Where the rounds before find none,
 * the first run's finds that rest (`searchOrder`).
 */
export async function searchGroups<R extends { readonly at: number }>(
  steps: readonly RestoreRow[],
  entries: ReadonlyMap<string, DeletionEntry>,
  rounds: readonly (readonly number[])[],
  trial: (order: readonly number[]) => Promise<R | undefined>,
  search = true,
): ReturnType<typeof searchOrder<R>> {
  const differ = rounds.filter(
    (g, k) => !rounds.slice(0, k).some((h) => h.every((x, i) => x === g[i])),
  );
  let r = await searchOrder(steps, entries, differ[0] as readonly number[], trial, search);
  for (const g of differ.slice(1)) {
    if (r.order !== undefined || !search) break;
    r = await searchOrder(steps, entries, g, trial, search);
  }
  return r;
}

/**
 * The whole-slot deletions the restore in progress (the anchor's marker) made a step of already:
 * those an event after its `tenant.restored` names in its `target` (a confirmation, withdrawal or
 * tombstone of step 4). None before that event is appended.
 */
async function madeByThisRestore(
  tx: ReadTx,
  anchor: AnchorStore,
  tenant: TenantId,
): Promise<Set<string>> {
  const restore = (await anchor.read(tenant)).restoreInProgress;
  if (restore === undefined) return new Set();
  const restored = await tx.query<{ seq: unknown; header: string }>(
    "SELECT seq, header FROM log_events WHERE type = 'tenant.restored' ORDER BY seq DESC",
  );
  const at = restored.rows.find(
    (x) => (JSON.parse(x.header) as { restore_id?: string }).restore_id === restore,
  );
  if (at === undefined) return new Set();
  const r = await tx.query<{ seq: unknown }>(
    `SELECT e.seq FROM log_events e WHERE e.seq > $1 AND e.slot IS NOT NULL
     AND e.type IN ('deletion.confirmed', 'deletion.cancelled', 'deletion.executed')`,
    [Number(at.seq)],
  );
  if (r.rows.length === 0) return new Set();
  const meta = await readMetaBlocks(
    tx,
    r.rows.map((x) => Number(x.seq) as Seq),
  );
  const named = [...meta.values()].flatMap((m) => {
    const d = (m.get("target") as { deletion?: unknown } | undefined)?.deletion;
    return typeof d === "string" ? [d] : [];
  });
  if (named.length === 0) return new Set();
  const whole = await tx.query<{ id: string }>(
    "SELECT id FROM deletions WHERE kind = 'slot' AND id = ANY($1)",
    [named] as never,
  );
  return new Set(whole.rows.map((x) => x.id));
}

/**
 * The order `trialDeletions` makes `steps` (by index, the registry's order) in, and the first
 * `trial` accepts. The registry's order of every step first. Where it is refused, each group of
 * steps (`groups`, in the order of its first step) is ordered alone (`groupOrder`): its own steps
 * only, tried without the other groups' steps, with its own count and bound. The orders the groups
 * found are then merged, each next step the one, among the groups' next steps, that comes first in
 * the registry (so groups whose order is the registry's keep their places), and the merged order is
 * tried whole once. `search` false: the registry's order alone (tests).
 *
 * Refused: the first group none of whose orders is accepted, or which reaches its bound, its first
 * refusal and its count; or, where the merged order is refused, that refusal. A group is ordered
 * alone on the assumption that the other groups' steps do not change whether its own are refused
 * (`groupsOf`); the whole try is the check: an order is made only once accepted whole.
 *
 * Re-entry. Step 4 appends the merged order M one step at a time; stopped after the first k, the
 * restore runs this again on the steps left, on the log those k left. For each group, the steps
 * made are the beginning of the order the first run found for it (M keeps each group's order), and
 * the group's search on the steps left goes through the tries its first search went through from
 * that beginning (`groupOrder`) and finds the rest of the same order; the other groups' steps made
 * since do not change its answers, as above. Merging those rests picks the steps in the order M has
 * them, since the merge takes each next step from the heads of the groups' orders alone. The first
 * try, the registry's order of the steps left, is accepted only where each group's is, its own
 * steps alone; for each group that is then the rest of the order found for it (its first search
 * tried it from that beginning and took it), so it is M's rest too: the registry's order of steps
 * each group of which is in the registry's order is their merge. The merged rest is accepted, being
 * the rest of an order accepted on the log its beginning leaves.
 */
export async function searchOrder<R extends { readonly at: number }>(
  steps: readonly RestoreRow[],
  entries: ReadonlyMap<string, DeletionEntry>,
  groups: readonly number[],
  trial: (order: readonly number[]) => Promise<R | undefined>,
  search = true,
): Promise<{
  readonly order?: readonly number[];
  /**
   * The refusal given: the registry's order's with the search off; else that of the group not
   * ordered (its first refusal), or of the merged order.
   */
  readonly refused?: R;
  /** The orders the group named tried past its own registry's order; with an order, all groups'. */
  readonly tried: number;
  readonly bound: boolean;
  /** The bound of the group named, where it is not `ORDERS_TRIED` (`groupOrder`). */
  readonly limit?: number;
}> {
  const all = steps.map((_, i) => i);
  const ids = [...new Set(all.map((i) => groups[i] as number))];
  // The registry's order, but an erasure's tombstone whose confirmation is made already first in
  // its group (`restOf`): only on a re-entry stopped between the two.
  const first = mergeOf(
    ids,
    new Map(
      ids.map((g) => [
        g,
        restOf(
          steps,
          all.filter((i) => groups[i] === g),
        ),
      ]),
    ),
  );
  const root = await trial(first);
  if (root === undefined) return { order: first, tried: 0, bound: false };
  if (!search) return { refused: root, tried: 0, bound: false };
  const found = new Map<number, readonly number[]>();
  let total = 0;
  for (const g of ids) {
    const own = all.filter((i) => groups[i] === g);
    // A single group's first try is the registry's order of every step, tried already.
    const r = await groupOrder(
      steps,
      entries,
      own,
      trial,
      own.length === all.length ? root : undefined,
    );
    total += r.tried;
    if (r.order === undefined) {
      return {
        ...(r.refused !== undefined ? { refused: r.refused } : {}),
        tried: r.tried,
        bound: r.bound,
        ...(r.limit !== undefined ? { limit: r.limit } : {}),
      };
    }
    found.set(g, r.order);
  }
  // One group: its order was tried with every step.
  if (ids.length === 1)
    return { order: found.get(ids[0] as number) as number[], tried: total, bound: false };
  const merged = mergeOf(ids, found);
  const whole = await trial(merged);
  if (whole === undefined) return { order: merged, tried: total, bound: false };
  return { refused: whole, tried: total, bound: false };
}

/**
 * The groups' orders (`found`, by group, `ids` in the order of their first steps) merged: each next
 * step the one, among the groups' next steps, that comes first in the registry (the least index).
 */
function mergeOf(ids: readonly number[], found: ReadonlyMap<number, readonly number[]>): number[] {
  const next = new Map(ids.map((g) => [g, 0]));
  const merged: number[] = [];
  for (;;) {
    let pick: number | undefined;
    let from: number | undefined;
    for (const g of ids) {
      const o = found.get(g) as readonly number[];
      const k = next.get(g) as number;
      if (k < o.length && (pick === undefined || (o[k] as number) < pick)) {
        pick = o[k];
        from = g;
      }
    }
    if (pick === undefined) return merged;
    next.set(from as number, (next.get(from as number) as number) + 1);
    merged.push(pick);
  }
}

/**
 * Of `left` (steps by index, in the registry's order), the erasures' tombstones whose confirmation
 * is not among them (`stepsOf`): made already, in this try or, on a re-entry, in the log.
 */
function dangling(steps: readonly RestoreRow[], left: readonly number[]): number[] {
  const confirming = new Set(
    left.flatMap((i) => {
      const r = steps[i] as RestoreRow;
      return r.part === "confirmation" ? [r.deletion as string] : [];
    }),
  );
  return left.filter((i) => {
    const r = steps[i] as RestoreRow;
    return r.part === "tombstone" && !confirming.has(r.deletion);
  });
}

/**
 * The order in which `left` is tried after a beginning: the registry's, but the erasures' tombstones
 * whose confirmation is made first (`dangling`), so that each comes right after its confirmation, as
 * when the two were one step.
 */
function restOf(steps: readonly RestoreRow[], left: readonly number[]): number[] {
  const first = dangling(steps, left);
  return [...first, ...left.filter((i) => !first.includes(i))];
}

/**
 * One group's order (`own`: its steps by index, in the registry's order), its steps alone, depth
 * first over the orders' beginnings. At each beginning (none at first), the registry's order of
 * the group's steps left after it (`restOf`) is tried first. Where that is refused at a step past the
 * beginning, the steps that may come next are tried after it in turn, in the registry's order, and
 * so on: those live could have had there,
 *
 * - the confirmations (an erasure's included, its first step, `stepsOf`) keep the registry's order
 *   among themselves;
 * - a withdrawal of a deletion comes before the confirmation of a later one (in the registry) of
 *   any of the same source data: one pending deletion holds a source at a time; and before a whole
 *   slot's confirmation (its erasure's too) when it is another whole-slot deletion of that slot, or
 *   one it lists (03-deletion "Within a slot"); the privacy deletions it lists come before it in
 *   the registry's order (`restoreRowsOf`), which the confirmations keep;
 * - tombstones come after every confirmation and withdrawal: live refuses a confirmation or a
 *   withdrawal on a row once a deletion of it was carried out;
 * - an erasure's tombstone comes right after its confirmation, the two placed as one step, or,
 *   where those orders are refused, with other steps between them (below), but never with its
 *   slot's whole-slot confirmation between them;
 * - the steps of a clearing (`clearingsAmong`) come after every other step of the group: its
 *   confirmation comes after the tombstone of the deletion it was made up for, which removes its
 *   sources, and that one after the other confirmations. It judges no row, so no tombstone before it
 *   stands in its way.
 *
 * Two rounds. `together(p)` goes through the orders that begin with `p` and keep each erasure's two
 * steps together, and tries at most `ORDERS_TRIED` past its first: a function of `p` and the
 * answers alone, since it counts its own orders, those answered before included. `find(p)` is
 * `together(p)`, and where that finds none, `find` of `p` and each step that may come next, the two
 * steps of an erasure apart, its tombstone after the others. `find` of the empty beginning is the search; past its first
 * `together` it makes at most `ORDERS_TRIED` tries more, then refuses. So every order found with an
 * erasure as one step is found, the same one, whatever the orders that take it apart cost.
 *
 * A refused step (`at`) rules out every order with the same steps up to it. Each order tried past
 * the group's registry's order counts, an order made in the log only once.
 *
 * Re-entry. Stopped after the group's first j steps `p` of the order found, the restore runs
 * `find(p)` on the group's steps left, on the same log as far as the group is concerned (a trial
 * appends what step 4 appends, step 4's own events are not read, and other groups' steps do not
 * change its answers). The order found is `together(q)`'s for one beginning `q` of it.
 *
 * - `p` before `q`: the first run went through `find(p)`, and found the order there.
 * - `p` past `q`: `together(q)` went through `p`, or accepted, before it came to `p`, the order that
 *   is the registry's after it; `together(p)` goes through the same tries from there, and finds the
 *   rest of the same order. Between an erasure's two steps, its tombstone, whose confirmation is made
 *   (`dangling`, `restoreRowsOf`), comes first, which is where `together(q)` had it.
 *
 * Its counts start anew and stay within what the first run counted.
 */
async function groupOrder<R extends { readonly at: number }>(
  steps: readonly RestoreRow[],
  entries: ReadonlyMap<string, DeletionEntry>,
  own: readonly number[],
  trial: (order: readonly number[]) => Promise<R | undefined>,
  /** The answer to the group's registry's order, where it was tried already. */
  known?: R,
): Promise<{
  readonly order?: readonly number[];
  readonly refused?: R;
  readonly tried: number;
  readonly bound: boolean;
  /** The most orders it could try, where it tried any that takes an erasure's steps apart. */
  readonly limit?: number;
}> {
  const kind = (i: number) => {
    const row = steps[i] as RestoreRow;
    const k = row.step.kind;
    return k === "cancel"
      ? "cancel"
      : k === "tombstone" || row.part === "tombstone"
        ? "tombstone"
        : "confirm";
  };
  const sources = (i: number) =>
    new Set<number>(entries.get((steps[i] as RestoreRow).deletion)?.sources ?? []);
  const clearings = clearingsAmong([...entries.values()]);
  const clears = (i: number) => clearings.has((steps[i] as RestoreRow).deletion);
  const slotOf = (i: number) => (steps[i] as RestoreRow).slotId;
  const inSlotOf = (i: number) => (steps[i] as RestoreRow).inSlot;
  // A privacy deletion's confirmation or withdrawal comes after the withdrawal of a whole-slot
  // deletion that freezes its slot (03-deletion "Within a slot").
  const withdrawnFirst = (j: number): number[] => {
    const slot = inSlotOf(j);
    return slot === undefined
      ? []
      : own.filter((i) => i !== j && kind(i) === "cancel" && slotOf(i) === slot);
  };
  const listed = (i: number) =>
    new Set<string>(
      (entries.get((steps[i] as RestoreRow).deletion)?.deletions ?? []).map((d) => d.deletion),
    );
  // The withdrawals each confirmation comes after: earlier deletions of any of its sources; for a
  // whole slot's confirmation (an erasure's included), every withdrawal of another whole-slot
  // deletion of its slot and of a deletion it lists (03-deletion "Within a slot"). The privacy
  // deletions it lists come before it in the registry's order (`restoreRowsOf`), which the
  // confirmations keep among themselves.
  const after = new Map(
    own.map((j) => [
      j,
      kind(j) !== "confirm"
        ? withdrawnFirst(j)
        : own.filter(
            (i) =>
              i !== j &&
              kind(i) === "cancel" &&
              ((i < j && [...sources(i)].some((x) => sources(j).has(x))) ||
                (slotOf(j) !== undefined &&
                  (slotOf(i) === slotOf(j) || listed(j).has((steps[i] as RestoreRow).deletion))) ||
                withdrawnFirst(j).includes(i)),
          ),
    ]),
  );
  // The tombstone of each erasure whose two steps are the group's, by its confirmation.
  const tombstoneOf = new Map<number, number>();
  for (const i of own) {
    const r = steps[i] as RestoreRow;
    if (r.part !== "confirmation") continue;
    const t = own.find((j) => {
      const x = steps[j] as RestoreRow;
      return x.part === "tombstone" && x.deletion === r.deletion;
    });
    if (t !== undefined) tombstoneOf.set(i, t);
  }
  /** The steps that may come next after `placed`, but the tombstones whose confirmation is made. */
  const next = (placed: ReadonlySet<number>): number[] => {
    const left = own.filter((i) => !placed.has(i));
    const tails = dangling(steps, left);
    const confirm = left.find((i) => kind(i) === "confirm" && !clears(i));
    const out = left.filter(
      (i) => kind(i) === "cancel" && (after.get(i) as number[]).every((x) => placed.has(x)),
    );
    if (
      confirm !== undefined &&
      (after.get(confirm) as number[]).every((i) => placed.has(i)) &&
      // No block of a slot's privacy deletion goes past its whole-slot confirmation.
      !tails.some((t) => slotOf(confirm) !== undefined && inSlotOf(t) === slotOf(confirm))
    )
      out.push(confirm);
    if (out.length === 0 && tails.length === 0) {
      const last =
        left.find((i) => kind(i) === "tombstone" && !clears(i)) ?? left.find((i) => clears(i));
      if (last !== undefined) out.push(last);
    }
    return out.sort((a, b) => a - b);
  };
  const orderAfter = (prefix: readonly number[]): number[] => {
    const placed = new Set(prefix);
    return [
      ...prefix,
      ...restOf(
        steps,
        own.filter((i) => !placed.has(i)),
      ),
    ];
  };
  const answers = new Map<string, R | undefined>(
    known === undefined ? [] : [[orderAfter([]).join(","), known]],
  );
  let tried = 0;
  /** The most `tried` may reach: raised once, when the erasures' steps are taken apart. */
  let most = Number.POSITIVE_INFINITY;
  let apart = false;
  let bound = false;
  /** The second round's tries are used up: the search is over. */
  let over = false;
  let first: R | undefined = known;
  /** `order` tried, or its answer when tried already; "bound" past the bound. */
  const attempt = async (
    order: readonly number[],
    seen: Set<string>,
  ): Promise<R | undefined | "bound"> => {
    const key = order.join(",");
    if (!seen.has(key)) {
      if (seen.size > ORDERS_TRIED) return "bound";
      seen.add(key);
    }
    if (answers.has(key)) return answers.get(key);
    if (answers.size > 0) {
      if (tried >= most) {
        over = true;
        return "bound";
      }
      tried++;
    }
    const r = await trial(order);
    answers.set(key, r);
    if (r !== undefined && first === undefined) first = r;
    return r;
  };
  // An order accepted that begins with `from`; or the index, in `from`, of the step refused; or
  // `from.length`: none found, all refused past `from` or the bound reached.
  const together = async (from: readonly number[]): Promise<readonly number[] | number> => {
    const seen = new Set<string>();
    let stopped = false;
    let inFrom: number | undefined;
    // An order accepted; or the last index of the steps every order beginning with which is
    // refused (-1: past the bound).
    const visit = async (prefix: readonly number[]): Promise<readonly number[] | number> => {
      const order = orderAfter(prefix);
      const r = await attempt(order, seen);
      if (r === "bound") {
        bound = true;
        stopped = true;
        return -1;
      }
      if (r === undefined) return order;
      if (r.at < from.length) inFrom = r.at;
      if (r.at < prefix.length) return r.at;
      for (const i of next(new Set(prefix))) {
        const tombstone = tombstoneOf.get(i);
        const x = await visit([...prefix, i, ...(tombstone === undefined ? [] : [tombstone])]);
        if (typeof x !== "number") return x;
        if (stopped) return -1;
        if (x < prefix.length) return x;
      }
      return prefix.length - 1;
    };
    const placed = new Set(from);
    const x = await visit([
      ...from,
      ...dangling(
        steps,
        own.filter((i) => !placed.has(i)),
      ),
    ]);
    return typeof x === "number" ? (inFrom ?? from.length) : x;
  };
  // As `together`, the erasures' two steps apart where it finds none; the last index of the steps
  // every order beginning with which is refused (-1: the search is over).
  const find = async (prefix: readonly number[]): Promise<readonly number[] | number> => {
    const r = await together(prefix);
    if (typeof r !== "number") return r;
    if (over) return -1;
    if (r < prefix.length) return r;
    const placed = new Set(prefix);
    const left = own.filter((i) => !placed.has(i));
    const tails = dangling(steps, left);
    // No erasure left to take apart: `together` went through every order after `prefix`.
    if (tails.length === 0 && !left.some((i) => tombstoneOf.has(i))) return prefix.length - 1;
    if (!apart) {
      apart = true;
      most = tried + ORDERS_TRIED;
    }
    // The tombstones whose confirmation is made last: "tombstones last" is what live always could
    // have had, and each one put before a confirmation or a withdrawal of its row costs a try.
    for (const i of [...next(placed), ...tails]) {
      const x = await find([...prefix, i]);
      if (typeof x !== "number") return x;
      if (over) return -1;
      if (x < prefix.length) return x;
    }
    return prefix.length - 1;
  };
  const r = await find([]);
  if (typeof r !== "number") return { order: r, tried, bound: false };
  return {
    ...(first !== undefined ? { refused: first } : {}),
    tried,
    bound,
    // The first round's tries and its own bound, where the second made any.
    ...(apart && tried > most - ORDERS_TRIED ? { limit: most } : {}),
  };
}

/**
 * Step 4 worked out in `tx`, each step under a savepoint of its own (`trialDeletions`): `run`
 * goes back to the end of the longest beginning the order shares with the steps made, and makes the
 * rest in turn. The first step this version refuses, with its index (the last for
 * `positions_not_cleared`, found after them all), or undefined when none is; the steps before a
 * refused one stay made, for the next try to start from.
 */
class TrialRun {
  /** The steps made, accepted, in order; savepoint `restore_step_<k>` is the log before step k. */
  readonly #made: number[] = [];
  /** For each step made, the deletion it carried out, with its positions, if any. */
  readonly #carried: (DeletionEntry | undefined)[] = [];
  #opened = false;

  readonly tx: Tx;
  readonly now: Instant;
  readonly entries: ReadonlyMap<string, DeletionEntry>;
  readonly steps: readonly RestoreRow[];
  readonly clearings: ReadonlySet<string>;

  constructor(
    tx: Tx,
    now: Instant,
    entries: ReadonlyMap<string, DeletionEntry>,
    steps: readonly RestoreRow[],
  ) {
    this.tx = tx;
    this.now = now;
    this.entries = entries;
    this.steps = steps;
    this.clearings = clearingsAmong([...entries.values()]);
  }

  async run(
    order: readonly number[],
  ): Promise<{ readonly at: number; readonly refused: RefusedAgain } | undefined> {
    if (!this.#opened) {
      await this.tx.query("SAVEPOINT restore_step_0");
      this.#opened = true;
    }
    let k = 0;
    while (k < this.#made.length && k < order.length && this.#made[k] === order[k]) k++;
    if (k < this.#made.length) {
      await this.tx.query(`ROLLBACK TO SAVEPOINT restore_step_${k}`);
      this.#made.length = k;
      this.#carried.length = k;
    }
    for (let at = k; at < order.length; at++) {
      const row = this.steps[order[at] as number] as RestoreRow;
      let carried: DeletionEntry | undefined;
      try {
        carried = await this.#make(row);
      } catch (e) {
        const refused = refusalOf(e, row);
        if (refused === undefined) throw e;
        await this.tx.query(`ROLLBACK TO SAVEPOINT restore_step_${at}`);
        return { at, refused };
      }
      this.#made.push(order[at] as number);
      this.#carried.push(carried);
      await this.tx.query(`SAVEPOINT restore_step_${at + 1}`);
    }
    const [held] = await heldIn(
      this.tx,
      this.#carried.filter((x): x is DeletionEntry => x !== undefined),
    );
    return held === undefined
      ? undefined
      : { at: order.length - 1, refused: { deletion: held, kind: "positions_not_cleared" } };
  }

  /** `row`'s step made in `tx`: the deletion it carried out, if any. Throws a refusal. */
  async #make(row: RestoreRow): Promise<DeletionEntry | undefined> {
    const tx = this.tx;
    if (row.slotId !== undefined) return this.#makeSlot(row, row.slotId);
    if (row.step.kind === "confirm") {
      const entry = this.entries.get(row.deletion) as DeletionEntry;
      const plan = await planAgain(tx, entry, false);
      if (plan === undefined) return undefined;
      await appendDeletion(tx, plan, {
        id: entry.deletion,
        dueAt: dueAtOf(entry, row.step.origin, this.now, undefined),
        actor: "system",
        now: this.now,
        origin: row.step.origin,
        newId: () => `pi_${randomCrockford(16)}`,
      });
      return undefined;
    }
    if (row.step.kind === "erase" && row.part === "confirmation") {
      const entry = this.entries.get(row.deletion) as DeletionEntry;
      const clearing = this.clearings.has(entry.deletion);
      const plan = await planAgain(tx, entry, clearing);
      if (plan === undefined) return undefined;
      const again = await listedAgain(tx, entry, plan, clearing);
      await appendExecutedAgain(tx, entry.deletion, plan, this.now);
      // Checked once every step is made, its tombstone among them, as the entry will list them.
      return again;
    }
    if (row.step.kind === "erase") {
      // Its tombstone: the positions to check are those of its confirmation's step.
      const d = await deletionRow(tx, row.deletion);
      if (d === undefined || d.state !== "pending") return undefined;
      await appendTombstone(tx, { id: row.deletion, now: this.now, why: RESTORE_BACKFILL });
      return undefined;
    }
    if (row.step.kind === "tombstone") {
      const d = await deletionRow(tx, row.deletion);
      if (d === undefined || d.state !== "pending") return undefined;
      await appendTombstone(tx, { id: row.deletion, now: this.now, why: RESTORE_BACKFILL });
      return this.entries.get(row.deletion) as DeletionEntry;
    }
    if (row.step.kind === "cancel") {
      const d = await deletionRow(tx, row.deletion);
      if (d === undefined || d.state !== "pending") return undefined;
      await notFrozenByAnother(tx, d.slot, row.deletion);
      await appendCancellation(tx, d, {
        actor: "system",
        now: this.now,
        origin: "restore_cancel",
      });
    }
    return undefined;
  }

  /** A whole slot's step, as `reapplySlotDeletion` makes it in the log, the anchor untouched. */
  async #makeSlot(row: RestoreRow, slot: string): Promise<DeletionEntry | undefined> {
    const tx = this.tx;
    const entry = this.entries.get(row.deletion) as DeletionEntry;
    const step = row.step;
    if (step.kind === "cancel") {
      await appendRestoredSlotCancellation(tx, row.deletion, this.now);
      return undefined;
    }
    if (step.kind === "tombstone") {
      const done = await tombstoneSlotAgain(tx, entry, [...this.entries.values()], this.now);
      return done === undefined ? undefined : entry;
    }
    if (step.kind !== "confirm" && step.kind !== "erase") return undefined;
    if ((await deletionRow(tx, row.deletion)) !== undefined) return undefined;
    await readyToFreeze(tx, slot, row.deletion, this.now);
    const whole = await withListOfLog(tx, entry);
    if (step.kind === "confirm") {
      const dueAt = dueAtOf(entry, step.origin, this.now, undefined, SLOT_GRACE_MS);
      await confirmSlotAgain(tx, whole, step.origin, dueAt, this.now);
      return undefined;
    }
    await confirmSlotAgain(tx, whole, "restored_executed", this.now, this.now);
    const done = await tombstoneSlotAgain(tx, whole, [...this.entries.values()], this.now);
    return done === undefined ? undefined : entry;
  }
}

/** The refusal `e` is for `row`'s step, or undefined when it is no refusal. */
function refusalOf(e: unknown, row: RestoreRow): RefusedAgain | undefined {
  if (e instanceof RestoreDeletionsError)
    return { deletion: row.deletion, kind: "registry_log_impossible" };
  const detail = e instanceof WriteError ? (e.detail as Record<string, unknown>) : {};
  if (detail["reason"] === "not_implemented")
    return { deletion: row.deletion, kind: String(detail["kind"] ?? "not_implemented") };
  return undefined;
}

/** The withdrawal the restored log lacks, appended as `system` (`restore_cancel`). */
async function withdraw(
  o: {
    readonly store: TenantStore;
    readonly now: Instant;
    readonly onRowsSettledAgain?: SettledAgainListener | undefined;
    readonly onDerivedBehind?: DerivedBehindListener | undefined;
  },
  id: DeletionId,
): Promise<void> {
  const put = await o.store.write(async (tx) => {
    const d = await deletionRow(tx, id);
    // Withdrawn since the rows were read: nothing to append.
    if (d === undefined || d.state !== "pending") return undefined;
    await notFrozenByAnother(tx, d.slot, id);
    const { settledAgain, behind } = await appendCancellation(tx, d, {
      actor: "system",
      now: o.now,
      origin: "restore_cancel",
    });
    return { slot: d.slot, rows: settledAgain, tables: behind };
  });
  if (put !== undefined && put.rows > 0) o.onRowsSettledAgain?.({ slot: put.slot, rows: put.rows });
  tellBehind(o, put && { slot: put.slot, tables: put.tables });
}

/**
 * 03-deletion "补删后核对登记里的位置都已清除": no position of an `executed` entry holds content
 * in the log (its block removed, or not in the restored log at all).
 */
async function checkCleared(o: {
  readonly store: TenantStore;
  readonly anchor: AnchorStore;
  readonly tenant: TenantId;
}): Promise<LeftInLog | undefined> {
  const executed = (await o.anchor.read(o.tenant)).deletions.filter((e) => e.state === "executed");
  // By address: two deletions may have to list the same block.
  const left = new Map<string, BlockPosition>();
  const held = await positionsHeld(o.store, executed, (blocks) => {
    for (const p of blocks) left.set(`${p.seq} ${p.path}`, p);
  });
  if (held.length > 0) throw new RestoreDeletionsError("positions_not_cleared", held);
  if (left.size === 0) return undefined;
  const keys = [...left.values()].filter((p) => p.path === "key").length;
  return { groupKeys: keys, decisions: left.size - keys };
}

/**
 * The check above made before the restore writes anything: the entries `executed` now, and those
 * step 4 will mark `executed`, less those step 4 carries out again (a tombstone, an erasure's two steps:
 * `trialDeletions` checks those on the log it leaves). The rest step 4 does not erase, so what it
 * would find held after is held now; refused here, the restore does not stop halfway. The
 * deletions whose positions hold content, in the registry's order.
 */
export async function heldBeforehand(o: {
  readonly store: TenantStore;
  readonly anchor: AnchorStore;
  readonly tenant: TenantId;
  readonly asOf: Instant;
  /** Told of each deletion this restore leaves carried out some of whose positions are passed over. */
  readonly onPassedOver?: (p: PositionsPassedOver) => void;
}): Promise<DeletionId[]> {
  const rows = await restoreRowsOf(o.store, o.anchor, o.tenant, o.asOf);
  const willBe = new Set(
    rows
      .filter((r) => r.step.kind === "mark" && r.step.state === "executed")
      .map((r) => r.deletion as string),
  );
  // Carried out again here: by a tombstone or an erasure of its own, or listed by a whole slot's.
  const carried = new Set(
    rows
      .filter(
        (r) => r.step.kind === "tombstone" || r.step.kind === "erase" || r.coveredBy !== undefined,
      )
      .map((r) => r.deletion as string),
  );
  const executed = new Set<string>(
    rows.filter((r) => r.registry === "executed").map((r) => r.deletion),
  );
  const all = (await o.anchor.read(o.tenant)).deletions;
  const entries = all.filter(
    (e) => (executed.has(e.deletion) || willBe.has(e.deletion)) && !carried.has(e.deletion),
  );
  return o.store.read(async (tx) => {
    // Those carried out again are checked by the trial run: here only what it passes over. One the
    // log has no confirmation of has its positions worked out again, and none is passed over.
    await heldIn(
      tx,
      all.filter((e) => carried.has(e.deletion)),
      o.onPassedOver,
    );
    return heldIn(tx, entries, o.onPassedOver);
  });
}

/** Told of a deletion whose list worked out again leaves out places with content, and how many. */
export type LeftOutListener = (p: PositionsPassedOver) => void;

/** A deletion with register positions the check for held content passed over, and how many. */
export interface PositionsPassedOver {
  readonly deletion: DeletionId;
  readonly positions: number;
}

/** The deletions of `entries` one of whose positions holds content in the log. */
async function positionsHeld(
  store: TenantStore,
  entries: readonly DeletionEntry[],
  onLeft?: (blocks: readonly BlockPosition[]) => void,
): Promise<DeletionId[]> {
  if (entries.length === 0) return [];
  return store.read((tx) => heldIn(tx, entries, undefined, onLeft));
}

/** A privacy deletion's confirmation as the log has it. */
interface LoggedConfirmation extends Pick<DeletionEntry, "confirmedSeq" | "positions"> {
  /** The sources it deleted, by their `seq` in this log. */
  readonly deleted: ReadonlySet<number>;
}

/**
 * For each privacy deletion of `entries`, its confirmation in the log: `none` where the log has no such
 * deletion, left out where what it has under that ID is not the same one. The register's may be
 * of another timeline: an earlier restore confirmed the deletion again, further on, and a backup
 * with the first confirmation was put back after it (03-deletion «The register entry follows the
 * restored log's confirmation»). Only where it is the same deletion: the event names it, and its
 * source data is the entry's, less what the log has not (a confirmation made again on a backup with
 * a part of it).
 */
async function confirmationsInLog(
  tx: ReadTx,
  entries: readonly DeletionEntry[],
  sources?: ReadonlyMap<string, readonly SourceInLog[]>,
): Promise<Map<string, LoggedConfirmation | "none">> {
  const byId = new Map(
    entries.filter((e) => (e.kind as string) !== "slot").map((e) => [e.deletion as string, e]),
  );
  const out = new Map<string, LoggedConfirmation | "none">(
    [...byId.keys()].map((id) => [id, "none"]),
  );
  const logged = (await loggedDeletions(tx)).filter((d) => byId.has(d.id));
  for (const d of logged) out.delete(d.id);
  if (logged.length === 0) return out;
  const metas = await readMetaBlocks(
    tx,
    logged.map((d) => d.confirmedSeq),
  );
  const found = sources ?? (await sourcesInLogOf(tx, [...byId.values()]));
  for (const d of logged) {
    const e = byId.get(d.id) as DeletionEntry;
    const m = metas.get(d.confirmedSeq);
    const target = m?.get("target") as { deletion?: unknown; sources?: Seq[] } | undefined;
    if (target?.deletion !== d.id) continue;
    const deleted = new Set(target.sources ?? []);
    const listed = new Set(e.sources);
    if ([...deleted].some((s) => !listed.has(s))) continue;
    if ((found.get(d.id) ?? []).some((s) => !deleted.has(s.seq))) continue;
    const positions = (m?.get("positions") ?? []) as unknown as DeletionEntry["positions"];
    out.set(d.id, {
      confirmedSeq: d.confirmedSeq,
      positions: positions.map((p) => ({ seq: p.seq, path: p.path })),
      deleted,
    });
  }
  return out;
}

/**
 * The positions of `e` to find cleared in a log with its confirmation `own` (`confirmationsInLog`) and
 * its deleted sources `there`. Where the entry has the events of its positions (`places`): the log's
 * list, and every place in an event this log has. The rest is of an entry an earlier release wrote,
 * whose list may be of any timeline. The log's; and the entry's too, but those from its own confirmation on,
 * where the log has another or none: in this log those places are other events', or none's yet. All of
 * the entry's where the log has another deletion under its ID (undefined). None where the log has
 * neither the deletion nor any of its sources, known by their IDs: every position is of an event
 * written with or after one of them, and what is there is another's.
 *
 * Where the log lacks a part of the entry's sources, known by their IDs, and its confirmation is of
 * exactly those it has, the entry's positions before both confirmations are not all this log's: a
 * `seq` given twice is another's here. The confirmation lists what this log has to clear; of the
 * entry's, those in the events of the sources it has are looked at, the same ones by their IDs; and,
 * where it has the entry's earliest source, those up to the end of the operation that recorded it: a
 * source's event, with its ID, is written once, so logs that have it are the same up to there. Not up
 * to a later source it has: the entry's list may come from a log with fewer of them, where a place
 * before that source is another's. The others are passed over (`passedOver`), for the host to report.
 */
const positionsToClear = async (
  tx: ReadTx,
  e: DeletionEntry,
  own: LoggedConfirmation | "none" | undefined,
  there: readonly SourceInLog[],
): Promise<{ readonly look: DeletionEntry["positions"]; readonly passedOver: number }> => {
  const all = (look: DeletionEntry["positions"]) => ({ look, passedOver: 0 });
  if (e.places !== undefined) {
    const here = await placesInLog(tx, e.places);
    return all(own === undefined || own === "none" ? here : [...own.positions, ...here]);
  }
  if (own === undefined) return all(e.positions);
  if (own === "none")
    return all(
      there.length === 0 && allIdsKnown(e) ? [] : e.positions.filter((p) => p.seq < e.confirmedSeq),
    );
  if (e.confirmedSeq === own.confirmedSeq) return all([...own.positions, ...e.positions]);
  const before = Math.min(e.confirmedSeq, own.confirmedSeq);
  const entrys = e.positions.filter((p) => p.seq < before);
  const has = new Set<number>(there.map((x) => x.seq));
  const partly =
    allIdsKnown(e) &&
    has.size < new Set(e.sources).size &&
    has.size === own.deleted.size &&
    [...own.deleted].every((x) => has.has(x));
  if (!partly) return all([...own.positions, ...entrys]);
  const listed = new Set(own.positions.map((p) => `${p.seq} ${p.path}`));
  const earliest = Math.min(...e.sources);
  const shared = has.has(earliest) ? await operationEnd(tx, earliest) : 0;
  const same = (p: { readonly seq: number }) => has.has(p.seq) || p.seq <= shared;
  return {
    look: [...own.positions, ...entrys.filter(same)],
    passedOver: entrys.filter((p) => !same(p) && !listed.has(`${p.seq} ${p.path}`)).length,
  };
};

/** The last `seq` of the operation event `seq` is of. */
async function operationEnd(tx: ReadTx, seq: number): Promise<number> {
  const r = await tx.query<{ last: unknown }>(
    "SELECT max(b.seq) AS last FROM log_events a JOIN log_events b ON b.op = a.op WHERE a.seq = $1",
    [seq] as never,
  );
  return Number(r.rows[0]?.last ?? 0);
}

/**
 * Whether the register's listing of `p` does not say that it has to be gone from this log: the group
 * key of a derived write, the hash of a decision. A group's key is listed by the deletion that leaves
 * the group without rows, though the events it is in may be older than every source that deletion
 * took: in a log without them the group can have its rows, and the key is the log's as it should be.
 * And a deletion of an earlier release had to list both kinds and did not always. Which of them are
 * due in this log is worked out from the log (`stillDue`).
 */
const byThisLog = (p: BlockPosition): boolean => p.path === "key" || p.path === "confirmation";

/** Of `blocks`, each there and of `byThisLog`'s kinds, those a deletion this log has had to clear. */
async function stillDue(tx: ReadTx, blocks: readonly BlockPosition[]): Promise<BlockPosition[]> {
  const of = (path: string) => blocks.flatMap((p) => (p.path === path ? [p.seq as number] : []));
  const due = {
    key: await keysDue(tx, of("key")),
    confirmation: await decisionsDue(tx, of("confirmation")),
  };
  return blocks.filter((p) => due[p.path as keyof typeof due].has(p.seq));
}

/**
 * `positionsHeld` in `tx`: a privacy deletion's at `positionsToClear`. A whole slot's entry lists no
 * positions: for it, every data block of its slot up to its confirmation's `upto` in the log
 * (03-deletion, the check after re-applying deletions), when the log has the confirmation.
 */
async function heldIn(
  tx: ReadTx,
  entries: readonly DeletionEntry[],
  onPassedOver?: (p: PositionsPassedOver) => void,
  /** Told of the blocks of `byThisLog`'s kinds the log should not have any more. */
  onLeft?: (blocks: readonly BlockPosition[]) => void,
): Promise<DeletionId[]> {
  const out: DeletionId[] = [];
  if (entries.length === 0) return out;
  const sources = await sourcesInLogOf(tx, entries);
  const inLog = await confirmationsInLog(tx, entries, sources);
  for (const e of entries) {
    if ((e.kind as string) === "slot") {
      if (await slotHeld(tx, e.deletion)) out.push(e.deletion);
      continue;
    }
    const { look: positions, passedOver } = await positionsToClear(
      tx,
      e,
      inLog.get(e.deletion),
      sources.get(e.deletion) ?? [],
    );
    if (passedOver > 0) onPassedOver?.({ deletion: e.deletion, positions: passedOver });
    const held = await holdingContent(tx, positions);
    // What the log's own confirmation lists is to be cleared, whatever it is. Of the places only the
    // register has, an earlier release's list has blocks nobody gave, which nothing clears now; and
    // those of `byThisLog`'s kinds are never refused: this log may rightly have them, and those it
    // should not have are told of.
    const own = inLog.get(e.deletion);
    const at = (p: BlockPosition) => `${p.seq} ${p.path}`;
    const logs = new Set(own !== undefined && own !== "none" ? own.positions.map(at) : []);
    const left = own === undefined ? [] : held.filter((p) => !logs.has(at(p)) && byThisLog(p));
    if (left.length > 0 && onLeft !== undefined) onLeft(await stillDue(tx, left));
    const rest = held.filter((p) => !left.includes(p));
    if (rest.length === 0) continue;
    const nobodys = e.places === undefined ? new Set<string>() : await givenByNobody(tx, rest);
    if (rest.some((p) => logs.has(at(p)) || !nobodys.has(at(p)))) out.push(e.deletion);
  }
  return out;
}

/**
 * Whether a data block of whole slot deletion `id`'s slot, up to its confirmation's `upto` in the
 * log, holds a body: addresses and whether a body is there, never the body.
 */
async function slotHeld(tx: ReadTx, id: DeletionId): Promise<boolean> {
  const d = (
    await tx.query<{ confirmed_seq: unknown; slot_id: string | null }>(
      "SELECT confirmed_seq, slot_id FROM deletions WHERE id = $1 AND kind = 'slot'",
      [id],
    )
  ).rows[0];
  if (d === undefined || d.slot_id === null) return false;
  const confirmed = Number(d.confirmed_seq) as Seq;
  const upto = (
    (await readMetaBlocks(tx, [confirmed])).get(confirmed)?.get("target") as
      | { upto?: unknown }
      | undefined
  )?.upto;
  if (typeof upto !== "number") return false;
  const r = await tx.query<{ type: string; path: string }>(
    `SELECT e.type, c.path FROM log_events e JOIN log_content c ON c.seq = e.seq
     WHERE e.slot = $1 AND e.seq <= $2 AND c.body IS NOT NULL`,
    [d.slot_id, upto],
  );
  return r.rows.some((x) => !isMetaBlock(x.type, x.path));
}
