// The server mode's process (docs/zh-CN/spec/06-cli.md §4.1 `saveslot server start`, «Server mode configuration»;
// 02-architecture §5, §7, §9): it only assembles. The control database is opened and every set of
// tables in it checked, never made (that is `saveslot server init`'s); the handle keys are read;
// tenants are lent by the pool; requests are taken on TCP and go, in this order, to:
//
//   GET /health and GET /ready (no token) → for /v1/, /oauth/token and /oauth/revoke, the CORS headers
//   (05-surfaces §13) → the request's source (behind trusted proxies; none: 400) → a listed
//   origin's preflight answered → the identity provider's own paths → the authorization server
//   (/.well-known/oauth-*, /oauth/*) → for /v1/ and /mcp, a page of another site refused (its
//   `Origin`, 05-surfaces §14; on /v1/ a listed origin is not another site's) → the HTTP adapter →
//   the MCP adapter → 404.
//
// A token issued by an authorization is good only at the address it was issued for (its
// audience, checked with every credential).
// Expired codes, form tokens, client documents, refresh tokens and device codes, and the
// credentials an authorization issued a day after they expired, are swept every SWEEP_MS. A
// connection revoked through /v1 or MCP takes its refresh tokens with it.
//
// Each route is matched on the request target's parsed path, as the adapters match theirs, so an
// absolute-form target (`GET http://host/account/login`) goes where its path does. A request's body
// is read here only on the identity provider's paths, for its form; the authorization server reads
// its own; every other request reaches its handler with its body unread.
//
// `/health` answers 200 in every state, the state in its body; `/ready` answers 200 only while the
// state is `ready`, 503 otherwise: what a load balancer and a readiness probe ask. Closing goes in
// three steps, each bounded (06-cli §4.1 `saveslot server start`): (1) the state turns `stopping`,
// so `/ready` answers 503, while every request is still served as before, for the drain
// (`SAVESLOT_SHUTDOWN_DRAIN`) that lets the load balancer stop sending; (2) no new connection is
// taken and a request on one still open is refused as `stopping`, an import still reading its body
// ends, and the requests in progress are waited for up to the timeout
// (`SAVESLOT_SHUTDOWN_TIMEOUT`), after which the connections still open are cut; (3) the tenants
// are closed (their reads written, their high water moved up), for at most TENANTS_CLOSE_MS, then
// the lock is released and the control database closed. A second signal (`hurry`) skips what is
// left of (1) and (2). While it runs it holds the control database's "the server is
// running" lock (./server-lock.ts), taken before anything else: a second server does not start on
// the same control database, and `server restore` does nothing while it runs. The lock is held by
// the control database's connection: when that connection goes away (the database restarted, a
// failover, a middlebox dropping it), the lock is gone too, so the server stops serving at once
// (health `failed`, every other request 503) and `failed` resolves: its host exits for the process
// manager to start it again, which takes the lock anew.

import { access, realpath } from "node:fs/promises";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type Api,
  type ApiContext,
  addSecurityHeaders,
  artifactInvitationPage,
  clientFetcher,
  corsHeaders,
  createMcpAdapter,
  crossOriginPath,
  type HealthBody,
  handleApi,
  handleMcp,
  handleOAuth,
  handlePublic,
  hashedFiles,
  keepIdleConnections,
  langOf,
  oauthTexts,
  originGuard,
  PREFLIGHT_HEADERS,
  PUBLIC_EVALUATE_PATH,
  type PublicApi,
  publicSources,
  refusePublic,
  requestField,
  requestTarget,
  sendError,
  serveWebFile,
  VIEW_EVALUATE_PATH,
  VIEWER_API_HEADERS,
  VIEWER_HEADERS,
  WEB_LOGIN_PATH,
  withRefusalPage,
} from "@fluxvita/saveslot-server";
import {
  ACTIVITY_WAIT_DEFAULTS,
  type AccessKinds,
  ActivityWaits,
  ArtifactPublishing,
  ArtifactSharing,
  artifactAccess,
  CallRecorder,
  type CellIdentity,
  CLIENT_PATH,
  CONFIRM_KEY_PURPOSE,
  ConfigFingerprintMismatch,
  ConfigFingerprintNotRecorded,
  Confirmations,
  ContractError,
  ControlPendingOperations,
  type ControlUpgradeEvent,
  CursorKeys,
  checkAudience,
  checkConfigFingerprint,
  checkTableFormats,
  controlImportHolders,
  controlResidueLock,
  countOthersAtWork,
  DCR_KEY_PURPOSE,
  DEFAULT_APP_ROLE,
  DEFAULT_DELETION_GRACE_S,
  DEFAULT_SQL_ROLE,
  type DiscardDatabase,
  deletionDeferredLines,
  errorKind,
  type FingerprintDifference,
  fingerprintOf,
  HOLD_KEEPALIVE,
  InvitationAccess,
  Invitations,
  importServerRequest,
  inOrder,
  LOGIN_FORM_PURPOSE,
  LOGOUT_PATH,
  layerFields,
  markRecentLogin,
  normalizeAddress,
  type OAuthDeps,
  type OAuthStore,
  type Operation,
  openControlPlane,
  openOAuthStore,
  openWebSessions,
  PublicView,
  RECENT_LOGIN_SECONDS,
  REQUEST_ID_HEADER,
  REQUESTS_CLEANUP_MS,
  ResidueRunner,
  raiseServerGeneration,
  refuseUnknownFormats,
  rememberRequestId,
  requestIdOf,
  requestSource,
  residueContext,
  SharedOpening,
  SharedViews,
  SharedWithMe,
  SharingOperations,
  serverCallers,
  serverGeneration,
  serverUserCaller,
  sqlStateOf,
  stagingDiscarder,
  sweepWebSessions,
  TableFormatError,
  type TableFormatOverrides,
  type TableGroup,
  TenantAdmission,
  type TenantId,
  TenantPool,
  type TenantPoolOptions,
  TenantRateLimiter,
  tableFormats,
  trustedProxies,
  type UserId,
  upgradeTables,
  VIEW_CREDENTIAL_PURPOSE,
  WEB_CSRF_PURPOSE,
  WEB_ISSUER,
  type WebSessions,
} from "@fluxvita/saveslot-service";
import {
  type ControlDatabase,
  discardDatabase,
  openControlDatabase,
  PostgresBackend,
  type PostgresBackendOptions,
} from "@fluxvita/saveslot-store-postgres";
import { identityRequest, readForm, sendIdentityResponse } from "./identity-http.ts";
import { ReconnectingControlDatabase } from "./reconnecting-control.ts";
import {
  type DatabaseAt,
  DEFAULT_TENANTS,
  type ServerConfig,
  TENANT_REQUESTS_MAX,
} from "./server-config.ts";
import { cellDeletions, DELETION_SCAN_MS } from "./server-deletions.ts";
import { openIdentity, readIdentity } from "./server-identity.ts";
import { readKnownApps } from "./server-known-apps.ts";
import { readLinkedProvider } from "./server-linked-provider.ts";
import {
  awaitServerLock,
  releaseServerLock,
  releaseSharedServerLock,
  shareServerLock,
  tryShareServerLock,
} from "./server-lock.ts";
import { SeverableBackend } from "./severable-backend.ts";

/** An upgrade's event as a log entry's fields: the group, the step or formats, and what it counted. */
function upgradeFields(e: ControlUpgradeEvent): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(e)) {
    if (k === "event") continue;
    if (k === "counts") {
      for (const [c, n] of Object.entries(v as Readonly<Record<string, number>>))
        out[c] = String(n);
    } else out[k] = String(v);
  }
  return out;
}

/** The SQLSTATE of an error as a log line's field, when it has one. */
const sqlStateField = (e: unknown): { sql_state?: string } => {
  const s = sqlStateOf(e);
  return s === undefined ? {} : { sql_state: s };
};

/** How often the authorization server's expired rows are swept. */
export const SWEEP_MS = 10 * 60 * 1000;
/** How often the server scans for deletions that fell due (02-architecture «Background tasks»). */
export const DUE_SCAN_MS = 60 * 1000;

/**
 * How long a server whose control database's connection broke tries to get back to it before it
 * gives up and stops (02-architecture §7 «Break of the control database»): a managed database's failover is measured
 * in seconds; past this it is no short break, and the process manager starts the server anew. Each
 * try is bounded by the time left, so it is a bound a hung try does not stretch.
 */
export const RECONNECT_MS = 30_000;
/** The first wait between two tries, doubled each time up to RECONNECT_MOST_MS. */
const RECONNECT_FIRST_MS = 250;
const RECONNECT_MOST_MS = 2_000;

/**
 * `p`'s value, or undefined once `ms` has passed without one; a value that comes after that is
 * given to `late` (a connection opened too late is closed), an error after it dropped.
 */
async function within<T>(p: Promise<T>, ms: number, late: (v: T) => void): Promise<T | undefined> {
  const out = Symbol("out");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const r = await Promise.race([
    p,
    new Promise<typeof out>((resolve) => {
      timer = setTimeout(() => resolve(out), Math.max(0, ms));
    }),
  ]).finally(() => clearTimeout(timer));
  if (r !== out) return r as T;
  p.then(late, () => {});
  return undefined;
}

/** How long closing waits for the tenants to close (step 3) before it goes on without them. */
export const TENANTS_CLOSE_MS = 10_000;

/** A group of the control database's tables `start` found missing, or of a format it does not know. */
export class ServerStartRefused extends Error {
  override readonly name = "ServerStartRefused";
  readonly set: TableGroup;
  readonly reason: "not_initialized" | "format";
  constructor(set: ServerStartRefused["set"], reason: ServerStartRefused["reason"]) {
    super(
      `the control database's ${set} tables are ${reason === "format" ? "of another format" : "not there"}`,
    );
    this.set = set;
    this.reason = reason;
  }
}

/**
 * The control database has a group of tables this version does not know (02-architecture §8): the
 * group, and the version that added it when the group recorded one.
 */
/**
 * The service origin's paths (13-web-viewer/01-origins §1): never served on the viewer origin, and
 * never taken there for a client-side route.
 */
const SERVICE_ONLY = /^\/(?:v1|mcp|oauth|account|\.well-known)(?:\/|$)/;

