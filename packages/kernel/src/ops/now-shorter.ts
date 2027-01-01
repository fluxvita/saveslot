// The values of writes a deletion does not take away that are read on fewer days after it, and why
// (04-contract-types `DeletionPreviewResult.now_shorter`; 03-data-model/03-deletion.md «What the
// preview and the receipt must state»): an end that was not given is worked out again, a field the
// row needs is gone there, another write reaches over it. What is read there instead is said by
// `reverted_to`, `now_effective` and `after`; whose value it was is said here.
// Not listed: a stretch where the same value is read after, by whoever gives it; one a choice covers
// (`now_overridden`); and a row deleted whole, which says it all.

import type { FieldId, FieldValue, Seq } from "@fluxvita/saveslot-contract-core";
import { contributionKey } from "../judge/model.ts";
import { EVERYTHING, effective, type Item, later, type RowState } from "../judge/state.ts";
import { canonical, type Interval, meet, within } from "../time/index.ts";
import { chain, itemsOf, piecesOf, same, shown } from "./reverted-to.ts";

/**
 * Why a value is no longer read on a stretch: `end_recomputed`, its write gave no end, and the one
 * worked out is earlier now; `no_required_value`, no write left gives a required field there;
 * `revoked`, a revoke reaches it; `covered`, another write's does; `undecided`, its write waits for
 * a decision there; `judged_again`, its write no longer reaches there for another reason.
 *
 * This version gives no `undecided`: it refuses a deletion that would put a write back to waiting
 * (07-scope-v1 «Deletions refused whole in this version»). It is kept so that a client already
 * knows the reason when such a deletion is taken.
 */
export type ShorterReason =
  | "end_recomputed"
  | "no_required_value"
  | "revoked"
  | "covered"
  | "undecided"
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
 * Why the value read through `givers` (`chain`: what gave it, then what each put back, the write that
 * said it last) is not read on `valid` after. Where a revert or a resolution had put it back, what is
 * there now tells: the write that said it may reach there as before, or be a candidate as it was.
 */
function reasonOf(
  after: RowState,
  f: FieldId,
  valid: Interval,
  givers: readonly Item[],
): ShorterReason {
  const own = after.items.filter((y) =>
    givers.some((x) => y.event === x.event && y.target === x.target),
  );
  const on = own.filter((y) => within(valid, y.valid));
  const reaches = on.some((y) => effective(y.status));
  if (reaches || givers.length > 1) {
    const by = after.fieldState(f, valid, EVERYTHING);
    const over = by.kind === "none" ? after.noValueBy(f, valid, EVERYTHING) : by.by;
    if (over?.content.kind === "revoke") return "revoked";
    if (over !== undefined && !givers.some((x) => x.event === over.event)) return "covered";
    if (reaches) return "no_required_value";
  } else if (on.length > 0) return "undecided";
  return givers.some((x) => x.defaultEnd) && own.some((y) => effective(y.status))
    ? "end_recomputed"
    : "judged_again";
}

/**
 * The writes left that said again the value `by`, which goes, gave field `f` on `valid`
 * (`corroborated`): it is theirs too. Mostly it is read after as before, from one of them; one part
 * of which was not in effect is judged again whole, and may wait for a decision.
 */
const saidAgain = (
  before: RowState,
  f: FieldId,
  valid: Interval,
  by: Item,
  value: FieldValue,
  deleted: ReadonlySet<string>,
): Item[] =>
  before.items.filter(
    (y) =>
      y.status === "corroborated" &&
      y.target === f &&
      y.content.kind === "value" &&
      same(y.content.value, value) &&
      later(y, by) &&
      within(valid, y.valid) &&
      meet([valid], before.registeredSet(y, EVERYTHING)).length === 0 &&
      !deleted.has(contributionKey(y.event, y.target)),
  );

/** Of a state table's row that is there after the deletion; `deleted`, `overridden`: as `revertedTo`. */
export function nowShorter(
  fields: readonly FieldId[],
  before: RowState,
  after: RowState,
  deleted: ReadonlySet<string>,
  overridden: readonly { readonly field: FieldId; readonly valid: Interval }[],
): NowShorter[] {
  if (!before.isState) return [];
  const [was, is] = [itemsOf(before), itemsOf(after)];
  const pieces = piecesOf(before, after);
  const fromOf = (said: Item): NowShorter["from"] =>
    said.schemaConst !== undefined ? { sv: said.schemaConst.sv } : { seq: said.event };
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
    const of = (said: Item, value: FieldValue): Of => {
      const from = fromOf(said);
      const key = JSON.stringify([from, value]);
      const has = byWrite.get(key) ?? { from, value, before: [], after: [], lost: [] };
      byWrite.set(key, has);
      return has;
    };
    for (const valid of pieces) {
      const then = shown(before, f, valid);
      const now = shown(after, f, valid);
      if (now !== undefined) of(chain(is, now.by).at(-1) as Item, now.value).after.push(valid);
      if (then === undefined) continue;
      const givers = chain(was, then.by);
      const taken = givers.some((y) => deleted.has(contributionKey(y.event, y.target)));
      for (const by of taken
        ? saidAgain(before, f, valid, then.by, then.value, deleted).map((y) => [y])
        : [givers]) {
        const own = of(by.at(-1) as Item, then.value);
        own.before.push(valid);
        if (now !== undefined && same(then.value, now.value)) {
          own.after.push(valid);
          continue;
        }
        if (overridden.some((x) => x.field === f && within(valid, [x.valid]))) continue;
        const reason = reasonOf(after, f, valid, by);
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
