// A row or entity pending deletions touched: the state their replay leaves (03-data-model/03-deletion
// «Cancelling a deletion and the grace period»: writes in the grace period are carried out as usual on the state after the deletion;
// 09-references-conflict-sync «Conflict criteria» ①: the version seen is taken as it looks after the
// deletions confirmed and not cancelled at the time of the write). The deletion events after the
// version seen stay L of the conflict criterion (`deletion-external.ts`), as recorded.
//
// The write path reads every row a deletion touched as the log last gave it (`row-as-given.ts`,
// 09-event-format §5.7): a deletion confirmation restates what its replay judged again, so on a row
// pending deletions touch that reading is this state. The replay here is asked in one place only:
// whether it answers, which 07-scope-v1 §3.4 case (2) turns on; and tests hold the two readings to
// each other.
//
// The replay is the one a deletion's plan runs for the state before it (`ops/deletion-plan.ts`): the
// row's records (`rowInputs`, every block, those pending deletions list included), the pending
// deletions' contributions taken away, the blocks the log last gave (`latest`), what cancellations
// kept in effect, and what `other_writer` needs (`othersOf`). It does not answer in this version on
// a row written after a deletion touched it (`ops_after_deletion`), one a carried-out deletion
// touched (`executed_deletion_on_row`), or a shape it refuses as not implemented.

import { JudgeError } from "../judge/errors.ts";
import type { OpRecord } from "../judge/index.ts";
import { type ReplayOthers, replayDeletion } from "../judge/replay-deletion.ts";
import { readPendingTargets } from "../pending/pending-targets.ts";
import type { ReadTx } from "../store/ports.ts";
import {
  compiledVersions,
  othersOf,
  type PriorLog,
  priorDeletions,
  rowInputs,
} from "./deletion-row.ts";
import { WriteError } from "./errors.ts";
import { referableIn } from "./plan.ts";
import { everConfirmsOthers, rowEvents } from "./reads.ts";
import type { RowContext, StoredEvent } from "./record.ts";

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
  referable: Map<string, boolean>;
  others: Map<string, boolean>;
}
const perTx = new WeakMap<ReadTx, TxCache>();
const cacheOf = (tx: ReadTx): TxCache => {
  let c = perTx.get(tx);
  if (c === undefined) {
    c = { prior: new Map(), referable: new Map(), others: new Map() };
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

const notImplemented = (e: unknown): boolean =>
  (e instanceof JudgeError && e.reason === "not_implemented") ||
  (e instanceof WriteError && e.detail.reason === "not_implemented");

/** A row pending deletions touched, read for the write path without their replay. */
export interface PendingRowEvents {
  /** The row's own operations' events, as the rest of the write reads them. */
  readonly own: readonly StoredEvent[];
  /** The events the item layer reads (`trackedItems`): with the blocks pending deletions list. */
  readonly items: readonly StoredEvent[];
}

interface PendingRead extends PendingRowEvents {
  readonly slot: string;
  readonly events: readonly StoredEvent[];
  readonly inputs: Exclude<ReturnType<typeof rowInputs>, { kind: string }>;
}

/**
 * The events of a row pending deletions touched (its results or positions), with the blocks they
 * list, where the replay takes the row as input (`rowInputs`: no operation after a deletion touched
 * it, no carried-out deletion touched it); undefined elsewhere. No replay is run. `asWritten` and
 * `before` as for `rowRecords`.
 */
export async function pendingRowEvents(
  tx: ReadTx,
  ctx: RowContext,
  id: string,
  asWritten: readonly StoredEvent[],
  before?: number,
): Promise<PendingRowEvents | undefined> {
  const r = await pendingRead(tx, ctx, id, asWritten, before);
  return r === undefined ? undefined : { own: r.own, items: r.items };
}

async function pendingRead(
  tx: ReadTx,
  ctx: RowContext,
  id: string,
  asWritten: readonly StoredEvent[],
  before?: number,
): Promise<PendingRead | undefined> {
  if (asWrittenForTests) return undefined;
  const slot = await slotOf(tx, asWritten);
  if (slot === undefined) return undefined;
  if ((await readPendingTargets(tx)).on(ctx.table, id) === undefined) return undefined;
  const cache = cacheOf(tx);
  try {
    return await pendingReadOf(tx, ctx, id, slot, cache, before);
  } catch (e) {
    if (notImplemented(e)) return undefined;
    throw e;
  }
}

async function pendingReadOf(
  tx: ReadTx,
  ctx: RowContext,
  id: string,
  slot: string,
  cache: TxCache,
  before?: number,
): Promise<PendingRead | undefined> {
  const read = (await rowEvents(tx, ctx.table, id, { includePendingDeletionBlocks: true })).filter(
    (e) => before === undefined || (e.header.seq as number) < before,
  );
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
  const inputs = rowInputs(ctx, events, prior);
  if ("kind" in inputs) return undefined;
  const deletionOps = new Set(prior.events.map((e) => e.header.seq as number));
  const own = events.filter((e) => !deletionOps.has((e.header.op ?? e.header.seq) as number));
  return { slot, events, inputs, own, items: events };
}

/**
 * The row's records as the pending deletions' replay judged them, where pending deletions touched
 * it and the replay answers (see the file's head); undefined: it does not answer. `asWritten`: the
 * row's own events as the write reads them otherwise (`rowEvents` with `ownOpsOnly`), read by the
 * caller. `before`: the row as of just before that event (a receipt's reading of the row before the
 * request's own base event). The write path reads the row as the log last gave it
 * (`row-as-given.ts`), which is the same; it asks this only where 07-scope-v1 §3.4 case (2) turns
 * on whether the replay answers. Tests hold the two readings to each other.
 */
export async function rowRecords(
  tx: ReadTx,
  ctx: RowContext,
  id: string,
  asWritten: readonly StoredEvent[],
  before?: number,
): Promise<RowRecords | undefined> {
  const read = await pendingRead(tx, ctx, id, asWritten, before);
  if (read === undefined) return undefined;
  const { slot, events, inputs, own } = read;
  const cache = cacheOf(tx);
  try {
    if (inputs.pendingBefore.size === 0 && inputs.keptEffective.size === 0) {
      return { records: inputs.records, own, items: events };
    }
    let referable = cache.referable.get(`${slot}\u0000${ctx.table}`);
    if (referable === undefined) {
      referable = referableIn(await compiledVersions(tx, slot), ctx.table);
      cache.referable.set(`${slot}\u0000${ctx.table}`, referable);
    }
    let everOthers = cache.others.get(slot);
    if (everOthers === undefined) {
      everOthers = await everConfirmsOthers(tx, slot);
      cache.others.set(slot, everOthers);
    }
    const others: ReplayOthers = everOthers
      ? await othersOf(tx, inputs.records, events, id)
      : { confirms: new Set(), actorOf: new Map(), referenced: new Set() };
    const replay = replayDeletion(
      { ...ctx.shape, referable },
      inputs.records,
      inputs.pendingBefore,
      [],
      inputs.latest,
      new Set(),
      inputs.keptEffective,
      undefined,
      undefined,
      others,
    );
    return { records: replay.records, own, items: events };
  } catch (e) {
    if (notImplemented(e)) return undefined;
    throw e;
  }
}
