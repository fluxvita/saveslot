// The external login: the hosted service's identity provider (docs/zh-CN/spec/02-architecture.md
// §5, §12). People sign in on the platform; the server takes the platform's signed identity
// assertions (external-assertion.ts) and keeps its own short login state.
//
// - `beginLogin` keeps a random state (its hash, the path to return to, ten minutes), binds it to
//   the browser with a `__Host-` cookie holding another random secret (its hash kept with the
//   state: the state itself is in the platform's addresses, the secret only in this browser), and
//   named for that state (a prefix of its hash), so that two logins begun in one browser at once
//   (two tabs, two agents connecting) each keep their own; a browser keeps at most
//   `STATE_COOKIES_KEPT` of them, the oldest cleared as a new one is set, so that sign-ins begun
//   over and over cannot grow its `Cookie` header without bound; and sends the browser to the configured
//   login address with `state`, plus `prompt=login` when asked to sign in again and a validated
//   `login_hint` when given: the platform returns to the address it is configured with. When an
//   authorization request started it, the state keeps that request's OAuth client
//   (02-architecture §12 «The client that started a login»).
// - `POST /oauth/identity/client` answers the platform's server which OAuth client started a login
//   (05-surfaces §15 «The client that started a login»): a form with exactly one `client_token`, of purpose
//   `client`, whose `nonce` is the state, verified before the database is touched; its `jti` used
//   once. The answer is `{"client_id": …}`, or `{}` when the state is unknown, expired, or kept no
//   client: it says nothing of other logins. The state is not taken.
// - `/oauth/identity/callback` takes the state back with an assertion of purpose `authorize` whose
//   `nonce` is that state; the state must be unexpired and this browser's (its cookie's secret
//   matching), and is used once, taken whether or not the secret matched. The login
//   it makes lasts ten minutes, enough for one consent: each authorization goes by the platform
//   again. Its answers send a referrer only to this service and are not cached.
// - `acceptAssertion` takes an assertion of purpose `session`, for the console's user session.
// - An assertion's `jti` is used once: kept in the control database until its `exp`, so a restart
//   still refuses it again. It is recorded only after every other check passed.
// - Rows past their expiry are deleted by the next write to their table, by an index on
//   `expires_at`; the states anyone can make are bounded by the proxy's limit on `/oauth/`.
// - (issuer, account) → user is the table `external_users`, with the account's state. An account
//   first seen gets a new user and, through `createServerTenant`, its tenant; two of its assertions
//   at once meet at that table's key and get the same user. New users are counted per source (an
//   IPv6 one by its /64, and by its /48 too; the browser's source the assertion carries, when it
//   carries one, in place of the request's, 02-architecture §12 «The browser's source address»):
//   at most `NEW_USERS_PER_SOURCE` an hour per source and `NEW_USERS_PER_WIDE_SOURCE` per /48, in
//   this process, each counted before it is made; a count table full of live counts refuses a new
//   source.
// - A user session is issued from a login while it lasts, from an assertion just taken, or from a
//   refresh, for an account still active: the account's row in `external_users` locked, then the
//   login's, the order a disable keeps too. A disabled account is `account_inactive`, and
//   its sign-ins ended with the disable; a refresh stops with that, or with a sign-out.
// - A platform session or account the platform signed out is kept in `external_ended` for a while
//   (02-architecture §12 «Assertions that arrive after a sign-out»): an assertion of that session, or of that account
//   issued no later than its end and the clock skew allowed, makes no login and no session. The
//   login's return and a session from an assertion check it in the transaction that writes, under
//   the account's advisory lock taken shared (a sign-out takes it alone); an account first seen is
//   checked before its user is made too, without the lock, so that none is made for nothing.
// - `POST /oauth/identity/logout` takes the platform's back-channel sign-out (05-surfaces §15
//   «Platform sign-out»): a form with exactly one `logout_token`, verified before the database is
//   touched. In one transaction, under the account's advisory lock taken alone: its `jti` recorded
//   (one seen before ends it there, answered 200); the account's row locked when it has a user; the
//   platform session (`sid`) or the account (`sub` only) recorded as ended; the user's web logins
//   of that session, or all of them, deleted; and the authorization server's voiding by (user,
//   sid) or (user, all). An account without a user is recorded and logged, and no user is made.
//   A token that does not check is 400 `invalid_request`; a failure of the database, 503 with
//   `Retry-After`, nothing committed.
// - Every failure answers alike: what failed is not said.

import { createHash, type JsonWebKey, randomBytes, timingSafeEqual } from "node:crypto";
import {
  type ReadTx,
  randomCrockford,
  type StorageBackend,
  sqlStateOf,
  type Tx,
} from "@fluxvita/saveslot-kernel";
import type { UserId } from "./control-plane.ts";
import {
  DATABASE_NOW,
  formatState,
  refusalOf,
  type TableFormat,
  type UpgradeStep,
} from "./control-tables.ts";
import { Counts } from "./expiring.ts";
import {
  type Assertion,
  type AssertionKeys,
  assertionKeys,
  LIFETIME_MAX_S,
  type LogoutToken,
  SKEW_S,
  verifyAssertion,
  verifyClientToken,
  verifyLogoutToken,
} from "./external-assertion.ts";
import {
  type BeginLoginOptions,
  type CurrentUser,
  type Fields,
  type IdentityProvider,
  type IdentityRequest,
  type IdentityResponse,
  type LoginLocked,
  PAGE_HEADERS,
  type SetCookie,
  safeReturnTo,
  sourceKey,
  UserSessionError,
  validLoginHint,
  wideSourceKey,
  writeUserSession,
} from "./identity.ts";
import type { ImportHolders } from "./import-holders.ts";
import { type EndedSessions, endEverySession, voidLoginGrants } from "./oauth-store.ts";
import {
  type ControlDb,
  FROZEN_STATES,
  isInstant,
  ownerFrozen,
  type ServerControlPlane,
} from "./server-control-plane.ts";
import { createServerTenant, creatingBusy, ServerTenantError } from "./server-tenant.ts";

