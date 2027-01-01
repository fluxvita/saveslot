// Privacy deletion (docs/zh-CN/spec/04-contract-types.md §4.7 `deletion_preview`, §5.4 `delete`):
// the preview of deleting some source data with the handle that confirms it, and the receipt of
// the confirmation. The fields this version does not give yet (07-scope-v1 §7: `dangling_refs`,
// `orphaned_sources`) are optional here. A whole slot's deletion (`kind: "slot"`, 03-deletion
// «Deleting a whole slot») has a preview and a receipt of its own shape, and is cancelled, queried and
// listed by its own administrative operations (§8.8 to §8.10).

import type { TableId } from "@fluxvita/saveslot-contract-core";
import type {
  Actor,
  CommonParams,
  CommonResult,
  ConnectionId,
  Cursor,
  DeleteConfirm,
  FieldName,
  Instant,
  Interval,
  ItemId,
  ItemVer,
  PageParams,
  PageResult,
  Seq,
  SlotId,
  SlotName,
  SourceId,
  Sv,
  TableName,
  TargetRef,
  UntrustedText,
  Value,
  Values,
  Ver,
  WriteCommonParams,
} from "./common.ts";
import type {
  AwaitingImpact,
  CancelLimit,
  Decision,
  DeletionState,
  ItemType,
  Span,
  SupersededReason,
} from "./pending.ts";
import type { DerivedChange, PremiseAffected } from "./write.ts";

/**
 * 04-contract-types §4.7 `DeletionPreviewParams`: by source data, a whole slot by its `slot_id`
 * (never by name), or again by a `dc_` handle.
 */
export type DeletionPreviewParams =
  | (CommonParams & PageParams & { kind: "privacy"; sources: SourceId[] })
  | (CommonParams & { kind: "slot"; slot_id: SlotId })
  | (CommonParams & PageParams & { confirm: DeleteConfirm });

/** 04-contract-types §4.7 `DeletionRowResult.result`. */
export const DELETION_ROW_RESULTS = [
  "deleted",
  "kept_fields_cleared",
  "fields_reverted",
  "resegmented",
  "sources_changed",
] as const;
/** 04-contract-types §4.7 `DeletionRowResult.result`. */
export type DeletionRowResultCode = (typeof DELETION_ROW_RESULTS)[number];

/** 04-contract-types §4.7 `DeletionRowResult`: what a row or entity becomes, and why. */
export interface DeletionRowResult {
  target: TargetRef;
  result: DeletionRowResultCode;
  /**
   * The row or entity does not exist before the deletion and does after it: a revoke the deletion
   * takes out of effect, for one. `result` is `fields_reverted`. A receipt rebuilt from the log
   * gives it for an entity only.
   */
  absent_before?: true;
  /**
   * What it is after the deletion. Not given when deleted, nor for an event or timeless row that
   * does not exist after and was not deleted (revoked throughout, `sources_changed`: what the
   * deleted sources gave it is removed from its history). A row existing with every field empty
   * gives `values` empty.
   */
  after?: { values?: Values; spans?: Span[] };
  gaps_opened?: Array<{ valid: Interval; cause: "required_field_removed" | "revocation_extended" }>;
  cleared?: FieldName[];
  /**
   * State tables: the stretches without a value before the deletion and with one after it, the
   * counterpart of `gaps_opened`; the earliest 50. Not given in a receipt rebuilt from the log.
   */
  gaps_closed?: Interval[];
  /** The number of all of them, given when there are more than listed. */
  gaps_closed_total?: number;
  /**
   * Each field whose value becomes that of another write in effect before the deletion, one entry a
   * stretch; `valid` on state tables. The earliest 50 of the row. Not given in a receipt rebuilt
   * from the log.
   */
  reverted_to?: Record<
    FieldName,
    Array<{
      value: Value;
      from_seq?: Seq;
      schema_const?: { sv: Sv };
      valid?: Interval;
      reason: "later_write_removed" | "revert_source_removed" | "revoke_removed";
    }>
  >;
  /** The number of all its entries, given when there are more than listed. */
  reverted_to_total?: number;
  /** Each required field: the writes still giving it after the deletion (`[]`: none). */
  basis?: Record<FieldName, Seq[]>;
  external_key_removed?: true;
  external_key_frozen?: { also_by?: ItemId[] };
  co_evidence?: Array<{ seq: Seq; fields: FieldName[]; sources: SourceId[] }>;
}

