// The switches a deletion still pending holds up (03-deletion «Cancelling a deletion and the grace
// period»; 07-schema-evolution «Judged again at confirmation»): one that rebuilds a
// table otherwise than by adding optional fields would leave a deletion that affects a row of it with
// no way to be cancelled. One that drops a table is not held up: the deletion is carried out, or
// cancelled, after it (03-deletion «Rows of a table dropped since»). Judged where the switch is, when
// a draft is confirmed and again when its migration builds; a draft's detail and the list say how it
// stands as they are read. A draft applied as it is submitted is not judged: it rebuilds no written
// table (ops/schema-change.ts refuses to).

import type { CompiledSchema } from "@fluxvita/saveslot-contract-core";
import { tablesRebuilt } from "../apply/cut-off.ts";
import type { ReadTx } from "../store/ports.ts";
import { type PendingBlock, readPendingTargets } from "./pending-targets.ts";

/** The pending deletions that hold up a switch from `before` to `after`; none when it may go ahead. */
export async function switchBlock(
  tx: ReadTx,
  before: CompiledSchema,
  after: CompiledSchema,
): Promise<PendingBlock | undefined> {
  const tables = tablesRebuilt(before, after);
  return tables.length === 0 ? undefined : (await readPendingTargets(tx)).onTables(tables);
}

/**
 * The message of a confirmation that `switchBlock` refuses (`pending_deletion_target`; `param`
 * `decision`).
 */
export const SWITCH_BLOCKED =
  "the switch would rebuild a table a deletion still in its grace period affects, and the deletion could then not be cancelled: do it after the deletion runs, or cancel it first";
