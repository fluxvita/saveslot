// Input, record and output types of `judge` (docs/zh-CN/spec/02-architecture.md §4, module
// `judge`).
//
// `judge` is a pure function: it reads no storage and produces no events. Its state is one row or
// entity: the judged records of the operations on it, in log order. A record holds what the log
// keeps of a judgement — the raw parameters the caller gave (`write.head`, 09 §5.7) and, item by
// item, the status, resolved interval, value and `deps` (`write.base`, 09 §5.7) — and nothing
// else, so the state rebuilt from the records of a replay is the replay's state. `write` builds
// the state from the records it reads and judges only the new operation; old writes keep their
// recorded judgement, each under its own ruleset version.

import type {
  BizPoint,
  FieldId,
  FieldValue,
  OpNumber,
  Seq,
} from "@fluxvita/saveslot-contract-core";
import type { FromParam, IntervalSet, ToParam, ValidParam } from "../time/index.ts";

/** A field, or the row's or entity's existence. */
export type Target = FieldId | "existence";

/** The status of one contribution item (09 §5.7 `fields/<f>/<k>.status`). */
export type ItemStatus = "applied" | "corroborated" | "candidate" | "awaiting";

/** One item of a `write.base` event: field `f` item `k`, or existence item `k` (09 §3.5). */
export interface ItemRef {
  readonly event: Seq;
  readonly target: Target;
  readonly k: number;
}

export type TableKind = "state" | "event" | "timeless";

/** What `judge` needs of a table's compiled definition. */
export interface TableShape {
  readonly kind: TableKind;
  /** Every base field of the table. */
  readonly fields: readonly FieldId[];
  /**
   * The fields that define "has a value" (05-time «Intervals without a value»): the required fields without a
   * constant `backfill`. Existence, gaps and the value ↔ no value boundaries of high impact ① are
   * judged on them.
   */
  readonly valued: readonly FieldId[];
  /** The fields a write must carry where it falls in a gap: every required field. */
  readonly required: readonly FieldId[];
  /**
   * Conflict groups (`together`): fields judged as one conflict unit. A field in no group is a
   * unit of its own (09-references-conflict-sync «Conflict criteria»).
   */
  readonly groups: readonly (readonly FieldId[])[];
  /**
   * The external key's fields (event and timeless tables): given only by the write that gives the
   * row its key, never in a revert record (04-write-and-read «Adding keys to rows that have none»: "a revert
   * cannot touch the key").
   */
  readonly keyFields?: readonly FieldId[];
  /**
   * Whether a row of the table may be referred to (a ref field of the slot names this table): high
   * impact ② may decide a revoke of it, which a deletion's replay cannot judge again without the
   * referrers. A number: from that event on, the first version with such a field having taken effect
   * there (`referableSince`, apply/cut-off.ts); nothing referred to a row when a revoke before it
   * was written.
   */
  readonly referable?: boolean | number;
}

// ---------------------------------------------------------------------------------------------
// Raw parameters (09 §5.7 `ops/<i>/valid`; 05-time «Writing state: parameters and defaults»).

export type { FromParam, ToParam, ValidParam } from "../time/index.ts";

/** The conflict unit of an item or a pending item: a group of fields, or existence. */
export type Unit = { readonly fields: readonly FieldId[] } | "existence";

// ---------------------------------------------------------------------------------------------
// Operations to judge.

interface OpBase {
  /** The operation number: the `seq` of the request's head event (09 §4.1). */
  readonly op: OpNumber;
  /** The op's place in its request (`op_index`); later ops see earlier ones' results. */
  readonly index: number;
  /** The `seq` of this op's `write.base` event on this row or entity. */
  readonly event: Seq;
  /** The ruleset version the operation is judged by (04-write-and-read «Rule version and policy version»). */
  readonly ruleset: number;
  /**
   * The slot's policy version when the operation was judged (`ctx.policy_version`, 09 §5.7):
   * kept in the record, as a deletion's replay judges each operation again under both versions.
   */
  readonly policy?: number;
}

/**
 * A deletion's confirmation or cancellation as L of the conflict criterion
 * (09-references-conflict-sync «Conflict criteria», L's interval): by field, where it changed the value, as
 * its own record says (its `results` blocks against the state before it, in the log), never worked
 * out again; `"whole"` where its block on the field's unit is on the list of positions of a
 * deletion in the current deleted set (the record no longer to be trusted: changed over the whole
 * unit). The caller's, from the log.
 */
