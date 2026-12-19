// Where the ends of an item's entries come from (09 §5.8): the one rule the write side and a
// deletion's compatibility with earlier logs (§3.5) both use, for the stretches a revoke or an undo
// would remove (`endSources`) and those a high-impact write would overwrite (`proposalEndSources`).

import type { FieldId, OpNumber } from "@fluxvita/saveslot-contract-core";
import { bounds, canonical, type Interval, type IntervalSet, within } from "../time/index.ts";
import type { ItemRef } from "./model.ts";
import { effective, type Item, type Limit, type RowState, refKey, refOf } from "./state.ts";

/**
 * Where the ends of a removal entry's stretch come from (09 §5.8), the same rule on the write side
 * and in a deletion's compatibility with earlier logs (§3.5). At each end that is not open: the
 * item giving the stretch just inside, where the point is an end of its own interval; then, by
 * what lies on the piece just beyond (`outer`), the first that holds: outside `range` (edge: the
 * range's items with the point as an end); no item of the writer's operation covers it (the
 * writer's own end: nothing more); still the same gap an earlier release wrote piece by piece (a
 * piece boundary: every item seen with the point as an end); otherwise the writer's item goes on
 * underneath and is hidden there (cut: the items applied after the writer's operation, on the
 * entry's field or on existence, with the point as an end). Never by `givers`: another field's
 * item or an earlier one says nothing about where this field's stretch ends.
 */
export function endSources(
  state: RowState,
  at: Limit,
  e: {
    readonly field: FieldId;
    readonly valid: Interval;
    readonly op: OpNumber;
    readonly gap: boolean;
  },
  /** The range the entry is taken away within and its items (a revoke's); null: none (an undo). */
  range: { readonly area: IntervalSet; readonly items: readonly ItemRef[] } | null,
): ItemRef[] {
  const out: ItemRef[] = [];
  const seen = state.items.filter((x) => state.sees(x, at));
  const base = seen.filter(
    (x) =>
      x.op === e.op &&
      x.status === "applied" &&
      (e.gap ? x.content.kind === "revoke" : x.target === e.field),
  );
  const rk = range === null ? null : new Set(range.items.map(refKey));
  const edge = rk === null ? [] : state.items.filter((x) => rk.has(refKey(refOf(x))));
  const area = range === null ? [] : canonical(range.area);
  for (const side of ["from", "to"] as const) {
    const p = e.valid[side];
    if (p === null) continue;
    const segs = state.pieces([[{ from: p, to: null }]]);
    const i = segs.findIndex((s) => s.from === p);
    const outer = side === "from" ? segs[i - 1] : segs[i];
    const inner = side === "from" ? segs[i] : segs[i - 1];
    if (outer === undefined || inner === undefined) continue;
    // The item giving the stretch just inside the end, where the end is its own.
    const inside = state.fieldState(e.field, inner, at);
    if (inside.kind !== "none" && inside.by.op === e.op && bounds(inside.by.valid, p))
      out.push(refOf(inside.by));
    if (rk !== null && !within(outer, area)) {
      out.push(...edge.filter((x) => bounds(x.valid, p)).map(refOf));
      continue;
    }
    if (!base.some((x) => within(outer, x.valid))) continue;
    if (e.gap) {
      const s = state.fieldState(e.field, outer, at);
      if (s.kind === "hole" && s.by.op === e.op) {
        out.push(...seen.filter((x) => bounds(x.valid, p)).map(refOf));
        continue;
      }
    }
    out.push(
      ...seen
        .filter(
          (x) =>
            x.status === "applied" &&
            x.op > e.op &&
            (x.target === e.field || x.target === "existence") &&
            bounds(x.valid, p),
        )
        .map(refOf),
    );
  }
  return out;
}

/**
 * Where the ends of a stretch a proposal would overwrite come from, beyond the givers its entry
 * already names (09 §5.8; the rule of `endSources`, its range edge with the proposal's items in the
 * role of a revoke's): at each end that is not open, when the piece just beyond lies outside the
 * proposal's items on the entry's field, the end is the proposal's own edge, and those of its items
 * with the point as an end give it. Any other end lies where what is shown changes, and the entry's
 * givers already name what is there (the stretch follows what has a value). The same on the write
 * side and in a deletion's compatibility with logs written before 0.5.1 (§3.5), where the entries
 * named the givers only.
 *
 * It rests on an item's proposal having one item on each field (a write gives a field one item per
 * op, and an awaiting item is one op's): `proposal` is that one, and its interval is the whole
 * area the entry's stretch is taken within.
 */
