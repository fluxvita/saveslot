// What a switch of version does to the deletions of a table's rows (07-scope-v1 «7. Deletion»).

import type { CompiledSchema } from "@fluxvita/saveslot-contract-core";
import { addsOptionalFieldsOnly } from "./convert.ts";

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
