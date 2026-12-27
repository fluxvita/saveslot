// Which ends of a state entity's stretches, read by record time, came from content a deletion
// still pending removed, and so are not given (03-data-model/03-deletion «Version table»; the decision on
// interval ends of deleted content, §1, §2). Worked out on the stretches as merged, from the cells
// in effect at the point read and where each cell's ends came from (`cellEnds`).
//
// - A stretch's end P is given by an item's interval: the cell's own item when its interval has an
//   end at P; else the neighbouring cell's item (the next one's start, the previous one's end), or
//   a revoke leaving a gap there; the cell's own wins when both have an end at P.
// - An end the write head stated (`given`, a start `now`, an end `open`) is withheld when the
//   item's contribution was taken away; any other end (resolved: `next_change`, `corrected_span`,
//   or no head interval at all) when the block holding the interval is listed.
// - A revoke of the whole entity holds no interval of its own: its ends are those of the existence it
//   revoked, resolved from the cells that gave it. It does not vote; those cells, as they stood just
//   before the revoke, vote in its place (`changes` only: `prior`).
// - A row's end at P is withheld only when every field (and existence) with an end at P has it
//   withheld; a field whose cells do not change at P, or whose end there no item gives (a cell no
//   contribution gave), does not count. With none counting, P is given.
// - On a row a pending deletion touches, P is given only where, in addition, a write request still
//   kept states that day itself (`Stated`).

import type { CompiledBaseTable } from "@fluxvita/saveslot-contract-core";

/**
 * The days a write request still kept states on the row, up to the point read (stated-days.ts);
 * undefined for a row no pending deletion touches, where every read is as with no deletion pending.
 */
export type Stated = ReadonlySet<string> | undefined;

/**
 * Whether no request kept states the day P. Such a day is not given, whatever the cells say: they
 * go by what each block names, and a block may name too little. An open end is no day.
 */
const unstated = (stated: Stated, p: string | null): boolean =>
  p !== null && stated !== undefined && !stated.has(p);

/** Where a cell's ends came from (store/readable-content.ts `cellEnds`); null: no item gave it. */
export interface CellEnds {
  readonly from?: string | null;
  readonly to?: string | null;
  readonly from_mode?: string | null;
  readonly to_mode?: string | null;
  readonly taken: boolean;
  readonly listed: boolean;
  /** Whether a block holds the item's interval: false for a revoke of the whole entity. */
  readonly spanned?: boolean;
  /** A cell a deletion's results gave, no contribution: its ends are its own bounds. */
  readonly own?: boolean;
  /**
   * With `own`: whether a block of those results has the bound itself. One that has not says
   * nothing of the day as long as it is kept; listed, it still counts as withheld.
   */
  readonly own_from?: boolean | null;
  readonly own_to?: boolean | null;
  /**
   * Not a cell: existence a write-back restored, which has none (store/readable-content.ts
   * `restoredExistence`). Its ends are its interval, resolved; it votes only where a revoke cell
   * meets P with an end it does not state (`restoreVotes`).
   */
  readonly restored?: boolean;
  /**
   * Not a cell: a field item in effect, which may lie under a revoke with no cell there
   * (store/readable-content.ts `underItems`); it votes only where nothing else does (`underVotes`).
   */
  readonly under?: boolean;
  /**
   * Not a cell: a revoke of an interval in effect, whose cell a later write may have recorded over
   * (store/readable-content.ts `revokeItems`); it votes beside the other ends at P (`cutVotes`).
   */
  readonly cut?: boolean;
}

/** A cell as the ends are worked out from: its field, its business interval, where its ends came from. */
export interface EndCell {
  readonly field_id: string;
  readonly vf: string | null;
  readonly vt: string | null;
  readonly revoked: boolean | null;
  readonly ends: CellEnds | null | undefined;
  /** The event that gave the cell's item (a revoke's own `write.base`); absent or null when none did. */
  readonly src_event?: unknown;
}

/**
 * Whether an end of the item behind `c` is withheld: `side` is which end of its interval. An end
 * stated open (`open`) counts as stated, as the decision says; untested apart from a resolved one:
 * a contribution taken away has its interval block listed too, and an item whose end was stated
 * open with its block listed only through `deps` has not been constructed here.
 */
function withheld(c: EndCell, side: "from" | "to"): boolean {
  const e = c.ends as CellEnds;
  const mode = side === "from" ? e.from_mode : e.to_mode;
  const stated =
    side === "from" ? mode === "given" || mode === "now" : mode === "given" || mode === "open";
  return stated ? e.taken : e.listed;
}

