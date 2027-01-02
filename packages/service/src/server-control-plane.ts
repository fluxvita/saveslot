// The server mode's control plane (docs/zh-CN/spec/02-architecture.md §5 «Control-plane storage»: a PostgreSQL
// database of its own, apart from every tenant's): the tenant directory and routing, the
// credentials, and the anchor store (§8) of every tenant. The tables and what their columns mean
// are in §5; the SQL is here.
//
// Every statement goes through a `ControlDb`, a port the host gives (the daemon opens the control
// database): the service holds no driver (§11). Each call of the anchor store is one write
// transaction of the control database, committed before the call returns, and never part of a
// transaction of a tenant's storage: a deletion entry is on disk before the tenant transaction that
// confirms the deletion commits (§8 «Durability requirement»).

import {
  type Anchor,
  type AnchorStore,
  AnchorStoreError,
  anchorProblem,
  copyAnchor,
  copyEntry,
  copyPrincipalEntry,
  type DeletionEntry,
  EMPTY_ANCHOR,
  entriesProblem,
  entryProblem,
  isCount,
  isName,
  MAX_HOLD_MS,
  newerEntry,
  type PrincipalEntry,
  principalEntriesProblem,
  type ReadTx,
  type TenantRef,
  type Tx,
  withPrincipals,
} from "@fluxvita/saveslot-kernel";
import { ARTIFACT_LINKS } from "./artifact-links-table.ts";
import type { ArtifactRegister } from "./artifact-register.ts";
import { countDeletionChange, serverArtifactRegister } from "./artifact-register-server.ts";
import { ARTIFACT_SHARE_INDEX, SHARES_BY_EMAIL } from "./artifact-share-index.ts";
import { artifactShareRows } from "./artifacts/share-index.ts";
import type {
  ArtifactShareRows,
  CredentialEntry,
  DeletionDeclared,
  DeletionWaiting,
  PrincipalId,
  ServerControl,
  TenantEntry,
  TenantId,
  TenantNaming,
  UnconfirmedReason,
  UserId,
} from "./control-plane.ts";
import {
  formatState,
  hasControlMeta,
  refusalOf,
  type TableFormat,
  type TableFormatError,
  type UpgradeStep,
} from "./control-tables.ts";
import { INVITATION_TABLES, TENANT_NAME_COLUMN } from "./invitation-tables.ts";
import { tenantNaming } from "./tenant-names.ts";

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
  /**
   * Where the connection under it can be replaced (the server's, across a break): which one is
   * current, changing each time it is, undefined while there is none. Absent: never replaced.
   */
  readonly connection?: number | undefined;
}

/**
 * The control database's format: `control_meta`'s `format`. 2 adds `tenants.import_holder` (the
 * import holding the tenant, §8) and `control_meta`'s `config_fingerprint` row (§9); 3 indexes
 * `credentials` by the authorization a credential came from (voiding one deletes them by it); 4
 * adds `control_meta`'s `server_generation` row (§7 «Break of the control database»), indexes `anchor_deletions`
 * by the due time of the entries still pending (the due-time scan, 02-architecture «Background tasks»), and
 * adds `anchor_principals`, the anchor's connection state (03-deletion «Connection state»). 5 adds
 * `anchor_artifacts` and `anchor_artifact_deletions`, the Artifact deletion register
 * (12-artifacts/04-lifecycle §2), both empty: it only adds. 6 adds what a whole tenant's deletion
 * keeps (02-architecture §9 «Deleting a whole tenant (server mode)»): `tenants`' deletion columns and its three
 * deletion states, `deleted_tenants`, `tenant_deletion_keys`; and the due-time index covers the
 * entries `intent` too. 7 adds the names of a tenant and of its user, and the invitations to other
 * accounts (§9 «Inviting and confirming»). 8 adds shares given to an email address, the Artifacts'
 * links, and the anchor's deletion count (12-artifacts/06-sharing, 07-public-links).
 */
export const CONTROL_FORMAT = 8;

