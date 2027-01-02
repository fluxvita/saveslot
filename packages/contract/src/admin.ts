// Administrative operations (docs/zh-CN/spec/04-contract-types.md §8): `connections.*` (§8.1),
// `reads.list` (§8.3), `log.verify` (§8.4), `log.end` (§8.5) and `slots.remove` (§8.6). They take a user session and are HTTP only; they
// have no `CommonParams` and, except where the spec says so, no `CommonResult`.

import type { PrincipalVia, Scope, TableId } from "@fluxvita/saveslot-contract-core";
import type { ArtifactId } from "./artifacts.ts";
import type {
  Actor,
  BizTime,
  ConnectionId,
  Cursor,
  Instant,
  PageParams,
  PageResult,
  ReadId,
  Seq,
  SlotId,
  SlotName,
  SourceId,
  Sv,
  TableName,
  TargetRef,
  UntrustedText,
} from "./common.ts";

/** The scopes, in the order the event format lists them; the `task` of `saveslot connect`'s self-check (06-cli §3 step 7). */
export { SCOPES, SELFCHECK_TASK } from "@fluxvita/saveslot-contract-core";
/** 04-contract-types §8.1 `Scope` (same set as the event format's); §8.1 `Connection.via` (`PrincipalVia`). */
export type { PrincipalVia, Scope };

// ---------------------------------------------------------------------------------------------
// §8.1 `connections.*`

/** 04-contract-types §8.1 `ConnectionsIssueParams`. */
export interface ConnectionsIssueParams {
  /** Suggested "device · agent"; unique per user, revoked names included. */
  name: string;
  /** Must include `saveslot.read`. Default `["saveslot.read", "saveslot.write", "saveslot.schema"]`. */
  scopes?: Scope[];
  /** Slot names or IDs; absent = all slots, including later ones. Not empty. */
  slots?: SlotName[];
}

/** 04-contract-types §8.1 `Connection`. */
export interface Connection {
  id: ConnectionId;
  name: string;
  scopes: Scope[];
  /** Slot scope; absent = all. */
  slots?: Array<{ slot: SlotName; slot_id: SlotId }>;
  via: PrincipalVia;
  /** Client identifier with `via: oauth`. */
  client?: string;
  /**
   * The member that issued it; not given for one the tenant's own user issued. Only for a person
   * with management permission.
   */
  member?: { id: string; label: UntrustedText };
  /**
   * `recent_login`: issued by the deployer's front end soon after the person signed in, without a
   * confirmation (13-web-viewer/08-reverification). Given by `connections.list`, server mode.
   */
  issued_via?: "recent_login";
  created_at: Instant;
  /**
   * The most recent use: the later of the recorded instant of its last operation in the log and
   * the instant of its last read record (an Artifact's evaluation and trial run included; reads
   * still in the local mode's buffer not yet). `activity` does not count; see `last_activity_at`.
   * Nor do the self-check of `saveslot connect` and the connection's own revocation. Only read
   * records still kept count: not given when there is no such operation and no such record, which
   * does not mean never used. Given by `connections.list`, revoked and disabled ones included.
   */
  last_used_at?: Instant;
  /** The moment it last called `activity`; not given when it never has. Given by `connections.list`. */
  last_activity_at?: Instant;
  /** Given only when revoked or disabled by an import. */
  state?: "revoked" | "disabled";
  revoked_at?: Instant;
}

/** 04-contract-types §8.1 `ConnectionsIssueResult`. */
export interface ConnectionsIssueResult extends Connection {
  /** Returned only this once. */
  token: string;
}

/** 04-contract-types §8.1 `ConnectionsListParams`. */
export interface ConnectionsListParams {
  /** true: list revoked and disabled ones too. */
  include_revoked?: boolean;
  limit?: number;
  cursor?: Cursor;
}

/** 04-contract-types §8.1 `ConnectionsListResult`. */
export interface ConnectionsListResult extends PageResult {
  connections: Connection[];
}

