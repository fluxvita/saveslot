// The tenant storage port (docs/zh-CN/spec/02-architecture.md §8 «Tenant storage»).
// The kernel depends only on these interfaces; backends (PGlite, PostgreSQL) implement them.
import type { AppendListener } from "./appended.ts";

/** Where a tenant's storage lives. Given by the host; the kernel never hard-codes a path. */
export type TenantRef =
  /** Local mode: the data directory configured for saveslot; embedded: the path the host gives. */
  | { readonly kind: "pglite"; readonly dir: string }
  /** Server mode: derived from control plane routing. */
  | { readonly kind: "postgres"; readonly database: string; readonly cell: string };

/** A value bound to a SQL parameter. */
export type SqlValue = string | number | bigint | boolean | null | Uint8Array;

export interface QueryResult<R> {
  readonly rows: readonly R[];
  /** Rows changed by an INSERT, UPDATE or DELETE; undefined for other statements. */
  readonly affectedRows?: number;
}

/**
 * A read-only transaction. On PGlite it shares the single queue with writes.
 *
 * A statement the database refuses throws an error carrying the SQLSTATE as a string property
 * `sqlState` (every backend gives it): the kernel tells a data error (class 22) from others by it
 * alone (`sqlStateOf`).
 */
export interface ReadTx {
  query<R = Record<string, unknown>>(
    sql: string,
    params?: readonly SqlValue[],
  ): Promise<QueryResult<R>>;
}

/** A write transaction. Opened only by `ops`; lower modules receive it and never open their own. */
export interface Tx extends ReadTx {
  /** Runs one or more statements without parameters (DDL, multi-statement scripts). */
  exec(sql: string): Promise<void>;
  /**
   * Runs `statements` without parameters, one after another, waiting for locks at most `ms` in
   * all: each statement's wait is bounded by what is left, none is begun once nothing is, and past
   * it the statement fails with SQLSTATE 55P03, the transaction left to roll back. The setting the
   * transaction had is what it has after. A store where no other process holds the locks (PGlite)
   * has none: its caller runs the statements with `exec` (02-architecture §7 «Dropping a table waits a bounded time»).
   */
  execBounded?(statements: readonly string[], ms: number): Promise<void>;
  /**
   * Lets the role restricted SQL runs as (./sql-reader.ts) read `tables`, by their physical names,
   * made in this transaction. Absent, or with no such role: nothing to do.
   */
  letReaderRead?(tables: readonly string[]): Promise<void>;
}

/** Reference to a physical snapshot. Used only to speed things up; treated as a backup. Not in v1. */
export interface SnapshotRef {
  readonly id: string;
}

/**
 * What held a wait of the residue clean-up (PostgreSQL), as the server shows it, for the operator to
 * find: a session or a process (`pid`), a prepared transaction (`name` its GID), a replication slot
 * (`name` its name, `pid` the process using it, if any). `database` absent: of no database.
 * `since` (ISO 8601, UTC): when its transaction began, or it was prepared, where the role may read
 * it.
 */
export interface PurgeHolder {
  readonly kind: "session" | "prepared" | "slot";
  readonly database?: string;
  readonly pid?: number;
  readonly name?: string;
  readonly since?: string;
}

