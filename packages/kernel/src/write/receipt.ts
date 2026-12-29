// The write receipt (docs/zh-CN/spec/04-contract-types.md §5.1 `WriteResult`), built from the
// operation's events in the log. A fresh write and an idempotent replay build it the same way, so
// the replay gives what the write gave (04-write-and-read «What is returned on a resend»).
//
// Given here: the status, `sv`, `seq`, each op's target, intent, `ver` (the row's version as of the
// operation), created entity, per-field result codes with the value written and, for a candidate
// or awaiting part, its pending item with the item's details (a candidate's `effective`,
// `current_ver`, `by`, `previous` and, when taking it would be high impact, `impact`; an awaiting
// part's `impact`), `undo.of` with what was skipped and what later writes were taken back, and the
// pending items the write opened, joined, refreshed or superseded, each once; an entity created
// by key gets `existing_keys` from the pipeline (not in the log: a replay lists it in `omitted`).
// Not given yet: `before`, `overwritten`, `resolved`; derived
// changes, affected reads and premises. They come with the read path and derived refresh.

import type {
  CompiledBaseTable,
  CompiledSchema,
  DateStr,
  EntityId,
  EVENT_DECISIONS,
  EVENT_ITEM_TYPES,
  FieldValue,
  Instant,
  Intent,
  ItemCreatedReason,
  ItemId,
  OpNumber,
  PremiseReason,
  RowId,
  Seq,
  SourceId,
  SupersededReason,
  TableId,
} from "@fluxvita/saveslot-contract-core";
import { canonicalize } from "@fluxvita/saveslot-contract-core";
import type { ReadId } from "../audit/index.ts";
import { cellOf } from "../delta/sources.ts";
import type { DerivedWrite } from "../derive/index.ts";
import { EVERYTHING, type RowState, stateFromRecord } from "../judge/index.ts";
import { type ActorAsOf, actorsAsOf, type PreparedEvent } from "../log/index.ts";
import {
  type Blocks,
  candidateImpactBlocks,
  droppedFieldsOf,
  type ItemEntries,
  impactOut,
  itemEntries,
  itemVer,
  latestGiver,
  type Naming,
  opOfCell,
  piecesOver,
  type RowCell,
  rowCellsAt,
  rowOf,
} from "../pending/index.ts";
import { decodeColumns, qualifiedTable, type WriteWarning } from "../request/index.ts";
import { selectOf } from "../store/layout.ts";
import type { ReadTx } from "../store/ports.ts";
import { restoreHistory } from "../store/restore-point.ts";
import { canonical, type IntervalSet, minus, type ValueOut, valueOut } from "../time/index.ts";
import { type AffectedReads, impactTriggered } from "./affected-reads.ts";
import { type PremiseAffected, premiseAffected } from "./premise-affected.ts";

/**
 * A field value as a receipt gives it: an object value (a quantity) with its keys in the order the
 * log keeps them (JCS), whether it was read from an event's block or from a version cell's columns,
 * so that one receipt does not write the same value two ways.
 */
function valueIn(v: FieldValue): ValueOut {
  if (v === null || typeof v !== "object" || "instant" in v) return valueOut(v);
  return valueOut(JSON.parse(canonicalize(v as never)) as FieldValue);
}

import { slotVersions, versionAt } from "../apply/shapes.ts";
import { READABLE_CONTENT } from "../store/readable-content.ts";
import { eachRowsCells, rowVer } from "../store/version-ops.ts";
import { WriteError } from "./errors.ts";
import { type EntityKeyText, keyFields, keyOf } from "./keys.ts";
import { namedAsWritten } from "./named-as-written.ts";
import { tableShape } from "./plan.ts";
import { actorsOf, eventsAt, rowEvents } from "./reads.ts";
import { erasedFor, NOTHING_TAKEN, type Taken, takenOf, takenWrites } from "./receipt-taken.ts";
import type { StoredEvent } from "./record.ts";
import { readRowRecords } from "./row-as-given.ts";
import { recordsInShape } from "./switched.ts";

export type FieldResultCode = "applied" | "candidate" | "awaiting" | "corroborated" | "noop";

/** A key a part must have, which a deletion took (04-contract «A replay after a deletion»). */
type TakenKey = "valid" | "item" | "effective" | "current_ver" | "previous" | "impact";

/** A field's result as the receipt assembles it, every key optional; `fieldResult` checks it. */
interface PartDraft {
  readonly result: FieldResultCode;
  /** Applied: the carried `ver` was not the row's version, and nothing conflicted (merged). */
  readonly merged?: true;
  readonly after?: ValueOut;
  readonly no_value?: true;
  readonly uncovered?: true;
  /** Candidate or awaiting: the pending item. */
  readonly item?: ItemId;
  /** Candidate: the value in effect, the row's version, who gave it, the merge base's state. */
  readonly effective?: ValueOut;
  readonly current_ver?: string;
  readonly by?: { readonly seq: number; readonly actor: Actor };
  readonly previous?: {
    readonly seq: number;
    readonly exists: boolean;
    readonly values?: Readonly<Record<string, ValueOut>>;
    readonly spans?: readonly (Interval & {
      readonly values: Readonly<Record<string, ValueOut>> | null;
    })[];
  };
  /** Awaiting, or a candidate taking which would be high impact: what carrying it out would change. */
  readonly impact?: Impact;
  /** State tables: the interval of this part. */
  readonly valid?: Interval;
}

type Previous = NonNullable<PartDraft["previous"]>;

/** 04-contract-types §5.1 `FieldResult`: by its result, with what each result must give. */
export type FieldResult =
  | {
      readonly result: "applied";
      /** The carried `ver` was not the row's version, but no one changed this part since: merged. */
      readonly merged?: true;
      readonly after?: ValueOut;
      readonly no_value?: true;
      readonly uncovered?: true;
      readonly valid?: Interval;
    }
  | { readonly result: "corroborated"; readonly valid?: Interval }
  | { readonly result: "noop" }
  | {
      readonly result: "candidate";
      readonly after?: ValueOut;
      readonly item: ItemId;
      readonly effective: ValueOut;
      readonly current_ver: string;
      /** None when no stretch of the candidate's part was given its state by an operation. */
      readonly by?: { readonly seq: number; readonly actor: Actor };
      readonly previous: Previous;
      readonly impact?: Impact;
      readonly valid?: Interval;
    }
  | {
      readonly result: "awaiting";
      readonly after?: ValueOut;
      readonly item: ItemId;
      readonly impact: Impact;
      readonly valid?: Interval;
    };

/** A part of a state table's field: its interval, but for a noop part, which has none. */
export type StatePart =
  | Extract<FieldResult, { result: "noop" }>
  | (Exclude<FieldResult, { result: "noop" }> & { readonly valid: Interval });

/** `T`, by member of a union, with its keys `K` optional. */
type MayLack<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K> & Partial<Pick<T, K & keyof T>>
  : never;

/**
 * 04-contract-types §5.1 `ReplayedFieldResult`: a replayed receipt can lack the keys whose content a
 * deletion took, with `deleted_content` in `omitted` (`fieldResult` lets no other through).
 */
export type ReplayedFieldResult = MayLack<FieldResult, TakenKey>;

/** What each result must give (04-contract-types §5.1). */
const MUST: ReadonlyMap<string, readonly (keyof PartDraft)[]> = new Map([
  ["candidate", ["item", "effective", "current_ver", "previous"]],
  ["awaiting", ["item", "impact"]],
]);

/**
 * A part as the contract has it. A candidate or awaiting part without what it must give, or a
 * state table's part (other than noop) without its interval, is the log and the receipt
 * disagreeing: an internal error, not a receipt with a hole in it. But for the keys of `taken`: a
 * deletion took their content since, and the caller says so in `omitted`.
 */
function fieldResult(
  d: PartDraft,
  isState: boolean,
  taken: ReadonlySet<TakenKey> = new Set(),
): FieldResult {
  const must = [...(MUST.get(d.result) ?? [])];
  if (isState && d.result !== "noop") must.push("valid");
  const missing = must.filter((k) => d[k] === undefined && !taken.has(k as TakenKey));
  if (missing.length > 0) {
    throw new WriteError(
      "internal",
      `a ${d.result} part without ${missing.join(", ")} in a write's receipt`,
      {
        reason: "inconsistent",
      },
    );
  }
  return d as FieldResult;
}

/** 04-contract-types §5.1 `ResolvedInterval`: how a state table's field interval was given and came out. */
export interface ResolvedInterval extends Interval {
  readonly from_as: "given" | "now" | "corrected_span";
  readonly to_as: "given" | "next_change" | "open" | "corrected_span";
  /**
   * The stretch starting at the end, which the write left: with to_as `next_change` and an end, or
   * `given` when something is recorded from the end on (a value or no value).
   */
  readonly next_change?: { readonly at: string; readonly value: ValueOut };
  /** The stretches without a value the write filled. */
  readonly filled?: readonly Interval[];
}

/** A business time interval as the contract gives it (04-contract-types `Interval`). */
export interface Interval {
  readonly valid_from: string | null;
  readonly valid_to: string | null;
  /** Date granularity, with an end: the interval's last day. */
  readonly valid_to_inclusive?: DateStr;
}

/**
 * 04-contract-types §1.6 `Actor`, as of the receipt's own operation: a later rename or revocation
 * does not change a receipt, first or replayed.
 */
