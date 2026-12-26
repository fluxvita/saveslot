// Schema documents, changes and the slot policy (docs/zh-CN/spec/04-contract-types.md §4.2
// `SchemaDocument` / `MigrationStatus`, §5.3 `schema_draft`, §8.2 `SlotPolicy`).

import type {
  AutoApplyClass,
  ChangeClass,
  CompileOutcome,
  EffectiveValueRule,
  PolicyBlock,
  SchemaChangeCode,
  SchemaChangeRecord,
  UndoRevokeOthers,
  UserSessionOnlyEntry,
} from "@fluxvita/saveslot-contract-core";

export { AUTO_APPLY_CLASSES, UNDO_REVOKE_OTHERS } from "@fluxvita/saveslot-contract-core";

import type {
  Actor,
  CommonResult,
  DraftId,
  FieldName,
  Instant,
  ItemId,
  ItemVer,
  RowId,
  Seq,
  SlotId,
  SlotName,
  Sv,
  TableName,
  TargetRef,
  UntrustedText,
  WriteCommonParams,
} from "./common.ts";
import type { ValidationDetailCode } from "./validation.ts";

/**
 * 04-contract-types §5.3 `SchemaChangeCode`, §5.3 `SchemaChange.class` (`ChangeClass`), §8.2
 * `SlotPolicy.effective_value_rule` (`EffectiveValueRule`) and `auto_apply` (`AutoApplyClass`):
 * the event format's sets are the contract's without the `@later` values.
 */
export type { AutoApplyClass, ChangeClass, EffectiveValueRule, SchemaChangeCode };

/** 04-contract-types §4.2 `SchemaDocument`; the format is defined in the data model's schema document format. */
export type SchemaDocument = Record<string, unknown>;

/** 04-contract-types §4.2 `MigrationStatus`. */
export interface MigrationStatus {
  target_sv: Sv;
  state: "building" | "failed";
  progress?: { done: number; total: number };
  /** The `schema_change` item. */
  item?: ItemId;
  /**
   * A failed build, in an item's detail: the first recorded value that does not convert, worked out
   * again as the item is read (it may be another one, or none, after a deletion). Where it is and
   * why, never the value; names as the version migrated from has them.
   */
  failure?: {
    table: TableName;
    field: FieldName;
    row: RowId;
    reason: "out_of_range" | "unit_dimension";
  };
}

/** 04-contract-types §8.2 `PolicyGetParams`. */
export interface PolicyGetParams {
  slot: SlotName;
}

/**
 * 04-contract-types §8.2 `PolicySetParams`: the slot by name only; `auto_apply`,
 * `undo_revoke_others` and `user_session_only` all optional, at least one given; a key given is that
 * key's whole new value (not a delta), a key not given stays as in the current policy. The other
 * policy keys are not changed in this version.
 */
export interface PolicySetParams {
  slot: SlotName;
  auto_apply?: SlotPolicy["auto_apply"];
  undo_revoke_others?: SlotPolicy["undo_revoke_others"];
  /** `[]`, or a `schema_change` item's `confirm`: the one entry this version takes. */
  user_session_only?: readonly [] | readonly [UserSessionOnlyEntry];
}

/**
 * 04-contract-types §8.2 `SlotPolicy`; `auto_apply` changed by `policy.set`. The keys it shares with the
 * event format's policy block are that block's: `policy_version` (+1 per change),
 * `effective_value_rule`, `rank` (the source level rank table; recorded, not used yet) and
 * `auto_apply` (the schema change classes that take effect without confirmation).
 */
export interface SlotPolicy
  extends Pick<PolicyBlock, "policy_version" | "effective_value_rule" | "rank" | "auto_apply"> {
  slot: SlotName;
  /**
   * Whether a connection's undo or revoke that would remove what another principal wrote waits for
   * the user (`user_confirms`) or takes effect as any other (`apply`, the default).
   */
  undo_revoke_others: UndoRevokeOthers;
  /**
   * Decisions only a user session takes, by item type: in this version only a `schema_change`
   * item's `confirm`. Left out when empty.
   */
  user_session_only?: readonly [UserSessionOnlyEntry];
  set_by: Actor;
  set_at: Instant;
  seq: Seq;
}

