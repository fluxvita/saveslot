// The external login on either backend (02-architecture §5, §12): its tables made once; a login
// sent to the platform and back, its state this browser's (its cookie's secret) and used once; each
// way an assertion is refused, through the return; a `jti` used once, a restart included; an
// account first seen made a user with a tenant, two of its assertions at once included; new users
// counted per source, or by the browser's source an assertion carries, which changes nothing but
// the count; an account disabled and enabled; a user session issued from a live login or an
// assertion just taken, its locks taken in the order a disable keeps; the platform's server told
// which OAuth client started a login. Fictional accounts; the platform's side signs with fixed test
// keys.

import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  randomCrockford,
  type StorageBackend,
  type TenantRef,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_BACKEND, testBackend } from "../../test-backend/src/index.fixture.ts";
import { secondConnection } from "../../test-backend/src/second-connection.fixture.ts";
import type { TenantId, UserId } from "./control-plane.ts";
import { DATABASE_NOW, upgradeTables } from "./control-tables.ts";
import {
  GOOD_HEADER,
  goodClaims,
  goodClientClaims,
  goodLogoutClaims,
  LOGOUT_HEADER,
  OTHER_KEY,
  signAssertion,
  TEST_AUDIENCE,
  TEST_ISSUER,
  TEST_KEY,
} from "./external-assertion.fixture.ts";
import {
  ASSERTION_JTI,
  accountLockKey,
  CALLBACK_PATH,
  CLIENT_PATH,
  disableExternalUser,
  EXTERNAL_TABLES,
  ExternalIdentity,
  ExternalLoginError,
  ExternalLogins,
  enableExternalUser,
  initExternalLogin,
  LOGIN_MS,
  LOGOUT_PATH,
  listExternalUsers,
  NEW_USERS_PER_SOURCE,
  NEW_USERS_PER_WIDE_SOURCE,
  openExternalLogin,
  STATE_COOKIES_KEPT,
} from "./external-identity.ts";
import { type IdentityRequest, type IdentityResponse, UserSessionError } from "./identity.ts";
import { initOAuthTables } from "./oauth-store.ts";
import {
  type ControlDb,
  initControlPlane,
  type ServerControlPlane,
} from "./server-control-plane.ts";
import { ServerTenantError } from "./server-tenant.ts";

const T = 120_000;
const START = Date.parse("2026-11-20T10:00:00.000Z");
const CELL = "cell_a";
const LOGIN_URL = "https://platform.example/login?from=saveslot";
const TO = "/oauth/authorize?client_id=c";
/** The cookie a state's secret is kept in: named for that state. */
const stateCookie = (state: string) =>
  `__Host-saveslot_identity_state_${createHash("sha256").update(state).digest("hex").slice(0, 16)}`;
const LOGIN = "__Host-saveslot_identity_login";
const root = mkdtempSync(join(tmpdir(), "saveslot-external-identity-"));
afterAll(() => rmSync(root, { recursive: true, force: true }), T);

const backend: StorageBackend = {
  open: (ref: TenantRef, opts) => {
    if (ref.kind !== "postgres") throw new Error("a server tenant's storage is a database");
    return testBackend().open({ kind: "pglite", dir: join(root, ref.cell, ref.database) }, opts);
  },
};

let db: TenantStore;
let cp: ServerControlPlane;
let logins: ExternalLogins;
let clock = START;
const config = {
  issuer: TEST_ISSUER,
  loginUrl: LOGIN_URL,
  keys: [TEST_KEY.public],
  audience: TEST_AUDIENCE,
};
/**
 * A user's tenant registered and active in the control plane, its storage not made: what the
 * cases other than the two about making tenants need, at a fraction of the time.
 */
const registerOnly = async (owner: UserId) => {
  const id = `tn_${randomCrockford(26)}` as TenantId;
  const e = await cp.registerTenant({
    id,
    owner,
    ref: { kind: "postgres", cell: CELL, database: id.toLowerCase() },
  });
  await cp.activateTenant(e.id);
};

/** The provider; `real` makes tenants as the server does, storage and genesis included. */
const provider = (l: ExternalLogins = logins, real = false, trustEmail?: boolean) =>
  new ExternalIdentity({
    logins: l,
    config,
    control: cp,
    backend,
    cell: CELL,
    cells: new Set([CELL]),
    now: () => clock,
    ...(trustEmail === undefined ? {} : { trustEmail }),
    ...(real ? {} : { makeTenantForTests: registerOnly }),
  });

beforeAll(async () => {
  db = await testBackend().open({ kind: "pglite", dir: join(root, "control") }, { create: true });
  cp = await initControlPlane(db);
  logins = await initExternalLogin(db);
  await initOAuthTables(db);
}, T);
afterAll(async () => {
  await db?.close();
}, T);

let accounts = 0;
const account = () => `acct_${++accounts}`;

function request(o: Partial<IdentityRequest>): IdentityRequest {
  return {
    method: "GET",
    path: "/",
    query: new Map(),
    headers: new Map(),
    cookies: new Map(),
    remote: "198.51.100.7",
    ...o,
  };
}

const status = (r: IdentityResponse | undefined) =>
  r?.kind === "page" || r?.kind === "status" ? r.status : r?.kind;
const cookieOf = (r: IdentityResponse | undefined, name: string) =>
  r === undefined || r.kind === "status"
    ? undefined
    : r.cookies?.find((c) => c.name === name)?.value;

/** The database's clock, as `toISOString` writes it. */
const databaseNow = async () =>
  (await db.read((tx) => tx.query<{ now: string }>(`SELECT ${DATABASE_NOW} AS now`))).rows[0]
    ?.now as string;

/** Each state's secret, as the cookie of the browser it was given to holds it. */
const secrets = new Map<string, string>();

/** A browser sent to sign in: the state the platform is given; its cookie's secret in `secrets`. */
async function begin(p: ExternalIdentity, client?: string): Promise<string> {
  const r = await p.beginLogin(request({}), TO, client === undefined ? {} : { client });
  if (r.kind !== "redirect") throw new Error("not sent to sign in");
  const state = new URL(r.location).searchParams.get("state");
  if (state === null) throw new Error("no state");
  const secret = cookieOf(r, stateCookie(state));
  if (secret === undefined || secret === "") throw new Error("no state bound");
  secrets.set(state, secret);
  return state;
}

/** The platform's return to the server with `assertion`, from a browser holding `cookie` (by
 * default, the state's own secret). */
const callback = (
  p: ExternalIdentity,
  o: { readonly state: string; readonly assertion: string; readonly cookie?: string | null },
  remote = "198.51.100.7",
) =>
  p.handle(
    request({
      path: CALLBACK_PATH,
      query: new Map([
        ["state", o.state],
        ["assertion", o.assertion],
      ]),
      cookies: new Map(
        o.cookie === null ? [] : [[stateCookie(o.state), o.cookie ?? secrets.get(o.state) ?? ""]],
      ),
      remote,
    }),
  );

const authorizeFor = (state: string, sub: string, edit = (c: Record<string, unknown>) => c) =>
  signAssertion(GOOD_HEADER, edit(goodClaims(clock, { purpose: "authorize", nonce: state, sub })));

const sessionFor = (sub: string, edit = (c: Record<string, unknown>) => c) =>
  signAssertion(GOOD_HEADER, edit(goodClaims(clock, { purpose: "session", sub })));

/** A full login of `sub`: its answer and the login cookie it set. */
async function signIn(p: ExternalIdentity, sub: string, remote = "198.51.100.7") {
  const state = await begin(p);
  const r = await callback(p, { state, assertion: authorizeFor(state, sub) }, remote);
  return { r, cookie: cookieOf(r, LOGIN) };
}

/** A client token asking about `state`, changed by `edit`. */
const clientToken = (state: string, edit = (c: Record<string, unknown>) => c) =>
  signAssertion(GOOD_HEADER, edit(goodClientClaims(clock, state)));

/** The platform's server asking which client started a login: the answer's status and body. */
async function askClient(p: ExternalIdentity, token: string | undefined) {
  const r = await p.handle(
    request({
      method: "POST",
      path: CLIENT_PATH,
      ...(token === undefined ? { form: new Map() } : { form: new Map([["client_token", token]]) }),
    }),
  );
  if (r?.kind !== "status") throw new Error("not a status answer");
  return { status: r.status, json: r.json };
}

const hash = (v: string) => createHash("sha256").update(v).digest("hex");

const current = (p: ExternalIdentity, cookie: string | undefined) =>
  p.currentUser(request({ cookies: new Map(cookie === undefined ? [] : [[LOGIN, cookie]]) }));

describe("the external login's tables", () => {
  it(
    "are made once; made again, their format is checked; not opened before they are made",
    async () => {
      await initExternalLogin(db);
      await openExternalLogin(db);
      // Each table whose expired rows a write deletes has an index on its expiry.
      const indexed = await db.read((tx) =>
        tx.query<{ tablename: string }>(
          `SELECT tablename FROM pg_indexes
             WHERE indexdef LIKE '%(expires_at)' AND starts_with(tablename, 'external_')
             ORDER BY tablename`,
        ),
      );
      expect(indexed.rows.map((r) => r.tablename)).toEqual([
        "external_jti",
        "external_logins",
        "external_states",
      ]);
      const dir = join(root, "fresh");
      const fresh = await testBackend().open({ kind: "pglite", dir }, { create: true });
      try {
        await expect(initExternalLogin(fresh)).rejects.toMatchObject({
          code: "external_not_initialized",
        });
        await initControlPlane(fresh);
        await expect(openExternalLogin(fresh)).rejects.toMatchObject({
          code: "external_not_initialized",
        });
        await initExternalLogin(fresh);
        await fresh.write((tx) =>
          tx.query("UPDATE control_meta SET value = '999' WHERE key = 'external_format'"),
        );
        await expect(openExternalLogin(fresh)).rejects.toMatchObject({
          code: "external_format_mismatch",
        });
      } finally {
        await fresh.close();
      }
    },
    T,
  );
});

// Two connections to one control database: the advisory lock is what makes one wait for the
// other's tables. PostgreSQL only: PGlite has one connection to a database.
describe.runIf(TEST_BACKEND === "postgres")("two connections to one control database", () => {
  it(
    "initializing the external login at the same time take turns, and both succeed",
    async () => {
      for (let round = 0; round < 5; round++) {
        const dir = join(root, `two-${round}`);
        const store = await testBackend().open({ kind: "pglite", dir }, { create: true });
        try {
          await initControlPlane(store);
          const [a, b] = await Promise.all([secondConnection(dir), secondConnection(dir)]);
          try {
            const results = await Promise.allSettled([initExternalLogin(a), initExternalLogin(b)]);
            expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
          } finally {
            await a.close();
            await b.close();
          }
        } finally {
          await store.close();
        }
      }
    },
    T,
  );
});

describe("the external login made", () => {
  it(
    "for a cell the deployment does not have is refused",
    async () => {
      expect(
        () =>
          new ExternalIdentity({
            logins,
            config,
            control: cp,
            backend,
            cell: "cell_elsewhere",
            cells: new Set([CELL]),
          }),
      ).toThrow(expect.objectContaining({ code: "unknown_cell" }));
    },
    T,
  );
});

describe("the paths it answers", () => {
  it(
    "are exactly the ones its handle answers",
    async () => {
      const p = provider();
      const candidates = [
        CALLBACK_PATH,
        LOGOUT_PATH,
        CLIENT_PATH,
        "/oauth/identity/",
        "/oauth/identity/callback/",
        "/oauth/token",
        "/oauth/authorize",
        "/account/login",
        "/",
      ];
      const answered = new Set<string>();
      for (const path of candidates) {
        for (const method of ["GET", "POST"]) {
          if ((await p.handle(request({ method, path }))) !== undefined) answered.add(path);
        }
      }
      expect([...p.paths].sort()).toEqual([...answered].sort());
      expect([...p.paths].sort()).toEqual([CALLBACK_PATH, LOGOUT_PATH, CLIENT_PATH].sort());
    },
    T,
  );
});