/**
 * `control_meta.external_format`: the external login's tables. 2 records the platform sessions and
 * accounts that have ended (`external_ended`, 02-architecture §12 «Assertions that arrive after a sign-out»), stores a
 * `jti` with a prefix of its kind of token, and requires a login's platform session ID. 3 keeps the
 * OAuth client that started a login with its state (`external_states.client_id`). 4 records when a
 * login was established and the person's last interactive sign-in (`external_logins.created_at`,
 * `auth_time`). 5 keeps the verified email address of a login (`external_logins.email`).
 */
export const EXTERNAL_FORMAT = 5;

/** The oldest external login format this version upgrades. */
export const OLDEST_EXTERNAL_FORMAT = 1;

/** The `jti` prefixes of the two kinds of token the platform signs, kept apart in `external_jti`. */
export const ASSERTION_JTI = "a:";
export const LOGOUT_JTI = "l:";
/** The `jti` prefix of a client token, kept apart from the other two in `external_jti`. */
export const CLIENT_JTI = "c:";

/** What format 2 makes: the same statements where the tables are made and where they upgrade. */
const ENDED_TABLE = `CREATE TABLE external_ended (
  issuer text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('sid', 'sub')),
  value text NOT NULL,
  ended_at text NOT NULL,
  keep_until text NOT NULL,
  PRIMARY KEY (issuer, kind, value)
)`;
const ENDED_INDEX = "CREATE INDEX external_ended_keep_until ON external_ended (keep_until)";
const SID_REQUIRED = "ALTER TABLE external_logins ALTER COLUMN sid SET NOT NULL";
/** What format 3 adds, the same where the tables are made and where they upgrade. */
const STATE_CLIENT = "ALTER TABLE external_states ADD COLUMN client_id text";
/** What format 4 adds, the same where the tables are made and where they upgrade. */
const LOGIN_INSTANTS =
  "ALTER TABLE external_logins ADD COLUMN created_at text, ADD COLUMN auth_time text";
/** What format 5 adds, the same where the tables are made and where they upgrade. */
const LOGIN_EMAIL = "ALTER TABLE external_logins ADD COLUMN email text";

/** The advisory lock the external login's initializations take turns on. */
const INIT_LOCK = 0x5ab0e7a1;

/**
 * The steps of the external login's tables' upgrade, in order (02-architecture §8 «The control database's upgrade»).
 *
 * 1 → 2, one transaction: `external_ended`; the `jti`s already kept, all of identity assertions,
 * given that kind's prefix (not deleted: for two minutes they could still be replayed); every web
 * login deleted, since one from before may lack its platform session ID, which then becomes
 * required. Whoever was signing in signs in again.
 *
 * 2 → 3, one transaction: `external_states.client_id`, empty for the states already kept (a login
 * begun before the upgrade names no client).
 *
 * 3 → 4, one transaction: `external_logins.created_at` and `auth_time`, both empty for the logins
 * already there. No row is deleted.
 *
 * 4 → 5, one transaction: `external_logins.email`, empty for the logins already there.
 */
export const EXTERNAL_UPGRADE_STEPS: readonly UpgradeStep[] = [
  {
    from: 1,
    run: async (tx) => {
      await tx.query(ENDED_TABLE);
      await tx.query(ENDED_INDEX);
      await tx.query("UPDATE external_jti SET jti = $1 || jti", [ASSERTION_JTI]);
      const logins = await tx.query("DELETE FROM external_logins RETURNING 1");
      await tx.query(SID_REQUIRED);
      return { logins_deleted: logins.rows.length };
    },
  },
  {
    // 2 → 3: a states' column for the client, empty in the states already there.
    from: 2,
    run: async (tx) => {
      await tx.query(STATE_CLIENT);
      return {};
    },
  },
  { from: 3, run: LOGIN_INSTANTS },
  { from: 4, run: LOGIN_EMAIL },
];

/** The external login's tables as a group of the control database (02-architecture §8). */
export const EXTERNAL_TABLES: TableFormat = {
  tables: "external",
  key: "external_format",
  lock: String(INIT_LOCK),
  current: EXTERNAL_FORMAT,
  oldest: OLDEST_EXTERNAL_FORMAT,
  steps: EXTERNAL_UPGRADE_STEPS,
};

/** How long a state, and a login made from it, last. */
export const STATE_MS = 10 * 60_000;
export const LOGIN_MS = 10 * 60_000;
/** New users a source may bring in an hour (an initial value). */
export const NEW_USERS_PER_SOURCE = 5;
/** New users one IPv6 /48 may bring in an hour, whatever its /64s (an initial value). */
export const NEW_USERS_PER_WIDE_SOURCE = 20;
const NEW_USERS_WINDOW_MS = 60 * 60_000;

/** The path the platform sends a browser back to. */
export const CALLBACK_PATH = "/oauth/identity/callback";
/** The path the platform's server posts a sign-out to. */
export const LOGOUT_PATH = "/oauth/identity/logout";
/** The path the platform's server asks which OAuth client started a login on. */
export const CLIENT_PATH = "/oauth/identity/client";
/**
 * How long an ended platform session or account is kept after its end: the longest an assertion
 * is valid, and the clock skew allowed.
 */
export const ENDED_KEPT_MS = (LIFETIME_MAX_S + SKEW_S) * 1000;
const STATE_COOKIE = "saveslot_identity_state";
/** How many hex digits of a state's hash its cookie's name carries. */
const STATE_COOKIE_TAG = 16;
/**
 * How many logins begun in one browser keep their state cookies. Each login begun sets one (about
 * 93 bytes) for ten minutes; unbounded, a page sending a browser to the authorization address over
 * and over would push its `Cookie` header past what the server reads, and every request from it
 * would be refused until they expired. Beginning a login clears the oldest beyond this number: a
 * browser sends cookies of one path oldest first (RFC 6265 §5.4), so those first in `Cookie` go.
 */
export const STATE_COOKIES_KEPT = 5;
const LOGIN_COOKIE = "saveslot_identity_login";

