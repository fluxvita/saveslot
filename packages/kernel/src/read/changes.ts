// `history` with `mode: "changes"` (docs/zh-CN/spec/04-contract.md §10 `history`; 04-contract-types.md
// §4.5 `ChangesResult`; 03-data-model/05-time.md «The recorded-time side»): what changed in a table, or in one
// row or entity, between two record points: after `since` (exclusive) up to `until` (inclusive).
//
// A change is read from the version table, as `as_of` reads it: for each operation in the window
// that opened or closed a cell of a row, the row as it stood after the operation against as it stood
// before it, field by field. What is reported is the values that differ, never the physical cells:
// a write that splits a state table's segment cuts the cells into pieces, and the pieces that keep
// their values are no change. A state table's field is given by stretch of business time (the
// stretches where before and after differ, those that run together as one); the event and timeless
// tables' by field. The row's existence is `*`, given when a revoke or its taking back changes it.
// An operation's intent is the one its cells carry (`VersionIntent`: deletions and schema switches
// too), as `timeline` has it. One entry is one operation's change to one row or entity.
//
// `since: "my_last_read"` is the position of the latest read this connection counts for the call,
// under the call's task, by the read's scope (04-contract §10): a whole-table call counts the reads
// of the table, a call on a row the table's and the row's. None is `read_first`. The call is itself
// a read of what it was about, at `until`, once it has given the whole window: the next
// `my_last_read` starts after it.

import type {
  CompiledBaseTable,
  FieldValue,
  JsonValue,
  TableId,
  VersionIntent,
} from "@fluxvita/saveslot-contract-core";
import { canonicalize } from "@fluxvita/saveslot-contract-core";
import type { ReadBuffer, ReadEntry } from "../audit/index.ts";
import { besideChanged, sameValue, stateFromCells, targetDelta } from "../delta/index.ts";
import { actorsNow } from "../pending/index.ts";
import { get, has, isJsonNumber, type Obj } from "../request/index.ts";
import { erasedStretches, inErasedStretch } from "../store/erased.ts";
import type { ReadTx } from "../store/ports.ts";
import {
  cellEnds,
  cellGiver,
  cellWithheld,
  readableContentOf,
  touchedByPending,
  type UncelledItem,
  uncelledItems,
  withholdingIn,
} from "../store/readable-content.ts";
import { type ValueOut, valueOut } from "../time/index.ts";
import { type CellEnds, type EndCell, type Stated, targetEndWithheld } from "./ends.ts";
import {
  type HistoryInput,
  type HistoryOutput,
  recordPoint,
  type TableTarget,
  type Target,
  taskOf,
} from "./history.ts";
import { intervalOf } from "./interval.ts";
import { digest, limitOf, pageAfter, positionOf } from "./page.ts";
import { type KeySpec, rangeOf } from "./rows.ts";
import {
  decode,
  INSTANT_TEXT,
  logPosition,
  physical,
  reachOf,
  restoreCount,
  selectOf,
} from "./select.ts";
import { type StatedDay, statedBy, statedDays } from "./stated-days.ts";
import {
  type Actor,
  type ChangedField,
  type ChangeEntry,
  type ChangeInterval,
  type ChangesResult,
  type Interval,
  invalid,
  ReadError,
  type ReadWarning,
} from "./types.ts";
import { type RowCell, readableCell } from "./versions.ts";

/**
 * The rows of table `$1` created by an operation in (`$2`, `$3`]: from the window's base events of
 * that table, each looking up its row's origin by the row (`row_origins`' key), not every origin
 * of the tenant's tables. `AND e.target_row = $4` narrows it to one row or entity.
 */
export const CREATIONS_SQL = `SELECT o.row_id, e.op, e.seq FROM log_events e
  JOIN row_origins o ON o.row_id = e.target_row AND o.origin_seq = e.seq
  WHERE e.op > $2 AND e.op <= $3 AND e.type = 'write.base' AND e.target_table = $1
    AND o.table_id = $1`;

type Cell = RowCell & {
  row_id: string;
  rec_to: unknown;
  intent: string;
  src_event: unknown;
  /** A revoke's on a state table: whether its interval a pending deletion took (`ends.taken`). */
  removed?: boolean | null;
  /** The operation of the event that gave it (`src_event`): a revoke's own, however often recorded. */
  src_op: unknown;
  /** Where its ends came from (`cellEnds`): null when nothing is withheld, or not a state table. */
  ends: CellEnds | null;
  /** The block that gave its value (`cellGiver`): null when nothing is withheld. */
  giver: string | null;
};

/**
 * A withheld cell's value (./versions.ts `readableCell`), as `delta` compares it: a placeholder
 * named by the block that gave it (`cellGiver`), unlike any value and any withheld value another
 * block gave, so that a change to or from it is still one. Two cells one block gave hold the same
 * value: a cut inside it, on either side of an operation, is no change. Never given: the side it
 * is on is left out.
 */
