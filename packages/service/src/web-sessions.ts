// The web viewer's sessions in server mode (docs/spec/13-web-viewer/02-sessions.md §2, §4;
// 02-architecture §5 `web_sessions`, `web_codes`, §12 «Signing out»): the "web" group of the
// control database's tables, its format `web_format` in `control_meta`, made only in a deployment
// that turns the viewer on. A one-time code is issued for a login and a `code_challenge`; redeemed
// once with its verifier, it gives a web session, which lasts as long as it is used. Both are voided
// with the login they came from, by the authorization server's sign-out (`voidWebFor`, called by
// `voidLoginGrants`), by a password change, and all at once by `server web revoke-all`. Codes and
// session tokens are random, 256 bits; the tables keep their SHA-256 only.
//
// Whether the group is there is read in the transaction that voids, never kept in a process: a
// deployment that turned the viewer on and off again still has sessions to void, and in a rolling
// start another process may have just made the group (a voiding that missed it would leave a
// session alive).

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { ReadTx, Tx } from "@fluxvita/saveslot-kernel";
import { clearAllPublic } from "./artifact-links.ts";
import type { UserId } from "./control-plane.ts";
import { formatState, refusalOf, type TableFormat } from "./control-tables.ts";
import type { DerivedKeys } from "./cursor.ts";
import type { IdentityProvider } from "./identity.ts";
import { voidAllPending, voidPendingOf } from "./pending-operations.ts";
import { type ControlDb, ControlPlaneError, isInstant } from "./server-control-plane.ts";
import { tokenHash } from "./tokens.ts";

/**
 * This version's format of the web group. 2 keeps with a session what its login gave: the verified
 * email address, and whether there was an instant of signing in (`auth_time`).
 */
export const WEB_FORMAT = 2;

/** The oldest format of the web group this version upgrades. */
export const OLDEST_WEB_FORMAT = 1;

/** The advisory lock the group's init and upgrade take: "SaveWeb1". */
const INIT_LOCK = 0x5361_7665_5765_6231n;

/** A one-time code's lifetime (02-sessions §2.1). */
export const WEB_CODE_SECONDS = 60;
const DAY = 24 * 60 * 60;
/** How long a web session lasts without use, and at most from its redemption (02-sessions §2.3). */
export const WEB_SESSION_IDLE_SECONDS = 30 * DAY;
export const WEB_SESSION_MAX_SECONDS = 180 * DAY;
/** How far its end moves at least, so that it moves once a day at most. */
export const WEB_SESSION_STEP_SECONDS = DAY;
/** How long after its end a session is still told as expired, not as unknown. */
export const WEB_SESSION_KEPT_SECONDS = 30 * DAY;
/** How long its login's verified address counts, from its redemption (12-artifacts/06-sharing §1). */
export const WEB_SESSION_EMAIL_SECONDS = 12 * 60 * 60;

/**
 * What format 2 adds, the same where the tables are made and where they upgrade. Both are empty in
 * the sessions already there: such a one opens nothing shared with an address until its person
 * signs in again, and counts as having the instant.
 */
const SESSION_FACTS =
  "ALTER TABLE web_sessions ADD COLUMN email text, ADD COLUMN has_auth_time boolean";

const DDL = `
CREATE TABLE web_codes (
  code_hash text PRIMARY KEY,
  user_id text NOT NULL,
  login text NOT NULL,
  login_sid text,
  code_challenge text NOT NULL,
  expires_at text NOT NULL,
  used boolean NOT NULL DEFAULT false
);
CREATE INDEX web_codes_user ON web_codes (user_id);
CREATE INDEX web_codes_expires ON web_codes (expires_at);
CREATE TABLE web_sessions (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL,
  login text NOT NULL,
  login_sid text,
  name text NOT NULL,
  code_hash text NOT NULL UNIQUE,
  established_at text NOT NULL,
  expires_at text NOT NULL
);
CREATE INDEX web_sessions_user ON web_sessions (user_id);
CREATE INDEX web_sessions_login ON web_sessions (login);
CREATE INDEX web_sessions_login_sid ON web_sessions (login_sid);
CREATE INDEX web_sessions_expires ON web_sessions (expires_at);
${SESSION_FACTS};
`;

