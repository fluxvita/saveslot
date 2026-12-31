// Rows a schema switch filled a constant `backfill` into, on which this version refuses to plan a
// deletion or a cancellation (07-scope-v1 «7. Deletion», `schema_const`), and the stored derived
// tables that read what it filled. Not among what ./index.ts exports: the switch that lifts the
// refusal is the tests' alone.

import type { CompiledSchema } from "@fluxvita/saveslot-contract-core";
import { filledFields } from "../apply/fills.ts";
import type { SlotVersion } from "../apply/shapes.ts";
import type { ReadTx } from "../store/ports.ts";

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

let notFollowed = false;
/**
 * Tests only: a switch and a deletion as the releases before 0.7.3 made them, which compute again
 * neither a derived table reading a field filled nor, after one was left so, the whole of it.
 */
export const fillsNotFollowedForTests = (on: boolean): void => {
  notFollowed = on;
};
/** Whether a derived table that reads a field filled is brought up to date: always, but in tests. */
export const fillsFollowed = (): boolean => !notFollowed;

/**
 * The stored derived tables reading one of `tables` whose rule reads a field of it that a switch
 * filled. A switch of a release before 0.7.3 did not compute them again, and may have left one with
 * groups no row is in any more: a deletion and its cancellation compute these whole.
 */
export function readsFilled(
  schema: CompiledSchema,
  versions: readonly SlotVersion[],
  tables: ReadonlySet<string>,
): Set<string> {
  if (notFollowed) return new Set();
  return new Set(
    schema.tables.flatMap((t) =>
      t.kind === "derived" &&
      t.rule.depends_on.some(
        (d) => tables.has(d.table) && filledFields(versions, d.table).has(d.field),
      )
        ? [t.id]
        : [],
    ),
  );
}
