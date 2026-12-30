// The server mode's configuration (docs/zh-CN/spec/06-cli.md §4.1 «Server mode configuration», §6.2): read
// from the environment only, never from a config.toml. Every variable is checked and every problem
// is reported at once, in the order of that table; a problem names the variable and what is wrong
// with it, never the value (a connection URL may hold a password); only an entry of
// `SAVESLOT_TRUSTED_PROXIES` or `SAVESLOT_ALLOWED_ORIGINS` that is not taken is named, an address
// or an origin holding nothing secret.
// `saveslot server …` refuses with exit code 5 when there is any.

import { isIP } from "node:net";
import { isAbsolute } from "node:path";
import { VIEWER_BASE } from "@fluxvita/saveslot-server";
import {
  ACTIVITY_WAIT_DEFAULTS,
  type ActivityWaitLimits,
  DEFAULT_APP_ROLE,
  DEFAULT_DELETION_GRACE_S,
  DEFAULT_SQL_ROLE,
  MAX_DELETION_GRACE_S,
  type ProxyEntryProblem,
  parseProxyEntry,
} from "@fluxvita/saveslot-service";
import type { PostgresCell } from "@fluxvita/saveslot-store-postgres";

/** The variables, in the order of 06-cli §4.1's table. */
export const SERVER_VARIABLES = [
  "SAVESLOT_CONTROL_DATABASE_URL",
  "SAVESLOT_CELL_DATABASE_URL",
  "SAVESLOT_PUBLIC_URL",
  "SAVESLOT_HANDLE_KEY_FILE",
  "SAVESLOT_LISTEN",
  "SAVESLOT_TRUSTED_PROXIES",
  "SAVESLOT_ALLOWED_ORIGINS",
  "SAVESLOT_WEB",
  "SAVESLOT_WEB_ORIGIN",
  "SAVESLOT_API_ALIASES",
  "SAVESLOT_ARTIFACT_URL",
  "SAVESLOT_VIEWER_URL",
  "SAVESLOT_TRUST_VERIFIED_EMAIL",
  "SAVESLOT_VERIFY_EMAIL_URL",
  "SAVESLOT_WEB_HELP_URL",
  "SAVESLOT_WEB_HOME_URL",
  "SAVESLOT_HOST_RETURN_URL",
  "SAVESLOT_RECENT_LOGIN_SECONDS",
  "SAVESLOT_RATE_LIMIT",
  "SAVESLOT_RATE_BURST",
  "SAVESLOT_TENANT_REQUESTS_MAX",
  "SAVESLOT_ACTIVITY_WAITERS_PER_CONNECTION",
  "SAVESLOT_ACTIVITY_WAITERS_PER_USER",
  "SAVESLOT_ACTIVITY_WAITERS_MAX",
  "SAVESLOT_ACTIVITY_RECHECK_SECONDS",
  "SAVESLOT_IDENTITY_ISSUER",
  "SAVESLOT_IDENTITY_LOGIN_URL",
  "SAVESLOT_IDENTITY_KEYS_FILE",
  "SAVESLOT_SHUTDOWN_DRAIN",
  "SAVESLOT_SHUTDOWN_TIMEOUT",
  "SAVESLOT_TENANT_CONNECTIONS",
  "SAVESLOT_TENANT_READ_CONNECTIONS",
  "SAVESLOT_TENANT_IDLE",
  "SAVESLOT_RESIDUE_REWRITE_LIMIT_MB",
  "SAVESLOT_APP_ROLE",
  "SAVESLOT_SQL_ROLE",
  "SAVESLOT_TENANT_DELETION_GRACE",
  "SAVESLOT_CALL_RECORDS",
  "SAVESLOT_SETUP_URL",
  "SAVESLOT_OAUTH_DCR",
  "SAVESLOT_KNOWN_APPS",
  "SAVESLOT_LINKED_PROVIDER_URL",
  "SAVESLOT_LINKED_PROVIDER_KEY_FILE",
  "SAVESLOT_HSTS",
  "SAVESLOT_HIDDEN_SKILLS",
] as const;
export type ServerVariable = (typeof SERVER_VARIABLES)[number];

/** A database: how its server is reached, and its name. */
export interface DatabaseAt {
  readonly cell: PostgresCell;
  readonly database: string;
}

