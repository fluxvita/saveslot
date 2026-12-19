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
import type { TenantStore } from "../store/ports.ts";
import type { OpsContext } from "./context.ts";
import { OpsError } from "./errors.ts";

export interface FlushReadsResult {
  /**
   * Reads taken from the buffer and stored: those already stored included (a flush whose COMMIT
   * went through, answered with an error, put them back), not written again.
   */
  readonly flushed: number;
}

/** Writes the buffered reads of `store`. Nothing to write: no transaction is opened. */
export async function flushReads(store: TenantStore, ctx: OpsContext): Promise<FlushReadsResult> {
  if (ctx.trigger !== "flushReads" && ctx.trigger !== "closeTenant") {
    throw new OpsError("internal", "flushReads runs as the flushReads or closeTenant task");
  }
  const buffer = readBufferOf(store);
  // The moments principals last called activity go with the reads (../audit/activity-seen.ts).
  if (buffer.size === 0 && seenPending(store) === 0) return { flushed: 0 };
  let taken: readonly unknown[] = [];
  let putBack = () => {};
  try {
    // The local mode's read buffer (the server mode writes a read's record with `recordReads`, not
    // here), and the moments principals last called activity. Not counted against the call it is
    // made in: a read's record changes nothing the caller asked to change (04-contract «Outer
    // errors», `not_applied`).
    await uncounted(() =>
      store.write(async (tx) => {
        taken = await flushBuffer(tx, buffer);
        putBack = await flushSeen(tx, store);
      }),
    );
  } catch (e) {
    // Written but not committed: back into the buffer, ahead of reads recorded since.
    if (taken.length > 0) buffer.restore(taken as never);
    putBack();
    throw e;
  }
  return { flushed: taken.length };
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
