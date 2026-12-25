// The switches a deletion still pending holds up (03-deletion «Cancelling a deletion and the grace
// period»; 07-schema-evolution «Judged again at confirmation»): one that drops a table, or rebuilds
// it otherwise than by adding optional fields, would leave a deletion that affects a row of it with
// no way to be cancelled. Judged where the switch is, when a draft is confirmed and again when its
// migration builds; a draft's detail and the list say how it stands as they are read.
//
// A draft applied as it is submitted needs no such judgement: it rebuilds no written table
// (ops/schema-change.ts refuses to) and drops none (`drop_table` always waits for a confirmation),
// and a table never written has no row a deletion affects.

import type { CompiledSchema } from "@fluxvita/saveslot-contract-core";
import { tablesCutOff } from "../apply/cut-off.ts";
import type { ReadTx } from "../store/ports.ts";
import { type PendingBlock, readPendingTargets } from "./pending-targets.ts";

/** The pending deletions that hold up a switch from `before` to `after`; none when it may go ahead. */
export async function switchBlock(
  tx: ReadTx,
  before: CompiledSchema,
  after: CompiledSchema,
): Promise<PendingBlock | undefined> {
  const tables = tablesCutOff(before, after);
  return tables.length === 0 ? undefined : (await readPendingTargets(tx)).onTables(tables);
}

/** The message of a confirmation `switchBlock` refuses (`pending_deletion_target`, `decision`). */
export const SWITCH_BLOCKED =
  "the switch would rebuild or drop a table a deletion still in its grace period affects, which could then not be cancelled: confirm after it runs, or cancel it first";
