// What was said last of a slot's items after they were written: the `restated/<k>` blocks of its
// `deletion.confirmed` and `deletion.cancelled` events (09-event-format «Which items are restated»)
// and of its `values.resettled` events (§5.14), which give an item's content again.
// Of the items on whether a row or entity exists (03-deletion «Definition of the result of a
// deletion»), one that brought the record back may be turned into a revoke, or the reverse. Read by
// the items in effect (apply/row-items.ts) and by a timeline.

import type { JsonValue, Seq } from "@fluxvita/saveslot-contract-core";
import type { ReadTx } from "./ports.ts";
import { READABLE_CONTENT } from "./readable-content.ts";
import { givesItemsAgain } from "./restating.ts";

type Obj = Readonly<Record<string, JsonValue>>;

/** A `restated/<k>` block, and the event it is of. */
export interface RestatedBlock {
  readonly seq: number;
  /** The event's `v`: with 1 a value is in the shape of the item's own event, else of this one. */
  readonly v: number;
  readonly body: Obj;
}

/**
 * The restatements of the items of events `events` of slot `slot`, in log order, by the deletion
 * confirmations not cancelled, the cancellations and the `values.resettled` before `before` (all, when absent): as stored,
 * or those a read may show (`readable`). `cancelledSince`: confirmations (by `seq`) cancelled only
 * after the moment asked of, whose restatements counted then.
 *
 * Read by the row's slot, as apply.ts reads a deletion's own restatements: the index
 * `log_events_slot (slot, seq)` does not hold the event type, so the read walks the slot's events
 * before `before` (all of them, when absent) and keeps those of these three types,
 * whose `restated/*` blocks it then reads and parses. Its cost grows with the slot's events and its
 * deletions' restatements, not with the other slots'. A deletion restates only items of its own
 * slot's events, so no other is missed.
 */
export async function restatedIn(
  tx: ReadTx,
  readable: boolean,
  slot: string | null,
  events: readonly number[],
  before?: Seq,
  cancelledSince: readonly number[] = [],
): Promise<RestatedBlock[]> {
  const since = [...new Set(cancelledSince)].map((x) => String(Number(x))).join(", ");
  if (events.length === 0 || slot === null) return [];
  const r = await tx.query<{ seq: unknown; v: unknown; body: string }>(
    `SELECT e.seq, e.header::jsonb ->> 'v' AS v, c.body FROM log_events e
     ${readable ? `JOIN ${READABLE_CONTENT}` : "JOIN log_content"} c ON c.seq = e.seq
     WHERE e.slot = $1 AND ${givesItemsAgain("e")}
       AND c.path LIKE 'restated/%' AND c.body IS NOT NULL
       AND (c.body::jsonb ->> 'event')::bigint = ANY($2)
       ${before === undefined ? "" : "AND e.seq < $3"}
       AND NOT (e.type = 'deletion.confirmed'
         AND e.seq IN (SELECT confirmed_seq FROM deletions WHERE state = 'cancelled')${
           since === "" ? "" : ` AND e.seq NOT IN (${since})`
         })
     ORDER BY e.seq, c.path`,
    (before === undefined
      ? [slot, [...new Set(events)]]
      : [slot, [...new Set(events)], before]) as never,
  );
  return r.rows.map((x) => ({
    seq: Number(x.seq),
    v: Number(x.v),
    body: JSON.parse(x.body) as Obj,
  }));
}

/** By `<event>/<k>`, the latest of `blocks` that says whether an existence item revokes or restores. */
export function lastExistence(blocks: readonly RestatedBlock[]): Map<string, Obj> {
  const out = new Map<string, Obj>();
  for (const { body: b } of blocks) {
    // As dropped, it says that the item counts no more, not whether it was a restore or a revoke.
    if (!("existence" in b) || b["status"] === "dropped") continue;
    out.set(`${b["event"] as number}/${b["existence"] as number}`, b);
  }
  return out;
}

/**
 * The latest restatement that says what it is (not one as dropped) of each existence item of events
 * `events` (`<event>/<k>`) of slot `slot`, before `before`. A restatement of existence gives no
 * content block (`given_seq` stays null), so the source table does not say where it is.
 */
export const lastExistenceRestated = async (
  tx: ReadTx,
  slot: string | null,
  events: readonly number[],
  before?: Seq,
): Promise<Map<string, Obj>> => lastExistence(await restatedIn(tx, false, slot, events, before));

/**
 * The restatements of the items of events `events` of slot `slot` a read may show, in log order:
 * none that a pending deletion lists or one carried out cleared. An item's own restatements rest on
 * it (09 «Computed content is its own block, with `deps`»), so those of a deleted item are never
 * among them.
 */
export const readableRestated = (
  tx: ReadTx,
  slot: string,
  events: readonly number[],
): Promise<RestatedBlock[]> => restatedIn(tx, true, slot, events);
