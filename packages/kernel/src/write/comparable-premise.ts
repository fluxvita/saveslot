// Whether the values a premise saw can still be read to compare (02-integrity «The premises of a
// write», «Detection»): a mark is taken back only when they can, whether by a write, a deletion's
// confirmation or a cancellation.

import type { CompiledBaseTable } from "@fluxvita/saveslot-contract-core";
import type { PremiseScope } from "../delta/index.ts";
import { cellsOfRows, valuesEnded } from "../delta/sources.ts";
import { inErasedStretch } from "../store/erased.ts";
import type { ReadTx } from "../store/ports.ts";
import { rawContentOf } from "../store/readable-content.ts";
import { stretchesOf } from "./erased-versions.ts";

/** Whether `[from, to)` (texts of one writing; `null`: open) meets the scope's business time. */
export function meets(
  range: PremiseScope["range"],
  from: string | null,
  to: string | null,
): boolean {
  if (range === undefined) return true;
  const start = "at" in range ? range.at : range.from;
  if (to !== null && to <= start) return false;
  if ("at" in range) return from === null || from <= range.at;
  return range.to === null || from === null || from < range.to;
}

/** Whether the scope holds a field, or the row's existence, which every premise rests on. */
export const holds = (scope: PremiseScope, field: string): boolean =>
  field === "existence" ||
  scope.fields === undefined ||
  (scope.fields as readonly string[]).includes(field);

/**
 * Whether the values the row had at `ver` (where the version seen reads, ./seen-state.ts), on the
 * scope, can be read to compare: no block that gave one of its cells there (its value, its interval
 * or its existence) is cleared or listed by a pending deletion. An empty stretch has its ends from
 * the values beside it, and goes by the blocks that gave those, and by the write that took away the
 * value there was, if one did (`emptiedBy`); not by the write that first recorded it, which may
 * have been taken before `ver` already. Any other cell no contribution gave (no value, existence) goes by every contribution of the write that
 * recorded it: rather one too many not compared, which leaves a mark where it is.
 */