const DDL = `
CREATE TABLE external_users (
  issuer text NOT NULL,
  subject text NOT NULL,
  user_id text NOT NULL UNIQUE,
  state text NOT NULL CHECK (state IN ('active', 'disabled')),
  PRIMARY KEY (issuer, subject)
);
CREATE TABLE external_logins (
  id text PRIMARY KEY,
  cookie_hash text NOT NULL UNIQUE,
  user_id text NOT NULL REFERENCES external_users (user_id),
  sid text,
  name text,
  expires_at text NOT NULL
);
CREATE TABLE external_states (
  state_hash text PRIMARY KEY,
  secret_hash text NOT NULL,
  return_to text NOT NULL,
  expires_at text NOT NULL
);
CREATE TABLE external_jti (
  issuer text NOT NULL,
  jti text NOT NULL,
  expires_at text NOT NULL,
  PRIMARY KEY (issuer, jti)
);
CREATE INDEX external_logins_expires_at ON external_logins (expires_at);
CREATE INDEX external_states_expires_at ON external_states (expires_at);
CREATE INDEX external_jti_expires_at ON external_jti (expires_at);
${ENDED_TABLE};
${ENDED_INDEX};
${SID_REQUIRED};
${STATE_CLIENT};
${LOGIN_INSTANTS};
${LOGIN_EMAIL};`;

/** Why an external login operation was refused. Stable codes; messages carry no secrets. */
export type ExternalLoginErrorCode =
  | "external_not_initialized"
  | "bad_config"
  | "unknown_user"
  /** Enabling an account whose tenant a whole tenant's deletion freezes (`deleting`, `purging`). */
  | "tenant_deleting";

export class ExternalLoginError extends Error {
  override readonly name = "ExternalLoginError";
  readonly code: ExternalLoginErrorCode;
  constructor(code: ExternalLoginErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

/** The external login's configuration: set, it is the server's identity provider. */
export interface ExternalLoginConfig {
  /** The platform's origin, as its assertions' `iss`. */
  readonly issuer: string;
  /** Where a browser is sent to sign in; the state is added to its query. */
  readonly loginUrl: string;
  /** The platform's public keys: Ed25519, each with its `kid`. */
  readonly keys: readonly JsonWebKey[];
  /** This service's public origin, as the assertions' `aud`. */
  readonly audience: string;
}

/**
 * The external login's tables in a control database. Had only from `initExternalLogin` or
 * `openExternalLogin`, which check their format first.
 */
export class ExternalLogins {
  /** @internal The control database the tables are in. */
  readonly db: ControlDb;

  private constructor(db: ControlDb) {
    this.db = db;
  }

  /** @internal Over a control database whose external login format was checked. */
  static over(db: ControlDb): ExternalLogins {
    return new ExternalLogins(db);
  }
}

async function externalFormat(tx: ReadTx, t: TableFormat): Promise<"absent" | "current"> {
  const there = await tx.query<{ t: string | null }>(
    "SELECT to_regclass('control_meta')::text AS t",
  );
  if (there.rows[0]?.t == null) {
    throw new ExternalLoginError(
      "external_not_initialized",
      "the control database has no tables: initialize the control plane first",
    );
  }
  const s = await formatState(tx, t);
  const refused = refusalOf(t, s);
  if (refused !== undefined) throw refused;
  return s.state === "absent" ? "absent" : "current";
}

/**
 * Makes the external login's tables in the control database (made by `initControlPlane`) and
 * records their format; on one that has them, checks the format and does nothing more, so that
 * running it again is safe, and two processes running it at once take turns.
 */
export async function initExternalLogin(
  db: ControlDb,
  o: { readonly format?: TableFormat } = {},
): Promise<ExternalLogins> {
  const t = o.format ?? EXTERNAL_TABLES;
  await db.write(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [t.lock]);
    if ((await externalFormat(tx, t)) !== "absent") return;
    await tx.exec(DDL);
    await tx.query("INSERT INTO control_meta (key, value) VALUES ($1, $2)", [
      t.key,
      String(t.current),
    ]);
  });
  return ExternalLogins.over(db);
}

/** The tables `initExternalLogin` made; their format checked first, nothing made. */
export async function openExternalLogin(
  db: ControlDb,
  o: { readonly format?: TableFormat } = {},
): Promise<ExternalLogins> {
  const t = o.format ?? EXTERNAL_TABLES;
  await db.read(async (tx) => {
    if ((await externalFormat(tx, t)) === "absent") {
      throw new ExternalLoginError("external_not_initialized", "the external login has no tables");
    }
  });
  return ExternalLogins.over(db);
}

/**
 * The key of the transaction-level advisory lock of an account of the platform, (issuer, account
 * ID): the first 8 bytes of a SHA-256 of the two, as a signed bigint. A sign-out takes it alone; the
 * login's return and a session from an assertion take it shared (02-architecture §12 «Lock order»).
 * Two accounts whose keys meet only wait for each other.
 */
export function accountLockKey(issuer: string, subject: string): string {
  return createHash("sha256")
    .update(JSON.stringify([issuer, subject]))
    .digest()
    .readBigInt64BE(0)
    .toString();
}

/**
 * Whether the platform has signed out what an assertion came from, by `external_ended`'s records
 * still kept at `now`: its platform session, or its account at an `iat` (seconds) no later than the
 * account's end and `SKEW_S`. `iat` is the platform's clock, the skew the same one assertions are
 * allowed; it covers the two processes' clocks too.
 */
async function signedOut(
  tx: ReadTx,
  issuer: string,
  a: { readonly subject: string; readonly sid: string; readonly iat: number },
  now: number,
): Promise<boolean> {
  const r = await tx.query<{ kind: "sid" | "sub"; ended_at: string }>(
    `SELECT kind, ended_at FROM external_ended
       WHERE issuer = $1 AND keep_until > $2
         AND ((kind = 'sid' AND value = $3) OR (kind = 'sub' AND value = $4))`,
    [issuer, iso(now), a.sid, a.subject],
  );
  return r.rows.some(
    (x) => x.kind === "sid" || a.iat * 1000 <= Date.parse(x.ended_at) + SKEW_S * 1000,
  );
}

const hashOf = (v: string): string => createHash("sha256").update(v).digest("hex");
const iso = (ms: number): string => new Date(ms).toISOString();
const random = (): string => randomBytes(32).toString("base64url");
/** Two hashes of `hashOf` the same, compared in constant time. */
const sameHash = (a: string, b: string): boolean =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Why an assertion did not make a user: none is told to whoever sent it. */
type ClaimRefusal = "replayed" | "disabled" | "limited" | "busy" | "signed_out";

