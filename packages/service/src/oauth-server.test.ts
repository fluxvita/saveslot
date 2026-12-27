// The authorization server's tables and its code flow on a real database, on either backend
// (02-architecture §11 «The test matrix»; `pnpm test:postgres` runs this file on PostgreSQL): the tables made
// once; client documents fetched, cached and fetched again; codes issued and redeemed once, with
// every way a redemption is refused; the connection instance registered only when its code is
// redeemed; one-time form tokens. Fictional IDs and clients.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOpsContext, createTenant, type TenantStore } from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { TEST_BACKEND, testBackend } from "../../test-backend/src/index.fixture.ts";
import { secondConnection } from "../../test-backend/src/second-connection.fixture.ts";
import { TableFormatError, upgradeTables } from "./control-tables.ts";
import { sessionsFrom } from "./oauth.fixture.ts";
import { checkAudience } from "./oauth-audience.ts";
import { CLI_CLIENT, ClientError, type FetchedDocument, type OAuthClient } from "./oauth-client.ts";
import {
  CLIENT_FETCH_BOUNDS,
  type ClientFetchBounds,
  ClientFetchLimits,
} from "./oauth-client-limits.ts";
import {
  ACCESS_TOKEN_SECONDS,
  consentScopes,
  issueCode,
  type OAuthDeps,
  redeemCode,
  resolveClient,
  slotChoices,
  TokenError,
} from "./oauth-server.ts";
import {
  EXPIRED_CREDENTIAL_KEPT_SECONDS,
  initOAuthTables,
  OAUTH_FORMAT,
  OAUTH_TABLES,
  OAuthStore,
  openOAuthStore,
  SESSION_GRANT_KEPT_SECONDS,
  voidLoginGrants,
} from "./oauth-store.ts";
import {
  ControlPlaneError,
  initControlPlane,
  type ServerControlPlane,
} from "./server-control-plane.ts";
import { tokenHash } from "./tokens.ts";

const T = 120_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-oauth-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const EXT = "https://saveslot.example";
const TENANT = `tn_${"8".repeat(26)}` as const;
const USER = `u_${"1".repeat(26)}` as const;
const NOW = "2026-11-21T08:00:00.000Z";
const later = (s: number) => new Date(Date.parse(NOW) + s * 1000).toISOString();
const ID = "https://client.example/oauth/client.json";
const SOURCE = "192.0.2.10";
const CLIENT: OAuthClient = {
  id: ID,
  name: "Example Agent",
  host: "client.example",
  redirectUris: ["https://client.example/callback"],
  builtIn: false,
};
const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
/** The login codes are consented under, and the logins still going (ID to user). */
const LOGIN = "login-1";
const logins = new Map<string, typeof USER>();
/** Users whose account is there but not active. */
const inactive = new Set<typeof USER>();

let control: TenantStore;
let controlPlane: ServerControlPlane;
let oauth: OAuthStore;
let tenant: TenantStore;
beforeAll(async () => {
  control = await testBackend().open(
    { kind: "pglite", dir: join(root, "control") },
    { create: true },
  );
  controlPlane = await initControlPlane(control);
  await initOAuthTables(control);
  oauth = await openOAuthStore(control);
  await control.write((tx) =>
    tx.query(
      "INSERT INTO tenants (id, owner, cell, database, state) VALUES ($1, $2, 'c1', 'd1', 'active')",
      [TENANT, USER],
    ),
  );
  tenant = await testBackend().open(
    { kind: "pglite", dir: join(root, "tenant") },
    { create: true },
  );
  await createTenant(
    tenant,
    createOpsContext({
      tenant: TENANT,
      actor: USER,
      trigger: null,
      task: null,
      visibility: { kind: "all" },
      idempotency_window: 600_000,
      idempotency_key_window: 86_400_000,
      now: NOW,
      confirmation: null,
    }),
  );
}, T);
afterAll(async () => {
  await tenant?.close();
  await control?.close();
}, T);

let fetches: URL[] = [];
let served: FetchedDocument;
const store = () => oauth;
const cp = () => controlPlane;

beforeEach(async () => {
  fetches = [];
  logins.clear();
  logins.set(LOGIN, USER);
  inactive.clear();
  served = {
    body: new TextEncoder().encode(
      JSON.stringify({
        client_id: ID,
        client_name: "Example Agent",
        redirect_uris: CLIENT.redirectUris,
      }),
    ),
    cacheControl: "max-age=600",
  };
  await control.write((tx) =>
    tx.exec(
      "DELETE FROM oauth_codes; DELETE FROM oauth_refresh_tokens; DELETE FROM oauth_grants; " +
        "DELETE FROM oauth_clients; " +
        "DELETE FROM web_forms; DELETE FROM credentials",
    ),
  );
});

let names = 0;
/** A connection name not used before in this file's tenant. */
const freshName = () => `Laptop · Agent ${names++}`;

function deps(): OAuthDeps {
  return {
    store: store(),
    control: cp(),
    identity: sessionsFrom(control, logins, new Map(), inactive),
    pool: {
      use: (id, fn) => {
        expect(id).toBe(TENANT);
        return fn({ tenant: TENANT, owner: USER, store: tenant, anchor: cp().anchors });
      },
    },
    fetchClient: async (url) => {
      fetches.push(url);
      return served;
    },
    external: EXT,
    windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
    clientFetches: new ClientFetchLimits(),
  };
}

/** A code as the page issues it after a consent. */
type CodeInput = Parameters<typeof issueCode>[1];
/** `name: null`: no name (the CLI's sign-in); no `name`: a fresh one. */
function code(o: Partial<Omit<CodeInput, "name">> & { readonly name?: string | null } = {}) {
  const { name, ...rest } = o;
  return issueCode(deps(), {
    client: CLIENT,
    redirectUri: CLIENT.redirectUris[0] as string,
    codeChallenge: CHALLENGE,
    resource: EXT,
    user: USER,
    login: LOGIN,
    tenant: TENANT,
    scopes: ["saveslot.read", "saveslot.write"],
    // As the page: a connection's is always given, the CLI's sign-in has none.
    range: name === null ? undefined : "all",
    now: NOW,
    ...rest,
    ...(name === null ? {} : { name: name ?? freshName() }),
  });
}

/** The token request a client sends for `c`. */
const form = (c: string, o: Record<string, string | undefined> = {}) => {
  const f = new URLSearchParams();
  const all: Record<string, string | undefined> = {
    grant_type: "authorization_code",
    code: c,
    code_verifier: VERIFIER,
    client_id: ID,
    redirect_uri: CLIENT.redirectUris[0],
    ...o,
  };
  for (const [k, v] of Object.entries(all)) if (v !== undefined) f.append(k, v);
  return f;
};

async function refused(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof TokenError) return e.code;
    throw e;
  }
  throw new Error("not refused");
}

const count = async (table: string) =>
  Number(
    (await control.read((tx) => tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)))
      .rows[0]?.n,
  );

/** The `principal` blocks of the tenant's `principal.registered` events for this name. */
async function registered(name: string): Promise<Record<string, unknown>[]> {
  const r = await tenant.read((tx) =>
    tx.query<{ body: string }>(
      `SELECT p.body FROM log_events e
         JOIN log_content p ON p.seq = e.seq AND p.path = 'principal'
         JOIN log_content n ON n.seq = e.seq AND n.path = 'name'
        WHERE e.type = 'principal.registered' AND n.body::text LIKE $1`,
      [`%${JSON.stringify(name).slice(1, -1)}%`],
    ),
  );
  return r.rows.map((x) => {
    const b = JSON.parse(String(x.body)) as { v?: unknown };
    return (b.v ?? b) as Record<string, unknown>;
  });
}

