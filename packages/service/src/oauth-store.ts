// The authorization server's tables in the control database (docs/zh-CN/spec/02-architecture.md §5
// «Control-plane storage»; 05-surfaces.md §15 «Remote authorization»): client documents fetched (a cache), grants, codes not
// yet redeemed, refresh tokens, device codes, the consent page's one-time form tokens, and the
// tokens of the confirmation page for the user in person (05-surfaces «Confirmation page for the
// user in person»). Server mode only. Who
// the user is comes from the identity provider (signing in is not the authorization server's).
// What each table holds is in §5; the SQL is here.
//
// They have a format of their own (`control_meta`'s `oauth_format`), made and checked by
// `initOAuthTables` beside `initControlPlane`, so either can change without the other. Codes, refresh
// tokens, device codes and form tokens are stored by their SHA-256 only, as credentials are. An older
// format is upgraded as every group of the control database is (02-architecture §8, `upgradeTables`).

import type { SlotId } from "@fluxvita/saveslot-contract";
import { hasSlotIdShape, type Tx } from "@fluxvita/saveslot-kernel";
import type { Scope } from "./auth.ts";
import type { CredentialEntry, PrincipalId, TenantId, UserId } from "./control-plane.ts";
import { formatState, refusalOf, type TableFormat, type UpgradeStep } from "./control-tables.ts";
import { CONSOLE_CLIENT_ID } from "./oauth-client.ts";
import {
  type Asker,
  PENDING_KEPT_SECONDS,
  PENDING_TABLES,
  voidConsolePending,
} from "./pending-operations.ts";
import { RECENT_LOGIN_TABLES, recentLoginIssues } from "./recent-login.ts";
import { type ControlDb, ControlPlaneError } from "./server-control-plane.ts";
import { deleteWebCodes, deleteWebSessions, hasWebTables } from "./web-sessions.ts";

/**
 * A write that inserts a row: a key already there is `already_exists`, a tenant not in the
 * directory `unknown_tenant` — the control plane's codes, never the database's own error.
 */
async function inserting<T>(what: string, write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (err) {
    const state = (err as { sqlState?: unknown } | undefined)?.sqlState;
    if (state === "23505")
      throw new ControlPlaneError("already_exists", `${what} is there already`);
    if (state === "23503") throw new ControlPlaneError("unknown_tenant", "no such tenant");
    throw err;
  }
}

/**
 * The OAuth tables' format: `control_meta`'s `oauth_format`. 4 records where a grant, a code and a
 * device code came from: the web login (`login`) and its platform session (`login_sid`), so that a
 * sign-out finds what a login issued (02-architecture §5 `oauth_grants`, §12 «Identity provider»). 5 adds
 * `confirmations`, the tokens of the confirmation page for the user in person (02-architecture
 * `confirmations`; 05-surfaces «Confirmation page for the user in person»). 6 records in a console
 * session's grant when the person last signed in (`oauth_grants.auth_time`), and adds
 * `pending_operations`, the operations waiting to be confirmed (./pending-operations.ts), and
 * `recent_login_issues`, the connections issued directly after a recent sign-in (./recent-login.ts).
 */
export const OAUTH_FORMAT = 6;

/** The oldest OAuth format this version upgrades. */
export const OLDEST_OAUTH_FORMAT = 3;

/**
 * What format 4 adds, the same statements where the tables are made and where they upgrade, so
 * that a database upgraded and one made new have the same tables (columns added last in both).
 */
const SOURCE_COLUMNS = [
  "ALTER TABLE oauth_codes ADD COLUMN login_sid text",
  "ALTER TABLE oauth_device_codes ADD COLUMN login_sid text",
  "ALTER TABLE oauth_grants ADD COLUMN login text",
  "ALTER TABLE oauth_grants ADD COLUMN login_sid text",
];
const SOURCE_INDEXES = [
  "CREATE INDEX oauth_grants_login ON oauth_grants (login) WHERE voided_at IS NULL",
  "CREATE INDEX oauth_grants_login_sid ON oauth_grants (login_sid) WHERE voided_at IS NULL",
];
/** A user session grant not voided knows its source. */
const SOURCE_CHECK = `ALTER TABLE oauth_grants ADD CONSTRAINT oauth_grants_session_source
  CHECK (kind <> 'session' OR voided_at IS NOT NULL OR login IS NOT NULL OR login_sid IS NOT NULL)`;

/**
 * What format 5 adds, the same statements where the tables are made and where they upgrade: the
 * confirmation page's tokens (02-architecture `confirmations`). A row is found by the SHA-256 of its
 * token (`hash`), or of its way back after a login (`return_hash`); the token and the way back are
 * not stored, but worked out again from `id` under the handle key `key_id` names (confirmations.ts).
 * `version` is opaque, the kind's; `issuer` the principal that was shown it. Live: neither used nor
 * void, and not expired; a connection has at most one live row an object (`issueConfirmation`).
 */
const CONFIRMATIONS = [
  `CREATE TABLE confirmations (
  hash text PRIMARY KEY,
  id text NOT NULL UNIQUE,
  key_id text NOT NULL,
  return_hash text NOT NULL UNIQUE,
  account text NOT NULL,
  tenant text NOT NULL REFERENCES tenants (id),
  kind text NOT NULL,
  object text NOT NULL,
  version text NOT NULL,
  issuer text NOT NULL,
  issued_at text NOT NULL,
  shown_at text,
  used_at text,
  voided_at text,
  expires_at text NOT NULL
)`,
  `CREATE INDEX confirmations_object ON confirmations (tenant, kind, object, issuer)
  WHERE used_at IS NULL AND voided_at IS NULL`,
];

/** What format 6 adds, the same where the tables are made and where they upgrade. */
const FORMAT_6 = [
  "ALTER TABLE oauth_grants ADD COLUMN auth_time text",
  "ALTER TABLE oauth_codes ADD COLUMN slot_range text",
  ...PENDING_TABLES,
  ...RECENT_LOGIN_TABLES,
];

const DDL = `
CREATE TABLE oauth_clients (
  client_id text PRIMARY KEY,
  document bytea NOT NULL,
  fetched_at text NOT NULL,
  expires_at text NOT NULL
);
CREATE TABLE oauth_grants (
  id text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('connection', 'session')),
  principal text,
  tenant text NOT NULL REFERENCES tenants (id),
  client_id text NOT NULL,
  resource text NOT NULL,
  created_at text NOT NULL,
  voided_at text,
  code_hash text UNIQUE
);
CREATE INDEX oauth_grants_principal ON oauth_grants (principal);
CREATE TABLE oauth_codes (
  hash text PRIMARY KEY,
  client_id text NOT NULL,
  redirect_uri text NOT NULL,
  code_challenge text NOT NULL,
  resource text NOT NULL,
  user_id text NOT NULL,
  login text NOT NULL,
  tenant text NOT NULL REFERENCES tenants (id),
  requested_scopes text,
  scopes text NOT NULL,
  name text,
  expires_at text NOT NULL
);
CREATE TABLE oauth_refresh_tokens (
  hash text PRIMARY KEY,
  grant_id text NOT NULL REFERENCES oauth_grants (id),
  issued_at text NOT NULL,
  expires_at text NOT NULL,
  grant_expires_at text,
  replaced_by text
);
CREATE INDEX oauth_refresh_tokens_grant ON oauth_refresh_tokens (grant_id);
CREATE TABLE oauth_device_codes (
  device_hash text PRIMARY KEY,
  user_code text NOT NULL UNIQUE,
  client_id text NOT NULL,
  resource text NOT NULL,
  state text NOT NULL CHECK (state IN ('pending', 'approved', 'denied')),
  user_id text,
  login text,
  tenant text REFERENCES tenants (id),
  expires_at text NOT NULL,
  interval_s integer NOT NULL,
  last_poll_at text
);
CREATE TABLE web_forms (
  hash text PRIMARY KEY,
  bound_to text NOT NULL,
  expires_at text NOT NULL
);
${[...SOURCE_COLUMNS, ...SOURCE_INDEXES, SOURCE_CHECK, ...CONFIRMATIONS, ...FORMAT_6].join(";\n")};`;