/** The web viewer is on, and its built files are not where they are looked for. */
export class WebFilesMissing extends Error {
  override readonly name = "WebFilesMissing";
  readonly dir: string;
  constructor(dir: string) {
    super(`the web viewer's files are not in ${dir}`);
    this.dir = dir;
  }
}

/**
 * Whether the host a request names (`requestTarget`: its `Host` as it came, or an absolute-form
 * target's authority; 01-origins §1: `X-Forwarded-Host` is never read) is the host of `origin`,
 * its scheme's default port left out as a browser leaves it.
 */
function hostIs(host: string | undefined, origin: string): boolean {
  if (host === undefined || host === "" || /[/\\@?#\s]/.test(host)) return false;
  try {
    const want = new URL(origin);
    return new URL(`${want.protocol}//${host}`).host === want.host;
  } catch {
    return false;
  }
}

export class UnknownTableGroup extends Error {
  override readonly name = "UnknownTableGroup";
  readonly group: string;
  readonly since: string | undefined;
  constructor(group: string, since: string | undefined) {
    super(`the control database has the ${group} tables, which this version does not know`);
    this.group = group;
    this.since = since;
  }
}

/** A step of the control database's upgrade failed: the step and the SQLSTATE, no database text. */
export class ControlUpgradeFailed extends Error {
  override readonly name = "ControlUpgradeFailed";
  readonly tables: TableGroup;
  readonly step: string;
  readonly sqlState: string | undefined;
  constructor(tables: TableGroup, step: string, sqlState: string | undefined) {
    super(`step ${step} of the control database's ${tables} tables' upgrade failed`);
    this.tables = tables;
    this.step = step;
    this.sqlState = sqlState;
  }
}

/** This process's settings differ from the deployment's (06-cli §4.1 «Settings every process shares»). */
export class ServerConfigRefused extends Error {
  override readonly name = "ServerConfigRefused";
  readonly differences: readonly FingerprintDifference[];
  constructor(differences: readonly FingerprintDifference[]) {
    super(`settings differ from the deployment's: ${differences.map((d) => d.item).join(", ")}`);
    this.differences = differences;
  }
}

/**
 * No settings recorded while other processes run (the server lock had only shared): not guessed
 * at, nothing recorded; every process is stopped and one started to record them (06-cli §4.1
 * «Settings every process shares»).
 */
export class ServerConfigNotRecorded extends Error {
  override readonly name = "ServerConfigNotRecorded";
  constructor() {
    super("the deployment's settings are not recorded, and other servers run");
  }
}

/** The cell could not be reached to tell its cluster apart; the message names nothing of it. */
export class CellUnreachable extends Error {
  override readonly name = "CellUnreachable";
}

/**
 * The cell's server refused to say which it is, otherwise than by giving no system identifier
 * (which falls back to its address): its SQLSTATE, never the server's words.
 */
export class CellIdentityRefused extends Error {
  override readonly name = "CellIdentityRefused";
  readonly sqlState: string | undefined;
  constructor(sqlState: string | undefined) {
    super(
      `the cell's database server refused to say which it is${sqlState !== undefined ? ` (SQLSTATE ${sqlState})` : ""}`,
    );
    this.sqlState = sqlState;
  }
}

/**
 * One line on the standard output, resolved once it is handed to the system: while the output is
 * not read (a collector stopped), what waits counts against the call records' bound.
 */
function stdoutLine(line: string): Promise<void> {
  return new Promise((resolve, reject) => {
    process.stdout.write(`${line}\n`, (e) => (e ? reject(e) : resolve()));
  });
}

/** The control database could not be reached; the driver's message is not kept (it may name hosts). */
export class ControlUnreachable extends Error {
  override readonly name = "ControlUnreachable";
}

/** Another server holds the control database's "the server is running" lock. */
export class ServerAlreadyRunning extends Error {
  override readonly name = "ServerAlreadyRunning";
}

/** Told to stop (`signal`) while it waited for or took the server lock: nothing was done. */
export class ServerStartStopped extends Error {
  override readonly name = "ServerStartStopped";
}

/**
 * The control database is of an older format while other processes run on it (the server lock had
 * only shared): it is upgraded only by a process that holds the lock alone, every other stopped.
 */
export class ControlUpgradeNeedsAlone extends Error {
  override readonly name = "ControlUpgradeNeedsAlone";
  readonly tables: TableGroup;
  constructor(tables: TableGroup) {
    super(
      `the control database's ${tables} tables are of an older format, and other servers run on it`,
    );
    this.tables = tables;
  }
}

export interface RunServerOptions {
  readonly config: ServerConfig;
  /** This saveslot's version, for `/health`. */
  readonly version: string;
  /** Opens the control database (a test gives one of its own backend's). */
  readonly openControl?: (at: DatabaseAt) => Promise<ControlDatabase>;
  /** The tenants' storage (a test gives its own); PostgreSQL in the configured cell otherwise. */
  readonly backend?: TenantPoolOptions["backend"];
  /** Drops a tenant's database an import left behind (a test gives its own); `cellDiscarder`'s otherwise. */
  readonly discardDatabase?: DiscardDatabase;
  readonly now?: () => string;
  /** How long an unused tenant stays open (the configuration's `tenants.idleSeconds` otherwise). */
  readonly idleMs?: number;
  readonly log?: (fields: Readonly<Record<string, string | number>>) => void;
  readonly warn?: (event: string, fields: Readonly<Record<string, string>>) => void;
  /** Aborted while it waits for the server lock (a stop signal): the wait ends at once. */
  readonly signal?: AbortSignal;
  /**
   * Where call records go when the configuration turns them on: one line each, resolved once it is
   * written (a test gives its own); the standard output otherwise.
   */
  readonly callRecordSink?: (line: string) => Promise<void>;
  /** Sees each MCP tool call's contract result (the contract tests' MCP driver reads it). */
  readonly onToolResult?: ApiContext["onToolResult"];
  /** Tests only: how long an import's body may give nothing (local-import.ts's default otherwise). */
  readonly importBodyIdleMs?: number;
  /**
   * Tests only: the sweep's interval (SWEEP_MS otherwise), and a look at each sweep; the closing's
   * three bounds in milliseconds (the configuration's, and TENANTS_CLOSE_MS, otherwise).
   */
  readonly testing?: {
    readonly sweepMs?: number;
    /** How often the due-time scan runs (DUE_SCAN_MS otherwise). */
    readonly dueScanMs?: number;
    /** How often the tenants open are cleaned of expired idempotency records (REQUESTS_CLEANUP_MS otherwise). */
    readonly requestsCleanupMs?: number;
    readonly onSweep?: () => void;
    readonly drainMs?: number;
    readonly timeoutMs?: number;
    readonly tenantsCloseMs?: number;
    /** The cell backend's format and upgrade steps (the kernel's otherwise). */
    readonly formatUpgrade?: PostgresBackendOptions["formatUpgrade"];
    /** A group of the control database's tables of another format, with other steps (02 §8). */
    readonly tableFormats?: TableFormatOverrides;
    /** How long a use waits for a place among the open tenants (OPEN_WAIT_MS otherwise). */
    readonly openWaitMs?: number;
    /** How long a broken control database is tried again (RECONNECT_MS otherwise). */
    readonly reconnectMs?: number;
    /** How long a start waits for the server lock (SHARED_WAIT_MS otherwise). */
    readonly sharedWaitMs?: number;
    /** The operations a web session may call (`WEB_OPERATIONS` otherwise). */
    readonly webOperations?: ReadonlySet<Operation>;
    /**
     * The waiting long polls of `activity` (made from the configuration's bounds otherwise): a test
     * gives one of its own to see when a long poll has let its tenant go and waits.
     */
    readonly activityWaits?: ActivityWaits;
    /** How often whole tenant deletions are scanned for (DELETION_SCAN_MS otherwise). */
    readonly deletionScanMs?: number;
  };
  /** Tests only: the client documents' fetcher (the network's otherwise). */
  readonly fetchClient?: OAuthDeps["fetchClient"];
  /**
   * The web viewer's built files (13-web-viewer/01-origins §2): a directory holding `index.html`.
   * Absent: the `web` directory beside this module, where the release puts them.
   */
  readonly webFiles?: string;
}

/**
 * Drops a database of the one cell (the PostgreSQL backend's `discardDatabase`, whose guard refuses
 * any but the tenant's staging databases and the one an import replaced). A tenant recorded in
 * another cell is refused, nothing dropped: a self-hosted server has one cell.
 */
export function cellDiscarder(config: ServerConfig): DiscardDatabase {
  return async ({ cell, ...request }) => {
    if (cell !== config.cellName) {
      throw new Error("the tenant's database is not in this server's cell");
    }
    await discardDatabase(config.cell, request);
  };
}

/**
 * The one cell's storage backend for a server command, its storage format upgrades written to `log`
 * (02-architecture §8): `upgrading`, `upgrade_step`, `upgraded`, and `upgrade_failed` with the step
 * and the SQLSTATE, each with the tenant's database; never the database's message; and
 * `read_connection_refused` with the database and its SQLSTATE (02-architecture §9). With
 * `readConnections`, the process's places for read-only connections (§7 «Connection»).
 * `formatUpgrade` is for tests only.
 */
export function cellBackend(
  config: ServerConfig,
  log: (event: string, fields: Readonly<Record<string, string>>) => void,
  formatUpgrade?: PostgresBackendOptions["formatUpgrade"],
  o: { readonly readConnections?: number } = {},
): PostgresBackend {
  return new PostgresBackend({
    cells: { [config.cellName]: config.cell },
    ...(o.readConnections !== undefined ? { readConnections: o.readConnections } : {}),
    rewriteLimitBytes: config.residueRewriteLimitMb * 1024 * 1024,
    onEvent: (event, fields) =>
      log(event, Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, String(v)]))),
    ...(formatUpgrade !== undefined ? { formatUpgrade } : {}),
  });
}

/**
 * The service log's `residue_cleanup_not_done` (and, at start, `residue_cleanup_unavailable`) with
 * `pg_switch_wal` missing names where to grant it (02-architecture §9 «Service log (server mode)»):
 * `grant`, the statement, and `in`, the cell's maintenance database, where the clean-up runs it.
 * One that rewrites nothing until the operator lets it says which setting does (`set`), and one
 * that may after a restart too says so (`until`). Every other event goes on as it is.
 */
