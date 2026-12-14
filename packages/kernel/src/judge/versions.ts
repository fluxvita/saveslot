// Which judged steps give a row a new version: the pipeline ranks an entity a request wrote by it
// (similar keys: the latest written are those with the latest version), and the tests that bring a
// `ver` back to the pipeline and the scenarios (scenarios.fixture.ts) mark a `ver` current by it,
// as the pipeline does by the version table.
//
// A step gives a new version exactly when it opens a cell in the row's version table: a value, or
// where a value comes from, that the cells did not hold before (04-contract §2 `ver`;
// 02-architecture §8 «版本表»). A step that only closes cells gives none: on a state table, a
// take_previous taking a stretch back to no item, where neither a no-value item nor a revoke
// explains it, leaves no cell there. Whether the step's record has an item in effect does not
// decide it: an undo writing back what an earlier undo already wrote back has one, and leaves every
// cell as it was.
//
// The judged state gives what the cells hold through its public methods: on a state table, for
// each piece of business time, `hasValue`, `fieldState`, and `noValueBy` give the same cells as
// `settleState` in apply/settle.ts. On event tables and tables without time, the field cells are
// read from the items as `settleRow` reads them: a row that exists or is revoked has one for every
// field, from its last value or no-value item in effect, a revoke left aside (a revoke changes only
// existence, so a field written back on a revoked row opens a cell all the same); their "existence"
// cell is a rule read from 02-architecture §8 rather than computed from the
// judged state: a revoke adds an existence cell, and so does a restore ("a restore also adds a cell
// (its provenance is that restore item)"), so a step with a revoke or restore item in effect gives
// a new version, unless the row is not in the version table after it: a row that neither exists
// (its required fields are not all given) nor is revoked has no cells at all, so a restore leaving
// it so opens none. Undoing a revoke of such a row only closes its cells: a version is a cell a
// step opens (its `rec_from`), and the row's latest version stays the revoke's.

import { WHOLE } from "../time/index.ts";
import { view } from "./judge.ts";
import type { Judgement } from "./model.ts";
import { EVERYTHING, effective, type Item, later, type RowState } from "./state.ts";

type Piece = ReturnType<RowState["pieces"]>[number];

const covers = (valid: readonly Piece[], s: Piece) =>
  valid.some(
    (v) =>
      (v.from === null || (s.from !== null && v.from <= s.from)) &&
      (v.to === null || (s.to !== null && s.to <= v.to)),
  );

/**
 * A state table's cells as the version table settles them (02-architecture §8 «版本表»; matching
 * apply/settle.ts): where the entity has a value, every field has a cell (its value and giver, or
 * empty with its no-value giver or none); where it has none, only the fields defining "has a value"
 * count — a no-value item emptying one gives that field a no-value cell, and the latest revoke
 * emptying one gives an `existence` cell where some field item lies under it.
 */
type Cells = Record<string, [string | null, string | null, string][]>;

function stateCells(state: RowState): Cells {
  const ref = (x: { event: number; target: string; k: number }) => `${x.event}/${x.target}/${x.k}`;
  const defining = state.table.valued.length > 0 ? state.table.valued : state.table.fields;
  const out: Cells = {};
  for (const f of state.table.fields) out[f] = [];
  out["existence"] = [];
  const push = (field: string, s: Piece, token: string) => {
    const list = out[field] as [string | null, string | null, string][];
    const last = list.at(-1);
    if (last !== undefined && last[2] === token && last[1] === s.from) last[1] = s.to;
    else list.push([s.from, s.to, token]);
  };
  for (const s of state.pieces()) {
    if (!state.hasValue(s, EVERYTHING)) {
      let revoke: Item | undefined;
      for (const f of defining) {
        const nv = state.noValueBy(f, s, EVERYTHING);
        if (nv !== undefined) push(f, s, `no_value ${ref(nv)}`);
        const st = state.fieldState(f, s, EVERYTHING);
        if (st.kind === "hole" && (revoke === undefined || later(st.by, revoke))) revoke = st.by;
      }
      const under = state.items.some(
        (x) => effective(x.status) && x.target !== "existence" && covers(x.valid, s),
      );
      if (revoke !== undefined && under) push("existence", s, `gap ${ref(revoke)}`);
      continue;
    }
    for (const f of state.table.fields) {
      const st = state.fieldState(f, s, EVERYTHING);
      if (st.kind === "value") {
        push(f, s, `value ${JSON.stringify(st.value)} ${ref(st.by)}`);
      } else {
        const nv = state.noValueBy(f, s, EVERYTHING);
        push(f, s, nv !== undefined ? `empty ${ref(nv)}` : "empty");
      }
    }
  }
  return out;
}