export type Actor = ActorAsOf;

/** 04-contract-types `AwaitingImpact`. */
export interface Impact {
  readonly overwritten?: readonly {
    readonly field: string;
    readonly valid?: Interval;
    readonly value: ValueOut;
    readonly seq: number;
    readonly actor: Actor;
  }[];
  readonly filled_gaps?: readonly {
    readonly field?: string;
    readonly valid?: Interval;
    readonly revoked_by?: number;
  }[];
  readonly reverted?: readonly {
    readonly seq: number;
    readonly actor: Actor;
    readonly fields: readonly string[];
  }[];
}

/** One premise in a receipt (04-contract-types §5.1). */
export interface OpPremise {
  readonly target: { readonly table: string; readonly row?: RowId; readonly entity?: EntityId };
  readonly fields?: readonly string[];
  readonly ver: string;
  readonly state: "current" | "changed";
  readonly reason?: PremiseReason;
  readonly since?: Seq;
}

export interface OpReceipt {
  readonly target: {
    readonly table: string;
    readonly row?: RowId;
    readonly entity?: EntityId;
    /** An op by `entity_key`: the entity's key, by field name (04-contract-types `TargetRef`). */
    readonly entity_key?: Readonly<Record<string, ValueOut>>;
    /** A write by external key: the row's key, by field name (04-contract-types `TargetRef`). */
    readonly external_key?: Readonly<Record<string, ValueOut>>;
  };
  readonly intent: Intent;
  readonly ver?: string;
  /** A write by external key: what it came to (04-contract §5.4). */
  readonly outcome?: "created" | "updated" | "unchanged" | "pending" | "skipped";
  /** `skipped`: on a revoked row (`revoked_by`), or a temporary name whose op was skipped (`ref_op`). */
  readonly skip_reason?: "revoked" | "ref_skipped";
  readonly revoked_by?: OpNumber;
  readonly ref_op?: number;
  readonly created_entity?: true;
  /**
   * An entity created by `entity_key`: the table's keys before it, at most 10 (04-contract §5.1),
   * caller data. Worked out at the write from the state then, not in the log: the pipeline adds them
   * and a replay leaves them out.
   */
  readonly existing_keys?: readonly EntityKeyText[];
  /**
   * An entity created by `entity_key`: the table's keys written like the new one (`keymatch@1`),
   * at most 5, those first in `existing_keys`; absent when none. Worked out at the write, as
   * `existing_keys`; a replay leaves them out. `revoked`: at the write the entity has a value at
   * no point (a revoke of the whole, or revokes over every stretch it had a value).
   */
  readonly similar_keys?: readonly {
    readonly key: EntityKeyText;
    readonly match: "fold" | "affix" | "edit";
    readonly revoked?: true;
  }[];
  /**
   * Not given for a write by key that is `unchanged` or `skipped` (it entered no event:
   * 04-contract-types §5.1). Typed as given all the same: only such an op's result lacks it, and it
   * is assembled apart (`unrecordedOp`, write/pipeline.ts).
   */
  readonly fields: Readonly<Record<string, FieldResult | readonly StatePart[]>>;
  /**
   * The op's premises, one for each it declared (empty for a clearing), as the head records them:
   * the state is the one when written (04-contract-types §5.1 `OpResult.premises`).
   */
  readonly premises?: readonly OpPremise[];
  /** How many of the row's other fields the op's premises cover (or a clearing clears). */
  readonly premise_covered?: number;
  /** State tables: the interval each field resolved to (04-contract-types §5.1 `ResolvedInterval`). */
  readonly resolved?: Readonly<Record<string, ResolvedInterval>>;
  readonly undo?: {
    readonly of: OpNumber;
    readonly skipped_superseded: readonly {
      readonly field: string;
      readonly by: OpNumber;
      readonly actor: Actor;
    }[];
    readonly reverted_later?: readonly {
      readonly seq: OpNumber;
      readonly actor: Actor;
      readonly fields: readonly string[];
    }[];
    /** The fields the undone write gave that a schema switch dropped since: not written back. */
    readonly dropped_fields?: readonly string[];
  };
}

/** 04-contract-types §5.1 `ReplayedOpResult`. */
export interface ReplayedOpReceipt extends Omit<OpReceipt, "fields"> {
  readonly fields: Readonly<Record<string, ReplayedFieldResult | readonly ReplayedFieldResult[]>>;
}

export interface PendingRef {
  readonly id: ItemId;
  readonly type: (typeof EVENT_ITEM_TYPES)[number];
  readonly reason: ItemCreatedReason;
  /** Opened by this write, its contents given whole: its version (counts as read). */
  readonly item_ver?: string;
  readonly merged?: true;
  /** An open item whose contents this write changed: refreshed, still open. */
  readonly refreshed?: true;
  /** Replays only: the item's state now, and its decision when resolved. */
  readonly state?: "open" | "resolved" | "superseded";
  readonly decision?: (typeof EVENT_DECISIONS)[number];
}

/** 04-contract-types `DerivedChange`: one field of one derived row this write changed. */
export interface DerivedChange {
  /** Qualified: `slot.table`. */
  readonly table: string;
  readonly key: Readonly<Record<string, ValueOut>>;
  readonly field: string;
  readonly before: ValueOut;
  readonly after: ValueOut;
}

/** At most this many derived changes in a receipt (04-contract §5.4). */
export const DERIVED_SHOWN = 20;

/**
 * The first receipt's derived changes, from the derived writes in memory: the derived table by
 * its qualified name, the group key and the field by name. Changes of values only: a derived row
 * appearing or emptied whose fields besides the key are null on both sides gives no entry and is
 * not counted in `derived_total`, though it is a derived write (a replay counts those instead).
 */
export function withDerived(
  receipt: FirstWriteReceipt,
  writes: readonly DerivedWrite[],
  compiled: CompiledSchema,
  slotName: string,
): FirstWriteReceipt {
  const all = derivedChangesOf(writes, compiled, slotName);
  return { ...receipt, derived: all.slice(0, DERIVED_SHOWN), derived_total: all.length };
}

/**
 * The derived changes of `writes` (04-contract-types `DerivedChange`), all of them: a write's and
 * a deletion's receipt give the first `DERIVED_SHOWN` and count them all.
 */
export function derivedChangesOf(
  writes: readonly DerivedWrite[],
  compiled: CompiledSchema,
  slotName: string,
): DerivedChange[] {
  const all: DerivedChange[] = [];
  for (const w of writes) {
    const t = compiled.tables.find((x) => x.id === w.target.table);
    if (t === undefined || t.kind !== "derived") continue;
    const nameOf = (id: string) => t.fields.find((f) => f.id === id)?.name ?? id;
    const keyIds = t.rule.scope.kind === "tenant" ? [] : t.rule.scope.key;
    const key: Record<string, ValueOut> = Object.create(null);
    keyIds.forEach((id, i) => {
      key[nameOf(id)] = valueIn(w.groupKey[i] ?? null);
    });
    for (const c of w.changes) {
      // The group key's fields are the row's key, given in `key`: not a change of their own.
      if (keyIds.includes(c.field)) continue;
      all.push({
        table: qualifiedTable(slotName, t),
        key,
        field: nameOf(c.field),
        before: valueIn(c.before),
        after: valueIn(c.after),
      });
    }
  }
  return all;
}

/**
 * An op's premises as its head records them (09 §5.7), in the receipt's terms: the target by its
 * table's name, the fields by name, the version as text, the state when written; and how many
 * fields the declarations cover beyond the op's own (`premise_covers`; a clearing's, cleared). An
 * op without premise blocks has neither.
 */
function premisesOf(
  head: Readonly<Record<string, unknown>>,
  i: number,
  tableOf: (id: string) => CompiledBaseTable,
  slotName: string,
): { premises?: OpPremise[]; premise_covered?: number } {
  const decl = (j: number) => head[`ops/${i}/premises/${j}`] as Record<string, unknown> | undefined;
  const cleared = head[`ops/${i}/premises_cleared`] === true;
  if (decl(0) === undefined && !cleared) return {};
  const premises: OpPremise[] = [];
  for (let j = 0; decl(j) !== undefined; j++) {
    const p = decl(j) as {
      table: string;
      row?: RowId;
      entity?: EntityId;
      fields?: string[];
      ver: { op: number; restore_count: number };
      state: "current" | "changed";
      reason?: PremiseReason;
      since?: Seq;
    };
    const t = tableOf(p.table);
    const name = (f: string) => t.fields.find((x) => x.id === f)?.name ?? f;
    premises.push({
      target: {
        table: qualifiedTable(slotName, t),
        ...(p.row !== undefined ? { row: p.row } : {}),
        ...(p.entity !== undefined ? { entity: p.entity } : {}),
      },
      ...(p.fields !== undefined ? { fields: p.fields.map(name) } : {}),
      ver: `v${p.ver.op}.${p.ver.restore_count}`,
      state: p.state,
      ...(p.reason !== undefined ? { reason: p.reason } : {}),
      ...(p.since !== undefined ? { since: p.since } : {}),
    });
  }
  const covers = (head[`ops/${i}/premise_covers`] ?? []) as readonly { field?: string }[];
  const covered = new Set(covers.flatMap((c) => (c.field !== undefined ? [c.field] : []))).size;
  return { premises, premise_covered: covered };
}