export interface ExternalChange {
  readonly op: OpNumber;
  readonly changed: ReadonlyMap<FieldId, IntervalSet | "whole">;
  /**
   * It changed the row or entity at all — a value, or the judgement of any item — and so gave it a
   * new version (03-deletion «Replay rules», ver row): a `ver` before it is not current.
   */
  readonly changedEntity: boolean;
  /**
   * The event's record of the row's existence (`results/<k>/existence`) is listed by a pending
   * deletion: the existence unit counts as changed whole (09-references «Conflict criteria», L's interval),
   * which a revoke, meeting every unit, meets.
   */
  readonly existenceListed?: true;
}

interface SeenVersion {
  /**
   * The version the op saw (`ver`): an operation number before `op`. The ops of the same request
   * before this one are seen as well (04-write-and-read «Several ops in one request»).
   */
  readonly seen: OpNumber;
  /** `ver` was given explicitly, not taken from the read log. */
  readonly seenExplicit: boolean;
  /**
   * `ver` was the row's current version when written (09 §5.2 `ver.current`): its op and restore
   * count the row's latest. The op then saw the state just before it, whatever came after `seen`
   * without a new version (a corroboration, a deletion's restatement): judged once, at the write,
   * and recorded; replays take the record, not a comparison of versions.
   */
  readonly seenCurrent?: true;
  /**
   * Given only for an op judged as it enters the log (never in a later replay): `ver` was judged
   * not to be the row's current version, the event recording no `current`. `acknowledge` then does
   * not count (05-time «High-impact writes»), also where no item in effect tells it from here: in an
   * erased stretch a write that became a candidate is a change (01-objects «The version mark `ver`»).
   */
  readonly seenStale?: true;
  /**
   * The deletion events in the log before the op (`ExternalChange`): those after `seen` count as L
   * of the conflict criterion. Absent: none.
   */
  readonly external?: readonly ExternalChange[];
  /**
   * Given only for a write judged as it enters the log (never in a later replay): by operation and
   * target, where an item a deletion event judged again counts by that event's record instead of
   * at its own number (09-references-conflict-sync «Conflict criteria», the interval of L; R1 of
   * the decision record version-current-until-deletion). Taken off that operation's change for a
   * part with an explicit end only.
   */
  readonly exempt?: ReadonlyMap<OpNumber, ReadonlyMap<string, IntervalSet>>;
}

/**
 * Where an op's seen state ends (05-time «The baseline for the same value is the version seen by the writer»: `ver` current is the
 * current state): its `ver`, or, when that was current, everything before the op (the earlier ops
 * of its request too, by `positions`). Also the lower bound of what it did not see.
 */
export const seenOf = (x: {
  readonly op: OpNumber;
  readonly seen: OpNumber;
  readonly seenCurrent?: true;
}): OpNumber => (x.seenCurrent === true ? ((x.op - 1) as OpNumber) : x.seen);

/** The (event, target) of a contribution, as the caller lists the deleted ones. */
export const contributionKey = (event: number, target: Target): string => `${event}/${target}`;

export interface FieldInput {
  /** The value after validation and unit conversion, in its canonical form. */
  readonly value: FieldValue;
  /** `evidence_by_field` points at evidence for this field. */
  readonly explicit?: boolean;
}

export interface WriteInput extends OpBase, SeenVersion {
  readonly kind: "write";
  /** State tables. Absent: from now, to the next change. */
  readonly valid?: ValidParam;
  /** "Now" for `from: now` and `corrected_span`: today or the instant, by the table's time type. */
  readonly now: BizPoint;
  readonly fields: Readonly<Partial<Record<FieldId, FieldInput>>>;
  /** `acknowledge: ["overwrite"]`. */
  readonly acknowledge?: boolean;
  /**
   * A write by external key (04-write-and-read «Writing by external key»; event and timeless tables): its
   * items are sync contributions. Hitting a row (`creates` absent), each field is judged on its
   * own sync baseline (./sync.ts), worked out here: `seen` and `seenExplicit` are not read, and the
   * record keeps the positions. `keyFields`: the table's key fields, never among `fields` when it
   * hits a row (no-ops, left out by the caller). `inherited`: the row holds a key transferred from
   * a revoked row (09-references-conflict-sync «Conflict criteria»), by field the value of that row's latest
   * sync contribution: the baseline value of a field this row has no sync contribution on yet.
   */
  readonly sync?: {
    readonly keyFields: readonly FieldId[];
    readonly creates?: true;
    readonly inherited?: Readonly<Partial<Record<FieldId, FieldValue>>>;
  };
}

