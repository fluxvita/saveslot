// Where the ends of an item's entries come from (09 §5.8): the one rule the write side and a
// deletion's compatibility with earlier logs (§3.5) both use, for the stretches a revoke or an undo
// would remove (`endSources`) and those a high-impact write would overwrite (`proposalEndSources`).

import type { FieldId, OpNumber } from "@fluxvita/saveslot-contract-core";
import { bounds, canonical, type Interval, type IntervalSet, within } from "../time/index.ts";
import type { ItemRef, RecordedItem } from "./model.ts";
import { constantsNamedNow, type Item, type Limit, type RowState, refKey, refOf } from "./state.ts";

/**
 * `refs` with what gave each of them its own end at one of `points`, followed through `deps` to the
 * write that stated the day (09 §3.5): an end not given is another contribution's, and its day goes
 * with the write that stated it, whether or not that write still shows on the stretch. The one
 * place this is worked out, for every block naming where a stretch's ends come from (`ack/<j>`,
 * `candidates`, `current`, `previous`, `impact`, `proposed`, `scope_valid`, `results`), and for a deletion to
 * follow a block naming only what gave its interval directly (`restated/<k>`). `own`: items not in the state yet (a write's own,
 * while it is judged). A switch's constant met on the way keeps its days by its own `deps` alone, so those a
 * deletion's replay no longer has (a write left with nothing to do, `dropped`) are named as they are.
 */
export function endOrigins(
  state: RowState,
  refs: readonly ItemRef[],
  points: readonly Interval["from"][],
  own: readonly Item[] = [],
): ItemRef[] {
  const out = new Map(refs.map((r) => [refKey(r), r]));
  const held = new Set([...state.items, ...own].map((x) => refKey(refOf(x))));
  for (const p of points) {
    if (p === null) continue;
    const there = new Map(
      [...state.items, ...own]
        .filter((x) => bounds(x.valid as IntervalSet, p))
        .map((x) => [refKey(refOf(x)), x]),
    );
    const seen = new Set<string>();
    const next = refs.map(refKey);
    for (let key = next.pop(); key !== undefined; key = next.pop()) {
      const x = there.get(key);
      if (x === undefined || seen.has(key)) continue;
      seen.add(key);
      out.set(key, refOf(x));
      next.push(...x.deps.map(refKey));
      if (x.schemaConst !== undefined)
        for (const d of x.deps) if (!held.has(refKey(d))) out.set(refKey(d), d);
    }
  }
  return [...out.values()];
}

/**
 * What gives the ends of an item's interval (`refs`, 09 §5.8 `scope_valid`) at those of `points`
 * that are ends of `scope`: the contributions among `refs` with the point as an end. For an entry
 * on the interval that stops at its edge, which may be another field's day.
 */
export const edgeSources = (
  state: RowState,
  scope: IntervalSet,
  refs: readonly ItemRef[],
  points: readonly Interval["from"][],
): ItemRef[] => {
  const named = new Set(refs.map(refKey));
  const edge = points.filter((p) => p !== null && bounds(scope, p));
  return state.items
    .filter((x) => named.has(refKey(refOf(x))))
    .filter((x) => edge.some((p) => bounds(x.valid, p as NonNullable<typeof p>)))
    .map(refOf);
};

/**
 * What a candidate's entry names (`candidates/<k>`, 09 §5.8): its items, what gives their intervals,
 * and what those came from. `items`: the candidate's, in the state or (`own`) not yet.
 */
export const candidateSources = (
  state: RowState,
  items: readonly Item[],
  own: readonly Item[] = [],
): ItemRef[] => {
  const out = new Map<string, ItemRef>();
  const direct = items.flatMap((x) => [refOf(x), ...x.deps]);
  const followed = items.flatMap((x) =>
    endOrigins(state, [refOf(x), ...x.deps], endsOf(x.valid), own),
  );
  for (const r of [...direct, ...followed]) out.set(refKey(r), r);
  return [...out.values()];
};

/** The ends of an interval's stretches, as `endOrigins` takes them (null: open). */
export const endsOf = (valid: IntervalSet): Interval["from"][] =>
  valid.flatMap((v) => [v.from, v.to]);

/**
 * Where the ends of a removal entry's stretch come from (09 §5.8), the same rule on the write side
 * and in a deletion's compatibility with earlier logs (§3.5). At each end that is not open: the
 * item giving the stretch just inside, where the point is an end of its own interval; then, by
 * what lies on the piece just beyond (`outer`), the first that holds: outside `range` (edge: the
 * range's items with the point as an end); no item of the writer's operation covers it (the
 * writer's own end: nothing more); still the same gap an earlier release wrote piece by piece (a
 * piece boundary: every item seen with the point as an end); otherwise the writer's item goes on
 * underneath and is hidden there (cut: the items applied after the writer's operation, or later in
 * the same request, on the entry's field or on existence, with the point as an end). Never by `givers`: another field's
 * item or an earlier one says nothing about where this field's stretch ends. Each is followed to
 * the write that stated the day (`endOrigins`), here and in `proposalEndSources`.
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
  /** After the writer's operation, or after the item giving the stretch in the same one. */
  const later = (x: Item, giver: Item | undefined) =>
    x.op > e.op || (x.op === e.op && giver !== undefined && x.event > giver.event);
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
    const giver = inside.kind !== "none" && inside.by.op === e.op ? inside.by : undefined;
    if (giver !== undefined && bounds(giver.valid, p)) out.push(refOf(giver));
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
            later(x, giver) &&
            (x.target === e.field || x.target === "existence") &&
            bounds(x.valid, p),
        )
        .map(refOf),
    );
  }
  return endOrigins(state, out, [e.valid.from, e.valid.to]);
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
  return endOrigins(state, out, [e.valid.from, e.valid.to]);
}

