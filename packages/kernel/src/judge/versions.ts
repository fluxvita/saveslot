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
// `settleState` in apply/settle.ts. On event tables and tables without time, the view with
// `noValueGivers` lists the values and the items giving them (including `no_value` write-backs);
// their "existence" cell is a rule read from 02-architecture §8 rather than computed from the
// judged state: a revoke adds an existence cell, and so does a restore ("a restore also adds a cell
// (its provenance is that restore item)"), so a step with a revoke or restore item in effect gives
// a new version, unless the row is not in the version table after it: a row that neither exists
// (its required fields are not all given) nor is revoked has no cells at all, so a restore leaving
// it so opens none. Undoing a revoke of such a row only closes its cells: a version is a cell a
// step opens (its `rec_from`), and the row's latest version stays the revoke's.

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
  const key = (f: string, c: readonly unknown[]) => JSON.stringify([f, ...c]);
  const was = new Set(
    Object.entries(stateCells(before)).flatMap(([f, cs]) => cs.map((c) => key(f, c))),
  );
  return Object.entries(stateCells(after)).some(([f, cs]) => cs.some((c) => !was.has(key(f, c))));
}

/** The cells of a row or entity, as far as the judged state gives them. */
export function cellsOf(state: RowState): string {
  if (state.isState) return JSON.stringify(stateCells(state));
  return JSON.stringify(view(state, state.table.fields, true).fields);
}

/** Whether a judged step gives the row a new version, after the state `before` (none: the first). */
export function givesVersion(
  before: RowState | undefined,
  step: { readonly state: RowState; readonly judgement: Judgement },
): boolean {
  if (before === undefined) return true;
  if (step.state.isState) return opensStateCell(before, step.state);
  if (cellsOf(before) !== cellsOf(step.state)) return true;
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