export interface ServerConfig {
  /**
   * The provider of linked tables (02-architecture §4 «A provider of linked tables»), named `channels`: its
   * internal address and the file holding the key both sides share. Absent: none configured.
   */
  readonly linkedProvider?: { readonly url: string; readonly keyFile: string };
  /**
   * The official skills this deployment hides, by id (04-contract «skills»): not listed, and
   * `not_found` when read. Absent: none.
   */
  readonly hiddenSkills?: ReadonlySet<string>;
  readonly control: DatabaseAt;
  /** The one cell; its database is the maintenance database tenants' databases are made from. */
  readonly cell: PostgresCell;
  /** The one cell's name (`SELF_HOSTED_CELL`), as tenants record it. */
  readonly cellName: string;
  /** The public address's origin, no trailing slash: `https://saveslot.example.com`. */
  readonly publicUrl: string;
  readonly handleKeyFile: string;
  readonly listen: { readonly host: string; readonly port: number };
  /** Single addresses and CIDR ranges, each in `parseProxyEntry`'s written form. */
  readonly trustedProxies: readonly string[];
  /**
   * The origins whose pages may call `/v1/`, `/oauth/token` and `/oauth/revoke` from a browser
   * (05-surfaces §13), each as a browser writes it in `Origin`.
   */
  readonly allowedOrigins: readonly string[];
  /** Absent: rate limiting is off. */
  readonly rateLimit?: { readonly perMinute: number; readonly burst: number };
  /**
   * The web viewer turned on (13-web-viewer; 06-cli §4.1 `SAVESLOT_WEB=on`), served on `origin`
   * (`SAVESLOT_WEB_ORIGIN`, as a browser writes it in `Origin`), its help link
   * (`SAVESLOT_WEB_HELP_URL`) and home (`SAVESLOT_WEB_HOME_URL`) when given. Absent: off, and `Host` is not looked at.
   */
  readonly web?: { readonly origin: string; readonly helpUrl?: string; readonly homeUrl?: string };
  /**
   * The deployer's front end, where the confirmation page of an operation it asked for links back to
   * (`SAVESLOT_HOST_RETURN_URL`; 13-web-viewer/08-reverification). Absent: no link.
   */
  readonly hostReturnUrl?: string;
  /**
   * How long after the person signed in a console session may issue a connection without a
   * confirmation (`SAVESLOT_RECENT_LOGIN_SECONDS`; 13-web-viewer/08-reverification); 0: never.
   * `RECENT_LOGIN_SECONDS` when not set.
   */
  readonly recentLoginSeconds?: number;
  /**
   * Hosts that serve only the token API, for a same-origin proxy in front of the service
   * (`SAVESLOT_API_ALIASES`; 13-web-viewer/01-origins §1): each a host as a `Host` header names
   * it, normalised (lower case, the public scheme's default port left out). With the viewer on, a
   * request on one is served on `/v1/…`, `/oauth/token` and `/oauth/revoke` only. Checked with the
   * viewer off as well, with no effect then.
   */
  readonly apiAliases?: readonly string[];
  /**
   * An Artifact's viewing address, `{id}` in it replaced by the Artifact's ID
   * (`SAVESLOT_ARTIFACT_URL`; 13-web-viewer/01-origins §2). Absent: the viewer origin's
   * `/artifacts/{id}` when the viewer is on, no link when it is off.
   */
  readonly artifactUrl?: string;
  /**
   * The base of a receipt's `link`, a page's address of 13-web-viewer/05-browsing §8 after it
   * (`SAVESLOT_VIEWER_URL`; 13-web-viewer/01-origins §2). Absent: the viewer origin when the viewer
   * is on, no link when it is off.
   */
  readonly viewerUrl?: string;
  /**
   * A tenant's requests in flight in a process, at most (`SAVESLOT_TENANT_REQUESTS_MAX`, 16 when not
   * set; 02-architecture §5 «Rate limiting and quotas»). Absent (only where a configuration is built by hand, as
   * in tests): the default.
   */
  readonly tenantRequestsMax?: number;
  /**
   * The waiting long polls of `activity` (`SAVESLOT_ACTIVITY_*`, 06-cli §4.1; 05-surfaces section
   * 14): the bounds and the check again. Absent (a configuration built by hand): the defaults.
   */
  readonly activityWaits?: ActivityWaitLimits;
  /**
   * Whether each call writes its record on the standard output (`SAVESLOT_CALL_RECORDS`, `on` or
   * `off`, off by default; 02-architecture §9 «Call record»). Absent: off.
   */
  readonly callRecords?: true;
  /**
   * The `Strict-Transport-Security` value sent on every response (`SAVESLOT_HSTS`; 05-surfaces §14).
   * Absent: none is sent.
   */
  readonly hsts?: string;
  /** Dynamic client registration turned off (`SAVESLOT_OAUTH_DCR=off`); on when absent. */
  readonly dynamicRegistrationOff?: true;
  /**
   * The page that walks a person or an agent through connecting to this deployment
   * (`SAVESLOT_SETUP_URL`; 05-surfaces §15): named as `resource_documentation` and
   * `service_documentation` in the OAuth metadata. Absent: neither is given.
   */
  readonly setupUrl?: string;
  /**
   * The file listing the apps the authorization page shows by name and icon
   * (`SAVESLOT_KNOWN_APPS`, an absolute path; 05-surfaces §15 «Apps the deployment knows»), read when the server
   * starts. Absent: no app is shown as known.
   */
  readonly knownAppsFile?: string;
  /**
   * `SAVESLOT_TRUST_VERIFIED_EMAIL`: an address the external login's platform marks as verified is
   * trusted, and Artifacts can be shared by address. Absent: off.
   */
  readonly trustVerifiedEmail?: true;
  /** `SAVESLOT_VERIFY_EMAIL_URL`: where to verify an address. Absent: not set. */
  readonly verifyEmailUrl?: string;
  /**
   * The external login's three settings, all set; absent, the identity provider is the local
   * accounts. The address and the key file are checked when they are read (server-identity.ts).
   */
  readonly identity?: {
    readonly issuer: string;
    readonly loginUrl: string;
    readonly keysFile: string;
  };
  /**
   * How a stop goes (06-cli §4.1 `saveslot server start`): seconds of serving on while the load
   * balancer takes the process out, then at most this many for the requests in progress.
   */
  readonly shutdown: { readonly drainSeconds: number; readonly timeoutSeconds: number };
  /**
   * The open tenants of this process (02-architecture §7 «Connection»): at most `maxOpen` at once, each
   * on its own connection; one unused for `idleSeconds` is closed. Beside those, at most
   * `readConnections` read-only connections, all tenants together (0: none); absent,
   * `DEFAULT_TENANTS.readConnections` (the configuration read from the environment always has it).
   */
  readonly tenants: {
    readonly maxOpen: number;
    readonly idleSeconds: number;
    readonly readConnections?: number;
  };
  /**
   * How much the residue clean-up may rewrite on the cell before a checkpoint passes, where it does
   * the steps on the tenants' own databases only (02-architecture §7 «How residue is cleaned up»).
   */
  readonly residueRewriteLimitMb: number;
  /**
   * The application-layer role (06-cli §4.1 `SAVESLOT_APP_ROLE`; 02-architecture §8
   * «Application-layer storage»): owns each tenant's application-layer schema when its second
   * layer of isolation is in place. Absent: `DEFAULT_APP_ROLE` (the configuration read from the
   * environment always has it).
   */
  readonly appRole?: string;
  /**
   * The role restricted SQL runs as (06-cli §4.1 `SAVESLOT_SQL_ROLE`; 02-architecture §7
   * «Restricted SQL on PostgreSQL»). Absent: `DEFAULT_SQL_ROLE`.
   */
  readonly sqlRole?: string;
  /**
   * A whole tenant's deletion's default grace period, in seconds (`SAVESLOT_TENANT_DELETION_GRACE`,
   * 0 to 21 days; 02-architecture §9 «Deleting a whole tenant (server mode)»). Absent:
   * `DEFAULT_DELETION_GRACE_S` (the configuration read from the environment always has it).
   */
  readonly deletionGraceSeconds?: number;
}

