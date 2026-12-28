// A row or entity as a write judges it, where pending deletions touched it: the
// state the deletions' replay leaves, as `apply` stores it (03-data-model/03-deletion «Cancelling a deletion and the grace period»:
// writes in the grace period are carried out as usual on the state after the deletion;
// 09-references-conflict-sync «Conflict criteria» ①: the version seen is taken as it looks after the
// deletions confirmed and not cancelled at the time of the write). The deletion events after the
// version seen stay L of the conflict criterion (`deletion-external.ts`), as recorded.
//
// The replay is the one a deletion's plan runs for the state before it (`ops/deletion-plan.ts`): the
// row's records (`rowInputs`, every block, those pending deletions list included), the pending
// deletions' contributions taken away, the blocks the log last gave (`latest`), what cancellations
// kept in effect, and what `other_writer` needs (`othersOf`).
//
// Anywhere the replay cannot answer in this version (a row written after a deletion touched it,
// `ops_after_deletion`; one a carried-out deletion touched, `executed_deletion_on_row`; a shape the
// replay refuses as not implemented), the row is read as the log last gave it
// (`row-as-given.ts`, 09-event-format §5.7), which is what `apply` stored.
//
// A row only a cancellation touched (its restatement) and no pending deletion lists is read as
// given too.

import { referableSince } from "../apply/cut-off.ts";
import { type SlotVersion, slotVersions } from "../apply/shapes.ts";
import { JudgeError } from "../judge/errors.ts";
import type { OpRecord, RowCrossing } from "../judge/index.ts";
import { type ReplayOthers, replaySteps } from "../judge/replay-deletion.ts";
import { readPendingTargets } from "../pending/pending-targets.ts";
import type { ReadTx } from "../store/ports.ts";
import { takingTurns } from "../store/turns.ts";
import { othersOf, type PriorLog, priorDeletions, rowInputs } from "./deletion-row.ts";
import { WriteError } from "./errors.ts";
import { everConfirmsOthers, rowEvents } from "./reads.ts";
import type { RowContext, StoredEvent } from "./record.ts";
import { crossingsOf, withFills } from "./switched.ts";

/** The row's records as the pending deletions' replay judged them. */
export interface RowRecords {
  readonly records: readonly OpRecord[];
  /** The row's own operations' events, as the rest of the write reads them. */
  readonly own: readonly StoredEvent[];
  /** The events the item layer reads (`trackedItems`): with the blocks pending deletions list. */
  readonly items: readonly StoredEvent[];
}

/** What a transaction reads once for all the rows it judges: the slot's deletions and versions. */
interface TxCache {
  prior: Map<string, PriorLog>;
  shapes: Map<
    string,
    {
      readonly referable: number | false;
      readonly crossings: readonly RowCrossing[];
      readonly versions: readonly SlotVersion[];
    }
  >;
  others: Map<string, boolean>;
}
const perTx = new WeakMap<ReadTx, TxCache>();
const cacheOf = (tx: ReadTx): TxCache => {
  let c = perTx.get(tx);
  if (c === undefined) {
    c = { prior: new Map(), shapes: new Map(), others: new Map() };
    perTx.set(tx, c);
  }
  return c;
};

/** The slot a row's events are in (each of its events carries it). */
async function slotOf(tx: ReadTx, events: readonly StoredEvent[]): Promise<string | undefined> {
  const first = events[0]?.header.seq;
  if (first === undefined) return undefined;
  return (
    (await tx.query<{ slot: string | null }>("SELECT slot FROM log_events WHERE seq = $1", [first]))
      .rows[0]?.slot ?? undefined
  );
}

/** Tests only: read every row as written, as the write path did before this replay. */
let asWrittenForTests = false;
export function judgeAsWrittenForTests(on: boolean): void {
  asWrittenForTests = on;
}

/** A replay's records as the row's own: without the switches, each content marked as in the last one's version. */
function takenThrough(
  records: readonly OpRecord[],
  crossings: readonly RowCrossing[],
): readonly OpRecord[] {
  const last = crossings.at(-1);
  if (last === undefined) return records;
  return records
    .filter((r) => r.kind !== "schema_switch")
    .map((r) =>
      "items" in r && r.event < last.event
        ? ({ ...r, items: r.items.map((x) => ({ ...x, contentAt: last.event })) } as OpRecord)
        : r,
    );
}

