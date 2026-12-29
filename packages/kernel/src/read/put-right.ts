// The value a past cell should have had, where a `values.resettled` has since put its field right on
// the row (09-event-format §5.14): for what a decision still open would go back to
// (`ConflictDetail.previous`). A read by record time is not changed: it gives what was read then.

import type { CompiledBaseTable, FieldId, FieldValue, Seq } from "@fluxvita/saveslot-contract-core";
import type { RowCell } from "../pending/index.ts";
import { constsOf, itemsInShape, rowItems, slotVersions } from "../schema/index.ts";
import type { ReadTx } from "../store/ports.ts";
import { READABLE_CONTENT } from "../store/readable-content.ts";

export interface PutRightInput {
  readonly slot: string;
  /** The version of the slot the cells are read in. */
  readonly sv: number;
  readonly table: CompiledBaseTable;
  readonly row: string;
  /** The operation the cells are read at. */
  readonly at: number;
  /** The last operation looked at: one after it is not known here. */
  readonly upTo: number;
}

/** Whether `cell` gives a value a write or a write-back of the row gave. */
const valued = (c: RowCell) =>
  c.src_event !== null && c.revoked !== true && c.no_value !== true && c.withheld !== true;

/**
 * `cells`, those of a field put right after `at` with the value of the contribution they came from,
 * converted to version `sv`, in `right`. The contribution is the same before and after: only what
 * the cell held was wrong.
 */
export async function putRight(
  tx: ReadTx,
  input: PutRightInput,
  cells: readonly RowCell[],
): Promise<RowCell[]> {
  const listed = await tx.query<{ body: string }>(
    `SELECT c.body FROM log_events e JOIN ${READABLE_CONTENT} c ON c.seq = e.seq AND c.path LIKE 'rows/%'
     WHERE e.type = 'values.resettled' AND e.slot = $1 AND e.op > $2 AND e.op <= $3`,
    [input.slot, input.at, input.upTo],
  );
  const fields = new Set<string>();
  for (const x of listed.rows) {
    const b = JSON.parse(x.body) as { row?: string; entity?: string; fields: string[] };
    if ((b.row ?? b.entity) === input.row) for (const f of b.fields) fields.add(f);
  }
  if (!cells.some((c) => fields.has(c.field_id) && valued(c))) return [...cells];

  const items = await rowItems(tx, input.table.id, input.row, constsOf(tx, input.slot));
  const versions = await slotVersions(tx, input.slot);
  return cells.map((c) => {
    if (!fields.has(c.field_id) || !valued(c)) return c;
    const item = items.find(
      (x) =>
        x.event === (Number(c.src_event) as Seq) &&
        x.target === (c.src_field as FieldId) &&
        x.k === Number(c.src_k),
    );
    if (item === undefined) return c;
    const shaped = itemsInShape(versions, input.table.id, input.sv, [item]);
    const content = shaped.ok ? shaped.items[0]?.content : undefined;
    return content?.kind === "value" ? { ...c, right: content.value } : c;
  });
}

/** The value `putRight` gave a cell; undefined: none, and what the cell holds stands. */
export const rightValue = (c: RowCell): FieldValue | undefined =>
  "right" in c ? (c["right"] as FieldValue) : undefined;