export interface RevokeInput extends OpBase, SeenVersion {
  readonly kind: "revoke";
  /** State tables: the revoked interval. Absent: the whole row or entity. */
  readonly valid?: { readonly from: FromParam; readonly to: ToParam };
  readonly now: BizPoint;
  /**
   * High impact ② (05-time «High-impact writes»): the row or entity is still referenced by another row's
   * ref field, as the write path found it (other rows; this judge sees one). On a state table only
   * for a revoke of the whole entity (no `valid`). Not given in a replay.
   */
  readonly referenced?: boolean;
  /**
   * `other_writer` (decision record undo-of-another-writer-by-policy.md §2): the write path found
   * that, by the slot policy of this write, it would remove what another principal wrote. It waits
   * for confirmation whatever else holds (§3: before every other cause). Not judged here: the
   * actors are the write path's to read.
   */
  readonly hold?: true;
}

/** A person confirms an awaiting write: its proposal is executed as recorded. */
export interface ConfirmInput extends OpBase {
  readonly kind: "confirm";
  /** The event of the awaiting write. */
  readonly target: Seq;
  /**
   * A recorded confirmation executed again in a deletion's replay: what is checked when a person
   * decides is not checked again (03-deletion «Replay rules · Human decisions»).
   */
  readonly recorded?: true;
}

export interface RejectInput extends OpBase {
  readonly kind: "reject";
  readonly target: Seq;
}

/**
 * A conflict item resolved by keeping the effective value: these candidates do not take effect.
 *
 * Decisions on a conflict item (`keep_effective`, `take_previous`, `take_candidate`) are on the
 * whole item (04-contract §6): the caller passes every candidate the item holds at
 * the decision, never a subset. Judge does not look the item up and does not check this.
 */
export interface KeepEffectiveInput extends OpBase {
  readonly kind: "keep_effective";
  readonly unit: Unit;
  /** The events whose candidates on `unit` make up the item: all of them (see above). */
  readonly candidates: readonly Seq[];
}

/**
 * `undo`: take back operation `target` on this row or entity (04-write-and-read «Undoing a write (undo)»).
 * `ver` is optional; `seen` counts only for `acknowledge`.
 */
export interface UndoInput extends OpBase, SeenVersion {
  readonly kind: "undo";
  readonly target: OpNumber;
  readonly includeLater?: boolean;
  readonly acknowledge?: boolean;
  /** Judged for what it would write, as an item's contents are: whether its result is allowed is not asked. */
  readonly recorded?: true;
  /**
   * `other_writer` (decision record undo-of-another-writer-by-policy.md §2): the write path found
   * that, by the slot policy of this write, it would remove what another principal wrote. It waits
   * for confirmation whatever else holds (§3: before every other cause). Not judged here: the
   * actors are the write path's to read.
   */
  readonly hold?: true;
}

/** A conflict item resolved by `take_previous`: back to the value at the merge base. */
export interface TakePreviousInput extends OpBase {
  readonly kind: "take_previous";
  readonly unit: Unit;
  /** All candidates of the item, as for `KeepEffectiveInput`. */
  readonly candidates: readonly Seq[];
  /** Judged for what it would write, as an item's contents are: whether its result is allowed is not asked. */
  readonly recorded?: true;
}

/** A conflict item resolved by `take_candidate`: the candidate of write `take` takes effect. */
export interface TakeCandidateInput extends OpBase {
  readonly kind: "take_candidate";
  readonly unit: Unit;
  /** All candidates of the item, as for `KeepEffectiveInput`. */
  readonly candidates: readonly Seq[];
  /** The event of the candidate taken: one of `candidates`. */
  readonly take: Seq;
}

export type JudgeInput =
  | WriteInput
  | RevokeInput
  | ConfirmInput
  | RejectInput
  | KeepEffectiveInput
  | UndoInput
  | TakePreviousInput
  | TakeCandidateInput;

// ---------------------------------------------------------------------------------------------
// Records: what the log keeps of a judgement.

