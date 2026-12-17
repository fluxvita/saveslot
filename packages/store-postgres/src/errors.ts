import type { UpgradeMismatch } from "@fluxvita/saveslot-kernel";

/**
 * What went wrong, as a stable code. A code PGlite's backend has too means the same thing here.
 *
 * - `unknown_cell`, `bad_database_name`: the tenant reference cannot be opened by this backend.
 * - `connection_failed`: the database could not be reached, or refused the connection.
 * - `database_not_created`: there was no database, `create` was asked, and it could not be made:
 *   the cell's maintenance database could not be connected to, or CREATE DATABASE was refused.
 * - `store_not_found`: no database of that name, or an empty one, and `create` was not asked.
 * - `not_a_store`: the database holds something, and it is not a saveslot storage.
 * - `tenant_storage`: the database is a saveslot storage, opened as the control database.
 * - `unsupported_server_version`, `bad_encoding`, `bad_collation`, `session_settings_mismatch`:
 *   the database is not one replay would be the same on (02-architecture §8).
 * - `format_too_old`, `format_too_new`: the storage format is older than any released version
 *   wrote, or newer than the kernel's.
 * - `upgrade_failed`: a step of the upgrade to the kernel's format failed; the store is of the
 *   format of its last step done (02-architecture §8).
 * - `tenant_sealed`: the tenant is sealed by an import in progress: a write is refused, nothing
 *   done (02-architecture §8).
 * - `query_failed`: the database refused a statement; `sqlState` says why.
 * - `transaction_failed`: a statement of the transaction had failed, so it was rolled back.
 * - `connection_lost`: the connection ended with the transaction certainly not committed: before
 *   COMMIT was sent.
 * - `commit_unknown`: the connection ended after COMMIT was sent and before its answer, or the
 *   server answered it by ending the session: the transaction may be committed, or not.
 * - `store_closed`: the store was closed.
 * - `maintenance_busy`: another database was being created in this process for longer
 *   than the wait (./maintenance.ts): nothing was done; try again shortly.
 * - `discard_refused`: a database to discard is neither the tenant's own staging database nor the
 *   one an import replaced, or it is the one the tenant's directory names now: nothing is dropped.
 * - `discard_deferred`: just before the drop, what it was decided on could no longer be vouched for
 *   (the directory names the database again, or the control database's connection it was read on
 *   was replaced): nothing is dropped; the next round decides again.
 */
export type ErrorCode =
  | "unknown_cell"
  | "bad_database_name"
  | "connection_failed"
  | "database_not_created"
  | "store_not_found"
  | "not_a_store"
  | "tenant_storage"
  | "unsupported_server_version"
  | "bad_encoding"
  | "bad_collation"
  | "session_settings_mismatch"
  | "format_too_old"
  | "format_too_new"
  | "upgrade_failed"
  | "tenant_sealed"
  | "query_failed"
  | "transaction_failed"
  | "connection_lost"
  | "commit_unknown"
  | "store_closed"
  | "discard_refused"
  | "discard_deferred"
  | "maintenance_busy";

/** An error raised by the PostgreSQL storage backend. `code` is stable; the message is for people. */
export class PostgresStoreError extends Error {
  readonly code: ErrorCode;
  /** PostgreSQL SQLSTATE, when the error came from the database. */
  readonly sqlState: string | undefined;
  /** With `upgrade_failed`: the step that failed, as `5->6`. */
  readonly step: string | undefined;
  /**
   * With `upgrade_failed`: what the step's proof that it changed nothing found different, its
   * class and `seq` (02-architecture §8 «Failure»); there is no SQLSTATE then.
   */
  readonly mismatch: UpgradeMismatch | undefined;

  constructor(
    code: ErrorCode,
    message: string,
    opts: { cause?: unknown; sqlState?: string; step?: string; mismatch?: UpgradeMismatch } = {},
  ) {
    super(message, opts.cause === undefined ? undefined : { cause: opts.cause });
    this.name = "PostgresStoreError";
    this.code = code;
    this.sqlState = opts.sqlState;
    this.step = opts.step;
    this.mismatch = opts.mismatch;
  }
}
