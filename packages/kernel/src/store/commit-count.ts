// What one caller's call committed to a tenant store (04-contract «Outer errors»: `internal` with
// `reason: "not_applied"`): the write transactions it made that committed, and whether one ended
// with its COMMIT's outcome unknown. A store's `write` counts itself (`countedCommit`), in the
// async context of the caller that made it; the service layer opens a count around a contract call
// (`inCommitCount`) and tells an internal error that changed nothing from one that may have.
//
// Counted where `write` is called, not inside the transaction: a store may run its transactions
// from a queue, whose callbacks need not run in the caller's context. A read's record is not
// counted, whether written by `recordReads` (server mode) or flushed from the read buffer by a
// write of its own (`uncounted`, local mode): it records that a read was made, and changes nothing
// the caller asked to change. A call that writes somewhere other than its tenant's store (the
// control database) says so (`noteOutsideWrite`), and is then in doubt.

import { AsyncLocalStorage } from "node:async_hooks";

/** One call's count. */
export interface CommitCount {
  /** Write transactions that committed. */
  committed: number;
  /** A write transaction whose COMMIT may have gone through, its answer not had. */
  unknown: boolean;
}

const current = new AsyncLocalStorage<CommitCount>();

/**
 * The store codes of a failed write whose COMMIT may have gone through: PostgreSQL's connection
 * lost under the COMMIT (`commit_unknown`), PGlite's DB Worker gone (`worker_failed`, at any step,
 * the COMMIT included). Every other failure of a write transaction rolled it back.
 */
const IN_DOUBT: ReadonlySet<unknown> = new Set(["commit_unknown", "worker_failed"]);

/** Errors a store marked as failing at its COMMIT, whatever their code (`markCommitInDoubt`). */
const doubted = new WeakSet<object>();

/**
 * Marks `e` as a failure of a write transaction's COMMIT step, whose outcome a store cannot tell
 * (PGlite: an error back from the DB Worker's COMMIT, the commit record perhaps written). Returned,
 * to be thrown.
 */
export function markCommitInDoubt<E>(e: E): E {
  if (typeof e === "object" && e !== null) doubted.add(e);
  return e;
}

const inDoubt = (e: unknown): boolean =>
  [e, e instanceof Error ? e.cause : undefined].some(
    (x) =>
      (typeof x === "object" && x !== null && doubted.has(x)) ||
      IN_DOUBT.has((x as { code?: unknown } | null | undefined)?.code),
  );

/** A store's write transaction, `done` its outcome, counted against the call it is made in. */
export function countedCommit<T>(done: Promise<T>): Promise<T> {
  const c = current.getStore();
  if (c === undefined) return done;
  return done.then(
    (r) => {
      c.committed += 1;
      return r;
    },
    (e: unknown) => {
      if (inDoubt(e)) c.unknown = true;
      throw e;
    },
  );
}

/** Runs `fn` outside any count: its writes are not the call's (a read's record flushed). */
export function uncounted<T>(fn: () => T): T {
  return current.exit(fn);
}

/** The call writes somewhere other than its tenant's store, which no count sees: in doubt. */
export function noteOutsideWrite(): void {
  const c = current.getStore();
  if (c !== undefined) c.unknown = true;
}

/** Runs `fn` with a count of the write transactions made in it (`countedCommit`). */
export function inCommitCount<T>(fn: (count: CommitCount) => Promise<T>): Promise<T> {
  const count: CommitCount = { committed: 0, unknown: false };
  return current.run(count, () => fn(count));
}

/** Whether what was counted changed nothing: no write committed, none in doubt. */
export const committedNothing = (c: CommitCount): boolean => c.committed === 0 && !c.unknown;
