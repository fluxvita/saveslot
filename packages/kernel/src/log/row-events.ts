// The events of one row or entity, with their blocks, as its writes' replay reads them. What tells
// until when a deletion can be cancelled (../pending/cancellable-until.ts) reads the same ones.

import type { ItemId, JsonValue, OpNumber, Seq } from "@fluxvita/saveslot-contract-core";
import type { ReadTx } from "../store/ports.ts";
import { rawContentOf, readableContentOf } from "../store/readable-content.ts";

/** A stored event, parsed: its header fields this mapping reads, and its blocks by path. */
export interface StoredEvent {
  readonly header: {
    readonly type: string;
    readonly seq: Seq;
    readonly op?: OpNumber;
    /** Read only for an event that gives a row's items again (`givenIn`). */
    readonly v?: number;
  };
  readonly blocks: Readonly<Record<string, unknown>>;
}

/** How `rowEvents` reads the log's blocks. */
export interface RowEventsOptions {
  /**
   * Read the blocks pending deletions list, as stored (default: read no more, 09 §5.9). Only a
   * deletion's or a cancellation's replay passes it: it replays the row from every contribution,
   * those other pending deletions list included (each deletion lists its own in full), and a
   * cancellation those of the deletion it cancels. Every call passing it is named in
   * content-readers.test.ts.
   */
  readonly includePendingDeletionBlocks?: boolean;
  /**
   * Of an operation's head event, read only the blocks outside `ops/` and those of the row's own
   * ops (`ops/<i>/…`, `i` from the row's `write.base` of that operation): a row written by a
   * request of many ops does not read every op's blocks (#500). A head with no `write.base` of the
   * row, or with one that has no `op_index` (written by a `resolve`), is read whole. For a caller that reads only its own ops of a head (`decodeRecords`).
   */
  readonly ownOpsOnly?: boolean;
}

/**
 * The blocks of the events given, by their sequence numbers, as everything but a deletion's replay
 * reads them: `log_content`'s primary key `(seq, path)` finds them, so the cost is the events' blocks,
 * not the log's. (Joined with `log_events` on another column instead, the planner scans the whole of
 * `log_content`.) Blocks a deletion cleared, and blocks a pending deletion lists, are left out. In the
 * order of sequence number and path, as the log's own read (./log.ts `readEvents`): a receipt
 * takes its objects' key order from its blocks' order, and a replayed receipt gives the first one's
 * (04-contract §14), whatever order the database would scan them in.
 */
export const BLOCKS_OF_EVENTS_SQL = `SELECT seq, path, body FROM ${readableContentOf("$1")} c WHERE body IS NOT NULL ORDER BY seq, path COLLATE "C"`;

/**
 * The events `where` selects, in order, with their blocks. `paths`: read only the blocks outside
 * `ops/` and those whose `<seq>|<path>` is `LIKE` one of them (`RowEventsOptions.ownOpsOnly`).
 */
export async function eventsAt(
  tx: ReadTx,
  where: string,
  args: readonly unknown[],
  o: RowEventsOptions = {},
  paths?: readonly string[],
): Promise<StoredEvent[]> {
  const heads = await tx.query<{ seq: unknown; type: string; op: unknown }>(
    `SELECT seq, type, op FROM log_events WHERE ${where} ORDER BY seq`,
    args as never,
  );
  if (heads.rows.length === 0) return [];
  const seqs = heads.rows.map((h) => Number(h.seq));
  const only =
    paths === undefined
      ? undefined
      : `x.path NOT LIKE 'ops/%' OR (x.seq::text || '|' || x.path) LIKE ANY(CAST($2 AS text[]))`;
  const blocks = await tx.query<{ seq: unknown; path: string; body: string | null }>(
    o.includePendingDeletionBlocks === true
      ? `SELECT seq, path, body FROM ${rawContentOf("$1", only)} c WHERE body IS NOT NULL ORDER BY seq, path COLLATE "C"`
      : only === undefined
        ? BLOCKS_OF_EVENTS_SQL
        : `SELECT seq, path, body FROM ${readableContentOf("$1", only)} c WHERE body IS NOT NULL ORDER BY seq, path COLLATE "C"`,
    (paths === undefined ? [seqs] : [seqs, [...paths]]) as never,
  );
  const by = new Map<number, Record<string, unknown>>();
  for (const b of blocks.rows) {
    const s = Number(b.seq);
    const m = by.get(s) ?? Object.create(null);
    m[b.path] = JSON.parse(b.body as string) as JsonValue;
    by.set(s, m);
  }
  return heads.rows.map((h) => ({
    header: {
      type: h.type,
      seq: Number(h.seq) as Seq,
      op: Number(h.op) as OpNumber,
    },
    blocks: by.get(Number(h.seq)) ?? {},
  }));
}