describe("a login through the platform", () => {
  it(
    "sends the browser to the login address with the state only, bound to it by a __Host- cookie",
    async () => {
      const r = await provider().beginLogin(request({}), TO);
      expect(r.kind).toBe("redirect");
      const url = new URL(r.kind === "redirect" ? r.location : "");
      expect(`${url.origin}${url.pathname}`).toBe("https://platform.example/login");
      expect([...url.searchParams.keys()].sort()).toEqual(["from", "state"]);
      const state = url.searchParams.get("state") ?? "";
      expect(r.kind === "redirect" && r.cookies).toContainEqual(
        expect.objectContaining({
          name: stateCookie(state),
          path: "/",
          secure: true,
          maxAgeSeconds: 600,
        }),
      );
      // The cookie holds a secret of its own, not the state the platform's addresses carry.
      const secret = cookieOf(r, stateCookie(state));
      expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(secret).not.toBe(url.searchParams.get("state"));
      expect(await provider().beginLogin(request({}), "https://evil.example/")).toMatchObject({
        kind: "page",
        status: 400,
      });
    },
    T,
  );

  it(
    "comes back signed in, to where it was going, with a referrer only to itself and nothing cached",
    async () => {
      const p = provider(logins, true);
      const sub = account();
      const state = await begin(p);
      const signedIn = clock;
      const r = await callback(p, {
        state,
        assertion: authorizeFor(state, sub, (c) => ({ ...c, name: "Ada <L>" })),
      });
      expect(r).toMatchObject({ kind: "redirect", location: TO });
      expect(r?.kind === "redirect" && r.headers).toContainEqual([
        "referrer-policy",
        "same-origin",
      ]);
      expect(r?.kind === "redirect" && r.headers).toContainEqual(["cache-control", "no-store"]);
      const who = await current(p, cookieOf(r, LOGIN));
      const users = await listExternalUsers(logins);
      const user = users.find((u) => u.subject === sub)?.user;
      expect(who).toMatchObject({
        user,
        name: "Ada <L>",
        expiresAt: new Date(signedIn + LOGIN_MS).toISOString(),
      });
      expect(who?.session).not.toBe(cookieOf(r, LOGIN));
      expect((await cp.tenantOf(user as `u_${string}`))?.state).toBe("active");
      // Without a name in the assertion, the account ID is shown.
      const again = await signIn(p, sub);
      expect((await current(p, again.cookie))?.name).toBe(sub);
      expect((await listExternalUsers(logins)).filter((u) => u.subject === sub)).toHaveLength(1);
    },
    T,
  );

  it(
    "takes back two logins begun in one browser at once, in either order, each clearing only its own cookie",
    async () => {
      const p = provider();
      const sub = account();
      const first = await begin(p);
      const second = await begin(p);
      expect(stateCookie(first)).not.toBe(stateCookie(second));
      // One browser holds both cookies; the later login comes back first.
      const both = new Map([
        [stateCookie(first), secrets.get(first) ?? ""],
        [stateCookie(second), secrets.get(second) ?? ""],
      ]);
      const back = (state: string) =>
        p.handle(
          request({
            path: CALLBACK_PATH,
            query: new Map([
              ["state", state],
              ["assertion", authorizeFor(state, sub)],
            ]),
            cookies: both,
          }),
        );
      const later = await back(second);
      expect(status(later)).toBe("redirect");
      expect(later?.kind === "redirect" && later.cookies).toContainEqual(
        expect.objectContaining({ name: stateCookie(second), value: "", maxAgeSeconds: 0 }),
      );
      expect(
        later?.kind === "redirect" && later.cookies?.some((c) => c.name === stateCookie(first)),
      ).toBe(false);
      both.delete(stateCookie(second));
      const earlier = await back(first);
      expect(status(earlier)).toBe("redirect");
      expect(await current(p, cookieOf(earlier, LOGIN))).toMatchObject({ name: sub });
    },
    T,
  );

  it(
    "keeps the state cookies of the last few logins begun in one browser, clearing the oldest",
    async () => {
      const p = provider();
      const sub = account();
      // One browser's jar, in the order a browser sends cookies of one path: oldest first.
      const jar = new Map<string, string>();
      const states: string[] = [];
      for (let i = 0; i < STATE_COOKIES_KEPT + 3; i++) {
        const r = await p.beginLogin(request({ cookies: new Map(jar) }), TO);
        if (r.kind !== "redirect") throw new Error("not sent to sign in");
        const state = new URL(r.location).searchParams.get("state") ?? "";
        states.push(state);
        for (const c of r.cookies ?? []) {
          jar.delete(c.name);
          if (c.maxAgeSeconds > 0) jar.set(c.name, c.value);
        }
        expect(jar.size).toBe(Math.min(i + 1, STATE_COOKIES_KEPT));
      }
      const kept = states.slice(-STATE_COOKIES_KEPT);
      expect([...jar.keys()]).toEqual(kept.map(stateCookie));
      // Other cookies of the browser are left alone.
      const withOther = new Map([["other", "x"], ...jar]);
      const r = await p.beginLogin(request({ cookies: withOther }), TO);
      expect(r.kind === "redirect" && r.cookies?.map((c) => c.name)).not.toContain("other");
      const back = (state: string) =>
        p.handle(
          request({
            path: CALLBACK_PATH,
            query: new Map([
              ["state", state],
              ["assertion", authorizeFor(state, sub)],
            ]),
            cookies: jar,
          }),
        );
      // The oldest login lost its cookie; the oldest one kept still signs in.
      expect(status(await back(states[0] ?? ""))).toBe(400);
      const oldestKept = await back(kept[0] ?? "");
      expect(status(oldestKept)).toBe("redirect");
      expect(cookieOf(oldestKept, LOGIN)).toBeDefined();
    },
    T,
  );

  it(
    "refuses the right secret under any name but its state's own cookie",
    async () => {
      const p = provider();
      const sub = account();
      const state = await begin(p);
      const secret = secrets.get(state) ?? "";
      const own = stateCookie(state);
      const tag = own.slice(own.lastIndexOf("_") + 1);
      const forged = [
        "__Host-saveslot_identity_state",
        `__Host-saveslot_identity_state_${tag.slice(0, 15)}`,
        `__Host-saveslot_identity_state_${tag}0`,
        `__Host-saveslot_identity_state_${tag.toUpperCase()}`,
        `saveslot_identity_state_${tag}`,
        stateCookie(`${state}x`),
      ].filter((name) => name !== own); // an all-digit tag reads the same in upper case
      for (const name of forged) {
        const r = await p.handle(
          request({
            path: CALLBACK_PATH,
            query: new Map([
              ["state", state],
              ["assertion", authorizeFor(state, sub)],
            ]),
            cookies: new Map([[name, secret]]),
          }),
        );
        expect(status(r)).toBe(400);
        expect(cookieOf(r, LOGIN)).toBeUndefined();
      }
      // Under its own name the same secret signs in: the names alone were refused.
      expect(status(await callback(p, { state, assertion: authorizeFor(state, sub) }))).toBe(
        "redirect",
      );
    },
    T,
  );

  it(
    "refuses a state bound to another browser, or to none, and a state used already",
    async () => {
      const p = provider();
      const sub = account();
      const mine = await begin(p);
      const theirs = await begin(p);
      expect(
        status(
          await callback(p, {
            state: mine,
            assertion: authorizeFor(mine, sub),
            cookie: secrets.get(theirs) ?? "",
          }),
        ),
      ).toBe(400);
      const next = await begin(p);
      expect(
        status(
          await callback(p, { state: next, assertion: authorizeFor(next, sub), cookie: null }),
        ),
      ).toBe(400);
      const once = await begin(p);
      expect(status(await callback(p, { state: once, assertion: authorizeFor(once, sub) }))).toBe(
        "redirect",
      );
      expect(status(await callback(p, { state: once, assertion: authorizeFor(once, sub) }))).toBe(
        400,
      );
    },
    T,
  );

  it(
    "refuses the callback address alone: a browser without the state's secret is not signed in",
    async () => {
      const p = provider();
      const sub = account();
      const state = await begin(p);
      // Whoever holds the victim's full callback address (state and assertion) sets the cookie
      // they can: the state itself, or anything else but the secret.
      const assertion = authorizeFor(state, sub);
      for (const cookie of [state, createHash("sha256").update(state).digest("hex"), "x"]) {
        const r = await callback(p, { state, assertion, cookie });
        expect(status(r)).toBe(400);
        expect(cookieOf(r, LOGIN)).toBeUndefined();
      }
      // The state was taken by the first try: the address is no use afterwards, even with the secret.
      expect(status(await callback(p, { state, assertion }))).toBe(400);
      expect((await listExternalUsers(logins)).some((u) => u.subject === sub)).toBe(false);
    },
    T,
  );

  it(
    "refuses a state past its ten minutes",
    async () => {
      const p = provider();
      const state = await begin(p);
      clock += 10 * 60_000;
      try {
        expect(
          status(await callback(p, { state, assertion: authorizeFor(state, account()) })),
        ).toBe(400);
      } finally {
        clock -= 10 * 60_000;
      }
    },
    T,
  );

  it(
    "refuses each kind of bad assertion, making no user",
    async () => {
      const p = provider();
      const now = Math.floor(clock / 1000);
      const bad: [string, (state: string, sub: string) => string][] = [
        [
          "wrong signature",
          (s, sub) =>
            signAssertion(
              GOOD_HEADER,
              goodClaims(clock, { purpose: "authorize", nonce: s, sub }),
              OTHER_KEY,
            ),
        ],
        [
          "another alg",
          (s, sub) =>
            signAssertion(
              { ...GOOD_HEADER, alg: "HS256" },
              goodClaims(clock, { purpose: "authorize", nonce: s, sub }),
            ),
        ],
        [
          "unknown kid",
          (s, sub) =>
            signAssertion(
              { ...GOOD_HEADER, kid: "test-9" },
              goodClaims(clock, { purpose: "authorize", nonce: s, sub }),
            ),
        ],
        [
          "another issuer",
          (s, sub) => authorizeFor(s, sub, (c) => ({ ...c, iss: "https://evil.example" })),
        ],
        [
          "another audience",
          (s, sub) => authorizeFor(s, sub, (c) => ({ ...c, aud: "https://other.example" })),
        ],
        [
          "expired",
          (s, sub) => authorizeFor(s, sub, (c) => ({ ...c, iat: now - 90, exp: now - 1 })),
        ],
        [
          "valid too long",
          (s, sub) => authorizeFor(s, sub, (c) => ({ ...c, iat: now, exp: now + 300 })),
        ],
        [
          "issued ahead",
          (s, sub) => authorizeFor(s, sub, (c) => ({ ...c, iat: now + 60, exp: now + 90 })),
        ],
        ["account ID too long", (s) => authorizeFor(s, "a".repeat(129))],
        [
          "the session purpose",
          (s, sub) =>
            signAssertion(GOOD_HEADER, {
              ...goodClaims(clock, { purpose: "session", sub }),
              nonce: s,
            }),
        ],
        ["another login's state", (_s, sub) => authorizeFor("another state", sub)],
      ];
      for (const [what, make] of bad) {
        const sub = account();
        const state = await begin(p);
        const r = await callback(p, { state, assertion: make(state, sub) });
        expect([what, status(r)]).toEqual([what, 400]);
        expect(cookieOf(r, LOGIN)).toBeUndefined();
        expect((await listExternalUsers(logins)).some((u) => u.subject === sub)).toBe(false);
      }
    },
    T,
  );

  it(
    "takes an assertion's jti once, a restart included",
    async () => {
      const sub = account();
      const p = provider();
      const assertion = sessionFor(sub);
      expect(await p.acceptAssertion(assertion, "198.51.100.7")).toBeDefined();
      expect(await p.acceptAssertion(assertion, "198.51.100.7")).toBeUndefined();
      // Another process, or this one restarted: the jti is in the control database.
      const restarted = provider(await openExternalLogin(db));
      expect(await restarted.acceptAssertion(assertion, "198.51.100.7")).toBeUndefined();
      // The login's return refuses a jti used for a session too.
      const state = await begin(p);
      const jti = JSON.parse(Buffer.from(assertion.split(".")[1] as string, "base64url").toString())
        .jti as string;
      expect(
        status(
          await callback(p, { state, assertion: authorizeFor(state, sub, (c) => ({ ...c, jti })) }),
        ),
      ).toBe(400);
    },
    T,
  );

  it(
    "ends a login after its ten minutes",
    async () => {
      const p = provider();
      const { cookie } = await signIn(p, account());
      expect(await current(p, cookie)).toBeDefined();
      clock += 10 * 60_000;
      try {
        expect(await current(p, cookie)).toBeUndefined();
      } finally {
        clock -= 10 * 60_000;
      }
    },
    T,
  );
});

