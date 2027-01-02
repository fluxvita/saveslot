// What a deletion event says of one row or entity (docs/zh-CN/spec/09-event-format.md §5.9
// `results/<k>/…`, «Which to list»; `recreated/<k>`): the stretches of its fields after the replay that
// changed or rest on restated items, the gaps on a state table, and the first-creation marker.
//
// Pure: the states before and after the replay, and the replay's restatements. The outcome is
// worked out separately (`outcomeOf`).

import {
  type BizPoint,
  canonicalize,
  type FieldId,
  type FieldValue,
  type JsonValue,
  type Seq,
} from "@fluxvita/saveslot-contract-core";
import {
  canonical,
  type Interval,
  type IntervalSet,
  isNothing,
  meet,
  WHOLE,
  within,
} from "../time/index.ts";
import { endOrigins, withoutConstants } from "./ends.ts";
import { view } from "./judge.ts";
import type { ItemRef, Restatement } from "./model.ts";
import { uniqueRefs } from "./resolve.ts";
import { EVERYTHING, type Item, type RowState, refKey, refOf } from "./state.ts";
import { allAtOnce, type Steps } from "./steps.ts";

/** One stretch of a field after the replay (`results/<k>/fields/<f>/<j>`), without the row. */
export interface Stretch {
  readonly field: FieldId;
  readonly j: number;
  /** `null`: nothing gives it, or an explicit clearing (then `carried` names the clearing). */
  readonly value: FieldValue | null;
  readonly carried: readonly ItemRef[];
  /** The value is a schema switch's constant, named so and never carried (09 §5.7). */
  readonly schemaConst?: NonNullable<Item["schemaConst"]>;
  /** State tables only. */
  readonly valid?: IntervalSet;
  readonly deps: readonly ItemRef[];
}

export interface RowResult {
  /** Whether the row or entity is listed at all. */
  readonly listed: boolean;
  readonly existedBefore: boolean;
  /** It did not, as stored, though by the definition of now it was there before too. */
  readonly goneAsStored?: true;
  readonly existsAfter: boolean;
  readonly stretches: readonly Stretch[];
  /** State tables, when listed: every gap after the replay and what it rests on. */
  readonly gaps?: { readonly gaps: IntervalSet; readonly deps: readonly ItemRef[] };
  /** `recreated/<k>`: the first-creation marker, where it changed. */
  readonly recreated: readonly { readonly event: number; readonly created: boolean }[];
}

/** On a state table: a field's state piece by piece, as (value token, giver). */
function pieceState(state: RowState, f: FieldId, s: Interval): string {
  if (!state.hasValue(s, EVERYTHING)) return "gap";
  const st = state.fieldState(f, s, EVERYTHING);
  const nv = state.noValueBy(f, s, EVERYTHING);
  return st.kind === "value"
    ? `v:${JSON.stringify(st.value)}|${refKey(refOf(st.by))}`
    : st.kind === "hole"
      ? `hole|${refKey(refOf(st.by))}`
      : nv !== undefined
        ? `none|${refKey(refOf(nv))}`
        : "none";
}

/**
 * The fields apply settles a cell of where there is no value: those that decide "has a value"
 * (`RowState.decidingFields`), less one a schema switch dropped, which has no cells.
 */
const cellFields = (state: RowState): readonly FieldId[] =>
  state.table.valued.length > 0 ? state.table.valued : state.table.fields;

/**
 * On a state table: the cells apply settles on a piece without a value (apply/settle.ts
 * `settleState`), as one token; empty where the piece has a value. They are those of the fields
 * that decide "has a value" (`cellFields`): each one a no_value
 * write-back gives, and an `existence` cell marked revoked by the latest revoke there, only where an
 * item in effect on a field lies under it. That last cell depends on more than any field's giver:
 * a deletion changing where a field item under a revoke is in effect moves it.
 */