describe("tables", () => {
  it(
    "made once: a second run checks the format and changes nothing",
    async () => {
      await initOAuthTables(control);
      const f = await control.read((tx) =>
        tx.query<{ value: string }>("SELECT value FROM control_meta WHERE key = 'oauth_format'"),
      );
      expect(f.rows).toEqual([{ value: String(OAUTH_FORMAT) }]);
    },
    T,
  );

  it(
    "another format: refused",
    async () => {
      await control.write((tx) =>
        tx.query("UPDATE control_meta SET value = '99' WHERE key = 'oauth_format'"),
      );
      try {
        await expect(openOAuthStore(control)).rejects.toMatchObject({
          name: TableFormatError.name,
          code: "oauth_format_mismatch",
          tables: "oauth",
        });
        await expect(initOAuthTables(control)).rejects.toMatchObject({
          code: "oauth_format_mismatch",
        });
      } finally {
        await control.write((tx) =>
          tx.query("UPDATE control_meta SET value = $1 WHERE key = 'oauth_format'", [
            String(OAUTH_FORMAT),
          ]),
        );
      }
    },
    T,
  );

  it(
    "opening makes nothing: a control database without them is oauth_not_initialized",
    async () => {
      const db = await testBackend().open(
        { kind: "pglite", dir: join(root, "no-oauth") },
        { create: true },
      );
      try {
        await initControlPlane(db);
        await expect(openOAuthStore(db)).rejects.toMatchObject({ code: "oauth_not_initialized" });
        const t = await db.read((tx) =>
          tx.query<{ t: string | null }>("SELECT to_regclass('oauth_grants')::text AS t"),
        );
        expect(t.rows).toEqual([{ t: null }]);
        await initOAuthTables(db);
        await openOAuthStore(db);
      } finally {
        await db.close();
      }
    },
    T,
  );

  it.each([1, 2])(
    "a database of an earlier format (%i: before refresh tokens, before device codes): refused, not upgraded",
    async (earlier) => {
      await control.write((tx) =>
        tx.query("UPDATE control_meta SET value = $1 WHERE key = 'oauth_format'", [
          String(earlier),
        ]),
      );
      try {
        await expect(openOAuthStore(control)).rejects.toMatchObject({
          code: "oauth_format_mismatch",
          message: expect.stringContaining(`format "${earlier}"`),
        });
      } finally {
        await control.write((tx) =>
          tx.query("UPDATE control_meta SET value = $1 WHERE key = 'oauth_format'", [
            String(OAUTH_FORMAT),
          ]),
        );
      }
    },
    T,
  );

  it("a store is had only through openOAuthStore", () => {
    expect(() => new OAuthStore(control, Symbol("oauth tables checked") as never)).toThrow(
      "open it with openOAuthStore",
    );
  });
});

// Two processes starting at once on a new control database: the advisory lock makes them take
// turns, so one makes the tables and the other finds them. Two connections: PostgreSQL only.
describe.runIf(TEST_BACKEND === "postgres")("two processes opening at once", () => {
  it(
    "both open; the tables are made once",
    async () => {
      const dir = join(root, "concurrent");
      const db = await testBackend().open({ kind: "pglite", dir }, { create: true });
      try {
        await initControlPlane(db);
        const [a, b] = await Promise.all([secondConnection(dir), secondConnection(dir)]);
        try {
          await Promise.all([initOAuthTables(a), initOAuthTables(b)]);
          const f = await db.read((tx) =>
            tx.query<{ value: string }>(
              "SELECT value FROM control_meta WHERE key = 'oauth_format'",
            ),
          );
          expect(f.rows).toEqual([{ value: String(OAUTH_FORMAT) }]);
        } finally {
          await a.close();
          await b.close();
        }
      } finally {
        await db.close();
      }
    },
    T,
  );
});

describe("client documents", () => {
  it(
    "fetched once, served from the cache while fresh, fetched again once stale",
    async () => {
      expect(await resolveClient(deps(), ID, NOW, SOURCE)).toEqual(CLIENT);
      expect(await resolveClient(deps(), ID, later(599), SOURCE)).toEqual(CLIENT);
      expect(fetches).toHaveLength(1);
      await resolveClient(deps(), ID, later(600), SOURCE);
      expect(fetches).toHaveLength(2);
    },
    T,
  );

  it(
    "a document that fails its checks is not cached",
    async () => {
      served = { body: new TextEncoder().encode(JSON.stringify({ client_id: `${ID}x` })) };
      await expect(resolveClient(deps(), ID, NOW, SOURCE)).rejects.toMatchObject({
        code: "client_id_mismatch",
      });
      expect(await count("oauth_clients")).toBe(0);
    },
    T,
  );

  it(
    "the CLI is built in: nothing fetched",
    async () => {
      expect(await resolveClient(deps(), "saveslot-cli", NOW, SOURCE)).toBe(CLI_CLIENT);
      expect(fetches).toEqual([]);
    },
    T,
  );

  it(
    "a malformed client ID is refused before any fetch",
    async () => {
      await expect(
        resolveClient(deps(), "http://client.example/c.json", NOW, SOURCE),
      ).rejects.toMatchObject({
        code: "client_id_malformed",
      });
      expect(fetches).toEqual([]);
    },
    T,
  );
});

describe("fetching client documents is bounded", () => {
  /** A client document for each client ID, as its own address serves it. */
  const doc = (id: string) =>
    new TextEncoder().encode(
      JSON.stringify({ client_id: id, client_name: "Agent", redirect_uris: CLIENT.redirectUris }),
    );
  const id = (n: number) => `https://client${n}.example/c.json`;
  const bounded = (bounds: Partial<ClientFetchBounds>, fetchClient?: OAuthDeps["fetchClient"]) => ({
    ...deps(),
    fetchClient:
      fetchClient ??
      (async (url: URL) => {
        fetches.push(url);
        return { body: doc(url.href), cacheControl: "max-age=600" };
      }),
    clientFetches: new ClientFetchLimits({ ...CLIENT_FETCH_BOUNDS, ...bounds }),
  });
  const problem = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      if (e instanceof ClientError) return e.code;
      throw e;
    }
    return "resolved";
  };

  it(
    "per source: past its cache misses, fetch_limited and nothing fetched; another source, a cached one, fine",
    async () => {
      const d = bounded({ perSource: 3 });
      for (const n of [1, 2, 3]) await resolveClient(d, id(n), NOW, "192.0.2.1");
      expect(await problem(resolveClient(d, id(4), NOW, "192.0.2.1"))).toBe("fetch_limited");
      expect(fetches).toHaveLength(3);
      // A cached one costs no fetch, so is not counted.
      await resolveClient(d, id(1), NOW, "192.0.2.1");
      await resolveClient(d, id(4), NOW, "192.0.2.2");
      // After the window, the first source may again.
      await resolveClient(d, id(5), later(15 * 60), "192.0.2.1");
    },
    T,
  );

  it(
    "an IPv6 source is its /64: another address of the same /64 counts as the same source",
    async () => {
      const d = bounded({ perSource: 3 });
      for (const n of [1, 2, 3]) await resolveClient(d, id(n), NOW, `2001:db8:2:2::${n}`);
      expect(await problem(resolveClient(d, id(4), NOW, "2001:db8:2:2::ffff"))).toBe(
        "fetch_limited",
      );
      expect(fetches).toHaveLength(3);
      // Another /64 of the same /48 is another source.
      await resolveClient(d, id(4), NOW, "2001:db8:2:3::1");
      // An IPv4-mapped address is its IPv4 address.
      await resolveClient(d, id(5), NOW, "192.0.2.77");
      await resolveClient(d, id(6), NOW, "::ffff:192.0.2.77");
      await resolveClient(d, id(7), NOW, "192.0.2.77");
      expect(await problem(resolveClient(d, id(8), NOW, "::ffff:192.0.2.77"))).toBe(
        "fetch_limited",
      );
    },
    T,
  );

  it(
    "an IPv6 /48 has a bound of its own, over all its /64s; IPv4 has none",
    async () => {
      const d = bounded({ perSource: 100, perWideSource: 3 });
      for (const n of [1, 2, 3]) await resolveClient(d, id(n), NOW, `2001:db8:2:${n}::1`);
      expect(await problem(resolveClient(d, id(4), NOW, "2001:db8:2:4::1"))).toBe("fetch_limited");
      expect(fetches).toHaveLength(3);
      // Another /48 is not held back with it.
      await resolveClient(d, id(4), NOW, "2001:db8:3:1::1");
      // IPv4 sources are counted only as themselves: four from one network all fetch.
      for (const n of [5, 6, 7, 8]) await resolveClient(d, id(n), NOW, `198.51.100.${n}`);
    },
    T,
  );

  it(
    "at once: past the fetches under way, fetch_busy; a place comes back when a fetch ends",
    async () => {
      let open: () => void = () => {};
      const gate = new Promise<void>((r) => {
        open = r;
      });
      const d = bounded({ concurrent: 2 }, async (url) => {
        await gate;
        return { body: doc(url.href) };
      });
      const a = resolveClient(d, id(1), NOW, "192.0.2.1");
      const b = resolveClient(d, id(2), NOW, "192.0.2.2");
      // Let both reach their fetch.
      await new Promise((r) => setTimeout(r, 50));
      // Refused at once; let in, it would wait on the gate: the timer answers instead.
      const third = await Promise.race([
        problem(resolveClient(d, id(3), NOW, "192.0.2.3")),
        new Promise((r) => setTimeout(() => r("still waiting after 2 s"), 2000)),
      ]);
      expect(third).toBe("fetch_busy");
      open();
      await Promise.all([a, b]);
      await resolveClient(d, id(3), NOW, "192.0.2.3");
    },
    T,
  );

  it(
    "the per-source count full of live sources: a new source refused, no live count dropped",
    async () => {
      const d = bounded({ perSource: 2, sources: 2 });
      await resolveClient(d, id(1), NOW, "192.0.2.1");
      await resolveClient(d, id(2), NOW, "192.0.2.2");
      for (const n of [3, 4, 5]) {
        expect(await problem(resolveClient(d, id(n), NOW, `198.51.100.${n}`))).toBe(
          "fetch_limited",
        );
      }
      // 192.0.2.1 still has its count: one more, then its bound.
      await resolveClient(d, id(6), NOW, "192.0.2.1");
      expect(await problem(resolveClient(d, id(7), NOW, "192.0.2.1"))).toBe("fetch_limited");
    },
    T,
  );

  it(
    "the cache full of fresh rows: a new document used but not cached; an expired row makes room",
    async () => {
      const d = bounded({ cachedRows: 2 });
      await resolveClient(d, id(1), NOW, SOURCE);
      await resolveClient(d, id(2), NOW, SOURCE);
      expect(await resolveClient(d, id(3), NOW, SOURCE)).toMatchObject({ id: id(3) });
      expect(await count("oauth_clients")).toBe(2);
      expect(await store().cachedClient(id(3))).toBeUndefined();
      // A cached client ID is refreshed in place, full or not.
      await resolveClient(d, id(1), later(601), SOURCE);
      expect(await count("oauth_clients")).toBe(2);
      // id(2) expired at 600 s: it makes room.
      await resolveClient(d, id(3), later(601), SOURCE);
      expect(await store().cachedClient(id(3))).toBeDefined();
      expect(await store().cachedClient(id(2))).toBeUndefined();
    },
    T,
  );
});

