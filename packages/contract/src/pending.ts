// Pending items (docs/zh-CN/spec/04-contract-types.md §4.8 `pending`), plus `Span` (§4.7), which
// item details use.

import {
  type CandidateCause,
  type DeletionKind,
  type DeletionOrigin,
  EVENT_DECISIONS,
  EVENT_ITEM_TYPES,
  type Intent,
  type ItemCreatedReason,
  type LiteralResult,
  type SourceLevel,
  type SupersededReason,
  type TombstoneReason,
} from "@fluxvita/saveslot-contract-core";
import type {
  Actor,
  CommonParams,
  CommonResult,
  DraftId,
  FieldName,
  Instant,
  Interval,
  ItemId,
  ItemVer,
  PageParams,
  PageResult,
  Seq,
  SlotName,
  SourceId,
  Sv,
  TargetRef,
  UntrustedText,
  Value,
  Values,
  Ver,
} from "./common.ts";
import type { MigrationStatus, SchemaChange, SchemaImpact } from "./schema.ts";

/** The value sets of an item's reasons and causes (the event format's), for a client that shows them. */
export {
  CANDIDATE_CAUSES,
  DELETION_ORIGINS,
  ITEM_CREATED_REASONS,
  SUPERSEDED_REASONS,
} from "@fluxvita/saveslot-contract-core";
/**
 * 04-contract-types §4.8 `SupersededReason`, §5.1 `Intent`, §2 `SourceLevel`, §4.6
 * `TombstoneReason`: the event format's sets are the contract's without the `@later` values.
 */
export type { Intent, SourceLevel, SupersededReason, TombstoneReason };

/** 04-contract-types §4.8 `ItemType`: the event format's item types plus `deletion`. */
export const ITEM_TYPES = [...EVENT_ITEM_TYPES, "deletion"] as const;
/** 04-contract-types §4.8 `ItemType`. */
export type ItemType = (typeof ITEM_TYPES)[number];

/** 04-contract-types §4.8 `ItemStatus`. */
export const ITEM_STATUSES = ["open", "resolved", "superseded"] as const;
/** 04-contract-types §4.8 `ItemStatus`. */
export type ItemStatus = (typeof ITEM_STATUSES)[number];

/** 04-contract-types §4.8 `ItemReason`: `item.created` reasons plus the deletion origins. */
export type ItemReason = ItemCreatedReason | DeletionOrigin;

/** 04-contract-types §4.8 `Decision`: the event format's decisions plus `cancel` (deletion). */
export const DECISIONS = [...EVENT_DECISIONS, "cancel"] as const;
/** 04-contract-types §4.8 `Decision`. */
export type Decision = (typeof DECISIONS)[number];

/** 04-contract-types §4.7 `Span`: values over a span of business time; `values: null` = no value. */
export interface Span extends Interval {
  values: Values | null;
}

/** 04-contract-types §4.8 `ItemTarget`. `unit`: fields of the conflict unit, `["*"]` = existence. */
export interface ItemTarget extends TargetRef {
  unit?: Array<FieldName | "*">;
  /**
   * Spans of the item on a state table, ascending, not touching; only the first may be open at the
   * start (`valid_from` null), and the whole time is the one span with both ends null.
   */
  spans?: Interval[];
}

/** 04-contract-types §4.8 `ItemResolution`: resolved by a decision, or a deletion executed on expiry. */
export type ItemResolution =
  | {
      decision: Decision;
      /** take_candidate: the index of the candidate taken in the item's `candidates[]`. */
      candidate?: number;
      seq: Seq;
      at: Instant;
      actor: Actor;
      note?: UntrustedText;
    }
  | { executed: true; seq: Seq; at: Instant; reason: TombstoneReason };

/** 04-contract-types §4.8 `PendingParams`. With `id` it is a detail read. */
export interface PendingParams extends CommonParams, PageParams {
  id?: ItemId;
  slot?: SlotName;
  type?: ItemType;
  /** Default `open`. */
  status?: ItemStatus | "all";
  /** List only: each item also gets `summary`. Default false; the MCP tool does not take it. */
  summary?: boolean;
}

/**
 * 04-contract-types §4.8 `PendingListResult.items[].summary`: a line without values (only reading
 * the details counts as reading the item). `fields`: by their names in the item's `sv`, in the
 * table's order; an awaiting item's proposal's and a conflict item's unit's, empty when a whole row
 * is revoked; a flagged item's `duplicate_keys` group, always. `changes`: a schema
 * change's number of changes, all of them. `totals`: a deletion's, as `DeletionDetail.totals`.
 */