/**
 * The open tenants' defaults (06-cli §4.1 «Server mode configuration»): 50 leaves room, within PostgreSQL's
 * default max_connections of 100, for one process with the connection budget, with room for the control
 * database, imports and operators; more processes take a lower value or a higher max_connections.
 */
export const DEFAULT_TENANTS = { maxOpen: 50, idleSeconds: 300, readConnections: 10 } as const;

/** The residue clean-up's bound on rewriting, in megabytes, and the most it takes (a terabyte). */
export const DEFAULT_RESIDUE_REWRITE_LIMIT_MB = 64;
export const MAX_RESIDUE_REWRITE_LIMIT_MB = 1_048_576;

/** The largest values they take. */
export const MAX_TENANT_CONNECTIONS = 10_000;
export const MAX_TENANT_READ_CONNECTIONS = 10_000;
export const MAX_TENANT_IDLE_SECONDS = 86_400;

/** The shutdown's defaults, in seconds (06-cli §4.1 «Server mode configuration»). */
export const DEFAULT_SHUTDOWN = { drainSeconds: 10, timeoutSeconds: 30 } as const;

/** The longest a shutdown wait may be set to, in seconds: an hour. */
export const MAX_SHUTDOWN_SECONDS = 3600;

export type ServerConfigProblem =
  | { readonly kind: "missing"; readonly variable: ServerVariable }
  | {
      readonly kind: "malformed";
      readonly variable: ServerVariable;
      /** What is wrong, in words that hold nothing of the value. */
      readonly what: string;
    };

export class ServerConfigInvalid extends Error {
  override readonly name = "ServerConfigInvalid";
  readonly problems: readonly ServerConfigProblem[];
  constructor(problems: readonly ServerConfigProblem[]) {
    super("the server mode's configuration is not valid");
    this.problems = problems;
  }
}

/**
 * The configuration's default listening address (06-cli §4.1): loopback, since the process speaks
 * plain HTTP; a reverse proxy on the same machine reaches it, anything else is written out.
 */
export const DEFAULT_LISTEN = "127.0.0.1:8080";

/**
 * The name of a self-hosted server's one cell (02-architecture §9: one cell): what the control
 * plane records as each tenant's cell, so it never changes.
 */
export const SELF_HOSTED_CELL = "main";

class Bad extends Error {}

/**
 * A `Strict-Transport-Security` value: `max-age=<seconds>`, then `includeSubDomains` and `preload`
 * if wanted, each once, separated by `;` (RFC 6797 §6.1); returned with one space after each `;`.
 */
function strictTransportSecurity(text: string): string {
  const parts = text.split(";").map((p) => p.trim());
  if (!/^max-age=\d{1,10}$/.test(parts[0] ?? "")) {
    throw new Bad("not max-age=<seconds>, with includeSubDomains and preload after it if wanted");
  }
  const seen = new Set<string>();
  for (const flag of parts.slice(1)) {
    const name = flag.toLowerCase();
    if ((name !== "includesubdomains" && name !== "preload") || seen.has(name)) {
      throw new Bad("not max-age=<seconds>, with includeSubDomains and preload after it if wanted");
    }
    seen.add(name);
  }
  return parts.join("; ");
}

const SSL_MODES: Readonly<Record<string, PostgresCell["ssl"]>> = {
  disable: false,
  require: { rejectUnauthorized: false },
  "verify-full": true,
};

/** `part` of a URL with its percent-escapes decoded; a `%` the URL keeps as it is is refused. */
function decoded(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch (e) {
    if (!(e instanceof URIError)) throw e;
    throw new Bad("has a % that is not a percent-escape");
  }
}