describe("consent scopes", () => {
  it("saveslot.read required; nothing beyond the request, or the default when none asked", () => {
    expect(consentScopes(["saveslot.read"], undefined)).toEqual(["saveslot.read"]);
    expect(consentScopes(["saveslot.write", "saveslot.read"], undefined)).toEqual([
      "saveslot.read",
      "saveslot.write",
    ]);
    expect(consentScopes(["saveslot.write"], undefined)).toBeUndefined();
    // None asked: every scope is offered, so any of them may be given with saveslot.read.
    expect(
      consentScopes(["saveslot.delete", "saveslot.read", "saveslot.schema"], undefined),
    ).toEqual(["saveslot.read", "saveslot.schema", "saveslot.delete"]);
    expect(
      consentScopes(["saveslot.read", "saveslot.schema"], ["saveslot.read", "saveslot.schema"]),
    ).toEqual(["saveslot.read", "saveslot.schema"]);
    expect(consentScopes(["saveslot.read", "saveslot.delete"], ["saveslot.read"])).toBeUndefined();
  });
});

describe("redeeming a code", () => {
  it(
    "registers the connection instance then, with via oauth and the client",
    async () => {
      const name = freshName();
      const c = await code({ name });
      expect(await registered(name)).toEqual([]);
      const r = await redeemCode(deps(), form(c), later(5));
      expect(r).toEqual({
        access_token: expect.stringMatching(/^slt_[A-Za-z0-9_-]{43}$/),
        token_type: "Bearer",
        expires_in: ACCESS_TOKEN_SECONDS,
        scope: "saveslot.read saveslot.write",
        refresh_token: expect.stringMatching(/^slr_[A-Za-z0-9_-]{43}$/),
      });
      const [p] = await registered(name);
      expect(p).toMatchObject({
        kind: "connection",
        scopes: ["saveslot.read", "saveslot.write"],
        via: "oauth",
        client: ID,
      });
      expect(p).not.toHaveProperty("slots");
      const cred = await cp().credential(tokenHash(r.access_token));
      expect(cred).toMatchObject({
        kind: "connection",
        principal: p?.["principal"],
        tenant: TENANT,
        expiresAt: later(5 + ACCESS_TOKEN_SECONDS),
      });
      const grant = await store().grant(cred?.grant as string);
      expect(grant).toMatchObject({
        kind: "connection",
        principal: p?.["principal"],
        clientId: ID,
        resource: EXT,
        createdAt: later(5),
      });
      expect(grant).not.toHaveProperty("voidedAt");
    },
    T,
  );

  it(
    "the CLI's code signs its user in: a user session with its grant, nothing registered",
    async () => {
      const c = await code({
        client: CLI_CLIENT,
        redirectUri: "http://127.0.0.1:49152/callback",
        scopes: [],
        name: null,
      });
      const r = await redeemCode(
        deps(),
        form(c, { client_id: "saveslot-cli", redirect_uri: "http://127.0.0.1:49152/callback" }),
        NOW,
      );
      expect(r.access_token).toMatch(/^sls_/);
      expect(r.scope).toBe(
        "saveslot.read saveslot.write saveslot.schema saveslot.delete saveslot.artifact",
      );
      const cred = await cp().credential(tokenHash(r.access_token));
      expect(cred).toMatchObject({ kind: "session", principal: USER, tenant: TENANT });
      expect(await store().grant(cred?.grant as string)).toMatchObject({
        kind: "session",
        principal: USER,
      });
    },
    T,
  );

  it(
    "the CLI's code, its login ended before the redemption: invalid_grant, no session, the grant void",
    async () => {
      const c = await code({
        client: CLI_CLIENT,
        redirectUri: "http://127.0.0.1:49152/callback",
        scopes: [],
        name: null,
      });
      // Signed out, its password changed or expired: the provider issues nothing from it.
      logins.delete(LOGIN);
      const f = form(c, {
        client_id: "saveslot-cli",
        redirect_uri: "http://127.0.0.1:49152/callback",
      });
      expect(await refused(redeemCode(deps(), f, NOW))).toBe("invalid_grant");
      expect(await count("credentials")).toBe(0);
      const g = await control.read((tx) =>
        tx.query<{ kind: string; voided_at: string | null }>(
          "SELECT kind, voided_at FROM oauth_grants",
        ),
      );
      expect(g.rows).toEqual([{ kind: "session", voided_at: NOW }]);
    },
    T,
  );

  it(
    "the CLI's code, its account disabled before the redemption: invalid_grant, the grant void",
    async () => {
      const c = await code({
        client: CLI_CLIENT,
        redirectUri: "http://127.0.0.1:49152/callback",
        scopes: [],
        name: null,
      });
      inactive.add(USER);
      const f = form(c, {
        client_id: "saveslot-cli",
        redirect_uri: "http://127.0.0.1:49152/callback",
      });
      expect(await refused(redeemCode(deps(), f, NOW))).toBe("invalid_grant");
      expect(await count("credentials")).toBe(0);
      const g = await control.read((tx) =>
        tx.query<{ voided_at: string | null }>("SELECT voided_at FROM oauth_grants"),
      );
      expect(g.rows).toEqual([{ voided_at: NOW }]);
    },
    T,
  );

  for (const [what, refuse] of [
    [
      "its account disabled within the code's 60 seconds",
      (): OAuthDeps => {
        inactive.add(USER);
        return deps();
      },
    ],
    [
      "its tenant no longer in the directory",
      (): OAuthDeps => {
        const d = deps();
        return {
          ...d,
          control: new Proxy(d.control, {
            get: (t, k) =>
              k === "tenant" ? async () => undefined : Reflect.get(t, k, t)?.bind?.(t),
          }),
        };
      },
    ],
    [
      "its user unknown to the identity provider",
      (): OAuthDeps => {
        const d = deps();
        return {
          ...d,
          identity: {
            userState: async () => "unknown",
            issueUserSession: (u, o) => d.identity.issueUserSession(u, o),
          },
        };
      },
    ],
  ] as const) {
    it(
      `a connection's code, ${what}: invalid_grant, nothing registered or issued, the grant void, the code used up`,
      async () => {
        const name = freshName();
        const c = await code({ name });
        const at = later(59);
        expect(await refused(redeemCode(refuse(), form(c), at))).toBe("invalid_grant");
        expect(await registered(name)).toEqual([]);
        expect(await count("credentials")).toBe(0);
        expect(await count("oauth_refresh_tokens")).toBe(0);
        const g = await control.read((tx) =>
          tx.query<{ kind: string; principal: string | null; voided_at: string | null }>(
            "SELECT kind, principal, voided_at FROM oauth_grants",
          ),
        );
        expect(g.rows).toEqual([{ kind: "connection", principal: null, voided_at: at }]);
        // Active again: the code is not redeemed a second time.
        inactive.clear();
        expect(await refused(redeemCode(deps(), form(c), at))).toBe("invalid_grant");
        expect(await registered(name)).toEqual([]);
        expect(await count("credentials")).toBe(0);
      },
      T,
    );
  }

  it(
    "a connection's code, its tenant frozen by a whole tenant's deletion: invalid_grant, nothing registered or issued, the grant void",
    async () => {
      const name = freshName();
      const c = await code({ name });
      const at = later(30);
      const freeze = (on: boolean) =>
        control.write((tx) =>
          tx.query(
            on
              ? `UPDATE tenants SET state = 'deleting', deletion = 'td_${"F".repeat(26)}',
                   deletion_started_at = $2, deletion_due_at = $2, deletion_prior = 'active'
                 WHERE id = $1`
              : `UPDATE tenants SET state = 'active', deletion = NULL, deletion_started_at = NULL,
                   deletion_due_at = NULL, deletion_prior = NULL WHERE id = $1`,
            on ? [TENANT, NOW] : [TENANT],
          ),
        );
      await freeze(true);
      try {
        expect(await refused(redeemCode(deps(), form(c), at))).toBe("invalid_grant");
      } finally {
        await freeze(false);
      }
      expect(await registered(name)).toEqual([]);
      expect(await count("credentials")).toBe(0);
      const g = await control.read((tx) =>
        tx.query<{ voided_at: string | null }>("SELECT voided_at FROM oauth_grants"),
      );
      expect(g.rows).toEqual([{ voided_at: at }]);
    },
    T,
  );

  it(
    "the CLI's code is redeemed from the login it was consented under, not another of the user's",
    async () => {
      const c = await code({
        client: CLI_CLIENT,
        redirectUri: "http://127.0.0.1:49152/callback",
        scopes: [],
        name: null,
        login: "login-2",
      });
      // The user has a login going, but not the one the code names.
      const f = form(c, {
        client_id: "saveslot-cli",
        redirect_uri: "http://127.0.0.1:49152/callback",
      });
      expect(await refused(redeemCode(deps(), f, NOW))).toBe("invalid_grant");
      expect(await count("credentials")).toBe(0);
    },
    T,
  );

  it(
    "a second redemption is refused and voids what the first one gave",
    async () => {
      const c = await code();
      const first = await redeemCode(deps(), form(c), NOW);
      expect(await refused(redeemCode(deps(), form(c), later(1)))).toBe("invalid_grant");
      expect(await cp().credential(tokenHash(first.access_token))).toBeUndefined();
      const grants = await control.read((tx) =>
        tx.query<{ voided_at: string | null }>("SELECT voided_at FROM oauth_grants"),
      );
      expect(grants.rows).toEqual([{ voided_at: later(1) }]);
    },
    T,
  );

  it(
    "an expired code: refused, nothing registered",
    async () => {
      const name = freshName();
      const c = await code({ name });
      expect(await refused(redeemCode(deps(), form(c), later(60)))).toBe("invalid_grant");
      expect(await registered(name)).toEqual([]);
    },
    T,
  );

  it.each<[string, Record<string, string | undefined>, string]>([
    ["another client", { client_id: "https://other.example/c.json" }, "invalid_grant"],
    ["another redirect URI", { redirect_uri: "https://client.example/other" }, "invalid_grant"],
    ["a wrong verifier", { code_verifier: `${VERIFIER.slice(0, -1)}l` }, "invalid_grant"],
    ["another resource", { resource: "https://other.example" }, "invalid_target"],
    ["no verifier", { code_verifier: undefined }, "invalid_request"],
    ["no redirect URI", { redirect_uri: undefined }, "invalid_request"],
    ["no client_id", { client_id: undefined }, "invalid_request"],
  ])(
    "%s: refused, nothing registered",
    async (_, change, error) => {
      const name = freshName();
      const c = await code({ name });
      expect(await refused(redeemCode(deps(), form(c, change), NOW))).toBe(error);
      expect(await registered(name)).toEqual([]);
      expect(await count("credentials")).toBe(0);
    },
    T,
  );

  it(
    "a parameter given twice: invalid_request",
    async () => {
      const f = form(await code());
      f.append("code_verifier", VERIFIER);
      expect(await refused(redeemCode(deps(), f, NOW))).toBe("invalid_request");
    },
    T,
  );

  it(
    "the resource given as the MCP endpoint is the same audience",
    async () => {
      const r = await redeemCode(deps(), form(await code(), { resource: `${EXT}/mcp` }), NOW);
      expect(r.token_type).toBe("Bearer");
    },
    T,
  );

  it.each([
    ["without saveslot.read", '["saveslot.write"]', undefined],
    // A request with no scope is offered every one, so this one asked for reading and writing only.
    [
      "beyond the request",
      '["saveslot.read","saveslot.delete"]',
      ["saveslot.read", "saveslot.write"],
    ],
  ] as const)(
    "scopes tampered in the stored code (%s): refused, nothing registered",
    async (_, scopes, requested) => {
      const name = freshName();
      const c = await code({
        name,
        ...(requested === undefined ? {} : { requestedScopes: requested }),
      });
      await control.write((tx) =>
        tx.query("UPDATE oauth_codes SET scopes = $1 WHERE hash = $2", [scopes, tokenHash(c)]),
      );
      expect(await refused(redeemCode(deps(), form(c), NOW))).toBe("invalid_grant");
      expect(await registered(name)).toEqual([]);
    },
    T,
  );

  it(
    "the name taken between the page and the redemption: refused, the grant voided",
    async () => {
      const name = freshName();
      const taken = await code({ name });
      const c = await code({ name });
      await redeemCode(deps(), form(taken), NOW);
      expect(await refused(redeemCode(deps(), form(c), NOW))).toBe("invalid_grant");
      expect(await registered(name)).toHaveLength(1);
      const voided = await control.read((tx) =>
        tx.query("SELECT 1 FROM oauth_grants WHERE voided_at IS NOT NULL"),
      );
      expect(voided.rows).toHaveLength(1);
    },
    T,
  );

  it(
    "a registration that fails after the hash: the hash dropped again, the grant of no principal",
    async () => {
      // A process that stops between the two leaves the hash, which authenticates as nothing:
      // issueServerConnection's own tests pin that. Here the registration throws, and the hash goes.
      const name = freshName();
      const c = await code({ name });
      let id = "";
      await expect(
        redeemCode(deps(), form(c), NOW, {
          beforeRegistering: (x) => {
            id = x;
            throw new Error("interrupted");
          },
        }),
      ).rejects.toThrow("interrupted");
      expect(id).toMatch(/^ci_/);
      expect(await registered(name)).toEqual([]);
      const creds = await control.read((tx) => tx.query("SELECT 1 FROM credentials"));
      expect(creds.rows).toEqual([]);
      const principal = await tenant.read((tx) =>
        tx.query("SELECT 1 FROM principals WHERE id = $1", [id]),
      );
      expect(principal.rows).toEqual([]);
      const grants = await control.read((tx) =>
        tx.query<{ principal: string | null }>("SELECT principal FROM oauth_grants"),
      );
      expect(grants.rows).toEqual([{ principal: null }]);
    },
    T,
  );
});