function gapCells(state: RowState, s: Interval): string {
  if (state.hasValue(s, EVERYTHING)) return "";
  const out: string[] = [];
  let revoke: ItemRef | undefined;
  for (const f of cellFields(state)) {
    const nv = state.noValueBy(f, s, EVERYTHING);
    if (nv !== undefined) out.push(`${f} no_value ${refKey(refOf(nv))}`);
    const st = state.fieldState(f, s, EVERYTHING);
    if (st.kind === "hole" && (revoke === undefined || st.by.event > revoke.event)) {
      revoke = refOf(st.by);
    }
  }
  const underRevoke = state.items.some(
    (x) =>
      x.target !== "existence" &&
      (x.status === "applied" || x.status === "corroborated") &&
      within(s, x.valid),
  );
  if (revoke !== undefined && underRevoke) out.push(`existence revoked ${refKey(revoke)}`);
  return out.join("; ");
}

/** What gives a field its state on a piece, a no_value write-back included; none: nothing. */
function giverOn(state: RowState, f: FieldId, s: Interval): ItemRef | undefined {
  const st = state.fieldState(f, s, EVERYTHING);
  if (st.kind === "value" || st.kind === "hole") return refOf(st.by);
  const nv = state.noValueBy(f, s, EVERYTHING);
  return nv === undefined ? undefined : refOf(nv);
}

/**
 * What cuts a stretch where it is (09 §5.9 «Definition of a segment», §3.5 the contributions giving a blocking
 * point): at each end, every contribution in effect with an end of its interval there, on the same
 * field or on existence, on both sides, covered ones included; where the end is a boundary between
 * a value and none (a required field without a value on one side), also those on the fields that
 * decide "has a value", on a field whose constant from a schema switch shows on either side, and
 * those constants themselves, which give their stretch a value (the caller names their sources
 * instead, `withoutConstants`). With each, what its own end there came from (its `deps`), of any
 * field: an end not given stops where the entity began to have a value when the item was judged, and that day
 * need not be a boundary any more. With them, the givers of the neighbouring stretches there (a
 * no_value write-back, the revoke leaving a hole).
 */
export function endGivers(state: RowState, f: FieldId, valid: IntervalSet): ItemRef[] {
  const out: ItemRef[] = [];
  const segs = state.pieces([valid]);
  const endingAt = (p: BizPoint, targets: readonly string[], constants: boolean) => {
    const found = state.items.filter(
      (x) =>
        x.valid.some((v) => v.from === p || v.to === p) &&
        (x.status === "applied" || x.status === "corroborated") &&
        (targets.includes(x.target) || (constants && x.schemaConst !== undefined)),
    );
    // With what gave an item its own end there, followed to the write that stated the day.
    return endOrigins(state, found.map(refOf), [p]);
  };
  for (const v of valid) {
    for (const [p, side] of [
      [v.from, -1],
      [v.to, 0],
    ] as const) {
      if (p === null) continue;
      const n = segs.find((s) => (side === 0 ? s.from === p : s.to === p));
      const inner = segs.find((s) => (side === 0 ? s.to === p : s.from === p));
      const boundary =
        n !== undefined &&
        inner !== undefined &&
        state.hasValue(inner, EVERYTHING) !== state.hasValue(n, EVERYTHING);
      const deciding = boundary ? state.boundaryFields([inner, n], EVERYTHING) : [];
      out.push(...endingAt(p, [f, "existence", ...deciding], boundary));
      for (const r of [f, ...deciding]) {
        for (const s of [inner, n]) {
          const g = s === undefined ? undefined : giverOn(state, r, s);
          if (g !== undefined && (r === f ? s === n : true)) out.push(g);
        }
      }
    }
  }
  return out;
}

/**
 * What the gaps of an entity rest on (09 §3.5, `results/<i>/existence`): the revokes leaving them,
 * and what gives their ends on every field that decides "has a value".
 */
export function gapGivers(state: RowState, gaps: IntervalSet): ItemRef[] {
  return uniqueRefs(
    gaps.flatMap((g) => [
      ...state.piecesIn([g]).flatMap((s) =>
        state.decidingFields().flatMap((r) => {
          const h = state.fieldState(r, s, EVERYTHING);
          return h.kind === "hole" ? [refOf(h.by)] : [];
        }),
      ),
      ...state.decidingFields().flatMap((r) => endGivers(state, r, [g])),
    ]),
  );
}