/**
 * The advisory lock taken while the OAuth tables are made or checked: two processes starting at
 * once take turns, so one makes the tables and the other finds them. A fixed key of this module's.
 */
const INIT_LOCK = 0x5361_7665_4f41_7531n; // "SaveOAu1"

/**
 * The steps of the OAuth tables' upgrade, in order (02-architecture §8 «The control database's upgrade»).
 *
 * 3 → 4, one transaction: the source columns and their indexes; then every user session grant not
 * voided is voided (it has no recorded source, and a sign-out could not find it), with its refresh
 * tokens and every user session credential; the codes, device codes and form tokens in flight are
 * cleared (they have no platform session either); then the constraint. This step deletes rows,
 * the one exception to "steps only add" §8 allows: every process has stopped, a version from this
 * one on refuses a newer format, and earlier ones refuse the control plane's format 3 that the
 * same upgrade brings. The credentials deleted are the control plane group's, deleted here under
 * this group's init lock, which holds because every process has stopped.
 *
 * 4 → 5, one transaction: `confirmations` is made, empty. Nothing else changes, and no row is
 * deleted.
 *
 * 5 → 6, one transaction: `oauth_grants.auth_time`, empty for the grants already there, and
 * `pending_operations` and `recent_login_issues`, empty. No row is deleted, and nobody signs in
 * again.
 */
export const OAUTH_UPGRADE_STEPS: readonly UpgradeStep[] = [
  {
    from: 3,
    run: async (tx, { now }) => {
      for (const sql of [...SOURCE_COLUMNS, ...SOURCE_INDEXES]) await tx.query(sql);
      const refresh = await tx.query(
        `DELETE FROM oauth_refresh_tokens WHERE grant_id IN
           (SELECT id FROM oauth_grants WHERE kind = 'session' AND voided_at IS NULL) RETURNING 1`,
      );
      const voided = await tx.query(
        "UPDATE oauth_grants SET voided_at = $1 WHERE kind = 'session' AND voided_at IS NULL RETURNING 1",
        [now],
      );
      const credentials = await tx.query(
        "DELETE FROM credentials WHERE kind = 'session' RETURNING 1",
      );
      const codes = await tx.query("DELETE FROM oauth_codes RETURNING 1");
      const deviceCodes = await tx.query("DELETE FROM oauth_device_codes RETURNING 1");
      const forms = await tx.query("DELETE FROM web_forms RETURNING 1");
      await tx.query(SOURCE_CHECK);
      return {
        grants_voided: voided.rows.length,
        refresh_tokens_deleted: refresh.rows.length,
        credentials_deleted: credentials.rows.length,
        codes_cleared: codes.rows.length,
        device_codes_cleared: deviceCodes.rows.length,
        form_tokens_cleared: forms.rows.length,
      };
    },
  },
  {
    from: 4,
    run: async (tx) => {
      for (const sql of CONFIRMATIONS) await tx.query(sql);
    },
  },
  {
    from: 5,
    run: async (tx) => {
      for (const sql of FORMAT_6) await tx.query(sql);
    },
  },
];

/** The OAuth tables as a group of the control database (02-architecture §8). */
export const OAUTH_TABLES: TableFormat = {
  tables: "oauth",
  key: "oauth_format",
  lock: INIT_LOCK.toString(),
  current: OAUTH_FORMAT,
  oldest: OLDEST_OAUTH_FORMAT,
  steps: OAUTH_UPGRADE_STEPS,
};

/** How long past its expiry the sweep keeps a credential an authorization issued. */
export const EXPIRED_CREDENTIAL_KEPT_SECONDS = 24 * 60 * 60;

/**
 * The class of the advisory lock (two integers, the second the `hashtext` of the object and its
 * issuer) taken while a confirmation is issued: two showings of one item at once give one token.
 */
const CONFIRM_LOCK = 0x5343_6f6e; // "SCon"

/** A row of `confirmations` (02-architecture `confirmations`). */
export interface ConfirmationEntry {
  /** The SHA-256 of its token. */
  readonly hash: string;
  /** What its token and its way back are worked out from, with the key `keyId` names. */
  readonly id: string;
  readonly keyId: string;
  readonly returnHash: string;
  /** The account it belongs to (the tenant's owner), and that account's tenant. */
  readonly account: UserId;
  readonly tenant: TenantId;
  readonly kind: string;
  readonly object: string;
  /** The object's version it is bound to, opaque: the kind's. */
  readonly version: string;
  /** The principal that was shown it: a connection instance, or a user session's user. */
  readonly issuer: string;
  readonly issuedAt: string;
  /** When its page was last shown; none before. */
  readonly shownAt?: string;
  readonly usedAt?: string;
  readonly voidedAt?: string;
  readonly expiresAt: string;
}

interface ConfirmationRow {
  hash: string;
  id: string;
  key_id: string;
  return_hash: string;
  account: string;
  tenant: string;
  kind: string;
  object: string;
  version: string;
  issuer: string;
  issued_at: string;
  shown_at: string | null;
  used_at: string | null;
  voided_at: string | null;
  expires_at: string;
}

const CONFIRMATION_COLUMNS =
  "hash, id, key_id, return_hash, account, tenant, kind, object, version, issuer, issued_at, shown_at, used_at, voided_at, expires_at";

function confirmationEntry(r: ConfirmationRow): ConfirmationEntry {
  return {
    hash: r.hash,
    id: r.id,
    keyId: r.key_id,
    returnHash: r.return_hash,
    account: r.account as UserId,
    tenant: r.tenant as TenantId,
    kind: r.kind,
    object: r.object,
    version: r.version,
    issuer: r.issuer,
    issuedAt: r.issued_at,
    ...(r.shown_at === null ? {} : { shownAt: r.shown_at }),
    ...(r.used_at === null ? {} : { usedAt: r.used_at }),
    ...(r.voided_at === null ? {} : { voidedAt: r.voided_at }),
    expiresAt: r.expires_at,
  };
}

/** What a new confirmation's row is made of; the store adds nothing to it. */
export type NewConfirmation = Omit<ConfirmationEntry, "shownAt" | "usedAt" | "voidedAt">;

/** The advisory lock taken while a client document is cached, so the row cap holds. */
const CACHE_LOCK = 0x5361_7665_4f41_4331n; // "SaveOAC1"

/**
 * Makes the OAuth tables and records their format; on a database that has them, checks the format
 * and changes nothing (`saveslot server init`): an older one is `oauth_format_old`, to be upgraded
 * first (`upgradeTables`), another `oauth_format_mismatch`. Runs after `initControlPlane` (the
 * tables refer to `tenants`). `o.format`: the group's format, another for tests only.
 */