export type ItemContent =
  | { readonly kind: "value"; readonly value: FieldValue }
  | { readonly kind: "revoke" }
  /** A write-back of "no contribution at all" (09 §5.7 `no_value`). */
  | { readonly kind: "no_value" }
  /** A write-back that only registers: gives nothing, covers nothing (09 §5.7 `uncovered`). */
  | { readonly kind: "uncovered" }
  /** A write-back that restores existence (09 §5.7 `existence` with `restored`). */
  | { readonly kind: "restore" };

/** An entry of a revert record: an (event, target), never an index (09 §5.7 `revert.items`). */
export interface RevertEntry {
  readonly event: Seq;
  readonly target: Target;
  /** A later write an `include_later` undo takes back with the undone operation. */
  readonly later?: true;
}

/**
 * A revert (03-deletion «The authoritative definition of reverting»): the record R, where the values are taken from, and the
 * skipped entries (`undo` only, for history and receipts).
 */
export interface RevertSpec {
  readonly entries: readonly RevertEntry[];
  /** `undo`: the operation taken back (values from before it). */
  readonly before?: OpNumber;
  /** `take_previous`: the merge base (values as of it). */
  readonly mergeBase?: OpNumber;
  /** `take_previous`: the events whose candidates make up the item, on `unit`. */
  readonly candidates?: readonly Seq[];
  readonly unit?: Unit;
  /** Entries already covered by later writes when the undo was written, one per covering op. */
  readonly skipped: readonly (RevertEntry & { readonly byOp: OpNumber })[];
}

export interface RecordedItem {
  readonly target: Target;
  readonly k: number;
  readonly status: ItemStatus;
  /** `valid`, or `seen_valid` for a candidate (09 §5.7 `span/…`). */
  readonly valid: IntervalSet;
  readonly content: ItemContent;
  /** Carried from these items (a confirmed proposal). */
  readonly carried?: readonly ItemRef[];
  /**
   * The contributions the interval came from (09 §3.5): the givers of the blocking points a default
   * end or `corrected_span` stopped at, the writes that cut a same-valued write into items, the
   * carried items. Empty when both ends were given by the request and the field has one item.
   */
  readonly deps: readonly ItemRef[];
  /**
   * A candidate of a field in an item whose unit is existence: the write met a revoke in between
   * (09-references-conflict-sync «Revoke and concurrent changes»).
   */
  readonly onExistence?: true;
  /** A schema switch's constant (`SwitchRecord`): the version switched to, and the field in it. */
  readonly schemaConst?: { readonly sv: number; readonly field: FieldId };
  /**
   * A write-back whose value a schema switch's constant gives: its source is that constant
   * (`schema_const`, 09 §5.7), not a carried contribution.
   */
  readonly constSource?: { readonly sv: number; readonly field: FieldId };
  /**
   * The event in whose version `content` is, where that is not the record's own: a deletion's, a
   * cancellation's or a `values.resettled`'s that gave it since (09 §5.9, §5.14 `restated/<k>`), or
   * the switch a replay took it through.
   */
  readonly contentAt?: Seq;
}

interface RecordBase {
  readonly op: OpNumber;
  readonly index: number;
  readonly event: Seq;
  readonly ruleset: number;
  /** The policy version it was judged under, when known (see `JudgeInputBase.policy`). */
  readonly policy?: number;
  /**
   * Written before a switch that rebuilt the table (`SwitchRecord.across`): its items with the
   * content as written, `items` having it as the current version does. A deletion's replay judges
   * it on these (03-deletion «Replay rules»).
   */
  readonly asWritten?: readonly RecordedItem[];
}