/** A `postgres://user[:password]@host[:port]/database[?sslmode=…]` URL. */
function database(text: string): DatabaseAt {
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    throw new Bad("not a URL");
  }
  if (u.protocol !== "postgres:" && u.protocol !== "postgresql:") {
    throw new Bad("not a postgres:// URL");
  }
  if (u.hash !== "") throw new Bad("has a fragment");
  const host = decoded(u.hostname);
  if (host === "") throw new Bad("no host");
  const user = decoded(u.username);
  if (user === "") throw new Bad("no user");
  const name = decoded(u.pathname.replace(/^\//, ""));
  if (name === "" || name.includes("/")) throw new Bad("no database name");
  let ssl: PostgresCell["ssl"] | undefined;
  for (const [k, v] of u.searchParams) {
    if (k !== "sslmode") throw new Bad("has a parameter other than sslmode");
    if (!Object.hasOwn(SSL_MODES, v)) {
      throw new Bad("sslmode is not one of disable, require, verify-full");
    }
    ssl = SSL_MODES[v];
  }
  const cell: PostgresCell = {
    host: host.startsWith("[") ? host.slice(1, -1) : host,
    user,
    ...(u.port !== "" ? { port: Number(u.port) } : {}),
    ...(u.password !== "" ? { password: decoded(u.password) } : {}),
    ...(ssl !== undefined ? { ssl } : {}),
  };
  return { cell, database: name };
}

/** A loopback host as a URL gives it: 127.0.0.0/8, [::1], or localhost. */
const loopback = (host: string): boolean =>
  host === "localhost" || host === "[::1]" || (isIP(host) === 4 && host.startsWith("127."));

function publicUrl(text: string): string {
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    throw new Bad("not a URL");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Bad("not an https:// URL");
  // The OAuth issuer and resource identifier (06-cli §4.1): plain HTTP only for a local trial.
  if (u.protocol === "http:" && !loopback(u.hostname)) {
    throw new Bad("http:// is taken on a loopback host only; give https://");
  }
  if (u.username !== "" || u.password !== "") throw new Bad("has a user or password");
  // `/mcp`, `/v1` and `/oauth/*` are appended to it: no path, and no trailing slash.
  if (u.pathname !== "/" || u.search !== "" || u.hash !== "" || text.endsWith("/")) {
    throw new Bad("has a path, a trailing /, a query or a fragment: give the origin only");
  }
  return u.origin;
}

/**
 * An Artifact's address: an https:// address (http:// on a loopback host) holding `{id}` exactly
 * once (06-cli §4.1), kept as written; a fragment is taken, for a front end that routes by it.
 */
function artifactUrl(text: string): string {
  if (text.split("{id}").length !== 2) throw new Bad("does not hold {id} exactly once");
  const hash = text.indexOf("#");
  pageUrl((hash < 0 ? text : text.slice(0, hash)).replace("{id}", "ar_0000000000000000"));
  return text;
}

/**
 * The base of the viewer's page addresses (06-cli §4.1): a page's address, of the shape MCP and the
 * CLI take before they write a receipt's link line (`VIEWER_BASE`), so that a base taken here
 * always gives the line.
 */
function viewerUrl(text: string): string {
  if (text.endsWith("/")) throw new Bad("ends with /");
  pageUrl(text);
  if (!VIEWER_BASE.test(text)) {
    throw new Bad(
      "is not a plain base: protocol, host, port and path segments of letters, digits, . _ ~ - only; no query, fragment, user or percent escape",
    );
  }
  return text;
}

/** An https:// address of a page (http:// on a loopback host, for a local trial), as written. */
function pageUrl(text: string): string {
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    throw new Bad("not a URL");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Bad("not an https:// URL");
  if (u.protocol === "http:" && !loopback(u.hostname)) {
    throw new Bad("http:// is taken on a loopback host only; give https://");
  }
  if (u.username !== "" || u.password !== "") throw new Bad("has a user or password");
  if (u.hash !== "") throw new Bad("has a fragment");
  return u.href;
}

function listen(text: string): { host: string; port: number } {
  const i = text.lastIndexOf(":");
  if (i <= 0) throw new Bad("not <address>:<port>");
  const raw = text.slice(0, i);
  const host = raw.startsWith("[") && raw.endsWith("]") ? raw.slice(1, -1) : raw;
  if (isIP(host) === 0) throw new Bad("the address is not an IP address");
  const port = text.slice(i + 1);
  if (!/^[0-9]{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65_535) {
    throw new Bad("the port is not 1 to 65535");
  }
  return { host, port: Number(port) };
}

const PROXY_PROBLEM: Readonly<Record<ProxyEntryProblem, string>> = {
  not_an_address: "is not an IP address or address/prefix (no port, zone or name)",
  prefix: "has a prefix length that is not a decimal within 0-32 (IPv4) or 0-128 (IPv6)",
  host_bits: "has bits set past its prefix: write the range's first address",
  everything: "holds every address, so any client could write its own source",
};

/**
 * Single addresses and CIDR ranges (02-architecture §5), each in one written form. Every entry that
 * is not one is named, with what is wrong: an address holds nothing secret.
 */
function proxies(text: string): string[] {
  if (text.trim() === "") return [];
  const bad: string[] = [];
  const list: string[] = [];
  for (const entry of text.split(",")) {
    const r = parseProxyEntry(entry);
    if (typeof r === "string")
      bad.push(`the entry ${JSON.stringify(entry.trim())} ${PROXY_PROBLEM[r]}`);
    else list.push(r.form);
  }
  if (bad.length > 0) throw new Bad(bad.join("; "));
  return list;
}

/**
 * Origins as a browser writes them in `Origin`, compared with it as they are written: scheme, host
 * and a port other than the default, nothing else; `http://` on a loopback host only, as for
 * `SAVESLOT_PUBLIC_URL`. An entry that is not one is named: an origin holds nothing secret.
 */
function origins(text: string): string[] {
  if (text.trim() === "") return [];
  const list = text.split(",").map((s) => s.trim());
  for (const entry of list) {
    let u: URL | undefined;
    try {
      u = new URL(entry);
    } catch {}
    if (
      u === undefined ||
      (u.protocol !== "https:" && (u.protocol !== "http:" || !loopback(u.hostname))) ||
      u.origin !== entry ||
      // Nothing a browser sends: a wildcard (an entry is compared as written), a host ending in a
      // dot, port 0.
      u.hostname.includes("*") ||
      u.hostname.endsWith(".") ||
      u.port === "0"
    ) {
      throw new Bad(
        `the entry ${JSON.stringify(entry)} is not an origin as a browser sends it: https://host[:port] in lower case, no default port, no path or trailing / (http:// on a loopback host only)`,
      );
    }
  }
  return list;
}

/** The most `SAVESLOT_RECENT_LOGIN_SECONDS` takes. */
const RECENT_LOGIN_MAX = 3600;

/** A tenant's requests in flight in a process when `SAVESLOT_TENANT_REQUESTS_MAX` is not set. */
export const TENANT_REQUESTS_MAX = 16;

const count = (text: string, min: number): number => {
  if (!/^[0-9]{1,9}$/.test(text) || Number(text) < min) {
    throw new Bad(min === 0 ? "not an integer of 0 or more" : "not a positive integer");
  }
  return Number(text);
};

const seconds = (text: string): number => {
  if (!/^[0-9]{1,9}$/.test(text) || Number(text) > MAX_SHUTDOWN_SECONDS) {
    throw new Bad(`not an integer of 0 to ${MAX_SHUTDOWN_SECONDS}`);
  }
  return Number(text);
};

const within =
  (max: number) =>
  (text: string): number => {
    if (!/^[0-9]{1,9}$/.test(text) || Number(text) < 1 || Number(text) > max) {
      throw new Bad(`not an integer of 1 to ${max}`);
    }
    return Number(text);
  };

const LINKED_VARIABLES = [
  "SAVESLOT_LINKED_PROVIDER_URL",
  "SAVESLOT_LINKED_PROVIDER_KEY_FILE",
] as const;

/**
 * A provider's internal address: http or https, no user, password, query or fragment (a call's
 * name is appended to its path, 02 «Calls and shapes»).
 */
function providerUrl(text: string): string {
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    throw new Bad("not a URL");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Bad("not an http(s):// URL");
  if (u.username !== "" || u.password !== "") throw new Bad("has a user or password");
  if (u.hash !== "") throw new Bad("has a fragment");
  if (u.search !== "") throw new Bad("has a query");
  return u.toString().replace(/\/+$/, "");
}

/** A provider's internal address as `providerUrl` takes it, or why it is not one. */
export function providerUrlOf(text: string): { url: string } | { problem: string } {
  try {
    return { url: providerUrl(text) };
  } catch (e) {
    if (e instanceof Bad) return { problem: e.message };
    throw e;
  }
}

/** A grace period: an integer of 0 to 1814400 seconds (21 days). */
export const graceSeconds = (text: string): number => {
  if (!/^[0-9]{1,7}$/.test(text) || Number(text) > MAX_DELETION_GRACE_S) {
    throw new Bad(`not an integer of 0 to ${MAX_DELETION_GRACE_S}`);
  }
  return Number(text);
};

const IDENTITY_VARIABLES = [
  "SAVESLOT_IDENTITY_ISSUER",
  "SAVESLOT_IDENTITY_LOGIN_URL",
  "SAVESLOT_IDENTITY_KEYS_FILE",
] as const;

/** The configuration from the environment; throws `ServerConfigInvalid` with every problem. */
export function readServerConfig(
  given: Readonly<Record<string, string | undefined>>,
): ServerConfig {
  const problems: ServerConfigProblem[] = [];
  // An identity setting of spaces only is not set: taken as set, it would choose the external login.
  const env: Readonly<Record<string, string | undefined>> = {
    ...given,
    ...Object.fromEntries(
      [...IDENTITY_VARIABLES, ...LINKED_VARIABLES]
        .filter((v) => given[v]?.trim() === "")
        .map((v) => [v, undefined]),
    ),
  };
  const take = <T>(variable: ServerVariable, required: boolean, parse: (s: string) => T) => {
    const text = env[variable];
    if (text === undefined || text === "") {
      if (required) problems.push({ kind: "missing", variable });
      return undefined;
    }
    try {
      return parse(text);
    } catch (e) {
      if (!(e instanceof Bad)) throw e;
      problems.push({ kind: "malformed", variable, what: e.message });
      return undefined;
    }
  };
  const control = take("SAVESLOT_CONTROL_DATABASE_URL", true, database);
  const cellAt = take("SAVESLOT_CELL_DATABASE_URL", true, database);
  const pub = take("SAVESLOT_PUBLIC_URL", true, publicUrl);
  const keyFile = take("SAVESLOT_HANDLE_KEY_FILE", true, (s) => {
    if (!isAbsolute(s)) throw new Bad("not an absolute path");
    return s;
  });
  const at = take("SAVESLOT_LISTEN", false, listen) ?? listen(DEFAULT_LISTEN);
  const trusted = take("SAVESLOT_TRUSTED_PROXIES", false, proxies) ?? [];
  const allowed = take("SAVESLOT_ALLOWED_ORIGINS", false, origins) ?? [];
  // The web viewer (13-web-viewer/01-origins §1, §2): on needs its origin, on a host of its own.
  const webOn =
    take("SAVESLOT_WEB", false, (s) => {
      if (s === "on") return true;
      if (s === "off") return false;
      throw new Bad("on or off");
    }) ?? false;
  const webOrigin = webOn
    ? take("SAVESLOT_WEB_ORIGIN", true, (s) => {
        // Named without its value: only the two lists' entries are (06-cli §4.1).
        let one: string[];
        try {
          one = origins(s);
        } catch (e) {
          if (!(e instanceof Bad)) throw e;
          throw new Bad(
            "not an origin as a browser sends it: https://host[:port] in lower case, no default port, no path or trailing / (http:// on a loopback host only)",
          );
        }
        if (one.length !== 1) throw new Bad("one origin");
        const o = one[0] as string;
        // One host name, however written: a trailing dot is the same name to DNS.
        const name = (u: string) => new URL(u).hostname.replace(/\.$/, "");
        if (pub !== undefined && name(o) === name(pub)) {
          throw new Bad(
            "its host is SAVESLOT_PUBLIC_URL's: the viewer origin is a host of its own",
          );
        }
        return o;
      })
    : undefined;
  // Hosts that serve only the token API (01-origins §1): bare hosts, optionally with a port, none
  // twice, none the service's host or, with the viewer on, the viewer's (names compared with a
  // trailing dot taken off, as the viewer origin's check above). Checked with the viewer off too.
  const aliases = take("SAVESLOT_API_ALIASES", false, (s) => {
    const scheme = pub !== undefined ? new URL(pub).protocol : "https:";
    const name = (h: string) => new URL(`${scheme}//${h}`).hostname.replace(/\.$/, "");
    const out: string[] = [];
    for (const raw of s.split(",").map((x) => x.trim())) {
      // A DNS host name as a browser sends it in `Host`, optionally with a port: labels of
      // letters, digits and inner hyphens, one trailing dot allowed; no wildcard, no IP literal
      // (a last label of digits only), no port 0; nothing a host name does not take.
      const m =
        /^((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.?)(?::([0-9]{1,5}))?$/i.exec(
          raw,
        );
      const last = m?.[1]?.replace(/\.$/, "").split(".").at(-1) ?? "";
      const port = m?.[2] === undefined ? undefined : Number(m[2]);
      // A name the URL parser rewrites is an address in another form (`0x7f000001`, `1.0x7f`).
      const rewritten =
        m !== null && new URL(`${scheme}//${m[1]}`).hostname !== (m[1] as string).toLowerCase();
      if (
        m === null ||
        (m[1] as string).length > 254 ||
        /^[0-9]+$/.test(last) ||
        rewritten ||
        (port !== undefined && (port < 1 || port > 65535))
      )
        throw new Bad(
          "not a comma-separated list of host names, each optionally with :port (no wildcard, no IP address)",
        );
      // Kept without a trailing dot: a `Host` is matched with its own taken off (run-server).
      const u = new URL(`${scheme}//${raw}`);
      const host = `${u.hostname.replace(/\.$/, "")}${u.port !== "" ? `:${u.port}` : ""}`;
      // One host however written: a trailing dot is the same name to DNS, on the same port.
      const key = (h: string) => `${name(h)}:${new URL(`${scheme}//${h}`).port}`;
      if (out.some((h) => key(h) === key(host))) throw new Bad("an entry appears twice");
      if (pub !== undefined && name(host) === name(new URL(pub).host))
        throw new Bad("an entry is SAVESLOT_PUBLIC_URL's host");
      if (webOrigin !== undefined && name(host) === name(new URL(webOrigin).host))
        throw new Bad("an entry is SAVESLOT_WEB_ORIGIN's host");
      out.push(host);
    }
    return out;
  });
  const artifactLink = take("SAVESLOT_ARTIFACT_URL", false, artifactUrl);
  const viewerBase = take("SAVESLOT_VIEWER_URL", false, viewerUrl);
  // Said by an external login alone: with the local accounts, setting it at all is a mistake.
  const trustEmail = take("SAVESLOT_TRUST_VERIFIED_EMAIL", false, (s) => {
    if (s !== "on" && s !== "off") throw new Bad("on or off");
    if (IDENTITY_VARIABLES.every((v) => (env[v] ?? "") === ""))
      throw new Bad("for the external login only (SAVESLOT_IDENTITY_*), which is not set");
    return s === "on";
  });
  const verifyEmailUrl = take("SAVESLOT_VERIFY_EMAIL_URL", false, (s) => {
    const url = pageUrl(s);
    if (!url.startsWith("https://")) throw new Bad("not an https:// address");
    return url;
  });
  const helpUrl = take("SAVESLOT_WEB_HELP_URL", false, pageUrl);
  const homeUrl = take("SAVESLOT_WEB_HOME_URL", false, pageUrl);
  const hostReturn = take("SAVESLOT_HOST_RETURN_URL", false, pageUrl);
  const recentLogin = take("SAVESLOT_RECENT_LOGIN_SECONDS", false, (s) => {
    const n = count(s, 0);
    if (n > RECENT_LOGIN_MAX) throw new Bad(`more than ${RECENT_LOGIN_MAX}`);
    return n;
  });
  const perMinute = take("SAVESLOT_RATE_LIMIT", false, (s) => count(s, 0)) ?? 0;
  const burst = take("SAVESLOT_RATE_BURST", false, (s) => count(s, 1));
  const requestsMax =
    take("SAVESLOT_TENANT_REQUESTS_MAX", false, (s) => count(s, 1)) ?? TENANT_REQUESTS_MAX;
  const waitsFrom = problems.length;
  const waiters = {
    perConnection:
      take("SAVESLOT_ACTIVITY_WAITERS_PER_CONNECTION", false, (s) => count(s, 1)) ??
      ACTIVITY_WAIT_DEFAULTS.perConnection,
    perUser:
      take("SAVESLOT_ACTIVITY_WAITERS_PER_USER", false, (s) => count(s, 1)) ??
      ACTIVITY_WAIT_DEFAULTS.perUser,
    max:
      take("SAVESLOT_ACTIVITY_WAITERS_MAX", false, (s) => count(s, 1)) ??
      ACTIVITY_WAIT_DEFAULTS.max,
    recheckMs:
      (take("SAVESLOT_ACTIVITY_RECHECK_SECONDS", false, (s) => count(s, 0)) ??
        ACTIVITY_WAIT_DEFAULTS.recheckMs / 1000) * 1000,
  };
  // Their relations (06-cli §4.1), once each is of its form: the user's sessions keep room of
  // their own, and a connection fits in the connections' share.
  if (problems.length === waitsFrom) {
    if (waiters.perUser >= waiters.max) {
      problems.push({
        kind: "malformed",
        variable: "SAVESLOT_ACTIVITY_WAITERS_PER_USER",
        what: "not below SAVESLOT_ACTIVITY_WAITERS_MAX",
      });
    } else if (waiters.perConnection > waiters.max - waiters.perUser) {
      problems.push({
        kind: "malformed",
        variable: "SAVESLOT_ACTIVITY_WAITERS_PER_CONNECTION",
        what: "above SAVESLOT_ACTIVITY_WAITERS_MAX less SAVESLOT_ACTIVITY_WAITERS_PER_USER",
      });
    }
  }
  // The external login takes all three or none: some set and not the others is a mistake, refused
  // naming the ones missing rather than taken as either identity provider.
  const set = IDENTITY_VARIABLES.filter((v) => (env[v] ?? "") !== "");
  const identity =
    set.length === 0
      ? undefined
      : {
          issuer: take("SAVESLOT_IDENTITY_ISSUER", true, (s) => s),
          loginUrl: take("SAVESLOT_IDENTITY_LOGIN_URL", true, (s) => s),
          keysFile: take("SAVESLOT_IDENTITY_KEYS_FILE", true, (s) => {
            if (!isAbsolute(s)) throw new Bad("not an absolute path");
            return s;
          }),
        };
  const drainSeconds =
    take("SAVESLOT_SHUTDOWN_DRAIN", false, seconds) ?? DEFAULT_SHUTDOWN.drainSeconds;
  const timeoutSeconds =
    take("SAVESLOT_SHUTDOWN_TIMEOUT", false, seconds) ?? DEFAULT_SHUTDOWN.timeoutSeconds;
  const maxOpen =
    take("SAVESLOT_TENANT_CONNECTIONS", false, within(MAX_TENANT_CONNECTIONS)) ??
    DEFAULT_TENANTS.maxOpen;
  // A PostgreSQL role name: 1 to 63 bytes, no control characters (it is written quoted).
  const roleName = (s: string): string => {
    if (Buffer.byteLength(s, "utf8") > 63 || /\p{Cc}/u.test(s))
      throw new Bad("a role name, at most 63 bytes");
    return s;
  };
  const appRole = take("SAVESLOT_APP_ROLE", false, roleName) ?? DEFAULT_APP_ROLE;
  // Not one role for both: restricted SQL would own the application layer's tables.
  const sqlRole =
    take("SAVESLOT_SQL_ROLE", false, (s) => {
      // PostgreSQL's own roles: each may do more than read a table.
      if (/^pg_/.test(s)) throw new Bad("a role name not beginning with pg_");
      return roleName(s);
    }) ?? DEFAULT_SQL_ROLE;
  if (sqlRole === appRole)
    problems.push({
      kind: "malformed",
      variable: "SAVESLOT_SQL_ROLE",
      what: "another role than SAVESLOT_APP_ROLE",
    });
  const idleSeconds =
    take("SAVESLOT_TENANT_IDLE", false, within(MAX_TENANT_IDLE_SECONDS)) ??
    DEFAULT_TENANTS.idleSeconds;
  const readConnections =
    take("SAVESLOT_TENANT_READ_CONNECTIONS", false, (s) => {
      if (!/^[0-9]{1,9}$/.test(s) || Number(s) > MAX_TENANT_READ_CONNECTIONS)
        throw new Bad(`not an integer of 0 to ${MAX_TENANT_READ_CONNECTIONS}`);
      return Number(s);
    }) ?? DEFAULT_TENANTS.readConnections;
  const residueRewriteLimitMb =
    take("SAVESLOT_RESIDUE_REWRITE_LIMIT_MB", false, (s) => {
      if (!/^[0-9]{1,9}$/.test(s) || Number(s) > MAX_RESIDUE_REWRITE_LIMIT_MB)
        throw new Bad(`not an integer of 0 to ${MAX_RESIDUE_REWRITE_LIMIT_MB}`);
      return Number(s);
    }) ?? DEFAULT_RESIDUE_REWRITE_LIMIT_MB;
  const deletionGraceSeconds =
    take("SAVESLOT_TENANT_DELETION_GRACE", false, graceSeconds) ?? DEFAULT_DELETION_GRACE_S;
  const callRecords =
    take("SAVESLOT_CALL_RECORDS", false, (s) => {
      if (s === "on") return true;
      if (s === "off") return false;
      throw new Bad("on or off");
    }) ?? false;
  const setupUrl = take("SAVESLOT_SETUP_URL", false, pageUrl);
  const knownAppsFile = take("SAVESLOT_KNOWN_APPS", false, (s) => {
    if (!isAbsolute(s)) throw new Bad("not an absolute path");
    return s;
  });
  const dcr =
    take("SAVESLOT_OAUTH_DCR", false, (s) => {
      if (s === "on") return true;
      if (s === "off") return false;
      throw new Bad("on or off");
    }) ?? true;
  // The provider of linked tables takes both or neither, as the external login takes its three.
  const linkedSet = LINKED_VARIABLES.filter((v) => (env[v] ?? "") !== "");
  const linked =
    linkedSet.length === 0
      ? undefined
      : {
          url: take("SAVESLOT_LINKED_PROVIDER_URL", true, providerUrl),
          keyFile: take("SAVESLOT_LINKED_PROVIDER_KEY_FILE", true, (s) => {
            if (!isAbsolute(s)) throw new Bad("not an absolute path");
            return s;
          }),
        };
  const hsts = take("SAVESLOT_HSTS", false, (s) => {
    // Only a public address the browser reaches by https can ask it to keep to https.
    if (pub !== undefined && !pub.startsWith("https://")) {
      throw new Bad("the public address is http://, which a browser does not take it from");
    }
    return strictTransportSecurity(s);
  });
  // Skill ids, comma-separated: a skill's id is its package's name (lowercase, digits, hyphens).
  const hiddenSkills = take("SAVESLOT_HIDDEN_SKILLS", false, (s) => {
    const ids = s.split(",").map((x) => x.trim());
    if (ids.some((x) => !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(x)))
      throw new Bad("not a comma-separated list of skill ids");
    return new Set(ids);
  });
  if (problems.length > 0) throw new ServerConfigInvalid(problems);
  if (control === undefined || cellAt === undefined || pub === undefined || keyFile === undefined) {
    throw new Error("unreachable: a required variable without a problem");
  }
  return {
    control,
    cell: { ...cellAt.cell, maintenanceDatabase: cellAt.database },
    cellName: SELF_HOSTED_CELL,
    publicUrl: pub,
    handleKeyFile: keyFile,
    listen: at,
    trustedProxies: trusted,
    allowedOrigins: allowed,
    ...(webOrigin !== undefined
      ? {
          web: {
            origin: webOrigin,
            ...(helpUrl !== undefined ? { helpUrl } : {}),
            ...(homeUrl !== undefined ? { homeUrl } : {}),
          },
        }
      : {}),
    ...(hostReturn !== undefined ? { hostReturnUrl: hostReturn } : {}),
    ...(recentLogin !== undefined ? { recentLoginSeconds: recentLogin } : {}),
    ...(aliases !== undefined && aliases.length > 0 ? { apiAliases: aliases } : {}),
    ...(artifactLink !== undefined ? { artifactUrl: artifactLink } : {}),
    ...(viewerBase !== undefined ? { viewerUrl: viewerBase } : {}),
    ...(trustEmail === true ? { trustVerifiedEmail: true } : {}),
    ...(verifyEmailUrl !== undefined ? { verifyEmailUrl } : {}),
    // The burst means nothing while the limit is off (06-cli §4.1).
    ...(perMinute > 0 ? { rateLimit: { perMinute, burst: burst ?? perMinute } } : {}),
    tenantRequestsMax: requestsMax,
    activityWaits: waiters,
    ...(identity !== undefined
      ? {
          identity: {
            issuer: identity.issuer as string,
            loginUrl: identity.loginUrl as string,
            keysFile: identity.keysFile as string,
          },
        }
      : {}),
    shutdown: { drainSeconds, timeoutSeconds },
    tenants: { maxOpen, idleSeconds, readConnections },
    residueRewriteLimitMb,
    appRole,
    sqlRole,
    deletionGraceSeconds,
    ...(callRecords ? { callRecords: true as const } : {}),
    ...(setupUrl !== undefined ? { setupUrl } : {}),
    ...(knownAppsFile !== undefined ? { knownAppsFile } : {}),
    ...(dcr ? {} : { dynamicRegistrationOff: true as const }),
    ...(linked !== undefined
      ? { linkedProvider: { url: linked.url as string, keyFile: linked.keyFile as string } }
      : {}),
    ...(hsts !== undefined ? { hsts } : {}),
    ...(hiddenSkills !== undefined ? { hiddenSkills } : {}),
  };
}
