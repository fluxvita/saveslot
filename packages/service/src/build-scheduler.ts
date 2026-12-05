// The server mode's scheduler of builds (02-architecture §7 «推进迁移»; 08-schema-migration «分批构建»,
// the decision record `rebuild-a-table-online-in-batches.md` §1, §4): each turn it scans the tenant
// directory's migrations building, tries the lock of each (tenant, migration) it does not go on with
// yet without waiting, and goes on with each it got, one step at a time, the tenant lent by the pool
// for each step. A step still to be followed by another gets it at once, after the reads and writes
// queued meanwhile; one waiting on another process's mark is tried again next turn. The lock is let
// go when the build ends, when the log has no such build, when it was made by a newer process (not
// tried again by this one, its tenant closed when opened for it; one open already is looked at
// before the lock is tried, and the lock not taken), when the tenant is closed, and when the scheduler stops; a break of the
// control database's connection loses them all. The lock only keeps a second process from usually
// going on with the same build; every step reads the build again under the tenant's write lock.

import { createHash } from "node:crypto";
import {
  advanceMigration,
  builtByNewer,
  type MarkOwner,
  type MigrationStepResult,
  reconcileBuilding,
  type TenantStore,
  withdrawCutMarks,
} from "@fluxvita/saveslot-kernel";
import type { BuildingDirectory, TenantId } from "./control-plane.ts";
import type { ControlDb } from "./server-control-plane.ts";

/** The session-level lock of each (tenant, migration) a process goes on with, taken without waiting. */
export interface BuildLocks {
  /** Whether it was had; never waits. */
  take(tenant: TenantId, migration: string): Promise<boolean>;
  release(tenant: TenantId, migration: string): Promise<void>;
}

/**
 * The lock's key: the first 8 bytes of SHA-256 of the tenant's and the migration's IDs, as two
 * signed 32-bit integers. The other advisory locks take one 64-bit integer, a key space of its own
 * in PostgreSQL: they cannot meet. Two builds' keys meeting only has one wait for a later turn.
 */
export function buildLockKey(tenant: TenantId, migration: string): [number, number] {
  const d = createHash("sha256").update(`${tenant} ${migration}`).digest();
  return [d.readInt32BE(0), d.readInt32BE(4)];
}

/**
 * The locks on a control database's session (the process's own connection, 02-architecture §7
 * «连接»: no connection of their own). Each a statement of its own on it, so no transaction of
 * the control plane ever waits for one.
 */
export function controlBuildLocks(db: ControlDb): BuildLocks {
  return {
    async take(tenant, migration) {
      const r = await db.write((tx) =>
        tx.query<{ got: boolean }>(
          "SELECT pg_try_advisory_lock($1::int, $2::int) AS got",
          buildLockKey(tenant, migration),
        ),
      );
      return r.rows[0]?.got === true;
    },
    async release(tenant, migration) {
      await db.write((tx) =>
        tx.query("SELECT pg_advisory_unlock($1::int, $2::int)", buildLockKey(tenant, migration)),
      );
    },
  };
}

export interface BuildSchedulerOptions {
  readonly directory: Pick<
    BuildingDirectory,
    "tenantsBuilding" | "removeBuildingMigration" | "setBuildingMigrations"
  >;
  readonly locks: BuildLocks;
  /** A tenant lent for a step: opened when it is not, waiting in line when no place is free. */
  readonly use: <T>(
    tenant: TenantId,
    fn: (t: { readonly store: TenantStore }) => Promise<T>,
  ) => Promise<T>;
  /** Whether the tenant is open now: one open has its build state looked at before the lock is tried. */
  readonly isOpen?: (tenant: TenantId) => boolean;
  /** Closes the tenant when nothing uses it: one opened for a build this process cannot go on with. */
  readonly closeUnused?: (tenant: TenantId) => Promise<void>;
  readonly now: () => string;
  /** Who begins a step's mark: this process and its control connection's number (08 «重试的上限计的是没有进展的次数»). */
  readonly owner: () => MarkOwner;
  /** Between two turns, in milliseconds; well under the pool's idle time, so a build's tenant is not idle-closed. */
  readonly scanMs: number;
  /** A step's result for the log: `deferred` and `failed`. */
  readonly onResult?: (tenant: TenantId, r: MigrationStepResult) => void;
  /** What went wrong outside a step's result: its code, no message. */
  readonly onError?: (
    what: "scan" | "step" | "lock" | "record" | "withdraw",
    error: unknown,
    at?: { readonly tenant: TenantId; readonly migration: string },
  ) => void;
}