/** 04-contract-types §4.7 `not_deleted[].kind`. */
export const NOT_DELETED_KINDS = [
  "external_file",
  "schema_text",
  "retained_metadata",
  "connection_names",
  "operation_labels",
] as const;

/** 04-contract-types §4.7 one entry of `now_effective`. */
export interface NowEffective {
  seq: Seq;
  target: TargetRef;
  fields: Values;
  valid?: Interval;
  item: ItemId;
  item_becomes: "superseded" | "open";
}

/**
 * 04-contract-types §4.7 one entry of `now_removes_others`: an undo, a revoke or a resolution a
 * connection made under `undo_revoke_others: user_confirms` that removes another writer's
 * stretches only after the deletion (`seq` the write, or the resolve with `item` and `decision`),
 * and the writers whose stretches it removes. It takes effect as recorded.
 */
export interface NowRemovesOthers {
  seq: Seq;
  target: TargetRef;
  item?: ItemId;
  decision?: Decision;
  writers: Actor[];
}

/**
 * 04-contract-types §4.7 one entry of `history_erased`: a row that, once the deletion is carried
 * out, can no longer be read as it was from operation `from` (the start o of 03-deletion) to the
 * confirmation.
 */
export interface HistoryErased {
  target: TargetRef;
  from: Seq;
  /** The row exists and its values stay as they are: only the history goes. */
  values_unchanged?: true;
}

/**
 * 04-contract-types §4.7 one entry of `now_overridden`: a stretch of one field where what stands
 * (`before`, by the write `seq`; null: that write took the value away) is covered only after the deletion by a choice a
 * person made in a conflict (`by`, its resolution), and the value it gets (`after`; null: none).
 */
export interface NowOverridden {
  by: Seq;
  decision: "take_candidate" | "take_previous";
  seq: Seq;
  target: TargetRef;
  field: FieldName;
  valid?: Interval;
  before: Value | null;
  after: Value | null;
}

/**
 * 04-contract-types §4.7 `now_shorter[].lost[].reason`. This version gives no `undecided`: it
 * refuses a deletion that would put a write back to waiting (07-scope-v1 «Deletions refused whole
 * in this version»); kept so that a client knows it when such a deletion is taken.
 */
export const SHORTER_REASONS = [
  "end_recomputed",
  "no_required_value",
  "revoked",
  "covered",
  "undecided",
  "judged_again",
] as const;

/**
 * 04-contract-types §4.7 one entry of `now_shorter`, state tables only: values of one write that the
 * deletion does not take away and that are read on fewer days after it. Exactly one of `from_seq`
 * and `schema_const`, as in `reverted_to`.
 */
export interface NowShorter {
  from_seq?: Seq;
  schema_const?: { sv: Sv };
  target: TargetRef;
  /** Its fields that are read on the same stretches. */
  fields: Values;
  before: Interval[];
  /** Empty: read on no day. */
  after: Interval[];
  /** The stretches where they are no longer read. */
  lost: Array<{ valid: Interval; reason: (typeof SHORTER_REASONS)[number] }>;
}

