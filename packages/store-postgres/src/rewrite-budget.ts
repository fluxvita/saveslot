// How much the residue clean-up may rewrite on one cell, in this process (02-architecture §7 «How
// residue is cleaned up», the bound on rewriting).
//
// `VACUUM FULL` writes a table over again and writes that to the write-ahead log too, which the
// server keeps until a checkpoint has passed. A disk the log fills up stops the whole instance, and
// it may not start again before room is made. So where a clean-up does the steps on the tenant's
// own database only, what the clean-ups themselves add before a checkpoint passes is bounded, over
// all the cell's tenants; and after a rewrite that ended with the disk full or the connection gone,
// nothing is rewritten on the cell for a day. What others write is not counted: the disk needs room
// for their log up to `max_wal_size` besides, as the checkpoint after a rewrite has the rewritten
// pages to write out too, and their log is kept until it is done.

/** What may be rewritten, tables with their indexes and TOAST, before a checkpoint passes. */
export const REWRITE_LIMIT_BYTES = 64 * 1024 * 1024;
/** How long nothing is rewritten on a cell after a rewrite filled its disk or was cut off. */
export const CELL_PAUSE_MS = 24 * 3_600_000;

/** What the server tells of its last checkpoint. */
export type CheckpointRead =
  /** Where in the log the last one began, and where the log is now (`pg_control_checkpoint()`). */
  | { readonly by: "log"; readonly redo: bigint; readonly now: bigint }
  /** How many were done, and the most time from one's start to the next's (`pg_stat_checkpointer`). */
  | { readonly by: "count"; readonly done: number; readonly everyMs: number }
  | { readonly by: "nothing" };

/** Why nothing is rewritten now; `bytes` is what this clean-up would rewrite. */
export type NoRoom = {
  readonly why: "rewrite_too_large" | "checkpoint_awaited" | "checkpoint_unreadable";
  readonly bytes: number;
  readonly limitBytes: number;
};

export class RewriteBudget {
  readonly #limit: number;
  readonly #now: () => number;
  /** Rewritten here since the last checkpoint known to have passed. */
  #rewritten = 0;
  /**
   * The last rewrite: when it ended, and the log's position and the count of checkpoints as first
   * read after it.
   */
  #since: { at: number; log?: bigint; done?: number } | undefined;
  #pausedUntil = 0;

  constructor(limitBytes = REWRITE_LIMIT_BYTES, now: () => number = () => performance.now()) {
    this.#limit = limitBytes;
    this.#now = now;
  }

  /** Undefined when `bytes` may be rewritten now. */
  room(bytes: number, read: CheckpointRead): NoRoom | undefined {
    const no = (why: NoRoom["why"]): NoRoom => ({ why, bytes, limitBytes: this.#limit });
    if (bytes > this.#limit) return no("rewrite_too_large");
    if (this.#passed(read)) {
      this.#rewritten = 0;
      this.#since = undefined;
    }
    if (this.#rewritten + bytes <= this.#limit) return undefined;
    return no(read.by === "nothing" ? "checkpoint_unreadable" : "checkpoint_awaited");
  }

  /**
   * Whether a checkpoint that began after the last rewrite was done. By the count, the first one
   * done after it may have begun before it ended, and then keeps its log: two done tell, or one with
   * time enough for that one and another (an idle server skips the second, which counts as none).
   */
  #passed(read: CheckpointRead): boolean {
    const since = this.#since;
    if (since === undefined || read.by === "nothing") return false;
    if (read.by === "log") {
      since.log ??= read.now;
      return read.redo >= since.log;
    }
    // Fewer than were counted: the count began again (a crash recovery, the statistics reset).
    if (since.done !== undefined && read.done < since.done) {
      since.done = read.done;
      since.at = this.#now();
    }
    since.done ??= read.done;
    const more = read.done - since.done;
    return more >= 2 || (more === 1 && this.#now() - since.at >= 2 * read.everyMs);
  }

  /** `bytes` were rewritten, wholly or in part; `read` just after, where it could be read. */
  rewrote(bytes: number, read: CheckpointRead = { by: "nothing" }): void {
    this.#rewritten += bytes;
    this.#since = {
      at: this.#now(),
      ...(read.by === "log" ? { log: read.now } : {}),
      ...(read.by === "count" ? { done: read.done } : {}),
    };
  }

  /** A rewrite ended with the disk full or its connection gone. */
  pause(): void {
    this.#pausedUntil = this.#now() + CELL_PAUSE_MS;
  }

  /** How long nothing is rewritten yet, 0 when it may be. */
  pausedMs(): number {
    return Math.max(0, Math.ceil(this.#pausedUntil - this.#now()));
  }
}