export interface WriteRecord extends RecordBase, SeenVersion {
  readonly kind: "write" | "revoke";
  readonly valid?: ValidParam;
  /**
   * A write on a state table whose `ops/<i>/valid` is not there to read: removed by a deletion, or
   * a pending deletion's placeholder on import. Its corroborations then have no explicit ends
   * (09 §5.7 «Corroboration endpoints»), never "now" in their place; and its writing being unknown, it
   * is judged as an explicit interval, never a default end (09-references «Conflict criteria»). Only from
   * decoding the log.
   */
  readonly validGone?: true;
  readonly now: BizPoint;
  /** `acknowledge: ["overwrite"]` as the caller gave it. */
  readonly acknowledge?: true;
  /** Fields whose evidence the caller pointed at explicitly (`evidence_by_field`). */
  readonly explicit: readonly FieldId[];
  readonly items: readonly RecordedItem[];
  /** Fields judged a no-op: no item, no value kept (09 §5.7 `ops/<i>/noop`). */
  readonly noop: readonly FieldId[];
  /** A high impact write taken into effect by `acknowledge`: the stretches it overwrote (`ack/<j>`). */
  readonly ack: readonly AckStretch[];
  /** A write by external key (09 §5.7 `by_external_key`): its items are sync contributions. */
  readonly byKey?: true;
  /**
   * A write by external key hitting a row: each field it gave a value, the operation of the sync
   * baseline position it was judged on (09 §5.7 `ops/<i>/baseline`); `seen` is the earliest.
   */
  readonly baseline?: Readonly<Partial<Record<FieldId, OpNumber>>>;
}

export interface ConfirmRecord extends RecordBase {
  readonly kind: "confirm";
  readonly target: Seq;
  readonly items: readonly RecordedItem[];
  /**
   * Confirming an awaiting undo: the revert as listed at the confirmation (04-write-and-read
   * «Undoing a write (undo)», 09 §5.8); its write-backs are `items`.
   */
  readonly revert?: RevertSpec;
}

/**
 * An `undo` or a `take_previous`. `status` is the revert's: awaiting (an undo of high impact; its
 * items are the proposal, with status awaiting) or applied.
 */
export interface RevertRecord extends RecordBase {
  readonly kind: "undo" | "take_previous";
  readonly status: "applied" | "awaiting";
  readonly revert: RevertSpec;
  /** `take_previous` only: its K (see `DecidedItem`). */
  readonly decided?: readonly DecidedItem[];
  readonly items: readonly RecordedItem[];
  /** `undo`: as the caller gave them. */
  readonly seen?: OpNumber;
  readonly seenExplicit?: boolean;
  readonly seenCurrent?: true;
  readonly acknowledge?: true;
  readonly includeLater?: true;
  /** An undo of high impact ① taken into effect by `acknowledge`: the stretches it overwrote. */
  readonly ack: readonly AckStretch[];
}

export interface RejectRecord extends RecordBase {
  readonly kind: "reject";
  readonly target: Seq;
}

/**
 * A conflict resolution's K as judged (03-deletion «The authoritative definition of reverting» step 2): the (event, target)
 * of every candidate item in the item on its unit at that point. A deletion's replay takes these as
 * recorded: never by index, never by the event as a whole.
 */
export interface DecidedItem {
  readonly event: Seq;
  readonly target: Target;
}

export interface KeepEffectiveRecord extends RecordBase {
  readonly kind: "keep_effective";
  readonly unit: Unit;
  readonly candidates: readonly Seq[];
  readonly decided?: readonly DecidedItem[];
}

/**
 * A `take_candidate` (09 §5.8 `take`): the candidate taken, the merge base and the covered
 * (event, target)s, kept for a privacy deletion's replay; its items are what the candidate wrote.
 */
export interface TakeCandidateRecord extends RecordBase {
  readonly kind: "take_candidate";
  readonly unit: Unit;
  readonly candidates: readonly Seq[];
  readonly take: Seq;
  readonly mergeBase: OpNumber;
  readonly cover: readonly RevertEntry[];
  /**
   * State tables, a take on a field unit: the revokes it filled, by event (09 §5.8 `take.filled`):
   * in effect when it was judged and meeting the stretch taken, less where reverts registered
   * them. Listed by which, never by interval: a deletion's replay judges a revoke and the taken
   * item by the revoke as a whole (03-deletion «Carried values»). Empty: none (the block is absent).
   */
  readonly filled: readonly Seq[];
  readonly items: readonly RecordedItem[];
  readonly decided?: readonly DecidedItem[];
}

export type OpRecord =
  | WriteRecord
  | ConfirmRecord
  | RejectRecord
  | KeepEffectiveRecord
  | RevertRecord
  | TakeCandidateRecord
  | SwitchRecord;

/**
 * A schema switch's constant `backfill` on the row or entity (09 §5.5, 07 «How deterministic conversions are replayed»):
 * applied items of the switch's own event, as its blocks record them, never judged. They do not
 * count as a change after a version seen (the switch does not change `ver`), and a value a revert
 * gives back from one is written as a schema constant, not carried.
 */