export interface PendingSummary {
  fields?: FieldName[];
  changes?: number;
  totals?: { sources: number; rows: number; derived: number };
}

/** 04-contract-types §4.8 one entry of `PendingListResult.items`. */
export interface PendingListItem {
  id: ItemId;
  type: ItemType;
  status: ItemStatus;
  slot: SlotName;
  /** As `ItemBase.sv`: the current version when the item was last open. */
  sv: Sv;
  target?: ItemTarget;
  reason: ItemReason;
  opened_at: Instant;
  opened_by: Actor;
  /** deletion: past due but not yet physically deleted. */
  overdue?: true;
  /** The target is affected by a deletion still pending: no decision now (the detail's `blocked`); a `schema_change` item can still be rejected. */
  blocked?: true;
  /** With `summary: true` only. */
  summary?: PendingSummary;
}

/** 04-contract-types §4.8 `PendingListResult`. */
export interface PendingListResult extends CommonResult, PageResult {
  items: PendingListItem[];
}

/** 04-contract-types §4.8 `RefusedDecision`: a decision nobody can take on the item now, and why. */
export interface RefusedDecision {
  decision: Decision;
  reason: "first_creation" | "row_left_absent" | "required_left_empty";
  /** Of `required_left_empty`: the fields that would be left without a value. */
  fields?: FieldName[];
}

/** 04-contract-types §4.8 `ItemBase`. */
export interface ItemBase {
  id: ItemId;
  item_ver: ItemVer;
  /**
   * The schema version the item's values, units and field names are in: the current one when it
   * was last open (open: the current version; closed: the one in effect before the operation that
   * closed it, its resolution or what superseded it).
   */
  sv: Sv;
  status: ItemStatus;
  slot: SlotName;
  reason: ItemReason;
  opened_at: Instant;
  opened_by: Actor;
  /**
   * Decisions the current credential may use; empty when closed, or when `blocked` (a
   * `schema_change` item keeps `reject` then). A connection's
   * do not list those in `user_session_only`, nor a resolution that would remove only another
   * connection's writes.
   */
  decisions: Decision[];
  /**
   * Decisions accepted only from a user session, derived from the judgement when the slot policy
   * `undo_revoke_others` is `user_confirms` (04-contract §6): `confirm` of an awaiting undo or revoke
   * a connection proposed that would remove what another principal wrote; `take_candidate`,
   * `take_previous` and a flagged item's `revoke` that no connection could take: what they would
   * remove has two or more writers, or its one writer is not a connection. And, when the slot
   * policy's `user_session_only` holds it, the `confirm` of a `schema_change` item that takes
   * something away or changes it (04-contract §6). The same whoever views,
   * user sessions included. As the item is when viewed, under the current policy: for reference
   * only, `resolve` judges again. Not given when there are none.
   */
  user_session_only?: Decision[];
  /**
   * Server mode, when `user_session_only` is not empty: the address of a one-time confirmation
   * page (05-surfaces «Confirmation page for the user in person»), handed to the user to confirm in
   * a browser as themselves. The same while its token is live; not given in local mode.
   */
  confirm_url?: string;
  /**
   * The target is affected by a deletion still pending (items other than `deletion` and
   * `schema_change`): `decisions` is empty and any decision is `invalid_argument`
   * (`pending_deletion_target`). A `schema_change` item: its switch would leave these deletions
   * with no way to be cancelled, and only `confirm` is refused. `deletions` by operation; `expires_at` the latest due.
   */
  blocked?: { reason: "pending_deletion"; deletions: ItemId[]; expires_at: Instant };
  /**
   * Decisions an item of this kind takes and nobody can take now, each with why; `decisions` has
   * only the others. `first_creation`: `confirm` of an `undo` that waited, as what it undoes is the
   * first creation by now, after a deletion. `row_left_absent`, `required_left_empty`: that `confirm`,
   * or a conflict item's `take_previous`, would leave the entity with no day it can be read on, or a
   * required field without the value it had. Each is `invalid_argument` (`undo_target`). Not given
   * when there are none, nor with `blocked`. As the item is when viewed: `resolve` judges again. Of a
   * decision or reason not known here: say that it cannot be done now, and go by `decisions`.
   */
  decisions_refused?: RefusedDecision[];
  /** status `resolved`. */
  resolution?: ItemResolution;
  /** status `superseded`. */
  superseded?: { reason: SupersededReason; by?: Seq; at: Instant };
}

