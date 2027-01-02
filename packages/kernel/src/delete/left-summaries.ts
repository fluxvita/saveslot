// The `summary` of cancelled deletions whose hash an earlier version worked out over derived groups
// too, their keys and checksums (03-deletion «Clearing what earlier versions left»; decision record
// clear-summaries-of-cancelled-deletions.md). Once what it covers is deleted, the hash is what is left of it.
//
// Nothing in a confirmation says which way its hash was worked out. So it is worked out again the way
// this version does, from the log as of the confirmation (`affectedAsOf`): one that comes out the same
// covers no content. All that goes into it is metadata, which no deletion clears: a deletion carried
// out since does not change what comes out. A dependent row's version is the exception: the plan took
// it from the row's version table, whose cells such a deletion, a dropped field or a dropped table
// takes. It was the operation of one of the row's writes, a deletion or cancellation that touched it,
// or 0: each is tried, and one that comes out the same covers no content.
//
// That one comes out otherwise does not show that an earlier version wrote it: what is worked out
// here may be wrong, or not enough be known. It is cleared only where the log shows that one did: it
// was confirmed before `RECORDED_APART`, and none before it is of the newer way (as after a clock
// set back). Any other is only told of (`untold`), and never cleared.
//
// Only of a deletion whose operation has derived writes: without them the earlier way covers no
// content either. And only once a deletion confirmed later was carried out that took a write, from
// before it, of a table those derived tables read: judged by the table, so one may be found of which
// nothing was deleted. Clearing it costs nothing.
//
// `kept`: one that is not to be cleared. The confirmation is a head event, and a row whose items its
// operation opened or joined counts it among its own events (../write/reads.ts `rowEvents`): with a
// block of it listed by a deletion carried out, nothing could be deleted from that row any more
// (`executed_deletion_on_row`), in any version. Cleared once one was carried out on that row.
//
// Reads metadata and the hashes, never content. Cost: one query when there is no such deletion;
// else a few reads for each.

import type { Seq } from "@fluxvita/saveslot-contract-core";
import { CONTRIBUTION, executedTouching } from "../store/erased.ts";
import type { ReadTx } from "../store/ports.ts";
import { givesItemsAgain } from "../store/restating.ts";
import { recordedHash } from "./affected-set.ts";

/** A `summary` left: where it is, its slot, and the first deletion carried out it is left of. */
export interface LeftSummary {
  readonly seq: Seq;
  readonly path: "summary";
  readonly slot: string;
  readonly deletion: string;
}

/** One not cleared: `row_deletable`, as above; `untold`: nothing shows that it covers content. */
export interface KeptSummary extends LeftSummary {
  readonly why: "row_deletable" | "untold";
}

/** What the hash in the log covers. */
type Affected = Parameters<typeof recordedHash>[0];

/** The same as far as the log tells: of each dependent row, the versions it may have been at. */
interface AsOf {
  readonly affected: Omit<Affected, "dependents">;
  /** The latest first: the one it was at, unless its version table had less. */
  readonly dependents: readonly { readonly id: string; readonly lasts: readonly number[] }[];
}

/**
 * When the code that leaves the derived groups out of the hash came to be (merged then, first
 * released in 0.7.3): a confirmation recorded before it is of an earlier version. By its event's `at`,
 * which never goes backward in a log (09-event-format «2.1 Fields»).
 */
export const RECORDED_APART = Date.parse("2027-01-01T07:26:54.000Z");

/** How many combinations of the dependent rows' versions are tried. */
const TRIED = 4096;

/** Whether `hash` is what this version works out over `x`, at some version of each dependent row. */
function coversNoContent({ affected, dependents }: AsOf, hash: string): boolean {
  if (dependents.length === 0) return recordedHash(affected) === hash;
  const all = dependents.reduce((n, d) => Math.min(TRIED, n * d.lasts.length), 1);
  for (let n = 0; n < all; n++) {
    let rest = n;
    const at = dependents.map(({ id, lasts }) => {
      const last = lasts[rest % lasts.length] as number;
      rest = Math.floor(rest / lasts.length);
      return { id, last };
    });
    if (recordedHash({ ...affected, dependents: at }) === hash) return true;
  }
  return false;
}

