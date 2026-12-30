// What a deletion lists of the rows it takes nothing from (09-event-format.md §3.5): a block about
// such a row is listed only where it rests on a contribution to a row the deletion does take
// something from (a duplicate it matched, a premise's days). For the tests of deleting by source:
// `../testing/filled-constants.fixture.ts` asks it of each deletion it confirms.

import type { ReadTx } from "@fluxvita/saveslot-kernel";

interface Listed {
  readonly seq: number;
  readonly path: string;
  readonly type: string;
  readonly row: string | null;
  readonly body: string | null;
}

/** The row block `x` is about; undefined: none, or an operation's head, whose request cites the source. */
async function rowOf(tx: ReadTx, x: Listed): Promise<string | undefined> {
  if (x.row !== null) return x.row;
  const one = async (sql: string, p: readonly unknown[]) =>
    (await tx.query<{ row: string | null }>(sql, p as never)).rows[0]?.row ?? undefined;
  if (x.path.startsWith("backfill/") && x.body !== null) return JSON.parse(x.body).entity;
  if (x.path.startsWith("restated/") && x.body !== null)
    return one("SELECT target_row AS row FROM log_events WHERE seq = $1", [
      JSON.parse(x.body).event,
    ]);
  const result = /^results\/\d+\//.exec(x.path);
  if (result !== null)
    return one(
      `SELECT COALESCE(body::jsonb ->> 'entity', body::jsonb ->> 'row') AS row
       FROM log_content WHERE seq = $1 AND path = $2`,
      [x.seq, `${result[0]}target`],
    );
  if (x.type.startsWith("item."))
    return one(
      `SELECT i.target_row AS row FROM log_content t
       JOIN pending_items i ON i.id = t.body::jsonb ->> 'item' WHERE t.seq = $1 AND t.path = 'target'`,
      [x.seq],
    );
  return undefined;
}

/**
 * The blocks the last deletion confirmed lists (`<seq> <path>`) of a row it takes nothing from and
 * that rest on no row it does take something from. The rows are told by the writes citing its
 * sources, not by what the deletion says of itself. Asked right after the confirmation, while the
 * blocks are there.
 */
export async function listedOfOtherRows(tx: ReadTx): Promise<string[]> {
  const listed = (
    await tx.query<Listed>(
      `SELECT e.seq, x.path, e.type, e.target_row AS row, c.body
       FROM (SELECT (p.value ->> 'seq')::bigint AS seq, p.value ->> 'path' AS path
             FROM log_content l CROSS JOIN LATERAL jsonb_array_elements(l.body::jsonb) p
             WHERE l.path = 'positions' AND l.seq =
               (SELECT max(seq) FROM log_events WHERE type = 'deletion.confirmed')) x
         JOIN log_events e ON e.seq = x.seq
         LEFT JOIN log_content c ON c.seq = x.seq AND c.path = x.path
       ORDER BY e.seq, x.path`,
    )
  ).rows.map((x) => ({ ...x, seq: Number(x.seq) }));
  const sources = new Set(
    listed.filter((x) => x.type === "source.recorded").map((x) => Number(x.seq)),
  );
  const taken = new Set<string>();
  for (const x of (
    await tx.query<{ row: string; body: string }>(
      `SELECT e.target_row AS row, c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
       WHERE e.type = 'write.base' AND c.body IS NOT NULL
         AND (c.path LIKE 'sources/%' OR c.path IN ('op_sources', 'valid_sources'))`,
    )
  ).rows) {
    const cited = JSON.parse(x.body) as (number | { source?: number })[];
    if (cited.some((s) => sources.has(typeof s === "number" ? s : (s.source ?? -1))))
      taken.add(x.row);
  }
  const out: string[] = [];
  for (const x of listed) {
    const row = await rowOf(tx, x);
    if (row === undefined || taken.has(row)) continue;
    const on = await tx.query<{ row: string | null }>(
      `SELECT DISTINCT w.target_row AS row FROM block_deps d JOIN log_events w ON w.seq = d.dep_event
       WHERE d.seq = $1 AND d.path = $2 AND w.type = 'write.base'`,
      [x.seq, x.path] as never,
    );
    if (!on.rows.some((w) => w.row !== null && taken.has(w.row))) out.push(`${x.seq} ${x.path}`);
  }
  return out;
}