/** Whether the item behind `c` has an end at P on `side` of its interval (null P: open end). */
function endsAt(c: EndCell, side: "from" | "to", p: string | null): boolean {
  const e = c.ends;
  if (e === null || e === undefined) return false;
  if (e.own === true) {
    if (!e.listed && (side === "to" ? e.own_to : e.own_from) !== true) return false;
    return side === "to" ? c.vt === p : p !== null && c.vf === p;
  }
  if (side === "to") return p === null ? (e.to ?? null) === null : e.to === p;
  return p !== null && e.from === p;
}

/**
 * The vote of one target (a field, or existence) on an end at P: undefined when its cells do not
 * change at P or no item gives its end there; else whether its end there is withheld. `start`: P
 * is a stretch's start (the cell after P is the stretch's own), else its end.
 */
function vote(
  cells: readonly EndCell[],
  revokes: readonly EndCell[],
  p: string | null,
  start: boolean,
  bySide = false,
): boolean | undefined {
  const before = p === null ? undefined : cells.find((c) => c.vt === p);
  const after = p === null ? undefined : cells.find((c) => c.vf === p);
  if (p === null) {
    // An open end: the cell running on, its own item's.
    const open = cells.find((c) => c.vt === null);
    if (open === undefined || !endsAt(open, "to", null)) return undefined;
    return withheld(open, "to");
  }
  if (before === undefined && after === undefined) return undefined;
  const own = start ? after : before;
  const other = start ? before : after;
  // `bySide`: only the stretch's own item votes on whether it is listed; a field whose cell in the
  // stretch has no item end at P (no cell there, or one no contribution gave) does not vote.
  if (bySide && (own === undefined || !endsAt(own, start ? "from" : "to", p))) return undefined;
  // By the point, not the side: P is one day whether it starts this stretch or ends the one next
  // to it, so where either cell states it from content kept, it is given (a day kept content shows
  // already is not withheld again next to it); withheld only where every cell stating it has it
  // withheld (03-deletion «Version table»).
  // `bySide`: the stretch's own item decides where it states the end, for whether a stretch is
  // listed at all (the decision on interval ends, §1, §2).
  const stated: boolean[] = [];
  if (bySide) return withheld(own as EndCell, start ? "from" : "to");
  if (own !== undefined && endsAt(own, start ? "from" : "to", p))
    stated.push(withheld(own, start ? "from" : "to"));
  if (other !== undefined && endsAt(other, start ? "to" : "from", p))
    stated.push(withheld(other, start ? "to" : "from"));
  if (stated.length > 0) return stated.every((x) => x);
  // A gap a revoke leaves next to the stretch: its interval gives the end.
  const gap = revokes.find((c) => (start ? c.vt === p : c.vf === p));
  if (gap !== undefined && endsAt(gap, start ? "to" : "from", p))
    return withheld(gap, start ? "to" : "from");
  return undefined;
}

/** Whether a row's end at P is withheld: every target with an end there has it withheld. */
function rowEndWithheld(
  t: CompiledBaseTable,
  cells: readonly EndCell[],
  p: string | null,
  start: boolean,
  bySide = false,
): boolean {
  const revokes = cells.filter((c) => c.field_id === "existence" && c.revoked === true);
  const votes: boolean[] = [];
  for (const f of t.fields) {
    const mine = cells.filter((c) => c.field_id === f.id);
    const v = vote(mine, revokes, p, start, bySide);
    if (v !== undefined) votes.push(v);
  }
  // `bySide` (whether the stretch is listed): where any field's own item has an end at P, those
  // fields alone decide, not a revoke's gap or the items with no cell; where none has, the point
  // decides (03-deletion «Version table»).
  if (bySide) return votes.length > 0 ? votes.every((x) => x) : rowEndWithheld(t, cells, p, start);
  // Existence: a revoke's own end, where the stretch meets its gap; where the gap's end there is not
  // the revoke's own, the existence a write-back restored up to it (`restoreVotes`).
  if (p !== null) {
    const gap = revokes.find((c) => (start ? c.vt === p : c.vf === p));
    if (gap !== undefined && endsAt(gap, start ? "to" : "from", p))
      votes.push(withheld(gap, start ? "to" : "from"));
    else if (gap !== undefined) votes.push(...restoreVotes(cells, p));
    if (votes.length === 0 && gap !== undefined && !endsAt(gap, start ? "to" : "from", p))
      votes.push(...underVotes(cells, p, start ? "to" : "from"));
    votes.push(...cutVotes(cells, p));
  }
  return votes.length > 0 && votes.every((x) => x);
}

