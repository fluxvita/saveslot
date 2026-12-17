// Messages between the main thread (PgliteTenantStore) and the DB Worker (db-worker.ts).
//
// The worker owns the PGlite instance; the main thread never touches it. A transaction callback
// runs on the main thread; it talks to a transaction session in the worker:
//
//   begin(mode, epoch) → query / exec … → commit | rollback
//
// Each message is one request with an id; the worker answers every request in arrival order and
// handles one request at a time, so the statements of a transaction run in the order they were
// issued. Only one session is open at a time (the main thread queues transactions; the worker
// refuses a second `begin`).

import type { SqlValue, UpgradeMismatch, UpgradeStepSpec } from "@fluxvita/saveslot-kernel";

/** How PGlite is configured to reach stable storage. See durability.ts. */
export type Durability = "host-fsync" | "pglite-default";

export interface OpenParams {
  /** The PGlite data directory (PGDATA). */
  readonly pgdata: string;
  readonly durability: Durability;
  /** Statements applied to the connection after start (fixed session settings). */
  readonly sessionSettings: readonly string[];
  /** Highest storage format version this kernel supports. */
  readonly supportedFormat: number;
  /** The oldest format upgraded to `supportedFormat`; older ones are refused (format_too_old). */
  readonly oldestFormat: number;
  /**
   * The steps of the upgrade: the kernel's (`UPGRADE_STEPS`, functions the worker takes from the
   * kernel itself: a function does not cross to it), or a test's, as data (`UpgradeStepSpec`).
   */
  readonly upgradeSteps: "kernel" | readonly UpgradeStepSpec[];
  readonly metaKeys: {
    readonly storageFormat: string;
    readonly ownershipEpoch: string;
    readonly sessionSettings: string;
  };
  /** PGlite contrib extensions to load, by module name (diagnostics and experiments only). */
  readonly contrib: readonly string[];
  /** WAL since the last checkpoint, in bytes, past which a `checkpoint` request runs one. */
  readonly checkpointAfterBytes: number;
  /**
   * When an `analyze` request (and the one at open) runs ANALYZE: when the statistics are stale
   * (db-worker.ts `stale`), or every time (tests looking for an order a query does not fix).
   */
  readonly analyze: AnalyzeMode;
  /**
   * Compare the database directory's files with the relations' at this open (`OpenResult`
   * `stray`). Asked at a store's first open in a `PgliteBackend.open`, not when it is opened again
   * around its upgrade.
   */
  readonly findStray?: boolean;
}

/**
 * Files in the database directory that belong to no relation of the database (02-architecture §8
 * «A full disk», «Files left by a crash or a full disk in local mode»): a step, a migration rebuilding a table or the residue
 * clean-up rewriting one that crashed, or a disk that filled while writing the WAL, can leave a new
 * table's files that crash recovery does not remove. Their number and their total size.
 */
export interface StrayFiles {
  readonly count: number;
  readonly bytes: number;
}

/** See OpenParams `analyze`. */
export type AnalyzeMode = "stale" | "always";

/** What an `analyze` request did: nothing (the statistics are current), or ANALYZE, how long. */
export type AnalyzeReply = { readonly ran: false } | { readonly ran: true; readonly ms: number };

export interface CreateParams {
  readonly pgdata: string;
  readonly durability: Durability;
  readonly sessionSettings: readonly string[];
  /** The whole DDL script of the storage format, then the initial `meta` rows. */
  readonly ddl: string;
  readonly metaRows: readonly (readonly [string, string])[];
}

/**
 * One step of the in-place residue clean-up (02-architecture §7 «How residue is cleaned up»). The statement of
 * each is fixed in the DB Worker; a table is named, never SQL.
 */
export type MaintainStep =
  | { readonly op: "rewrite"; readonly table: string }
  | { readonly op: "clear_statistics"; readonly table: string }
  | { readonly op: "analyze" }
  | { readonly op: "rewrite_statistics" }
  | { readonly op: "checkpoint" }
  | { readonly op: "switch_wal" };

export type Request =
  | { readonly kind: "create"; readonly params: CreateParams }
  | { readonly kind: "open"; readonly params: OpenParams }
  | { readonly kind: "begin"; readonly mode: "read" | "write"; readonly epoch: number }
  | { readonly kind: "query"; readonly sql: string; readonly params: readonly SqlValue[] }
  | { readonly kind: "exec"; readonly sql: string }
  | { readonly kind: "commit" }
  | { readonly kind: "rollback" }
  | { readonly kind: "checkpoint" }
  | { readonly kind: "maintain"; readonly step: MaintainStep }
  | { readonly kind: "analyze" }
  | { readonly kind: "upgrade" }
  | { readonly kind: "stats" }
  | { readonly kind: "close" };

export interface OpenResult {
  readonly formatVersion: number;
  readonly epoch: number;
  /**
   * The ANALYZE at open: what it did, or the error it gave (`{ failed: code }`). It does not fail
   * the open: statistics are not data, and the next check finds them stale again.
   */
  readonly analyzed: AnalyzeReply | { readonly failed: string };
  /**
   * The store is of an older format, to be upgraded (an `upgrade` request) before it is used: from
   * and to which format. No ANALYZE at open then: the one after the upgrade takes its place.
   */
  readonly upgrade?: { readonly from: number; readonly to: number };
  /**
   * With `findStray`: the files of the database directory that belong to no relation, or the code
   * of the error (`ENOENT`, a SQLSTATE, …) that stopped the comparison.
   */
  readonly stray?: StrayFiles | { readonly failed: string };
}

/**
 * What an `upgrade` did (its next step): the format the store is now of, and, after the last step,
 * the ANALYZE that follows it.
 */
export interface UpgradeReply {
  readonly formatVersion: number;
  readonly analyzed?: AnalyzeReply | { readonly failed: string };
}

export interface HostSyncStats {
  /** fsync requests PostgreSQL made that were passed to the host (`fs.fsyncSync`). */
  readonly total: number;
  /** Of these, on files under pg_wal. */
  readonly wal: number;
  /** fsync requests not passed on: the file unchanged since its last host fsync (durability.ts). */
  readonly skipped: number;
}

export interface QueryReply {
  readonly rows: readonly Record<string, unknown>[];
  readonly affectedRows?: number;
}

export type ErrorCode =
  | "store_locked"
  | "platform_unsupported"
  | "store_not_found"
  | "not_a_store"
  | "format_too_new"
  | "format_too_old"
  | "upgrade_failed"
  | "session_settings_mismatch"
  | "bad_encoding"
  | "durability_not_applied"
  | "ownership_lost"
  | "transaction_failed"
  | "query_failed"
  | "store_closed"
  | "worker_failed";

export interface WireError {
  readonly message: string;
  readonly code?: ErrorCode;
  /** PostgreSQL SQLSTATE, when the error came from the database. */
  readonly sqlState?: string;
  /** With `upgrade_failed`: what the step's proof found different (no SQLSTATE then). */
  readonly mismatch?: UpgradeMismatch;
}

export type Reply =
  | { readonly id: number; readonly ok: true; readonly value: unknown }
  | { readonly id: number; readonly ok: false; readonly error: WireError };

export interface Envelope {
  readonly id: number;
  readonly request: Request;
}
