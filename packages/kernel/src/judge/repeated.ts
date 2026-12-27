// What a write only repeated when it was written, as far as that can still be told once deletions
// took some of what cut it (03-data-model/03-deletion.md «Carried values»). A resolution of its
// conflict never decided anything there, so in a replay it does not take or revert there what was
// written over it since. Read from the records as written, never from a block a deletion gave
// since: that would follow the order the deletions were made in.

import type { BizPoint } from "@fluxvita/saveslot-contract-core";
import { givenEnds } from "../time/given-ends.ts";
import {
  bounds,
  canonical,
  cut,
  cutPoints,
  type IntervalSet,
  isNothing,
  meet,
  minus,
  NOTHING,
  within,
} from "../time/index.ts";
import {
  contributionKey,
  type ItemRef,
  type OpRecord,
  type RecordedItem,
  type Target,
} from "./model.ts";

interface Written {
  readonly op: OpRecord;
  readonly item: RecordedItem;
}

/**
 * Of (event, target): the stretches that were no candidate when written, less those that cannot be
 * told from a candidate any more. The write's record cuts the time line where its items begin and
 * end. From where it was a candidate, a stretch next to it is reached across a day nobody who
 * stands states, and so on from there: up to the nearest day still stated. A day is still stated
 * while the write itself gave it, or one of the contributions it came from, not deleted, does
 * (followed through `deps`). Nothing for a target with no candidate as written.
 */
export interface Repeated {
  (event: number, target: Target): IntervalSet;
  /**
   * The days of `valid`, the interval of (event, target) in the replay, that the write spoke of
   * itself (03-deletion «Carried values»): of its pieces between the days `ends`, the ones somebody
   * who stands states, those wholly within what it recorded. Beyond them it reaches only because of
   * a deletion, or nobody can tell any more where it stopped. All of `valid` for a write of which
   * nothing took effect when written.
   */
  spoken(
    x: { readonly event: number; readonly target: Target; readonly valid: IntervalSet },
    ends: () => readonly BizPoint[],
  ): IntervalSet;
  /** The items (event, target) has in the records, whatever became of them. */
  recorded(event: number, target: Target): readonly ItemRef[];
  /**
   * The contributions standing that state day `p` where a stretch of (event, target) was cut when
   * written, as its record names them: what a decision that stops there rests on (09 §3.5).
   */
  statedAt(event: number, target: Target, p: BizPoint): readonly ItemRef[];
}

