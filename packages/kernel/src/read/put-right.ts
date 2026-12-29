// The value a past cell should have had, on a row an earlier release left not converted (5 kg read
// as 5 g; 09-event-format §5.14): for what a decision still open would go back to
// (`ConflictDetail.previous`). A read by record time is not changed: it gives what was read then.

import type { CompiledBaseTable, FieldId, FieldValue, Seq } from "@fluxvita/saveslot-contract-core";
import type { RowCell } from "../pending/index.ts";
import {
  constsOf,
  givenBefore,
  itemsInShape,
  rebuildsOf,
  rowItems,
  slotVersions,
  versionOfItem,
} from "../schema/index.ts";
import type { ReadTx } from "../store/ports.ts";

export interface PutRightInput {
  readonly slot: string;
  /** The version of the slot the cells are read in. */
  readonly sv: number;
  readonly table: CompiledBaseTable;
  readonly row: string;
}

/** Whether `cell` gives a value a write or a write-back of the row gave. */
const valued = (c: RowCell) =>
  c.src_event !== null && c.revoked !== true && c.no_value !== true && c.withheld !== true;

/**
 * `cells`, each with the value of the contribution it came from, converted to version `sv`, in
 * `right`: what a write back to it gives. The contribution is the one the cell names: only what the
 * cell held can be wrong, whether an operation has put the row right since, or none has. As they
 * are on a table no switch rebuilt, where a cell holds what was given. So is a cell whose content a
 * cancellation gave again in a version after `sv` (a closed item is read in the version it was last
 * open in): a value is converted to later versions only, and what the cell holds stands.
 */
export async function putRight(
  tx: ReadTx,
  input: PutRightInput,
  cells: readonly RowCell[],
): Promise<RowCell[]> {
  const versions = await slotVersions(tx, input.slot);
  if (rebuildsOf(versions, input.table.id).length === 0 || !cells.some(valued)) return [...cells];

  const items = await givenBefore(
    tx,
    await rowItems(tx, input.table.id, input.row, constsOf(tx, input.slot)),
  );
  return cells.map((c) => {
    if (!valued(c)) return c;
    const item = items.find(
      (x) =>
        x.event === (Number(c.src_event) as Seq) &&
        x.target === (c.src_field as FieldId) &&
        x.k === Number(c.src_k),
    );
    if (item === undefined || versionOfItem(versions, item) > input.sv) return c;
    const shaped = itemsInShape(versions, input.table.id, input.sv, [item]);
    const content = shaped.ok ? shaped.items[0]?.content : undefined;
    return content?.kind === "value" ? { ...c, right: content.value } : c;
  });
}

/** The value `putRight` gave a cell; undefined: none, and what the cell holds stands. */
export const rightValue = (c: RowCell): FieldValue | undefined =>
  "right" in c ? (c["right"] as FieldValue) : undefined;
