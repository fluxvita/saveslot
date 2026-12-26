// Removing, on opening a tenant, what a deletion carried out by 0.6.0 or earlier left in the tables
// of retired schema versions (03-deletion «The version table when a deletion is executed»). Those
// releases treated a retired table as the current one: the deleted values stayed in its row and in
// cells opened at the confirmation. Nothing reads them, but they are in the database and its backups.
//
// Every stretch a deletion erased is in `erased_stretches`, whichever release carried it out, so what
// should be gone is known without the log: on a table retired before the confirmation, the row, and
// whatever its version table holds past the stretch's start. Looked for at every opening by a plain
// read; only where there is some is the write lock taken, and everything looked for again under it.
// What is done then is what this version does on carrying a deletion out (`eraseRetiredIn`). No
// event is written. The residue progress goes back to before those deletions, so that the clean-up
// after the opening (./purge-residue.ts) takes what the rows removed now leave in the files too.

import type { Seq } from "@fluxvita/saveslot-contract-core";
import { physicalTablesOf } from "../apply/apply.ts";
import { eraseRetiredIn } from "../apply/erase.ts";
import type { PhysicalTable } from "../apply/model.ts";
import type { ReadTx, TenantStore } from "../store/ports.ts";
import type { SourcesRepaired } from "./repair-sources.ts";

interface Leftover {
  readonly physical: PhysicalTable;
  readonly id: string;
  /** The earliest start of the row's stretches erased after the table was retired. */
  readonly from: Seq;
  /** The earliest confirmation of the deletions they are of. */
  readonly confirmed: Seq;
}

async function leftovers(tx: ReadTx): Promise<Leftover[]> {
  const ids = await tx.query<{ id: string }>(
    "SELECT DISTINCT table_id AS id FROM erased_stretches",
  );
  const tables = await physicalTablesOf(tx, new Set(ids.rows.map((x) => x.id)));
  const out: Leftover[] = [];
  for (const [table, physical] of tables) {
    for (const t of physical) {
      if (t.retired === undefined) continue;
      const r = await tx.query<{ id: string; o: unknown; c: unknown }>(
        `SELECT x.row_id AS id, min(x.rec_from) AS o, min(x.rec_to) AS c FROM erased_stretches x
         WHERE x.table_id = $1 AND x.rec_to > $2
           AND (EXISTS (SELECT 1 FROM "${t.name}__ver" v WHERE v.row_id = x.row_id
                  AND (v.rec_from >= x.rec_from OR v.rec_to IS NULL OR v.rec_to > x.rec_from))
             OR EXISTS (SELECT 1 FROM "${t.name}" b
                  WHERE b.${t.state ? "entity_id" : "row_id"} = x.row_id))
         GROUP BY x.row_id ORDER BY x.row_id`,
        [table, t.retired],
      );
      for (const x of r.rows)
        out.push({
          physical: t,
          id: x.id,
          from: Number(x.o) as Seq,
          confirmed: Number(x.c) as Seq,
        });
    }
  }
  return out;
}

/** `openTenant`, with `repairSources`. Two processes at once: the second finds nothing left. */
export async function repairRetired(store: TenantStore): Promise<SourcesRepaired> {
  const found = await store.read(leftovers);
  if (found.length === 0) return { repaired: [], failed: [] };
  const idsOf = (xs: readonly Leftover[]) => [...new Set(xs.map((x) => x.id))];
  try {
    return await store.write(async (tx) => {
      const left = await leftovers(tx);
      for (const x of left) await eraseRetiredIn(tx, x.physical, x.id, x.from);
      const still = new Set(idsOf(await leftovers(tx)));
      if (left.length > 0)
        await tx.query(
          "UPDATE residue_progress SET tombstone_seq = LEAST(tombstone_seq, $1) WHERE id = 1",
          [Math.min(...left.map((x) => x.confirmed))],
        );
      return {
        repaired: idsOf(left).filter((id) => !still.has(id)),
        failed: [...still].map((id) => ({ id })),
      };
    });
  } catch (error) {
    return { repaired: [], failed: idsOf(found).map((id) => ({ id, error })) };
  }
}