/**
 * 04-contract-types §8.1 `ConnectionsUpdateParams`: one change a call, the name or the slot range
 * (both given: `invalid_argument` / `mutually_exclusive`; neither: `missing`).
 */
export type ConnectionsUpdateParams =
  /** Rename; revoked and disabled connections too. The same name appends nothing. */
  | { id: ConnectionId; name: string; slots?: never }
  /**
   * Change the slot range: slot names or `slot_id`s, checked as `ConnectionsIssueParams.slots`, or
   * `"all"` (all slots, including later ones). The scopes stay. Not for a revoked or disabled
   * connection (`connection_inactive`); the same range appends nothing. From the connection's next
   * request.
   */
  | { id: ConnectionId; slots: SlotName[] | "all"; name?: never };

/** 04-contract-types §8.1 `ConnectionsRevokeParams`. */
export interface ConnectionsRevokeParams {
  id: ConnectionId;
}

/** 04-contract-types §8.1 `ConnectionsUpdateResult`. */
export type ConnectionsUpdateResult = Connection;

/** 04-contract-types §8.1 `ConnectionsRevokeResult`: `state` is `revoked`; repeating returns the same. */
export type ConnectionsRevokeResult = Connection;

// ---------------------------------------------------------------------------------------------
// §8.6 `slots.remove`

/** 04-contract-types §8.6 `SlotsRemoveParams`: the slot's ID only, never its name. */
export interface SlotsRemoveParams {
  slot_id: SlotId;
}

/** 04-contract-types §8.6 `SlotsRemoveResult`: the slot as it was removed; repeating returns the same. */
export interface SlotsRemoveResult {
  slot_id: SlotId;
  name: SlotName;
  sv: Sv;
  removed_at: Instant;
  /** The Artifacts that reference this slot: kept, their health `source_removed` (12-artifacts/04-lifecycle §3). Absent when none. */
  affected_artifacts?: Array<{ id: ArtifactId; title: UntrustedText }>;
}

// ---------------------------------------------------------------------------------------------
// §8.3 `reads.list`

/** 04-contract-types §8.3 `ReadsListParams`. */
export interface ReadsListParams extends PageParams {
  /** ID or name. */
  connection?: ConnectionId | string;
  slot?: SlotName;
  table?: TableName;
  /** Only reads carrying this task identifier (not `CommonParams.task`). */
  of_task?: string;
  /** Only reads whose read origin is this Artifact (04-contract-types §10). */
  origin_artifact?: ArtifactId;
  /** [since, until). */
  since?: Instant;
  until?: Instant;
  /**
   * Each reader's latest reads in one call: each connection's latest n, and the user session's
   * own as one more reader, newest first. 1 to 50; not paged, so given with neither `limit` nor
   * `cursor`.
   */
  per_connection?: number;
}

/** 04-contract-types §8.3 `ReadsListResult.reads[].operation`. */
export const READ_OPERATIONS = [
  "query",
  "sql",
  "history",
  "sources",
  "catalog",
  "pending",
  "deletion_preview",
] as const;
/** 04-contract-types §8.3 `ReadsListResult.reads[].operation`. */
export type ReadOperation = (typeof READ_OPERATIONS)[number];

/** 04-contract-types §8.3 one entry of `ReadsListResult.reads`. */
export interface ReadRecord {
  read: ReadId;
  at: Instant;
  actor: Actor;
  task?: string;
  operation: ReadOperation;
  /** The self-check when the connection was issued. */
  selfcheck?: true;
  /** Only when the read fell on one slot. */
  slot?: SlotName;
  sv?: Sv;
  table?: TableName;
  /** `table` was dropped since: its ID, beside the last name it had (another table may have it). */
  dropped_table?: TableId;
  /** Rows and versions read, no values; at most 50. */
  rows?: Array<{ target: TargetRef; seq: Seq; dropped_table?: TableId }>;
  rows_total?: number;
  /** Tables recorded at table level. */
  coarse?: Array<{ table: TableName; pos: Seq; dropped_table?: TableId }>;
  /** The business time asked. */
  valid?: { at?: BizTime; during?: [BizTime, BizTime | null] };
  /** A source's text was read. */
  source?: SourceId;
  /** A linked table read: the rows fetched from its provider. */
  fetched_rows?: number;
  /** The read origin: given by the server, never by a caller (04-contract-types §10.4). */
  origin?: ReadOrigin;
}

