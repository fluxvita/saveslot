// The deletion confirmations and cancellations a write missed, as L of the conflict criterion
// (03-data-model/09-references-conflict-sync «冲突判据» ②, L's interval): for each such event on the
// row or entity after the version the write saw, where it changed each field's value, read from the
// version table just before the event and at it, as the event recorded it, not recomputed. Where
// that record is not to be trusted (a block of the event's results for the row and field is listed
// by a pending deletion), the field counts as changed whole. Where the change can no longer be told
// (the event in record time a carried-out deletion erased, or a block of its record cleared by one),
// the write is refused, as one that missed a carried-out deletion is (07-scope-v1 §3.4). Only
// identities and intervals leave this module: the values compared stay inside.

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
import type { ExternalChange, ItemStatus, OpRecord, RecordedItem } from "../judge/model.ts";
import { decodeColumns } from "../request/index.ts";
import { erasedStretches, inErasedStretch } from "../store/erased.ts";
import type { ReadTx } from "../store/ports.ts";
import type { Interval, IntervalSet } from "../time/interval.ts";
import { WriteError } from "./errors.ts";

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
async function untrusted(
  tx: ReadTx,
  seq: number,
  row: string,
): Promise<{ fields: Set<FieldId>; cleared: boolean; existence: boolean }> {
  const r = await tx.query<{ field: string; cleared: boolean }>(
    `SELECT DISTINCT split_part(f.path, '/', 4) AS field, f.removed_by IS NOT NULL AS cleared
     FROM log_content t
     JOIN log_content f ON f.seq = t.seq
       AND f.path LIKE 'results/' || split_part(t.path, '/', 2) || '/fields/%'
     WHERE t.seq = $1 AND t.path LIKE 'results/%/target' AND t.body IS NOT NULL
       AND (t.body::jsonb ->> 'row' = $2 OR t.body::jsonb ->> 'entity' = $2)
       AND (f.removed_by IS NOT NULL
            OR EXISTS (SELECT 1 FROM pending_blocks p WHERE p.seq = f.seq AND p.path = f.path))`,
    [seq, row],
  );
  // The existence block alone makes no field whole; whether it is listed is told apart.
  const e = await tx.query(
    `SELECT 1 FROM log_content t
     JOIN log_content x ON x.seq = t.seq
       AND x.path = 'results/' || split_part(t.path, '/', 2) || '/existence'
     WHERE t.seq = $1 AND t.path LIKE 'results/%/target' AND t.body IS NOT NULL
       AND (t.body::jsonb ->> 'row' = $2 OR t.body::jsonb ->> 'entity' = $2)
       AND EXISTS (SELECT 1 FROM pending_blocks p WHERE p.seq = x.seq AND p.path = x.path)
     LIMIT 1`,
    [seq, row],
  );
  return {
    fields: new Set(r.rows.map((x) => x.field as FieldId)),
    cleared: r.rows.some((x) => x.cleared === true),
    existence: e.rows.length > 0,
  };
}

/**
 * A write that missed deletion event `seq` whose change can no longer be told: refused as a write
 * that missed a carried-out deletion is (07-scope-v1 §3.4), the deletion named.
 */
async function refuseMissed(tx: ReadTx, seq: number, param: string): Promise<never> {
  const target = await tx.query<{ body: string | null }>(
    "SELECT body FROM log_content WHERE seq = $1 AND path = 'target'",
    [seq],
  );
  const b = target.rows[0]?.body;
  const deletion = b === null || b === undefined ? undefined : JSON.parse(b)["deletion"];
  throw new WriteError(
    "internal",
    "the row or entity was changed by a deletion after the version this write saw: read it again and write with the ver read",
    {
      reason: "not_implemented",
      param: `${param}/ver`,
      ...(typeof deletion === "string" ? { deletions: [deletion] } : {}),
    },
  );
}

/**
 * The deletion events on row `row` of table `t` after operation `seen` and before `op`, as the
 * judgement's external changes: every confirmation or cancellation whose results name the row
 * (one that only restated it changes nothing, unless its record is not to be trusted). `changed`
 * is where each field's value changed, `"whole"` where a pending deletion lists its record. Where
 * the event lies in record time a carried-out deletion erased, or a block of its record was cleared
 * by one, the write is refused instead.
 */