/** What an in-place residue clean-up came to (`TenantStore.purgeResidue`). */
export type PurgeOutcome =
  | { readonly ok: true }
  | {
      readonly ok: false;
      /**
       * Something that could still see the deleted rows held on through a wait (PostgreSQL): a
       * session's snapshot or transaction, a prepared transaction, a replication slot, of this
       * database or of another. `holders`: those still holding it when the wait ran out, the
       * oldest first, at most ten of each kind.
       */
      readonly why: "snapshot_timeout";
      readonly holders: readonly PurgeHolder[];
    }
  | {
      readonly ok: false;
      /**
       * A view the wait reads could not be read (PostgreSQL): never taken as done without it. Which
       * view, and the SQLSTATE it was refused with.
       */
      readonly why: "horizon_unreadable";
      readonly view: "pg_stat_activity" | "pg_prepared_xacts" | "pg_replication_slots";
      readonly sqlState?: string;
    }
  | {
      readonly ok: false;
      /** `signal` aborted: the step running finished, none after it ran (02 §7 «Physical erasure on time»). */
      readonly why: "stopped";
    }
  | {
      readonly ok: false;
      /**
       * A statement did not get its locks within its bound (PostgreSQL, SQLSTATE 55P03): another
       * session held a lock it waits for, such as a read's on a table `VACUUM FULL` rewrites. Which
       * step it was, as `PurgePermissionError` names one.
       */
      readonly why: "lock_timeout";
      readonly step: string;
    }
  | {
      readonly ok: false;
      /**
       * No room for a statement's writes (PostgreSQL, SQLSTATE 53100), at this step; or, with no
       * SQLSTATE or another, the connection gone while tables were rewritten: the server may have
       * stopped for want of room, which it had no way to say. Either way nothing is rewritten on
       * this server for a day.
       */
      readonly why: "disk_full" | "rewrite_cut_off";
      readonly step: string;
      readonly sqlState?: string;
    }
  | {
      readonly ok: false;
      /**
       * Nothing is rewritten on the tenant's server for another `waitMs`: a rewrite of some
       * tenant's tables there ended with the disk full or its connection gone.
       */
      readonly why: "server_paused";
      readonly waitMs: number;
    }
  | {
      readonly ok: false;
      /**
       * Only the steps on the tenant's own database were asked for, and rewriting its tables (with
       * their indexes and TOAST: `bytes`) would pass the bound (`limitBytes`) on what is rewritten on
       * one server before a checkpoint passes: by themselves (`rewrite_too_large`); with what was
       * rewritten there since the last one (`checkpoint_awaited`); or with all rewritten there in
       * this process, as whether one passed cannot be read (`checkpoint_unreadable`).
       */
      readonly why: "rewrite_too_large" | "checkpoint_awaited" | "checkpoint_unreadable";
      readonly bytes: number;
      readonly limitBytes: number;
    }
  | {
      readonly ok: false;
      /**
       * Another tenant's tables are being rewritten in this process and its turn did not come
       * within a minute: nothing was rewritten.
       */
      readonly why: "in_line";
    };

/** Options of `TenantStore.purgeResidue`. */
export interface PurgeOptions {
  /**
   * Aborted (the host going down): the statement running finishes, no other runs, and the outcome
   * is `stopped`; the caller does not move the progress.
   */
  readonly signal?: AbortSignal;
  /**
   * What the instance's steps lack (`residueLacks`): given and not empty, only the steps on the
   * tenant's own database are done, and the clean-up ends in a `PurgePermissionError` naming these.
   */
  readonly lacking?: readonly ResidueGrant[];
  /**
   * Called once the steps on the tenant's own database are done, before any of the instance's: the
   * caller keeps how far they got. What it throws ends the clean-up.
   */
  readonly onDatabaseDone?: () => Promise<void>;
}

/** A step of the residue clean-up refused for want of a grant (PostgreSQL): `purge_permission`. */
export class PurgePermissionError extends Error {
  readonly code = "purge_permission";
  /** The statement refused, as the step names it; `grants` when refused before any step. */
  readonly step: string;
  /**
   * What is missing: every grant (or `wal_recycle`) the clean-up lacks, as known before the step; at
   * a step, the one that step needs. Empty only where the backend cannot tell.
   */
  readonly missing: readonly ResidueGrant[];
  constructor(
    message: string,
    step: string,
    options?: { cause?: unknown; missing?: readonly ResidueGrant[] },
  ) {
    super(message, options);
    this.name = "PurgePermissionError";
    this.step = step;
    this.missing = options?.missing ?? [];
  }
}

/**
 * A clean-up asked while one runs on the same store: refused, nothing done
 * (`purge_running`). The kernel keeps one run per store object; this is the backend's own guard.
 */
export class PurgeRunningError extends Error {
  readonly code = "purge_running";
  constructor() {
    super("purgeResidue: a clean-up is running on this store already");
    this.name = "PurgeRunningError";
  }
}

