// A whole slot's deletion cancelled, queried and listed: the kernel's part of
// `slots.cancel_deletion`, `slots.deletion_status` and `slots.list_deletions` (04-contract
// «slots.cancel_deletion», «slots.deletion_status», «slots.list_deletions»; 04-contract-types §8.8
// to §8.10; 03-data-model/03-deletion.md «Deleting a whole slot», «The deletion register: restoring
// a backup does not bring deletions back»).
//
// The three are given to user sessions only, and the session is judged before the deletion ID is
// looked up, so that whether an ID exists makes no difference to a connection's answer. The service
// judges it before calling; each entry here judges it again first, so that a caller that reaches the
// kernel otherwise gets the same answer.
//
// The entries below fix the interface only and are not built yet: each answers
// `not_in_this_version` (`operation`, naming its operation), as the whole slot's deletion is not
// reachable from any surface in this version (07-scope-v1 §7). `deletionKindOf`, the lookup the
// service dispatches by, is built.

import type { Instant, Seq } from "@fluxvita/saveslot-contract-core";
import type { AnchorStore, DeletionId } from "../store/anchor.ts";
import type { ReadTx, TenantStore } from "../store/ports.ts";
import { WriteError } from "../write/errors.ts";
import type { OpsContext } from "./context.ts";
import type { PlaceState } from "./deletion-states.ts";

/** The states of a whole slot's deletion (04-contract-types §8.9, §8.10). */
export type SlotDeletionStateName = "pending" | "cancelled" | "executed";

/** 04-contract-types §8.8 `SlotsCancelDeletionResult`. */
export interface SlotDeletionCancelReceipt {
  readonly deletion: string;
  /** The cancellation event's `seq`. */
  readonly seq: Seq;
  /** `name` is not given once the slot has later been executed (confirmed again and executed). */
  readonly slot: { readonly slot_id: string; readonly name?: string };
  /** The items closed at the confirmation and restored to open: at most 50, with the total. */
  readonly items_restored: readonly { readonly item: string; readonly type: string }[];
  readonly items_restored_total: number;
  readonly cancelled_at: Instant;
}

/** 04-contract-types §8.9 `SlotsDeletionStatusResult`. */
export interface SlotDeletionStatus {
  readonly kind: "slot";
  readonly deletion: string;
  readonly slot_id: string;
  /** Before execution only: the slot's name is cleared with the deletion. */
  readonly name?: string;
  readonly state: SlotDeletionStateName;
  readonly confirmed_at: Instant;
  /** For an immediate deletion, the instant of confirmation. */
  readonly expires_at: Instant;
  readonly cancelled_at?: Instant;
  /** The recording instant of the tombstone. */
  readonly executed_at?: Instant;
  /** Past its expiry and not yet executed. */
  readonly overdue?: true;
  /** Each place's state, as the `delete` receipt gives it (./deletion-states.ts). */
  readonly states: readonly PlaceState[];
}

/** One entry of `slots.list_deletions` (04-contract-types §8.10 `SlotsListDeletionsResult`). */
export interface ListedSlotDeletion {
  readonly deletion: string;
  readonly slot_id: string;
  /** While the slot still exists (pending, or cancelled and not executed since). */
  readonly name?: string;
  readonly state: SlotDeletionStateName;
  readonly confirmed_at: Instant;
  readonly expires_at: Instant;
  readonly cancelled_at?: Instant;
  readonly executed_at?: Instant;
  readonly overdue?: true;
}

/**
 * `slots.list_deletions` parameters (04-contract-types §8.10), but `kind`, which the service checks
 * (`slot` only); `position` is the service's unsigned page, as in `connections.list`.
 */
export interface ListSlotDeletionsParams {
  /** Not given: all. */
  readonly state?: SlotDeletionStateName;
  readonly limit?: number;
  readonly position?: string;
}

/** `slots.list_deletions`'s result, the page's position unsigned (the service wraps it as `next_cursor`). */
export interface ListSlotDeletionsResult {
  readonly total: number;
  /** Newest confirmation first. */
  readonly deletions: readonly ListedSlotDeletion[];
  readonly next_position?: string;
}

/** The answer of an entry not built yet. */
const notYet = (operation: string) =>
  new WriteError("not_in_this_version", `${operation} is not in this version`, {
    reason: "operation",
    operation,
  });