export async function deletionExternalChanges(
  tx: ReadTx,
  t: CompiledBaseTable,
  row: string,
  seen: number,
  op: number,
  param: string,
): Promise<ExternalChange[]> {
  const events = await tx.query<{ seq: unknown; op: unknown; outcome: string | null }>(
    `SELECT DISTINCT e.seq, e.op, c.body::jsonb ->> 'outcome' AS outcome FROM log_events e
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
    // Where the event's record lies in record time a carried-out deletion erased, or a block of
    // it was cleared by one, where it changed the value can no longer be told: judging it as L
    // then is not in this version (07-scope-v1 §3.4), and the write is refused.
    // A `sources_changed` event changed no value and is told without the state before it.
    if (x.outcome !== "sources_changed" && inErasedStretch(erased, at))
      await refuseMissed(tx, seq, param);
    const listed = await untrusted(tx, seq, row);
    if (listed.cleared) await refuseMissed(tx, seq, param);
    // The values did not change (09-event-format §5.9 `outcome` `sources_changed`): no interval,
    // told from the event's metadata alone.
    const changed: Map<FieldId, IntervalSet | "whole"> =
      x.outcome === "sources_changed"
        ? new Map()
        : changedRegions(
            t,
            await stateAt(tx, t, row, at - 1, { decode: decodeColumns }),
            await stateAt(tx, t, row, at, { decode: decodeColumns }),
          );
    for (const f of listed.fields) changed.set(f, "whole");
    out.push({
      op: at as never,
      changed: changed as never,
      changedEntity: true,
      ...(listed.existence ? { existenceListed: true as const } : {}),
    });
  }
  return out;
}

/**
 * The writes after operation `seen` and before `op` whose item a deletion's replay judged again
 * into standing in effect otherwise than its record says (a corroboration now giving the value, an
 * interval given again), for judging them as L (09-references-conflict-sync «冲突判据», L's
 * interval: the current resolved result). The records judge works on hold each item as written;
 * the source table (`base_sources`) holds its current status and interval. An item now in effect
 * (applied) that differs is laid over its record; one the replay took out of effect is not, and is
 * judged as its record says (more candidates, never fewer). Absent when there is none.
 */
export async function rejudgedOf(
  tx: ReadTx,
  row: string,
  records: readonly OpRecord[],
  seen: number,
  op: number,
): Promise<{ records: OpRecord[]; ops: OpNumber[] } | undefined> {
  if (!records.some((r) => r.op > seen && r.op < op && "items" in r)) return undefined;
  const now = await currentItems(tx, row);
  const ops: OpNumber[] = [];
  const laid = records.map((r) => {
    if (!(r.op > seen && r.op < op && "items" in r)) return r;
    let differs = false;
    const items = (r.items as readonly RecordedItem[]).map((x) => {
      const c = now.get(`${r.event}/${x.target}/${x.k}`);
      if (c === undefined || c.status !== "applied") return x;
      if (c.status === x.status && JSON.stringify(c.valid) === JSON.stringify(x.valid)) return x;
      differs = true;
      return { ...x, status: c.status, valid: c.valid };
    });
    if (!differs) return r;
    ops.push(r.op);
    return { ...r, items } as OpRecord;
  });
  return ops.length === 0 ? undefined : { records: laid, ops };
}

/**
 * Whether an item of any operation on the row stands in the source table otherwise than its record
 * says (a deletion's replay judged it again: its status or its interval). Judging a write reads the
 * state it saw, and the current one where it takes no-ops, from the records as written, not as
 * re-judged; a write that missed a pending deletion on such a row is refused (07-scope-v1 §3.4).
 */
export async function rejudgedOnRow(
  tx: ReadTx,
  row: string,
  records: readonly OpRecord[],
): Promise<boolean> {
  const before = records.filter((r) => "items" in r);
  if (before.length === 0) return false;
  const now = await currentItems(tx, row);
  return before.some((r) =>
    (r as { items: readonly RecordedItem[] }).items.some((x) => {
      const c = now.get(`${r.event}/${x.target}/${x.k}`);
      return (
        c !== undefined &&
        (c.status !== x.status || JSON.stringify(c.valid) !== JSON.stringify(x.valid))
      );
    }),
  );
}

/** The items in effect on row `row` as the source table holds them, by `<event>/<target>/<k>`. */
async function currentItems(
  tx: ReadTx,
  row: string,
): Promise<Map<string, { status: ItemStatus; valid: IntervalSet }>> {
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
  return new Map(
    cur.rows.map((x) => [
      `${Number(x.event_seq)}/${x.field_id}/${x.k}`,
      { status: x.status as ItemStatus, valid: storedValid(x.valid_from, x.valid_to) },
    ]),
  );
}
