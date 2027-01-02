// The fields whose value a deletion turns into that of another write, stretch by stretch: which
// value, and whose (04-contract-types `DeletionRowResult.reverted_to`; 03-data-model/03-deletion.md
// «What the preview and the receipt must state»); and the stretches of an entity that have a value
// again (`gaps_closed`). A stretch of a field is listed where the value after is not the one before
// (or there was none), and is of a write in effect before the deletion too.
// Not listed: a value that takes effect because of the deletion (`now_effective`), one a choice
// covers (`now_overridden`), and a stretch left empty.

import {
  canonicalize,
  type FieldId,
  type FieldValue,
  type JsonValue,
  type Seq,
} from "@fluxvita/saveslot-contract-core";
import { contributionKey, type OpRecord } from "../judge/model.ts";
import { EVERYTHING, type Item, type RowState, refOf } from "../judge/state.ts";
import { type Interval, within } from "../time/index.ts";

export interface RevertedTo {
  readonly field: FieldId;
  readonly valid: Interval;
  readonly value: FieldValue;
  /** The write that said the value, or the schema switch whose constant it is. */
  readonly from: { readonly seq: Seq } | { readonly sv: number };
  readonly reason: "later_write_removed" | "revert_source_removed" | "revoke_removed";
}

const keyOf = (x: { event: Seq; target: Item["target"]; k: number }): string =>
  `${contributionKey(x.event, x.target)}/${x.k}`;

/** An item and those its value was written back from, the one that said it last. */
export function chain(byKey: ReadonlyMap<string, Item>, x: Item): Item[] {
  const out = [x];
  for (;;) {
    const from = out.at(-1)?.carried?.[0];
    const next = from === undefined ? undefined : byKey.get(keyOf(from));
    if (next === undefined || out.includes(next)) return out;
    out.push(next);
  }
}

/** Who said a value: the write `said`, or the switch whose constant it is, one an undo wrote back too. */
export function fromOf(s: RowState, said: Item): RevertedTo["from"] {
  const constant = s.constantOf(said);
  return constant !== undefined ? { sv: constant.sv } : { seq: said.event };
}

export const itemsOf = (s: RowState) => new Map(s.items.map((x) => [keyOf(refOf(x)), x]));

/** The pieces on which neither state changes. */
export const piecesOf = (before: RowState, after: RowState) =>
  after.pieces([...before.items.map((x) => x.valid), ...after.items.map((x) => x.valid)]);

const joins = (a: Interval, b: Interval): boolean => a.to !== null && a.to === b.from;

export const same = (a: unknown, b: unknown): boolean =>
  canonicalize(a as JsonValue) === canonicalize(b as JsonValue);

/** The value a read gives of a field on a piece; undefined for none. */
export function shown(
  s: RowState,
  f: FieldId,
  seg: Interval,
): { value: FieldValue; by: Item } | undefined {
  if (s.isState && !s.hasValue(seg, EVERYTHING)) return undefined;
  const x = s.fieldState(f, seg, EVERYTHING);
  return x.kind === "value" && x.value !== null ? { value: x.value, by: x.by } : undefined;
}

/**
 * By field, in the order of the days. `deleted`: the contributions this deletion takes away;
 * `newly`: those it puts in effect; `overridden`: what a choice covers only after it.
 */
export function revertedTo(
  records: readonly OpRecord[],
  fields: readonly FieldId[],
  before: RowState,
  after: RowState,
  deleted: ReadonlySet<string>,
  newly: ReadonlySet<string>,
  overridden: readonly { readonly field: FieldId; readonly valid: Interval }[],
): RevertedTo[] {
  // An undo that waited is written by its confirmation.
  const undos = new Set(
    records
      .filter((r) => r.kind === "undo" || (r.kind === "confirm" && r.revert !== undefined))
      .map((r) => r.event as number),
  );
  const [was, is] = [itemsOf(before), itemsOf(after)];
  const pieces = piecesOf(before, after);
  const goes = (x: Item | undefined): x is Item =>
    x !== undefined && chain(was, x).some((y) => deleted.has(contributionKey(y.event, y.target)));
  /** What lay on a field there: a value, a value taken away, or a revoke. */
  const over = (f: FieldId, seg: Interval): Item | undefined => {
    const s = before.fieldState(f, seg, EVERYTHING);
    return s.kind === "none" ? before.noValueBy(f, seg, EVERYTHING) : s.by;
  };
  const out: RevertedTo[] = [];
  for (const f of fields) {
    for (const valid of pieces) {
      const now = shown(after, f, valid);
      if (now === undefined) continue;
      const then = shown(before, f, valid);
      if (then !== undefined && same(then.value, now.value)) continue;
      // Where the entity had no value, the field's own write may be there all along: what left the
      // entity without one lay on a field that decides it.
      const lay = [
        over(f, valid),
        ...(before.isState && !before.hasValue(valid, EVERYTHING)
          ? before.decidingFields().map((d) => over(d, valid))
          : []),
      ].find(goes);
      const givers = chain(is, now.by);
      if (givers.some((x) => newly.has(contributionKey(x.event, x.target)))) continue;
      if (overridden.some((x) => x.field === f && within(valid, [x.valid]))) continue;
      const said = givers.at(-1) as Item;
      const next: RevertedTo = {
        field: f,
        valid,
        value: now.value,
        from: fromOf(after, said),
        reason:
          lay !== undefined && undos.has(lay.event)
            ? "revert_source_removed"
            : lay?.content.kind === "revoke"
              ? "revoke_removed"
              : "later_write_removed",
      };
      const last = out.at(-1);
      if (last !== undefined && joins(last.valid, valid) && same({ ...last, valid }, next))
        out[out.length - 1] = { ...last, valid: { from: last.valid.from, to: valid.to } };
      else out.push(next);
    }
  }
  return out;
}

/** The stretches of a state entity without a value before the deletion and with one after it. */
export function gapsClosed(before: RowState, after: RowState): Interval[] {
  const out: Interval[] = [];
  for (const seg of piecesOf(before, after)) {
    if (before.hasValue(seg, EVERYTHING) || !after.hasValue(seg, EVERYTHING)) continue;
    const last = out.at(-1);
    if (last !== undefined && joins(last, seg))
      out[out.length - 1] = { from: last.from, to: seg.to };
    else out.push({ from: seg.from, to: seg.to });
  }
  return out;
}
