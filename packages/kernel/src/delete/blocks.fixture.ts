// A model of the log's blocks for one row, for tests (09 §3.5, §5.7, §5.9): the blocks as written
// and each deletion's or cancellation's `restated/<k>`, in log order; each deletion's list of
// positions worked out when it is confirmed, from its replay alone (09 §3.5 rule 1), as the
// specification defines it and apart from the delete operation's code; a cancelled deletion's
// blocks no longer counting (§5.7). Used by replay-blocks.prop.test.ts and by the store's
// three-way comparison of a deletion written into the log.

import { itemsByRecords } from "../judge/fates.ts";
import type { ItemRef, OpRecord, Restatement, TableShape } from "../judge/model.ts";
import { cancellationResult, deletionResult } from "../judge/replay-deletion.ts";
import {
  type GivenBlock,
  givenByRecords,
  onlyCancelledGave,
  overlay,
  restatedDeps,
} from "../judge/restate.ts";
import { RowState } from "../judge/state.ts";

export const ref = (d: ItemRef) => `${d.event}/${d.target}/${d.k}`;
export const etOf = (d: { event: number; target: string }) => `${d.event}/${d.target}`;

/** A cancellation with no write since the deletion it cancels. */
export const NO_GRACE = {
  cancelledOp: Number.MAX_SAFE_INTEGER,
  coveredSince: Number.MAX_SAFE_INTEGER,
  keptEffective: new Set<string>(),
  effectiveSince: () => 0,
};

/** A block of the log: an item's block as written, or a deletion's or cancellation's restatement. */
export interface Block {
  readonly from: string;
  readonly kind: "written" | "confirm" | "cancel";
  readonly item: string;
  readonly b: GivenBlock;
  readonly r?: Restatement;
  /** A restatement's: what each item carries on the replay right after the event that gave it. */
  readonly after?: ReadonlyMap<string, readonly ItemRef[]>;
}

/** The log of one row: its records, and its deletion and cancellation events in turn. */
export class BlockModel {
  readonly table: TableShape;
  readonly records: readonly OpRecord[];
  readonly deletions = new Map<
    string,
    {
      deleted: ReadonlySet<string>;
      cancelled: boolean;
      positions: Set<Block>;
      /** What it restates on its own, by (event, target) (`<event>/<target>`). */
      alone: ReadonlySet<string>;
    }
  >();
  readonly log: { kind: "confirm" | "cancel"; id: string; restated: readonly Restatement[] }[] = [];
  readonly blocks: Block[] = [];
  /** The deletion and cancellation events in turn, by deletion: `confirm D<i>` or `cancel D<i>`. */
  readonly trace: string[] = [];
  live: readonly OpRecord[];

  constructor(table: TableShape, records: readonly OpRecord[]) {
    this.table = table;
    this.records = records;
    this.live = records;
    for (const [et, bs] of givenByRecords(records))
      for (const b of bs)
        this.blocks.push({ from: "written", kind: "written", item: `${et}/${b.k}`, b });
  }

  /** What the deletions still pending take away, but `except`'s. */
  pending(except?: string): Set<string> {
    const out = new Set<string>();
    for (const [id, d] of this.deletions)
      if (!d.cancelled && id !== except) for (const k of d.deleted) out.add(k);
    return out;
  }

  /**
   * The blocks last given, `gone` taken away; a cancelled deletion's and those in `skip` left out,
   * and the restatements in `unreadable` (by `kind`, `from` and `item`) as if they were not there.
   */
  latest(
    gone: ReadonlySet<string>,
    skip: readonly string[] = [],
    unreadable: ReadonlySet<string> = new Set(),
  ): Map<string, GivenBlock[]> {
    let m: Map<string, GivenBlock[]> = new Map(
      [...givenByRecords(this.records)].filter(([et]) => !gone.has(et)),
    );
    for (const e of this.log) {
      const off = this.deletions.get(e.id)?.cancelled === true || skip.includes(e.id);
      if (e.kind === "confirm" && off) continue;
      const read = e.restated.filter((r) => !unreadable.has(`${e.kind} ${e.id} ${ref(r.item)}`));
      m = overlay(m, read, gone, this.records);
    }
    return m;
  }

  /**
   * The blocks the pending deletions but `except` list, by `kind`, `from` and `item`: a
   * confirmation's restatement and a cancellation's of the same deletion are told apart, as the
   * kernel tells them by their events.
   */
  listedByPending(except: string): Set<string> {
    const out = new Set<string>();
    for (const [id, d] of this.deletions) {
      if (d.cancelled || id === except) continue;
      for (const b of d.positions) out.add(`${b.kind} ${b.from} ${b.item}`);
    }
    return out;
  }

  items() {
    return itemsByRecords(new RowState(this.table, this.records));
  }

