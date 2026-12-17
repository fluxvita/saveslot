// How long a draft's migration would hold the tenant (04-contract-types `SchemaImpact`
// `estimated_seconds`; 08-schema-migration «Building and switching (one write transaction)»: the tenant's reads and
// writes queue while it runs). Shown before the change is confirmed, so the user knows what
// confirming does; the decision record `schema-migration-one-transaction.md` says where.
//
// A rough count, by what a rebuild goes through: the version-table cells of each table the new
// version rebuilds (a table kept with another physical table that has cells), as of the draft's
// operation, so that the same draft read again gives the same; times two, as a build in one write
// transaction rebuilds once on trial and once at the switch; times a constant. None when the draft
// rebuilds no written table.

import type { CompiledSchema } from "@fluxvita/saveslot-contract-core";
import type { ReadTx } from "../store/ports.ts";

/**
 * Seconds a rebuild takes per version-table cell, each pass. Measured on a local store (PGlite, an
 * Apple M4 with 16 GB, the machine under other load): 0.377 ms a cell a pass over 10,000 cells, 0.373
 * ms over 100,000, linear. Taken a third slower than measured, so that the estimate is on the long
 * side; the capacity experiment for schema rebuilds is to set it again.
 */
export const REBUILD_SECONDS_PER_CELL = 0.0005;
/** How many times the build goes through the rows: a trial, then the switch. */
export const REBUILD_PASSES = 2;

/** The estimated pause of switching from `before` to `after`, as of operation `upTo`; or none. */
export async function rebuildEstimate(
  tx: ReadTx,
  before: CompiledSchema,
  after: CompiledSchema,
  upTo: number,
): Promise<number | undefined> {
  let cells = 0;
  for (const t of after.tables) {
    const was = before.tables.find((x) => x.id === t.id);
    if (was?.kind !== "base" || t.kind !== "base") continue;
    if (was.physical.table === t.physical.table) continue;
    const name = was.physical.table;
    if (!new RegExp(`^t_${was.id}_v[1-9][0-9]{0,8}$`).test(name))
      throw new Error(`not a physical table name: ${JSON.stringify(name)}`);
    const r = await tx.query<{ n: unknown }>(
      `SELECT count(*) AS n FROM "${name}__ver" WHERE rec_from <= $1`,
      [upTo],
    );
    cells += Number(r.rows[0]?.n ?? 0);
  }
  if (cells === 0) return undefined;
  return Math.max(1, Math.ceil(cells * REBUILD_SECONDS_PER_CELL * REBUILD_PASSES));
}