/**
 * 04-contract-types §5.3 `SchemaChange`: one change of a draft. Its keys besides `target` are the
 * event format's change record's: `change`, `class`, `compatible_with_old_writes` (whether writes
 * carrying the old `sv` to this field are still accepted), `destructive` (loses data) and `auto`
 * (takes effect by the slot policy), and `as_never_written` (compiled as on a table never written,
 * present only then). The record names its target by IDs, the contract by names.
 */
export interface SchemaChange
  extends Pick<
    SchemaChangeRecord,
    "change" | "class" | "compatible_with_old_writes" | "destructive" | "auto" | "as_never_written"
  > {
  /** The slot, table or field by its name after the change (a renamed one by its new name). */
  target: { slot: true; name: SlotName } | { table: TableName; field?: FieldName; rule?: true };
  /**
   * `rename_slot`, `rename_table`, `rename_field` only: the name before the change (a field's name
   * only), from the schema before the switch; not recorded in the event, absent when not found.
   */
  from?: string;
}

/** 04-contract-types §5.3 `SchemaImpact`. */
export interface SchemaImpact {
  rows_affected: number;
  derived_changed: Array<{ table: TableName; rows: number }>;
  /**
   * Callers that recently used renamed / dropped fields by their old names. Absent where usage is
   * not computed (a change to an existing slot, in this version): not an empty list, which would
   * say nobody uses them.
   */
  consumers?: Array<{
    actor: Actor;
    field: string;
    last_used: Instant;
    used_for: "read" | "write";
  }>;
  /** Trial run of `migrate` / `backfill`. */
  trial?: {
    rows: number;
    failed: number;
    samples: Array<{ target: TargetRef; error: ValidationDetailCode }>;
  };
  /** Derived rules whose group keys come from free-text fields. */
  free_text_group_keys?: Array<{ table: TableName; field: FieldName }>;
  estimated_seconds?: number;
  /**
   * A draft that waits: the tables, written already, that confirming it rebuilds otherwise than by
   * adding optional fields (not one it drops: what was written there can still be deleted). A source that recorded something in one until the switch can
   * then no longer be deleted, whatever else it recorded, nor can one that later changes a row there
   * by then; a row added after it can be deleted by its source. Absent when there are none.
   */
  source_deletion_lost?: TableName[];
}

/** 04-contract-types §5.3 `SchemaDraftParams`. A new slot has `base_version: null`. */
export interface SchemaDraftParams extends WriteCommonParams {
  document: SchemaDocument;
}

/** 04-contract-types §5.3 `SchemaDraftResult`. */
export interface SchemaDraftResult extends CommonResult {
  draft: DraftId;
  slot: SlotName;
  slot_id: SlotId;
  target_sv: Sv;
  /** The document with IDs and inferred results filled in. */
  document: SchemaDocument;
  changes: SchemaChange[];
  impact: SchemaImpact;
  /** applied: in effect (a new slot, or all changes automatic). pending: a `schema_change` item. */
  outcome: CompileOutcome;
  /** New version when applied and already switched. */
  sv?: Sv;
  /** Applied but new physical tables are being built. */
  migration?: MigrationStatus;
  /**
   * outcome `pending`: the item; this receipt counts as having read it. `user_session_only` and, in
   * server mode, `confirm_url` as its detail gives them, when the slot's policy leaves this change
   * to the user (04-contract §6).
   */
  item?: { id: ItemId; item_ver: ItemVer; user_session_only?: ["confirm"]; confirm_url?: string };
  /** The older draft this submission replaced. */
  superseded_draft?: DraftId;
  /** The viewer's page of the slot (13-web-viewer/01-origins §2), as `WriteResult.link`. */
  link?: string;
  /** Local mode: the slot's page address alone, in place of `link`. */
  path?: string;
  /**
   * The Artifacts whose current revision's queries refer to what this draft drops or renames
   * (12-artifacts/04-lifecycle §5). `id` is an `ArtifactId` (./artifacts.ts, a string), not
   * imported: artifacts.ts reaches this module through read.ts and errors.ts.
   */
  affected_artifacts?: Array<{ id: string; title: UntrustedText }>;
  /**
   * How many affected Artifacts past the first that fit the surface's result budget are left out
   * (05-surfaces §3); only on a receipt the surface cut that far.
   */
  artifacts_omitted?: number;
  replayed?: true;
  /**
   * Parts cut at the surface's result budget, in this order (05-surfaces §3): the changes, the
   * document, then the affected Artifacts' titles and the IDs past the first that fit.
   */
  omitted?: Array<"changes" | "document" | "affected_artifacts">;
}
