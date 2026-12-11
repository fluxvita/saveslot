// The deletion confirmations and cancellations a write missed, as L of the conflict criterion
// (03-data-model/09-references-conflict-sync «冲突判据» ②, L's interval): for each such event on the
// row or entity after the version the write saw, where it changed each field's value, read from the
// version table just before the event and at it, as the event recorded it, not recomputed. Where
// that record is not to be trusted (a block of the event's results for the row and field is listed
// by a deletion in the current deleted set, or cleared by one carried out), the field counts as
// changed whole. Only identities and intervals leave this module: the values compared stay inside.

import type {
  CompiledBaseTable,
  FieldId,
  FieldValue,
  OpNumber,
} from "@fluxvita/saveslot-contract-core";
import { storedValid } from "../apply/write-base.ts";
import { sameValue } from "../delta/same-value.ts";
import { stateAt } from "../delta/state.ts";
import type { TargetState } from "../delta/types.ts";
import { stateFromRecord } from "../judge/judge.ts";
import type {
  ExternalChange,
  ItemStatus,
  OpRecord,
  RecordedItem,
  TableShape,
} from "../judge/model.ts";
import { decodeColumns } from "../request/index.ts";
import { erasedStretches } from "../store/erased.ts";
import type { ReadTx } from "../store/ports.ts";
import { type Interval, type IntervalSet, isNothing } from "../time/interval.ts";

/** A field's value as the state shows it on a piece of business time; no value there is its own. */
const GAP = "\u0000gap";
function shownAt(s: TargetState, field: FieldId, from: string): FieldValue | typeof GAP {
  if (s.kind === "entity") {
    const g = s.segments.find((x) => x.from <= from && (x.to === null || from < x.to));
    return g === undefined ? GAP : ((g.values[field] ?? null) as FieldValue);
  }
  if (s.presence !== "live") return GAP;
  return (s.fields[field]?.value ?? null) as FieldValue;
}
const same = (a: FieldValue | typeof GAP, b: FieldValue | typeof GAP): boolean =>
  a === GAP || b === GAP ? a === b : sameValue(a, b);

/** Where each field's shown value differs between two states of one row (a deletion event's L). */
function changedRegions(
  t: CompiledBaseTable,
  before: TargetState,
  after: TargetState,
): Map<FieldId, IntervalSet | "whole"> {
  const out = new Map<FieldId, IntervalSet | "whole">();
  if (before.kind !== "entity" || after.kind !== "entity") {
    for (const f of t.fields)
      if (!same(shownAt(before, f.id, ""), shownAt(after, f.id, ""))) out.set(f.id, "whole");
    return out;
  }
  const points = new Set<string>();
  for (const s of [before, after])
    for (const g of s.segments) {
      points.add(g.from);
      if (g.to !== null) points.add(g.to);
    }
  // The earliest point stands for the time before the first one, when no segment covers it.
  const sorted = ["", ...[...points].sort()];
  for (const f of t.fields) {
    const pieces: Interval[] = [];
    for (let i = 0; i < sorted.length; i++) {
      const from = sorted[i] as string;
      const to = sorted[i + 1] ?? null;
      if (same(shownAt(before, f.id, from), shownAt(after, f.id, from))) continue;
      const piece = { from: from === "" ? null : from, to } as unknown as Interval;
      const last = pieces.at(-1);
      if (last !== undefined && last.to === piece.from)
        pieces[pieces.length - 1] = { ...last, to: piece.to } as Interval;
      else pieces.push(piece);
    }
    if (pieces.length > 0) out.set(f.id, pieces);
  }
  return out;
}

/**
 * The fields whose blocks of an event's results for row `row` are listed by a deletion in the
 * current deleted set (a pending one, `pending_blocks`; or carried out, the block cleared): its
 * record of the change on that field is not to be trusted (09-references «冲突判据», L's interval:
 * by 09 §3.5 rule 1). The existence block alone makes no field whole.
 */
async function untrusted(tx: ReadTx, seq: number, row: string): Promise<Set<FieldId>> {
  const r = await tx.query<{ field: string }>(
    `SELECT DISTINCT split_part(f.path, '/', 4) AS field
     FROM log_content t
     JOIN log_content f ON f.seq = t.seq
       AND f.path LIKE 'results/' || split_part(t.path, '/', 2) || '/fields/%'
     WHERE t.seq = $1 AND t.path LIKE 'results/%/target' AND t.body IS NOT NULL
       AND (t.body::jsonb ->> 'row' = $2 OR t.body::jsonb ->> 'entity' = $2)
       AND (f.removed_by IS NOT NULL
            OR EXISTS (SELECT 1 FROM pending_blocks p WHERE p.seq = f.seq AND p.path = f.path))`,
    [seq, row],
  );
  return new Set(r.rows.map((x) => x.field as FieldId));
}

