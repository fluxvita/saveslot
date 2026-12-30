// What a switch of version does to the deletions of a table's rows (07-scope-v1 «7. Deletion»).

import type { CompiledBaseTable, CompiledSchema } from "@fluxvita/saveslot-contract-core";
import { addsOptionalFieldsOnly, tableMapOf, tightenedOf } from "./convert.ts";
import type { SlotVersion } from "./shapes.ts";

/**
 * The base tables a switch from `before` to `after` gives a new physical table otherwise than by
 * adding optional fields: a deletion of a row written there before is replayed through the switch
 * (03-deletion «Replay rules»). Whether they were ever written is not
 * looked at. A table dropped is not one (03-deletion «Rows of a table dropped since»).
 */
export function tablesRebuilt(before: CompiledSchema, after: CompiledSchema): string[] {
  return before.tables.flatMap((was) => {
    const now = after.tables.find((t) => t.id === was.id);
    if (was.kind !== "base" || now?.kind !== "base") return [];
    return now.physical.table !== was.physical.table && !addsOptionalFieldsOnly(was, now)
      ? [was.id]
      : [];
  });
}

/**
 * The base tables a switch from `before` to `after` gives a constant `backfill` for: on a row it
 * fills one into, what was written before can no longer be deleted by its source (07-scope-v1
 * «7. Deletion»). `changes`: the switch's. Whether they were ever written is not looked at.
 */
export function tablesFilled(
  before: CompiledSchema,
  after: CompiledSchema,
  changes: Parameters<typeof tightenedOf>[0],
): string[] {
  return tablesRebuilt(before, after).filter((id) => {
    const of = (c: CompiledSchema) => c.tables.find((t) => t.id === id) as CompiledBaseTable;
    const m = tableMapOf(of(before), of(after), tightenedOf(changes, id));
    return m.tightened.length > 0 || m.added.some((x) => x.backfill !== undefined);
  });
}

/**
 * From when on rows of `table` may be referred to (`TableShape.referable`): the event of the switch
 * to the first of `versions`, those of the slot that took effect, in which a ref field names it;
 * false: none does. A later version without the field changes nothing: a reference written before it
 * stays in the log.
 */
export function referableSince(versions: readonly SlotVersion[], table: string): number | false {
  const first = versions.find((v) =>
    v.compiled.tables.some(
      (t) =>
        t.kind === "base" &&
        (t as CompiledBaseTable).fields.some(
          (f) => f.type === "ref" && (f as { ref?: { table: string } }).ref?.table === table,
        ),
    ),
  );
  return first === undefined ? false : (first.switchedSeq as number);
}
