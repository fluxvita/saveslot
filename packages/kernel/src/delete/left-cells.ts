// What deletions carried out left in the version tables, for `log.verify` (`left_cells`): the cells of
// every base table whose giver is cleared (../store/given-cells.ts). IDs only, never a value.

import { physicalTablesOf } from "../apply/apply.ts";
import type { LeftCellEntry } from "../log/verify.ts";
import { clearedCells } from "../store/given-cells.ts";
import type { ReadTx } from "../store/ports.ts";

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
      for (const c of await clearedCells(tx, p.name))
        all.push({
          table,
          row: c.row,
          field: c.field,
          seq: c.source,
          deletion: deletion.get(c.by) ?? "",
        });
  return { left: all.slice(0, LISTED_MAX), total: all.length };
}