/** 04-contract-types §4.7 `DeletionPreviewResult`. */
export interface DeletionPreviewResult extends CommonResult, PageResult {
  confirm: DeleteConfirm;
  confirm_expires_at: Instant;
  /**
   * When the grace period would end if confirmed now (the preview's instant plus the grace period;
   * worked out again each time the preview is given by `{confirm}`). Not part of what `confirm`
   * binds.
   */
  grace_until: Instant;
  /** As `CancelLimit`, if confirmed now; as `grace_until`, not part of what `confirm` binds. */
  cancellable_until?: Instant;
  cancellable_until_by?: ItemId;
  slot: SlotName;
  kind: "privacy";
  totals: { sources: number; rows: number; derived: number };
  rows: DeletionRowResult[];
  now_effective: NowEffective[];
  now_effective_total: number;
  now_awaiting: Array<{
    seq: Seq;
    target: TargetRef;
    fields: Values;
    valid?: Interval;
    from_item: ItemId;
    impact: AwaitingImpact;
  }>;
  now_awaiting_total: number;
  /** Absent when none; at most 50, with the total. */
  now_removes_others?: NowRemovesOthers[];
  now_removes_others_total?: number;
  /** Absent when none; never cut short. */
  now_overridden?: NowOverridden[];
  /** Absent when none; at most 50, with the total. */
  now_shorter?: NowShorter[];
  now_shorter_total?: number;
  /** Absent when none; at most 50, with the total and, by table, the number of all of them. */
  history_erased?: HistoryErased[];
  history_erased_total?: number;
  history_erased_tables?: Array<{ table: TableName; dropped_table?: TableId; count: number }>;
  superseded: Array<{ item: ItemId; type: ItemType; reason: SupersededReason }>;
  superseded_total: number;
  group_keys_cleared?: Array<{ table: TableName; count: number }>;
  dangling_refs?: Array<{ target: TargetRef; field: FieldName; to: TargetRef }>;
  dangling_refs_total?: number;
  not_deleted: Array<{ kind: (typeof NOT_DELETED_KINDS)[number]; sources?: SourceId[] }>;
  orphaned_sources?: SourceId[];
  orphaned_sources_total?: number;
  premise_affected?: PremiseAffected;
  local_deferred?: true;
  /**
   * The Artifacts that reference this slot (12-artifacts/04-lifecycle §4): their Specs are not in
   * the cascade, and old revisions keep the original text. Absent when none. `shared_with`: the
   * number of accounts it is shared with now, left out when none. `id` is an `ArtifactId` (./artifacts.ts, a string), not imported: artifacts.ts reaches this module.
   */
  affected_artifacts?: Array<{
    id: string;
    title: UntrustedText;
    shared_with?: number;
    public?: true;
  }>;
}

/** 04-contract-types §4.7 `SlotDeletionPreviewResult.not_deleted[].kind`. */
export const SLOT_NOT_DELETED_KINDS = [
  "external_file",
  "retained_metadata",
  "connection_names",
] as const;

/** 04-contract-types §4.7 `SlotDeletionPreviewResult`: the preview of deleting a whole slot. */
export interface SlotDeletionPreviewResult extends CommonResult {
  confirm: DeleteConfirm;
  confirm_expires_at: Instant;
  kind: "slot";
  slot: { slot_id: SlotId; name: SlotName; sv: Sv };
  totals: { tables: number; rows: number; sources: number };
  /** The open items closed at confirmation (reason `deleted`). At most 50, with the total. */
  items_closed: Array<{ item: ItemId; type: ItemType }>;
  items_closed_total: number;
  /** The privacy deletions in the slot not yet carried out: each still carried out at its expiry. */
  pending_deletions: Array<{ deletion: ItemId; expires_at: Instant }>;
  /** Connection instances limited to this slot only: listed for a user session only. */
  scoped_connections?: Array<{ id: ConnectionId; name: string }>;
  scoped_connections_total: number;
  /** As `DeletionPreviewResult.affected_artifacts`; their health is `source_removed` once confirmed. */
  affected_artifacts?: Array<{
    id: string;
    title: UntrustedText;
    shared_with?: number;
    public?: true;
  }>;
  /** When the grace period (7 days) would end if confirmed now. */
  grace_until: Instant;
  not_deleted: Array<{ kind: (typeof SLOT_NOT_DELETED_KINDS)[number] }>;
  local_deferred?: true;
}

/** 04-contract-types §5.4 `DeleteParams`. */
export interface DeleteParams extends WriteCommonParams {
  confirm: DeleteConfirm;
  /**
   * Only with a `dc_` of a whole slot's deletion: no grace period. With one of a privacy deletion:
   * `invalid_argument` (`param: "immediate"`).
   */
  immediate?: true;
}

/** 04-contract-types §5.4 `DeleteResult.retained_metadata`. */
export const RETAINED_METADATA = ["event_headers", "row_existence", "actors_and_intents"] as const;