/** 04-contract-types §4.8 `AwaitingImpact`: what taking effect would change. */
export interface AwaitingImpact {
  /** Segments that would be overwritten; `valid` on state tables only (other rows have none). */
  overwritten?: Array<{ field: FieldName; valid?: Interval; value: Value; seq: Seq; actor: Actor }>;
  /** Gaps without a value that would be filled; `valid` on state tables only. */
  filled_gaps?: Array<{ field?: FieldName; valid?: Interval; revoked_by?: Seq }>;
  /**
   * The later writes whose result a reader would see change once confirmed, in the revert's record
   * or not (03-data-model/04-write-and-read «Undoing a write (undo)»): each with the fields whose
   * result changes, "*" for a revoke. An entry says at least part of that write's result changes.
   */
  reverted?: Array<{ seq: Seq; actor: Actor; fields: Array<FieldName | "*"> }>;
  /** Rows still referencing the row. */
  /** High impact ②: each row still referring to the target, by the ref field that does. */
  referrers?: Array<TargetRef & { field: FieldName }>;
}

/** 04-contract-types §4.8 `AwaitingDetail`. */
export interface AwaitingDetail extends ItemBase {
  type: "awaiting_confirmation";
  target: ItemTarget;
  /** `set` values; `set: null` a revoke; a revert gives `revert` instead of `set`. */
  proposal: {
    seq: Seq;
    actor: Actor;
    intent: Intent;
    set?: Values | null;
    /** `dropped_fields`: fields the undone write gave that a schema switch dropped since, not written back. */
    revert?: { undo: Seq; include_later?: boolean; dropped_fields?: FieldName[] };
    valid?: Interval;
  };
  /**
   * The row at the item version's operation. `partially_deleted`: a value there a deletion still
   * pending removed is left out (not null): a closed item's version is not moved by a later deletion.
   */
  current: { values?: Values; spans?: Span[]; partially_deleted?: true };
  impact: AwaitingImpact;
}

/** 04-contract-types §4.8 `FlaggedDetail`. */
export interface FlaggedDetail extends ItemBase {
  type: "flagged";
  target: ItemTarget;
  /** Rows suspected to duplicate it: at most 10, most recently written first. */
  related: TargetRef[];
  /** The `duplicate_keys` group that matched. */
  keys: FieldName[];
  matched_values?: Values;
  /** A value of `matched_values` a deletion still pending removed is left out (not null). */
  partially_deleted?: true;
}

/** 04-contract-types §4.8 `Candidate`. */
export interface Candidate {
  /** Index in the item; used by `take_candidate`. */
  index: number;
  seq: Seq;
  actor: Actor;
  /** A `revoke` candidate has no `values`. */
  intent: Intent;
  /** The version it carried. */
  ver: Ver;
  values?: Values;
  /** State tables: the candidate's interval. */
  valid?: Interval;
  cause: CandidateCause;
  level?: SourceLevel;
  literal?: LiteralResult;
}

/** 04-contract-types §4.8 `ConflictDetail`. */
export interface ConflictDetail extends ItemBase {
  type: "conflict";
  target: ItemTarget;
  /** The effective side at the item version's operation number. */
  effective: {
    seq?: Seq;
    actor?: Actor;
    values?: Values;
    spans?: Array<Span & { seq?: Seq; actor?: Actor }>;
    exists: boolean;
    /** A value there a deletion still pending removed is left out (not null): a closed item's version is not moved by a later deletion. */
    partially_deleted?: true;
  };
  candidates: Candidate[];
  /** Reason `restored_candidate`: the item the candidate came from. */
  related_item?: ItemId;
  /**
   * The row at the merge base, as recorded then. `partially_deleted`: a value there a deletion
   * still pending removed is left out (not null); `take_previous` writes back the state at that
   * place after the deletion, which may differ.
   */
  previous: {
    seq: Seq;
    exists: boolean;
    values?: Values;
    spans?: Span[];
    partially_deleted?: true;
  };
  /**
   * The writes after the merge base whose result a reader would see change if `take_previous` were
   * decided now, by the rule `AwaitingImpact.reverted` follows (03-data-model/04-write-and-read
   * «Undoing a write (undo)»): each with the fields whose result changes, "*" for a revoke.
   */
  reverted_by_previous: Array<{ seq: Seq; actor: Actor; fields: Array<FieldName | "*"> }>;
  /** Fields the writes since the merge base gave that a schema switch dropped: `take_previous` does not write them back. */
  dropped_fields?: FieldName[];
  /** Keyed by candidate index: what a high-impact candidate would overwrite. */
  candidate_impact?: Record<string, AwaitingImpact>;
}

