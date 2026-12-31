// PostgreSQL implementation of the tenant storage port (02-architecture §7, §8).
//
// A tenant is a database of a cell. An open store holds one connection to it, and one FIFO queue:
// reads and writes take turns, so exactly one transaction is open at a time on that connection,
// as on PGlite. A transaction's callback runs here; when it returns the store sends COMMIT, when
// it throws the store sends ROLLBACK and rethrows.
//
// Single writer. No opener takes a tenant from another: several may have it open at once
// (02-architecture §7). Writes are serialized by the tenant's advisory lock; every read, write and
// read's record first reads, in one statement, the storage format and the seal from `meta` (`#begin`): a format
// newer than this store's is refused (format_too_new: another version upgraded it), and a seal
// refuses a write only (tenant_sealed: an import is swapping the tenant in). The ownership epoch row a
// store was created with is kept, neither read nor written (it is the local mode's).
//
// What is checked when a store is opened, in this order, and the code each gives when it fails:
//
//   the tenant reference names a cell this backend has         unknown_cell
//   the database's name is one this backend takes, and not     bad_database_name
//     the server's own or the cell's maintenance database
//   the connection is made                                     connection_failed
//     (no such database, and `create` not asked)               store_not_found
//     (no such database, `create` asked, and it could not      database_not_created
//      be made: no maintenance database, or CREATE refused)
//   the server is PostgreSQL 18 (asked by itself, first: the   unsupported_server_version
//     later questions are not ones an older server knows)
//   (this backend's own settings and the fixed session
//    settings are set on the connection)
//   the database's encoding is UTF8                            bad_encoding
//   its locale is the builtin provider's C.UTF-8, and the      bad_collation
//     C library's collation and character type are C
//   the `meta` table is there                                  store_not_found (empty database),
//                                                              not_a_store (other tables)
//   the storage format is the kernel's                         not_a_store, format_too_old,
//                                                              format_too_new
//   the session settings it was created with are the kernel's  session_settings_mismatch
//   the format, read again under the tenant's lock             format_too_new

import {
  type AppendListener,
  AppendListeners,
  countedCommit,
  formatV1Ddl,
  goesBackToSavepoint,
  isReadsFlush,
  META_KEYS,
  markReadsNotWritten,
  OLDEST_UPGRADABLE_FORMAT,
  type PurgeHolder,
  type PurgeOptions,
  type PurgeOutcome,
  PurgePermissionError,
  PurgeRunningError,
  type QueryResult,
  type ReadTx,
  type ResidueGrant,
  type ResidueMode,
  readTail,
  runUpgradeStep,
  SESSION_SETTINGS,
  type SnapshotRef,
  type SqlValue,
  STORAGE_FORMAT_VERSION,
  STORE_IDENTITY,
  type StorageBackend,
  sqlReaderOf,
  type TenantRef,
  type TenantStore,
  type Tx,
  UPGRADE_STEPS,
  type UpgradeStep,
  UpgradeStepError,
  type UpgradeStepSpec,
  type UpgradeTx,
  upgradePath,
  upgradeStepOf,
  writeBufferedReads,
} from "@fluxvita/saveslot-kernel";
import { Connection, Gone, type MakeClient, type PostgresCell, Refused } from "./connection.ts";
import { PostgresStoreError } from "./errors.ts";
import { BUILTIN_LOCALE } from "./internal/locale.ts";
import { withCreationTurn, withDropTurn, withRewriteTurn } from "./maintenance.ts";
import { ReadConnections, type ReadPlace } from "./read-connections.ts";
import { type CheckpointRead, RewriteBudget } from "./rewrite-budget.ts";
import { affectedRows } from "./values.ts";

export { BUILTIN_LOCALE };

export interface PostgresBackendOptions {
  /** The cells this backend can open tenants in, by the name a tenant reference gives. */
  readonly cells: Readonly<Record<string, PostgresCell>>;
  /**
   * Tests only: the format this backend takes for the kernel's, and the upgrade steps to it, in
   * place of STORAGE_FORMAT_VERSION and UPGRADE_STEPS (each made a step by the kernel's
   * `upgradeStepOf`: its statements, or the kernel's step from format 5 with a fault).
   */
  readonly formatUpgrade?: { readonly format: number; readonly steps: readonly UpgradeStepSpec[] };
  /** Tests only: how long the residue clean-up waits for other sessions' snapshots (default a minute). */
  readonly purgeSnapshotWaitMs?: number;
  /** Tests only: how long each statement of the residue clean-up waits for its locks (default `PURGE_LOCK_WAIT_MS`). */
  readonly purgeLockWaitMs?: number;
  /** How long a clean-up waits for the process's turn at rewriting tables; a minute if absent. */
  readonly rewriteTurnWaitMs?: number;
  /**
   * How much the residue clean-ups may rewrite on one cell before a checkpoint passes, where they
   * do the steps on the tenants' own databases only (`REWRITE_LIMIT_BYTES` if absent; 0: nothing).
   */
  readonly rewriteLimitBytes?: number;
  /** Tests only: called before each step of the residue clean-up, which waits for it, with the step's name. */
  readonly purgeBeforeStep?: (step: string) => Promise<void>;
  /**
   * How many read-only connections the process's tenants may hold at once, all tenants together
   * (02-architecture §7 «Connection»; 06-cli §4.1 `SAVESLOT_TENANT_READ_CONNECTIONS`). Absent or
   * 0: none, every transaction of a tenant on its one connection.
   */
  readonly readConnections?: number;
  /** Tests only: how long a read-only connection stays open idle (`READER_IDLE_MS` otherwise). */
  readonly readerIdleMs?: number;
  /**
   * Where the backend reports an upgrade at open, each with the tenant's database: `upgrading`
   * (from, to) before its first step, `upgrade_step` (from, to: the step's) before each, `upgraded`
   * (from, to, ms) once done, `upgrade_failed` (step as `5->6`, and `sql_state` when the database
   * gave one, or `mismatch` and `seq` when the step's proof that it changed nothing failed) when a
   * step failed; never the database's message, which may quote what the store holds. The server
   * writes them to its log.
   */
  readonly onEvent?: (
    event:
      | "upgrading"
      | "upgrade_step"
      | "upgraded"
      | "upgrade_failed"
      /**
       * A read-only connection the database refused or that could not be made (the tenant's
       * database, and `sql_state` when the server gave one): the read waits for a connection the
       * tenant has. At most once a `REFUSED_REPORT_MS` for a database.
       */
      | "read_connection_refused",
    fields: Readonly<Record<string, string | number>>,
  ) => void;
}

/** How often a database's refused read-only connections are reported, at most. */
export const REFUSED_REPORT_MS = 60_000;

/** The first wait before an opening refused as too many (53300) is tried again, doubled each time. */
export const TOO_MANY_FIRST_WAIT_MS = 50;

/** How long an opening refused as too many is tried again, at most, once idle read-only connections were closed. */
export const TOO_MANY_RETRY_MS = 1_000;

/** The SQLSTATE with which PostgreSQL refuses a connection past its `max_connections`. */
const TOO_MANY_CONNECTIONS = "53300";

/** The server version this backend opens (02-architecture §8: 18.x). */
export const SERVER_MAJOR = 18;

/** The major version of a `server_version_num` (180007 is 18). */
export const serverMajor = (versionNum: number): number => Math.floor(versionNum / 10_000);

/**
 * A database name this backend takes: lower-case letters, digits and `_`, a letter first, 63
 * bytes at most (an identifier's limit). It is written into statements quoted all the same.
 */
export const DATABASE_NAME = /^[a-z][a-z0-9_]{0,62}$/;

/** The databases every server has: never a tenant's, whatever a reference says. */
export const SERVER_DATABASES: readonly string[] = ["postgres", "template0", "template1"];

/**
 * The advisory lock of a tenant's writes. Advisory locks are a database's own and a tenant has a
 * database to itself, so the key is a constant: "SSLT", and 1 for writes.
 */
export const WRITE_LOCK = [0x53534c54, 1] as const;
const LOCK_SQL = `SELECT pg_advisory_xact_lock(${WRITE_LOCK[0]}, ${WRITE_LOCK[1]})`;
/** What each read and write checks first: the storage format and the seal, in one statement. */
const GUARD_SQL = "SELECT key, value FROM meta WHERE key = $1 OR key = $2";

/**
 * Set on every connection besides the kernel's fixed session settings, and before them: what a
 * server, a database or a role may have set otherwise. They are this backend's defence against
 * its installation, not part of the fixed settings replay depends on.
 *
 * - `search_path`: the kernel's tables are made and found without a schema's name, and this
 *   backend looks for them in `public`; a role's or a database's own path would put them elsewhere.
 * - `bytea_output`: the bytes of a result are read as the hex output.
 * - `lc_*`: the formats `to_char` localizes.
 * - `default_transaction_isolation`: a transaction begun without a level (a write, `locked`) is
 *   READ COMMITTED, whatever the database's or the role's default. A write takes the tenant's lock
 *   and then reads: each statement after the wait must see what was committed during it, where a
 *   REPEATABLE READ or SERIALIZABLE snapshot is the lock statement's, taken before the wait. A read
 *   names its own level.
 */
const OWN_SETTINGS = [
  "SET search_path = public",
  "SET bytea_output = 'hex'",
  "SET lc_numeric = 'C'",
  "SET lc_monetary = 'C'",
  "SET lc_time = 'C'",
  "SET default_transaction_isolation = 'read committed'",
];

const SESSION_SETTINGS_TEXT = JSON.stringify(SESSION_SETTINGS);

const quoted = (identifier: string): string => `"${identifier.replaceAll('"', '""')}"`;

/**
 * An error of the connection, as the store's: `gone` is the code when the connection is gone.
 * `commit_unknown` is for a COMMIT that was sent: one that was not, because the connection was
 * known to be gone, committed nothing, and is `connection_lost`.
 */
function storeError(
  e: unknown,
  gone: "connection_failed" | "connection_lost" | "commit_unknown" | "database_not_created",
): unknown {
  if (e instanceof Refused) {
    const code = gone === "database_not_created" ? gone : "query_failed";
    return new PostgresStoreError(code, e.message, { sqlState: e.sqlState, cause: e });
  }
  if (e instanceof Gone) {
    const code = gone === "commit_unknown" && !e.sent ? "connection_lost" : gone;
    return new PostgresStoreError(code, e.message, {
      cause: e,
      ...(e.sqlState !== undefined ? { sqlState: e.sqlState } : {}),
    });
  }
  return e;
}

/**
 * What a server answers `pg_control_system()` with when it will not give its system identifier:
 * no permission (42501), no such function (42883), not supported (0A000).
 */
const NO_SYSTEM_IDENTIFIER: ReadonlySet<string | undefined> = new Set(["42501", "42883", "0A000"]);

/** A cell's cluster, and what it was told apart by (`PostgresBackend.clusterIdentity`). */
export interface ClusterIdentity {
  readonly by: "system_identifier" | "url";
  readonly value: string;
}

/** The cluster `conn`, a connection to the cell's maintenance database, is on. */
export async function clusterIdentityOn(
  conn: Connection,
  cell: PostgresCell,
): Promise<ClusterIdentity> {
  return clusterIdentityFrom(async (sql) => (await conn.run(sql)).rows, cell);
}

async function clusterIdentityFrom(
  ask: (sql: string) => Promise<readonly unknown[]>,
  cell: PostgresCell,
): Promise<ClusterIdentity> {
  try {
    const rows = await ask("SELECT system_identifier::text AS id FROM pg_control_system()");
    const id = (rows[0] as { id?: unknown } | undefined)?.id;
    if (typeof id !== "string" || id === "") throw new Error("no system identifier");
    return { by: "system_identifier", value: id };
  } catch (e) {
    const refused = e instanceof Refused || e instanceof PostgresStoreError;
    if (!refused || !NO_SYSTEM_IDENTIFIER.has(e.sqlState)) throw e;
    return addressIdentity(cell);
  }
}