export function repeatedWhenWritten(
  records: readonly OpRecord[],
  deleted: ReadonlySet<string>,
): Repeated {
  const written = new Map<string, Written>();
  const byTarget = new Map<string, Written[]>();
  /** By each day an item as written begins or ends at. */
  const byDay = new Map<BizPoint, Written[]>();
  const add = <K>(to: Map<K, Written[]>, key: K, x: Written) => {
    const xs = to.get(key);
    if (xs === undefined) to.set(key, [x]);
    else xs.push(x);
  };
  for (const op of records)
    for (const item of "items" in op ? op.items : []) {
      const x = { op, item };
      written.set(`${op.event}/${item.target}/${item.k}`, x);
      add(byTarget, contributionKey(op.event, item.target), x);
      for (const p of cutPoints([item.valid])) add(byDay, p, x);
    }
  const gone = (x: { readonly event: number; readonly target: Target }) =>
    deleted.has(contributionKey(x.event, x.target));
  /** Who states an end of an item as written: one who stands, only deleted ones, or not told. */
  type By = "standing" | "deleted" | "unknown";
  const days = new Map<BizPoint, ReadonlyMap<Written, By>>();
  /**
   * That of every item that ends at `p`, worked out once. An item rests on earlier ones only, so
   * in the order of the events each finds its own there already: many writes can stop at one day,
   * each naming those before it.
   */
  const statedOn = (p: BizPoint): ReadonlyMap<Written, By> => {
    const known = days.get(p);
    if (known !== undefined) return known;
    const out = new Map<Written, By>();
    const of = ({ op, item }: Written): By => {
      if ((op.kind === "write" || op.kind === "revoke") && op.validGone !== true)
        if (givenEnds(op.valid, op.now).includes(p)) return "standing";
      let found: "deleted" | "unknown" = "unknown";
      for (const d of item.deps) {
        const from = written.get(`${d.event}/${d.target}/${d.k}`);
        if (from === undefined || from.op.event >= op.event || !bounds(from.item.valid, p))
          continue;
        const by = gone(d) ? "deleted" : out.get(from);
        if (by === "standing") return by;
        if (by === "deleted") found = by;
      }
      // None of what it rests on has the day as an end: told only while all of that stands.
      return found === "unknown" && item.deps.some(gone) ? "deleted" : found;
    };
    const there = [...(byDay.get(p) ?? [])].sort((a, b) => a.op.event - b.op.event);
    for (const x of there) out.set(x, of(x));
    days.set(p, out);
    return out;
  };
  const statedBy = (x: Written, p: BizPoint): By => statedOn(p).get(x) ?? "unknown";
  const itemsOf = (event: number, target: Target) =>
    byTarget.get(contributionKey(event, target)) ?? [];
  /** `f`, worked out once for each (event, target). */
  const once = (f: (event: number, target: Target) => IntervalSet) => {
    const known = new Map<string, IntervalSet>();
    return (event: number, target: Target): IntervalSet => {
      const key = contributionKey(event, target);
      let x = known.get(key);
      if (x === undefined) {
        x = f(event, target);
        known.set(key, x);
      }
      return x;
    };
  };
  /** Each cell the record of `own` cuts the time line in, and whether it is reached from `start`. */
  const reach = (own: readonly Written[], start: IntervalSet) => {
    const days = cutPoints(own.map((x) => x.item.valid));
    const cells = cut(days);
    const lost = days.map((p) => {
      const by = own.filter((x) => bounds(x.item.valid, p)).map((x) => statedBy(x, p));
      return !by.includes("standing") && by.includes("deleted");
    });
    const reached = cells.map((c) => !isNothing(meet([c], start)));
    for (const [i, across] of lost.entries()) if (across && reached[i]) reached[i + 1] = true;
    for (let i = lost.length - 1; i >= 0; i--)
      if (lost[i] === true && reached[i + 1]) reached[i] = true;
    return cells.map((cell, i) => ({ cell, reached: reached[i] === true }));
  };
  const repeated = once((event, target) => {
    const own = itemsOf(event, target);
    const candidate = canonical(
      own.filter((x) => x.item.status === "candidate").flatMap((x) => x.item.valid),
    );
    if (isNothing(candidate)) return NOTHING;
    return canonical(reach(own, candidate).flatMap((x) => (x.reached ? [] : [x.cell])));
  });
  return Object.assign(repeated, {
    spoken: (
      x: { readonly event: number; readonly target: Target; readonly valid: IntervalSet },
      ends: () => readonly BizPoint[],
    ) => {
      const own = itemsOf(x.event, x.target);
      if (!own.some((y) => y.item.status === "applied" || y.item.status === "corroborated"))
        return x.valid;
      const said = canonical(own.flatMap((y) => y.item.valid));
      if (isNothing(minus(x.valid, said))) return x.valid;
      const days = [...new Set([...ends(), ...cutPoints([x.valid])])].sort();
      return canonical(cut(days).filter((c) => within(c, x.valid) && within(c, said)));
    },
    recorded: (event: number, target: Target) =>
      itemsOf(event, target).map(({ op, item }) => ({ event: op.event, target, k: item.k })),
    statedAt: (event: number, target: Target, p: BizPoint) =>
      itemsOf(event, target)
        .filter((x) => bounds(x.item.valid, p))
        .flatMap((x) => x.item.deps)
        .filter((d) => {
          const from = written.get(`${d.event}/${d.target}/${d.k}`);
          return (
            !gone(d) &&
            from !== undefined &&
            from.op.event < event &&
            bounds(from.item.valid, p) &&
            statedBy(from, p) === "standing"
          );
        }),
  });
}
