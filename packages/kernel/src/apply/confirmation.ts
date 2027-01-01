// The hash of what a decision confirms (docs/zh-CN/spec/09-event-format.md §5.8 `item.resolved`
// `confirmation`): SHA-256 of the checksums of the blocks confirmed, ordered by (seq, path), joined
// by newlines. The blocks confirmed are the item's entry blocks in effect, those `pending_entries`
// holds (the ones the item's events gave that no later event of the item replaced as a group); for a
// `schema_change` item, its draft's `schema.compiled` `compiled` block.
//
// One function for both sides: the pipeline computes it before appending `item.resolved`, and apply
// computes it again from the state it applies to and checks it.

import { createHash } from "node:crypto";
import { hashText } from "../store/log-columns.ts";
import type { ReadTx } from "../store/ports.ts";
import { entriesGiven } from "./items.ts";

/** An entry block of an item: where it is, and its checksum (none: removed by a tombstone). */
export interface EntryChecksum {
  readonly seq: number;
  readonly path: string;
  readonly checksum: string | null;
}

/**
 * The confirmation hash of entry blocks: undefined when there are none (no `confirmation` block),
 * `"removed"` when one of them was removed (the block goes with it).
 */
export function confirmationHash(
  entries: readonly EntryChecksum[],
): string | "removed" | undefined {
  if (entries.length === 0) return undefined;
  if (entries.some((e) => e.checksum === null)) return "removed";
  const sorted = [...entries].sort((a, b) =>
    a.seq !== b.seq ? a.seq - b.seq : a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );
  return createHash("sha256")
    .update(sorted.map((e) => e.checksum).join("\n"), "utf8")
    .digest("hex");
}

/**
 * The blocks a decision on `item` confirms, with their checksums: a `schema_change` item's draft's
 * `compiled` block (the item has no entry blocks); any other item's entry blocks in effect.
 */
export async function confirmedChecksums(tx: ReadTx, item: string): Promise<EntryChecksum[]> {
  const r = await tx.query<{ seq: unknown; checksum: string | null }>(
    `SELECT c.seq, ${hashText("c", "checksum")} AS checksum FROM pending_items p
     JOIN log_content t ON t.path = 'target' AND t.body IS NOT NULL AND (t.body::jsonb ->> 'item') = p.id
     JOIN log_events e ON e.seq = t.seq AND e.type = 'item.created'
     JOIN schema_versions v ON v.slot_id = p.slot_id AND v.draft_id = (t.body::jsonb ->> 'draft')
     JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
     WHERE p.id = $1 AND p.type = 'schema_change'`,
    [item],
  );
  const [x] = r.rows;
  if (x !== undefined) return [{ seq: Number(x.seq), path: "compiled", checksum: x.checksum }];
  return entryChecksums(tx, item);
}

/** The entry blocks of an item in effect, with their checksums. */
export async function entryChecksums(tx: ReadTx, item: string): Promise<EntryChecksum[]> {
  const r = await tx.query<{ seq: unknown; path: string; checksum: string | null }>(
    `SELECT e.content_seq AS seq, e.content_path AS path, ${hashText("c", "checksum")} AS checksum
     FROM pending_entries e JOIN log_content c ON c.seq = e.content_seq AND c.path = e.content_path
     WHERE e.item_id = $1`,
    [item],
  );
  return r.rows.map((x) => ({ seq: Number(x.seq), path: x.path, checksum: x.checksum }));
}

/**
 * The `confirmation` blocks still there of the slot's decisions that confirmed one of `blocks`
 * (09 §5.8 `item.resolved`): a deletion that lists an entry lists the hash worked out from it
 * (§5.9 `positions`, "those that become invalid as a consequence"), since what was erased could be
 * guessed and compared with it. By the log alone, blocks pending or removed included: the entries a
 * tombstone cleared are in `pending_entries` no more, so this can be asked of a deletion carried
 * out too, by what it listed.
 */
export async function decisionsOver(
  tx: ReadTx,
  slot: string,
  blocks: readonly { readonly seq: number; readonly path: string }[],
): Promise<{ seq: number; path: string }[]> {
  return (await decisionsWithConfirmed(tx, slot, blocks)).map(({ seq, path }) => ({ seq, path }));
}