/** Each cancelled deletion to be looked at, with its hash. */
async function candidates(tx: ReadTx) {
  const r = await tx.query<{
    seq: unknown;
    slot: string;
    at: string;
    hash: string;
    deletion: string;
  }>(
    `WITH d AS (
       SELECT x.confirmed_seq AS seq, e.slot, e.header::jsonb ->> 'at' AS at, c.body::jsonb ->> 'hash' AS hash
       FROM deletions x JOIN log_events e ON e.seq = x.confirmed_seq
         JOIN log_content c ON c.seq = x.confirmed_seq AND c.path = 'summary' AND c.body IS NOT NULL
       WHERE x.state = 'cancelled' AND x.kind <> 'slot'
     ), reads AS (
       SELECT DISTINCT d.seq, r.base_table_id AS "table" FROM d
         JOIN log_events w ON w.op = d.seq AND w.type = 'write.derived'
         JOIN derived_reads r ON r.derived_seq = w.seq
     ), took AS (
       SELECT x.id, x.confirmed_seq, b.target_table AS "table", min(b.seq) AS first
       FROM deletions x
         JOIN log_content p ON p.seq = x.confirmed_seq AND p.path = 'positions' AND p.body IS NOT NULL
         CROSS JOIN LATERAL jsonb_array_elements(p.body::jsonb) q
         JOIN log_events b ON b.seq = (q ->> 'seq')::bigint AND b.type = 'write.base'
       WHERE x.state = 'executed' AND x.kind <> 'slot' AND q ->> 'path' LIKE 'fields/%'
         AND EXISTS (SELECT 1 FROM reads)
       GROUP BY x.id, x.confirmed_seq, b.target_table
     )
     SELECT DISTINCT ON (d.seq) d.seq, d.slot, d.at, d.hash, t.id AS deletion
     FROM d JOIN reads r ON r.seq = d.seq
       JOIN took t ON t."table" = r."table" AND t.confirmed_seq > d.seq AND t.first < d.seq
     ORDER BY d.seq, t.confirmed_seq`,
  );
  return r.rows.map((x) => ({ ...x, seq: Number(x.seq) as Seq }));
}

/** An event of a row: a write, or one of an item of the row. */
interface RowEvent {
  readonly seq: number;
  readonly op: number;
  readonly type: string;
  /** The item it is of. */
  readonly item?: string;
}

/** The events of a row before `before`, and the conflict and awaiting items it had. */
async function eventsOfRow(
  tx: ReadTx,
  row: { readonly table: string; readonly id: string },
  before: number,
): Promise<{ readonly events: readonly RowEvent[]; readonly items: readonly string[] }> {
  const own = await tx.query<{ seq: unknown; op: unknown; type: string; target: string | null }>(
    `SELECT e.seq, COALESCE(e.op, e.seq) AS op, e.type, c.body AS target
     FROM log_events e LEFT JOIN log_content c
       ON c.seq = e.seq AND c.path = 'target' AND e.type = 'item.created'
     WHERE e.target_table = $1 AND e.target_row = $2 AND e.type IN ('write.base', 'item.created')
       AND e.seq < $3`,
    [row.table, row.id, before],
  );
  const made = own.rows.flatMap((e) =>
    e.type === "item.created"
      ? [JSON.parse(e.target ?? "{}") as { item?: string; type?: string }]
      : [],
  );
  const ids = made.flatMap((t) => (t.item === undefined ? [] : [t.item]));
  const on =
    ids.length === 0
      ? []
      : (
          await tx.query<{ seq: unknown; op: unknown; type: string; item: string }>(
            `SELECT e.seq, COALESCE(e.op, e.seq) AS op, e.type, c.body::jsonb ->> 'item' AS item
             FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
             WHERE e.type IN ('item.created', 'item.merged', 'item.refreshed', 'item.superseded', 'item.resolved')
               AND e.seq < $2 AND c.body::jsonb ->> 'item' = ANY($1)
               AND NOT EXISTS (SELECT 1 FROM deletions d WHERE d.kind = 'slot'
                 AND d.state = 'cancelled' AND d.confirmed_seq = e.op)
             ORDER BY e.seq`,
            [ids, before] as never,
          )
        ).rows;
  return {
    events: [
      ...own.rows
        .filter((e) => e.type === "write.base")
        .map((e) => ({ seq: Number(e.seq), op: Number(e.op), type: e.type })),
      ...on.map((e) => ({ seq: Number(e.seq), op: Number(e.op), type: e.type, item: e.item })),
    ],
    items: made.flatMap((t) =>
      t.item !== undefined && (t.type === "conflict" || t.type === "awaiting_confirmation")
        ? [t.item]
        : [],
    ),
  };
}

