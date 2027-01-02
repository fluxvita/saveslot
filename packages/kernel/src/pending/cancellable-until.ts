// Until when a deletion can be cancelled (03-deletion «Cancelling a deletion and the grace period»):
// its own grace period, or the end of that of another deletion of one of its rows, if sooner. Once
// a deletion is carried out on a row, no other deletion of that row is cancelled
// (write/deletion-row.ts `executedOn`, `executed_deletion_on_row`). Rows are told as that refusal
// tells them: by the events a deletion's `positions` point at.

import type { Instant, ItemId, Seq } from "@fluxvita/saveslot-contract-core";
import { deletionsMetadata, rowsTouched, rowsTouchedByEach } from "../apply/deletion-version.ts";
import type { ReadTx } from "../store/ports.ts";
import { rawContentOf } from "../store/readable-content.ts";

/** Until when, and the other deletion that ends it sooner than the grace period does, if one does. */
export interface CancellableUntil {
  readonly until: Instant;
  readonly by?: ItemId;
  /** The other deletions still pending on one of the rows, the first carried out first. */
  readonly others: readonly ItemId[];
}

/** Of `rows`, those with an event the `positions` of each deletion event of `seqs` point at. */
async function touching(
  tx: ReadTx,
  seqs: readonly number[],
  rows: Iterable<string>,
): Promise<ReadonlyMap<number, ReadonlySet<string>>> {
  const out = new Map<number, Set<string>>();
  if (seqs.length === 0) return out;
  // A position on a head event counts for every row its operation wrote; one on an item's event,
  // for the row the item is on: the events the replay of a row reads (write/reads.ts `rowEvents`).
  const r = await tx.query<{ deletion: unknown; row: string }>(
    `WITH at AS (
       SELECT DISTINCT c.seq AS deletion, CAST(p.value ->> 'seq' AS bigint) AS seq
         FROM ${rawContentOf("$1", "x.path = 'positions'")} c,
              LATERAL jsonb_array_elements(c.body::jsonb) p
         WHERE c.body IS NOT NULL
     ), named AS (
       SELECT at.deletion, e.seq, e.op, e.type, e.target_row FROM at JOIN log_events e ON e.seq = at.seq
     )
     SELECT n.deletion, n.target_row AS row FROM named n WHERE n.target_row = ANY($2)
     UNION
     SELECT n.deletion, w.target_row FROM named n JOIN log_events w ON w.op = n.op
       WHERE n.seq = n.op AND w.target_row = ANY($2)
     UNION
     SELECT n.deletion, i.target_row FROM named n
       JOIN log_content t ON t.seq = n.seq AND t.path = 'target' AND t.body IS NOT NULL
       JOIN pending_items i ON i.id = t.body::jsonb ->> 'item'
       WHERE n.type LIKE 'item.%' AND i.target_row = ANY($2)`,
    [seqs, [...rows]] as never,
  );
  for (const x of r.rows) {
    const d = Number(x.deletion);
    const on = out.get(d) ?? new Set();
    out.set(d, on.add(x.row));
  }
  return out;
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
  const on = await touching(
    tx,
    pending.rows.map((x) => Number(x.seq)),
    rows,
  );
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

/**
 * Until when cancelling others first, and then a deletion that touches `rows`, can be tried: each of
 * the others has to be cancelled itself, so what touches its other rows counts too, and so on until
 * no deletion is new. `others`: those on the deletion's own rows, as `cancellableUntil` gives them;
 * that function's `until`, for the deletion alone, can be later.
 */
export async function othersFirstUntil(
  tx: ReadTx,
  d: Parameters<typeof cancellableUntil>[1],
): Promise<Pick<CancellableUntil, "until" | "others">> {
  const rows = new Set(d.rows);
  const own = await cancellableUntil(tx, { ...d, rows });
  const followed = new Set<string>();
  for (let reached = own; ; reached = await cancellableUntil(tx, { ...d, rows })) {
    const added = reached.others.filter((x) => !followed.has(x));
    if (added.length === 0) return { until: reached.until, others: own.others };
    const at = await tx.query<{ seq: unknown }>(
      "SELECT confirmed_seq AS seq FROM deletions WHERE id = ANY($1)",
      [added] as never,
    );
    const confirmed = await deletionsMetadata(
      tx,
      at.rows.map((x) => Number(x.seq) as Seq),
    );
    for (const row of (await rowsTouched(tx, confirmed)).keys()) rows.add(row);
    for (const x of added) followed.add(x);
  }
}

/** Why a deletion still pending can no longer be cancelled (04-contract-types `Uncancellable`). */
export type Uncancellable =
  | { readonly reason: "row_erased"; readonly deletion: ItemId }
  | { readonly reason: "row_written"; readonly op: Seq };

/** What is told of cancelling a deletion besides its own due time (04-contract-types `CancelLimit`). */
export interface CancelLimit {
  readonly cancellable_until?: Instant;
  readonly cancellable_until_by?: ItemId;
  readonly uncancellable?: Uncancellable;
}

/** The limit another deletion of `rows` sets on one carried out at `dueAt`; empty: none. */
export async function limitByOthers(
  tx: ReadTx,
  d: Parameters<typeof cancellableUntil>[1],
): Promise<CancelLimit> {
  const { until, by } = await cancellableUntil(tx, d);
  return by === undefined ? {} : { cancellable_until: until, cancellable_until_by: by };
}

/** What limits cancelling the deletion `id` at `now` (`cancelLimits`). */
export async function cancelLimit(tx: ReadTx, id: string, now: string): Promise<CancelLimit> {
  return (await cancelLimits(tx, [id], now)).get(id) ?? {};
}

/**
 * What limits cancelling each of the deletions `ids`, as things stand, read at once for all: nothing
 * (left out, or empty) for one that is not pending or whose own grace period is over at `now`, carried
 * out or not yet, and where only its own grace period does. Told as the
 * cancellation refuses (write/deletion-row.ts `rowInputs`): a deletion carried out on one of its
 * rows, or an operation on one, since it was confirmed. What was there before needs no look: its
 * confirmation would have been refused.
 */
export async function cancelLimits(
  tx: ReadTx,
  ids: readonly string[],
  now: string,
): Promise<ReadonlyMap<string, CancelLimit>> {
  const out = new Map<string, CancelLimit>();
  if (ids.length === 0) return out;
  // Every deletion pending, by when it is due: each may limit another.
  const pending = (
    await tx.query<{ id: string; due_at: string; seq: unknown }>(
      `SELECT id, due_at, confirmed_seq AS seq FROM deletions
         WHERE kind = 'privacy' AND state = 'pending' ORDER BY confirmed_seq`,
    )
  ).rows
    .map((x) => ({ id: x.id, due: x.due_at as Instant, seq: Number(x.seq) as Seq }))
    .sort((a, b) => Date.parse(a.due) - Date.parse(b.due));
  const wanted = new Set(ids);
  const asked = pending.filter((x) => wanted.has(x.id) && Date.parse(now) < Date.parse(x.due));
  if (asked.length === 0) return out;
  const touched = await rowsTouchedByEach(
    tx,
    await deletionsMetadata(
      tx,
      asked.map((x) => x.seq),
    ),
  );
  const executed = (
    await tx.query<{ seq: unknown; id: string }>(
      `SELECT e.seq, t.body::jsonb ->> 'deletion' AS id FROM log_events e
         JOIN log_content t ON t.seq = e.seq AND t.path = 'target' AND t.body IS NOT NULL
         WHERE e.seq = e.op AND e.type = 'deletion.executed' AND e.seq > $1 ORDER BY e.seq`,
      [Math.min(...asked.map((x) => x.seq))],
    )
  ).rows.map((x) => ({ id: x.id, seq: Number(x.seq) }));
  const on = await touching(
    tx,
    [...pending, ...executed].map((x) => x.seq),
    new Set(touched.flatMap((x) => [...x.keys()])),
  );
  const written = await writtenSince(
    tx,
    asked.map((x, i) => ({ confirmed: x.seq, rows: touched[i] as ReadonlyMap<string, string> })),
  );
  for (const [i, d] of asked.entries()) {
    const rows = [...(touched[i] as ReadonlyMap<string, string>).keys()];
    const meets = (x: { readonly seq: number }) => rows.some((r) => on.get(x.seq)?.has(r));
    const by = executed.find((x) => x.seq > d.seq && meets(x));
    const op = written.get(d.seq);
    // The first due of the others, where it is due before this one.
    const first = pending.find((x) => x.id !== d.id && meets(x));
    if (by !== undefined)
      out.set(d.id, { uncancellable: { reason: "row_erased", deletion: by.id as ItemId } });
    else if (op !== undefined) out.set(d.id, { uncancellable: { reason: "row_written", op } });
    else if (first !== undefined && Date.parse(first.due) < Date.parse(d.due))
      out.set(d.id, { cancellable_until: first.due, cancellable_until_by: first.id as ItemId });
  }
  return out;
}

/**
 * For each deletion, by the seq of its confirmation, the first operation after it on one of its
 * `rows` (their IDs, each with its table): one that wrote to it, or to an item on it. Not what a
 * deletion's own operation appends, nor an item a schema switch closed.
 */
async function writtenSince(
  tx: ReadTx,
  of: readonly { readonly confirmed: Seq; readonly rows: ReadonlyMap<string, string> }[],
): Promise<ReadonlyMap<number, Seq>> {
  const flat = of.flatMap((d) => [...d.rows].map(([id, table]) => ({ d: d.confirmed, id, table })));
  if (flat.length === 0) return new Map();
  const r = await tx.query<{ d: unknown; op: unknown }>(
    `WITH r AS (SELECT * FROM unnest($1::bigint[], $2::text[], $3::text[]) AS x(d, tbl, id)),
     at AS (
       SELECT r.d, e.op FROM r JOIN log_events e
         ON e.target_table = r.tbl AND e.target_row = r.id AND e.seq > r.d
         WHERE e.type IN ('write.base', 'item.created')
       UNION
       SELECT r.d, e.op FROM log_events e
         -- By key, one event at a time (OFFSET 0 keeps it so): joined, the content is read whole.
         JOIN LATERAL (SELECT x.body FROM log_content x
           WHERE x.seq = e.seq AND x.path = 'target' AND x.body IS NOT NULL OFFSET 0) t ON true
         JOIN pending_items i ON i.id = t.body::jsonb ->> 'item'
         JOIN r ON r.id = i.target_row AND e.seq > r.d
         WHERE e.seq > $4
           AND e.type IN ('item.merged', 'item.refreshed', 'item.superseded', 'item.resolved')
           AND NOT (e.type = 'item.superseded'
             AND COALESCE(t.body::jsonb ->> 'reason', '') = 'schema_switched')
     )
     SELECT at.d, min(at.op) AS op FROM at JOIN log_events h ON h.seq = at.op
       WHERE h.type NOT LIKE 'deletion.%' AND h.type <> 'values.resettled' GROUP BY at.d`,
    [
      flat.map((x) => x.d),
      flat.map((x) => x.table),
      flat.map((x) => x.id),
      Math.min(...flat.map((x) => x.d)),
    ] as never,
  );
  return new Map(r.rows.map((x) => [Number(x.d), Number(x.op) as Seq]));
}