/**
 * What the residue clean-up can lack on PostgreSQL (02-architecture §7 «Privileges residue cleanup
 * needs on PostgreSQL»). `pg_maintain`: the role may not do the steps on the tenant's own database,
 * which it may as the database's owner or with that grant; then nothing is done. The others are the
 * instance's steps: two grants, and the instance running with `wal_recycle = off`.
 */
export type ResidueGrant = "pg_maintain" | "pg_checkpoint" | "pg_switch_wal" | "wal_recycle";

/**
 * Whether this store can clean up residue in place, as checked at open (02-architecture §7
 * «A check at startup»): `in_place`, or not, with what is missing. Without `pg_maintain` among it, the
 * steps on the tenant's own database are done all the same.
 */
export type ResidueMode =
  | "in_place"
  | { readonly inPlace: false; readonly missing: readonly ResidueGrant[] };

export interface StorageBackend {
  /**
   * Opens a tenant's storage: checks the storage format version (a higher version than the kernel
   * supports is refused; a lower one upgraded). PGlite also takes the single-writer lock and
   * increments the ownership epoch; PostgreSQL takes no ownership (02-architecture §7).
   * `upgrade: false`: a storage of an older format is refused (`format_too_old`) and left as it is.
   * `lockWaitMs`: how long the opening waits for a lock another connection holds, the tenant's
   * above all, before it fails; without it, as long as the lock is held. PGlite has no other
   * connection to wait for.
   */
  open(
    tenant: TenantRef,
    opts: {
      readonly create?: boolean;
      readonly lockWaitMs?: number;
      readonly upgrade?: boolean;
    },
  ): Promise<TenantStore>;
}