const PLACEHOLDER = "\u0000withheld/";
function withheldAsPlaceholder(c: Cell): Cell {
  if (c.withheld !== true) return c;
  const out: Record<string, unknown> = { ...readableCell(c) };
  out[`c_${c.field_id}_0`] = `${PLACEHOLDER}${String(c.giver)}`;
  return out as Cell;
}
const isPlaceholder = (v: FieldValue | undefined): boolean =>
  typeof v === "string" && v.startsWith(PLACEHOLDER);
const decodeOrPlaceholder: typeof decode = (f, raw) =>
  typeof raw[0] === "string" && raw[0].startsWith(PLACEHOLDER)
    ? (raw[0] as FieldValue)
    : decode(f, raw);

const effective = (c: Cell, s: number): boolean =>
  Number(c.rec_from) <= s && (c.rec_to === null || Number(c.rec_to) > s);

/**
 * Where a state entity's absence on each side of an operation comes from a revoke a pending
 * deletion removed (`removed`). The existence cells in effect on one side do not overlap in
 * business time, so a point within such a revoke is within no other. `split` cuts a stretch at
 * those revokes' ends, so that each piece is wholly in or out of them; `before` and `after` say
 * whether a point is in such a place. Business times compare as text, as `stateFromCells` gives
 * them.
 */
function removedOnly(before: readonly Cell[], after: readonly Cell[]) {
  const revokes = (cs: readonly Cell[]) =>
    cs.filter((c) => c.field_id === "existence" && c.revoked === true && c.removed === true);
  const only = (cs: readonly Cell[]) => {
    const removed = revokes(cs);
    return (p: string) => removed.some((c) => (c.vf ?? "") <= p && (c.vt === null || p < c.vt));
  };
  const ends = [...revokes(before), ...revokes(after)].flatMap((c) =>
    [c.vf ?? "", c.vt].filter((x): x is string => x !== null),
  );
  return {
    before: only(before),
    after: only(after),
    split<S extends { readonly from: string; readonly to: string | null }>(s: S): S[] {
      const cuts = [...new Set(ends)]
        .filter((x) => x > s.from && (s.to === null || x < s.to))
        .sort();
      if (cuts.length === 0) return [s];
      const points = [s.from, ...cuts, s.to];
      return cuts
        .map((_, i) => i)
        .concat(cuts.length)
        .map((i) => ({ ...s, from: points[i] as string, to: points[i + 1] as string | null }));
    },
  };
}

/** The `shape` of a `history` read of a table (`target: null`) or of one row or entity. */
const historyShape = (mode: string, table: string, target: string | null, partial = false) =>
  canonicalize({ mode, table, target, ...(partial ? { partial: true } : {}) });

/**
 * What `my_last_read` counts (04-contract §10): by the scope of the read. A whole-table call counts
 * the reads that cover the table: a `query`, or a `changes` of the whole table that gave all of
 * its window. A call on one row or entity counts those too, and the `history` reads of that row or
 * entity (`timeline`, `as_of`, a `changes` on it that gave all of its window). A `sql` read counts
 * for none: what it read depends on the query and is recorded as a superset, so it is no sign that
 * the table was seen.
 */
function reads(table: string, row: string | undefined) {
  const whole = historyShape("changes", table, null);
  const ofRow =
    row === undefined
      ? []
      : (["timeline", "as_of", "changes"] as const).map((m) => historyShape(m, table, row));
  const counts = (e: {
    operation: string;
    shape?: string | null | undefined;
    covers: boolean;
  }): boolean =>
    e.operation === "history"
      ? e.shape === whole || (e.shape !== undefined && e.shape !== null && ofRow.includes(e.shape))
      : e.operation !== "sql" && e.covers;
  return counts;
}

/**
 * The greatest position of this connection's reads counted for the call under its task, if there
 * is one; else, when it read only under another task (or without one), the task of that read of the
 * greatest position. The connect self-check read counts for neither.
 */