/** 04-contract-types §10.4 `ReadOrigin`. */
export interface ReadOrigin {
  artifact: ArtifactId;
  /** The revision; 0 for the trial run of a save that did not succeed. */
  rev: number;
  /** The trial run at save time. */
  trial?: true;
  /**
   * An evaluation by an account the Artifact is shared with: the share it was viewed by
   * (12-artifacts/06-sharing §4).
   */
  share?: string;
  /** The viewer's ID, given together with `share`: random, not a user ID. */
  viewer?: string;
}

/** 04-contract-types §8.3 `ReadsListResult`. */
export interface ReadsListResult extends PageResult {
  /** Read records are kept since this instant. */
  covered_since: Instant;
  reads: ReadRecord[];
}

// ---------------------------------------------------------------------------------------------
// §8.4 `log.verify`

/** 04-contract-types §8.4 `LogVerifyParams`. */
export interface LogVerifyParams {
  /** Whether `covered` lists the periods, with their values. */
  covered?: boolean;
}

/** 04-contract-types §8.4 `LogVerifyResult`. Never content, but for `covered.periods`. */
export interface LogVerifyResult {
  events: number;
  /** `broken_at`: the event's seq. */
  chain: { intact: true } | { intact: false; broken_at: number };
  checksum_mismatch: Array<{ seq: number; path: string }>;
  /** Events whose index columns disagree with the header and target block. */
  index_mismatch: Array<{ seq: number }>;
  /** Content blocks removed by deletions. */
  removed: number;
  /** Seq gaps a restore left; `restore` is the restore event's seq. */
  gaps: Array<{ after: number; before: number; restore: number }>;
  /**
   * Entries deletions carried out before 0.5.0 left behind (decision record
   * residue-in-item-entries-from-carried-out-deletions.md), not problems: `owed` (their original
   * was cleared; an upper bound on what a clearing release clears; `deletion` the one whose
   * execution cleared it) and `inconsistent` (reported, never cleared). Positions only.
   */
  left_in_entries?:
    | { failed: true }
    | {
        owed: Array<{ seq: number; path: string; item: string; deletion?: string }>;
        inconsistent: Array<{ seq: number; path: string; item: string }>;
      };
  /**
   * Copies of a value deletions carried out left behind, not problems, though the content is still
   * in the log and goes into exports and backups: `left` (no write still there on the row states
   * the value) and `untold` (the same, but a write still there is from the other side of a change
   * of the field's type, dimension, unit or precision, and is not compared). Positions only. Given
   * from 0.7.0; earlier services do not have it.
   */
  left_values?: { failed: true } | { left: LeftValue[]; untold: LeftValue[] };
  /**
   * Blocks deletions carried out by earlier versions had to clear and did not; not problems of the
   * log, but still in it. `deletion`: the one that left it. `values.repair` with `left` clears them.
   * Given from 0.7.4.
   */
  left_blocks?: { failed: true } | { left: LeftBlock[]; kept?: KeptBlock[] };
  /**
   * Values that read as something other than what the log gives (decision record
   * put-wrong-values-right.md), not problems of the log: at most 100, `wrong_total` counts all. One
   * of `row`, `entity` and `partition`; none for a derived group never registered. `fields` is
   * absent when a whole derived row is there too many or missing. `blocked`: not put right yet.
   * `unchecked`: the derived tables whose rule could not be evaluated on the data as it is.
   */
  values?:
    | { failed: true }
    | {
        wrong: Array<{
          slot: string;
          table: string;
          row?: string;
          entity?: string;
          partition?: string;
          fields?: string[];
          blocked?: "pending_deletion" | "not_convertible";
        }>;
        wrong_total: number;
        unchecked?: Array<{ slot: string; table: string }>;
      };
  /**
   * Periods of state tables where a deletion let a choice made in a conflict stand over another
   * write that is still there, as they read now; none is wrong by itself. `certain`: how many are
   * certain. `total`, the others counted too, and `periods` (at most 100, those certain first) only
   * when asked for (`covered: true`). Given from 0.7.3; earlier services do not have it.
   */
  covered?: { failed: true } | { certain: number; total?: number; periods?: CoveredPeriod[] };
}

