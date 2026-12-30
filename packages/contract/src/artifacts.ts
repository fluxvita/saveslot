// Artifacts (docs/spec/04-contract-types.md §10; rules in 04-contract §18, the mechanism in
// 12-artifacts/). These operations belong to the service layer: Artifacts are kept in
// application-layer storage, and the kernel does not know them. The Spec's own structure is the
// `artifact` package's; here it is an object, the stored source as the caller gave it.

import type { TableId } from "@fluxvita/saveslot-contract-core";
import type {
  Actor,
  CommonParams,
  CommonResult,
  DateStr,
  Instant,
  PageParams,
  PageResult,
  SlotId,
  SlotName,
  Sv,
  UntrustedText,
  WriteCommonParams,
} from "./common.ts";
import type { ErrorCode, ErrorReason } from "./errors.ts";
import type { InvitationBase, InvitationId } from "./invitations.ts";
import type { SqlResult } from "./read.ts";
import type { ArtifactColumn, ValidationDetail, ValidationDetailCode } from "./validation.ts";

// --- 10.1 Identifier and summary -----------------------------------------------------------------

/** `"ar_"` and 16 characters, unique within the tenant. */
export type ArtifactId = string;
export type ParamName = string;
export type QueryName = string;

/** An Artifact Spec (12-artifacts/01-spec-format): its structure is the `artifact` package's. */
export type ArtifactSpec = Record<string, unknown>;

export const ARTIFACT_HEALTH = ["ok", "broken", "source_removed"] as const;
export type ArtifactHealth = (typeof ARTIFACT_HEALTH)[number];

export interface ArtifactSummary {
  id: ArtifactId;
  /** The referenced slot; cannot be changed after creation. */
  slot: SlotId;
  /** The referenced slot's name as it is now, filled when read, not stored; none when the slot is removed. */
  slot_name?: SlotName;
  title: UntrustedText;
  /** The current revision number, from 1; for display. */
  rev: number;
  /** The current revision's token, `"<rev>.<restore count>"`; given back as `base_rev`. */
  rev_token: string;
  updated_at: Instant;
  updated_by: Actor;
  /**
   * The latest conclusion, not live; in an `artifact.get` that reached one itself, that one
   * (04-contract §18 "Health check").
   */
  health: ArtifactHealth;
  /** The address to view it at; none in local mode. */
  link?: string;
  /**
   * Its owner let anyone with the link open it (12-artifacts/07-public-links), paused or not: in
   * `artifact.list` and `artifact.get`, to the owner's own sessions only.
   */
  public?: true;
}

export type { ArtifactColumn } from "./validation.ts";

// --- 10.2 Reads ----------------------------------------------------------------------------------

export const BLOCK_SHAPES = ["scalar", "series", "rows", "none"] as const;
/**
 * The kinds of block of the block catalog (02-blocks), saveslot's own codes: what an
 * `unknown_block_type` refusal gives as `allowed_values`. The catalog's own list is the artifact
 * package's `BLOCK_TYPES`, which this package cannot import; a test of the service holds the two
 * equal.
 */
export const ARTIFACT_BLOCK_TYPES = [
  "hero",
  "section",
  "stats",
  "chart",
  "table",
  "cards",
  "list",
  "timeline",
  "text",
  "callout",
  "insight",
  "goals",
  "calendar",
  "board",
  "spans",
  "funnel",
] as const;
export type BlockShape = (typeof BLOCK_SHAPES)[number];

/** artifact.catalog: the block catalog. Reads no user data. */
export interface ArtifactCatalogParams extends CommonParams {
  block_type?: string;
}
export interface ArtifactCatalogResult extends CommonResult {
  spec_version: 1;
  blocks: Array<{
    type: string;
    summary: string;
    shape: BlockShape;
    schema?: object;
    example?: object;
  }>;
  patterns?: Array<{ name: string; summary: string; blocks: string[] }>;
  guidance?: string[];
}