export function grantWhere(
  log: (event: string, fields: Readonly<Record<string, string>>) => void,
  config: Pick<ServerConfig, "cell">,
): (event: string, fields: Readonly<Record<string, string>>) => void {
  return (event, fields) =>
    log(
      event,
      event === "residue_cleanup_not_done" ? withLimit(withGrant(fields, config)) : fields,
    );
}

/** `fields` with `set`, and `until`, where the clean-up waits for the operator (`grantWhere`). */
function withLimit(fields: Readonly<Record<string, string>>): Readonly<Record<string, string>> {
  const why = fields["why"];
  if (why !== "rewrite_too_large" && why !== "checkpoint_unreadable") return fields;
  return {
    ...fields,
    set: `SAVESLOT_RESIDUE_REWRITE_LIMIT_MB=${fields["rewrite_mb"] ?? ""}`,
    ...(why === "checkpoint_unreadable" ? { until: "restart" } : {}),
  };
}

/** `fields` with `grant` and `in` added when their `missing` has `pg_switch_wal` (`grantWhere`). */
export function withGrant(
  fields: Readonly<Record<string, string>>,
  config: Pick<ServerConfig, "cell">,
): Readonly<Record<string, string>> {
  if (!(fields["missing"]?.split(",") ?? []).includes("pg_switch_wal")) return fields;
  return {
    ...fields,
    grant: `GRANT EXECUTE ON FUNCTION pg_switch_wal() TO "${config.cell.user}"`,
    in: config.cell.maintenanceDatabase ?? "postgres",
  };
}

/**
 * The cell's cluster as the fingerprint tells it apart: asked of the PostgreSQL backend; a backend
 * that cannot be asked (a test's own) gives the cell's address without its credentials. A server
 * not reached, or whose connection broke, is `CellUnreachable` (to retry); any other failure is
 * `CellIdentityRefused`, with its SQLSTATE (settled: a retry does not change it).
 */
export async function cellIdentityOf(
  backend: TenantPoolOptions["backend"],
  config: ServerConfig,
): Promise<CellIdentity> {
  if (backend instanceof PostgresBackend) {
    try {
      return await backend.clusterIdentity(config.cellName);
    } catch (e) {
      const code = (e as { code?: unknown }).code;
      if (code === "connection_failed" || code === "connection_lost") {
        throw new CellUnreachable("the cell's database server could not be asked which it is");
      }
      throw new CellIdentityRefused((e as { sqlState?: string }).sqlState);
    }
  }
  const c = config.cell;
  return { by: "url", value: `${c.host}:${c.port ?? 5432}/${c.maintenanceDatabase ?? "postgres"}` };
}

export interface RunningServer {
  /** Where it listens (the port the system gave when the configuration asked for 0). */
  readonly address: { readonly host: string; readonly port: number };
  /**
   * Resolves when the server cannot go on: its control database's connection went away, and the
   * lock with it. It serves nothing more; the host closes it and exits.
   */
  readonly failed: Promise<void>;
  /**
   * Closes in the three steps above; called again, the same closing. Resolves once the lock is
   * released and the control database closed, saying whether step 3 gave up on a tenant: a use
   * still stuck then holds its database connection, which keeps the process up until it ends.
   */
  close(): Promise<{ readonly tenantsLeft: boolean }>;
  /**
   * A second stop signal: what is left of the drain and of the wait for the requests in progress is
   * skipped (the connections still open are cut); the tenants are still closed and the lock
   * released. Before close(), nothing.
   */
  hurry(): void;
}

/**
 * Starts the server mode. Throws `ServerIdentityRefused` for the external login's settings,
 * `KnownAppsRefused` for the list of known apps,
 * `ControlUnreachable`, `ServerAlreadyRunning`, `ServerStartStopped` when `signal` ended its wait for
 * the lock, `ServerStartRefused` or `IdentityTablesRefused` for tables it cannot use,
 * `ServerConfigNotRecorded`, `HandleKeyFileError` for the key file; nothing is left open.
 */
/**
 * The route names of the identity providers' own paths, written out like the other routes
 * (`oauth.token`, `oauth.device_verify`). A provider's path not listed is logged as `identity`.
 */
const IDENTITY_ROUTES: Readonly<Record<string, string>> = {
  "/oauth/identity/callback": "oauth.identity_callback",
  "/oauth/identity/logout": "oauth.identity_logout",
  "/oauth/identity/client": "oauth.identity_client",
  "/account/login": "account.login",
  "/account/logout": "account.logout",
};

