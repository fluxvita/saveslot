// Version cells that still hold what a deletion carried out removed (03-deletion «The version table
// when a deletion is executed»): the block that gave the cell its value is cleared. That is the
// latest restatement of the cell's item, else the item's own block (../store/readable-content.ts
// `giverOf`): an item given again keeps its value where its own block is gone. Carrying a deletion
// out leaves no such cell where the tables are what the log gives; one lost or changed by something
// other than an operation may have been past the erased stretch.
//
// Asked by a tombstone's transaction of the rows it touched, and by `log.verify` of every base
// table. Addresses and identities only, never a value. Not told: a cell of a constant a schema
// change filled in, whose index moves when one before it is cleared.

import type { Seq } from "@fluxvita/saveslot-contract-core";
import { physicalTablesOf } from "../apply/apply.ts";
import type { LeftCellEntry } from "../log/verify.ts";
import type { ReadTx } from "../store/ports.ts";
import { giverOf } from "../store/readable-content.ts";
import { givesItemsAgain } from "../store/restating.ts";

/** A version cell whose value came from a block a deletion cleared. */
export interface LeftCell {
  /** The physical table it is in. */
  readonly physical: string;
  /** Row or entity ID. */
  readonly row: string;
  readonly field: string;
  /** The event whose block gave the value, and the tombstone that cleared the block. */
  readonly source: Seq;
  readonly tombstone: Seq;
}

/** Those in physical table `name` (its business table's name), of rows `ids` only when given. */
export async function leftCellsIn(
  tx: ReadTx,
  name: string,
  ids?: readonly string[],
): Promise<LeftCell[]> {
  if (!/^t_t[1-9][0-9]{0,8}_v[1-9][0-9]{0,8}$/.test(name)) {
    throw new Error(`not a physical table: ${JSON.stringify(name)}`);
  }
  const of = ids === undefined ? "" : " AND v.row_id = ANY($1)";
  const r = await tx.query<{ row_id: string; field_id: string; src: unknown; by: unknown }>(
    `SELECT DISTINCT v.row_id, v.field_id, v.src_event AS src, c.removed_by AS by
     FROM "${name}__ver" v CROSS JOIN LATERAL ${giverOf("v")} AS g
     JOIN log_content c ON c.seq = g.gseq AND c.path = g.gpath
     WHERE v.src_event IS NOT NULL AND v.src_field <> 'existence' AND c.removed_by IS NOT NULL${of}
     UNION
     SELECT v.row_id, v.field_id, v.src_event, c.removed_by
     FROM "${name}__ver" v
     JOIN log_content c ON c.seq = v.src_event AND c.path = 'span/existence/' || v.src_k
     WHERE v.src_field = 'existence' AND c.removed_by IS NOT NULL${of}
       AND NOT EXISTS (SELECT 1 FROM log_content r JOIN log_events e ON e.seq = r.seq
         WHERE ${givesItemsAgain("e")} AND r.seq <= v.rec_from AND r.path LIKE 'restated/%'
           AND r.body IS NOT NULL AND (r.body::jsonb ->> 'event')::bigint = v.src_event
           AND r.body::jsonb ->> 'existence' = v.src_k::text)
     ORDER BY 1, 2, 3, 4`,
    (ids === undefined ? [] : [[...ids]]) as never,
  );
  return r.rows.map((x) => ({
    physical: name,
    row: x.row_id,
    field: x.field_id,
    source: Number(x.src) as Seq,
    tombstone: Number(x.by) as Seq,
  }));
}

/** The most cells `log.verify` lists; `total` counts them all. */
const LISTED_MAX = 100;

/** Those in every base table still there, retired ones too. Nothing is read where no deletion was carried out. */
export async function cellsLeftBehind(
  tx: ReadTx,
): Promise<{ readonly left: readonly LeftCellEntry[]; readonly total: number }> {
  const executed = await tx.query<{ seq: unknown; id: string }>(
    `SELECT e.seq, t.body::jsonb ->> 'deletion' AS id FROM log_events e
     JOIN log_content t ON t.seq = e.seq AND t.path = 'target' WHERE e.type = 'deletion.executed'`,
  );
  if (executed.rows.length === 0) return { left: [], total: 0 };
  const deletion = new Map(executed.rows.map((x) => [Number(x.seq), x.id]));
  const tables = await tx.query<{ table_id: string }>("SELECT table_id FROM catalog ORDER BY 1");
  const physical = await physicalTablesOf(tx, new Set(tables.rows.map((x) => x.table_id)));
  const all: LeftCellEntry[] = [];
  for (const [table, versions] of physical)
    for (const p of versions)
      for (const c of await leftCellsIn(tx, p.name))
        all.push({
          table,
          row: c.row,
          field: c.field,
          seq: c.source,
          deletion: deletion.get(c.tombstone) ?? "",
        });
  return { left: all.slice(0, LISTED_MAX), total: all.length };
}