describe("the slot range a code records (05-surfaces «Choosing the slot range»)", () => {
  const A = `sl_${"A".repeat(16)}` as const;
  const B = `sl_${"B".repeat(16)}` as const;
  beforeEach(async () => {
    await tenant.write((tx) =>
      tx.exec(`DELETE FROM slots;
        INSERT INTO slots (id, name, timezone) VALUES ('${A}', 'health', 'UTC'), ('${B}', 'home', 'UTC')`),
    );
  });
  const slotsOf = async (name: string) =>
    (
      await tenant.read((tx) =>
        tx.query<{ slots: string | null }>("SELECT slots FROM principals WHERE name = $1", [name]),
      )
    ).rows.map((r) => (r.slots === null ? "all" : JSON.parse(r.slots)));
  /** Refused, with nothing left: no connection, no credential, and no grant that is not void. */
  const nothing = async (name: string, redemption: Promise<unknown>) => {
    expect(await refused(redemption)).toBe("invalid_grant");
    expect(await slotsOf(name)).toEqual([]);
    const left = await control.read((tx) =>
      tx.query("SELECT id FROM oauth_grants WHERE voided_at IS NULL"),
    );
    expect(left.rows).toEqual([]);
    expect((await control.read((tx) => tx.query("SELECT 1 FROM credentials"))).rows).toEqual([]);
  };

  it(
    "all, or the slots chosen, also when one was renamed meanwhile",
    async () => {
      const [all, some] = [freshName(), freshName()];
      await redeemCode(deps(), form(await code({ name: all, range: "all" })), NOW);
      const c = await code({ name: some, range: [A] });
      await tenant.write((tx) => tx.exec(`UPDATE slots SET name = 'body' WHERE id = '${A}'`));
      await redeemCode(deps(), form(c), NOW);
      expect(await slotsOf(all)).toEqual(["all"]);
      expect(await slotsOf(some)).toEqual([[A]]);
    },
    T,
  );

  it.each([
    ["removed", `DELETE FROM slots WHERE id = '${B}'`],
    ["waiting to be deleted", `UPDATE slots SET frozen_by = 'pi_x' WHERE id = '${B}'`],
  ])(
    "a slot chosen %s before the redemption: refused, not issued for the rest",
    async (_, sql) => {
      const name = freshName();
      const c = await code({ name, range: [A, B] });
      await tenant.write((tx) => tx.exec(sql));
      await nothing(name, redeemCode(deps(), form(c), NOW));
    },
    T,
  );

  it(
    "a slot chosen removed once the credential is written: refused as well, the token of no use",
    async () => {
      const name = freshName();
      const c = await code({ name, range: [A, B] });
      const first = redeemCode(deps(), form(c), NOW, {
        afterCredential: () =>
          tenant.write(async (tx) => {
            await tx.exec(`DELETE FROM slots WHERE id = '${B}'`);
          }),
      });
      await nothing(name, first);
    },
    T,
  );

  it.each([
    ["none, as a code from before the upgrade", "NULL"],
    ["an empty list", "'[]'"],
    ["not JSON", "'all'"],
    ["not slot IDs", `'["health"]'`],
    ["another value", "'{}'"],
  ])(
    "%s: refused for a connection, never taken as all",
    async (_, value) => {
      const name = freshName();
      const c = await code({ name });
      await control.write((tx) => tx.exec(`UPDATE oauth_codes SET slot_range = ${value}`));
      await nothing(name, redeemCode(deps(), form(c), NOW));
      // Used up all the same.
      expect((await control.read((tx) => tx.query("SELECT 1 FROM oauth_codes"))).rows).toEqual([]);
    },
    T,
  );

  it(
    "a CLI sign-in's code with a range: refused",
    async () => {
      const redirectUri = "http://127.0.0.1:5123/callback";
      const c = await code({ client: CLI_CLIENT, redirectUri, name: null, range: "all" });
      const f = form(c, { client_id: "saveslot-cli", redirect_uri: redirectUri });
      expect(await refused(redeemCode(deps(), f, NOW))).toBe("invalid_grant");
    },
    T,
  );

  it(
    "what the page fills in: the range now of the connection the client registered last, of those in use",
    async () => {
      const limited = async () => (await slotChoices(tenant, ID)).limited;
      const set = (name: string, sql: string) =>
        tenant.write((tx) => tx.exec(`UPDATE principals SET ${sql} WHERE name = '${name}'`));
      await tenant.write((tx) =>
        tx.exec("UPDATE principals SET state = 'revoked' WHERE kind = 'connection'"),
      );
      expect(await limited()).toBeUndefined();
      const names = [freshName(), freshName()];
      for (const [i, range] of ([[A], [A, B]] as const).entries()) {
        await redeemCode(deps(), form(await code({ name: names[i] as string, range })), NOW);
      }
      expect(await limited()).toEqual({ slots: [A, B], gone: 0 });
      // Of another client: not looked at.
      expect((await slotChoices(tenant, "https://other.example/c.json")).limited).toBeUndefined();
      await tenant.write((tx) => tx.exec(`UPDATE slots SET frozen_by = 'pi_x' WHERE id = '${B}'`));
      expect(await slotChoices(tenant, ID)).toEqual({
        slots: [{ id: A, name: "health" }],
        limited: { slots: [A], gone: 1 },
      });
      // Widened since: all, although an older one is still narrow.
      await set(names[1] as string, "slots = NULL");
      expect(await limited()).toBeUndefined();
      // Not in use: the one before it counts.
      await set(names[1] as string, "state = 'revoked'");
      expect(await limited()).toEqual({ slots: [A], gone: 0 });
      await set(names[0] as string, "state = 'disabled'");
      expect(await limited()).toBeUndefined();
    },
    T,
  );
});