/**
 * 04-contract-types §8.12 `values.repair`: without `confirm`, what is wrong with each value as it is
 * and as it is put right, nothing written; with the `confirm` that list came with, all of it put
 * right. A user session's.
 */
export interface ValuesRepairParams {
  /** The blocks deletions of earlier versions left are listed too, and cleared; from 0.7.4. */
  left?: boolean;
  confirm?: string;
}

/** A row, entity or derived group whose values are not what the log gives. */
export interface ValuesRepairEntry {
  slot: string;
  table: string;
  row?: string;
  entity?: string;
  /** A derived group's; none for one never registered. */
  partition?: string;
  /** A derived group's key, by field name; empty for a whole aggregate. */
  group?: Record<string, unknown>;
  /** The derived row should not be there (`extra`) or is not there (`missing`). */
  whole?: "extra" | "missing";
  /** A row's or entity's fields put right; one not in `values` reads right now and wrong as of earlier. One in `values` and not here was not wrong: a required field was made optional, and it shows once the row is put right. */
  fields?: string[];
  /** `valid`: the stretch of an entity's timeline the value holds on. */
  values: Array<{
    field: string;
    valid?: { from: string | null; to: string | null };
    before: unknown;
    after: unknown;
  }>;
  /**
   * Shown, not put right, and without its values. `rule_failed`: with it put right, the rule of the derived table `rule_of`, which reads its table, fails on the data.
   */
  blocked?: "pending_deletion" | "not_convertible" | "rule_failed";
  rule_of?: string;
}

export interface ValuesRepairResult {
  wrong: ValuesRepairEntry[];
  /**
   * The derived tables whose own values could not be checked, their rule failing on the data and not
   * because of a row put right; given when there are any. `took_too_long`: working out what it
   * comes to with the rows right took too long; it is worked out when they are put right.
   */
  unchecked?: Array<{ slot: string; table: string; reason?: "took_too_long" }>;
  /** With `left`, when there are any: the blocks deletions of earlier versions left. */
  left?: Array<LeftBlock & { slot: string }>;
  /** Given without `confirm` when there is something to put right or to clear. */
  confirm?: string;
  /** Given with `confirm`: the operation that put each slot's values right. */
  repaired?: Array<{ slot: string; op: number }>;
  /** Given with `confirm`, when blocks were cleared: for which deletion, and the operation. */
  cleared?: Array<{ slot: string; deletion: string; op: number }>;
}

/** An entry of `LogVerifyResult.covered`. */
export interface CoveredPeriod {
  slot: string;
  table: string;
  entity: string;
  /** The slot's schema version and the entity's `ver` now, for writing the value again. */
  sv: number;
  ver: string;
  field: string;
  valid: { from: string; to: string | null };
  deletion: string;
  /** What reads there now; null: empty. */
  now: unknown;
  /** The write covered: its operation, when it was recorded, and its value. */
  covered: { seq: number; at: Instant; value: unknown };
  /** False: it cannot be shown that the deletion covered the whole period; the choice may have given some of these days before it already. */
  certain: boolean;
  /** The field was converted after the write: its value is as written, in the form of then. */
  converted_since?: true;
}

