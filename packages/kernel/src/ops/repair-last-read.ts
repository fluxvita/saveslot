// Removing, on opening a tenant, what callers last read of the rows of a slot deleted whole
// (03-deletion «Deleting a whole slot»), which earlier releases left where a deletion had taken the
// row's first write before: they found the slot's rows by the register of first writes. Each entry
// has the row's ID, the version read, who read it and in which task.
//
// An entry goes only where the log's headers have its row in a slot deleted whole. One of a live
// slot's row stays, and so does one whose row no header names. Looked for at every opening by a plain
// read, and only in a tenant that had a slot deleted whole; only where there is some is the write
// lock taken, and everything looked for again under it. No event is written. The residue progress
// goes back to before those slots' tombstones, so that the clean-up after the opening
// (./purge-residue.ts) rewrites the table.

import type { Seq } from "@fluxvita/saveslot-contract-core";
import type { ReadTx, TenantStore } from "../store/ports.ts";
import { residueBackTo } from "./purge-residue.ts";
import type { SourcesRepaired } from "./repair-sources.ts";

interface Left {
  readonly row: string;
  readonly slot: string;
}

/**
 * The rows with such an entry. A registered row is of a live slot, and is passed over by its key. The
 * others are looked up by the log's index on table and row, in the tables no live slot has: these
 * are told one by one from that index too, so that the log is not read through.
 */
async function leftEntries(tx: ReadTx): Promise<readonly Left[]> {
  const any = await tx.query("SELECT 1 FROM deleted_slot_ids LIMIT 1");
  if (any.rows.length === 0) return [];
  const r = await tx.query<{ id: string; slot: string }>(
    `WITH RECURSIVE named(id) AS (
       (SELECT target_table FROM log_events WHERE target_table IS NOT NULL
        ORDER BY target_table LIMIT 1)
       UNION ALL
       SELECT (SELECT e.target_table FROM log_events e WHERE e.target_table > n.id
               ORDER BY e.target_table LIMIT 1)
       FROM named n WHERE n.id IS NOT NULL
     ), gone AS MATERIALIZED (
       SELECT n.id FROM named n
       WHERE n.id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM catalog c WHERE c.table_id = n.id)
     ), read AS MATERIALIZED (
       SELECT DISTINCT l.target AS id FROM last_read l
       WHERE l.kind = 'ver' AND NOT EXISTS (SELECT 1 FROM row_origins o WHERE o.row_id = l.target)
     )
     SELECT r.id, x.slot FROM read r CROSS JOIN gone g CROSS JOIN LATERAL (
       SELECT e.slot FROM log_events e WHERE e.target_table = g.id AND e.target_row = r.id LIMIT 1) x
     WHERE EXISTS (SELECT 1 FROM deleted_slot_ids d WHERE d.slot_id = x.slot)
     ORDER BY r.id`,
  );
  return r.rows.map((x) => ({ row: x.id, slot: x.slot }));
}

/** `openTenant`, with the other repairs (./repair-leftovers.ts). */
export async function repairLastRead(store: TenantStore): Promise<SourcesRepaired> {
  const found = await store.read(leftEntries);
  if (found.length === 0) return { repaired: [], failed: [] };
  try {
    return await store.write(async (tx) => {
      const left = await leftEntries(tx);
      if (left.length === 0) return { repaired: [], failed: [] };
      const ids = left.map((x) => x.row);
      await tx.query("DELETE FROM last_read WHERE kind = 'ver' AND target = ANY($1)", [
        ids,
      ] as never);
      const first = await tx.query<{ seq: unknown }>(
        "SELECT min(seq) AS seq FROM log_events WHERE type = 'deletion.executed' AND slot = ANY($1)",
        [[...new Set(left.map((x) => x.slot))]] as never,
      );
      const seq = first.rows[0]?.seq;
      if (seq !== null && seq !== undefined) await residueBackTo(tx, Number(seq) as Seq);
      return { repaired: ids, failed: [] };
    });
  } catch (error) {
    return { repaired: [], failed: found.map((x) => ({ id: x.row, error })) };
  }
}
