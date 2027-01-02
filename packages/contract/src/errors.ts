// Errors (docs/zh-CN/spec/04-contract-types.md §9). On HTTP an error is the `ErrorEnvelope`
// `{"error": {...}}` with a status code by `code` (docs/zh-CN/spec/05-surfaces.md §13, §14).

import {
  DOMAIN_ERROR_REASONS,
  type SchemaChangeCode,
  type Scope,
} from "@fluxvita/saveslot-contract-core";
import type {
  Actor,
  DeleteConfirm,
  EntityId,
  FieldName,
  Instant,
  ItemId,
  RowId,
  Seq,
  SlotName,
  SourceId,
  Sv,
  TableName,
  TargetRef,
} from "./common.ts";
import type { DeletionPreviewResult, SlotDeletionPreviewResult } from "./deletion.ts";
import type { ItemBase, ItemDetail, ItemResolution } from "./pending.ts";
import type { MigrationStatus } from "./schema.ts";
import type { ValidationDetail } from "./validation.ts";

/**
 * 04-contract-types §9: the outer error codes (the surfaces' own; 02-architecture §11) and the
 * reasons each gives (none: `[]`). The domain codes' are contract-core's.
 */
export const OUTER_ERROR_REASONS = {
  unauthenticated: ["missing", "invalid", "revoked", "expired", "view_expired", "account_disabled"],
  insufficient_scope: [],
  rate_limited: ["quota", "busy", "min_interval"],
  handle_expired: [
    "expired",
    "restored",
    "executed",
    "derived_changed",
    "deletion_changed",
    "scope_changed",
    "format_changed",
    "definition_changed",
  ],
  not_in_this_version: ["parameter", "value", "operation", "table_written", "not_implemented"],
  unavailable: [
    "busy",
    "restoring",
    "importing",
    "reconciling",
    "starting",
    "stopping",
    "outdated",
    "linked_not_configured",
    "linked_unreachable",
    "linked_unsupported",
  ],
  // An internal error of a call that certainly changed nothing (section 16): its tenant store
  // committed no write for it, and none is in doubt. Without it, whether it took effect is unknown.
  internal: ["not_applied"],
  import_rejected: [
    "unsupported_format",
    "not_from_start",
    "segment_order",
    "chain_broken",
    "checksum_mismatch",
    "incomplete",
    "replay_failed",
  ],
  // Artifact operations (section 10): base_rev is not the current revision's token.
  artifact_outdated: [],
  // A web session asked for an operation a person confirms outside its front end
  // (13-web-viewer/08-reverification): recorded, not done.
  reverification_required: [],
} as const satisfies Record<string, readonly string[]>;

/** 04-contract-types §9: every error code this version gives, with its reasons. */
export const ERROR_REASONS = { ...DOMAIN_ERROR_REASONS, ...OUTER_ERROR_REASONS } as const;

/** 04-contract-types §9 `ErrorCode` (the `@later` codes left out). */
export const ERROR_CODES = Object.keys(ERROR_REASONS) as ErrorCode[];
/** 04-contract-types §9 `ErrorCode` (the `@later` codes left out). */
export type ErrorCode = keyof typeof ERROR_REASONS;

/** The reasons an error of code `C` may give (04-contract-types §9, the "reason" column). */
export type ErrorReason<C extends ErrorCode = ErrorCode> = (typeof ERROR_REASONS)[C][number];

/**
 * 04-contract-types §9 the extra fields of an error, per code (the "Other accompanying fields"
 * column), all optional here: which ones appear depends on `code` and `reason`.
 */
