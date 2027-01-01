// Version cells by the block that gave them their value (03-deletion «The version table when a
// deletion is executed»): the latest restatement of the cell's item that counts, else the item's own
// block, as `giverOf` (./readable-content.ts) has it: an item given again keeps its value
// where its own block is gone. Read for a set of cells at once, existence too.
//
// - `clearedCells`: the giver is cleared. Carrying a deletion out leaves none where the tables are
//   what the log gives; one lost or changed by something other than an operation may have been past
//   the erased stretch. `log.verify` lists them over every base table
//   (../delete/left-cells.ts).
// - `outlivingCells`: the giver is listed by a deletion still pending, and the cell is in effect past
//   its confirmation, which closed it. To be asked before the tombstone: a restatement it clears has
//   no body any more, and names no item.
//
// Addresses and identities only, never a value. Not told: a cell of a constant a schema change
// filled in, whose index moves when one before it is cleared; and, of `clearedCells`, one whose
// giver is a cleared restatement, which the item's own block or an earlier restatement stands for.

import type { Seq } from "@fluxvita/saveslot-contract-core";
import type { ReadTx } from "./ports.ts";
import { cancellationOf } from "./readable-content.ts";
import { givesItemsAgain } from "./restating.ts";

/** A version cell a block gave that a deletion cleared, or lists. */
export interface GivenCell {
  /** Where it is in its version table (`ctid`), for a statement of the same transaction. */
  readonly at: string;
  /** Row or entity ID. */
  readonly row: string;
  readonly field: string;
  /** The event of the cell's item. */
  readonly source: Seq;
  readonly recFrom: Seq;
  /** The tombstone that cleared the block, or the confirmation that lists it. */
  readonly by: Seq;
  /** That confirmation gives the item again: the cell may hold its value past it. */
  readonly kept: boolean;
}

async function cellsGiven(
  tx: ReadTx,
  name: string,
  ids: readonly string[] | undefined,
  by: string,
  kept: string,
  which: string,
): Promise<GivenCell[]> {
  if (!/^t_t[1-9][0-9]{0,8}_v[1-9][0-9]{0,8}$/.test(name)) {
    throw new Error(`not a physical table: ${JSON.stringify(name)}`);
  }
  const r = await tx.query<Record<"at" | "row_id" | "field_id", string> & Record<string, unknown>>(
    `WITH cells AS MATERIALIZED (
       SELECT v.ctid AS at, v.row_id, v.field_id, v.src_event, v.src_field, v.src_k, v.rec_from, v.rec_to
       FROM "${name}__ver" v
       WHERE v.src_event IS NOT NULL AND v.src_field IS NOT NULL${ids === undefined ? "" : " AND v.row_id = ANY($1)"}
     ), again AS MATERIALIZED (
       SELECT c.seq, c.path, (c.body::jsonb ->> 'event')::bigint AS event,
         COALESCE(c.body::jsonb ->> 'field', 'existence') AS field,
         COALESCE(c.body::jsonb ->> 'k', c.body::jsonb ->> 'existence')::int AS k,
         ${cancellationOf("e")} AS until
       FROM log_events e JOIN log_content c ON c.seq = e.seq
       WHERE ${givesItemsAgain("e")} AND c.path LIKE 'restated/%' AND c.body IS NOT NULL
         AND (c.body::jsonb ->> 'event')::bigint IN (SELECT src_event FROM cells)
     ), given AS (
       SELECT DISTINCT ON (x.at) x.*, COALESCE(a.seq, x.src_event) AS gseq,
         COALESCE(a.path, CASE x.src_field WHEN 'existence' THEN 'span/existence/'
           ELSE 'fields/' || x.src_field || '/' END || x.src_k) AS gpath
       FROM cells x LEFT JOIN again a ON a.event = x.src_event AND a.field = x.src_field
         AND a.k = x.src_k AND a.seq <= x.rec_from AND (a.until IS NULL OR a.until > x.rec_from)
       ORDER BY x.at, a.seq DESC NULLS LAST
     )
     SELECT g.at::text AS at, g.row_id, g.field_id, g.src_event, g.rec_from, ${by} AS by, ${kept} AS kept
     FROM given g ${which} ORDER BY g.row_id, g.field_id, g.src_event, g.rec_from, g.at`,
    (ids === undefined ? [] : [[...ids]]) as never,
  );
  return r.rows.map((x) => ({
    at: x.at,
    row: x.row_id,
    field: x.field_id,
    source: Number(x["src_event"]) as Seq,
    recFrom: Number(x["rec_from"]) as Seq,
    by: Number(x["by"]) as Seq,
    kept: x["kept"] === true,
  }));
}

/** The cells in physical table `name` whose giver a deletion carried out cleared, of rows `ids` only when given. */
export const clearedCells = (
  tx: ReadTx,
  name: string,
  ids?: readonly string[],
): Promise<GivenCell[]> =>
  cellsGiven(
    tx,
    name,
    ids,
    "c.removed_by",
    "FALSE",
    "JOIN log_content c ON c.seq = g.gseq AND c.path = g.gpath WHERE c.removed_by IS NOT NULL",
  );

/** The cells of rows `ids` whose giver a pending deletion lists, in effect past its confirmation. */
export const outlivingCells = (
  tx: ReadTx,
  name: string,
  ids: readonly string[],
): Promise<GivenCell[]> =>
  cellsGiven(
    tx,
    name,
    ids,
    "p.deletion_seq",
    `EXISTS (SELECT 1 FROM again a WHERE a.event = g.src_event AND a.field = g.src_field
       AND a.k = g.src_k AND a.seq = p.deletion_seq)`,
    `JOIN pending_blocks p ON p.seq = g.gseq AND p.path = g.gpath
     WHERE g.rec_to IS NULL OR g.rec_to > p.deletion_seq`,
  );