/**
 * The deletion events on row `row` of table `t` after operation `seen` and before `op`, as the
 * judgement's external changes: every confirmation or cancellation whose results name the row
 * (one that only restated it changes nothing, unless its record is not to be trusted). `changed`
 * is where each field's value changed, `"whole"` where its record is listed or cleared, or where
 * the event lies in a stretch of record time an executed deletion erased (no cell is left to read).
 */
export async function deletionExternalChanges(
  tx: ReadTx,
  t: CompiledBaseTable,
  row: string,
  seen: number,
  op: number,
): Promise<ExternalChange[]> {
  const events = await tx.query<{ seq: unknown; op: unknown }>(
    `SELECT DISTINCT e.seq, e.op FROM log_events e
     JOIN log_content c ON c.seq = e.seq AND c.path LIKE 'results/%/target' AND c.body IS NOT NULL
       AND (c.body::jsonb ->> 'row' = $3 OR c.body::jsonb ->> 'entity' = $3)
     WHERE e.seq > $1 AND e.seq < $2 AND e.type IN ('deletion.confirmed', 'deletion.cancelled')
     ORDER BY e.seq`,
    [seen, op, row],
  );
  if (events.rows.length === 0) return [];
  const erased = (await erasedStretches(tx, t.id, [row])).get(row) ?? [];
  const out: ExternalChange[] = [];
  for (const x of events.rows) {
    const seq = Number(x.seq);
    const at = Number(x.op ?? x.seq);
    let changed: Map<FieldId, IntervalSet | "whole">;
    if (erased.some((s) => s.from <= at && at <= s.to)) {
      changed = new Map(t.fields.map((f) => [f.id, "whole" as const]));
    } else {
      const [before, after] = [
        await stateAt(tx, t, row, at - 1, { decode: decodeColumns }),
        await stateAt(tx, t, row, at, { decode: decodeColumns }),
      ];
      changed = changedRegions(t, before, after);
      for (const f of await untrusted(tx, seq, row)) changed.set(f, "whole");
    }
    out.push({ op: at as never, changed: changed as never, changedEntity: true });
  }
  return out;
}

/**
 * The writes after operation `seen` and before `op` whose item a deletion's replay judged again so
 * that it now changes the value in effect differently from its record (a corroboration that now
 * gives the value, an interval given again), as L of the conflict criterion (09-references
 * «冲突判据» ②: L's interval is the current resolved result of the item, the interval the replay of
 * a later privacy deletion re-resolved for it when the log gave that last). The records judge
 * works on hold each item as written; the source table (`base_sources`) holds its current status
 * and interval. Where an item differs, the records with the current items laid over give, by
 * operation, where it changed each field; judged as an explicit interval.
 */
export async function reresolvedChanges(
  tx: ReadTx,
  shape: TableShape,
  row: string,
  records: readonly OpRecord[],
  seen: number,
  op: number,
): Promise<ExternalChange[]> {
  const later = records.filter((r) => r.op > seen && r.op < op && "items" in r);
  if (later.length === 0) return [];
  const cur = await tx.query<{
    event_seq: unknown;
    field_id: string;
    k: number;
    status: string;
    valid_from: string | null;
    valid_to: string | null;
  }>(
    `SELECT event_seq, field_id, k, status, valid_from, valid_to FROM base_sources
     WHERE row_id = $1 AND n = 0`,
    [row],
  );
  if (cur.rows.length === 0) return [];
  const now = new Map(
    cur.rows.map((x) => [
      `${Number(x.event_seq)}/${x.field_id}/${x.k}`,
      { status: x.status as ItemStatus, valid: storedValid(x.valid_from, x.valid_to) },
    ]),
  );
  const changedOps = new Set<number>();
  const laid = records.map((r) => {
    if (!later.includes(r)) return r;
    const items = (r as { items: readonly RecordedItem[] }).items;
    let differs = false;
    const next = items.map((x) => {
      const c = now.get(`${r.event}/${x.target}/${x.k}`);
      if (c === undefined) return x;
      if (c.status === x.status && JSON.stringify(c.valid) === JSON.stringify(x.valid)) return x;
      // Only a change to how the item stands in effect: now applied, or applied over another interval.
      if (c.status !== "applied") return x;
      differs = true;
      return { ...x, status: c.status, valid: c.valid };
    });
    if (!differs) return r;
    changedOps.add(r.op);
    return { ...r, items: next } as OpRecord;
  });
  if (changedOps.size === 0) return [];
  const state = stateFromRecord(shape, laid);
  const out: ExternalChange[] = [];
  for (const m of [...changedOps].sort((a, b) => a - b)) {
    const changed = new Map<FieldId, IntervalSet | "whole">();
    for (const f of shape.fields) {
      const c = state.changedBy(m as OpNumber, f);
      if (!isNothing(c)) changed.set(f, c);
    }
    if (changed.size > 0)
      out.push({ op: m as never, changed: changed as never, changedEntity: false });
  }
  return out;
}