/** artifact.list: only what the caller can see (04-contract §18 "Visibility"). */
export interface ArtifactListParams extends CommonParams, PageParams {
  slot?: SlotName | SlotId;
}
export interface ArtifactListResult extends CommonResult, PageResult {
  artifacts: ArtifactSummary[];
}

export const DATE_RANGE_PRESETS = [
  "today",
  "yesterday",
  "last_7_days",
  "last_30_days",
  "last_90_days",
  "this_week",
  "last_week",
  "this_month",
  "last_month",
  "this_year",
] as const;
export type DateRangePreset = (typeof DATE_RANGE_PRESETS)[number];

export type ParamValue = string | { preset: DateRangePreset } | { from: DateStr; to: DateStr };

/** artifact.get. Paging applies only to revisions: 20 by default, at most 100. */
export interface ArtifactGetParams extends CommonParams, PageParams {
  artifact: ArtifactId;
  /** A revision number; absent: the current one. */
  rev?: number;
  evaluate?: boolean;
  params?: Record<ParamName, ParamValue>;
  check?: boolean;
}
export interface ArtifactRevisionEntry {
  rev: number;
  rev_token: string;
  at: Instant;
  actor: Actor;
  note?: UntrustedText;
  /**
   * This revision's query part (`queries` and `params`) is the same as the current revision's: a web
   * session can restore only to such a revision (04-contract §18).
   */
  queries_same: boolean;
}
export interface ArtifactGetResult extends CommonResult, PageResult {
  artifact: ArtifactSummary;
  /** The stored JSON source, as it is (the order of keys unchanged); untrusted text throughout. */
  spec: ArtifactSpec;
  /** Newest first. */
  revisions: ArtifactRevisionEntry[];
  evaluation?: ArtifactEvaluation;
  health?: ArtifactHealth;
  problems?: ArtifactProblem[];
}

/** artifact.evaluate */
export interface ArtifactEvaluateParams extends CommonParams {
  artifact: ArtifactId;
  params?: Record<ParamName, ParamValue>;
  /** The previous etag: when nothing changed, the result is `ArtifactNotModified`. */
  if_none_match?: string;
}
export interface ArtifactNotModified {
  not_modified: true;
  etag: string;
}
export type ArtifactEvaluateResult = ArtifactEvaluation | ArtifactNotModified;

/** artifact.health */
export interface ArtifactHealthParams extends CommonParams {
  artifact: ArtifactId;
}
export interface ArtifactHealthResult extends CommonResult {
  health: ArtifactHealth;
  problems?: ArtifactProblem[];
}

export interface ArtifactProblem {
  path: string;
  code: ValidationDetailCode | ErrorCode;
  sql_reason?: ValidationDetail["sql_reason"];
  /** Of `unavailable`, as the error gives them. With `retry_after` it is of the moment: nothing to repair. */
  reason?: ErrorReason<"unavailable">;
  retry_after?: number;
  blocks: string[];
}

// --- 10.3 Writes ---------------------------------------------------------------------------------

export interface ArtifactCreateParams extends WriteCommonParams {
  slot: SlotName | SlotId;
  spec: ArtifactSpec;
  /** At most 200 characters. */
  note?: string;
}

export const PATCH_OPS = ["test", "add", "remove", "replace", "move"] as const;
export interface ArtifactPatchOp {
  op: (typeof PATCH_OPS)[number];
  path: string;
  from?: string;
  value?: unknown;
}

/** Exactly one of `spec` and `patch`. */
export interface ArtifactUpdateParams extends WriteCommonParams {
  artifact: ArtifactId;
  base_rev: string;
  spec?: ArtifactSpec;
  patch?: ArtifactPatchOp[];
  note?: string;
}

export interface ArtifactRestoreParams extends WriteCommonParams {
  artifact: ArtifactId;
  base_rev: string;
  to_rev: number;
}

export interface ArtifactDeleteParams extends WriteCommonParams {
  artifact: ArtifactId;
  base_rev: string;
}

/** A summary without text: a replay whose Artifact is gone, or a deletion's replay. */
export interface ArtifactRef {
  id: ArtifactId;
  rev: number;
  rev_token: string;
}