describe("an assertion for a session", () => {
  it(
    "gives the account's user and a session of its own; the login's assertion is refused there",
    async () => {
      const p = provider();
      const sub = account();
      const a = await p.acceptAssertion(sessionFor(sub), "198.51.100.7");
      const b = await p.acceptAssertion(sessionFor(sub), "198.51.100.7");
      expect(a?.user).toBe(b?.user);
      expect(a?.session).not.toBe(b?.session);
      expect((await cp.tenantOf(a?.user as `u_${string}`))?.state).toBe("active");
      expect(await p.acceptAssertion(authorizeFor("st", sub), "198.51.100.7")).toBeUndefined();
    },
    T,
  );

  it(
    "two at once for an account first seen make one user and one tenant",
    async () => {
      const p = provider(logins, true);
      const sub = account();
      const [a, b] = await Promise.all([
        p.acceptAssertion(sessionFor(sub), "198.51.100.8"),
        provider(logins, true).acceptAssertion(sessionFor(sub), "198.51.100.8"),
      ]);
      expect(a?.user).toBeDefined();
      expect(a?.user).toBe(b?.user);
      expect((await listExternalUsers(logins)).filter((u) => u.subject === sub)).toHaveLength(1);
      const tenant = await cp.tenantOf(a?.user as `u_${string}`);
      expect(tenant?.state).toBe("active");
    },
    T,
  );
});

describe("a first sign-in whose tenant waits past its turn to be made", () => {
  // As the server's creations refuse one that waited too long (server-tenant.ts, `busy`).
  const busyProvider = () =>
    new ExternalIdentity({
      logins,
      config,
      control: cp,
      backend,
      cell: CELL,
      cells: new Set([CELL]),
      now: () => clock,
      makeTenantForTests: async () => {
        throw new ServerTenantError("busy", "m");
      },
    });

  it(
    "the browser's return: 503 with Retry-After, to sign in again in a moment",
    async () => {
      const p = busyProvider();
      const state = await begin(p);
      const r = await callback(p, { state, assertion: authorizeFor(state, account()) });
      expect(status(r)).toBe(503);
      expect(r?.kind === "page" ? r.headers : []).toContainEqual(["retry-after", "1"]);
    },
    T,
  );

  it(
    "an assertion exchanged: the refusal goes on as busy, not as an assertion that does not verify",
    async () => {
      await expect(
        busyProvider().acceptAssertion(sessionFor(account()), "198.51.100.8"),
      ).rejects.toSatisfy((e) => e instanceof ServerTenantError && e.code === "busy");
    },
    T,
  );
});

describe("new users from one source", () => {
  it(
    `are at most ${NEW_USERS_PER_SOURCE} an hour; known accounts and other sources go on`,
    async () => {
      const p = provider();
      const source = "203.0.113.50";
      const made: string[] = [];
      for (let i = 0; i < NEW_USERS_PER_SOURCE; i++) {
        const sub = account();
        expect(await p.acceptAssertion(sessionFor(sub), source)).toBeDefined();
        made.push(sub);
      }
      const late = account();
      expect(await p.acceptAssertion(sessionFor(late), source)).toBeUndefined();
      const state = await begin(p);
      expect(
        status(await callback(p, { state, assertion: authorizeFor(state, late) }, source)),
      ).toBe(429);
      expect((await listExternalUsers(logins)).some((u) => u.subject === late)).toBe(false);
      // An account already known is no new user.
      expect(await p.acceptAssertion(sessionFor(made[0] as string), source)).toBeDefined();
      // An hour on, the source may bring new users again.
      clock += 60 * 60_000;
      try {
        expect(await p.acceptAssertion(sessionFor(late), source)).toBeDefined();
      } finally {
        clock -= 60 * 60_000;
      }
    },
    T,
  );
});

describe("new users counted per source", () => {
  it(
    "at once: ten assertions of accounts first seen, from one source, make at most five users",
    async () => {
      const p = provider();
      const source = "203.0.113.60";
      const subs = Array.from({ length: 10 }, () => account());
      const answers = await Promise.all(
        subs.map((sub) => p.acceptAssertion(sessionFor(sub), source)),
      );
      expect(answers.filter((x) => x !== undefined)).toHaveLength(NEW_USERS_PER_SOURCE);
      const known = new Set((await listExternalUsers(logins)).map((u) => u.subject));
      expect(subs.filter((sub) => known.has(sub))).toHaveLength(NEW_USERS_PER_SOURCE);
    },
    T,
  );

  it(
    "at once: several assertions of one account first seen count as one new user",
    async () => {
      const p = provider();
      const source = "203.0.113.61";
      const sub = account();
      const answers = await Promise.all(
        Array.from({ length: 4 }, () => p.acceptAssertion(sessionFor(sub), source)),
      );
      expect(new Set(answers.map((x) => x?.user)).size).toBe(1);
      // One of the five used: four more new users from that source, and no fifth.
      for (let i = 0; i < NEW_USERS_PER_SOURCE - 1; i++) {
        expect(await p.acceptAssertion(sessionFor(account()), source)).toBeDefined();
      }
      expect(await p.acceptAssertion(sessionFor(account()), source)).toBeUndefined();
    },
    T,
  );

  it(
    "with the count table full of live counts: a new source refused, the ones counted go on counting",
    async () => {
      const p = new ExternalIdentity({
        logins,
        config,
        control: cp,
        backend,
        cell: CELL,
        cells: new Set([CELL]),
        now: () => clock,
        makeTenantForTests: registerOnly,
        countCapForTests: 2,
      });
      expect(await p.acceptAssertion(sessionFor(account()), "198.51.100.71")).toBeDefined();
      expect(await p.acceptAssertion(sessionFor(account()), "198.51.100.72")).toBeDefined();
      const refused = account();
      expect(await p.acceptAssertion(sessionFor(refused), "198.51.100.73")).toBeUndefined();
      expect((await listExternalUsers(logins)).some((u) => u.subject === refused)).toBe(false);
      // A source already counted still brings new users, up to its limit.
      expect(await p.acceptAssertion(sessionFor(account()), "198.51.100.71")).toBeDefined();
      // Once the counts expire, there is room again.
      clock += 60 * 60_000;
      try {
        expect(await p.acceptAssertion(sessionFor(refused), "198.51.100.73")).toBeDefined();
      } finally {
        clock -= 60 * 60_000;
      }
    },
    T,
  );

  it(
    "count an IPv6 source by its /64",
    async () => {
      const p = provider();
      for (let i = 1; i <= NEW_USERS_PER_SOURCE; i++) {
        expect(await p.acceptAssertion(sessionFor(account()), `2001:db8:7:7::${i}`)).toBeDefined();
      }
      expect(
        await p.acceptAssertion(sessionFor(account()), "2001:db8:7:7:ffff::1"),
      ).toBeUndefined();
      expect(await p.acceptAssertion(sessionFor(account()), "2001:db8:7:8::1")).toBeDefined();
    },
    T,
  );

  it(
    `count an IPv6 /48 too: after ${NEW_USERS_PER_WIDE_SOURCE} from its /64s, another /64 of it is refused`,
    async () => {
      const p = provider();
      for (let i = 0; i < NEW_USERS_PER_WIDE_SOURCE; i++) {
        const src = `2001:db8:c:${i.toString(16)}::1`;
        expect(await p.acceptAssertion(sessionFor(account()), src)).toBeDefined();
      }
      const refused = account();
      expect(await p.acceptAssertion(sessionFor(refused), "2001:db8:c:ffff::1")).toBeUndefined();
      expect((await listExternalUsers(logins)).some((u) => u.subject === refused)).toBe(false);
      // Another /48 is not held back.
      expect(await p.acceptAssertion(sessionFor(refused), "2001:db8:d::1")).toBeDefined();
    },
    T,
  );

  it(
    "at once: several assertions of one account first seen, from /64s of one /48, use one of its count",
    async () => {
      const p = provider();
      const sub = account();
      const answers = await Promise.all(
        Array.from({ length: 4 }, (_, i) =>
          p.acceptAssertion(sessionFor(sub), `2001:db8:e:${i.toString(16)}::1`),
        ),
      );
      expect(new Set(answers.map((x) => x?.user)).size).toBe(1);
      for (let i = 0; i < NEW_USERS_PER_WIDE_SOURCE - 1; i++) {
        const src = `2001:db8:e:${(0x100 + i).toString(16)}::1`;
        expect(await p.acceptAssertion(sessionFor(account()), src)).toBeDefined();
      }
      expect(await p.acceptAssertion(sessionFor(account()), "2001:db8:e:ffff::1")).toBeUndefined();
    },
    T,
  );
});

