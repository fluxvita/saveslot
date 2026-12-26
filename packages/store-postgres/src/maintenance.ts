// The cell's maintenance database, at most two connections a process (02-architecture §7 «Connection»;
// 06-cli §4.1 «Server mode configuration», the connection budget): one for creating databases, one for
// dropping them, each a turn taken first come first served, whatever the number of first sign-ins,
// imports or drops at once.
//
// They are two turns, not one, because a drop waits for a checkpoint, which on a busy server takes
// many seconds: in one turn with creations, a drop would hold back every first sign-in behind it.
// A creation is waited for by a request: one waiting more than MAINTENANCE_WAIT_MS is refused with
// `maintenance_busy`, a retry later. A drop is waited for by no one (it comes after an import's
// answer, or on a tenant's opening, which goes on without it when it fails): it waits its turn. The
// residue clean-up's `pg_switch_wal()` and the server's check at start of the clean-up's grants take
// the drop's turn too, each for one statement: the clean-up runs apart from any request, and the
// check before the server serves, so no request waits on them either (opening a tenant reads what
// the check found, and never comes here).

import { PostgresStoreError } from "./errors.ts";

/** How long a database's creation waits for its turn at the maintenance database. */
export const MAINTENANCE_WAIT_MS = 5_000;

/** Tests only: the creations' wait, in place of MAINTENANCE_WAIT_MS. */
export const maintenanceForTests = { waitMs: undefined as number | undefined };

/** One turn: one holder at a time, the others in line in the order they came. */
class Turn {
  #busy = false;
  readonly #line: { go: () => void; timer?: ReturnType<typeof setTimeout> }[] = [];

  /**
   * Runs `fn` in its turn; with `waitMs`, refused by `refused()` if the turn is not had by then, or
   * by the time `signal` is aborted.
   */
  async run<T>(
    fn: () => Promise<T>,
    waitMs?: number,
    refused?: () => unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    if (this.#busy || this.#line.length > 0) {
      let leave: (() => void) | undefined;
      try {
        await new Promise<void>((go, refuse) => {
          const waiter: { go: () => void; timer?: ReturnType<typeof setTimeout> } = { go };
          if (waitMs !== undefined && refused !== undefined) {
            leave = () => {
              const i = this.#line.indexOf(waiter);
              // Its turn came already: it goes.
              if (i < 0) return;
              this.#line.splice(i, 1);
              clearTimeout(waiter.timer);
              refuse(refused());
            };
            waiter.timer = setTimeout(leave, waitMs);
            signal?.addEventListener("abort", leave);
          }
          this.#line.push(waiter);
        });
      } finally {
        if (leave !== undefined) signal?.removeEventListener("abort", leave);
      }
    } else {
      this.#busy = true;
    }
    try {
      return await fn();
    } finally {
      const next = this.#line.shift();
      if (next === undefined) this.#busy = false;
      else {
        clearTimeout(next.timer);
        next.go();
      }
    }
  }
}

const creating = new Turn();
const dropping = new Turn();
const rewriting = new Turn();

/** Runs `fn`, which creates a database, with the process's one turn at creating databases. */
export function withCreationTurn<T>(fn: () => Promise<T>): Promise<T> {
  return creating.run(
    fn,
    maintenanceForTests.waitMs ?? MAINTENANCE_WAIT_MS,
    () =>
      new PostgresStoreError(
        "maintenance_busy",
        "another database is being created in this process: try again shortly",
      ),
  );
}

/** Runs `fn`, which drops a database, with the process's one turn at dropping databases. */
export function withDropTurn<T>(fn: () => Promise<T>): Promise<T> {
  return dropping.run(fn);
}

/**
 * Runs `fn`, which rewrites a tenant's tables in the residue clean-up, with the process's one turn
 * at it, so that many tenants opened at once do not all rewrite at once (02-architecture §7 «How
 * residue is cleaned up»). Its turn not had within `waitMs`, or by the time `signal` is aborted:
 * `late` is thrown, nothing run; the tenant in line holds a place among those open, which others
 * need.
 */
export function withRewriteTurn<T>(
  fn: () => Promise<T>,
  waitMs: number,
  late: unknown,
  signal?: AbortSignal,
): Promise<T> {
  return rewriting.run(fn, waitMs, () => late, signal);
}
