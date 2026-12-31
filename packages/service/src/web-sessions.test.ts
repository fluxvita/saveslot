// The web viewer's sessions in server mode (./web-sessions.ts; 13-web-viewer/02-sessions.md §2,
// §4; 02-architecture §12 «Signing out», «Lock order»), with the local accounts: a one-time code
// issued and redeemed once with its verifier; each refusal; a second redemption voiding the first's
// session; the voidings of a sign-out (by login, by platform session, all) and of a password
// change, whether the viewer is on or not; the group read in the transaction that voids; a sign-out
// and a redemption at once; revoke-all and the sweep. Fictional data.

import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomCrockford, type TenantStore } from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_BACKEND, testBackend } from "../../test-backend/src/index.fixture.ts";
import { secondConnection } from "../../test-backend/src/second-connection.fixture.ts";
import type { UserId } from "./control-plane.ts";
import { CursorKeys } from "./cursor.ts";
import type { IdentityProvider } from "./identity.ts";
import {
  disableLocalUser,
  enableLocalUser,
  initLocalAccounts,
  type LocalAccounts,
  setLocalPassword,
} from "./local-accounts.ts";
import { LOGIN_FORM_PURPOSE, LocalIdentity } from "./local-identity.ts";
import { hashPassword, useScryptForTests } from "./local-passwords.ts";
import { initOAuthTables, voidLoginGrants } from "./oauth-store.ts";
import { ControlPendingOperations } from "./pending-operations.ts";
import { initControlPlane } from "./server-control-plane.ts";
import { tokenHash } from "./tokens.ts";
import {
  initWebTables,
  openWebSessions,
  revokeAllWebSessions,
  sweepWebSessions,
  WEB_CODE_SECONDS,
  WEB_SESSION_EMAIL_SECONDS,
  WEB_SESSION_IDLE_SECONDS,
  WEB_SESSION_KEPT_SECONDS,
  WEB_SESSION_MAX_SECONDS,
  WebCodeError,
  type WebSessions,
} from "./web-sessions.ts";

const T = 120_000;
const NOW = "2026-12-14T10:00:00.000Z";
const root = mkdtempSync(join(tmpdir(), "saveslot-web-sessions-"));
afterAll(() => rmSync(root, { recursive: true, force: true }), T);

let db: TenantStore;
let accounts: LocalAccounts;
let web: WebSessions;
let identity: LocalIdentity;
const at = (seconds: number) => new Date(Date.parse(NOW) + seconds * 1000).toISOString();

const keyFile = join(root, "handle-keys.json");
beforeAll(async () => {
  await CursorKeys.createFile(keyFile);
  useScryptForTests({ N: 2 ** 10, r: 8, p: 1 });
  db = await testBackend().open({ kind: "pglite", dir: join(root, "control") }, { create: true });
  await initControlPlane(db);
  accounts = await initLocalAccounts(db);
  await initOAuthTables(db);
  await initWebTables(db);
  web = await openWebSessions(db);
  identity = new LocalIdentity({
    accounts,
    loginMs: 60 * 60_000,
    origin: "https://saveslot.example",
    formKeys: (await CursorKeys.fromFile(keyFile)).derive(LOGIN_FORM_PURPOSE),
    now: () => Date.parse(NOW),
  });
}, T);
afterAll(async () => {
  await db?.close();
}, T);

let names = 0;
const PASSWORD = "correct horse battery";
/** An account and one web login of it (an hour long), made directly in their tables. */
async function signedIn(): Promise<{ user: UserId; name: string; login: string }> {
  const name = `robin${++names}`;
  const user = `u_${randomCrockford(26)}` as UserId;
  const login = `wl_${randomCrockford(16)}`;
  const hash = await hashPassword(PASSWORD);
  await db.write(async (tx) => {
    await tx.query(
      "INSERT INTO accounts (id, name, password_hash, state) VALUES ($1, $2, $3, 'active')",
      [user, name, hash],
    );
    await tx.query(
      "INSERT INTO web_logins (id, cookie_hash, user_id, expires_at) VALUES ($1, $2, $3, $4)",
      [login, `h-${login}`, user, at(3600)],
    );
  });
  return { user, name, login };
}

/** A `code_verifier` and its S256 challenge (RFC 7636). */
const pkce = () => {
  const verifier = `v${randomCrockford(26)}${randomCrockford(26)}`;
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
};

