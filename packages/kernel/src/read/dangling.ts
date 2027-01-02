// Ref values pointing at a row or entity that is gone (04-contract §7 `dangling_ref`;
// 03-data-model/04-write-and-read «Reference fields · The target is revoked», and the one deleted
// as a whole row): the referencing row is not touched and keeps the original ID, and when read it
// carries a mark.
//
// Of the rows a read gives, the targets their ref fields name that are not there as the read sees
// them: now, or as of a record time (`asOf`). An event or timeless row that is revoked or not in its
// table; a state entity with a value over no stretch of business time. What a ref field names was
// there when it was written, so one not there is revoked, as long as a revoke of it is in effect, or
// else deleted. The revoke undone, or the deletion cancelled, the mark goes.

import type {
  CompiledBaseTable,
  CompiledTable,
  Seq,
  TableId,
} from "@fluxvita/saveslot-contract-core";
import { erasedStretches, inErasedStretch } from "../store/erased.ts";
import { physical } from "../store/layout.ts";
import type { ReadTx } from "../store/ports.ts";
import { restatedIn } from "../store/restated.ts";
import { interval, minus, unionOf } from "../time/index.ts";

type ReadRow = { readonly values: Readonly<Record<string, unknown>> };

/** The IDs `rows` name in their ref fields, by the table each field names. */
function namedTargets(
  table: CompiledBaseTable,
  rows: readonly ReadRow[],
): Map<TableId, Set<string>> {
  const named = new Map<TableId, Set<string>>();
  for (const f of table.fields) {
    if (f.type !== "ref") continue;
    const to = (f as { ref: { table: TableId } }).ref.table;
    for (const r of rows) {
      const v = r.values[f.id];
      if (typeof v !== "string") continue;
      const set = named.get(to) ?? new Set<string>();
      set.add(v);
      named.set(to, set);
    }
  }
  return named;
}

/**
 * The targets the values `rows` give their ref fields that fall, at record time `asOf`, inside a
 * stretch an executed deletion erased (o ≤ asOf < c; data-model 03-deletion «The version table when a deletion is executed»):
 * not gone then, but not readable either; the referencing row is `partially_deleted`. None
 * when the read is of now.
 */
export async function erasedTargets(
  tx: ReadTx,
  table: CompiledBaseTable,
  tables: readonly CompiledTable[],
  rows: readonly ReadRow[],
  asOf?: number,
): Promise<Set<string>> {
  const out = new Set<string>();
  if (asOf === undefined) return out;
  for (const [id, set] of namedTargets(table, rows)) {
    // A target out of range says nothing of itself, as with `goneTargets`.
    if (tables.find((x) => x.id === id)?.kind !== "base") continue;
    const stretches = await erasedStretches(tx, id, [...set]);
    for (const [row, s] of stretches) if (inErasedStretch(s, asOf)) out.add(row);
  }
  return out;
}

/** Why a target is not there. */
export type Gone = "revoked" | "deleted";

/**
 * The targets not there, of the values `rows` give their ref fields, and why; as of `asOf`, a target
 * inside an erased stretch then is neither (`erasedTargets`). `tables`: as of then, too. Read
 * together, by the table they are in; what tells one from the other is read of those not there only.
 */
export async function goneTargets(
  tx: ReadTx,
  table: CompiledBaseTable,
  tables: readonly CompiledTable[],
  rows: readonly ReadRow[],
  asOf?: number,
): Promise<Map<string, Gone>> {
  const named = namedTargets(table, rows);
  const erased = await erasedTargets(tx, table, tables, rows, asOf);
  const out = new Map<string, Gone>();
  for (const [id, set] of named) {
    const t = tables.find((x) => x.id === id);
    if (t?.kind !== "base") continue;
    const target = t as CompiledBaseTable;
    const ids = [...set].filter((x) => !erased.has(x));
    if (ids.length === 0) continue;
    const { business, versions } = physical(target);
    if (target.time.type !== "state") {
      // A revoked row stays in its table, its content deleted or not.
      const r =
        asOf === undefined
          ? await tx.query<{ id: string; revoked: boolean }>(
              `SELECT row_id AS id, revoked FROM ${business} WHERE row_id = ANY($1)`,
              [ids] as never,
            )
          : await tx.query<{ id: string; revoked: boolean }>(
              `SELECT row_id AS id, bool_or(field_id = 'existence' AND coalesce(revoked, false)) AS revoked
               FROM ${versions}
               WHERE row_id = ANY($1) AND rec_from <= $2 AND (rec_to IS NULL OR rec_to > $2)
               GROUP BY row_id`,
              [ids, asOf] as never,
            );
      const revoked = new Map(r.rows.map((x) => [x.id, x.revoked]));
      for (const x of ids)
        if (revoked.get(x) !== false) out.set(x, revoked.has(x) ? "revoked" : "deleted");
      continue;
    }
    // A state entity: there when some stretch has a value.
    const r =
      asOf === undefined
        ? await tx.query<{ id: string }>(
            `SELECT DISTINCT entity_id AS id FROM ${business} WHERE entity_id = ANY($1)`,
            [ids] as never,
          )
        : await tx.query<{ id: string }>(
            `SELECT DISTINCT row_id AS id FROM ${versions}
             WHERE row_id = ANY($1) AND rec_from <= $2 AND (rec_to IS NULL OR rec_to > $2)
               AND NOT coalesce(revoked, false) AND NOT coalesce(no_value, false)`,
            [ids, asOf] as never,
          );
    const valued = new Set(r.rows.map((x) => x.id));
    const not = ids.filter((x) => !valued.has(x));
    if (not.length === 0) continue;
    const revoked = await revokedEntities(tx, target, not, asOf);
    for (const x of not) out.set(x, revoked.has(x) ? "revoked" : "deleted");
  }
  return out;
}