export async function initOAuthTables(
  db: ControlDb,
  o: { readonly format?: TableFormat } = {},
): Promise<void> {
  const t = o.format ?? OAUTH_TABLES;
  await db.write(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [t.lock]);
    const s = await formatState(tx, t);
    if (s.state === "absent") {
      await tx.exec(DDL);
      await tx.query("INSERT INTO control_meta (key, value) VALUES ($1, $2)", [
        t.key,
        String(t.current),
      ]);
      return;
    }
    const refused = refusalOf(t, s);
    if (refused !== undefined) throw refused;
  });
}

/**
 * The store over the OAuth tables `initOAuthTables` made, their format checked; nothing is made
 * (`runServer`): none there is `oauth_not_initialized`, an older format `oauth_format_old`, another
 * `oauth_format_mismatch`. The only way to a store: no caller holds tables whose format was not
 * checked. `o.format`: the group's format, another for tests only.
 */
export async function openOAuthStore(
  db: ControlDb,
  o: { readonly format?: TableFormat } = {},
): Promise<OAuthStore> {
  const t = o.format ?? OAUTH_TABLES;
  await db.read(async (tx) => {
    const s = await formatState(tx, t);
    if (s.state === "absent") {
      throw new ControlPlaneError(
        "oauth_not_initialized",
        "the control database has no OAuth tables",
      );
    }
    const refused = refusalOf(t, s);
    if (refused !== undefined) throw refused;
  });
  return new OAuthStore(db, CHECKED);
}

/** What only `openOAuthStore` holds: the store's constructor refuses anyone else. */
const CHECKED = Symbol("oauth tables checked");

/** A client document in the cache. */
export interface CachedClient {
  readonly document: Uint8Array;
  readonly expiresAt: string;
}

/** One authorization: a connection instance's, or a CLI sign-in's (a user session). */
export interface Grant {
  readonly id: string;
  readonly kind: "connection" | "session";
  /**
   * The user, or the connection instance. A connection's grant is recorded before the instance is
   * issued, so that every credential names a grant that exists; its principal follows.
   */
  readonly principal?: PrincipalId;
  readonly tenant: TenantId;
  readonly clientId: string;
  readonly resource: string;
  readonly createdAt: string;
  readonly voidedAt?: string;
  /** The hash of the code redeemed for it: a second redemption of that code voids the grant. */
  readonly codeHash?: string;
  /**
   * Where it came from (02-architecture §5 `oauth_grants`), set when it is made and never changed:
   * the web login it was consented or approved under (`currentUser`'s `session`), and that login's
   * platform session (external login only; a console session's is its assertion's `sid`).
   */
  readonly login?: string;
  readonly loginSid?: string;
  /**
   * A console session's only: when the person last signed in interactively, its assertion's
   * `auth_time` as an instant; none when the assertion had none.
   */
  readonly authTime?: string;
}

/** A refresh token, by its hash. */
export interface RefreshEntry {
  readonly hash: string;
  readonly grant: string;
  readonly issuedAt: string;
  /** It stops working when unused until then. */
  readonly expiresAt: string;
  /** A CLI sign-in's total limit, the same for every token of the grant; none for a connection. */
  readonly grantExpiresAt?: string;
  /** The hash of the token it was exchanged for: set, it is used, and presenting it is a replay. */
  readonly replacedBy?: string;
}

/** A device code (RFC 8628), by the hash of its device code. */
export interface DeviceEntry {
  readonly deviceHash: string;
  /** Upper case, without the dash. */
  readonly userCode: string;
  readonly clientId: string;
  readonly resource: string;
  readonly state: "pending" | "approved" | "denied";
  /** Set when approved or denied: who answered, and under which login (`currentUser`'s `session`). */
  readonly user?: UserId;
  readonly login?: string;
  /** That login's platform session (external login only). */
  readonly loginSid?: string;
  readonly tenant?: TenantId;
  readonly expiresAt: string;
  /** Seconds a client waits between polls. */
  readonly interval: number;
  readonly lastPollAt?: string;
}

/** What a code stands for, as the authorization page settled it. */
export interface CodeEntry {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly codeChallenge: string;
  readonly resource: string;
  readonly user: UserId;
  /** The login the consent was given under (`currentUser`'s `session`): a session is issued from it. */
  readonly login: string;
  /** That login's platform session (`currentUser`'s `sid`; external login only). */
  readonly loginSid?: string;
  readonly tenant: TenantId;
  /** The scopes the request asked for; none asked, the default was offered. */
  readonly requestedScopes?: readonly Scope[];
  /** The scopes the user ticked (checked against the request when the page took them). */
  readonly scopes: readonly Scope[];
  /** The connection instance's name; none for the CLI's sign-in. */
  readonly name?: string;
  /**
   * The slot range the user chose (05-surfaces §15 «Choosing the slot range»). None for the CLI's
   * sign-in, and for a code from before the column; an empty list for a value that cannot be read.
   * A redemption takes neither for a connection.
   */
  readonly range?: SlotRange;
  readonly expiresAt: string;
}

/** A connection's slot range as a consent gives it: all, or a list of slot IDs. */
export type SlotRange = "all" | readonly SlotId[];

async function insertRefresh(tx: Tx, r: RefreshEntry): Promise<void> {
  await tx.query(
    `INSERT INTO oauth_refresh_tokens (hash, grant_id, issued_at, expires_at, grant_expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
    [r.hash, r.grant, r.issuedAt, r.expiresAt, r.grantExpiresAt ?? null],
  );
}

const DEVICE_COLUMNS =
  "device_hash, user_code, client_id, resource, state, user_id, login, login_sid, tenant, expires_at, interval_s, last_poll_at";

interface DeviceRow {
  device_hash: string;
  user_code: string;
  client_id: string;
  resource: string;
  state: "pending" | "approved" | "denied";
  user_id: string | null;
  login: string | null;
  login_sid: string | null;
  tenant: string | null;
  expires_at: string;
  interval_s: number | string;
  last_poll_at: string | null;
}

function deviceEntry(row: DeviceRow): DeviceEntry {
  return {
    deviceHash: row.device_hash,
    userCode: row.user_code,
    clientId: row.client_id,
    resource: row.resource,
    state: row.state,
    ...(row.user_id === null ? {} : { user: row.user_id as UserId }),
    ...(row.login === null ? {} : { login: row.login }),
    ...(row.login_sid === null ? {} : { loginSid: row.login_sid }),
    ...(row.tenant === null ? {} : { tenant: row.tenant as TenantId }),
    expiresAt: row.expires_at,
    interval: Number(row.interval_s),
    ...(row.last_poll_at === null ? {} : { lastPollAt: row.last_poll_at }),
  };
}

async function insertGrant(tx: Tx, g: Grant): Promise<void> {
  await tx.query(
    `INSERT INTO oauth_grants (id, kind, principal, tenant, client_id, resource, created_at,
         code_hash, login, login_sid, auth_time)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      g.id,
      g.kind,
      g.principal ?? null,
      g.tenant,
      g.clientId,
      g.resource,
      g.createdAt,
      g.codeHash ?? null,
      g.login ?? null,
      g.loginSid ?? null,
      g.authTime ?? null,
    ],
  );
}

