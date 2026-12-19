// The internal operation `flushReads` (docs/zh-CN/spec/02-architecture.md §4 «Contract operations and internal operations»,
// §7 «Durability of read_log»): writes the open store's buffered reads in a write transaction of its
// own. The scheduler outside the kernel calls it at each flush interval, and before the storage is
// closed (`closeTenant` flushes first). A write operation flushes at its own start the same way:
// in its own transaction, so the reads are written even when the operation is refused. A store
// with `recordReads` buffers nothing (`keepRead` writes each read at once): there is nothing to flush.

import {
  flushBuffer,
  flushSeen,
  type ReadEntry,
  readBufferOf,
  seenPending,
  writeReads,
} from "../audit/index.ts";
import { uncounted } from "../store/commit-count.ts";
import type { TenantStore, Tx } from "../store/ports.ts";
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
 * was asked for (../store/ports.ts `write`), so that every write transaction of local mode comes
 * after the reads made before it (02-architecture §7 «Durability of read_log»). Nothing kept: no
 * transaction. Not committed: back into the buffer, ahead of reads kept since, and the error goes
 * up. The reads taken from the buffer and stored.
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
    throw e;
  }
  return taken.length;
}

/**
 * Writes the buffered reads of `store` (the scheduler's flush, and before the storage is closed).
 * Through the store's write, which writes them first; nothing to write: no transaction is opened.
 */
export async function flushReads(store: TenantStore, ctx: OpsContext): Promise<FlushReadsResult> {
  if (ctx.trigger !== "flushReads" && ctx.trigger !== "closeTenant") {
    throw new OpsError("internal", "flushReads runs as the flushReads or closeTenant task");
  }
  const kept = readBufferOf(store).size;
  if (kept === 0 && seenPending(store) === 0) return { flushed: 0 };
  // Not counted against the call it is made in: a read's record changes nothing the caller asked
  // to change (04-contract «Outer errors», `not_applied`). The store's write takes the buffer
  // first; this transaction then finds it empty but for reads kept meanwhile, written with it.
  const more = await uncounted(() => writeBufferedReads(store, (fn) => store.write(fn)));
  return { flushed: kept + more };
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
 * later (02-architecture §7 «Durability of read_log»).
 */
export async function keepRead(store: TenantStore, entry: ReadEntry): Promise<void> {
  await keepReads(store, [entry]);
}

/**
 * Records the reads of one call (`lookup` runs up to four statements, each one read) together: a
 * store with `recordReads` writes them in one transaction, so a failure keeps none of them.
 */
export async function keepReads(store: TenantStore, entries: readonly ReadEntry[]): Promise<void> {
  if (entries.length === 0) return;
  if (store.recordReads === undefined) {
    const buffer = readBufferOf(store);
    for (const e of entries) buffer.record(e);
    return;
  }
  try {
    await store.recordReads((tx) => writeReads(tx, entries));
  } catch (e) {
    throw new ReadNotRecorded(e);
  }
}
