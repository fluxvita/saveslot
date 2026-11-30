// The server mode's control plane (docs/zh-CN/spec/02-architecture.md §5 «控制面存储»: a PostgreSQL
// database of its own, apart from every tenant's): the tenant directory and routing, the
// credentials, and the anchor store (§8) of every tenant. The tables and what their columns mean
// are in §5; the SQL is here.
//
// Every statement goes through a `ControlDb`, a port the host gives (the daemon opens the control
// database): the service holds no driver (§11). Each call of the anchor store is one write
// transaction of the control database, committed before the call returns, and never part of a
// transaction of a tenant's storage: a deletion entry is on disk before the tenant transaction that
// confirms the deletion commits (§8 «持久性要求»).

import {
  type Anchor,
  type AnchorStore,
  AnchorStoreError,
  anchorProblem,
  copyAnchor,
  copyEntry,
  type DeletionEntry,
  EMPTY_ANCHOR,
  entriesProblem,
  entryProblem,
  isCount,
  isName,
  type ReadTx,
  type TenantRef,
  type Tx,
} from "@fluxvita/saveslot-kernel";
import type {
  CredentialEntry,
  PrincipalId,
  ServerControl,
  TenantEntry,
  TenantId,
  UserId,
} from "./control-plane.ts";

/**
 * The control database as the service needs it: read and write transactions, as a tenant's, each
 * committed (or rolled back) before the call returns. Two things are assumed of the opener:
 *
 * - a write runs at READ COMMITTED: two connections' first writes of one tenant then take turns on
 *   its row's lock; at REPEATABLE READ one of them fails with a serialization error instead;
 * - a read sees one snapshot (REPEATABLE READ, read only): an anchor is read by two statements, and
 *   must not be half before and half after another connection's write.
 */
export interface ControlDb {
  read<T>(fn: (tx: ReadTx) => Promise<T>): Promise<T>;
  write<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}

/**
 * The control database's format: `control_meta`'s `format`. 2 adds `tenants.import_holder` (the
 * import holding the tenant, §8) and `control_meta`'s `config_fingerprint` row (§9).
 */
export const CONTROL_FORMAT = 2;

/** The oldest control format this version upgrades: 1, the first, made by 0.1.0. */
export const OLDEST_CONTROL_FORMAT = 1;

/**
 * A step of the control database's upgrade: from format `from` to `from + 1`, its statements run
 * in one transaction whose last statement sets the format (02-architecture §8 «控制面库的升级»).
 * A step only adds: it changes and drops nothing an older version reads, and rewrites no table.
 */
export interface ControlUpgradeStep {
  readonly from: number;
  readonly sql: string;
}

/** The steps, in order: the `n`th takes format `OLDEST_CONTROL_FORMAT + n` to the next. */
export const CONTROL_UPGRADE_STEPS: readonly ControlUpgradeStep[] = [
  // No default: the column is added without rewriting the table; no row holds an import yet.
  { from: 1, sql: "ALTER TABLE tenants ADD COLUMN import_holder text" },
];

const DDL = `
CREATE TABLE control_meta (
  key text PRIMARY KEY,
  value text NOT NULL
);
CREATE TABLE tenants (
  id text PRIMARY KEY,
  owner text NOT NULL UNIQUE,
  cell text NOT NULL,
  database text NOT NULL,
  state text NOT NULL CHECK (state IN ('creating', 'active')),
  staging_database text,
  import_holder text,
  UNIQUE (cell, database),
  UNIQUE (cell, staging_database)
);
CREATE TABLE credentials (
  hash text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('session', 'connection')),
  principal text NOT NULL,
  tenant text NOT NULL REFERENCES tenants (id),
  expires_at text,
  grant_id text
);
CREATE INDEX credentials_principal ON credentials (tenant, principal);
CREATE TABLE anchors (
  tenant text PRIMARY KEY,
  high_water bigint NOT NULL,
  restore_count bigint NOT NULL,
  restore_id text,
  import_id text
);
CREATE TABLE anchor_deletions (
  tenant text NOT NULL REFERENCES anchors (tenant),
  position integer NOT NULL,
  entry text NOT NULL,
  PRIMARY KEY (tenant, position)
);`;