export class ExternalIdentity implements IdentityProvider {
  readonly paths: ReadonlySet<string> = new Set([CALLBACK_PATH, LOGOUT_PATH, CLIENT_PATH]);
  readonly #db: ControlDb;
  readonly #config: ExternalLoginConfig;
  readonly #keys: AssertionKeys;
  readonly #now: () => number;
  readonly #secure: boolean;
  readonly #trustEmail: boolean;
  readonly #stateCookiePrefix: string;
  readonly #loginCookie: string;
  readonly #newUsers: Counts;
  readonly #newUsersWide: Counts;
  readonly #makeTenant: (owner: UserId, now: string) => Promise<unknown>;
  readonly #log: (event: string, fields: Readonly<Record<string, string>>) => void;

  constructor(o: {
    readonly logins: ExternalLogins;
    readonly config: ExternalLoginConfig;
    readonly control: ServerControlPlane;
    readonly backend: StorageBackend;
    /** The cell new users' tenants are made in; one of `cells`, or the provider is refused. */
    readonly cell: string;
    /** The cells this deployment has. */
    readonly cells: ReadonlySet<string>;
    /**
     * `SAVESLOT_TRUST_VERIFIED_EMAIL`: the verified email address of an assertion is kept with its
     * login. Absent: it is not.
     */
    readonly trustEmail?: boolean;
    readonly now?: () => number;
    /** The service's log: a sign-out of an account it does not know, a sign-out that failed. */
    readonly log?: (event: string, fields: Readonly<Record<string, string>>) => void;
    /** Tests only: how many sources the count of new users holds at most. */
    readonly countCapForTests?: number;
    /** The tenants' holder locks, which a tenant's creation takes (02-architecture §5 «Creating a tenant»). */
    readonly holders?: ImportHolders;
    /** Tests only: makes a user's tenant in place of `createServerTenant`. */
    readonly makeTenantForTests?: (owner: UserId, now: string) => Promise<unknown>;
  }) {
    if (!o.cells.has(o.cell)) {
      throw new ServerTenantError("unknown_cell", `the deployment has no cell named ${o.cell}`);
    }
    this.#db = o.logins.db;
    this.#newUsers = new Counts(NEW_USERS_WINDOW_MS, o.countCapForTests);
    this.#newUsersWide = new Counts(NEW_USERS_WINDOW_MS, o.countCapForTests);
    this.#config = o.config;
    this.#keys = assertionKeys(o.config.keys);
    this.#trustEmail = o.trustEmail ?? false;
    this.#now = o.now ?? Date.now;
    this.#log = o.log ?? (() => {});
    this.#secure = o.config.audience.startsWith("https://");
    this.#stateCookiePrefix = this.#secure ? `__Host-${STATE_COOKIE}` : STATE_COOKIE;
    this.#loginCookie = this.#secure ? `__Host-${LOGIN_COOKIE}` : LOGIN_COOKIE;
    this.#makeTenant =
      o.makeTenantForTests ??
      ((owner, now) =>
        createServerTenant({
          control: o.control,
          backend: o.backend,
          owner,
          cell: o.cell,
          cells: o.cells,
          now,
          account: "external",
          ...(o.holders === undefined ? {} : { holders: o.holders }),
        }));
  }

