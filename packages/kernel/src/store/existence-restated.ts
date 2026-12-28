// What a deletion's replay said last of the items on whether a row or entity exists (03-deletion
// «Definition of the result of a deletion»): it may turn one that brought the record back into a
// revoke, or the reverse. Read by the items in effect (apply/row-items.ts) and by a timeline.

import type { JsonValue, Seq } from "@fluxvita/saveslot-contract-core";
import type { ReadTx } from "./ports.ts";

type Obj = Readonly<Record<string, JsonValue>>;

/**
 * The latest restatement that says what it is (not one as dropped) of each existence item of events
 * `events` (`<event>/<k>`) of slot `slot`, of the deletion confirmations not cancelled and the
 * cancellations before `before` (all, when absent). A restatement of existence gives no content
 * block (`given_seq` stays null), so the source table does not say where it is.
 *
 * Read by the row's slot, as apply.ts reads a deletion's own restatements: the index
 * `log_events_slot (slot, seq)` does not hold the event type, so the read walks the slot's events
 * before `before` (all of them, when absent) and keeps its deletion confirmations and cancellations,
 * whose `restated/*` blocks it then reads and parses. Its cost grows with the slot's events and its
 * deletions' restatements, not with the other slots'. A deletion restates only items of its own
 * slot's events, so no other is missed.
 */
export async function lastExistenceRestated(
  tx: ReadTx,
  slot: string | null,
  events: readonly number[],
  before?: Seq,
): Promise<Map<string, Obj>> {
  const out = new Map<string, Obj>();
  if (events.length === 0 || slot === null) return out;
  const r = await tx.query<{ body: string }>(
    `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
     WHERE e.slot = $1 AND e.type IN ('deletion.confirmed', 'deletion.cancelled')
       AND c.path LIKE 'restated/%' AND c.body IS NOT NULL
       AND (c.body::jsonb ->> 'event')::bigint = ANY($2)
       ${before === undefined ? "" : "AND e.seq < $3"}
       AND NOT (e.type = 'deletion.confirmed'
         AND e.seq IN (SELECT confirmed_seq FROM deletions WHERE state = 'cancelled'))
     ORDER BY e.seq, c.path`,
    (before === undefined
      ? [slot, [...new Set(events)]]
      : [slot, [...new Set(events)], before]) as never,
  );
  for (const x of r.rows) {
    const b = JSON.parse(x.body) as Obj;
    // As dropped, it says that the item counts no more, not whether it was a restore or a revoke.
    if (!("existence" in b) || b["status"] === "dropped") continue;
    out.set(`${b["event"] as number}/${b["existence"] as number}`, b);
  }
  return out;
}
