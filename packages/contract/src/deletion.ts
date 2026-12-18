// Privacy deletion (docs/zh-CN/spec/04-contract-types.md §4.7 `deletion_preview`, §5.4 `delete`):
// the preview of deleting some source data with the handle that confirms it, and the receipt of
// the confirmation. The fields this version does not give yet (07-scope-v1 §7: `dangling_refs`,
// `orphaned_sources`) are optional here.

import type {
  Actor,
  CommonParams,
  CommonResult,
  DeleteConfirm,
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
  Decision,
  DeletionState,
  ItemType,
  Span,
  SupersededReason,
} from "./pending.ts";
import type { DerivedChange, PremiseAffected } from "./write.ts";

/** 04-contract-types §4.7 `DeletionPreviewParams`: by source data, or again by a `dc_` handle. */
export type DeletionPreviewParams =
  | (CommonParams & PageParams & { kind: "privacy"; sources: SourceId[] })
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
   * What it is after the deletion. Not given when deleted, nor for an event or timeless row that
   * does not exist after and was not deleted (revoked throughout, `sources_changed`: what the
   * deleted sources gave it is removed from its history). A row existing with every field empty
   * gives `values` empty.
   */
  after?: { values?: Values; spans?: Span[] };
  gaps_opened?: Array<{ valid: Interval; cause: "required_field_removed" | "revocation_extended" }>;
  cleared?: FieldName[];
  reverted_to?: Record<
    FieldName,
    {
      value: Value;
      from_seq?: Seq;
      schema_const?: { sv: Sv };
      valid?: Interval;
      reason: "later_write_removed" | "revert_source_removed";
    }
  >;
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

/** 04-contract-types §4.7 `DeletionPreviewResult`. */
export interface DeletionPreviewResult extends CommonResult, PageResult {
  confirm: DeleteConfirm;
  confirm_expires_at: Instant;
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
   * the cascade, and old revisions keep the original text. Absent when none. `id` is an
   * `ArtifactId` (./artifacts.ts, a string), not imported: artifacts.ts reaches this module.
   */
  affected_artifacts?: Array<{ id: string; title: UntrustedText }>;
}

/** 04-contract-types §5.4 `DeleteParams`. */
export interface DeleteParams extends WriteCommonParams {
  confirm: DeleteConfirm;
}

/** 04-contract-types §5.4 `DeleteResult.retained_metadata`. */
export const RETAINED_METADATA = ["event_headers", "row_existence", "actors_and_intents"] as const;

/** 04-contract-types §5.4 `DeleteResult`. */
export interface DeleteResult extends CommonResult {
  deletion: {
    id: ItemId;
    item_ver: ItemVer;
    expires_at: Instant;
    cancel_with: { op: "resolve"; id: ItemId; decision: "cancel" };
  };
  seq: Seq;
  kind: "privacy";
  totals: { sources: number; rows: number; derived: number };
  rows: Array<DeletionRowResult & { ver?: Ver }>;
  rows_total: number;
  now_effective: NowEffective[];
  now_effective_total: number;
  now_awaiting: Array<{
    seq: Seq;
    target: TargetRef;
    item: { id: ItemId; item_ver: ItemVer };
    impact: AwaitingImpact;
  }>;
  now_awaiting_total: number;
  now_removes_others?: DeletionPreviewResult["now_removes_others"];
  now_removes_others_total?: number;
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
  omitted?: Array<"rows" | "derived" | "derived_values" | "lists" | "premise_affected">;
}