const scopesText = (s: readonly Scope[]) => JSON.stringify(s);
function scopesOf(text: string): Scope[] {
  const v = JSON.parse(text) as unknown;
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) {
    throw new Error("oauth_codes: scopes are not a list of names");
  }
  return v as Scope[];
}

/** The range in the column's text; `[]`, which no consent gives, when it is not one. */
function slotRangeOf(text: string): SlotRange {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return [];
  }
  if (v === "all") return "all";
  return Array.isArray(v) && v.every((x) => typeof x === "string" && hasSlotIdShape(x))
    ? (v as SlotId[])
    : [];
}

/**
 * The deletion of what a voided grant issued: its refresh tokens and its credentials, in statements
 * after the one that marked it, so that a credential whose write the marking waited for is seen
 * (02-architecture «The authorization is checked when a credential is written»). How many credentials went.
 */
async function deleteIssued(tx: Tx, grant: string): Promise<number> {
  await tx.query("DELETE FROM oauth_refresh_tokens WHERE grant_id = $1", [grant]);
  const r = await tx.query<{ n: number }>(
    `WITH gone AS (DELETE FROM credentials WHERE grant_id = $1 RETURNING 1)
       SELECT count(*)::int AS n FROM gone`,
    [grant],
  );
  return Number(r.rows[0]?.n ?? 0);
}

/** Which of a user's logins have ended: one platform session, one web login, or every one. */
export type EndedLogins =
  | { readonly sid: string }
  | { readonly login: string }
  | { readonly all: true };

/**
 * What a sign-out voids, in the caller's transaction (02-architecture «Signing out»): of `user`'s, the
 * codes not yet redeemed, the device codes not yet taken and the viewer's one-time codes that came
 * from the logins `ended`, then the user session grants not voided that came from them, with their
 * credentials and refresh tokens, then the viewer's web sessions, and with them what they and the
 * deployer's front end asked for that still waits to be confirmed; how many grants were voided, how
 * many credentials and web sessions deleted. The codes go first: a code
 * taken while this runs has its grant committed by the time their deletion is through, and the
 * voiding after it finds that grant; the other way round, a grant made between the two would be
 * left. A connection's grant is not voided: a connection is long-lived access the user gave an
 * application, and does not end with a login.
 */
export async function voidLoginGrants(
  tx: Tx,
  user: UserId,
  ended: EndedLogins,
  at: string,
): Promise<{
  readonly grants: number;
  readonly credentials: number;
  readonly webSessions: number;
}> {
  const [which, params]: [string, string[]] =
    "sid" in ended
      ? [" AND login_sid = $2", [user, ended.sid]]
      : "login" in ended
        ? [" AND login = $2", [user, ended.login]]
        : ["", [user]];
  await tx.query(`DELETE FROM oauth_codes WHERE user_id = $1${which}`, params);
  await tx.query(`DELETE FROM oauth_device_codes WHERE user_id = $1${which}`, params);
  // The viewer's one-time codes with the other codes, before anything is voided (./web-sessions.ts).
  await deleteWebCodes(tx, user, ended);
  const voided = await tx.query<{ id: string }>(
    `UPDATE oauth_grants SET voided_at = $${params.length + 1}
       WHERE principal = $1 AND kind = 'session' AND voided_at IS NULL${which}
       RETURNING id`,
    [...params, at],
  );
  // The web sessions after the grants, and what waits to be confirmed after both, as the order
  // «Signing out» gives, whether or not there was a grant to void: a console session's may have been
  // cleared away, and what it asked for still waits.
  const after = async (): Promise<number> => {
    const webSessions = await deleteWebSessions(tx, user, ended);
    if (!("login" in ended))
      await voidConsolePending(tx, user, "sid" in ended ? ended.sid : undefined);
    return webSessions;
  };
  if (voided.rows.length === 0) return { grants: 0, credentials: 0, webSessions: await after() };
  // Two statements for all of them, however many (a parameter is not an array here: the IDs go as
  // a JSON array). After the marking, so that a credential whose write it waited for is seen.
  const ids = JSON.stringify(voided.rows.map((r) => r.id));
  const any = "ANY (ARRAY(SELECT jsonb_array_elements_text($1::jsonb)))";
  await tx.query(`DELETE FROM oauth_refresh_tokens WHERE grant_id = ${any}`, [ids]);
  const gone = await tx.query<{ n: number }>(
    `WITH gone AS (DELETE FROM credentials WHERE grant_id = ${any} RETURNING 1)
       SELECT count(*)::int AS n FROM gone`,
    [ids],
  );
  const webSessions = await after();
  return { grants: voided.rows.length, credentials: Number(gone.rows[0]?.n ?? 0), webSessions };
}

/** How many of a user's sessions were ended while still good: of the web viewer, and user sessions. */
export interface EndedSessions {
  readonly webSessions: number;
  readonly userSessions: number;
}

/**
 * Every sign-in of `user`'s ended, for an account disabled (06-cli §4.1 `server user disable`), in
 * the transaction that holds the account's row and has deleted its web logins: what a sign-out of
 * all of them voids, and the user sessions no grant records. The connections stay as they are.
 */
