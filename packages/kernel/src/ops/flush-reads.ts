// The internal operation `flushReads` (docs/zh-CN/spec/02-architecture.md §4 «Contract operations and internal operations»,
// §7 «Durability of read_log»): writes the open store's buffered reads in a write transaction of its
// own. The scheduler outside the kernel calls it at each flush interval, and before the storage is
// closed (`closeTenant` flushes first); `keepReads` asks for the same flush when the buffer reaches
// its bound. A write operation flushes at its own start the same way:
// in its own transaction, so the reads are written even when the operation is refused. A store
// with `recordReads` buffers nothing (`keepRead` writes each read at once): there is nothing to flush.

import {
  flushBuffer,
  flushSeen,
  READ_BUFFER_MAX,
  type ReadBuffer,
  type ReadEntry,
  readBufferOf,
  refusedForTheRecord,
  seenPending,
  writeKeptReads,
  writeReads,
} from "../audit/index.ts";
import { uncounted } from "../store/commit-count.ts";
import { sqlStateOf, type TenantStore, type Tx } from "../store/ports.ts";
import type { OpsContext } from "./context.ts";
import { OpsError } from "./errors.ts";

export interface FlushReadsResult {
  /**
   * Reads taken from the buffer and stored: those already stored included (a flush whose COMMIT
   * went through, answered with an error, put them back), not written again.
   */
  readonly flushed: number;
}

/**
 * Writes the reads `store` keeps in its buffer, and the moments principals last called activity,
 * in one transaction `write` opens: what a store's own write runs first, before the transaction it
 * was asked for, so that every write transaction of local mode comes after the reads made before
 * it (02-architecture §7 «Durability of read_log»); and all a store's write runs, given the flush
 * request (`isReadsFlush`), which asks for no other transaction (../store/ports.ts `write`).
 * Nothing kept: no transaction. Not committed: back into the buffer, ahead of reads kept since,
 * and the error goes up. The reads taken from the buffer and stored.
 */
export async function writeBufferedReads(
  store: object,
  write: (fn: (tx: Tx) => Promise<void>) => Promise<void>,
): Promise<number> {
  const buffer = readBufferOf(store);
  // The moments principals last called activity go with the reads (../audit/activity-seen.ts).
  if (buffer.size === 0 && seenPending(store) === 0) return 0;
  let taken: readonly unknown[] = [];
  let putBack = () => {};
  try {
    await write(async (tx) => {
      taken = await flushBuffer(tx, buffer);
      putBack = await flushSeen(tx, store);
    });
  } catch (e) {
    if (taken.length > 0) buffer.restore(taken as never);
    putBack();
    if (!refusedForTheRecord(e)) throw e;
    // Refused for a record in it: each apart, so that one the database can never store is dropped
    // rather than held against every write after it (each write flushes first).
    return writeEachApart(store, buffer, write);
  }
  return taken.length;
}

/**
 * Writes the kept reads one transaction each; drops, and logs by its ID, each the database refuses
 * for itself (`refusedForTheRecord`). Any other failure puts back those not yet written and goes
 * up. The reads written.
 */
async function writeEachApart(
  store: object,
  buffer: ReturnType<typeof readBufferOf>,
  write: (fn: (tx: Tx) => Promise<void>) => Promise<void>,
): Promise<number> {
  const entries = buffer.take();
  let written = 0;
  for (const [i, entry] of entries.entries()) {
    try {
      await write((tx) => writeKeptReads(tx, [entry]));
      written += 1;
    } catch (e) {
      if (!refusedForTheRecord(e)) {
        buffer.restore(entries.slice(i));
        throw e;
      }
      // The read's ID and the SQLSTATE only: no value the record holds.
      console.error(
        `reads: a kept read the database refuses was dropped: ${entry.read as string} (SQLSTATE ${sqlStateOf(e) ?? "?"})`,
      );
    }
  }
  if (seenPending(store) > 0) {
    let putBack = () => {};
    try {
      await write(async (tx) => {
        putBack = await flushSeen(tx, store);
      });
    } catch (e) {
      putBack();
      throw e;
    }
  }
  return written;
}

/** Marks the flush request `flushReads` gives a store's `write` (`isReadsFlush`). */
const READS_FLUSH = new WeakSet<object>();

/**
 * Whether `fn`, given to a store's `write`, is the kernel's request to write the reads the store
 * keeps (`flushReads`, and `keepReads` at the buffer's bound): the store then runs
 * `writeBufferedReads` itself, in its own turn of the queue, and answers the reads written; `fn` is
 * not called (../store/ports.ts `write`).
 */
export const isReadsFlush = (fn: object): boolean => READS_FLUSH.has(fn);

/**
 * Writes the buffered reads of `store` (the scheduler's flush, and before the storage is closed):
 * `flushRequest`. Nothing to write: no transaction is opened. The reads written.
 */
export async function flushReads(store: TenantStore, ctx: OpsContext): Promise<FlushReadsResult> {
  if (ctx.trigger !== "flushReads" && ctx.trigger !== "closeTenant") {
    throw new OpsError("internal", "flushReads runs as the flushReads or closeTenant task");
  }
  const buffer = readBufferOf(store);
  if (buffer.size === 0 && seenPending(store) === 0) return { flushed: 0 };
  return { flushed: await flushRequest(store, buffer) };
}

