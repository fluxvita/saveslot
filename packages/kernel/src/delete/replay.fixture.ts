// A deletion's replay of one row for tests in other packages: judge's `deletionResult` on the
// records as written, with the items as the records give them (no item events read). The kernel's
// `delete` operation will pass what the log's item events say instead.

import type { Seq } from "@fluxvita/saveslot-contract-core";
import { itemsByRecords } from "../judge/fates.ts";
import { overlay } from "../judge/given.fixture.ts";
import type { OpRecord, Restatement, TableShape } from "../judge/model.ts";
import {
  type CancellationLog,
  cancellationResult,
  deletionResult,
  type ExternalFor,
} from "../judge/replay-deletion.ts";
import { type GivenBlock, givenByRecords, onlyCancelledGave } from "../judge/restate.ts";
import { RowState } from "../judge/state.ts";

/** No deletion or cancellation event as L of the conflict criterion: no write after a deletion. */
const NO_EXTERNAL: ExternalFor = () => [];

/** A cancellation with no operation after the deletion cancelled, nothing kept by earlier ones. */
const NO_GRACE: CancellationLog = {
  cancelledOp: Number.MAX_SAFE_INTEGER,
  coveredSince: Number.MAX_SAFE_INTEGER,
  keptEffective: new Set<string>(),
  effectiveSince: () => 0,
};

/**
 * The replay of the row with `deleted` taken away; `external`: the deletion and cancellation events
 * already in the log as L of the conflict criterion, for a replay's deleted set (none by default);
 * `pendingBefore`: what the deletions pending before it take away (none by default); `marked`: the
 * first creation the log marks, where it is not the one the records give.
 */
export const deletionReplayForTests = (
  table: TableShape,
  records: readonly OpRecord[],
  deleted: ReadonlySet<string>,
  external: ExternalFor = NO_EXTERNAL,
  pendingBefore: ReadonlySet<string> = new Set(),
  marked?: { readonly origin: Seq | undefined },
) =>
  deletionResult(
    table,
    records,
    deleted,
    pendingBefore,
    itemsByRecords(new RowState(table, records)),
    external,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    marked,
  );

/**
 * What a deletion restates on its own, which its list of positions is worked out from (09 §3.5
 * rule 1): its replay with no other deletion pending, against the row with nothing deleted, not
 * against the blocks as written. The two differ: a replay with nothing deleted may restate a
 * write-back too (its `deps` then name every contribution with the same end, where those written
 * name the one that gave it), and that is not this deletion's doing. `latest`: the blocks last
 * given, those of the pending deletions left out (the records' by default).
 */
export const restatedAloneForTests = (
  table: TableShape,
  records: readonly OpRecord[],
  deleted: ReadonlySet<string>,
  latest: ReadonlyMap<string, GivenBlock[]> = givenByRecords(records),
  external: ExternalFor = NO_EXTERNAL,
): readonly Restatement[] => {
  const nothing = new Set<string>();
  const replayed = (gone: ReadonlySet<string>, given: ReadonlyMap<string, GivenBlock[]>) =>
    deletionResult(
      table,
      records,
      gone,
      nothing,
      itemsByRecords(new RowState(table, records)),
      external,
      given,
    ).replay.restated;
  return replayed(deleted, overlay(latest, replayed(nothing, latest), nothing, records));
};

/**
 * The replay of the row with a pending deletion cancelled (no write since): `deleted` its
 * contributions, `restated` its restatements (the items whose last interval block came from it are
 * those not restated as dropped, 09 §5.9 rule 3); the blocks last given are the records'.
 * `others`: what the other pending deletions take away (none by default); `external`: as for
 * `deletionReplayForTests`; nothing written in the grace period (`NO_GRACE`).
 */