export interface SwitchRecord extends RecordBase {
  readonly kind: "schema_switch";
  readonly items: readonly FillItem[];
  /** A switch that parts the row, for a deletion's replay: what comes before it is in `from`. */
  readonly across?: RowCrossing;
  /** The candidates and the awaiting writes it superseded on the row (09 §6.6 `schema_switched`). */
  readonly decided?: readonly DecidedItem[];
  readonly closedAwaiting?: readonly DecidedItem[];
}

/** A switch that rebuilt a table or changed which fields it requires, as a replay goes through it. */
export interface Crossing {
  readonly from: TableShape;
  readonly to: TableShape;
  /** Content of `target` in the version switched to; that of a field it removed, as it was. */
  readonly convert: (target: Target, content: ItemContent) => ItemContent;
  /** The fields removed or changed incompatibly: an open item on one is superseded. */
  readonly closes: ReadonlySet<FieldId>;
  /** The units of the items open on the row by then, as recorded; without it, all by `from`. */
  readonly units?: ItemUnits;
  /**
   * What the switch superseded, by the log (`item.superseded` with `reason` `schema_switched`):
   * an item closed before it, by a later write for one, is not among them. Without it, what is
   * open on `closes`.
   */
  readonly superseded?: SwitchSuperseded;
}

/** The contributions of the items a switch superseded. */
export interface SwitchSuperseded {
  /** By `contributionKey`. */
  readonly candidates: ReadonlySet<string>;
  /** The writes awaiting. */
  readonly awaiting: ReadonlySet<Seq>;
}

/**
 * The conflict unit each pending contribution's item was opened with (09 §5.8 `item.created`
 * `target.unit`), which a later change of `together` does not change: no field for existence.
 */
export interface ItemUnits {
  /** By `contributionKey`. */
  readonly candidates: ReadonlyMap<string, readonly FieldId[]>;
  /** By the write awaiting. */
  readonly awaiting: ReadonlyMap<Seq, readonly FieldId[]>;
}

/** A switch a row's replay goes through, and its event. */
export interface RowCrossing extends Crossing {
  readonly op: OpNumber;
  readonly event: Seq;
  /** Its constants on the row as its blocks record them, their content in `to`. */
  readonly fills?: readonly FillItem[];
  /**
   * What the deletions confirmed before the switch and still pending take away, unless a later one
   * takes it too: these list no block of the switch, so they clear no constant of it.
   */
  readonly spared?: ReadonlySet<string>;
}

/**
 * A switch's constant on a row, as a deletion's replay has it: `deps` are all its sources
 * (03-deletion «Other», the row for the constant `backfill`), empty on an event or timeless table.
 */
export interface FillItem extends RecordedItem {
  /** The switch's block recording it (state tables). */
  readonly path?: string;
  /** At one of its ends no source states the instant itself: every deletion of the row clears it. */
  readonly unstated?: true;
}

// ---------------------------------------------------------------------------------------------
// Deletion events as records (09 §5.9). Decoded for the deletion replay; no judgement reads them
// yet (`decodeDeletionRecords`).

/**
 * A contribution's judgement after a deletion's or cancellation's replay (`restated/<k>`). `valid`
 * is the interval on a state table (`seen_valid` for a candidate), absent when `dropped`.
 * `content` and `carried` only on a carried item whose value, sources or kind the replay changed.
 */
export interface Restatement {
  readonly item: ItemRef;
  readonly status: ItemStatus | "dropped";
  readonly valid?: IntervalSet;
  readonly deps: readonly ItemRef[];
  readonly content?: ItemContent;
  readonly carried?: readonly ItemRef[];
  /** The new value is a schema constant (`schema_const`), not carried. */
  readonly schemaConst?: { readonly sv: number; readonly field: FieldId };
  /** An existence item that restores existence (a write-back of an undone revoke). */
  readonly restored?: true;
}

/** One stretch of a field after the replay (`results/<k>/fields/<field>/<j>`). */
export interface ResultStretch {
  readonly field: FieldId;
  readonly j: number;
  /**
   * `null`: no contribution gives the stretch (`carried` empty), or an explicit clearing (§5.7),
   * carried like any value.
   */
  readonly value: FieldValue | null;
  /** The contribution the value is carried from (empty when the field is empty). */
  readonly carried: readonly ItemRef[];
  /** The value is a schema constant (`schema_const`), not carried. */
  readonly schemaConst?: { readonly sv: number; readonly field: FieldId };
  /** State tables: the stretch and what it rests on (the carried item and what cuts it). */
  readonly valid?: IntervalSet;
  readonly deps: readonly ItemRef[];
}