async function lastReadOf(
  tx: ReadTx,
  buffer: ReadBuffer,
  actor: string,
  task: string | null,
  table: string,
  row: string | undefined,
): Promise<{ pos: number } | { other: string | null } | undefined> {
  const counts = reads(table, row);
  // The read of the greatest position, buffered or written, not the latest recorded: reads may be
  // recorded in an order not theirs (several processes; a buffer written out or not), and the
  // answer must not depend on it (02-architecture §7 «Durability of read_log»).
  let mine: number | undefined;
  let other: { task: string | null; pos: number } | undefined;
  for (const e of buffer.entries()) {
    if (e.actor !== actor || e.selfcheck === true) continue;
    const covers =
      e.table === table ||
      e.rows.some((x) => x.table === table) ||
      e.coarse.includes(table as TableId);
    if (!covers && e.operation !== "history") continue;
    if (!counts({ operation: e.operation, shape: e.shape, covers })) continue;
    const pos = Number(e.pos);
    if (e.task === task) mine = Math.max(mine ?? pos, pos);
    else if (other === undefined || pos >= other.pos) other = { task: e.task, pos };
  }
  const shapes = [
    historyShape("changes", table, null),
    ...(row === undefined
      ? []
      : (["timeline", "as_of", "changes"] as const).map((m) => historyShape(m, table, row))),
  ];
  const counted = `NOT l.selfcheck AND
       ((l.operation NOT IN ('history', 'sql') AND (l.table_id = $3 OR EXISTS
         (SELECT 1 FROM read_log_rows x WHERE x.read_id = l.read_id AND x.table_id = $3)))
        OR (l.operation = 'history' AND l.shape = ANY($4)))`;
  const written = await tx.query<{ pos: unknown }>(
    `SELECT max(l.pos) AS pos FROM read_log l
     WHERE l.actor = $1 AND l.task IS NOT DISTINCT FROM $2::text AND ${counted}`,
    [actor, task, table, shapes] as never,
  );
  const x = written.rows[0]?.pos;
  if (x !== undefined && x !== null) mine = Math.max(mine ?? Number(x), Number(x));
  if (mine !== undefined) return { pos: mine };
  const o = await tx.query<{ task: string | null; pos: unknown }>(
    `SELECT l.task, l.pos FROM read_log l
     WHERE l.actor = $1 AND l.task IS DISTINCT FROM $2::text AND ${counted}
     ORDER BY l.pos DESC, l.n DESC LIMIT 1`,
    [actor, task, table, shapes] as never,
  );
  const w = o.rows[0];
  // Of the same position, the buffered one is the later recorded.
  if (w !== undefined && (other === undefined || Number(w.pos) > other.pos)) {
    return { other: w.task };
  }
  return other === undefined ? undefined : { other: other.task };
}

/** `since` and `until` as the caller gave them, for the position's identity. */
const givenOf = (v: unknown): JsonValue =>
  typeof v === "number" || typeof v === "string" ? v : isJsonNumber(v) ? Number(v.text) : null;

/** `history` with `mode: "changes"`. */

/** The intent an operation that only closes cells writes, by its event's type. */
const CLOSING_INTENT: Readonly<Record<string, VersionIntent>> = {
  "deletion.confirmed": "deletion",
  "deletion.cancelled": "deletion_cancelled",
  "schema.switched": "schema_switch",
  "values.resettled": "values_repair",
};
/**
 * The `"*"` of an entry on an event or timeless table, from the change of its row's existence
 * (`targetDelta`): a row is absent (no cell, the side is `undefined`), present (`true`) or recorded
 * as revoked (`false`), and each side where it is not absent is given (04-contract «The three
 * states of a row»). None for a row going from absent to present, as an addition does.
 */
export function rowStar(existence: {
  readonly before?: unknown;
  readonly after?: unknown;
}): ChangedField | undefined {
  const { before, after } = existence as { before?: boolean; after?: boolean };
  if (before === after || (before === undefined && after === true)) return undefined;
  return {
    ...(before === undefined ? {} : { before }),
    ...(after === undefined ? {} : { after }),
  };
}
/** Whether a version's intent is a deletion's: its confirmation or its cancellation. */
const byDeletion = (intent: string | undefined): boolean =>
  intent === CLOSING_INTENT["deletion.confirmed"] ||
  intent === CLOSING_INTENT["deletion.cancelled"];
