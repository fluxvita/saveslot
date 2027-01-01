// The blocks carried-out deletions of earlier versions had to clear and did not (03-deletion
// «Clearing what earlier versions left»), of every kind: one more kind is one more finder here.
// `log.verify` lists them (`left_blocks`), `values.repair` clears them (../ops/clear-left.ts), and
// `saveslot server tenant check-left` counts the tenants that have some.
//
// Not one of them: the `summary` of a deletion cancelled since. Earlier versions worked its hash out
// over derived groups too, and nothing in the log tells theirs from this version's, which holds
// nothing of them (decision record clear-what-earlier-deletions-left.md).
//
// Not listed: a block a pending deletion lists, which that one clears, and the blocks of a slot
// whose deletion as a whole is pending, which clears them all.

import type { Seq } from "@fluxvita/saveslot-contract-core";
import { decisionsOver } from "../apply/confirmation.ts";
import type { ReadTx } from "../store/ports.ts";
import { keysLeftBehind } from "./left-keys.ts";

export interface LeftBlock {
  readonly seq: Seq;
  readonly path: string;
  /**
   * `group_key`: a derived table's group key, the text itself; `decision`: the `confirmation` of a
   * decided item, a hash.
   */
  readonly kind: "group_key" | "decision";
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
export async function blocksLeftBehind(tx: ReadTx): Promise<LeftBlock[]> {
  const deletions = await executed(tx);
  if (deletions.length === 0) return [];
  const left = new Map<string, LeftBlock>();
  const add = (b: LeftBlock) => {
    const at = `${b.seq} ${b.path}`;
    if (!left.has(at)) left.set(at, b);
  };
  for (const { seq, path, slot, deletion } of await keysLeftBehind(tx))
    add({ seq, path, kind: "group_key", slot, deletion });
  for (const d of deletions)
    for (const { seq, path } of await decisionsOver(tx, d.slot, d.positions))
      add({ seq: seq as Seq, path, kind: "decision", slot: d.slot, deletion: d.id });
  if (left.size === 0) return [];
  const pending = await tx.query<{ seq: unknown; path: string }>(
    "SELECT seq, path FROM pending_blocks WHERE seq = ANY($1)",
    [[...left.values()].map((b) => b.seq)] as never,
  );
  for (const p of pending.rows) left.delete(`${Number(p.seq)} ${p.path}`);
  const closing = await tx.query<{ slot: string }>(
    "SELECT slot_id AS slot FROM deletions WHERE kind = 'slot' AND state = 'pending'",
  );
  const closed = new Set(closing.rows.map((x) => x.slot));
  return [...left.values()]
    .filter((b) => !closed.has(b.slot))
    .sort((a, b) => a.seq - b.seq || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