/**
 * The row format 4 adds, at 0: the same statement where the tables are made and where they upgrade.
 * A holder of the lock alone raises the generation before upgrading (`raiseServerGeneration`), so
 * the row may be there already, raised: kept.
 */
const SERVER_GENERATION_ROW =
  "INSERT INTO control_meta (key, value) VALUES ('server_generation', '0') ON CONFLICT (key) DO NOTHING";

/**
 * The tenant states' CHECK: added `NOT VALID` where the tables are made as where they upgrade, so
 * that both have the one constraint (an upgrade swaps the older, narrower one for it without a scan
 * of the table, 02-architecture §8 «The control database's upgrade»: every row an older version wrote satisfies it).
 */
const TENANT_STATES = `ALTER TABLE tenants ADD CONSTRAINT tenants_state
  CHECK (state IN ('creating', 'active', 'deleting', 'purging', 'unconfirmed')) NOT VALID`;

/**
 * A whole tenant's deletion (§5 `tenants`, §9 «Deleting a whole tenant (server mode)»): the directory row's
 * columns, none of them with a default (no table rewritten), empty while no deletion is in progress
 * but for the last withdrawal's; the minimal record each deletion leaves; the idempotency keys.
 */
const DELETION_COLUMNS = [
  "deletion text",
  "deletion_started_at text",
  "deletion_due_at text",
  "deletion_prior text",
  "deletion_no_meta boolean",
  "deletion_unconfirmed text",
  "deletion_server text",
  "deletion_waiting text",
  "deletion_declared text",
  "withdrawn_deletion text",
  "withdrawn_at text",
];
const DELETION_TABLES = `
CREATE TABLE deleted_tenants (
  deletion text PRIMARY KEY,
  tenant text NOT NULL,
  started_at text NOT NULL,
  completed_at text,
  residue text,
  declared text,
  no_meta boolean,
  prior text
);
CREATE INDEX deleted_tenants_tenant ON deleted_tenants (tenant);
CREATE TABLE tenant_deletion_keys (
  key_hash text PRIMARY KEY,
  deletion text NOT NULL
);`;

/** The index format 3 adds: the same statement where the tables are made and where they upgrade. */
const CREDENTIALS_GRANT_INDEX = "CREATE INDEX credentials_grant ON credentials (grant_id)";

/**
 * The index format 4 adds too: the registry entries still pending, by their due time, for the scan
 * that carries out the deletions that fall due across tenants (format 6 makes it again, wider:
 * `ANCHOR_DELETIONS_DUE_INDEX`). The due time is a canonical instant
 * (the kernel writes `toISOString()`), so ordering it as text orders the instants. Both functions in
 * the expression are immutable (`jsonb_in`, `jsonb_object_field_text`).
 */
const ANCHOR_DELETIONS_DUE_INDEX_4 =
  "CREATE INDEX anchor_deletions_due ON anchor_deletions (((entry::jsonb ->> 'dueAt'))) WHERE entry::jsonb ->> 'state' = 'pending'";
/**
 * As format 6 has it: the entries `intent` too, whose confirmation's process can be gone since its
 * commit, and which the scan is to find as well (03-deletion «The deletion register: restoring a
 * backup does not bring deletions back»). The same name, so that there is one.
 */
const ANCHOR_DELETIONS_DUE_INDEX =
  "CREATE INDEX anchor_deletions_due ON anchor_deletions (((entry::jsonb ->> 'dueAt'))) WHERE entry::jsonb ->> 'state' IN ('pending', 'intent')";

/** The table format 4 also adds: the same statement where the tables are made and where they upgrade. */
const ANCHOR_PRINCIPALS_TABLE = `CREATE TABLE anchor_principals (
  tenant text NOT NULL REFERENCES anchors (tenant),
  position integer NOT NULL,
  principal text NOT NULL,
  entry text NOT NULL,
  PRIMARY KEY (tenant, position),
  UNIQUE (tenant, principal)
)`;

/**
 * The tables format 5 adds: the Artifact deletion register, read and written by the service, not
 * through the kernel's anchor port (./artifact-register-server.ts). No text: IDs, instants, states.
 */