export async function runServer(o: RunServerOptions): Promise<RunningServer> {
  const { config } = o;
  // The application-layer role (06-cli §4.1 `SAVESLOT_APP_ROLE`), taken once: the pool, a
  // request's caller and the confirmation page's user caller are served its storage as one role.
  const appRole = config.appRole ?? DEFAULT_APP_ROLE;
  const sqlRole = config.sqlRole ?? DEFAULT_SQL_ROLE;
  const now = o.now ?? (() => new Date().toISOString());
  const log = o.log ?? (() => {});
  /** A request line (02-architecture §9 «The service log»): its kind, version and time added. */
  const requestLine = (fields: Readonly<Record<string, string | number>>) =>
    log({ record: "request", v: 1, at: new Date().toISOString(), ...fields });
  const warn = o.warn ?? (() => {});
  // The call records, when the deployer turned them on (02-architecture §9 «Call record»): on the
  // standard output, never waited for (CallRecorder's bound); off, nothing more is written.
  const callRecords =
    config.callRecords === true
      ? new CallRecorder({ sink: o.callRecordSink ?? stdoutLine, warn })
      : undefined;
  // The external login's settings read before anything is opened.
  const external = await readIdentity(config);
  const knownApps = await readKnownApps(config);
  // The provider of linked tables, its key read before anything is opened.
  const linked = await readLinkedProvider(config);
  // The viewer's built files, when it is on: looked for before anything is opened or written, so
  // that a build without them is refused with nothing changed.
  let webRoot: string | undefined;
  if (config.web !== undefined) {
    const dir = o.webFiles ?? join(dirname(fileURLToPath(import.meta.url)), "web");
    try {
      webRoot = await realpath(dir);
      await access(join(webRoot, "index.html"));
    } catch {
      throw new WebFilesMissing(dir);
    }
  }
  const webHashed: ReadonlySet<string> =
    webRoot === undefined ? new Set() : await hashedFiles(webRoot);
  const openControl = o.openControl ?? ((at) => openControlDatabase(at.cell, at.database));
  // One object every part holds, over whichever connection is current (02-architecture §7
  // «Break of the control database»).
  let db: ReconnectingControlDatabase;
  try {
    db = new ReconnectingControlDatabase(await openControl(config.control));
  } catch {
    throw new ControlUnreachable("the control database could not be reached");
  }
  let state: HealthBody["state"] = "starting";
  // Whether requests are served: from ready until step 2 of closing, or the control database lost.
  // Apart from the state, which turns `stopping` at step 1 while requests are still served.
  let serving = false;
  // The control database given up for good (`failed`), or its connection broken and being got back
  // to (`broken`, 02-architecture §7 «Break of the control database»).
  let lost = false;
  let broken = false;
  // Whether the server was ready once: a break before then is a failed start, not reconnected.
  let wasReady = false;
  let closingStarted = false;
  // The server generation this process raised (the lock had alone) or read (had shared) at start.
  let generation: bigint | undefined;
  let fail!: () => void;
  const failed = new Promise<void>((resolve) => {
    fail = resolve;
  });
  db.onLost(() => {
    lost = true;
    broken = false;
    serving = false;
    state = "failed";
    fail();
  });
  let pool: TenantPool | undefined;
  /** The waiting long polls of `activity` in this process (05-surfaces section 14). */
  const activityWaits =
    o.testing?.activityWaits ?? new ActivityWaits(config.activityWaits ?? ACTIVITY_WAIT_DEFAULTS);
  // The residue clean-up after the execution of due deletions (02-architecture §7 «Physical erasure on time»):
  // one for the process, its lock across processes on the process's own control connection.
  let residue: ResidueRunner | undefined;
  // Every tenant store this process has open, whoever opened it: cut at a break.
  let stores: SeverableBackend | undefined;
  /** Gives the control database up: the server stops, and its host exits 7 for it to be started anew. */
  const giveUp = (why: "unreachable" | "lock_taken" | "generation" | "starting" | "closing") => {
    warn("control_database_given_up", { why });
    db.giveUp();
  };
  /**
   * Gets back to the control database after a break (02-architecture §7 «Break of the control database»): tries at
   * once, then every RECONNECT_FIRST_MS doubled up to RECONNECT_MOST_MS, for RECONNECT_MS at most,
   * each try (opening, the lock, the generation) bounded by the time left. Connected, it takes the
   * lock shared again (another session holding it alone: gives up) and reads the generation (not
   * the one kept: someone held the lock alone meanwhile, and may have restored a tenant, upgraded
   * the control database or rewritten the settings every process shares; gives up). Both in order,
   * it serves on.
   */
  const reconnect = async () => {
    const started = performance.now();
    const until = started + (o.testing?.reconnectMs ?? RECONNECT_MS);
    let wait = RECONNECT_FIRST_MS;
    for (;;) {
      if (closingStarted) return giveUp("closing");
      let c: ControlDatabase | undefined;
      let got: "ok" | "lock_taken" | "generation" | undefined;
      try {
        c = await within(openControl(config.control), until - performance.now(), (late) => {
          void late.close().catch(() => {});
        });
        const conn = c;
        if (conn !== undefined) {
          got = await within(
            (async () => {
              // Each statement of the try ends on the server by the window's end: a try given up
              // closes its connection, and a statement hung on the server (the generation's row
              // locked) would keep the session, and its shared hold of the lock, alive past it.
              const left = Math.max(1, Math.floor(until - performance.now()));
              await conn.write((tx) => tx.query(`SET statement_timeout = ${left}`));
              if (!(await tryShareServerLock(conn))) return "lock_taken" as const;
              if ((await serverGeneration(conn)) !== generation) return "generation" as const;
              // Best effort, as at start: a refusal leaves the server's own keepalive. Within the
              // window too: a connection gone half-open here would hang on them past it.
              for (const sql of HOLD_KEEPALIVE)
                await conn.write((tx) => tx.query(sql)).catch(() => {});
              await conn.write((tx) => tx.query("RESET statement_timeout"));
              return "ok" as const;
            })(),
            until - performance.now(),
            () => {},
          );
        }
      } catch {
        got = undefined;
      }
      // A connection not taken on is closed: its lock goes with it, and a statement hung on it ends.
      if (got !== "ok") void c?.close().catch(() => {});
      if (got === "lock_taken" || got === "generation") return giveUp(got);
      if (got === undefined || c === undefined) {
        if (performance.now() + wait >= until) return giveUp("unreachable");
        await new Promise((r) => setTimeout(r, wait));
        wait = Math.min(wait * 2, RECONNECT_MOST_MS);
        continue;
      }
      // Nothing awaited from here to serving: a closing that began meanwhile is seen here.
      if (closingStarted) {
        void c.close().catch(() => {});
        return giveUp("closing");
      }
      db.attach(c);
      broken = false;
      stores?.resume();
      state = "ready";
      serving = true;
      warn("control_database_reconnected", { ms: String(Math.round(performance.now() - started)) });
      return;
    }
  };
  /**
   * The control database's connection broke (02-architecture §7 «Break of the control database»): the lock is gone
   * with it, so every tenant open is cut at once, and nothing new is taken (`starting`, `/ready`
   * 503, `/v1` `unavailable`) while the server gets back to it. A break before the server was ready,
   * or once it is closing, is given up at once.
   */
  db.onBreak(() => {
    warn("control_database_lost", {});
    serving = false;
    stores?.severAll();
    if (!wasReady || closingStarted) return giveUp(closingStarted ? "closing" : "starting");
    broken = true;
    state = "starting";
    void reconnect();
  });
  try {
    // "The server is running" (02-architecture §9): tried alone first, then shared, again and
    // again while a restore, an upgrade or another process's start holds it alone. Had alone, no
    // other process runs: the control database is upgraded and the settings recorded here, then
    // the lock goes down to shared. Had shared, others run: nothing is upgraded or recorded. Held
    // shared until it closes. `signal` ends the wait at once.
    const waitMs = o.testing?.sharedWaitMs;
    const had = await awaitServerLock(db, {
      ...(waitMs !== undefined ? { ms: waitMs } : {}),
      ...(o.signal !== undefined ? { signal: o.signal } : {}),
    });
    if (had === undefined) {
      if (o.signal?.aborted === true) {
        throw new ServerStartStopped("told to stop while waiting for the server lock");
      }
      throw new ServerAlreadyRunning(
        "the server lock is held alone: a restore, an upgrade, or another server starting",
      );
    }
    // Stopped while a try that then had it was under way: let go as it was had, nothing done.
    if (o.signal?.aborted === true) {
      await (had === "alone" ? releaseServerLock(db) : releaseSharedServerLock(db));
      throw new ServerStartStopped("told to stop while taking the server lock");
    }
    const alone = had === "alone";
    // The server generation (02-architecture §7 «Break of the control database»): raised as soon as the lock is had
    // alone, before anything is upgraded or recorded, so that a process whose connection broke
    // meanwhile gives up even if this start fails after changing something; read when it is had
    // shared. Kept, to be compared once connected again after a break.
    // A group or a format this version does not know: refused before anything is written, the
    // generation included (02-architecture §8 "nothing changed").
    const formats = tableFormats(o.testing?.tableFormats);
    try {
      await refuseUnknownFormats(db, inOrder(formats));
    } catch (e) {
      if (!(e instanceof TableFormatError)) throw e;
      throw e.code === "unknown_table_group"
        ? new UnknownTableGroup(e.group ?? "", e.since)
        : new ServerStartRefused(e.tables, "format");
    }
    if (alone) generation = await raiseServerGeneration(db);
    // The lock lives on this connection: a host that crashes or loses the network is found gone,
    // and its shared hold released, within about a minute rather than the default two hours, so
    // that a restore is not held back that long (02-architecture §9). Best effort, each its own;
    // the first refusal is logged, the connection then on the server's own keepalive.
    let keepaliveTold = false;
    for (const sql of HOLD_KEEPALIVE) {
      await db
        .write((tx) => tx.query(sql))
        .catch((e: unknown) => {
          if (keepaliveTold) return;
          keepaliveTold = true;
          const sqlState = (e as { sqlState?: unknown } | null)?.sqlState;
          warn("keepalive_refused", {
            connection: "server_lock",
            ...(typeof sqlState === "string" ? { sql_state: sqlState } : {}),
          });
        });
    }
    // Every group of the control database's tables made, upgraded only alone, each step in the
    // server's log (02-architecture §8; 06-cli §4.1 `server start`); then every group checked
    // before any is opened: an older one with others running refuses the start, nothing changed.
    try {
      if (alone) {
        await upgradeTables(db, inOrder(formats), {
          onEvent: (e: ControlUpgradeEvent) => warn(e.event, upgradeFields(e)),
        });
      }
      await checkTableFormats(db, inOrder(formats));
    } catch (e) {
      if (!(e instanceof TableFormatError)) throw e;
      if (e.code === "control_upgrade_failed") {
        warn("control_upgrade_failed", {
          tables: e.tables,
          step: e.step ?? "",
          ...(e.sqlState !== undefined ? { sql_state: e.sqlState } : {}),
        });
        throw new ControlUpgradeFailed(e.tables, e.step ?? "", e.sqlState);
      }
      if (e.code === "unknown_table_group") throw new UnknownTableGroup(e.group ?? "", e.since);
      // Older, and other processes run: upgraded only with every process stopped.
      if (e.code.endsWith("_format_old")) throw new ControlUpgradeNeedsAlone(e.tables);
      throw new ServerStartRefused(e.tables, "format");
    }
    const control = await openControlPlane(db, { format: formats.control }).catch((e: unknown) => {
      if ((e as { code?: unknown }).code === "control_not_initialized")
        throw new ServerStartRefused("control", "not_initialized");
      throw e;
    });
    const oauth: OAuthStore = await openOAuthStore(db, { format: formats.oauth }).catch(
      (e: unknown) => {
        if ((e as { code?: unknown }).code === "oauth_not_initialized")
          throw new ServerStartRefused("oauth", "not_initialized");
        throw e;
      },
    );
    // The page for accepting an invitation is there on every deployment (02-architecture §9
    // «Inviting and confirming»); an Artifact is the one kind of access there is.
    const kinds: AccessKinds = { artifact: artifactAccess({ role: appRole }) };
    let sharing: ArtifactSharing | undefined;
    let sharingOperations: SharingOperations | undefined;
    let publicApi: PublicApi | undefined;
    const invitations = {
      service: new Invitations(db, kinds),
      kinds: {
        // The upgrade withdrew the open ones, and none is sent any more.
        artifact: artifactInvitationPage(async () => {
          throw new Error("no invitation to an Artifact is open");
        }),
      },
    };
    // An Artifact's `link` (13-web-viewer/01-origins §2): the deployment's own template, else the
    // viewer origin's address when the viewer is on; neither, none.
    const artifactLink: ((id: string) => string) | undefined =
      config.artifactUrl !== undefined
        ? (id) => (config.artifactUrl as string).replace("{id}", id)
        : config.web !== undefined
          ? (id) => `${(config.web as { origin: string }).origin}/artifacts/${id}`
          : undefined;
    // A receipt's `link` (13-web-viewer/01-origins §2): `SAVESLOT_VIEWER_URL`, else the viewer
    // origin when the viewer is on, before a page's address; neither, none.
    const viewerBase = config.viewerUrl ?? config.web?.origin;
    const viewerLink: ((path: string) => string) | undefined =
      viewerBase !== undefined ? (path) => `${viewerBase}${path}` : undefined;
    // The web viewer's sessions, when it is turned on: its tables made by `server init`.
    const web: WebSessions | undefined =
      config.web === undefined
        ? undefined
        : await openWebSessions(db, { format: formats.web }).catch((e: unknown) => {
            if ((e as { code?: unknown }).code === "web_not_initialized")
              throw new ServerStartRefused("web", "not_initialized");
            throw e;
          });
    // A tenant's storage format upgraded when it is first opened (02-architecture §8): logged.
    // Serving, a tenant's reads may take read-only connections beside its own (02-architecture
    // §7 «Connection»); the one-off commands keep to the one.
    const cellStorage =
      o.backend ??
      cellBackend(config, warn, o.testing?.formatUpgrade, {
        readConnections: config.tenants.readConnections ?? DEFAULT_TENANTS.readConnections,
      });
    // The residue clean-up's grants on the cell's instance, checked once at start on its
    // maintenance database (02-architecture §7 «Privileges residue cleanup needs on PostgreSQL»):
    // any missing, a warning; the server starts all the same. Not asked: not warned of.
    // Any backend that can be asked (the PostgreSQL one; a test's own may stand in for it).
    const asked = cellStorage as {
      residueGrants?: (cell: string) => Promise<readonly string[]>;
    };
    if (typeof asked.residueGrants === "function") {
      const missing = await asked.residueGrants(config.cellName).catch(() => undefined);
      if (missing !== undefined && missing.length > 0) {
        warn("residue_cleanup_unavailable", withGrant({ missing: missing.join(",") }, config));
      }
    }
    // Every part of the server opens tenants through it, so that a break cuts them all.
    stores = new SeverableBackend(cellStorage);
    const backend = stores.backend;
    const cursors = await CursorKeys.fromFile(config.handleKeyFile);
    // A control database connection a request waits for: the imports' holders and the first step
    // of confirming an invitation. Refused as too many, the PostgreSQL backend makes room by closing
    // its idle read-only connections and tries again (02-architecture §7 «Connection»).
    const roomy = cellStorage as { withRoom?: <T>(open: () => Promise<T>) => Promise<T> };
    const openControlWithRoom = () =>
      typeof roomy.withRoom === "function"
        ? roomy.withRoom(() => openControl(config.control))
        : openControl(config.control);
    // The imports' holders across processes (02-architecture §8 «Format versions, export, import and restore»): a
    // connection of the control database of each import's own, its lock released with it.
    const holders = controlImportHolders({
      db,
      open: openControlWithRoom,
      // Once a process: its holder connections fall back to the server's own keepalive.
      onKeepaliveRefused: (sqlState) =>
        warn("keepalive_refused", {
          connection: "import_holder",
          ...(sqlState !== undefined ? { sql_state: sqlState } : {}),
        }),
    });
    const identity = await openIdentity({
      db,
      config,
      external,
      control,
      backend,
      now,
      // The login form's keys, from the key file every process reads (02-architecture §5
      // «Handle signing key»): a form one process gave is taken by another.
      formKeys: cursors.derive(LOGIN_FORM_PURPOSE),
      formats,
      log: warn,
      holders,
    });
    // The settings every process must share, compared with the deployment's (06-cli §4.1
    // «Settings every process shares»).
    const cell = await cellIdentityOf(cellStorage, config);
    const recentLoginSeconds = config.recentLoginSeconds ?? RECENT_LOGIN_SECONDS;
    const fingerprint = fingerprintOf({
      trustedProxies: config.trustedProxies,
      publicUrl: config.publicUrl,
      allowedOrigins: config.allowedOrigins,
      ...(external !== undefined
        ? {
            identity: {
              issuer: external.issuer,
              loginUrl: external.loginUrl,
              kids: external.keys.map((k) => String(k["kid"])),
            },
          }
        : {}),
      handleKeyIds: cursors.keyIds(),
      deletionGraceS: config.deletionGraceSeconds ?? DEFAULT_DELETION_GRACE_S,
      cell,
      appRole,
      sqlRole,
      ...(config.web !== undefined ? { webOrigin: config.web.origin } : {}),
      ...(config.apiAliases !== undefined ? { apiAliases: config.apiAliases } : {}),
      ...(config.artifactUrl !== undefined ? { artifactUrl: config.artifactUrl } : {}),
      ...(config.viewerUrl !== undefined ? { viewerUrl: config.viewerUrl } : {}),
      ...(config.trustVerifiedEmail === true ? { trustVerifiedEmail: true } : {}),
      ...(config.verifyEmailUrl !== undefined ? { verifyEmailUrl: config.verifyEmailUrl } : {}),
      ...(config.web?.helpUrl !== undefined ? { webHelpUrl: config.web.helpUrl } : {}),
      ...(config.web?.homeUrl !== undefined ? { webHomeUrl: config.web.homeUrl } : {}),
      ...(config.hostReturnUrl !== undefined ? { hostReturnUrl: config.hostReturnUrl } : {}),
      recentLoginSeconds,
    });
    // Alone, they are recorded, a change logged (every other process was stopped for it); shared,
    // a change is refused, and so is a deployment with none recorded.
    const checked = await checkConfigFingerprint(db, fingerprint, { exclusive: alone }).catch(
      (e: unknown) => {
        if (e instanceof ConfigFingerprintMismatch) throw new ServerConfigRefused(e.differences);
        if (e instanceof ConfigFingerprintNotRecorded) throw new ServerConfigNotRecorded();
        throw e;
      },
    );
    if (checked.kind === "rewritten") {
      warn("config_fingerprint_changed", {
        items: checked.differences.map((d) => d.item).join(","),
      });
    }
    // Had shared: the generation as recorded (had alone, raised above).
    if (!alone) generation = await serverGeneration(db);
    // Upgraded and recorded: down to shared, so that other processes start beside this one.
    if (alone) await shareServerLock(db);

    pool = new TenantPool({
      holders,
      onAppended: (tenant, heads) => activityWaits.appended(tenant, heads),
      // Always on in server mode: one tenant's uses must not queue without bound in a process
      // (02-architecture §5 «Rate limiting and quotas»).
      admission: new TenantAdmission(config.tenantRequestsMax ?? TENANT_REQUESTS_MAX, {
        now: () => performance.now(),
        onBusy: (tenant, limit) => warn("tenant_busy", { tenant, limit: String(limit) }),
      }),
      residue: {
        afterDue: async (tenant, due) => residue?.afterDue(tenant, due),
        opened: async (tenant, due) => residue?.opened(tenant, due),
      },
      // A seal no import accounts for, lifted on opening (02-architecture §8 «The hold across processes»).
      onSealLifted: (tenant) => warn("tenant_seal_lifted", { tenant }),
      // Its application-layer storage made, or moved to the role, with its layers; or one of the
      // first layer that could have two and was not moved, with why (02-architecture §8
      // «Application-layer storage», §9 `app_storage_layer`).
      appRole,
      // The role restricted SQL runs as (02-architecture §7 «Restricted SQL on PostgreSQL», §9
      // `restricted_sql_role`, `restricted_sql_role_missing`).
      sqlRole,
      onSqlRole: (tenant, x) =>
        warn("restricted_sql_role", {
          tenant,
          enabled: x.enabled ? "1" : "0",
          ...(x.enabled ? {} : { why: x.why }),
          ...(!x.enabled && x.sqlState !== undefined ? { sqlstate: x.sqlState } : {}),
        }),
      onSqlRoleMissing: (tenant, tables) =>
        warn("restricted_sql_role_missing", {
          tenant,
          ...(tables === undefined ? { why: "no_role" } : { tables: String(tables) }),
        }),
      // Its application-layer storage could not be opened: the tenant serves the kernel; only the
      // operations that use the storage are refused (02-architecture §9 `app_storage_unavailable`).
      onAppStorageUnavailable: (tenant, why) =>
        warn("app_storage_unavailable", {
          tenant,
          reason: why.reason,
          ...(why.sqlState !== undefined ? { sqlstate: why.sqlState } : {}),
        }),
      // An Artifact the register has as deleted, found in the tenant's storage and deleted again
      // (12-artifacts/04-lifecycle §2: the database replaced by an earlier one unnoticed).
      onArtifactDeletedAgain: (tenant, artifact) =>
        warn("artifact_deleted_again", { tenant, artifact }),
      // The error's code, or its name when it has none (02-architecture §9), as local mode logs it.
      onRequestsCleanupFailed: (tenant, e) => {
        const code = (e as { code?: unknown } | null)?.code;
        warn("artifact_requests_cleanup_failed", {
          tenant,
          code: typeof code === "string" ? code : e instanceof Error ? e.name : "unknown",
        });
      },
      onAppStorage: (tenant, app) => warn("app_storage_layer", layerFields(tenant, app)),
      control,
      backend,
      idleMs: o.idleMs ?? config.tenants.idleSeconds * 1000,
      maxOpen: config.tenants.maxOpen,
      ...(o.testing?.openWaitMs !== undefined ? { openWaitMs: o.testing.openWaitMs } : {}),
      // The tenant, and whether it waited or the database refused the connection.
      onFull: (tenant, why) => warn("tenant_pool_full", { tenant, why }),
      // A use that waited for a place: got one, or answered busy (02-architecture §9 «The service log»).
      onWaited: (_tenant, w) =>
        warn(w.got ? "tenant_pool_wait" : "tenant_pool_busy", {
          ms: String(w.ms),
          open: String(w.open),
          limit: String(w.limit),
        }),
      // An opening that failed: the store's code and SQLSTATE, never the error's message.
      onOpenFailed: (tenant, e) => {
        const code = (e as { code?: unknown } | null)?.code;
        const sqlState = (e as { sqlState?: unknown } | null)?.sqlState;
        warn("tenant_open_failed", {
          tenant,
          reason: typeof code === "string" ? code : e instanceof Error ? e.name : "unknown",
          ...(typeof sqlState === "string" ? { sql_state: sqlState } : {}),
        });
      },
      // A migration taken up on opening, deferred or failed: IDs and the kind, no value.
      onMigrationDeferred: (tenant, migration, sqlState) =>
        warn("migration_deferred", {
          tenant,
          migration,
          ...(sqlState !== undefined ? { sql_state: sqlState } : {}),
        }),
      onMigrationFailed: (tenant, migration, detail) =>
        warn("migration_failed", {
          tenant,
          migration,
          ...(detail !== undefined ? { detail } : {}),
        }),
      // A deletion due that was not carried out: it stays pending (overdue), tried at the next scan.
      onDeletionDeferred: (tenant, deletion, reason, code) => {
        for (const line of deletionDeferredLines({ tenant, deletion, reason, code }))
          warn(line.event, line.fields);
      },
      // What an earlier release's cancellation left on a row, not put right on opening: IDs only.
      onRowNotRepaired: (tenant, row, code) => warn("row_not_repaired", { tenant, row, code }),
      // A tenant opened again for a use: its connection gone, or another database named for it.
      onReopen: (tenant, why) => warn("tenant_reopened", { tenant, why }),
      // A use refused while a failed storage format upgrade waits out its back-off, once a wait
      // (02-architecture §8 «The upgrade mechanism»): the failure's step and SQLSTATE, or the proof's class and
      // seq, as the backend told the failure, with the tenant's database as there, marked backing
      // off, with the next try.
      onUpgradeBackoff: (tenant, { error, ref, nextAt }) => {
        const e = (error ?? {}) as {
          step?: unknown;
          sqlState?: unknown;
          mismatch?: { class?: unknown; seq?: unknown };
        };
        warn("upgrade_failed", {
          tenant,
          ...(ref.kind === "postgres" ? { database: ref.database } : {}),
          step: typeof e.step === "string" ? e.step : "unknown",
          ...(typeof e.sqlState === "string" ? { sql_state: e.sqlState } : {}),
          ...(typeof e.mismatch?.class === "string" ? { mismatch: e.mismatch.class } : {}),
          ...(typeof e.mismatch?.seq === "number" ? { seq: String(e.mismatch.seq) } : {}),
          backoff: "true",
          next_at: nextAt,
        });
      },
      now,
      // In the server's own log: the tenant and the step, never the error's message.
      onCloseFailure: (tenant, what, error) =>
        warn("tenant_close_failed", {
          tenant,
          step: what,
          error: (error as Error)?.name ?? "unknown",
        }),
      // A staging database an import left (refused, rolled back, or the one a swap replaced) is
      // dropped and forgotten when its tenant is next opened; a drop that fails is warned of, the
      // tenant serves, and the next opening tries again. One the import is still dropping, after
      // its answer, is left to that drop: the opening does not wait for a DROP DATABASE.
      discardStaging: stagingDiscarder({
        control,
        discardDatabase: o.discardDatabase ?? cellDiscarder(config),
        inFlight: "leave",
      }),
      onDiscardFailure: (tenant) => warn("tenant_staging_left", { tenant }),
      // The server mode makes no log.reconcile scratch database in this version (the operation is
      // not served on any host yet), so an opening has none to drop. Serving it needs a drop of
      // `<tenant>_reconcile` that the store's guard allows, given here.
      discardScratch: async () => {},
    });
    const residuePool = pool;
    residue = new ResidueRunner({
      // The service's own use: not counted against the tenant's bound (02-architecture §5).
      open: (tenant, fn) =>
        residuePool.use(tenant as TenantId, (t) => fn(t.store), { internal: true }),
      ctxFor: residueContext,
      now,
      warn: grantWhere(warn, config),
      tryLock: controlResidueLock(db),
    });
    // Checked when the configuration was read: an entry not taken refuses it.
    const trusted = trustedProxies(config.trustedProxies);
    const windows = { requestKey: 600_000, idempotencyKey: 86_400_000 };
    const tenantPool = pool;
    // The imports in progress, each with what abandons its body: a stop does not wait on a client
    // that stalled (`import_rejected`, `incomplete`, before ④; an import past its body ends).
    const imports = new Set<AbortController>();
    // The confirmation page's tokens (05-surfaces «Confirmation page for the user in person»), their
    // key derived from the handle key file as the login form's is: a token one process issued is
    // worked out again by another.
    const confirmations = new Confirmations({
      store: oauth,
      keys: cursors.derive(CONFIRM_KEY_PURPOSE),
      external: config.publicUrl,
    });
    const pending = new ControlPendingOperations(db);
    const ctx: ApiContext = {
      activityWaits,
      pending,
      consoleSession: (grant) => oauth.consoleSession(grant),
      // Made once the pool is; no request is served before.
      get sharing() {
        return sharingOperations;
      },
      ...(config.web !== undefined
        ? {
            shareDialog: (artifact: string) =>
              `${config.web?.origin}/artifacts/${encodeURIComponent(artifact)}#share`,
          }
        : {}),
      recentLogin: (p) => markRecentLogin(db, { ...p, seconds: recentLoginSeconds }),
      pendingPage: (p) =>
        confirmations.issue(
          {
            tenant: p.tenant,
            account: p.user,
            kind: "operation",
            object: p.id,
            version: p.paramsHash,
            // Neither front end is a connection.
            issuer: WEB_ISSUER,
          },
          now(),
        ),
      callers: serverCallers({
        control,
        pool,
        identity,
        checkCredential: checkAudience(oauth, config.publicUrl),
        oauth,
        now,
        warn,
        ...(linked !== undefined ? { linked } : {}),
        appRole,
        ...(web !== undefined ? { web } : {}),
        ...(artifactLink !== undefined ? { artifactLink } : {}),
        ...(viewerLink !== undefined ? { viewerLink } : {}),
        ...(config.hiddenSkills !== undefined ? { hiddenSkills: config.hiddenSkills } : {}),
      }),
      ...(web !== undefined && config.web !== undefined
        ? {
            // The web viewer's `/web/…` (13-web-viewer/02-sessions §3): the session's cookie and
            // CSRF token, the login entry on this service's origin.
            web: {
              origin: config.web.origin,
              login: `${config.publicUrl}${WEB_LOGIN_PATH}`,
              sessions: web,
              identity,
              csrf: cursors.derive(WEB_CSRF_PURPOSE),
              ...(config.web.helpUrl !== undefined ? { helpUrl: config.web.helpUrl } : {}),
              ...(config.web.homeUrl !== undefined ? { homeUrl: config.web.homeUrl } : {}),
              version: o.version,
              ...(o.testing?.webOperations !== undefined
                ? { operations: o.testing.webOperations }
                : {}),
            },
            // `saveslot open` (05-surfaces §15): the viewer origin and the path, no code; the
            // login is done in the browser.
            webOpen: ((origin: string) => async (path: string) => ({ url: `${origin}${path}` }))(
              config.web.origin,
            ),
          }
        : {}),
      resourceMetadata: `${config.publicUrl}/.well-known/oauth-protected-resource`,
      ...(config.setupUrl !== undefined ? { setupUrl: config.setupUrl } : {}),
      ...(callRecords !== undefined ? { callRecords } : {}),
      ...(config.rateLimit !== undefined
        ? {
            rateLimit: new TenantRateLimiter(
              config.rateLimit.perMinute,
              config.rateLimit.burst,
              () => performance.now(),
            ),
          }
        : {}),
      cursors,
      windows,
      now,
      ...(o.onToolResult !== undefined ? { onToolResult: o.onToolResult } : {}),
      warn,
      // An item only the user in person may confirm: the address of its page, bound to the
      // tenant's owner.
      confirmUrl: async (c) => {
        const owner = (await control.tenant(c.tenant))?.owner;
        if (owner === undefined) throw new Error("the tenant has no owner");
        return confirmations.issue(
          {
            tenant: c.tenant,
            account: owner,
            kind: "pending_item",
            object: c.item,
            version: c.itemVer,
            issuer: c.issuer,
          },
          c.now,
        );
      },
      import: async (r) => {
        // The route lets only the user's session import; its actor is the user.
        if (r.principal.kind !== "user") {
          throw new ContractError("insufficient_scope", "only the user session imports", {
            required_scope: "user_session",
          });
        }
        const abort = new AbortController();
        imports.add(abort);
        if (state === "stopping") abort.abort();
        try {
          return await importServerRequest({
            control,
            backend,
            pool: tenantPool,
            discardDatabase: o.discardDatabase ?? cellDiscarder(config),
            tenant: r.tenant,
            user: r.principal.actor,
            body: r.body,
            now: r.now as never,
            signal: abort.signal,
            ...(o.importBodyIdleMs !== undefined ? { bodyIdleMs: o.importBodyIdleMs } : {}),
            onDiscardFailure: (tenant) => warn("tenant_staging_left", { tenant }),
            holders,
          });
        } finally {
          imports.delete(abort);
        }
      },
    };
    const since = new Date().toISOString();
    const api: Api = { ready: () => (serving ? ctx : undefined), log: requestLine };
    const mcp = createMcpAdapter({ version: () => o.version });
    const lentPool = pool;
    const oauthDeps: OAuthDeps = {
      store: oauth,
      control,
      pool: { use: (tenant, fn) => lentPool.use(tenant, fn) },
      identity,
      fetchClient: o.fetchClient ?? clientFetcher(),
      external: config.publicUrl,
      windows,
      // Dynamic registration's keys, from the handle key file as the login form's are: an ID one
      // process signed is taken by another. None while the deployment turned it off (06-cli §4.1).
      ...(config.dynamicRegistrationOff
        ? {}
        : { registration: { keys: cursors.derive(DCR_KEY_PURPOSE) } }),
    };
    const externalOrigin = new URL(config.publicUrl).origin;
    const allowed: ReadonlySet<string> = new Set(config.allowedOrigins);
    // The alias hosts as origins of the service's scheme, for `hostIs` (01-origins §1).
    const aliasOrigins = (config.apiAliases ?? []).map(
      (h) => `${new URL(config.publicUrl).protocol}//${h}`,
    );

    // The responses in progress, and whether closing has reached its step 2. A response finished on a
    // keep-alive connection after `server.close()` keeps that connection open until the keep-alive
    // timeout (Node 24: its header still says keep-alive; the connection closes 5 s later), which
    // would hold step 2 that long for each: from step 2 a response not yet begun says
    // `Connection: close`, and a finished one has its connection closed once it is idle.
    const inFlight = new Set<ServerResponse>();
    let draining = false;
    const server: Server = createServer((req, res) => {
      inFlight.add(res);
      // The baseline security headers on every response, whichever route answers (05-surfaces §14).
      addSecurityHeaders(res, config.hsts !== undefined ? { hsts: config.hsts } : {});
      if (draining) res.setHeader("connection", "close");
      // The request's ID (02-architecture §9 «The service log»): a trusted proxy's when of its shape, else
      // made; on every answer, and kept for the lines written about the request.
      const connection =
        req.socket.remoteAddress === undefined
          ? undefined
          : normalizeAddress(req.socket.remoteAddress);
      const requestId = requestIdOf({
        given: req.headers[REQUEST_ID_HEADER],
        fromTrustedProxy: connection !== undefined && trusted.has(connection),
      });
      rememberRequestId(req, requestId);
      res.setHeader(REQUEST_ID_HEADER, requestId);
      res.on("finish", () => {
        if (draining) setImmediate(() => server.closeIdleConnections());
      });
      res.on("close", () => inFlight.delete(res));
      void (async () => {
        // The host and path the request names, its target's form told in one place (./request-host
        // of the server package; 13-web-viewer/01-origins §1): `Host`, or an absolute-form target's
        // authority (RFC 9112 §3.2.2). A target of no form this service takes, or one it cannot be
        // the origin of, is a bad request, before anything reads its path, the probes included.
        const target = requestTarget(req);
        if (target === null) {
          res.writeHead(400, { "content-length": 0 });
          res.end();
          return;
        }
        const { host, path } = target;
        // A path that begins `//`: no route has one (the handlers below read it with `requestUrl`,
        // which keeps it a path). Not found, whatever the host.
        if (path.startsWith("//")) {
          res.writeHead(404, { "content-length": 0 });
          res.end();
          return;
        }
        const webPath = path === "/web" || path.startsWith("/web/");
        if (req.method === "GET" && (path === "/health" || path === "/ready")) {
          const body = JSON.stringify({
            state,
            version: o.version,
            pid: process.pid,
            since,
            ...(lost || broken ? { reason: "control_database_lost" } : {}),
          });
          res.writeHead(path === "/health" || state === "ready" ? 200 : 503, {
            "content-type": "application/json",
            "content-length": Buffer.byteLength(body),
            "cache-control": "no-store",
          });
          res.end(body);
          return;
        }
        // With the viewer on, the two origins told apart by the host the request names, never by
        // `X-Forwarded-Host` (13-web-viewer/01-origins §1): `Host` as the request has it, or the
        // authority of an absolute-form target, which then wins over `Host` (RFC 9112 §3.2.2); a
        // request for neither is misdirected (421). With it off, the host is not looked at, as
        // before. The probes answer whatever the host, whatever the method that reached them.
        const probe = path === "/health" || path === "/ready";
        // A host that serves only the token API (`SAVESLOT_API_ALIASES`, 01-origins §1), compared
        // as the service origin is, with its scheme: held to it whether the viewer is on or off
        // (never the service's or the viewer's host name, checked at start).
        // The name with a trailing dot taken off, so that `app.example.com.` is the alias too.
        const undotted = host?.replace(/\.(?=:\d+$|$)/, "");
        const alias = !probe && aliasOrigins.some((o) => hostIs(undotted, o));
        const side =
          config.web === undefined || probe
            ? alias
              ? "alias"
              : undefined
            : hostIs(host, config.web.origin)
              ? "viewer"
              : hostIs(host, config.publicUrl)
                ? "service"
                : alias
                  ? "alias"
                  : "neither";
        // Two `Host` headers: which one names the origin is not for this service to guess, nor a
        // proxy in front of it to decide otherwise (RFC 9112 §3.2): refused, the viewer on.
        if (
          config.web !== undefined &&
          !probe &&
          req.rawHeaders.filter((h, i) => i % 2 === 0 && h.toLowerCase() === "host").length > 1
        ) {
          res.writeHead(400, { "content-length": 0 });
          res.end();
          return;
        }
        // On an alias, only what a bearer token authenticates: every page, `/mcp` and `/web/…` are
        // the service origin's or the viewer's, and misdirected here (01-origins §1).
        if (side === "neither" || (side === "alias" && !crossOriginPath(path))) {
          const text = "Misdirected Request\n";
          res.writeHead(421, {
            "content-type": "text/plain; charset=utf-8",
            "content-length": Buffer.byteLength(text),
            "cache-control": "no-store",
          });
          res.end(text);
          return;
        }
        // Set first, so that every response on the path has them: writeHead adds its own to these.
        // Never on the viewer origin: it serves no cross-origin path (01-origins §1).
        const cors = side !== "viewer" && crossOriginPath(path) ? corsHeaders(req, allowed) : {};
        for (const [k, v] of Object.entries(cors)) res.setHeader(k, v);
        const remote = requestSource({
          connection: req.socket.remoteAddress,
          forwardedFor: req.headers["x-forwarded-for"],
          trusted,
        });
        if (remote === undefined) {
          res.writeHead(400, { "content-length": 0 });
          res.end();
          return;
        }
        if (req.method === "OPTIONS" && cors["access-control-allow-origin"] !== undefined) {
          res.writeHead(204, PREFLIGHT_HEADERS);
          res.end();
          return;
        }
        if (!serving) {
          // On /v1/ the contract's error (05-surfaces §13): starting, or stopping (closing, past
          // its drain, or the control database lost, after which the server stops); elsewhere a
          // bare 503.
          const why = state === "starting" ? "starting" : "stopping";
          const refused = new ContractError("unavailable", `the server is ${why}`, {
            reason: why,
            retry_after: 1,
          });
          if (path.startsWith("/v1/") && side !== "viewer") {
            sendError(req, res, refused);
            return;
          }
          // The sandboxed page can read only what carries these endpoints' headers.
          if ((path === PUBLIC_EVALUATE_PATH || path === VIEW_EVALUATE_PATH) && side === "viewer") {
            refusePublic(req, res, refused);
            return;
          }
          res.writeHead(503, { "content-length": 0, "retry-after": "1" });
          res.end();
          return;
        }
        // The viewer origin serves its files and `/web/…` only (01-origins §1, §3); the service
        // origin serves no `/web/…`.
        if (side === "viewer" && webRoot !== undefined) {
          if (
            (path === PUBLIC_EVALUATE_PATH || path === VIEW_EVALUATE_PATH) &&
            publicApi !== undefined
          ) {
            const started = Date.now();
            await handlePublic(publicApi, req, res, remote, path);
            requestLine({
              ...requestField(req),
              method: req.method ?? "",
              route: path === PUBLIC_EVALUATE_PATH ? "public_evaluate" : "view_evaluate",
              status: res.statusCode,
              ms: Date.now() - started,
            });
            return;
          }
          if (webPath) {
            for (const [k, v] of Object.entries({ ...VIEWER_HEADERS, ...VIEWER_API_HEADERS }))
              res.setHeader(k, v);
            if (handleApi(api, req, res)) return;
          }
          // The service origin's own paths are not the viewer's routes: 404, never its entry page.
          if (SERVICE_ONLY.test(path) || identity.paths.has(path)) {
            for (const [k, v] of Object.entries(VIEWER_HEADERS)) res.setHeader(k, v);
            res.writeHead(404, { "content-length": 0 });
            res.end();
            return;
          }
          await serveWebFile(req, res, webRoot, path, webHashed, config.web?.origin);
          return;
        }
        // `/web/…` on the service origin: not the viewer origin, so misdirected (02-sessions §5).
        // With the viewer off, there is no `/web/…` at all: 404, as before it existed.
        if (webPath) {
          if (side === "service") {
            const text = "Misdirected Request\n";
            res.writeHead(421, {
              "content-type": "text/plain; charset=utf-8",
              "content-length": Buffer.byteLength(text),
              "cache-control": "no-store",
            });
            res.end(text);
            return;
          }
          res.writeHead(404, { "content-length": 0 });
          res.end();
          return;
        }
        if (identity.paths.has(path)) {
          const started = Date.now();
          // Its request line, as every request has (02-architecture §9 «The request line»).
          const logged = () =>
            requestLine({
              ...requestField(req),
              method: req.method ?? "",
              route: IDENTITY_ROUTES[path] ?? "identity",
              status: res.statusCode,
              ms: Date.now() - started,
            });
          const form = await readForm(req);
          if (form === "too_large") {
            // The platform's server reads 400 as a malformed request (05-surfaces §15
            // «Platform sign-out», «The client that started a login»): a body past the limit is one; another identity
            // path answers 413.
            if (path === LOGOUT_PATH || path === CLIENT_PATH) {
              sendIdentityResponse(res, {
                kind: "status",
                status: 400,
                json: { error: "invalid_request" },
              });
              logged();
              return;
            }
            res.writeHead(413, { "content-length": 0 });
            res.end();
            logged();
            return;
          }
          const answer = await identity.handle(identityRequest(req, remote, form));
          if (answer !== undefined) {
            sendIdentityResponse(
              res,
              withRefusalPage(answer, oauthTexts(langOf(req.headers["accept-language"]))),
            );
            logged();
            return;
          }
        }
        const oauthCtx = {
          deps: oauthDeps,
          identity,
          remote: () => remote,
          now,
          log: requestLine,
          warn,
          ...(config.setupUrl !== undefined ? { setupUrl: config.setupUrl } : {}),
          ...(knownApps !== undefined ? { knownApps } : {}),
          ...(web !== undefined && config.web !== undefined
            ? { web: { origin: config.web.origin, sessions: web } }
            : {}),
          invitations,
          confirmations,
          pending,
          ...(sharingOperations !== undefined ? { sharing: sharingOperations } : {}),
          returnTo: {
            ...(config.web !== undefined ? { viewer: config.web.origin } : {}),
            ...(config.hostReturnUrl !== undefined ? { console: config.hostReturnUrl } : {}),
          },
          userCaller: (tenant: TenantId, user: UserId) =>
            serverUserCaller({
              control,
              pool: tenantPool,
              oauth,
              tenant,
              user,
              ...(linked !== undefined ? { linked } : {}),
              appRole,
              ...(artifactLink !== undefined ? { artifactLink } : {}),
              ...(viewerLink !== undefined ? { viewerLink } : {}),
              ...(config.hiddenSkills !== undefined ? { hiddenSkills: config.hiddenSkills } : {}),
            }),
          cursors,
          windows,
        };
        if (await handleOAuth(req, res, oauthCtx)) return;
        if (path.startsWith("/v1/") || path === "/mcp") {
          // A listed origin's page calls /v1/, never /mcp.
          const refused = originGuard(req, externalOrigin, path === "/mcp" ? undefined : allowed);
          if (refused !== undefined) {
            res.writeHead(refused.status, refused.headers);
            res.end(refused.body);
            return;
          }
        }
        if (handleApi(api, req, res)) return;
        if (handleMcp(mcp, api, req, res)) return;
        res.writeHead(404, { "content-length": 0 });
        res.end();
      })().catch((e: unknown) => {
        warn("server_request_failed", { error: (e as Error).name });
        if (!res.headersSent) res.writeHead(500, { "content-length": 0 });
        res.end();
      });
    });
    keepIdleConnections(server);
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(config.listen.port, config.listen.host, () => {
        server.off("error", reject);
        resolve();
      });
    });
    // A long computation of one request lets the others go on (02-architecture §7): how many there
    // are besides it, the long polls waiting to be woken left out.
    server.once(
      "close",
      countOthersAtWork(() => inFlight.size - activityWaits.parked - 1),
    );
    // Started once the server listens: a start that fails leaves no timer behind.
    const sweep = setInterval(() => {
      o.testing?.onSweep?.();
      oauth.sweep(now()).catch((e: unknown) => {
        warn("oauth_sweep_failed", { error: (e as Error)?.name ?? "unknown" });
      });
      // The viewer's expired codes and sessions, when the web tables are there.
      sweepWebSessions(db, now()).catch((e: unknown) => {
        warn("web_sweep_failed", { error: (e as Error)?.name ?? "unknown" });
      });
    }, o.testing?.sweepMs ?? SWEEP_MS);
    sweep.unref();
    // The deletions that fell due across the tenants (02-architecture «Background tasks»: the scheduler opens
    // them to carry them out). One scan at a time; every process scans, and each deletion is
    // checked again under its tenant's write lock, so two processes carry it out once.
    let scanning = false;
    const dueScan = setInterval(() => {
      if (scanning || !serving) return;
      scanning = true;
      const at = now();
      control
        .tenantsWithDueDeletions(at)
        .then((tenants) => (tenants.length > 0 ? pool?.runDue(tenants, at) : undefined))
        .catch((e: unknown) => {
          warn("deletion_scan_failed", { error: (e as Error)?.name ?? "unknown" });
        })
        .finally(() => {
          scanning = false;
        });
    }, o.testing?.dueScanMs ?? DUE_SCAN_MS);
    dueScan.unref();
    // The expired Artifact idempotency records of the tenants open (02-architecture §8
    // «Application-layer storage»): a closed tenant is cleaned up when it is opened again.
    let cleaningRequests = false;
    const requestsCleanup = setInterval(() => {
      if (cleaningRequests || !serving || pool === undefined) return;
      cleaningRequests = true;
      void pool.cleanUpArtifactRequests(now()).finally(() => {
        cleaningRequests = false;
      });
    }, o.testing?.requestsCleanupMs ?? REQUESTS_CLEANUP_MS);
    requestsCleanup.unref();
    // Whole tenant deletions due carried out, those stopped half way gone on with, and what is
    // overdue or unconfirmed told (02-architecture §7 «Background tasks», §9 «The service log»). One scan at a time.
    const deletions = cellDeletions({
      config,
      db,
      holders,
      backend: cellStorage,
      external: external !== undefined,
      discardDatabase: cellDiscarder(config),
      cellIdentity: () => cellIdentityOf(cellStorage, config),
    });
    const lending = pool;
    const invitationAccess = new InvitationAccess({
      db,
      connect: openControlWithRoom,
      control,
      pool: lending,
      kinds,
      invitations: invitations.service,
    });
    sharing = new ArtifactSharing({
      db,
      pool: lending,
      keys: cursors,
      access: invitationAccess,
      role: appRole,
      byEmail: config.trustVerifiedEmail === true,
    });
    const shared = new SharedWithMe({
      db,
      pool: lending,
      cursors,
      role: appRole,
      warn,
      monotonic: () => performance.now(),
    });
    const byEmail = config.trustVerifiedEmail === true;
    let views: SharedViews | undefined;
    if (config.web !== undefined) {
      const publicView = new PublicView({
        db,
        pool: lending,
        register: control.artifactRegister,
        cursors,
        role: appRole,
        warn,
        monotonic: () => performance.now(),
      });
      const sharedViews = new SharedViews({
        opening: new SharedOpening({ db, pool: lending, role: appRole, byEmail }),
        shared,
        keys: cursors.derive(VIEW_CREDENTIAL_PURPOSE),
        now,
        warn,
        ...(config.verifyEmailUrl !== undefined ? { verifyEmailUrl: config.verifyEmailUrl } : {}),
      });
      views = sharedViews;
      publicApi = {
        evaluate: (given) => publicView.evaluate(given),
        evaluateView: (given) => sharedViews.evaluate(given),
        sources: publicSources(() => performance.now()),
        failed: (e) => warn("public_evaluate_failed", { error: errorKind(e) }),
      };
    }
    sharingOperations = new SharingOperations({
      sharing,
      publishing: new ArtifactPublishing({
        db,
        pool: lending,
        keys: cursors,
        role: appRole,
        ...(config.web !== undefined
          ? { address: (token: string) => `${config.web?.origin}/s/#t=${token}` }
          : {}),
      }),
      shared,
      ...(views !== undefined ? { views } : {}),
      byEmail,
    });
    let scanningDeletions = false;
    const scan = () => {
      if (scanningDeletions || state === "stopping") return;
      scanningDeletions = true;
      deletions
        .scan(
          (e) => {
            if (e.kind === "deleted") {
              warn("tenant_deleted", {
                tenant: e.tenant,
                deletion: e.deletion,
                cell: e.cell,
                residue: typeof e.residue === "string" ? e.residue : e.residue.join(","),
                ...(e.declared === undefined ? {} : { declared: e.declared }),
              });
            } else if (e.kind === "waiting") {
              warn("tenant_deletion_waiting", {
                tenant: e.tenant,
                deletion: e.deletion,
                why: e.why,
              });
            } else if (e.kind === "overdue") {
              warn("tenant_deletion_overdue", { tenant: e.tenant, deletion: e.deletion });
            } else {
              warn("tenant_deletion_unconfirmed", {
                tenant: e.tenant,
                deletion: e.deletion,
                why: e.why,
              });
            }
          },
          (tenant, e) =>
            warn("tenant_deletion_failed", {
              tenant,
              deletion: e.deletion,
              step: e.step,
              error: errorKind(e.cause),
              ...sqlStateField(e.cause),
            }),
        )
        .catch((e: unknown) =>
          warn("tenant_deletion_scan_failed", { error: errorKind(e), ...sqlStateField(e) }),
        )
        // The invitations last in the round, whatever became of the deletions.
        .then(async () => {
          if (state === "stopping") return;
          await invitationAccess.sweep((e, tenant) =>
            warn("invitation_cleanup_failed", {
              ...(tenant === undefined ? {} : { tenant }),
              error: errorKind(e),
              ...sqlStateField(e),
            }),
          );
        })
        .finally(() => {
          scanningDeletions = false;
        });
    };
    const deletionScan = setInterval(scan, o.testing?.deletionScanMs ?? DELETION_SCAN_MS);
    deletionScan.unref();
    // At start too: what fell due while no process ran is done by the next to start.
    scan();
    const at = server.address() as AddressInfo;
    const lent = pool;
    if (!lost && !broken) {
      state = "ready";
      serving = true;
      wasReady = true;
    }
    const drainMs = o.testing?.drainMs ?? config.shutdown.drainSeconds * 1000;
    const timeoutMs = o.testing?.timeoutMs ?? config.shutdown.timeoutSeconds * 1000;
    const tenantsCloseMs = o.testing?.tenantsCloseMs ?? TENANTS_CLOSE_MS;
    // A second signal: the drain and the wait for the requests in progress end at once.
    const hurried = Promise.withResolvers<void>();
    /**
     * Runs `work` for at most `ms` (less once hurried, if `hurrying`): `true` if it ran out first.
     * The timer is cleared either way, so nothing is left to keep the process up.
     */
    const bounded = async (work: Promise<unknown>, ms: number, hurrying: boolean) => {
      let timer: NodeJS.Timeout | undefined;
      const out = new Promise<"out">((resolve) => {
        timer = setTimeout(() => resolve("out"), Math.max(0, ms));
        if (hurrying) void hurried.promise.then(() => resolve("out"));
      });
      try {
        return (await Promise.race([work.then(() => "done" as const), out])) === "out";
      } finally {
        clearTimeout(timer);
      }
    };
    let closing: Promise<{ readonly tenantsLeft: boolean }> | undefined;
    // A handler whose connection step 2 cut may still be running when step 3 closes the tenants and
    // the lock is released: what it was doing goes on as far as it gets (a write may still commit,
    // or roll back with its connection), its answer is lost, and the client's retry is recognised
    // by its idempotency key or request key (02-architecture §5), not written twice.
    const close = async () => {
      closingStarted = true;
      // Each step told once done: how long it took, and the requests still open when it ended
      // (02-architecture §9 «The service log»).
      let stepStarted = performance.now();
      const stepDone = (step: "drain" | "in_flight" | "close") => {
        const now = performance.now();
        warn("shutdown_step", {
          step,
          ms: String(Math.round(now - stepStarted)),
          left: String(inFlight.size),
        });
        stepStarted = now;
      };
      // The service starts to stop: each waiting `activity` is answered at once with its last
      // read, and `wait_ms` counts as 0 from now (05-surfaces section 14).
      activityWaits.stop();
      // Step 1: out of the load balancer's rotation, still serving. A lost control database, or
      // one being got back to, serves nothing already: no drain.
      if (!lost && !broken) {
        state = "stopping";
        await bounded(new Promise<never>(() => {}), drainMs, true);
      }
      stepDone("drain");
      // Step 2: nothing new taken; the requests in progress, for at most the timeout.
      serving = false;
      draining = true;
      for (const res of inFlight) if (!res.headersSent) res.setHeader("connection", "close");
      // Before the requests in progress are waited for: an import still reading its body ends.
      for (const a of imports) a.abort();
      clearInterval(sweep);
      clearInterval(dueScan);
      clearInterval(requestsCleanup);
      clearInterval(deletionScan);
      // The step of a clean-up running finishes; none starts and no retry waits.
      residue?.stop();
      const ended = new Promise<void>((resolve, reject) => {
        server.close((e) => (e ? reject(e) : resolve()));
        server.closeIdleConnections();
      });
      if (await bounded(ended, timeoutMs, true)) {
        const open = await new Promise<number>((resolve) =>
          server.getConnections((e, n) => resolve(e ? 0 : n)),
        );
        if (open > 0) warn("shutdown_connections_cut", { connections: String(open) });
        server.closeAllConnections();
      }
      await ended;
      await mcp.handler.close();
      stepDone("in_flight");
      // Step 3: the tenants, for at most tenantsCloseMs: a use stuck on a tenant's lock is left.
      const tenantsClosed = lent.closeAll();
      const tenantsLeft = await bounded(tenantsClosed, tenantsCloseMs, false);
      if (tenantsLeft) {
        tenantsClosed.catch(() => {});
        warn("shutdown_tenants_left", {});
      }
      // Call records dropped and not yet told: told now, not at a minute's end the process misses.
      callRecords?.flushDropped();
      // A drop still deciding (one an import or an opening began, not waited for) no longer takes
      // the lock as held, before it is let go (02-architecture §8, step ⑤).
      db.retire();
      // A lost connection took the lock with it: there is nothing to release, and none to close.
      if (!lost && db.connected) await releaseSharedServerLock(db);
      await db.close().catch((e: unknown) => {
        if (!lost && db.connected) throw e;
      });
      stepDone("close");
      return { tenantsLeft };
    };
    return {
      address: { host: at.address, port: at.port },
      failed,
      close: () => {
        closing ??= close();
        return closing;
      },
      hurry: () => {
        if (closing !== undefined) hurried.resolve();
      },
    };
  } catch (e) {
    residue?.stop();
    await pool?.closeAll().catch(() => {});
    await db.close().catch(() => {});
    throw e;
  }
}
