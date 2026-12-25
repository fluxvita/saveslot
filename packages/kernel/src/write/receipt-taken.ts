// What a deletion confirmed after a write took of the content its receipt gives, for a replay of the
// receipt (04-contract «A replay after a deletion»): the operation's own blocks, the entries of the
// items it touched, and the writes its row stood on. Such content is left out and `omitted` says so
// (`deleted_content`); it is never worked out again from the state left by the deletion, which would
// tell what the first receipt did not. Paths and identities only are read here, never a body.

import type { CompiledBaseTable, OpNumber } from "@fluxvita/saveslot-contract-core";
import { CONTRIBUTION, erasedStretches, inErasedStretch } from "../store/erased.ts";
import type { ReadTx } from "../store/ports.ts";
import { READABLE_CONTENT, readableContentOf } from "../store/readable-content.ts";

/** What a deletion took of the content an operation's receipt gives. */
export interface Taken {
  /** The paths of event `seq` (one of the operation's own) that cannot be read. */
  readonly of: (seq: number) => ReadonlySet<string>;
  /** Item `item`'s entries of a group (`previous`, `impact`, …), as of the operation. */
  readonly entries: (item: string, group: string) => boolean;
}

const NONE: ReadonlySet<string> = new Set();
/** A first receipt: written in the same transaction, nothing of it is taken. */
export const NOTHING_TAKEN: Taken = { of: () => NONE, entries: () => false };

/** The unreadable paths of events `seqs` (pending, removed, or a placeholder), by event. */
async function unreadable(
  tx: ReadTx,
  seqs: readonly number[],
): Promise<Map<number, ReadonlySet<string>>> {
  const out = new Map<number, Set<string>>();
  if (seqs.length === 0) return out;
  const r = await tx.query<{ seq: unknown; path: string }>(
    `SELECT c.seq, c.path FROM ${readableContentOf("$1")} c WHERE c.body IS NULL`,
    [[...seqs]] as never,
  );
  for (const x of r.rows) {
    const s = Number(x.seq);
    out.set(s, (out.get(s) ?? new Set<string>()).add(x.path));
  }
  return out;
}

/** What deletions took of operation `op`: of its events `own`, and of items `items` as of it. */
export async function takenOf(
  tx: ReadTx,
  op: OpNumber,
  own: readonly number[],
  items: readonly string[],
): Promise<Taken> {
  const events =
    items.length === 0
      ? []
      : (
          await tx.query<{ seq: unknown; item: string }>(
            `SELECT e.seq, t.body::jsonb ->> 'item' AS item
             FROM log_events e JOIN log_content t ON t.seq = e.seq AND t.path = 'target' AND t.body IS NOT NULL
             WHERE e.type IN ('item.created', 'item.merged', 'item.refreshed') AND e.op <= $2
               AND (t.body::jsonb ->> 'item') = ANY($1)`,
            [[...items], op] as never,
          )
        ).rows.map((x) => ({ seq: Number(x.seq), item: x.item }));
  const lost = await unreadable(tx, [...new Set([...own, ...events.map((e) => e.seq)])]);
  // By item and group. An event before the last one that gives a group counts too: which entries an
  // item had is not told apart from what it had before, and leaving out more is the safe side.
  const cut = new Set<string>();
  for (const e of events)
    for (const p of lost.get(e.seq) ?? NONE) cut.add(`${e.item} ${p.split("/")[0]}`);
  return {
    of: (seq) => lost.get(seq) ?? NONE,
    entries: (item, group) => cut.has(`${item} ${group}`),
  };
}

/**
 * The writes on row `id` up to operation `op` of which a deletion confirmed after `op`, and not
 * cancelled, took a contribution (its `write.base` event numbers). One confirmed before `op` is
 * none: the first receipt was made on the state it left.
 */
export async function takenWrites(
  tx: ReadTx,
  t: CompiledBaseTable,
  id: string,
  op: OpNumber,
): Promise<ReadonlySet<number>> {
  const r = await tx.query<{ seq: unknown; path: string }>(
    `SELECT e.seq, c.path FROM log_events e JOIN log_content c ON c.seq = e.seq
     WHERE e.type = 'write.base' AND e.target_table = $1 AND e.target_row = $2 AND e.op <= $3
       AND ((SELECT max(p.deletion_seq) FROM pending_blocks p WHERE p.seq = c.seq AND p.path = c.path) > $3
         OR (c.removed_by IS NOT NULL AND COALESCE(
           (SELECT d.confirmed_seq FROM ${READABLE_CONTENT} k JOIN deletions d
              ON d.id = k.body::jsonb ->> 'deletion'
            WHERE k.seq = c.removed_by AND k.path = 'target'), c.removed_by) > $3))`,
    [t.id, id, op],
  );
  return new Set(
    r.rows
      .filter((x) => CONTRIBUTION.test(x.path) || x.path.startsWith("existence/"))
      .map((x) => Number(x.seq)),
  );
}

/** What carrying out deletions did to a row's version table, as it reads at an operation. */
export interface ErasedThere {
  /** The operation is inside a stretch erased: no cell of then is left. */
  readonly at: boolean;
  /**
   * The operations deletions carried out since gave the row as its version in place of the one it
   * had (03-deletion «The version table when a deletion is executed»: a stretch erased up to the
   * confirmation c leaves the cells there opened at c, though the confirmation may have given the
   * row no version). The row's version read as one of these is not known to be the one of then.
   */
  readonly moved: ReadonlySet<number>;
}

/** Of the rows `ids`, those whose version table a deletion carried out changed for operation `op`. */
export async function erasedFor(
  tx: ReadTx,
  t: CompiledBaseTable,
  ids: readonly string[],
  op: OpNumber,
): Promise<ReadonlyMap<string, ErasedThere>> {
  const by = await erasedStretches(tx, t.id, ids);
  if (by.size === 0) return new Map();
  const since = await tx.query<{ c: unknown }>(
    `SELECT d.confirmed_seq AS c FROM log_events e
     JOIN ${READABLE_CONTENT} k ON k.seq = e.seq AND k.path = 'target' AND k.body IS NOT NULL
     JOIN deletions d ON d.id = k.body::jsonb ->> 'deletion'
     WHERE e.type = 'deletion.executed' AND e.seq > $1`,
    [op],
  );
  const carried = new Set(since.rows.map((x) => Number(x.c)));
  return new Map(
    [...by].map(([id, stretches]) => [
      id,
      {
        at: inErasedStretch(stretches, op),
        moved: new Set(stretches.map((s) => Number(s.to)).filter((c) => c <= op && carried.has(c))),
      },
    ]),
  );
}