/** 04-contract-types §4.8 `SchemaChangeDetail`. */
export interface SchemaChangeDetail extends ItemBase {
  type: "schema_change";
  draft: DraftId;
  target_sv: Sv;
  changes: SchemaChange[];
  /** Estimate at submission. */
  impact: SchemaImpact;
  migration?: MigrationStatus;
}

/** 04-contract-types §4.8 `DeletionState`. */
export interface DeletionState {
  /**
   * store: logically_deleted → physically_deleted. backups: retained → expired. residue (copies in
   * the database's files after the physical deletion): listed only while there are some or they
   * cannot be cleaned up, `retained`. Where the deployment cleans up in place: from the execution
   * (since then) until the clean-up after it is done. Where it cannot clean up in place: from the
   * confirmation (since then, with `missing`, no `due`) until the grants are supplied.
   */
  place: "store" | "backups" | "residue";
  state: "logically_deleted" | "physically_deleted" | "retained" | "expired";
  since: Instant;
  /** When the next state is expected. */
  due?: Instant;
  overdue?: true;
  /** Local mode: deferred to the next start. */
  deferred_to_next_start?: true;
  /** backups: false = not managed by saveslot. */
  managed?: boolean;
  /**
   * residue: what the deployment lacks for the in-place clean-up; given, the residue stays (no due)
   * until it is supplied. residue's due: the next try of a clean-up not done (overdue then).
   */
  missing?: Array<"pg_maintain" | "pg_checkpoint" | "pg_switch_wal" | "wal_recycle">;
  /**
   * residue: given once the tables, indexes and statistics of the tenant's own database are cleaned
   * up; the places listed are not yet. Says nothing of copies elsewhere (archives, standbys, backups).
   */
  left?: Array<"write_ahead_log">;
}

/**
 * 04-contract-types §4.8 `Uncancellable`: why a deletion still pending can no longer be cancelled.
 * `row_erased`: `deletion` was carried out on one of its rows. `row_written`: operation `op` wrote to
 * one after its confirmation. Later versions may give other reasons: read one not known as "it can no
 * longer be cancelled".
 */
export type Uncancellable =
  | { reason: "row_erased"; deletion: ItemId }
  | { reason: "row_written"; op: Seq };

/**
 * 04-contract-types §4.8 `CancelLimit`: what limits cancelling a deletion besides its own grace
 * period, as things stand when it is given.
 */
export interface CancelLimit {
  /**
   * Only when sooner than its own expiry: another deletion of one of its rows,
   * `cancellable_until_by`, is carried out then, and this one can no longer be cancelled after it.
   */
  cancellable_until?: Instant;
  cancellable_until_by?: ItemId;
  /** It can no longer be cancelled, though still pending; `cancellable_until` is then not given. */
  uncancellable?: Uncancellable;
}

/** 04-contract-types §4.8 `DeletionDetail`. */
export interface DeletionDetail extends ItemBase, CancelLimit {
  type: "deletion";
  /** A whole slot's deletion gives no `deletion` item (09-event-format «Deleting a whole slot»). */
  kind: Exclude<DeletionKind, "slot">;
  expires_at: Instant;
  /** Past its expiry and not yet physically erased (open, no decision). */
  overdue?: true;
  totals: { sources: number; rows: number; derived: number };
  /**
   * What it deletes, IDs only, at most 50 of each (all in `totals`): the sources in the order of
   * its confirmation; the rows (`sources_changed` ones included) in the order its confirmation
   * lists them.
   */
  sources: SourceId[];
  rows: TargetRef[];
  /**
   * The deletions to cancel before this one, the last confirmed first, with when each is carried
   * out, those to cancel before these included: cancelling this one first may leave them
   * impossible to cancel. Each with its own `CancelLimit`: another deletion of one of its rows can
   * end sooner until when it can be cancelled. Details only; absent when there are none.
   */
  cancel_first?: Array<{ deletion: ItemId; expires_at: Instant } & CancelLimit>;
  states: DeletionState[];
}

/** 04-contract-types §4.8 `ItemDetail`. */
export type ItemDetail =
  | AwaitingDetail
  | FlaggedDetail
  | ConflictDetail
  | SchemaChangeDetail
  | DeletionDetail;

/** 04-contract-types §4.8 `PendingDetailResult`. */
export type PendingDetailResult = CommonResult & ItemDetail;

/** 04-contract-types §4.8: the result of `pending`, a list or (with `id`) a detail. */
export type PendingResult = PendingListResult | PendingDetailResult;