  async currentUser(req: IdentityRequest): Promise<CurrentUser | undefined> {
    const cookie = req.cookies.get(this.#loginCookie);
    if (cookie === undefined) return undefined;
    const r = await this.#db.read((tx) =>
      tx.query<{
        id: string;
        user_id: string;
        name: string | null;
        subject: string;
        expires_at: string;
        sid: string;
        created_at: string | null;
        auth_time: string | null;
      }>(
        `SELECT l.id, l.user_id, l.name, u.subject, l.expires_at, l.sid, l.created_at, l.auth_time
           FROM external_logins l
           JOIN external_users u ON u.user_id = l.user_id
           WHERE l.cookie_hash = $1 AND l.expires_at > $2 AND u.state = 'active'
             AND NOT EXISTS (SELECT 1 FROM tenants t
                               WHERE t.owner = l.user_id AND t.state IN ${FROZEN_STATES})`,
        [hashOf(cookie), iso(this.#now())],
      ),
    );
    const row = r.rows[0];
    if (row === undefined) return undefined;
    return {
      user: row.user_id as UserId,
      session: row.id,
      name: row.name ?? row.subject,
      expiresAt: row.expires_at,
      sid: row.sid,
      ...(row.created_at === null ? {} : { createdAt: row.created_at }),
      ...(row.auth_time === null ? {} : { authenticatedAt: row.auth_time }),
    };
  }

  /**
   * Ends this browser's login on this server, as a sign-out of its one login does: the account's row
   * locked (the order a session's issuing keeps), the login deleted, the authorization server's
   * voiding by (user, login). The platform's own session is the platform's: it is not ended here.
   */
  async endLogin(req: IdentityRequest): Promise<readonly SetCookie[]> {
    const cookie = req.cookies.get(this.#loginCookie);
    if (cookie !== undefined) {
      const at = iso(this.#now());
      await this.#db.write(async (tx) => {
        const l = await tx.query<{ id: string; user_id: string }>(
          "SELECT id, user_id FROM external_logins WHERE cookie_hash = $1",
          [hashOf(cookie)],
        );
        const login = l.rows[0];
        if (login === undefined) return;
        await tx.query("SELECT 1 FROM external_users WHERE user_id = $1 FOR UPDATE", [
          login.user_id,
        ]);
        await tx.query("DELETE FROM external_logins WHERE id = $1", [login.id]);
        await voidLoginGrants(tx, login.user_id as UserId, { login: login.id }, at);
      });
    }
    return [this.#cookie(this.#loginCookie, "", 0)];
  }

  async endLoginById(user: UserId, login: string, now: string): Promise<void> {
    if (!isInstant(now)) throw new Error("the time is an instant as toISOString writes it");
    await this.#db.write(async (tx) => {
      await tx.query("SELECT 1 FROM external_users WHERE user_id = $1 FOR UPDATE", [user]);
      await tx.query("DELETE FROM external_logins WHERE id = $1 AND user_id = $2", [login, user]);
      await voidLoginGrants(tx, user, { login }, now);
    });
  }

  async beginLogin(
    req: IdentityRequest,
    returnTo: string,
    o: BeginLoginOptions = {},
  ): Promise<IdentityResponse> {
    const to = safeReturnTo(returnTo);
    if (to === undefined) return this.#failed(400);
    const state = random();
    const secret = random();
    const now = this.#now();
    await this.#db.write(async (tx) => {
      await tx.query("DELETE FROM external_states WHERE expires_at <= $1", [iso(now)]);
      await tx.query(
        `INSERT INTO external_states (state_hash, secret_hash, return_to, expires_at, client_id)
           VALUES ($1, $2, $3, $4, $5)`,
        [hashOf(state), hashOf(secret), to, iso(now + STATE_MS), o.client ?? null],
      );
    });
    const url = new URL(this.#config.loginUrl);
    url.searchParams.set("state", state);
    if (o.promptLogin === true) url.searchParams.set("prompt", "login");
    const hint = validLoginHint(o.loginHint);
    if (hint !== undefined) url.searchParams.set("login_hint", hint);
    return {
      kind: "redirect",
      location: url.toString(),
      headers: [["cache-control", "no-store"]],
      cookies: [
        ...this.#stateCookiesBeyond(req.cookies, STATE_COOKIES_KEPT - 1).map((name) =>
          this.#cookie(name, "", 0),
        ),
        this.#cookie(this.#stateCookie(state), secret, STATE_MS),
      ],
    };
  }

  /** The state cookies a browser sent, but the last `kept`: the oldest, to clear. */
  #stateCookiesBeyond(cookies: Fields, kept: number): string[] {
    const tag = new RegExp(`^${this.#stateCookiePrefix}_[0-9a-f]{${STATE_COOKIE_TAG}}$`);
    const held = [...cookies.keys()].filter((name) => tag.test(name));
    return held.slice(0, Math.max(0, held.length - kept));
  }

  async handle(req: IdentityRequest): Promise<IdentityResponse | undefined> {
    if (req.path === LOGOUT_PATH) {
      if (req.method !== "POST")
        return { kind: "status", status: 405, headers: [["allow", "POST"]] };
      return this.#logout(req);
    }
    if (req.path === CLIENT_PATH) {
      if (req.method !== "POST")
        return { kind: "status", status: 405, headers: [["allow", "POST"]] };
      return this.#client(req);
    }
    if (req.path !== CALLBACK_PATH) return undefined;
    if (req.method !== "GET") return this.#failed(405);
    return this.#callback(req);
  }

  /** The platform's sign-out: see the head of this file. */
  async #logout(req: IdentityRequest): Promise<IdentityResponse> {
    const invalid: IdentityResponse = {
      kind: "status",
      status: 400,
      json: { error: "invalid_request" },
    };
    const token = req.form?.get("logout_token");
    if (token === undefined || token === "" || req.formRepeated?.has("logout_token")) {
      return invalid;
    }
    const now = this.#now();
    const t = verifyLogoutToken(token, {
      keys: this.#keys,
      issuer: this.#config.issuer,
      audience: this.#config.audience,
      now,
    });
    if ("refused" in t) return invalid;
    let done: "seen" | "unknown" | "ended";
    try {
      done = await this.#db.write((tx) => this.#signOut(tx, t, now));
    } catch (e) {
      // Nothing committed: the platform sends it again, signed anew.
      const sqlState = sqlStateOf(e);
      this.#log("external_logout_failed", {
        error: (e as Error).name,
        ...(sqlState === undefined ? {} : { sql_state: sqlState }),
      });
      return { kind: "status", status: 503, headers: [["retry-after", "1"]] };
    }
    if (done === "unknown") {
      this.#log("external_logout_unknown_account", { issuer: this.#config.issuer });
    }
    return { kind: "status", status: 200 };
  }

  /** Which OAuth client started a login, for the platform's server: see the head of this file. */
  async #client(req: IdentityRequest): Promise<IdentityResponse> {
    const invalid: IdentityResponse = {
      kind: "status",
      status: 400,
      json: { error: "invalid_request" },
    };
    const token = req.form?.get("client_token");
    if (token === undefined || token === "" || req.formRepeated?.has("client_token")) {
      return invalid;
    }
    const now = this.#now();
    const t = verifyClientToken(token, {
      keys: this.#keys,
      issuer: this.#config.issuer,
      audience: this.#config.audience,
      now,
    });
    if ("refused" in t) return invalid;
    const issuer = this.#config.issuer;
    let found: { client: string | null } | "seen";
    try {
      found = await this.#db.write(async (tx) => {
        await tx.query("DELETE FROM external_jti WHERE expires_at <= $1", [iso(now)]);
        const fresh = await tx.query(
          `INSERT INTO external_jti (issuer, jti, expires_at) VALUES ($1, $2, $3)
             ON CONFLICT DO NOTHING RETURNING 1`,
          [issuer, CLIENT_JTI + t.jti, iso(t.exp * 1000)],
        );
        if (fresh.rows.length === 0) return "seen";
        const r = await tx.query<{ client_id: string | null }>(
          "SELECT client_id FROM external_states WHERE state_hash = $1 AND expires_at > $2",
          [hashOf(t.state), iso(now)],
        );
        return { client: r.rows[0]?.client_id ?? null };
      });
    } catch (e) {
      const sqlState = sqlStateOf(e);
      this.#log("external_client_failed", {
        error: (e as Error).name,
        ...(sqlState === undefined ? {} : { sql_state: sqlState }),
      });
      return { kind: "status", status: 503, headers: [["retry-after", "1"]] };
    }
    if (found === "seen") return invalid;
    return {
      kind: "status",
      status: 200,
      json: found.client === null ? {} : { client_id: found.client },
    };
  }

  /** One sign-out, in the transaction given (02-architecture §12 «Signing out»). */
  async #signOut(tx: Tx, t: LogoutToken, now: number): Promise<"seen" | "unknown" | "ended"> {
    const issuer = this.#config.issuer;
    await tx.query("SELECT pg_advisory_xact_lock($1)", [accountLockKey(issuer, t.subject)]);
    const u = await tx.query<{ user_id: string }>(
      "SELECT user_id FROM external_users WHERE issuer = $1 AND subject = $2 FOR UPDATE",
      [issuer, t.subject],
    );
    const user = u.rows[0]?.user_id as UserId | undefined;
    await tx.query("DELETE FROM external_jti WHERE expires_at <= $1", [iso(now)]);
    const fresh = await tx.query(
      `INSERT INTO external_jti (issuer, jti, expires_at) VALUES ($1, $2, $3)
         ON CONFLICT DO NOTHING RETURNING 1`,
      [issuer, LOGOUT_JTI + t.jti, iso(t.exp * 1000)],
    );
    if (fresh.rows.length === 0) return "seen";
    // Kept from now: an end and its keeping only move later.
    await tx.query("DELETE FROM external_ended WHERE keep_until <= $1", [iso(now)]);
    const [kind, value] = t.sid === undefined ? ["sub", t.subject] : ["sid", t.sid];
    await tx.query(
      `INSERT INTO external_ended (issuer, kind, value, ended_at, keep_until)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (issuer, kind, value) DO UPDATE SET
           ended_at = GREATEST(external_ended.ended_at, EXCLUDED.ended_at),
           keep_until = GREATEST(external_ended.keep_until, EXCLUDED.keep_until)`,
      [issuer, kind, value, iso(now), iso(now + ENDED_KEPT_MS)],
    );
    if (user === undefined) return "unknown";
    if (t.sid === undefined) {
      await tx.query("DELETE FROM external_logins WHERE user_id = $1", [user]);
    } else {
      await tx.query("DELETE FROM external_logins WHERE user_id = $1 AND sid = $2", [user, t.sid]);
    }
    await voidLoginGrants(tx, user, t.sid === undefined ? { all: true } : { sid: t.sid }, iso(now));
    return "ended";
  }

  async inLogin<T>(
    user: UserId,
    login: string,
    now: string,
    fn: (tx: Tx, login: LoginLocked) => Promise<T>,
  ): Promise<T> {
    if (!isInstant(now)) throw new Error("the time is an instant as toISOString writes it");
    return this.#db.write(async (tx) => {
      const ended = new UserSessionError("login_ended", "the login has ended");
      // As `issueUserSession` locks them from a login: the account's row, then the login's, shared.
      const u = await tx.query<{ state: string; subject: string }>(
        "SELECT state, subject FROM external_users WHERE user_id = $1 FOR SHARE",
        [user],
      );
      const state = u.rows[0]?.state;
      if (state === undefined) throw ended;
      if (state !== "active") {
        throw new UserSessionError("account_inactive", "the account is not active");
      }
      // A tenant frozen by a whole tenant's deletion: nothing issued from a login (02-architecture §9).
      if (await ownerFrozen(tx, user)) {
        throw new UserSessionError("account_inactive", "the account's tenant is being deleted");
      }
      const l = await tx.query<{
        sid: string;
        name: string | null;
        email: string | null;
        auth_time: string | null;
      }>(
        `SELECT sid, name, email, auth_time FROM external_logins WHERE id = $1 AND user_id = $2 AND expires_at > $3
           FOR SHARE`,
        [login, user, now],
      );
      const row = l.rows[0];
      if (row === undefined) throw ended;
      // The platform session, from the row locked (not null since the format that requires it);
      // the name as `currentUser` gives it: the platform's display name, else the account ID.
      return fn(tx, {
        sid: row.sid,
        name: row.name ?? (u.rows[0]?.subject as string),
        ...(this.#trustEmail && row.email !== null ? { email: row.email } : {}),
        hasAuthTime: row.auth_time !== null,
      });
    });
  }

  /**
   * The account's state as this server keeps it: one row of `external_users` in the control
   * database, no call to the platform. Nothing is synced from the platform; the state changes only
   * through `disableExternalUser` / `enableExternalUser`. A user the table does not have is
   * `unknown` (authentication refuses it as invalid); a read that fails throws, and authentication
   * with it.
   */
  async userState(user: UserId): Promise<"active" | "disabled" | "unknown"> {
    const r = await this.#db.read((tx) =>
      tx.query<{ state: "active" | "disabled" }>(
        "SELECT state FROM external_users WHERE user_id = $1",
        [user],
      ),
    );
    return r.rows[0]?.state ?? "unknown";
  }

  /**
   * A user session from a login (`currentUser`'s `session`), or from an assertion `acceptAssertion`
   * has just taken: the account's row locked, then the login's; none for an account not active or
   * from a login that has expired. From an assertion, the account's advisory lock is taken shared
   * first, and an assertion whose platform session or account was signed out since makes none.
   */
  async issueUserSession(
    user: UserId,
    o: Parameters<IdentityProvider["issueUserSession"]>[1],
  ): Promise<string> {
    if (!isInstant(o.now)) throw new Error("the time is an instant as toISOString writes it");
    const from = o.from;
    if ("refresh" in from && !isInstant(from.refresh.grantedAt)) {
      throw new Error("a grant's time is an instant as toISOString writes it");
    }
    return this.#db.write(async (tx) => {
      const ended = new UserSessionError("login_ended", "the login has ended");
      let subject: string | undefined;
      if ("assertion" in from) {
        // An account's ID never changes for its user: read before its lock, which comes first.
        const m = await tx.query<{ subject: string }>(
          "SELECT subject FROM external_users WHERE user_id = $1 AND issuer = $2",
          [user, this.#config.issuer],
        );
        subject = m.rows[0]?.subject;
        if (subject === undefined) throw ended;
        await tx.query("SELECT pg_advisory_xact_lock_shared($1)", [
          accountLockKey(this.#config.issuer, subject),
        ]);
      }
      const u = await tx.query<{ state: string }>(
        "SELECT state FROM external_users WHERE user_id = $1 FOR SHARE",
        [user],
      );
      const state = u.rows[0]?.state;
      if (state === undefined) throw ended;
      if (state !== "active") {
        throw new UserSessionError("account_inactive", "the account is not active");
      }
      // A tenant frozen by a whole tenant's deletion: as a disabled account, from any source, so a
      // refresh refused keeps its grant for after a withdrawal (02-architecture §12 «Identity provider»).
      if (await ownerFrozen(tx, user)) {
        throw new UserSessionError("account_inactive", "the account's tenant is being deleted");
      }
      if ("login" in from) {
        const l = await tx.query(
          `SELECT 1 FROM external_logins WHERE id = $1 AND user_id = $2 AND expires_at > $3
             FOR SHARE`,
          [from.login, user, o.now],
        );
        if (l.rows.length === 0) throw ended;
      }
      if (
        "assertion" in from &&
        subject !== undefined &&
        (await signedOut(
          tx,
          this.#config.issuer,
          { subject, ...from.assertion },
          Date.parse(o.now),
        ))
      ) {
        throw ended;
      }
      return writeUserSession(tx, user, {
        expiresAt: o.expiresAt,
        ...(o.grant === undefined ? {} : { grant: o.grant }),
      });
    });
  }

  async acceptAssertion(
    assertion: string,
    remote: string,
  ): Promise<
    { user: UserId; session: string; sid: string; iat: number; authTime?: number } | undefined
  > {
    const a = verifyAssertion(assertion, this.#verifying("session"));
    if ("refused" in a) return undefined;
    const claimed = await this.#claim(a, remote);
    // Not a refusal of the assertion: a retry in a moment (the token endpoint answers it so).
    if (claimed === "busy") {
      throw new ServerTenantError("busy", "the account's tenant waited too long to be created");
    }
    if (typeof claimed === "string") return undefined;
    return {
      user: claimed.user,
      session: random(),
      sid: a.sid,
      iat: a.iat,
      ...(a.authTime === undefined ? {} : { authTime: a.authTime }),
    };
  }

  async #callback(req: IdentityRequest): Promise<IdentityResponse> {
    const state = req.query.get("state");
    const assertion = req.query.get("assertion");
    if (state === undefined) return this.#failed(400);
    const stateCookie = this.#stateCookie(state);
    const secret = req.cookies.get(stateCookie);
    if (assertion === undefined || secret === undefined) return this.#failed(400, stateCookie);
    const now = this.#now();
    // The state is used once, taken whatever its secret and the assertion turn out to be.
    const taken = await this.#db.write((tx) =>
      tx.query<{ secret_hash: string; return_to: string }>(
        `DELETE FROM external_states WHERE state_hash = $1 AND expires_at > $2
           RETURNING secret_hash, return_to`,
        [hashOf(state), iso(now)],
      ),
    );
    const row = taken.rows[0];
    if (row === undefined || !sameHash(hashOf(secret), row.secret_hash))
      return this.#failed(400, stateCookie);
    const to = row.return_to;
    const a = verifyAssertion(assertion, { ...this.#verifying("authorize"), nonce: state });
    if ("refused" in a) return this.#failed(400, stateCookie);
    const claimed = await this.#claim(a, req.remote);
    if (claimed === "limited") return this.#failed(429, stateCookie);
    // Its tenant waited past its turn among this process's creations (02-architecture §7 «Connection»):
    // the sign-in is answered as busy, to try again in a moment; signing in again finishes it.
    if (claimed === "busy") return this.#failed(503, stateCookie, [["retry-after", "1"]]);
    if (typeof claimed === "string") return this.#failed(400, stateCookie);
    const cookie = random();
    const issuer = this.#config.issuer;
    const written = await this.#db.write(async (tx) => {
      // The order a session's issuing keeps: the account's advisory lock, then its row.
      await tx.query("SELECT pg_advisory_xact_lock_shared($1)", [
        accountLockKey(issuer, a.subject),
      ]);
      const u = await tx.query(
        "SELECT 1 FROM external_users WHERE user_id = $1 AND state = 'active' FOR SHARE",
        [claimed.user],
      );
      if (u.rows.length === 0 || (await signedOut(tx, issuer, a, now))) return false;
      // A tenant frozen by a whole tenant's deletion: refused as a disabled account (§12 «Web login and the freeze»).
      if (await ownerFrozen(tx, claimed.user)) return false;
      await tx.query("DELETE FROM external_logins WHERE expires_at <= $1", [iso(now)]);
      await tx.query(
        `INSERT INTO external_logins
             (id, cookie_hash, user_id, sid, name, expires_at, created_at, auth_time, email)
           VALUES ($1, $2, $3, $4, $5, $6, ${DATABASE_NOW}, $7, $8)`,
        [
          random(),
          hashOf(cookie),
          claimed.user,
          a.sid,
          a.name ?? null,
          iso(now + LOGIN_MS),
          a.authTime === undefined ? null : iso(a.authTime * 1000),
          this.#trustEmail ? (a.email ?? null) : null,
        ],
      );
      return true;
    });
    if (!written) return this.#failed(400, stateCookie);
    return {
      kind: "redirect",
      location: to,
      headers: this.#callbackHeaders(),
      cookies: [
        this.#cookie(stateCookie, "", 0),
        this.#cookie(this.#loginCookie, cookie, LOGIN_MS),
      ],
    };
  }

  #verifying(purpose: "authorize" | "session") {
    return {
      keys: this.#keys,
      issuer: this.#config.issuer,
      audience: this.#config.audience,
      now: this.#now(),
      purpose,
    } as const;
  }

  /**
   * The user of a verified assertion: its `jti` used up, its account's user found or made with a
   * tenant (counted against the source when made).
   */
  async #claim(a: Assertion, remote: string): Promise<{ user: UserId } | ClaimRefusal> {
    const now = this.#now();
    const issuer = this.#config.issuer;
    const fresh = await this.#db.write(async (tx) => {
      await tx.query("DELETE FROM external_jti WHERE expires_at <= $1", [iso(now)]);
      const r = await tx.query(
        `INSERT INTO external_jti (issuer, jti, expires_at) VALUES ($1, $2, $3)
           ON CONFLICT DO NOTHING RETURNING 1`,
        [issuer, ASSERTION_JTI + a.jti, iso(a.exp * 1000)],
      );
      return r.rows.length === 1;
    });
    if (!fresh) return "replayed";

    let row = await this.#mapping(a.subject);
    if (row === undefined) {
      // Not made for an assertion its platform signed out already; the check that counts is the
      // one under the lock, where a login or a session is written.
      if (await this.#db.read((tx) => signedOut(tx, issuer, a, now))) return "signed_out";
      // Counted before the user is made, so assertions sent at once see each other's; taken back
      // when another assertion of the account made it first. A full table refuses a new source.
      // An IPv6 source's /48 is checked, and counted, before its /64. The browser's source the
      // platform signed in, when there, is counted in place of the request's: nothing else uses it.
      const from = a.source ?? remote;
      const wide = wideSourceKey(from);
      const counts: [Counts, string, number][] = [
        ...(wide === undefined
          ? []
          : [[this.#newUsersWide, wide, NEW_USERS_PER_WIDE_SOURCE] as [Counts, string, number]]),
        [this.#newUsers, sourceKey(from), NEW_USERS_PER_SOURCE],
      ];
      if (counts.some(([c, key, limit]) => c.get(key, now) >= limit)) return "limited";
      const added: [Counts, string][] = [];
      for (const [c, key] of counts) {
        if (!c.add(key, now)) {
          for (const [d, k] of added) d.takeBack(k, now);
          return "limited";
        }
        added.push([c, key]);
      }
      const takeBack = () => {
        for (const [c, key] of added) c.takeBack(key, now);
      };
      let made: boolean;
      try {
        made = await this.#db.write(async (tx) => {
          const r = await tx.query(
            `INSERT INTO external_users (issuer, subject, user_id, state) VALUES ($1, $2, $3, 'active')
               ON CONFLICT DO NOTHING RETURNING 1`,
            [issuer, a.subject, `u_${randomCrockford(26)}`],
          );
          return r.rows.length === 1;
        });
      } catch (e) {
        takeBack();
        throw e;
      }
      if (!made) takeBack();
      row = await this.#mapping(a.subject);
      if (row === undefined) throw new Error("an external user made is not there");
    }
    if (row.state !== "active") return "disabled";
    // Made if it is not there yet: the account's first assertion, or one after a stop half-way.
    try {
      await this.#makeTenant(row.user, iso(now));
    } catch (e) {
      if (creatingBusy(e)) return "busy";
      // Its tenant frozen by a whole tenant's deletion, or the account deleted meanwhile: refused as
      // a disabled account (§12 «Web login and the freeze»).
      const code = e instanceof ServerTenantError ? e.code : undefined;
      if (code === "tenant_frozen" || code === "no_account") return "disabled";
      throw e;
    }
    return { user: row.user };
  }

  async #mapping(
    subject: string,
  ): Promise<{ user: UserId; state: "active" | "disabled" } | undefined> {
    const r = await this.#db.read((tx) =>
      tx.query<{ user_id: string; state: "active" | "disabled" }>(
        "SELECT user_id, state FROM external_users WHERE issuer = $1 AND subject = $2",
        [this.#config.issuer, subject],
      ),
    );
    const x = r.rows[0];
    return x === undefined ? undefined : { user: x.user_id as UserId, state: x.state };
  }

  #callbackHeaders(): readonly (readonly [string, string])[] {
    // PAGE_HEADERS already sends a referrer only to this service, and keeps the answer out of every
    // cache.
    return PAGE_HEADERS;
  }

  /** A refusal; it clears the state's cookie when there is a state to name it by. */
  #failed(
    status: number,
    stateCookie?: string,
    more: readonly (readonly [string, string])[] = [],
  ): IdentityResponse {
    return {
      kind: "page",
      status,
      html: "",
      headers: [...this.#callbackHeaders(), ...more],
      ...(stateCookie === undefined ? {} : { cookies: [this.#cookie(stateCookie, "", 0)] }),
    };
  }

  /** The cookie a state's secret is kept in: named for that state, one per login begun. */
  #stateCookie(state: string): string {
    return `${this.#stateCookiePrefix}_${hashOf(state).slice(0, STATE_COOKIE_TAG)}`;
  }

  #cookie(name: string, value: string, ms: number): SetCookie {
    return { name, value, maxAgeSeconds: Math.floor(ms / 1000), path: "/", secure: this.#secure };
  }
}

/** The users the external login knows, by issuer and account. */
export async function listExternalUsers(logins: ExternalLogins): Promise<
  {
    readonly user: UserId;
    readonly issuer: string;
    readonly subject: string;
    readonly state: "active" | "disabled";
  }[]
> {
  const r = await logins.db.read((tx) =>
    tx.query<{ user_id: string; issuer: string; subject: string; state: "active" | "disabled" }>(
      "SELECT user_id, issuer, subject, state FROM external_users ORDER BY issuer, subject",
    ),
  );
  return r.rows.map((x) => ({
    user: x.user_id as UserId,
    issuer: x.issuer,
    subject: x.subject,
    state: x.state,
  }));
}

/**
 * Disables an account of the platform and ends every sign-in of it, in one transaction: its web
 * logins, the web viewer's sessions and its user sessions. While it stays disabled its assertions
 * make nothing and every credential of its tenant is refused at authentication; enabled again, its
 * connections are as they were, and the person signs in again.
 */
export async function disableExternalUser(
  logins: ExternalLogins,
  o: { readonly issuer: string; readonly subject: string; readonly now?: string },
): Promise<EndedSessions> {
  return setState(logins, o, "disabled");
}

/**
 * Enables a disabled account again; on an active one, nothing. What is left of its sign-ins ends
 * here too: a version before 0.7.3 disabled it without ending them.
 */
export async function enableExternalUser(
  logins: ExternalLogins,
  o: { readonly issuer: string; readonly subject: string; readonly now?: string },
): Promise<EndedSessions> {
  return setState(logins, o, "active");
}

async function setState(
  logins: ExternalLogins,
  o: { readonly issuer: string; readonly subject: string; readonly now?: string },
  state: "active" | "disabled",
): Promise<EndedSessions> {
  const now = o.now ?? new Date().toISOString();
  if (!isInstant(now)) throw new Error("the time is an instant as toISOString writes it");
  return logins.db.write(async (tx) => {
    // The account's row first, as a sign-in and a sign-out take it: one issued before this is ended
    // below, one after it finds the account disabled.
    const r = await tx.query<{ user_id: string; state: string }>(
      "SELECT user_id, state FROM external_users WHERE issuer = $1 AND subject = $2 FOR UPDATE",
      [o.issuer, o.subject],
    );
    const row = r.rows[0];
    if (row === undefined) throw new ExternalLoginError("unknown_user", "no such account");
    const user = row.user_id as UserId;
    // Its tenant frozen by a whole tenant's deletion: not enabled, only a withdrawal ends it.
    if (state === "active" && (await ownerFrozen(tx, user))) {
      throw new ExternalLoginError("tenant_deleting", "the account's tenant is being deleted");
    }
    if (state === "active" && row.state === "active") return { webSessions: 0, userSessions: 0 };
    await tx.query("UPDATE external_users SET state = $2 WHERE user_id = $1", [user, state]);
    await tx.query("DELETE FROM external_logins WHERE user_id = $1", [user]);
    return endEverySession(tx, user, now);
  });
}