/** One affected row or entity after the replay (`results/<k>/…`). */
export interface ResultRow {
  readonly table: string;
  /** The row or entity ID. */
  readonly id: string;
  readonly outcome: string;
  readonly stretches: readonly ResultStretch[];
  /** State tables: every gap after the replay, and what they rest on (`results/<k>/existence`). */
  readonly gaps?: { readonly gaps: IntervalSet; readonly deps: readonly ItemRef[] };
}

/** A block of `positions`: content to clear (confirmed) or cleared (executed). */
export interface BlockAddress {
  readonly seq: Seq;
  readonly path: string;
}

interface DeletionLogBase {
  /** The event's seq and operation number. */
  readonly event: Seq;
  readonly op: OpNumber;
  /** The deletion ID. */
  readonly id: string;
}

/** `deletion.confirmed`. */
export interface DeletionRecord extends DeletionLogBase {
  readonly kind: "deletion";
  readonly sources: readonly Seq[];
  readonly dueAt: string;
  readonly origin: string;
  readonly positions: readonly BlockAddress[];
  readonly results: readonly ResultRow[];
  readonly restated: readonly Restatement[];
  readonly recreated: readonly { readonly event: Seq; readonly created: boolean }[];
  readonly superseded: readonly string[];
}

/** `deletion.cancelled`. */
export interface CancellationRecord extends DeletionLogBase {
  readonly kind: "cancellation";
  readonly origin: string;
  readonly results: readonly ResultRow[];
  readonly restated: readonly Restatement[];
  readonly recreated: readonly { readonly event: Seq; readonly created: boolean }[];
  readonly restoredItems: readonly string[];
  readonly keptSuperseded: readonly { readonly item: string; readonly byEvent: Seq }[];
  /**
   * Writes kept in effect, by (event, target): the unit of the decision (03-deletion «Cancelling a deletion and the grace period»).
   * The indices the event lists are for the receipt only and are not kept.
   */
  readonly keptEffective: readonly {
    readonly event: Seq;
    readonly targets: readonly Target[];
    readonly byEvent: Seq;
  }[];
}

/**
 * `values.resettled` (09-event-format §5.14): rows settled again from their contributions, and the
 * items given a value again because what gave it last wrote it in an earlier version's shape. No
 * item's status or interval changes.
 */
export interface ResettlementRecord {
  readonly kind: "resettlement";
  readonly event: Seq;
  readonly op: OpNumber;
  /** The rows and entities listed, each with the fields settled again. */
  readonly rows: readonly { readonly id: string; readonly fields: readonly FieldId[] }[];
  /** The values are in the shape of the version current at this event. */
  readonly restated: readonly Restatement[];
}

/** `deletion.executed` (the tombstone). */
export interface ExecutionRecord extends DeletionLogBase {
  readonly kind: "execution";
  readonly reason: string;
  readonly positions: readonly BlockAddress[];
}

/**
 * `item.refreshed` re-giving candidates (`entries_deleted`, `entries_restored`, or a candidate
 * whose block a deletion cleared): each re-given candidate replaces the one at the same index.
 */
export interface CandidateRefresh {
  readonly kind: "refresh";
  readonly event: Seq;
  readonly op: OpNumber;
  readonly item: string;
  readonly cause: string;
  readonly dropped: readonly number[];
  readonly restored: readonly number[];
  readonly candidates: readonly {
    readonly k: number;
    readonly event: Seq;
    readonly items: readonly { readonly target: Target; readonly k: number }[];
  }[];
}

export type DeletionLogRecord =
  | DeletionRecord
  | CancellationRecord
  | ExecutionRecord
  | ResettlementRecord
  | CandidateRefresh;

// ---------------------------------------------------------------------------------------------
// What a judgement says beyond the record (receipts, pending items).

/** The state of a field on a stretch before a write. */
export type Shown =
  | {
      readonly kind: "value";
      readonly value: FieldValue;
      readonly by: ItemRef;
      readonly op: OpNumber;
    }
  /** The entity has a value there but the field has no contribution. */
  | { readonly kind: "none" }
  /** The entity has no value there (state tables). */
  | { readonly kind: "no_value"; readonly by?: ItemRef; readonly op?: OpNumber };

