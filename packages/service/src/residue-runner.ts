// When the residue clean-up runs, for a host (02-architecture §7 «Physical erasure on time»): after the
// execution of due deletions put tombstones in a tenant (`afterDue`, called once `runDue` returns
// with any executed), and again at the time a clean-up not done asks for (`nextAt`), until one is
// done. One run per tenant at a time: in this process by itself, and across processes by the lock
// the host gives (server mode: an advisory lock on the control database, taken without waiting; a
// run that cannot have it leaves this round to the process that holds it). Local mode needs no lock
// across processes: one process at a time has a home's tenant open.
//
// An error (a statement, the store's opening, the lock) is no "not done": it is logged
// (`residue_cleanup_failed`) and the run is made again after the same back-off as a clean-up not
// done, in both modes (PGlite's store, ended as a worker failure, is opened again by that run, which
// starts over from the progress, unmoved by the failed one).
//
// The outcome not done, or failed, is kept here by tenant (the store object the kernel keeps it on
// may be closed and opened again by the pool), for the local service's `/health` and through it
// `saveslot status` and `saveslot doctor`.

import {
  createOpsContext,
  nextRetryDelay,
  type OpsContext,
  type PurgeResidueResult,
  planOf,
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
 *
 * `db` must be one session: the lock and its release are two calls, which pair up only on the same
 * connection. Give it the process's own control connection, not a `ControlDb` that wraps or pools
 * connections.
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

/**
 * A run that failed (`residue_cleanup_failed`), as kept for `/health`: since which tombstone the
 * residue is not cleaned up, when it failed, and when it is tried again.
 */
export interface ResidueFailed {
  readonly why: "failed";
  readonly fromSeq: number;
  readonly at: string;
  readonly nextAt: string;
  readonly delayMs: number;
}

/** The last clean-up of a tenant, when it was not done or failed. */
export type ResidueReport = ResidueNotDone | ResidueFailed;

/** What one run came to, as the runner reports it. */
export type ResidueRun =
  | PurgeResidueResult
  /** Another run of this tenant is under way: in this process, or in another (its lock). */
  | { readonly outcome: "busy" }
  /** An error, logged (`residue_cleanup_failed`); tried again after the back-off. */
  | { readonly outcome: "failed" };

export class ResidueRunner {
  readonly #o: ResidueRunnerOptions;
  readonly #running = new Set<string>();
  readonly #retries = new Map<string, { cancel(): void }>();
  readonly #notDone = new Map<string, ResidueReport>();
  /** The first tombstone each tenant's executions put that is not yet cleaned up, as far as known. */
  readonly #from = new Map<string, number>();
  /** The back-off of each tenant whose last run failed. */
  readonly #failDelay = new Map<string, number>();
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
    due: { readonly executed: readonly { readonly id: string; readonly seq: number }[] },
  ): Promise<ResidueRun | undefined> {
    if (due.executed.length === 0) return undefined;
    this.#note(tenant, due);
    return this.run(tenant);
  }

  /**
   * After an opening of `tenant` by the host: the clean-up of the tombstones the opening's execution
   * of due deletions put, or of one not done before (tried again on opening). A run of the tenant
   * under way here: when the opening put tombstones, one more run once it ends (it may have read its
   * plan already, the tenant closed and opened again meanwhile); when it put none, nothing more
   * (that run covers what was there before).
   */
  async opened(
    tenant: string,
    due: { readonly executed: readonly { readonly id: string; readonly seq: number }[] },
  ): Promise<ResidueRun | undefined> {
    this.#note(tenant, due);
    if (this.#running.has(tenant) && due.executed.length === 0) return undefined;
    return this.run(tenant);
  }

  /** The first tombstone of `due` kept as not yet cleaned up, for `/health` should a run fail. */
  #note(
    tenant: string,
    due: { readonly executed: readonly { readonly id: string; readonly seq: number }[] },
  ): void {
    if (due.executed.length === 0) return;
    const first = Math.min(...due.executed.map((x) => x.seq));
    const was = this.#from.get(tenant);
    this.#from.set(tenant, was === undefined ? first : Math.min(was, first));
  }

  /**
   * The clean-up of `tenant` now. A run of it already under way in this process: this one is made
   * once that one ends (its plan may have been read before the tombstones this one is for).
   * Another process holding the lock: tried again after a back-off, as a clean-up not done is
   * (02-architecture §7 «Physical erasure on time»). An error (a statement, the store's opening, the lock)
   * is a fault, not "not done": logged without the database's words (`residue_cleanup_failed`,
   * with the store's code and the SQLSTATE), kept for `/health` as failed, and tried again after
   * the back-off of a clean-up not done, doubling while it keeps failing.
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
      // Frozen by a whole tenant's deletion: nothing runs for it (02-architecture §9 «Deleting a
      // whole tenant (server mode)»). Not a fault: tried again later, as when another process holds
      // it; withdrawn, it runs then, and deleted, it has nothing left to clean up.
      const code = (e as { code?: unknown } | null)?.code;
      if (code === "tenant_deleting") {
        this.#later(tenant);
        return { outcome: "busy" };
      }
      // Deleted whole since (a retry left from its freeze finds no directory row): nothing of it is
      // left to clean up, nor to try again or to report.
      if (code === "unknown_tenant") {
        this.#forget(tenant);
        return { outcome: "nothing" };
      }
      this.#lockDelay.delete(tenant);
      this.#logFailed(tenant, e);
      this.#failed(tenant, await this.#fromOf(tenant));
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
      // tried again.
      this.#later(tenant);
      return { outcome: "busy" };
    }
    this.#retries.get(tenant)?.cancel();
    this.#retries.delete(tenant);
    const before = this.#notDone.get(tenant);
    try {
      const r = await this.#o.open(tenant, (store) =>
        cleanUpResidue({
          store,
          ctx: this.#o.ctxFor(tenant, this.#o.now()),
          tenant,
          warn: this.#o.warn,
          signal: this.#stop.signal,
          ...(before !== undefined && before.why !== "failed" ? { before } : {}),
        }),
      );
      // Another tenant's tables are being rewritten here: as when another process has this one.
      if (r.outcome === "in_line") {
        this.#later(tenant);
        return { outcome: "busy" };
      }
      this.#lockDelay.delete(tenant);
      if (r.outcome === "not_done") {
        this.#failDelay.delete(tenant);
        this.#from.set(tenant, r.fromSeq);
        this.#notDone.set(tenant, r);
        if (r.nextAt !== null) this.#again(tenant, r.nextAt);
      } else if (r.outcome === "done" || r.outcome === "nothing") {
        this.#failDelay.delete(tenant);
        this.#from.delete(tenant);
        this.#notDone.delete(tenant);
      }
      return r;
    } finally {
      // A release that fails leaves the session's lock with this process until its connection
      // ends: another process gets `busy` for this tenant meanwhile. Logged, not thrown: the run's
      // outcome stands. This process's own runs are kept to one by `#running` (one runner a process).
      await release?.().catch((e: unknown) => this.#logFailed(tenant, e, "unlock"));
    }
  }

  /** Everything kept for `tenant`: its tombstones, its report, its back-offs and its retry. */
  #forget(tenant: string): void {
    this.#from.delete(tenant);
    this.#notDone.delete(tenant);
    this.#failDelay.delete(tenant);
    this.#lockDelay.delete(tenant);
    this.#retries.get(tenant)?.cancel();
    this.#retries.delete(tenant);
  }

  /** Tried again after the back-off of a run not made now, a waiting retry kept as it is. */
  #later(tenant: string): void {
    if (this.#retries.has(tenant)) return;
    this.#lockDelay.set(tenant, nextRetryDelay(this.#lockDelay.get(tenant) ?? null));
    this.#again(tenant, later(this.#o.now(), this.#lockDelay.get(tenant) as number));
  }

  /** `residue_cleanup_failed`: the store's code and the SQLSTATE only, never the database's words. */
  #logFailed(tenant: string, e: unknown, step?: "unlock"): void {
    const { code, sqlState } = (e ?? {}) as { code?: unknown; sqlState?: unknown };
    this.#o.warn("residue_cleanup_failed", {
      tenant,
      ...(step !== undefined ? { step } : {}),
      ...(typeof code === "string" ? { code } : {}),
      ...(typeof sqlState === "string" ? { sql_state: sqlState } : {}),
    });
  }

  /**
   * The first tombstone not cleaned up, for a run of `tenant` that failed: as known here (a clean-up
   * not done, an execution's tombstones), else as the store's plan reads it (a run on opening, with
   * nothing executed then, whose clean-up failed). Undefined when none is known and the plan cannot
   * be read either (the store does not open) or names none.
   */
  async #fromOf(tenant: string): Promise<number | undefined> {
    const known = this.#notDone.get(tenant)?.fromSeq ?? this.#from.get(tenant);
    if (known !== undefined || this.#stop.signal.aborted) return known;
    try {
      return (await this.#o.open(tenant, (store) => store.read((tx) => planOf(tx))))?.fromSeq;
    } catch {
      return undefined;
    }
  }

  /**
   * A run of `tenant` failed: kept as failed from `fromSeq`, the first tombstone not cleaned up
   * (none known: nothing kept, as none can be named), and tried again after the back-off.
   */
  #failed(tenant: string, fromSeq: number | undefined): void {
    const delayMs = nextRetryDelay(this.#failDelay.get(tenant) ?? null);
    this.#failDelay.set(tenant, delayMs);
    const at = this.#o.now();
    const nextAt = later(at, delayMs);
    if (fromSeq === undefined) this.#notDone.delete(tenant);
    else this.#notDone.set(tenant, { why: "failed", fromSeq, at, nextAt, delayMs });
    this.#retries.get(tenant)?.cancel();
    this.#again(tenant, nextAt);
  }

  /** The last clean-up of `tenant` not done or failed, if the last was so (for `/health`). */
  notDone(tenant: string): ResidueReport | undefined {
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

/**
 * The context of the clean-up as the internal operation `purgeResidue` of `tenant` at `now`, run by
 * the system (02-architecture §4): what both hosts give the runner as `ctxFor`.
 */
export function residueContext(tenant: string, now: string): OpsContext {
  return createOpsContext({
    tenant,
    actor: "system",
    trigger: "purgeResidue",
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 0,
    idempotency_key_window: 0,
    now,
    confirmation: null,
  });
}

/** `at` and `ms` later, as an instant. */
const later = (at: string, ms: number): string => new Date(Date.parse(at) + ms).toISOString();