/** Where a fallback `ver` / `sv` came from (04-contract-types §7 `FallbackOrigin`). */
export type FallbackOrigin = { readonly read: ReadId } | { readonly from_write: number };

/** A warning of the receipt: normalization's, or a `ver` / `sv` taken by fallback (04-contract §2). */
export type ReceiptWarning =
  | WriteWarning
  | ({ readonly code: "ver_fallback"; readonly op: number; readonly ver: string } & FallbackOrigin)
  | ({ readonly code: "sv_fallback"; readonly sv: number } & FallbackOrigin)
  /** The entry's time was earlier than the log's end, which was recorded instead. */
  | { readonly code: "clock_behind_log"; readonly behind_seconds: number }
  /** A pending deletion affects a row written to or named as a premise: it can no longer be cancelled. */
  | {
      readonly code: "pending_deletion_on_target";
      readonly op: number;
      readonly item: ItemId;
      readonly expires_at: Instant;
    }
  /** Request-level evidence segments no op cites: stored as sources, the source of no value. */
  | { readonly code: "evidence_unreferenced"; readonly evidence: readonly number[] }
  /** Writes by external key skipped (`outcome: skipped`), by op index (04-contract-types §7). */
  | { readonly code: "external_key_skipped"; readonly ops: readonly number[] }
  /**
   * Evidence not stored (§7): no op entered an event (the request's segments, `evidence`, and every
   * op's own); or ops that left nothing had segments of their own (`op_evidence`, by op).
   */
  | {
      readonly code: "evidence_not_stored";
      readonly evidence: readonly number[];
      readonly op_evidence?: readonly {
        readonly op: number;
        readonly evidence: readonly number[];
      }[];
    }
  /** An op seeing several segments gave these fields no mapping: each rests on all of them. */
  | {
      readonly code: "multi_segment_unmapped";
      readonly op: number;
      readonly fields: readonly string[];
    }
  /** A premise without `ver` took the fallback (04-contract §2); `premise` is its index. */
  | ({
      readonly code: "premise_ver_fallback";
      readonly op: number;
      readonly premise: number;
      readonly ver: string;
    } & FallbackOrigin)
  /** A premise already changed when declared: the row is marked from the start. */
  | {
      readonly code: "premise_already_changed";
      readonly op: number;
      readonly premise: number;
      readonly since: number;
    }
  /** A value in effect covered another's corroboration of a different value (05-time). */
  | {
      readonly code: "overwrote_corroborated";
      readonly op: number;
      readonly field: string;
      readonly valid: Interval;
      readonly sources: readonly SourceId[];
    };

interface ReceiptBase {
  readonly status: "saved" | "pending";
  readonly sv: number;
  /**
   * Not given when no op entered an event (every one a write by key, unchanged or skipped: no
   * operation, 04-contract-types §5.1). Typed as given all the same: only such a request's receipt
   * lacks it, and it is assembled apart (`nothingReceipt`, write/pipeline.ts).
   */
  readonly seq: OpNumber;
  /** The derived values this write changed, at most 20 (first receipt only; a replay gives none). */
  readonly derived: readonly DerivedChange[];
  /**
   * First receipt: the number of derived field changes. Replay: the number of the operation's
   * derived writes (the log keeps no values before or after).
   */
  readonly derived_total: number;
  readonly pending: readonly PendingRef[];
  readonly superseded: readonly {
    readonly item: ItemId;
    readonly type: (typeof EVENT_ITEM_TYPES)[number];
    readonly reason: SupersededReason;
  }[];
  /** The earlier reads this write reached (04-contract §5.1); first receipt only. */
  readonly affected_reads?: AffectedReads;
  /** The dependent rows this write marked and took marks off (04-contract §5.1). */
  readonly premise_affected?: PremiseAffected;
  /**
   * The writes by external key, by outcome; none without one. A replay leaves out `unchanged` and
   * `skipped` (`omitted` has `unrecorded_ops`).
   */
  readonly external_key_summary?: {
    readonly created: number;
    readonly updated: number;
    readonly unchanged?: number;
    readonly pending: number;
    readonly skipped?: number;
  };
  /** A replay's parts the log cannot give back (04-contract §14 «What a replay returns»). */
  readonly omitted?: readonly (
    | "affected_reads"
    | "existing_keys"
    | "derived_values"
    | "unrecorded_ops"
    | "deleted_content"
  )[];
  readonly warnings?: readonly ReceiptWarning[];
}

/** 04-contract-types §5.1 `FirstWriteResult`. */
export interface FirstWriteReceipt extends ReceiptBase {
  readonly replayed?: never;
  /** One for each op of the request. */
  readonly ops: readonly OpReceipt[];
}

/** 04-contract-types §5.1 `ReplayedWriteResult`. */
export interface ReplayedWriteReceipt extends ReceiptBase {
  readonly replayed: true;
  /**
   * One for each op of the request; only the index of a write by key that entered no event
   * (`omitted` has `unrecorded_ops`).
   */
  readonly ops: readonly (ReplayedOpReceipt | { readonly op_index: number })[];
  /**
   * The original write, listed by a pending deletion (03-deletion «Resending during the grace period»): nothing
   * written again, nothing of it given back.
   */
  readonly original_deleted?: { readonly deletion: ItemId };
}

/** 04-contract-types §5.1 `WriteResult`. */
export type WriteReceipt = FirstWriteReceipt | ReplayedWriteReceipt;

type Span = { readonly from: string | null; readonly to: string | null };
const spanIn = (v: { from?: string; to?: string } | undefined): Span => ({
  from: v?.from ?? null,
  to: v?.to ?? null,
});
const overlaps = (a: Span, b: Span) =>
  (a.to === null || b.from === null || b.from < a.to) &&
  (b.to === null || a.from === null || a.from < b.to);

/** The day before a date (`YYYY-MM-DD`). */
const dayBefore = (d: string): DateStr =>
  new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10) as DateStr;

// How receipts and errors name a table (`slot.table`): shared with the request's checks.
export { qualifiedTable };

/** A span as the contract's interval: `valid_to_inclusive` on date tables with an end. */
export function intervalOut(v: Span, byDate: boolean): Interval {
  return {
    valid_from: v.from,
    valid_to: v.to,
    ...(byDate && v.to !== null ? { valid_to_inclusive: dayBefore(v.to) } : {}),
  };
}

/** The item version as callers see it (04-contract `item_ver`); the pending details write the same. */
/** The actors of operations (./reads.ts). */
export { actorsOf, itemVer };

/**
 * The events of operation `op`, with their blocks: the blocks by the events' sequence numbers
 * (./reads.ts `BLOCKS_OF_EVENTS_SQL`), not by a join on `op`, which scans the whole of `log_content`.
 */
export const operationEvents = (tx: ReadTx, op: OpNumber): Promise<StoredEvent[]> =>
  eventsAt(tx, "op = $1", [op]);

/**
 * Events just appended, as {@link operationEvents} reads them back from the log in the same
 * transaction: their type, number and operation, and every block, by path in byte order. Nothing
 * a transaction appends is deleted or held by a deletion before it ends, so every block is there.
 */
export function appendedEvents(events: readonly PreparedEvent[]): StoredEvent[] {
  return events.map((e) => {
    const blocks: Record<string, unknown> = Object.create(null);
    for (const b of [...e.blocks].sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0)))
      blocks[b.path] = JSON.parse(b.body);
    return {
      header: { type: e.type, seq: e.seq, op: e.op as number as OpNumber },
      blocks,
    } as StoredEvent;
  });
}

/**
 * Who gave what a candidate met (04-contract-types `FieldResult.by`), as the item's details say it
 * (../pending/cells.ts), from the cells as this request left them: stretch by stretch over
 * the candidate's part, the latest giver; with the value it gave the target field (none: the
 * stretch is a revoke's hole or without a value, or the target is the row's existence). Undefined
 * when no stretch of the part had a giver (never written there).
 */
function givenBy(
  table: CompiledBaseTable,
  cells: readonly RowCell[],
  unit: readonly string[],
  part: Span | undefined,
  target: string,
): { readonly op: OpNumber; readonly value: FieldValue; readonly taken: boolean } | undefined {
  const pieces = part !== undefined ? piecesOver(table, cells, [part], unit) : [rowOf(cells, unit)];
  const giver = latestGiver(pieces);
  if (giver === undefined) return undefined;
  const op = opOfCell(giver) as OpNumber;
  const piece = pieces.find((p) => p.giver === giver);
  const cell =
    piece === undefined || piece.revoked || piece.noValue || target === "existence"
      ? undefined
      : cellOf(piece.cells, target);
  // Of a value a deletion took since (`rowCellsAt`, `withheld`): not given (`taken`).
  const taken = piece?.cells.some((c) => c.withheld === true) === true;
  if (cell === undefined || cell.src_event === null || cell.src_field === null) {
    return { op, value: null, taken };
  }
  const f = table.fields.find((x) => x.id === target);
  const value =
    f === undefined
      ? null
      : decodeColumns(
          f,
          selectOf(f).map((_, i) => cell[`c_${f.id}_${i}`]),
        );
  return { op, value, taken };
}

/** `ops/<i>/valid` (09 §5.7): how the caller gave the interval. */
interface RawValid {
  readonly from: { readonly mode: ResolvedInterval["from_as"] };
  readonly to: { readonly mode: ResolvedInterval["to_as"] };
}

