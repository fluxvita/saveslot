// A tombstone's stretch erased from a row's version cells (./erase.ts; the decision record on the
// version table after erasure, step 3, and its counterexamples one and two).

import type { Seq } from "@fluxvita/saveslot-contract-core";
import { describe, expect, it } from "vitest";
import { type EraseCell, eraseStretch } from "./erase.ts";

type Cell = EraseCell & { readonly v: string };
const cell = (recFrom: number, recTo: number | null, v: string, intent = "update"): Cell => ({
  recFrom: recFrom as Seq,
  recTo: recTo as Seq | null,
  intent,
  v,
});
const shown = (cs: readonly Cell[]) =>
  cs.map((x) => `[${x.recFrom},${x.recTo ?? "…"}) ${x.v} ${x.intent}`);

describe("eraseStretch", () => {
  it("each of the four kinds of cell, as step 3 gives them", () => {
    const o = 10 as Seq;
    const c = 20 as Seq;
    const r = eraseStretch(
      [
        cell(1, 5, "before"),
        cell(5, 10, "up to o"),
        cell(5, 15, "across o, dead at c"),
        cell(7, null, "across o, alive after c"),
        cell(12, 18, "in, dead"),
        cell(14, 20, "in, closed at c"),
        cell(16, null, "in, alive after c", "schema_switch"),
        cell(20, null, "from c"),
        cell(25, 30, "after"),
      ],
      o,
      c,
    );
    expect(shown(r.cells)).toEqual([
      "[1,5) before update",
      "[5,10) up to o update",
      "[5,10) across o, dead at c update",
      "[7,10) across o, alive after c update",
      "[20,…) across o, alive after c deletion",
      "[20,…) in, alive after c deletion",
      "[20,…) from c update",
      "[25,30) after update",
    ]);
    expect(shown(r.removed)).toEqual(["[12,18) in, dead update", "[14,20) in, closed at c update"]);
  });

  it("counterexample one: #5 f = 9; #10 f = 15 (deleted); #20 its confirmation", () => {
    // Live, before the tombstone: [5, 10) 9, [10, 20) 15, [20, …) 9. Replayed, #10's item is not
    // there: [5, …) 9 until the confirmation settles the same value. Erased with o = 10, c = 20:
    // [5, 10) and [20, …), on both sides.
    const live = eraseStretch(
      [cell(5, 10, "9"), cell(10, 20, "15"), cell(20, null, "9", "deletion")],
      10 as Seq,
      20 as Seq,
    );
    expect(shown(live.cells)).toEqual(["[5,10) 9 update", "[20,…) 9 deletion"]);
    const replayed = eraseStretch([cell(5, null, "9")], 10 as Seq, 20 as Seq);
    expect(shown(replayed.cells)).toEqual(shown(live.cells));
  });

  it("counterexample two: the three cells a write split, born in the stretch, all go", () => {
    const r = eraseStretch(
      [
        cell(10, 15, "[10-01, ∞) 5000"),
        cell(15, 30, "[10-01, 11-10) 5000"),
        cell(15, 30, "[11-10, 11-20) 4000"),
        cell(15, 30, "[11-20, ∞) 5000"),
        cell(30, null, "[10-01, ∞) 5000", "deletion"),
      ],
      15 as Seq,
      30 as Seq,
    );
    expect(shown(r.cells)).toEqual([
      "[10,15) [10-01, ∞) 5000 update",
      "[30,…) [10-01, ∞) 5000 deletion",
    ]);
    expect(r.removed).toHaveLength(3);
  });

  it("applied twice for the same stretch, or for stretches in either order: the same cells", () => {
    const cells = [cell(1, 12, "a"), cell(12, 22, "b"), cell(22, null, "c")];
    const once = eraseStretch(cells, 10 as Seq, 20 as Seq).cells;
    expect(shown(eraseStretch(once, 10 as Seq, 20 as Seq).cells)).toEqual(shown(once));
    const ab = eraseStretch(eraseStretch(cells, 10 as Seq, 20 as Seq).cells, 10 as Seq, 25 as Seq);
    const ba = eraseStretch(eraseStretch(cells, 10 as Seq, 25 as Seq).cells, 10 as Seq, 20 as Seq);
    expect(shown(ab.cells)).toEqual(shown(ba.cells));
  });

  it("no stretch when o is not before c", () => {
    const cells = [cell(1, null, "a")];
    expect(eraseStretch(cells, 20 as Seq, 20 as Seq)).toEqual({ cells, removed: [] });
  });
});
