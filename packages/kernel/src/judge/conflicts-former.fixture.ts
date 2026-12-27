// Tests only: which operations a write conflicts with, and where an operation changed a field, as they
// were worked out before #1775 was fixed: every piece of the timeline looked at for every operation.
// The control for `conflictingOps` and `RowState.changedBy`, which are to give the same.

import type { FieldId, OpNumber } from "@fluxvita/saveslot-contract-core";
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
  within,
} from "../time/index.ts";
import { externalOn, externalSince, type JudgedPart } from "./conflicts.ts";
import type { WriteInput } from "./model.ts";
import type { Resolved } from "./resolve.ts";
import { type Item, type Limit, NO_VALUE, type RowState, valueToken } from "./state.ts";

export function formerChangedBy(state: RowState, m: OpNumber, f: FieldId): IntervalSet {
  const before: Limit = { upTo: m - 1 };
  const after: Limit = { upTo: m };
  return canonical(
    state.pieces().filter((s) => state.token(f, s, before) !== state.token(f, s, after)),
  );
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

export function formerConflictingOps(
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
  for (const m of state.opsBetween(seen, w.op)) {
    // An item of `m` a deletion event judged again counts there by that event's record only (R1,
    // `WriteInput.exempt`): for a part with an explicit end on a unit of one field, and as the
    // write enters the log. A field group, as a default end, counts at its own operation number
    // (09-references-conflict-sync «Conflict criteria»); one field's exemption never takes away
    // another field's change.
    const one = unit.length === 1 ? (unit[0] as FieldId) : undefined;
    const exempt =
      p.defaultEnd || one === undefined ? NOTHING : (w.exempt?.get(m)?.get(one) ?? NOTHING);
    const changed = minus(unionOf(...unit.map((g) => formerChangedBy(state, m, g))), exempt);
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
    const inter = meet(p.seenValid, lValid);
    if (
      state
        .piecesIn(inter)
        .some(
          (s) =>
            groupOfWrite(state, w, unit, seenRes, s, seenAt) !== groupAt(state, unit, s, curAt),
        )
    ) {
      out.push(m);
    }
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
    const inter = meet(p.seenValid, changed);
    if (
      state
        .piecesIn(inter)
        .some(
          (s) =>
            groupOfWrite(state, w, unit, seenRes, s, seenAt) !== groupAt(state, unit, s, curAt),
        )
    ) {
      out.push(e.op);
    }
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