export async function changesInTx(
  tx: ReadTx,
  input: HistoryInput,
  params: Obj,
  target: Target | TableTarget,
): Promise<HistoryOutput<ChangesResult>> {
  const t: CompiledBaseTable = target.table;
  const task = taskOf(params, input.task);
  if (!has(params, "since")) throw invalid("missing", "since");
  const sinceGiven = get(params, "since");
  const untilGiven = has(params, "until") ? get(params, "until") : undefined;
  const restore = await restoreCount(tx);
  // A later page reads up to the first page's operation (04-contract §15).
  const latest = await logPosition(tx);
  const identity = digest({
    mode: "changes",
    table: t.id,
    target: target.id ?? null,
    since: givenOf(sinceGiven),
    until: untilGiven === undefined ? null : givenOf(untilGiven),
  });
  const specs: KeySpec[] = [
    { type: "count", dir: "desc" },
    { type: "text", dir: "asc" },
  ];
  const position = await positionOf(tx, params, {
    identity,
    specs,
    restoreCount: restore,
    range: rangeOf(input.visibility),
    latest,
    since: true,
    reach: reachOf(input.visibility, [target.named.slot.slot]),
  });

  // The window, fixed on the first page and carried on; a moment without an offset is read in the
  // slot's time zone, said on the first page.
  const zone = target.named.slot.timezone;
  const warnings: ReadWarning[] = [];
  let since: number;
  let until: number;
  if (position !== undefined) {
    since = position.since as number;
    until = position.seq;
  } else {
    if (sinceGiven === "my_last_read") {
      const found =
        input.readsUnrecorded === true
          ? undefined
          : await lastReadOf(tx, input.reads, input.actor, task, t.id, target.id);
      if (found === undefined || "other" in found) {
        throw new ReadError("read_first", "read the table first", {
          reason: found === undefined ? "no_read" : "task_mismatch",
          target: "table",
          ref: { table: `${target.named.slot.name}.${t.name}` },
          param: "since",
          ...(found !== undefined && "other" in found ? { read_task: found.other, task } : {}),
        });
      }
      const pos = found.pos;
      since = pos;
    } else {
      since = (await recordPoint(tx, sinceGiven, "since", zone, warnings, 0)).seq;
    }
    until =
      untilGiven === undefined
        ? latest
        : (await recordPoint(tx, untilGiven, "until", zone, warnings, 0)).seq;
  }

  const { versions } = physical(t);
  const state = t.time.type === "state";
  const byDate = t.time.type === "state" && t.time.granularity === "date";
  const interval = state
    ? byDate
      ? "valid_from::text AS vf, valid_to::text AS vt"
      : `to_char(valid_from, ${INSTANT_TEXT}) AS vf, to_char(valid_to, ${INSTANT_TEXT}) AS vt`
    : "NULL AS vf, NULL AS vt";
  const columns = t.fields.flatMap((f) => selectOf(f).map((x, i) => `${x} AS c_${f.id}_${i}`));

  // The rows an operation of the window opened or closed a cell of, and their cells in effect at
  // any point of it (on a state table where a deletion was ever confirmed, and before it: a revoke's
  // end is read just before the revoke's own operation, which may lie before the window; with no
  // deletion nothing is withheld and the cells before are not needed).
  const byRow = new Map<string, Cell[]>();
  // Existence a write-back restored, which has no cell, by row: it votes on the ends it cuts (ends.ts
  // `restoreVotes`). Only where a deletion was ever confirmed: otherwise nothing is withheld.
  const restores = new Map<string, UncelledItem[]>();
  // The days requests still kept state, of the rows a pending deletion touches (stated-days.ts).
  let days: ReadonlyMap<string, readonly StatedDay[]> = new Map();
  if (until > since) {
    const withholding = await withholdingIn(tx);
    const only = target.id === undefined ? "" : ` AND row_id = $${state && withholding ? 4 : 3}`;
    // With each, whether a pending deletion touches it: only then are its stated days read.
    const pending = state && withholding ? touchedByPending("$3", "r.row_id") : "FALSE";
    const touched = await tx.query<{ row_id: string; pending: boolean }>(
      `SELECT r.row_id, ${pending} AS pending FROM (SELECT DISTINCT row_id FROM ${versions}
       WHERE ((rec_from > $1 AND rec_from <= $2) OR (rec_to > $1 AND rec_to <= $2))${only}) r`,
      [
        since,
        until,
        ...(state && withholding ? [t.id] : []),
        ...(target.id === undefined ? [] : [target.id]),
      ],
    );
    if (touched.rows.length > 0) {
      const r = await tx.query<Cell>(
        `SELECT row_id, field_id, ${interval}, rec_from, rec_to, intent, src_event,
           (SELECT e.op FROM log_events e WHERE e.seq = v.src_event) AS src_op, revoked, no_value,
           ${cellWithheld("v", withholding, t)} AS withheld, ${cellGiver("v", withholding)} AS giver,
           ${state ? cellEnds("v", withholding) : "NULL"} AS ends, ${columns.join(", ")}
         FROM ${versions} v
         WHERE row_id = ANY($3) AND rec_from <= $2 AND (${state && withholding ? "TRUE" : "rec_to IS NULL"} OR rec_to > $1)`,
        [since, until, touched.rows.map((x) => x.row_id)] as never,
      );
      for (const row of r.rows) {
        // A revoke with an interval is content: once a pending deletion took that interval, the
        // revoke gives nothing (03-deletion «There are two kinds of revoke»), as `as_of` reads its ends (`cellEnds`).
        const removed =
          row.field_id === "existence" && row.revoked === true && row.ends !== null
            ? row.ends.taken
            : null;
        const c = withheldAsPlaceholder({ ...row, removed });
        byRow.set(c.row_id, [...(byRow.get(c.row_id) ?? []), c]);
      }
      if (state && withholding)
        for (const x of await uncelledItems(
          tx,
          t.id,
          touched.rows.map((x) => x.row_id),
          until,
        ))
          restores.set(x.row_id, [...(restores.get(x.row_id) ?? []), x]);
      days = await statedDays(
        tx,
        t,
        touched.rows.filter((x) => x.pending).map((x) => x.row_id),
        until,
      );
    }
  }

  const open = (v: string | null): string | null =>
    v === "-infinity" || v === "infinity" ? null : v;
  const valid = (from: string | null, to: string | null): Interval =>
    intervalOf(open(from), open(to), byDate);
  /**
   * A stretch's interval with an end left out where it came from content a deletion still
   * pending removed, judged on the target's cells after the operation, else before it (the
   * decision on interval ends, §3): the entry is marked then.
   */
  const validOf = (
    sides: readonly (readonly EndCell[])[],
    target: string,
    from: string | null,
    to: string | null,
    prior: (revoke: EndCell) => readonly EndCell[],
    stated: Stated,
  ): ChangeInterval => {
    const whole = valid(from, to);
    const fromGone = from !== null && targetEndWithheld(sides, target, from, true, stated, prior);
    const toGone = targetEndWithheld(sides, target, open(to), false, stated, prior);
    if (!fromGone && !toGone) return whole;
    partial = true;
    const { valid_from, valid_to, valid_to_inclusive, ...rest } = whole as Interval & {
      valid_to_inclusive?: string;
    };
    return {
      ...rest,
      ...(fromGone ? {} : { valid_from }),
      ...(toGone
        ? {}
        : { valid_to, ...(valid_to_inclusive !== undefined ? { valid_to_inclusive } : {}) }),
    } as ChangeInterval;
  };

  interface Change {
    readonly op: number;
    readonly row: string;
    /** Undefined until read from the operation's event, when it opened no cell. */
    intent: string | undefined;
    readonly fields: Record<string, ChangedField | (ChangedField & { valid: ChangeInterval })[]>;
    readonly partial?: true;
  }
  const found: Change[] = [];
  // A side a withheld cell gave is not given; the entry is marked (03-deletion «Version table»).
  let partial = false;
  const side = (v: FieldValue): ValueOut | undefined => {
    if (isPlaceholder(v)) {
      partial = true;
      return undefined;
    }
    return v === null ? undefined : valueOut(v);
  };
  const changed = (before: FieldValue, after: FieldValue): ChangedField => {
    const [b, a] = [side(before), side(after)];
    return { ...(b !== undefined ? { before: b } : {}), ...(a !== undefined ? { after: a } : {}) };
  };
  /**
   * The entry at an end of an erased stretch, in its fixed shape (04-contract «`history`»): at o,
   * `"*"` with `before` only (the row existed before o; `false` when it was revoked then); at c,
   * `"*"` with `after` only and every field with a value then, `after` only (a state entity's by
   * stretch, `"*"` still one object; each stretch's ends judged as any entry's, `validOf`). None
   * when the row had no cell on that side.
   */
  const erasedEnd = (
    atC: boolean,
    asOf: (s: number) => Cell[],
    op: number,
    options: { readonly decode: typeof decodeOrPlaceholder },
    endsAsOf: (s: number) => EndCell[],
    prior: (revoke: EndCell) => readonly EndCell[],
    stated: Stated,
  ): Change["fields"] | undefined => {
    const cells = asOf(atC ? op : op - 1);
    if (cells.length === 0) return undefined;
    const st = stateFromCells(t, cells, options);
    const exists = st.kind === "row" ? st.presence === "live" : st.segments.length > 0;
    const fields: Change["fields"] = Object.create(null);
    if (!atC) {
      fields["*"] = { before: exists };
      return fields;
    }
    fields["*"] = { after: exists };
    if (st.kind === "row") {
      for (const f of t.fields) {
        const v = st.fields[f.id]?.value ?? null;
        const a = v === null ? undefined : side(v);
        if (a !== undefined) fields[f.name] = { after: a };
      }
    } else {
      for (const f of t.fields) {
        // The field's own stretches: neighbouring segments with the same value run together, as
        // any entry's do (a segment of another field's change is not an end of this one's).
        const runs: { v: FieldValue; from: string; to: string | null }[] = [];
        for (const g of st.segments) {
          const v = g.values[f.id] ?? null;
          if (v === null) continue;
          const last = runs.at(-1);
          if (last !== undefined && last.to === g.from && sameValue(last.v, v)) last.to = g.to;
          else runs.push({ v, from: g.from, to: g.to });
        }
        const list = runs.flatMap((g) => {
          const a = side(g.v);
          // Each end judged as any entry's, on the side at c (03-deletion «Version table»).
          return a === undefined
            ? []
            : [{ after: a, valid: validOf([endsAsOf(op)], f.id, g.from, g.to, prior, stated) }];
        });
        if (list.length > 0) fields[f.name] = list;
      }
    }
    return fields;
  };

  // The stretches of record time executed deletions erased from the rows read (03-deletion
  // «The version table when a deletion is executed»): o and c are not writes and are not compared cell by cell; the points
  // between them are not listed (04-contract «`history`»).
  const erased = await erasedStretches(tx, t.id, [...byRow.keys()]);
  for (const [row, cells] of byRow) {
    const ops = new Set<number>();
    for (const c of cells) {
      for (const v of [c.rec_from, c.rec_to]) {
        if (v !== null && Number(v) > since && Number(v) <= until) ops.add(Number(v));
      }
    }
    const stretches = erased.get(row) ?? [];
    for (const op of [...ops].sort((a, b) => a - b)) {
      const fields: Change["fields"] = Object.create(null);
      partial = false;
      const asOf = (s: number) => cells.filter((c) => effective(c, s));
      // A revoke's end it does not state: the cells as they stood just before the revoke's own
      // operation (read/ends.ts; 03-deletion «Version table»), not before a later operation that recorded its
      // cell again. On a state table the rows' earlier cells are loaded above for this.
      // The cells the ends are judged on: with the restored existence in effect then.
      const endsAsOf = (s: number): EndCell[] => [
        ...asOf(s),
        ...(restores.get(row) ?? []).filter(
          (c) => c.rec_from <= s && (c.rec_to === null || c.rec_to > s),
        ),
      ];
      const prior = (c: EndCell) =>
        endsAsOf(Number((c as Cell).src_op ?? (c as Cell).rec_from) - 1);
      const stated = statedBy(days.get(row), op);
      const options = { decode: decodeOrPlaceholder } as const;
      if (stretches.some((x) => x.from < op && op < x.to)) continue;
      if (stretches.some((x) => x.from === op || x.to === op)) {
        const end = erasedEnd(
          stretches.some((x) => x.to === op),
          asOf,
          op,
          options,
          endsAsOf,
          prior,
          stated,
        );
        if (end !== undefined)
          found.push({ op, row, intent: "deletion", fields: end, partial: true });
        continue;
      }
      const [before, after] = [asOf(op - 1), asOf(op)];
      const near = state
        ? besideChanged(
            cells.filter(
              (c) => Number(c.rec_from) === op || (c.rec_to !== null && Number(c.rec_to) === op),
            ),
          )
        : () => true;
      // `delta` counts existence (a revoke, or its taking back) and the fields apart.
      const delta = new Map(
        targetDelta(
          stateFromCells(t, before.filter(near), options),
          stateFromCells(t, after.filter(near), options),
          // Two withheld values run together: a cut only inside removed content is not one
          // (the decision on interval ends, §3); a change is still judged by each its own.
          (x, y) => isPlaceholder(x) && isPlaceholder(y),
        ).flatMap((d) => (d.comparable ? [[d.field, d] as const] : [])),
      );
      const existence = delta.get("existence");
      // A deletion confirmed or cancelled that makes a row go from absent to present always has an
      // entry, even when none of its fields holds a value or one that can be shown (04-contract
      // «The entries of changes»): the cells it opens are its own. A write making a row exist is
      // not judged here: the creation is the row's origin (`row_origins`, below), which a pending
      // deletion can move to a later write while the cells still start at the earlier one.
      const appeared =
        !state &&
        existence?.before === undefined &&
        existence?.after !== undefined &&
        cells.some((c) => Number(c.rec_from) === op && byDeletion(c.intent));
      if (!state) {
        const star = existence === undefined ? undefined : rowStar(existence);
        if (star !== undefined) fields["*"] = star;
        for (const f of t.fields) {
          const d = delta.get(f.id);
          if (d?.change === "value") fields[f.name] = changed(d.before ?? null, d.after ?? null);
        }
      } else {
        // A state table's: by stretch.
        // The stretches revoked or taken back, not those a write gave a value (a creation);
        // neighbours that read the same run together.
        // A side only a removed revoke made `false` is not given, as a withheld field's side.
        const hidden = removedOnly(before, after);
        const gone: {
          before: boolean;
          after: boolean;
          hideBefore: boolean;
          hideAfter: boolean;
          from: string;
          to: string | null;
        }[] = [];
        for (const p of (existence?.stretches ?? []).flatMap((x) => hidden.split(x))) {
          if (p.before === undefined && p.after === true) continue;
          const [before, after] = [(p.before ?? true) as boolean, p.after as boolean];
          const hideBefore = before === false && hidden.before(p.from);
          const hideAfter = after === false && hidden.after(p.from);
          const last = gone.at(-1);
          if (
            last !== undefined &&
            last.to === p.from &&
            last.before === before &&
            last.after === after &&
            last.hideBefore === hideBefore &&
            last.hideAfter === hideAfter
          )
            last.to = p.to;
          else gone.push({ before, after, hideBefore, hideAfter, from: p.from, to: p.to });
        }
        if (gone.length > 0)
          fields["*"] = gone.map((p) => {
            if (p.hideBefore || p.hideAfter) partial = true;
            return {
              ...(p.hideBefore ? {} : { before: p.before }),
              ...(p.hideAfter ? {} : { after: p.after }),
              valid: validOf(
                [endsAsOf(op), endsAsOf(op - 1)],
                "existence",
                p.from,
                p.to,
                prior,
                stated,
              ),
            };
          });
        for (const f of t.fields) {
          const stretches = delta.get(f.id)?.stretches;
          if (stretches !== undefined && stretches.length > 0)
            fields[f.name] = stretches.map((p) => ({
              ...changed(p.before ?? null, p.after ?? null),
              valid: validOf([endsAsOf(op), endsAsOf(op - 1)], f.id, p.from, p.to, prior, stated),
            }));
        }
      }
      if (Object.keys(fields).length === 0 && !appeared) continue;
      // The operation's intent: the latest contribution's among the cells it opened; an operation
      // that opened none, and only closed some, by its own event below.
      const opened = cells
        .filter((c) => Number(c.rec_from) === op)
        .sort((x, y) => Number(y.src_event ?? 0) - Number(x.src_event ?? 0));
      found.push({
        op,
        row,
        intent: opened[0]?.intent,
        fields,
        ...(partial ? { partial: true } : {}),
      });
    }
  }

  // The operation that made a row or entity exist always has an entry (04-contract «The entries of changes»):
  // one that wrote only fields a switch dropped since has none above, its values gone from the
  // rebuilt table; it is given with no field.
  if (until > since) {
    const made = await tx.query<{ row_id: string; op: unknown; seq: unknown }>(
      target.id === undefined ? CREATIONS_SQL : `${CREATIONS_SQL} AND e.target_row = $4`,
      target.id === undefined ? [t.id, since, until] : [t.id, since, until, target.id],
    );
    const listed = new Set(found.map((c) => `${c.op}/${c.row}`));
    // A creation inside an erased stretch of its row is gone with it.
    const made_erased = await erasedStretches(
      tx,
      t.id,
      made.rows.map((x) => x.row_id),
    );
    const added = made.rows.filter(
      (x) =>
        !listed.has(`${Number(x.op)}/${x.row_id}`) &&
        !inErasedStretch(made_erased.get(x.row_id) ?? [], Number(x.op)),
    );
    // Its fields' blocks a pending deletion lists: the entry is marked, as a withheld cell marks
    // one (03-deletion «Version table»).
    const withheld = new Set<number>();
    if (added.length > 0) {
      const r = await tx.query<{ seq: unknown }>(
        `SELECT DISTINCT c.seq FROM ${readableContentOf("$1", "x.path LIKE 'fields/%'")} c
         WHERE c.pending_by IS NOT NULL`,
        [added.map((x) => Number(x.seq))] as never,
      );
      for (const x of r.rows) withheld.add(Number(x.seq));
    }
    for (const x of added)
      found.push({
        op: Number(x.op),
        row: x.row_id,
        intent: "insert",
        fields: Object.create(null),
        ...(withheld.has(Number(x.seq)) ? { partial: true as const } : {}),
      });
  }

  // The intent of an operation that only closed cells: the one its own event writes into the
  // version table (04-contract «The entries of changes»): a deletion confirmed, a deletion
  // cancelled, a schema switch, values settled again; or a write's own, the last on the row. A write opens the cells of
  // what it gives, except one that ends a revoke where the row does not exist without it.
  const closing = found.filter((c) => c.intent === undefined);
  if (closing.length > 0) {
    const ops = [...new Set(closing.map((c) => c.op))];
    const r = await tx.query<{ op: unknown; type: string }>(
      `SELECT op, type FROM log_events WHERE op = ANY($1)
         AND type IN ('${Object.keys(CLOSING_INTENT).join("', '")}')`,
      [ops] as never,
    );
    const kind = new Map(r.rows.map((x) => [Number(x.op), CLOSING_INTENT[x.type]]));
    const written = await tx.query<{ op: unknown; seq: unknown; target_row: string }>(
      `SELECT op, seq, target_row FROM log_events
       WHERE op = ANY($1) AND type = 'write.base' AND target_table = $2 ORDER BY seq`,
      [ops, t.id] as never,
    );
    const targets = await tx.query<{ seq: unknown; body: string | null }>(
      `SELECT c.seq, c.body FROM ${readableContentOf("$1", "x.path = 'target'")} c`,
      [written.rows.map((x) => Number(x.seq))] as never,
    );
    const recorded = new Map(
      targets.rows.map((x) => [
        Number(x.seq),
        x.body === null ? undefined : (JSON.parse(x.body) as { intent?: VersionIntent }).intent,
      ]),
    );
    const own = new Map<string, VersionIntent>();
    for (const x of written.rows) {
      const intent = recorded.get(Number(x.seq));
      if (intent !== undefined) own.set(`${Number(x.op)}/${x.target_row}`, intent);
    }
    for (const c of closing) c.intent = kind.get(c.op) ?? own.get(`${c.op}/${c.row}`) ?? "update";
  }
  // Which of the three a row is before and after an operation (absent, present, revoked) decides
  // its `"*"` (`rowStar`). A row that goes to or from absent at an operation that is not to do so
  // is a fault of the kernel's writing: its entry is given in the same shapes, so that the read
  // never fails on it, and the service log says so.
  if (!state)
    for (const c of found) {
      const star = c.fields["*"] as ChangedField | undefined;
      if (star === undefined || byDeletion(c.intent)) continue;
      const lost = !("after" in star) && star.before === true;
      if (lost || !("before" in star))
        console.error(
          `history changes: a row went ${lost ? "from present to absent" : "from absent to revoked"} at a ${c.intent} (op ${c.op})`,
        );
    }

  // Who and when: the operation's head event.
  const heads = new Map<number, { at: string; actor: string }>();
  const opNumbers = [...new Set(found.map((c) => c.op))];
  if (opNumbers.length > 0) {
    const r = await tx.query<{ seq: unknown; at: string; actor: string }>(
      "SELECT seq, at, actor FROM log_events WHERE seq = ANY($1)",
      [opNumbers] as never,
    );
    for (const x of r.rows) heads.set(Number(x.seq), { at: x.at, actor: x.actor });
  }
  const who = await actorsNow(
    tx,
    [...heads.values()].map((h) => h.actor),
  );
  const qualified = `${target.named.slot.name}.${t.name}`;
  const items = found
    .sort((x, y) => y.op - x.op || (x.row < y.row ? -1 : x.row > y.row ? 1 : 0))
    .map((c) => {
      const head = heads.get(c.op);
      const entry: ChangeEntry = {
        seq: c.op as never,
        recorded_at: head?.at ?? "",
        actor: who.get(head?.actor ?? "system") as Actor,
        intent: c.intent as VersionIntent,
        target: {
          table: qualified,
          ...(state ? { entity: c.row as never } : { row: c.row as never }),
        },
        fields: c.fields,
        ...(c.partial === true ? { partially_deleted: true as const } : {}),
      };
      return { item: entry, keys: [c.op, c.row] };
    });
  const { page, next } = pageAfter(items, {
    specs,
    identity,
    position,
    seq: until,
    // `until` can be a record point before the first page: the log position then, which a
    // deletion changed since is compared with (04-contract §15).
    logAt: position?.logAt ?? latest,
    at: position?.at ?? input.now,
    restoreCount: restore,
    range: rangeOf(input.visibility),
    limit: limitOf(params),
    since,
  });

  const result: ChangesResult = {
    mode: "changes",
    target: {
      table: qualified,
      ...(target.id === undefined
        ? {}
        : state
          ? { entity: target.id as never }
          : { row: target.id as never }),
    },
    timezone: target.named.slot.timezone,
    // Every value is in the current version (05-time «The return contract»): the version table of a table
    // rebuilt by a switch holds the converted cells of the times before it.
    sv: target.named.slot.sv,
    since: since as never,
    until: until as never,
    total: items.length,
    ...(next !== undefined ? { next_position: next } : {}),
    changes: page,
    // A row of the target with an erased stretch sharing an operation with the window: that time
    // is not without change, it cannot be read.
    ...((await erasedMeets(tx, t.id, versions, target.id, since, until))
      ? { partially_deleted: true as const }
      : {}),
    ...(warnings.length > 0 ? { warnings: warnings as never } : {}),
  };
  // What was read is what was given back: the position moves to `until` only when the call has
  // given the whole window, a first page that holds it, or the last page of it (04-contract §10). A
  // page that leaves earlier changes on a later one is a read with its own shape, which no
  // `my_last_read` counts.
  const complete = next === undefined;
  const entry: ReadEntry = {
    read: input.read,
    actor: input.actor,
    task,
    at: input.now,
    pos: until as never,
    operation: "history",
    slot: target.named.slot.slot,
    sv: target.named.slot.sv,
    table: t.id as TableId,
    shape: historyShape("changes", t.id, target.id ?? null, !complete),
    // No version is given: not a read of a row for the fallback.
    rows: [],
    coarse: [],
    // Any read of a slot is a read of its `sv` (04-contract §2); the first page counts it.
    lastRead:
      position === undefined
        ? [
            {
              kind: "sv",
              target: target.named.slot.slot,
              op: target.named.slot.sv,
              restoreCount: 0,
            },
          ]
        : [],
  };
  return { result, entry };
}