export async function comparable(
  tx: ReadTx,
  t: CompiledBaseTable,
  id: string,
  ver: number,
  scope: PremiseScope,
  /** Only the deletions confirmed up to this operation count. */
  upTo: number = Number.MAX_SAFE_INTEGER,
): Promise<boolean> {
  if (inErasedStretch(await stretchesOf(tx, t.id, id), ver)) return false;
  const all = (await cellsOfRows(tx, t, [id], ver, { givers: true })).get(id) ?? [];
  const cells = all.filter((c) => holds(scope, c.field_id) && meets(scope.range, c.vf, c.vt));
  const paths: { seq: number; path: string }[] = [];
  const empty = cells.filter((c) => c["giver"] == null && c.field_id !== "existence");
  const ops: number[] = empty.length === 0 ? [] : await emptiedBy(tx, t, id, ver, empty, all);
  // The block that gave a cell, as `<seq>/<path>`: a restatement has the interval as well.
  const giverOf = (c: (typeof all)[number]) => /^(\d+)\/([^#]+)/.exec(String(c["giver"] ?? ""));
  for (const c of cells) {
    let givers = [giverOf(c)];
    if (givers[0] === null && c.field_id !== "existence") {
      const beside = all.filter(
        (x) =>
          x.field_id === c.field_id &&
          ((c.vf !== null && x.vt === c.vf) || (c.vt !== null && x.vf === c.vt)),
      );
      if (beside.length > 0) givers = beside.map(giverOf);
    }
    for (const giver of givers) {
      if (giver === null) {
        ops.push(Number(c["rec_from"]));
        continue;
      }
      const [seq, path] = [Number(giver[1]), giver[2] as string];
      paths.push({ seq, path });
      if (path.startsWith("fields/")) paths.push({ seq, path: path.replace("fields", "span") });
    }
  }
  const gone = await tx.query(
    `SELECT 1 FROM (
       SELECT seq, path FROM pending_blocks WHERE deletion_seq <= $5
       UNION ALL SELECT seq, path FROM log_content WHERE removed_by IS NOT NULL) g
     WHERE (g.seq, g.path) IN (SELECT * FROM unnest($1::bigint[], $2::text[]))
       OR (g.path ~ '^(fields|span)/' AND g.seq IN (
         SELECT seq FROM log_events WHERE type = 'write.base' AND target_row = $3 AND op = ANY($4)))
     LIMIT 1`,
    [paths.map((p) => p.seq), paths.map((p) => p.path), id, ops, upTo] as never,
  );
  return gone.rows.length === 0;
}

type Cell = { readonly field_id: string; readonly vf: string | null; readonly vt: string | null };
const covers = (c: Cell, from: string | null, to: string | null): boolean =>
  (c.vf === null || (from !== null && c.vf <= from)) &&
  (c.vt === null || (to !== null && to <= c.vt));

/**
 * The writes in effect at `ver` that can have left the cells `empty` without a value: what is seen
 * there rests on a revoke as a value does on the write giving it. By piece of a stretch, each write
 * that ended a value it had, and not the last alone: one that cannot be told from a revoke of the days
 * must not hide an earlier one. Not one a deletion had taken by then, and not one that emptied
 * nothing there: where it gave a value itself (by event: a revoke of the same request did empty it),
 * where it is of other fields or other days (`touches`), or where the value went on after it, cut
 * elsewhere. A piece `all`, the row's cells at `ver`, has a value on (a constant's beside the cell it
 * was filled into) is not empty.
 */
async function emptiedBy(
  tx: ReadTx,
  t: CompiledBaseTable,
  id: string,
  ver: number,
  empty: readonly Cell[],
  all: readonly (Cell & { readonly giver?: unknown })[],
): Promise<number[]> {
  const was = await valuesEnded(tx, t, id, ver, [...new Set(empty.map((c) => c.field_id))]);
  if (was.length === 0) return [];
  /** The events of each operation still in effect at `ver`. */
  const standing = new Map<number, number[]>();
  const events = await tx.query<{ op: unknown; seq: unknown }>(
    `SELECT e.op, e.seq FROM log_events e
         WHERE e.type = 'write.base' AND e.target_row = $1 AND e.op = ANY($2)
           AND NOT EXISTS (SELECT 1 FROM pending_blocks p WHERE p.seq = e.seq AND p.deletion_seq <= $3
             AND p.path ~ '^(fields|span)/')
           AND NOT EXISTS (SELECT 1 FROM log_content c WHERE c.seq = e.seq AND c.removed_by IS NOT NULL
             AND c.path ~ '^(fields|span)/')`,
    [id, [...new Set(was.map((c) => c.ended))], ver] as never,
  );
  for (const x of events.rows) {
    const op = Number(x.op);
    standing.set(op, [...(standing.get(op) ?? []), Number(x.seq)]);
  }
  const touches = await touchedBy(tx, [...standing.values()].flat());
  const out = new Set<number>();
  for (const c of empty) {
    const inside = (p: string | null) =>
      p !== null && (c.vf === null || c.vf < p) && (c.vt === null || p < c.vt);
    const own = [...was, ...all].filter((x) => x.field_id === c.field_id);
    const cuts = [...new Set(own.flatMap((x) => [x.vf, x.vt]).filter(inside))].sort();
    const ends = [c.vf, ...cuts, c.vt];
    for (let i = 0; i + 1 < ends.length; i++) {
      const [from, to] = [ends[i] ?? null, ends[i + 1] ?? null];
      if (all.some((x) => x.giver != null && x.field_id === c.field_id && covers(x, from, to)))
        continue;
      const had = was.filter((x) => x.field_id === c.field_id && covers(x, from, to));
      for (const x of had)
        if (
          (standing.get(x.ended) ?? []).some(
            (e) => !had.some((y) => y.event === e) && touches(e, c.field_id, from, to),
          ) &&
          !had.some((y) => y.began === x.ended && y.src === x.src)
        )
          out.add(x.ended);
    }
  }
  return [...out];
}

/**
 * Whether event `seq` can have left field `field` without a value on [from, to): it has an item on
 * the field, or on the row's existence, whose days meet those. By the names of its blocks, which no
 * deletion takes away; its days where they can be read, and any where not. One that reverts or takes a
 * candidate can leave a field without a value that it gives no item for: always.
 */
async function touchedBy(
  tx: ReadTx,
  seqs: readonly number[],
): Promise<(seq: number, field: string, from: string | null, to: string | null) => boolean> {
  const blocks = await tx.query<{ seq: unknown; path: string; body: string | null }>(
    `SELECT seq, path, CASE WHEN path LIKE 'span/%' THEN body END AS body
     FROM ${rawContentOf("$1", "x.path ~ '^((fields|span|existence)/|revert$|take$)'")} c`,
    [[...seqs]] as never,
  );
  const of = new Map<number, Map<string, string | null>>();
  for (const x of blocks.rows) {
    const seq = Number(x.seq);
    of.set(seq, (of.get(seq) ?? new Map<string, string | null>()).set(x.path, x.body));
  }
  const time = (p: string | null | undefined, open: number) =>
    p === null || p === undefined ? open : Date.parse(p);
  return (seq, field, from, to) => {
    const paths = of.get(seq);
    if (paths === undefined || paths.has("revert") || paths.has("take")) return true;
    return [...paths.keys()].some((path) => {
      const item = new RegExp(`^(?:fields/(${field}/\\d+)|(existence/\\d+))$`).exec(path);
      if (item === null) return false;
      const span = JSON.parse(paths.get(`span/${item[1] ?? item[2]}`) ?? "{}") as {
        valid?: { from?: string; to?: string };
      };
      // Of other days only where both ends are told apart (a date not read as one compares as false).
      const before = time(span.valid?.to, Infinity) <= time(from, -Infinity);
      const after = time(to, Infinity) <= time(span.valid?.from, -Infinity);
      return !before && !after;
    });
  };
}