describe("a code replayed while its first redemption is under way", () => {
  /** The connection's state in the tenant's log. */
  const stateOf = async (id: string) =>
    (
      await tenant.read((tx) =>
        tx.query<{ state: string }>("SELECT state FROM principals WHERE id = $1", [id]),
      )
    ).rows[0]?.state;
  const voided = async () =>
    (
      await control.read((tx) =>
        tx.query<{ voided_at: string | null }>("SELECT voided_at FROM oauth_grants"),
      )
    ).rows;

  it(
    "after the grant is recorded, before the credential: the first gets invalid_grant, nothing issued",
    async () => {
      const name = freshName();
      const c = await code({ name });
      let second = "";
      const first = redeemCode(deps(), form(c), NOW, {
        beforeCredential: async () => {
          second = await refused(redeemCode(deps(), form(c), later(1)));
        },
      });
      expect(await refused(first)).toBe("invalid_grant");
      expect(second).toBe("invalid_grant");
      expect(await voided()).toEqual([{ voided_at: later(1) }]);
      expect(await count("credentials")).toBe(0);
      expect(await registered(name)).toEqual([]);
    },
    T,
  );

  it(
    "the CLI's, at the same point: no user session written",
    async () => {
      const c = await code({
        client: CLI_CLIENT,
        redirectUri: "http://127.0.0.1:49152/callback",
        scopes: [],
        name: null,
      });
      const f = () =>
        form(c, { client_id: "saveslot-cli", redirect_uri: "http://127.0.0.1:49152/callback" });
      const first = redeemCode(deps(), f(), NOW, {
        beforeCredential: async () => {
          await refused(redeemCode(deps(), f(), later(1)));
        },
      });
      expect(await refused(first)).toBe("invalid_grant");
      expect(await count("credentials")).toBe(0);
    },
    T,
  );

  it(
    "the CLI's, after the session is written: the session gone, invalid_grant",
    async () => {
      const c = await code({
        client: CLI_CLIENT,
        redirectUri: "http://127.0.0.1:49152/callback",
        scopes: [],
        name: null,
      });
      const f = () =>
        form(c, { client_id: "saveslot-cli", redirect_uri: "http://127.0.0.1:49152/callback" });
      let written = -1;
      const first = redeemCode(deps(), f(), NOW, {
        afterCredential: async () => {
          written = await count("credentials");
          await refused(redeemCode(deps(), f(), later(1)));
        },
      });
      expect(await refused(first)).toBe("invalid_grant");
      expect(written).toBe(1);
      expect(await count("credentials")).toBe(0);
    },
    T,
  );

  it(
    "after the credential, before the registration: the credential gone, the connection revoked",
    async () => {
      const name = freshName();
      const c = await code({ name });
      const first = redeemCode(deps(), form(c), NOW, {
        afterCredential: async () => {
          await refused(redeemCode(deps(), form(c), later(1)));
        },
      });
      expect(await refused(first)).toBe("invalid_grant");
      expect(await count("credentials")).toBe(0);
      const [p] = await registered(name);
      expect(await stateOf(p?.["principal"] as string)).toBe("revoked");
      expect(await voided()).toEqual([{ voided_at: later(1) }]);
      const g = await control.read((tx) =>
        tx.query<{ principal: string | null }>("SELECT principal FROM oauth_grants"),
      );
      expect(g.rows).toEqual([{ principal: null }]);
    },
    T,
  );

  it(
    "the grant not naming the connection (the store fails): the connection revoked, the grant voided",
    async () => {
      const name = freshName();
      const c = await code({ name });
      const s = store();
      const failing = new Proxy(s, {
        get: (target, prop) =>
          prop === "setGrantPrincipal"
            ? async () => {
                throw new Error("the control database is gone");
              }
            : (Reflect.get(target, prop) as (...a: unknown[]) => unknown).bind(target),
      });
      await expect(redeemCode({ ...deps(), store: failing }, form(c), NOW)).rejects.toThrow(
        "the control database is gone",
      );
      const [p] = await registered(name);
      expect(await stateOf(p?.["principal"] as string)).toBe("revoked");
      expect(await voided()).toEqual([{ voided_at: NOW }]);
      expect(await count("credentials")).toBe(0);
    },
    T,
  );
});

