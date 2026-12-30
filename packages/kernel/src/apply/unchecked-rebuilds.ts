// A schema switch whose `tables/<t>` a replay cannot hold the rebuilt table to (09-event-format
// §5.5): the checksum is of the table as it was built then, and a deletion confirmed since has
// cleared content that went into it. A deletion lists the checksums it makes invalid (§5.9
// `positions`), so there is normally nothing left to compare; up to 0.7.0-rc.0 one could leave out
// a switch between an item it only gave again and itself, and the log has that for good. Read only
// where the table does not agree: a log that lists them all never comes here.

import type { Seq } from "@fluxvita/saveslot-contract-core";
import { CONTRIBUTION } from "../store/erased.ts";
import type { ReadTx } from "../store/ports.ts";
import { givesItemsAgain } from "../store/restating.ts";

/**
 * A rebuilt table a replay did not compare with the checksum its switch records: for the host's log,
 * no content. A log this version wrote gives none. A replay whose caller does not ask to be told of
 * them stops at such a table, as at any other that differs: so do the tests on this version's logs.
 */
export interface UncheckedRebuild {
  /** The `seq` of the switch. */
  readonly switch: Seq;
  /** The table's ID. */
  readonly table: string;
  /** The deletions that cleared what went into it: each its tombstone's `seq`, or its confirmation's where the file holds a placeholder. */
  readonly cleared_by: Seq[];
}

/**
 * The deletions that cleared, after the switch at `seq`, a block that went into its rebuild of
 * `table`: a contribution of a write on the table before it, a constant's stretch filled into the
 * table by it or an earlier switch, or an item an earlier deletion or cancellation gave again on
 * one of its rows. Such an event with rows on several tables counts for each of them, whichever item
 * was cleared: a cleared `restated/<k>` does not say which row it was on, and the deletion that
 * cleared it comes later in the log, which an import has not read yet. A block a deletion pending at the switch lists is not one: the table was built
 * without it then as well. Addresses, `removed_by` and metadata blocks only; none: the table has to
 * agree with its checksum.
 */
export async function clearedSinceSwitch(tx: ReadTx, seq: Seq, table: string): Promise<Seq[]> {
  const r = await tx.query<{ by: unknown }>(
    `SELECT DISTINCT COALESCE(c.placeholder_of, c.removed_by) AS by
     FROM log_events e JOIN log_content c ON c.seq = e.seq
     WHERE e.seq <= $1 AND (c.placeholder_of > $1 OR c.removed_by > $1)
       AND ((e.type = 'write.base' AND e.target_table = $2 AND c.path ~ $3)
         OR (e.type = 'schema.switched' AND starts_with(c.path, 'backfill/' || $2 || '/'))
         OR (${givesItemsAgain("e")} AND starts_with(c.path, 'restated/') AND EXISTS (
           SELECT 1 FROM log_content t WHERE t.seq = e.seq
             AND (t.path LIKE 'results/%/target' OR t.path LIKE 'rows/%')
             AND t.body IS NOT NULL AND t.body::jsonb ->> 'table' = $2)))
       AND NOT EXISTS (SELECT 1 FROM pending_blocks p WHERE p.seq = c.seq AND p.path = c.path)
     ORDER BY 1`,
    [seq, table, CONTRIBUTION.source],
  );
  return r.rows.map((x) => Number(x.by) as Seq);
}