/**
 * A state-table op's `resolved` (04-contract §4 «next_change is resolved per field»), from the log: how the
 * interval was given (the head's raw `valid`), what each field's items came to (their spans, as a
 * whole), the stretch at the end (a default end, or a given one with something recorded after it;
 * the row right after the operation), and the stretches
 * without a value the write filled: where the entity had none right before this op under an
 * applied part, however it came to have none (before its first stretch, after an explicit end, a
 * revoke's hole; 05-time «Intervals without a value»). "Right before this op" is the row rebuilt from its events
 * before this op's `write.base`: the earlier ops of the same request count as applied, which the
 * version table cannot tell (it keeps the row as the whole operation left it). An entity this op
 * created had none to fill: no `filled`. None for a field without items
 * (a no-op: the log keeps only its name); none at all without the raw interval (an undo, whose
 * interval comes from its write-backs; or the block deleted). "*" (existence) has no
 * `next_change`: a value of existence is not defined.
 *
 * On a replay, what a deletion took since is left out, and `took` told (04-contract «A replay
 * after a deletion»): a field an interval of which cannot be read; the stretch at the end when its value or
 * its lack of one came from a write taken (`writes`) or the version table is erased there; the
 * stretches filled when the row before the op cannot be rebuilt as it was.
 */
async function resolvedOf(
  tx: ReadTx,
  o: {
    readonly table: CompiledBaseTable;
    readonly rowId: string;
    readonly op: OpNumber;
    /** This op's `write.base`: the row right before it is rebuilt from the events before it. */
    readonly baseSeq: number;
    /** Where the entity had a value right before it, where known (`readReceipt`). */
    readonly valuedBefore: IntervalSet | undefined;
    readonly valid: RawValid | undefined;
    readonly blocks: Blocks;
    readonly name: (f: string) => string;
    readonly byDate: boolean;
    /** This op created the entity (its `write.base` target): nothing was there to fill. */
    readonly created: boolean;
    /** The paths of the op's `write.base` that cannot be read. */
    readonly unread: ReadonlySet<string>;
    /** The writes on the row a deletion took content of since (`takenWrites`). */
    readonly writes: ReadonlySet<number>;
    /** The version table is erased at the operation. */
    readonly erased: boolean;
    readonly took: () => void;
  },
): Promise<Record<string, ResolvedInterval> | undefined> {
  if (o.valid === undefined) return undefined;
  const cut = new Set(
    [...o.unread].flatMap(
      (p) => /^(?:span|fields)\/(f\d+|existence)\/|^(existence)\//.exec(p)?.slice(1) ?? [],
    ),
  );
  const byTarget = new Map<string, { span: Span; applied: boolean }[]>();
  for (const [p, b] of Object.entries(o.blocks)) {
    const m = /^span\/(f\d+|existence)\/(\d+)$/.exec(p);
    if (m === null) continue;
    const target = m[1] as string;
    const sp = b as {
      valid?: { from: string; to?: string };
      seen_valid?: { from: string; to?: string };
    };
    const at = sp.valid ?? sp.seen_valid;
    if (at === undefined || cut.has(target)) continue;
    const item = o.blocks[
      target === "existence" ? `existence/${m[2]}` : `fields/${target}/${m[2]}`
    ] as { status?: string } | undefined;
    const xs = byTarget.get(target) ?? [];
    xs.push({ span: spanIn(at), applied: item?.status === "applied" });
    byTarget.set(target, xs);
  }
  if (cut.size > 0) o.took();
  if (byTarget.size === 0) return undefined;
  const after = await rowCellsAt(tx, o.table, o.rowId, o.op, { withheld: o.writes.size > 0 });
  // Not worked out from what a deletion left: a stretch it emptied would read as filled.
  const before = [...o.writes].some((e) => e < o.baseSeq);
  const applies = [...byTarget].some(([t, xs]) => t !== "existence" && xs.some((x) => x.applied));
  if (before && applies && !o.created) o.took();
  const valuedBefore =
    o.created || before || !applies
      ? []
      : (o.valuedBefore ?? valuedIn(await stateBeforeSeq(tx, o.table, o.rowId, o.baseSeq)));
  const out: Record<string, ResolvedInterval> = {};
  for (const [target, xs] of byTarget) {
    const from = xs.some((x) => x.span.from === null)
      ? null
      : (xs.map((x) => x.span.from as string).sort()[0] ?? null);
    const to = xs.some((x) => x.span.to === null)
      ? null
      : (xs
          .map((x) => x.span.to as string)
          .sort()
          .at(-1) ?? null);
    const r: ResolvedInterval = {
      ...intervalOut({ from, to }, o.byDate),
      from_as: o.valid.from.mode,
      to_as: o.valid.to.mode,
    };
    let next: ResolvedInterval["next_change"];
    // The stretch starting at the end, which the write left: at a default end there always is
    // one; at an end the caller gave, only when something is recorded from there on (a value, or
    // a revoke's hole), as the row stood right after this operation.
    const atEnd = target !== "existence" && to !== null;
    if (atEnd && o.erased) o.took();
    const recordedAfter =
      to !== null &&
      !o.erased &&
      (o.valid.to.mode === "next_change" ||
        (o.valid.to.mode === "given" &&
          after.some(
            (c) =>
              (c.field_id === target || c.field_id === "existence") && (c.vt === null || c.vt > to),
          )));
    if (target !== "existence" && recordedAfter && to !== null) {
      const piece = piecesOver(o.table, after, [{ from: to, to: null }], [target])[0];
      const by = piece?.cells.filter((c) => c.field_id === target || c.field_id === "existence");
      if (
        by?.some(
          (c) =>
            c.withheld === true ||
            (c.field_id === "existence" && o.writes.has(Number(c.src_event))),
        )
      ) {
        o.took();
      } else {
        const cell =
          piece === undefined || piece.revoked || piece.noValue
            ? undefined
            : cellOf(piece.cells, target);
        const f = o.table.fields.find((x) => x.id === target);
        const value =
          cell === undefined || f === undefined
            ? null
            : decodeColumns(
                f,
                selectOf(f).map((_, i) => cell[`c_${f.id}_${i}`]),
              );
        next = { at: to, value: valueIn(value) };
      }
    }
    const applied = xs.filter((x) => x.applied).map((x) => x.span);
    const filled: Span[] =
      target === "existence" || applied.length === 0 || o.created || before
        ? []
        : minus(canonical(applied as readonly Span[] as IntervalSet), valuedBefore).map((h) => ({
            from: h.from,
            to: h.to,
          }));
    out[target === "existence" ? "*" : o.name(target)] = {
      ...r,
      ...(next !== undefined ? { next_change: next } : {}),
      ...(filled.length > 0 ? { filled: filled.map((x) => intervalOut(x, o.byDate)) } : {}),
    };
  }
  return out;
}

/** Where a state entity has a value (05-time «Intervals without a value»). */
export const valuedIn = (state: RowState): IntervalSet =>
  canonical(state.pieces().filter((p) => state.hasValue(p, EVERYTHING)));

/**
 * A state entity right before the event `seq`, to tell where it has a value (`valuedIn`): the row
 * rebuilt from its events before it, as a write rebuilds it to judge (`loadRow`). Only where each
 * piece has a value is used, which converting the records between versions does not change, so
 * the version they are read in (the table's here, a replay's included) does not matter.
 */
async function stateBeforeSeq(
  tx: ReadTx,
  table: CompiledBaseTable,
  entity: string,
  seq: number,
): Promise<RowState> {
  const events = (await rowEvents(tx, table.id, entity)).filter((e) => e.header.seq < seq);
  const granularity = table.time.type === "state" ? table.time.granularity : "date";
  const shape = tableShape(table);
  const ctx = {
    table: table.id,
    target: { entity: entity as EntityId },
    shape,
    granularity,
    restores: await restoreHistory(tx),
  } as const;
  // As the write judged the entity (./row-as-given.ts): on the state pending deletions leave, or
  // as the log last gave it.
  const { records } = await readRowRecords(tx, ctx, entity, events, seq);
  // In the current version's shape, with the constants of the switches before `seq` (as `loadRow`).
  const shaped = (await recordsInShape(tx, table.id, entity, records)).filter((r) => r.event < seq);
  return stateFromRecord(shape, shaped);
}

/** The row's version (01-objects «Version mark») as of operation `op`. */
async function versAsOf(
  tx: ReadTx,
  table: CompiledBaseTable,
  rows: readonly string[],
  op: OpNumber,
  restoreCount: number,
): Promise<Map<string, string | undefined>> {
  const physical = table.physical.table;
  const verOf = (v: number) => `v${v}.${restoreCount}`;
  // A row with a cell `op` opened, of any intent but `schema_switch`, has `op` as its version as
  // of `op`: that cell gives `op` (`versionOpsApart`, `opened`), and nothing up to `op` gives a
  // later one. Found by the version table's (row_id, rec_from) index, without the deletions'
  // conditions the general statement below evaluates for every cell of every row.
  const opened = await tx.query<{ id: string }>(
    `SELECT DISTINCT row_id AS id FROM "${physical}__ver"
     WHERE row_id = ANY($1) AND rec_from = $2 AND intent <> 'schema_switch'`,
    [rows, op] as never,
  );
  const out = new Map<string, string | undefined>(opened.rows.map((x) => [x.id, verOf(op)]));
  const rest = rows.filter((row) => !out.has(row));
  if (rest.length === 0) return out;
  // Each other row's version as of `op`, as one row's would be read (its cells that give a version
  // up to `op`, and its deletions): one statement for all of them.
  const r = await tx.query<{ id: string; v: unknown }>(
    `SELECT u.id, ${rowVer("v", physical, "u.id", "$2")} AS v
     FROM ${eachRowsCells("$1", `"${physical}__ver"`, physical, "$2")} GROUP BY u.id`,
    [rest, op] as never,
  );
  for (const x of r.rows)
    out.set(x.id, x.v === null || x.v === undefined ? undefined : verOf(Number(x.v)));
  return out;
}