/** The web tables as a group of the control database (02-architecture §8). */
export const WEB_TABLES: TableFormat = {
  tables: "web",
  key: "web_format",
  lock: INIT_LOCK.toString(),
  current: WEB_FORMAT,
  oldest: OLDEST_WEB_FORMAT,
  steps: [{ from: 1, run: SESSION_FACTS }],
  since: "0.5.0",
};

/**
 * Makes the web tables and records their format (a deployment turning the viewer on); on a database
 * that has them, checks the format and changes nothing. `o.format`: another, for tests only.
 */
export async function initWebTables(
  db: ControlDb,
  o: { readonly format?: TableFormat } = {},
): Promise<void> {
  const t = o.format ?? WEB_TABLES;
  await db.write(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [t.lock]);
    const s = await formatState(tx, t);
    if (s.state === "absent") {
      await tx.exec(DDL);
      await tx.query("INSERT INTO control_meta (key, value) VALUES ($1, $2)", [
        t.key,
        String(t.current),
      ]);
      // The version that added the group, for one that does not know it (./control-tables.ts).
      if (t.since !== undefined) {
        await tx.query("INSERT INTO control_meta (key, value) VALUES ($1, $2)", [
          `${t.tables}_since`,
          t.since,
        ]);
      }
      return;
    }
    const refused = refusalOf(t, s);
    if (refused !== undefined) throw refused;
  });
}

/** Whether the web group is there, read in `tx` (never kept: see the head of this file). */
export async function hasWebTables(tx: ReadTx): Promise<boolean> {
  return (await formatState(tx, WEB_TABLES)).state !== "absent";
}

/** Which of a user's logins ended (the authorization server's `EndedLogins`). */
export type EndedWebLogins =
  | { readonly sid: string }
  | { readonly login: string }
  | { readonly all: true };

const whichOf = (user: UserId, ended: EndedWebLogins): [string, string[]] =>
  "sid" in ended
    ? [" AND login_sid = $2", [user, ended.sid]]
    : "login" in ended
      ? [" AND login = $2", [user, ended.login]]
      : ["", [user]];

/**
 * The first half of a sign-out's voiding, in its transaction (02-architecture «Signing out»): the
 * one-time codes of the logins `ended`, deleted with the other codes, before any grant is voided.
 * Nothing when the group is not there.
 */
export async function deleteWebCodes(tx: Tx, user: UserId, ended: EndedWebLogins): Promise<void> {
  if (!(await hasWebTables(tx))) return;
  const [which, params] = whichOf(user, ended);
  await tx.query(`DELETE FROM web_codes WHERE user_id = $1${which}`, params);
}

/**
 * The second half, after the grants are voided: the web sessions of the logins `ended`; how many.
 * A web session records its login's platform session ID, so a platform's sign-out reaches it
 * after the login itself has expired and gone.
 */
export async function deleteWebSessions(
  tx: Tx,
  user: UserId,
  ended: EndedWebLogins,
): Promise<number> {
  if (!(await hasWebTables(tx))) return 0;
  const [which, params] = whichOf(user, ended);
  return endSessions(tx, `user_id = $1${which}`, params);
}

/**
 * Deletes web sessions before their time, and voids what they asked for that still waits to be
 * confirmed (13-web-viewer/08-reverification «What is recorded»); how many sessions. The sweep of
 * expired ones does not come here: what waits lasts ten minutes at most.
 */
async function endSessions(tx: Tx, where: string, params: string[]): Promise<number> {
  const r = await tx.query<{ token_hash: string }>(
    `DELETE FROM web_sessions WHERE ${where} RETURNING token_hash`,
    params,
  );
  await voidPendingOf(
    tx,
    r.rows.map((x) => x.token_hash),
  );
  return r.rows.length;
}

/** A one-time code's or a session token's random part: 32 bytes, base64url, 43 characters. */
const randomPart = (): string => randomBytes(32).toString("base64url");

const s256 = (verifier: string): string =>
  createHash("sha256").update(verifier, "utf8").digest("base64url");

/** RFC 7636: a `code_challenge` is 43 base64url characters; a verifier 43 to 128 unreserved. */
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;

/** Every instant here as `toISOString` writes it: they are compared as text. */
function checkNow(now: string): void {
  if (!isInstant(now)) throw new Error("the time is an instant as toISOString writes it");
}