/**
 * What gives `f`'s state on the two sides of `p` (`inner`, `outer`), where its interval has `p` as an
 * end: the item a reader sees there (the best, a write-back and a revoke's hole included: a revoke
 * ending there is named as the hole it leaves on the field). When the
 * state changes across `p` and neither ends there (a covered item's end showing through), every
 * item applied and seen on `f` with the point as an end, as a cut.
 */
function stateSources(
  state: RowState,
  at: Limit,
  f: FieldId,
  p: NonNullable<Interval["from"]>,
  inner: Interval,
  outer: Interval,
): ItemRef[] {
  const a = state.fieldState(f, inner, at);
  const b = state.fieldState(f, outer, at);
  const out: ItemRef[] = [];
  for (const x of [a, b])
    if (x.kind !== "none" && bounds(x.by.valid as IntervalSet, p)) out.push(refOf(x.by));
  if (out.length > 0 || sameState(a, b)) return out;
  return state.items
    .filter(
      (x) =>
        state.sees(x, at) &&
        x.status === "applied" &&
        x.target === f &&
        bounds(x.valid as IntervalSet, p),
    )
    .map(refOf);
}

type FieldStateOf = ReturnType<RowState["fieldState"]>;
const sameState = (a: FieldStateOf, b: FieldStateOf): boolean =>
  a.kind === b.kind &&
  (a.kind === "none" || (b.kind !== "none" && refKey(refOf(a.by)) === refKey(refOf(b.by))));

/**
 * Where the ends of a stretch a high-impact write would overwrite come from (09 §5.8), on the write
 * side; the stretch's giver is named apart. The proposal's edge, as `proposalEndSources`. Any other
 * end is where what the field shows changes, classified by what lies on its two sides:
 *
 * - where the field is given by the same item on both sides (or by none) and only whether the
 *   entity has a value changes (`overwrittenBy` splits on it), the fields that define "has a value"
 *   give it, and those a schema switch's constant fills on either side (`boundaryFields`): on each,
 *   the item a reader sees on either side with the point as an end (`stateSources`);
 * - a stretch no write gave (a gap without `op`) has no writer: the field's own state on either
 *   side, as `stateSources`; when no item on the field ends there, every item in effect that does:
 *   an undo of a revoke gives nothing back under a later write, of whatever field, so what it
 *   leaves without a value ends where that write begins;
 * - otherwise by `endSources`' rule with the stretch's writer as `op`: its own end, or a cut by a
 *   later item applied on the field or on existence.
 *
 * Never `givers` as such: another field's item ending on the same day where the field's own value
 * ends (#1209's first shape), or an earlier item covered on the field or a corroboration (its
 * second), says nothing about where this stretch ends.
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
  // The ends `endSources` classifies; null: open, the edge, or classified here.
  const ruled: { from: Interval["from"]; to: Interval["to"] } = { from: null, to: null };
  for (const side of ["from", "to"] as const) {
    const p = e.valid[side];
    if (p === null) continue;
    const segs = state.pieces([[{ from: p, to: null }]]);
    const i = segs.findIndex((s) => s.from === p);
    const outer = side === "from" ? segs[i - 1] : segs[i];
    const inner = side === "from" ? segs[i] : segs[i - 1];
    if (outer === undefined || inner === undefined || !within(outer, area)) continue;
    const same = sameState(
      state.fieldState(e.field, inner, at),
      state.fieldState(e.field, outer, at),
    );
    if (same && state.hasValue(inner, at) !== state.hasValue(outer, at)) {
      const deciding = constantsNamedNow()
        ? state.decidingFields()
        : state.boundaryFields([inner, outer], at);
      for (const d of deciding) out.push(...stateSources(state, at, d, p, inner, outer));
    } else if (e.op === undefined) {
      const own = stateSources(state, at, e.field, p, inner, outer);
      out.push(
        ...(own.length > 0
          ? own
          : state.items
              .filter(
                (x) =>
                  state.sees(x, at) && x.status === "applied" && bounds(x.valid as IntervalSet, p),
              )
              .map(refOf)),
      );
    } else ruled[side] = p;
  }
  if (e.op !== undefined && (ruled.from !== null || ruled.to !== null))
    out.push(...endSources(state, at, { ...e, valid: ruled, op: e.op }, null));
  return endOrigins(state, out, [e.valid.from, e.valid.to]);
}

/**
 * `deps` with each schema switch's constant replaced by the `deps` of the stretch it fills: the
 * constant itself is never a dependency (09 §3.5: a block whose interval comes from a fill copies
 * that `backfill/…` block's `deps`).
 */
export function withoutConstants(state: RowState, deps: readonly ItemRef[]): ItemRef[] {
  const out: ItemRef[] = [];
  const seen = new Set<string>();
  const add = (d: ItemRef) => {
    const key = `${d.event}/${d.target}/${d.k}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(d);
  };
  for (const d of deps) {
    const x = state.items.find((y) => y.event === d.event && y.target === d.target && y.k === d.k);
    if (x?.schemaConst !== undefined) for (const e of x.deps) add(e);
    else add(d);
  }
  return out;
}

/** What gives a block's ends, as the log records it: see `withoutConstants`. */
export const recordedDeps = (state: RowState, deps: readonly ItemRef[]): readonly ItemRef[] =>
  constantsNamedNow() ? deps : withoutConstants(state, deps);

/** `items` as the log records them, the `deps` of each by `recordedDeps`. */
export const withoutConstantDeps = (
  state: RowState,
  items: readonly RecordedItem[],
): RecordedItem[] => items.map((x) => ({ ...x, deps: recordedDeps(state, x.deps) }));