interface Held {
  readonly tenant: TenantId;
  readonly migration: string;
  /** False once let go: the build's loop ends after the step under way. */
  live: boolean;
}

export class BuildScheduler {
  readonly #o: BuildSchedulerOptions;
  readonly #held = new Map<string, Held>();
  /** The builds a newer process made: not tried again while this process runs. */
  readonly #newer = new Set<string>();
  /**
   * The builds this process went on with when the control database's connection broke, with who
   * began their marks then: those marks are withdrawn once it is back (`reconnected`).
   */
  readonly #cut = new Map<
    string,
    { readonly tenant: TenantId; readonly migration: string; readonly owner: MarkOwner }
  >();
  readonly #running = new Set<Promise<void>>();
  #timer: NodeJS.Timeout | undefined;
  #scanning: Promise<void> | undefined;
  #stopped = false;

  constructor(o: BuildSchedulerOptions) {
    this.#o = o;
  }

  /** Starts the turns: one now, then one every `scanMs`. */
  start(): void {
    if (this.#stopped || this.#timer !== undefined) return;
    this.#timer = setInterval(() => void this.scan(), this.#o.scanMs);
    this.#timer.unref?.();
    void this.scan();
  }

  /** The builds this process goes on with now, as `tenant migration`. */
  get held(): string[] {
    return [...this.#held.keys()].sort();
  }

  /** One turn: the directory scanned, the locks tried, a loop started for each had. */
  scan(): Promise<void> {
    if (this.#stopped) return Promise.resolve();
    this.#scanning ??= this.#scan().finally(() => {
      this.#scanning = undefined;
    });
    return this.#scanning;
  }

  async #scan(): Promise<void> {
    let found: Awaited<ReturnType<BuildingDirectory["tenantsBuilding"]>>;
    try {
      found = await this.#o.directory.tenantsBuilding();
    } catch (e) {
      this.#o.onError?.("scan", e);
      return;
    }
    for (const { tenant, migrations } of found)
      for (const migration of migrations) {
        const key = `${tenant} ${migration}`;
        if (this.#stopped) return;
        if (this.#held.has(key) || this.#newer.has(key)) continue;
        // Open already: a build made by a newer process is seen without taking its lock
        // (02-architecture §7 «推进不了的进程不持这把锁»).
        if (this.#o.isOpen?.(tenant) === true) {
          try {
            if (await this.#o.use(tenant, (t) => builtByNewer(t.store, migration))) {
              this.#newer.add(key);
              continue;
            }
          } catch (e) {
            this.#o.onError?.("step", e, { tenant, migration });
            continue;
          }
        }
        let got: boolean;
        try {
          got = await this.#o.locks.take(tenant, migration);
        } catch (e) {
          this.#o.onError?.("lock", e, { tenant, migration });
          continue;
        }
        if (!got) continue;
        if (this.#stopped) {
          await this.#release({ tenant, migration, live: false });
          return;
        }
        const h: Held = { tenant, migration, live: true };
        this.#held.set(key, h);
        const run = this.#go(key, h).finally(() => this.#running.delete(run));
        this.#running.add(run);
      }
  }

  /** Goes on with a build whose lock this process has, step after step, until it lets go of it. */
  async #go(key: string, h: Held): Promise<void> {
    const { tenant, migration } = h;
    // Opened for this build: closed again when it turns out to be a newer process's.
    const opened = this.#o.isOpen?.(tenant) === false;
    let newer = false;
    while (h.live && !this.#stopped) {
      let r: MigrationStepResult;
      try {
        r = await this.#o.use(tenant, (t) =>
          advanceMigration(t.store, migration, { now: this.#o.now(), owner: this.#o.owner() }),
        );
      } catch (e) {
        // The tenant not lent (no place, its connection gone) or a step that failed for a fault of
        // this program: let go, tried again next turn.
        this.#o.onError?.("step", e, { tenant, migration });
        break;
      }
      if (r.outcome === "building") {
        if (r.waiting === true) break;
        // The next step at once, behind what came to the tenant's writer line meanwhile.
        await new Promise<void>((done) => setImmediate(done));
        continue;
      }
      if (r.outcome === "deferred") {
        if (r.newer === true) {
          this.#newer.add(key);
          newer = true;
        } else this.#o.onResult?.(tenant, r);
        break;
      }
      if (r.outcome === "failed") this.#o.onResult?.(tenant, r);
      try {
        if (r.outcome === "none")
          // Recorded and not building: the directory set by the log, read under the write lock.
          await this.#o.use(tenant, (t) =>
            reconcileBuilding(t.store, (m) => this.#o.directory.setBuildingMigrations(tenant, m)),
          );
        else await this.#o.directory.removeBuildingMigration(tenant, migration);
      } catch (e) {
        this.#o.onError?.("record", e, { tenant, migration });
      }
      break;
    }
    if (this.#held.get(key) === h) this.#held.delete(key);
    if (h.live) await this.#release(h);
    if (newer && opened) await this.#o.closeUnused?.(tenant);
  }

  async #release(h: Held): Promise<void> {
    h.live = false;
    try {
      await this.#o.locks.release(h.tenant, h.migration);
    } catch (e) {
      this.#o.onError?.("lock", e, { tenant: h.tenant, migration: h.migration });
    }
  }

  /** The tenant was closed: its builds let go after the step under way, tried again next turn. */
  tenantClosed(tenant: TenantId): void {
    for (const [key, h] of this.#held)
      if (h.tenant === tenant) {
        this.#held.delete(key);
        void this.#release(h);
      }
  }

  /**
   * The control database's connection broke: its session's locks went with it. The builds are let
   * go without releasing anything, and tried again by the turns once it is back.
   */
  connectionLost(): void {
    const owner = this.#o.owner();
    for (const [key, h] of this.#held) {
      h.live = false;
      this.#cut.set(key, { tenant: h.tenant, migration: h.migration, owner });
    }
    this.#held.clear();
  }

  /**
   * The control database's connection is back (02-architecture §7 «推进中的构建»): the marks this
   * process began on the builds it went on with when it broke are withdrawn, each under its
   * tenant's write lock, whoever holds the build's lock by now. The step they began was cut and is
   * not counted. One that cannot be withdrawn now (the tenant not lent) is tried again at the next
   * reconnection, or counted by the next step, as a crash's.
   */
  async reconnected(): Promise<void> {
    const cut = [...this.#cut];
    this.#cut.clear();
    await Promise.all(
      cut.map(async ([key, c]) => {
        try {
          await this.#o.use(c.tenant, (t) => withdrawCutMarks(t.store, c.migration, c.owner));
        } catch (e) {
          if (!this.#cut.has(key)) this.#cut.set(key, c);
          this.#o.onError?.("withdraw", e, { tenant: c.tenant, migration: c.migration });
        }
      }),
    );
  }

  /** No more turns; the steps under way end (a step is not cut), and the locks are let go. */
  async stop(): Promise<void> {
    this.#stopped = true;
    if (this.#timer !== undefined) clearInterval(this.#timer);
    this.#timer = undefined;
    await this.#scanning;
    await Promise.all([...this.#running]);
  }
}