const plusSeconds = (now: string, seconds: number): string =>
  new Date(Date.parse(now) + seconds * 1000).toISOString();

/** Why a code was not redeemed (02-sessions §5): `code_invalid` with its reason, or `code_used`. */
export class WebCodeError extends Error {
  override readonly name = "WebCodeError";
  readonly code: "code_invalid" | "code_used";
  readonly reason: "unknown" | "expired" | "verifier_mismatch" | "login_ended" | undefined;
  constructor(
    code: "code_invalid" | "code_used",
    reason?: "unknown" | "expired" | "verifier_mismatch" | "login_ended",
  ) {
    super(reason === undefined ? code : `${code}: ${reason}`);
    this.code = code;
    this.reason = reason;
  }
}

/** A web session as authentication finds it. */
export interface WebSessionRow {
  readonly user: UserId;
  readonly login: string;
  readonly sid: string | undefined;
  /**
   * The name to show (the account's, or the external login's display name), as the login gave it
   * at the redemption: kept with the session and deleted with it, never logged. A local account
   * renamed meanwhile shows its old name until the session ends.
   */
  readonly name: string;
  /**
   * The verified email address of its login, in the form addresses are compared in, while it counts;
   * never logged.
   */
  readonly email?: string;
  /** Its external login was too long ago to tell its address: signing in again does. */
  readonly emailExpired?: true;
  /** Its external login said nothing of when the person signed in: no login of it is ever fresh. */
  readonly noAuthTime?: true;
  readonly establishedAt: string;
  readonly expiresAt: string;
}

/**
 * Of an external login only (`sid`): a local account's says nothing of it either, and needs not.
 * `hasAuthTime` is null in a session made before it was recorded: not known, so not said.
 */
const noAuthTime = (
  sid: string | null | undefined,
  hasAuthTime: boolean | null,
): Pick<WebSessionRow, "noAuthTime"> =>
  (sid ?? null) !== null && hasAuthTime === false ? { noAuthTime: true } : {};

/**
 * What a session's row says of its address at `now`. After its time nothing is said of one that had
 * none either: it may have been verified since. A local account's login never gives any.
 */
export function emailOf(
  s: {
    readonly email: string | null;
    readonly login_sid: string | null;
    readonly established_at: string;
  },
  now: string,
): Pick<WebSessionRow, "email" | "emailExpired"> {
  if (plusSeconds(s.established_at, WEB_SESSION_EMAIL_SECONDS) > now)
    return s.email === null ? {} : { email: s.email };
  return s.login_sid === null ? {} : { emailExpired: true };
}

/** The purpose the CSRF key is derived from the handle key for (02-sessions §2.2 "web CSRF"). */
export const WEB_CSRF_PURPOSE = "web-csrf";

/**
 * The CSRF token of the web session `token` (02-sessions §2.2): not stored, an HMAC-SHA256 of the
 * session token under the key derived for "web CSRF", with the key's ID so that a token made under
 * a key rotated out of being current still checks while the key file holds it.
 */
export function csrfOf(keys: DerivedKeys, token: string, id = keys.current): string {
  const key = keys.byId.get(id);
  if (key === undefined) throw new Error("csrfOf: no such key");
  const mac = createHmac("sha256", key).update(`web-csrf.${token}`).digest();
  return `${id}.${mac.toString("base64url")}`;
}

/** Whether `given` is the CSRF token of the session `token`, under a key the file still holds. */
export function csrfMatches(keys: DerivedKeys, token: string, given: string | undefined): boolean {
  if (given === undefined) return false;
  const m = /^(k[0-9a-f]{16})\.[A-Za-z0-9_-]{43}$/.exec(given);
  if (m === null || !keys.byId.has(m[1] as string)) return false;
  const want = Buffer.from(csrfOf(keys, token, m[1]));
  const got = Buffer.from(given);
  return got.length === want.length && timingSafeEqual(got, want);
}

/** The web tables, their format checked: only `openWebSessions` makes one. */
export class WebSessions {
  readonly #db: ControlDb;

  constructor(db: ControlDb, checked: typeof CHECKED) {
    if (checked !== CHECKED) throw new Error("WebSessions: open it with openWebSessions");
    this.#db = db;
  }