export interface ArtifactWriteResult extends CommonResult {
  artifact: ArtifactSummary | ArtifactRef;
  /** The revision number this request made; the same on a replay. */
  rev: number;
  replayed?: true;
}

export interface ArtifactDeleteResult extends CommonResult {
  artifact: ArtifactSummary | ArtifactRef;
  /** How many revisions were deleted; the same on a replay. */
  revisions: number;
  replayed?: true;
}

// --- 10.4 Evaluation result and read origin ------------------------------------------------------

export interface ArtifactEvaluation {
  artifact: ArtifactId;
  rev: number;
  /** The evaluation instant. */
  at: Instant;
  params: Record<ParamName, ResolvedParam>;
  /** The schema version of the referenced slot. */
  sv: Sv;
  /**
   * The time zone of the referenced slot, in which instants in the results are shown
   * (12-artifacts/03-evaluation «Results»). Absent when the slot is not there any more, and from an
   * older service.
   */
  timezone?: string;
  etag: string;
  queries: Record<QueryName, QueryOutcome>;
  /**
   * The tables the queries that succeeded read: the table IDs the analysis bound, linked tables
   * included, each once (12-artifacts/03-evaluation «Results»). What tells whether an operation in
   * `activity` concerns the Artifact; absent when no query ran.
   */
  tables?: TableId[];
  /**
   * When a table in `tables` last changed, as `activity` gives it, taken before the first query ran.
   * Linked tables are not in it. Absent when none of them has a time, and to a caller that cannot
   * read these tables through `activity` (12-artifacts/03-evaluation «Results»).
   */
  tables_changed_at?: Instant;
  /** When each insight block was written; `stale` only to the owner's own user session. */
  blocks_meta?: Record<string, { written_at: Instant; stale?: true }>;
}

export type ResolvedParam =
  | { kind: "choice"; value: string }
  | { kind: "date_range"; preset?: DateRangePreset; from: DateStr; to: DateStr };

export type QueryOutcome =
  | {
      status: "ok";
      /** `label` as `SqlResult.columns[].label`; a binding error's `columns` has none. */
      columns: Array<ArtifactColumn & { label?: Record<string, UntrustedText> }>;
      rows: Array<Array<string | number | boolean | null>>;
      truncated?: true;
      truncated_by?: "response_size";
      marks_summary?: SqlResult["marks_summary"];
      /** The actual provider ranges and omissions for this query, as in a direct SQL read. */
      linked?: SqlResult["linked"];
    }
  | { status: "failed"; error: { code: ErrorCode; reason?: string } }
  | { status: "skipped" }
  | { status: "source_removed" };

// --- 10.5 Sharing ---------------------------------------------------------------------------------

/** `"sh_"` and 16 characters, unique within the deployment. */
export type ShareId = string;
/** `"vw_"` and 16 characters, unique within the tenant; not a user ID. */
export type ViewerId = string;

/**
 * What changed since a share was last confirmed (12-artifacts/06-sharing
 * «5. Listing and removing»).
 */
export interface ShareChanges {
  /** No `before`: added; no `after`: removed. Each as the Spec declares it. */
  queries: Array<{
    name: QueryName;
    before?: Record<string, unknown>;
    after?: Record<string, unknown>;
  }>;
  params: Array<{
    name: ParamName;
    before?: Record<string, unknown>;
    after?: Record<string, unknown>;
  }>;
  columns_added: Array<{ query: QueryName; column: string }>;
  columns_removed: Array<{ query: QueryName; column: string }>;
  /** `changed`: what of it, such as `"fields"` or `"rule"`; no `name` when the table is gone. */
  tables: Array<{ table: TableId; name?: string; changed: string[] }>;
  timezone?: true;
}

/**
 * An Artifact shared with a named account, for its owner (12-artifacts/06-sharing
 * «5. Listing and removing»). Server mode only, as all of this section.
 */