/** The operation numbers of events, and the actors of operations. */
async function opsOf(tx: ReadTx, seqs: readonly number[]): Promise<Map<number, number>> {
  if (seqs.length === 0) return new Map();
  const r = await tx.query<{ seq: unknown; op: unknown }>(
    "SELECT seq, op FROM log_events WHERE seq = ANY($1)",
    [seqs] as never,
  );
  return new Map(r.rows.map((x) => [Number(x.seq), Number(x.op)]));
}

/** What `readReceipt` reads the receipt with. */
export interface ReadReceipt {
  readonly compiled: CompiledSchema;
  readonly slotName: string;
  readonly restoreCount: number;
  readonly replayed: boolean;
  /** Whether the caller can see a table (`premise_affected.rows`); none: every table. */
  readonly visible?: (id: TableId) => boolean;
  /**
   * A first receipt: the writes by key that entered no event (`unchanged`, `skipped`), as the
   * pipeline judged them, by op index. Not in the log: a replay gives their index only.
   */
  readonly unrecorded?: ReadonlyMap<number, OpReceipt>;
  /**
   * A first receipt: where a state table's entity had a value right before each op, by op index,
   * as the pipeline judged the op on it. What the receipt tells of the entity after the op is
   * read from the tables, which hold the write by then; a replay rebuilds the entity from the log.
   */
  readonly valuedBefore?: ReadonlyMap<number, IntervalSet>;
  /**
   * A first receipt: the operation's events as this transaction appended them, all of them
   * (`appendedEvents`), so that they are not read back. A replay reads them from the log.
   */
  readonly appended?: readonly StoredEvent[];
}

/**
 * The receipt of operation `op` (a write's head event), from the log. Undefined when the head
 * event's content is no longer there (deleted with the write's evidence).
 */