const ANCHOR_ARTIFACTS_TABLES = `CREATE TABLE anchor_artifacts (
  tenant text PRIMARY KEY,
  redeleted_up_to bigint NOT NULL CHECK (redeleted_up_to >= 0)
);
CREATE TABLE anchor_artifact_deletions (
  tenant text NOT NULL,
  artifact text NOT NULL,
  position bigint GENERATED ALWAYS AS IDENTITY,
  at text NOT NULL,
  attempt text NOT NULL,
  state text NOT NULL CHECK (state IN ('intent', 'deleted')),
  PRIMARY KEY (tenant, artifact)
)`;

/**
 * The anchor's column format 8 adds: how many times the tenant's deletion registers changed, only
 * ever going up, by which a public link's kept result is told to be out of date. The default is a
 * constant, so the table is not rewritten.
 */
const DELETION_COUNT_COLUMN = "deletion_count bigint NOT NULL DEFAULT 0";

/**
 * The invitations to a single Artifact that did not become a share, withdrawn: that kind is no
 * longer sent. One that stopped half way (`used`) is left for the scan to settle, as its share may
 * be in the tenant.
 */
const WITHDRAW_ARTIFACT_INVITATIONS = `UPDATE invitations SET status = 'withdrawn', account_name = NULL
  WHERE kind = 'artifact' AND status IN ('sent', 'accepted')`;

/** The oldest control format this version upgrades: 1, the first, made by 0.1.0. */
export const OLDEST_CONTROL_FORMAT = 1;

/**
 * The steps of the control plane's tables' upgrade, in order: the `n`th takes format
 * `OLDEST_CONTROL_FORMAT + n` to the next (02-architecture §8 «The control database's upgrade»). A step only adds:
 * it changes and drops nothing an older version reads, and rewrites no table.
 */