  /**
   * A one-time code for `login` and the page's `code_challenge` (02-sessions §2.1 step 2): shown
   * this once, valid 60 seconds. Issued in the provider's `inLogin`, as a redemption is: the
   * account active and the login still there, its platform session ID (external login) taken from
   * the login's row, for a sign-out by that ID to delete the code (§4). The caller has checked
   * that the login has more time left than 60 seconds.
   */
  async issueCode(
    identity: Pick<IdentityProvider, "inLogin">,
    o: {
      readonly user: UserId;
      readonly login: string;
      readonly challenge: string;
      readonly now: string;
    },
  ): Promise<string> {
    if (!CHALLENGE.test(o.challenge))
      throw new Error("a code_challenge is 43 base64url characters");
    checkNow(o.now);
    const code = randomPart();
    await identity.inLogin(o.user, o.login, o.now, (tx, login) =>
      tx.query(
        `INSERT INTO web_codes (code_hash, user_id, login, login_sid, code_challenge, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          tokenHash(code),
          o.user,
          o.login,
          login.sid ?? null,
          o.challenge,
          plusSeconds(o.now, WEB_CODE_SECONDS),
        ],
      ),
    );
    return code;
  }

  /**
   * Redeems a one-time code (02-sessions §2.1 step 3; 02-architecture «Lock order»): in one
   * transaction, the provider locks the account's row and the login's, shared, and checks the login
   * is still there (`identity.inLogin`); then the code's row, which must be unused, unexpired and
   * of this verifier's digest; then the session is written. A code redeemed a second time is
   * refused, and the session of its first redemption deleted (as RFC 6749 §4.1.2). The session's
   * token is shown this once. `verifier`: absent in local mode only, which does not come here.
   */
  async redeem(
    identity: Pick<IdentityProvider, "inLogin">,
    o: {
      readonly code: string;
      readonly verifier: string;
      readonly now: string;
      /**
       * The token of the session the browser had, voided in the same transaction as the new one is
       * written (02-sessions §2.2): the browser is never left with both, or with neither.
       */
      readonly replaces?: string;
    },
  ): Promise<{ readonly token: string; readonly session: WebSessionRow }> {
    const hash = tokenHash(o.code);
    // Who and which login, to lock them in their order before the code's row.
    const found = await this.#db.read((tx) =>
      tx.query<{ user_id: string; login: string; used: boolean }>(
        "SELECT user_id, login, used FROM web_codes WHERE code_hash = $1",
        [hash],
      ),
    );
    const row = found.rows[0];
    if (row === undefined) throw new WebCodeError("code_invalid", "unknown");
    // Redeemed already: refused, and the first redemption's session deleted, whether or not the
    // login is still there (an external login's lasts 10 minutes, less than a session). Takes no
    // login's lock: it only deletes.
    if (row.used) {
      await this.#db.write((tx) => endSessions(tx, "code_hash = $1", [hash]));
      throw new WebCodeError("code_used");
    }
    const user = row.user_id as UserId;
    const outcome = await identity
      .inLogin(user, row.login, o.now, async (tx, login) => {
        const c = await tx.query<{
          code_challenge: string;
          expires_at: string;
          used: boolean;
        }>(
          `SELECT code_challenge, expires_at, used FROM web_codes
             WHERE code_hash = $1 FOR UPDATE`,
          [hash],
        );
        const code = c.rows[0];
        // Deleted meanwhile (a sign-out): as unknown.
        if (code === undefined) return { refused: new WebCodeError("code_invalid", "unknown") };
        if (code.used) {
          await endSessions(tx, "code_hash = $1", [hash]);
          return { refused: new WebCodeError("code_used") };
        }
        // Expired: refused as expired, again on every try; it is not marked used (02-sessions §5).
        if (code.expires_at <= o.now)
          return { refused: new WebCodeError("code_invalid", "expired") };
        // Used once, whatever happens next: a code is redeemed once.
        await tx.query("UPDATE web_codes SET used = true WHERE code_hash = $1", [hash]);
        if (!VERIFIER.test(o.verifier) || s256(o.verifier) !== code.code_challenge)
          return { refused: new WebCodeError("code_invalid", "verifier_mismatch") };
        const token = randomPart();
        const expiresAt = plusSeconds(o.now, WEB_SESSION_IDLE_SECONDS);
        await tx.query(
          `INSERT INTO web_sessions
             (token_hash, user_id, login, login_sid, name, code_hash, established_at, expires_at,
              email, has_auth_time)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            tokenHash(token),
            user,
            row.login,
            login.sid ?? null,
            login.name,
            hash,
            o.now,
            expiresAt,
            login.email ?? null,
            login.hasAuthTime ?? false,
          ],
        );
        if (o.replaces !== undefined) {
          // One that had expired voids nothing: what it asked for goes on waiting (08 §3.2).
          const old = tokenHash(o.replaces);
          await tx.query("DELETE FROM web_sessions WHERE token_hash = $1 AND expires_at <= $2", [
            old,
            o.now,
          ]);
          await endSessions(tx, "token_hash = $1", [old]);
        }
        return {
          token,
          session: {
            user,
            login: row.login,
            sid: login.sid,
            name: login.name,
            ...(login.email === undefined ? {} : { email: login.email }),
            ...noAuthTime(login.sid, login.hasAuthTime ?? false),
            establishedAt: o.now,
            expiresAt,
          } satisfies WebSessionRow,
        };
      })
      .catch((e: unknown) => {
        // The login ended, or the account is not active: the code gives nothing.
        if ((e as { name?: unknown } | null)?.name === "UserSessionError")
          throw new WebCodeError("code_invalid", "login_ended");
        throw e;
      });
    if ("refused" in outcome) {
      // The code's use (and a second redemption's deletion) stands: committed with the refusal.
      throw outcome.refused;
    }
    return outcome;
  }

  /**
   * The web session of `token`, unexpired; undefined otherwise. Not an authentication by itself:
   * `authenticateWebSession` (./server-auth.ts) is, checking the account, the tenant and the user
   * principal as for a user session; a disabled account's sessions are kept and refused there
   * (02-sessions §1, §2.3).
   */
  async sessionOf(token: string, now: string): Promise<WebSessionRow | undefined> {
    const s = await this.sessionState(token, now);
    return s === "expired" ? undefined : s;
  }

  /**
   * The web session of `token` as authentication tells it apart: the row, `expired` (refused as a
   * user session's expired credential is, 02-sessions §5), or undefined when there is none.
   */
  async sessionState(token: string, now: string): Promise<WebSessionRow | "expired" | undefined> {
    checkNow(now);
    const r = await this.#db.read((tx) =>
      tx.query<{
        user_id: string;
        login: string;
        login_sid: string | null;
        name: string;
        established_at: string;
        expires_at: string;
        email: string | null;
        has_auth_time: boolean | null;
      }>(
        `SELECT user_id, login, login_sid, name, established_at, expires_at, email, has_auth_time
           FROM web_sessions WHERE token_hash = $1`,
        [tokenHash(token)],
      ),
    );
    const s = r.rows[0];
    if (s === undefined) return undefined;
    if (s.expires_at <= now) return "expired";
    return {
      user: s.user_id as UserId,
      login: s.login,
      sid: s.login_sid ?? undefined,
      name: s.name,
      ...emailOf(s, now),
      ...noAuthTime(s.login_sid, s.has_auth_time),
      establishedAt: s.established_at,
      expiresAt: s.expires_at,
    };
  }

  /**
   * The session of `token`, just authenticated as `s`, was used: its end moved to 30 days from now,
   * never past 180 days from its redemption, and only where that moves it by a day or more, so once
   * a day at most. By a condition on the row, for several processes at once; a session voided or
   * expired meanwhile stays so. The cookie outlasts every end it can have, and is not set again.
   */
  async renew(token: string, s: Pick<WebSessionRow, "establishedAt" | "expiresAt">, now: string) {
    checkNow(now);
    const age = (Date.parse(now) - Date.parse(s.establishedAt)) / 1000;
    const end = plusSeconds(now, Math.min(WEB_SESSION_IDLE_SECONDS, WEB_SESSION_MAX_SECONDS - age));
    const before = plusSeconds(end, -WEB_SESSION_STEP_SECONDS);
    if (s.expiresAt > before) return;
    await this.#db.write((tx) =>
      tx.query(
        `UPDATE web_sessions SET expires_at = $2
           WHERE token_hash = $1 AND expires_at > $3 AND expires_at <= $4`,
        [tokenHash(token), end, now, before],
      ),
    );
  }

  /** The expired session of `token` signed out of: deleted, and what it asked for voided. */
  async forget(token: string, now: string): Promise<void> {
    checkNow(now);
    await this.#db.write((tx) =>
      endSessions(tx, "token_hash = $1 AND expires_at <= $2", [tokenHash(token), now]),
    );
  }

  /** What `sweepWebSessions` does: how many codes and sessions deleted. */
  sweep(now: string): Promise<{ readonly codes: number; readonly sessions: number }> {
    return sweepWebSessions(this.#db, now);
  }
}