/**
 * Whether a state table's step opens a cell (a version is a cell a step opens, its `rec_from`): a
 * cell after it, by field, business interval and what it holds, that was not there before. Cells it
 * only closes give no version (04-contract §2 `ver`).
 */
function opensStateCell(before: RowState, after: RowState): boolean {
  return opensCell(stateCells(before), stateCells(after));
}

/** Whether `after` holds a cell, by field, business interval and what it holds, `before` does not. */
function opensCell(before: Cells, after: Cells): boolean {
  const key = (f: string, c: readonly unknown[]) => JSON.stringify([f, ...c]);
  const was = new Set(Object.entries(before).flatMap(([f, cs]) => cs.map((c) => key(f, c))));
  return Object.entries(after).some(([f, cs]) => cs.some((c) => !was.has(key(f, c))));
}

/**
 * An event or timeless table's field cells as the version table settles them (apply/settle.ts
 * `settleRow`): a row that exists or is revoked has a cell for every field, from the field's last
 * value or no-value item in effect not registered as reverted, a revoke left aside (on these tables
 * a revoke changes only existence: the field values and their cells stay as they would be without
 * it); a row that neither exists nor is revoked has none.
 */
function rowCells(state: RowState): Cells {
  const out: Cells = {};
  if (!present(state)) return out;
  for (const f of state.table.fields) {
    let best: Item | undefined;
    for (const x of state.items) {
      if (x.status !== "applied" || x.target !== f) continue;
      if (x.content.kind !== "value" && x.content.kind !== "no_value") continue;
      if (state.registeredOn(x, WHOLE, EVERYTHING)) continue;
      if (best === undefined || later(x, best)) best = x;
    }
    out[f] =
      best === undefined
        ? [[null, null, "empty"]]
        : [
            [
              null,
              null,
              best.content.kind === "value"
                ? `value ${JSON.stringify(best.content.value)} ${best.event}/${best.target}/${best.k}`
                : `empty ${best.event}/${best.target}/${best.k}`,
            ],
          ];
  }
  return out;
}

/**
 * A state table's cells as `stateCells` gives them, each as `[field, from, to, what, value]`, `what`
 * saying what the cell holds by its giver only: `value <giver>`, `no_value <giver>` (empty, given so
 * by a no-value item), `empty` (no giver), `gap <revoke>` (the `existence` cell). The form the
 * version table's open cells are read in (`src_*`, `no_value`), and `value` a value cell's value as
 * JSON, to tell whether a state read from the records gives the cells stored.
 */
export function stateCellsByGiver(state: RowState): string[][] {
  const out: string[][] = [];
  for (const [f, cells] of Object.entries(stateCells(state))) {
    for (const [from, to, token] of cells) {
      const words = token.split(" ");
      const kind = words[0] as string;
      const giver = words.length > 1 ? (words.at(-1) as string) : undefined;
      const what =
        kind === "value" || kind === "gap"
          ? `${kind} ${giver}`
          : giver === undefined
            ? "empty"
            : `no_value ${giver}`;
      out.push([
        f,
        from ?? "",
        to ?? "",
        what,
        kind === "value" ? words.slice(1, -1).join(" ") : "",
      ]);
    }
  }
  return out;
}

/** The cells of a row or entity, as far as the judged state gives them. */
export function cellsOf(state: RowState): string {
  return JSON.stringify(state.isState ? stateCells(state) : rowCells(state));
}

/** Whether a judged step gives the row a new version, after the state `before` (none: the first). */
export function givesVersion(
  before: RowState | undefined,
  step: { readonly state: RowState; readonly judgement: Judgement },
): boolean {
  if (before === undefined) return true;
  if (step.state.isState) return opensStateCell(before, step.state);
  // A field cell the step opens, the row revoked or not (a step that only closes cells gives none).
  if (opensCell(rowCells(before), rowCells(step.state))) return true;
  const r = step.judgement.record;
  return (
    "items" in r &&
    r.items.some(
      (x) =>
        x.status === "applied" && (x.content.kind === "revoke" || x.content.kind === "restore"),
    ) &&
    present(step.state)
  );
}

/** Whether an event or timeless table's row has cells in the version table: it exists or is revoked. */
const present = (state: RowState): boolean => state.revoked(EVERYTHING) || view(state).exists;
