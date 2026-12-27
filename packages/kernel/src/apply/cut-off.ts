// What a switch of version does to the deletions of a table's rows (07-scope-v1 «7. Deletion»).

import type { CompiledBaseTable, CompiledSchema } from "@fluxvita/saveslot-contract-core";
import type { ReadTx } from "../store/ports.ts";
import { addsOptionalFieldsOnly, tableMapOf, tightenedOf } from "./convert.ts";
import { slotVersions } from "./shapes.ts";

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

/** The tables rebuilt, and the base tables it drops: a deletion in its grace period holds such a switch up. */
export function tablesCutOff(before: CompiledSchema, after: CompiledSchema): string[] {
  const dropped = before.tables
    .filter(
      (t) => t.kind === "base" && !after.tables.some((x) => x.id === t.id && x.kind === "base"),
    )
    .map((t) => t.id);
  const cut = new Set<string>([...dropped, ...tablesRebuilt(before, after)]);
  return before.tables.map((t) => t.id as string).filter((id) => cut.has(id));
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
