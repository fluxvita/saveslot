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
  NOTHING,
} from "../time/index.ts";
import { contributionKey, type OpRecord, type RecordedItem, type Target } from "./model.ts";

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
   * The days (event, target) spoke of when written, whatever became of it, and those that cannot be
   * told from them any more, by the same rule. Days it covers in a replay beyond these it reaches
   * only because of a deletion.
   */
  spoken(event: number, target: Target): IntervalSet;
  /**
   * The contributions standing that state day `p` where a stretch of (event, target) was cut when
   * written, as its record names them: what a decision that stops there rests on (09 §3.5).
   */
  statedAt(
    event: number,
    target: Target,
    p: BizPoint,
  ): readonly { readonly event: number; readonly target: Target }[];
}

export function repeatedWhenWritten(
  records: readonly OpRecord[],
  deleted: ReadonlySet<string>,
): Repeated {
  const written = new Map<string, Written>();
  for (const op of records)
    for (const item of "items" in op ? op.items : [])
      written.set(`${op.event}/${item.target}/${item.k}`, { op, item });
  const gone = (x: { readonly event: number; readonly target: Target }) =>
    deleted.has(contributionKey(x.event, x.target));
  /** Who states the end `p` of an item as written: one who stands, only deleted ones, or not told. */
  const statedBy = ({ op, item }: Written, p: BizPoint): "standing" | "deleted" | "unknown" => {
    if ((op.kind === "write" || op.kind === "revoke") && op.validGone !== true)
      if (givenEnds(op.valid, op.now).includes(p)) return "standing";
    let found: "deleted" | "unknown" = "unknown";
    for (const d of item.deps) {
      const from = written.get(`${d.event}/${d.target}/${d.k}`);
      if (from === undefined || from.op.event >= op.event || !bounds(from.item.valid, p)) continue;
      if (gone(d)) {
        found = "deleted";
        continue;
      }
      const by = statedBy(from, p);
      if (by === "standing") return by;
      if (by === "deleted") found = by;
    }
    // None of what it rests on has the day as an end: told only while all of that stands.
    return found === "unknown" && item.deps.some(gone) ? "deleted" : found;
  };
  const itemsOf = (event: number, target: Target) =>
    [...written.values()].filter((x) => x.op.event === event && x.item.target === target);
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
  const repeated = (event: number, target: Target): IntervalSet => {
    const own = itemsOf(event, target);
    const candidate = canonical(
      own.filter((x) => x.item.status === "candidate").flatMap((x) => x.item.valid),
    );
    if (isNothing(candidate)) return NOTHING;
    return canonical(reach(own, candidate).flatMap((x) => (x.reached ? [] : [x.cell])));
  };
  return Object.assign(repeated, {
    spoken: (event: number, target: Target) => {
      const own = itemsOf(event, target);
      const said = canonical(own.flatMap((x) => x.item.valid));
      return canonical(reach(own, said).flatMap((x) => (x.reached ? [x.cell] : [])));
    },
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
