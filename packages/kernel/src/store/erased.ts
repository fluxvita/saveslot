// The stretches of record time a tombstone erases from the rows it touches (03-deletion
// «The version table when a deletion is executed»): which rows a deletion touches and from which operation, worked out from
// metadata blocks only (the confirmation's `positions`, the events' `target`s and
// `results/*/target`s), so that live and replayed stores agree; and the stretches recorded
// (`erased_stretches`), for the tombstone's apply, the reads and the write path.

import type { Seq } from "@fluxvita/saveslot-contract-core";
import type { ReadTx } from "./ports.ts";
import { givesItemsAgain } from "./restating.ts";

/** A row or entity a deletion touches, and o: the first operation of its stretch. */
export interface TouchedRow {
  /** The base table's ID. */
  readonly table: string;
  /** Row or entity ID. */
  readonly row: string;
  readonly o: Seq;
}

/** The blocks of a `write.base` that are a contribution's ("the rows or entities touched"): only these touch its row. */
export const CONTRIBUTION = /^(?:(?:fields|sources|literal|span)\/f\d+\/\d+|span\/existence\/\d+)$/;

/**
 * Whether a deletion carried out lists, in its `deletion.executed`'s `positions`, a block of one of
 * the events `seqs` (a row's). The criterion a deletion's replay refuses a row by
 * (`executed_deletion_on_row`): a block its tombstone cleared can no longer be read.
 */
export async function executedTouching(tx: ReadTx, seqs: readonly number[]): Promise<boolean> {
  if (seqs.length === 0) return false;
  const on = new Set(seqs);
  const r = await tx.query<{ positions: string }>(
    `SELECT p.body AS positions FROM log_events e
       JOIN log_content p ON p.seq = e.seq AND p.path = 'positions' AND p.body IS NOT NULL
     WHERE e.type = 'deletion.executed'`,
  );
  return r.rows.some((x) =>
    (JSON.parse(x.positions) as { seq: number }[]).some((q) => on.has(q.seq)),
  );
}

/**
 * The rows and entities deletion `confirmed` (its `deletion.confirmed`'s seq, c) touches, each with
 * o ("the rows or entities touched", "the start o"): a row is touched when the confirmation's `positions` list a contribution block of a
 * `write.base` on it; o is the earliest such write's operation, or earlier, the operation of a
 * deletion confirmation or cancellation E whose `restated/*` blocks it lists, when E lists the row
 * in its `results/<k>/target` or touches it by the first rule itself (a cancellation as the deletion it cancels);
 * and of a `values.resettled` whose `restated/*` it lists, when that lists the row in its `rows/<k>`;
 * and of a schema switch whose constants on the row's table (`backfill/<t>/…`) it lists, whichever
 * row they are of: a replay finds the block cleared, and nothing else says it. Not on a row whose
 * first `write.base` came after the switch: it was not there to be filled.
 * Only rows with `o < c`. Sorted by table, then row.
 */
export async function touchedByDeletion(
  tx: ReadTx,
  confirmed: Seq,
): Promise<{ readonly c: Seq; readonly rows: readonly TouchedRow[] }> {
  return { c: confirmed, rows: await touchedBy(tx, await positionsAt(tx, confirmed), confirmed) };
}

/** The positions a deletion's event lists. */
async function positionsAt(tx: ReadTx, seq: number): Promise<{ seq: number; path: string }[]> {
  const r = await tx.query<{ body: string | null }>(
    "SELECT body FROM log_content WHERE seq = $1 AND path = 'positions'",
    [seq],
  );
  return JSON.parse(r.rows[0]?.body ?? "[]") as { seq: number; path: string }[];
}

/**
 * The same for a deletion not confirmed yet, from the positions it would list and the seq c it would
 * be confirmed at: what its preview says will lose a stretch of history.
 */
