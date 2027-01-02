// The blocks carried-out deletions of earlier versions had to clear and did not (03-deletion
// «Clearing what earlier versions left»), of every kind: one more kind is one more finder here.
// `log.verify` lists them (`left_blocks`), `values.repair` clears them (../ops/clear-left.ts), and
// `saveslot server tenant check-left` counts the tenants that have some.
//
// Not listed: a block a pending deletion lists, which that one clears, and the blocks of a slot
// whose deletion as a whole is pending, which clears them all.

import type { Seq } from "@fluxvita/saveslot-contract-core";
import { decisionsWithConfirmed } from "../apply/confirmation.ts";
import type { ReadTx } from "../store/ports.ts";
import { keysLeftBehind } from "./left-keys.ts";
import { type KeptSummary, summariesLeftBehind } from "./left-summaries.ts";

export interface LeftBlock {
  readonly seq: Seq;
  readonly path: string;
  /**
   * `group_key`: a derived table's group key, the text itself; `decision`: the `confirmation` of a
   * decided item, a hash; `summary`: a cancelled deletion's, a hash too (./left-summaries.ts).
   */
  readonly kind: "group_key" | "decision" | "summary";
  /** The slot, by ID. */
  readonly slot: string;
  /** The first deletion carried out that had to list it. */
  readonly deletion: string;
}

interface Executed {
  readonly id: string;
  readonly slot: string;
  readonly positions: readonly { readonly seq: number; readonly path: string }[];
}

/** The deletions by source carried out, in the order confirmed, with what each listed. */
async function executed(tx: ReadTx): Promise<Executed[]> {
  const r = await tx.query<{ id: string; slot: string; body: string | null }>(
    `SELECT d.id, e.slot, p.body
     FROM deletions d JOIN log_events e ON e.seq = d.confirmed_seq
       LEFT JOIN log_content p ON p.seq = d.confirmed_seq AND p.path = 'positions'
     WHERE d.state = 'executed' AND d.kind <> 'slot' ORDER BY d.confirmed_seq`,
  );
  return r.rows.map((x) => ({
    id: x.id,
    slot: x.slot,
    positions: JSON.parse(x.body ?? "[]") as { seq: number; path: string }[],
  }));
}

/** The blocks left, over the whole log, as of now, in log order. */
export const blocksLeftBehind = async (tx: ReadTx): Promise<readonly LeftBlock[]> =>
  (await leftBehind(tx)).left;

/** The same, with those that are not to be cleared (./left-summaries.ts). */
export async function leftBehind(
  tx: ReadTx,
): Promise<{ readonly left: readonly LeftBlock[]; readonly kept: readonly KeptSummary[] }> {
  const deletions = await executed(tx);
  if (deletions.length === 0) return { left: [], kept: [] };
  const left = new Map<string, LeftBlock>();
  const add = (b: LeftBlock) => {
    const at = `${b.seq} ${b.path}`;
    if (!left.has(at)) left.set(at, b);
  };
  for (const { seq, path, slot, deletion } of await keysLeftBehind(tx))
    add({ seq, path, kind: "group_key", slot, deletion });
  const summaries = await summariesLeftBehind(tx);
  for (const b of summaries.left) add({ ...b, kind: "summary" });
  // One pass over a slot's decisions, for all its deletions together.
  for (const [slot, ofSlot] of Map.groupBy(deletions, (d) => d.slot)) {
    /** By block: the first of the deletions that listed it, as its place among them. */
    const first = new Map<string, number>();
    ofSlot.forEach((d, i) => {
      for (const p of d.positions)
        if (!first.has(`${p.seq} ${p.path}`)) first.set(`${p.seq} ${p.path}`, i);
    });
    const listed = ofSlot.flatMap((d) => d.positions);
    for (const { seq, path, confirmed } of await decisionsWithConfirmed(tx, slot, listed)) {
      const by = Math.min(
        ...confirmed.map((c) => first.get(`${c.seq} ${c.path}`) ?? Number.POSITIVE_INFINITY),
      );
      const { id } = ofSlot[by] as Executed;
      add({ seq: seq as Seq, path, kind: "decision", slot, deletion: id });
    }
  }
  if (left.size === 0 && summaries.kept.length === 0) return { left: [], kept: [] };
  const pending = await tx.query<{ seq: unknown; path: string }>(
    "SELECT seq, path FROM pending_blocks WHERE seq = ANY($1)",
    [[...left.values()].map((b) => b.seq)] as never,
  );
  for (const p of pending.rows) left.delete(`${Number(p.seq)} ${p.path}`);
  const closing = await tx.query<{ slot: string }>(
    "SELECT slot_id AS slot FROM deletions WHERE kind = 'slot' AND state = 'pending'",
  );
  const closed = new Set(closing.rows.map((x) => x.slot));
  return {
    left: [...left.values()]
      .filter((b) => !closed.has(b.slot))
      .sort((a, b) => a.seq - b.seq || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
    kept: summaries.kept.filter((b) => !closed.has(b.slot)),
  };
}
