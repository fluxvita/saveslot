// Rows a schema switch filled a constant `backfill` into, on which this version refuses to plan a
// deletion or a cancellation, and stored derived tables such a switch left behind their base data,
// on whose base tables it refuses to plan a deletion (07-scope-v1 «7. Deletion», `schema_const`).
// Not among what ./index.ts exports: the switch that lifts both is the tests' alone.

import type { CompiledDerivedTable, CompiledSchema } from "@fluxvita/saveslot-contract-core";
import { filledFields } from "../apply/fills.ts";
import type { SlotVersion } from "../apply/shapes.ts";
import type { ReadTx } from "../store/ports.ts";
import { orFailed } from "./or-failed.ts";
import { ruleFailed, wrongIn } from "./wrong-partitions.ts";

let taken = false;
/** Tests only: plan both on such a row as on any other. What does it is all there. */
export function filledRowsForTests(on: boolean): void {
  taken = on;
}

/** Whether row or entity `id` holds such a constant, and is refused for it. */
export async function refusedForConstant(tx: ReadTx, id: string): Promise<boolean> {
  if (taken) return false;
  const r = await tx.query<{ n: unknown }>(
    "SELECT 1 AS n FROM base_sources WHERE row_id = $1 AND source_kind = 'schema_const' LIMIT 1",
    [id],
  );
  return r.rows.length > 0;
}

/**
 * The first stored derived table a deletion on `tables` reaches that reads a field a switch filled,
 * and whose rows are not what its rule gives: the switch did not compute it again. After such a
 * deletion a replay would stop at a group that has no row any more (09-event-format §5.7). One that
 * agrees with its rule, filled or put right since, is none. A rule that fails on the data is not
 * judged here: the deletion's own refresh reports it.
 */
export async function derivedBehindFill(
  tx: ReadTx,
  schema: CompiledSchema,
  versions: readonly SlotVersion[],
  tables: ReadonlySet<string>,
): Promise<CompiledDerivedTable | undefined> {
  if (taken) return undefined;
  for (const t of schema.tables) {
    if (t.kind !== "derived") continue;
    const reads = t.rule.depends_on;
    if (!reads.some((d) => tables.has(d.table))) continue;
    if (!reads.some((d) => filledFields(versions, d.table).has(d.field))) continue;
    const wrong = await orFailed(tx, (part) => wrongIn(part, schema, t), ruleFailed);
    if (!("failed" in wrong) && wrong.length > 0) return t;
  }
  return undefined;
}
