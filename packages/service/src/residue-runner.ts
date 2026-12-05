// When the residue clean-up runs, for a host (02-architecture §7 «物理删除按时执行»): after the
// execution of due deletions put tombstones in a tenant (`afterDue`, called once `runDue` returns
// with any executed), and again at the time a clean-up not done asks for (`nextAt`), until one is
// done. One run per tenant at a time: in this process by itself, and across processes by the lock
// the host gives (server mode: an advisory lock on the control database, taken without waiting; a
// run that cannot have it leaves this round to the process that holds it). Local mode needs no lock
// across processes: one process at a time has a home's tenant open.
//
// The outcome not done is kept here by tenant (the store object the kernel keeps it on may be
// closed and opened again by the pool), for the local service's `/health` and through it
// `saveslot status` and `saveslot doctor`.

import {
  nextResidueDelay,
  type OpsContext,
  type PurgeResidueResult,
  type ResidueNotDone,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";
import { cleanUpResidue } from "./residue-clean-up.ts";
import type { ControlDb } from "./server-control-plane.ts";

/**
 * The class of the per-tenant lock of the residue clean-up: a key of two integers, a space apart
 * from every key of one bigint the server's other locks take.
 */
export const RESIDUE_LOCK_CLASS = 0x5265_7369;

/**
 * The lock across processes of server mode: a session's advisory lock on the control database,
 * the tenant's ID hashed, taken without waiting. A process holds it on its one control connection;
 * a second run in the same process would have it again (a session's lock is its own), which the
 * runner's own guard keeps from happening. Gone with the connection (a break): another process may
 * then run the tenant's clean-up meanwhile, which is safe (02-architecture §7).
 */
export function controlResidueLock(
  db: ControlDb,
): (tenant: string) => Promise<Release | undefined> {
  return async (tenant) => {
    const r = await db.write((tx) =>
      tx.query<{ got: boolean }>("SELECT pg_try_advisory_lock($1, hashtext($2)) AS got", [
        RESIDUE_LOCK_CLASS,
        tenant,
      ]),
    );
    if (r.rows[0]?.got !== true) return undefined;
    return async () => {
      await db.write((tx) =>
        tx.query("SELECT pg_advisory_unlock($1, hashtext($2))", [RESIDUE_LOCK_CLASS, tenant]),
      );
    };
  };
}

/** Let go of a lock had: what `tryLock` gives. */
export type Release = () => Promise<void>;

export interface ResidueRunnerOptions {
  /** Runs `fn` on the tenant's store, opened as the host opens it (the pool's use). */
  readonly open: <T>(tenant: string, fn: (store: TenantStore) => Promise<T>) => Promise<T>;
  /** The context of the internal operation for `tenant` at `now`. */
  readonly ctxFor: (tenant: string, now: string) => OpsContext;
  readonly now: () => string;
  readonly warn: (event: string, fields: Readonly<Record<string, string>>) => void;
  /**
   * The lock across processes, taken without waiting: its release, or undefined when another
   * process has it. Absent: none needed (local mode).
   */
  readonly tryLock?: (tenant: string) => Promise<Release | undefined>;
  /** Waits before running again at `nextAt` (tests); `setTimeout` otherwise. */
  readonly schedule?: (ms: number, run: () => void) => { cancel(): void };
}

/** What one run came to, as the runner reports it. */
export type ResidueRun =
  | PurgeResidueResult
  /** Another run of this tenant is under way: in this process, or in another (its lock). */
  | { readonly outcome: "busy" }
  /** An error, logged (`residue_cleanup_failed`); not tried again until the tenant is opened again. */
  | { readonly outcome: "failed" };

export class ResidueRunner {
  readonly #o: ResidueRunnerOptions;
  readonly #running = new Set<string>();
  readonly #retries = new Map<string, { cancel(): void }>();
  readonly #notDone = new Map<string, ResidueNotDone>();
  /** Tenants asked for while a run of theirs was under way here: run once more when it ends. */
  readonly #pending = new Set<string>();
  /** The back-off of each tenant whose lock another process held, as a clean-up not done's. */
  readonly #lockDelay = new Map<string, number>();
  readonly #stop = new AbortController();

  constructor(o: ResidueRunnerOptions) {
    this.#o = o;
  }

  /**
   * After an execution of due deletions in `tenant`: the clean-up, when it put any tombstone
   * (`executed` not empty). Not waited for by the execution: its outcome is no failure of it, and
   * an error is logged here (`residue_cleanup_failed`), not thrown.
   */
  async afterDue(
    tenant: string,
    due: { readonly executed: readonly unknown[] },
  ): Promise<ResidueRun | undefined> {
    if (due.executed.length === 0) return undefined;
    return this.run(tenant);
  }

  /**
   * The clean-up of `tenant` now. A run of it already under way in this process: this one is made
   * once that one ends (its plan may have been read before the tombstones this one is for).
   * Another process holding the lock: tried again after a back-off, as a clean-up not done is
   * (02-architecture §7 «物理删除按时执行»). An error (a statement, the store's opening, the lock)
   * is a fault, not "not done": logged without the database's words (`residue_cleanup_failed`,
   * with the store's code and the SQLSTATE), not tried again until the tenant is opened again.
   */
  async run(tenant: string): Promise<ResidueRun> {
    if (this.#stop.signal.aborted) return { outcome: "stopped" };
    if (this.#running.has(tenant)) {
      this.#pending.add(tenant);
      return { outcome: "busy" };
    }
    this.#running.add(tenant);
    try {
      return await this.#runOnce(tenant);
    } catch (e) {
      const { code, sqlState } = e as { code?: unknown; sqlState?: unknown };
      this.#o.warn("residue_cleanup_failed", {
        tenant,
        ...(typeof code === "string" ? { code } : {}),
        ...(typeof sqlState === "string" ? { sql_state: sqlState } : {}),
      });
      return { outcome: "failed" };
    } finally {
      this.#running.delete(tenant);
      if (this.#pending.delete(tenant) && !this.#stop.signal.aborted) {
        void this.run(tenant);
      }
    }
  }

  async #runOnce(tenant: string): Promise<ResidueRun> {
    const release = this.#o.tryLock === undefined ? undefined : await this.#o.tryLock(tenant);
    if (this.#o.tryLock !== undefined && release === undefined) {
      // Held by another process (or by a tenant whose key it shares): that one runs; this one is
      // tried again, a waiting retry kept as it is.
      if (!this.#retries.has(tenant)) {
        this.#lockDelay.set(tenant, nextResidueDelay(this.#lockDelay.get(tenant) ?? null));
        this.#again(tenant, later(this.#o.now(), this.#lockDelay.get(tenant) as number));
      }
      return { outcome: "busy" };
    }
    this.#lockDelay.delete(tenant);
    this.#retries.get(tenant)?.cancel();
    this.#retries.delete(tenant);
    try {
      const r = await this.#o.open(tenant, (store) =>
        cleanUpResidue({
          store,
          ctx: this.#o.ctxFor(tenant, this.#o.now()),
          tenant,
          warn: this.#o.warn,
          signal: this.#stop.signal,
        }),
      );
      if (r.outcome === "not_done") {
        this.#notDone.set(tenant, r);
        if (r.nextAt !== null) this.#again(tenant, r.nextAt);
      } else if (r.outcome === "done" || r.outcome === "nothing") {
        this.#notDone.delete(tenant);
      }
      return r;
    } finally {
      // A release that fails leaves the session's lock with this process: it is let go with the
      // connection. This process's own runs are kept to one by `#running` (one runner a process).
      await release?.().catch(() => {});
    }
  }

  /** The last clean-up of `tenant` not done, if the last was not (for `/health`). */
  notDone(tenant: string): ResidueNotDone | undefined {
    return this.#notDone.get(tenant);
  }

  /** Going down: the step running finishes, no retry is left waiting, no run starts. */
  stop(): void {
    this.#stop.abort();
    for (const r of this.#retries.values()) r.cancel();
    this.#retries.clear();
  }

  /** A run of `tenant` at `at`; none once going down. */
  #again(tenant: string, at: string): void {
    if (this.#stop.signal.aborted) return;
    const ms = Math.max(0, Date.parse(at) - Date.parse(this.#o.now()));
    const schedule =
      this.#o.schedule ??
      ((wait: number, run: () => void) => {
        const t = setTimeout(run, wait);
        t.unref?.();
        return { cancel: () => clearTimeout(t) };
      });
    this.#retries.set(
      tenant,
      schedule(ms, () => {
        this.#retries.delete(tenant);
        void this.run(tenant);
      }),
    );
  }
}

/** `at` and `ms` later, as an instant. */
const later = (at: string, ms: number): string => new Date(Date.parse(at) + ms).toISOString();
