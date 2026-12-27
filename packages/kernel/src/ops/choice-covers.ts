// What stands and a choice a person made in a conflict covers only after a deletion: values, and
// stretches somebody took the value away from
// (04-contract-types `DeletionPreviewResult.now_overridden`; 03-data-model/03-deletion.md «What the
// preview and the receipt must state»). A value taken lands again when a deletion is replayed. Where
// nobody who stands states any more the day it stopped at, it runs on to the next day stated
// (../judge/repeated.ts), over what somebody said there since: a person sees each such stretch,
// with the value it has and the one it gets, before they confirm.

import type { FieldId, FieldValue, Seq } from "@fluxvita/saveslot-contract-core";
import { contributionKey, type OpRecord } from "../judge/model.ts";
import { EVERYTHING, type RowState } from "../judge/state.ts";
import type { Interval } from "../time/index.ts";

export interface NowOverridden {
  /** The resolution: `take_candidate` or `take_previous`. */
  readonly by: Seq;
  readonly decision: "take_candidate" | "take_previous";
  /** The write covered: the one whose value stands, or that left the stretch without one. */
  readonly seq: Seq;
  readonly field: FieldId;
  readonly valid: Interval;
  /** Null where that write, a revoke for one, left no value. */
  readonly before: FieldValue | null;
  /** Null where the choice leaves no value. */
  readonly after: FieldValue | null;
}

/** By field, in the order of the days. `deleted`: the contributions this deletion takes away. */
export function nowOverridden(
  records: readonly OpRecord[],
  fields: readonly FieldId[],
  before: RowState,
  after: RowState,
  deleted: ReadonlySet<string>,
): NowOverridden[] {
  const choices = new Map(
    records.flatMap((r) =>
      r.kind === "take_candidate" || r.kind === "take_previous"
        ? [[r.event as number, r.kind] as const]
        : [],
    ),
  );
  if (choices.size === 0) return [];
  const out: NowOverridden[] = [];
  for (const f of fields) {
    for (const wide of after.pieces()) {
      const now = after.fieldState(f, wide, EVERYTHING);
      const by = now.kind === "value" ? now.by : after.noValueBy(f, wide, EVERYTHING);
      const decision = by === undefined ? undefined : choices.get(by.event);
      if (by === undefined || decision === undefined) continue;
      for (const valid of before.piecesIn([wide])) {
        const was = before.fieldState(f, valid, EVERYTHING);
        const over = was.kind === "none" ? before.noValueBy(f, valid, EVERYTHING) : was.by;
        // Nobody ever said anything there: nothing is covered.
        if (over === undefined || over.event === by.event) continue;
        if (deleted.has(contributionKey(over.event, over.target))) continue;
        if (was.kind !== "value" && now.kind !== "value") continue;
        if (before.token(f, valid, EVERYTHING) === after.token(f, wide, EVERYTHING)) continue;
        const last = out.at(-1);
        const one = {
          by: by.event as Seq,
          decision,
          seq: over.event as Seq,
          field: f,
          before: was.kind === "value" ? was.value : null,
          after: now.kind === "value" ? now.value : null,
        };
        if (
          last !== undefined &&
          last.field === f &&
          last.by === one.by &&
          last.seq === one.seq &&
          last.valid.to !== null &&
          last.valid.to === valid.from
        ) {
          out[out.length - 1] = { ...last, valid: { from: last.valid.from, to: valid.to } };
        } else out.push({ ...one, valid });
      }
    }
  }
  return out;
}