/** A cell's cluster told apart by its address, whether or not it gives its system identifier. */
export function addressIdentity(cell: PostgresCell): ClusterIdentity {
  const maintenance = cell.maintenanceDatabase ?? "postgres";
  return { by: "url", value: `${cell.host}:${cell.port ?? 5432}/${maintenance}` };
}

/** The cluster `store`, a tenant's storage in the cell, is on, asked of its own connection. */
export async function clusterIdentityOfStore(
  store: TenantStore,
  cell: PostgresCell,
): Promise<ClusterIdentity> {
  return clusterIdentityFrom(async (sql) => (await store.read((tx) => tx.query(sql))).rows, cell);
}

/**
 * A transaction's kind: a read, a write (the tenant's lock; refused while sealed), a read's record
 * (no lock, no seal), or the seal's own (the lock, the seal not refused: it writes or lifts it).
 */
type Mode = "read" | "write" | "reads" | "seal";

export class PostgresBackend implements StorageBackend {
  readonly #cells: Readonly<Record<string, PostgresCell>>;
  readonly #make: MakeClient | undefined;
  readonly #format: number;
  readonly #upgradeSteps: readonly UpgradeStep[];
  readonly #onEvent: PostgresBackendOptions["onEvent"];
  readonly #purgeSnapshotWaitMs: number;
  readonly #purgeLockWaitMs: number;
  readonly #rewriteTurnWaitMs: number;
  readonly #purgeBeforeStep: PostgresBackendOptions["purgeBeforeStep"];
  /** By cell: whether the role may run `pg_switch_wal()` in its maintenance database, once known. */
  readonly #switchGranted = new Map<string, boolean>();
  /** By cell: what the residue clean-ups of this process may still rewrite there. */
  readonly #budgets = new Map<string, RewriteBudget>();
  readonly #rewriteLimitBytes: number | undefined;
  /** The process's places for read-only connections; absent with a limit of 0. */
  readonly #reads: ReadConnections | undefined;
  readonly #readerIdleMs: number | undefined;
  /** By database: when its last refused read-only connection was reported. */
  readonly #refusedReported = new Map<string, number>();

  /** `make` is for tests: the driver's client is made by it instead. */
  constructor(opts: PostgresBackendOptions, make?: MakeClient) {
    this.#cells = opts.cells;
    this.#make = make;
    this.#format = opts.formatUpgrade?.format ?? STORAGE_FORMAT_VERSION;
    this.#upgradeSteps = opts.formatUpgrade?.steps.map(upgradeStepOf) ?? UPGRADE_STEPS;
    this.#onEvent = opts.onEvent;
    this.#purgeSnapshotWaitMs = opts.purgeSnapshotWaitMs ?? SNAPSHOT_WAIT_MS;
    this.#purgeLockWaitMs = opts.purgeLockWaitMs ?? PURGE_LOCK_WAIT_MS;
    this.#rewriteTurnWaitMs = opts.rewriteTurnWaitMs ?? REWRITE_TURN_WAIT_MS;
    this.#purgeBeforeStep = opts.purgeBeforeStep;
    this.#rewriteLimitBytes = opts.rewriteLimitBytes;
    const reads = opts.readConnections ?? 0;
    this.#reads = reads > 0 ? new ReadConnections(reads) : undefined;
    this.#readerIdleMs = opts.readerIdleMs;
  }

  /** Tests only: the read-only connections the process holds, those being opened included. */
  readConnectionsHeld(): number {
    return this.#reads?.held ?? 0;
  }

  #budgetOf(cell: string): RewriteBudget {
    let b = this.#budgets.get(cell);
    if (b === undefined) {
      b = new RewriteBudget(this.#rewriteLimitBytes);
      this.#budgets.set(cell, b);
    }
    return b;
  }

  /**
   * The residue clean-up's grants on the cell's instance, asked on a connection to its maintenance
   * database (02-architecture §7 «Privileges residue cleanup needs on PostgreSQL»): the items
   * missing, `pg_switch_wal()` as it is granted there. For the server's check at start; what it
   * finds of `pg_switch_wal()` is kept for the tenants opened after.
   */
  async residueGrants(cellName: string): Promise<readonly ResidueGrant[]> {
    const cell = Object.hasOwn(this.#cells, cellName) ? this.#cells[cellName] : undefined;
    if (cell === undefined) {
      throw new PostgresStoreError("unknown_cell", "no cell of that name in this backend");
    }
    const r = await this.#onMaintenance(cell, residueGrantsOf);
    this.#switchGranted.set(cellName, r.pg_switch_wal === true);
    // Who owns the tenants' databases cannot be told here: asked at each one's opening.
    const mode = modeOf({ ...r, pg_maintain: true });
    return mode === "in_place" ? [] : mode.missing;
  }

  /**
   * Whether the role may run `pg_switch_wal()` in `cell`'s maintenance database, where the clean-up
   * runs it, as the check at start found it (`residueGrants`), dropped at a refusal of the switch.
   * Not known (no check at start, or one that failed, or dropped since): not counted as missing, and
   * not asked here, so that opening a tenant never waits on the maintenance database; the clean-up
   * asks before its first step (`#askSwitch`), and the step itself is the guard, refused there for
   * want of it (`PurgePermissionError`), failing otherwise and tried again (02-architecture §7
   * «Physical erasure on time»).
   */
  #switchGrantedIn(cellName: string): boolean {
    return this.#switchGranted.get(cellName) ?? true;
  }

