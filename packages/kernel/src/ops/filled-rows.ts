// The stored derived tables that read what a schema switch filled a constant `backfill` into.
// Not among what ./index.ts exports: the switch that makes one be left behind is the tests' alone.

import type { CompiledSchema } from "@fluxvita/saveslot-contract-core";
import { filledFields } from "../apply/fills.ts";
import type { SlotVersion } from "../apply/shapes.ts";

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