describe("form tokens", () => {
  it(
    "a form token is used once, only with what it is bound to, only before it expires",
    async () => {
      await store().putForm("f1", "user-a", later(600));
      expect(await store().useForm("f1", "user-a", NOW)).toBe(true);
      expect(await store().useForm("f1", "user-a", NOW)).toBe(false);

      await store().putForm("f2", "user-a", later(600));
      expect(await store().useForm("f2", "user-b", NOW)).toBe(false);
      // A mismatched attempt used it up.
      expect(await store().useForm("f2", "user-a", NOW)).toBe(false);

      await store().putForm("f3", "user-a", later(600));
      expect(await store().useForm("f3", "user-a", later(600))).toBe(false);
    },
    T,
  );

  it(
    "sweep deletes what has expired and keeps the rest",
    async () => {
      await store().putForm("old", "x", later(1));
      await store().putForm("new", "x", later(100));
      await code();
      // The form token and the code (60 seconds) have expired.
      expect(await store().sweep(later(60))).toBe(2);
      expect(await store().useForm("new", "x", later(61))).toBe(true);
    },
    T,
  );

  it(
    "sweep deletes a user session grant a day old with no credential and no refresh token, voided or not",
    async () => {
      const day = SESSION_GRANT_KEPT_SECONDS;
      const grant = (id: string, kind: "session" | "connection", createdAt = NOW, voided = false) =>
        store().putGrant({
          id,
          kind,
          ...(kind === "session" ? { principal: USER } : {}),
          tenant: TENANT,
          clientId: "saveslot-cli",
          resource: EXT,
          createdAt,
          ...(voided ? { voidedAt: later(5) } : {}),
          login: "L-swept",
        });
      await grant("sw-bare", "session");
      await grant("sw-voided", "session", NOW, true);
      await grant("sw-credential", "session");
      await grant("sw-refresh", "session");
      await grant("sw-young", "session", later(10));
      await grant("sw-connection", "connection");
      await cp().putCredential({
        hash: "f".repeat(64),
        kind: "session",
        principal: USER,
        tenant: TENANT,
        expiresAt: later(day * 10),
        grant: "sw-credential",
      });
      await control.write((tx) =>
        tx.query(
          `INSERT INTO oauth_refresh_tokens (hash, grant_id, issued_at, expires_at)
             VALUES ('r-swept', 'sw-refresh', $1, $2)`,
          [NOW, later(day * 10)],
        ),
      );
      const left = async () =>
        (
          await control.read((tx) =>
            tx.query<{ id: string }>(
              "SELECT id FROM oauth_grants WHERE id LIKE 'sw-%' ORDER BY id",
            ),
          )
        ).rows.map((r) => r.id);
      const all = [
        "sw-bare",
        "sw-connection",
        "sw-credential",
        "sw-refresh",
        "sw-voided",
        "sw-young",
      ];
      await store().sweep(later(day - 1));
      expect(await left()).toEqual(all);
      await store().sweep(later(day));
      expect(await left()).toEqual(["sw-connection", "sw-credential", "sw-refresh", "sw-young"]);
      await store().sweep(later(day + 10));
      expect(await left()).toEqual(["sw-connection", "sw-credential", "sw-refresh"]);
    },
    T,
  );

  it(
    "sweep deletes a credential of a grant a day after it expired; static tokens and grant-less sessions stay",
    async () => {
      const put = (hash: string, o: { expiresAt?: string; grant?: string; session?: boolean }) =>
        cp().putCredential({
          hash,
          kind: o.session === true ? "session" : "connection",
          principal: o.session === true ? USER : (`ci_${"7".repeat(26)}` as const),
          tenant: TENANT,
          ...(o.expiresAt === undefined ? {} : { expiresAt: o.expiresAt }),
          ...(o.grant === undefined ? {} : { grant: o.grant }),
        });
      const day = EXPIRED_CREDENTIAL_KEPT_SECONDS;
      await put("a".repeat(64), { expiresAt: later(0), grant: "g-old" });
      await put("b".repeat(64), { expiresAt: later(1), grant: "g-recent", session: true });
      await put("c".repeat(64), { expiresAt: later(day * 2), grant: "g-live" });
      await put("d".repeat(64), {});
      await put("e".repeat(64), { expiresAt: later(0), session: true });
      const hashes = ["a", "b", "c", "d", "e"].map((x) => x.repeat(64));
      const left = async () =>
        (
          await control.read((tx) =>
            tx.query<{ hash: string }>(
              "SELECT left(hash, 1) AS hash FROM credentials WHERE hash IN ($1, $2, $3, $4, $5) ORDER BY hash",
              hashes,
            ),
          )
        ).rows.map((r) => r.hash);
      try {
        // A day after the first expired: it goes; the one that expired a second later stays a day.
        await store().sweep(later(day - 1));
        expect(await left()).toEqual(["a", "b", "c", "d", "e"]);
        await store().sweep(later(day));
        expect(await left()).toEqual(["b", "c", "d", "e"]);
        await store().sweep(later(day + 1));
        expect(await left()).toEqual(["c", "d", "e"]);
        // Once expired a day, the live one goes too; a static token and a session issued without a
        // grant are never swept.
        await store().sweep(later(day * 3));
        expect(await left()).toEqual(["d", "e"]);
      } finally {
        await control.write((tx) =>
          tx.query("DELETE FROM credentials WHERE hash IN ($1, $2, $3, $4, $5)", hashes),
        );
      }
    },
    T,
  );
});

describe("audience (RFC 8707)", () => {
  it(
    "a credential of a grant is good only at the address its grant was issued for",
    async () => {
      const r = await redeemCode(deps(), form(await code()), NOW);
      const cred = await cp().credential(tokenHash(r.access_token));
      expect(cred).toBeDefined();
      const c = cred as NonNullable<typeof cred>;
      expect(await checkAudience(store(), EXT)(c)).toBe("ok");
      expect(await checkAudience(store(), "https://moved.example")(c)).toBe("invalid");
      expect(await checkAudience(store(), `${EXT}/mcp`)(c)).toBe("invalid");
    },
    T,
  );

  it(
    "a credential of a voided grant: invalid, even one a write in flight let through",
    async () => {
      const r = await redeemCode(deps(), form(await code()), NOW);
      const c = (await cp().credential(tokenHash(r.access_token))) as NonNullable<
        Awaited<ReturnType<ServerControlPlane["credential"]>>
      >;
      expect(await checkAudience(store(), EXT)(c)).toBe("ok");
      // The credential as it was read before the void: a race on PostgreSQL could leave such a row.
      await store().voidGrant(c.grant as string, later(1));
      expect(await checkAudience(store(), EXT)(c)).toBe("invalid");
    },
    T,
  );

  it(
    "a credential of a grant no longer there: invalid; one of no grant: ok",
    async () => {
      const base = {
        kind: "connection" as const,
        principal: `ci_${"5".repeat(26)}` as const,
        tenant: TENANT,
      };
      expect(
        await checkAudience(store(), EXT)({ ...base, hash: "a".repeat(64), grant: "gone" }),
      ).toBe("invalid");
      expect(await checkAudience(store(), EXT)({ ...base, hash: "b".repeat(64) })).toBe("ok");
    },
    T,
  );
});

describe("writes refused with the control plane's codes", () => {
  const codeOf = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      if (e instanceof ControlPlaneError) return e.code;
      throw e;
    }
    return "written";
  };
  const entry = {
    clientId: ID,
    redirectUri: CLIENT.redirectUris[0] as string,
    codeChallenge: CHALLENGE,
    resource: EXT,
    user: USER,
    login: LOGIN,
    tenant: TENANT,
    scopes: ["saveslot.read" as const],
    expiresAt: later(60),
  };
  const grant = {
    id: "g-1",
    kind: "connection" as const,
    tenant: TENANT,
    clientId: ID,
    resource: EXT,
    createdAt: NOW,
  };

  it(
    "the same code hash, grant ID or form token hash twice: already_exists",
    async () => {
      expect(await codeOf(store().putCode("c".repeat(64), entry))).toBe("written");
      expect(await codeOf(store().putCode("c".repeat(64), entry))).toBe("already_exists");
      expect(await codeOf(store().putGrant(grant))).toBe("written");
      expect(await codeOf(store().putGrant(grant))).toBe("already_exists");
      expect(await codeOf(store().putForm("f".repeat(64), "s", later(60)))).toBe("written");
      expect(await codeOf(store().putForm("f".repeat(64), "s", later(60)))).toBe("already_exists");
    },
    T,
  );

  it(
    "a tenant not in the directory: unknown_tenant",
    async () => {
      const other = `tn_${"9".repeat(26)}` as const;
      expect(await codeOf(store().putCode("d".repeat(64), { ...entry, tenant: other }))).toBe(
        "unknown_tenant",
      );
      expect(await codeOf(store().putGrant({ ...grant, id: "g-2", tenant: other }))).toBe(
        "unknown_tenant",
      );
    },
    T,
  );
});

// Where a grant came from (02-architecture §5 `oauth_grants`): copied from its code when it is made.
describe("where a grant came from", () => {
  it(
    "a connection's grant: its code's login and platform session",
    async () => {
      logins.set(LOGIN, USER);
      const c = await code({ loginSid: "sid-from-the-platform" });
      await redeemCode(deps(), form(c), later(5));
      expect(await store().grantOfCode(tokenHash(c))).toMatchObject({
        kind: "connection",
        login: LOGIN,
        loginSid: "sid-from-the-platform",
      });
    },
    T,
  );

  it(
    "a code with no platform session (the local accounts): its grant has the login only",
    async () => {
      logins.set(LOGIN, USER);
      const c = await code();
      await redeemCode(deps(), form(c), later(5));
      const g = await store().grantOfCode(tokenHash(c));
      expect(g?.login).toBe(LOGIN);
      expect(g).not.toHaveProperty("loginSid");
    },
    T,
  );

  it(
    "a user session grant with no source is refused by the control database",
    async () => {
      await expect(
        store().putGrant({
          id: "g-without-a-source",
          kind: "session",
          principal: USER,
          tenant: TENANT,
          clientId: "saveslot-cli",
          resource: EXT,
          createdAt: NOW,
        }),
      ).rejects.toThrow();
      // A connection's grant needs none.
      await store().putGrant({
        id: "g-of-a-connection",
        kind: "connection",
        tenant: TENANT,
        clientId: ID,
        resource: EXT,
        createdAt: NOW,
      });
    },
    T,
  );
});