/** 04-contract-types §5.4 `DeleteResult`. */
export interface DeleteResult extends CommonResult {
  deletion: CancelLimit & {
    id: ItemId;
    item_ver: ItemVer;
    expires_at: Instant;
    cancel_with: { op: "resolve"; id: ItemId; decision: "cancel" };
  };
  seq: Seq;
  kind: "privacy";
  totals: { sources: number; rows: number; derived: number };
  /**
   * `ver`: absent when the row does not exist after the deletion. `ver_unknown`, in a replayed
   * receipt only: the version of then, or whether the row was there, is not known any more.
   */
  rows: Array<DeletionRowResult & { ver?: Ver; ver_unknown?: true }>;
  rows_total: number;
  now_effective: NowEffective[];
  /** A replayed receipt may be without it (`omitted`: `deleted_content`): not known, not none. */
  now_effective_total: number;
  now_awaiting: Array<{
    seq: Seq;
    target: TargetRef;
    item: { id: ItemId; item_ver: ItemVer };
    /** As `now_effective_total`: absent in a replayed receipt when a deletion took part of it. */
    impact: AwaitingImpact;
  }>;
  now_awaiting_total: number;
  now_removes_others?: DeletionPreviewResult["now_removes_others"];
  now_removes_others_total?: number;
  now_overridden?: DeletionPreviewResult["now_overridden"];
  now_shorter?: DeletionPreviewResult["now_shorter"];
  now_shorter_total?: number;
  history_erased?: Array<HistoryErased & { to: Seq }>;
  history_erased_total?: number;
  history_erased_tables?: DeletionPreviewResult["history_erased_tables"];
  superseded: DeletionPreviewResult["superseded"];
  superseded_total: number;
  group_keys_cleared?: DeletionPreviewResult["group_keys_cleared"];
  dangling_refs?: DeletionPreviewResult["dangling_refs"];
  dangling_refs_total?: number;
  not_deleted: DeletionPreviewResult["not_deleted"];
  orphaned_sources?: SourceId[];
  orphaned_sources_total?: number;
  premise_affected?: PremiseAffected;
  local_deferred?: true;
  affected_artifacts?: DeletionPreviewResult["affected_artifacts"];
  derived: DerivedChange[];
  derived_total: number;
  states: DeletionState[];
  retained_metadata: Array<(typeof RETAINED_METADATA)[number]>;
  replayed?: true;
  /** `deleted_content`, in a replayed receipt: what a deletion took since is left out. */
  omitted?: Array<
    "rows" | "derived" | "derived_values" | "lists" | "premise_affected" | "deleted_content"
  >;
}

/** 04-contract-types §5.4 `SlotDeleteResult`: the receipt of a whole slot's deletion. */
export interface SlotDeleteResult extends CommonResult {
  /** Not the ID of any item; no `cancel_with` with `immediate`. */
  deletion: {
    id: ItemId;
    expires_at: Instant;
    cancel_with?: { op: "slots.cancel_deletion"; deletion: ItemId };
  };
  seq: Seq;
  kind: "slot";
  /** `name` is not given once the slot has been carried out (cleared with it). */
  slot: { slot_id: SlotId; name?: SlotName };
  /** Only with `immediate`. */
  execution?: "executed" | "deferred";
  /** Not in a replayed receipt (`omitted`), as `pending_deletions`, `scoped_connections*` and `not_deleted`. */
  totals?: SlotDeletionPreviewResult["totals"];
  items_closed: SlotDeletionPreviewResult["items_closed"];
  items_closed_total: number;
  pending_deletions?: SlotDeletionPreviewResult["pending_deletions"];
  scoped_connections?: SlotDeletionPreviewResult["scoped_connections"];
  scoped_connections_total?: number;
  affected_artifacts?: SlotDeletionPreviewResult["affected_artifacts"];
  not_deleted?: SlotDeletionPreviewResult["not_deleted"];
  local_deferred?: true;
  states: DeletionState[];
  retained_metadata: Array<(typeof RETAINED_METADATA)[number]>;
  replayed?: true;
  /**
   * A replayed receipt's only (04-contract §14 «What a replay returns»): the parts worked out on
   * the state at the confirmation, which the log does not record.
   */
  omitted?: Array<
    "totals" | "pending_deletions" | "scoped_connections" | "affected_artifacts" | "not_deleted"
  >;
}

