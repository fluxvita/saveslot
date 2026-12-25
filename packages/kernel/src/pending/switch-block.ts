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
import { addsOptionalFieldsOnly } from "../apply/convert.ts";
import type { ReadTx } from "../store/ports.ts";
import { type PendingBlock, readPendingTargets } from "./pending-targets.ts";

/**
 * The base tables whose rows a switch from `before` to `after` leaves to a deletion that can no
 * longer be cancelled, nor made by source later: those it drops, and those it gives a new physical
 * table otherwise than by adding optional fields (07-scope-v1 «7. Deletion»). Whether they were ever
 * written is not looked at.
 */
export function tablesCutOff(before: CompiledSchema, after: CompiledSchema): string[] {
  return before.tables.flatMap((was) => {
    if (was.kind !== "base") return [];
    const now = after.tables.find((t) => t.id === was.id);
    if (now?.kind !== "base") return [was.id];
    return now.physical.table !== was.physical.table && !addsOptionalFieldsOnly(was, now)
      ? [was.id]
      : [];
  });
}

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