export async function readReceipt(
  tx: ReadTx,
  op: OpNumber,
  o: ReadReceipt & { readonly replayed: false },
): Promise<FirstWriteReceipt | undefined>;
export async function readReceipt(
  tx: ReadTx,
  op: OpNumber,
  o: ReadReceipt,
): Promise<WriteReceipt | undefined>;
export async function readReceipt(
  tx: ReadTx,
  op: OpNumber,
  o: ReadReceipt,
): Promise<WriteReceipt | undefined> {
  const events = o.appended ?? (await operationEvents(tx, op));
  const bases = events.filter((e) => e.header.type === "write.base");
  const derivedWritten = events.filter((e) => e.header.type === "write.derived").length;
  // A write request, or a decision on a pending item and the write it triggers (09 §5.8
  // `item.resolved`): the op's target is then its `write.base`'s, in the head's place.
  const resolved = events[0]?.header.type === "item.resolved";
  const head = (resolved ? {} : events.find((e) => e.header.type === "write.head")?.blocks) as
    | Blocks
    | undefined;
  const firstBase = bases[0]?.blocks["target"] as { sv: number } | undefined;
  const request = (
    resolved
      ? firstBase !== undefined
        ? { sv: firstBase.sv, op_count: bases.length }
        : undefined
      : head?.["request"]
  ) as { sv: number; op_count: number } | undefined;
  if (head === undefined || request === undefined) return undefined;
  // A replay is the receipt as it was (04-contract §14 «What a replay returns»): read in the definition in
  // effect at its operation, named by its request's version, as the first one was, though a switch
  // since rebuilt a table (05-time «The return contract»).
  const compiled = o.replayed
    ? await asAtOperation(tx, o.compiled.slot, op, request.sv)
    : o.compiled;
  const tableOf = (id: string) =>
    compiled.tables.find((t) => t.id === id && t.kind === "base") as CompiledBaseTable;
  const itemEvents = events.filter(
    (e) => e.header.type === "item.created" || e.header.type === "item.merged",
  );
  const settled = events.filter(
    (e) => e.header.type === "item.refreshed" || e.header.type === "item.superseded",
  );
  const itemIds = [
    ...new Set(itemEvents.map((e) => (e.blocks["target"] as { item: string }).item)),
  ];
  // An item a later op of the request closed (`nothing_to_revert`): what went to it waits for nobody.
  const closedHere = new Set(
    settled
      .filter((e) => e.header.type === "item.superseded")
      .map((e) => (e.blocks["target"] as { item: string }).item),
  );
  // What deletions took since of what the receipt gives: left out, and told in `omitted`.
  const taken: Taken = o.replayed
    ? await takenOf(
        tx,
        op,
        events.map((e) => e.header.seq as number),
        itemIds,
      )
    : NOTHING_TAKEN;
  let contentLeftOut = false;
  let partLeftOut = false;
  let outcomeLeftOut = false;
  const took = () => {
    contentLeftOut = true;
  };
  // The items' entries as of this operation, read as the pending details read them.
  const entries = await itemEntries(tx, itemIds, op);
  // Every principal the receipt names, as of this operation (04-contract-types §1.6): the same
  // whether the write answers now or a replay rebuilds its receipt later.
  const who = new Map<string, Actor>();
  const named = async (principals: Iterable<string>) => {
    const missing = [...new Set(principals)].filter((p) => !who.has(p));
    for (const [p, a] of await actorsAsOf(tx, missing, op)) who.set(p, a);
  };
  const actorOut = (p: string): Actor => who.get(p) ?? { kind: "user", id: p, name: p };
  await named([...entries.values()].flatMap((x) => [...x.actorOfOp.values()]));
  // The writers of what may be a candidate's `by` (read below, from the row as judged).
  const actors = new Map<number, string>();
  // Which pending item each candidate or awaiting part went to.
  const itemOf = new Map<string, ItemId>();
  for (const e of itemEvents) {
    const t = e.blocks["target"] as { item: ItemId; type?: string; origin_event: number };
    for (const [p, c] of Object.entries(e.blocks)) {
      if (!p.startsWith("candidates/")) continue;
      const cand = c as {
        event: number;
        items: { field?: string; k?: number; existence?: number }[];
      };
      for (const y of cand.items) {
        itemOf.set(`${cand.event}/${y.field ?? "existence"}/${y.k ?? y.existence ?? 0}`, t.item);
      }
    }
    if (t.type === "awaiting_confirmation") itemOf.set(`${t.origin_event}/awaiting`, t.item);
  }

  const candidatesTaken = itemEvents.some((e) =>
    [...taken.of(e.header.seq)].some((p) => p.startsWith("candidates/")),
  );

  const later = bases.flatMap((b) => {
    const rv = b.blocks["revert"] as { items: { event: number; later?: true }[] } | undefined;
    return (rv?.items ?? []).filter((x) => x.later).map((x) => x.event);
  });
  const opOfEvent = await opsOf(tx, later);

  let pendingStatus = false;
  let keysLeftOut = false;
  let unrecordedLeftOut = false;
  let byExternalKey = false;
  const ops: (OpReceipt | { readonly op_index: number })[] = [];
  // The targets' versions as of this operation, read a table at a time.
  const verOf = new Map<string, string | undefined>();
  const targetsOf = new Map<string, { table: CompiledBaseTable; rows: Set<string> }>();
  for (let i = 0; i < request.op_count; i++) {
    const t = (resolved ? bases[i]?.blocks["target"] : head[`ops/${i}/target`]) as
      | { table: string; row?: string; entity?: string }
      | undefined;
    if (t === undefined) continue;
    const table = tableOf(t.table);
    const g = targetsOf.get(t.table) ?? { table, rows: new Set<string>() };
    g.rows.add((t.row ?? t.entity) as string);
    targetsOf.set(t.table, g);
  }
  const erased = new Set<string>();
  const verLost = new Set<string>();
  const writesOf = new Map<string, ReadonlySet<number>>();
  for (const [id, g] of targetsOf) {
    for (const [row, v] of await versAsOf(tx, g.table, [...g.rows], op, o.restoreCount))
      verOf.set(`${id}/${row}`, v);
    if (!o.replayed) continue;
    for (const [row, e] of await erasedFor(tx, g.table, [...g.rows], op)) {
      if (e.at) erased.add(row);
      const v = verOf.get(`${id}/${row}`);
      if (!e.at && (v === undefined || !e.moved.has(Number(/^v(\d+)\./.exec(v)?.[1])))) continue;
      verLost.add(`${id}/${row}`);
      // The cells that gave the version then are gone, and another would answer. What the log still
      // tells: a row this operation gave a value, or revoked, has it as its version. Not an undo's
      // write-back to no value, nor its taking back a revoke: on a row with nothing left these take
      // effect and open no cell. Outside a stretch erased, the cells this operation opened are
      // there, so a version moved is not its own.
      const applied =
        e.at &&
        bases.some((b) => {
          const t = b.blocks["target"] as { row?: string; entity?: string; intent?: Intent };
          return (
            (t.row ?? t.entity) === row &&
            Object.entries(b.blocks).some(([p, x]) => {
              const { status, ...given } = x as { status?: string };
              return (
                status === "applied" &&
                ((/^fields\/f\d+\/\d+$/.test(p) && "value" in given) ||
                  (/^existence\/\d+$/.test(p) && t.intent === "revoke"))
              );
            })
          );
        });
      verOf.set(`${id}/${row}`, applied ? `v${op}.${o.restoreCount}` : undefined);
      if (!applied) took();
    }
    for (const row of g.rows) writesOf.set(row, await takenWrites(tx, g.table, row, op));
  }
  for (let i = 0; i < request.op_count; i++) {
    // No target: a write by key that entered no event (09 §4.2): the pipeline's, or its index.
    if (!resolved && head[`ops/${i}/target`] === undefined) {
      byExternalKey = true;
      const u = o.unrecorded?.get(i);
      if (u !== undefined) ops.push(u);
      else {
        ops.push(unrecordedEntry(i));
        unrecordedLeftOut = true;
      }
      continue;
    }
    const t = (resolved ? bases[i]?.blocks["target"] : head[`ops/${i}/target`]) as {
      table: string;
      row?: string;
      entity?: string;
      intent: Intent;
      ver?: { op: number; basis: string; current?: true };
      by_entity_key?: true;
      by_external_key?: true;
      created?: true;
    };
    if (t.by_entity_key && t.created) keysLeftOut = true;
    if (t.by_external_key) byExternalKey = true;
    const table = tableOf(t.table);
    const isState = table.time.type === "state";
    const byDate = table.time.type === "state" && table.time.granularity === "date";
    const iv = (v: Span) => intervalOut(v, byDate);
    const name = (f: string) => table.fields.find((x) => x.id === f)?.name ?? f;
    const rowId = (t.row ?? t.entity) as string;
    const base = resolved
      ? bases[i]
      : bases.find((b) => (b.blocks["target"] as { op_index: number }).op_index === i);
    let leftHere = false;
    // By field name, built as entries: a name like `__proto__` stays a key of its own.
    const fields = new Map<string, FieldResult | StatePart[]>();
    const rowVer = verOf.get(`${t.table}/${rowId}`);
    // The op carried (or was given) a version that was not the row's current one when it was
    // written: what of it applied met no conflict, and is merged (04-contract §5.4 «Judgement and the receipt»,
    // 「applied」). "Current" is what the write recorded (09 §5.2 `ver.current`), judged once
    // there; only an explicit or fallback version is ever marked. Not for a revert, whose later
    // writes are judged otherwise, nor a decision's write (no ver).
    const stale =
      !resolved &&
      (t.ver?.basis === "explicit" || t.ver?.basis === "fallback") &&
      t.ver.current !== true &&
      head[`ops/${i}/revert`] === undefined;
    const writes = writesOf.get(rowId) ?? new Set<number>();
    // The row's cells as this request left them, for who gave what a candidate met (as the item's
    // details read them, ../pending/cells.ts; the same moment as `effective`, `current_ver` and the
    // item's contents, 01-objects «No expiry»): read once, and only when the op has a candidate.
    const before =
      base !== undefined &&
      Object.values(base.blocks).some((b) => (b as { status?: string })?.status === "candidate")
        ? await rowCellsAt(tx, table, rowId, op, { withheld: writes.size > 0 })
        : undefined;

    /** How the receipt writes field names, intervals and actors (as the pending details do). */
    const naming: Naming<Actor> = {
      table: (id) => {
        const t = compiled.tables.find((x) => x.id === id);
        return t === undefined ? undefined : qualifiedTable(o.slotName, t as CompiledBaseTable);
      },
      fieldOf: (tid, fid) =>
        (compiled.tables.find((x) => x.id === tid) as CompiledBaseTable | undefined)?.fields.find(
          (f) => f.id === fid,
        )?.name ?? fid,
      field: name,
      interval: (v) => iv(v) as unknown as Record<string, unknown>,
      actor: actorOut,
      value: valueIn,
      isState,
    };
    /** What carrying out an item would change, from (some of) its impact entries. */
    const impactOf = (x: ItemEntries, blocks: readonly Blocks[]): Impact =>
      impactOut(x, naming, blocks) as unknown as Impact;

    /** A candidate's or awaiting part's details, from its item's latest entries (09 §5.8). */
    const itemDetails = async (
      item: string,
      status: string,
      target: string,
      event: number,
      part: Span,
      without: Set<TakenKey>,
    ): Promise<Partial<PartDraft>> => {
      const x = entries.get(item);
      if (x === undefined) return {};
      const lacks = (group: string) => taken.entries(item, group);
      const on = (b: Blocks) =>
        !isState || b["valid"] === undefined || overlaps(spanIn(b["valid"] as never), part);
      if (lacks("impact")) without.add("impact");
      if (status !== "candidate") return lacks("impact") ? {} : { impact: impactOf(x, x.impact) };
      // On the unit "existence" the entries say where the row has a value; on fields, the values.
      const onExistence =
        x.current.some((b) => b["field"] === "existence") ||
        x.previous.some((b) => b["field"] === "existence");
      const prev = x.previous.filter((b) => on(b));
      // Who gave what the candidate met, and its value (not the entries' deps, which also hold what
      // cut a stretch's ends, the candidate itself among them).
      const given =
        before === undefined
          ? undefined
          : givenBy(table, before, x.unit, isState ? part : undefined, target);
      const top = given?.op;
      if (top !== undefined && !actors.has(top)) {
        for (const [n, a] of await actorsOf(tx, [top])) actors.set(n, a);
        await named(actors.values());
      }
      const exists = (bs: readonly Blocks[]) =>
        onExistence
          ? bs.some((b) => b["field"] === "existence" && b["revoked"] !== true)
          : isState
            ? bs.some((b) => b["value"] !== null && b["value"] !== undefined)
            : true;
      const impact = lacks("impact") ? {} : impactOf(x, candidateImpactBlocks(x, event));
      const gone = erased.has(rowId) || given?.taken === true;
      if (gone) without.add("effective");
      // Who gave it is told by the same cells: gone with them once they are erased.
      if (erased.has(rowId)) took();
      if (rowVer === undefined && verLost.has(`${t.table}/${rowId}`)) without.add("current_ver");
      const cutPrevious = lacks("previous") || lacks("current");
      if (cutPrevious) without.add("previous");
      return {
        // The target field's value on the `by` stretch (none when it has no value, `by` is a
        // revoke, or the target is existence); the whole picture is the item's ConflictDetail.
        ...(gone ? {} : { effective: valueIn(given?.value ?? null) }),
        ...(rowVer !== undefined ? { current_ver: rowVer } : {}),
        ...(top !== undefined ? { by: { seq: top, actor: actorOut(actors.get(top) ?? "") } } : {}),
        ...(x.mergeBase !== undefined && !cutPrevious
          ? {
              previous:
                isState && !onExistence
                  ? {
                      seq: x.mergeBase,
                      exists: exists(prev),
                      spans: prev
                        .filter((b) => b["field"] === target)
                        .map((b) => ({
                          ...iv(spanIn(b["valid"] as never)),
                          values:
                            b["value"] === null
                              ? null
                              : Object.fromEntries([
                                  [name(target), valueIn(b["value"] as FieldValue)],
                                ]),
                        })),
                    }
                  : onExistence
                    ? { seq: x.mergeBase, exists: exists(prev) }
                    : {
                        seq: x.mergeBase,
                        exists: true,
                        values: Object.fromEntries(
                          prev.map((b) => [
                            name(b["field"] as string),
                            valueIn(b["value"] as FieldValue),
                          ]),
                        ),
                      },
            }
          : {}),
        ...(Object.keys(impact).length > 0 ? { impact } : {}),
      };
    };
    /**
     * What is still told of a contribution whose own block a deletion took: that it awaits, by the
     * item it went to; and of a write-back, an undo's or a `take_previous`'s, that it took effect
     * otherwise (an undo's parts either await or are applied, and a decision's take effect). Of any
     * other, nothing.
     */
    const takenBlock = (path: string): { status?: FieldResultCode; scope?: "whole" } => {
      if (base !== undefined && itemOf.has(`${base.header.seq}/awaiting`))
        return { status: "awaiting" };
      const writesBack = resolved
        ? (events[0]?.blocks["target"] as { decision?: string } | undefined)?.decision ===
          "take_previous"
        : head[`ops/${i}/revert`] !== undefined;
      return path.startsWith("fields/") && writesBack ? { status: "applied" } : {};
    };
    const add = (key: string, d: PartDraft, without?: ReadonlySet<TakenKey>) => {
      const r = fieldResult(d, isState, without);
      if (without !== undefined && without.size > 0) took();
      if ((r.result === "candidate" || r.result === "awaiting") && !closedHere.has(r.item))
        pendingStatus = true;
      if (!isState) {
        fields.set(key, r);
        return;
      }
      const prev = fields.get(key);
      fields.set(key, [...(Array.isArray(prev) ? (prev as StatePart[]) : []), r as StatePart]);
    };
    if (base !== undefined) {
      const b = base.blocks;
      const event = base.header.seq;
      const unread = taken.of(event);
      const paths = [...new Set([...Object.keys(b), ...unread])].sort();
      for (const p of paths) {
        const m = /^fields\/(f\d+)\/(\d+)$/.exec(p);
        const ex = /^existence\/(\d+)$/.exec(p);
        if (m === null && ex === null) continue;
        const block = (b[p] ?? takenBlock(p)) as {
          status?: FieldResultCode;
          value?: FieldValue;
          no_value?: true;
          uncovered?: true;
          /** An existence item: `whole` has no span (09 §5.7). */
          scope?: "whole" | "interval";
        };
        const target = m !== null ? (m[1] as string) : "existence";
        const k = Number(m !== null ? m[2] : (ex as RegExpExecArray)[1]);
        const span = b[`span/${target}/${k}`] as
          | { valid?: { from: string; to?: string }; seen_valid?: { from: string; to?: string } }
          | undefined;
        const at = span?.valid ?? span?.seen_valid;
        // Its result is in the content taken, and nothing else tells it: the part is left out.
        if (block.status === undefined) {
          took();
          partLeftOut = true;
          leftHere = true;
          continue;
        }
        const without = new Set<TakenKey>();
        if (unread.has(p)) took();
        if (unread.has(`span/${target}/${k}`)) without.add("valid");
        const item =
          block.status === "candidate"
            ? itemOf.get(`${event}/${target}/${k}`)
            : block.status === "awaiting"
              ? itemOf.get(`${event}/awaiting`)
              : undefined;
        const part: Span = isState ? spanIn(at) : { from: null, to: null };
        const details =
          item === undefined
            ? {}
            : await itemDetails(item, block.status, target, event, part, without);
        // The item is found by its candidate's entry; its contents go with it.
        if (item === undefined && block.status === "candidate" && candidatesTaken)
          for (const x of ["item", "effective", "current_ver", "previous"] as const) without.add(x);
        add(
          m !== null ? name(target) : "*",
          {
            result: block.status,
            ...(block.status === "applied" && stale ? { merged: true as const } : {}),
            ...("value" in block ? { after: valueIn(block.value as FieldValue) } : {}),
            ...(block.no_value ? { no_value: true as const } : {}),
            ...(block.uncovered ? { uncovered: true as const } : {}),
            ...(item !== undefined ? { item } : {}),
            ...details,
            // State tables: each part's interval. A revoke of the whole entity has no span: its part
            // is the whole time (04-contract-types §1.3 `Interval`, both ends null); any other part
            // without one is left without, and refused as such above.
            ...(isState && (at !== undefined || block.scope === "whole")
              ? { valid: iv(spanIn(at)) }
              : {}),
          },
          without,
        );
      }
    }
    // A state table gives each field as an array of parts (04-contract-types §5.1 `fields`).
    for (const f of (head[`ops/${i}/noop`] ?? []) as string[]) {
      fields.set(name(f), isState ? [{ result: "noop" }] : { result: "noop" });
    }
    const revert = head[`ops/${i}/revert`] as { undo_op: number } | undefined;
    let undo: OpReceipt["undo"];
    if (revert !== undefined) {
      const rv = (base?.blocks["revert"] ?? { items: [] }) as {
        items: { event: number; field?: string; later?: true }[];
        skipped?: { field?: string; by_op: number }[];
      };
      const byOp = new Map<number, Set<string>>();
      for (const x of rv.items.filter((y) => y.later)) {
        const n = opOfEvent.get(x.event) ?? x.event;
        const s = byOp.get(n) ?? new Set<string>();
        s.add(x.field !== undefined ? name(x.field) : "*");
        byOp.set(n, s);
      }
      const skipped = rv.skipped ?? [];
      const undoActors = await actorsOf(tx, [...skipped.map((s) => s.by_op), ...byOp.keys()]);
      await named(undoActors.values());
      const actorOfOp = (n: number) => actorOut(undoActors.get(n) ?? "");
      const dropped = await droppedFieldsOf(tx, {
        slot: compiled.slot,
        table: table.id,
        row: rowId,
        sv: versionAt(await slotVersions(tx, compiled.slot), op as unknown as Seq),
        from: revert.undo_op,
        to: revert.undo_op,
      });
      undo = {
        of: revert.undo_op,
        skipped_superseded: skipped.map((s) => ({
          field: s.field !== undefined ? name(s.field) : "*",
          by: s.by_op,
          actor: actorOfOp(s.by_op),
        })),
        ...(byOp.size > 0
          ? {
              reverted_later: [...byOp].map(([seq, fs]) => ({
                seq,
                actor: actorOfOp(seq),
                fields: [...fs].sort(),
              })),
            }
          : {}),
        ...(dropped.length > 0 ? { dropped_fields: dropped } : {}),
      };
    }
    const resolvedFields =
      isState && base !== undefined && revert === undefined
        ? await resolvedOf(tx, {
            table,
            rowId,
            op,
            baseSeq: base.header.seq,
            valuedBefore: o.valuedBefore?.get(i),
            valid: head[`ops/${i}/valid`] as RawValid | undefined,
            blocks: base.blocks,
            name,
            byDate,
            created: (base.blocks["target"] as { created?: true }).created === true,
            unread: taken.of(base.header.seq),
            writes,
            erased: erased.has(rowId),
            took,
          })
        : undefined;
    // The head's data blocks the op's result reads: how the interval was given, the temporary name.
    const headUnread = taken.of(events[0]?.header.seq ?? 0);
    if (headUnread.has(`ops/${i}/valid`) || headUnread.has(`ops/${i}/refs`)) took();
    const created = (base?.blocks["target"] as { created?: true } | undefined)?.created === true;
    const ver = rowVer;
    // The key of an entity located or created by key, from the event that created it.
    const readable = t.by_entity_key ? await keyOf(tx, table, rowId as EntityId) : undefined;
    // The key of another write's content is taken with it (09 §5.7: the write that created it).
    const whole = readable !== undefined && keyFields(table).every((f) => readable[f.id] != null);
    if (o.replayed && t.by_entity_key && !whole) took();
    const key = o.replayed && !whole ? undefined : readable;
    // A write by external key: what it came to (04-contract §5.4):
    // created, or updated when some field took effect (applied or corroborated), else pending.
    // Any row holding an external key gives it (04-contract §1 «Row»: with its ID, its key), as it
    // was at this operation: a replay's receipt is the first one again (04-contract §14).
    // Read from the row as the entity's key is: not given when a deletion since took what it stood on.
    const keyTaken = !isState && table.external_key !== undefined && writes.size > 0;
    if (keyTaken) took();
    const externalKey = isState || keyTaken ? undefined : await externalKeyOf(tx, table, rowId, op);
    const results = [...fields.values()].flatMap(
      (x) => (Array.isArray(x) ? x : [x]) as FieldResult[],
    );
    const effective = results.some((y) => y.result === "applied" || y.result === "corroborated");
    // Not told by the parts left when one was left out, unless one of them settles it.
    const unsettled = leftHere && !created && !effective;
    if (unsettled && t.by_external_key) outcomeLeftOut = true;
    const outcome =
      !t.by_external_key || unsettled
        ? undefined
        : created
          ? ("created" as const)
          : effective
            ? ("updated" as const)
            : ("pending" as const);
    ops.push({
      target: {
        table: qualifiedTable(o.slotName, table),
        ...(isState ? { entity: rowId as EntityId } : { row: rowId as RowId }),
        ...(key !== undefined
          ? {
              entity_key: Object.fromEntries(
                keyFields(table).map((f) => [f.name, valueIn(key[f.id] ?? null)]),
              ),
            }
          : {}),
        ...(externalKey !== undefined ? { external_key: externalKey } : {}),
      },
      // Its temporary name, as the head recorded it (09 §5.2 `ops/<i>/refs`).
      ...(typeof (head[`ops/${i}/refs`] as { as?: unknown } | undefined)?.as === "string"
        ? { as: (head[`ops/${i}/refs`] as { as: string }).as }
        : {}),
      intent: t.intent,
      ...(ver !== undefined ? { ver } : {}),
      ...(outcome !== undefined ? { outcome } : {}),
      ...(created && isState ? { created_entity: true as const } : {}),
      fields: Object.fromEntries(fields),
      ...premisesOf(head, i, (id) => tableOf(id), o.slotName),
      ...(resolvedFields !== undefined ? { resolved: resolvedFields } : {}),
      ...(undo !== undefined ? { undo } : {}),
    });
  }

  // The pending items: each once, opened (with its version), joined, refreshed, or superseded.
  const touched = [
    ...new Set(
      [...itemEvents, ...settled].map((e) => (e.blocks["target"] as { item: string }).item),
    ),
  ];
  const info = new Map<
    string,
    {
      state: NonNullable<PendingRef["state"]>;
      decision: NonNullable<PendingRef["decision"]> | null;
      type: PendingRef["type"];
      reason: PendingRef["reason"] | null;
    }
  >();
  if (touched.length > 0) {
    const r = await tx.query<{
      id: ItemId;
      state: NonNullable<PendingRef["state"]>;
      decision: NonNullable<PendingRef["decision"]> | null;
      type: PendingRef["type"];
      reason: PendingRef["reason"] | null;
    }>(
      `SELECT p.id, p.state, p.decision, p.type,
         (SELECT c.body::jsonb ->> 'reason' FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
          WHERE e.type = 'item.created' AND c.body IS NOT NULL AND (c.body::jsonb ->> 'item') = p.id LIMIT 1) AS reason
       FROM pending_items p WHERE p.id = ANY($1)`,
      [touched] as never,
    );
    for (const x of r.rows) info.set(x.id, x);
  }
  // A part left out may be the one that waited: an item this write opened or joined tells (a flagged
  // one is no part of the write).
  if (partLeftOut && itemIds.some((id) => info.get(id)?.type !== "flagged" && !closedHere.has(id)))
    pendingStatus = true;
  const pending: PendingRef[] = [];
  const superseded: WriteReceipt["superseded"][number][] = [];
  for (const id of touched as ItemId[]) {
    const x = info.get(id);
    if (x === undefined || x.reason === null) {
      throw new WriteError("internal", `item ${id} of a write's receipt is not in the store`, {
        reason: "inconsistent",
      });
    }
    const mine = [...itemEvents, ...settled].filter(
      (e) => (e.blocks["target"] as { item: string }).item === id,
    );
    const kinds = new Set(mine.map((e) => e.header.type));
    const gone = mine.find((e) => e.header.type === "item.superseded");
    if (gone !== undefined) {
      superseded.push({
        item: id,
        type: x.type,
        reason: (gone.blocks["target"] as { reason?: SupersededReason }).reason ?? "overwritten",
      });
      continue;
    }
    pending.push({
      id,
      type: x.type,
      reason: x.reason,
      ...(kinds.has("item.created") && !o.replayed
        ? { item_ver: itemVer(id, op, o.restoreCount) }
        : {}),
      // Opened by this write, its contents are given whole as of the request's end: not a join.
      ...(kinds.has("item.merged") && !kinds.has("item.created") ? { merged: true as const } : {}),
      ...(kinds.has("item.refreshed") ? { refreshed: true as const } : {}),
      ...(o.replayed
        ? { state: x.state, ...(x.decision !== null ? { decision: x.decision } : {}) }
        : {}),
    });
  }

  // A write that triggered the impact query (./affected-reads.ts): its first receipt had
  // `affected_reads`, which the log cannot give again (04-contract §14).
  const impactLeftOut =
    o.replayed &&
    (await impactTriggered(tx, op, (id) => tableOf(id) as CompiledBaseTable | undefined));
  return {
    status: pendingStatus ? "pending" : "saved",
    sv: request.sv,
    seq: op,
    ops,
    derived: [],
    // A replay counts the derived writes; a first receipt's are filled in by the caller.
    derived_total: derivedWritten,
    pending,
    superseded,
    ...(await (async () => {
      const affected = await premiseAffected(tx, op, {
        tableOf: (id) => tableOf(id) as CompiledBaseTable | undefined,
        slotName: o.slotName,
        ...(o.visible !== undefined ? { visible: o.visible } : {}),
      });
      return affected !== undefined ? { premise_affected: affected } : {};
    })()),
    ...(byExternalKey && !outcomeLeftOut
      ? { external_key_summary: keySummary(ops, unrecordedLeftOut) }
      : {}),
    ...(o.replayed ? { replayed: true as const } : {}),
    ...(o.replayed &&
    (impactLeftOut || keysLeftOut || derivedWritten > 0 || unrecordedLeftOut || contentLeftOut)
      ? {
          omitted: [
            ...(impactLeftOut ? ["affected_reads" as const] : []),
            ...(keysLeftOut ? ["existing_keys" as const] : []),
            ...(derivedWritten > 0 ? ["derived_values" as const] : []),
            ...(contentLeftOut ? ["deleted_content" as const] : []),
            ...(unrecordedLeftOut ? ["unrecorded_ops" as const] : []),
          ],
        }
      : {}),
    // What a first receipt must give, `fieldResult` checked: nothing is taken of one.
  } as WriteReceipt;
}