/**
 * Why the control plane refused. Stable codes; messages carry no stored content.
 * - `control_format_mismatch`: the control database is of a format this version does not take: newer
 *   than its, or older than it upgrades.
 * - `control_format_old`: the control database is of an older format this version upgrades, and is
 *   to be upgraded first (`server start` or `server init`, with no other server running).
 * - `control_upgrade_failed`: a step of that upgrade failed; the database is of the format of its
 *   last step done. The error carries the step and the SQLSTATE, not the database's message.
 * - `control_not_initialized`: it has no control plane's tables.
 * - `invalid_credential`: a credential not of its form (a hash not 64 lower-case hex digits, an
 *   expiry not a canonical instant).
 * - `already_exists`: a credential of that hash is there already.
 * - `unknown_tenant`: no tenant of that ID in the directory.
 * - `tenant_taken`: another owner's tenant has that ID, or the database is one a tenant of that cell
 *   has, as its own or as staging.
 * - `invalid_database`: a database name not of a PostgreSQL database's shape, the server's own, or
 *   one ending in `_reconcile` (a tenant's `log.reconcile` scratch database, §3).
 * - `no_staging`: a swap asked of a tenant with no staging database.
 * - `staging_replaced`: a swap asked for one staging database while the directory records another
 *   (an import whose hold was lost, and another's recorded since).
 */
export type ControlPlaneErrorCode =
  | "control_format_mismatch"
  | "control_format_old"
  | "control_upgrade_failed"
  | "control_not_initialized"
  | "oauth_not_initialized"
  | "invalid_credential"
  | "already_exists"
  | "unknown_tenant"
  | "tenant_taken"
  | "invalid_database"
  | "no_staging"
  | "staging_replaced";

export class ControlPlaneError extends Error {
  override readonly name = "ControlPlaneError";
  readonly code: ControlPlaneErrorCode;
  /** `control_upgrade_failed`: the step (`1->2`) and the database's SQLSTATE, when it gave one. */
  readonly step?: string;
  readonly sqlState?: string;
  constructor(
    code: ControlPlaneErrorCode,
    message: string,
    o: { readonly step?: string; readonly sqlState?: string } = {},
  ) {
    super(message);
    this.code = code;
    if (o.step !== undefined) this.step = o.step;
    if (o.sqlState !== undefined) this.sqlState = o.sqlState;
  }
}

/** The advisory lock initializations take turns on: two processes starting at once. */
export const INIT_LOCK = 0x5ab05107;
/**
 * The advisory lock the directory's writes of database names take turns on: a name is looked for
 * among the tenants' databases and staging databases, then written, and two such writes at once
 * must not both find it free (READ COMMITTED sees no row another has not committed).
 */
const NAMES_LOCK = 0x5ab05108;

/**
 * A database's name as the PostgreSQL backend takes it: the same as store-postgres's
 * DATABASE_NAME, which this package may not import (02-architecture §11); a test compares the two.
 */
export const DATABASE_NAME = /^[a-z][a-z0-9_]{0,62}$/;
/** The server's own databases: never a tenant's. */
const SERVER_DATABASES: ReadonlySet<string> = new Set(["postgres", "template0", "template1"]);
/** The suffix of a tenant's `log.reconcile` scratch database (02-architecture §3): never a tenant's. */
export const SCRATCH_SUFFIX = "_reconcile";

function checkDatabase(name: string): void {
  if (!DATABASE_NAME.test(name) || SERVER_DATABASES.has(name) || name.endsWith(SCRATCH_SUFFIX)) {
    throw new ControlPlaneError(
      "invalid_database",
      `${JSON.stringify(name)} is not a tenant's database`,
    );
  }
}

/** A tenant of that cell has that database, as its own or as staging (`but` left out of the latter). */
async function databaseTaken(
  tx: ReadTx,
  cell: string,
  database: string,
  but: TenantId | null,
): Promise<boolean> {
  const r = await tx.query(
    `SELECT 1 FROM tenants WHERE cell = $1
       AND (database = $2 OR (staging_database = $2 AND id IS DISTINCT FROM $3))`,
    [cell, database, but],
  );
  return r.rows.length > 0;
}