/** The events' numbers, with the heads of the operations that wrote the row or opened or joined its items. */
const seqsOf = (events: readonly RowEvent[]): Set<number> =>
  new Set(
    events.flatMap((e) =>
      ["write.base", "item.created", "item.merged"].includes(e.type) ? [e.seq, e.op] : [e.seq],
    ),
  );

/** A block of a deletion, of a cancellation or of values put right, parsed. */
interface Giving {
  readonly seq: number;
  readonly type: string;
  readonly path: string;
  readonly body: unknown;
}

/**
 * The blocks of the slot's deletions, cancellations and values put right that say which rows each
 * touched and which items it put back. Not those of a whole slot's deletion, cancelled since: the
 * plan does not count it (../write/deletion-row.ts `priorDeletions`).
 */
async function givingOf(tx: ReadTx, slot: string): Promise<readonly Giving[]> {
  const r = await tx.query<{ seq: unknown; type: string; path: string; body: string }>(
    `SELECT e.seq, e.type, c.path, c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
     WHERE e.slot = $1 AND ${givesItemsAgain("e")} AND c.body IS NOT NULL
       AND (c.path IN ('positions', 'restored_items') OR c.path LIKE 'restated/%'
         OR c.path LIKE 'results/%/target' OR c.path LIKE 'rows/%')
       AND NOT EXISTS (SELECT 1 FROM log_content t JOIN deletions d
         ON d.id = t.body::jsonb ->> 'deletion'
         WHERE t.seq = e.seq AND t.path = 'target' AND d.kind = 'slot')`,
    [slot],
  );
  return r.rows.map((x) => ({ ...x, seq: Number(x.seq), body: JSON.parse(x.body) }));
}

/**
 * The affected set of the deletion confirmed at `confirmed` as its plan had it (../ops/
 * deletion-plan.ts), the derived groups left out, worked out from the log's metadata alone;
 * undefined where a block it needs has no body. `all`: its slot's (`givingOf`).
 */