/**
 * The receipt of a repeated request whose original write a pending deletion lists (03-data-model/
 * 03-deletion «Resending during the grace period»; 04-contract §14 «What a replay returns»): the operation number and the schema
 * version it was written with (its head's `request`, metadata), `replayed`, and the deletion;
 * nothing of the write's content, its rows or its items (`omitted`: `deleted_content`).
 */
export async function deletedReceipt(
  tx: ReadTx,
  op: OpNumber,
  deletion: string,
): Promise<WriteReceipt> {
  const r = await tx.query<{ body: string | null }>(
    `SELECT body FROM ${READABLE_CONTENT} c WHERE c.seq = $1 AND c.path = 'request'`,
    [op],
  );
  const body = r.rows[0]?.body;
  if (body === undefined || body === null) {
    throw new WriteError("internal", `the head of operation ${op} has no readable request`);
  }
  return {
    status: "saved",
    sv: (JSON.parse(body) as { sv: number }).sv,
    seq: op,
    ops: [],
    derived: [],
    derived_total: 0,
    pending: [],
    superseded: [],
    replayed: true,
    omitted: ["deleted_content"],
    original_deleted: { deletion: deletion as ItemId },
  };
}

/**
 * The writes by external key by outcome (04-contract-types `external_key_summary`). Without the
 * ops that entered no event (a replay), `unchanged` and `skipped` are not given.
 */