const HASH = /^[0-9a-f]{64}$/;
/** An instant as `Date.prototype.toISOString` writes it. */
export const isInstant = (v: string): boolean =>
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v) &&
  !Number.isNaN(Date.parse(v)) &&
  new Date(v).toISOString() === v;

const sqlStateOf = (e: unknown): string | undefined =>
  (e as { sqlState?: unknown })?.sqlState as string | undefined;

/** The control database's format, as `control_meta` records it; undefined when not a number. */
async function formatOf(tx: ReadTx): Promise<number | undefined> {
  const f = await tx.query<{ value: string }>(
    "SELECT value FROM control_meta WHERE key = 'format'",
  );
  const v = f.rows[0]?.value;
  return v !== undefined && /^[1-9][0-9]{0,8}$/.test(v) ? Number(v) : undefined;
}

/** Refuses a format other than this version's: an older one it upgrades as `control_format_old`. */
function refuseFormat(format: number | undefined): void {
  if (format === CONTROL_FORMAT) return;
  if (format !== undefined && format >= OLDEST_CONTROL_FORMAT && format < CONTROL_FORMAT) {
    throw new ControlPlaneError(
      "control_format_old",
      `the control database's format ${format} is to be upgraded to ${CONTROL_FORMAT} first`,
    );
  }
  throw new ControlPlaneError(
    "control_format_mismatch",
    `the control database's format is not ${CONTROL_FORMAT}`,
  );
}

async function checkFormat(tx: ReadTx): Promise<void> {
  refuseFormat(await formatOf(tx));
}

/** What an upgrade of the control database tells as it goes (02-architecture §8 «控制面库的升级»). */
export type ControlUpgradeEvent =
  | { readonly event: "control_upgrading"; readonly from: number; readonly to: number }
  | { readonly event: "control_upgrade_step"; readonly step: string }
  | { readonly event: "control_upgraded"; readonly from: number; readonly to: number };

/**
 * Upgrades a control database of an older format to this version's, step by step: each step one
 * transaction under `INIT_LOCK`, the format read again under it first (a step another process did
 * is skipped), the format set by its last statement. A step that fails leaves the format of the
 * last step done; the next run goes on from there. The caller holds the server lock alone
 * (06-cli §4.1): no server of an older version runs meanwhile. Nothing to do: nothing told.
 */
export async function upgradeControlPlane(
  db: ControlDb,
  onEvent: (e: ControlUpgradeEvent) => void = () => {},
): Promise<void> {
  const start = await db.read(async (tx) => ((await hasControlMeta(tx)) ? formatOf(tx) : null));
  // No tables, or this version's format, or one not upgraded here: left to the check that follows.
  if (
    start === null ||
    start === undefined ||
    start === CONTROL_FORMAT ||
    start < OLDEST_CONTROL_FORMAT ||
    start > CONTROL_FORMAT
  ) {
    return;
  }
  onEvent({ event: "control_upgrading", from: start, to: CONTROL_FORMAT });
  for (const step of CONTROL_UPGRADE_STEPS) {
    if (step.from < start) continue;
    const name = `${step.from}->${step.from + 1}`;
    onEvent({ event: "control_upgrade_step", step: name });
    try {
      await db.write(async (tx) => {
        await tx.query("SELECT pg_advisory_xact_lock($1)", [INIT_LOCK]);
        const now = await formatOf(tx);
        if (now !== step.from) {
          // Done by another meanwhile; anything else is not this step's to judge.
          if (now !== undefined && now > step.from && now <= CONTROL_FORMAT) return;
          refuseFormat(now);
        }
        await tx.exec(step.sql);
        await tx.query("UPDATE control_meta SET value = $1 WHERE key = 'format'", [
          String(step.from + 1),
        ]);
      });
    } catch (e) {
      if (e instanceof ControlPlaneError) throw e;
      const sqlState = sqlStateOf(e);
      throw new ControlPlaneError(
        "control_upgrade_failed",
        `step ${name} of the control database's upgrade failed${sqlState !== undefined ? ` (SQLSTATE ${sqlState})` : ""}`,
        { step: name, ...(sqlState !== undefined ? { sqlState } : {}) },
      );
    }
  }
  onEvent({ event: "control_upgraded", from: start, to: CONTROL_FORMAT });
}

