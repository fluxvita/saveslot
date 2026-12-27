// The write side of a row's erased stretches (the decision record
// docs/zh-CN/process/decisions/version-table-after-erasure.md §7): a tombstone removes a touched
// row's version cells over [o, c), so in that stretch which operations were the row's versions and
// which changed it are told from event heads and metadata blocks alone, the same live and replayed.
//
// - The operations in a stretch that touched the row (§7, first point): its `write.base`s (by their
//   `target`, whether they took effect, corroborated, became candidates or await confirmation) and
//   the deletion confirmations and cancellations that changed it (`deletionChanges`), and the
//   `values.resettled` that list it (`resettledOn`).
// - The operations in a stretch after a given one that changed the row (§7, second point): its
//   `write.base`s, but for one whose contribution blocks on the row were all removed, and the
//   deletions and the `values.resettled` that changed it.

import type { Seq } from "@fluxvita/saveslot-contract-core";
import {
  type ErasedStretch,
  erasedStretches,
  inErasedStretch,
  touchedByDeletion,
} from "../store/erased.ts";
import type { ReadTx } from "../store/ports.ts";
import { rawContentOf, taskKnown, taskOfOperation } from "../store/readable-content.ts";
import { deletionChanges, resettledOn, rowChangedSince, rowTable } from "./reads.ts";

export type { ErasedStretch };

/**
 * The blocks of a `write.base` that are a contribution item's on its row (§1): a field item's, an
 * interval's `span`, and an existence item's own `existence/<k>`. The last is metadata, never
 * removed: a whole revoke, and the undo of one, have no `span/existence/<k>` (event format §5.7),
 * so it is what makes such a write in the stretch a change. Not `store/erased.ts`' pattern, which
 * lists only the blocks a deletion can list.
 */
const CONTRIBUTION =
  /^(?:(?:fields|sources|literal|span)\/f\d+\/\d+|span\/existence\/\d+|existence\/\d+)$/;

/** A row's erased stretches, sorted by `to` (none: nothing erased). */
export async function stretchesOf(
  tx: ReadTx,
  table: string,
  row: string,
): Promise<readonly ErasedStretch[]> {
  return (await erasedStretches(tx, table, [row])).get(row) ?? [];
}

/** The row's `write.base`s with an operation in one of `stretches`: operation and seq. */
async function basesIn(
  tx: ReadTx,
  table: string,
  row: string,
  stretches: readonly ErasedStretch[],
): Promise<{ op: number; seq: number }[]> {
  if (stretches.length === 0) return [];
  const lo = Math.min(...stretches.map((s) => s.from));
  const hi = Math.max(...stretches.map((s) => s.to));
  const r = await tx.query<{ op: unknown; seq: unknown }>(
    `SELECT COALESCE(op, seq) AS op, seq FROM log_events
     WHERE type = 'write.base' AND target_table = $1 AND target_row = $2
       AND COALESCE(op, seq) >= $3 AND COALESCE(op, seq) < $4`,
    [table, row, lo, hi],
  );
  return r.rows
    .map((x) => ({ op: Number(x.op), seq: Number(x.seq) }))
    .filter((x) => inErasedStretch(stretches, x.op));
}

/**
 * The deletions in one of `stretches`, after `after`, that changed the row (`deletionChanges`), or,
 * with `listed`, whose results list it whatever the outcome (a version of the row, not a change).
 * From `s.from - 1`, so that a deletion at the start o counts: it cannot be reached in this version.
 * o is the earliest of the `write.base` events a later deletion lists on the row and of an earlier
 * deletion event on it (03-deletion «The version table when a deletion is executed»), so o is a deletion only when every listed
 * write came after that deletion; a deletion on a row with an operation after its earliest
 * deletion event is refused (`ops_after_deletion`), and one on a row an executed deletion touched
 * too (`executed_deletion_on_row`). Kept for when those refusals go.
 */
async function deletionsIn(
  tx: ReadTx,
  row: string,
  stretches: readonly ErasedStretch[],
  after: number,
  listed = false,
): Promise<number[]> {
  const out: number[] = [];
  for (const s of stretches) {
    if (s.to <= after + 1) continue;
    for (const d of await deletionChanges(tx, row, Math.max(after, s.from - 1), s.to, listed))
      out.push(d.op);
  }
  return out;
}

/** The `values.resettled` in one of `stretches`, after `after`, that list the row. */
async function resettledIn(
  tx: ReadTx,
  row: string,
  stretches: readonly ErasedStretch[],
  after: number,
): Promise<number[]> {
  const out: number[] = [];
  for (const s of stretches)
    if (s.to > after + 1)
      for (const x of await resettledOn(tx, row, Math.max(after, s.from - 1), s.to)) out.push(x.op);
  return out;
}

/**
 * The operations in the row's erased stretches that touched it (§7, first point): a `ver` of one of
 * these is the row's, whatever became of the write; another operation in a stretch is not. A
 * deletion confirmation or cancellation in a stretch is one when its results list the row, whatever
 * the outcome (01-objects «The version mark ver»): one that only swapped a giver opened a cell before the
 * execution and was a version then; whether it changed the row is `changesIn`'s. And each stretch's
 * end c, the deletion confirmation that touched the row: a touched row's `ver` is at least c after
 * the execution, and c is a version of it even where no cell of the row is left to hold it (a row
 * that no write creates any longer, revoked whole: the execution erases every cell of it before c
 * and opens none at c).
 */