/**
 * Of `ids`, the entities with a revoke in effect: now, or as of `asOf`. Asked of the revokes alone,
 * and not of what the deletions of the entity said of it: the same revokes and deletions in effect
 * give the same answer, whatever the order they were made and cancelled in. What a revoke covered is
 * not asked either: with what was under it deleted, nothing stored says it.
 */
async function revokedEntities(
  tx: ReadTx,
  table: CompiledBaseTable,
  ids: readonly string[],
  asOf?: number,
): Promise<Set<string>> {
  // Every existence item of their writes: a revoke, or one taken back (`restored`). With it, what
  // the source table has of it now: nothing of one a deletion took.
  const r = await tx.query<{
    id: string;
    event: unknown;
    op: unknown;
    slot: string | null;
    k: number;
    body: string;
    status: string | null;
    valid_from: string | null;
    valid_to: string | null;
    reverted: string | null;
  }>(
    `SELECT e.target_row AS id, e.seq AS event, e.op, e.slot, x.k, x.body,
       b.status, b.valid_from, b.valid_to, b.reverted
     FROM log_events e
     CROSS JOIN LATERAL (
       SELECT CAST(substr(c.path, 11) AS integer) AS k, c.body FROM log_content c
       WHERE c.seq = e.seq AND c.path LIKE 'existence/%' AND c.body IS NOT NULL OFFSET 0) x
     LEFT JOIN base_sources b ON b.event_seq = e.seq AND b.row_id = e.target_row
       AND b.field_id = 'existence' AND b.k = x.k AND b.n = 0
     WHERE e.target_table = $1 AND e.target_row = ANY($2) AND e.type = 'write.base' AND e.op <= $3
     ORDER BY e.seq`,
    [table.id, ids, asOf ?? Number.MAX_SAFE_INTEGER] as never,
  );
  const out = new Set<string>();
  if (r.rows.length === 0) return out;
  const events = [...new Set(r.rows.map((x) => Number(x.event)))];
  const slot = r.rows.find((x) => x.slot !== null)?.slot ?? null;
  // As of a moment no deletion was confirmed or cancelled after, the source table has what the
  // deletions left then; the later pages of a `query` are all so.
  const since =
    asOf !== undefined &&
    (
      await tx.query(
        `SELECT 1 FROM log_events
         WHERE type IN ('deletion.confirmed', 'deletion.cancelled') AND seq > $1 LIMIT 1`,
        [asOf],
      )
    ).rows.length > 0;
  const then = since ? await deletionsAt(tx, events, asOf) : undefined;
  // A deletion's replay can turn a revoke into one taken back, or back, and put it in effect or out.
  const restated = (
    await restatedIn(
      tx,
      false,
      slot,
      events,
      asOf === undefined ? undefined : ((asOf + 1) as Seq),
      then?.cancelledSince,
    )
  ).filter((x) => "existence" in x.body);
  const given = new Map<string, (typeof restated)[number]>(
    restated.map((x) => [`${x.body["event"]}/${x.body["existence"]}`, x]),
  );
  const revertedThen = since ? await revertedAt(tx, table, ids, asOf) : undefined;
  const items = r.rows.flatMap((x) => {
    const key = `${Number(x.event)}/${x.k}`;
    const own = JSON.parse(x.body) as Said;
    const from = given.get(key);
    const last = from?.body as Said | undefined;
    const status = then === undefined ? x.status : (last?.status ?? own.status);
    // A deletion clears the interval of a revoke it takes away, and of one it leaves whose end came
    // from what it took; it gives the latter again (03-deletion «The resolved interval of a
    // contribution (state table)»). So one cleared and not given since is gone.
    if (status !== "applied" || (then?.cleared.get(key) ?? 0) > (from?.seq ?? 0)) return [];
    const reverted = (
      JSON.parse(x.reverted ?? "[]") as { op: number; valid: StoredInterval[] }[]
    ).filter((t) => asOf === undefined || t.op <= asOf);
    // Of one the source table has no more, what it covered is not kept: taken back, it is so whole.
    const left =
      x.reverted === null
        ? revertedThen?.has(Number(x.event)) === true
          ? []
          : [stored(null, null)]
        : minus(
            stored(x.valid_from, x.valid_to),
            unionOf(...reverted.flatMap((t) => t.valid.map((v) => stored(v.from, v.to)))),
          );
    const restored = (last?.status === "dropped" ? own : (last ?? own)).restored === true;
    return [{ id: x.id, restored, left }];
  });
  for (const x of items) if (!x.restored && x.left.length > 0) out.add(x.id);
  return out;
}