/**
 * One call of the store's `write`, given the flush request (`isReadsFlush`), not counted against
 * the call it is made in: a read's record changes nothing the caller asked to change (04-contract
 * «Outer errors», `not_applied`). A store that knows the request writes the reads in its own turn
 * of the queue, as it does ahead of a write transaction (`writeBufferedReads`): in one
 * transaction, or, refused for a record in it, one transaction each, with no write of another
 * caller in between (02-architecture §7 «Durability of read_log»). The reads written.
 *
 * A store that does not know it runs the request as an ordinary write transaction (`request`
 * below). A real store behind a wrapper that replaced the request has written the reads first, in
 * the same turn, as before any write (refused records dropped as usual): the request's transaction
 * finds the buffer empty and writes nothing (`0`), one more commit. Only a store that writes
 * nothing first (a test double) has the reads written in the request's transaction: all of them in
 * it, none dropped, and put back, ahead of reads kept since, if it does not commit.
 */
async function flushRequest(store: TenantStore, buffer: ReadBuffer): Promise<number> {
  let taken: readonly ReadEntry[] = [];
  let putBack = () => {};
  const request = async (tx: Tx): Promise<number> => {
    taken = await flushBuffer(tx, buffer);
    putBack = await flushSeen(tx, store);
    return taken.length;
  };
  READS_FLUSH.add(request);
  try {
    return await uncounted(() => store.write(request));
  } catch (e) {
    if (taken.length > 0) buffer.restore(taken);
    putBack();
    throw e;
  }
}

/** The flush `keepReads` started at a buffer's bound, while it runs: one at a time a buffer. */
const flushingAtBound = new WeakMap<ReadBuffer, Promise<void>>();
/**
 * Buffers whose flush at the bound failed, until they are below it again (another flush wrote them):
 * a read kept meanwhile drops the oldest at once, not trying again on each read.
 */
const failedAtBound = new WeakSet<ReadBuffer>();

/**
 * The buffer at its bound (`READ_BUFFER_MAX`): its reads flushed now (`flushRequest`), not left for
 * the next interval, which may be far off (`read_log.flush_seconds`). A flush already started at
 * the bound is waited for, not started again. Only what that flush did not write is bounded: past
 * the bound, the oldest dropped and logged (`bound`). A failed flush fails no read.
 */
async function flushAtBound(store: TenantStore, buffer: ReadBuffer): Promise<void> {
  const running = flushingAtBound.get(buffer);
  if (running !== undefined) await running;
  if (buffer.size >= READ_BUFFER_MAX && !failedAtBound.has(buffer)) {
    let flush = flushingAtBound.get(buffer);
    if (flush === undefined) {
      // Set before it starts: a read kept while it runs waits for this one.
      flush = Promise.resolve()
        .then(() => flushRequest(store, buffer))
        .then(
          () => {},
          () => {
            failedAtBound.add(buffer);
          },
        )
        .finally(() => flushingAtBound.delete(buffer));
      flushingAtBound.set(buffer, flush);
    }
    await flush;
  }
  buffer.bound();
}

/**
 * A read that succeeded but whose record could not be written (the store's `recordReads` failed):
 * the read is not given to its caller, who tries again (02-architecture §7 «Durability of read_log»).
 * The database's own message stays in `cause`, not in the message.
 */
export class ReadNotRecorded extends Error {
  override readonly name = "ReadNotRecorded";
  constructor(cause: unknown) {
    super("the read could not be recorded", { cause });
  }
}

/**
 * Records a read that succeeded, before it is given to its caller. A store with `recordReads`
 * writes it now, in a transaction of its own; one without keeps it in its read buffer, written
 * later (02-architecture §7 «Durability of read_log»), or at once when that brings the buffer to
 * its bound (`flushAtBound`). A caller whose reads are not in the read record
 * (`ctx.reads_unrecorded`, the web viewer's session: 13-web-viewer/02-sessions §1) has nothing
 * written, buffered or put in `last_read`. Every read of the kernel is recorded through here
 * (read-record.test.ts holds it), so that this one check covers them all.
 */
export async function keepRead(
  store: TenantStore,
  ctx: OpsContext,
  entry: ReadEntry,
): Promise<void> {
  await keepReads(store, ctx, [entry]);
}

/**
 * Records the reads of one call (`lookup` runs up to four statements, each one read) together: a
 * store with `recordReads` writes them in one transaction, so a failure keeps none of them. One
 * without keeps them in its buffer; reaching its bound, the call waits for the buffer's flush
 * (`flushAtBound`), whose failure it does not take up. Called after the read's own transaction,
 * never inside a turn of the store's queue: the flush takes one. None for a caller whose reads are
 * not recorded (`keepRead`).
 *
 * A read made for an account an Artifact is shared with (`origin.share`) is recorded, and counts as
 * nothing its actor read: the actor is the owner, who did not look (12-artifacts/06-sharing §4). So
 * neither `last_read` nor the buffer takes a version last read from it. `my_last_read` counts none
 * either: an evaluation is a `sql` read, which it never counts.
 */
export async function keepReads(
  store: TenantStore,
  ctx: OpsContext,
  made: readonly ReadEntry[],
): Promise<void> {
  if (ctx.reads_unrecorded === true) return;
  if (made.length === 0) return;
  const entries = made.map((e) => (e.origin?.share === undefined ? e : { ...e, lastRead: [] }));
  if (store.recordReads === undefined) {
    const buffer = readBufferOf(store);
    if (buffer.size < READ_BUFFER_MAX) failedAtBound.delete(buffer);
    for (const e of entries) buffer.record(e);
    if (buffer.size >= READ_BUFFER_MAX) await flushAtBound(store, buffer);
    return;
  }
  try {
    await store.recordReads((tx) => writeReads(tx, entries));
  } catch (e) {
    throw new ReadNotRecorded(e);
  }
}