export async function touchedIn(
  tx: ReadTx,
  table: string,
  row: string,
  stretches: readonly ErasedStretch[],
): Promise<Set<number>> {
  if (stretches.length === 0) return new Set();
  const out = new Set((await basesIn(tx, table, row, stretches)).map((b) => b.op));
  for (const s of stretches) out.add(s.to);
  for (const op of await deletionsIn(tx, row, stretches, -1, true)) out.add(op);
  for (const op of await resettledIn(tx, row, stretches, -1)) out.add(op);
  // A deletion confirmation in a stretch that touched the row by its positions (the rule the
  // stretches themselves are worked out by), its results listing it or not: on a row revoked
  // before and after it, a giver swapped is not listed, and `apply` opened a cell all the same.
  for (const s of stretches) {
    const confirmations = await tx.query<{ seq: unknown }>(
      `SELECT seq FROM log_events WHERE type = 'deletion.confirmed' AND seq >= $1 AND seq < $2`,
      [s.from, s.to],
    );
    for (const x of confirmations.rows) {
      const seq = Number(x.seq);
      if (out.has(seq)) continue;
      const { rows } = await touchedByDeletion(tx, seq as Seq);
      if (rows.some((r) => r.table === table && r.row === row)) out.add(seq);
    }
  }
  return out;
}

/**
 * The operations in the row's erased stretches after `after` that changed it (§7, second point):
 * a `write.base` on it, but for one whose contribution blocks on the row were all removed (by this
 * deletion or an earlier one; only block paths and whether each is removed are read), a deletion
 * that changed it, and a `values.resettled` that lists it.
 */
export async function changesIn(
  tx: ReadTx,
  table: string,
  row: string,
  stretches: readonly ErasedStretch[],
  after: number,
): Promise<number[]> {
  if (stretches.length === 0) return [];
  const bases = (await basesIn(tx, table, row, stretches)).filter((b) => b.op > after);
  const out: number[] = [];
  if (bases.length > 0) {
    const r = await tx.query<{ seq: unknown; path: string; removed: boolean }>(
      // Block paths and whether each was removed, never a body, by `log_content`'s key, one event at a
      // time (`rawContentOf`): a removed block reads as removed, not as absent.
      `SELECT seq, path, removed_by IS NOT NULL AS removed FROM ${rawContentOf("$1")} c`,
      [bases.map((b) => b.seq)] as never,
    );
    const kept = new Set(
      r.rows.filter((x) => CONTRIBUTION.test(x.path) && !x.removed).map((x) => Number(x.seq)),
    );
    for (const b of bases) if (kept.has(b.seq)) out.push(b.op);
  }
  out.push(...(await deletionsIn(tx, row, stretches, after)));
  out.push(...(await resettledIn(tx, row, stretches, after)));
  return out.sort((x, y) => x - y);
}

/** The stretch `op` falls in, if any. */
export const stretchOf = (
  stretches: readonly ErasedStretch[],
  op: number,
): ErasedStretch | undefined => stretches.find((s) => s.from <= op && op < s.to);

/**
 * Where the row's cells are readable again after operation `op` inside its stretches: the end of
 * the union of the stretches holding it, followed from stretch to stretch while the end found lies
 * in another (two deletions' stretches overlap: [10, 19) and [13, 20) give 20). `undefined` when no
 * stretch holds `op`.
 */
export function readableAfter(stretches: readonly ErasedStretch[], op: number): number | undefined {
  let end = stretchOf(stretches, op)?.to;
  if (end === undefined) return undefined;
  for (let s = stretchOf(stretches, end); s !== undefined; s = stretchOf(stretches, end))
    end = s.to;
  return end;
}

/**
 * Whether the row changed after operation `seen` (§7, second point): outside its erased stretches
 * by its cells (`rowChangedSince`: a deletion that did not change it aside), inside them by
 * `changesIn`. `versions`: the row's versions in its current version table.
 */
export async function rowChangedAfter(
  tx: ReadTx,
  table: string,
  row: string,
  versions: ReadonlySet<number>,
  stretches: readonly ErasedStretch[],
  seen: number,
): Promise<boolean> {
  if (await rowChangedSince(tx, versions, row, seen)) return true;
  return (await changesIn(tx, table, row, stretches, seen)).length > 0;
}

/**
 * The latest operation in one of the row's erased stretches at which `actor` wrote it under the
 * call's task (§7, fourth point): a `write.base` on the row, whatever became of it, with its head's
 * actor and task block (one whose task block is not readable does not count, as for any fallback).
 * The fallback does not guess what such a write saw: when it is later than what the caller read and
 * than its own writes outside the stretches, the write is refused `read_first`.
 */
export async function ownWriteInStretch(
  tx: ReadTx,
  row: string,
  actor: string,
  task: string | null,
): Promise<number | undefined> {
  const table = await rowTable(tx, row);
  if (table === undefined) return undefined;
  const stretches = await stretchesOf(tx, table, row);
  if (stretches.length === 0) return undefined;
  const r = await tx.query<{ op: unknown }>(
    `SELECT COALESCE(b.op, b.seq) AS op FROM log_events b JOIN log_events h ON h.seq = COALESCE(b.op, b.seq)
     WHERE b.type = 'write.base' AND b.target_table = $1 AND b.target_row = $2
       AND h.actor = $3 AND ${taskKnown("h.seq")}
       AND ${taskOfOperation("h.seq")} IS NOT DISTINCT FROM $4::text`,
    [table, row, actor, task],
  );
  const ops = r.rows.map((x) => Number(x.op)).filter((op) => inErasedStretch(stretches, op));
  return ops.length === 0 ? undefined : Math.max(...ops);
}