/**
 * Cancels whole slot deletion `params.deletion` within its grace period (04-contract
 * «slots.cancel_deletion»; 03-deletion «Deleting a whole slot», "Cancellation"). Not built yet:
 * `not_in_this_version` (`operation`).
 *
 * A user session only, judged before the ID is looked up: a connection gets `insufficient_scope`
 * (`required_scope: "user_session"`) whatever the ID. Then, for a user session:
 * - an ID that is no deletion: `not_found` (`deletion`); a privacy deletion's ID: the same, with
 *   `use: "resolve_cancel"` and nothing else about it;
 * - past the grace period, executed or not: `item_closed` (`expired`) with `expires_at` only;
 * - cancelled already: the first result again, no event recorded and no `replayed`; its slot's
 *   `name` left out once the slot has since been confirmed again and executed.
 * No version is checked. It takes no `Idempotency-Key`. Otherwise, in the tenant's write
 * transaction: `deletion.cancelled` with `restored_items` (the items the confirmation closed, open
 * again as they were), the slot no longer frozen with the same `slot_id`, tables and data; then,
 * after the commit, the register entry becomes `cancelled` (03-deletion «The deletion register:
 * restoring a backup does not bring deletions back»). The receipt: the deletion, the cancellation's
 * `seq`, the slot, `items_restored` (at most 50) with its total, `cancelled_at`.
 */
export async function cancelSlotDeletion(
  _store: TenantStore,
  _anchor: AnchorStore,
  _ctx: OpsContext,
  _params: { readonly deletion: string },
): Promise<SlotDeletionCancelReceipt> {
  throw notYet("slots.cancel_deletion");
}

/**
 * Whole slot deletion `params.deletion` as it stands (04-contract «slots.deletion_status»), in any
 * state: pending, cancelled or executed. Read-only. Not built yet: `not_in_this_version`
 * (`operation`).
 *
 * A user session only, judged before the ID is looked up: a connection gets `not_found` (`item`),
 * as for an ID that does not exist, whatever the ID. For a user session, an ID that is not a whole
 * slot's deletion is `not_found` (`deletion`). The result: `kind: "slot"`, the deletion, its
 * `slot_id`, the slot's `name` before execution only, the state, the instants of confirmation,
 * expiry and cancellation or execution, `overdue` once past its expiry and not executed, and each
 * place's state (`states`, as in the `delete` receipt; `local` as there).
 */
export async function slotDeletionStatus(
  _store: TenantStore,
  _ctx: OpsContext,
  _params: { readonly deletion: string; readonly local?: boolean },
): Promise<SlotDeletionStatus> {
  throw notYet("slots.deletion_status");
}

/**
 * The tenant's whole slot deletions (04-contract «slots.list_deletions»), newest confirmation
 * first, filtered by `state`, paged as `connections.list`; those the user holds no receipt for
 * included (confirmed elsewhere, regenerated by a restore, imported). Read-only. Not built yet:
 * `not_in_this_version` (`operation`).
 *
 * A user session only: a connection gets `insufficient_scope` (`required_scope: "user_session"`).
 * A page position no longer valid is `handle_expired`, as on other lists. Each entry: the deletion,
 * its `slot_id`, the slot's `name` while the slot exists, the state, the instants, `overdue`.
 */
export async function listSlotDeletions(
  _store: TenantStore,
  _ctx: OpsContext,
  _params: ListSlotDeletionsParams = {},
): Promise<ListSlotDeletionsResult> {
  throw notYet("slots.list_deletions");
}

/**
 * The kind of deletion `id` in the deletions table, or `undefined` when there is none: what the
 * service dispatches a deletion ID by (`GET /v1/deletions/{id}`, 05-surfaces §14). It judges no
 * visibility: the caller decides what to answer (a connection asking a whole slot's deletion gets
 * `not_found` (`item`), as for an absent ID).
 */
export async function deletionKindOf(
  tx: ReadTx,
  id: DeletionId,
): Promise<"privacy" | "slot" | undefined> {
  const r = await tx.query<{ kind: string }>("SELECT kind FROM deletions WHERE id = $1", [id]);
  const kind = r.rows[0]?.kind;
  if (kind === undefined || kind === "privacy" || kind === "slot") return kind;
  throw new WriteError("internal", `deletion ${id} is of an unknown kind`, {
    reason: "inconsistent",
  });
}