  /**
   * Whether the role may run `pg_switch_wal()` in `cell`'s maintenance database, asked there where
   * it is not known. Granted is kept; missing is not, so that a grant made since is seen by the
   * next clean-up. A question that fails counts as granted: the step itself then tells.
   */
  async #askSwitch(cellName: string, cell: PostgresCell): Promise<boolean> {
    const known = this.#switchGranted.get(cellName);
    if (known !== undefined) return known;
    try {
      const r = await this.#onMaintenance(cell, (c) =>
        c.run(
          "SELECT has_function_privilege(current_user, 'pg_catalog.pg_switch_wal()', 'EXECUTE') AS may",
          [],
        ),
      );
      const may = r.rows[0]?.["may"] === true;
      if (may) this.#switchGranted.set(cellName, true);
      return may;
    } catch {
      return true;
    }
  }

  /**
   * `SELECT pg_switch_wal()` on `cell`'s maintenance database: the function acts on the whole
   * instance, and the maintenance database is on the tenants' instance by definition; its grant is a
   * database's own, made there once. Refused for want of it, what was kept of the grant is dropped,
   * asked again at the next open.
   */
  async #switchWalIn(cellName: string, cell: PostgresCell): Promise<void> {
    try {
      await this.#onMaintenance(cell, async (c) => {
        await c.run("SELECT pg_switch_wal()", []);
      });
    } catch (e) {
      if (e instanceof Refused && e.sqlState === "42501") this.#switchGranted.delete(cellName);
      throw e;
    }
  }

  /**
   * `fn` on a connection to `cell`'s maintenance database, made for it and ended after, in the
   * process's turn at dropping databases (./maintenance.ts): within the connection budget (06-cli
   * §4.1), and never holding back a creation, which a request waits for. Held for one statement;
   * it may wait behind a drop's checkpoint.
   */
  #onMaintenance<T>(cell: PostgresCell, fn: (c: Connection) => Promise<T>): Promise<T> {
    return withDropTurn(async () => {
      const maintenance = cell.maintenanceDatabase ?? "postgres";
      let c: Connection;
      try {
        c = await Connection.connect(cell, maintenance, this.#make);
      } catch (e) {
        throw storeError(e, "connection_failed");
      }
      try {
        return await fn(c);
      } finally {
        await c.end().catch(() => {});
      }
    });
  }

  /**
   * The cluster a cell is on, for the deployment's configuration fingerprint (06-cli §4.1
   * «Settings every process shares»): its system identifier (`pg_control_system()`), the same whatever host
   * name reaches it; when the server will not give it, the cell's address without its
   * credentials (`host:port/maintenance database`): this role may not read it (42501), or the server
   * has no such function or does not support it (42883, 0A000, as some managed or forked servers).
   * Each of these is the server's settled answer, so the way it is told apart does not change from
   * one start to the next. Any other refusal fails (`query_failed`, with its SQLSTATE). Asked on a connection to the maintenance
   * database of its own, closed before it answers. A cell that cannot be reached fails as opening
   * would (`connection_failed`).
   */
  async clusterIdentity(cellName: string): Promise<ClusterIdentity> {
    const cell = Object.hasOwn(this.#cells, cellName) ? this.#cells[cellName] : undefined;
    if (cell === undefined) {
      throw new PostgresStoreError("unknown_cell", "no cell of that name in this backend");
    }
    let conn: Connection;
    try {
      conn = await Connection.connect(cell, cell.maintenanceDatabase ?? "postgres", this.#make);
    } catch (e) {
      throw storeError(e, "connection_failed");
    }
    try {
      return await clusterIdentityOn(conn, cell);
    } catch (e) {
      throw storeError(e, "connection_lost");
    } finally {
      await conn.end().catch(() => {});
    }
  }

  async open(
    tenant: TenantRef,
    opts: {
      readonly create?: boolean;
      readonly lockWaitMs?: number;
      readonly upgrade?: boolean;
    } = {},
  ): Promise<PostgresTenantStore> {
    if (tenant.kind !== "postgres") {
      throw new TypeError(`PostgresBackend cannot open a ${tenant.kind} tenant`);
    }
    const cell = Object.hasOwn(this.#cells, tenant.cell) ? this.#cells[tenant.cell] : undefined;
    if (cell === undefined) {
      throw new PostgresStoreError("unknown_cell", `no cell named ${tenant.cell} is configured`);
    }
    if (!DATABASE_NAME.test(tenant.database)) {
      throw new PostgresStoreError(
        "bad_database_name",
        "a tenant's database name is lower-case letters, digits and _, a letter first, 63 at most",
      );
    }
    const maintenance = cell.maintenanceDatabase ?? "postgres";
    if ([...SERVER_DATABASES, maintenance].includes(tenant.database)) {
      throw new PostgresStoreError(
        "bad_database_name",
        `${tenant.database} is the server's own or the cell's maintenance database, not a tenant's`,
      );
    }
    const where = `database ${tenant.database} of cell ${tenant.cell}`;

    let conn: Connection;
    try {
      conn = await this.#connect(cell, tenant.database, opts.create === true);
    } catch (e) {
      if (e instanceof PostgresStoreError) throw e;
      if (e instanceof Gone && e.sqlState === "3D000") {
        // The SQLSTATE kept: a database not there (3D000) is told from one that is empty.
        throw new PostgresStoreError("store_not_found", `no ${where}`, {
          cause: e,
          sqlState: "3D000",
        });
      }
      throw storeError(e, "connection_failed");
    }
    try {
      await checkVersion(conn);
      for (const s of [...OWN_SETTINGS, ...SESSION_SETTINGS]) await conn.run(s);
      // The opening's own waits for locks, the tenant's among them; put back before it is handed on.
      if (opts.lockWaitMs !== undefined) {
        await conn.run(`SET lock_timeout = '${Math.trunc(opts.lockWaitMs)}ms'`);
      }
      await checkDatabase(conn, where);
      if (!(await hasMeta(conn))) {
        if (!(await isEmpty(conn))) {
          throw new PostgresStoreError(
            "not_a_store",
            `the ${where} holds no SaveSlot storage (no meta table)`,
          );
        }
        if (opts.create !== true) {
          throw new PostgresStoreError("store_not_found", `the ${where} is empty`);
        }
        await createStorage(conn, this.#format);
      }
      await checkFormat(conn, this.#format);
      await checkSessionSettings(conn);
      let formatVersion = await checkFormatLocked(conn, this.#format);
      if (formatVersion < this.#format) {
        if (opts.upgrade === false) {
          throw new PostgresStoreError(
            "format_too_old",
            `the ${where} is of storage format ${formatVersion}, and this opening upgrades none`,
          );
        }
        // An older format, upgraded now, each step under the tenant's lock: an older process still
        // holding the tenant finds the newer format at its next read or write and refuses it
        // (format_too_new), rather than read or write with its format's code tables of this one.
        const db = tenant.database;
        this.#onEvent?.("upgrading", { database: db, from: formatVersion, to: this.#format });
        const begun = performance.now();
        const from = formatVersion;
        try {
          formatVersion = await upgrade(
            conn,
            formatVersion,
            this.#format,
            this.#upgradeSteps,
            (step) =>
              this.#onEvent?.("upgrade_step", { database: db, from: step.from, to: step.from + 1 }),
          );
        } catch (e) {
          if (e instanceof PostgresStoreError && e.code === "upgrade_failed") {
            this.#onEvent?.("upgrade_failed", {
              database: db,
              step: e.step ?? "unknown",
              ...(e.sqlState !== undefined ? { sql_state: e.sqlState } : {}),
              ...(e.mismatch !== undefined
                ? {
                    mismatch: e.mismatch.class,
                    ...(e.mismatch.seq !== null ? { seq: e.mismatch.seq } : {}),
                  }
                : {}),
            });
          }
          throw e;
        }
        this.#onEvent?.("upgraded", {
          database: db,
          from,
          to: formatVersion,
          ms: Math.round(performance.now() - begun),
        });
        // Opened again on a new connection: whatever a step left on this one (a setting, a
        // session's lock, a temporary table, a cursor kept open) goes with it, and the store is
        // opened as any store of this format is, its session settings checked as usual.
        await conn.end();
        return this.open(tenant, opts);
      }
      if (opts.lockWaitMs !== undefined) await conn.run("RESET lock_timeout");
      // A read-only connection runs a restricted SQL call's statements as this role, which the
      // call checks before each (02-architecture §7 «Application-layer storage»): one connected as
      // another is not used.
      const role =
        this.#reads !== undefined
          ? (await one<{ role: string }>(conn, "SELECT current_user::text AS role")).role
          : undefined;
      const database = tenant.database;
      return new PostgresTenantStore({
        ...(this.#reads !== undefined && role !== undefined
          ? {
              places: this.#reads,
              ...(this.#readerIdleMs !== undefined ? { readerIdleMs: this.#readerIdleMs } : {}),
              openReader: () => this.#openReader(cell, database, role),
              onReaderRefused: (sqlState: string | undefined) =>
                this.#reportRefused(database, sqlState),
            }
          : {}),
        conn,
        formatVersion,
        residueMode: modeOf({
          ...(await residueGrantsOf(conn)),
          pg_switch_wal: this.#switchGrantedIn(tenant.cell),
        }),
        purgeSnapshotWaitMs: this.#purgeSnapshotWaitMs,
        purgeLockWaitMs: this.#purgeLockWaitMs,
        rewriteTurnWaitMs: this.#rewriteTurnWaitMs,
        ...(this.#purgeBeforeStep !== undefined ? { purgeBeforeStep: this.#purgeBeforeStep } : {}),
        switchWal: () => this.#switchWalIn(tenant.cell, cell),
        maySwitchWal: () => this.#askSwitch(tenant.cell, cell),
        rewriteBudget: this.#budgetOf(tenant.cell),
        ...tenant,
      });
    } catch (e) {
      await conn.end();
      throw storeError(e, "connection_failed");
    }
  }

  /** Connects to the tenant's database; with `create`, makes the database first when there is none. */
  #connect(cell: PostgresCell, database: string, create: boolean): Promise<Connection> {
    return this.withRoom(() => connectOrCreate(cell, database, create, this.#make));
  }

  /**
   * `open`, a connection a request waits for: a tenant database's (`#connect`), or a control
   * database connection holding a tenant (02-architecture §7 «Connection»). Refused as too many
   * (53300) while the process holds idle read-only connections, those are closed and `open` tried
   * again: a closed connection's place on the server comes free only once its server process has
   * ended, so again after a wait from `TOO_MANY_FIRST_WAIT_MS`, doubled each time, for at most
   * `TOO_MANY_RETRY_MS`; then refused as at first. With none to close, refused at once.
   */
  async withRoom<T>(open: () => Promise<T>): Promise<T> {
    let wait = TOO_MANY_FIRST_WAIT_MS;
    let until: number | undefined;
    for (;;) {
      try {
        return await open();
      } catch (e) {
        if (this.#reads === undefined || !tooMany(e)) throw e;
        const closed = this.#reads.closeIdle();
        if (until === undefined) {
          if (closed === 0) throw e;
          until = performance.now() + TOO_MANY_RETRY_MS;
        }
        if (performance.now() + wait > until) throw e;
        await new Promise((f) => setTimeout(f, wait));
        wait *= 2;
      }
    }
  }

  /**
   * A read-only connection to the tenant's database: this backend's settings and the fixed session
   * settings set, as on the store's own, and connected as `role`; the checks of an opening are not
   * done again (the store's own did them on this database).
   */
  async #openReader(cell: PostgresCell, database: string, role: string): Promise<Connection> {
    const conn = await Connection.connect(cell, database, this.#make);
    try {
      for (const s of [...OWN_SETTINGS, ...SESSION_SETTINGS]) await conn.run(s);
      const now = await one<{ role: string }>(conn, "SELECT current_user::text AS role");
      if (now.role !== role) {
        throw new PostgresStoreError(
          "connection_failed",
          "a read-only connection is not connected as the store's own is",
        );
      }
      return conn;
    } catch (e) {
      await conn.end();
      throw e;
    }
  }

  /** A refused read-only connection, reported at most once a `REFUSED_REPORT_MS` for a database. */
  #reportRefused(database: string, sqlState: string | undefined): void {
    const now = performance.now();
    const last = this.#refusedReported.get(database);
    if (last !== undefined && now - last < REFUSED_REPORT_MS) return;
    this.#refusedReported.set(database, now);
    this.#onEvent?.("read_connection_refused", {
      database,
      ...(sqlState !== undefined ? { sql_state: sqlState } : {}),
    });
  }
}

/**
 * Connects to a database of the cell; with `create`, makes the database first when there is none
 * (UTF8, the builtin provider's locale: §8). A tenant's storage and the control database open
 * through it.
 */
export async function connectOrCreate(
  cell: PostgresCell,
  database: string,
  create: boolean,
  make?: MakeClient,
): Promise<Connection> {
  try {
    return await Connection.connect(cell, database, make);
  } catch (e) {
    if (!(create && e instanceof Gone && e.sqlState === "3D000")) throw e;
  }
  // The process's one connection for creations to the maintenance database (./maintenance.ts).
  await withCreationTurn(async () => {
    const maintenance = cell.maintenanceDatabase ?? "postgres";
    let admin: Connection;
    try {
      admin = await Connection.connect(cell, maintenance, make);
    } catch (e) {
      throw new PostgresStoreError(
        "database_not_created",
        `the maintenance database ${maintenance} could not be connected to: ${(e as Error).message}`,
        {
          cause: e,
          ...(e instanceof Gone && e.sqlState !== undefined ? { sqlState: e.sqlState } : {}),
        },
      );
    }
    try {
      // template0: the only template another encoding or locale than the cluster's can be given
      // with. LOCALE is the libc one, for what the builtin provider does not cover.
      await admin.run(
        `CREATE DATABASE ${quoted(database)} TEMPLATE template0 ENCODING 'UTF8'
           LOCALE_PROVIDER builtin BUILTIN_LOCALE '${BUILTIN_LOCALE}' LOCALE 'C'`,
      );
    } catch (e) {
      // Made by another opener in between (42P04, or 23505 on the catalog's index when the two
      // ran at once): opened below like any that exists.
      if (!(e instanceof Refused && ["42P04", "23505"].includes(e.sqlState))) {
        throw storeError(e, "database_not_created");
      }
    } finally {
      await admin.end();
    }
  });
  return await Connection.connect(cell, database, make);
}

async function one<R>(conn: Connection, sql: string, params: readonly SqlValue[] = []): Promise<R> {
  return (await conn.run(sql, params)).rows[0] as R;
}

/**
 * The server's version, asked by itself: the questions after it use what only this version's
 * catalogs have, and an older server would refuse them with an error that names a column.
 */
export async function checkVersion(conn: Connection): Promise<void> {
  const { version } = await one<{ version: number }>(
    conn,
    "SELECT current_setting('server_version_num')::int4 AS version",
  );
  if (serverMajor(version) !== SERVER_MAJOR) {
    throw new PostgresStoreError(
      "unsupported_server_version",
      `the server is PostgreSQL ${serverMajor(version)} (${version}), not ${SERVER_MAJOR}`,
    );
  }
}

/** The database's encoding and its locale (§8). */
async function checkDatabase(conn: Connection, where: string): Promise<void> {
  const db = await one<{
    encoding: string;
    provider: string;
    locale: string | null;
    collate: string | null;
    ctype: string | null;
  }>(
    conn,
    `SELECT current_setting('server_encoding') AS encoding,
            d.datlocprovider::text AS provider, d.datlocale AS locale,
            d.datcollate AS collate, d.datctype AS ctype
     FROM pg_catalog.pg_database d WHERE d.datname = current_database()`,
  );
  // The encoding cannot be set per session; it must be UTF8 (02-architecture §8).
  if (db.encoding !== "UTF8") {
    throw new PostgresStoreError("bad_encoding", `database encoding is ${db.encoding}, not UTF8`);
  }
  // The builtin provider's locale orders and classifies text; the C library's two are what is
  // left to it (a database made elsewhere may have the first and not these).
  if (
    db.provider !== "b" ||
    db.locale !== BUILTIN_LOCALE ||
    db.collate !== "C" ||
    db.ctype !== "C"
  ) {
    throw new PostgresStoreError(
      "bad_collation",
      `the ${where} does not have the builtin locale ${BUILTIN_LOCALE} with the C library's C (provider ${db.provider}, locale ${db.locale ?? "none"}, collate ${db.collate ?? "none"}, ctype ${db.ctype ?? "none"})`,
    );
  }
}

/**
 * Whether the `meta` table is there, read from the catalog with this statement's snapshot. Not
 * `to_regclass`: it answers from the connection's catalog cache, which keeps a "no such table" from
 * an earlier lookup until the connection takes in other sessions' invalidations, and waiting for an
 * advisory lock does not make it do so; under `createStorage`'s lock it would miss a storage
 * another opener made meanwhile.
 */
export async function hasMeta(conn: Connection): Promise<boolean> {
  const r = await one<{ ok: boolean }>(
    conn,
    `SELECT EXISTS (
       SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relname = 'meta'
     ) AS ok`,
  );
  return r.ok;
}

/** Whether the public schema holds no table, view or sequence. */
async function isEmpty(conn: Connection): Promise<boolean> {
  const r = await one<{ n: number }>(
    conn,
    `SELECT count(*)::int4 AS n
     FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'`,
  );
  return r.n === 0;
}

/**
 * Runs `f` in a transaction under the tenant's write lock. READ COMMITTED whatever the database's
 * default: each statement after the lock then sees what another opener committed while this one
 * waited; at REPEATABLE READ or SERIALIZABLE the snapshot is taken at the lock's statement, before
 * the wait, and `createStorage` would not see a storage made meanwhile.
 */
async function locked<T>(conn: Connection, f: () => Promise<T>): Promise<T> {
  await conn.run("BEGIN ISOLATION LEVEL READ COMMITTED");
  try {
    await conn.run(LOCK_SQL);
    const r = await f();
    await conn.run("COMMIT");
    return r;
  } catch (e) {
    if (!conn.gone) await conn.run("ROLLBACK").catch(() => {});
    throw e;
  }
}

/** The kernel's tables and the first rows of `meta`, in one transaction: all of it or none. */
async function createStorage(conn: Connection, format: number): Promise<void> {
  await locked(conn, async () => {
    // Made by another opener while this one waited for the lock.
    if (await hasMeta(conn)) return;
    await conn.run(formatV1Ddl());
    for (const [k, v] of [
      [META_KEYS.storageFormat, String(format)],
      [META_KEYS.ownershipEpoch, "0"],
      [META_KEYS.sessionSettings, SESSION_SETTINGS_TEXT],
    ] as const) {
      await conn.run("INSERT INTO meta (key, value) VALUES ($1, $2)", [k, v]);
    }
  });
}

async function metaValue(conn: Connection, key: string): Promise<string | undefined> {
  const r = await conn.run("SELECT value FROM meta WHERE key = $1", [key]);
  return (r.rows[0] as { value: string } | undefined)?.value;
}

async function checkFormat(conn: Connection, format: number): Promise<number> {
  const formatVersion = Number(await metaValue(conn, META_KEYS.storageFormat));
  if (!Number.isInteger(formatVersion) || formatVersion < 1) {
    throw new PostgresStoreError("not_a_store", "the storage has no valid storage format version");
  }
  // Older than any released version wrote: a store from development, not upgraded, refused with
  // what to do. From there to the kernel's format: upgraded under the tenant's lock.
  if (formatVersion < OLDEST_UPGRADABLE_FORMAT) {
    throw new PostgresStoreError(
      "format_too_old",
      `storage format ${formatVersion} is a development format older than ${OLDEST_UPGRADABLE_FORMAT}; initialize the store anew with this version`,
    );
  }
  if (formatVersion > format) {
    throw new PostgresStoreError(
      "format_too_new",
      `storage format ${formatVersion} is newer than the supported format ${format}; upgrade SaveSlot`,
    );
  }
  return formatVersion;
}

/**
 * The upgrade of a store of format `from` to `to` (02-architecture §8 «Format versions, export, import and restore»):
 * each step a write transaction under the tenant's lock: the format read again under the lock (a
 * step another opener did already is skipped), the step (the kernel's function, given this
 * transaction), the format set last. A store stopped half way is of the format of its last step
 * done. Returns the format.
 */
async function upgrade(
  conn: Connection,
  from: number,
  to: number,
  steps: readonly UpgradeStep[],
  onStep: (step: UpgradeStep) => void,
): Promise<number> {
  let current = from;
  for (const step of upgradePath(from, to, steps)) {
    onStep(step);
    await locked(conn, async () => {
      const now = Number(await metaValue(conn, META_KEYS.storageFormat));
      if (now > step.from) return;
      try {
        const tx: UpgradeTx = {
          // With parameters (none, here), `run` uses the extended protocol: one statement.
          query: async (sql, params) => {
            const r = await conn.run(sql, params ?? []);
            return { rows: r.rows as never[], affectedRows: affectedRows(r.command, r.rowCount) };
          },
        };
        await runUpgradeStep(step, tx, { backend: "postgres" });
        await conn.run("UPDATE meta SET value = $1 WHERE key = $2", [
          String(step.from + 1),
          META_KEYS.storageFormat,
        ]);
      } catch (e) {
        if (e instanceof Gone) throw e;
        const sqlState = e instanceof Refused ? e.sqlState : undefined;
        const mismatch = e instanceof UpgradeStepError ? e.mismatch : undefined;
        throw new PostgresStoreError(
          "upgrade_failed",
          `upgrading storage format ${step.from} to ${step.from + 1}: ${(e as Error).message}`,
          {
            cause: e,
            step: `${step.from}->${step.from + 1}`,
            ...(sqlState !== undefined ? { sqlState } : {}),
            ...(mismatch !== undefined ? { mismatch } : {}),
          },
        );
      }
    });
    current = step.from + 1;
  }
  return current;
}

/** The settings the storage was created with are the ones this kernel sets (§8). */
async function checkSessionSettings(conn: Connection): Promise<void> {
  if ((await metaValue(conn, META_KEYS.sessionSettings)) !== SESSION_SETTINGS_TEXT) {
    throw new PostgresStoreError(
      "session_settings_mismatch",
      "the storage was created with other fixed session settings than this version's",
    );
  }
}

/**
 * The format read again under the tenant's lock, after any write another opener has in progress
 * (02-architecture §7): a newer version may have upgraded the store while this opener waited on
 * the lock, and code of an older format does not open a store of a newer one (format_too_new).
 * No ownership is taken: every read and write checks the format itself (`#begin`).
 */
async function checkFormatLocked(conn: Connection, format: number): Promise<number> {
  return await locked(conn, () => checkFormat(conn, format));
}

type State = "open" | "closing" | "closed" | "failed";

class TxHandle implements Tx {
  readonly #store: PostgresTenantStore;
  /** The connection its statements go to: the store's own, or one of its read-only connections. */
  readonly #conn: Connection;
  #active = true;
  /** A statement of this transaction was refused, and not gone back over: the database has aborted it. */
  failed = false;

  constructor(store: PostgresTenantStore, conn: Connection) {
    this.#store = store;
    this.#conn = conn;
  }

  end(): void {
    this.#active = false;
  }

  #check(): void {
    if (!this.#active) throw new Error("the transaction has already finished");
  }

  async query<R = Record<string, unknown>>(
    sql: string,
    params: readonly SqlValue[] = [],
  ): Promise<QueryResult<R>> {
    this.#check();
    try {
      const r = await this.#store._run(sql, params, false, this.#conn);
      if (goesBackToSavepoint(sql)) this.failed = false;
      return { rows: r.rows as R[], affectedRows: affectedRows(r.command, r.rowCount) };
    } catch (e) {
      this.failed = true;
      throw e;
    }
  }

  async exec(sql: string): Promise<void> {
    this.#check();
    try {
      await this.#store._run(sql, undefined, false, this.#conn);
      if (goesBackToSavepoint(sql)) this.failed = false;
    } catch (e) {
      this.failed = true;
      throw e;
    }
  }

  /**
   * The statements, waiting for locks at most `ms` in all (Tx): each statement's `lock_timeout` is
   * what is left, none is begun once nothing is (55P03, as the database's own lock timeout), and
   * the transaction's setting is put back after them. Set with `set_config(…, true)`, for this
   * transaction only: a rollback takes it back too. The clock read here is the adapter's, not the
   * kernel's (K7).
   */
  async execBounded(statements: readonly string[], ms: number): Promise<void> {
    const was = await this.query<{ v: string }>("SELECT current_setting('lock_timeout') AS v");
    const until = performance.now() + ms;
    for (const sql of statements) {
      const left = Math.floor(until - performance.now());
      if (left <= 0) {
        this.failed = true;
        throw new PostgresStoreError(
          "query_failed",
          "the statements did not get their locks in time",
          {
            sqlState: LOCK_NOT_AVAILABLE,
          },
        );
      }
      await this.query("SELECT set_config('lock_timeout', $1, true)", [`${left}ms`]);
      await this.exec(sql);
    }
    await this.query("SELECT set_config('lock_timeout', $1, true)", [was.rows[0]?.v ?? "0"]);
  }

  /**
   * SELECT on `tables` for the role restricted SQL runs as (Tx), where the store has one and it is
   * still there. The names are the kernel's own, of the shape its tables have.
   */
  async letReaderRead(tables: readonly string[]): Promise<void> {
    const role = sqlReaderOf(this.#store)?.role;
    if (role === undefined) return;
    const there = await this.query("SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = $1", [role]);
    if (there.rows.length === 0) return;
    for (const t of tables)
      if (!/^[td]_t[1-9][0-9]{0,8}_v[1-9][0-9]{0,8}$/.test(t))
        throw new Error(`not a physical table name: ${JSON.stringify(t)}`);
    await this.exec(
      `GRANT SELECT ON ${tables.map((t) => `public."${t}"`).join(", ")} TO "${role.replaceAll('"', '""')}"`,
    );
  }
}

export type { ResidueGrant, ResidueMode };

/** A lock not had within its timeout: PostgreSQL's SQLSTATE, given by `execBounded` too. */
const LOCK_NOT_AVAILABLE = "55P03";

/**
 * The role's grants and the instance's `wal_recycle`, as `ResidueMode`. A superuser has every grant.
 * A role's grant counts only where its privileges are in effect without `SET ROLE` (`usage`): not
 * for a NOINHERIT role, nor one granted `WITH INHERIT FALSE`.
 */
async function residueGrantsOf(conn: Connection): Promise<Record<ResidueGrant, boolean>> {
  // `pg_maintain` stands for the steps on the tenant's own database: MAINTAIN on every table of it,
  // as their owner and pg_maintain have, and on pg_statistic the same or the database's ownership,
  // which PostgreSQL lets rewrite it and `has_table_privilege` does not tell.
  const member = (role: string) =>
    `(SELECT rolsuper FROM pg_roles WHERE rolname = current_user)
       OR (EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}')
           AND pg_has_role(current_user, '${role}', 'usage'))`;
  const r = (
    await conn.run(
      `SELECT ${MAY_MAINTAIN_STATISTICS} AND NOT EXISTS (
           SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
             AND NOT has_table_privilege(current_user, oid, 'MAINTAIN')) AS pg_maintain,
         ${member("pg_checkpoint")} AS pg_checkpoint,
         has_function_privilege(current_user, 'pg_catalog.pg_switch_wal()', 'EXECUTE') AS pg_switch_wal,
         current_setting('wal_recycle') = 'off' AS wal_recycle`,
      [],
    )
  ).rows[0] as Record<ResidueGrant, boolean>;
  return r;
}

/**
 * Whether the role may rewrite and ANALYZE `pg_statistic`: MAINTAIN on it, or the privileges of the
 * database's owner in effect.
 */
const MAY_MAINTAIN_STATISTICS = `(has_table_privilege(current_user, 'pg_catalog.pg_statistic', 'MAINTAIN')
  OR pg_has_role(current_user, (SELECT datdba FROM pg_database WHERE datname = current_database()), 'usage'))`;

/** The grants as `ResidueMode`: in place with every one, else the items missing. */
function modeOf(r: Record<ResidueGrant, boolean>): ResidueMode {
  const missing = (
    ["pg_maintain", "pg_checkpoint", "pg_switch_wal", "wal_recycle"] as const
  ).filter((g) => r[g] !== true);
  return missing.length === 0 ? "in_place" : { inPlace: false, missing };
}

/**
 * What can still see rows a deletion made dead, each read apart (02-architecture §7 «How residue is cleaned up»),
 * by whether it is older than a reference transaction ID `$1`: such a holder makes VACUUM FULL copy
 * those rows into the new file. A running transaction's ID (`backend_xid`) and a prepared
 * transaction, of whichever database: VACUUM FULL takes a snapshot of its own, whose xmin is the
 * oldest transaction ID running on the whole instance. A snapshot (`backend_xmin`) of a session of
 * this database or of a process of no database (a walsender a standby's feedback holds back); one of
 * another database does not count here. Any replication slot's `xmin` and `catalog_xmin`, of
 * whichever database: the server holds the catalogs of every database (pg_statistic among them)
 * back to the oldest `catalog_xmin` of all its slots. More than PostgreSQL itself counts (a plain
 * VACUUM's xmin, `catalog_xmin` before a user table's rewrite): at worst a longer wait, never a row
 * kept. Only what every role sees: those columns of pg_stat_activity are shown whatever the role's
 * privileges. XIDs wrap: older is by `age`, not by `<`.
 */
const HORIZON_SOURCES = [
  {
    view: "pg_stat_activity",
    sql: `SELECT 'session' AS kind, datname AS database, pid, NULL AS name, ${utc("xact_start")} AS since
      FROM pg_stat_activity,
        LATERAL (VALUES (backend_xid, true), (backend_xmin, coalesce(datname, current_database()) = current_database())) h(x, here)
      WHERE pid <> pg_backend_pid() AND here AND x IS NOT NULL AND age(x) > age($1::xid)
      GROUP BY pid, datname, xact_start ORDER BY max(age(x)) DESC LIMIT 10`,
  },
  {
    view: "pg_prepared_xacts",
    sql: `SELECT 'prepared' AS kind, database, NULL::int AS pid, gid AS name, ${utc("prepared")} AS since
      FROM pg_prepared_xacts WHERE age(transaction) > age($1::xid)
      ORDER BY age(transaction) DESC LIMIT 10`,
  },
  {
    view: "pg_replication_slots",
    sql: `SELECT 'slot' AS kind, database, active_pid AS pid, slot_name::text AS name, NULL AS since
      FROM pg_replication_slots, LATERAL (VALUES (xmin), (catalog_xmin)) h(x)
      WHERE x IS NOT NULL AND age(x) > age($1::xid)
      GROUP BY slot_name, database, active_pid ORDER BY max(age(x)) DESC LIMIT 10`,
  },
] as const;
/** A timestamp column as ISO 8601 in UTC, whatever the session's time zone; NULL stays NULL. */
function utc(column: string): string {
  return `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}
/** A row of `HORIZON_SOURCES` as the port's `PurgeHolder`, the columns the server left NULL left out. */
function holderOf(row: Record<string, unknown>): PurgeHolder {
  const { kind, database, pid, name, since } = row;
  return {
    kind: kind as PurgeHolder["kind"],
    ...(typeof database === "string" ? { database } : {}),
    ...(typeof pid === "number" ? { pid } : {}),
    ...(typeof name === "string" ? { name } : {}),
    ...(typeof since === "string" ? { since } : {}),
  };
}
/**
 * Clears the statistics of the table `$1` and of each of its indexes (an expression index keeps its
 * own), every column: the old rows become dead, for the rewrite of pg_statistic to remove. Needs
 * MAINTAIN on the table, as ANALYZE does (PostgreSQL 18). Only the statistics a plain table keeps
 * (`inherited` false): the kernel makes no inherited or partitioned table, and no extended
 * statistics (`CREATE STATISTICS`).
 */
const CLEAR_STATISTICS_SQL = `SELECT count(pg_clear_attribute_stats(n.nspname::text, c.relname::text, a.attname::text, false))::int AS n
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_attribute a ON a.attrelid = c.oid
  WHERE a.attnum > 0 AND NOT a.attisdropped
    AND (c.oid = $1::regclass OR c.oid IN (SELECT indexrelid FROM pg_index WHERE indrelid = $1::regclass))`;
/**
 * What a step of the clean-up refused for want of a grant is missing (04-contract-types §4.8: a
 * residue refused so is listed with `missing`): the grant that lets the role run it, or
 * `wal_recycle` for its re-check. A step not here (`wait_snapshots`) has none: its refusal is
 * `horizon_unreadable`, not `purge_permission`.
 */
const STEP_GRANT: Readonly<Record<string, ResidueGrant>> = {
  rewrite: "pg_maintain",
  clear_statistics: "pg_maintain",
  analyze: "pg_maintain",
  rewrite_statistics: "pg_maintain",
  checkpoint: "pg_checkpoint",
  switch_wal: "pg_switch_wal",
  wal_recycle: "wal_recycle",
};
/** `PurgePermissionError`'s `missing` for a refusal at `step`: its grant, when it has one. */
const missingAt = (step: string): readonly ResidueGrant[] => {
  const grant = STEP_GRANT[step];
  return grant === undefined ? [] : [grant];
};
/** No room left for a write: PostgreSQL's SQLSTATE. */
const DISK_FULL = "53100";
/** How long a clean-up waits for the process's turn at rewriting tables, as a wait's bound. */
const REWRITE_TURN_WAIT_MS = 60_000;
/** Thrown in place of a step whose turn did not come. */
const IN_LINE = Symbol("in line");
/** A table of this database's `public` schema, quoted for SQL. */
const quotedTable = (t: string): string => `public."${t.replaceAll('"', '""')}"`;
/** Thrown between two steps of a clean-up whose signal was aborted. */
const STOPPED = Symbol("stopped");
/** The next transaction ID not yet given: every transaction committed before has a smaller one. */
const REFERENCE_XID_SQL = "SELECT xid(pg_snapshot_xmax(pg_current_snapshot()))::text AS x";
/** How long the residue clean-up waits for those snapshots, and how often it looks. */
const SNAPSHOT_WAIT_MS = 60_000;
const SNAPSHOT_POLL_MS = 50;
/**
 * How long each statement of the residue clean-up waits for its locks (`lock_timeout`): a
 * `VACUUM FULL` waits for every other session's lock on its table, and the tenant's queue with it.
 */
const PURGE_LOCK_WAIT_MS = 5_000;
/** A statement of the residue clean-up that did not get its locks in time, at `step`. */
class PurgeLockTimeout extends Error {
  readonly step: string;
  constructor(step: string) {
    super(`the residue clean-up's ${step} did not get its locks in time`);
    this.step = step;
  }
}

/** A step of the clean-up found no room for its writes (SQLSTATE 53100): not done, tried later. */
class PurgeDiskFull extends Error {
  readonly step: string;
  constructor(step: string) {
    super(`the residue clean-up's ${step} found no room on the disk`);
    this.step = step;
  }
}

/** The connection gone while the clean-up rewrote tables, for a reason the server did not give. */
class PurgeCutOff extends Error {
  readonly step: string;
  readonly sqlState: string | undefined;
  constructor(step: string, sqlState: string | undefined) {
    super(`the connection ended during the residue clean-up's ${step}`);
    this.step = step;
    this.sqlState = sqlState;
  }
}

/** Nothing is rewritten now, for what `outcome` says. */
class PurgeHeldBack extends Error {
  readonly outcome: PurgeOutcome;
  constructor(outcome: PurgeOutcome) {
    super("the residue clean-up rewrites nothing now");
    this.outcome = outcome;
  }
}

/**
 * A tenant's read-only connections in a process at most, beside the store's own
 * (02-architecture §7 «Connection»): three transactions of the tenant's at once.
 */
export const READERS_PER_TENANT = 2;

/** How long a read-only connection stays open idle. */
export const READER_IDLE_MS = 60_000;

/**
 * How long a `VACUUM FULL` of the residue clean-up waits for this process's reads on the read-only
 * connections to end, at most (02-architecture §7 «How residue is cleaned up»): the bound its
 * statements wait for their locks by.
 */
export const DRAIN_MS = PURGE_LOCK_WAIT_MS;

/** A read-only connection of a store. */
class Reader implements ReadPlace {
  readonly owner: object;
  readonly conn: Connection;
  readonly #drop: (r: Reader) => void;
  busy = false;
  /** When it last came idle. */
  idleAt = 0;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** The transaction running on it, or the last one. */
  running: Promise<unknown> = Promise.resolve();

  constructor(owner: object, conn: Connection, drop: (r: Reader) => void) {
    this.owner = owner;
    this.conn = conn;
    this.#drop = drop;
  }

  idleSince(): number | undefined {
    return this.busy ? undefined : this.idleAt;
  }

  close(): void {
    this.#drop(this);
  }
}

/** A read or a read record waiting for a connection. */
interface ReadJob {
  readonly mode: "read" | "reads";
  /** Given a connection already: on a read-only one, or its turn on the store's own came. */
  taken: boolean;
  /** Runs it on a read-only connection. */
  readonly run: (conn: Connection) => Promise<void>;
}

/** What a read's turn on the store's own connection gives when a read-only one took it first. */
const TAKEN: unique symbol = Symbol("taken");

const sqlStateOf = (e: unknown): string | undefined => {
  const s = (e as { sqlState?: unknown } | null)?.sqlState;
  return typeof s === "string" ? s : undefined;
};

/** Refused as too many (53300), directly or as the cause of a store error. */
const tooMany = (e: unknown): boolean =>
  sqlStateOf(e) === TOO_MANY_CONNECTIONS ||
  sqlStateOf((e as { cause?: unknown } | null)?.cause) === TOO_MANY_CONNECTIONS;

export class PostgresTenantStore implements TenantStore {
  readonly formatVersion: number;
  /** PostgreSQL enforces `statement_timeout` (the kernel sets one for a `sql` call). */
  readonly enforcesStatementTimeout = true;
  readonly database: string;
  readonly cell: string;
  /** Which residue clean-up the role and the instance allow, as checked at open. */
  readonly residueMode: ResidueMode;
  readonly #purgeSnapshotWaitMs: number;
  readonly #purgeLockWaitMs: number;
  readonly #rewriteTurnWaitMs: number;
  readonly #purgeBeforeStep: ((step: string) => Promise<void>) | undefined;
  readonly #switchWal: (() => Promise<void>) | undefined;
  readonly #maySwitchWal: (() => Promise<boolean>) | undefined;
  readonly #budget: RewriteBudget;
  /** Whether the running clean-up is at the steps that rewrite tables. */
  #rewriting = false;
  /** The running clean-up's signal (`purgeResidue`'s `signal`), between its steps. */
  #purgeSignal: AbortSignal | undefined;
  /** Who is told of the head events a write appended (05-surfaces section 14). */
  readonly #appended = new AppendListeners();

  listen(fn: AppendListener): () => void {
    return this.#appended.listen(fn);
  }
  /** Whether a clean-up is running on this store: a second is refused while it does. */
  #purging = false;
  readonly #conn: Connection;
  #state: State = "open";
  #tail: Promise<unknown> = Promise.resolve();
  /** Jobs in the queue of the store's own connection, the one running included. */
  #queued = 0;
  #closed: Promise<void> | undefined;
  /** The process's places for read-only connections; absent, or a limit of 0: none, as before. */
  readonly #places: ReadConnections | undefined;
  /** Opens a read-only connection to the tenant's database, set as the store's own is. */
  readonly #openReader: (() => Promise<Connection>) | undefined;
  /** Told that a read-only connection could not be opened, with the SQLSTATE if any. */
  readonly #onReaderRefused: ((sqlState: string | undefined) => void) | undefined;
  readonly #readers = new Set<Reader>();
  readonly #readerIdleMs: number;
  /** Read-only connections being opened. */
  #readersOpening = 0;
  /** Each read-only connection being opened: settled once it is in use, or closed again. */
  readonly #readerOpens = new Set<Promise<void>>();
  /** Reads and read records waiting for a connection, in the order they came. */
  readonly #readLine: ReadJob[] = [];
  /**
   * A read-only connection went away: the store is to be opened again (`usable`), and no other is
   * opened meanwhile; the uses in progress go on on the connections still good.
   */
  #readerLost = false;
  /**
   * The last opening of a read-only connection was refused: none is tried again until one of the
   * tenant's connections comes free, which is what the reads wait for meanwhile.
   */
  #readerRefused = false;
  /** Reads are held back from the read-only connections (`#drainReads`), until the statement is done. */
  #draining = false;
  /** Told when a transaction on a read-only connection ends, for `#drainReads`. */
  readonly #readerDone = new Set<() => void>();

  constructor(init: {
    conn: Connection;
    formatVersion: number;
    residueMode: ResidueMode;
    purgeSnapshotWaitMs?: number;
    purgeLockWaitMs?: number;
    rewriteTurnWaitMs?: number;
    purgeBeforeStep?: (step: string) => Promise<void>;
    /** Step 6's `pg_switch_wal()` on the cell's maintenance database (the backend's). */
    switchWal?: () => Promise<void>;
    maySwitchWal?: () => Promise<boolean>;
    /** The cell's, shared by its tenants (the backend's). */
    rewriteBudget?: RewriteBudget;
    database: string;
    cell: string;
    /** The process's places for read-only connections (the backend's); absent: none. */
    places?: ReadConnections;
    readerIdleMs?: number;
    openReader?: () => Promise<Connection>;
    onReaderRefused?: (sqlState: string | undefined) => void;
  }) {
    this.#conn = init.conn;
    this.#places = init.places !== undefined && init.places.limit > 0 ? init.places : undefined;
    this.#openReader = init.openReader;
    this.#onReaderRefused = init.onReaderRefused;
    this.#readerIdleMs = init.readerIdleMs ?? READER_IDLE_MS;
    this.residueMode = init.residueMode;
    this.#purgeSnapshotWaitMs = init.purgeSnapshotWaitMs ?? SNAPSHOT_WAIT_MS;
    this.#purgeLockWaitMs = init.purgeLockWaitMs ?? PURGE_LOCK_WAIT_MS;
    this.#rewriteTurnWaitMs = init.rewriteTurnWaitMs ?? REWRITE_TURN_WAIT_MS;
    this.#purgeBeforeStep = init.purgeBeforeStep;
    this.#switchWal = init.switchWal;
    this.#maySwitchWal = init.maySwitchWal;
    this.#budget = init.rewriteBudget ?? new RewriteBudget();
    this.formatVersion = init.formatVersion;
    this.database = init.database;
    this.cell = init.cell;
  }

  /**
   * @internal One statement on the store's connection. A connection that is gone fails the store:
   * `commit_unknown` when the statement was the COMMIT, `connection_lost` for any other, which
   * the database had not committed.
   */
  async _run(
    sql: string,
    params: readonly SqlValue[] | undefined,
    commit = false,
    conn: Connection = this.#conn,
  ) {
    try {
      return await conn.run(sql, params);
    } catch (e) {
      if (e instanceof Gone) {
        if (conn !== this.#conn) this.#readerLost = true;
        else if (this.#state === "open") this.#state = "failed";
      }
      throw storeError(e, commit ? "commit_unknown" : "connection_lost");
    }
  }

  write<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    // Counted against the call that made it (04-contract «Outer errors», `not_applied`). The reads
    // the store keeps go first, in a transaction of their own in the same turn of the queue, so no
    // write transaction comes before the reads made ahead of it (02-architecture §7 «Durability of
    // read_log»); one with `recordReads` keeps none, and nothing is opened for them.
    return countedCommit(
      this.#enqueue(async () => {
        const reads = (f: (tx: Tx) => Promise<void>) => this.#transaction("write", f);
        // The kernel's `flushReads`: the reads alone, all their transactions in this one turn;
        // `fn` is not called, the reads written are the answer.
        if (isReadsFlush(fn)) return (await writeBufferedReads(this, reads)) as T;
        // Failing there, the transaction asked for is not opened: certainly not committed.
        await writeBufferedReads(this, reads).catch((e) => {
          throw markReadsNotWritten(e);
        });
        return this.#transaction("write", fn);
      }),
    );
  }

  /**
   * What the kernel keeps this store's read buffer by, through any proxy or object derived from it
   * (the kernel's `storeIdentity`): its own value, whatever the receiver.
   */
  readonly [STORE_IDENTITY]: object = this;

  /**
   * A read transaction (02-architecture §7 «Connection»): on an idle read-only connection of the
   * tenant's, else on the store's own when it is idle, else on a read-only connection opened for it
   * when the tenant has fewer than `READERS_PER_TENANT` and the process a place; else it waits for
   * the first of them to come free. With no read-only connection to wait for, it is queued on the
   * store's own, as without any.
   */
  read<T>(fn: (tx: ReadTx) => Promise<T>): Promise<T> {
    return this.#readJob("read", fn);
  }

  /**
   * Step ④ of an import (the port's `seal`): under the tenant's lock, with the format checked as
   * for any write, the log's genesis event checked to be its only event, then the seal recorded in
   * `meta` with the import's ID. A seal already there is replaced: the import's own (the step run
   * again) stays as it was; another's (an orphan seal) gives way, so that lifting that one by its ID
   * leaves this import's in place.
   */
  seal(importId: string): Promise<"sealed" | "not_empty"> {
    return this.#enqueue(() =>
      this.#transaction("seal", async (tx) => {
        const tail = await readTail(tx);
        if (tail === undefined || tail.seq !== 1) return "not_empty";
        await tx.query(
          "INSERT INTO meta (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
          [META_KEYS.sealed, importId],
        );
        return "sealed";
      }),
    );
  }

  /**
   * The seal lifted if it records `importId` (the port's `unseal`), under the tenant's lock;
   * nothing when there is none or it is another import's.
   */
  unseal(importId: string): Promise<void> {
    return this.#enqueue(() =>
      this.#transaction("seal", async (tx) => {
        await tx.query("DELETE FROM meta WHERE key = $1 AND value = $2", [
          META_KEYS.sealed,
          importId,
        ]);
      }),
    );
  }

  /**
   * The read records only: no tenant lock, no seal; the format checked (the port's `recordReads`).
   * Given a connection as a read is: it waits for no write (02-architecture §7 «Durability of
   * read_log»).
   */
  recordReads<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.#readJob("reads", fn);
  }

  /**
   * The in-place residue clean-up (02-architecture §7 «How residue is cleaned up»; the kernel port's
   * `purgeResidue`), each statement on the store's connection between the tenant's transactions.
   * Nothing the server says in words is read: whether a step was done is told by the files and the
   * privileges, whether it could keep deleted rows by transaction IDs.
   * The spec's steps:
   * 1. A reference transaction ID, after the deletion committed; a wait, at most a minute, until
   *    nothing older can still see rows (`HORIZON_SOURCES`).
   * 2. Each of `tables` rewritten, its file changed, or the step was skipped for want of a grant.
   * 3. ANALYZE (autovacuum gathers statistics on the content columns too, so the old ones are
   *    replaced), the role first checked to hold MAINTAIN on each table and on pg_statistic.
   * 4. Another reference, after ANALYZE made the old statistics rows dead, and the same wait.
   * 5. pg_statistic rewritten, its file changed.
   * 6. The write-ahead log.
   * 7. `wal_recycle` read before step 1 and after step 6.
   * Both waits done in time: done. A wait that runs out: `snapshot_timeout`; a source that cannot be
   * read: `horizon_unreadable`, never done without it. Each statement waits for its locks at most
   * `PURGE_LOCK_WAIT_MS` (a `VACUUM FULL` behind another session's read holds the tenant's queue):
   * one that runs out, `lock_timeout`, naming the step. A name that is not one of this database's
   * tables is refused before any step runs; a step refused for want of a grant, or skipped for want
   * of one, throws `PurgePermissionError`: the caller does no clean-up in place (`residueMode`).
   */
  async purgeResidue(tables: readonly string[], opts: PurgeOptions = {}): Promise<PurgeOutcome> {
    const names = [...new Set(tables)].sort();
    const known = new Set(
      await this.read(async (tx) =>
        (
          await tx.query<{ name: string }>(
            "SELECT relname AS name FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'",
          )
        ).rows.map((r) => r.name),
      ),
    );
    const unknown = names.filter((t) => !known.has(t));
    if (unknown.length > 0) {
      throw new Error(`purgeResidue: not tables of this database: ${unknown.join(", ")}`);
    }
    if (this.#purging) throw new PurgeRunningError();
    const atOpen = this.residueMode === "in_place" ? [] : this.residueMode.missing;
    const lacking = [...new Set([...atOpen, ...(opts.lacking ?? [])])];
    // The steps on the tenant's own database cannot be done: refused before any, naming all that is
    // missing (02-architecture §7 «A check at startup»).
    if (lacking.includes("pg_maintain")) {
      throw new PurgePermissionError(
        `the residue clean-up cannot be done here: missing ${lacking.join(", ")}`,
        "grants",
        { missing: lacking },
      );
    }
    this.#purging = true;
    this.#purgeSignal = opts.signal;
    try {
      // `wal_recycle` changes with a reload and no statement fails without it: read now, before
      // any step, and again at the end (02-architecture §7 «How residue is cleaned up», step 7).
      if (!lacking.includes("wal_recycle") && !(await this.#walRecycleIsOff()))
        lacking.push("wal_recycle");
      const bounded = lacking.length > 0;
      await this.#roomFor(names, bounded);
      const before = await this.#waitHorizon("wait_snapshots");
      if (before !== undefined) return before;
      await withRewriteTurn(
        async () => {
          // Again in its turn: other tenants' tables were rewritten while it waited.
          const bytes = await this.#roomFor(names, bounded);
          this.#rewriting = true;
          try {
            for (const t of names) await this.#rewrite("rewrite", quotedTable(t));
          } finally {
            this.#rewriting = false;
            if (bounded)
              this.#budget.rewrote(bytes, await this.#checkpoint().catch(() => undefined));
          }
          await this.#mayMaintain(names);
          // Each table's statistics cleared before ANALYZE gathers them again: ANALYZE of a table a
          // deletion emptied writes none, and would leave the old ones live (step 3).
          for (const t of names)
            await this.#purgeStep("clear_statistics", CLEAR_STATISTICS_SQL, [quotedTable(t)]);
          await this.#purgeStep("analyze", "ANALYZE");
        },
        this.#rewriteTurnWaitMs,
        IN_LINE,
        opts.signal,
      );
      const statistics = await this.#waitHorizon("wait_snapshots");
      if (statistics !== undefined) return statistics;
      this.#rewriting = true;
      await this.#rewrite("rewrite_statistics", "pg_catalog.pg_statistic");
      this.#rewriting = false;
      // Its size is in the sum already; the log it wrote ends here.
      if (bounded) this.#budget.rewrote(0, await this.#checkpoint().catch(() => undefined));
      await opts.onDatabaseDone?.();
      if (lacking.length > 0) {
        throw new PurgePermissionError(
          `the residue clean-up leaves the write-ahead log: missing ${lacking.join(", ")}`,
          "grants",
          { missing: lacking },
        );
      }
      await this.#purgeStep("checkpoint", "CHECKPOINT");
      await this.#switchWalStep();
      await this.#purgeStep("checkpoint", "CHECKPOINT");
      await this.#purgeStep("checkpoint", "CHECKPOINT");
      if (!(await this.#walRecycleIsOff())) {
        throw new PurgePermissionError(
          "the instance runs with wal_recycle on: the write-ahead log is not cleaned",
          "wal_recycle",
          { missing: missingAt("wal_recycle") },
        );
      }
      return { ok: true };
    } catch (e) {
      if (e === STOPPED) return { ok: false, why: "stopped" };
      if (e === IN_LINE)
        return { ok: false, why: opts.signal?.aborted === true ? "stopped" : "in_line" };
      if (e instanceof PurgeLockTimeout) return { ok: false, why: "lock_timeout", step: e.step };
      if (e instanceof PurgeHeldBack) return e.outcome;
      if (e instanceof PurgeDiskFull) {
        this.#budget.pause();
        return { ok: false, why: "disk_full", step: e.step };
      }
      if (e instanceof PurgeCutOff) {
        this.#budget.pause();
        return {
          ok: false,
          why: "rewrite_cut_off",
          step: e.step,
          ...(e.sqlState !== undefined ? { sqlState: e.sqlState } : {}),
        };
      }
      throw e;
    } finally {
      this.#purgeSignal = undefined;
      this.#purging = false;
      this.#rewriting = false;
    }
  }

  /**
   * What rewriting `tables` and pg_statistic comes to, in bytes; `PurgeHeldBack` when nothing is
   * rewritten on the cell now, or, with `bounded`, when that is too much at once
   * (./rewrite-budget.ts).
   */
  async #roomFor(tables: readonly string[], bounded: boolean): Promise<number> {
    const waitMs = this.#budget.pausedMs();
    if (waitMs > 0) throw new PurgeHeldBack({ ok: false, why: "server_paused", waitMs });
    if (!bounded) return 0;
    const r = await this.read((tx) =>
      tx.query<{ bytes: string }>(
        `SELECT coalesce(sum(pg_total_relation_size(r::regclass)), 0)::text AS bytes
           FROM jsonb_array_elements_text($1::jsonb) r`,
        [JSON.stringify([...tables.map(quotedTable), "pg_catalog.pg_statistic"])],
      ),
    );
    const bytes = Number(r.rows[0]?.bytes);
    const no = this.#budget.room(bytes, await this.#checkpoint());
    if (no !== undefined) throw new PurgeHeldBack({ ok: false, ...no });
    return bytes;
  }

  /** What the server tells of its last checkpoint: by the log, or by the count, or nothing. */
  async #checkpoint(): Promise<CheckpointRead> {
    const row = async (sql: string) => {
      try {
        return (await this.read((tx) => tx.query<Record<string, string>>(sql))).rows[0];
      } catch (e) {
        // Refused: not to be read by this role, or not there. Anything else is a failure.
        if ((e as { code?: unknown }).code === "query_failed") return undefined;
        throw e;
      }
    };
    const log = await row(
      `SELECT (redo_lsn - '0/0'::pg_lsn)::text AS redo,
              (pg_current_wal_insert_lsn() - '0/0'::pg_lsn)::text AS now
         FROM pg_control_checkpoint()`,
    );
    if (log?.["redo"] != null && log["now"] != null)
      return { by: "log", redo: BigInt(log["redo"]), now: BigInt(log["now"]) };
    const count = await row(
      `SELECT num_done::text AS done,
              (extract(epoch FROM current_setting('checkpoint_timeout')::interval) * 1000)::text AS every
         FROM pg_stat_checkpointer`,
    );
    if (count?.["done"] != null && count["every"] != null)
      return { by: "count", done: Number(count["done"]), everyMs: Number(count["every"]) };
    return { by: "nothing" };
  }

  /**
   * Waits, at most `#purgeSnapshotWaitMs`, until nothing older than a reference taken now can still
   * see rows (`HORIZON_SOURCES`): undefined then. Ran out: `snapshot_timeout`, with those still
   * holding it, for the operator to find (the last look's, each view's oldest first). A source that cannot
   * be read: `horizon_unreadable`, with the view and its SQLSTATE; a connection gone throws.
   */
  async #waitHorizon(step: string): Promise<PurgeOutcome | undefined> {
    const ref = (await this.#purgeStep(step, REFERENCE_XID_SQL, [])).result.rows[0]?.["x"];
    if (typeof ref !== "string") throw new Error("the server gave no reference transaction ID");
    const until = performance.now() + this.#purgeSnapshotWaitMs;
    for (;;) {
      const holders: PurgeHolder[] = [];
      for (const { view, sql } of HORIZON_SOURCES) {
        try {
          const r = await this.#purgeStep(step, sql, [ref]);
          for (const row of r.result.rows) holders.push(holderOf(row));
        } catch (e) {
          // Refused (no privilege on the view, the view revoked or gone): not a connection gone,
          // which throws as any step's does.
          if (e instanceof PurgePermissionError) {
            return { ok: false, why: "horizon_unreadable", view, sqlState: "42501" };
          }
          const { code, sqlState } = e as { code?: unknown; sqlState?: unknown };
          if (code === "query_failed") {
            return {
              ok: false,
              why: "horizon_unreadable",
              view,
              ...(typeof sqlState === "string" ? { sqlState } : {}),
            };
          }
          throw e;
        }
      }
      if (holders.length === 0) return undefined;
      if (performance.now() >= until) return { ok: false, why: "snapshot_timeout", holders };
      await new Promise((f) => setTimeout(f, SNAPSHOT_POLL_MS));
    }
  }

  /**
   * `VACUUM FULL` of `relation`, which writes it to a new file: the same file after it means
   * PostgreSQL skipped it, which it does for want of a grant with only a warning.
   */
  async #rewrite(step: string, relation: string): Promise<void> {
    const node = async () =>
      (
        await this.#purgeStep(step, "SELECT pg_relation_filenode($1::regclass)::text AS f", [
          relation,
        ])
      ).result.rows[0]?.["f"];
    const was = await node();
    // Its ACCESS EXCLUSIVE lock waits for every read holding the table: this process's reads on
    // the read-only connections are let end first, and the new ones wait for it.
    await this.#drainReads(DRAIN_MS);
    try {
      await this.#purgeStep(step, `VACUUM FULL ${relation}`);
    } finally {
      this.#undrain();
    }
    if ((await node()) === was) {
      throw new PurgePermissionError(
        `the role may not run the residue clean-up's ${step}: ${relation} was not rewritten`,
        step,
        { missing: missingAt(step) },
      );
    }
  }

  /**
   * The role may ANALYZE each of `tables` and rewrite pg_statistic (MAINTAIN, which their owner
   * and pg_maintain have): ANALYZE skips a table it may not, with only a warning.
   */
  async #mayMaintain(tables: readonly string[]): Promise<void> {
    const relations = [
      ...tables.map((t) => `public."${t.replaceAll('"', '""')}"`),
      "pg_catalog.pg_statistic",
    ];
    for (const relation of relations) {
      const r = await this.#purgeStep(
        "analyze",
        relation === "pg_catalog.pg_statistic"
          ? `SELECT ${MAY_MAINTAIN_STATISTICS} AS may`
          : "SELECT has_table_privilege(current_user, $1::regclass, 'MAINTAIN') AS may",
        relation === "pg_catalog.pg_statistic" ? [] : [relation],
      );
      if (r.result.rows[0]?.["may"] !== true) {
        throw new PurgePermissionError(
          `the role may not run the residue clean-up's analyze: no MAINTAIN on ${relation}`,
          "analyze",
          { missing: missingAt("analyze") },
        );
      }
    }
  }

  /** Whether the instance runs with `wal_recycle` off, read now. */
  async #walRecycleIsOff(): Promise<boolean> {
    const r = await this.#purgeStep(
      "wal_recycle",
      "SELECT current_setting('wal_recycle') = 'off' AS off",
      [],
    );
    return r.result.rows[0]?.["off"] === true;
  }

  /** What a clean-up run now lacks (the kernel port's `residueLacks`). */
  async residueLacks(): Promise<readonly ResidueGrant[]> {
    const lacking = new Set(this.residueMode === "in_place" ? [] : this.residueMode.missing);
    if (lacking.has("pg_maintain")) return [...lacking];
    const off = await this.read((tx) =>
      tx.query<{ off: boolean }>("SELECT current_setting('wal_recycle') = 'off' AS off"),
    );
    if (off.rows[0]?.off !== true) lacking.add("wal_recycle");
    // Asked only where the answer decides which steps are done.
    if (lacking.size === 0 && (await this.#maySwitchWal?.()) === false)
      lacking.add("pg_switch_wal");
    return [...lacking];
  }

  /**
   * Step 6's `pg_switch_wal()`, in its place between the checkpoints: on the cell's maintenance
   * database (the backend's `switchWal`), else on this store's connection as any step. Refused for
   * want of the grant: `PurgePermissionError`, as any step's; any other failure as a step's.
   */
  async #switchWalStep(): Promise<void> {
    const run = this.#switchWal;
    if (run === undefined) {
      await this.#purgeStep("switch_wal", "SELECT pg_switch_wal()");
      return;
    }
    if (this.#purgeSignal?.aborted === true) throw STOPPED;
    await this.#purgeBeforeStep?.("switch_wal");
    try {
      await run();
    } catch (e) {
      if (e instanceof Refused && e.sqlState === "42501") {
        throw new PurgePermissionError(
          "the role may not run the residue clean-up's switch_wal in the maintenance database",
          "switch_wal",
          { cause: e, missing: missingAt("switch_wal") },
        );
      }
      throw storeError(e, "connection_lost");
    }
  }

  /**
   * One statement of `purgeResidue`, queued between the tenant's transactions, waiting for its
   * locks at most `#purgeLockWaitMs`: the session's `lock_timeout` set for it alone and reset after
   * it, so that the tenant's transactions between two of them wait as they would without it (a
   * `VACUUM` cannot run in a transaction, where `SET LOCAL` would do). Its locks not had in time
   * (SQLSTATE 55P03): `PurgeLockTimeout`, naming the step. Refused for want of a grant (SQLSTATE
   * 42501): `PurgePermissionError`, naming the step. A VACUUM PostgreSQL skips for want of a grant
   * is not refused, only warned of: `#rewrite` tells it by the file.
   */
  async #purgeStep(step: string, sql: string, params?: readonly SqlValue[]) {
    // Stopped: the statement that ran finished, none after it runs.
    if (this.#purgeSignal?.aborted === true) throw STOPPED;
    await this.#purgeBeforeStep?.(step);
    return this.#enqueue(async () => {
      this.#ensureUsable();
      try {
        await this.#conn.run(`SET lock_timeout = '${this.#purgeLockWaitMs}ms'`, undefined);
        try {
          return { result: await this.#conn.run(sql, params) };
        } finally {
          // RESET restores the session's default (the role's, the database's or the startup
          // value), not a value set before the step: no path of this backend sets lock_timeout
          // for the store's session, so the two are the same. One that does would need it read
          // and restored with set_config, as `execBounded` does.
          if (!this.#conn.gone) await this.#conn.run("RESET lock_timeout", undefined);
        }
      } catch (e) {
        if (e instanceof Gone && this.#state === "open") this.#state = "failed";
        // A server that ran out of room for its log stops: it may say so as it goes, or not.
        if (e instanceof Gone && this.#rewriting)
          throw e.sqlState === DISK_FULL
            ? new PurgeDiskFull(step)
            : new PurgeCutOff(step, e.sqlState);
        if (e instanceof Refused && e.sqlState === LOCK_NOT_AVAILABLE)
          throw new PurgeLockTimeout(step);
        if (e instanceof Refused && e.sqlState === DISK_FULL) throw new PurgeDiskFull(step);
        if (e instanceof Refused && e.sqlState === "42501") {
          throw new PurgePermissionError(
            `the role may not run the residue clean-up's ${step}`,
            step,
            { cause: e, missing: missingAt(step) },
          );
        }
        throw storeError(e, "connection_lost");
      }
    });
  }

  async snapshot(): Promise<SnapshotRef> {
    throw new Error("snapshot is not implemented: physical snapshots are not in v1");
  }

  /**
   * False once a connection is gone (the store's own or a read-only one) or the store closed: final
   * (TenantStore).
   */
  get usable(): boolean {
    return this.#state === "open" && !this.#conn.gone && !this.#readerLost;
  }

  /**
   * Ends the connections at once (TenantStore): the statements in flight fail as the connection
   * ending under them does, the transactions in line as on a store whose connection is gone.
   */
  sever(): void {
    if (this.#state === "closed") return;
    // Also when a statement found the store's own gone already (failed), or a close is waiting for
    // the reads in progress (closing): nothing is written to the tenant on any of its connections.
    if (this.#state === "open") this.#state = "failed";
    for (const r of [...this.#readers]) void this.#dropReader(r);
    void this.#conn.end();
    this.#pump();
  }

  /**
   * Closes the read-only connections once their transactions end, those still being opened
   * included, then the store's own (02-architecture §7 «Connection»): resolved with none of them
   * left, so that dropping the database after it is not held up by one of them.
   */
  close(): Promise<void> {
    if (this.#closed) return this.#closed;
    if (this.#state === "open") this.#state = "closing";
    this.#pump();
    this.#closed = Promise.all([
      this.#tail.catch(() => {}),
      ...[...this.#readers].map((r) => r.running.catch(() => {})),
    ]).then(async () => {
      await Promise.all([...this.#readerOpens]);
      await Promise.all([...this.#readers].map((r) => this.#dropReader(r)));
      await this.#conn.end();
      if (this.#state === "closing") this.#state = "closed";
    });
    return this.#closed;
  }

  #enqueue<T>(job: () => Promise<T>): Promise<T> {
    this.#queued++;
    // Counted down as the job ends, before its caller is answered: a read the caller then asks
    // for finds the store's own idle.
    const counted = async (): Promise<T> => {
      try {
        return await job();
      } finally {
        if (--this.#queued === 0) {
          this.#readerRefused = false;
          this.#pump();
        }
      }
    };
    const run = this.#tail.then(counted, counted);
    this.#tail = run.catch(() => {});
    return run;
  }

  /**
   * A read waits in the read line and, at once, in the queue of the store's own connection: it runs
   * on whichever gives it a connection first, a read-only one or its turn there, so it is never
   * worse off than without read-only connections (a write asked after it does not go ahead of it).
   * A read's record goes before the reads waiting in the line: the read it records is answered only
   * once it is written.
   */
  #readJob<T>(mode: "read" | "reads", fn: (tx: Tx) => Promise<T>): Promise<T> {
    if (this.#places === undefined) return this.#enqueue(() => this.#transaction(mode, fn));
    return new Promise<T>((resolve, reject) => {
      const job: ReadJob = {
        mode,
        taken: false,
        run: (conn) => this.#transaction(mode, fn, conn).then(resolve, reject),
      };
      const at = mode === "reads" ? this.#readLine.findIndex((j) => j.mode === "read") : -1;
      if (at === -1) this.#readLine.push(job);
      else this.#readLine.splice(at, 0, job);
      this.#pump();
      if (job.taken) return;
      this.#enqueue(async () => {
        if (job.taken) return TAKEN;
        this.#take(job);
        return this.#transaction(mode, fn);
      }).then((v) => {
        if (v !== TAKEN) resolve(v as T);
      }, reject);
    });
  }

  /** `job` given a connection: out of the read line. */
  #take(job: ReadJob): ReadJob {
    job.taken = true;
    const i = this.#readLine.indexOf(job);
    if (i !== -1) this.#readLine.splice(i, 1);
    return job;
  }

  /**
   * Gives the reads waiting a read-only connection, as many as are free; see `read`. The store's
   * own connection gives them their turns in its queue; with it idle, none is opened.
   */
  #pump(): void {
    while (this.#readLine.length > 0) {
      // Closing, closed, or a connection gone: refused in their turns on the store's own.
      if (this.#state !== "open" || this.#draining) return;
      const idle = [...this.#readers].find((r) => !r.busy);
      if (idle !== undefined) {
        this.#runOn(idle, this.#take(this.#readLine[0] as ReadJob));
        continue;
      }
      if (this.#queued === 0) return;
      if (this.#readers.size + this.#readersOpening < READERS_PER_TENANT && this.#mayOpenReader()) {
        // The read waits for it, or for its turn on the store's own, whichever comes first.
        this.#openOneReader();
      }
      return;
    }
  }

  #mayOpenReader(): boolean {
    return (
      !this.#readerLost &&
      !this.#readerRefused &&
      this.#openReader !== undefined &&
      this.#places?.take(this) === true
    );
  }

  #openOneReader(): void {
    const places = this.#places as ReadConnections;
    this.#readersOpening++;
    const opening = (this.#openReader as () => Promise<Connection>)().then(
      (conn) => {
        this.#readersOpening--;
        if (this.#state !== "open" || this.#readerLost) {
          places.failed();
          this.#pump();
          return conn.end().catch(() => {});
        }
        const r = new Reader(this, conn, (x) => this.#dropReader(x));
        places.opened(r);
        this.#readers.add(r);
        conn.onGone(() => {
          // Gone while idle, or under a transaction: the store is to be opened again.
          this.#readerLost = true;
          if (!r.busy) void this.#dropReader(r);
        });
        this.#idle(r);
        this.#pump();
      },
      (e: unknown) => {
        this.#readersOpening--;
        places.failed();
        this.#readerRefused = true;
        this.#onReaderRefused?.(sqlStateOf(e));
        this.#pump();
      },
    );
    this.#readerOpens.add(opening);
    void opening.finally(() => this.#readerOpens.delete(opening));
  }

  #runOn(r: Reader, job: ReadJob): void {
    r.busy = true;
    if (r.timer !== undefined) clearTimeout(r.timer);
    r.timer = undefined;
    r.running = job.run(r.conn).finally(() => {
      r.busy = false;
      if (r.conn.gone || this.#state !== "open") void this.#dropReader(r);
      else this.#idle(r);
      this.#readerRefused = false;
      for (const f of [...this.#readerDone]) f();
      this.#pump();
    });
  }

  /** Marks `r` idle now, to be closed once idle for `READER_IDLE_MS`. */
  #idle(r: Reader): void {
    r.idleAt = performance.now();
    r.timer = setTimeout(() => this.#dropReader(r), this.#readerIdleMs);
    r.timer.unref?.();
  }

  /** Closes a read-only connection and gives its place back; nothing for one dropped already. */
  #dropReader(r: Reader): Promise<void> {
    if (!this.#readers.delete(r)) return Promise.resolve();
    if (r.timer !== undefined) clearTimeout(r.timer);
    this.#places?.give(r);
    return r.conn.end().catch(() => {});
  }

  /**
   * Holds new reads back from the read-only connections and waits, at most `ms`, for those in
   * progress on them to end (02-architecture §7 «How residue is cleaned up»): for a statement that
   * takes a lock no read may hold beside it. `#undrain` after the statement, whatever it gave.
   */
  async #drainReads(ms: number): Promise<void> {
    this.#draining = true;
    const until = performance.now() + ms;
    while ([...this.#readers].some((r) => r.busy)) {
      const left = until - performance.now();
      if (left <= 0) return;
      await new Promise<void>((done) => {
        const t = setTimeout(finish, left);
        function finish() {
          clearTimeout(t);
          done();
        }
        this.#readerDone.add(finish);
      });
      this.#readerDone.clear();
    }
  }

  #undrain(): void {
    this.#draining = false;
    this.#pump();
  }

  #ensureUsable(): void {
    switch (this.#state) {
      case "open":
        return;
      case "failed":
        throw new PostgresStoreError(
          "connection_lost",
          "the connection to the database is gone; close the store",
        );
      default:
        throw new PostgresStoreError("store_closed", "the store is closed");
    }
  }

  /**
   * Opens the transaction (02-architecture §7 «Processes, the single writer, serial writes»). A read sees one state
   * throughout: its snapshot is taken once, so what another process commits meanwhile does not show
   * between two of its statements. A write takes the tenant's lock. Either then reads, in one
   * statement, the storage format and the seal: a format newer than this store's is refused
   * (format_too_new: this process is older than the storage, and is to be replaced), one older is
   * a defect (a store put back from an older backup goes through the restore flow, stopped); a seal
   * refuses a write (tenant_sealed: an import is in progress), not a read. The read records'
   * transaction (the port's `recordReads`) takes no lock and checks the format as a read does: a
   * read's record is part of the read, so a seal does not refuse it either.
   */
  async #begin(mode: Mode, conn: Connection): Promise<void> {
    await this._run(
      mode === "read"
        ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY"
        : mode === "reads"
          ? "BEGIN ISOLATION LEVEL READ COMMITTED"
          : "BEGIN",
      undefined,
      false,
      conn,
    );
    let rows: readonly { key: string; value: string }[];
    try {
      if (mode === "write" || mode === "seal") await this._run(LOCK_SQL, undefined, false, conn);
      rows = (await this._run(GUARD_SQL, [META_KEYS.storageFormat, META_KEYS.sealed], false, conn))
        .rows as {
        key: string;
        value: string;
      }[];
    } catch (e) {
      if (!conn.gone) await this._run("ROLLBACK", undefined, false, conn).catch(() => {});
      throw e;
    }
    const format = Number(rows.find((r) => r.key === META_KEYS.storageFormat)?.value);
    const refuse = async (e: PostgresStoreError): Promise<never> => {
      await this._run("ROLLBACK", undefined, false, conn).catch(() => {});
      throw e;
    };
    if (format > this.formatVersion) {
      await refuse(
        new PostgresStoreError(
          "format_too_new",
          `storage format ${format} is newer than this version's ${this.formatVersion}`,
        ),
      );
    }
    // Older than opened: put back from an older backup under a running server, which a restore
    // forbids (it is done stopped). A defect, not guessed at.
    if (!(format === this.formatVersion)) {
      await this._run("ROLLBACK", undefined, false, conn).catch(() => {});
      throw new Error(
        `storage format ${String(format)} is not the one this store opened (${this.formatVersion})`,
      );
    }
    if (mode === "write" && rows.some((r) => r.key === META_KEYS.sealed)) {
      await refuse(
        new PostgresStoreError("tenant_sealed", "the tenant is sealed by an import in progress"),
      );
    }
  }

  async #transaction<T>(
    mode: Mode,
    fn: (tx: Tx) => Promise<T>,
    conn: Connection = this.#conn,
  ): Promise<T> {
    this.#ensureUsable();
    await this.#begin(mode, conn);
    const tx = new TxHandle(this, conn);
    let result: T;
    try {
      result = await fn(tx);
    } catch (e) {
      tx.end();
      if (!conn.gone) await this._run("ROLLBACK", undefined, false, conn).catch(() => {});
      throw e;
    }
    tx.end();
    // The connection went away under a statement whose error the callback swallowed.
    if (conn === this.#conn ? this.#state === "failed" : conn.gone) {
      if (conn === this.#conn) this.#ensureUsable();
      throw new PostgresStoreError(
        "connection_lost",
        "the connection to the database is gone; close the store",
      );
    }
    if (tx.failed) {
      // PostgreSQL would turn COMMIT into ROLLBACK silently; make it an error instead.
      await this._run("ROLLBACK", undefined, false, conn).catch(() => {});
      throw new PostgresStoreError(
        "transaction_failed",
        "a statement in this transaction failed; the transaction was rolled back",
      );
    }
    // Only a write's COMMIT leaves anything in doubt when the connection ends under it.
    let done: Awaited<ReturnType<typeof this._run>>;
    try {
      done = await this._run("COMMIT", undefined, mode !== "read", conn);
    } catch (e) {
      // Its outcome not known: told, as a waiter woken for nothing reads again.
      this.#appended.tell(tx);
      throw e;
    }
    if (done.command !== "ROLLBACK") this.#appended.tell(tx);
    if (done.command === "ROLLBACK") {
      // The server answers COMMIT in an aborted transaction with ROLLBACK and no error: a
      // statement failed whose error the callback never waited for.
      throw new PostgresStoreError(
        "transaction_failed",
        "a statement in this transaction failed; the transaction was rolled back",
      );
    }
    return result;
  }
}