/**
 * Whether `control_meta` is there, in a schema of the search path, as an unqualified name finds it.
 * Read from the catalog with this statement's snapshot, not with `to_regclass`: that answers from
 * the connection's catalog cache, which can keep a "no such table" from an earlier lookup (a
 * refused `openControlPlane`, say) after another process made the tables while this one waited for
 * `INIT_LOCK`.
 */
async function hasControlMeta(tx: ReadTx): Promise<boolean> {
  const r = await tx.query<{ ok: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = ANY (current_schemas(false)) AND c.relname = 'control_meta'
     ) AS ok`,
  );
  return r.rows[0]?.ok === true;
}

/**
 * Makes the control database's tables and records its format; on a database that has them, checks
 * the format and does nothing more, so that running it again is safe, and two processes running it
 * at once take turns. With `upgrade` (the caller holds the server lock alone), a control database
 * of an older format is upgraded first; without, it is refused (`control_format_old`). Gives the
 * control plane over it.
 */
export async function initControlPlane(
  db: ControlDb,
  o: {
    readonly upgrade?: boolean;
    readonly onEvent?: (e: ControlUpgradeEvent) => void;
  } = {},
): Promise<ServerControlPlane> {
  if (o.upgrade === true) await upgradeControlPlane(db, o.onEvent);
  await db.write(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [INIT_LOCK]);
    if (!(await hasControlMeta(tx))) {
      await tx.exec(DDL);
      await tx.query("INSERT INTO control_meta (key, value) VALUES ('format', $1)", [
        String(CONTROL_FORMAT),
      ]);
      return;
    }
    await checkFormat(tx);
  });
  return ServerControlPlane.over(db);
}

/** The control plane over a control database `initControlPlane` made; its format checked first. */
export async function openControlPlane(db: ControlDb): Promise<ServerControlPlane> {
  await db.read(async (tx) => {
    if (!(await hasControlMeta(tx))) {
      throw new ControlPlaneError("control_not_initialized", "the control database has no tables");
    }
    await checkFormat(tx);
  });
  return ServerControlPlane.over(db);
}

interface TenantRow {
  id: string;
  owner: string;
  cell: string;
  database: string;
  state: "creating" | "active";
  staging_database: string | null;
  import_holder: string | null;
}

const tenantEntry = (r: TenantRow): TenantEntry => ({
  id: r.id as TenantId,
  owner: r.owner as UserId,
  ref: { kind: "postgres", cell: r.cell, database: r.database },
  state: r.state,
  ...(r.staging_database === null ? {} : { staging: r.staging_database }),
  ...(r.import_holder === null || r.import_holder === undefined
    ? {}
    : { importHolder: r.import_holder }),
});

/**
 * ① of an import in `tx`: `database` recorded as the tenant's staging database, never one a tenant
 * of its cell has (§5 `tenants`). A transaction of the caller's own, so that an import holder can
 * confirm its hold in it first (./import-holders.ts).
 */
export async function setStagingIn(tx: Tx, id: TenantId, database: string): Promise<void> {
  checkDatabase(database);
  await tx.query("SELECT pg_advisory_xact_lock($1)", [NAMES_LOCK]);
  const t = await tx.query<{ cell: string }>("SELECT cell FROM tenants WHERE id = $1", [id]);
  if (t.rows[0] === undefined) throw new ControlPlaneError("unknown_tenant", `no tenant ${id}`);
  // An import writes into its staging database before the swap: never a database in use.
  if (await databaseTaken(tx, t.rows[0].cell, database, id)) {
    throw new ControlPlaneError("tenant_taken", "the database is a tenant's of that cell");
  }
  await tx.query("UPDATE tenants SET staging_database = $2 WHERE id = $1", [id, database]);
}

/**
 * ⑤ of an import in `tx`: the tenant's staging database and its database exchanged (§8), the one
 * replaced recorded as staging until it is dropped. A transaction of the caller's own, so that an
 * import holder can confirm its hold in it first (./import-holders.ts). Given `expected`, the
 * import's own staging database: another recorded in its place is `staging_replaced`, nothing
 * swapped.
 */
export async function swapInStagingIn(tx: Tx, id: TenantId, expected?: string): Promise<void> {
  await tx.query("SELECT pg_advisory_xact_lock($1)", [NAMES_LOCK]);
  const clash = await tx.query(
    `SELECT 1 FROM tenants t JOIN tenants o ON o.cell = t.cell AND o.id <> t.id
       WHERE t.id = $1 AND o.database = t.staging_database`,
    [id],
  );
  if (clash.rows.length > 0) {
    throw new ControlPlaneError("tenant_taken", "the staging database is another tenant's");
  }
  const r = await tx.query(
    // The two exchanged: the database replaced stays recorded until it is dropped.
    `UPDATE tenants SET database = staging_database, staging_database = database
       WHERE id = $1 AND staging_database IS NOT NULL
         AND ($2::text IS NULL OR staging_database = $2) RETURNING id`,
    [id, expected ?? null],
  );
  if (r.rows.length > 0) return;
  const t = await tx.query<{ staging_database: string | null }>(
    "SELECT staging_database FROM tenants WHERE id = $1",
    [id],
  );
  const row = t.rows[0];
  if (row === undefined) throw new ControlPlaneError("unknown_tenant", "no such tenant");
  if (row.staging_database === null) {
    throw new ControlPlaneError("no_staging", "the tenant has no staging database");
  }
  throw new ControlPlaneError("staging_replaced", "another staging database is recorded");
}

/**
 * The anchor store over `db`: the server's own is the control plane's `anchors`; an
 * import holder gives one whose writes confirm its hold first (./import-holders.ts), for ④'s marker.
 */
export function controlAnchorsOn(db: ControlDb): AnchorStore {
  return new ControlAnchorStore(db);
}

/**
 * The server mode's control plane over the control database. Had only from `initControlPlane` or
 * `openControlPlane`, which check the database's format first.
 */
export class ServerControlPlane implements ServerControl {
  readonly #db: ControlDb;
  readonly anchors: AnchorStore;

  private constructor(db: ControlDb) {
    this.#db = db;
    this.anchors = new ControlAnchorStore(db);
  }

  /** @internal Over a control database whose format was checked. */
  static over(db: ControlDb): ServerControlPlane {
    return new ServerControlPlane(db);
  }

  async tenant(id: TenantId): Promise<TenantEntry | undefined> {
    const r = await this.#db.read((tx) =>
      tx.query<TenantRow>(
        "SELECT id, owner, cell, database, state, staging_database, import_holder FROM tenants WHERE id = $1",
        [id],
      ),
    );
    return r.rows[0] === undefined ? undefined : tenantEntry(r.rows[0]);
  }

  async tenantOf(owner: UserId): Promise<TenantEntry | undefined> {
    const r = await this.#db.read((tx) =>
      tx.query<TenantRow>(
        "SELECT id, owner, cell, database, state, staging_database, import_holder FROM tenants WHERE owner = $1",
        [owner],
      ),
    );
    return r.rows[0] === undefined ? undefined : tenantEntry(r.rows[0]);
  }

  async registerTenant(e: {
    readonly id: TenantId;
    readonly owner: UserId;
    readonly ref: TenantRef;
  }): Promise<TenantEntry> {
    if (e.ref.kind !== "postgres") throw new Error("a server tenant's storage is a database");
    const { cell, database } = e.ref;
    checkDatabase(database);
    return this.#db.write(async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock($1)", [NAMES_LOCK]);
      const own = await tx.query<TenantRow>(
        "SELECT id, owner, cell, database, state, staging_database, import_holder FROM tenants WHERE owner = $1",
        [e.owner],
      );
      if (own.rows[0] !== undefined) return tenantEntry(own.rows[0]);
      // Another tenant's staging database is not in the unique constraint on databases.
      if (await databaseTaken(tx, cell, database, null)) {
        throw new ControlPlaneError("tenant_taken", "the database is another tenant's");
      }
      // An owner, an ID or a database taken: nothing inserted. The owner's row is then its tenant;
      // none means the ID or the database is another owner's.
      await tx.query(
        `INSERT INTO tenants (id, owner, cell, database, state) VALUES ($1, $2, $3, $4, 'creating')
           ON CONFLICT DO NOTHING`,
        [e.id, e.owner, cell, database],
      );
      const r = await tx.query<TenantRow>(
        "SELECT id, owner, cell, database, state, staging_database, import_holder FROM tenants WHERE owner = $1",
        [e.owner],
      );
      if (r.rows[0] === undefined) {
        throw new ControlPlaneError("tenant_taken", "the tenant ID or database is another's");
      }
      return tenantEntry(r.rows[0]);
    });
  }

  async activateTenant(id: TenantId): Promise<void> {
    await this.#updateTenant(id, "UPDATE tenants SET state = 'active' WHERE id = $1 RETURNING id", [
      id,
    ]);
  }

  async setStaging(id: TenantId, database: string | null): Promise<void> {
    if (database === null) {
      await this.#updateTenant(
        id,
        "UPDATE tenants SET staging_database = NULL WHERE id = $1 RETURNING id",
        [id],
      );
      return;
    }
    checkDatabase(database);
    await this.#db.write((tx) => setStagingIn(tx, id, database));
  }

  async forgetStaging(id: TenantId, database: string): Promise<void> {
    await this.#db.write((tx) =>
      tx.query(
        "UPDATE tenants SET staging_database = NULL WHERE id = $1 AND staging_database = $2",
        [id, database],
      ),
    );
  }

  async swapInStaging(id: TenantId): Promise<void> {
    await this.#db.write((tx) => swapInStagingIn(tx, id));
  }

  /** Runs an UPDATE of one tenant's row, `RETURNING id`; refuses a tenant not there. */
  async #updateTenant(
    id: TenantId,
    sql: string,
    params: readonly (string | null)[],
  ): Promise<void> {
    await this.#db.write(async (tx) => {
      const r = await tx.query(sql, params);
      if (r.rows.length === 0) throw new ControlPlaneError("unknown_tenant", `no tenant ${id}`);
    });
  }

  async credential(hash: string): Promise<CredentialEntry | undefined> {
    const r = await this.#db.read((tx) =>
      tx.query<{
        kind: "session" | "connection";
        principal: string;
        tenant: string;
        expires_at: string | null;
        grant_id: string | null;
      }>("SELECT kind, principal, tenant, expires_at, grant_id FROM credentials WHERE hash = $1", [
        hash,
      ]),
    );
    const row = r.rows[0];
    if (row === undefined) return undefined;
    return {
      hash,
      kind: row.kind,
      principal: row.principal as PrincipalId,
      tenant: row.tenant as TenantId,
      ...(row.expires_at === null ? {} : { expiresAt: row.expires_at }),
      ...(row.grant_id === null ? {} : { grant: row.grant_id }),
    };
  }

  async putCredential(e: CredentialEntry): Promise<void> {
    if (!HASH.test(e.hash)) {
      throw new ControlPlaneError("invalid_credential", "a hash is 64 lower-case hex digits");
    }
    if (e.expiresAt !== undefined && !isInstant(e.expiresAt)) {
      throw new ControlPlaneError("invalid_credential", "an expiry is a canonical instant");
    }
    try {
      await this.#db.write((tx) =>
        tx.query(
          `INSERT INTO credentials (hash, kind, principal, tenant, expires_at, grant_id)
             VALUES ($1, $2, $3, $4, $5, $6)`,
          [e.hash, e.kind, e.principal, e.tenant, e.expiresAt ?? null, e.grant ?? null],
        ),
      );
    } catch (err) {
      const state = sqlStateOf(err);
      if (state === "23505") {
        throw new ControlPlaneError("already_exists", "a credential of that hash is there");
      }
      if (state === "23503") throw new ControlPlaneError("unknown_tenant", "no such tenant");
      throw err;
    }
  }

  async removeCredentials(
    tenant: TenantId,
    principals: ReadonlySet<PrincipalId>,
    opts: { readonly kind?: "session" | "connection" } = {},
  ): Promise<number> {
    const list: string[] = [...principals];
    if (list.length === 0) return 0;
    const params = [tenant, ...list, ...(opts.kind === undefined ? [] : [opts.kind])];
    const ofKind = opts.kind === undefined ? "" : ` AND kind = $${list.length + 2}`;
    return this.#db.write(async (tx) => {
      const r = await tx.query<{ n: number }>(
        `WITH gone AS (DELETE FROM credentials WHERE tenant = $1 AND principal IN (${list
          .map((_, i) => `$${i + 2}`)
          .join(", ")})${ofKind} RETURNING 1) SELECT count(*)::int AS n FROM gone`,
        params,
      );
      return Number(r.rows[0]?.n ?? 0);
    });
  }
}

interface AnchorRow {
  high_water: number | string | bigint;
  restore_count: number | string | bigint;
  restore_id: string | null;
  import_id: string | null;
}

const corrupt = (what: string) => new AnchorStoreError("corrupt", `control anchor store: ${what}`);

const reject = (what: string): Promise<never> =>
  Promise.reject(new AnchorStoreError("invalid_entry", `not a valid ${what}`));

const notInProgress = (what: string, current: string | undefined) =>
  new AnchorStoreError(
    "not_in_progress",
    current === undefined ? `no ${what} in progress` : `another ${what} is in progress`,
  );

/**
 * The anchor store in the control database: `anchors` holds a tenant's high water, restore count
 * and markers; `anchor_deletions` its entries, in order. Each operation reads the tenant's anchor
 * under its row's lock, makes the change the port defines (as the file implementation does), and
 * writes the anchor back, in one transaction.
 */
class ControlAnchorStore implements AnchorStore {
  readonly #db: ControlDb;

  constructor(db: ControlDb) {
    this.#db = db;
  }

  async #load(tx: ReadTx, tenant: TenantId, lock: boolean): Promise<Anchor> {
    const row = await tx.query<AnchorRow>(
      `SELECT high_water, restore_count, restore_id, import_id FROM anchors WHERE tenant = $1${
        lock ? " FOR UPDATE" : ""
      }`,
      [tenant],
    );
    const a = row.rows[0];
    if (a === undefined) return EMPTY_ANCHOR;
    const entries = await tx.query<{ entry: string }>(
      "SELECT entry FROM anchor_deletions WHERE tenant = $1 ORDER BY position",
      [tenant],
    );
    let deletions: unknown[];
    try {
      deletions = entries.rows.map((r) => JSON.parse(r.entry) as unknown);
    } catch {
      throw corrupt("a deletion entry is not JSON");
    }
    const anchor = {
      deletions,
      highWater: Number(a.high_water),
      restoreCount: Number(a.restore_count),
      ...(a.restore_id === null ? {} : { restoreInProgress: a.restore_id }),
      ...(a.import_id === null ? {} : { importInProgress: a.import_id }),
    };
    const p = anchorProblem(anchor);
    if (p !== undefined) throw corrupt(`a tenant's anchor: ${p}`);
    return copyAnchor(anchor as Anchor);
  }

  async #save(tx: Tx, tenant: TenantId, a: Anchor): Promise<void> {
    await tx.query(
      `INSERT INTO anchors (tenant, high_water, restore_count, restore_id, import_id)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (tenant) DO UPDATE SET high_water = EXCLUDED.high_water,
           restore_count = EXCLUDED.restore_count, restore_id = EXCLUDED.restore_id,
           import_id = EXCLUDED.import_id`,
      [
        tenant,
        a.highWater,
        a.restoreCount,
        a.restoreInProgress ?? null,
        a.importInProgress ?? null,
      ],
    );
    await tx.query("DELETE FROM anchor_deletions WHERE tenant = $1", [tenant]);
    for (const [i, e] of a.deletions.entries()) {
      await tx.query("INSERT INTO anchor_deletions (tenant, position, entry) VALUES ($1, $2, $3)", [
        tenant,
        i,
        JSON.stringify(e),
      ]);
    }
  }

  /** Reads the tenant's anchor under lock, applies `change`, writes it when it gives a new one. */
  #update<T>(tenant: TenantId, change: (a: Anchor) => { anchor?: Anchor; result: T }): Promise<T> {
    if (!isName(tenant)) return reject("tenant ID");
    return this.#db.write(async (tx) => {
      // The row is made first, so that two first writes of a tenant take turns on its lock.
      await tx.query(
        `INSERT INTO anchors (tenant, high_water, restore_count) VALUES ($1, 0, 0)
           ON CONFLICT (tenant) DO NOTHING`,
        [tenant],
      );
      const { anchor, result } = change(await this.#load(tx, tenant, true));
      if (anchor !== undefined) await this.#save(tx, tenant, anchor);
      return result;
    });
  }

  read(tenant: TenantId): Promise<Anchor> {
    if (!isName(tenant)) return reject("tenant ID");
    return this.#db.read((tx) => this.#load(tx, tenant, false));
  }

  putDeletion(tenant: TenantId, entry: DeletionEntry): Promise<void> {
    const p = entryProblem(entry);
    if (p !== undefined) return reject(`deletion entry: ${p}`);
    const e = copyEntry(entry);
    return this.#update(tenant, (a) => {
      const i = a.deletions.findIndex((x) => x.deletion === e.deletion);
      const deletions = i < 0 ? [...a.deletions, e] : a.deletions.with(i, e);
      return { anchor: { ...a, deletions }, result: undefined };
    });
  }

  removeDeletion(tenant: TenantId, deletion: string): Promise<void> {
    return this.#update(tenant, (a) =>
      a.deletions.some((x) => x.deletion === deletion)
        ? {
            anchor: { ...a, deletions: a.deletions.filter((x) => x.deletion !== deletion) },
            result: undefined,
          }
        : { result: undefined },
    );
  }

  advanceHighWater(tenant: TenantId, seq: number): Promise<void> {
    if (!isCount(seq)) return reject("high water mark");
    return this.#update(tenant, (a) =>
      seq > a.highWater
        ? { anchor: { ...a, highWater: seq }, result: undefined }
        : { result: undefined },
    );
  }

  beginRestore(tenant: TenantId, restore: string): Promise<Anchor> {
    if (!isName(restore)) return reject("restore ID");
    return this.#update(tenant, (a) => {
      if (a.restoreInProgress !== undefined) return { result: copyAnchor(a) };
      const next = { ...a, restoreInProgress: restore, restoreCount: a.restoreCount + 1 };
      return { anchor: next, result: copyAnchor(next) };
    });
  }

  endRestore(tenant: TenantId, restore: string, highWater: number): Promise<void> {
    if (!isCount(highWater)) return reject("high water mark");
    return this.#update(tenant, (a) => {
      if (a.restoreInProgress !== restore) throw notInProgress("restore", a.restoreInProgress);
      const { restoreInProgress: _, ...rest } = a;
      return {
        anchor: { ...rest, highWater: Math.max(a.highWater, highWater) },
        result: undefined,
      };
    });
  }

  beginImport(tenant: TenantId, importId: string): Promise<void> {
    if (!isName(importId)) return reject("import ID");
    return this.#update(tenant, (a) => {
      if (
        a.deletions.length > 0 ||
        a.restoreCount !== 0 ||
        a.restoreInProgress !== undefined ||
        a.importInProgress !== undefined
      ) {
        throw new AnchorStoreError("import_refused", "the anchor is not empty");
      }
      return { anchor: { ...a, importInProgress: importId }, result: undefined };
    });
  }

  endImport(
    tenant: TenantId,
    importId: string,
    r: {
      readonly deletions: readonly DeletionEntry[];
      readonly highWater: number;
      readonly restoreCount: number;
    },
  ): Promise<void> {
    const p = entriesProblem(r.deletions);
    if (p !== undefined) return reject(`deletion entries${p.startsWith("[") ? "" : ": "}${p}`);
    if (!isCount(r.highWater)) return reject("high water mark");
    if (!isCount(r.restoreCount)) return reject("restore count");
    const deletions = r.deletions.map(copyEntry);
    return this.#update(tenant, (a) => {
      if (a.importInProgress !== importId) throw notInProgress("import", a.importInProgress);
      const { importInProgress: _, ...rest } = a;
      return {
        anchor: {
          ...rest,
          deletions,
          highWater: Math.max(a.highWater, r.highWater),
          restoreCount: r.restoreCount,
        },
        result: undefined,
      };
    });
  }

  abortImport(tenant: TenantId, importId: string): Promise<void> {
    return this.#update(tenant, (a) => {
      if (a.importInProgress === undefined) return { result: undefined };
      if (a.importInProgress !== importId) throw notInProgress("import", a.importInProgress);
      const { importInProgress: _, ...rest } = a;
      return { anchor: rest, result: undefined };
    });
  }
}