export function proposalEndSources(
  state: RowState,
  e: { readonly field: FieldId; readonly valid: Interval },
  proposal: readonly Item[],
): ItemRef[] {
  const area = canonical(proposal.flatMap((x) => x.valid as IntervalSet));
  const out: ItemRef[] = [];
  for (const side of ["from", "to"] as const) {
    const p = e.valid[side];
    if (p === null) continue;
    const segs = state.pieces([[{ from: p, to: null }]]);
    const i = segs.findIndex((s) => s.from === p);
    const outer = side === "from" ? segs[i - 1] : segs[i];
    if (outer !== undefined && within(outer, area)) continue;
    out.push(...proposal.filter((x) => bounds(x.valid as IntervalSet, p)).map(refOf));
  }
  return out;
}

/**
 * Where the ends of a stretch a high-impact write would overwrite come from (09 §5.8), on the write
 * side; the stretch's giver is named apart. The proposal's edge, as `proposalEndSources`. Any other
 * end is where what the field shows changes, classified by what lies just beyond it:
 *
 * - by `endSources`' rule with the stretch's writer as `op`: its own end, or a cut by a later item
 *   applied on the field or on existence. A stretch no write ever gave (a gap without `op`) has no
 *   writer: such an end is a cut by every item applied and seen on the field or on existence with
 *   the point as an end;
 * - and, where the field is given by the same item on both sides (or by none) and only whether the
 *   entity has a value changes, the fields that define "has a value": every item in effect and seen
 *   on them with the point as an end. The split comes from them (`overwrittenBy` splits on whether
 *   the entity has a value), and the field's own items say nothing there: a note written alone, by
 *   another writer, bounds the stretch a title never had; an undo's write-back of no value on a
 *   required field ends a value under a title that goes on.
 *
 * Never `givers` as such: another field's item ending on the same day where the field's own value
 * ends (#1209's first shape), or an earlier item long covered on the field (its second), says
 * nothing about where this stretch ends.
 */
export function overwrittenEnds(
  state: RowState,
  at: Limit,
  e: {
    readonly field: FieldId;
    readonly valid: Interval;
    readonly gap: boolean;
    readonly op?: OpNumber;
  },
  proposal: readonly Item[],
): ItemRef[] {
  const out: ItemRef[] = [...proposalEndSources(state, e, proposal)];
  const area = canonical(proposal.flatMap((x) => x.valid as IntervalSet));
  // The ends that are not the proposal's edge; null: open, or the edge.
  const rest: { from: Interval["from"]; to: Interval["to"] } = { from: null, to: null };
  for (const side of ["from", "to"] as const) {
    const p = e.valid[side];
    if (p === null) continue;
    const segs = state.pieces([[{ from: p, to: null }]]);
    const i = segs.findIndex((s) => s.from === p);
    const outer = side === "from" ? segs[i - 1] : segs[i];
    const inner = side === "from" ? segs[i] : segs[i - 1];
    if (outer === undefined || !within(outer, area)) continue;
    rest[side] = p;
    if (inner === undefined || state.hasValue(inner, at) === state.hasValue(outer, at)) continue;
    const a = state.fieldState(e.field, inner, at);
    const b = state.fieldState(e.field, outer, at);
    const same =
      a.kind === b.kind &&
      (a.kind === "none" || (b.kind !== "none" && refKey(refOf(a.by)) === refKey(refOf(b.by))));
    if (!same) continue;
    out.push(
      ...state.items
        .filter(
          (x) =>
            effective(x.status) &&
            state.sees(x, at) &&
            (x.target === "existence" || state.defines(x.target)) &&
            bounds(x.valid as IntervalSet, p),
        )
        .map(refOf),
    );
  }
  if (rest.from === null && rest.to === null) return out;
  if (e.op !== undefined) {
    out.push(...endSources(state, at, { ...e, valid: rest, op: e.op }, null));
    return out;
  }
  for (const side of ["from", "to"] as const) {
    const p = rest[side];
    if (p === null) continue;
    out.push(
      ...state.items
        .filter(
          (x) =>
            state.sees(x, at) &&
            x.status === "applied" &&
            (x.target === e.field || x.target === "existence") &&
            bounds(x.valid as IntervalSet, p),
        )
        .map(refOf),
    );
  }
  return out;
}