/**
 * The result of one row or entity (09 §5.9 «Which to list»). `before`: the state before this deletion
 * (with the deletions still pending before it); `after`: the replay's. `restated`: the replay's
 * restatements. `existenceTouched`: the intervals of existence items deleted or restated and of
 * write-backs that only register restated, before and after (their union); with any, the row is
 * listed and, on a state table, every stretch meeting them. `misread`: the fields the tables read
 * otherwise than the log gives before this deletion (a cancellation of before 0.7.0 left them so):
 * settling the row puts them right, so where the row is listed their values change, and are listed.
 * `marked`: the first creation the log last recorded, where the caller has the log. A schema change
 * records none, so by the definition of now `before` may have another; the change is told from the
 * one recorded, or a write this deletion takes could stay the first creation (03-deletion
 * «First-creation mark (recomputed)»).
 */
export function* rowResultSteps(
  before: RowState,
  after: RowState,
  restated: readonly Restatement[],
  existenceTouched: IntervalSet | undefined,
  misread: ReadonlySet<FieldId> = new Set(),
  marked?: { readonly origin: Seq | undefined; readonly there?: boolean },
): Steps<RowResult> {
  const vb = view(before, [], true);
  // Every field the row had before, also one no item gives any more (empty after).
  const va = view(after, Object.keys(vb.fields) as FieldId[], true);
  // Whether it is there as stored, where the caller says so: a row an earlier deletion took stays
  // gone when a required field is made optional, until something settles it anew.
  const existedBefore = vb.exists && marked?.there !== false;
  const restatedRefs = new Set(
    restated.filter((r) => r.status !== "dropped").map((r) => refKey(r.item)),
  );
  // The giver of existence changed: the creating contribution gone, the row kept by others.
  const creator = marked === undefined ? vb.created : marked.origin;
  const creatorChanged = creator !== va.created && va.exists;
  const recreated =
    creator === va.created
      ? []
      : [
          ...(creator !== undefined ? [{ event: creator, created: false }] : []),
          ...(va.created !== undefined ? [{ event: va.created, created: true }] : []),
        ];
  // Not one a schema switch removed: its items count for existence only, and give no value.
  const gone = new Set<string>([...before.goneFields(), ...after.goneFields()]);
  const fields = [...new Set([...Object.keys(vb.fields), ...Object.keys(va.fields)])]
    .filter((f) => !gone.has(f))
    .sort() as FieldId[];
  const constants = new Map(
    after.items.filter((x) => x.schemaConst !== undefined).map((x) => [refKey(refOf(x)), x]),
  );
  const stretches: Stretch[] = [];
  let changes = false;
  if (va.exists) {
    for (const f of fields) {
      const now = va.fields[f] ?? [];
      for (const [j, x] of now.entries()) {
        yield;
        const changed = after.isState
          ? after
              // Cut where either state changes, so that a boundary only one has is seen.
              .pieces([x.valid, ...before.items.map((i) => i.valid)])
              .filter((s) => x.valid.some((v) => meet([v], [s]).length > 0))
              .some((s) => pieceState(after, f, s) !== pieceState(before, f, s))
          : JSON.stringify(x) !== JSON.stringify((vb.fields[f] ?? [])[j]);
        // The giver: a value's, or a no_value write-back's (listed with `value` null, no sources,
        // and named in its deps: 09 §5.9 «Which to list»).
        const giver = x.by ?? x.noValueBy;
        const fromRestated = giver !== undefined && restatedRefs.has(refKey(giver));
        const touched =
          existenceTouched !== undefined &&
          (!after.isState || !isNothing(meet(x.valid, existenceTouched)));
        const own = changed || fromRestated || touched || creatorChanged;
        if (own) changes = true;
        else if (!misread.has(f)) continue;
        const constant = x.by === undefined ? undefined : constants.get(refKey(x.by))?.schemaConst;
        const carried = x.by !== undefined && constant === undefined ? [x.by] : [];
        stretches.push({
          field: f,
          j: after.isState ? j : 0,
          value: x.value,
          carried,
          ...(constant !== undefined ? { schemaConst: constant } : {}),
          ...(after.isState
            ? {
                valid: x.valid,
                deps: withoutConstants(
                  after,
                  uniqueRefs([
                    ...carried,
                    ...(x.noValueBy !== undefined ? [x.noValueBy] : []),
                    ...endGivers(after, f, x.valid),
                  ]),
                ),
              }
            : { deps: [] }),
        });
      }
    }
  }
  // State tables: a stretch that became a gap, or a gap that got a value, has no stretch of its
  // own on one side to be seen changed above; the entity differs all the same, and the gaps are
  // given with `existence` (09 §5.9 «Which to list»).
  const gapsChanged =
    after.isState && JSON.stringify(canonical(vb.gaps)) !== JSON.stringify(canonical(va.gaps));
  // A piece given before (a value, a revoke leaving a hole, or a no_value write-back, in a gap as
  // well) that nothing gives after, or that another gives: no stretch after to be seen changed
  // above, the field's giver changed all the same (09 §5.9 «Which to list»: a field whose value or giver
  // differs). Listed, with no stretch of its own: apply's "a segment that is not listed stays as it
  // is" check looks only outside the stretches listed and the result's gaps, and outside a gap a
  // piece given no value reads as one given nothing (apply/deletion.ts, `planRows`, the check "the
  // other way"). State tables only: on an event or timeless table the view gives after every field
  // the row had before, one stretch each, and the loop above compares it with the one before
  // already. Also where the entity exists neither before nor after: apply settles its cells all the
  // same (09 §5.9 «Which to list»; the exemption for a row there neither before nor after is an event or
  // timeless table's only).
  const givenBeforeChanged =
    before.isState &&
    fields.some((f) =>
      before
        .pieces([...before.items.map((i) => i.valid), ...after.items.map((i) => i.valid)])
        .some((s) => {
          const b = giverOn(before, f, s);
          const a = giverOn(after, f, s);
          return b !== undefined && (a === undefined || refKey(a) !== refKey(b));
        }),
    );
  // A piece without a value whose cells differ (09 §5.9 «Which to list», state tables: a stretch where
  // apply's revoked existence cell or a no_value cell differs): the fields' givers can be the same on
  // both sides, as where a field item under the same revoke is in effect changes.
  const gapCellsChanged =
    before.isState &&
    before
      .pieces([...before.items.map((i) => i.valid), ...after.items.map((i) => i.valid)])
      .some((s) => gapCells(before, s) !== gapCells(after, s));
  // A piece of the entity's gaps after the deletion where a no_value write-back the deletion
  // restates, still a contribution, gives a field that decides "has a value": apply keeps a no_value
  // cell there (09 §5.9 «Which to list», the cells apply keeps where there is no value), and the segment is
  // given by a restated item (rule 2). Listed whether or not it changed: when the deletion clears
  // the write-back's interval block, a replay from empty storage has the cell only from this event,
  // which gives it through the result's gaps (§3.5), with no stretch of a field. Also on an entity
  // with no value anywhere: apply keeps its cells all the same. A revoke's hole is an existence item
  // restated, `existenceTouched`.
  const gapFromRestated =
    after.isState &&
    after.piecesIn(va.gaps).some((s) =>
      cellFields(after).some((f) => {
        const nv = after.noValueBy(f, s, EVERYTHING);
        return nv !== undefined && restatedRefs.has(refKey(refOf(nv)));
      }),
    );
  const listed =
    changes ||
    givenBeforeChanged ||
    gapCellsChanged ||
    gapFromRestated ||
    existedBefore !== va.exists ||
    existenceTouched !== undefined ||
    recreated.length > 0 ||
    gapsChanged;
  const gaps =
    listed && after.isState
      ? { gaps: va.gaps, deps: withoutConstants(after, gapGivers(after, va.gaps)) }
      : undefined;
  return {
    listed,
    existedBefore,
    ...(vb.exists && !existedBefore ? { goneAsStored: true as const } : {}),
    existsAfter: va.exists,
    stretches: listed ? stretches : [],
    ...(gaps !== undefined ? { gaps } : {}),
    recreated,
  };
}