export interface TenantStore {
  /**
   * Calls `fn` with the head events of each write transaction that committed, or whose COMMIT's
   * outcome is not known, once it has (store/appended.ts; 05-surfaces section 14); a transaction
   * appending nothing calls it with nothing. Returns what removes it. Absent: no one is told.
   */
  listen?(fn: AppendListener): () => void;
  /**
   * Serial write transaction. At its start PGlite checks the ownership epoch; PostgreSQL takes the
   * tenant's lock and checks the storage format and the seal (02-architecture §7). Before it, in
   * the same turn of the store's queue, the store writes the reads it keeps in a transaction of
   * their own (the kernel's `writeBufferedReads`). Given the kernel's flush request instead
   * (`isReadsFlush(fn)`, from `flushReads`, or from `keepReads` at the read buffer's bound), the
   * store does not call `fn`: it writes those reads alone, every transaction that takes within this
   * one turn, and answers the number written.
   *
   * A wrapper must pass `fn` to the store's `write` unchanged. One that replaces it loses the mark
   * (`isReadsFlush` no longer matches): the store writes its reads first as before any write, in
   * the same turn, refused records dropped as usual; then it runs the request as an ordinary write
   * transaction, which finds the buffer empty and writes nothing. The reads are written all the
   * same, with one more commit, and the flush answers 0 written. Only a store that writes nothing
   * first has the request's own transaction write them: all in that one transaction, none dropped,
   * put back if it does not commit.
   *
   * The kernel keeps a store's reads by the store's own identity (`STORE_IDENTITY`, the kernel's
   * `storeIdentity`). A wrapper given to the kernel in a store's place must be a Proxy of it, which
   * reads the identity through, or must carry the store's `STORE_IDENTITY`: otherwise the reads
   * kept through the wrapper are not the ones the store's write writes first.
   */
  write<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  /**
   * A write transaction for the read records only (`read_log`, `read_log_rows`, `last_read`), and
   * for nothing else: it takes no tenant lock and checks no seal, so it neither waits for the
   * tenant's writes nor makes them wait, but for the deletion of a whole slot the reads name; it checks the storage format as a read does
   * (02-architecture §7 «Durability of read_log»). Every other write goes through `write`. Present: a read's record is written before the read answers
   * (the server mode, PostgreSQL); absent: it is kept in the read buffer (the local mode, PGlite).
   */
  recordReads?<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  /**
   * Step ④ of an import, the server mode's (PostgreSQL; 02-architecture §8 «Format versions, export, import and restore»):
   * one write transaction that takes the tenant's lock, checks the log holds the genesis event
   * only, and records the seal in `meta`. From its commit every write of the tenant is refused, in
   * any process, until the swap replaces the storage or `unseal` lifts it. `not_empty` when the log
   * holds more: nothing written. The seal records `importId`, in place of one already there: a
   * seal is lifted only by the import ID it records (`unseal`). Absent (PGlite): the local mode has
   * one process, and ④ checks the log with a read.
   */
  seal?(importId: string): Promise<"sealed" | "not_empty">;
  /**
   * Lifts the seal if it records `importId` (an import rolled back before its swap, or a seal no
   * import accounts for, by the ID read from it); nothing otherwise, nor when there is none. A seal
   * another import wrote since is left: lifting one is never a lift of another's. Absent with `seal`.
   */
  unseal?(importId: string): Promise<void>;
  /** Read transaction; on PGlite it goes through the same queue as writes. */
  read<T>(fn: (tx: ReadTx) => Promise<T>): Promise<T>;
  /**
   * Removes plaintext residue after a physical deletion, in place (02-architecture §7
   * «How residue is cleaned up»): rewrites `tables`, then the statistics, then the write-ahead log, each step
   * one statement from a list fixed in the backend. `tables` are this tenant's physical tables the
   * deletion touched; a name that is not one is refused. Not done (`ok: false`) is no failure:
   * something that could still see the deleted rows held on past a wait, or what the wait reads
   * could not be read (PostgreSQL); the caller tries again later. A statement that fails throws;
   * one refused, or skipped, for want of a grant (PostgreSQL) throws a `PurgePermissionError`:
   * before any step where the role may not do the steps on the tenant's own database, else once
   * those are done (`onDatabaseDone`). One asked while another runs on the same store
   * throws a `PurgeRunningError`. With `signal` aborted, the step running finishes and no other runs
   * (`stopped`).
   */
  purgeResidue(tables: readonly string[], opts?: PurgeOptions): Promise<PurgeOutcome>;
  /**
   * Whether the residue clean-up can be done in place on this store, as checked at open; absent:
   * always (PGlite). A store that wraps another must forward it: one that leaves it out reads as in
   * place, and what is missing shows only once a clean-up is refused.
   */
  readonly residueMode?: ResidueMode;
  /**
   * What a clean-up run now lacks (02-architecture §7 «How residue is cleaned up»): what was missing
   * at open, `wal_recycle` as it is now, and, where it decides, `pg_switch_wal()` asked where it was
   * not known. Absent: nothing (PGlite). A store that wraps another must forward it.
   */
  residueLacks?(): Promise<readonly ResidueGrant[]>;
  /** Physical snapshot, only to speed things up; treated as a backup. Not in v1. */
  snapshot(): Promise<SnapshotRef>;
  readonly formatVersion: number;
  /**
   * Whether a statement's `statement_timeout` is enforced (PostgreSQL). On PGlite it is not: a
   * timeout can only end the whole DB Worker (02-architecture §7), so the kernel sets none there.
   */
  readonly enforcesStatementTimeout?: boolean;
  /**
   * Whether the store can still be used. `false` is final: this store object does not come back
   * (its connection is gone, or another opener took its storage over); it is only to be closed and
   * the storage opened again (02-architecture §7 «Connection»). Absent means usable.
   */
  readonly usable?: boolean;
  /**
   * Ends the store's connection at once, without waiting for the transactions in progress or in
   * line: they fail certainly not committed (`connection_lost`, a `COMMIT` already sent
   * `commit_unknown`), and the store is no longer usable. A server whose control database's
   * connection broke cuts its tenants so (02-architecture §7 «Break of the control database»). Absent where there is
   * no such server (PGlite).
   */
  sever?(): void;
  close(): Promise<void>;
}

/** The SQLSTATE of an error a statement threw, by the ports' convention (`sqlState`). */
export function sqlStateOf(e: unknown): string | undefined {
  if (e === null || typeof e !== "object") return undefined;
  const s = (e as { sqlState?: unknown }).sqlState;
  return typeof s === "string" ? s : undefined;
}
