// A row or entity a carried-out deletion took away whole (03-deletion «Writes after the deletion is
// carried out»): it stays away, and a write naming it is `not_found`. While the deletion is
// pending, `loadRow` (./pipeline.ts) compares it with and without the pending ones; once carried
// out its content is gone, so it is told by the values that are left. Both ask whether it exists
// with the revokes in effect set aside, so that carrying the deletion out changes no answer.

import { EVERYTHING, type RowState } from "../judge/index.ts";
import { effective, type Item } from "../judge/state.ts";
import { executedTouching } from "../store/erased.ts";
import type { ReadTx } from "../store/ports.ts";
import { within } from "../time/index.ts";

const isConst = (x: Item) => x.schemaConst !== undefined;

/**
 * Whether the row or entity would exist with the revokes in effect set aside: every field that
 * decides it still has a value of its own (03-deletion «Replay rules»), on a state table all of
 * them somewhere at once. A write-back of "no value" is set aside with them: it gives back what a
 * revoke left.
 */
export function existsWithRevokesAside(state: RowState): boolean {
  const { valued } = state.table;
  const values = state.items.filter((x) => x.target !== "existence" && x.content.kind === "value");
  // A field with no value anywhere has none on any piece: no need to look at each.
  if (!valued.every((f) => values.some((x) => x.target === f)) && !values.some(isConst))
    return false;
  if (!state.isState) {
    const given = values.filter((x) => effective(x.status));
    return (
      valued.every((f) => given.some((x) => x.target === f)) &&
      given.some(
        (x) =>
          x.content.kind === "value" &&
          x.content.value !== null &&
          state.constantOf(x) === undefined,
      )
    );
  }
  return state.pieces().some((p) => {
    const given = values.filter(
      (x) => x.status === "applied" && within(p, x.valid) && !state.registeredOn(x, p, EVERYTHING),
    );
    return (
      given.some(isConst) ||
      (given.length > 0 && valued.every((f) => given.some((x) => x.target === f)))
    );
  });
}

/**
 * Whether the row, in `state`, is absent because deletions took its content and one that touched it
 * was carried out. `events`: its events' seqs. Where setting the revokes in effect aside would show
 * it, it is absent because it was revoked, whatever put the revoke in effect: undoing that brings
 * it back.
 *
 * That it would exist without the deletions is not asked, because it always would: an insertion
 * leaving out a required field is refused, and one never waits to be confirmed, having nothing to
 * overwrite. So a row in the log had all it needs once, and only a deletion takes that away.
 */
export async function goneByDeletion(
  tx: ReadTx,
  state: RowState,
  events: readonly number[],
): Promise<boolean> {
  return !existsWithRevokesAside(state) && (await executedTouching(tx, events));
}