/** `rowResultSteps` in one go. */
export const rowResult = (...args: Parameters<typeof rowResultSteps>): RowResult =>
  allAtOnce(rowResultSteps(...args));

/** The whole time, for an event or timeless table's existence touched. */
export const ALL_TIME: IntervalSet = canonical([WHOLE]);

export type Outcome =
  | "deleted"
  | "kept_fields_cleared"
  | "fields_reverted"
  | "resegmented"
  | "sources_changed";

/**
 * A field's values along the row, givers left out: what a reader sees of it. A stretch with no
 * value is left out: where the row exists a reader sees no value there whether an item of no value
 * gives it or nothing does, and the row's own gaps are compared apart (`outcomeOf`). So a stretch
 * of no value that only moves from one to the other is not a change of the values.
 */
function valuesOf(state: RowState, f: FieldId): string {
  const v = view(state);
  if (!v.exists) return "absent";
  const out: { valid: Interval[]; value: string }[] = [];
  for (const x of v.fields[f] ?? []) {
    if (x.value === null) continue;
    // Canonical, as apply tells a value renewed (write-base.ts): both sides here are read from log
    // blocks, stored canonical, so key order cannot differ today; one rule for both all the same.
    const value = canonicalize(x.value as JsonValue);
    const last = out[out.length - 1];
    const first = x.valid[0];
    if (
      last !== undefined &&
      last.value === value &&
      first !== undefined &&
      last.valid[last.valid.length - 1]?.to === first.from
    ) {
      last.valid.push(...x.valid);
    } else {
      out.push({ valid: [...x.valid], value });
    }
  }
  return JSON.stringify(out.map((x) => [canonical(x.valid), x.value]));
}

