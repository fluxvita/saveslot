// Which operations are a row's or entity's versions (01-objects «The version mark ver»; 04-contract §2
// `ver`), as SQL on its version table. One definition, used by every read that gives a `ver` and
// by the write path's checks of one, so they never differ.
//
// A version is an operation that changed the row or entity (not a schema switch's backfill):
// - one that opened a cell (its `rec_from`), but for a cell whose intent is `schema_switch`;
// - a deletion confirmation or a cancellation that closed a cell (its `rec_to`): it changed the
//   row or entity (03-deletion «Replay rules», the `ver` row) even when it opened no cell, as when it
//   deletes the only write of one stretch of a state entity.
// - a deletion confirmation or a cancellation that changed the row by its metadata (its result's
//   outcome is not `sources_changed`), whether or not it opened or closed a cell: `apply` records
//   it in `deletion_versions`, read by key (`rowVer`).
// Another operation that only closes cells gives no version: on an event or timeless table, an
// undo of a revoke after which the row is neither present nor revoked takes it out of the version
// table, and its `ver` stays the revoke's (04-contract §2 `ver`).

/**
 * Whether the cell `v` was closed by a deletion confirmation or a cancellation. The subquery does
 * not depend on the cell: the deletion events are taken once (by `log_events_type`) and each closed
 * cell looked up among them, not `log_events` once per cell.
 *
 * At the start o of a stretch a tombstone erased (03-deletion «The version table when a deletion is executed»), a cell closed
 * there by a confirmation or cancellation E gives E as a version only when E is a change of the row
 * by its metadata: its results list the row with an outcome other than `sources_changed`
 * (01-objects «The version mark ver»). The cells E opened went with the stretch; what is left at o must
 * not make an E that only changed the row's sources one of its versions.
 *
 * A cancellation is listed because it changes the row or entity as a confirmation does (03-deletion
 * «Replay rules», the `ver` row). One that only closes cells is not reached by a case: it puts back what
 * the deletion took out, so it opens cells as well as closing those the deletion opened; it is kept
 * so that the rule is the specification's, not that of the cases known.
 */
const closedByDeletion = (v: string, table: string): string =>
  `(${v}.rec_to IN (SELECT d.seq FROM log_events d
     WHERE d.type IN ('deletion.confirmed', 'deletion.cancelled'))
   AND (NOT EXISTS (SELECT 1 FROM erased_stretches x
          WHERE x.table_id = '${table}' AND x.row_id = ${v}.row_id AND x.rec_from = ${v}.rec_to)
        OR EXISTS (SELECT 1 FROM log_content r
          WHERE r.seq = ${v}.rec_to AND r.path LIKE 'results/%/target' AND r.body IS NOT NULL
            AND r.body::jsonb ->> 'outcome' <> 'sources_changed'
            AND r.body::jsonb ->> 'table' = '${table}'
            AND COALESCE(r.body::jsonb ->> 'row', r.body::jsonb ->> 'entity') = ${v}.row_id)))`;

/**
 * The base table ID a physical table's name carries (`t_<table>_v<n>`, quoted or not, its
 * version table's too), checked by shape: it goes into SQL as a literal.
 */
export function tableIdOf(physical: string): string {
  const m = /^"?t_(t[1-9][0-9]{0,8})_v[1-9][0-9]{0,8}(?:__ver)?"?$/.exec(physical);
  if (m === null) throw new Error(`not a physical table name: ${JSON.stringify(physical)}`);
  return m[1] as string;
}

/**
 * SQL fragments for the versions of the cells of alias `v` of version table `physical` (its
 * physical table's name, by which its base table is known), up to operation `upTo` (an SQL
 * expression; every operation when absent):
 * - `where`: the cell gives a version up to `upTo`;
 * - `op`: the version it gives (the later of the two when it gives both); NULL when it gives none.
 * `max(op)` over a row's cells filtered by `where` is its `ver`'s operation.
 */
export function versionOps(
  v: string,
  physical: string,
  upTo?: string,
): { where: string; op: string } {
  const { opened: o, closed: c } = versionOpsApart(v, physical, upTo);
  const opened = o.where;
  const closed = c.where;
  return {
    where: `(${opened} OR ${closed})`,
    op: `GREATEST(CASE WHEN ${opened} THEN ${v}.rec_from END, CASE WHEN ${closed} THEN ${v}.rec_to END)`,
  };
}

/**
 * The versions of row `row` (an SQL expression) its table's deletions give it by their metadata, up
 * to `upTo` (`deletion_versions`, by its key): the latest, NULL when none.
 */
export function deletionVerSql(physical: string, row: string, upTo?: string): string {
  return `(SELECT max(x.op) FROM deletion_versions x WHERE x.table_id = '${tableIdOf(physical)}'
     AND x.row_id = ${row}${upTo === undefined ? "" : ` AND x.op <= ${upTo}`})`;
}