/**
 * The votes of the revoke requests of an interval in effect whose interval has an end at P
 * (`revokeItems`), beside the others: where a later write restored existence over a revoke's gap,
 * its cell is gone, and a field the write did not set is cut at P by the revoke. P is the revoke's
 * day (03-deletion «Version table»), given as its interval parameter and block are kept; as with the other
 * ends at P, the point is withheld only where every one there is.
 */
function cutVotes(cells: readonly EndCell[], p: string): boolean[] {
  // Only where the revoke left a cut at P: a field's cell outside its gap meets P there, its own
  // item has no end at P, and that item's event was recorded before the revoke's (in one request, an
  // op before the revoke's), so the revoke cut it
  // (03-deletion «Version table», "a cut only in a field that write did not set"). A revoke that cut nothing
  // at P (over no existence, with no cell in the state read, or where a later write's cell meets
  // P only because another write's end is there) does not give the day.
  const fields = cells.filter((c) => c.field_id !== "existence");
  const before = (c: EndCell, w: EndCell): boolean =>
    c.src_event !== null && c.src_event !== undefined && Number(c.src_event) < Number(w.src_event);
  const out: boolean[] = [];
  for (const w of cells) {
    if (w.field_id !== "existence" || w.ends?.cut !== true) continue;
    if (
      endsAt(w, "to", p) &&
      fields.some((c) => c.vf === p && !endsAt(c, "from", p) && before(c, w))
    )
      out.push(withheld(w, "to"));
    else if (
      endsAt(w, "from", p) &&
      fields.some((c) => c.vt === p && !endsAt(c, "to", p) && before(c, w))
    )
      out.push(withheld(w, "from"));
  }
  return out;
}

/**
 * Whether one target's end at P is withheld in a change (`changes`: the state after an operation
 * and before it, in that order): the side after decides where it has an end of `target` at P, as
 * the stretch is what the operation wrote there; else the side before (a deletion or a revoke took
 * the value away, and the end was the removed one's). With neither, P is given. `target` is a
 * field ID or `existence`; a revoke's gap is counted as in `vote`.
 */
export function targetEndWithheld(
  sides: readonly (readonly EndCell[])[],
  target: string,
  p: string | null,
  start: boolean,
  stated: Stated,
  prior?: (revoke: EndCell) => readonly EndCell[],
): boolean {
  if (unstated(stated, p)) return true;
  for (const cells of sides) {
    const v = sideVote(cells, target, p, start, prior);
    if (v !== undefined) return v;
  }
  return false;
}

/** Whether a revoke cell holds no interval of its own (a revoke of the whole entity). */
const unspanned = (c: EndCell): boolean => c.ends?.spanned === false;

/** Whether a revoke cell `c` meets P (its start, its end, or its open end for a null P). */
const meets = (c: EndCell, p: string | null): boolean =>
  p === null ? c.vt === null : c.vf === p || c.vt === p;

/**
 * Whether a revoke cell `c` meets P with an end the revoke does not state itself there: a revoke
 * of the whole entity has no interval of its own (`unspanned`), and a revoke of an interval holds
 * cells only where there was existence to revoke, so a cell of it cut short of its interval ends
 * where that existence did. Such an end is resolved from the existence it revoked.
 */
const borrowedEnd = (c: EndCell, p: string | null): boolean => {
  if (!meets(c, p)) return false;
  if (unspanned(c)) return true;
  if (p === null) return !endsAt(c, "to", null);
  return (c.vf === p && !endsAt(c, "from", p)) || (c.vt === p && !endsAt(c, "to", p));
};

/**
 * One side's vote on `target`'s end at P (`targetEndWithheld`); undefined when nothing there gives
 * it. The walk back through revokes (`borrowedEnd`) needs no bound: `prior` gives the cells in
 * effect just before the revoke's operation, so a revoke found there was recorded earlier, and
 * each step goes to an earlier operation.
 */