interface Said {
  readonly status?: string;
  readonly restored?: boolean;
}

/**
 * The deletions in effect as of `asOf`, as to the existence items of `events`: the latest of them
 * (its `seq`) that clears the interval of each (`<event>/<k>`), and those of them cancelled since.
 */
async function deletionsAt(
  tx: ReadTx,
  events: readonly number[],
  asOf: number,
): Promise<{
  readonly cleared: ReadonlyMap<string, number>;
  readonly cancelledSince: readonly number[];
}> {
  // A list that names none of the events, by its text, is not parsed: a deletion of much else has
  // a long one.
  const r = await tx.query<{
    seq: unknown;
    cancelled: boolean;
    event: unknown;
    path: string | null;
  }>(
    `SELECT d.confirmed_seq AS seq, d.state = 'cancelled' AS cancelled,
       q.p ->> 'seq' AS event, q.p ->> 'path' AS path
     FROM deletions d JOIN log_content c ON c.seq = d.confirmed_seq AND c.path = 'positions'
     LEFT JOIN LATERAL jsonb_array_elements(
         CASE WHEN EXISTS (SELECT 1 FROM unnest(CAST($1 AS bigint[])) v(n)
           WHERE strpos(c.body, '"seq":' || v.n || '}') > 0) THEN c.body::jsonb ELSE '[]' END) q(p)
       ON (q.p ->> 'seq')::bigint = ANY($1) AND q.p ->> 'path' LIKE 'span/existence/%'
     WHERE d.confirmed_seq <= $2
       AND NOT (d.state = 'cancelled' AND EXISTS (
         SELECT 1 FROM log_events x JOIN log_content y ON y.seq = x.seq AND y.path = 'target'
         WHERE x.type = 'deletion.cancelled' AND x.seq <= $2 AND y.body::jsonb ->> 'deletion' = d.id))
     ORDER BY d.confirmed_seq`,
    [events, asOf] as never,
  );
  return {
    cleared: new Map(
      r.rows.flatMap((x) =>
        x.path === null
          ? []
          : [[`${Number(x.event)}/${x.path.slice("span/existence/".length)}`, Number(x.seq)]],
      ),
    ),
    cancelledSince: r.rows.filter((x) => x.cancelled).map((x) => Number(x.seq)),
  };
}

/** The events whose revoke a write of `ids` up to `asOf` took back; not one that waited, or was refused. */
async function revertedAt(
  tx: ReadTx,
  table: CompiledBaseTable,
  ids: readonly string[],
  asOf: number,
): Promise<ReadonlySet<number>> {
  const r = await tx.query<{ body: string }>(
    `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'revert'
     WHERE e.target_table = $1 AND e.target_row = ANY($2) AND e.type = 'write.base' AND e.op <= $3
       AND c.body IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM log_content x WHERE x.seq = e.seq
         AND x.path LIKE 'existence/%' AND x.body::jsonb ->> 'status' = 'awaiting')`,
    [table.id, ids, asOf] as never,
  );
  return new Set(
    r.rows.flatMap((x) =>
      (JSON.parse(x.body) as { items: { event: number; existence?: boolean }[] }).items
        .filter((y) => y.existence === true)
        .map((y) => y.event),
    ),
  );
}

interface StoredInterval {
  readonly from: string | null;
  readonly to: string | null;
}
const stored = (from: string | null, to: string | null) => interval(from as never, to as never);

/** The `dangling_ref` marks of a row's values (by field ID), every ref field read. */
export function danglingOf(
  table: CompiledBaseTable,
  values: Readonly<Record<string, unknown>>,
  gone: ReadonlyMap<string, Gone>,
): { field: string; state: Gone }[] {
  return table.fields.flatMap((f) => {
    const v = values[f.id];
    const state = f.type === "ref" && typeof v === "string" ? gone.get(v) : undefined;
    return state === undefined ? [] : [{ field: f.name, state }];
  });
}