/**
 * A block a deletion of an earlier version left: where it is, never what it holds. `group_key`: a
 * derived table's group key, the text itself; `decision`, a decided item's, and `summary`, a
 * cancelled deletion's: a hash, from which something short can be found by trying.
 */
export interface LeftBlock {
  seq: number;
  path: string;
  kind: "group_key" | "decision" | "summary";
  deletion: string;
}

/**
 * A `summary` an earlier version left that is not cleared. `row_deletable`: once it is, nothing could
 * be deleted any more from a row the cancelled deletion opened an item on; `values.repair` clears it
 * once a deletion was carried out on that row. `untold`: it cannot be told whether it covers deleted
 * content; if it does, something short can be found from it by trying, and it still goes into exports
 * and backups. Never cleared: clearing a wrong one cannot be undone.
 */
export interface KeptBlock {
  seq: number;
  path: string;
  why: "row_deletable" | "untold";
  deletion: string;
}

/** A block of `LogVerifyResult.left_values`, with what kind of copy it is. */
export interface LeftValue {
  seq: number;
  path: string;
  copy: "carried" | "results" | "restated" | "entries";
}

// ---------------------------------------------------------------------------------------------
// §8.4 `log.reconcile` (no parameters)

/**
 * A group of a derived table of which the log says it has a row and the rule gives none, or the other
 * way round, where a schema change of an earlier version may have left the table behind: the replay
 * took it as empty rather than stop (09-event-format §5.7 «`apply`»). The replayed data has no row for
 * it; the data the log is of may still have one. IDs only.
 */
export interface DerivedGroupPassed {
  /** The derived table's ID. */
  table: string;
  partition: string;
  /** The `seq` of the schema change, and of the deletion's confirmation at which it was compared. */
  switch: number;
  seq: number;
  /** The log does not tell whether the schema change left the group behind. */
  reason: "cannot_tell";
}

/**
 * 04-contract-types §8.4 `LogReconcileResult`: the log replayed from an empty storage, set against
 * the live tables §8 of the architecture marks as compared. IDs only, never values.
 */
export interface LogReconcileResult {
  /** The event's seq the tables were compared at. */
  compared_to: number;
  tables: Array<{ name: string; rows: number; mismatched: number }>;
  /** At most 100; `mismatches_total` counts them all. */
  mismatches: Array<{
    table: string;
    row?: string;
    field?: string;
    kind: "missing" | "extra" | "different";
  }>;
  mismatches_total: number;
  /**
   * Users and connections that wrote events and are still not registered at the end of the log
   * (09-event-format §5.3 «The actor was registered»), by number of events, the most first; at
   * most 100. Not given when none.
   */
  unregistered_actors?: Array<{ principal: string; events: number }>;
  /** How many there are. Not given when none. */
  unregistered_actors_total?: number;
  /** The groups of derived tables the replay went past; at most 100. Not given when none. */
  derived_groups_passed?: DerivedGroupPassed[];
  /** How many there are. Not given when none. */
  derived_groups_passed_total?: number;
}

// ---------------------------------------------------------------------------------------------
// §8.5 `log.end` (no parameters)

/**
 * 04-contract-types §8.5 `LogEndResult`: the newest event's seq and recorded time, as the log
 * records it (the same `Instant` as every recorded time); null for a log with no event.
 */
export type LogEndResult = { seq: Seq; recorded_at: Instant } | null;

// ---------------------------------------------------------------------------------------------
// §8 `tenants.list` (no parameters) and `tenants.rename` (server mode)

/** 04-contract-types §8 `TenantsListResult`: the tenants this user can enter. */
export interface TenantsListResult {
  tenants: Array<{
    tenant: string;
    /** Whether it is the caller's own. */
    own: boolean;
    name?: UntrustedText;
    /** The name the caller filled in for themselves; on their own tenant only. */
    user_name?: UntrustedText;
  }>;
}

/** 04-contract-types §8 `TenantsRenameParams`: at least one; null clears it. */
export interface TenantsRenameParams {
  name?: string | null;
  user_name?: string | null;
}