function sideVote(
  cells: readonly EndCell[],
  target: string,
  p: string | null,
  start: boolean,
  prior: ((revoke: EndCell) => readonly EndCell[]) | undefined,
): boolean | undefined {
  const all = cells.filter((c) => c.field_id === "existence" && c.revoked === true);
  const revokes = all.filter((c) => !unspanned(c));
  if (target !== "existence") {
    const mine = cells.filter((c) => c.field_id === target);
    const v = vote(mine, revokes, p, start);
    if (v !== undefined) return v;
    // A cell of the field meeting P where no item of it ends: cut short by the row's existence
    // (the field's item runs on, the row does not exist past P). That end is existence's: as the
    // row's end is judged, by every field with an end at P and a revoke there.
    const cut = mine.some((c) => (p === null ? c.vt === null : c.vf === p || c.vt === p));
    return cut ? sideVote(cells, "existence", p, start, prior) : undefined;
  }
  // Existence changes where the fields that make it exist start or stop, or a revoke does: as a
  // row's end (`rowEndWithheld`), withheld only when every one with an end at P has it withheld.
  const votes: boolean[] = [];
  for (const f of new Set(cells.map((c) => c.field_id))) {
    if (f === "existence") continue;
    const v = vote(
      cells.filter((c) => c.field_id === f),
      revokes,
      p,
      start,
    );
    if (v !== undefined) votes.push(v);
  }
  const r = vote(revokes, revokes, p, start);
  if (r !== undefined) votes.push(r);
  // A revoke meeting P with an end it does not state there (`borrowedEnd`): existence a write-back
  // restored up to P votes (`restoreVotes`), and the existence it revoked, as it stood then.
  const lent = all.filter((x) => borrowedEnd(x, p));
  if (lent.length > 0) votes.push(...restoreVotes(cells, p));
  if (prior !== undefined)
    for (const c of lent) {
      const v = sideVote(prior(c), "existence", p, start, prior);
      if (v !== undefined) votes.push(v);
    }
  // Nothing else gives the revoke cell's end there: the field items lying under it (`underVotes`).
  if (votes.length === 0 && p !== null)
    for (const c of lent) votes.push(...underVotes(cells, p, c.vf === p ? "from" : "to"));
  // A revoke whose cell another write has recorded over (`cutVotes`): it states its days itself.
  if (p !== null) votes.push(...cutVotes(cells, p));
  if (votes.length > 0) return votes.every((x) => x);
  return undefined;
}

/**
 * The votes of existence a write-back restored (`restored`) with an end at P: called only where a
 * revoke cell meets P with an end it does not state, the cut the revoke shows again past the
 * write-back. A write-back's interval is a resolved end: withheld when the block recording it is
 * listed (03-deletion «Version table»).
 */
function restoreVotes(cells: readonly EndCell[], p: string | null): boolean[] {
  if (p === null) return [];
  const out: boolean[] = [];
  for (const w of cells) {
    if (w.field_id !== "existence" || w.ends?.restored !== true) continue;
    if (endsAt(w, "to", p)) out.push(withheld(w, "to"));
    else if (endsAt(w, "from", p)) out.push(withheld(w, "from"));
  }
  return out;
}

/**
 * The votes of the field items in effect (`under`) with an end at P on `side`: the side of the
 * revoke cell's own end there, so that each lies under the cell next to P (a revoke cell is given
 * where a field item lies under it, apply/settle.ts). A fallback: called only where nothing else
 * votes, as any in-effect item with that end does (a superseded one too).
 */
function underVotes(cells: readonly EndCell[], p: string, side: "from" | "to"): boolean[] {
  const out: boolean[] = [];
  for (const w of cells)
    if (w.field_id === "existence" && w.ends?.under === true && endsAt(w, side, p))
      out.push(withheld(w, side));
  return out;
}

/**
 * Whether the day P where two stretches of a row meet is withheld, seen from either of them: for a
 * reader that gives both ends of every stretch, which then runs the two together.
 */
export const pointWithheld = (
  t: CompiledBaseTable,
  cells: readonly EndCell[],
  p: string,
  stated: Stated,
): boolean =>
  unstated(stated, p) || rowEndWithheld(t, cells, p, true) || rowEndWithheld(t, cells, p, false);

/**
 * For each stretch, whether its start and its end are withheld (by the point), and whether its
 * start is withheld as its own item gives it (`ownFromWithheld`, for whether it is listed).
 */
export function stretchEnds(
  t: CompiledBaseTable,
  cells: readonly EndCell[],
  stretches: readonly { readonly from: string; readonly to: string | null }[],
  stated: Stated,
): { fromWithheld: boolean; toWithheld: boolean; ownFromWithheld: boolean }[] {
  return stretches.map((s) => ({
    fromWithheld: unstated(stated, s.from) || rowEndWithheld(t, cells, s.from, true),
    toWithheld: unstated(stated, s.to) || rowEndWithheld(t, cells, s.to, false),
    // The start as the stretch's own item gives it: whether the stretch is listed at all.
    ownFromWithheld: unstated(stated, s.from) || rowEndWithheld(t, cells, s.from, true, true),
  }));
}