export interface ArtifactShare {
  share: ShareId;
  /** Which is given when several fit: 12-artifacts/06-sharing §5. */
  state:
    | "active"
    | "not_opened"
    | "paused"
    | "expired"
    | "source_removed"
    | "restored"
    | "account_unknown";
  /**
   * The address the owner added, in the form addresses are compared in; for the owner only. None
   * of a share from before addresses were added, and when `account_unknown`.
   */
  email?: string;
  /** The other account's name when it claimed the share; none when `not_opened` or `account_unknown`. */
  account?: UntrustedText;
  /** The latest adding; none when `account_unknown`. */
  added_at?: Instant;
  /** Of the versions that shared by an invitation; never given. */
  confirmed_at?: Instant;
  /** Given when paused. */
  changes?: ShareChanges;
  /** Given when paused and it can be resumed now; sent back as it is to resume. */
  acceptance?: string;
  /** Why a paused one cannot be resumed now. */
  blocked?: "share_unavailable" | "share_linked_table";
}

/** An invitation that has not become a share. */
export interface ArtifactInvitation extends InvitationBase {
  artifact: ArtifactId;
}

/** artifact.share_invite */
export interface ArtifactShareInviteParams {
  id: ArtifactId;
}
export interface ArtifactShareInviteResult extends ArtifactInvitation {
  /** Returned this once only. */
  link: string;
}

/** artifact.shares: the first added first */
export interface ArtifactSharesParams {
  id: ArtifactId;
}
export interface ArtifactSharesResult {
  /** Who can open the link: the people added, or anyone who has it. */
  access: "added" | "anyone";
  /** Absent while there is none yet, or when it cannot be computed (`link_lost`). */
  link?: string;
  /** There is a link, and it has to be reset before it can be copied again. */
  link_lost?: true;
  /** Given while it is public, paused, or stopped by a restore. */
  public?: PublicLink;
  /** What to publish with; none with `blocked`. */
  acceptance?: string;
  /** Of the versions that shared by an invitation; always empty. */
  invitations: ArtifactInvitation[];
  shares: ArtifactShare[];
  /** Whether people can be added: not where the deployment gives no verified email address. */
  can_add: boolean;
  /**
   * The caller as the others see them, masked; when absent they see "A SaveSlot user". To a web
   * session only.
   */
  shown_as?: string;
  /**
   * What the other account would see were it shared, confirmed or resumed now, of the same share
   * hash as each `acceptance` of this answer. Exactly one of this and `blocked` is given.
   */
  gives?: ShareGives;
  /** Why it cannot be shared now; the answer then has no `acceptance`. */
  blocked?: "share_unavailable" | "share_linked_table";
}
/** An Artifact anyone with the link can see (12-artifacts/07-public-links), for its owner. */
export interface PublicLink {
  share: ShareId;
  state: "active" | "paused" | "source_removed" | "restored";
  /** None when `restored`. */
  published_at?: Instant;
  /** When the title or the text last changed since it was published; none when it did not. */
  text_changed_at?: Instant;
  /** As those of `ArtifactShare`. */
  changes?: ShareChanges;
  acceptance?: string;
  blocked?: "share_unavailable" | "share_linked_table";
}

/** artifact.link, which makes the link when there is none */
export interface ArtifactLinkParams {
  id: ArtifactId;
}
/** `link_lost`: there is one, and it has to be reset before it can be copied again. */
export type ArtifactLinkResult = { link: string } | { link_lost: true };

/** artifact.reset_link */
export interface ArtifactResetLinkParams {
  id: ArtifactId;
}
export type ArtifactResetLinkResult = { link: string };

/** artifact.publish; one paused is resumed */
export interface ArtifactPublishParams {
  id: ArtifactId;
  acceptance: string;
}
export type ArtifactPublishResult = PublicLink;

/** artifact.unpublish; the same when nothing is public */
export interface ArtifactUnpublishParams {
  id: ArtifactId;
}
export interface ArtifactUnpublishResult {
  unpublished: true;
}

export interface ShareGives {
  /** The bound columns the share hash covers, by query; a query with none is not in it. */
  columns: Record<QueryName, string[]>;
  /** The parameters it could switch. */
  params: ParamName[];
}