export const cancellationReplayForTests = (
  table: TableShape,
  records: readonly OpRecord[],
  deleted: ReadonlySet<string>,
  restated: readonly Restatement[],
  others: ReadonlySet<string> = new Set(),
  external: ExternalFor = NO_EXTERNAL,
) =>
  cancellationResult(
    table,
    records,
    others,
    deleted,
    itemsByRecords(new RowState(table, records)),
    onlyCancelledGave(givenByRecords(records), restated),
    new Set(
      restated
        .filter((r) => r.status !== "dropped")
        .map((r) => `${r.item.event}/${r.item.target}/${r.item.k}`),
    ),
    external,
    NO_GRACE,
  );

/**
 * `DeletionSessionForTests.cancel`'s caller could not tell whether another pending deletion lists
 * the block that last gave an item the cancellation would bring back.
 */
export class ListedUnknownForTests extends Error {
  readonly item: string;
  constructor(item: string) {
    super(`whether the block last giving ${item} is listed is not known`);
    this.item = item;
  }
}

/**
 * Several deletions of one row, confirmed and cancelled in turn, as judge replays each (no write
 * after the first, so nothing written in a grace period): the blocks last given are the records'
 * with the restatements of the deletion and cancellation events laid over in log order, those of a
 * cancelled deletion left out (09 §5.7 "Blocks given by a cancelled deletion do not count"); a
 * confirmation's replay takes away what it deletes and what the deletions still pending do; a
 * cancellation's, what the others still pending do. Each call is recorded as the event the caller
 * appends next.
 */