/**
 * A row's `ver` operation, as an aggregate over its cells, alias `v` of version table `physical`
 * filtered by `versionOps(...).where` (grouped by row where many rows are read, from
 * `eachRowsCells`): the latest version its cells give and its deletions give (`deletionVerSql`),
 * whichever is later; with no cell giving one, what a switch's cells hold it at (`heldVerSql`).
 * `row` is the row as an SQL expression the aggregate may name (`u.id` when
 * grouped by it, else the parameter the query is filtered by).
 */
export function rowVer(v: string, physical: string, row: string, upTo?: string): string {
  return `GREATEST(COALESCE(max(${versionOps(v, physical, upTo).op}), ${heldVerSql(physical, row, upTo)}), ${deletionVerSql(physical, row, upTo)})`;
}

/**
 * The version of row `row` when none of its cells gives one and a schema switch's hold it: the
 * switch dropped every field the row had a cell on, or only its constants are left. A switch does
 * not change a row's `ver` (01-objects «The version mark ver»), so it is the last write in effect
 * on the row, by the source table. As of an operation, a write a deletion took away since is no
 * longer there: then the row's last write up to it. NULL when no switch's cell holds the row.
 */
function heldVerSql(physical: string, row: string, upTo?: string): string {
  const name = physical.replaceAll('"', "").replace(/__ver$/, "");
  const table = tableIdOf(physical);
  const until = (op: string) => (upTo === undefined ? "" : ` AND ${op} <= ${upTo}`);
  // Aliases of their own: `row` can name a column of the outer statement's `b` or `e`.
  const applied = `(SELECT max(held_e.op) FROM base_sources held_b
     JOIN log_events held_e ON held_e.seq = held_b.event_seq
     WHERE held_b.row_id = ${row} AND held_b.status = 'applied'
       AND held_e.type = 'write.base'${until("held_e.op")})`;
  const written = `(SELECT max(held_w.op) FROM log_events held_w WHERE held_w.target_table = '${table}'
     AND held_w.target_row = ${row} AND held_w.type = 'write.base'${until("held_w.op")})`;
  return `CASE WHEN EXISTS (SELECT 1 FROM "${name}__ver" held_v WHERE held_v.row_id = ${row}
       AND held_v.intent = 'schema_switch'${until("held_v.rec_from")})
     THEN ${upTo === undefined ? applied : `COALESCE(${applied}, ${written})`} END`;
}

/**
 * The FROM clause for many rows' `rowVer` at once, grouped by `u.id` (the row to give `rowVer`):
 * each row of `ids` (an SQL text array, e.g. `$1`) with its cells of version table `from` (alias
 * `v`, of physical table `physical`) that give a version (`versionOps(...).where`, up to `upTo`).
 * A row none of whose cells gives one is kept, with no cell, so its deletions still give its `ver`
 * as they do in `lastVerSql`; filtering and grouping the cells alone would give it no group.
 */
export function eachRowsCells(ids: string, from: string, physical: string, upTo?: string): string {
  // `v.row_id = ANY` beside the join's equality keeps PostgreSQL on the version table's index
  // when the list is long: with the equality alone it hashes a scan of the whole table.
  return `unnest(CAST(${ids} AS text[])) AS u(id)
     LEFT JOIN ${from} v ON v.row_id = u.id AND v.row_id = ANY(CAST(${ids} AS text[]))
       AND ${versionOps("v", physical, upTo).where}`;
}

/**
 * The statement that sets `last_ver` of timeless table `table`'s row `$1` from its version table
 * and its deletions: the operation of its `ver` (`rowVer`), NULL when nothing gives one (a row left
 * with only a schema switch's cells). `apply` runs it after a row's cells change; the upgrade to
 * format 6 runs it, without the row condition, for every row, after `deletion_versions`.
 */
export function lastVerSql(table: string, everyRow = false): string {
  const { where } = versionOps("v", table);
  return `UPDATE "${table}" b SET last_ver = (SELECT ${rowVer("v", table, "b.row_id")} FROM "${table}__ver" v
     WHERE v.row_id = b.row_id AND ${where})${everyRow ? "" : " WHERE b.row_id = $1"}`;
}

/**
 * The two kinds apart, for the set of a row's versions: `opened.where` selects the cells whose
 * `rec_from` is a version, `closed.where` those whose `rec_to` is one (up to `upTo`, as above).
 */
export function versionOpsApart(
  v: string,
  physical: string,
  upTo?: string,
): { opened: { where: string }; closed: { where: string } } {
  return {
    opened: {
      where: `(${v}.intent <> 'schema_switch'${upTo === undefined ? "" : ` AND ${v}.rec_from <= ${upTo}`})`,
    },
    closed: {
      where: `(${closedByDeletion(v, tableIdOf(physical))}${upTo === undefined ? "" : ` AND ${v}.rec_to <= ${upTo}`})`,
    },
  };
}
