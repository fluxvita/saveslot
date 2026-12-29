// A row's records with the schema switches they cross, as a deletion's replay goes through them
// (03-data-model/03-deletion.md «Replay rules», "Across a schema switch").

import { bounds, type IntervalSet } from "../time/index.ts";
import { endOrigins, endsOf } from "./ends.ts";
import {
  contributionKey,
  type FillItem,
  type ItemRef,
  type OpRecord,
  type RowCrossing,
} from "./model.ts";
import { EVERYTHING, RowState, refKey, refOf } from "./state.ts";

/**
 * `records` with the switches of `crossings` among them: each record's items in the current
 * version, and as written where a switch came after (`RecordBase.asWritten`), and with each switch
 * what it superseded on the row as written.
 */
export function acrossSwitches(
  crossings: readonly RowCrossing[],
  records: readonly OpRecord[],
): OpRecord[] {
  let done: OpRecord[] = [];
  let rest = [...records];
  for (const x of crossings) {
    done.push(...rest.filter((r) => r.op < x.op));
    rest = rest.filter((r) => r.op > x.op);
    if (done.length === 0) continue;
    const state = new RowState(x.from, done);
    const open = x.superseded ? state.supersededBy(x.superseded) : state.openOn(x.closes, x.units);
    const fills = (x.fills ?? []).map((f) => withSources(state, f));
    done = done.map((r) =>
      "items" in r
        ? ({
            ...r,
            items: r.items.map((y) => ({ ...y, content: x.convert(y.target, y.content) })),
            asWritten: r.asWritten ?? r.items,
          } as OpRecord)
        : r,
    );
    done.push({
      kind: "schema_switch",
      op: x.op,
      index: 0,
      event: x.event,
      ruleset: 1,
      items: fills,
      across: x,
      ...open,
    });
  }
  return [...done, ...rest];
}

/**
 * The sources of the ends of a stretch a switch's constant fills on `field` (03-deletion «Other»,
 * the row for the constant `backfill`): every contribution in effect with the end as one of its
 * own, on both sides, covered ones included (`RowState.givers`), each followed at that end alone to
 * the write that stated the instant (`endOrigins`): what it has at the other says nothing of this
 * one. And `named`, those already known, as they are. An earlier switch's constant met on the way gives
 * its own sources and is none itself. `state`: the row before the switch, in that version's shape.
 */
export function fillSources(
  state: RowState,
  field: FillItem["target"],
  valid: IntervalSet,
  named: readonly ItemRef[] = [],
): ItemRef[] {
  if (field === "existence") return [];
  const ends = endsOf(valid);
  const followed = ends.flatMap((p) =>
    p === null ? [] : endOrigins(state, state.givers(p, field, EVERYTHING), [p]),
  );
  const constants = new Set(
    state.items.filter((x) => x.schemaConst !== undefined).map((x) => refKey(refOf(x))),
  );
  return [...new Map([...named, ...followed].map((r) => [refKey(r), r])).values()]
    .filter((r) => !constants.has(refKey(r)))
    .sort(
      (a, b) =>
        a.event - b.event || (a.target < b.target ? -1 : a.target > b.target ? 1 : 0) || a.k - b.k,
    );
}

/** A constant with all its sources: those it comes with and those the log gives (`fillSources`). */
function withSources(state: RowState, fill: FillItem): FillItem {
  if (!state.isState) return fill;
  const valid = fill.valid as IntervalSet;
  const deps = fillSources(state, fill.target, valid, fill.deps);
  const named = new Set(deps.map(refKey));
  const mine = state.items.filter((x) => named.has(refKey(refOf(x))));
  const stated = endsOf(valid).every(
    (p) =>
      p === null ||
      mine.some((x) => x.explicitEnds.includes(p) && bounds(x.valid as IntervalSet, p)),
  );
  return { ...fill, deps, ...(stated ? {} : { unstated: true as const }) };
}

/**
 * The constants of `fills` that stay where the contributions in `deleted` are taken away: one goes
 * whole with any of its sources, and one whose sources do not state its ends with any deletion of
 * the row. A source only restated takes nothing. Nothing in `spared` counts (`RowCrossing.spared`);
 * a constant that stays all the same names none of what `deleted` takes, so that no block resting on
 * it does (`endOrigins`).
 */
export function fillsLeft(
  fills: readonly FillItem[],
  deleted: ReadonlySet<string>,
  spared: ReadonlySet<string> = new Set(),
): FillItem[] {
  const away = (k: string) => deleted.has(k) && !spared.has(k);
  const any = [...deleted].some((k) => !spared.has(k));
  const taken = (d: ItemRef) => deleted.has(contributionKey(d.event, d.target));
  return fills
    .filter(
      (f) =>
        !(f.unstated === true && any) &&
        !f.deps.some((d) => away(contributionKey(d.event, d.target))),
    )
    .map((f) => (f.deps.some(taken) ? { ...f, deps: f.deps.filter((d) => !taken(d)) } : f));
}