export function keySummary(
  ops: readonly (OpReceipt | { readonly op_index: number })[],
  leftOut: boolean,
): NonNullable<WriteReceipt["external_key_summary"]> {
  const n = (k: NonNullable<OpReceipt["outcome"]>) =>
    ops.filter((x) => "outcome" in x && x.outcome === k).length;
  return {
    created: n("created"),
    updated: n("updated"),
    ...(leftOut ? {} : { unchanged: n("unchanged") }),
    pending: n("pending"),
    ...(leftOut ? {} : { skipped: n("skipped") }),
  };
}

/** A replay's entry for a write by key that entered no event: its index only. */
const unrecordedEntry = (i: number): { readonly op_index: number } => ({ op_index: i });

/**
 * The external key a row holds, by field name: its entry in the key index (§5.12), or, with
 * `asOf` before the transfer, the entry it yielded. With `asOf`,
 * only if the row had it by that operation (its first key field's first cell with a value opened
 * no later; a row's key fields have empty cells from its creation): a key
 * added since is not the row's then.
 */
export async function externalKeyOf(
  tx: ReadTx,
  table: CompiledBaseTable,
  row: string,
  asOf?: number,
): Promise<Record<string, ValueOut> | undefined> {
  const ids = table.time.type !== "state" ? table.external_key : undefined;
  if (ids === undefined) return undefined;
  if (asOf !== undefined) {
    const since = await tx.query<{ v: unknown }>(
      `SELECT min(rec_from) AS v FROM "${table.physical.table}__ver"
       WHERE row_id = $1 AND field_id = $2 AND "f_${ids[0]}" IS NOT NULL`,
      [row, ids[0]],
    );
    const first = since.rows[0]?.v;
    if (first === null || first === undefined || Number(first) > asOf) return undefined;
  }
  // The entry the row holds, or the one it yielded (04-write-and-read «How the holder is decided»), in one read.
  const r = await tx.query<{ key_values: string; holder_row: string }>(
    "SELECT key_values, holder_row FROM external_keys WHERE table_id = $1 AND (holder_row = $2 OR yielded_row = $2)",
    [table.id, row],
  );
  let held: { key_values: string } | undefined = r.rows.find((e) => e.holder_row === row);
  // A row that yielded its key held it before the operation that gave it to the row holding it
  // now: that row's first key cell opened there. A receipt of the yielding row's earlier operation,
  // replayed, names the key as the first one did (04-contract §14); from that operation on it holds
  // none.
  const e = held === undefined && asOf !== undefined ? r.rows[0] : undefined;
  if (e !== undefined) {
    const moved = await tx.query<{ v: unknown }>(
      `SELECT min(rec_from) AS v FROM "${table.physical.table}__ver"
       WHERE row_id = $1 AND field_id = $2 AND "f_${ids[0]}" IS NOT NULL`,
      [e.holder_row, ids[0]],
    );
    const at = moved.rows[0]?.v;
    if (at !== null && at !== undefined && asOf !== undefined && asOf < Number(at)) held = e;
  }
  if (held === undefined) return undefined;
  const values = JSON.parse(held.key_values) as FieldValue[];
  return Object.fromEntries(
    ids.map((f, k) => [
      table.fields.find((x) => x.id === f)?.name ?? f,
      valueIn(values[k] ?? null),
    ]),
  );
}

/**
 * The definition a write's first receipt was read in: the one in effect at operation `op`, named by
 * version `sv` (./named-as-written.ts). A slot with a write has a version in effect at it, and the
 * request's version is one of the slot's; a miss is the store at odds with itself, not a reason to
 * read the replay in another definition.
 */
async function asAtOperation(
  tx: ReadTx,
  slot: string,
  op: OpNumber,
  sv: number,
): Promise<CompiledSchema> {
  const versions = await slotVersions(tx, slot);
  // The last version switched to at or before the operation (`versionAt`, without its throw).
  const atOp = versions.filter((v) => v.switchedSeq <= op).at(-1)?.compiled;
  const then = versions.find((v) => v.sv === sv)?.compiled;
  if (atOp === undefined || then === undefined)
    throw new WriteError(
      "internal",
      `operation ${op}: no version of its slot in effect then, or no version ${sv}`,
    );
  return namedAsWritten(atOp, then);
}