  /**
   * Deletion `id` confirmed: its event worked out with the deletions still pending, rule 2 told
   * what its own list clears; its list of positions from its replay alone (09 §3.5 rule 1): a block
   * as written of a contribution it deletes, a restatement of an item it deletes or restates, and
   * any block one of whose deps, or a carried item of which, it deletes or restates; and a
   * restatement an earlier deletion or cancellation gave, cancelled since or not, whose value is
   * followed to such an item (`reaches`).
   */
  confirm(id: string, deleted: ReadonlySet<string>): void {
    const before = this.pending();
    const pendingIds = [...this.deletions].filter(([, d]) => !d.cancelled).map(([x]) => x);
    // Its replay alone against the row with no pending deletion (the reference evaluator's
    // `restatedOnItsOwn`: the replay without it against the one with it), not against the blocks
    // last given less the pending deletions' restatements: a cancellation made while another
    // deletion was pending gave blocks with that deletion in effect.
    const withoutPending = this.latest(new Set(), pendingIds);
    const baseline = overlay(
      withoutPending,
      deletionResult(
        this.table,
        this.records,
        new Set(),
        new Set(),
        this.items(),
        () => [],
        withoutPending,
      ).replay.restated,
      new Set(),
      this.records,
    );
    const alone = deletionResult(
      this.table,
      this.records,
      deleted,
      new Set(),
      this.items(),
      () => [],
      baseline,
    ).replay.restated;
    const own = new Map(alone.map((r) => [ref(r.item), r]));
    const here = (d: ItemRef) => deleted.has(etOf(d));
    const dep = (d: ItemRef) => here(d) || own.has(ref(d));
    const res = deletionResult(
      this.table,
      this.records,
      new Set([...before, ...deleted]),
      before,
      this.items(),
      () => [],
      this.latest(before),
      new Set(),
      // As the delete operation passes it: only with another deletion on the row.
      pendingIds.length > 0 ? { dep, carried: dep } : undefined,
    );
    const positions = new Set<Block>();
    for (const blk of this.blocks) {
      const restates = blk.r !== undefined && dep(blk.r.item);
      if (
        (blk.kind === "written" && deleted.has(blk.item.slice(0, blk.item.lastIndexOf("/")))) ||
        restates ||
        blk.b.deps.some(dep) ||
        (blk.b.carried ?? []).some(dep) ||
        this.reaches(blk, dep)
      )
        positions.add(blk);
    }
    // An index only cancelled deletions gave (09 §3.5 rule 1): once a block that gave it an
    // interval is listed, the blocks resting on it, by a dep or a carried item, are listed too, to
    // no new block.
    const givers = this.onlyCancelledGivers();
    for (let grew = true; grew; ) {
      grew = false;
      const reached = new Set(
        [...givers].filter(([, bs]) => bs.some((g) => positions.has(g))).map(([item]) => item),
      );
      for (const blk of this.blocks) {
        if (positions.has(blk)) continue;
        if ([...blk.b.deps, ...(blk.b.carried ?? [])].some((d) => reached.has(ref(d)))) {
          positions.add(blk);
          grew = true;
        }
      }
    }
    this.deletions.set(id, {
      deleted,
      cancelled: false,
      positions,
      alone: new Set(alone.map((r) => etOf(r.item))),
    });
    this.trace.push(`confirm ${id}`);
    this.live = res.replay.records;
    this.push("confirm", id, res.replay.restated);
  }

  /**
   * Whether the value a restatement gave comes from an item `dep` names, followed from the items it
   * names, from item to item carried, on the replay right after its event (09 §3.5, "A value is
   * followed to its source in the same way"). Not on a state table, where the `deps` of a
   * contribution name the sources of a carried value in full.
   */
  reaches(blk: Block, dep: (d: ItemRef) => boolean): boolean {
    if (blk.after === undefined || this.table.kind === "state") return false;
    const seen = new Set<string>();
    let next = [...blk.b.deps, ...(blk.b.carried ?? [])];
    while (next.length > 0) {
      if (next.some(dep)) return true;
      for (const d of next) seen.add(ref(d));
      next = next.flatMap((d) => blk.after?.get(ref(d)) ?? []).filter((d) => !seen.has(ref(d)));
    }
    return false;
  }

  /**
   * The indices only cancelled deletions gave (09 §5.7), each with the blocks that gave it an
   * interval: not written by the operation itself, and every block giving it an interval a
   * cancelled deletion's.
   */
  onlyCancelledGivers(): Map<string, Block[]> {
    const out = new Map<string, Block[]>();
    const counted = new Set<string>();
    for (const blk of this.blocks) {
      if (blk.b.status === "dropped") continue;
      const off = blk.kind === "confirm" && this.deletions.get(blk.from)?.cancelled === true;
      if (!off) {
        counted.add(blk.item);
        continue;
      }
      out.set(blk.item, [...(out.get(blk.item) ?? []), blk]);
    }
    for (const blk of this.blocks) if (blk.kind === "written") counted.add(blk.item);
    for (const item of counted) out.delete(item);
    return out;
  }

