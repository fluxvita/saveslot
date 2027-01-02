// The values of writes a deletion does not take away that are read on fewer days after it, and why
// (04-contract-types `DeletionPreviewResult.now_shorter`; 03-data-model/03-deletion.md «What the
// preview and the receipt must state»): an end that was not given is worked out again, a field the
// row needs is gone there, another write reaches over it. What is read there instead is said by
// `reverted_to`, `now_effective` and `after`; whose value it was is said here.
// Not listed: a stretch where the same value is read after, by whoever gives it; one a choice covers
// (`now_overridden`); and a row deleted whole, which says it all.

import type { FieldId, FieldValue, Seq } from "@fluxvita/saveslot-contract-core";
import { pendingIn } from "../judge/fates.ts";
import { contributionKey } from "../judge/model.ts";
import { EVERYTHING, effective, type Item, later, type RowState } from "../judge/state.ts";
import { canonical, type Interval, meet, within } from "../time/index.ts";
import { chain, fromOf, itemsOf, piecesOf, same, shown } from "./reverted-to.ts";

/**
 * Why a value is no longer read on a stretch: `end_recomputed`, its write gave no end, and the one
 * worked out is earlier now; `no_required_value`, no write left gives a required field there;
 * `revoked`, a revoke reaches it; `covered`, another write's does; `undone`, an undo leaves the field
 * without a value there; `undecided`, its write waits for a decision there; `closed_with_item`, its
 * write is a proposal again there, of an item closed already, so nobody is asked; `constant_deleted`,
 * a schema switch's constant goes with the values it was filled beside; `judged_again`, its write no
 * longer reaches there for another reason.
 */
export type ShorterReason =
  | "end_recomputed"
  | "no_required_value"
  | "revoked"
  | "covered"
  | "undone"
  | "undecided"
  | "closed_with_item"
  | "constant_deleted"
  | "judged_again";

export interface NowShorter {
  /** The write that said the values, or the schema switch whose constant they are. */
  readonly from: { readonly seq: Seq } | { readonly sv: number };
  /** Its fields that are read on the same stretches, before and after. */
  readonly fields: ReadonlyMap<FieldId, FieldValue>;
  readonly before: readonly Interval[];
  /** Empty: read on no day. */
  readonly after: readonly Interval[];
  /** The stretches where they are no longer read, in the order of the days. */
  readonly lost: readonly { readonly valid: Interval; readonly reason: ShorterReason }[];
}

/**
 * Why `value`, read through `givers` (`chain`: what gave it, then what each put back, the write that
 * said it last) before, is not read on `valid` after. First what lies on the field there now: the
 * same value, so the entity has none; then what is over the write that said it. Where a revert or a
 * resolution had put the value back, what it or another gives there now tells, whether or not the
 * write that said it still reaches there.
 */
function reasonOf(
  before: RowState,
  after: RowState,
  f: FieldId,
  valid: Interval,
  givers: readonly Item[],
  value: FieldValue,
  closed: ReadonlySet<string>,
): ShorterReason {
  const said = givers.at(-1) as Item;
  const constant = before.constantOf(said);
  const putBack = givers.length > 1 || (constant !== undefined && said.schemaConst === undefined);
  const own = after.items.filter((y) =>
    constant !== undefined
      ? y.target === f && y.schemaConst?.sv === constant.sv
      : y.event === said.event && y.target === said.target,
  );
  const on = own.filter((y) => within(valid, y.valid));
  const reaches = on.some((y) => effective(y.status));
  const state = after.fieldState(f, valid, EVERYTHING);
  if (state.kind === "value" && same(state.value, value)) return "no_required_value";
  if (reaches || putBack) {
    if (state.kind === "hole") return "revoked";
    if (state.kind === "value") return "covered";
    const by = after.noValueBy(f, valid, EVERYTHING);
    if (reaches || (by !== undefined && !givers.some((x) => x.event === by.event))) return "undone";
  }
  if (constant !== undefined) return "constant_deleted";
  if (on.length > 0)
    return closed.has(contributionKey(said.event, said.target)) ||
      pendingIn(after, said.event, said.target) === undefined
      ? "closed_with_item"
      : "undecided";
  return endsEarlier(after, own, givers, valid) ? "end_recomputed" : "judged_again";
}