const notImplemented = (e: unknown): boolean =>
  (e instanceof JudgeError && e.reason === "not_implemented") ||
  (e instanceof WriteError && e.detail.reason === "not_implemented");

/**
 * The row's records as the pending deletions' replay judged them, where pending deletions touched
 * it and the replay answers (see the file's head); undefined: read the row as
 * written, as before. `asWritten`: the row's own events as the write reads them otherwise
 * (`rowEvents` with `ownOpsOnly`), read by the caller. `before`: the row as of just before that
 * event (a receipt's reading of the row before the request's own base event).
 */
export async function rowRecords(
  tx: ReadTx,
  ctx: RowContext,
  id: string,
  asWritten: readonly StoredEvent[],
  before?: number,
): Promise<RowRecords | undefined> {
  const plain = (): undefined => undefined;
  if (asWrittenForTests) return plain();
  const slot = await slotOf(tx, asWritten);
  if (slot === undefined) return plain();
  // Touched: by a pending deletion (its results or positions).
  if ((await readPendingTargets(tx)).on(ctx.table, id) === undefined) return plain();
  const cache = cacheOf(tx);
  try {
    const read = (
      await rowEvents(tx, ctx.table, id, { includePendingDeletionBlocks: true })
    ).filter((e) => before === undefined || (e.header.seq as number) < before);
    // The request being written: its head is in the log before its base events, and it is no
    // operation after a deletion (`rowInputs`' `ops_after_deletion`). Every operation the log
    // holds for the row has a `write.base` of it.
    const based = new Set(
      read.filter((e) => e.header.type === "write.base").map((e) => e.header.op ?? e.header.seq),
    );
    const events = read.filter(
      (e) => e.header.type !== "write.head" || based.has(e.header.op ?? e.header.seq),
    );
    let prior = cache.prior.get(slot);
    if (prior === undefined) {
      prior = await priorDeletions(tx, slot);
      cache.prior.set(slot, prior);
    }
    let shapes = cache.shapes.get(`${slot}\u0000${ctx.table}`);
    if (shapes === undefined) {
      const versions = await slotVersions(tx, slot);
      const referable = referableSince(versions, ctx.table);
      shapes = { referable, versions, crossings: crossingsOf(versions, ctx.table, referable) };
      cache.shapes.set(`${slot}\u0000${ctx.table}`, shapes);
    }
    const { referable } = shapes;
    const crossings = await withFills(
      tx,
      ctx,
      shapes.crossings,
      shapes.versions,
      slot,
      id,
      events,
      prior,
    );
    const inputs = rowInputs({ ...ctx, crossings }, events, prior);
    if ("kind" in inputs) return plain();
    const deletionOps = new Set(prior.events.map((e) => e.header.seq as number));
    const own = events.filter((e) => !deletionOps.has((e.header.op ?? e.header.seq) as number));
    if (inputs.pendingBefore.size === 0 && inputs.keptEffective.size === 0) {
      return { records: takenThrough(inputs.records, crossings), own, items: events };
    }
    let everOthers = cache.others.get(slot);
    if (everOthers === undefined) {
      everOthers = await everConfirmsOthers(tx, slot);
      cache.others.set(slot, everOthers);
    }
    const others: ReplayOthers = everOthers
      ? await othersOf(tx, inputs.records, events, id)
      : { confirms: new Set(), actorOf: new Map(), referenced: new Set() };
    const replay = await takingTurns(
      replaySteps(
        { ...ctx.shape, referable },
        inputs.records,
        inputs.pendingBefore,
        [],
        inputs.latest,
        new Set(),
        inputs.keptEffective,
        undefined,
        others,
      ),
    );
    return { records: takenThrough(replay.records, crossings), own, items: events };
  } catch (e) {
    if (notImplemented(e)) return plain();
    throw e;
  }
}