  /** Deletion `id` cancelled, with no write since: its blocks no longer count (§5.7). */
  cancel(id: string): void {
    const d = this.deletions.get(id);
    if (d === undefined || d.cancelled) throw new Error(`no pending deletion ${id}`);
    const others = this.pending(id);
    // The items whose last interval block came from the cancelled deletion (09 §5.9 rule 3).
    const at = this.log.findIndex((e) => e.kind === "confirm" && e.id === id);
    const later = new Set(
      this.log
        .slice(at + 1)
        .filter((e) => !(e.kind === "confirm" && this.deletions.get(e.id)?.cancelled))
        .flatMap((e) => e.restated.map((r) => ref(r.item))),
    );
    const from = new Set(
      (this.log[at]?.restated ?? [])
        .filter((r) => r.status !== "dropped")
        .map((r) => ref(r.item))
        .filter((k) => !later.has(k)),
    );
    // The restatements the other pending deletions list do not become readable again (09 §5.9):
    // an item's last given block is never one of them. An item this cancellation brings back
    // whose block last given (the cancelled deletions' not counted, its block as written when no
    // restatement counts) is one another pending deletion lists is restated whatever its
    // judgement (09 §5.9 «Which items are restated» item 1).
    const listed = this.listedByPending(id);
    const last = new Map<string, string>();
    for (const b of this.blocks)
      if (b.kind === "written") last.set(b.item, `${b.kind} ${b.from} ${b.item}`);
    for (const e of this.log) {
      if (e.kind === "confirm" && (e.id === id || this.deletions.get(e.id)?.cancelled)) continue;
      for (const r of e.restated) last.set(ref(r.item), `${e.kind} ${e.id} ${ref(r.item)}`);
    }
    for (const [item, block] of last) {
      const et = item.slice(0, item.lastIndexOf("/"));
      if (listed.has(block) && d.deleted.has(et) && !others.has(et)) from.add(item);
    }
    const back = cancellationResult(
      this.table,
      this.records,
      others,
      d.deleted,
      this.items(),
      onlyCancelledGave(
        this.latest(others, [id], this.listedByPending(id)),
        this.log
          .filter(
            (e) => e.kind === "confirm" && (e.id === id || this.deletions.get(e.id)?.cancelled),
          )
          .flatMap((e) => e.restated),
      ),
      from,
      () => [],
      NO_GRACE,
    );
    this.deletions.set(id, { ...d, cancelled: true });
    this.trace.push(`cancel ${id}`);
    this.live = back.replay.records;
    this.push("cancel", id, back.replay.restated);
  }

  push(kind: "confirm" | "cancel", id: string, restated: readonly Restatement[]): void {
    this.log.push({ kind, id, restated });
    const after = new Map(
      new RowState(this.table, this.live).items.map((x) => [ref(x), x.carried ?? []] as const),
    );
    for (const r of restated) {
      const laid = overlay(new Map(), [r], new Set(), this.records).get(etOf(r.item))?.[0];
      const b: GivenBlock = laid ?? {
        k: r.item.k,
        status: r.status,
        valid: r.valid ?? [],
        deps: restatedDeps(r),
      };
      this.blocks.push({ from: id, kind, item: ref(r.item), b, r, after });
    }
  }

  /** Every deletion still pending carried out, replayed from an empty store: each item's last block. */
  fromEmpty(): string[] {
    const listed = new Set<Block>();
    for (const d of this.deletions.values())
      if (!d.cancelled) for (const p of d.positions) listed.add(p);
    const last = new Map<string, Block>();
    for (const blk of this.blocks) {
      if (blk.kind === "confirm" && this.deletions.get(blk.from)?.cancelled) continue;
      if (listed.has(blk)) continue;
      last.set(blk.item, blk);
    }
    const out: string[] = [];
    for (const [item, blk] of last) {
      if (blk.b.status === "dropped") continue;
      const valid = this.table.kind === "state" ? JSON.stringify(blk.b.valid) : "";
      out.push(`${item} ${blk.b.status} ${valid} ${blk.b.content?.kind ?? "?"}`);
    }
    return out.sort();
  }

  /** The live replay's items. */
  liveItems(): string[] {
    const out: string[] = [];
    for (const r of this.live) {
      if (!("items" in r)) continue;
      for (const x of r.items) {
        const valid = this.table.kind === "state" ? JSON.stringify(x.valid) : "";
        out.push(`${r.event}/${x.target}/${x.k} ${x.status} ${valid} ${x.content.kind}`);
      }
    }
    return out.sort();
  }
}