export interface ErrorDetails {
  // invalid_argument
  /** `ambiguous_table`: candidate table names. */
  candidates?: string[];
  /** `candidate_required`: the item's candidates. */
  candidate_choices?: Array<{ index: number; seq: Seq; actor: Actor }>;
  /** `undo_target`: the undone write's only changes were on these fields, dropped since. */
  dropped_fields?: string[];
  /** `undo_target`: the required fields going back would leave without a value. */
  empty_fields?: string[];
  /** A complete correct example of the mode or parameter. */
  example?: Record<string, unknown>;
  /** A parameter of a few values: those this version takes. */
  allowed_values?: string[];
  /** `duplicate_external_key`: indexes of the two ops with the same key. */
  ops?: number[];
  /** `external_key_*`: the row holding the key. */
  holder?: RowId;
  /** `entity_key_shared`: the entities with a value that hold the key. */
  entities?: EntityId[];
  /**
   * `external_key_in_use` (key frozen); `not_found` (row removed by pending deletions);
   * `not_in_this_version` (a write that missed deletions, refused in one of the three cases of
   * 07-scope-v1 §3.4: a deletion that changed its target carried out: those deletions; an operation
   * on the target judged again by a replay: every deletion listing the target; a missed event's
   * change no longer told: that event's deletion; a cancellation refused with `kind`
   * `cancellation_opens_item` or `item_numbered_anew`: the later pending deletions of the rows it
   * touched and of the rows these touched, in the order in which to cancel them first).
   */
  deletions?: ItemId[];
  /**
   * A deletion's `cancel` that did not go through, whatever the code: the deletion is still pending,
   * and what it deletes is erased at `expires_at`. `others`: the other deletions pending on its
   * rows, where cancelling one of them first may let this one be cancelled; `cancellable_until`,
   * with them: until when that can be tried.
   */
  uncancelled?: {
    deletion: ItemId;
    expires_at: Instant;
    cancellable_until?: Instant;
    others?: ItemId[];
  };

  /**
   * `share_linked_table`: the linked tables the queries read, `via` the derived table one is read
   * through.
   */
  tables?: Array<{ name: string; via?: string }>;

  // unknown_table / unknown_field
  name?: string;
  /** At most 3 visible names. */
  nearest?: string[];
  /**
   * `unknown_table` in `history`: a table was dropped under this name, by operation `seq` (the
   * latest that did); `as_of` earlier than it reads the table.
   */
  dropped?: { seq: Seq };

  // not_found
  /** Each source not there to delete, with its `state`. */
  sources?: Array<{
    id: SourceId;
    state?: "unknown" | "pending_deletion" | "removed";
    deletion?: ItemId;
  }>;

  // revoked; read_first; too_large (premise_fan_in); partially_shown
  /**
   * `revoked`, `premise_fan_in` and `partially_shown`: a `TargetRef`; `read_first`: what must be
   * read first.
   */
  target?: TargetRef | "row" | "item" | "slot" | "table";
  /** `revoked`: the operation that revoked it. */
  revoked_by?: Seq;

  // derived_readonly
  table?: TableName;
  base_tables?: TableName[];

  // validation_failed, schema_incompatible, draft_outdated
  current_sv?: Sv;

  // read_first
  ref?: TargetRef | ItemId | SlotName;
  /** `task_mismatch`: the task of the read found; `null`: that read had none. */
  read_task?: string | null;
  /** `task_mismatch`: this call's task; `null`: it has none. */
  task?: string | null;

  // schema_incompatible
  /** `field: "*"`: the whole table was restructured. */
  changed_fields?: Array<{ field: FieldName | "*"; change: SchemaChangeCode }>;

  // too_large
  /** `linked`: the rows a fetch of a linked table may have. */
  limit_rows?: number;
  limit_bytes?: number;
  actual_bytes?: number;
  /** `admission`. */
  estimated_rows?: number;
  /** `admission`. */
  suggested_batch?: number;
  /** `result_budget`. */
  narrow_by?: string[];
  /** `premise_fan_in`: valid declarations pointing at the target. */
  count?: number;

  // sql_rejected
  line?: number;
  /** No physical names. */
  node?: string;
  /**
   * `sql_rejected`: `history`. `not_found` (`deletion`) of `slots.cancel_deletion` given a privacy
   * deletion's ID: `resolve_cancel`, which cancels that one.
   */
  use?: "history" | "resolve_cancel";

  // sql_timeout
  elapsed_ms?: number;

  // draft_outdated
  /** `migrating`. */
  migration?: MigrationStatus;

  // field_unmatched
  fields?: Array<{ table: TableName; id: string; name: FieldName }>;

  // confirmation_mismatch
  /**
   * The item's current detail, with the new `item_ver`. Not given where no item is concerned: an
   * operation confirmed against a policy or a range that has changed since it was asked for.
   */
  current?: ItemDetail;