/**
 * The periodic sweep (02-architecture §5 `web_codes`): codes past their expiry deleted, and
 * sessions 30 days past theirs; how many of each. Until then an expired session's row stays, for a
 * page to be told `expired` and not a sign-out, without the name and the address. Nothing when the
 * group is not there (read in the transaction).
 */
export async function sweepWebSessions(
  db: ControlDb,
  now: string,
): Promise<{ readonly codes: number; readonly sessions: number }> {
  checkNow(now);
  return db.write(async (tx) => {
    if (!(await hasWebTables(tx))) return { codes: 0, sessions: 0 };
    const c = await tx.query<{ n: number }>(
      "WITH gone AS (DELETE FROM web_codes WHERE expires_at <= $1 RETURNING 1) SELECT count(*)::int AS n FROM gone",
      [now],
    );
    const s = await tx.query<{ n: number }>(
      "WITH gone AS (DELETE FROM web_sessions WHERE expires_at <= $1 RETURNING 1) SELECT count(*)::int AS n FROM gone",
      [plusSeconds(now, -WEB_SESSION_KEPT_SECONDS)],
    );
    await tx.query(
      `UPDATE web_sessions SET name = '', email = NULL
         WHERE expires_at <= $1 AND (name <> '' OR email IS NOT NULL)`,
      [now],
    );
    return { codes: Number(c.rows[0]?.n ?? 0), sessions: Number(s.rows[0]?.n ?? 0) };
  });
}