/** artifact.share: adds an address; with `share`, resumes a paused one */
export type ArtifactShareParams = { id: ArtifactId; acceptance: string } & (
  | { email: string }
  | { share: ShareId }
);
export type ArtifactShareResult = ArtifactShare;

/** artifact.share_preview: what the other person sees when they open it */
export interface ArtifactSharePreviewParams {
  id: ArtifactId;
  params?: SharedEvaluateParams["params"];
}
export type ArtifactSharePreviewResult = Omit<SharedEvaluation, "share" | "etag">;

/** artifact.share_confirm, of the versions before artifact.share */
export type ArtifactShareConfirmParams = { id: ArtifactId; acceptance: string } & (
  | { invitation: InvitationId }
  | { share: ShareId }
);
export type ArtifactShareConfirmResult = ArtifactShare;

/** artifact.unshare */
export type ArtifactUnshareParams = { id: ArtifactId } & (
  | { share: ShareId }
  /** Of the versions that shared by an invitation: refused. */
  | { invitation: InvitationId }
);
export interface ArtifactUnshareResult {
  withdrawn: true;
  share: ShareId;
  /** The Artifact is public: they still see it by the link. */
  still_public?: true;
}

/** public.evaluate: for anyone, by the token of the link */
export interface PublicEvaluateParams {
  token: string;
  if_none_match?: string;
}
export type PublicEvaluateResult =
  | (Omit<SharedEvaluation, "share" | "from" | "params" | "view"> & {
      view: Omit<SharedView, "params">;
    })
  | { not_modified: true; etag: string }
  /** Paused, or its data source is gone; which one is not said. */
  | { available: false };

/** shared.open: by the token of a link, or by a share of the list */
export type SharedOpenParams = { token: string } | { share: ShareId };
export type SharedOpenResult =
  /** The view credential, for the sandboxed page. */
  | { view: string; expires_at: Instant }
  /** It is the caller's own. */
  | { own: ArtifactId };

/** shared.list */
export interface SharedListParams {
  /** 20 by default and at most. */
  limit?: number;
  cursor?: string;
}
export interface SharedListResult {
  shared: SharedEntry[];
  cursor?: string;
}
export interface SharedEntry {
  share: ShareId;
  /** Only when neither `available` nor `unavailable` is given. */
  title?: UntrustedText;
  /** The sharer, as a masked address; absent when there is none. */
  from?: UntrustedText;
  added_at?: Instant;
  /** Of the versions that shared by an invitation; never given. */
  confirmed_at?: Instant;
  /** Paused, or its data source is gone; which one is not said. */
  available?: false;
  /** The owner's tenant cannot be opened for the moment. */
  unavailable?: true;
}

/** shared.evaluate */
export type SharedEvaluateParams = (
  | { share: ShareId }
  /** The view credential, which names the share: from the sandboxed page. */
  | { view: string }
) & {
  params?: Record<ParamName, ParamValue>;
  if_none_match?: string;
};

/** The Spec as given to the other account: no queries, no hidden block. */
export type SharedView = Record<string, unknown>;

/** A query's outcome as given to the other account: only the bound columns. */
export type SharedOutcome =
  | {
      status: "ok";
      columns: Array<ArtifactColumn & { label?: Record<string, UntrustedText> }>;
      rows: Array<Array<string | number | boolean | null>>;
      truncated?: true;
      truncated_by?: "response_size";
      /** Some of the data is disputed or waits for a confirmation. */
      marked?: true;
    }
  | { status: "failed" }
  | { status: "skipped" };

export interface SharedEvaluation {
  share: ShareId;
  /** The sharer, as a masked address; absent when there is none. */
  from?: UntrustedText;
  /** The evaluation instant. */
  at: Instant;
  view: SharedView;
  params: Record<ParamName, ResolvedParam>;
  timezone: string;
  etag: string;
  queries: Record<QueryName, SharedOutcome>;
  blocks_meta?: Record<string, { written_at: Instant }>;
}

export type SharedEvaluateResult =
  | SharedEvaluation
  | { not_modified: true; etag: string }
  | { share: ShareId; available: false };