export async function touchedBy(
  tx: ReadTx,
  listed: readonly { readonly seq: number; readonly path: string }[],
  c: Seq,
): Promise<readonly TouchedRow[]> {
  /** The rows a list of positions touches by the first rule, with the earliest write's operation on each. */
  const byContribution = async (positions: readonly { seq: number; path: string }[]) => {
    const seqs = [...new Set(positions.filter((p) => CONTRIBUTION.test(p.path)).map((p) => p.seq))];
    const out = new Map<string, { table: string; row: string; o: number }>();
    if (seqs.length === 0) return out;
    const r = await tx.query<{ op: unknown; target_table: string; target_row: string }>(
      `SELECT COALESCE(op, seq) AS op, target_table, target_row FROM log_events
       WHERE type = 'write.base' AND seq = ANY($1)`,
      [seqs] as never,
    );
    for (const x of r.rows) {
      const key = `${x.target_table}\u0000${x.target_row}`;
      const op = Number(x.op);
      const was = out.get(key);
      if (was === undefined || op < was.o)
        out.set(key, { table: x.target_table, row: x.target_row, o: op });
    }
    return out;
  };
  const touched = await byContribution(listed);
  // The start o's second half: the events whose restatements the deletion lists.
  const restatedIn = [
    ...new Set(listed.filter((p) => p.path.startsWith("restated/")).map((p) => p.seq)),
  ];
  if (restatedIn.length > 0 && touched.size > 0) {
    const ev = await tx.query<{ seq: unknown; type: string; op: unknown }>(
      `SELECT e.seq, e.type, COALESCE(e.op, e.seq) AS op FROM log_events e
       WHERE e.seq = ANY($1) AND ${givesItemsAgain("e")}`,
      [restatedIn] as never,
    );
    for (const e of ev.rows) {
      const seq = Number(e.seq);
      const results = await tx.query<{ body: string | null }>(
        "SELECT body FROM log_content WHERE seq = $1 AND (path LIKE 'results/%/target' OR path LIKE 'rows/%')",
        [seq],
      );
      const inResults = new Set(
        results.rows.flatMap((x) => {
          if (x.body === null) return [];
          const t = JSON.parse(x.body) as { table: string; row?: string; entity?: string };
          return [`${t.table}\u0000${t.row ?? t.entity}`];
        }),
      );
      // A cancellation touches by the first rule as the deletion it cancels: that deletion's positions.
      let ownSeq = seq;
      if (e.type === "deletion.cancelled") {
        const t = await tx.query<{ confirmed_seq: unknown }>(
          `SELECT d.confirmed_seq FROM log_content c JOIN deletions d
             ON d.id = (c.body::jsonb ->> 'deletion')
           WHERE c.seq = $1 AND c.path = 'target' AND c.body IS NOT NULL`,
          [seq],
        );
        const cancelled = t.rows[0]?.confirmed_seq;
        if (cancelled == null) throw new Error(`no deletion the cancellation ${seq} cancels`);
        ownSeq = Number(cancelled);
      }
      const itsOwn = await byContribution(await positionsAt(tx, ownSeq));
      for (const [key, x] of touched) {
        if (inResults.has(key) || itsOwn.has(key)) x.o = Math.min(x.o, Number(e.op));
      }
    }
  }
  // The switches whose constants it lists, by the tables those are on.
  const filled = new Map<number, Set<string>>();
  for (const p of listed) {
    const table = /^backfill\/([^/]+)\//.exec(p.path)?.[1];
    if (table !== undefined) filled.set(p.seq, (filled.get(p.seq) ?? new Set()).add(table));
  }
  if (filled.size > 0 && touched.size > 0) {
    const switches = await tx.query<{ seq: unknown; op: unknown }>(
      "SELECT seq, COALESCE(op, seq) AS op FROM log_events WHERE seq = ANY($1)",
      [[...filled.keys()]] as never,
    );
    for (const x of touched.values()) {
      const mine = switches.rows.filter((e) => filled.get(Number(e.seq))?.has(x.table));
      if (mine.length === 0) continue;
      const first = await tx.query<{ seq: unknown }>(
        `SELECT min(seq) AS seq FROM log_events
         WHERE type = 'write.base' AND target_table = $1 AND target_row = $2`,
        [x.table, x.row],
      );
      for (const e of mine)
        if (Number(first.rows[0]?.seq) < Number(e.seq)) x.o = Math.min(x.o, Number(e.op));
    }
  }
  return [...touched.values()]
    .filter((x) => x.o < c)
    .map((x) => ({ table: x.table, row: x.row, o: x.o as Seq }))
    .sort((a, b) => (a.table < b.table ? -1 : a.table > b.table ? 1 : a.row < b.row ? -1 : 1));
}

/** One erased stretch of a row's record time: [from, to) is [o, c). */
export interface ErasedStretch {
  readonly from: Seq;
  readonly to: Seq;
}

/** The erased stretches of rows `ids` of table `table`, by row, each sorted by `to`. */
export async function erasedStretches(
  tx: ReadTx,
  table: string,
  ids: readonly string[],
): Promise<Map<string, ErasedStretch[]>> {
  const out = new Map<string, ErasedStretch[]>();
  if (ids.length === 0) return out;
  const r = await tx.query<{ row_id: string; rec_from: unknown; rec_to: unknown }>(
    `SELECT row_id, rec_from, rec_to FROM erased_stretches
     WHERE table_id = $1 AND row_id = ANY($2) ORDER BY row_id, rec_to`,
    [table, [...ids]] as never,
  );
  for (const x of r.rows) {
    const s = { from: Number(x.rec_from) as Seq, to: Number(x.rec_to) as Seq };
    out.set(x.row_id, [...(out.get(x.row_id) ?? []), s]);
  }
  return out;
}

/** Whether operation `op` falls in one of `stretches` (o ≤ op < c). */
export const inErasedStretch = (stretches: readonly ErasedStretch[], op: number): boolean =>
  stretches.some((s) => s.from <= op && op < s.to);