export class DeletionSessionForTests {
  readonly #deletions = new Map<string, { deleted: ReadonlySet<string>; cancelled: boolean }>();
  readonly #log: {
    readonly kind: "confirm" | "cancel";
    readonly id: string;
    readonly restated: readonly Restatement[];
  }[] = [];

  readonly table: TableShape;

  constructor(table: TableShape) {
    this.table = table;
  }

  /** What the deletions pending take away, but `except`'s. */
  #pending(except?: string): Set<string> {
    const out = new Set<string>();
    for (const [id, d] of this.#deletions)
      if (!d.cancelled && id !== except) for (const k of d.deleted) out.add(k);
    return out;
  }

  /**
   * The blocks last given, `gone` taken away; the restatements of cancelled deletions and of those
   * in `skip` left out.
   */
  #latest(records: readonly OpRecord[], gone: ReadonlySet<string>, skip: readonly string[] = []) {
    let m: Map<string, GivenBlock[]> = new Map(
      [...givenByRecords(records)].filter(([et]) => !gone.has(et)),
    );
    for (const e of this.#log) {
      const off = this.#deletions.get(e.id)?.cancelled === true || skip.includes(e.id);
      if (e.kind === "confirm" && off) continue;
      m = overlay(m, e.restated, gone, records);
    }
    return m;
  }

  /**
   * The replay of deletion `id` taking `deleted` away, recorded; with `alone`, the restatements of
   * its replay with no other deletion pending (what its positions are worked out from, 09 §3.5
   * rule 1): the blocks last given without any pending deletion's, a cancellation's counted.
   */
  confirm(
    records: readonly OpRecord[],
    id: string,
    deleted: ReadonlySet<string>,
    external: ExternalFor = NO_EXTERNAL,
    /** The blocks the deletion's own list of positions clears besides (`deletionResult`). */
    cleared?: Parameters<typeof deletionResult>[8],
  ) {
    const before = this.#pending();
    const res = deletionResult(
      this.table,
      records,
      new Set([...before, ...deleted]),
      before,
      itemsByRecords(new RowState(this.table, records)),
      external,
      this.#latest(records, before),
      new Set(),
      cleared,
    );
    const pending = [...this.#deletions].filter(([, d]) => !d.cancelled).map(([x]) => x);
    const alone =
      pending.length === 0
        ? res.replay.restated
        : restatedAloneForTests(
            this.table,
            records,
            deleted,
            this.#latest(records, new Set(), pending),
            external,
          );
    this.#deletions.set(id, { deleted, cancelled: false });
    this.#log.push({ kind: "confirm", id, restated: res.replay.restated });
    return { ...res, alone };
  }

  /** The restatements of deletion `id` and of the deletions cancelled before it. */
  #cancelledGave(id: string): Restatement[] {
    return this.#log
      .filter((e) => e.kind === "confirm" && (e.id === id || this.#deletions.get(e.id)?.cancelled))
      .flatMap((e) => e.restated);
  }

  /**
   * The replay of deletion `id` cancelled, recorded. `listed`: whether another pending deletion
   * lists the block that last gave an item (`${event}/${target}/${k}`) in the log, the cancelled
   * deletions' not counted: `restated` when that block is a restatement in force, else the item's
   * block as written; `undefined` when the caller cannot tell. This model keeps no lists of
   * positions, so the caller's say decides 09 §5.9 rule 1's second half: an item the cancellation
   * brings back (the deletion cancelled takes its contribution away, no other pending deletion
   * does) whose last block is listed is restated whatever its judgement. Without `listed`, none is.
   * An `undefined` for an item it would bring back throws `ListedUnknownForTests`, nothing recorded.
   */
  cancel(
    records: readonly OpRecord[],
    id: string,
    external: ExternalFor = NO_EXTERNAL,
    listed?: (item: string, restated: boolean) => boolean | undefined,
  ) {
    const d = this.#deletions.get(id);
    if (d === undefined || d.cancelled) throw new Error(`no pending deletion ${id}`);
    const others = this.#pending(id);
    // The items whose last interval block came from the cancelled deletion (09 §5.9 rule 3): its
    // restatements not dropped, and not restated again by a later event in force.
    const at = this.#log.findIndex((e) => e.kind === "confirm" && e.id === id);
    const item = (r: Restatement) => `${r.item.event}/${r.item.target}/${r.item.k}`;
    const later = new Set(
      this.#log
        .slice(at + 1)
        .filter((e) => !(e.kind === "confirm" && this.#deletions.get(e.id)?.cancelled))
        .flatMap((e) => e.restated.map(item)),
    );
    const from = new Set(
      (this.#log[at]?.restated ?? [])
        .filter((r) => r.status !== "dropped")
        .map(item)
        .filter((k) => !later.has(k)),
    );
    // Rule 1, second half: the items coming back, by the blocks last given without the cancelled
    // deletions' (this one counts as cancelled).
    if (listed !== undefined) {
      const inForce = new Set(
        this.#log
          .filter(
            (e) => !(e.kind === "confirm" && (e.id === id || this.#deletions.get(e.id)?.cancelled)),
          )
          .flatMap((e) => e.restated.map(item)),
      );
      const written = records.flatMap((r) =>
        "items" in r ? r.items.map((x) => `${r.event}/${x.target}/${x.k}`) : [],
      );
      for (const k of new Set([...written, ...inForce])) {
        const et = k.slice(0, k.lastIndexOf("/"));
        if (!d.deleted.has(et) || others.has(et)) continue;
        const says = listed(k, inForce.has(k));
        if (says === undefined) throw new ListedUnknownForTests(k);
        if (says) from.add(k);
      }
    }
    const back = cancellationResult(
      this.table,
      records,
      others,
      d.deleted,
      itemsByRecords(new RowState(this.table, records)),
      // It keeps no lists of positions, so it reads a restatement another pending deletion lists
      // as the block last given, where a cancellation does not (09 §5.9, rule 1; the block model,
      // ./blocks.fixture.ts, does): not for histories with such a restatement. Rule 1's items
      // brought back are the caller's to name (`listed`).
      onlyCancelledGave(this.#latest(records, others, [id]), this.#cancelledGave(id)),
      from,
      external,
      NO_GRACE,
    );
    this.#deletions.set(id, { ...d, cancelled: true });
    this.#log.push({ kind: "cancel", id, restated: back.replay.restated });
    return back;
  }
}