/** The fields with a value before that have none anywhere after. */
export function clearedFields(before: RowState, after: RowState): FieldId[] {
  const [vb, va] = [view(before).fields, view(after).fields];
  const hasValue = (v: typeof vb, f: FieldId) => (v[f] ?? []).some((x) => x.value !== null);
  return (Object.keys(vb) as FieldId[]).filter((f) => hasValue(vb, f) && !hasValue(va, f));
}

/**
 * The outcome of a listed row (09 §5.9 `outcome`), the first that holds: `deleted` (it existed
 * before, not after); `kept_fields_cleared` (a field with a value before has none anywhere after);
 * `fields_reverted` (an event or timeless table whose values changed, or a row that exists only
 * after); `resegmented` (a state table whose values or their stretches changed, gaps included);
 * `sources_changed` (values the same: listed for its givers or restatements). `misread`: as for
 * `rowResultSteps`; the value of such a field changes for who reads the row.
 */
export function outcomeOf(
  r: RowResult,
  before: RowState,
  after: RowState,
  misread: ReadonlySet<FieldId> = new Set(),
): Outcome {
  if (r.existedBefore && !r.existsAfter) return "deleted";
  if (!r.existedBefore && r.existsAfter) return "fields_reverted";
  const vb = view(before);
  // Gone before as stored, though not by the definition of now, and gone after: nothing to see changed.
  if (r.goneAsStored) return "sources_changed";
  const va = view(after);
  const fields = [...new Set([...Object.keys(vb.fields), ...Object.keys(va.fields)])] as FieldId[];
  if (clearedFields(before, after).length > 0) return "kept_fields_cleared";
  const valuesChanged =
    fields.some((f) => misread.has(f) || valuesOf(before, f) !== valuesOf(after, f)) ||
    JSON.stringify(vb.gaps) !== JSON.stringify(va.gaps);
  if (!after.isState && valuesChanged) return "fields_reverted";
  if (after.isState && valuesChanged) return "resegmented";
  return "sources_changed";
}
