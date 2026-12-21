// A whole slot's deletion carried out: the whole-slot branch of the internal operation
// `expireDeletions` (02-architecture «Contract operations and internal operations», «Physical
// erasure on time»; 03-data-model/03-deletion.md «Deleting a whole slot», "Due execution",
// "What is deleted, what is kept", "Immediately"; 09-event-format «Deleting a whole slot»).
//
// It is its own entry, not a branch of `executeDeletion` (./deletion-execute.ts), for what differs
// from a privacy deletion's: the tombstone's form (`v` = 2, `upto`, `confirmed`, `max_ids` and the
// listed deletions, in place of positions), the privacy deletions of the slot carried out with it
// (no tombstone of their own, executed in the deletions table and in the register at the same
// time), the bounded wait to drop the slot's tables and its outcome (rolled back, still pending),
// which is no error to its callers but a deletion deferred. Its callers are in the kernel: the
// due-time scan (`runDueDeletions`, ./maintenance.ts), which dispatches on the deletion's kind, and
// the confirmation with `immediate` (`confirmSlotDeletion`, ./slot-deletion.ts). No outer layer
// calls it: the service and the daemon reach it through those two.
//
// The entry fixes the interface only and is not built yet: it answers `not_in_this_version`
// (`operation`, `expireDeletions`). It is unreachable in this version: the due-time scan leaves a
// whole slot's deletion out and the confirmation refuses `immediate` (07-scope-v1 §7).

import type { Seq, TenantId } from "@fluxvita/saveslot-contract-core";
import type { AnchorStore } from "../store/anchor.ts";
import type { TenantStore } from "../store/ports.ts";
import { WriteError } from "../write/errors.ts";

/**
 * Why a whole slot's deletion due was not carried out, the deletion staying pending (overdue):
 * `drop_waited`, its tables not dropped within their wait (02-architecture «Dropping a table waits a
 * bounded time»; the service log's `tenant_drop_waited`), the tombstone transaction rolled back with
 * nothing changed. Any other failure is thrown, as by `executeDeletion`.
 */
export type SlotExecutionDeferral = "drop_waited";

/** What carrying out a whole slot's deletion did. */
export type SlotExecutionOutcome =
  | {
      readonly execution: "executed";
      /** The tombstone's `seq`. */
      readonly seq: Seq;
      /** The privacy deletions of the slot carried out with it (listed `executed` on the tombstone). */
      readonly alsoExecuted: readonly string[];
    }
  | { readonly execution: "deferred"; readonly why: SlotExecutionDeferral };

/**
 * Carries out whole slot deletion `input.id` (03-deletion «Deleting a whole slot», "Due execution").
 * Not built yet: `not_in_this_version` (`operation`, `expireDeletions`).
 *
 * In one tenant write transaction: the deletion read under the lock; with `ifDueBy` (the due-time
 * scan's), one no longer pending (carried out or cancelled since it was read) or not due by then is
 * left alone and the result is `undefined`; without it, one not pending is refused (`internal`,
 * `inconsistent`). Then `deletion.executed` at `v` = 2, `system`, `trigger: "deletion_expiry"`,
 * `target.reason: "expiry"` (an immediate deletion's too: it is the same path), `target.upto` taken
 * from the confirmation event, with `confirmed`, the confirmation's `max_ids` and one
 * `deletions/<k>` for each deletion the confirmation listed (09-event-format «Deleting a whole
 * slot»): a privacy deletion of the slot still pending is listed `executed`, the others in their
 * state. Applied as `planSlotTombstone` (../apply/deletion.ts) plans it, its physical tables dropped
 * within `DROP_WAIT_MS`: every data block of the slot up to `upto` cleared, the slot and everything
 * of it out of the materialized state, its request keys among them (the `schema_draft` that created
 * it can be sent again and creates a new slot). When the drop does not get its lock in time, the
 * whole transaction is rolled back with nothing changed and the result is `deferred`
 * (`drop_waited`): the deletion stays pending, overdue, and the next run of the due-time scan tries
 * again (in this version at its next run, not with back-off; 07-scope-v1 §7).
 *
 * After the commit, the register: this deletion's entry and the entry of each privacy deletion
 * carried out with it become `executed` (03-deletion «The deletion register: restoring a backup does
 * not bring deletions back»); a failure there is left to normal opening's reconciliation, as after
 * `executeDeletion`. The residue clean-up is the host's to run after it, as after any due run, with
 * the fixed set of tables 02-architecture «Physical erasure on time» names for a whole slot's
 * tombstone, worked out by the residue plan from the tombstone (`upto` in its `target`), not handed
 * in here.
 */
export async function executeSlotDeletion(
  _store: TenantStore,
  _anchor: AnchorStore,
  _input: {
    readonly tenant: TenantId;
    readonly id: string;
    readonly now: string;
    /** As `executeDeletion`'s: carry it out only if it is still pending and due by this time. */
    readonly ifDueBy?: string;
  },
): Promise<SlotExecutionOutcome | undefined> {
  throw new WriteError("not_in_this_version", "executeSlotDeletion is not in this version", {
    reason: "operation",
    operation: "expireDeletions",
  });
}