/**
 * A stretch a write overwrites (09 §5.7 `ack/<j>`, §5.8 `impact` `overwritten_segment`): the
 * value there before the write, who gave it, and the contributions its value and ends came from.
 */
export interface Overwritten {
  readonly field: FieldId;
  readonly valid: IntervalSet;
  readonly was: Shown;
  readonly deps: readonly ItemRef[];
}

/**
 * A stretch an `acknowledge` confirmed overwriting, as the log keeps it (09 §5.7 `ack/<j>`): the
 * value and the operation that wrote it, or no value (the entity had none there, or the field no
 * contribution: not told apart), with the contributions its ends (and value) came from.
 */
export type AckStretch = {
  readonly field: FieldId;
  readonly valid: IntervalSet;
  readonly deps: readonly ItemRef[];
} & (
  | { readonly value: FieldValue; readonly op: OpNumber; readonly noValue?: never }
  | { readonly noValue: true; readonly value?: never; readonly op?: never }
);

/** A conflict of one op on one unit (09-references-conflict-sync «Conflict criteria»). */
export interface Conflict {
  readonly unit: Unit;
  /** The operations after the seen version it conflicts with. */
  readonly with: readonly OpNumber[];
  /** This op's candidate items on the unit. */
  readonly items: readonly ItemRef[];
  /** What the candidate's entry rests on (09 §5.8 `candidates/<k>`): given with the outcome. */
  readonly deps?: readonly ItemRef[];
}

/** A corroboration a write in effect covers with another value (`overwrote_corroborated`). */
export interface CoveredCorroboration {
  readonly field: FieldId;
  readonly valid: IntervalSet;
  readonly corroboration: ItemRef;
}

export interface Judgement {
  readonly record: OpRecord;
  readonly conflicts: readonly Conflict[];
  /**
   * High impact ①: per field, change points of the seen version still there before the write and
   * gone after it (05-time «High-impact writes»). Non-empty with the write awaiting, or acknowledged.
   */
  readonly erased: readonly { readonly field: FieldId; readonly at: readonly BizPoint[] }[];
  /** The stretches the write overwrites, listed when it is high impact. */
  readonly overwritten: readonly Overwritten[];
  /**
   * An awaiting undo or revoke by a connection under `user_confirms` (decision record
   * undo-of-another-writer-by-policy.md §3): its item's impact lists what it would remove, whatever
   * the cause. Set by the write path.
   */
  readonly removes?: true;
  /** It awaits because it would remove what another principal wrote (`other_writer`, §2). */
  readonly otherWriter?: true;
  /** The write was high impact and took effect by `acknowledge` (09 §5.7 `ack/<j>`). */
  readonly acknowledged: boolean;
  readonly warnings: readonly CoveredCorroboration[];
  /** The write counts as the first creation of the row or entity (03-deletion «First-creation mark»). */
  readonly created: boolean;
  /**
   * High impact ④ of an `undo` (05-time «High-impact writes»): the later operations it takes back (an
   * entry marked `later` with a non-empty range), and the later field items in effect a
   * write-back revoke hides.
   */
  readonly takesBack: readonly OpNumber[];
  readonly hides: readonly ItemRef[];
}

// ---------------------------------------------------------------------------------------------
// The row or entity after the operations.

export interface FieldStretch {
  readonly valid: IntervalSet;
  /** `null` with no `by`: the row or entity exists there but the field has no value. */
  readonly value: FieldValue;
  readonly by?: ItemRef;
  /**
   * With `view`'s `noValueGivers`: the stretch is left without a value by this no_value write-back
   * (09 §5.7), its giver though it gives no value (`value` null, no `by`).
   */
  readonly noValueBy?: ItemRef;
}

export interface RowView {
  readonly kind: TableKind;
  /** Event and timeless tables: the row exists. State tables: some point has a value. */
  readonly exists: boolean;
  /** State tables: where the entity has no value. */
  readonly gaps: IntervalSet;
  readonly fields: Readonly<Partial<Record<FieldId, readonly FieldStretch[]>>>;
  /** The write that counts as the first creation. */
  readonly created: Seq | undefined;
}
