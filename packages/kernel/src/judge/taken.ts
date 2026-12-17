// What deleted source data take away (docs/zh-CN/spec/03-data-model/03-deletion.md «来源：值来源与
// 操作来源», «Interval parameters»; 09-event-format §5.7 `sources/<f>/<k>`, `valid_sources`): the (event,
// target) contributions a privacy deletion of some `source.recorded` events removes.
//
// - A field's contribution goes when any of its value sources is deleted: one write's sources of
//   one field are needed together (03-deletion «When one field of one write cites several pieces of evidence it is "and"»). Only direct sources
//   count; a value carried from another contribution goes, or not, in the replay, by what it
//   carries.
// - Every target of a write or revoke goes when any source of its interval (`valid_sources`) is
//   deleted (03-deletion «Provenance: value source and operation source»: "When the source of the interval is deleted,
//   this write has no contribution on that entity as a whole"): a revoke over an interval has its
//   interval as its only content.
// - Operation sources (`op_sources`) take nothing away: they only satisfy K4 and the audit.
//
// Counted by (event, target), not by item: one event's items on one target have the same sources
// and always go together (09 §3.5 rule 1). Blocks already removed by a tombstone are not read: what
// they gave is gone already. Blocks a pending deletion lists are read: each deletion lists its
// positions in full (09 §5.9), and its replay counts every pending deletion's contributions.

import type { Seq } from "@fluxvita/saveslot-contract-core";
import { contributionKey, type Target } from "./model.ts";

/** What a `write.base` event cites, as its blocks say. */
export interface BaseCitations {
  readonly event: Seq;
  /** The operation it belongs to. */
  readonly op: Seq;
  /** `target.op_index`: the op of the write head it belongs to; none when a `resolve` made it. */
  readonly opIndex: number | null;
  readonly table: string;
  /** The row or entity. */
  readonly row: string;
  /** The targets it has items on: fields with `fields/<f>/<k>`, and `existence/<k>`. */
  readonly targets: readonly Target[];
  /** Each field's direct value sources (`sources/<f>/<k>` entries with `source`). */
  readonly values: ReadonlyMap<Target, readonly Seq[]>;
  /** `valid_sources`; none: the write gave no interval. */
  readonly valid: readonly Seq[] | null;
  /** `op_sources`. */
  readonly opSources: readonly Seq[];
}

/** The (event, target) contributions the deleted sources take away. Pure. */
export function takenAway(bases: readonly BaseCitations[], sources: ReadonlySet<Seq>): Set<string> {
  const out = new Set<string>();
  for (const b of bases) {
    const intervalGone = (b.valid ?? []).some((s) => sources.has(s));
    for (const t of b.targets) {
      if (intervalGone || (b.values.get(t) ?? []).some((s) => sources.has(s))) {
        out.add(contributionKey(b.event, t));
      }
    }
  }
  return out;
}

/** Whether a base write cites any of the sources at all: as a value, interval or operation source. */
export const cites = (b: BaseCitations, sources: ReadonlySet<Seq>): boolean =>
  (b.valid ?? []).some((s) => sources.has(s)) ||
  b.opSources.some((s) => sources.has(s)) ||
  [...b.values.values()].some((v) => v.some((s) => sources.has(s)));
