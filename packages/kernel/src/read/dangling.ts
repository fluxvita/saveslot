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

import type { CompiledBaseTable, CompiledTable, TableId } from "@fluxvita/saveslot-contract-core";
import { erasedStretches, inErasedStretch } from "../store/erased.ts";
import { physical } from "../store/layout.ts";
import type { ReadTx } from "../store/ports.ts";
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
 * Of entities with no value anywhere, those a revoke left so. Not one a deletion took away: it had a
 * value before that deletion, whose result says `deleted`, and nothing was written to it since; a
 * revoke of a stretch of it may still be in effect. Otherwise one whose cells say so (a revoke's, or
 * "no value" written back), or with a revoke in effect: with nothing left under it, no cell says it.
 */
async function revokedEntities(
  tx: ReadTx,
  table: CompiledBaseTable,
  ids: readonly string[],
  asOf = Number.MAX_SAFE_INTEGER,
): Promise<Set<string>> {
  const r = await tx.query<{ id: string }>(
    // The deletions that changed them by their key, then the results of each.
    `WITH d AS MATERIALIZED (
       SELECT row_id, op FROM deletion_versions
       WHERE table_id = $1 AND row_id = ANY($2) AND op <= $3),
     took AS MATERIALIZED (
       SELECT x.b ->> 'entity' AS id, o.op
       FROM (SELECT DISTINCT op FROM d) o CROSS JOIN LATERAL (
         SELECT c.body::jsonb AS b FROM log_content c
         WHERE c.seq = o.op AND c.path LIKE 'results/%/target' AND c.body IS NOT NULL OFFSET 0) x
       WHERE x.b ->> 'outcome' = 'deleted'),
     gone AS (
       SELECT d.row_id AS id, max(d.op) AS op FROM d JOIN took ON took.id = d.row_id AND took.op = d.op
       GROUP BY d.row_id)
     SELECT id FROM gone WHERE NOT EXISTS (
       SELECT 1 FROM log_events e WHERE e.target_table = $1 AND e.target_row = gone.id
         AND e.type = 'write.base' AND e.seq > gone.op AND e.seq <= $3)`,
    [table.id, ids, asOf] as never,
  );
  const deleted = new Set(r.rows.map((x) => x.id));
  const rest = ids.filter((x) => !deleted.has(x));
  if (rest.length === 0) return new Set();
  const said = await tx.query<{ id: string }>(
    `SELECT DISTINCT row_id AS id FROM ${physical(table).versions}
     WHERE row_id = ANY($1) AND rec_from <= $2 AND (rec_to IS NULL OR rec_to > $2)`,
    [rest, asOf] as never,
  );
  const out = new Set(said.rows.map((x) => x.id));
  const unsaid = rest.filter((x) => !out.has(x));
  if (unsaid.length === 0) return out;
  const revokes = await tx.query<{
    id: string;
    valid_from: string | null;
    valid_to: string | null;
    reverted: string;
  }>(
    `SELECT row_id AS id, valid_from, valid_to, reverted FROM base_sources
     WHERE row_id = ANY($1) AND field_id = 'existence' AND n = 0 AND status = 'applied'
       AND event_seq <= $2`,
    [unsaid, asOf] as never,
  );
  for (const x of revokes.rows) {
    const taken = (JSON.parse(x.reverted) as { op: number; valid: StoredInterval[] }[])
      .filter((t) => t.op <= asOf)
      .flatMap((t) => t.valid.map((v) => stored(v.from, v.to)));
    if (minus(stored(x.valid_from, x.valid_to), unionOf(...taken)).length > 0) out.add(x.id);
  }
  return out;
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