describe("new users counted by the browser's source an assertion carries", () => {
  // The platform exchanges a session assertion on its server: every request comes from its one
  // address, and the assertion names the browser's (02-architecture §12 «The identity assertion»).
  const PLATFORM = "192.0.2.10";
  const from = (source: string) => (c: Record<string, unknown>) => ({
    ...c,
    source_address: source,
  });

  it(
    "count each browser's source, not the platform's address",
    async () => {
      const p = provider();
      for (let i = 0; i < NEW_USERS_PER_SOURCE; i++) {
        expect(
          await p.acceptAssertion(sessionFor(account(), from("203.0.113.80")), PLATFORM),
        ).toBeDefined();
      }
      const refused = account();
      expect(
        await p.acceptAssertion(sessionFor(refused, from("203.0.113.80")), PLATFORM),
      ).toBeUndefined();
      expect((await listExternalUsers(logins)).some((u) => u.subject === refused)).toBe(false);
      // Another browser through the same platform is not held back.
      expect(
        await p.acceptAssertion(sessionFor(refused, from("203.0.113.81")), PLATFORM),
      ).toBeDefined();
      // Nor the platform's own address, counted for none of them.
      for (let i = 0; i < NEW_USERS_PER_SOURCE; i++) {
        expect(await p.acceptAssertion(sessionFor(account()), PLATFORM)).toBeDefined();
      }
      expect(await p.acceptAssertion(sessionFor(account()), PLATFORM)).toBeUndefined();
    },
    T,
  );

  it(
    "count an IPv6 one by its /64 and its /48, an IPv4-mapped one as its IPv4 address",
    async () => {
      const p = provider();
      for (let i = 1; i <= NEW_USERS_PER_SOURCE; i++) {
        const src = from(`2001:db8:a:1::${i}`);
        expect(await p.acceptAssertion(sessionFor(account(), src), PLATFORM)).toBeDefined();
      }
      expect(
        await p.acceptAssertion(sessionFor(account(), from("2001:db8:a:1:ffff::1")), PLATFORM),
      ).toBeUndefined();
      for (let i = 2; i <= NEW_USERS_PER_WIDE_SOURCE - NEW_USERS_PER_SOURCE + 1; i++) {
        const src = from(`2001:db8:a:${i.toString(16)}::1`);
        expect(await p.acceptAssertion(sessionFor(account(), src), PLATFORM)).toBeDefined();
      }
      expect(
        await p.acceptAssertion(sessionFor(account(), from("2001:db8:a:ffff::1")), PLATFORM),
      ).toBeUndefined();

      for (let i = 0; i < NEW_USERS_PER_SOURCE - 1; i++) {
        const src = from("203.0.113.82");
        expect(await p.acceptAssertion(sessionFor(account(), src), PLATFORM)).toBeDefined();
      }
      const mapped = from("::ffff:203.0.113.82");
      expect(await p.acceptAssertion(sessionFor(account(), mapped), PLATFORM)).toBeDefined();
      expect(await p.acceptAssertion(sessionFor(account(), mapped), PLATFORM)).toBeUndefined();
    },
    T,
  );

  it(
    "count the login's return by it too",
    async () => {
      const p = provider();
      for (let i = 0; i < NEW_USERS_PER_SOURCE; i++) {
        expect(
          await p.acceptAssertion(sessionFor(account(), from("203.0.113.83")), PLATFORM),
        ).toBeDefined();
      }
      const state = await begin(p);
      const late = authorizeFor(state, account(), from("203.0.113.83"));
      expect(status(await callback(p, { state, assertion: late }, "198.51.100.84"))).toBe(429);
    },
    T,
  );

  it(
    "give the same user, session and login with it as without it: it is only counted",
    async () => {
      const p = provider();
      const sub = account();
      const named = (c: Record<string, unknown>) => ({ ...c, name: "Ada L." });
      const withIt = (c: Record<string, unknown>) => from("203.0.113.90")(named(c));
      // A session from an assertion: the same answer but for its own new session ID.
      const without = await p.acceptAssertion(sessionFor(sub, named), PLATFORM);
      const carried = await p.acceptAssertion(sessionFor(sub, withIt), PLATFORM);
      expect(without).toBeDefined();
      expect(carried).toBeDefined();
      const bare = (r: typeof without) => ({ ...r, session: typeof r?.session });
      expect(bare(carried)).toEqual(bare(without));
      expect(Object.keys(carried ?? {}).sort()).toEqual(Object.keys(without ?? {}).sort());

      // A login from the return: the same row, and the same login read back, but for its own ID.
      const loginOf = async (edit: (c: Record<string, unknown>) => Record<string, unknown>) => {
        const state = await begin(p);
        const r = await callback(p, { state, assertion: authorizeFor(state, sub, edit) });
        const cookie = cookieOf(r, LOGIN) as string;
        const row = await db.read((tx) =>
          tx.query<Record<string, unknown>>(
            "SELECT * FROM external_logins WHERE cookie_hash = $1",
            [hash(cookie)],
          ),
        );
        expect(row.rows).toHaveLength(1);
        const {
          id: _id,
          cookie_hash: _cookie,
          created_at,
          ...stored
        } = row.rows[0] as Record<string, unknown>;
        const read = await current(p, cookie);
        expect(read?.createdAt).toBe(created_at);
        return {
          stored,
          read: { ...read, session: typeof read?.session, createdAt: typeof read?.createdAt },
        };
      };
      const plain = await loginOf(named);
      expect(plain.stored).toMatchObject({ user_id: without?.user, sid: "sess_1", name: "Ada L." });
      expect(await loginOf(withIt)).toEqual(plain);
    },
    T,
  );

  it(
    "keep a verified address with the login only where the deployment trusts it, and give it with the login",
    async () => {
      const claims = (c: Record<string, unknown>): Record<string, unknown> => ({
        ...c,
        email: "Lin@Example.com",
        email_verified: true,
        auth_time: Math.floor(clock / 1000) - 60,
      });
      /** What the row holds, and what a web session made from it is given. */
      const login = async (made: boolean, read: boolean, edit = claims) => {
        const p = provider(logins, false, made);
        const state = await begin(p);
        const r = await callback(p, { state, assertion: authorizeFor(state, account(), edit) });
        const who = await current(p, cookieOf(r, LOGIN) as string);
        if (who === undefined) throw new Error("not signed in");
        const row = await db.read((tx) =>
          tx.query<{ email: string | null }>("SELECT email FROM external_logins WHERE id = $1", [
            who.session,
          ]),
        );
        const given = await provider(logins, false, read).inLogin(
          who.user,
          who.session,
          new Date(clock).toISOString(),
          async (_, l) => ({ email: l.email, hasAuthTime: l.hasAuthTime }),
        );
        return { stored: row.rows[0]?.email, ...given };
      };
      const kept = { stored: "lin@example.com", hasAuthTime: true };
      expect(await login(true, true)).toEqual({ ...kept, email: "lin@example.com" });
      // Turned off since: what was kept is given to nobody.
      expect(await login(true, false)).toEqual({ ...kept, email: undefined });
      expect(await login(false, true)).toEqual({
        stored: null,
        email: undefined,
        hasAuthTime: true,
      });
      expect(await login(true, true, (c) => c)).toEqual({
        stored: null,
        email: undefined,
        hasAuthTime: false,
      });
    },
    T,
  );

  it(
    "record when the login was established, by the database's clock, and the person's last interactive sign-in",
    async () => {
      const p = provider();
      const sub = account();
      const at = Math.floor(clock / 1000) - 3600;
      const loginWith = async (edit: (c: Record<string, unknown>) => Record<string, unknown>) => {
        const state = await begin(p);
        const r = await callback(p, { state, assertion: authorizeFor(state, sub, edit) });
        return current(p, cookieOf(r, LOGIN) as string);
      };
      const before = await databaseNow();
      const who = await loginWith((c) => ({ ...c, auth_time: at }));
      const after = await databaseNow();
      // This process's clock is the test's, far from the database's.
      expect(who?.createdAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
      expect((who?.createdAt as string) >= before && (who?.createdAt as string) <= after).toBe(
        true,
      );
      expect(who?.authenticatedAt).toBe(new Date(at * 1000).toISOString());

      const without = await loginWith((c) => c);
      expect(without?.createdAt).toBeDefined();
      expect(without).not.toHaveProperty("authenticatedAt");

      // The console's exchange: given to whoever records its grant.
      expect(
        await p.acceptAssertion(
          sessionFor(sub, (c) => ({ ...c, auth_time: at })),
          PLATFORM,
        ),
      ).toMatchObject({ authTime: at });
    },
    T,
  );

  it(
    "refuse an assertion whose source is not an address, making no user and using no jti",
    async () => {
      const p = provider();
      const sub = account();
      const jti = `jti-bad-source-${sub}`;
      const bad = sessionFor(sub, (c) => ({ ...c, jti, source_address: "203.0.113.84:443" }));
      expect(await p.acceptAssertion(bad, PLATFORM)).toBeUndefined();
      expect((await listExternalUsers(logins)).some((u) => u.subject === sub)).toBe(false);
      const good = sessionFor(sub, (c) => ({ ...c, jti, source_address: "203.0.113.84" }));
      expect(await p.acceptAssertion(good, PLATFORM)).toBeDefined();
    },
    T,
  );
});

describe("an account disabled", () => {
  it(
    "has its login ended and its assertions refused; enabled, it signs in again",
    async () => {
      const p = provider();
      const sub = account();
      const { cookie } = await signIn(p, sub);
      const user = (await current(p, cookie))?.user as `u_${string}`;
      expect(await p.userState(user)).toBe("active");
      await disableExternalUser(logins, { issuer: TEST_ISSUER, subject: sub });
      expect(await p.userState(user)).toBe("disabled");
      expect(await current(p, cookie)).toBeUndefined();
      expect(await p.acceptAssertion(sessionFor(sub), "198.51.100.7")).toBeUndefined();
      expect(status((await signIn(p, sub)).r)).toBe(400);
      await enableExternalUser(logins, { issuer: TEST_ISSUER, subject: sub });
      expect(await current(p, cookie)).toBeUndefined();
      expect((await current(p, (await signIn(p, sub)).cookie))?.user).toBe(user);
      expect((await p.acceptAssertion(sessionFor(sub), "198.51.100.7"))?.user).toBe(user);
      await expect(
        disableExternalUser(logins, { issuer: TEST_ISSUER, subject: "acct_nobody" }),
      ).rejects.toBeInstanceOf(ExternalLoginError);
      expect(await p.userState(`u_${"0".repeat(26)}`)).toBe("unknown");
    },
    T,
  );
});

const iso = (ms: number) => new Date(ms).toISOString();
const LATER = "2026-11-21T10:00:00.000Z";

/** A user session from `from` at the provider's clock. */
type From =
  | { login: string }
  | { assertion: { sid: string; iat: number } }
  | { refresh: { grantedAt: string } };
/** The source of a session from an assertion just taken: the fixture's session, issued now. */
const fromAssertion = (sid = "sess_1") => ({
  assertion: { sid, iat: Math.floor(clock / 1000) },
});
const issue = (p: ExternalIdentity, user: UserId, from: From) =>
  p.issueUserSession(user, { from, expiresAt: LATER, now: iso(clock) });

const sessionCode = async (q: Promise<unknown>) => {
  try {
    await q;
  } catch (e) {
    if (e instanceof UserSessionError) return e.code;
    throw e;
  }
  return "no error";
};

const sessionsOf = async (user: UserId) =>
  (
    await db.read((tx) =>
      tx.query("SELECT 1 FROM credentials WHERE kind = 'session' AND principal = $1", [user]),
    )
  ).rows.length;

/** A signed-in account: its user and the login's ID. */
async function signedIn(p: ExternalIdentity, sub: string) {
  const { cookie } = await signIn(p, sub);
  const who = await current(p, cookie);
  if (who === undefined) throw new Error("not signed in");
  return { user: who.user, login: who.session };
}

describe("a user session issued by the external login", () => {
  it(
    "from a live login of the user's, or an assertion just taken, for an active account",
    async () => {
      const p = provider();
      const sub = account();
      const { user, login } = await signedIn(p, sub);
      expect(await issue(p, user, { login })).toMatch(/^sls_/);
      const accepted = await p.acceptAssertion(sessionFor(sub), "198.51.100.7");
      expect(accepted?.user).toBe(user);
      expect(await issue(p, user, fromAssertion())).toMatch(/^sls_/);
      expect(await sessionsOf(user)).toBe(2);
      const other = await signedIn(p, account());
      expect(await sessionCode(issue(p, user, { login: other.login }))).toBe("login_ended");
      expect(await sessionCode(issue(p, user, { login: "nothing" }))).toBe("login_ended");
      expect(await sessionCode(issue(p, `u_${"0".repeat(26)}` as UserId, fromAssertion()))).toBe(
        "login_ended",
      );
      await expect(
        p.issueUserSession(user, { from: { login }, expiresAt: LATER, now: "yesterday" }),
      ).rejects.toThrow("an instant as toISOString writes it");
    },
    T,
  );

  it(
    "not from a login that has expired, and not now for an account disabled, either way",
    async () => {
      const p = provider();
      const sub = account();
      const { user, login } = await signedIn(p, sub);
      clock += 10 * 60_000;
      try {
        expect(await sessionCode(issue(p, user, { login }))).toBe("login_ended");
      } finally {
        clock -= 10 * 60_000;
      }
      await disableExternalUser(logins, { issuer: TEST_ISSUER, subject: sub });
      expect(await sessionCode(issue(p, user, { login }))).toBe("account_inactive");
      expect(await sessionCode(issue(p, user, fromAssertion()))).toBe("account_inactive");
      expect(await sessionCode(issue(p, user, { login: "nothing" }))).toBe("account_inactive");
      await enableExternalUser(logins, { issuer: TEST_ISSUER, subject: sub });
      // The disable ended that login; a new one is issued from.
      expect(await sessionCode(issue(p, user, { login }))).toBe("login_ended");
      const again = await signedIn(p, sub);
      expect(await issue(p, user, { login: again.login })).toMatch(/^sls_/);
      expect(await sessionsOf(user)).toBe(1);
    },
    T,
  );

  it(
    "from a refresh: issued; not now while the account is disabled; enabled again, issued",
    async () => {
      const p = provider();
      const sub = account();
      const { user } = await signedIn(p, sub);
      const granted = { refresh: { grantedAt: iso(clock - 60_000) } };
      expect(await issue(p, user, granted)).toMatch(/^sls_/);
      await disableExternalUser(logins, { issuer: TEST_ISSUER, subject: sub });
      expect(await sessionCode(issue(p, user, granted))).toBe("account_inactive");
      await enableExternalUser(logins, { issuer: TEST_ISSUER, subject: sub });
      expect(await issue(p, user, granted)).toMatch(/^sls_/);
      // The one from before was ended by the disable.
      expect(await sessionsOf(user)).toBe(1);
      expect(await sessionCode(issue(p, `u_${"0".repeat(26)}` as UserId, granted))).toBe(
        "login_ended",
      );
      await expect(issue(p, user, { refresh: { grantedAt: "yesterday" } })).rejects.toThrow(
        "an instant as toISOString writes it",
      );
    },
    T,
  );
});

/** The user's tenant frozen by a whole tenant's deletion (`on`), or as it was. */
const freezeOwner = (user: UserId, on: boolean) =>
  db.write((tx) =>
    tx.query(
      on
        ? `UPDATE tenants SET state = 'deleting', deletion = 'td_${"F".repeat(26)}',
             deletion_started_at = $2, deletion_due_at = $2, deletion_prior = 'active'
           WHERE owner = $1`
        : `UPDATE tenants SET state = 'active', deletion = NULL, deletion_started_at = NULL,
             deletion_due_at = NULL, deletion_prior = NULL WHERE owner = $1`,
      on ? [user, iso(clock)] : [user],
    ),
  );

describe("an account whose tenant a whole tenant's deletion froze", () => {
  it(
    "has its login not taken, no new login written, no session from a login, an assertion or a refresh, and is not enabled; withdrawn, all as before",
    async () => {
      const p = provider();
      const sub = account();
      const { cookie } = await signIn(p, sub);
      const who = await current(p, cookie);
      if (who === undefined) throw new Error("not signed in");
      const user = who.user;
      const granted = { refresh: { grantedAt: iso(clock - 60_000) } };
      await freezeOwner(user, true);
      try {
        expect(await current(p, cookie)).toBeUndefined();
        // Signing in again: no login written (the fixture's tenant maker does not look at the
        // freeze, so this is the check where the login is written).
        const again = await signIn(p, sub);
        expect(status(again.r)).toBe(400);
        expect(again.cookie).toBeUndefined();
        // The server's own tenant maker refuses an assertion for a frozen tenant as for a
        // disabled account, its storage not opened.
        expect(
          await provider(logins, true).acceptAssertion(sessionFor(sub), "198.51.100.7"),
        ).toBeUndefined();
        expect(await sessionCode(issue(p, user, { login: who.session }))).toBe("account_inactive");
        expect(await sessionCode(issue(p, user, fromAssertion()))).toBe("account_inactive");
        expect(await sessionCode(issue(p, user, granted))).toBe("account_inactive");
        expect(await sessionsOf(user)).toBe(0);
      } finally {
        await freezeOwner(user, false);
      }
      expect((await current(p, cookie))?.user).toBe(user);
      expect((await signIn(p, sub)).cookie).toBeDefined();
      expect(await issue(p, user, { login: who.session })).toMatch(/^sls_/);
      expect(await issue(p, user, granted)).toMatch(/^sls_/);
      // Disabled while frozen: not enabled until the deletion is withdrawn.
      await freezeOwner(user, true);
      try {
        await disableExternalUser(logins, { issuer: TEST_ISSUER, subject: sub });
        await expect(
          enableExternalUser(logins, { issuer: TEST_ISSUER, subject: sub }),
        ).rejects.toMatchObject({ code: "tenant_deleting" });
      } finally {
        await freezeOwner(user, false);
      }
      await enableExternalUser(logins, { issuer: TEST_ISSUER, subject: sub });
      expect((await signIn(p, sub)).cookie).toBeDefined();
    },
    T,
  );
});

/** A platform session or account the platform signed out, recorded as a sign-out records it. */
async function ended(kind: "sid" | "sub", value: string, endedAt: number, keepMs = 150_000) {
  await db.write((tx) =>
    tx.query(
      `INSERT INTO external_ended (issuer, kind, value, ended_at, keep_until)
         VALUES ($1, $2, $3, $4, $5)`,
      [TEST_ISSUER, kind, value, iso(endedAt), iso(endedAt + keepMs)],
    ),
  );
}

let sids = 0;
const sid = () => `sess-ended-${++sids}`;

// Assertions the platform signed before a sign-out, arriving after it (02-architecture §12
// «Assertions that arrive after a sign-out»): a recorded platform session refuses its assertions; a recorded account
// refuses those issued no later than its end and the clock skew allowed; a record past its keeping
// refuses nothing. An account first seen is not made a user when its record is there.
describe("assertions arriving after a sign-out", () => {
  it(
    "of a platform session signed out: no login from the callback, no session from the console",
    async () => {
      const p = provider();
      const sub = account();
      const { user } = await signedIn(p, sub);
      const s = sid();
      await ended("sid", s, clock - 1000);
      const state = await begin(p);
      const r = await callback(p, {
        state,
        assertion: authorizeFor(state, sub, (c) => ({ ...c, sid: s })),
      });
      expect(status(r)).toBe(400);
      expect(cookieOf(r, LOGIN)).toBeUndefined();
      expect(await sessionCode(issue(p, user, fromAssertion(s)))).toBe("login_ended");
      expect(await sessionsOf(user)).toBe(0);
      // Another session of the account's is not touched.
      expect(await issue(p, user, fromAssertion(sid()))).toMatch(/^sls_/);
    },
    T,
  );

  it(
    "of an account signed out: refused when issued no later than its end and 30 s, taken after",
    async () => {
      const p = provider();
      const sub = account();
      const { user } = await signedIn(p, sub);
      await ended("sub", sub, clock - 30_000);
      const at = Math.floor(clock / 1000);
      const s = sid();
      expect(await sessionCode(issue(p, user, { assertion: { sid: s, iat: at } }))).toBe(
        "login_ended",
      );
      const state = await begin(p);
      expect(
        status(
          await callback(p, {
            state,
            assertion: authorizeFor(state, sub, (c) => ({ ...c, sid: s })),
          }),
        ),
      ).toBe(400);
      // One second later than the end and the skew: taken.
      clock += 1000;
      try {
        expect(await issue(p, user, fromAssertion(s))).toMatch(/^sls_/);
        const again = await begin(p);
        const r = await callback(p, {
          state: again,
          assertion: authorizeFor(again, sub, (c) => ({ ...c, sid: s })),
        });
        expect(cookieOf(r, LOGIN)).toBeDefined();
      } finally {
        clock -= 1000;
      }
    },
    T,
  );

  it(
    "a record past its keeping refuses nothing",
    async () => {
      const p = provider();
      const sub = account();
      const { user } = await signedIn(p, sub);
      const s = sid();
      await ended("sid", s, clock - 200_000);
      expect(await issue(p, user, fromAssertion(s))).toMatch(/^sls_/);
    },
    T,
  );

  it(
    "of an account first seen: no user is made for it",
    async () => {
      const p = provider();
      const sub = account();
      await ended("sub", sub, clock);
      expect(await p.acceptAssertion(sessionFor(sub), "198.51.100.20")).toBeUndefined();
      const state = await begin(p);
      expect(status(await callback(p, { state, assertion: authorizeFor(state, sub) }))).toBe(400);
      const s = sid();
      const other = account();
      await ended("sid", s, clock);
      expect(
        await p.acceptAssertion(
          sessionFor(other, (c) => ({ ...c, sid: s })),
          "198.51.100.20",
        ),
      ).toBeUndefined();
      const known = (await listExternalUsers(logins)).map((u) => u.subject);
      expect(known).not.toContain(sub);
      expect(known).not.toContain(other);
    },
    T,
  );
});

// A change on a second connection while a session is being issued on the first, its transaction
// stopped just before its insert with its locks taken: the account's row (which a disable takes)
// and then the login's. The change waits for the session's transaction. PostgreSQL only: PGlite has
// one connection to a database.
describe.runIf(TEST_BACKEND === "postgres")("a session issued while the account changes", () => {
  /** Whether `change` was still waiting half a second in. */
  async function whileIssuing(
    user: UserId,
    from: From,
    change: (second: ControlDb) => Promise<unknown>,
  ): Promise<unknown> {
    let reached!: () => void;
    const atInsert = new Promise<void>((resolve) => {
      reached = resolve;
    });
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const pausing: ControlDb = {
      read: (fn) => db.read(fn),
      write: (fn) =>
        db.write((tx) =>
          fn({
            exec: (sql) => tx.exec(sql),
            query: async (sql, params) => {
              if (sql.includes("INSERT INTO credentials")) {
                reached();
                await held;
              }
              return tx.query(sql, params);
            },
          }),
        ),
    };
    const second = await secondConnection(join(root, "control"));
    try {
      const issuing = issue(provider(ExternalLogins.over(pausing)), user, from);
      await atInsert;
      const changing = change(second);
      const first = await Promise.race([
        changing.then(() => "changed"),
        new Promise((resolve) => setTimeout(() => resolve("waiting"), 500)),
      ]);
      release();
      await issuing;
      await changing;
      return first;
    } finally {
      release();
      await second.close();
    }
  }

  const disable = (sub: string) => (second: ControlDb) =>
    second.write((tx) =>
      tx.query("UPDATE external_users SET state = 'disabled' WHERE issuer = $1 AND subject = $2", [
        TEST_ISSUER,
        sub,
      ]),
    );

  it(
    "makes a disable wait, from a login or from an assertion: the account's row is held",
    async () => {
      const p = provider();
      const sub = account();
      const { user, login } = await signedIn(p, sub);
      expect(await whileIssuing(user, { login }, disable(sub))).toBe("waiting");
      const again = account();
      const { user: other } = await signedIn(p, again);
      expect(await whileIssuing(other, fromAssertion(), disable(again))).toBe("waiting");
    },
    T,
  );

  it(
    "from an assertion, makes a sign-out of the account wait: its lock is held shared",
    async () => {
      const p = provider();
      const sub = account();
      const { user } = await signedIn(p, sub);
      const signOut = (second: ControlDb) =>
        second.write((tx) =>
          tx.query("SELECT pg_advisory_xact_lock($1)", [accountLockKey(TEST_ISSUER, sub)]),
        );
      expect(await whileIssuing(user, fromAssertion(sid()), signOut)).toBe("waiting");
    },
    T,
  );

  it(
    "from a refresh, makes a disable wait; then not now, until enabled again",
    async () => {
      const p = provider();
      const sub = account();
      const { user } = await signedIn(p, sub);
      const from = { refresh: { grantedAt: iso(clock - 60_000) } };
      expect(await whileIssuing(user, from, disable(sub))).toBe("waiting");
      expect(await sessionCode(issue(p, user, from))).toBe("account_inactive");
      await enableExternalUser(logins, { issuer: TEST_ISSUER, subject: sub });
      expect(await issue(p, user, from)).toMatch(/^sls_/);
    },
    T,
  );

  it(
    "makes a whole tenant's deletion starting wait: the directory row is held, so the session issued comes before the freeze",
    async () => {
      const p = provider();
      const { user, login } = await signedIn(p, account());
      const starting = (second: ControlDb) =>
        second.write((tx) =>
          tx.query(
            `UPDATE tenants SET state = 'deleting', deletion = 'td_${"W".repeat(26)}',
               deletion_started_at = $2, deletion_due_at = $2, deletion_prior = 'active'
             WHERE owner = $1`,
            [user, iso(clock)],
          ),
        );
      expect(await whileIssuing(user, { login }, starting)).toBe("waiting");
      expect(await sessionsOf(user)).toBe(1);
    },
    T,
  );

  it(
    "makes a removal of the login wait: the login's row is held",
    async () => {
      const p = provider();
      const { user, login } = await signedIn(p, account());
      const removing = (second: ControlDb) =>
        second.write((tx) => tx.query("DELETE FROM external_logins WHERE id = $1", [login]));
      expect(await whileIssuing(user, { login }, removing)).toBe("waiting");
    },
    T,
  );
});

// The upgrade from format 1 (02-architecture §8 «The control database's upgrade»): the ended sessions' table, the
// jtis kept given the identity assertions' prefix, every web login deleted, `sid` then required.
describe("the external login's tables upgraded from format 1", () => {
  it(
    "keeps the jtis under the assertions' prefix, deletes the web logins, and requires sid",
    async () => {
      const fresh = await testBackend().open(
        { kind: "pglite", dir: join(root, "upgrade-from-1") },
        { create: true },
      );
      try {
        await initControlPlane(fresh);
        await initExternalLogin(fresh);
        // As format 1 left them.
        await fresh.write((tx) =>
          tx.exec(`DROP TABLE external_ended;
            ALTER TABLE external_states DROP COLUMN client_id;
            ALTER TABLE external_logins DROP COLUMN created_at, DROP COLUMN auth_time, DROP COLUMN email;
            ALTER TABLE external_logins ALTER COLUMN sid DROP NOT NULL;
            UPDATE control_meta SET value = '1' WHERE key = 'external_format';
            INSERT INTO external_users (issuer, subject, user_id, state)
              VALUES ('https://platform.example', 'acct_1', 'u_${"1".repeat(26)}', 'active');
            INSERT INTO external_logins (id, cookie_hash, user_id, sid, name, expires_at)
              VALUES ('l-1', 'h-1', 'u_${"1".repeat(26)}', NULL, NULL, '2099-01-01T00:00:00.000Z');
            INSERT INTO external_jti (issuer, jti, expires_at)
              VALUES ('https://platform.example', 'j-1', '2099-01-01T00:00:00.000Z');`),
        );
        const told: unknown[] = [];
        await upgradeTables(fresh, [EXTERNAL_TABLES], { onEvent: (e) => told.push(e) });
        expect(told).toContainEqual({
          event: "control_upgrade_step",
          tables: "external",
          step: "1->2",
          counts: { logins_deleted: 1 },
        });
        const rows = async (sql: string) =>
          (await fresh.read((tx) => tx.query<Record<string, unknown>>(sql))).rows;
        expect(await rows("SELECT jti FROM external_jti")).toEqual([
          { jti: `${ASSERTION_JTI}j-1` },
        ]);
        expect(await rows("SELECT id FROM external_logins")).toEqual([]);
        expect(await rows("SELECT count(*)::int AS n FROM external_ended")).toEqual([{ n: 0 }]);
        await expect(
          fresh.write((tx) =>
            tx.query(
              `INSERT INTO external_logins (id, cookie_hash, user_id, sid, expires_at)
                 VALUES ('l-2', 'h-2', 'u_${"1".repeat(26)}', NULL, '2099-01-01T00:00:00.000Z')`,
            ),
          ),
        ).rejects.toThrow();
      } finally {
        await fresh.close();
      }
    },
    T,
  );
});

// The upgrade from format 2 (02-architecture §8 «The control database's upgrade»): the states' client column, empty
// in the states already kept, which still sign in.
describe("the external login's tables upgraded from format 2", () => {
  it(
    "adds the states' client, empty in a state begun before, which still signs in",
    async () => {
      const fresh = await testBackend().open(
        { kind: "pglite", dir: join(root, "upgrade-from-2") },
        { create: true },
      );
      try {
        await initControlPlane(fresh);
        await initExternalLogin(fresh);
        // As format 2 left them, with a login begun then.
        await fresh.write((tx) =>
          tx.exec(`ALTER TABLE external_states DROP COLUMN client_id;
            ALTER TABLE external_logins DROP COLUMN created_at, DROP COLUMN auth_time, DROP COLUMN email;
            UPDATE control_meta SET value = '2' WHERE key = 'external_format';`),
        );
        await fresh.write((tx) =>
          tx.query(
            `INSERT INTO external_states (state_hash, secret_hash, return_to, expires_at)
               VALUES ($1, $2, $3, $4)`,
            [hash("old-state"), hash("old-secret"), TO, new Date(clock + 60_000).toISOString()],
          ),
        );
        await expect(openExternalLogin(fresh)).rejects.toMatchObject({
          code: "external_format_old",
        });
        const told: unknown[] = [];
        await upgradeTables(fresh, [EXTERNAL_TABLES], { onEvent: (e) => told.push(e) });
        expect(told).toContainEqual({
          event: "control_upgrade_step",
          tables: "external",
          step: "2->3",
          counts: {},
        });
        const rows = await fresh.read((tx) =>
          tx.query<Record<string, unknown>>("SELECT client_id, return_to FROM external_states"),
        );
        expect(rows.rows).toEqual([{ client_id: null, return_to: TO }]);
        const opened = await openExternalLogin(fresh);
        const q = provider(opened);
        expect(await askClient(q, clientToken("old-state"))).toEqual({ status: 200, json: {} });
        secrets.set("old-state", "old-secret");
        const r = await callback(q, {
          state: "old-state",
          assertion: authorizeFor("old-state", account()),
        });
        expect(r?.kind).toBe("redirect");
      } finally {
        await fresh.close();
      }
    },
    T,
  );
});

// Which OAuth client started a login (05-surfaces §15 «The client that started a login»; 02-architecture §12): the
// platform's server posts a client token naming the login's state; the answer is the client the
// authorization request named, or `{}` for a state unknown, expired or naming none, alike; the
// state is not taken; a token is used once, and one that does not check is 400.
describe("the client that started a login", () => {
  it(
    "is the one the authorization request named, and the state still signs in after",
    async () => {
      const p = provider();
      const state = await begin(p, "https://app.example/client.json");
      expect(await askClient(p, clientToken(state))).toEqual({
        status: 200,
        json: { client_id: "https://app.example/client.json" },
      });
      // Asked again with a new token: the state was not taken.
      expect(await askClient(p, clientToken(state))).toEqual({
        status: 200,
        json: { client_id: "https://app.example/client.json" },
      });
      const r = await callback(p, { state, assertion: authorizeFor(state, account()) });
      expect(r?.kind).toBe("redirect");
      // Taken by the return, it is unknown.
      expect(await askClient(p, clientToken(state))).toEqual({ status: 200, json: {} });
    },
    T,
  );

  it(
    "is the asked state's own client, with other logins live at once",
    async () => {
      const p = provider();
      const a = await begin(p, "https://a.example/client.json");
      const b = await begin(p, "https://b.example/client.json");
      const none = await begin(p);
      // Asked crosswise, in an order unlike the one they began in.
      expect(await askClient(p, clientToken(none))).toEqual({ status: 200, json: {} });
      expect(await askClient(p, clientToken(b))).toEqual({
        status: 200,
        json: { client_id: "https://b.example/client.json" },
      });
      expect(await askClient(p, clientToken(a))).toEqual({
        status: 200,
        json: { client_id: "https://a.example/client.json" },
      });
      expect(await askClient(p, clientToken(none))).toEqual({ status: 200, json: {} });
    },
    T,
  );

  it(
    "is {} alike for a login naming none, a state unknown, and one expired",
    async () => {
      const p = provider();
      const none = await begin(p);
      expect(await askClient(p, clientToken(none))).toEqual({ status: 200, json: {} });
      expect(await askClient(p, clientToken("no-such-state"))).toEqual({ status: 200, json: {} });
      const named = await begin(p, "saveslot-cli");
      clock += 10 * 60_000;
      try {
        expect(await askClient(p, clientToken(named))).toEqual({ status: 200, json: {} });
      } finally {
        clock -= 10 * 60_000;
      }
    },
    T,
  );

  it(
    "takes a token once, kept apart from the other kinds' jtis",
    async () => {
      const p = provider();
      const state = await begin(p, "saveslot-cli");
      const token = clientToken(state);
      expect(await askClient(p, token)).toMatchObject({ status: 200 });
      expect(await askClient(p, token)).toEqual({
        status: 400,
        json: { error: "invalid_request" },
      });
      // A client token whose jti an assertion used already is taken: each kind has its prefix.
      const jti = "shared-jti-1";
      await provider().acceptAssertion(
        sessionFor(account(), (c) => ({ ...c, jti })),
        "198.51.100.9",
      );
      expect(
        await askClient(
          p,
          clientToken(state, (c) => ({ ...c, jti })),
        ),
      ).toMatchObject({
        status: 200,
        json: { client_id: "saveslot-cli" },
      });
    },
    T,
  );

  it(
    "refuses, as 400 and touching nothing, a token that does not check, none, or two",
    async () => {
      const p = provider();
      const state = await begin(p, "saveslot-cli");
      const invalid = { status: 400, json: { error: "invalid_request" } };
      expect(await askClient(p, authorizeFor(state, account()))).toEqual(invalid);
      expect(await askClient(p, signAssertion(LOGOUT_HEADER, goodLogoutClaims(clock)))).toEqual(
        invalid,
      );
      expect(
        await askClient(p, signAssertion(GOOD_HEADER, goodClientClaims(clock, state), OTHER_KEY)),
      ).toEqual(invalid);
      // From another issuer, or for another audience: the server's own settings are what it checks.
      expect(
        await askClient(
          p,
          clientToken(state, (c) => ({ ...c, iss: "https://other.example" })),
        ),
      ).toEqual(invalid);
      expect(
        await askClient(
          p,
          clientToken(state, (c) => ({ ...c, aud: "https://other.example" })),
        ),
      ).toEqual(invalid);
      expect(await askClient(p, undefined)).toEqual(invalid);
      expect(await askClient(p, "")).toEqual(invalid);
      const both = clientToken(state);
      const r = await p.handle(
        request({
          method: "POST",
          path: CLIENT_PATH,
          form: new Map([["client_token", both]]),
          formRepeated: new Set(["client_token"]),
        }),
      );
      expect(r).toMatchObject(invalid);
      expect(await p.handle(request({ method: "GET", path: CLIENT_PATH }))).toEqual({
        kind: "status",
        status: 405,
        headers: [["allow", "POST"]],
      });
      // None of these used the jti of the token refused for being two.
      expect(await askClient(p, both)).toMatchObject({ status: 200 });
    },
    T,
  );

  it(
    "a database that fails answers 503 with Retry-After, logged with its SQLSTATE, and its jti is not taken",
    async () => {
      const logged: [string, Readonly<Record<string, string>>][] = [];
      const failing: ControlDb = {
        read: (fn) => db.read(fn),
        write: () => Promise.reject(Object.assign(new Error("gone"), { sqlState: "08006" })),
      };
      const asking = (l: ExternalLogins) =>
        new ExternalIdentity({
          logins: l,
          config,
          control: cp,
          backend,
          cell: CELL,
          cells: new Set([CELL]),
          now: () => clock,
          makeTenantForTests: registerOnly,
          log: (event, fields) => logged.push([event, fields]),
        });
      const state = await begin(provider(), "saveslot-cli");
      const token = clientToken(state);
      const r = await asking(ExternalLogins.over(failing)).handle(
        request({ method: "POST", path: CLIENT_PATH, form: new Map([["client_token", token]]) }),
      );
      expect(r).toEqual({ kind: "status", status: 503, headers: [["retry-after", "1"]] });
      expect(logged).toEqual([["external_client_failed", { error: "Error", sql_state: "08006" }]]);
      // Nothing committed: the same token, sent again once the database is back, is answered.
      expect(await askClient(asking(logins), token)).toEqual({
        status: 200,
        json: { client_id: "saveslot-cli" },
      });
    },
    T,
  );
});

// The platform's sign-out (05-surfaces §15 «Platform sign-out»; 02-architecture §12 «Signing out»): a logout
// token posted as a form; with `sid`, that platform session's web logins and user session grants
// end, with `sub` only, all of the account's; either way the session or account is recorded so that
// assertions arriving later make nothing. A token seen before does nothing; an account the server
// does not know is recorded and logged, and no user is made; a failure of the database is a 503 to
// retry.
describe("the platform's sign-out", () => {
  const logged: [string, Readonly<Record<string, string>>][] = [];
  const signingOut = (l: ExternalLogins = logins) =>
    new ExternalIdentity({
      logins: l,
      config,
      control: cp,
      backend,
      cell: CELL,
      cells: new Set([CELL]),
      now: () => clock,
      makeTenantForTests: registerOnly,
      log: (event, fields) => logged.push([event, fields]),
    });

  const post = (p: ExternalIdentity, form: [string, string][] | undefined, method = "POST") =>
    p.handle(
      request({
        method,
        path: LOGOUT_PATH,
        ...(form === undefined
          ? {}
          : {
              form: new Map(form),
              formRepeated: new Set(
                form.map(([k]) => k).filter((k, i, all) => all.indexOf(k) !== i),
              ),
            }),
      }),
    );
  const logoutToken = (
    o: { sub: string; sid?: string },
    edit = (c: Record<string, unknown>) => c,
  ) => signAssertion(LOGOUT_HEADER, edit(goodLogoutClaims(clock, o)));
  const signOut = (p: ExternalIdentity, o: { sub: string; sid?: string }) =>
    post(p, [["logout_token", logoutToken(o)]]);

  const answer = (r: IdentityResponse | undefined) =>
    r?.kind === "status" ? { status: r.status, body: r.json } : undefined;

  /** A login of `sub` under platform session `sid`, and a user session grant made under it. */
  async function loginWithGrant(p: ExternalIdentity, sub: string, s: string) {
    const state = await begin(p);
    const r = await callback(p, {
      state,
      assertion: authorizeFor(state, sub, (c) => ({ ...c, sid: s })),
    });
    const cookie = cookieOf(r, LOGIN);
    const who = await current(p, cookie);
    if (who === undefined) throw new Error("not signed in");
    const grant = `g_${randomCrockford(16)}`;
    const tenant = (await cp.tenantOf(who.user))?.id as TenantId;
    await db.write((tx) =>
      tx.query(
        `INSERT INTO oauth_grants (id, kind, principal, tenant, client_id, resource, created_at,
             login, login_sid)
           VALUES ($1, 'session', $2, $3, 'saveslot-cli', $4, $5, $6, $7)`,
        [grant, who.user, tenant, TEST_AUDIENCE, iso(clock), who.session, s],
      ),
    );
    await p.issueUserSession(who.user, {
      from: { login: who.session },
      grant,
      expiresAt: LATER,
      now: iso(clock),
    });
    return { user: who.user, cookie, grant };
  }

  const voided = async (grant: string) =>
    (
      await db.read((tx) =>
        tx.query<{ voided: boolean; creds: number }>(
          `SELECT voided_at IS NOT NULL AS voided,
                  (SELECT count(*)::int FROM credentials WHERE grant_id = $1) AS creds
             FROM oauth_grants WHERE id = $1`,
          [grant],
        ),
      )
    ).rows[0];

  const endedRows = async (value: string) =>
    (
      await db.read((tx) =>
        tx.query<{ kind: string; ended_at: string; keep_until: string }>(
          "SELECT kind, ended_at, keep_until FROM external_ended WHERE issuer = $1 AND value = $2",
          [TEST_ISSUER, value],
        ),
      )
    ).rows;

  it(
    "of this browser's login (endLogin): that login and what it issued end, not another's; the platform session goes on",
    async () => {
      const p = signingOut();
      const sub = account();
      const s1 = sid();
      const one = await loginWithGrant(p, sub, s1);
      const two = await loginWithGrant(p, sub, s1);
      const cleared = await p.endLogin(
        request({ cookies: new Map([[LOGIN, one.cookie as string]]) }),
      );
      expect(cleared).toEqual([
        { name: LOGIN, value: "", maxAgeSeconds: 0, path: "/", secure: true },
      ]);
      expect(await current(p, one.cookie)).toBeUndefined();
      expect((await current(p, two.cookie))?.user).toBe(one.user);
      expect(await voided(one.grant)).toEqual({ voided: true, creds: 0 });
      expect(await voided(two.grant)).toEqual({ voided: false, creds: 1 });
      // Nothing recorded as ended: a new sign-in of that platform session is taken.
      expect(await endedRows(s1)).toEqual([]);
      const state = await begin(p);
      const again = await callback(p, {
        state,
        assertion: authorizeFor(state, sub, (c) => ({ ...c, sid: s1 })),
      });
      expect((await current(p, cookieOf(again, LOGIN)))?.user).toBe(one.user);
      // A browser with no login, or one ended already: only the cookie cleared.
      expect(await p.endLogin(request({}))).toEqual(cleared);
      expect(
        await p.endLogin(request({ cookies: new Map([[LOGIN, one.cookie as string]]) })),
      ).toEqual(cleared);
    },
    T,
  );

  it(
    "of a platform session: that session's logins and user sessions end, not another's; it is recorded",
    async () => {
      const p = signingOut();
      const sub = account();
      const [s1, s2] = [sid(), sid()];
      const one = await loginWithGrant(p, sub, s1);
      const two = await loginWithGrant(p, sub, s2);
      expect(answer(await signOut(p, { sub, sid: s1 }))).toEqual({ status: 200, body: undefined });
      expect(await current(p, one.cookie)).toBeUndefined();
      expect((await current(p, two.cookie))?.user).toBe(one.user);
      expect(await voided(one.grant)).toEqual({ voided: true, creds: 0 });
      expect(await voided(two.grant)).toEqual({ voided: false, creds: 1 });
      expect(await endedRows(s1)).toEqual([
        { kind: "sid", ended_at: iso(clock), keep_until: iso(clock + 150_000) },
      ]);
    },
    T,
  );

  it(
    "an account disabled: every login and user session of it ends as with a sign-out of the account, another's go on; one a version before disabled is ended when enabled",
    async () => {
      const p = signingOut();
      const [sub, other] = [account(), account()];
      const at = { issuer: TEST_ISSUER, subject: sub, now: iso(clock) };
      const one = await loginWithGrant(p, sub, sid());
      const two = await loginWithGrant(p, sub, sid());
      const apart = await loginWithGrant(p, other, sid());
      expect(await disableExternalUser(logins, at)).toEqual({ webSessions: 0, userSessions: 2 });
      expect(await disableExternalUser(logins, at)).toEqual({ webSessions: 0, userSessions: 0 });
      await enableExternalUser(logins, at);
      expect(await current(p, one.cookie)).toBeUndefined();
      for (const x of [one, two]) expect(await voided(x.grant)).toEqual({ voided: true, creds: 0 });
      expect((await current(p, apart.cookie))?.user).toBe(apart.user);
      expect(await voided(apart.grant)).toEqual({ voided: false, creds: 1 });

      const old = await loginWithGrant(p, sub, sid());
      await db.write((tx) =>
        tx.query("UPDATE external_users SET state = 'disabled' WHERE subject = $1", [sub]),
      );
      await enableExternalUser(logins, at);
      expect(await current(p, old.cookie)).toBeUndefined();
      expect(await voided(old.grant)).toEqual({ voided: true, creds: 0 });
    },
    T,
  );

  it(
    "of an account: all its logins and user sessions end, disabled or not; the account is recorded",
    async () => {
      const p = signingOut();
      const sub = account();
      const one = await loginWithGrant(p, sub, sid());
      const two = await loginWithGrant(p, sub, sid());
      await disableExternalUser(logins, { issuer: TEST_ISSUER, subject: sub });
      expect(answer(await signOut(p, { sub }))).toEqual({ status: 200, body: undefined });
      await enableExternalUser(logins, { issuer: TEST_ISSUER, subject: sub });
      expect(await current(p, one.cookie)).toBeUndefined();
      expect(await current(p, two.cookie)).toBeUndefined();
      expect(await voided(one.grant)).toEqual({ voided: true, creds: 0 });
      expect(await voided(two.grant)).toEqual({ voided: true, creds: 0 });
      expect((await endedRows(sub)).map((r) => r.kind)).toEqual(["sub"]);
    },
    T,
  );

  it(
    "a token seen before does nothing; the same account again keeps the later end",
    async () => {
      const p = signingOut();
      const sub = account();
      const token = logoutToken({ sub });
      expect(answer(await post(p, [["logout_token", token]]))?.status).toBe(200);
      // Signed in again after the account's end and the skew: the replayed token leaves it.
      clock += 31_000;
      try {
        const again = await loginWithGrant(p, sub, sid());
        expect(answer(await post(p, [["logout_token", token]]))?.status).toBe(200);
        expect((await current(p, again.cookie))?.user).toBe(again.user);
        expect(await voided(again.grant)).toEqual({ voided: false, creds: 1 });
        // A new token for the account: its end moves to now.
        expect(answer(await signOut(p, { sub }))?.status).toBe(200);
        expect(await endedRows(sub)).toEqual([
          { kind: "sub", ended_at: iso(clock), keep_until: iso(clock + 150_000) },
        ]);
        expect(await current(p, again.cookie)).toBeUndefined();
      } finally {
        clock -= 31_000;
      }
      // One that arrives with an older clock does not move the end back.
      expect(answer(await signOut(p, { sub }))?.status).toBe(200);
      expect((await endedRows(sub))[0]?.ended_at).toBe(iso(clock + 31_000));
    },
    T,
  );

  it(
    "of an account the server does not know: recorded and logged with its issuer only, no user made",
    async () => {
      const p = signingOut();
      const sub = account();
      logged.length = 0;
      const s = sid();
      expect(answer(await signOut(p, { sub, sid: s }))?.status).toBe(200);
      expect(logged).toEqual([["external_logout_unknown_account", { issuer: TEST_ISSUER }]]);
      expect((await listExternalUsers(logins)).map((u) => u.subject)).not.toContain(sub);
      expect((await endedRows(s)).map((r) => r.kind)).toEqual(["sid"]);
    },
    T,
  );

  it(
    "takes only a POST with exactly one logout token that checks: 405, else 400 invalid_request",
    async () => {
      const p = signingOut();
      const sub = account();
      const bad = { status: 400, body: { error: "invalid_request" } };
      expect(answer(await post(p, undefined, "GET"))).toMatchObject({ status: 405 });
      expect(answer(await post(p, undefined))).toEqual(bad);
      expect(answer(await post(p, []))).toEqual(bad);
      expect(answer(await post(p, [["logout_token", ""]]))).toEqual(bad);
      const token = logoutToken({ sub });
      expect(
        answer(
          await post(p, [
            ["logout_token", token],
            ["logout_token", token],
          ]),
        ),
      ).toEqual(bad);
      // An identity assertion is not a logout token; nor is a token without its event.
      expect(answer(await post(p, [["logout_token", sessionFor(sub)]]))).toEqual(bad);
      expect(
        answer(await post(p, [["logout_token", logoutToken({ sub }, ({ events: _, ...c }) => c)]])),
      ).toEqual(bad);
      // Nothing of the refused ones was recorded.
      expect(await endedRows(sub)).toEqual([]);
      // Other fields are not read.
      expect(
        answer(
          await post(p, [
            ["logout_token", token],
            ["other", "x"],
          ]),
        )?.status,
      ).toBe(200);
    },
    T,
  );

  it(
    "a database that fails answers 503 with Retry-After, and nothing is recorded",
    async () => {
      const failing: ControlDb = {
        read: (fn) => db.read(fn),
        write: () => Promise.reject(Object.assign(new Error("gone"), { sqlState: "08006" })),
      };
      const p = signingOut(ExternalLogins.over(failing));
      const sub = account();
      logged.length = 0;
      const r = await signOut(p, { sub });
      expect(r?.kind === "status" && r.status).toBe(503);
      expect(r?.headers).toContainEqual(["retry-after", "1"]);
      // Logged with its SQLSTATE: a failure that is not transient, which the platform would retry
      // without end, can be told from one that is.
      expect(logged).toEqual([["external_logout_failed", { error: "Error", sql_state: "08006" }]]);
      expect(await endedRows(sub)).toEqual([]);
    },
    T,
  );

  it(
    "a failure inside its transaction commits nothing, its jti included: the same token sent again takes effect",
    async () => {
      const p = signingOut();
      const sub = account();
      const s = sid();
      const one = await loginWithGrant(p, sub, s);
      // The statement that records the end fails, after the jti's insert in the same transaction.
      const failing: ControlDb = {
        read: (fn) => db.read(fn),
        write: (fn) =>
          db.write((tx) =>
            fn({
              exec: (sql) => tx.exec(sql),
              query: (sql, params) =>
                sql.includes("INSERT INTO external_ended")
                  ? Promise.reject(
                      Object.assign(new Error("could not serialize access"), { sqlState: "40001" }),
                    )
                  : tx.query(sql, params),
            }),
          ),
      };
      const jti = `logout-failed-midway-${sid()}`;
      const token = logoutToken({ sub, sid: s }, (c) => ({ ...c, jti }));
      const r = await post(signingOut(ExternalLogins.over(failing)), [["logout_token", token]]);
      expect(r?.kind === "status" && r.status).toBe(503);
      const kept = await db.read((tx) =>
        tx.query("SELECT 1 FROM external_jti WHERE issuer = $1 AND jti LIKE $2", [
          TEST_ISSUER,
          `%${jti}`,
        ]),
      );
      expect(kept.rows).toEqual([]);
      expect((await current(p, one.cookie))?.user).toBe(one.user);
      expect(await voided(one.grant)).toEqual({ voided: false, creds: 1 });
      // Sent again, as the platform does after a 503: it takes effect.
      expect(answer(await post(p, [["logout_token", token]]))?.status).toBe(200);
      expect(await current(p, one.cookie)).toBeUndefined();
      expect(await voided(one.grant)).toEqual({ voided: true, creds: 0 });
    },
    T,
  );

  it(
    "a logout token and an identity assertion with the same jti do not use up each other's",
    async () => {
      const p = signingOut();
      // An assertion's jti first, then a sign-out's of the same value: the sign-out takes effect.
      const sub = account();
      const s = sid();
      const shared = `jti-of-both-kinds-${sid()}`;
      const state = await begin(p);
      const r = await callback(p, {
        state,
        assertion: authorizeFor(state, sub, (c) => ({ ...c, sid: s, jti: shared })),
      });
      const login = cookieOf(r, LOGIN);
      expect(login).toBeDefined();
      const out = logoutToken({ sub, sid: s }, (c) => ({ ...c, jti: shared }));
      expect(answer(await post(p, [["logout_token", out]]))?.status).toBe(200);
      expect(await current(p, login)).toBeUndefined();
      // A sign-out's jti first, then an assertion's of the same value: the assertion is taken.
      const other = account();
      const first = `jti-of-both-kinds-${sid()}`;
      const gone = logoutToken({ sub: account() }, (c) => ({ ...c, jti: first }));
      expect(answer(await post(p, [["logout_token", gone]]))?.status).toBe(200);
      const again = await begin(p);
      const taken = await callback(p, {
        state: again,
        assertion: authorizeFor(again, other, (c) => ({ ...c, jti: first })),
      });
      expect(cookieOf(taken, LOGIN)).toBeDefined();
    },
    T,
  );

  // A sign-out and what it races, on two connections (02-architecture §12 «Lock order», «退出之后才到的
  // 声明»; the decision record's "how it is verified"): each side stopped inside its transaction at a
  // statement, with the locks it took before it held. PGlite has one connection to a database.
  describe.runIf(TEST_BACKEND === "postgres")("racing other writes", () => {
    /** `on`, its write transactions held before the first statement that has `at`, until released. */
    function pausing(on: ControlDb, at: string) {
      let reached!: () => void;
      const there = new Promise<void>((resolve) => {
        reached = resolve;
      });
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const db: ControlDb = {
        read: (fn) => on.read(fn),
        write: (fn) =>
          on.write((tx) =>
            fn({
              exec: (sql) => tx.exec(sql),
              query: async (sql, params) => {
                if (sql.includes(at)) {
                  reached();
                  await held;
                }
                return tx.query(sql, params);
              },
            }),
          ),
      };
      return { db, there, release };
    }

    /** Whether `p` was still under way half a second in. */
    const firstOf = (p: Promise<unknown>) =>
      Promise.race([
        p.then(
          () => "done",
          () => "done",
        ),
        new Promise((resolve) => setTimeout(() => resolve("waiting"), 500)),
      ]);

    /** The statements each side stops before: just after its first lock, or with all of them. */
    const SIGN_OUT_FIRST_LOCK = "FROM external_users WHERE issuer = $1 AND subject = $2";
    const SIGN_OUT_LOCKED = "INSERT INTO external_ended";
    const CALLBACK_LOCKED = "INSERT INTO external_logins";
    const ISSUE_FIRST_LOCK = "SELECT state FROM external_users WHERE user_id = $1 FOR SHARE";

    /** A sign-out of `o` on a second connection, stopped before `at`; then let go by `release`. */
    async function signOutHeld(o: { sub: string; sid?: string }, at: string) {
      const second = await secondConnection(join(root, "control"));
      const p = pausing(second, at);
      const answer = signOut(signingOut(ExternalLogins.over(p.db)), o);
      await p.there;
      return {
        answer,
        release: async () => {
          p.release();
          try {
            return await answer;
          } finally {
            await second.close();
          }
        },
      };
    }

    /** A user session grant of `user`'s under platform session `s`, as the console makes one. */
    async function consoleGrant(user: UserId, s: string): Promise<string> {
      const grant = `g_${randomCrockford(16)}`;
      const tenant = (await cp.tenantOf(user))?.id as TenantId;
      await db.write((tx) =>
        tx.query(
          `INSERT INTO oauth_grants (id, kind, principal, tenant, client_id, resource, created_at,
               login_sid)
             VALUES ($1, 'session', $2, $3, 'saveslot-console', $4, $5, $6)`,
          [grant, user, tenant, TEST_AUDIENCE, iso(clock), s],
        ),
      );
      return grant;
    }

    const issueUnder = (
      p: ExternalIdentity,
      user: UserId,
      from: Parameters<ExternalIdentity["issueUserSession"]>[1]["from"],
      grant: string,
    ) => p.issueUserSession(user, { from, grant, expiresAt: LATER, now: iso(clock) });

    it(
      "a callback under way: the sign-out of its session waits, then ends the login it wrote",
      async () => {
        const sub = account();
        await signedIn(provider(), sub);
        const s = sid();
        const c = pausing(db, CALLBACK_LOCKED);
        const p = signingOut(ExternalLogins.over(c.db));
        const state = await begin(p);
        const calling = callback(p, {
          state,
          assertion: authorizeFor(state, sub, (x) => ({ ...x, sid: s })),
        });
        await c.there;
        const second = await secondConnection(join(root, "control"));
        try {
          const out = signOut(signingOut(ExternalLogins.over(second)), { sub, sid: s });
          expect(await firstOf(out)).toBe("waiting");
          c.release();
          const login = cookieOf(await calling, LOGIN);
          expect(answer(await out)?.status).toBe(200);
          expect(login).toBeDefined();
          expect(await current(signingOut(), login)).toBeUndefined();
        } finally {
          c.release();
          await second.close();
        }
      },
      T,
    );

    it(
      "an account never seen: its first callback and its first console session wait for a sign-out under way, and leave no login or session",
      async () => {
        const p = signingOut();
        // The callback.
        const sub = account();
        const s = sid();
        const out = await signOutHeld({ sub, sid: s }, SIGN_OUT_LOCKED);
        const state = await begin(p);
        const calling = callback(p, {
          state,
          assertion: authorizeFor(state, sub, (x) => ({ ...x, sid: s })),
        });
        expect(await firstOf(calling)).toBe("waiting");
        expect(answer(await out.release())?.status).toBe(200);
        const r = await calling;
        expect(status(r)).toBe(400);
        expect(cookieOf(r, LOGIN)).toBeUndefined();
        // The console's session: the assertion taken (its user made), the session not issued.
        const other = account();
        const s2 = sid();
        const out2 = await signOutHeld({ sub: other, sid: s2 }, SIGN_OUT_LOCKED);
        const accepted = await p.acceptAssertion(
          sessionFor(other, (x) => ({ ...x, sid: s2 })),
          "198.51.100.30",
        );
        if (accepted === undefined)
          throw new Error("the assertion was refused before the sign-out");
        const grant = await consoleGrant(accepted.user, s2);
        const issuing = issueUnder(p, accepted.user, fromAssertion(s2), grant);
        expect(await firstOf(issuing)).toBe("waiting");
        expect(answer(await out2.release())?.status).toBe(200);
        expect(await sessionCode(issuing)).toBe("login_ended");
        expect(await sessionsOf(accepted.user)).toBe(0);
      },
      T,
    );

    it(
      "a sign-out and a console session each holding its first lock: no deadlock, no session left, either way round",
      async () => {
        const p = signingOut();
        // The sign-out first.
        const sub = account();
        const { user } = await signedIn(p, sub);
        const s = sid();
        const grant = await consoleGrant(user, s);
        const out = await signOutHeld({ sub, sid: s }, SIGN_OUT_FIRST_LOCK);
        const issuing = issueUnder(p, user, fromAssertion(s), grant);
        expect(await firstOf(issuing)).toBe("waiting");
        expect(answer(await out.release())?.status).toBe(200);
        expect(await sessionCode(issuing)).toBe("login_ended");
        expect(await sessionsOf(user)).toBe(0);
        // The session first.
        const sub2 = account();
        const two = await signedIn(p, sub2);
        const s2 = sid();
        const grant2 = await consoleGrant(two.user, s2);
        const i = pausing(db, ISSUE_FIRST_LOCK);
        const held = issueUnder(
          signingOut(ExternalLogins.over(i.db)),
          two.user,
          fromAssertion(s2),
          grant2,
        );
        await i.there;
        const second = await secondConnection(join(root, "control"));
        try {
          const out2 = signOut(signingOut(ExternalLogins.over(second)), { sub: sub2, sid: s2 });
          expect(await firstOf(out2)).toBe("waiting");
          i.release();
          expect(await held).toMatch(/^sls_/);
          expect(answer(await out2)?.status).toBe(200);
          expect(await sessionsOf(two.user)).toBe(0);
        } finally {
          i.release();
          await second.close();
        }
      },
      T,
    );

    it(
      "a session from a refresh waits for a sign-out holding the account's row, and is not issued",
      async () => {
        const p = signingOut();
        const sub = account();
        const { user } = await signedIn(p, sub);
        const grant = await consoleGrant(user, sid());
        const out = await signOutHeld({ sub }, SIGN_OUT_LOCKED);
        const issuing = issueUnder(p, user, { refresh: { grantedAt: iso(clock - 60_000) } }, grant);
        expect(await firstOf(issuing)).toBe("waiting");
        expect(answer(await out.release())?.status).toBe(200);
        expect(await sessionCode(issuing)).toBe("login_ended");
        expect(await sessionsOf(user)).toBe(0);
      },
      T,
    );
  });
});

describe("beginLogin handoff parameters", () => {
  it(
    "forwards prompt=login and a validated login_hint, and drops invalid hints",
    async () => {
      const p = provider();
      const plain = await p.beginLogin(request({}), "/oauth/authorize?state=a");
      expect(plain.kind).toBe("redirect");
      if (plain.kind !== "redirect") throw new Error("expected redirect");
      const plainUrl = new URL(plain.location);
      expect(plainUrl.searchParams.get("state")).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(plainUrl.searchParams.has("prompt")).toBe(false);
      expect(plainUrl.searchParams.has("login_hint")).toBe(false);

      const withBoth = await p.beginLogin(request({}), "/oauth/authorize?state=b", {
        promptLogin: true,
        loginHint: "  sam@example.com  ",
      });
      expect(withBoth.kind).toBe("redirect");
      if (withBoth.kind !== "redirect") throw new Error("expected redirect");
      const bothUrl = new URL(withBoth.location);
      expect(bothUrl.searchParams.get("state")).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(bothUrl.searchParams.get("prompt")).toBe("login");
      expect(bothUrl.searchParams.get("login_hint")).toBe("sam@example.com");

      for (const bad of ["", "   ", "x".repeat(129), "a\nb", "a\u2028b", "a\u202eb"]) {
        const r = await p.beginLogin(request({}), "/oauth/authorize?state=c", {
          loginHint: bad,
        });
        expect(r.kind).toBe("redirect");
        if (r.kind !== "redirect") throw new Error("expected redirect");
        expect(new URL(r.location).searchParams.has("login_hint")).toBe(false);
      }
    },
    T,
  );
});

// The viewer's redemption of a one-time code runs in `inLogin` (13-web-viewer/02-sessions §2.1
// step 3; 02-architecture «Lock order»): the account's row and the login's locked shared, the
// login's platform session read from the row locked.
describe("inLogin", () => {
  const NOW = new Date(START).toISOString();
  const later = new Date(START + 3600_000).toISOString();
  async function userWithLogin(state: "active" | "disabled", expires: string, name?: string) {
    const user = `u_${randomCrockford(26)}` as UserId;
    const login = `l-${randomCrockford(16)}`;
    await db.write(async (tx) => {
      await tx.query(
        "INSERT INTO external_users (issuer, subject, user_id, state) VALUES ($1, $2, $3, $4)",
        [TEST_ISSUER, account(), user, state],
      );
      await tx.query(
        "INSERT INTO external_logins (id, cookie_hash, user_id, sid, name, expires_at) VALUES ($1, $2, $3, $4, $5, $6)",
        [login, `h-${login}`, user, `sid-${login}`, name ?? null, expires],
      );
    });
    return { user, login };
  }
  const code = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      if (e instanceof UserSessionError) return e.code;
      throw e;
    }
    return "ran";
  };

  it(
    "runs with the login's platform session, read from its row",
    async () => {
      const u = await userWithLogin("active", later);
      const got = await provider().inLogin(u.user, u.login, NOW, async (_tx, l) => l);
      // No display name given: the account ID, as `currentUser` names it.
      const subject = (
        await db.read((tx) =>
          tx.query<{ subject: string }>("SELECT subject FROM external_users WHERE user_id = $1", [
            u.user,
          ]),
        )
      ).rows[0]?.subject;
      expect(got).toEqual({ sid: `sid-${u.login}`, name: subject, hasAuthTime: false });
      const named = await userWithLogin("active", later, "Robin Example");
      expect(await provider().inLogin(named.user, named.login, NOW, async (_tx, l) => l)).toEqual({
        sid: `sid-${named.login}`,
        name: "Robin Example",
        hasAuthTime: false,
      });
    },
    T,
  );

  it(
    "a login expired or gone, an account unknown: login_ended; an account disabled: account_inactive",
    async () => {
      const expired = await userWithLogin("active", NOW);
      expect(await code(provider().inLogin(expired.user, expired.login, NOW, async () => 1))).toBe(
        "login_ended",
      );
      expect(await code(provider().inLogin(expired.user, "l-nothing", NOW, async () => 1))).toBe(
        "login_ended",
      );
      expect(
        await code(provider().inLogin(`u_${"9".repeat(26)}` as UserId, "l-x", NOW, async () => 1)),
      ).toBe("login_ended");
      const off = await userWithLogin("disabled", later);
      expect(await code(provider().inLogin(off.user, off.login, NOW, async () => 1))).toBe(
        "account_inactive",
      );
    },
    T,
  );

  it(
    "the user's tenant frozen by a whole tenant's deletion: account_inactive, nothing run; withdrawn: run",
    async () => {
      const u = await userWithLogin("active", later);
      await db.write((tx) =>
        tx.query(
          "INSERT INTO tenants (id, owner, cell, database, state) VALUES ($1, $2, 'a', $3, 'active')",
          [`tn_${randomCrockford(26)}`, u.user, `db_${randomCrockford(10).toLowerCase()}`],
        ),
      );
      let ran = 0;
      const run = () => code(provider().inLogin(u.user, u.login, NOW, async () => ++ran));
      await freezeOwner(u.user, true);
      expect(await run()).toBe("account_inactive");
      expect(ran).toBe(0);
      await freezeOwner(u.user, false);
      expect(await run()).toBe("ran");
    },
    T,
  );

  it(
    "endLoginById: that login ended, by its ID, what it issued voided; another login of the user kept",
    async () => {
      const a = await userWithLogin("active", later);
      const second = `l-${randomCrockford(16)}`;
      await db.write((tx) =>
        tx.query(
          "INSERT INTO external_logins (id, cookie_hash, user_id, sid, expires_at) VALUES ($1, $2, $3, $4, $5)",
          [second, `h-${second}`, a.user, `sid-${second}`, later],
        ),
      );
      await provider().endLoginById(a.user, a.login, NOW);
      expect(await code(provider().inLogin(a.user, a.login, NOW, async () => 1))).toBe(
        "login_ended",
      );
      expect(await code(provider().inLogin(a.user, second, NOW, async () => 1))).toBe("ran");
      // Another user's login of that ID is not this user's: nothing of it is touched.
      const b = await userWithLogin("active", later);
      await provider().endLoginById(a.user, b.login, NOW);
      expect(await code(provider().inLogin(b.user, b.login, NOW, async () => 1))).toBe("ran");
    },
    T,
  );
});