  // item_closed
  resolution?: ItemResolution;
  superseded?: ItemBase["superseded"];
  /**
   * `item_closed` (`expired`), not yet executed; `invalid_argument` (`name_pending_deletion`): when
   * the grace period of the deletion holding the name ends; `reverification_required`: until when
   * the operation waits to be confirmed.
   */
  expires_at?: Instant;

  // preview_outdated
  /**
   * The new `deletion_preview` result, of the kind the handle's preview was, without its handle:
   * the new `dc_` and its expiry are beside it, `confirm` and `confirm_expires_at`.
   */
  preview?:
    | Omit<DeletionPreviewResult, "confirm" | "confirm_expires_at">
    | Omit<SlotDeletionPreviewResult, "confirm" | "confirm_expires_at">;
  /**
   * The new preview's handle; given exactly when `preview` is.
   */
  confirm?: DeleteConfirm;
  confirm_expires_at?: Instant;
  /** Instead of the three: the error the deletion would be refused with now; no new preview. */
  preview_refused?: { code: ErrorCode; reason?: ErrorReason } & ErrorDetails;

  // partially_shown (04-contract «Replacing a text value the caller was shown only in part»), with
  // `target`
  /** The `text` field whose stored value is longer than the surface shows. */
  field?: FieldName;
  /** The stored value's length, in code points. */
  length?: number;
  /** How many code points of it the surface shows. */
  shown?: number;

  // validation_failed (`write`), of a decision on a pending item
  /**
   * The decision whose field values fall where the entity has no value without the required fields
   * (`required_in_gap`); nothing was written, the item stays open.
   */
  decision?: "take_candidate" | "confirm";

  // insufficient_scope
  /** `user_session`: only the user's own session; `web_session`: only one of the web viewer;
   * `all_slots`: a credential whose range is every slot (creating a slot). */
  required_scope?: Scope | "user_session" | "cli_session" | "web_session" | "all_slots";
  /** With `web_session`: the address of the sharing dialog in the web viewer. */
  url?: string;

  // handle_expired; invalid_argument (name_pending_deletion)
  /**
   * An executed `dc_`: the deletion ID. `name_pending_deletion`: the whole-slot deletion holding
   * the name, which `slots.cancel_deletion` takes.
   */
  deletion?: ItemId;

  // not_in_this_version
  value?: unknown;
  operation?: string;
  /**
   * A deletion refused with `kind` `item_numbered_anew` over an undo: the operation undone, whose
   * sources deleted together with those named may let the deletion through (07-scope-v1 §7).
   */
  undone?: Seq;

  // internal
  /** Incident number for investigation; no content. */
  incident?: string;

  // artifact_outdated (section 10)
  current_rev?: number;
  current_rev_token?: string;

  // reverification_required
  /** The operation recorded, waiting to be confirmed: `cf_…`. */
  pending?: string;
  /** The page that confirms it (server mode); valid as long as it waits, once. */
  confirm_url?: string;

  // import_rejected
  seq?: number;
  path?: string;
  /**
   * With `unsupported_format`: a file a newer saveslot wrote, or one not recognized. With
   * `replay_failed`, when it is a shape this version refuses: `pending_deletion_placeholder`,
   * placeholders the file cannot be imported with: of a whole slot's deletion in its grace period,
   * or of a deletion the file later cancels (their content is not in the file).
   */
  kind?: "newer_version" | "unrecognized" | "pending_deletion_placeholder";
}

/** 04-contract-types §9 `ErrorObject`, with the per-code fields of `ErrorDetails`. */
export interface ErrorObject extends ErrorDetails {
  code: ErrorCode;
  /**
   * A sentence for people. Untrusted text (05-surfaces §5): it may carry what the caller sent;
   * programs go by `code` and `reason` and do not parse it.
   */
  message?: string;
  /** Finer reason; values per code in §9 (`ERROR_REASONS`). */
  reason?: ErrorReason;
  /** The offending parameter as a JSON-pointer-like path: `"ops/0/valid_to"`. */
  param?: string;
  /** Validation errors: one item each. */
  details?: ValidationDetail[];
  /** Seconds until a retry may succeed. */
  retry_after?: number;
  [extra: string]: unknown;
}

/** 04-contract-types §9 `ErrorEnvelope`: the HTTP error body (05-surfaces §13). */
export interface ErrorEnvelope {
  error: ErrorObject;
}