/** Whether the value is lost on `valid` because its write, which gave no end, ends before it now. */
function endsEarlier(
  after: RowState,
  own: readonly Item[],
  givers: readonly Item[],
  valid: Interval,
): boolean {
  const inEffect = after.items.filter(
    (y) => effective(y.status) && givers.some((x) => x.event === y.event && x.target === y.target),
  );
  if (givers.some((x) => x.defaultEnd)) return inEffect.length > 0;
  // A correction given neither end keeps no mark of it on its items.
  const said = givers.at(-1) as Item;
  const record = after.records.find((r) => r.event === said.event);
  return (
    record?.kind === "write" &&
    record.valid === "corrected_span" &&
    own.some(
      (y) =>
        effective(y.status) &&
        y.valid.some((v) => v.to !== null && valid.from !== null && v.to <= valid.from),
    )
  );
}

/**
 * The writes left that said again, after the write `said`, the value field `f` had on `valid`
 * (`corroborated`): it is theirs too. Mostly it is read after as before, from one of them; one part
 * of which was not in effect is judged again whole, and may wait for a decision.
 */
const saidAgain = (
  before: RowState,
  f: FieldId,
  valid: Interval,
  said: Item,
  value: FieldValue,
  deleted: ReadonlySet<string>,
): Item[] =>
  before.items.filter(
    (y) =>
      y.status === "corroborated" &&
      y.target === f &&
      y.content.kind === "value" &&
      same(y.content.value, value) &&
      later(y, said) &&
      within(valid, y.valid) &&
      meet([valid], before.registeredSet(y, EVERYTHING)).length === 0 &&
      !deleted.has(contributionKey(y.event, y.target)),
  );

/**
 * Of a state table's row that is there after the deletion; `deleted`, `overridden`: as `revertedTo`.
 * `closed`: the contributions pending again whose item is closed (`ItemsResult.fates`).
 */
export function nowShorter(
  fields: readonly FieldId[],
  before: RowState,
  after: RowState,
  deleted: ReadonlySet<string>,
  overridden: readonly { readonly field: FieldId; readonly valid: Interval }[],
  closed: ReadonlySet<string> = new Set(),
): NowShorter[] {
  if (!before.isState) return [];
  const [was, is] = [itemsOf(before), itemsOf(after)];
  const pieces = piecesOf(before, after);
  /** By who said them and the stretches: the fields that share both make one entry. */
  const out = new Map<string, NowShorter & { readonly fields: Map<FieldId, FieldValue> }>();
  for (const f of fields) {
    interface Of {
      readonly from: NowShorter["from"];
      readonly value: FieldValue;
      readonly before: Interval[];
      readonly after: Interval[];
      readonly lost: { valid: Interval; reason: ShorterReason }[];
    }
    const byWrite = new Map<string, Of>();
    const of = (s: RowState, said: Item, value: FieldValue): Of => {
      const from = fromOf(s, said);
      const key = JSON.stringify([from, value]);
      const has = byWrite.get(key) ?? { from, value, before: [], after: [], lost: [] };
      byWrite.set(key, has);
      return has;
    };
    for (const valid of pieces) {
      const then = shown(before, f, valid);
      const now = shown(after, f, valid);
      if (now !== undefined)
        of(after, chain(is, now.by).at(-1) as Item, now.value).after.push(valid);
      if (then === undefined) continue;
      const givers = chain(was, then.by);
      const taken = givers.some((y) => deleted.has(contributionKey(y.event, y.target)));
      for (const by of taken
        ? saidAgain(before, f, valid, givers.at(-1) as Item, then.value, deleted).map((y) => [y])
        : [givers]) {
        const own = of(before, by.at(-1) as Item, then.value);
        own.before.push(valid);
        if (now !== undefined && same(then.value, now.value)) {
          own.after.push(valid);
          continue;
        }
        if (overridden.some((x) => x.field === f && within(valid, [x.valid]))) continue;
        const reason = reasonOf(before, after, f, valid, by, then.value, closed);
        const last = own.lost.at(-1);
        if (last?.reason === reason && last.valid.to !== null && last.valid.to === valid.from)
          last.valid = { from: last.valid.from, to: valid.to };
        else own.lost.push({ valid: { from: valid.from, to: valid.to }, reason });
      }
    }
    for (const x of byWrite.values()) {
      if (x.lost.length === 0) continue;
      const stretches = { before: canonical(x.before), after: canonical(x.after), lost: x.lost };
      const key = JSON.stringify([x.from, stretches]);
      const entry = out.get(key) ?? { from: x.from, fields: new Map(), ...stretches };
      entry.fields.set(f, x.value);
      out.set(key, entry);
    }
  }
  return [...out.values()];
}