/**
 * `decisionsOver`, each with the blocks it confirmed: one pass over the slot's decisions tells, for
 * the blocks of many deletions together, whose each is.
 */
export async function decisionsWithConfirmed(
  tx: ReadTx,
  slot: string,
  blocks: readonly { readonly seq: number; readonly path: string }[],
): Promise<
  {
    seq: number;
    path: string;
    confirmed: readonly { readonly seq: number; readonly path: string }[];
  }[]
> {
  const listed = new Set(blocks.map((b) => `${b.seq} ${b.path}`));
  const decided = await tx.query<{ seq: unknown; item: string }>(
    `WITH items AS MATERIALIZED (
       SELECT DISTINCT t.body::jsonb ->> 'item' AS item
       FROM log_events e JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
       WHERE e.seq = ANY($2) AND e.type IN ('item.created', 'item.merged', 'item.refreshed')
     )
     SELECT e.seq, i.item FROM items i
       JOIN log_events e ON e.type = 'item.resolved' AND e.slot = $1
       JOIN log_content t ON t.seq = e.seq AND t.path = 'target' AND (t.body::jsonb ->> 'item') = i.item
       JOIN log_content c ON c.seq = e.seq AND c.path = 'confirmation' AND c.body IS NOT NULL
     ORDER BY e.seq`,
    [slot, [...new Set(blocks.map((b) => b.seq))]] as never,
  );
  if (decided.rows.length === 0) return [];
  const events = await tx.query<{
    seq: unknown;
    type: string;
    item: string;
    target: string;
    paths: string[];
  }>(
    `SELECT e.seq, e.type, t.body::jsonb ->> 'item' AS item, t.body AS target,
       (SELECT array_agg(c.path) FROM log_content c WHERE c.seq = e.seq) AS paths
     FROM log_events e JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
     WHERE e.slot = $1 AND e.type IN ('item.created', 'item.merged', 'item.refreshed')
       AND (t.body::jsonb ->> 'item') = ANY($2)
     ORDER BY e.seq`,
    [slot, decided.rows.map((x) => x.item)] as never,
  );
  const ofItem = Map.groupBy(events.rows, (e) => e.item);
  return decided.rows.flatMap((d) => {
    const confirmed = entriesGiven(
      (ofItem.get(d.item) ?? [])
        .filter((e) => Number(e.seq) < Number(d.seq))
        .map((e) => ({
          seq: Number(e.seq),
          type: e.type,
          target: JSON.parse(e.target),
          paths: e.paths,
        })),
    );
    return confirmed.some((x) => listed.has(`${x.seq} ${x.path}`))
      ? [{ seq: Number(d.seq), path: "confirmation", confirmed }]
      : [];
  });
}

/**
 * Of the decisions `seqs` (`item.resolved`), those that confirmed an entry a tombstone has cleared:
 * their `confirmation` is one a deletion this log has had to clear (`decisionsOver`).
 */
export async function decisionsDue(tx: ReadTx, seqs: readonly number[]): Promise<Set<number>> {
  const due = new Set<number>();
  if (seqs.length === 0) return due;
  const cleared = await tx.query<{ slot: string; seq: unknown; path: string }>(
    `WITH items AS MATERIALIZED (
       SELECT DISTINCT t.body::jsonb ->> 'item' AS item
       FROM log_events d JOIN log_content t ON t.seq = d.seq AND t.path = 'target'
       WHERE d.seq = ANY($1)
     )
     SELECT e.slot, c.seq, c.path FROM items i
       JOIN log_events e ON e.type IN ('item.created', 'item.merged', 'item.refreshed')
       JOIN log_content t ON t.seq = e.seq AND t.path = 'target' AND (t.body::jsonb ->> 'item') = i.item
       JOIN log_content c ON c.seq = e.seq AND c.removed_by IS NOT NULL`,
    [seqs] as never,
  );
  const asked = new Set(seqs);
  const bySlot = Map.groupBy(cleared.rows, (x) => x.slot);
  for (const [slot, blocks] of bySlot)
    for (const d of await decisionsOver(
      tx,
      slot,
      blocks.map((b) => ({ seq: Number(b.seq), path: b.path })),
    ))
      if (asked.has(d.seq)) due.add(d.seq);
  return due;
}
