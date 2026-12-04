// A tombstone's stretch of a row's record time, erased from its version cells (the decision record
// on the version table after erasure, step 3; draft): for a row or entity the deletion touched, the
// cells recorded in [o, c) go, o being the operation of the earliest write of the row whose blocks
// the deletion clears, c the deletion's confirmation. What is before o stays as it was; what was in
// effect at c is counted from c, intent `deletion`. Pure: the caller reads the row's cells of one
// version table and writes the result back.
//
// This is the skeleton the decision's rules give for one row; which rows are touched and where o
// is are the caller's (the decision's steps 1 and 2, still under review).

import type { Seq } from "@fluxvita/saveslot-contract-core";

/** A version cell as far as erasure is concerned: its record time and intent, the rest opaque. */
export interface EraseCell {
  readonly recFrom: Seq;
  readonly recTo: Seq | null;
  readonly intent: string;
}

/** What becomes of a row's cells: those kept as they are, changed, removed and added. */
export interface Erased<C extends EraseCell> {
  /** Every cell after, in the order of the cells given (new ones after the cell they split). */
  readonly cells: readonly C[];
  /** The cells given that are gone (born in the stretch and not alive at c). */
  readonly removed: readonly C[];
}

/** Whether a cell is alive after operation `at`: not closed, or closed after it. */
const aliveAfter = (x: EraseCell, at: Seq) => x.recTo === null || x.recTo > at;

/**
 * The stretch [o, c) erased from one row's cells of one version table (step 3). For each cell:
 * - closed at or before o: as it was;
 * - across o (opened before o, alive after o): closed at o; if it was alive after c, a new cell
 *   from c on, its other columns as they were, intent `deletion`;
 * - opened in [o, c): removed when not alive after c; else opened at c instead, intent `deletion`;
 * - opened at or after c: as it was.
 * `o < c`, or nothing is done.
 */
export function eraseStretch<C extends EraseCell>(cells: readonly C[], o: Seq, c: Seq): Erased<C> {
  if (!(o < c)) return { cells: [...cells], removed: [] };
  const out: C[] = [];
  const removed: C[] = [];
  for (const x of cells) {
    if (x.recTo !== null && x.recTo <= o) {
      out.push(x);
    } else if (x.recFrom < o) {
      out.push({ ...x, recTo: o });
      if (aliveAfter(x, c)) out.push({ ...x, recFrom: c, intent: "deletion" });
    } else if (x.recFrom < c) {
      if (aliveAfter(x, c)) out.push({ ...x, recFrom: c, intent: "deletion" });
      else removed.push(x);
    } else {
      out.push(x);
    }
  }
  return { cells: out, removed };
}
