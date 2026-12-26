// What a switch of version does to the deletions of a table's rows (07-scope-v1 «7. Deletion»).

import type { CompiledBaseTable, CompiledSchema } from "@fluxvita/saveslot-contract-core";
import type { ReadTx } from "../store/ports.ts";
import { addsOptionalFieldsOnly } from "./convert.ts";
import { slotVersions } from "./shapes.ts";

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

/**
 * Whether rows of `table` may be referred to (`TableShape.referable`): a ref field of the slot names
 * it in any of `versions`, every version of the slot that took effect (a reference written under an
 * earlier one stays in the log; under a draft that never took effect none can be written). Better
 * refuse more than judge a revoke again without its referrers.
 */
export function referableIn(versions: readonly CompiledSchema[], table: string): boolean {
  return versions.some((v) =>
    v.tables.some(
      (t) =>
        t.kind === "base" &&
        (t as CompiledBaseTable).fields.some(
          (f) => f.type === "ref" && (f as { ref?: { table: string } }).ref?.table === table,
        ),
    ),
  );
}

/**
 * The base tables of `before` that a switch to `after` lets be referred to for the first time in the
 * slot. A deletion's replay then refuses some of the revokes on them (`referableIn`), so one still
 * pending might not be cancelled any more.
 */
export async function tablesFirstReferred(
  tx: ReadTx,
  before: CompiledSchema,
  after: CompiledSchema,
): Promise<string[]> {
  const added = before.tables
    .filter((t) => t.kind === "base")
    .map((t) => t.id)
    .filter((id) => referableIn([after], id) && !referableIn([before], id));
  if (added.length === 0) return [];
  const versions = (await slotVersions(tx, before.slot)).map((v) => v.compiled);
  return added.filter((id) => !referableIn(versions, id));
}