// What a sign-out voids (02-architecture «Signing out»): by (user, platform session), (user, web login)
// or (user, all), the codes and device codes not yet redeemed are deleted and the user session
// grants voided with their credentials and refresh tokens; a connection's grant, and anything of
// another user's or another login's, stay.
describe("voiding what a login issued", () => {
  const OTHER = `u_${"2".repeat(26)}` as const;
  /** Two logins of USER's (A under platform session S1, B under S2), and one of OTHER's under A, S1. */
  async function world(k: string): Promise<void> {
    await control.write(async (tx) => {
      const codes: [string, string, string, string][] = [
        [`c-a-${k}`, USER, `A-${k}`, `S1-${k}`],
        [`c-b-${k}`, USER, `B-${k}`, `S2-${k}`],
        [`c-o-${k}`, OTHER, `A-${k}`, `S1-${k}`],
      ];
      for (const [hash, user, login, sid] of codes) {
        await tx.query(
          `INSERT INTO oauth_codes (hash, client_id, redirect_uri, code_challenge, resource, user_id,
               login, login_sid, tenant, scopes, expires_at)
             VALUES ($1, $2, 'https://client.example/callback', $3, $4, $5, $6, $7, $8,
               'saveslot.read', $9)`,
          [hash, ID, CHALLENGE, EXT, user, login, sid, TENANT, later(60)],
        );
      }
      const devices: [string, string | null, string | null, string | null, string][] = [
        [`d-a-${k}`, USER, `A-${k}`, `S1-${k}`, "approved"],
        [`d-b-${k}`, USER, `B-${k}`, `S2-${k}`, "approved"],
        [`d-p-${k}`, null, null, null, "pending"],
      ];
      for (const [hash, user, login, sid, state] of devices) {
        await tx.query(
          `INSERT INTO oauth_device_codes (device_hash, user_code, client_id, resource, state,
               user_id, login, login_sid, tenant, expires_at, interval_s)
             VALUES ($1, $1, 'saveslot-cli', $2, $3, $4, $5, $6, $7, $8, 5)`,
          [hash, EXT, state, user, login, sid, user === null ? null : TENANT, later(60)],
        );
      }
      const grants: [string, string, string, string, string][] = [
        [`g-a-${k}`, "session", USER, `A-${k}`, `S1-${k}`],
        [`g-b-${k}`, "session", USER, `B-${k}`, `S2-${k}`],
        [`g-o-${k}`, "session", OTHER, `A-${k}`, `S1-${k}`],
        [`g-c-${k}`, "connection", `c_${k}`, `A-${k}`, `S1-${k}`],
      ];
      for (const [id, kind, principal, login, sid] of grants) {
        await tx.query(
          `INSERT INTO oauth_grants (id, kind, principal, tenant, client_id, resource, created_at,
               login, login_sid)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [id, kind, principal, TENANT, ID, EXT, NOW, login, sid],
        );
        await tx.query(
          `INSERT INTO credentials (hash, kind, principal, tenant, expires_at, grant_id)
             VALUES ($1, $2, $3, $4, $5, $6)`,
          [`h-${id}`, kind, principal, TENANT, later(3600), id],
        );
        await tx.query(
          `INSERT INTO oauth_refresh_tokens (hash, grant_id, issued_at, expires_at)
             VALUES ($1, $2, $3, $4)`,
          [`r-${id}`, id, NOW, later(86_400)],
        );
      }
    });
  }

  /** What is left of the world `k`: codes, device codes, grants not voided, credentials, refresh tokens. */
  async function left(k: string): Promise<Record<string, string[]>> {
    const of = async (sql: string) =>
      (await control.read((tx) => tx.query<{ v: string }>(sql, [`%-${k}`]))).rows
        .map((r) => r.v)
        .sort();
    return {
      codes: await of("SELECT hash AS v FROM oauth_codes WHERE hash LIKE $1"),
      devices: await of(
        "SELECT device_hash AS v FROM oauth_device_codes WHERE device_hash LIKE $1",
      ),
      grants: await of("SELECT id AS v FROM oauth_grants WHERE id LIKE $1 AND voided_at IS NULL"),
      credentials: await of("SELECT grant_id AS v FROM credentials WHERE grant_id LIKE $1"),
      refresh: await of("SELECT grant_id AS v FROM oauth_refresh_tokens WHERE grant_id LIKE $1"),
    };
  }

  it(
    "by (user, web login): that login's codes and session grants; not another login's, not a connection's",
    async () => {
      await world("l");
      const got = await control.write((tx) =>
        voidLoginGrants(tx, USER, { login: "A-l" }, later(1)),
      );
      expect(got).toEqual({ grants: 1, credentials: 1, webSessions: 0 });
      const kept = ["g-b-l", "g-c-l", "g-o-l"];
      expect(await left("l")).toEqual({
        codes: ["c-b-l", "c-o-l"],
        devices: ["d-b-l", "d-p-l"],
        grants: kept,
        credentials: kept,
        refresh: kept,
      });
      const voided = await store().grant("g-a-l");
      expect(voided?.voidedAt).toBe(later(1));
    },
    T,
  );

  it(
    "by (user, platform session): that session's",
    async () => {
      await world("s");
      const got = await control.write((tx) => voidLoginGrants(tx, USER, { sid: "S2-s" }, later(1)));
      expect(got).toEqual({ grants: 1, credentials: 1, webSessions: 0 });
      const kept = ["g-a-s", "g-c-s", "g-o-s"];
      expect(await left("s")).toEqual({
        codes: ["c-a-s", "c-o-s"],
        devices: ["d-a-s", "d-p-s"],
        grants: kept,
        credentials: kept,
        refresh: kept,
      });
    },
    T,
  );

  it(
    "by (user, all): every login's of the user's, and nothing of another user's",
    async () => {
      await world("u");
      const got = await control.write((tx) => voidLoginGrants(tx, USER, { all: true }, later(1)));
      expect(got).toEqual({ grants: 2, credentials: 2, webSessions: 0 });
      const kept = ["g-c-u", "g-o-u"];
      expect(await left("u")).toEqual({
        codes: ["c-o-u"],
        devices: ["d-p-u"],
        grants: kept,
        credentials: kept,
        refresh: kept,
      });
      // Again: nothing more to void.
      expect(
        await control.write((tx) => voidLoginGrants(tx, USER, { all: true }, later(2))),
      ).toEqual({ grants: 0, credentials: 0, webSessions: 0 });
    },
    T,
  );
});

// A code taken on a second connection while a sign-out voids its login, the take's transaction held
// open with the code deleted and its grant inserted (as `takeCodeForGrant` does): the sign-out's
// deletion of the code waits for it, and its voiding, which comes after, then finds the new grant.
// Voiding first and deleting after would miss it. PGlite has one connection to a database.
describe.runIf(TEST_BACKEND === "postgres")("a code taken while its login signs out", () => {
  it(
    "the grant the code was taken for is voided",
    async () => {
      await control.write((tx) =>
        tx.query(
          `INSERT INTO oauth_codes (hash, client_id, redirect_uri, code_challenge, resource, user_id,
               login, tenant, scopes, expires_at)
             VALUES ('c-raced', $1, 'https://client.example/callback', $2, $3, $4, 'L-raced', $5,
               'saveslot.read', $6)`,
          [ID, CHALLENGE, EXT, USER, TENANT, later(60)],
        ),
      );
      const second = await secondConnection(join(root, "control"));
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let took!: () => void;
      const taken = new Promise<void>((resolve) => {
        took = resolve;
      });
      try {
        const taking = second.write(async (tx) => {
          await tx.query("DELETE FROM oauth_codes WHERE hash = 'c-raced'");
          await tx.query(
            `INSERT INTO oauth_grants (id, kind, principal, tenant, client_id, resource, created_at,
                 code_hash, login)
               VALUES ('g-raced', 'session', $1, $2, 'saveslot-cli', $3, $4, 'c-raced', 'L-raced')`,
            [USER, TENANT, EXT, NOW],
          );
          took();
          await held;
        });
        await taken;
        const voiding = control.write((tx) =>
          voidLoginGrants(tx, USER, { login: "L-raced" }, later(1)),
        );
        const first = await Promise.race([
          voiding.then(() => "voided"),
          new Promise((resolve) => setTimeout(() => resolve("waiting"), 500)),
        ]);
        release();
        await taking;
        expect({ first, got: await voiding }).toEqual({
          first: "waiting",
          got: { grants: 1, credentials: 0, webSessions: 0 },
        });
        expect((await store().grant("g-raced"))?.voidedAt).toBe(later(1));
      } finally {
        release();
        await second.close();
      }
    },
    T,
  );
});

// The sweep against a voiding on a second connection, the voiding held between marking its grant
// and deleting the grant's credentials (02-architecture §12 «Lock order»): the sweep locks the grants
// it is to delete before their credentials, the order a voiding keeps, so the two do not deadlock.
// PGlite has one connection to a database.
describe.runIf(TEST_BACKEND === "postgres")("the sweep while a grant is voided", () => {
  it(
    "waits for the voiding and then deletes the grant: no deadlock",
    async () => {
      const day = SESSION_GRANT_KEPT_SECONDS;
      const grant = "g-swept-under-a-voiding";
      await store().putGrant({
        id: grant,
        kind: "session",
        principal: USER,
        tenant: TENANT,
        clientId: "saveslot-cli",
        resource: EXT,
        createdAt: NOW,
        login: "L-swept-under-a-voiding",
      });
      // Expired more than a day before the sweep: the sweep deletes it, and then the grant.
      await cp().putCredential({
        hash: "9".repeat(64),
        kind: "session",
        principal: USER,
        tenant: TENANT,
        expiresAt: later(1),
        grant,
      });
      const second = await secondConnection(join(root, "control"));
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let marked!: () => void;
      const there = new Promise<void>((resolve) => {
        marked = resolve;
      });
      try {
        const voiding = second.write(async (tx) => {
          await tx.query("UPDATE oauth_grants SET voided_at = $2 WHERE id = $1", [grant, NOW]);
          marked();
          await held;
          await tx.query("DELETE FROM credentials WHERE grant_id = $1", [grant]);
        });
        await there;
        const sweeping = store().sweep(later(day * 3));
        await new Promise((resolve) => setTimeout(resolve, 500));
        release();
        const [v, s] = await Promise.allSettled([voiding, sweeping]);
        expect([v.status, s.status]).toEqual(["fulfilled", "fulfilled"]);
        expect(await store().grant(grant)).toBeUndefined();
      } finally {
        release();
        await second.close();
      }
    },
    T,
  );
});

// A credential of a grant written while a second connection voids that grant, the voiding's
// transaction held open (02-architecture «The authorization is checked when a credential is written»): the write waits for it and then sees the
// grant void, so no credential outlives its grant. PGlite has one connection to a database.
describe.runIf(TEST_BACKEND === "postgres")(
  "a credential written while its grant is voided",
  () => {
    it(
      "waits for the voiding, and is then not written",
      async () => {
        const grant = "g-voided-under-a-write";
        await store().putGrant({
          id: grant,
          kind: "connection",
          tenant: TENANT,
          clientId: ID,
          resource: EXT,
          createdAt: NOW,
        });
        const second = await secondConnection(join(root, "control"));
        let release!: () => void;
        const held = new Promise<void>((resolve) => {
          release = resolve;
        });
        let voided!: () => void;
        const begun = new Promise<void>((resolve) => {
          voided = resolve;
        });
        try {
          const voiding = second.write(async (tx) => {
            await tx.query("UPDATE oauth_grants SET voided_at = $2 WHERE id = $1", [grant, NOW]);
            await tx.query("DELETE FROM credentials WHERE grant_id = $1", [grant]);
            voided();
            await held;
          });
          await begun;
          const writing = store().putGrantCredential({
            hash: tokenHash("slc_written-under-a-voiding"),
            kind: "connection",
            principal: USER,
            tenant: TENANT,
            grant,
          });
          const first = await Promise.race([
            writing.then(() => "written"),
            new Promise((resolve) => setTimeout(() => resolve("waiting"), 500)),
          ]);
          release();
          await voiding;
          expect({ first, written: await writing }).toEqual({
            first: "waiting",
            written: "voided",
          });
          const left = await control.read((tx) =>
            tx.query("SELECT 1 FROM credentials WHERE grant_id = $1", [grant]),
          );
          expect(left.rows).toEqual([]);
        } finally {
          release();
          await second.close();
        }
      },
      T,
    );
  },
);

// The upgrade from format 3 (02-architecture §8 «The control database's upgrade»): every user session grant voided
// with its tokens, a connection's kept, the codes in flight cleared, all counted.
describe("the OAuth tables upgraded from format 3", () => {
  it(
    "voids the user session grants and their tokens, keeps a connection's, clears the codes; counted",
    async () => {
      const db = await testBackend().open(
        { kind: "pglite", dir: join(root, "upgrade-from-3") },
        { create: true },
      );
      try {
        await initControlPlane(db);
        await initOAuthTables(db);
        // As format 3 left them: no source columns, indexes or constraint, no
        // confirmations (format 5's), no login instant and no slot range (format 6's).
        await db.write((tx) =>
          tx.exec(`DROP TABLE confirmations;
            ALTER TABLE oauth_grants DROP CONSTRAINT oauth_grants_session_source;
            DROP INDEX oauth_grants_login; DROP INDEX oauth_grants_login_sid;
            DROP TABLE pending_operations;
            DROP TABLE recent_login_issues;
            ALTER TABLE oauth_grants DROP COLUMN login, DROP COLUMN login_sid, DROP COLUMN auth_time;
            ALTER TABLE oauth_codes DROP COLUMN login_sid, DROP COLUMN slot_range;
            ALTER TABLE oauth_device_codes DROP COLUMN login_sid;
            UPDATE control_meta SET value = '3' WHERE key = 'oauth_format';
            INSERT INTO tenants (id, owner, cell, database, state)
              VALUES ('${TENANT}', '${USER}', 'c1', 'd1', 'active');
            INSERT INTO oauth_grants (id, kind, principal, tenant, client_id, resource, created_at)
              VALUES ('g-cli', 'session', '${USER}', '${TENANT}', 'saveslot-cli', '${EXT}', '${NOW}'),
                     ('g-conn', 'connection', 'ci_1', '${TENANT}', '${ID}', '${EXT}', '${NOW}');
            INSERT INTO oauth_refresh_tokens (hash, grant_id, issued_at, expires_at)
              VALUES ('r-cli', 'g-cli', '${NOW}', '${later(60)}'),
                     ('r-conn', 'g-conn', '${NOW}', '${later(60)}');
            INSERT INTO credentials (hash, kind, principal, tenant, expires_at, grant_id)
              VALUES ('a-cli', 'session', '${USER}', '${TENANT}', '${later(60)}', 'g-cli'),
                     ('a-static', 'session', '${USER}', '${TENANT}', NULL, NULL),
                     ('a-conn', 'connection', 'ci_1', '${TENANT}', '${later(60)}', 'g-conn');
            INSERT INTO oauth_codes (hash, client_id, redirect_uri, code_challenge, resource,
                user_id, login, tenant, scopes, expires_at)
              VALUES ('c-1', '${ID}', 'https://client.example/callback', 'x', '${EXT}', '${USER}',
                'l-1', '${TENANT}', '[]', '${later(60)}');
            INSERT INTO web_forms (hash, bound_to, expires_at) VALUES ('f-1', 'l-1 q', '${later(60)}');
            INSERT INTO oauth_device_codes (device_hash, user_code, client_id, resource, state,
                user_id, login, tenant, expires_at, interval_s)
              VALUES ('d-1', 'BCDFGHJK', 'saveslot-cli', '${EXT}', 'approved', '${USER}', 'l-1',
                '${TENANT}', '${later(60)}', 5);`),
        );
        const told: unknown[] = [];
        await upgradeTables(db, [OAUTH_TABLES], { now: later(120), onEvent: (e) => told.push(e) });
        expect(told).toContainEqual({
          event: "control_upgrade_step",
          tables: "oauth",
          step: "3->4",
          counts: {
            grants_voided: 1,
            refresh_tokens_deleted: 1,
            credentials_deleted: 2,
            codes_cleared: 1,
            device_codes_cleared: 1,
            form_tokens_cleared: 1,
          },
        });
        const rows = async (sql: string) =>
          (await db.read((tx) => tx.query<Record<string, unknown>>(sql))).rows;
        expect(await rows("SELECT id, voided_at FROM oauth_grants ORDER BY id")).toEqual([
          { id: "g-cli", voided_at: later(120) },
          { id: "g-conn", voided_at: null },
        ]);
        expect(await rows("SELECT hash FROM oauth_refresh_tokens")).toEqual([{ hash: "r-conn" }]);
        expect(await rows("SELECT hash FROM credentials")).toEqual([{ hash: "a-conn" }]);
        expect(await rows("SELECT hash FROM oauth_codes")).toEqual([]);
        expect(await rows("SELECT hash FROM web_forms")).toEqual([]);
        expect(await rows("SELECT device_hash FROM oauth_device_codes")).toEqual([]);
        expect(await rows("SELECT value FROM control_meta WHERE key = 'oauth_format'")).toEqual([
          { value: String(OAUTH_FORMAT) },
        ]);
      } finally {
        await db.close();
      }
    },
    T,
  );
});