// ---------------------------------------------------------------------------------------------
// §8.8 to §8.10: a whole slot's deletion cancelled, queried and listed. User sessions only.

/** 04-contract-types §8.8 `SlotsCancelDeletionParams`. */
export interface SlotsCancelDeletionParams {
  /**
   * The deletion ID: `deletion.id` of the `delete` receipt, or the `deletion` carried by
   * `name_pending_deletion` when creating a slot of the same name. By deletion ID, not by slot:
   * after a cancellation the same slot may be confirmed for deletion again, and a cancellation by
   * slot sent again would cancel the later one.
   */
  deletion: ItemId;
}

/** 04-contract-types §8.8 `SlotsCancelDeletionResult`: how it is after the cancellation; cancelling one already cancelled returns the same result (no event recorded). */
export interface SlotsCancelDeletionResult {
  deletion: ItemId;
  /** The operation number of the cancellation event. */
  seq: Seq;
  /** The slot's current name: a repeated cancellation returns the first result, with the slot's current name. Not given once the slot has later been executed (confirmed again and executed after the cancellation); a resent request gets the same. */
  slot: { slot_id: SlotId; name?: SlotName };
  /** The items restored to open (those closed at confirmation). At most 50, with the total. */
  items_restored: Array<{ item: ItemId; type: ItemType }>;
  items_restored_total: number;
  cancelled_at: Instant;
}

/** 04-contract-types §8.9 `SlotsDeletionStatusParams`. */
export interface SlotsDeletionStatusParams {
  /** As in `SlotsCancelDeletionParams`. */
  deletion: ItemId;
}

/** 04-contract-types §8.9 `SlotsDeletionStatusResult`. */
export interface SlotsDeletionStatusResult {
  kind: "slot";
  deletion: ItemId;
  slot_id: SlotId;
  /** Given only before execution: after execution the slot's name has been cleared with the deletion. */
  name?: SlotName;
  state: "pending" | "cancelled" | "executed";
  /**
   * Not given when the log does not have the confirmation: only for a cancelled deletion, after an
   * older backup was restored (04-contract §17).
   */
  confirmed_at?: Instant;
  /** For an immediate deletion, the instant of confirmation. */
  expires_at: Instant;
  /** When cancelled, and the log has the cancellation. */
  cancelled_at?: Instant;
  /** When executed: the recording instant of the tombstone. */
  executed_at?: Instant;
  /** Past its expiry and not yet executed (for example dropping the tables keeps failing to get its lock). */
  overdue?: true;
  /** The status and time at each place, the same shape as in the delete receipt. */
  states: DeletionState[];
}

/** 04-contract-types §8.10 `SlotsListDeletionsParams`. */
export interface SlotsListDeletionsParams {
  /** Required; this version takes only `slot` (privacy deletions are items, listed by `pending`), HTTP `GET /v1/deletions?kind=slot`. */
  kind: "slot";
  /** Not given: all. */
  state?: "pending" | "cancelled" | "executed";
  limit?: number;
  cursor?: Cursor;
}

/** 04-contract-types §8.10 `SlotsListDeletionsResult`. */
export interface SlotsListDeletionsResult extends PageResult {
  /** Newest confirmation first; those without `confirmed_at` last, by deletion ID. */
  deletions: Array<{
    deletion: ItemId;
    slot_id: SlotId;
    /** Given while the slot still exists (pending, or cancelled and not executed since); not after execution. */
    name?: SlotName;
    state: "pending" | "cancelled" | "executed";
    /** As in `SlotsDeletionStatusResult`, and so is `cancelled_at`. */
    confirmed_at?: Instant;
    expires_at: Instant;
    cancelled_at?: Instant;
    executed_at?: Instant;
    overdue?: true;
  }>;
}

/**
 * 04-contract-types §8.11 `DeletionsOverdueResult`: the deletions overdue for physical erasure,
 * either kind, the earliest due first; no slot name.
 */
export interface DeletionsOverdueResult {
  deletions: Array<{
    kind: "privacy" | "slot";
    deletion: ItemId;
    /** When it was due: a privacy deletion's grace period end, a whole slot's `expires_at`. */
    due_at: Instant;
  }>;
}