export interface TenantsRenameResult {
  tenant: string;
  name?: UntrustedText;
  user_name?: UntrustedText;
}

// ---------------------------------------------------------------------------------------------
// §8.4 `export`

/** 04-contract-types §8.4 `ExportParams`. */
export interface ExportParams {
  /** Continue after this event: the file holds the events with a greater `seq`. */
  after_seq?: number;
  /** Include the content of deletions in their grace period (default: placeholders). */
  include_pending_deletion?: boolean;
}

/** 04-contract-types §8.4 `ExportHeader`: the first line of an export. */
export interface ExportHeader {
  /** 2 for a file with `slot_deletions`, 1 otherwise. */
  saveslot_export: 1 | 2;
  tenant_id: string;
  event_format: number;
  restore_count: number;
  /** Continuation: the file holds only events with a `seq` greater than this. */
  after?: number;
  /** The `seq` of the file's last event. */
  upto: number;
  /** The hash of the header at `upto`, as `prev_hash` writes it. */
  upto_hash: string;
  /** The number of events in the file. */
  events: number;
  exported_at: Instant;
  pending_deletions: "placeholder" | "included";
  /** Only when there are slots deleted whole (09 §8): each such deletion, ascending by `confirmed`. */
  slot_deletions?: ExportSlotDeletion[];
}

/** 04-contract-types §8.4 `ExportSlotDeletion`: a whole-slot deletion an export lists. */
export interface ExportSlotDeletion {
  deletion: string;
  slot_id: string;
  state: "executed" | "pending";
  /** The `seq` of its confirmation event. */
  confirmed: number;
  /** The `seq` of its tombstone; only when `state` is `executed`. */
  executed?: number;
  /** The confirmation's `target.upto`. */
  covers_upto: number;
}

/**
 * 04-contract-types §8 `ImportResult`: an export loaded into an empty tenant. User session only;
 * the input is the export's bytes (one file, or its continuations in order), no other parameter.
 */
export interface ImportResult {
  tenant_id: string;
  previous_tenant_id: string;
  /** The number of events imported. */
  events: number;
  /** The `seq` of `tenant.imported`. */
  seq: number;
  restore_count: number;
  principals_disabled: number;
  /** The slots there are for callers: one frozen by a pending whole-slot deletion is not counted. */
  slots: number;
  /** Content blocks already removed when imported. */
  removed: number;
  /** Deletions given their tombstones (`executed`); still to be carried out, whole-slot ones included (`carried`). */
  pending_deletions: { executed: number; carried: number };
  exported_at: Instant;
  not_imported: Array<"read_log" | "credentials" | "external_files">;
  /**
   * Users and connections that wrote events and are still not registered at the end of the log
   * (09-event-format §5.3 «The actor was registered»), by number of events, the most first; at
   * most 100. Not given when none.
   */
  unregistered_actors?: Array<{ principal: string; events: number }>;
  /** How many there are. Not given when none. */
  unregistered_actors_total?: number;
  /** The groups of derived tables the replay went past; at most 100. Not given when none. */
  derived_groups_passed?: DerivedGroupPassed[];
  /** How many there are. Not given when none. */
  derived_groups_passed_total?: number;
}

/** The state of an operation a web session asked for (13-web-viewer/08-reverification «Endpoints»). */
export interface ConfirmationStatus {
  /** `cf_…` */
  id: string;
  /** The contract operation, such as `connections.issue`. */
  kind: string;
  status: "waiting" | "executing" | "executed" | "failed" | "rejected" | "voided" | "expired";
  expires_at: Instant;
}
/** One waiting to be confirmed, with what it would do: `params` as recorded, by its `kind`. */
export interface WaitingConfirmation extends ConfirmationStatus {
  created_at: Instant;
  /** The front end that asked: the web viewer, or the deployer's own with a console session. */
  from: "viewer" | "console";
  params: Record<string, unknown>;
}