const counted = async (table: "web_sessions" | "web_codes", user: string) =>
  Number(
    (
      await db.read((tx) =>
        tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE user_id = $1`, [
          user,
        ]),
      )
    ).rows[0]?.n,
  );
const refusal = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof WebCodeError) return [e.code, e.reason];
    throw e;
  }
  return undefined;
};

describe("a one-time code and its redemption", () => {
  it(
    "redeemed with its verifier: a web session of 30 days, the token shown once and kept as its hash",
    async () => {
      const s = await signedIn();
      const { verifier, challenge } = pkce();
      const code = await web.issueCode(identity, {
        user: s.user,
        login: s.login,
        challenge,
        now: NOW,
      });
      expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/);
      const r = await web.redeem(identity, { code, verifier, now: at(5) });
      expect(r.session).toEqual({
        user: s.user,
        login: s.login,
        sid: undefined,
        name: s.name,
        establishedAt: at(5),
        expiresAt: at(5 + WEB_SESSION_IDLE_SECONDS),
      });
      expect(await web.sessionOf(r.token, at(10))).toEqual(r.session);
      expect(await web.sessionOf(r.token, at(5 + WEB_SESSION_IDLE_SECONDS))).toBeUndefined();
      const kept = await db.read((tx) =>
        tx.query<{ token_hash: string }>("SELECT token_hash FROM web_sessions WHERE user_id = $1", [
          s.user,
        ]),
      );
      expect(kept.rows.map((x) => x.token_hash)).toEqual([
        createHash("sha256").update(r.token).digest("hex"),
      ]);
    },
    T,
  );

  it(
    "unknown, expired, of another verifier, its login ended, its account disabled: code_invalid with why",
    async () => {
      expect(
        await refusal(
          web.redeem(identity, { code: "x".repeat(43), verifier: pkce().verifier, now: NOW }),
        ),
      ).toEqual(["code_invalid", "unknown"]);
      const s = await signedIn();
      const issue = async () => {
        const p = pkce();
        return {
          ...p,
          code: await web.issueCode(identity, {
            user: s.user,
            login: s.login,
            challenge: p.challenge,
            now: NOW,
          }),
        };
      };
      const late = await issue();
      expect(
        await refusal(
          web.redeem(identity, {
            code: late.code,
            verifier: late.verifier,
            now: at(WEB_CODE_SECONDS),
          }),
        ),
      ).toEqual(["code_invalid", "expired"]);
      const other = await issue();
      expect(
        await refusal(
          web.redeem(identity, { code: other.code, verifier: pkce().verifier, now: NOW }),
        ),
      ).toEqual(["code_invalid", "verifier_mismatch"]);
      // Used by the failed redemption: never redeemed after it.
      expect(
        await refusal(
          web.redeem(identity, { code: other.code, verifier: other.verifier, now: NOW }),
        ),
      ).toEqual(["code_used", undefined]);
      const ended = await issue();
      await db.write((tx) => tx.query("DELETE FROM web_logins WHERE id = $1", [s.login]));
      expect(
        await refusal(
          web.redeem(identity, { code: ended.code, verifier: ended.verifier, now: NOW }),
        ),
      ).toEqual(["code_invalid", "login_ended"]);
      const d = await signedIn();
      const p = pkce();
      const code = await web.issueCode(identity, {
        user: d.user,
        login: d.login,
        challenge: p.challenge,
        now: NOW,
      });
      await db.write((tx) =>
        tx.query("UPDATE accounts SET state = 'disabled' WHERE id = $1", [d.user]),
      );
      expect(await refusal(web.redeem(identity, { code, verifier: p.verifier, now: NOW }))).toEqual(
        ["code_invalid", "login_ended"],
      );
      expect(await counted("web_sessions", d.user)).toBe(0);
    },
    T,
  );

  it(
    "redeemed a second time: refused, and the session the first redemption gave is voided",
    async () => {
      const s = await signedIn();
      const p = pkce();
      const code = await web.issueCode(identity, {
        user: s.user,
        login: s.login,
        challenge: p.challenge,
        now: NOW,
      });
      const first = await web.redeem(identity, { code, verifier: p.verifier, now: NOW });
      expect(await refusal(web.redeem(identity, { code, verifier: p.verifier, now: NOW }))).toEqual(
        ["code_used", undefined],
      );
      expect(await web.sessionOf(first.token, NOW)).toBeUndefined();
    },
    T,
  );

  it(
    "redeemed a second time once its login is gone: still code_used, and the first session voided",
    async () => {
      const s = await signedIn();
      const p = pkce();
      const code = await web.issueCode(identity, {
        user: s.user,
        login: s.login,
        challenge: p.challenge,
        now: NOW,
      });
      const first = await web.redeem(identity, { code, verifier: p.verifier, now: NOW });
      // The login ended (an external login lasts 10 minutes), its session goes on.
      await db.write((tx) => tx.query("DELETE FROM web_logins WHERE id = $1", [s.login]));
      expect(await refusal(web.redeem(identity, { code, verifier: p.verifier, now: NOW }))).toEqual(
        ["code_used", undefined],
      );
      expect(await web.sessionOf(first.token, NOW)).toBeUndefined();
    },
    T,
  );

  it(
    "issued at 10:00:00.000, it redeems at 10:00:59.999 and has expired at 10:01:00.000",
    async () => {
      const s = await signedIn();
      const issue = async () => {
        const p = pkce();
        const code = await web.issueCode(identity, {
          user: s.user,
          login: s.login,
          challenge: p.challenge,
          now: "2026-12-14T10:00:00.000Z",
        });
        return { code, verifier: p.verifier };
      };
      const a = await issue();
      expect(await web.redeem(identity, { ...a, now: "2026-12-14T10:00:59.999Z" })).toMatchObject({
        session: { user: s.user },
      });
      const b = await issue();
      expect(
        await refusal(web.redeem(identity, { ...b, now: "2026-12-14T10:01:00.000Z" })),
      ).toEqual(["code_invalid", "expired"]);
      // Not marked used: tried again, still expired, not code_used.
      expect(
        await refusal(web.redeem(identity, { ...b, now: "2026-12-14T10:01:00.000Z" })),
      ).toEqual(["code_invalid", "expired"]);
    },
    T,
  );

  it(
    "only hashes are stored: neither the code nor the token is in any column",
    async () => {
      const s = await signedIn();
      const p = pkce();
      const code = await web.issueCode(identity, {
        user: s.user,
        login: s.login,
        challenge: p.challenge,
        now: NOW,
      });
      const r = await web.redeem(identity, { code, verifier: p.verifier, now: NOW });
      const rows = await db.read(async (tx) => ({
        codes: (await tx.query("SELECT * FROM web_codes WHERE user_id = $1", [s.user])).rows,
        sessions: (await tx.query("SELECT * FROM web_sessions WHERE user_id = $1", [s.user])).rows,
      }));
      expect(rows.codes).toMatchObject([{ code_hash: tokenHash(code) }]);
      expect(rows.sessions).toMatchObject([
        { token_hash: tokenHash(r.token), code_hash: tokenHash(code) },
      ]);
      const all = JSON.stringify(rows);
      expect(all).not.toContain(code);
      expect(all).not.toContain(r.token);
      expect(all).not.toContain(p.verifier);
    },
    T,
  );

  it(
    "the code and the session take the login's platform session ID from its row, as the provider gives it",
    async () => {
      const s = await signedIn();
      // As an external login's provider gives it (the "inLogin" cases of ./external-identity.test.ts).
      const external: Pick<IdentityProvider, "inLogin"> = {
        inLogin: (u, l, n, fn) =>
          identity.inLogin(u, l, n, (tx, login) =>
            fn(tx, { ...login, sid: "sid-from-row", email: "lin@example.com", hasAuthTime: true }),
          ),
      };
      const p = pkce();
      const code = await web.issueCode(external, {
        user: s.user,
        login: s.login,
        challenge: p.challenge,
        now: NOW,
      });
      const sids = async (table: string) =>
        (
          await db.read((tx) =>
            tx.query<{ login_sid: string | null }>(
              `SELECT login_sid FROM ${table} WHERE user_id = $1`,
              [s.user],
            ),
          )
        ).rows.map((x) => x.login_sid);
      expect(await sids("web_codes")).toEqual(["sid-from-row"]);
      const r = await web.redeem(external, { code, verifier: p.verifier, now: NOW });
      expect(r.session.sid).toBe("sid-from-row");
      expect(await sids("web_sessions")).toEqual(["sid-from-row"]);
      // The address and whether the login said when it was signed in come with it.
      expect(r.session.email).toBe("lin@example.com");
      expect((await web.sessionOf(r.token, NOW))?.email).toBe("lin@example.com");
      const marks = async () =>
        (
          await db.read((tx) =>
            tx.query("SELECT email, has_auth_time FROM web_sessions WHERE token_hash = $1", [
              tokenHash(r.token),
            ]),
          )
        ).rows;
      expect(await marks()).toEqual([{ email: "lin@example.com", has_auth_time: true }]);
      // Said only of an external login known to say nothing of it.
      const noAuthTime = async () => (await web.sessionOf(r.token, NOW))?.noAuthTime;
      expect([r.session.noAuthTime, await noAuthTime()]).toEqual([undefined, undefined]);
      for (const [sid, has, said] of [
        ["sid-from-row", false, true],
        ["sid-from-row", null, undefined], // Made before it was recorded.
        [null, false, undefined], // A local account's, which confirms by its password.
      ] as const) {
        await db.write((tx) =>
          tx.query(
            "UPDATE web_sessions SET login_sid = $2, has_auth_time = $3 WHERE token_hash = $1",
            [tokenHash(r.token), sid, has],
          ),
        );
        expect(await noAuthTime(), `${sid} ${has}`).toBe(said);
      }
      // A login that has ended gets no code.
      await db.write((tx) => tx.query("DELETE FROM web_logins WHERE id = $1", [s.login]));
      await expect(
        web.issueCode(identity, { user: s.user, login: s.login, challenge: p.challenge, now: NOW }),
      ).rejects.toMatchObject({ code: "login_ended" });
    },
    T,
  );
});

const DAY = 24 * 60 * 60;
/** A new sign-in's session, redeemed at `now`. */
async function sessionAt(now = NOW, replaces?: string) {
  const s = await signedIn();
  await db.write((tx) =>
    tx.query("UPDATE web_logins SET expires_at = '2099-01-01T00:00:00.000Z' WHERE id = $1", [
      s.login,
    ]),
  );
  const { verifier, challenge } = pkce();
  const code = await web.issueCode(identity, { user: s.user, login: s.login, challenge, now });
  const r = await web.redeem(identity, {
    code,
    verifier,
    now,
    ...(replaces !== undefined ? { replaces } : {}),
  });
  return { ...s, token: r.token };
}
const rowOf = async (token: string) =>
  (
    await db.read((tx) =>
      tx.query<{ expires_at: string; name: string; email: string | null }>(
        "SELECT expires_at, name, email FROM web_sessions WHERE token_hash = $1",
        [tokenHash(token)],
      ),
    )
  ).rows[0];
/** Used at `seconds`, as a request of its page does: authenticated, then renewed. */
const use = async (token: string, seconds: number) => {
  const s = await web.sessionOf(token, at(seconds));
  if (s === undefined) return undefined;
  await web.renew(token, s, at(seconds));
  return (await rowOf(token))?.expires_at;
};

describe("renewed while it is used", () => {
  it(
    "its end 30 days after the use, moved once a day at most; without use, over after 30 days",
    async () => {
      const { token } = await sessionAt();
      expect(await use(token, DAY - 1)).toBe(at(30 * DAY));
      expect(await use(token, DAY)).toBe(at(31 * DAY));
      expect(await use(token, 2 * DAY - 1)).toBe(at(31 * DAY));
      expect(await use(token, 30 * DAY)).toBe(at(60 * DAY));
      expect(await web.sessionState(token, at(60 * DAY - 1))).toMatchObject({
        name: `robin${names}`,
      });
      expect(await web.sessionState(token, at(60 * DAY))).toBe("expired");
      expect(await use(token, 60 * DAY)).toBeUndefined();
    },
    T,
  );

  it(
    "used every day, it never lasts past 180 days from its redemption, and at least 179",
    async () => {
      const { token } = await sessionAt();
      let day = 0;
      while ((await use(token, day * DAY + 7)) !== undefined) day++;
      const end = (await rowOf(token))?.expires_at as string;
      expect(end <= at(WEB_SESSION_MAX_SECONDS)).toBe(true);
      expect(end > at(WEB_SESSION_MAX_SECONDS - DAY)).toBe(true);
      expect(day).toBeGreaterThanOrEqual(179);
    },
    T,
  );

  it(
    "two uses that read the row before either moved it: moved once, never back; one expired or voided meanwhile stays so",
    async () => {
      const { token, user } = await sessionAt();
      const read = (await web.sessionOf(token, at(2 * DAY))) as NonNullable<
        Awaited<ReturnType<WebSessions["sessionOf"]>>
      >;
      await Promise.all([
        web.renew(token, read, at(2 * DAY + 5)),
        web.renew(token, read, at(2 * DAY)),
      ]);
      const end = (await rowOf(token))?.expires_at as string;
      expect([at(32 * DAY), at(32 * DAY + 5)]).toContain(end);
      await web.renew(token, read, at(DAY));
      expect((await rowOf(token))?.expires_at).toBe(end);
      await web.renew(token, read, at(40 * DAY));
      expect((await rowOf(token))?.expires_at).toBe(end);
      await db.write((tx) => voidLoginGrants(tx, user, { all: true }, NOW));
      await web.renew(token, read, at(3 * DAY));
      expect(await rowOf(token)).toBeUndefined();
    },
    T,
  );

  it.each([
    [
      "a sign-out by its login",
      (s: { user: UserId; login: string }) =>
        db.write((tx) => voidLoginGrants(tx, s.user, { login: s.login }, at(100 * DAY))),
    ],
    [
      "the platform's sign-out of its session",
      (s: { user: UserId }) =>
        db.write((tx) => voidLoginGrants(tx, s.user, { sid: "sid-9" }, at(100 * DAY))),
    ],
    [
      "the platform's sign-out of every one",
      (s: { user: UserId }) =>
        db.write((tx) => voidLoginGrants(tx, s.user, { all: true }, at(100 * DAY))),
    ],
    [
      "a password change",
      (s: { name: string }) =>
        setLocalPassword(accounts, {
          name: s.name,
          password: "another good passphrase",
          now: at(100 * DAY),
        }),
    ],
    ["revoke-all", () => revokeAllWebSessions(db)],
  ] as const)(
    "%s voids one renewed for 100 days, its login long gone, and one that expired",
    async (_, end) => {
      const s = await sessionAt();
      const gone = await sessionAt();
      await db.write(async (tx) => {
        await tx.query("UPDATE web_sessions SET login_sid = 'sid-9' WHERE user_id = $1", [s.user]);
        // Of the same login, expired: its row is still there.
        await tx.query(
          "UPDATE web_sessions SET user_id = $1, login = $2, login_sid = 'sid-9' WHERE user_id = $3",
          [s.user, s.login, gone.user],
        );
        await tx.query("DELETE FROM web_logins WHERE id = $1", [s.login]);
      });
      for (let day = 20; day <= 100; day += 20) await use(s.token, day * DAY);
      expect(await web.sessionState(s.token, at(100 * DAY))).toMatchObject({ user: s.user });
      expect(await web.sessionState(gone.token, at(100 * DAY))).toBe("expired");
      await end(s);
      expect(await web.sessionState(s.token, at(100 * DAY))).toBeUndefined();
      expect(await web.sessionState(gone.token, at(100 * DAY))).toBeUndefined();
    },
    T,
  );

  it(
    "its address counts for 12 hours from the redemption, however it is renewed; then an external login's is said to be over, had it one or not",
    async () => {
      const { token } = await sessionAt();
      const set = (sid: string | null, email: string | null) =>
        db.write((tx) =>
          tx.query("UPDATE web_sessions SET login_sid = $2, email = $3 WHERE token_hash = $1", [
            tokenHash(token),
            sid,
            email,
          ]),
        );
      const address = async (seconds: number) => {
        const s = await web.sessionOf(token, at(seconds));
        return [s?.email, s?.emailExpired];
      };
      await set("sid-1", "lin@example.com");
      await use(token, 2 * DAY);
      expect(await address(WEB_SESSION_EMAIL_SECONDS - 1)).toEqual(["lin@example.com", undefined]);
      expect(await address(WEB_SESSION_EMAIL_SECONDS)).toEqual([undefined, true]);
      expect(await address(20 * DAY)).toEqual([undefined, true]);
      await set("sid-1", null);
      expect(await address(1)).toEqual([undefined, undefined]);
      expect(await address(WEB_SESSION_EMAIL_SECONDS)).toEqual([undefined, true]);
      // A local account's login gives none, and signing in again would not either.
      await set(null, null);
      expect(await address(WEB_SESSION_EMAIL_SECONDS)).toEqual([undefined, undefined]);
    },
    T,
  );

  it(
    "expired: told so for 30 days more, without the name and the address, then deleted",
    async () => {
      const { token } = await sessionAt();
      const live = await sessionAt(at(29 * DAY));
      await db.write((tx) => tx.query("UPDATE web_sessions SET email = 'lin@example.com'"));
      const end = WEB_SESSION_IDLE_SECONDS;
      expect((await sweepWebSessions(db, at(end - 1))).sessions).toBe(0);
      expect(await rowOf(token)).toMatchObject({ email: "lin@example.com" });
      expect((await sweepWebSessions(db, at(end))).sessions).toBe(0);
      expect(await rowOf(token)).toMatchObject({ name: "", email: null });
      expect(await rowOf(live.token)).toMatchObject({ name: live.name, email: "lin@example.com" });
      expect(await web.sessionState(token, at(end + WEB_SESSION_KEPT_SECONDS - 1))).toBe("expired");
      await sweepWebSessions(db, at(end + WEB_SESSION_KEPT_SECONDS));
      expect(await web.sessionState(token, at(end + WEB_SESSION_KEPT_SECONDS))).toBeUndefined();
      expect(await rowOf(live.token)).toBeDefined();
    },
    T,
  );

  it(
    "replaced by a new sign-in: what it asked for goes on waiting if it had expired, and is voided if not",
    async () => {
      const ops = new ControlPendingOperations(db);
      const tenant = `tn_${"6".repeat(26)}` as const;
      await db.write((tx) =>
        tx.query(
          "INSERT INTO tenants (id, owner, cell, database, state) VALUES ($1, 'u_1', 'c', 'd', 'active')",
          [tenant],
        ),
      );
      for (const [later, want] of [
        [WEB_SESSION_IDLE_SECONDS, "waiting"],
        [DAY, "voided"],
      ] as const) {
        const old = await sessionAt();
        const p = await ops.begin({
          user: old.user,
          tenant,
          asker: { from: "viewer", session: tokenHash(old.token) },
          kind: "connections.issue",
          params: { v: 1, name: "phone", scopes: ["saveslot.read"] },
        });
        await sessionAt(at(later), old.token);
        expect(await rowOf(old.token)).toBeUndefined();
        expect((await ops.get(old.user, p.id))?.status).toBe(want);
      }
    },
    T,
  );
});

describe("an account disabled", () => {
  it.each([
    ["disabled", false],
    ["disabled by a version before, and enabled by this one", true],
  ] as const)(
    "%s: its web sessions, codes, what they asked for and its user sessions are gone once it is enabled, its connections and other accounts as they were",
    async (_, before) => {
      const s = await sessionAt();
      const old = await sessionAt();
      const other = await sessionAt();
      const tenant = `tn_${randomCrockford(26)}` as const;
      const grant = (id: string, kind: string) =>
        [
          `INSERT INTO oauth_grants (id, kind, principal, tenant, client_id, resource, created_at, login)
             VALUES ($1, $2, $3, $4, 'saveslot-cli', 'r', $5, $6)`,
          [id, kind, s.user, tenant, NOW, s.login],
        ] as const;
      const credential = (hash: string, kind: string, of: string | null) =>
        [
          `INSERT INTO credentials (hash, kind, principal, tenant, expires_at, grant_id)
             VALUES ($1, $2, $3, $4, $5, $6)`,
          [hash, kind, s.user, tenant, at(DAY), of],
        ] as const;
      const id = randomCrockford(10);
      await db.write(async (tx) => {
        await tx.query(
          "INSERT INTO tenants (id, owner, cell, database, state) VALUES ($1, $2, 'c', $1, 'active')",
          [tenant, s.user],
        );
        // One of the account's own that had expired: ended too, and not counted.
        await tx.query("UPDATE web_sessions SET user_id = $1, expires_at = $2 WHERE user_id = $3", [
          s.user,
          at(1),
          old.user,
        ]);
        // Two access tokens and a refresh token of one session, one with a refresh token only, a
        // session no grant records, and a connection.
        for (const q of [
          grant(`one${id}`, "session"),
          grant(`two${id}`, "session"),
          grant(`con${id}`, "connection"),
          credential(`a${id}`, "session", `one${id}`),
          credential(`b${id}`, "session", `one${id}`),
          credential(`c${id}`, "session", null),
          credential(`d${id}`, "connection", `con${id}`),
        ])
          await tx.query(q[0], q[1] as never);
        for (const g of ["one", "two", "con"])
          await tx.query(
            "INSERT INTO oauth_refresh_tokens (hash, grant_id, issued_at, expires_at) VALUES ($1, $2, $3, $4)",
            [`r${g}${id}`, `${g}${id}`, NOW, at(DAY)],
          );
      });
      const { challenge } = pkce();
      await web.issueCode(identity, { user: s.user, login: s.login, challenge, now: at(5) });
      const ops = new ControlPendingOperations(db);
      const asked = await ops.begin({
        user: s.user,
        tenant,
        asker: { from: "viewer", session: tokenHash(s.token) },
        kind: "connections.issue",
        params: { v: 1, name: "phone", scopes: ["saveslot.read"] },
      });
      const account = { name: s.name, now: at(10) };
      const ended = before
        ? await db
            .write((tx) =>
              tx.query("UPDATE accounts SET state = 'disabled' WHERE id = $1", [s.user]),
            )
            .then(() => enableLocalUser(accounts, account))
        : await disableLocalUser(accounts, account);
      expect(ended).toEqual({ webSessions: 1, userSessions: 3 });
      await enableLocalUser(accounts, account);
      expect(await web.sessionState(s.token, at(20))).toBeUndefined();
      expect(await counted("web_sessions", s.user)).toBe(0);
      expect(await counted("web_codes", s.user)).toBe(0);
      expect((await ops.get(s.user, asked.id))?.status).toBe("voided");
      const left = async (table: string, column: string) =>
        (
          await db.read((tx) =>
            tx.query<{ x: string }>(
              `SELECT ${column} AS x FROM ${table} WHERE ${column} LIKE '%' || $1 ORDER BY 1`,
              [id],
            ),
          )
        ).rows.map((r) => r.x);
      expect(await left("credentials", "hash")).toEqual([`d${id}`]);
      expect(await left("oauth_refresh_tokens", "hash")).toEqual([`rcon${id}`]);
      // The browser signed in at the service gets no new session without signing in.
      await expect(
        web.issueCode(identity, { user: s.user, login: s.login, challenge, now: at(20) }),
      ).rejects.toMatchObject({ code: "login_ended" });
      expect(await web.sessionState(other.token, at(20))).toMatchObject({ user: other.user });
    },
    T,
  );
});

describe("voided with the login it came from", () => {
  /** A session and an unredeemed code of the login. */
  async function both(s: { user: UserId; login: string }) {
    const a = pkce();
    const code = await web.issueCode(identity, {
      user: s.user,
      login: s.login,
      challenge: a.challenge,
      now: NOW,
    });
    const session = await web.redeem(identity, { code, verifier: a.verifier, now: NOW });
    const b = pkce();
    await web.issueCode(identity, {
      user: s.user,
      login: s.login,
      challenge: b.challenge,
      now: NOW,
    });
    return session.token;
  }

  it(
    "a sign-out by login, by platform session, or of all: its codes and sessions deleted, the others kept",
    async () => {
      const s = await signedIn();
      const otherLogin = `wl_${randomCrockford(16)}`;
      await db.write((tx) =>
        tx.query(
          "INSERT INTO web_logins (id, cookie_hash, user_id, expires_at) VALUES ($1, $2, $3, $4)",
          [otherLogin, `h-${otherLogin}`, s.user, at(3600)],
        ),
      );
      const mine = await both(s);
      const other = await both({ user: s.user, login: otherLogin });
      const r = await db.write((tx) => voidLoginGrants(tx, s.user, { login: s.login }, NOW));
      expect(r.webSessions).toBe(1);
      expect(await web.sessionOf(mine, NOW)).toBeUndefined();
      expect(await web.sessionOf(other, NOW)).toBeDefined();
      // The other login's two codes (one redeemed, one not) are kept.
      expect(await counted("web_codes", s.user)).toBe(2);
      // A platform's sign-out by its session ID reaches the session, the login gone or not. A local
      // login has none: the session recorded as an external login's would be, its `sid` the
      // login's (the "inLogin" cases of ./external-identity.test.ts show where it comes from).
      await db.write(async (tx) => {
        await tx.query("UPDATE web_sessions SET login_sid = 'sid-2' WHERE login = $1", [
          otherLogin,
        ]);
        await tx.query("UPDATE web_codes SET login_sid = 'sid-2' WHERE login = $1", [otherLogin]);
      });
      await db.write((tx) => tx.query("DELETE FROM web_logins WHERE id = $1", [otherLogin]));
      const bySid = await db.write((tx) => voidLoginGrants(tx, s.user, { sid: "sid-2" }, NOW));
      expect(bySid.webSessions).toBe(1);
      expect(await counted("web_codes", s.user)).toBe(0);
      const t = await signedIn();
      await both(t);
      await both(t);
      expect(
        (await db.write((tx) => voidLoginGrants(tx, t.user, { all: true }, NOW))).webSessions,
      ).toBe(2);
      expect(await counted("web_codes", t.user)).toBe(0);
    },
    T,
  );

  it(
    "a password change deletes them all, whether the viewer is on or not: only the tables count",
    async () => {
      // Nothing here says the viewer is on: the group is there (made when it was on), which is all
      // the voiding reads.
      const s = await signedIn();
      await both(s);
      await setLocalPassword(accounts, {
        name: s.name,
        password: "another horse battery",
        now: NOW,
      });
      expect(await counted("web_sessions", s.user)).toBe(0);
      expect(await counted("web_codes", s.user)).toBe(0);
    },
    T,
  );

  it(
    "the group made after a process first looked: a voiding after it reaches what is in it",
    async () => {
      // A control database whose web group another process makes between two voidings of this one.
      const other = await testBackend().open(
        { kind: "pglite", dir: join(root, "late") },
        { create: true },
      );
      try {
        await initControlPlane(other);
        await initLocalAccounts(other);
        await initOAuthTables(other);
        const user = `u_${randomCrockford(26)}` as UserId;
        // Before the group: nothing to void, and nothing remembered of that.
        expect(
          (await other.write((tx) => voidLoginGrants(tx, user, { all: true }, NOW))).webSessions,
        ).toBe(0);
        await initWebTables(other);
        await other.write((tx) =>
          tx.query(
            `INSERT INTO web_sessions (token_hash, user_id, login, login_sid, name, code_hash, established_at, expires_at)
               VALUES ('t', $1, 'wl_x', NULL, 'robin', 'c', $2, $3)`,
            [user, NOW, at(3600)],
          ),
        );
        expect(
          (await other.write((tx) => voidLoginGrants(tx, user, { all: true }, NOW))).webSessions,
        ).toBe(1);
      } finally {
        await other.close();
      }
    },
    T,
  );

  it(
    "a sign-out and a redemption queued on one connection: never a session left after the sign-out",
    async () => {
      for (let round = 0; round < 10; round++) {
        const s = await signedIn();
        const p = pkce();
        const code = await web.issueCode(identity, {
          user: s.user,
          login: s.login,
          challenge: p.challenge,
          now: NOW,
        });
        const [redeemed] = await Promise.allSettled([
          web.redeem(identity, { code, verifier: p.verifier, now: NOW }),
          db.write(async (tx) => {
            await tx.query("SELECT 1 FROM accounts WHERE id = $1 FOR UPDATE", [s.user]);
            await tx.query("DELETE FROM web_logins WHERE id = $1", [s.login]);
            await voidLoginGrants(tx, s.user, { login: s.login }, NOW);
          }),
        ]);
        expect(await counted("web_sessions", s.user)).toBe(0);
        if (redeemed.status === "fulfilled")
          expect(await web.sessionOf(redeemed.value.token, NOW)).toBeUndefined();
      }
    },
    T,
  );
});

describe("revoke-all and the sweep", () => {
  it(
    "revoke-all empties both tables and says how many; the sweep deletes only what expired",
    async () => {
      const s = await signedIn();
      const p = pkce();
      const code = await web.issueCode(identity, {
        user: s.user,
        login: s.login,
        challenge: p.challenge,
        now: NOW,
      });
      await web.redeem(identity, { code, verifier: p.verifier, now: NOW });
      const live = pkce();
      await web.issueCode(identity, {
        user: s.user,
        login: s.login,
        challenge: live.challenge,
        now: at(30),
      });
      const swept = await sweepWebSessions(db, at(WEB_CODE_SECONDS));
      expect(swept.codes).toBeGreaterThanOrEqual(1);
      expect(await counted("web_codes", s.user)).toBe(1);
      expect(await counted("web_sessions", s.user)).toBe(1);
      const r = await revokeAllWebSessions(db);
      expect(r.sessions).toBeGreaterThanOrEqual(1);
      expect(r.codes).toBeGreaterThanOrEqual(1);
      const left = await db.read((tx) =>
        tx.query<{ n: number }>(
          "SELECT (SELECT count(*) FROM web_sessions) + (SELECT count(*) FROM web_codes) AS n",
        ),
      );
      expect(Number(left.rows[0]?.n)).toBe(0);
    },
    T,
  );

  it(
    "no web tables: revoke-all stops only what is public, the sweep does nothing, and the store is not opened",
    async () => {
      const bare = await testBackend().open(
        { kind: "pglite", dir: join(root, "bare") },
        { create: true },
      );
      try {
        await initControlPlane(bare);
        expect(await revokeAllWebSessions(bare)).toEqual({
          sessions: 0,
          codes: 0,
          pending: 0,
          public: 0,
        });
        // What is public is stopped there too: it is given without a session.
        await bare.write(async (tx) => {
          await tx.query(
            "INSERT INTO tenants (id, owner, cell, database, state) VALUES ('t_1', 'u_1', 'c', 'd', 'active')",
          );
          await tx.query(
            `INSERT INTO artifact_links
               (token_hash, link, tenant, artifact, public_share, public_restore_count, created_at)
             VALUES ('h', 'pl_1', 't_1', 'ar_1', 'sh_1', 0, $1)`,
            [NOW],
          );
        });
        expect((await revokeAllWebSessions(bare)).public).toBe(1);
        expect((await revokeAllWebSessions(bare)).public).toBe(0);
        expect(await sweepWebSessions(bare, NOW)).toEqual({ codes: 0, sessions: 0 });
        await expect(openWebSessions(bare)).rejects.toMatchObject({ code: "web_not_initialized" });
      } finally {
        await bare.close();
      }
    },
    T,
  );
});

// Two connections at once, on PostgreSQL only (PGlite has one): a redemption holding its locks
// (stopped after its work, before its commit) and a password change, or a sign-out holding the
// account's row while a redemption waits. Whichever commits first, no session is left after the
// voiding (02-architecture «Lock order»).
describe.skipIf(TEST_BACKEND !== "postgres")(
  "a redemption and a voiding on two connections",
  () => {
    /** The provider, its `inLogin` stopped after `fn` until `release`, telling when it got there. */
    function stopped() {
      let release!: () => void;
      const gate = new Promise<void>((r) => {
        release = r;
      });
      let reached!: () => void;
      const there = new Promise<void>((r) => {
        reached = r;
      });
      const provider: Pick<IdentityProvider, "inLogin"> = {
        inLogin: (u, l, n, fn) =>
          identity.inLogin(u, l, n, async (tx, login) => {
            const r = await fn(tx, login);
            reached();
            await gate;
            return r;
          }),
      };
      return { provider, release: () => release(), there };
    }
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

    it(
      "a password change waits for the redemption holding the account's row, then deletes its session",
      async () => {
        const s = await signedIn();
        const p = pkce();
        const code = await web.issueCode(identity, {
          user: s.user,
          login: s.login,
          challenge: p.challenge,
          now: NOW,
        });
        const second = await secondConnection(join(root, "control"));
        try {
          const gated = stopped();
          const redeeming = web.redeem(gated.provider, { code, verifier: p.verifier, now: NOW });
          await gated.there;
          // The password changed on the other connection, as `saveslot server user passwd` does.
          let changed = false;
          const changing = setLocalPassword(await initLocalAccounts(second), {
            name: s.name,
            password: "another good passphrase",
            now: NOW,
          }).then(() => {
            changed = true;
          });
          await sleep(300);
          expect(changed).toBe(false);
          gated.release();
          const r = await redeeming;
          await changing;
          expect(await web.sessionOf(r.token, NOW)).toBeUndefined();
          expect(await counted("web_sessions", s.user)).toBe(0);
        } finally {
          await second.close();
        }
      },
      T,
    );

    it(
      "an account disabled waits for the redemption holding its row, then deletes its session",
      async () => {
        const s = await signedIn();
        const p = pkce();
        const code = await web.issueCode(identity, {
          user: s.user,
          login: s.login,
          challenge: p.challenge,
          now: NOW,
        });
        const second = await secondConnection(join(root, "control"));
        try {
          const gated = stopped();
          const redeeming = web.redeem(gated.provider, { code, verifier: p.verifier, now: NOW });
          await gated.there;
          let done = false;
          const disabling = disableLocalUser(await initLocalAccounts(second), {
            name: s.name,
            now: NOW,
          }).then((r) => {
            done = true;
            return r;
          });
          await sleep(300);
          expect(done).toBe(false);
          gated.release();
          const r = await redeeming;
          expect(await disabling).toEqual({ webSessions: 1, userSessions: 0 });
          expect(await web.sessionState(r.token, NOW)).toBeUndefined();
        } finally {
          await second.close();
        }
      },
      T,
    );

    it(
      "revoke-all, which takes no account's lock, waits for a redemption holding its code, then deletes its session",
      async () => {
        const s = await signedIn();
        const p = pkce();
        const code = await web.issueCode(identity, {
          user: s.user,
          login: s.login,
          challenge: p.challenge,
          now: NOW,
        });
        const second = await secondConnection(join(root, "control"));
        try {
          const gated = stopped();
          const redeeming = web.redeem(gated.provider, { code, verifier: p.verifier, now: NOW });
          await gated.there;
          // The codes first: it waits on the code's row the redemption holds, so the session
          // written meanwhile is committed, and deleted, before it goes on to the sessions.
          const revoking = revokeAllWebSessions(second);
          await sleep(300);
          gated.release();
          const r = await redeeming;
          await revoking;
          expect(await web.sessionOf(r.token, NOW)).toBeUndefined();
          expect(await counted("web_sessions", s.user)).toBe(0);
        } finally {
          await second.close();
        }
      },
      T,
    );

    it(
      "two redemptions of one code at once: the second waits for the first, is refused, and voids its session",
      async () => {
        const s = await signedIn();
        const p = pkce();
        const code = await web.issueCode(identity, {
          user: s.user,
          login: s.login,
          challenge: p.challenge,
          now: NOW,
        });
        const second = await secondConnection(join(root, "control"));
        try {
          const otherIdentity = new LocalIdentity({
            accounts: await initLocalAccounts(second),
            loginMs: 60 * 60_000,
            origin: "https://saveslot.example",
            formKeys: (await CursorKeys.fromFile(keyFile)).derive(LOGIN_FORM_PURPOSE),
            now: () => Date.parse(NOW),
          });
          const otherWeb = await openWebSessions(second);
          const gated = stopped();
          // The first holds the code's row, marked used, its session written but not committed.
          const first = web.redeem(gated.provider, { code, verifier: p.verifier, now: NOW });
          await gated.there;
          const again = refusal(
            otherWeb.redeem(otherIdentity, { code, verifier: p.verifier, now: NOW }),
          );
          await sleep(300);
          gated.release();
          const got = await first;
          expect(await again).toEqual(["code_used", undefined]);
          expect(await web.sessionOf(got.token, NOW)).toBeUndefined();
          expect(await counted("web_sessions", s.user)).toBe(0);
        } finally {
          await second.close();
        }
      },
      T,
    );

    it(
      "a sign-out holding the account's row first: the redemption waits, then finds the login ended",
      async () => {
        const s = await signedIn();
        const p = pkce();
        const code = await web.issueCode(identity, {
          user: s.user,
          login: s.login,
          challenge: p.challenge,
          now: NOW,
        });
        const second = await secondConnection(join(root, "control"));
        try {
          let release!: () => void;
          const gate = new Promise<void>((r) => {
            release = r;
          });
          let held!: () => void;
          const holding = new Promise<void>((r) => {
            held = r;
          });
          const signingOut = second.write(async (tx) => {
            await tx.query("SELECT 1 FROM accounts WHERE id = $1 FOR UPDATE", [s.user]);
            held();
            await gate;
            await tx.query("DELETE FROM web_logins WHERE id = $1", [s.login]);
            await voidLoginGrants(tx, s.user, { login: s.login }, NOW);
          });
          await holding;
          const redeeming = refusal(web.redeem(identity, { code, verifier: p.verifier, now: NOW }));
          await sleep(300);
          release();
          await signingOut;
          expect(await redeeming).toEqual(["code_invalid", "login_ended"]);
          expect(await counted("web_sessions", s.user)).toBe(0);
        } finally {
          await second.close();
        }
      },
      T,
    );
  },
);