export async function endEverySession(tx: Tx, user: UserId, at: string): Promise<EndedSessions> {
  const web = (await hasWebTables(tx))
    ? await tx.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM web_sessions WHERE user_id = $1 AND expires_at > $2",
        [user, at],
      )
    : undefined;
  // A user session is a grant, whatever tokens it has at the moment, or a credential of its own.
  const sessions = await tx.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM (
       SELECT COALESCE(grant_id, hash) FROM credentials
         WHERE kind = 'session' AND principal = $1 AND (expires_at IS NULL OR expires_at > $2)
           AND tenant IN (SELECT id FROM tenants WHERE owner = $1)
       UNION
       SELECT r.grant_id FROM oauth_refresh_tokens r JOIN oauth_grants g ON g.id = r.grant_id
         WHERE g.kind = 'session' AND g.principal = $1 AND g.voided_at IS NULL
           AND r.replaced_by IS NULL AND r.expires_at > $2
     ) x`,
    [user, at],
  );
  await voidLoginGrants(tx, user, { all: true }, at);
  await tx.query(
    `DELETE FROM credentials
       WHERE kind = 'session' AND principal = $1
         AND tenant IN (SELECT id FROM tenants WHERE owner = $1)`,
    [user],
  );
  return {
    webSessions: Number(web?.rows[0]?.n ?? 0),
    userSessions: Number(sessions.rows[0]?.n ?? 0),
  };
}

/**
 * How long a user session grant is kept once it has neither a credential nor a refresh token left
 * (02-architecture §5 `oauth_grants`): a day from when it was made.
 */
export const SESSION_GRANT_KEPT_SECONDS = 24 * 60 * 60;

/** The authorization server's tables, over the control database. */
export class OAuthStore {
  readonly #db: ControlDb;

  /** Made by `openOAuthStore` only, once it has checked the format. */
  constructor(db: ControlDb, checked: typeof CHECKED) {
    if (checked !== CHECKED) throw new Error("OAuthStore: open it with openOAuthStore");
    this.#db = db;
  }

  /** A cached client document, expired or not: the caller compares `expiresAt`. */
  async cachedClient(clientId: string): Promise<CachedClient | undefined> {
    const r = await this.#db.read((tx) =>
      tx.query<{ document: Uint8Array; expires_at: string }>(
        "SELECT document, expires_at FROM oauth_clients WHERE client_id = $1",
        [clientId],
      ),
    );
    const row = r.rows[0];
    return row === undefined
      ? undefined
      : { document: new Uint8Array(row.document), expiresAt: row.expires_at };
  }

  /**
   * Caches a client document, keeping at most `cap` rows: a client ID cached already is replaced;
   * a new one, when `cap` rows are there after the expired ones went, is not cached (false). Rows
   * still fresh are never dropped to make room. One writer at a time, under a lock of its own.
   */
  async cacheClient(
    clientId: string,
    document: Uint8Array,
    fetchedAt: string,
    expiresAt: string,
    cap: number,
  ): Promise<boolean> {
    return this.#db.write(async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock($1)", [CACHE_LOCK.toString()]);
      const r = await tx.query(
        `UPDATE oauth_clients SET document = $2, fetched_at = $3, expires_at = $4
           WHERE client_id = $1 RETURNING 1`,
        [clientId, document, fetchedAt, expiresAt],
      );
      if (r.rows.length > 0) return true;
      await tx.query("DELETE FROM oauth_clients WHERE expires_at <= $1", [fetchedAt]);
      const n = await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM oauth_clients");
      if (Number(n.rows[0]?.n ?? 0) >= cap) return false;
      await tx.query(
        `INSERT INTO oauth_clients (client_id, document, fetched_at, expires_at)
           VALUES ($1, $2, $3, $4)`,
        [clientId, document, fetchedAt, expiresAt],
      );
      return true;
    });
  }

  /** Forgets a client document: the next request fetches it again. */
  async forgetClient(clientId: string): Promise<void> {
    await this.#db.write((tx) =>
      tx.query("DELETE FROM oauth_clients WHERE client_id = $1", [clientId]),
    );
  }

  /** Records a grant, and with it its first refresh token when given, in one transaction. */
  async putGrant(g: Grant, refresh?: RefreshEntry): Promise<void> {
    await inserting("a grant of that ID", () =>
      this.#db.write(async (tx) => {
        await insertGrant(tx, g);
        if (refresh !== undefined) await insertRefresh(tx, refresh);
      }),
    );
  }

  async grant(id: string): Promise<Grant | undefined> {
    return this.#grantWhere("id", id);
  }

  /**
   * The console session a user session's credential of grant `id` is, as what it asks for is recorded
   * (13-web-viewer/08-reverification); undefined for one signed in from the command line, `ended`
   * once the grant is voided or gone.
   */
  async consoleSession(id: string): Promise<Asker | undefined | "ended"> {
    const g = await this.grant(id);
    if (g === undefined || g.voidedAt !== undefined) return "ended";
    if (g.clientId !== CONSOLE_CLIENT_ID) return undefined;
    if (g.loginSid === undefined) throw new Error("a console session's grant has no login_sid");
    return { from: "console", grant: g.id, sid: g.loginSid };
  }

  /** The grant a code was redeemed for. */
  async grantOfCode(codeHash: string): Promise<Grant | undefined> {
    return this.#grantWhere("code_hash", codeHash);
  }

  async #grantWhere(column: "id" | "code_hash", value: string): Promise<Grant | undefined> {
    const r = await this.#db.read((tx) =>
      tx.query<{
        kind: "connection" | "session";
        principal: string | null;
        tenant: string;
        client_id: string;
        resource: string;
        created_at: string;
        voided_at: string | null;
        code_hash: string | null;
        id: string;
        login: string | null;
        login_sid: string | null;
        auth_time: string | null;
      }>(
        `SELECT id, kind, principal, tenant, client_id, resource, created_at, voided_at, code_hash,
             login, login_sid, auth_time
           FROM oauth_grants WHERE ${column} = $1`,
        [value],
      ),
    );
    const row = r.rows[0];
    if (row === undefined) return undefined;
    return {
      id: row.id,
      kind: row.kind,
      ...(row.principal === null ? {} : { principal: row.principal as PrincipalId }),
      tenant: row.tenant as TenantId,
      clientId: row.client_id,
      resource: row.resource,
      createdAt: row.created_at,
      ...(row.voided_at === null ? {} : { voidedAt: row.voided_at }),
      ...(row.code_hash === null ? {} : { codeHash: row.code_hash }),
      ...(row.login === null ? {} : { login: row.login }),
      ...(row.login_sid === null ? {} : { loginSid: row.login_sid }),
      ...(row.auth_time === null ? {} : { authTime: row.auth_time }),
    };
  }

  /**
   * Whether a client ID has a grant still in use at `now`: not voided, with a refresh token not
   * used and not expired. A dynamically registered client that has one is known without its
   * signature (05-surfaces §15 «Dynamic client registration»).
   */
  async clientGranted(clientId: string, now: string): Promise<boolean> {
    const r = await this.#db.read((tx) =>
      tx.query(
        `SELECT 1 FROM oauth_grants g
           WHERE g.client_id = $1 AND g.voided_at IS NULL AND EXISTS (
             SELECT 1 FROM oauth_refresh_tokens t
               WHERE t.grant_id = g.id AND t.replaced_by IS NULL AND t.expires_at > $2)
           LIMIT 1`,
        [clientId, now],
      ),
    );
    return r.rows.length > 0;
  }

  /**
   * How many dynamically registered clients other than `except` have a grant of the tenant's in use
   * at `now`.
   */
  async dynamicClientsGranted(tenant: TenantId, except: string, now: string): Promise<number> {
    const r = await this.#db.read((tx) =>
      tx.query<{ n: number }>(
        `SELECT count(DISTINCT g.client_id)::int AS n FROM oauth_grants g
           WHERE g.tenant = $1 AND left(g.client_id, 4) = 'dcr_' AND g.client_id <> $3
             AND g.voided_at IS NULL
             AND EXISTS (
               SELECT 1 FROM oauth_refresh_tokens t
                 WHERE t.grant_id = g.id AND t.replaced_by IS NULL AND t.expires_at > $2)`,
        [tenant, now, except],
      ),
    );
    return Number(r.rows[0]?.n ?? 0);
  }

  /**
   * Records the connection instance a grant issued, and with it the grant's first refresh token
   * when given, in one transaction, only while the grant is not voided: false when it is (a replay
   * of its code came first), and nothing is recorded.
   */
  async setGrantPrincipal(
    id: string,
    principal: PrincipalId,
    refresh?: RefreshEntry,
  ): Promise<boolean> {
    return inserting("a refresh token of that hash", () =>
      this.#db.write(async (tx) => {
        const r = await tx.query(
          "UPDATE oauth_grants SET principal = $2 WHERE id = $1 AND voided_at IS NULL RETURNING 1",
          [id, principal],
        );
        if (r.rows.length === 0) return false;
        if (refresh !== undefined) await insertRefresh(tx, refresh);
        return true;
      }),
    );
  }

  /**
   * Records a credential of a grant only while the grant is not voided (else `voided`) and its tenant
   * is not frozen by a whole tenant's deletion (else `frozen`); refused, nothing is written. The
   * grant's row is locked shared in the same transaction (02-architecture «The authorization is
   * checked when a credential is written»): a voiding that commits first is seen, and one under way
   * waits for this write and then deletes what it wrote. A replayed code or a sign-out voids a grant
   * at any moment of a redemption; a credential written after that would outlive the voiding. The
   * directory row is locked shared too (§12 «Lock order»): a deletion's start that commits first is
   * seen, and one under way waits for this write.
   */
  async putGrantCredential(
    e: CredentialEntry & { readonly grant: string },
  ): Promise<"written" | "voided" | "frozen"> {
    return inserting("a credential of that hash", () =>
      this.#db.write(async (tx) => {
        const g = await tx.query(
          "SELECT 1 FROM oauth_grants WHERE id = $1 AND voided_at IS NULL FOR SHARE",
          [e.grant],
        );
        if (g.rows.length === 0) return "voided";
        const t = await tx.query<{ state: string }>(
          "SELECT state FROM tenants WHERE id = $1 FOR SHARE",
          [e.tenant],
        );
        const state = t.rows[0]?.state;
        if (state === "deleting" || state === "purging") return "frozen";
        await tx.query(
          `INSERT INTO credentials (hash, kind, principal, tenant, expires_at, grant_id)
             VALUES ($1, $2, $3, $4, $5, $6)`,
          [e.hash, e.kind, e.principal, e.tenant, e.expiresAt ?? null, e.grant],
        );
        return "written";
      }),
    );
  }

  /**
   * Voids a grant: marks it, and deletes the credentials and the refresh tokens it issued, in one
   * transaction. Voiding a voided grant changes nothing. How many credentials went.
   */
  async voidGrant(id: string, at: string): Promise<number> {
    return this.#db.write(async (tx) => {
      await tx.query("UPDATE oauth_grants SET voided_at = $2 WHERE id = $1 AND voided_at IS NULL", [
        id,
        at,
      ]);
      return deleteIssued(tx, id);
    });
  }

  /** A refresh token by its hash, used or not. */
  async refreshToken(hash: string): Promise<RefreshEntry | undefined> {
    const r = await this.#db.read((tx) =>
      tx.query<{
        grant_id: string;
        issued_at: string;
        expires_at: string;
        grant_expires_at: string | null;
        replaced_by: string | null;
      }>(
        `SELECT grant_id, issued_at, expires_at, grant_expires_at, replaced_by
           FROM oauth_refresh_tokens WHERE hash = $1`,
        [hash],
      ),
    );
    const row = r.rows[0];
    if (row === undefined) return undefined;
    return {
      hash,
      grant: row.grant_id,
      issuedAt: row.issued_at,
      expiresAt: row.expires_at,
      ...(row.grant_expires_at === null ? {} : { grantExpiresAt: row.grant_expires_at }),
      ...(row.replaced_by === null ? {} : { replacedBy: row.replaced_by }),
    };
  }

  /**
   * Exchanges a refresh token for `next`: marks `old` used by `next` only while it is unused, and
   * records `next`, in one transaction. False when `old` was used already, or is gone: of two
   * exchanges of one token at once, one wins and the other gets false.
   */
  async rotateRefreshToken(old: string, next: RefreshEntry): Promise<boolean> {
    return this.#db.write(async (tx) => {
      const r = await tx.query(
        `UPDATE oauth_refresh_tokens SET replaced_by = $2
           WHERE hash = $1 AND replaced_by IS NULL RETURNING 1`,
        [old, next.hash],
      );
      if (r.rows.length === 0) return false;
      await insertRefresh(tx, next);
      return true;
    });
  }

  /**
   * Deletes the refresh tokens of a principal's grants in a tenant (a revoked connection's); its
   * access tokens stay, so that they are refused as revoked. How many went.
   */
  async dropRefreshTokens(tenant: TenantId, principal: PrincipalId): Promise<number> {
    return this.#db.write(async (tx) => {
      const r = await tx.query<{ n: number }>(
        `WITH gone AS (DELETE FROM oauth_refresh_tokens WHERE grant_id IN
             (SELECT id FROM oauth_grants WHERE tenant = $1 AND principal = $2) RETURNING 1)
           SELECT count(*)::int AS n FROM gone`,
        [tenant, principal],
      );
      return Number(r.rows[0]?.n ?? 0);
    });
  }

  /** The connections a console session issued after a recent sign-in, for the list to tell. */
  recentLoginIssues(tenant: TenantId): Promise<ReadonlySet<string>> {
    return recentLoginIssues(this.#db, tenant);
  }

  /** Deletes one access token of a grant; whether it was there. */
  async removeAccessToken(hash: string, grant: string): Promise<boolean> {
    const r = await this.#db.write((tx) =>
      tx.query("DELETE FROM credentials WHERE hash = $1 AND grant_id = $2 RETURNING 1", [
        hash,
        grant,
      ]),
    );
    return r.rows.length > 0;
  }

  /** Records a pending device code. A user code in use already is `already_exists`. */
  async putDeviceCode(d: Omit<DeviceEntry, "state" | "user" | "login" | "tenant" | "lastPollAt">) {
    await inserting("a device code of that user code", () =>
      this.#db.write((tx) =>
        tx.query(
          `INSERT INTO oauth_device_codes (device_hash, user_code, client_id, resource, state,
               expires_at, interval_s)
             VALUES ($1, $2, $3, $4, 'pending', $5, $6)`,
          [d.deviceHash, d.userCode, d.clientId, d.resource, d.expiresAt, d.interval],
        ),
      ),
    );
  }

  /**
   * Answers a pending, unexpired device code for its user code: approved by `user` of `tenant`
   * under `login`, or denied. Whether there was such a code.
   */
  async decideDeviceCode(
    userCode: string,
    answer: {
      readonly approved: boolean;
      readonly user: UserId;
      readonly login: string;
      /** That login's platform session (external login only). */
      readonly loginSid?: string;
      readonly tenant: TenantId;
    },
    now: string,
  ): Promise<boolean> {
    const r = await this.#db.write((tx) =>
      tx.query(
        `UPDATE oauth_device_codes SET state = $2, user_id = $3, login = $4, tenant = $5,
             login_sid = $7
           WHERE user_code = $1 AND state = 'pending' AND expires_at > $6 RETURNING 1`,
        [
          userCode,
          answer.approved ? "approved" : "denied",
          answer.user,
          answer.login,
          answer.tenant,
          now,
          answer.loginSid ?? null,
        ],
      ),
    );
    return r.rows.length > 0;
  }

  /**
   * A client's poll of a device code: the code as it was, and whether the poll came sooner than
   * its interval after the one before; such a poll raises the interval by `slowDownBy` seconds.
   * The poll's time is recorded either way, in the same transaction.
   */
  async pollDeviceCode(
    hash: string,
    now: string,
    slowDownBy: number,
  ): Promise<{ readonly entry: DeviceEntry; readonly tooSoon: boolean } | undefined> {
    return this.#db.write(async (tx) => {
      const r = await tx.query<DeviceRow>(
        `SELECT ${DEVICE_COLUMNS} FROM oauth_device_codes WHERE device_hash = $1 FOR UPDATE`,
        [hash],
      );
      const row = r.rows[0];
      if (row === undefined) return undefined;
      const entry = deviceEntry(row);
      const tooSoon =
        entry.lastPollAt !== undefined &&
        Date.parse(now) < Date.parse(entry.lastPollAt) + entry.interval * 1000;
      await tx.query(
        "UPDATE oauth_device_codes SET last_poll_at = $2, interval_s = $3 WHERE device_hash = $1",
        [hash, now, entry.interval + (tooSoon ? slowDownBy : 0)],
      );
      return { entry, tooSoon };
    });
  }

  /**
   * Takes an approved device code for the grant it gives: deletes it, and records the grant (a CLI
   * sign-in of the user who approved it) with its first refresh token, in one transaction, so a
   * device code is redeemed once; with the login it was approved under. Undefined when it is not
   * there, or not approved.
   */
  async redeemDeviceCode(
    hash: string,
    grant: { readonly id: string; readonly createdAt: string },
    refresh: RefreshEntry,
  ): Promise<{ readonly grant: Grant; readonly login: string } | undefined> {
    return this.#db.write(async (tx) => {
      const r = await tx.query<DeviceRow>(
        `DELETE FROM oauth_device_codes WHERE device_hash = $1 AND state = 'approved'
           RETURNING ${DEVICE_COLUMNS}`,
        [hash],
      );
      const row = r.rows[0];
      if (row === undefined) return undefined;
      const d = deviceEntry(row);
      if (d.user === undefined || d.login === undefined || d.tenant === undefined) {
        throw new Error("oauth_device_codes: an approved code without its user");
      }
      const g: Grant = {
        id: grant.id,
        kind: "session",
        principal: d.user,
        tenant: d.tenant,
        clientId: d.clientId,
        resource: d.resource,
        createdAt: grant.createdAt,
        // Its source, copied from the code in the transaction that takes it.
        login: d.login,
        ...(d.loginSid === undefined ? {} : { loginSid: d.loginSid }),
      };
      await insertGrant(tx, g);
      await insertRefresh(tx, refresh);
      return { grant: g, login: d.login };
    });
  }

  async putCode(hash: string, c: CodeEntry): Promise<void> {
    await inserting("a code of that hash", () =>
      this.#db.write((tx) =>
        tx.query(
          `INSERT INTO oauth_codes (hash, client_id, redirect_uri, code_challenge, resource, user_id,
               login, tenant, requested_scopes, scopes, name, expires_at, login_sid, slot_range)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
          [
            hash,
            c.clientId,
            c.redirectUri,
            c.codeChallenge,
            c.resource,
            c.user,
            c.login,
            c.tenant,
            c.requestedScopes === undefined ? null : scopesText(c.requestedScopes),
            scopesText(c.scopes),
            c.name ?? null,
            c.expiresAt,
            c.loginSid ?? null,
            c.range === undefined ? null : JSON.stringify(c.range),
          ],
        ),
      ),
    );
  }

  /**
   * Takes a code for its grant, in one transaction: deletes the code, gives what it stood for to
   * `decide`, and records the grant `decide` returns. A code is taken once, and a code taken is
   * always found with its grant, so a replay can void what the first redemption gave. When `decide`
   * throws (the redemption is refused), the code is still deleted and no grant recorded; the error
   * comes out after the commit. A code taken again, or never issued, gives nothing.
   */
  async takeCodeForGrant(
    hash: string,
    decide: (c: CodeEntry) => Grant,
    /** The grant's first refresh token, recorded with it when given (a CLI sign-in's). */
    refreshOf?: (g: Grant) => RefreshEntry | undefined,
  ): Promise<{ readonly code: CodeEntry; readonly grant: Grant } | undefined> {
    let refused: { readonly error: unknown } | undefined;
    const taken = await inserting("a grant of that ID", () =>
      this.#db.write(async (tx) => {
        const r = await tx.query<{
          client_id: string;
          redirect_uri: string;
          code_challenge: string;
          resource: string;
          user_id: string;
          login: string;
          login_sid: string | null;
          tenant: string;
          requested_scopes: string | null;
          scopes: string;
          name: string | null;
          expires_at: string;
          slot_range: string | null;
        }>(
          `DELETE FROM oauth_codes WHERE hash = $1
             RETURNING client_id, redirect_uri, code_challenge, resource, user_id, login, login_sid,
               tenant, requested_scopes, scopes, name, expires_at, slot_range`,
          [hash],
        );
        const row = r.rows[0];
        if (row === undefined) return undefined;
        const code: CodeEntry = {
          clientId: row.client_id,
          redirectUri: row.redirect_uri,
          codeChallenge: row.code_challenge,
          resource: row.resource,
          user: row.user_id as UserId,
          login: row.login,
          ...(row.login_sid === null ? {} : { loginSid: row.login_sid }),
          tenant: row.tenant as TenantId,
          ...(row.requested_scopes === null
            ? {}
            : { requestedScopes: scopesOf(row.requested_scopes) }),
          scopes: scopesOf(row.scopes),
          ...(row.name === null ? {} : { name: row.name }),
          ...(row.slot_range === null ? {} : { range: slotRangeOf(row.slot_range) }),
          expiresAt: row.expires_at,
        };
        let grant: Grant;
        try {
          grant = decide(code);
        } catch (error) {
          refused = { error };
          return undefined;
        }
        // Its source, copied from the code in the transaction that takes it.
        const made: Grant = {
          ...grant,
          codeHash: hash,
          login: code.login,
          ...(code.loginSid === undefined ? {} : { loginSid: code.loginSid }),
        };
        await insertGrant(tx, made);
        const refresh = refreshOf?.(grant);
        if (refresh !== undefined) await insertRefresh(tx, refresh);
        return { code, grant: made };
      }),
    );
    if (refused !== undefined) throw refused.error;
    return taken;
  }

  /** Records a one-time form token's hash, bound to what the page was shown for (its user). */
  async putForm(hash: string, boundTo: string, expiresAt: string): Promise<void> {
    await inserting("a form token of that hash", () =>
      this.#db.write((tx) =>
        tx.query("INSERT INTO web_forms (hash, bound_to, expires_at) VALUES ($1, $2, $3)", [
          hash,
          boundTo,
          expiresAt,
        ]),
      ),
    );
  }

  /**
   * Uses a form token: deletes it, and tells whether it was there, unexpired at `now` and bound to
   * `boundTo`. A token is used up by any attempt, matching or not.
   */
  async useForm(hash: string, boundTo: string, now: string): Promise<boolean> {
    const r = await this.#db.write((tx) =>
      tx.query<{ bound_to: string; expires_at: string }>(
        "DELETE FROM web_forms WHERE hash = $1 RETURNING bound_to, expires_at",
        [hash],
      ),
    );
    const row = r.rows[0];
    return row !== undefined && row.bound_to === boundTo && row.expires_at > now;
  }

  /**
   * The live confirmation `issuer` holds for `object` of `kind` at `version`, or a new one
   * (05-surfaces «Confirmation page for the user in person»: at most one live token a connection
   * an object at its current version), in one transaction under a lock of the object and issuer.
   * A live row of that version that `usable` takes (its key still in the key file) is given back
   * as it is, and nothing is written; otherwise every live row of the issuer for the object is made
   * void and `make()`'s row is recorded. Live: neither used nor void, and expiring after `now`.
   */
  async issueConfirmation(
    o: {
      readonly tenant: TenantId;
      readonly kind: string;
      readonly object: string;
      readonly version: string;
      readonly issuer: string;
      readonly now: string;
    },
    usable: (e: ConfirmationEntry) => boolean,
    make: () => NewConfirmation,
  ): Promise<ConfirmationEntry> {
    return inserting("a confirmation of that token", () =>
      this.#db.write(async (tx) => {
        await tx.query("SELECT pg_advisory_xact_lock($1::int4, hashtext($2))", [
          CONFIRM_LOCK,
          JSON.stringify([o.tenant, o.kind, o.object, o.issuer]),
        ]);
        const live = await tx.query<ConfirmationRow>(
          `SELECT ${CONFIRMATION_COLUMNS} FROM confirmations
             WHERE tenant = $1 AND kind = $2 AND object = $3 AND issuer = $4
               AND used_at IS NULL AND voided_at IS NULL AND expires_at > $5
             ORDER BY issued_at DESC, hash`,
          [o.tenant, o.kind, o.object, o.issuer, o.now],
        );
        const same = live.rows.map(confirmationEntry).find((e) => e.version === o.version);
        if (same !== undefined && usable(same)) return same;
        await tx.query(
          `UPDATE confirmations SET voided_at = $5
             WHERE tenant = $1 AND kind = $2 AND object = $3 AND issuer = $4
               AND used_at IS NULL AND voided_at IS NULL`,
          [o.tenant, o.kind, o.object, o.issuer, o.now],
        );
        const n = make();
        await tx.query(
          `INSERT INTO confirmations (hash, id, key_id, return_hash, account, tenant, kind, object,
               version, issuer, issued_at, expires_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [
            n.hash,
            n.id,
            n.keyId,
            n.returnHash,
            n.account,
            n.tenant,
            n.kind,
            n.object,
            n.version,
            n.issuer,
            n.issuedAt,
            n.expiresAt,
          ],
        );
        return n;
      }),
    );
  }

  /** A confirmation by the SHA-256 of its token (`hash`) or of its way back (`return`). */
  async confirmation(
    by: { readonly hash: string } | { readonly return: string },
  ): Promise<ConfirmationEntry | undefined> {
    const [column, value] = "hash" in by ? ["hash", by.hash] : ["return_hash", by.return];
    const r = await this.#db.read((tx) =>
      tx.query<ConfirmationRow>(
        `SELECT ${CONFIRMATION_COLUMNS} FROM confirmations WHERE ${column} = $1`,
        [value],
      ),
    );
    const row = r.rows[0];
    return row === undefined ? undefined : confirmationEntry(row);
  }

  /** Records that a live confirmation's page was shown at `at`; whether it is live. */
  async showConfirmation(hash: string, at: string): Promise<boolean> {
    const r = await this.#db.write((tx) =>
      tx.query(
        `UPDATE confirmations SET shown_at = $2
           WHERE hash = $1 AND used_at IS NULL AND voided_at IS NULL AND expires_at > $2
           RETURNING 1`,
        [hash, at],
      ),
    );
    return r.rows.length > 0;
  }

  /**
   * Uses a confirmation once: marks it used at `now`, only while it is live and its page was shown
   * at `shownBy` or before (the click delay); the row as it was, or undefined when it was not used
   * now (used or void already, expired, or shown too lately), and then nothing changed.
   */
  async useConfirmation(
    hash: string,
    now: string,
    shownBy: string,
  ): Promise<ConfirmationEntry | undefined> {
    const r = await this.#db.write((tx) =>
      tx.query<ConfirmationRow>(
        `UPDATE confirmations SET used_at = $2
           WHERE hash = $1 AND used_at IS NULL AND voided_at IS NULL AND expires_at > $2
             AND shown_at IS NOT NULL AND shown_at <= $3
           RETURNING ${CONFIRMATION_COLUMNS}`,
        [hash, now, shownBy],
      ),
    );
    const row = r.rows[0];
    return row === undefined ? undefined : confirmationEntry(row);
  }

  /**
   * Deletes expired codes, form tokens, client documents, refresh tokens, device codes and
   * confirmations (used and void ones too, once they would have expired), and the
   * credentials an authorization issued (access tokens and user sessions with a grant) a day after
   * they expired; then the user session grants made more than `SESSION_GRANT_KEPT_SECONDS` before,
   * voided or not, that have neither a credential nor a refresh token left; how many rows went. A
   * used refresh token goes when it would have expired unused: presented after that, it is refused
   * as unknown, no longer as a replay. A credential stays a day past its expiry so that a token
   * presented late is still told it expired; after that it is unknown. Static tokens, sessions
   * issued without a grant and a connection's grants are never touched.
   */
  async sweep(now: string): Promise<number> {
    const credentialsBefore = new Date(
      Date.parse(now) - EXPIRED_CREDENTIAL_KEPT_SECONDS * 1000,
    ).toISOString();
    const grantsBefore = new Date(
      Date.parse(now) - SESSION_GRANT_KEPT_SECONDS * 1000,
    ).toISOString();
    return this.#db.write(async (tx) => {
      // The grants this sweep is to delete, locked before any of their credentials and refresh
      // tokens is: the order a voiding keeps (the grant, then what it issued), so a sweep and a
      // voiding of the same grant wait for each other in turn rather than deadlock
      // (02-architecture «Lock order»).
      await tx.query(
        `SELECT g.id FROM oauth_grants g
           WHERE g.kind = 'session' AND g.created_at <= $1
             AND NOT EXISTS (SELECT 1 FROM credentials c WHERE c.grant_id = g.id
               AND (c.expires_at IS NULL OR c.expires_at > $2))
             AND NOT EXISTS (SELECT 1 FROM oauth_refresh_tokens t WHERE t.grant_id = g.id
               AND t.expires_at > $3)
           ORDER BY g.id FOR UPDATE`,
        [grantsBefore, credentialsBefore, now],
      );
      let n = 0;
      for (const table of [
        "oauth_codes",
        "web_forms",
        "oauth_clients",
        "oauth_refresh_tokens",
        "oauth_device_codes",
        "confirmations",
      ]) {
        const r = await tx.query<{ n: number }>(
          `WITH gone AS (DELETE FROM ${table} WHERE expires_at <= $1 RETURNING 1)
             SELECT count(*)::int AS n FROM gone`,
          [now],
        );
        n += Number(r.rows[0]?.n ?? 0);
      }
      const r = await tx.query<{ n: number }>(
        `WITH gone AS (DELETE FROM credentials
             WHERE grant_id IS NOT NULL AND expires_at IS NOT NULL AND expires_at <= $1
             RETURNING 1)
           SELECT count(*)::int AS n FROM gone`,
        [credentialsBefore],
      );
      n += Number(r.rows[0]?.n ?? 0);
      // An operation to be confirmed, a day after it ended (its expiry, when nothing ended it).
      const p = await tx.query<{ n: number }>(
        `WITH gone AS (DELETE FROM pending_operations
             WHERE COALESCE(ended_at, expires_at) <= $1 RETURNING 1)
           SELECT count(*)::int AS n FROM gone`,
        [new Date(Date.parse(now) - PENDING_KEPT_SECONDS * 1000).toISOString()],
      );
      n += Number(p.rows[0]?.n ?? 0);
      // Nothing is issued from such a grant again: a refresh needs its refresh token, and a code or
      // an assertion makes a grant of its own.
      const g = await tx.query<{ n: number }>(
        `WITH gone AS (DELETE FROM oauth_grants g
             WHERE g.kind = 'session' AND g.created_at <= $1
               AND NOT EXISTS (SELECT 1 FROM credentials c WHERE c.grant_id = g.id)
               AND NOT EXISTS (SELECT 1 FROM oauth_refresh_tokens t WHERE t.grant_id = g.id)
             RETURNING 1)
           SELECT count(*)::int AS n FROM gone`,
        [grantsBefore],
      );
      n += Number(g.rows[0]?.n ?? 0);
      return n;
    });
  }
}