/**
 * The events `decodeRecords` reads for a row or entity: its `write.base` and pending item events,
 * the head events of those operations, and the `item.resolved` events on its items (a decision
 * that writes nothing has no event on the row).
 */
export async function rowEvents(
  tx: ReadTx,
  table: string,
  row: string,
  o: RowEventsOptions = {},
): Promise<StoredEvent[]> {
  const rowOwn = await eventsAt(
    tx,
    "target_table = $1 AND target_row = $2 AND type IN ('write.base', 'item.created')",
    [table, row],
    o,
  );
  const items = [
    ...new Set(
      rowOwn
        .filter((e) => e.header.type === "item.created")
        .map((e) => (e.blocks["target"] as { item: ItemId }).item),
    ),
  ];
  // Joins and resolutions of the row's items: their target names the item, not the row.
  // TODO(index): a lookup of an item's events without reading their targets.
  // A whole slot's deletion cancelled since closed the slot's open items at its confirmation and
  // its cancellation opened them again by its `restored_items`, no item event (09-event-format
  // «Deleting a whole slot»): the two cancel out, and its `item.superseded` events are none of
  // the row's, as if there had been no such deletion (03-deletion «Deleting a whole slot»). One
  // still pending, or carried out, leaves no slot to read a row of.
  const onItems =
    items.length === 0
      ? []
      : await eventsAt(
          tx,
          `type IN ('item.merged', 'item.refreshed', 'item.superseded', 'item.resolved') AND seq IN (SELECT c.seq FROM log_content c
             WHERE c.path = 'target' AND c.body IS NOT NULL AND (c.body::jsonb ->> 'item') = ANY($1))
             AND NOT EXISTS (SELECT 1 FROM deletions d WHERE d.kind = 'slot' AND d.state = 'cancelled'
               AND d.confirmed_seq = log_events.op)`,
          [items],
          o,
        );
  const ops = [
    ...new Set(
      [...rowOwn, ...onItems]
        .filter(
          (e) =>
            e.header.type === "write.base" ||
            e.header.type === "item.created" ||
            e.header.type === "item.merged",
        )
        .map((e) => e.header.op),
    ),
  ];
  // A head's own ops: the op index of each `write.base` of the row in that operation. One with no
  // `op_index` (a `resolve` writes it, 09 §5.7 `write.base`) names no op: that head is read whole.
  const own = new Map<number, Set<number> | "whole">();
  if (o.ownOpsOnly === true)
    for (const e of rowOwn)
      if (e.header.type === "write.base") {
        const i = (e.blocks["target"] as { op_index?: number } | undefined)?.op_index;
        const op = e.header.op ?? e.header.seq;
        const had = own.get(op);
        if (i === undefined || had === "whole") own.set(op, "whole");
        else own.set(op, (had ?? new Set<number>()).add(i));
      }
  const paths =
    o.ownOpsOnly === true
      ? ops.flatMap((op) => {
          const is = op === undefined ? undefined : own.get(op);
          return is === undefined || is === "whole"
            ? [`${op}|%`]
            : [...is].map((i) => `${op}|ops/${i}/%`);
        })
      : undefined;
  const heads = ops.length === 0 ? [] : await eventsAt(tx, "seq = ANY($1)", [ops], o, paths);
  const all = new Map<number, StoredEvent>();
  for (const e of [...rowOwn, ...onItems, ...heads]) all.set(e.header.seq, e);
  return [...all.values()].sort((a, b) => a.header.seq - b.header.seq);
}