export const CONTROL_UPGRADE_STEPS: readonly UpgradeStep[] = [
  // No default: the column is added without rewriting the table; no row holds an import yet.
  { from: 1, run: "ALTER TABLE tenants ADD COLUMN import_holder text" },
  { from: 2, run: CREDENTIALS_GRANT_INDEX },
  // The connection state table is new and empty: each tenant's opening makes it from its log.
  {
    from: 3,
    run: `${SERVER_GENERATION_ROW}; ${ANCHOR_DELETIONS_DUE_INDEX_4}; ${ANCHOR_PRINCIPALS_TABLE}`,
  },
  // The Artifact deletion register: two new tables, empty (no Artifact was deleted before them).
  { from: 4, run: ANCHOR_ARTIFACTS_TABLES },
  // A whole tenant's deletion: nullable columns with no default (no table rewritten), the wider
  // states' CHECK swapped in for the narrower one, and two new tables, empty. And the due-time index
  // made again, over the entries `intent` as well.
  {
    from: 5,
    run: async (tx) => {
      await tx.exec(
        `ALTER TABLE tenants ${DELETION_COLUMNS.map((c) => `ADD COLUMN ${c}`).join(", ")};
         ${TENANT_STATES};
         ALTER TABLE tenants DROP CONSTRAINT tenants_state_check;
         ${DELETION_TABLES}
         DROP INDEX anchor_deletions_due;
         ${ANCHOR_DELETIONS_DUE_INDEX};`,
      );
    },
  },
  // The names, the invitations and the index of shares: a nullable column, and three new tables,
  // empty.
  {
    from: 6,
    run: `ALTER TABLE tenants ADD COLUMN ${TENANT_NAME_COLUMN}; ${INVITATION_TABLES}; ${ARTIFACT_SHARE_INDEX}`,
  },
  // Shares by email address, the links, the deletion count: columns that may be empty or have a
  // constant default, and one new table, empty.
  {
    from: 7,
    run: `${SHARES_BY_EMAIL}; ${WITHDRAW_ARTIFACT_INVITATIONS}; ${ARTIFACT_LINKS};
      ALTER TABLE anchors ADD COLUMN ${DELETION_COUNT_COLUMN}`,
  },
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
  state text NOT NULL,
  staging_database text,
  import_holder text,
  UNIQUE (cell, database),
  UNIQUE (cell, staging_database),
  ${[...DELETION_COLUMNS, TENANT_NAME_COLUMN].join(",\n  ")}
);
${TENANT_STATES};
CREATE TABLE credentials (
  hash text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('session', 'connection')),
  principal text NOT NULL,
  tenant text NOT NULL REFERENCES tenants (id),
  expires_at text,
  grant_id text
);
CREATE INDEX credentials_principal ON credentials (tenant, principal);
${CREDENTIALS_GRANT_INDEX};
CREATE TABLE anchors (
  tenant text PRIMARY KEY,
  high_water bigint NOT NULL,
  restore_count bigint NOT NULL,
  restore_id text,
  import_id text,
  ${DELETION_COUNT_COLUMN}
);
CREATE TABLE anchor_deletions (
  tenant text NOT NULL REFERENCES anchors (tenant),
  position integer NOT NULL,
  entry text NOT NULL,
  PRIMARY KEY (tenant, position)
);
${ANCHOR_DELETIONS_DUE_INDEX};
${ANCHOR_PRINCIPALS_TABLE};
${ANCHOR_ARTIFACTS_TABLES};
${DELETION_TABLES}
${INVITATION_TABLES};
${ARTIFACT_SHARE_INDEX};
${SHARES_BY_EMAIL};
${ARTIFACT_LINKS}`;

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
 * - `no_account`: a tenant registered for an owner whose account is not there (deleted meanwhile:
 *   a whole tenant's deletion, §5 «Creating a tenant»); nothing registered.
 * - `tenant_frozen`: a credential for a tenant a whole tenant's deletion freezes (`deleting`,
 *   `purging`); nothing written.
 */
export type ControlPlaneErrorCode =
  | "control_not_initialized"
  | "oauth_not_initialized"
  | "web_not_initialized"
  | "invalid_credential"
  | "already_exists"
  | "unknown_tenant"
  | "tenant_taken"
  | "invalid_database"
  | "no_staging"
  | "staging_replaced"
  | "no_account"
  | "tenant_frozen";

export class ControlPlaneError extends Error {
  override readonly name = "ControlPlaneError";
  readonly code: ControlPlaneErrorCode;
  constructor(code: ControlPlaneErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

/** Where an owner's account is: the local accounts' table or the external login's. */
export type AccountRow = "local" | "external";
const ACCOUNT_TABLES: Readonly<
  Record<AccountRow, { readonly table: string; readonly user: string }>
> = {
  local: { table: "accounts", user: "id" },
  external: { table: "external_users", user: "user_id" },
};

/** The advisory lock initializations take turns on: two processes starting at once. */
export const INIT_LOCK = 0x5ab05107;

/** The control plane's tables as a group of the control database (02-architecture §8). */
export const CONTROL_TABLES: TableFormat = {
  tables: "control",
  key: "format",
  lock: String(INIT_LOCK),
  current: CONTROL_FORMAT,
  oldest: OLDEST_CONTROL_FORMAT,
  steps: CONTROL_UPGRADE_STEPS,
};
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

/**
 * Makes the control database's tables and records its format; on a database that has them, checks
 * the format and does nothing more, so that running it again is safe, and two processes running it
 * at once take turns. Upgrades nothing: an older format is refused (`control_format_old`), to be
 * upgraded first by `upgradeTables` in a process holding the server lock alone. Gives the control
 * plane over it. `o.format`: the group's format, another for tests only.
 */
export async function initControlPlane(
  db: ControlDb,
  o: { readonly format?: TableFormat } = {},
): Promise<ServerControlPlane> {
  const t = o.format ?? CONTROL_TABLES;
  await db.write(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [t.lock]);
    const s = await formatState(tx, t);
    if (s.state === "absent") {
      if (await hasControlMeta(tx)) {
        throw refusalOf(t, { state: "unknown" }) as TableFormatError;
      }
      await tx.exec(DDL);
      await tx.query(SERVER_GENERATION_ROW);
      await tx.query("INSERT INTO control_meta (key, value) VALUES ($1, $2)", [
        t.key,
        String(t.current),
      ]);
      return;
    }
    const refused = refusalOf(t, s);
    if (refused !== undefined) throw refused;
  });
  return ServerControlPlane.over(db);
}

/**
 * Raises the server generation by one and gives its new value (02-architecture §7 «Break of the control database»):
 * done by every holder that takes the "server is running" lock alone, as soon as it has it, before
 * it upgrades or records anything (a starting server, `server restore`, `server init`). A server
 * whose control database's connection broke serves on, once connected again, only while the
 * generation is the one it kept: else someone held the lock alone meanwhile, and may have changed
 * what this server rests on, even if that holder failed after the change. Raised first, a format
 * the generation's row is not in yet (before 4) gets it, at 1; a database with no control tables
 * yet (`server init` on a new one), on which no server can have been running, is left as it is:
 * undefined.
 */
export async function raiseServerGeneration(db: ControlDb): Promise<bigint | undefined> {
  return db.write(async (tx) => {
    const made = await tx.query<{ made: boolean }>(
      "SELECT to_regclass('control_meta') IS NOT NULL AS made",
    );
    if (made.rows[0]?.made !== true) return undefined;
    const r = await tx.query<{ value: string }>(
      `INSERT INTO control_meta (key, value) VALUES ('server_generation', '1')
         ON CONFLICT (key) DO UPDATE SET value = ((control_meta.value)::bigint + 1)::text
         RETURNING value`,
    );
    const v = r.rows[0]?.value;
    if (v === undefined) throw new Error("the control database gave no server generation");
    return BigInt(v);
  });
}

/** The server generation as recorded (a control database of format 4 or later has one). */
export async function serverGeneration(db: ControlDb): Promise<bigint> {
  return db.read(async (tx) => {
    const r = await tx.query<{ value: string }>(
      "SELECT value FROM control_meta WHERE key = 'server_generation'",
    );
    const v = r.rows[0]?.value;
    if (v === undefined) throw new Error("the control database has no server generation");
    return BigInt(v);
  });
}

/**
 * The control plane over a control database `initControlPlane` made; its format checked first.
 * `o.format`: the group's format, another for tests only.
 */
export async function openControlPlane(
  db: ControlDb,
  o: { readonly format?: TableFormat } = {},
): Promise<ServerControlPlane> {
  const t = o.format ?? CONTROL_TABLES;
  await db.read(async (tx) => {
    const s = await formatState(tx, t);
    if (s.state === "absent") {
      if (await hasControlMeta(tx)) throw refusalOf(t, { state: "unknown" }) as TableFormatError;
      throw new ControlPlaneError("control_not_initialized", "the control database has no tables");
    }
    const refused = refusalOf(t, s);
    if (refused !== undefined) throw refused;
  });
  return ServerControlPlane.over(db);
}

/** The directory states of a tenant frozen by a whole tenant's deletion (§9 «Deleting a whole tenant (server mode)»). */
export const FROZEN_STATES = "('deleting', 'purging')";

/**
 * Whether the user's tenant is frozen by a whole tenant's deletion, read in `tx`: where a session or
 * a web login is issued, after the account's row is locked (§12 «Lock order»). The directory row is
 * locked shared until `tx` ends, so a deletion's start, which locks it to write the freeze, waits for
 * the issuing to commit, or the issuing for the start (and then sees the freeze).
 */
export async function ownerFrozen(tx: Tx, user: string): Promise<boolean> {
  const r = await tx.query<{ state: string }>(
    "SELECT state FROM tenants WHERE owner = $1 FOR SHARE",
    [user],
  );
  return r.rows.some((x) => x.state === "deleting" || x.state === "purging");
}

/** The directory row's columns `tenantEntry` reads. */
export const TENANT_COLUMNS = `id, owner, cell, database, state, staging_database, import_holder,
  deletion, deletion_started_at, deletion_due_at, deletion_prior, deletion_no_meta,
  deletion_unconfirmed, deletion_server, deletion_waiting, deletion_declared, withdrawn_deletion, withdrawn_at`;

export interface TenantRow {
  id: string;
  owner: string;
  owner_name?: string | null;
  cell: string;
  database: string;
  state: "creating" | "active" | "deleting" | "purging" | "unconfirmed";
  staging_database: string | null;
  import_holder: string | null;
  deletion: string | null;
  deletion_started_at: string | null;
  deletion_due_at: string | null;
  deletion_prior: "creating" | "active" | null;
  deletion_no_meta: boolean | null;
  deletion_unconfirmed: UnconfirmedReason | null;
  deletion_server: string | null;
  deletion_waiting: DeletionWaiting | null;
  deletion_declared: DeletionDeclared | null;
  withdrawn_deletion: string | null;
  withdrawn_at: string | null;
}

/** A directory row as its entry; a deletion's row by the state it had before the deletion. */
export const tenantEntry = (r: TenantRow): TenantEntry => {
  const deleting = r.state === "deleting" || r.state === "purging" || r.state === "unconfirmed";
  if (
    deleting &&
    (r.deletion === null ||
      r.deletion_started_at === null ||
      r.deletion_due_at === null ||
      r.deletion_prior === null)
  ) {
    throw new Error(`the directory row of tenant ${r.id} is ${r.state} without its deletion`);
  }
  return {
    id: r.id as TenantId,
    owner: r.owner as UserId,
    ...(r.owner_name == null ? {} : { ownerName: r.owner_name }),
    ref: { kind: "postgres", cell: r.cell, database: r.database },
    state: deleting
      ? (r.deletion_prior as "creating" | "active")
      : (r.state as "creating" | "active"),
    ...(r.staging_database === null ? {} : { staging: r.staging_database }),
    ...(r.import_holder === null || r.import_holder === undefined
      ? {}
      : { importHolder: r.import_holder }),
    ...(deleting
      ? {
          deletion: {
            state: r.state as "deleting" | "purging" | "unconfirmed",
            id: r.deletion as string,
            startedAt: r.deletion_started_at as string,
            dueAt: r.deletion_due_at as string,
            noMeta: r.deletion_no_meta === true,
            ...(r.state === "unconfirmed" && r.deletion_unconfirmed !== null
              ? { reason: r.deletion_unconfirmed }
              : {}),
            ...(r.state === "purging" && r.deletion_server !== null
              ? { server: r.deletion_server }
              : {}),
            ...(r.state !== "unconfirmed" && r.deletion_waiting !== null
              ? { waiting: r.deletion_waiting }
              : {}),
            ...(r.state === "purging" && r.deletion_declared !== null
              ? { declared: r.deletion_declared }
              : {}),
          },
        }
      : {}),
    ...(r.withdrawn_deletion === null || r.withdrawn_at === null
      ? {}
      : { withdrawn: { deletion: r.withdrawn_deletion, at: r.withdrawn_at } }),
  };
};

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
  readonly artifactRegister: ArtifactRegister;
  readonly artifactShares: ArtifactShareRows;
  readonly names: TenantNaming;

  private constructor(db: ControlDb) {
    this.#db = db;
    this.anchors = new ControlAnchorStore(db);
    this.artifactRegister = serverArtifactRegister(db);
    this.artifactShares = artifactShareRows(db);
    this.names = tenantNaming(db);
  }

  /** @internal Over a control database whose format was checked. */
  static over(db: ControlDb): ServerControlPlane {
    return new ServerControlPlane(db);
  }

  /**
   * Which control database connection is current (`ControlDb.connection`); 0 where it is never
   * replaced. The same value at two moments: the server held its lock throughout between them.
   */
  connection(): number | undefined {
    return "connection" in this.#db ? this.#db.connection : 0;
  }

  /**
   * The tenants with a deletion due by `now` in their registry (02-architecture «Background tasks»: the
   * server's scan opens them to carry it out), by the index of the entries' due times. One left
   * `intent` counts too: the process that confirmed it can be gone since its commit, and the scan is
   * what corrects the entry then (03-deletion "Before an expiry scan"). A held one counts from its
   * `heldUntil`, at most `MAX_HOLD_MS` after its due time (03-deletion «A held deletion»);
   * one that is no moment of the calendar may have the tenant opened sooner, where `isHeld` still
   * waits. A tenant frozen by a whole
   * tenant's deletion is left out: nothing of it runs (02-architecture §7 «Background tasks»); withdrawn, the next
   * scan finds its deletions again.
   */
  async tenantsWithDueDeletions(now: string): Promise<TenantId[]> {
    const r = await this.#db.read((tx) =>
      tx.query<{ tenant: string }>(
        `SELECT DISTINCT d.tenant FROM anchor_deletions d
         WHERE d.entry::jsonb ->> 'state' IN ('pending', 'intent')
           AND (d.entry::jsonb ->> 'dueAt') <= $1
           AND (COALESCE(d.entry::jsonb ->> 'heldUntil', '') <= $1
                OR (d.entry::jsonb ->> 'dueAt') <= $2)
           AND NOT EXISTS (SELECT 1 FROM tenants t WHERE t.id = d.tenant AND t.state IN ${FROZEN_STATES})
         ORDER BY d.tenant`,
        [now, new Date(Date.parse(now) - MAX_HOLD_MS).toISOString()],
      ),
    );
    return r.rows.map((x) => x.tenant as TenantId);
  }

  async tenant(id: TenantId): Promise<TenantEntry | undefined> {
    const r = await this.#db.read((tx) =>
      tx.query<TenantRow>(
        `SELECT ${TENANT_COLUMNS}, (SELECT p.name FROM principal_names p
             WHERE p.tenant = tenants.id AND p.principal = tenants.owner) AS owner_name
           FROM tenants WHERE id = $1`,
        [id],
      ),
    );
    return r.rows[0] === undefined ? undefined : tenantEntry(r.rows[0]);
  }

  /** Whether a whole tenant's deletion deleted the tenant, or got past its point of no return. */
  async wasDeleted(id: TenantId): Promise<boolean> {
    const r = await this.#db.read((tx) =>
      tx.query("SELECT 1 FROM deleted_tenants WHERE tenant = $1", [id]),
    );
    return r.rows.length > 0;
  }

  async tenantOf(owner: UserId): Promise<TenantEntry | undefined> {
    const r = await this.#db.read((tx) =>
      tx.query<TenantRow>(`SELECT ${TENANT_COLUMNS} FROM tenants WHERE owner = $1`, [owner]),
    );
    return r.rows[0] === undefined ? undefined : tenantEntry(r.rows[0]);
  }

  async registerTenant(e: {
    readonly id: TenantId;
    readonly owner: UserId;
    readonly ref: TenantRef;
    readonly account?: AccountRow;
  }): Promise<TenantEntry> {
    if (e.ref.kind !== "postgres") throw new Error("a server tenant's storage is a database");
    const { cell, database } = e.ref;
    checkDatabase(database);
    return this.#db.write(async (tx) => {
      // The owner's account first, shared, in §12 «Lock order»'s order: one deleted since it was read
      // (a whole tenant's deletion's ④) leaves nothing to register a tenant for (§5 «Creating a tenant»).
      if (e.account !== undefined) {
        const a = await tx.query(
          `SELECT 1 FROM ${ACCOUNT_TABLES[e.account].table} WHERE ${ACCOUNT_TABLES[e.account].user} = $1 FOR SHARE`,
          [e.owner],
        );
        if (a.rows.length === 0) {
          throw new ControlPlaneError("no_account", "the owner's account is not there");
        }
      }
      await tx.query("SELECT pg_advisory_xact_lock($1)", [NAMES_LOCK]);
      const own = await tx.query<TenantRow>(
        `SELECT ${TENANT_COLUMNS} FROM tenants WHERE owner = $1`,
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
        `SELECT ${TENANT_COLUMNS} FROM tenants WHERE owner = $1`,
        [e.owner],
      );
      if (r.rows[0] === undefined) {
        throw new ControlPlaneError("tenant_taken", "the tenant ID or database is another's");
      }
      return tenantEntry(r.rows[0]);
    });
  }

  async activateTenant(id: TenantId): Promise<void> {
    // A creation finished while a deletion waits to be confirmed: the state a withdrawal goes back
    // to becomes `active` (§5 «Creating a tenant»). A frozen tenant's creation stops before this.
    await this.#updateTenant(
      id,
      `UPDATE tenants SET
         state = CASE WHEN state = 'creating' THEN 'active' ELSE state END,
         deletion_prior = CASE WHEN state = 'unconfirmed' THEN 'active' ELSE deletion_prior END
       WHERE id = $1 RETURNING id`,
      [id],
    );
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
      await this.#db.write(async (tx) => {
        // Shared until the write commits, as `ownerFrozen`: a request authenticated before the
        // tenant was frozen leaves no credential that a withdrawal would bring to life.
        const t = await tx.query<{ state: string }>(
          "SELECT state FROM tenants WHERE id = $1 FOR SHARE",
          [e.tenant],
        );
        const state = t.rows[0]?.state;
        if (state === "deleting" || state === "purging") {
          throw new ControlPlaneError("tenant_frozen", "the tenant is being deleted");
        }
        await tx.query(
          `INSERT INTO credentials (hash, kind, principal, tenant, expires_at, grant_id)
             VALUES ($1, $2, $3, $4, $5, $6)`,
          [e.hash, e.kind, e.principal, e.tenant, e.expiresAt ?? null, e.grant ?? null],
        );
      });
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
 * and markers; `anchor_deletions` its entries, in order; `anchor_principals` its connection
 * state, in order. Each operation reads the tenant's anchor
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
    const states = await tx.query<{ entry: string }>(
      "SELECT entry FROM anchor_principals WHERE tenant = $1 ORDER BY position",
      [tenant],
    );
    let principals: unknown[];
    try {
      principals = states.rows.map((r) => JSON.parse(r.entry) as unknown);
    } catch {
      throw corrupt("a connection state entry is not JSON");
    }
    const anchor = {
      deletions,
      principals,
      highWater: Number(a.high_water),
      restoreCount: Number(a.restore_count),
      ...(a.restore_id === null ? {} : { restoreInProgress: a.restore_id }),
      ...(a.import_id === null ? {} : { importInProgress: a.import_id }),
    };
    const newer = newerEntry(anchor);
    if (newer !== undefined) {
      throw new AnchorStoreError(
        "too_new",
        `control anchor store: a tenant's anchor: deletions${newer}: written by a newer SaveSlot`,
      );
    }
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
    await tx.query("DELETE FROM anchor_principals WHERE tenant = $1", [tenant]);
    for (const [i, e] of a.principals.entries()) {
      await tx.query(
        "INSERT INTO anchor_principals (tenant, position, principal, entry) VALUES ($1, $2, $3, $4)",
        [tenant, i, e.principal, JSON.stringify(e)],
      );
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
      const before = await this.#load(tx, tenant, true);
      const { anchor, result } = change(before);
      if (anchor !== undefined) await this.#save(tx, tenant, anchor);
      // Every change of the register makes another list of its entries.
      if (anchor !== undefined && anchor.deletions !== before.deletions) {
        await countDeletionChange(tx, tenant);
      }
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

  putPrincipals(tenant: TenantId, entries: readonly PrincipalEntry[]): Promise<void> {
    const p = principalEntriesProblem(entries);
    if (p !== undefined) return reject(`connection state: ${p}`);
    if (entries.length === 0) return Promise.resolve();
    const given = entries.map(copyPrincipalEntry);
    return this.#update(tenant, (a) => ({
      anchor: { ...a, principals: withPrincipals(a.principals, given) },
      result: undefined,
    }));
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
        a.principals.length > 0 ||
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
