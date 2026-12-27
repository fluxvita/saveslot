// A row or entity a carried-out deletion took away whole (03-deletion «Writes after the deletion is
// carried out»): it stays away, and a write naming it is `not_found`. While the deletion is
// pending, `loadRow` (./pipeline.ts) tells it by replaying without the pending ones; once carried
// out its content is gone, so it is told by the values that are left.

import { EVERYTHING, type RowState } from "../judge/index.ts";
import { effective } from "../judge/state.ts";
import { executedTouching } from "../store/erased.ts";
import type { ReadTx } from "../store/ports.ts";
import { within } from "../time/index.ts";

/**
 * Whether the row or entity would exist with the revokes in effect set aside: every field that
 * decides it still has a value of its own (03-deletion «Replay rules»), on a state table all of
 * them somewhere at once. A write-back of "no value" is set aside with them: it gives back what a
 * revoke left.
 */
function existsWithRevokesAside(state: RowState): boolean {
  const { valued } = state.table;
  const values = state.items.filter((x) => x.target !== "existence" && x.content.kind === "value");
  if (!state.isState) {
    const given = values.filter((x) => effective(x.status));
    return (
      valued.every((f) => given.some((x) => x.target === f)) &&
      given.some((x) => x.content.kind === "value" && x.content.value !== null)
    );
  }
  return state.pieces().some((p) => {
    const given = values.filter(
      (x) => x.status === "applied" && within(p, x.valid) && !state.registeredOn(x, p, EVERYTHING),
    );
    return (
      given.some((x) => x.schemaConst !== undefined) ||
      (given.length > 0 && valued.every((f) => given.some((x) => x.target === f)))
    );
  });
}

/**
 * Whether the row, in `state`, is absent because deletions took its content and one that touched it
 * was carried out. `events`: its events' seqs. Where setting the revokes in effect aside would show
 * it, it is absent because it was revoked, whatever put the revoke in effect: undoing that brings
 * it back.
 */
export async function goneByDeletion(
  tx: ReadTx,
  state: RowState,
  events: readonly number[],
): Promise<boolean> {
  return !existsWithRevokesAside(state) && (await executedTouching(tx, events));
}
