// Until when a deletion can be cancelled (03-deletion «Cancelling a deletion and the grace period»):
// its own grace period, or the end of that of another deletion of one of its rows, if sooner. Once
// a deletion is carried out on a row, no other deletion of that row is cancelled
// (write/deletion-row.ts `executedOn`, `executed_deletion_on_row`). Rows are told as that refusal
// tells them: by the events a deletion's `positions` point at.

import type { Instant, ItemId } from "@fluxvita/saveslot-contract-core";
import type { ReadTx } from "../store/ports.ts";
import { rawContentOf } from "../store/readable-content.ts";

/** Until when, and the other deletion that ends it sooner than the grace period does, if one does. */
export interface CancellableUntil {
  readonly until: Instant;
  readonly by?: ItemId;
  /** The other deletions still pending on one of the rows, the first carried out first. */
  readonly others: readonly ItemId[];
}

/**
 * Until when a deletion that touches `rows` (IDs of rows and entities) and is carried out at
 * `dueAt` can be cancelled, as things stand: a deletion cancelled since no longer counts. `except`:
 * the deletion itself, once confirmed.
 */
export async function cancellableUntil(
  tx: ReadTx,
  d: {
    readonly slot: string;
    readonly rows: Iterable<string>;
    readonly dueAt: Instant;
    readonly except?: string;
  },
): Promise<CancellableUntil> {
  const rows = new Set(d.rows);
  const pending = await tx.query<{ id: string; due_at: string; seq: unknown }>(
    `SELECT d.id, d.due_at, d.confirmed_seq AS seq FROM deletions d
       JOIN log_events e ON e.seq = d.confirmed_seq
       WHERE e.slot = $1 AND d.kind = 'privacy' AND d.state = 'pending' AND d.id <> $2
       ORDER BY d.confirmed_seq`,
    [d.slot, d.except ?? ""],
  );
  if (pending.rows.length === 0 || rows.size === 0) return { until: d.dueAt, others: [] };
  // A position on a head event counts for every row its operation wrote; one on an item's event,
  // for the row the item is on: the events the replay of a row reads (write/reads.ts `rowEvents`).
  const touching = await tx.query<{ deletion: unknown }>(
    `WITH at AS (
       SELECT DISTINCT c.seq AS deletion, CAST(p.value ->> 'seq' AS bigint) AS seq
         FROM ${rawContentOf("$1", "x.path = 'positions'")} c,
              LATERAL jsonb_array_elements(c.body::jsonb) p
         WHERE c.body IS NOT NULL
     ), named AS (
       SELECT at.deletion, e.seq, e.op, e.type, e.target_row FROM at JOIN log_events e ON e.seq = at.seq
     )
     SELECT DISTINCT n.deletion FROM named n WHERE n.target_row = ANY($2)
     UNION
     SELECT DISTINCT n.deletion FROM named n JOIN log_events w ON w.op = n.op
       WHERE n.seq = n.op AND w.target_row = ANY($2)
     UNION
     SELECT DISTINCT n.deletion FROM named n
       JOIN log_content t ON t.seq = n.seq AND t.path = 'target' AND t.body IS NOT NULL
       JOIN pending_items i ON i.id = t.body::jsonb ->> 'item'
       WHERE n.type LIKE 'item.%' AND i.target_row = ANY($2)`,
    [pending.rows.map((x) => Number(x.seq)), [...rows]] as never,
  );
  const on = new Set(touching.rows.map((x) => Number(x.deletion)));
  const others = pending.rows
    .filter((x) => on.has(Number(x.seq)))
    .sort((a, b) => Date.parse(a.due_at) - Date.parse(b.due_at));
  const first = others[0];
  return {
    until: d.dueAt,
    ...(first !== undefined && Date.parse(first.due_at) < Date.parse(d.dueAt)
      ? { until: first.due_at as Instant, by: first.id as ItemId }
      : {}),
    others: others.map((x) => x.id as ItemId),
  };
}