/**
 * The web tables' store, their format checked; nothing is made: none there is
 * `web_not_initialized`, another format refused. `o.format`: another, for tests only.
 */
export async function openWebSessions(
  db: ControlDb,
  o: { readonly format?: TableFormat } = {},
): Promise<WebSessions> {
  const t = o.format ?? WEB_TABLES;
  await db.read(async (tx) => {
    const s = await formatState(tx, t);
    if (s.state === "absent")
      throw new ControlPlaneError("web_not_initialized", "the control database has no web tables");
    const refused = refusalOf(t, s);
    if (refused !== undefined) throw refused;
  });
  return new WebSessions(db, CHECKED);
}

/** What only `openWebSessions` holds. */
const CHECKED = Symbol("web tables checked");

/**
 * `saveslot server web revoke-all` (06-cli 4.1): every web session, one-time code and operation
 * waiting to be confirmed voided, after the control database is restored from a backup; how many of
 * each. The last also where the web group is not there.
 */
export async function revokeAllWebSessions(db: ControlDb): Promise<{
  readonly sessions: number;
  readonly codes: number;
  readonly pending: number;
  /** Artifacts that were public. */
  readonly public: number;
}> {
  return db.write(async (tx) => {
    if (!(await hasWebTables(tx)))
      return {
        sessions: 0,
        codes: 0,
        public: await clearAllPublic(tx),
        pending: await voidAllPending(tx),
      };
    // The links before all of them, as a tenant's deletion takes them (02-architecture §12).
    const stopped = await clearAllPublic(tx);
    // The codes first, as a sign-out deletes them: none is redeemed into a session after.
    const c = await tx.query<{ n: number }>(
      "WITH gone AS (DELETE FROM web_codes RETURNING 1) SELECT count(*)::int AS n FROM gone",
    );
    const s = await tx.query<{ n: number }>(
      "WITH gone AS (DELETE FROM web_sessions RETURNING 1) SELECT count(*)::int AS n FROM gone",
    );
    return {
      codes: Number(c.rows[0]?.n ?? 0),
      sessions: Number(s.rows[0]?.n ?? 0),
      // After the sessions, as a sign-out has it.
      pending: await voidAllPending(tx),
      public: stopped,
    };
  });
}