/**
 * Whether a row of the target (a row or entity, or any of the table) has an erased stretch [o, c)
 * sharing an operation with the window (since, until] (04-contract «`history`»), or one whose c is
 * in the window while the row has no cell at c: a deletion took that row away whole, and c gives
 * no entry to say so. A window holding no operation of the stretch, only a c where the row is,
 * does not: c's entry carries its own mark.
 */
async function erasedMeets(
  tx: ReadTx,
  table: string,
  versions: string,
  row: string | undefined,
  since: number,
  until: number,
): Promise<boolean> {
  // Operation numbers are not consecutive (an operation's other events take the numbers between):
  // an operation in both, a head event's number, not an integer.
  const r = await tx.query(
    `SELECT 1 FROM erased_stretches s WHERE s.table_id = $1
       ${row === undefined ? "" : "AND s.row_id = $4"}
       AND (EXISTS (SELECT 1 FROM log_events e WHERE e.op = e.seq AND e.seq > $2 AND e.seq <= $3
           AND e.seq >= s.rec_from AND e.seq < s.rec_to)
         OR (s.rec_to > $2 AND s.rec_to <= $3 AND NOT EXISTS (SELECT 1 FROM ${versions} v
           WHERE v.row_id = s.row_id AND v.rec_from <= s.rec_to
             AND (v.rec_to IS NULL OR v.rec_to > s.rec_to))))
     LIMIT 1`,
    (row === undefined ? [table, since, until] : [table, since, until, row]) as never,
  );
  return r.rows.length > 0;
}
