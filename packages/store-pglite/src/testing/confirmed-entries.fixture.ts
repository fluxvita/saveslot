// The `confirmation` blocks a list of positions has to have (09-event-format §5.8 `item.resolved`,
// §5.9 `positions`), worked out apart from the delete operation's code: not by following which entries
// an item's events leave it, but from the hash itself. It is over the checksums of the entries
// confirmed, so the entries it gives back are the ones it was made over.

import { createHash } from "node:crypto";
import type { ReadTx } from "@fluxvita/saveslot-kernel";

interface Entry {
  readonly seq: number;
  readonly path: string;
  readonly checksum: string;
}

const hashOf = (entries: readonly Entry[]): string =>
  createHash("sha256")
    .update(
      [...entries]
        .sort((a, b) => a.seq - b.seq || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
        .map((e) => e.checksum)
        .join("\n"),
      "utf8",
    )
    .digest("hex");

/** Every way to take, of each group of entries (`current`, a candidate, …), those from some event on. */
function* sets(groups: readonly (readonly Entry[])[]): Generator<Entry[]> {
  const [first, ...rest] = groups;
  if (first === undefined) {
    yield [];
    return;
  }
  const from = [...new Set(first.map((e) => e.seq)), Number.POSITIVE_INFINITY];
  for (const more of sets(rest))
    for (const at of from) yield [...first.filter((e) => e.seq >= at), ...more];
}

/**
 * `<seq> confirmation` of each decision whose hash is there and was made over one of `positions`, in
 * log order. Throws on a hash no set of its item's entries gives: one of them was cleared and the
 * hash was not, or this does not know how the entries came to be.
 */
export async function confirmationsOver(
  tx: ReadTx,
  positions: readonly { readonly seq: number; readonly path: string }[],
): Promise<string[]> {
  const listed = new Set(positions.map((p) => `${p.seq} ${p.path}`));
  const decided = await tx.query<{ seq: unknown; item: string; hash: string }>(
    `SELECT e.seq, t.body::jsonb ->> 'item' AS item, c.body::jsonb ->> 'hash' AS hash
     FROM log_events e JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
       JOIN log_content c ON c.seq = e.seq AND c.path = 'confirmation' AND c.body IS NOT NULL
     WHERE e.type = 'item.resolved' ORDER BY e.seq`,
  );
  const out: string[] = [];
  for (const d of decided.rows) {
    const r = await tx.query<{ seq: unknown; path: string; checksum: string | null }>(
      `SELECT c.seq, c.path, COALESCE(c.checksum_text, encode(c.checksum, 'hex')) AS checksum
       FROM log_events e JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
         JOIN log_content c ON c.seq = e.seq
       WHERE e.type IN ('item.created', 'item.merged', 'item.refreshed') AND e.seq < $2
         AND t.body::jsonb ->> 'item' = $1
         AND c.path ~ '^((candidates|current|previous|proposed|impact|matched)/|scope_valid$)'
       UNION ALL
       -- A change of the tables has no entries: what is confirmed is its draft as compiled.
       SELECT c.seq, c.path, COALESCE(c.checksum_text, encode(c.checksum, 'hex'))
       FROM log_events e JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
         JOIN log_events f ON f.type = 'schema.compiled' AND f.seq < $2
         JOIN log_content ft ON ft.seq = f.seq AND ft.path = 'target'
           AND ft.body::jsonb ->> 'draft_id' = t.body::jsonb ->> 'draft'
         JOIN log_content c ON c.seq = f.seq AND c.path = 'compiled'
       WHERE e.type = 'item.created' AND t.body::jsonb ->> 'item' = $1
       ORDER BY seq, path`,
      [d.item, Number(d.seq)] as never,
    );
    const groups = new Map<string, Entry[]>();
    for (const x of r.rows) {
      if (x.checksum === null) continue;
      // Candidates are replaced one by one, any other group whole.
      const g = x.path.startsWith("candidates/") ? x.path : (x.path.split("/")[0] as string);
      const e = { seq: Number(x.seq), path: x.path, checksum: x.checksum };
      groups.set(g, [...(groups.get(g) ?? []), e]);
    }
    let over: Entry[] | undefined;
    for (const s of sets([...groups.values()]))
      if (s.length > 0 && hashOf(s) === d.hash) {
        over = s;
        break;
      }
    if (over === undefined)
      throw new Error(`no set of the entries of ${d.item} gives the hash at ${Number(d.seq)}`);
    if (over.some((e) => listed.has(`${e.seq} ${e.path}`)))
      out.push(`${Number(d.seq)} confirmation`);
  }
  return out;
}
