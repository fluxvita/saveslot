// Which operations a write conflicts with (09-references-conflict-sync «Conflict criteria»): those it
// did not see that changed what it writes, where its value differs from what is there now.

import type { BizPoint, FieldId, OpNumber } from "@fluxvita/saveslot-contract-core";
import {
  canonical,
  type Interval,
  type IntervalSet,
  isNothing,
  meet,
  minus,
  NOTHING,
  startOf,
  unionOf,
  WHOLE,
  within,
} from "../time/index.ts";
import type { ExternalChange, WriteInput } from "./model.ts";
import type { Resolved } from "./resolve.ts";
import { type Item, type Limit, NO_VALUE, type RowState, valueToken } from "./state.ts";

/** What is asked of one part of a field a write judges as an ordinary write. */
export interface JudgedPart {
  /** The interval as resolved on the seen version (a candidate's interval). */
  readonly seenValid: IntervalSet;
  readonly defaultEnd: boolean;
  readonly from: BizPoint | null;
}

/**
 * The group value of W on a piece (09-references-conflict-sync «Conflict criteria»): W's value for the
 * fields of the unit it writes there, the seen version's value for the others; where the seen
 * version has no value, those are empty, as W's write leaves the entity there. The current group
 * value (`groupAt`) is as it is: no value there is the entity not being there.
 */
const asGroup = (t: string) => (t === NO_VALUE ? "none" : t);

function groupOfWrite(
  state: RowState,
  w: WriteInput,
  unit: readonly FieldId[],
  seenRes: ReadonlyMap<FieldId, Resolved>,
  seg: Interval,
  seenAt: (g: FieldId) => Limit,
): string {
  return unit
    .map((g) => {
      const input = w.fields[g];
      const res = seenRes.get(g);
      if (input !== undefined && res !== undefined && within(seg, res.valid)) {
        return valueToken(input.value);
      }
      return asGroup(state.token(g, seg, seenAt(g)));
    })
    .join("|");
}

function groupAt(state: RowState, unit: readonly FieldId[], seg: Interval, at: Limit): string {
  return unit.map((g) => state.token(g, seg, at)).join("|");
}

/** The deletion events of an op's input after the version it saw, before the op. */
export const externalSince = (
  x: { readonly op: OpNumber; readonly external?: readonly ExternalChange[] },
  seen: OpNumber,
): ExternalChange[] => (x.external ?? []).filter((e) => e.op > seen && e.op < x.op);

/** Where a deletion event changed any field of `fields` (the whole time for `"whole"`). */
export const externalOn = (e: ExternalChange, fields: readonly FieldId[]): IntervalSet =>
  unionOf(
    ...fields.map((g) => {
      const c = e.changed.get(g);
      return c === undefined ? [] : c === "whole" ? [WHOLE] : c;
    }),
  );

/**
 * The operations after the seen version (other requests) that W's part conflicts with
 * (09-references-conflict-sync «Conflict criteria» ②③).
 */
export function conflictingOps(
  state: RowState,
  w: WriteInput,
  p: JudgedPart,
  unit: readonly FieldId[],
  seenRes: ReadonlyMap<FieldId, Resolved>,
  seen: OpNumber,
  seenAt: (g: FieldId) => Limit,
  curAt: Limit,
): { ops: OpNumber[]; revoke: boolean } {
  const out: OpNumber[] = [];
  // Where W's group would differ from what is there now, whichever operation is asked about: worked
  // out once, on pieces cut where any of the unit's intervals ends.
  let differing: IntervalSet | undefined;
  const differsOn = (on: IntervalSet): boolean => {
    differing ??= canonical(
      state
        .pieces([p.seenValid, ...unit.flatMap((g) => seenRes.get(g)?.valid ?? []).map((x) => [x])])
        .filter(
          (s) =>
            within(s, p.seenValid) &&
            groupOfWrite(state, w, unit, seenRes, s, seenAt) !== groupAt(state, unit, s, curAt),
        ),
    );
    return !isNothing(meet(differing, on));
  };
  for (const m of state.opsBetween(seen, w.op)) {
    // An item of `m` a deletion event judged again counts there by that event's record only (R1,
    // `WriteInput.exempt`): for a part with an explicit end on a unit of one field, and as the
    // write enters the log. A field group, as a default end, counts at its own operation number
    // (09-references-conflict-sync «Conflict criteria»); one field's exemption never takes away
    // another field's change.
    const one = unit.length === 1 ? (unit[0] as FieldId) : undefined;
    const exempt =
      p.defaultEnd || one === undefined ? NOTHING : (w.exempt?.get(m)?.get(one) ?? NOTHING);
    const changed = minus(unionOf(...unit.map((g) => state.changedBy(m, g))), exempt);
    if (isNothing(changed)) continue;
    if (!state.isState) {
      out.push(m);
      continue;
    }
    const lItems = state.items.filter(
      (x) =>
        x.op === m &&
        x.status === "applied" &&
        (x.target === "existence" || unit.includes(x.target)),
    );
    const lFields = lItems.filter((x) => x.target !== "existence");
    if (p.defaultEnd && lFields.length > 0 && lFields.every((x) => x.defaultEnd)) {
      // Both with a default end: a conflict when they start together and the group values differ.
      const lFrom = startOf((lFields[0] as Item).valid);
      if (lFrom !== null && lFrom === p.from) {
        const seg = state.pieces([[{ from: lFrom, to: null }]]).find((s) => s.from === lFrom);
        if (
          seg !== undefined &&
          groupOfWrite(state, w, unit, seenRes, seg, seenAt) !==
            groupAt(state, unit, seg, { upTo: m })
        ) {
          out.push(m);
        }
      }
      continue;
    }
    const lValid = minus(
      lItems.length > 0 ? unionOf(...lItems.map((x) => x.valid)) : changed,
      exempt,
    );
    if (differsOn(lValid)) out.push(m);
  }
  // Deletion events after the version seen (L of the conflict criterion, 09-references «Conflict criteria»):
  // where their record says they changed the unit, or over the whole unit when that record is on
  // a deletion's list of positions; judged as an explicit interval.
  for (const e of externalSince(w, seen)) {
    const changed = externalOn(e, unit);
    if (isNothing(changed)) continue;
    if (!state.isState) {
      out.push(e.op);
      continue;
    }
    if (differsOn(changed)) out.push(e.op);
  }
  // The conflict is with a revoke when one of these operations revoked where the part lies.
  const revoke = state.items.some(
    (x) =>
      out.includes(x.op) &&
      x.status === "applied" &&
      x.content.kind === "revoke" &&
      !isNothing(meet(x.valid, p.seenValid)),
  );
  return { ops: out, revoke };
}