async function affectedAsOf(
  tx: ReadTx,
  confirmed: Seq,
  all: readonly Giving[],
): Promise<AsOf | undefined> {
  const own = await tx.query<{ path: string; body: string }>(
    "SELECT path, body FROM log_content WHERE seq = $1 AND path IN ('target', 'positions') AND body IS NOT NULL",
    [confirmed],
  );
  const block = (path: string) => JSON.parse(own.rows.find((x) => x.path === path)?.body ?? "null");
  const sources = (block("target") as { sources?: Seq[] } | null)?.sources;
  const positions = block("positions") as { seq: number; path: string }[] | null;
  if (sources === undefined || positions === null) return undefined;
  const cited = [...new Set(positions.filter((p) => CONTRIBUTION.test(p.path)).map((p) => p.seq))];
  const rows = await tx.query<{ table: string; id: string }>(
    `SELECT DISTINCT target_table AS "table", target_row AS id FROM log_events
     WHERE type = 'write.base' AND seq = ANY($1)`,
    [cited] as never,
  );
  const giving = all.filter((x) => x.seq < confirmed);
  const touching = (id: string, seqs: ReadonlySet<number>): number[] =>
    giving.flatMap(({ seq, type, path, body }) => {
      const touches =
        path === "positions"
          ? type === "deletion.confirmed" &&
            (body as { seq: number }[]).some((p) => seqs.has(p.seq))
          : path.startsWith("restated/")
            ? seqs.has((body as { event: number }).event)
            : path !== "restored_items" &&
              ((body as { row?: string }).row ?? (body as { entity?: string }).entity) === id;
      return touches ? [seq] : [];
    });
  const byId = <X extends { readonly id: string }>(a: X, b: X) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

  const items: Affected["items"][number][] = [];
  const affected: Affected["rows"][number][] = [];
  for (const row of [...rows.rows].sort(byId)) {
    const r = await eventsOfRow(tx, row, confirmed);
    const seqs = seqsOf(r.events);
    affected.push({
      table: row.table,
      id: row.id,
      last: Math.max(0, ...seqs, ...touching(row.id, seqs)) as Seq,
    });
    for (const id of r.items) {
      let version = 0;
      let standing = "open";
      const back = giving.flatMap((x) =>
        x.type === "deletion.cancelled" &&
        x.path === "restored_items" &&
        (x.body as string[]).includes(id)
          ? [{ seq: x.seq, op: x.seq, type: "restored" }]
          : [],
      );
      for (const e of [...r.events.filter((x) => x.item === id), ...back].sort(
        (a, b) => a.seq - b.seq,
      )) {
        version = Math.max(version, e.op);
        if (e.type === "restored") standing = "open";
        if (e.type === "item.resolved") standing = "resolved";
        if (e.type === "item.superseded") standing = "superseded";
      }
      items.push({ id, version, standing });
    }
  }

  const changed = await tx.query<{ body: string | null }>(
    `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
     WHERE e.op = $1 AND e.type = 'premise.changed' AND c.path LIKE 'targets/%'`,
    [confirmed],
  );
  if (changed.rows.some((x) => x.body === null)) return undefined;
  type Ref = { op: number; i: number; j: number };
  const premises = changed.rows
    .flatMap((x) => {
      const t = JSON.parse(x.body as string) as { changed?: Ref[]; matched?: Ref[] };
      return [...(t.changed ?? []), ...(t.matched ?? [])];
    })
    .map((d) => `${d.op}/${d.i}/${d.j}`)
    .sort();
  const dependents: { id: string; lasts: number[] }[] = [];
  if (premises.length > 0) {
    const on = await tx.query<{ id: string; table: string }>(
      `SELECT DISTINCT dep_row AS id, dep_table AS "table" FROM premise_decls
       WHERE op::text || '/' || op_index::text || '/' || decl_index::text = ANY($1) ORDER BY 1`,
      [premises] as never,
    );
    for (const row of on.rows) {
      const written = (await eventsOfRow(tx, row, confirmed)).events.filter(
        (e) => e.type === "write.base",
      );
      const seqs = seqsOf(written);
      dependents.push({
        id: row.id,
        lasts: [...new Set([0, ...written.map((e) => e.op), ...touching(row.id, seqs)])].sort(
          (a, b) => b - a,
        ),
      });
    }
  }
  return {
    affected: {
      rows: affected,
      sources: [...sources].sort((a, b) => a - b).map((seq) => ({ seq, state: "present" })),
      items: items.sort(byId),
      ...(premises.length > 0 ? { premises } : {}),
    },
    dependents,
  };
}

/** Whether clearing a block of confirmation `confirmed` would keep a row from being deleted from. */
async function keepsARow(tx: ReadTx, confirmed: Seq): Promise<boolean> {
  const r = await tx.query<{ table: string; id: string }>(
    `SELECT DISTINCT m.target_table AS "table", m.target_row AS id
     FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
       JOIN log_content t ON t.path = 'target' AND t.body::jsonb ->> 'item' = c.body::jsonb ->> 'item'
       JOIN log_events m ON m.seq = t.seq AND m.type = 'item.created'
     WHERE e.op = $1 AND e.type IN ('item.created', 'item.merged') AND m.target_row IS NOT NULL`,
    [confirmed],
  );
  for (const row of r.rows) {
    const { events } = await eventsOfRow(tx, row, Number.MAX_SAFE_INTEGER);
    if (!(await executedTouching(tx, [...seqsOf(events)]))) return true;
  }
  return false;
}

/** Those left, in log order, and those to be kept. */
export async function summariesLeftBehind(
  tx: ReadTx,
): Promise<{ readonly left: readonly LeftSummary[]; readonly kept: readonly KeptSummary[] }> {
  const left: LeftSummary[] = [];
  const kept: KeptSummary[] = [];
  const giving = new Map<string, readonly Giving[]>();
  // Whether one of the newer way was found, in log order.
  let newer = false;
  for (const { seq, slot, at: when, hash, deletion } of await candidates(tx)) {
    const at = { seq, path: "summary", slot, deletion } as const;
    const all = giving.get(slot) ?? (await givingOf(tx, slot));
    giving.set(slot, all);
    const x = await affectedAsOf(tx, seq, all);
    if (x !== undefined && coversNoContent(x, hash)) {
      newer = true;
      continue;
    }
    if (newer || !(Date.parse(when) < RECORDED_APART)) kept.push({ ...at, why: "untold" });
    else if (await keepsARow(tx, seq)) kept.push({ ...at, why: "row_deletable" });
    else left.push(at);
  }
  return { left, kept };
}
