// The server mode's process (06-cli §4.1 `saveslot server start`; 02-architecture §5, §9; 05-surfaces
// §14, §15) on a real control database and tenants, on either backend (`pnpm test:postgres` runs this
// file on PostgreSQL): what answers each request, in which order, what it refuses to start on, and
// how it closes. Fictional names.
//
// New passwords are hashed with cheap scrypt parameters (useScryptForTests): this file is not about
// the hash's cost. The real parameters are covered by service's local-accounts.test.ts.

import { mkdirSync, writeFileSync } from "node:fs";
import { Agent, createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { oauthTexts } from "@fluxvita/saveslot-server";
import {
  ACCOUNTS_FORMAT,
  APP_SCHEMA,
  addLocalUser,
  CALL_RECORD_FIELDS,
  CLIENT_FETCH_BOUNDS,
  CONTROL_FORMAT,
  CursorKeys,
  DEFAULT_APP_ROLE,
  type DiscardDatabase,
  databaseOf,
  escapeHtml,
  HandleKeyFileError,
  HOLD_KEEPALIVE,
  initControlPlane,
  initExternalLogin,
  initLocalAccounts,
  initOAuthTables,
  initWebTables,
  OAUTH_FORMAT,
  openOAuthStore,
  type ServerControlPlane,
  serverGeneration,
  stagingDatabaseOf,
  type TableFormatOverrides,
  type TenantId,
  type TenantPoolOptions,
  tokenHash,
  type UserId,
  withAppStorage,
  writeUserSession,
} from "@fluxvita/saveslot-service";
import { useScryptForTests } from "@fluxvita/saveslot-service/testing";
import {
  type ControlDatabase,
  checkDiscard,
  openControlDatabase,
  PostgresBackend,
  PostgresStoreError,
} from "@fluxvita/saveslot-store-postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { wayBack } from "../../server/src/oauth/hand-off.fixture.ts";
import {
  AS_CONTROL_FORMAT_1,
  AS_CONTROL_FORMAT_3,
} from "../../service/src/control-format.fixture.ts";
import {
  GOOD_HEADER,
  goodClientClaims,
  goodLogoutClaims,
  LOGOUT_HEADER,
  signAssertion,
  TEST_KEY,
} from "../../service/src/external-assertion.fixture.ts";
import { cellFromEnv } from "../../store-postgres/src/testing/server.fixture.ts";
import { testPostgres } from "../../store-postgres/src/testing/test-postgres.fixture.ts";
import {
  dropTestStorage,
  TEST_BACKEND,
  testBackend,
} from "../../test-backend/src/index.fixture.ts";
import { secondConnection } from "../../test-backend/src/second-connection.fixture.ts";
import { LEDGER } from "./contract-suite.fixture.ts";
import { SAMPLE_SLOT } from "./format-sample.fixture.ts";
import { httpDriver } from "./http-driver.fixture.ts";
import {
  CellIdentityRefused,
  CellUnreachable,
  ControlUpgradeFailed,
  ControlUpgradeNeedsAlone,
  cellBackend,
  cellDiscarder,
  cellIdentityOf,
  type RunningServer,
  type RunServerOptions,
  ServerAlreadyRunning,
  ServerConfigNotRecorded,
  ServerConfigRefused,
  ServerStartRefused,
  ServerStartStopped,
  runServer as startServer,
} from "./run-server.ts";
import type { ServerConfig } from "./server-config.ts";
import { IdentityTablesRefused } from "./server-identity.ts";
import {
  awaitServerLock,
  releaseServerLock,
  releaseSharedServerLock,
  SERVER_LOCK,
  shareServerLock,
  takeServerLock,
} from "./server-lock.ts";
import { serverRestore } from "./server-restore-command.ts";
import { testRoot } from "./test-root.fixture.ts";

/** A store the test backend opens: the control database of these tests. */
type Store = Awaited<ReturnType<ReturnType<typeof testBackend>["open"]>>;

const T = 120_000;
const NOW = "2026-11-21T08:00:00.000Z";
const PUBLIC = "http://127.0.0.1:8080";
const CELL = "main";
// First: its removal runs after every other hook of the file.
const tmp = testRoot("saveslot-run-server-", T);
const root = tmp.root;

let n = 0;
const stores: Store[] = [];
// Cheap scrypt for new passwords (see the head of the file); each hash records its own parameters.
beforeAll(() => useScryptForTests({ N: 2 ** 10, r: 8, p: 1 }));
afterAll(() => useScryptForTests(undefined));

// A test's own control databases are closed once it ends, so that their connections do not add up
// over the file; those a describe's beforeAll opened, shared by its tests, at the end of the file.
let ownFrom = 0;
beforeEach(() => {
  ownFrom = stores.length;
});
afterEach(async () => {
  for (const s of stores.splice(ownFrom)) await tmp.closeWarned("a control database", s);
}, T);
afterAll(async () => {
  for (const s of stores) await tmp.closeWarned("a control database", s);
}, T);

/** A server, named as still open until it is closed. */
const runServer = async (o: RunServerOptions) => {
  const s = await startServer(o);
  return tmp.track(`the server on port ${s.address.port}`, s);
};

/**
 * Holds a tenant storage's opening or closing back: `opened` told and `release` awaited before an
 * open; `closing` awaited before a close, `closed` told after it.
 */
interface Gate {
  opened?: () => void;
  release?: Promise<void>;
  closing?: Promise<void>;
  closed?: () => void;
}

/**
 * A server tenant's database is a directory of the test backend; `gate` holds an open or a close
 * back.
 */
function tenants(gate?: Gate) {
  const dir = join(root, `tenants${n++}`);
  let closed = 0;
  /** Every tenant storage opened, latest last. */
  const opened: Awaited<ReturnType<ReturnType<typeof testBackend>["open"]>>[] = [];
  const backend: TenantPoolOptions["backend"] = {
    open: async (ref, opts) => {
      if (ref.kind !== "postgres") throw new Error("a server tenant's storage is a database");
      gate?.opened?.();
      await gate?.release;
      const s = await testBackend().open(
        { kind: "pglite", dir: join(dir, ref.cell, ref.database) },
        opts,
      );
      opened.push(s);
      const close = s.close.bind(s);
      return tmp.track(
        `the tenant database ${ref.database}`,
        Object.assign(s, {
          close: async () => {
            await gate?.closing;
            closed++;
            await close();
            gate?.closed?.();
          },
        }),
      );
    },
  };
  return { backend, dir, closed: () => closed, opened };
}

/**
 * A control database with the tables `server init` makes for the local accounts, or for the
 * external login with `external`; told to, it leaves the provider's, the authorization server's
 * or every table out.
 */
async function controlDb(
  o: { provider?: boolean; external?: boolean; control?: boolean; oauth?: boolean } = {},
) {
  const dir = join(root, `control${n++}`);
  const store = tmp.track(
    `the control database ${dir}`,
    await testBackend().open({ kind: "pglite", dir }, { create: true }),
  );
  stores.push(store);
  const cp = o.control === false ? undefined : await initControlPlane(store);
  if (cp !== undefined && o.oauth !== false) await initOAuthTables(store);
  const made = o.provider !== false && cp !== undefined;
  if (made && o.external === true) await initExternalLogin(store);
  const accounts = made && o.external !== true ? await initLocalAccounts(store) : undefined;
  let closes = 0;
  // Closing it is counted, not done: the test reads the store after.
  const db: ControlDatabase = {
    read: store.read.bind(store),
    write: store.write.bind(store),
    close: async () => {
      closes++;
    },
    onLost: () => {},
  };
  return { store, cp, accounts, db, dir, closes: () => closes };
}

/** A user session's token for `user`, written as an identity provider writes one. */
const sessionFor = (store: Store, user: UserId) =>
  store.write((tx) => writeUserSession(tx, user, { expiresAt: "2099-01-01T00:00:00.000Z" }));

/** The control database's tables, by name. */
const tableNames = (store: Store) =>
  store.read(async (tx) =>
    (
      await tx.query<{ t: string }>(
        "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1",
      )
    ).rows.map((r) => r.t),
  );

/** The external login's settings, with a key file of the test platform's public key. */
function externalSettings(): NonNullable<ServerConfig["identity"]> {
  const keysFile = join(root, `platform-keys${n++}.json`);
  writeFileSync(keysFile, JSON.stringify({ keys: [TEST_KEY.public] }), { mode: 0o600 });
  return {
    issuer: "https://platform.example",
    loginUrl: "https://platform.example/login",
    keysFile,
  };
}

function config(over: Partial<ServerConfig> = {}): ServerConfig {
  const keys = join(root, `keys${n++}`);
  mkdirSync(keys, { mode: 0o700 });
  return {
    control: { cell: { host: "unused", user: "unused" }, database: "unused" },
    cell: { host: "unused", user: "unused" },
    cellName: CELL,
    publicUrl: PUBLIC,
    handleKeyFile: join(keys, "handle-key"),
    listen: { host: "127.0.0.1", port: 0 },
    trustedProxies: ["127.0.0.1"],
    allowedOrigins: [],
    // No drain: a test that closes a server does not wait for a load balancer.
    shutdown: { drainSeconds: 0, timeoutSeconds: 30 },
    tenants: { maxOpen: 50, idleSeconds: 300 },
    residueRewriteLimitMb: 64,
    deletionGraceSeconds: 604800,
    ...over,
  };
}

interface Reply {
  readonly status: number;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly body: string;
}

function send(
  s: RunningServer,
  o: {
    method?: string;
    path: string;
    headers?: Record<string, string>;
    body?: string;
    /**
     * On a connection of its own, not one the default agent keeps alive: what a new client does.
     * A kept-alive socket the server has closed answers a write with ECONNRESET, not the refusal a
     * new connection to a server that listens no more gets.
     */
    fresh?: boolean;
  },
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: s.address.host,
        port: s.address.port,
        method: o.method ?? "GET",
        path: o.path,
        headers: o.headers ?? {},
        ...(o.fresh === true ? { agent: false } : {}),
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8").on("data", (c: string) => {
          body += c;
        });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      },
    );
    req.on("error", reject);
    if (o.body !== undefined) req.write(o.body);
    req.end();
  });
}

/** The hosted console's origin, as its browser sends it. */
const CONSOLE = "https://console.example";

/** A reply's CORS headers (and `Vary`), by name. */
const corsOf = (r: Reply) =>
  Object.fromEntries(
    Object.entries(r.headers).filter(([k]) => k.startsWith("access-control-") || k === "vary"),
  );

const FORM = { "content-type": "application/x-www-form-urlencoded" };
/** The login page, as an authorization page sends a browser there (05-surfaces §15). */
const LOGIN_PAGE = "/account/login?return_to=%2Foauth%2F";

/** A login form for a source: its token and the cookie it is bound to. */
async function loginForm(s: RunningServer, source: string) {
  const r = await send(s, { path: LOGIN_PAGE, headers: { "x-forwarded-for": source } });
  const token = /name="form_token" value="([^"]+)"/.exec(r.body)?.[1];
  const cookie = [r.headers["set-cookie"]].flat()[0]?.split(";")[0];
  if (token === undefined || cookie === undefined) throw new Error("no login form");
  return { token, cookie };
}

/** One login with a wrong password from `source`: its status. */
async function failedLogin(s: RunningServer, source: string, name: string): Promise<number> {
  const f = await loginForm(s, source);
  const r = await send(s, {
    method: "POST",
    path: "/account/login",
    headers: { ...FORM, cookie: f.cookie, "x-forwarded-for": source },
    body: new URLSearchParams({
      form_token: f.token,
      return_to: "/oauth/",
      name,
      password: "not-the-password",
    }).toString(),
  });
  return r.status;
}

describe("runServer: what answers which request", () => {
  let s: RunningServer;
  let session = "";
  let c: Awaited<ReturnType<typeof controlDb>>;
  let user: UserId;
  let tenantId: TenantId;
  beforeAll(async () => {
    c = await controlDb();
    const t = tenants();
    const cfg = config();
    await CursorKeys.createFile(cfg.handleKeyFile);
    const accounts = c.accounts as NonNullable<typeof c.accounts>;
    const cp = c.cp as ServerControlPlane;
    ({ user } = await addLocalUser(accounts, {
      control: cp,
      backend: t.backend,
      name: "alex",
      password: "correct horse battery",
      cell: CELL,
      cells: new Set([CELL]),
      now: NOW,
    }));
    tenantId = (await cp.tenantOf(user))?.id as TenantId;
    session = await sessionFor(c.store, user);
    s = await runServer({
      config: cfg,
      version: "0.0.0-test",
      openControl: async () => c.db,
      backend: t.backend,
      now: () => NOW,
    });
  }, T);
  afterAll(async () => {
    await s?.close();
  }, T);

  it("GET /health takes no token", async () => {
    const r = await send(s, { path: "/health" });
    expect(r.status).toBe(200);
    expect(JSON.parse(r.body)).toMatchObject({ state: "ready", version: "0.0.0-test" });
    // How long an idle connection is kept.
    expect(r.headers["keep-alive"]).toBe("timeout=80");
  });

  it("GET /ready takes no token, nor a trusted proxy: 200 while ready, the body /health's", async () => {
    // From a source no proxy vouches for: /ready is answered before the request's source is read.
    const r = await send(s, { path: "/ready", headers: { "x-forwarded-for": "not an address" } });
    expect(r.status).toBe(200);
    expect(r.headers["cache-control"]).toBe("no-store");
    expect(JSON.parse(r.body)).toMatchObject({ state: "ready", version: "0.0.0-test" });
    // GET only: another method goes where any other path does.
    expect((await send(s, { method: "POST", path: "/ready" })).status).toBe(404);
  });

  it("a path nothing answers: 404 with no body", async () => {
    expect(await send(s, { path: "/elsewhere" })).toMatchObject({ status: 404, body: "" });
  });

  it("/v1/ with no token: 401, the challenge naming the protected resource's metadata", async () => {
    const r = await send(s, { path: "/v1/slots" });
    expect(r.status).toBe(401);
    expect(r.headers["www-authenticate"]).toContain(
      `resource_metadata="${PUBLIC}/.well-known/oauth-protected-resource"`,
    );
  });

  it(
    "a user session's token reaches its tenant",
    async () => {
      const r = await send(s, {
        path: "/v1/slots",
        headers: { authorization: `Bearer ${session}` },
      });
      expect(r.status).toBe(200);
    },
    T,
  );

  it("the authorization server's metadata: the external address is the issuer and the resource", async () => {
    const as = await send(s, { path: "/.well-known/oauth-authorization-server" });
    expect(as.status).toBe(200);
    expect(JSON.parse(as.body)).toMatchObject({
      issuer: PUBLIC,
      token_endpoint: `${PUBLIC}/oauth/token`,
    });
    const pr = await send(s, { path: "/.well-known/oauth-protected-resource" });
    expect(JSON.parse(pr.body)).toMatchObject({
      resource: PUBLIC,
      authorization_servers: [PUBLIC],
    });
  });

  it("dynamic client registration is on by default: named in the metadata, a client ID signed by the handle key file's", async () => {
    const as = JSON.parse(
      (await send(s, { path: "/.well-known/oauth-authorization-server" })).body,
    );
    expect(as.registration_endpoint).toBe(`${PUBLIC}/oauth/register`);
    const r = await send(s, {
      method: "POST",
      path: "/oauth/register",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "Example Agent",
        redirect_uris: ["https://agent.example/cb"],
      }),
    });
    expect(r.status).toBe(201);
    expect(JSON.parse(r.body).client_id).toMatch(/^dcr_/);
  });

  it("a page of another site: 403 before /v1/ and /mcp, plain text; the external origin goes on", async () => {
    const auth = { authorization: `Bearer ${session}` };
    for (const path of ["/v1/slots", "/mcp"]) {
      const r = await send(s, { path, headers: { ...auth, origin: "https://evil.example" } });
      expect(r.status).toBe(403);
      expect(r.headers["content-type"]).toContain("text/plain");
    }
    // Matched on the parsed path, as the adapters are: an absolute-form target is no way around it.
    const abs = await send(s, {
      path: "http://elsewhere.example/v1/slots",
      headers: { ...auth, origin: "https://evil.example" },
    });
    expect(abs.status).toBe(403);
    const ok = await send(s, { path: "/v1/slots", headers: { ...auth, origin: PUBLIC } });
    expect(ok.status).toBe(200);
    // The identity provider's and the authorization server's pages have checks of their own.
    const page = await send(s, { path: LOGIN_PAGE, headers: { origin: "https://evil.example" } });
    expect(page.status).toBe(200);
    // Nor is any other path the guard's: what nothing answers is still 404.
    const elsewhere = await send(s, {
      path: "/elsewhere",
      headers: { origin: "https://evil.example" },
    });
    expect(elsewhere.status).toBe(404);
  });

  it("no origins listed (the default): another site's page gets no CORS headers, its preflight no answer", async () => {
    const from = { origin: CONSOLE };
    const api = await send(s, {
      path: "/v1/slots",
      headers: { ...from, authorization: `Bearer ${session}` },
    });
    expect(api.status).toBe(403);
    for (const path of ["/oauth/token", "/oauth/revoke"]) {
      const r = await send(s, { method: "POST", path, headers: { ...from, ...FORM }, body: "" });
      expect(r.status).toBe(400);
      expect(corsOf(r)).toEqual({});
      expect((await send(s, { method: "OPTIONS", path, headers: from })).status).toBe(405);
    }
    expect(corsOf(api)).toEqual({});
    const preflight = await send(s, { method: "OPTIONS", path: "/v1/slots", headers: from });
    expect([preflight.status, corsOf(preflight)]).toEqual([403, {}]);
    // Nor does any response vary with Origin while none is listed.
    const none = await send(s, { path: "/v1/slots" });
    expect([none.status, corsOf(none)]).toEqual([401, {}]);
  });

  it(
    "a token of an authorization is good only at the address it was issued for",
    async () => {
      const oauth = await openOAuthStore(c.store);
      const grantFor = async (id: string, resource: string) => {
        await oauth.putGrant({
          id,
          kind: "session",
          principal: user,
          tenant: tenantId,
          clientId: "saveslot-cli",
          resource,
          createdAt: NOW,
          // A CLI sign-in's source: the web login it was approved under.
          login: "lg-for-this-test",
        });
        return c.store.write((tx) =>
          writeUserSession(tx, user, { grant: id, expiresAt: "2099-01-01T00:00:00.000Z" }),
        );
      };
      const here = await grantFor("g-here", PUBLIC);
      const there = await grantFor("g-there", "https://elsewhere.example");
      const status = async (t: string) =>
        (await send(s, { path: "/v1/slots", headers: { authorization: `Bearer ${t}` } })).status;
      expect(await status(here)).toBe(200);
      expect(await status(there)).toBe(401);
    },
    T,
  );

  it("the CLI's device sign-in starts here, its verification page at the external address", async () => {
    const r = await send(s, {
      method: "POST",
      path: "/oauth/device",
      headers: FORM,
      body: new URLSearchParams({ client_id: "saveslot-cli", resource: PUBLIC }).toString(),
    });
    expect(r.status).toBe(200);
    const d = JSON.parse(r.body) as { device_code: string; verification_uri: string };
    expect(d.device_code).toBeTruthy();
    expect(d.verification_uri.startsWith(`${PUBLIC}/`)).toBe(true);
    const page = await send(s, { path: d.verification_uri.slice(PUBLIC.length) });
    expect(page.status).not.toBe(404);
  });

  it("/account/login is the local accounts' page, with its form cookie", async () => {
    const r = await send(s, { path: LOGIN_PAGE });
    expect(r.status).toBe(200);
    expect(r.headers["content-type"]).toContain("text/html");
    expect(r.body).toContain('name="form_token"');
    expect(String(r.headers["set-cookie"])).toContain("saveslot_login_form=");
  });

  it(
    "a local login lasts 12 hours: its cookie's Max-Age (05-surfaces §15)",
    async () => {
      const f = await loginForm(s, "203.0.113.9");
      const r = await send(s, {
        method: "POST",
        path: "/account/login",
        headers: { ...FORM, cookie: f.cookie, "x-forwarded-for": "203.0.113.9" },
        body: new URLSearchParams({
          form_token: f.token,
          return_to: "/oauth/",
          name: "alex",
          password: "correct horse battery",
        }).toString(),
      });
      expect(r.status).toBe(303);
      const login = [r.headers["set-cookie"]].flat().find((c) => c?.startsWith("saveslot_login="));
      expect(login).toContain("Max-Age=43200");
    },
    T,
  );

  it("an absolute-form target goes where its path does, on every route", async () => {
    const abs = (path: string) => `http://elsewhere.example${path}`;
    expect((await send(s, { path: abs("/health") })).status).toBe(200);
    const page = await send(s, { path: abs(LOGIN_PAGE) });
    expect(page.status).toBe(200);
    expect(page.body).toContain('name="form_token"');
    expect((await send(s, { path: abs("/v1/slots") })).status).toBe(401);
    expect((await send(s, { path: abs("/.well-known/oauth-authorization-server") })).status).toBe(
      200,
    );
    expect((await send(s, { method: "POST", path: abs("/oauth/token") })).status).toBe(400);
    expect((await send(s, { path: abs("/elsewhere") })).status).toBe(404);
    const mcp = (path: string) =>
      send(s, {
        method: "POST",
        path,
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
      });
    const relative = await mcp("/mcp");
    expect(relative.status).not.toBe(404);
    expect((await mcp(abs("/mcp"))).status).toBe(relative.status);
  });

  it(
    "behind a trusted proxy, X-Forwarded-For's address is the source failed logins count by",
    async () => {
      const statuses: number[] = [];
      for (let i = 0; i < 6; i++) statuses.push(await failedLogin(s, "203.0.113.5", "alex"));
      expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
      // Another source behind the same proxy is not held back with it.
      expect(await failedLogin(s, "203.0.113.6", "alex")).toBe(401);
    },
    T,
  );
});

// One control database, servers one after another (06-cli §4.1 `server start`): the control
// database upgraded by the server that holds the lock alone; the settings every server shares
// recorded, a change logged; a login form one server gave taken by the next, the key file shared.
describe("runServer: servers one after another on one control database", () => {
  const start = async (
    c: Awaited<ReturnType<typeof controlDb>>,
    cfg: ServerConfig,
    warned: [string, Readonly<Record<string, string>>][],
  ) =>
    runServer({
      config: cfg,
      version: "0.0.0-test",
      openControl: async () => c.db,
      backend: tenants().backend,
      warn: (event, fields) => warned.push([event, fields]),
    });

  it(
    "a control database of format 1 is upgraded at start, each step logged",
    async () => {
      const c = await controlDb();
      await c.store.write((tx) => tx.exec(AS_CONTROL_FORMAT_1));
      const cfg = config();
      await CursorKeys.createFile(cfg.handleKeyFile);
      const warned: [string, Readonly<Record<string, string>>][] = [];
      const s = await start(c, cfg, warned);
      await s.close();
      expect(warned.filter(([e]) => e.startsWith("control_upgrad"))).toEqual([
        ["control_upgrading", { tables: "control", from: "1", to: "8" }],
        ["control_upgrade_step", { tables: "control", step: "1->2" }],
        ["control_upgrade_step", { tables: "control", step: "2->3" }],
        ["control_upgrade_step", { tables: "control", step: "3->4" }],
        ["control_upgrade_step", { tables: "control", step: "4->5" }],
        ["control_upgrade_step", { tables: "control", step: "5->6" }],
        ["control_upgrade_step", { tables: "control", step: "6->7" }],
        ["control_upgrade_step", { tables: "control", step: "7->8" }],
        ["control_upgraded", { tables: "control", from: "1", to: "8" }],
      ]);
      const f = await c.store.read((tx) =>
        tx.query<{ value: string }>("SELECT value FROM control_meta WHERE key = 'format'"),
      );
      expect(f.rows[0]?.value).toBe(String(CONTROL_FORMAT));
    },
    T,
  );

  it(
    "the residue clean-up's grants checked once at start: those missing warned of (residue_cleanup_unavailable), with where to grant pg_switch_wal(); none missing, or the check failing, no warning",
    async () => {
      const start = async (answer: () => Promise<readonly string[]>) => {
        const c = await controlDb();
        const cfg = config();
        await CursorKeys.createFile(cfg.handleKeyFile);
        const warned: [string, Readonly<Record<string, string>>][] = [];
        const asked: string[] = [];
        const s = await runServer({
          config: cfg,
          version: "0.0.0-test",
          openControl: async () => c.db,
          // As the PostgreSQL backend answers, asked on the cell's maintenance database.
          backend: Object.assign(tenants().backend, {
            residueGrants: (cell: string) => {
              asked.push(cell);
              return answer();
            },
          }),
          warn: (event, fields) => warned.push([event, fields]),
        });
        await s.close();
        return {
          cfg,
          asked,
          warned: warned.filter(([e]) => e === "residue_cleanup_unavailable"),
        };
      };
      const missing = await start(async () => ["pg_maintain", "pg_switch_wal"]);
      expect(missing.asked).toEqual([missing.cfg.cellName]);
      expect(missing.warned).toEqual([
        [
          "residue_cleanup_unavailable",
          {
            missing: "pg_maintain,pg_switch_wal",
            grant: `GRANT EXECUTE ON FUNCTION pg_switch_wal() TO "${missing.cfg.cell.user}"`,
            in: missing.cfg.cell.maintenanceDatabase ?? "postgres",
          },
        ],
      ]);
      expect((await start(async () => [])).warned).toEqual([]);
      const failed = await start(async () => {
        throw new Error("the maintenance database could not be reached");
      });
      expect(failed.asked).toHaveLength(1);
      expect(failed.warned).toEqual([]);
    },
    T,
  );

  it(
    "another group of an older format is upgraded at start too, its steps logged with the group and what they counted (02-architecture §8)",
    async () => {
      const c = await controlDb();
      const cfg = config();
      await CursorKeys.createFile(cfg.handleKeyFile);
      const warned: [string, Readonly<Record<string, string>>][] = [];
      const s = await runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => c.db,
        backend: tenants().backend,
        warn: (event, fields) => warned.push([event, fields]),
        testing: {
          tableFormats: {
            oauth: {
              current: OAUTH_FORMAT + 1,
              steps: [{ from: OAUTH_FORMAT, run: async () => ({ grants_voided: 2 }) }],
            },
          },
        },
      });
      await s.close();
      const step = `${OAUTH_FORMAT}->${OAUTH_FORMAT + 1}`;
      expect(warned.filter(([e]) => e.startsWith("control_upgrad"))).toEqual([
        [
          "control_upgrading",
          { tables: "oauth", from: String(OAUTH_FORMAT), to: String(OAUTH_FORMAT + 1) },
        ],
        ["control_upgrade_step", { tables: "oauth", step, grants_voided: "2" }],
        [
          "control_upgraded",
          { tables: "oauth", from: String(OAUTH_FORMAT), to: String(OAUTH_FORMAT + 1) },
        ],
      ]);
      const f = await c.store.read((tx) =>
        tx.query<{ value: string }>("SELECT value FROM control_meta WHERE key = 'oauth_format'"),
      );
      expect(f.rows[0]?.value).toBe(String(OAUTH_FORMAT + 1));
    },
    T,
  );

  it(
    "a step of a group's upgrade that fails: the start refused, the group, the step and the SQLSTATE in the log, the group left as it was",
    async () => {
      const c = await controlDb();
      const cfg = config();
      await CursorKeys.createFile(cfg.handleKeyFile);
      const warned: [string, Readonly<Record<string, string>>][] = [];
      const step = `${OAUTH_FORMAT}->${OAUTH_FORMAT + 1}`;
      const e = await runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => c.db,
        backend: tenants().backend,
        warn: (event, fields) => warned.push([event, fields]),
        testing: {
          tableFormats: {
            oauth: {
              current: OAUTH_FORMAT + 1,
              steps: [{ from: OAUTH_FORMAT, run: "SELECT 1/0" }],
            },
          },
        },
      }).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(ControlUpgradeFailed);
      expect(e).toMatchObject({ tables: "oauth", step });
      const failed = warned.filter(([event]) => event === "control_upgrade_failed");
      expect(failed).toEqual([
        [
          "control_upgrade_failed",
          {
            tables: "oauth",
            step,
            sql_state: "22012",
          },
        ],
      ]);
      // Begun, not done: no step told, nothing upgraded.
      expect(warned.map(([event]) => event).filter((x) => x.startsWith("control_upgrad"))).toEqual([
        "control_upgrading",
        "control_upgrade_failed",
      ]);
      const f = await c.store.read((tx) =>
        tx.query<{ value: string }>("SELECT value FROM control_meta WHERE key = 'oauth_format'"),
      );
      expect(f.rows[0]?.value).toBe(String(OAUTH_FORMAT));
    },
    T,
  );

  it(
    "the settings recorded at the first start; one changed is logged at the next, by name only",
    async () => {
      const c = await controlDb();
      const cfg = config();
      await CursorKeys.createFile(cfg.handleKeyFile);
      const warned: [string, Readonly<Record<string, string>>][] = [];
      await (await start(c, cfg, warned)).close();
      const recorded = async () =>
        (
          await c.store.read((tx) =>
            tx.query<{ value: string }>(
              "SELECT value FROM control_meta WHERE key = 'config_fingerprint'",
            ),
          )
        ).rows[0]?.value;
      const first = await recorded();
      expect(first).toBeDefined();
      await (await start(c, cfg, warned)).close();
      expect(await recorded()).toBe(first);
      expect(warned.map(([e]) => e)).not.toContain("config_fingerprint_changed");
      await (await start(c, { ...cfg, allowedOrigins: ["https://app.example"] }, warned)).close();
      expect(warned.filter(([e]) => e === "config_fingerprint_changed")).toEqual([
        ["config_fingerprint_changed", { items: "allowed_origins" }],
      ]);
      expect(await recorded()).not.toBe(first);
      expect(await recorded()).not.toContain("app.example");
    },
    T,
  );

  it(
    "a login form one server gave is taken by the next; under another key file it is not",
    async () => {
      const c = await controlDb();
      const cfg = config();
      await CursorKeys.createFile(cfg.handleKeyFile);
      const warned: [string, Readonly<Record<string, string>>][] = [];
      const one = await start(c, cfg, warned);
      const f = await loginForm(one, "203.0.113.20");
      await one.close();
      const post = (s: RunningServer) =>
        send(s, {
          method: "POST",
          path: "/account/login",
          headers: { ...FORM, cookie: f.cookie, "x-forwarded-for": "203.0.113.20" },
          body: new URLSearchParams({
            form_token: f.token,
            return_to: "/oauth/",
            name: "nobody-here",
            password: "not-the-password",
          }).toString(),
        });
      // The form taken: the login itself fails (no such account), not the form.
      const two = await start(c, cfg, warned);
      try {
        expect((await post(two)).status).toBe(401);
      } finally {
        await two.close();
      }
      // Another key file (a deployment that changed it, every server stopped): the form is not.
      const other = config();
      await CursorKeys.createFile(other.handleKeyFile);
      const three = await start(c, { ...cfg, handleKeyFile: other.handleKeyFile }, warned);
      try {
        expect((await post(three)).status).toBe(400);
      } finally {
        await three.close();
      }
    },
    T,
  );
});

describe("runServer: no trusted proxy", () => {
  it(
    "X-Forwarded-For counts for nothing: every request's source is its connection's",
    async () => {
      const c = await controlDb();
      const t = tenants();
      const cfg = config({ trustedProxies: [] });
      await CursorKeys.createFile(cfg.handleKeyFile);
      await addLocalUser(c.accounts as NonNullable<typeof c.accounts>, {
        control: c.cp as ServerControlPlane,
        backend: t.backend,
        name: "devon",
        password: "correct horse battery",
        cell: CELL,
        cells: new Set([CELL]),
        now: NOW,
      });
      const s = await runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => c.db,
        backend: t.backend,
        now: () => NOW,
      });
      try {
        const statuses: number[] = [];
        // Each from a source of its own, as written: all are the one connection's address.
        for (let i = 0; i < 6; i++)
          statuses.push(await failedLogin(s, `203.0.113.${20 + i}`, "devon"));
        expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
      } finally {
        await s.close();
      }
    },
    T,
  );
});

// SAVESLOT_SETUP_URL reaches the HTTP API's messages (05-surfaces §14): the 401 and the 404 of a
// request to no route under /v1/ name the setup page; /mcp's 401 does not.
describe("runServer: the setup page in the HTTP API's messages", () => {
  it(
    "the 401 and a /v1/ route 404 end with the setup page; /mcp's 401 is unchanged",
    async () => {
      const SETUP = "https://docs.example/connect";
      const hint = `; to connect an agent, read ${SETUP}`;
      const c = await controlDb();
      const t = tenants();
      const cfg = config({ setupUrl: SETUP });
      await CursorKeys.createFile(cfg.handleKeyFile);
      const { user } = await addLocalUser(c.accounts as NonNullable<typeof c.accounts>, {
        control: c.cp as ServerControlPlane,
        backend: t.backend,
        name: "rio",
        password: "correct horse battery",
        cell: CELL,
        cells: new Set([CELL]),
        now: NOW,
      });
      const session = await sessionFor(c.store, user);
      const s = await runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => c.db,
        backend: t.backend,
        now: () => NOW,
      });
      try {
        const unauthenticated = await send(s, { path: "/v1/slots" });
        expect(unauthenticated.status).toBe(401);
        expect(JSON.parse(unauthenticated.body).error).toMatchObject({
          code: "unauthenticated",
          message: `the credential is not good${hint}`,
        });
        const noRoute = await send(s, {
          path: "/v1/slots/nutrition/tables/meals/rows",
          headers: { authorization: `Bearer ${session}` },
        });
        expect(noRoute.status).toBe(404);
        expect(JSON.parse(noRoute.body).error).toEqual({
          code: "not_found",
          message: `no such route${hint}`,
          reason: "route",
        });
        const mcp = await send(s, {
          method: "POST",
          path: "/mcp",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
        });
        expect(mcp.status).toBe(401);
        expect(mcp.body).not.toContain(SETUP);
      } finally {
        await s.close();
      }
    },
    T,
  );
});

describe("runServer: a trusted proxy range", () => {
  it(
    "a connection inside the range is a trusted proxy: X-Forwarded-For's address is the source",
    async () => {
      const c = await controlDb();
      const t = tenants();
      // The loopback connection is inside 127.0.0.0/8, not a single address listed.
      const cfg = config({ trustedProxies: ["127.0.0.0/8"] });
      await CursorKeys.createFile(cfg.handleKeyFile);
      await addLocalUser(c.accounts as NonNullable<typeof c.accounts>, {
        control: c.cp as ServerControlPlane,
        backend: t.backend,
        name: "kai",
        password: "correct horse battery",
        cell: CELL,
        cells: new Set([CELL]),
        now: NOW,
      });
      const s = await runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => c.db,
        backend: t.backend,
        now: () => NOW,
      });
      try {
        const statuses: number[] = [];
        for (let i = 0; i < 6; i++) statuses.push(await failedLogin(s, "203.0.113.40", "kai"));
        expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
        // Another source behind the same range is not held back with it.
        expect(await failedLogin(s, "203.0.113.41", "kai")).toBe(401);
      } finally {
        await s.close();
      }
    },
    T,
  );
});

// The request ID and the request line (02-architecture §9 «The service log»; 05-surfaces §14): taken from
// X-Request-Id only from a trusted proxy and only in its shape, else made; echoed on every answer;
// in the request line (record "request", v, at) and in the call record.
describe("runServer: the request ID", () => {
  async function serving(over: Partial<ServerConfig>) {
    const c = await controlDb();
    const t = tenants();
    const cfg = config({ callRecords: true, ...over });
    await CursorKeys.createFile(cfg.handleKeyFile);
    const { user } = await addLocalUser(c.accounts as NonNullable<typeof c.accounts>, {
      control: c.cp as ServerControlPlane,
      backend: t.backend,
      name: "remy",
      password: "correct horse battery",
      cell: CELL,
      cells: new Set([CELL]),
      now: NOW,
    });
    const token = await sessionFor(c.store, user);
    const logged: Record<string, unknown>[] = [];
    const lines: string[] = [];
    const s = await runServer({
      config: cfg,
      version: "0.0.0-test",
      openControl: async () => c.db,
      backend: t.backend,
      now: () => NOW,
      log: (f) => logged.push({ ...f }),
      callRecordSink: async (line) => {
        lines.push(line);
      },
    });
    const records = async (n: number) => {
      for (let i = 0; i < 200 && lines.length < n; i++) await new Promise((r) => setTimeout(r, 5));
      return lines.map((l) => JSON.parse(l) as Record<string, unknown>);
    };
    const get = (path: string, id?: string) =>
      send(s, {
        path,
        headers: {
          authorization: `Bearer ${token}`,
          ...(id !== undefined ? { "x-request-id": id } : {}),
        },
      });
    return { s, logged, records, get };
  }
  const MADE = /^req_[0-9a-f]{32}$/;

  it(
    "from a trusted proxy, one of its shape is taken, echoed, and in the request line and the call record",
    async () => {
      // The loopback connection is a trusted proxy here.
      const x = await serving({ trustedProxies: ["127.0.0.0/8"] });
      try {
        expect((await x.get("/health", "lb-7.a:b_c")).headers["x-request-id"]).toBe("lb-7.a:b_c");
        const r = await x.get("/v1/slots", "edge:42");
        expect(r.status).toBe(200);
        expect(r.headers["x-request-id"]).toBe("edge:42");
        const line = x.logged.find((l) => l["route"] !== undefined && l["request"] === "edge:42");
        expect(line).toMatchObject({ record: "request", v: 1, request: "edge:42", status: 200 });
        expect(String(line?.["at"])).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/);
        const [call] = await x.records(1);
        expect(call).toMatchObject({ record: "call", request: "edge:42" });
        // Not of its shape: one is made in its place.
        for (const bad of ["has space", "a".repeat(129), "", "semi;colon"]) {
          expect(String((await x.get("/v1/slots", bad)).headers["x-request-id"])).toMatch(MADE);
        }
        expect((await x.get("/v1/slots", "a".repeat(128))).headers["x-request-id"]).toBe(
          "a".repeat(128),
        );
      } finally {
        await x.s.close();
      }
    },
    T,
  );

  it(
    "from anyone else, one is made: each request its own, on every answer",
    async () => {
      const x = await serving({ trustedProxies: [] });
      try {
        const a = await x.get("/v1/slots", "chosen-by-the-client");
        const b = await x.get("/ready", "chosen-by-the-client");
        const ids = [a.headers["x-request-id"], b.headers["x-request-id"]].map(String);
        for (const id of ids) expect(id).toMatch(MADE);
        expect(ids[0]).not.toBe(ids[1]);
        expect(x.logged.some((l) => l["request"] === "chosen-by-the-client")).toBe(false);
      } finally {
        await x.s.close();
      }
    },
    T,
  );
});

// A deployment's listed origins (05-surfaces §13): a browser page of the hosted console calls
// /v1/, /oauth/token and /oauth/revoke directly; another site's page gets no CORS headers, and /mcp
// takes no page of another site, listed or not. No response allows credentials.
describe("runServer: origins a deployment lists", () => {
  let s: RunningServer;
  let session = "";
  const LISTED = { origin: CONSOLE };
  const OTHER = { origin: "https://evil.example" };
  beforeAll(async () => {
    const c = await controlDb();
    const t = tenants();
    const cfg = config({ allowedOrigins: ["https://elsewhere.example", CONSOLE] });
    await CursorKeys.createFile(cfg.handleKeyFile);
    const { user } = await addLocalUser(c.accounts as NonNullable<typeof c.accounts>, {
      control: c.cp as ServerControlPlane,
      backend: t.backend,
      name: "robin",
      password: "correct horse battery",
      cell: CELL,
      cells: new Set([CELL]),
      now: NOW,
    });
    session = await sessionFor(c.store, user);
    s = await runServer({
      config: cfg,
      version: "0.0.0-test",
      openControl: async () => c.db,
      backend: t.backend,
      now: () => NOW,
    });
  }, T);
  afterAll(async () => {
    await s?.close();
  }, T);

  it("a listed origin's preflight is answered on /v1/, /oauth/token and /oauth/revoke", async () => {
    for (const path of ["/v1/writes", "/v1/connections/c_1", "/oauth/token", "/oauth/revoke"]) {
      const r = await send(s, {
        method: "OPTIONS",
        path,
        headers: {
          ...LISTED,
          "access-control-request-method": "POST",
          "access-control-request-headers": "authorization, content-type, idempotency-key",
        },
      });
      expect(r.status).toBe(204);
      expect(corsOf(r)).toEqual({
        "access-control-allow-origin": CONSOLE,
        vary: "Origin",
        "access-control-expose-headers": "Retry-After, WWW-Authenticate, Saveslot-Call",
        "access-control-allow-methods": "GET, POST, PATCH, DELETE",
        "access-control-allow-headers": "Authorization, Content-Type, Idempotency-Key, X-Task-Id",
      });
    }
  });

  it(
    "a listed origin's calls are taken, each response naming it; none allows credentials",
    async () => {
      const api = await send(s, {
        path: "/v1/slots",
        headers: { ...LISTED, authorization: `Bearer ${session}` },
      });
      expect(api.status).toBe(200);
      // A refusal carries them too: the page reads why.
      const unauthenticated = await send(s, { path: "/v1/slots", headers: LISTED });
      expect(unauthenticated.status).toBe(401);
      const token = await send(s, {
        method: "POST",
        path: "/oauth/token",
        headers: { ...LISTED, ...FORM },
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: "x" }).toString(),
      });
      expect(token.status).toBe(400);
      const revoke = await send(s, {
        method: "POST",
        path: "/oauth/revoke",
        headers: { ...LISTED, ...FORM },
        body: new URLSearchParams({ token: "not-a-token", client_id: "saveslot-cli" }).toString(),
      });
      expect(revoke.status).toBe(200);
      for (const r of [api, unauthenticated, token, revoke]) {
        expect(corsOf(r)).toEqual({
          "access-control-allow-origin": CONSOLE,
          vary: "Origin",
          "access-control-expose-headers": "Retry-After, WWW-Authenticate, Saveslot-Call",
        });
      }
    },
    T,
  );

  it("an origin not listed: processed as before, its origin named nowhere", async () => {
    const api = await send(s, {
      path: "/v1/slots",
      headers: { ...OTHER, authorization: `Bearer ${session}` },
    });
    expect(api.status).toBe(403);
    const token = await send(s, {
      method: "POST",
      path: "/oauth/token",
      headers: { ...OTHER, ...FORM },
      body: "",
    });
    expect(token.status).toBe(400);
    const preflight = await send(s, { method: "OPTIONS", path: "/oauth/revoke", headers: OTHER });
    expect(preflight.status).toBe(405);
    // Compared as written: the console's origin in capitals, or with a port, is not it.
    const near: Reply[] = [];
    for (const origin of ["https://Console.example", `${CONSOLE}:443`]) {
      const r = await send(s, {
        path: "/v1/slots",
        headers: { origin, authorization: `Bearer ${session}` },
      });
      expect(r.status).toBe(403);
      near.push(r);
    }
    for (const r of [api, token, preflight, ...near]) expect(corsOf(r)).toEqual({ vary: "Origin" });
  });

  it("a listed origin's page may send X-Task-Id, every header the HTTP surface defines", async () => {
    const r = await send(s, {
      method: "OPTIONS",
      path: "/v1/writes",
      headers: { ...LISTED, "access-control-request-headers": "x-task-id" },
    });
    const allowed = String(r.headers["access-control-allow-headers"]).toLowerCase().split(", ");
    expect(allowed).toEqual(
      expect.arrayContaining(["authorization", "content-type", "idempotency-key", "x-task-id"]),
    );
  });

  it("a listed origin's page reads why it was refused and when to retry: WWW-Authenticate exposed", async () => {
    const r = await send(s, { path: "/v1/slots", headers: LISTED });
    expect(r.status).toBe(401);
    expect(r.headers["www-authenticate"]).toBeDefined();
    const exposed = String(r.headers["access-control-expose-headers"]).toLowerCase().split(", ");
    expect(exposed).toEqual(expect.arrayContaining(["www-authenticate", "retry-after"]));
  });

  it("while origins are listed, every response on /v1/ and the token endpoints varies with Origin", async () => {
    const replies = [
      await send(s, { path: "/v1/slots", headers: OTHER }),
      await send(s, { path: "/v1/slots" }),
      await send(s, { path: "/v1/slots", headers: { authorization: `Bearer ${session}` } }),
      await send(s, { method: "POST", path: "/oauth/token", headers: FORM, body: "" }),
      await send(s, { method: "POST", path: "/oauth/revoke", headers: FORM, body: "" }),
    ];
    expect(replies.map((r) => r.status)).toEqual([403, 401, 200, 400, 400]);
    for (const r of replies) expect(corsOf(r)).toEqual({ vary: "Origin" });
  });

  it("the other pages take no listed origin: no CORS headers, no preflight answered", async () => {
    for (const [method, path] of [
      ["GET", "/oauth/authorize?client_id=x"],
      ["GET", LOGIN_PAGE],
      ["POST", "/oauth/device"],
      ["GET", "/oauth/device/verify"],
      ["GET", "/.well-known/oauth-authorization-server"],
    ] as const) {
      const r = await send(s, {
        method,
        path,
        headers: { ...LISTED, ...(method === "POST" ? FORM : {}) },
        ...(method === "POST" ? { body: "" } : {}),
      });
      expect(r.status).not.toBe(404);
      expect(corsOf(r)).toEqual({});
      const preflight = await send(s, { method: "OPTIONS", path, headers: LISTED });
      expect(preflight.status).not.toBe(204);
      expect(corsOf(preflight)).toEqual({});
    }
  });

  it("/mcp takes no page of another site, listed or not, and answers none of its preflights", async () => {
    for (const from of [LISTED, OTHER]) {
      const r = await send(s, {
        method: "POST",
        path: "/mcp",
        headers: {
          ...from,
          authorization: `Bearer ${session}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
      });
      expect(r.status).toBe(403);
      expect(corsOf(r)).toEqual({});
      const preflight = await send(s, { method: "OPTIONS", path: "/mcp", headers: from });
      expect([preflight.status, corsOf(preflight)]).toEqual([403, {}]);
    }
  });
});

// Remote MCP end to end (05-surfaces §14, §15 «Remote authorization»), through the server itself: a host that
// knows only the MCP endpoint's address finds the authorization server from the 401, reads both
// metadata documents, sends its user through the local accounts' login and the authorization page
// with PKCE, redeems the code, then initializes, lists the tools, reads and writes (a new slot); a
// page of another site is refused before MCP; once the user revokes the connection through /v1, its
// refresh tokens are gone and the same token gets 401. Raw JSON-RPC, as a host sends it.
describe("runServer: the baseline security headers", () => {
  const BASELINE = {
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  };
  const DATA_POLICY = "default-src 'none'; frame-ancestors 'none'";
  const start = async (over: Partial<ServerConfig>): Promise<RunningServer> => {
    const c = await controlDb();
    const t = tenants();
    const cfg = config(over);
    await CursorKeys.createFile(cfg.handleKeyFile);
    return await runServer({
      config: cfg,
      version: "0.0.0-test",
      openControl: async () => c.db,
      backend: t.backend,
      now: () => NOW,
    });
  };
  /** A success, an error, an unknown path and a page. */
  const answers = (s: RunningServer) =>
    Promise.all([
      send(s, { path: "/health" }),
      send(s, { path: "/v1/slots" }),
      send(s, { path: "/elsewhere" }),
      send(s, { path: LOGIN_PAGE }),
    ]);

  it(
    "a success, an error, a redirect and an unknown path carry them; a page keeps the policies it sets itself",
    async () => {
      const s = await start({});
      try {
        const [ok, refused, unknown, page] = await answers(s);
        expect([ok.status, refused.status, unknown.status, page.status]).toEqual([
          200, 401, 404, 200,
        ]);
        for (const r of [ok, refused, unknown]) {
          expect(r.headers).toMatchObject({ ...BASELINE, "content-security-policy": DATA_POLICY });
          expect(r.headers["x-frame-options"]).toBeUndefined();
        }
        // The login page sets its own content security policy, referrer policy and frame option, and
        // keeps them.
        expect(page.headers["content-type"]).toContain("text/html");
        expect(page.headers).toMatchObject({
          "x-content-type-options": "nosniff",
          "x-frame-options": "DENY",
          "referrer-policy": "same-origin",
        });
        expect(page.headers["content-security-policy"]).toContain("form-action 'self'");
        // A redirect (the device verification page, signed out) has them as well; its referrer policy
        // is the route's own.
        const started = await send(s, {
          method: "POST",
          path: "/oauth/device",
          headers: FORM,
          body: new URLSearchParams({ client_id: "saveslot-cli", resource: PUBLIC }).toString(),
        });
        const verification = (JSON.parse(started.body) as { verification_uri: string })
          .verification_uri;
        const redirect = await send(s, { path: verification.slice(PUBLIC.length) });
        expect(redirect.status).toBe(302);
        expect(redirect.headers).toMatchObject({
          "x-content-type-options": "nosniff",
          "content-security-policy": DATA_POLICY,
        });
      } finally {
        await s.close();
      }
    },
    T,
  );

  it(
    "Strict-Transport-Security: not sent while the setting is unset, and the setting's value on every answer once it is",
    async () => {
      const off = await start({});
      const on = await start({ hsts: "max-age=31536000; includeSubDomains" });
      try {
        for (const r of await answers(off)) {
          expect(r.headers["strict-transport-security"]).toBeUndefined();
        }
        for (const r of await answers(on)) {
          expect(r.headers["strict-transport-security"]).toBe(
            "max-age=31536000; includeSubDomains",
          );
        }
      } finally {
        await off.close();
        await on.close();
      }
    },
    T,
  );
});

describe("runServer: remote MCP, end to end", () => {
  const CLIENT_ID = "https://host.example/oauth/client.json";
  const REDIRECT = "https://host.example/callback";
  const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
  const PROTOCOL = "2025-11-25";
  let s: RunningServer;
  let c: Awaited<ReturnType<typeof controlDb>>;
  let base = "";
  let session = "";
  let token = "";
  let refresh = "";
  let connection = "";
  beforeAll(async () => {
    c = await controlDb();
    const t = tenants();
    const cfg = config();
    await CursorKeys.createFile(cfg.handleKeyFile);
    const { user } = await addLocalUser(c.accounts as NonNullable<typeof c.accounts>, {
      control: c.cp as ServerControlPlane,
      backend: t.backend,
      name: "robin",
      password: "correct horse battery",
      cell: CELL,
      cells: new Set([CELL]),
      now: NOW,
    });
    session = await sessionFor(c.store, user);
    s = await runServer({
      config: cfg,
      version: "0.0.0-test",
      openControl: async () => c.db,
      backend: t.backend,
      now: () => NOW,
      // The host's client document, as its address would give it: nothing goes to the network.
      fetchClient: async () => ({
        body: new TextEncoder().encode(
          JSON.stringify({
            client_id: CLIENT_ID,
            client_name: "Example Host",
            redirect_uris: [REDIRECT],
          }),
        ),
      }),
    });
    base = `http://${s.address.host}:${s.address.port}`;
  }, T);
  afterAll(async () => {
    await s?.close();
  }, T);

  /** An address of the external one, as this test's server answers it. */
  const local = (url: string) => {
    expect(url.startsWith(PUBLIC)).toBe(true);
    return `${base}${url.slice(PUBLIC.length)}`;
  };
  let ids = 0;
  const rpc = (t: string | undefined, method: string, params: unknown, more = {}) =>
    fetch(`${base}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": PROTOCOL,
        ...(t === undefined ? {} : { authorization: `Bearer ${t}` }),
        ...more,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++ids, method, params }),
    });
  /** A JSON-RPC result, sent as JSON or as one SSE message (a host takes either). */
  const result = async (r: Response) => {
    expect(r.status).toBe(200);
    const text = await r.text();
    const json = (r.headers.get("content-type") ?? "").startsWith("text/event-stream")
      ? text
          .split("\n")
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).trim())
          .join("")
      : text;
    const body = JSON.parse(json) as { result?: Record<string, unknown>; error?: unknown };
    expect(body.error).toBeUndefined();
    return body.result as Record<string, unknown>;
  };
  const initialize = (t: string | undefined, more = {}) =>
    rpc(
      t,
      "initialize",
      {
        protocolVersion: PROTOCOL,
        capabilities: {},
        clientInfo: { name: "example-host", version: "1" },
      },
      more,
    );

  it(
    "finds the authorization server from the 401, signs in, and authorizes with PKCE",
    async () => {
      const first = await initialize(undefined);
      expect(first.status).toBe(401);
      const challenge = first.headers.get("www-authenticate") as string;
      const prmUrl = /resource_metadata="([^"]+)"/.exec(challenge)?.[1] as string;
      // The MCP endpoint's own metadata: its `resource` is the address the host was given, path
      // and all, as a host that compares them checks (RFC 9728 §3.3).
      expect(prmUrl).toBe(`${PUBLIC}/.well-known/oauth-protected-resource/mcp`);
      const prm = (await (await fetch(local(prmUrl))).json()) as {
        resource: string;
        authorization_servers: string[];
      };
      expect(prm.resource).toBe(`${PUBLIC}/mcp`);
      const issuer = prm.authorization_servers[0] as string;
      const asm = (await (
        await fetch(local(`${issuer}/.well-known/oauth-authorization-server`))
      ).json()) as { authorization_endpoint: string; token_endpoint: string };

      const q = new URLSearchParams({
        client_id: CLIENT_ID,
        redirect_uri: REDIRECT,
        response_type: "code",
        code_challenge: CHALLENGE,
        code_challenge_method: "S256",
        scope: "saveslot.read saveslot.write saveslot.schema",
        resource: prm.resource,
        state: "st-e2e",
      }).toString();
      const pageUrl = `${local(asm.authorization_endpoint)}?${q}`;
      // Signed out: sent to the local accounts' login, which comes back to the page.
      const out = await fetch(pageUrl, { redirect: "manual" });
      expect(out.status).toBe(302);
      // A redirect carries the baseline security headers (05-surfaces §14), with no HSTS unset.
      expect(out.headers.get("x-content-type-options")).toBe("nosniff");
      expect(out.headers.get("content-security-policy")).toBe(
        "default-src 'none'; frame-ancestors 'none'",
      );
      expect(out.headers.get("strict-transport-security")).toBeNull();
      const loginAt = new URL(out.headers.get("location") as string, base);
      const form = await fetch(`${base}${loginAt.pathname}${loginAt.search}`);
      const formToken = /name="form_token" value="([^"]+)"/.exec(await form.text())?.[1] as string;
      const formCookie = (form.headers.get("set-cookie") ?? "").split(";")[0] as string;
      const login = await fetch(`${base}/account/login`, {
        method: "POST",
        redirect: "manual",
        headers: { ...FORM, cookie: formCookie },
        body: new URLSearchParams({
          form_token: formToken,
          return_to: loginAt.searchParams.get("return_to") as string,
          name: "robin",
          password: "correct horse battery",
        }).toString(),
      });
      expect(login.status).toBe(303);
      const cookie = login.headers
        .getSetCookie()
        .find((x) => x.startsWith("saveslot_login="))
        ?.split(";")[0] as string;

      const page = await (await fetch(pageUrl, { headers: { cookie } })).text();
      const consentToken = /name="form_token" value="([^"]+)"/.exec(page)?.[1] as string;
      const answer = await fetch(pageUrl, {
        method: "POST",
        redirect: "manual",
        headers: { ...FORM, cookie },
        body: new URLSearchParams([
          ["form_token", consentToken],
          ["decision", "allow"],
          ["range", "all"],
          ["name", "Laptop · Example Host"],
          ["scope", "saveslot.read"],
          ["scope", "saveslot.write"],
          ["scope", "saveslot.schema"],
        ]).toString(),
      });
      const back = await wayBack(answer);
      expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
      expect(back.searchParams.get("state")).toBe("st-e2e");
      expect(back.searchParams.get("iss")).toBe(PUBLIC);

      const t = await fetch(local(asm.token_endpoint), {
        method: "POST",
        headers: FORM,
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: back.searchParams.get("code") as string,
          code_verifier: VERIFIER,
          client_id: CLIENT_ID,
          redirect_uri: REDIRECT,
          resource: `${PUBLIC}/mcp`,
        }).toString(),
      });
      expect(t.status).toBe(200);
      const body = (await t.json()) as {
        access_token: string;
        refresh_token: string;
        scope: string;
      };
      expect(body.scope).toBe("saveslot.read saveslot.write saveslot.schema");
      token = body.access_token;
      refresh = body.refresh_token;
      connection = (await (c.cp as ServerControlPlane).credential(tokenHash(token)))
        ?.principal as string;
      expect(connection).toMatch(/^ci_/);
    },
    T,
  );

  it(
    "with the token: initialize, the tools, a read, a write",
    async () => {
      const init = await result(await initialize(token));
      expect(init).toMatchObject({ protocolVersion: PROTOCOL, serverInfo: { name: "saveslot" } });
      const tools = (await result(await rpc(token, "tools/list", {})))["tools"] as {
        name: string;
      }[];
      const names = tools.map((x) => x.name);
      expect(names).toContain("slot_create");
      expect(names).not.toContain("deletion_apply");
      const written = await result(
        await rpc(token, "tools/call", {
          name: "slot_create",
          arguments: {
            document: {
              slot: "diet",
              base_version: null,
              timezone: "Asia/Shanghai",
              tables: [
                {
                  name: "meals",
                  kind: "base",
                  description: "one row per meal",
                  time: { type: "event", field: "date" },
                  fields: [
                    { name: "date", type: "date", required: true, description: "the day" },
                    { name: "what", type: "text", required: true, description: "what was eaten" },
                  ],
                },
              ],
            },
            task: "start-diet",
          },
        }),
      );
      expect(written["isError"]).not.toBe(true);
      const catalog = await result(
        await rpc(token, "tools/call", { name: "slot_list", arguments: {} }),
      );
      expect(JSON.stringify(catalog)).toContain("diet");
    },
    T,
  );

  it(
    "a page of another site: 403 before MCP, plain text",
    async () => {
      const r = await initialize(token, { origin: "https://evil.example" });
      expect(r.status).toBe(403);
      expect(r.headers.get("content-type")).toContain("text/plain");
    },
    T,
  );

  it(
    "revoked by its user through /v1: its refresh tokens gone, the same token 401 invalid_token",
    async () => {
      const refreshRows = async () =>
        (
          await c.store.read((tx) =>
            tx.query("SELECT 1 FROM oauth_refresh_tokens WHERE hash = $1", [tokenHash(refresh)]),
          )
        ).rows.length;
      expect(await refreshRows()).toBe(1);
      const r = await fetch(`${base}/v1/connections/${connection}`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${session}` },
      });
      expect(r.status).toBe(200);
      expect(await refreshRows()).toBe(0);
      const after = await rpc(token, "tools/list", {});
      expect(after.status).toBe(401);
      const challenge = after.headers.get("www-authenticate") ?? "";
      expect(challenge).toMatch(/^Bearer /);
      expect(challenge).toContain('error="invalid_token"');
      expect(challenge).toContain(
        `resource_metadata="${PUBLIC}/.well-known/oauth-protected-resource/mcp"`,
      );
    },
    T,
  );

  it(
    "a host that asks for no scope: all five ticked, and the connection it gets can make slots",
    async () => {
      // As ChatGPT starts its authorization: no `scope` parameter (05 §15 «Defaults of the authorization page»).
      const asm = (await (
        await fetch(`${base}/.well-known/oauth-authorization-server`)
      ).json()) as { authorization_endpoint: string; token_endpoint: string };
      const q = new URLSearchParams({
        client_id: CLIENT_ID,
        redirect_uri: REDIRECT,
        response_type: "code",
        code_challenge: CHALLENGE,
        code_challenge_method: "S256",
        resource: `${PUBLIC}/mcp`,
        state: "st-none",
      }).toString();
      const pageUrl = `${local(asm.authorization_endpoint)}?${q}`;
      const out = await fetch(pageUrl, { redirect: "manual" });
      const loginAt = new URL(out.headers.get("location") as string, base);
      const form = await fetch(`${base}${loginAt.pathname}${loginAt.search}`);
      const formToken = /name="form_token" value="([^"]+)"/.exec(await form.text())?.[1] as string;
      const formCookie = (form.headers.get("set-cookie") ?? "").split(";")[0] as string;
      const login = await fetch(`${base}/account/login`, {
        method: "POST",
        redirect: "manual",
        headers: { ...FORM, cookie: formCookie },
        body: new URLSearchParams({
          form_token: formToken,
          return_to: loginAt.searchParams.get("return_to") as string,
          name: "robin",
          password: "correct horse battery",
        }).toString(),
      });
      expect(login.status).toBe(303);
      const cookie = login.headers
        .getSetCookie()
        .find((x) => x.startsWith("saveslot_login="))
        ?.split(";")[0] as string;

      // The page ticks all five; the answer gives what it ticked, as a user who changes nothing.
      const page = await (await fetch(pageUrl, { headers: { cookie } })).text();
      const ticked = [...page.matchAll(/name="scope" value="([^"]+)" checked/g)].map((m) => m[1]);
      expect(ticked).toEqual([
        "saveslot.write",
        "saveslot.schema",
        "saveslot.delete",
        "saveslot.artifact",
      ]);
      const consentToken = /name="form_token" value="([^"]+)"/.exec(page)?.[1] as string;
      const answer = await fetch(pageUrl, {
        method: "POST",
        redirect: "manual",
        headers: { ...FORM, cookie },
        body: new URLSearchParams([
          ["form_token", consentToken],
          ["decision", "allow"],
          ["range", "all"],
          ["name", "Phone · Example Host"],
          ["scope", "saveslot.read"],
          ...ticked.map((x): [string, string] => ["scope", x as string]),
        ]).toString(),
      });
      const back = await wayBack(answer);
      expect(back.searchParams.get("state")).toBe("st-none");
      const t = await fetch(local(asm.token_endpoint), {
        method: "POST",
        headers: FORM,
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: back.searchParams.get("code") as string,
          code_verifier: VERIFIER,
          client_id: CLIENT_ID,
          redirect_uri: REDIRECT,
          resource: `${PUBLIC}/mcp`,
        }).toString(),
      });
      expect(t.status).toBe(200);
      const body = (await t.json()) as { access_token: string; scope: string };
      expect(body.scope).toBe(
        "saveslot.read saveslot.write saveslot.schema saveslot.delete saveslot.artifact",
      );
      await result(await initialize(body.access_token));
      const tools = (await result(await rpc(body.access_token, "tools/list", {})))["tools"] as {
        name: string;
      }[];
      expect(tools.map((x) => x.name)).toContain("slot_create");
    },
    T,
  );
});

// A connection instance an OAuth host was authorized for, revoked by its user through /v1
// (connections.revoke): its refresh tokens go with it, through the OAuth tables the server hands
// serverCallers, so the host cannot get a new access token from one it kept.
describe("runServer: an OAuth connection revoked through /v1", () => {
  const CLIENT_ID = "https://host.example/oauth/client.json";
  const REDIRECT = "https://host.example/callback";
  const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
  let s: RunningServer;
  let c: Awaited<ReturnType<typeof controlDb>>;
  let base = "";
  let session = "";
  beforeAll(async () => {
    c = await controlDb();
    const t = tenants();
    const cfg = config();
    await CursorKeys.createFile(cfg.handleKeyFile);
    const { user } = await addLocalUser(c.accounts as NonNullable<typeof c.accounts>, {
      control: c.cp as ServerControlPlane,
      backend: t.backend,
      name: "sasha",
      password: "correct horse battery",
      cell: CELL,
      cells: new Set([CELL]),
      now: NOW,
    });
    session = await sessionFor(c.store, user);
    s = await runServer({
      config: cfg,
      version: "0.0.0-test",
      openControl: async () => c.db,
      backend: t.backend,
      now: () => NOW,
      fetchClient: async () => ({
        body: new TextEncoder().encode(
          JSON.stringify({ client_id: CLIENT_ID, redirect_uris: [REDIRECT] }),
        ),
      }),
    });
    base = `http://${s.address.host}:${s.address.port}`;
  }, T);
  afterAll(async () => {
    await s?.close();
  }, T);

  /** Signs in at the local accounts' login, consents, redeems the code: the token answer. */
  async function authorize() {
    const pageUrl = `${base}/oauth/authorize?${new URLSearchParams({
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT,
      response_type: "code",
      code_challenge: CHALLENGE,
      code_challenge_method: "S256",
      resource: `${PUBLIC}/mcp`,
      state: "st-1",
    })}`;
    const out = await fetch(pageUrl, { redirect: "manual" });
    const loginAt = new URL(out.headers.get("location") as string, base);
    const form = await fetch(`${base}${loginAt.pathname}${loginAt.search}`);
    const formToken = /name="form_token" value="([^"]+)"/.exec(await form.text())?.[1] as string;
    const login = await fetch(`${base}/account/login`, {
      method: "POST",
      redirect: "manual",
      headers: { ...FORM, cookie: (form.headers.get("set-cookie") ?? "").split(";")[0] as string },
      body: new URLSearchParams({
        form_token: formToken,
        return_to: loginAt.searchParams.get("return_to") as string,
        name: "sasha",
        password: "correct horse battery",
      }).toString(),
    });
    const cookie = login.headers
      .getSetCookie()
      .find((x) => x.startsWith("saveslot_login="))
      ?.split(";")[0] as string;
    const page = await (await fetch(pageUrl, { headers: { cookie } })).text();
    const answer = await fetch(pageUrl, {
      method: "POST",
      redirect: "manual",
      headers: { ...FORM, cookie },
      body: new URLSearchParams([
        ["form_token", /name="form_token" value="([^"]+)"/.exec(page)?.[1] as string],
        ["decision", "allow"],
        ["range", "all"],
        ["name", "Example Host"],
        ["scope", "saveslot.read"],
      ]).toString(),
    });
    const code = (await wayBack(answer)).searchParams.get("code");
    const t = await fetch(`${base}/oauth/token`, {
      method: "POST",
      headers: FORM,
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: code as string,
        code_verifier: VERIFIER,
        client_id: CLIENT_ID,
        redirect_uri: REDIRECT,
      }).toString(),
    });
    expect(t.status).toBe(200);
    return (await t.json()) as { access_token: string; refresh_token: string };
  }

  it(
    "its refresh tokens are deleted, and one kept is refused",
    async () => {
      const { access_token, refresh_token } = await authorize();
      const connection = (await (c.cp as ServerControlPlane).credential(tokenHash(access_token)))
        ?.principal as string;
      expect(connection).toMatch(/^ci_/);
      const refreshRows = async () =>
        (
          await c.store.read((tx) =>
            tx.query("SELECT 1 FROM oauth_refresh_tokens WHERE hash = $1", [
              tokenHash(refresh_token),
            ]),
          )
        ).rows.length;
      expect(await refreshRows()).toBe(1);
      const r = await fetch(`${base}/v1/connections/${connection}`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${session}` },
      });
      expect(r.status).toBe(200);
      expect(await refreshRows()).toBe(0);
      const again = await fetch(`${base}/oauth/token`, {
        method: "POST",
        headers: FORM,
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token,
          client_id: CLIENT_ID,
        }).toString(),
      });
      expect(again.status).toBe(400);
      expect(((await again.json()) as { error: string }).error).toBe("invalid_grant");
    },
    T,
  );
});

// The bounds on fetching client documents count by the request's source as runServer gives it:
// behind a trusted proxy, the address X-Forwarded-For names, so one source at its bound holds back
// only itself. A document that fails its checks is not cached, so each request is a fetch.
describe("runServer: client document fetches, bounded per source", () => {
  let s: RunningServer;
  let fetches = 0;
  beforeAll(async () => {
    const c = await controlDb();
    const cfg = config();
    await CursorKeys.createFile(cfg.handleKeyFile);
    s = await runServer({
      config: cfg,
      version: "0.0.0-test",
      openControl: async () => c.db,
      backend: tenants().backend,
      fetchClient: async () => {
        fetches++;
        return { body: new TextEncoder().encode(JSON.stringify({ client_id: "elsewhere" })) };
      },
    });
  }, T);
  afterAll(async () => {
    await s?.close();
  }, T);

  const authorize = (source: string, i: number) =>
    send(s, {
      path: `/oauth/authorize?${new URLSearchParams({
        client_id: `https://host.example/clients/${source}/${i}.json`,
        redirect_uri: "https://host.example/callback",
        response_type: "code",
      })}`,
      headers: { "x-forwarded-for": source },
    });

  it(
    "a source past its bound gets 429 without a fetch; another source behind the proxy does not",
    async () => {
      const statuses: number[] = [];
      for (let i = 0; i < CLIENT_FETCH_BOUNDS.perSource; i++) {
        statuses.push((await authorize("203.0.113.40", i)).status);
      }
      expect(new Set(statuses)).toEqual(new Set([400]));
      expect(fetches).toBe(CLIENT_FETCH_BOUNDS.perSource);
      expect((await authorize("203.0.113.40", 999)).status).toBe(429);
      expect(fetches).toBe(CLIENT_FETCH_BOUNDS.perSource);
      expect((await authorize("203.0.113.41", 0)).status).toBe(400);
    },
    T,
  );
});

describe("runServer: the identity provider", () => {
  it(
    "the external login's settings given: its path answered, the local login page not; no table made",
    async () => {
      const c = await controlDb({ external: true });
      const cfg = config({ identity: externalSettings() });
      await CursorKeys.createFile(cfg.handleKeyFile);
      const before = await tableNames(c.store);
      const warned: [string, Readonly<Record<string, string>>][] = [];
      const s = await runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => c.db,
        backend: tenants().backend,
        now: () => NOW,
        warn: (event, fields) => warned.push([event, fields]),
      });
      try {
        expect((await send(s, { path: LOGIN_PAGE })).status).toBe(404);
        expect((await send(s, { path: "/oauth/identity/callback" })).status).not.toBe(404);
        expect(await tableNames(c.store)).toEqual(before);
        // The platform's sign-out: a POSTed form, answered with a status and JSON or nothing.
        const logout = (body: string) =>
          send(s, {
            method: "POST",
            path: "/oauth/identity/logout",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body,
          });
        expect((await send(s, { path: "/oauth/identity/logout" })).status).toBe(405);
        const bad = await logout("logout_token=not-a-token");
        expect([bad.status, JSON.parse(bad.body)]).toEqual([400, { error: "invalid_request" }]);
        const token = signAssertion(LOGOUT_HEADER, {
          ...goodLogoutClaims(Date.parse(NOW), { sub: "acct_unknown_here" }),
          iss: "https://platform.example",
          aud: PUBLIC,
        });
        const twice = await logout(`logout_token=${token}&logout_token=${token}`);
        expect(twice.status).toBe(400);
        // A body past the form limit is a malformed sign-out: 400, as the platform reads only 400,
        // 200 and 503; another identity path answers it 413.
        const huge = `logout_token=${token}&pad=${"a".repeat(16 * 1024)}`;
        const tooLarge = await logout(huge);
        expect([tooLarge.status, JSON.parse(tooLarge.body)]).toEqual([
          400,
          { error: "invalid_request" },
        ]);
        const callback = await send(s, {
          method: "POST",
          path: "/oauth/identity/callback",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: huge,
        });
        expect(callback.status).toBe(413);
        const ok = await logout(`logout_token=${token}`);
        expect([ok.status, ok.body, ok.headers["cache-control"]]).toEqual([200, "", "no-store"]);
        expect(warned).toContainEqual([
          "external_logout_unknown_account",
          { issuer: "https://platform.example" },
        ]);
        // The platform's server asking which client started a login: a POSTed form, answered with
        // JSON; a body past the form limit is a malformed request, 400.
        const ask = (body: string) =>
          send(s, {
            method: "POST",
            path: "/oauth/identity/client",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body,
          });
        expect((await send(s, { path: "/oauth/identity/client" })).status).toBe(405);
        const clientToken = signAssertion(GOOD_HEADER, {
          ...goodClientClaims(Date.parse(NOW), "no-such-state"),
          iss: "https://platform.example",
          aud: PUBLIC,
        });
        const unknown = await ask(`client_token=${clientToken}`);
        expect([
          unknown.status,
          JSON.parse(unknown.body),
          unknown.headers["cache-control"],
        ]).toEqual([200, {}, "no-store"]);
        const askedHuge = await ask(`client_token=${clientToken}&pad=${"a".repeat(16 * 1024)}`);
        expect([askedHuge.status, JSON.parse(askedHuge.body)]).toEqual([
          400,
          { error: "invalid_request" },
        ]);
      } finally {
        await s.close();
      }
    },
    T,
  );

  it(
    "a refused sign-in's return: a page that says what to do, in the browser's language, and its request line",
    async () => {
      const c = await controlDb({ external: true });
      const cfg = config({ identity: externalSettings() });
      await CursorKeys.createFile(cfg.handleKeyFile);
      const lines: Record<string, unknown>[] = [];
      const s = await runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => c.db,
        backend: tenants().backend,
        now: () => NOW,
        log: (line) => lines.push(line),
      });
      try {
        // A state no sign-in began (expired, used already, or begun in another browser).
        const path = "/oauth/identity/callback?state=not-begun&assertion=x.y.z";
        const en = await send(s, { path });
        expect(en.status).toBe(400);
        expect(en.headers["content-type"]).toMatch(/^text\/html/);
        expect(en.body).toContain(escapeHtml(oauthTexts("en").errors.signIn));
        const zh = await send(s, { path, headers: { "accept-language": "zh-CN" } });
        expect(zh.status).toBe(400);
        expect(zh.body).toContain(oauthTexts("zh").errors.signIn);
        expect(
          lines.filter(
            (l) => l["record"] === "request" && l["route"] === "oauth.identity_callback",
          ),
        ).toEqual([
          expect.objectContaining({ method: "GET", status: 400, ms: expect.any(Number) }),
          expect.objectContaining({ method: "GET", status: 400, ms: expect.any(Number) }),
        ]);
        // The sign-out's answers are logged too, and stay as the platform reads them.
        const out = await send(s, { path: "/oauth/identity/logout" });
        expect([out.status, out.body]).toEqual([405, ""]);
        expect(lines).toContainEqual(
          expect.objectContaining({
            record: "request",
            route: "oauth.identity_logout",
            status: 405,
          }),
        );
        const client = await send(s, { path: "/oauth/identity/client" });
        expect(client.status).toBe(405);
        expect(lines).toContainEqual(
          expect.objectContaining({
            record: "request",
            route: "oauth.identity_client",
            status: 405,
          }),
        );
      } finally {
        await s.close();
      }
    },
    T,
  );

  it(
    "none of them given: the local accounts, whose login page answers",
    async () => {
      const c = await controlDb();
      const cfg = config();
      await CursorKeys.createFile(cfg.handleKeyFile);
      const s = await runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => c.db,
        backend: tenants().backend,
        now: () => NOW,
      });
      try {
        expect((await send(s, { path: LOGIN_PAGE })).status).toBe(200);
        expect((await send(s, { path: "/oauth/identity/callback" })).status).toBe(404);
      } finally {
        await s.close();
      }
    },
    T,
  );

  it("a key file holding a private key: refused before the control database is opened", async () => {
    const cfg = config();
    const keysFile = join(root, `platform-keys${n++}.json`);
    writeFileSync(keysFile, JSON.stringify({ keys: [{ ...TEST_KEY.public, d: TEST_KEY.d }] }), {
      mode: 0o600,
    });
    let opened = 0;
    const e = await runServer({
      config: { ...cfg, identity: { ...externalSettings(), keysFile } },
      version: "0.0.0-test",
      openControl: async () => {
        opened++;
        throw new Error("not to be opened");
      },
      backend: tenants().backend,
    }).catch((x: unknown) => x);
    expect(e).toMatchObject({ name: "ServerIdentityRefused" });
    expect(String((e as Error).message)).toContain("private key");
    expect(opened).toBe(0);
  });
});

describe("runServer: rate limiting", () => {
  it(
    "on: a tenant past its burst gets 429; the next request after it is not served",
    async () => {
      const c = await controlDb();
      const t = tenants();
      const cfg = config({ rateLimit: { perMinute: 1, burst: 2 } });
      await CursorKeys.createFile(cfg.handleKeyFile);
      const cp = c.cp as ServerControlPlane;
      const { user } = await addLocalUser(c.accounts as NonNullable<typeof c.accounts>, {
        control: cp,
        backend: t.backend,
        name: "blair",
        password: "correct horse battery",
        cell: CELL,
        cells: new Set([CELL]),
        now: NOW,
      });
      const token = await sessionFor(c.store, user);
      const s = await runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => c.db,
        backend: t.backend,
        now: () => NOW,
      });
      try {
        const statuses: number[] = [];
        for (let i = 0; i < 3; i++) {
          const r = await send(s, {
            path: "/v1/slots",
            headers: { authorization: `Bearer ${token}` },
          });
          statuses.push(r.status);
        }
        expect(statuses).toEqual([200, 200, 429]);
      } finally {
        await s.close();
      }
    },
    T,
  );
});

describe("runServer: what it refuses to start on", () => {
  const start = (c: Awaited<ReturnType<typeof controlDb>>, cfg: ServerConfig) =>
    runServer({
      config: cfg,
      version: "0.0.0-test",
      openControl: async () => c.db,
      backend: tenants().backend,
    }).catch((x: unknown) => x);

  it(
    "no control plane tables: refused, naming them; nothing made",
    async () => {
      const c = await controlDb({ control: false });
      const cfg = config();
      await CursorKeys.createFile(cfg.handleKeyFile);
      const before = await tableNames(c.store);
      const e = await start(c, cfg);
      expect(e).toBeInstanceOf(ServerStartRefused);
      expect(e).toMatchObject({ set: "control", reason: "not_initialized" });
      expect(await tableNames(c.store)).toEqual(before);
      // Refused after it was opened: the control database is closed, once.
      expect(c.closes()).toBe(1);
    },
    T,
  );

  it(
    "no remote authorization tables: refused, naming them; none made (that is server init's)",
    async () => {
      const c = await controlDb({ oauth: false });
      const cfg = config();
      await CursorKeys.createFile(cfg.handleKeyFile);
      const before = await tableNames(c.store);
      const e = await start(c, cfg);
      expect(e).toBeInstanceOf(ServerStartRefused);
      expect(e).toMatchObject({ set: "oauth", reason: "not_initialized" });
      expect(await tableNames(c.store)).toEqual(before);
    },
    T,
  );

  it.each([
    ["accounts", false],
    ["external", true],
  ] as const)(
    "no %s tables for the provider chosen: refused, naming them; none made (that is server init's)",
    async (set, external) => {
      const c = await controlDb({ provider: false });
      const cfg = config(external ? { identity: externalSettings() } : {});
      await CursorKeys.createFile(cfg.handleKeyFile);
      const before = await tableNames(c.store);
      const e = await start(c, cfg);
      expect(e).toBeInstanceOf(IdentityTablesRefused);
      expect(e).toMatchObject({ set, reason: "not_initialized" });
      expect(await tableNames(c.store)).toEqual(before);
      expect(c.closes()).toBe(1);
    },
    T,
  );

  it(
    "the tables of the other provider only: refused as not there",
    async () => {
      const c = await controlDb();
      const cfg = config({ identity: externalSettings() });
      await CursorKeys.createFile(cfg.handleKeyFile);
      expect(await start(c, cfg)).toMatchObject({ set: "external", reason: "not_initialized" });
    },
    T,
  );

  it.each([
    ["control", "format"],
    ["oauth", "oauth_format"],
    ["accounts", "accounts_format"],
  ] as const)(
    "%s tables of another format: refused as of another format",
    async (set, key) => {
      const c = await controlDb();
      await c.store.write((tx) =>
        tx.query("UPDATE control_meta SET value = '99' WHERE key = $1", [key]),
      );
      const cfg = config();
      await CursorKeys.createFile(cfg.handleKeyFile);
      expect(await start(c, cfg)).toMatchObject({ set, reason: "format" });
    },
    T,
  );
});

describe("runServer: a staging database an import left", () => {
  it(
    "the tenant's first opening drops it, through the backend's guard, and the directory forgets it",
    async () => {
      const c = await controlDb();
      const t = tenants();
      const cfg = config();
      await CursorKeys.createFile(cfg.handleKeyFile);
      const cp = c.cp as ServerControlPlane;
      const { user } = await addLocalUser(c.accounts as NonNullable<typeof c.accounts>, {
        control: cp,
        backend: t.backend,
        name: "emery",
        password: "correct horse battery",
        cell: CELL,
        cells: new Set([CELL]),
        now: NOW,
      });
      const tenant = (await cp.tenantOf(user))?.id;
      if (tenant === undefined) throw new Error("no tenant");
      const staging = stagingDatabaseOf(tenant, "IM_0123456789ABCDEF");
      await cp.setStaging(tenant, staging);
      const dropped: (Omit<Parameters<DiscardDatabase>[0], "recheck"> & {
        readonly recheck: boolean | undefined;
      })[] = [];
      const token = await sessionFor(c.store, user);
      const s = await runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => c.db,
        backend: t.backend,
        discardDatabase: async (d) => {
          // What the PostgreSQL backend's drop checks first, and asks just before the drop: this
          // one it would drop, the directory read again on the same control connection.
          checkDiscard(d);
          dropped.push({ ...d, recheck: await d.recheck?.() });
        },
        now: () => NOW,
      });
      try {
        expect((await cp.tenant(tenant))?.staging).toBe(staging);
        const r = await send(s, {
          path: "/v1/slots",
          headers: { authorization: `Bearer ${token}` },
        });
        expect(r.status).toBe(200);
        expect(dropped).toEqual([
          {
            cell: CELL,
            tenantDatabase: databaseOf(tenant),
            current: databaseOf(tenant),
            database: staging,
            recheck: true,
          },
        ]);
        expect((await cp.tenant(tenant))?.staging).toBeUndefined();
        // Forgotten: the next opening drops nothing.
        await send(s, { path: "/v1/slots", headers: { authorization: `Bearer ${token}` } });
        expect(dropped).toHaveLength(1);
      } finally {
        await s.close();
      }
    },
    T,
  );

  it(
    "going down, the control connection is retired before the lock is let go: a drop's check answered at the release says no",
    async () => {
      const c = await controlDb();
      const t = tenants();
      const cfg = config();
      await CursorKeys.createFile(cfg.handleKeyFile);
      const cp = c.cp as ServerControlPlane;
      const { user } = await addLocalUser(c.accounts as NonNullable<typeof c.accounts>, {
        control: cp,
        backend: t.backend,
        name: "flynn",
        password: "correct horse battery",
        cell: CELL,
        cells: new Set([CELL]),
        now: NOW,
      });
      const tenant = (await cp.tenantOf(user))?.id;
      if (tenant === undefined) throw new Error("no tenant");
      const staging = stagingDatabaseOf(tenant, "IM_0123456789ABCDEF");
      await cp.setStaging(tenant, staging);
      // The opening's drop keeps its check (it holds the connection the drop started on) and is
      // left to the next opening; the check is answered at the moment the server sends the release
      // of its shared lock going down, before that statement runs. (The opening waits for its own
      // drop, and going down waits for the request: the drop is not held.)
      let recheck: (() => Promise<boolean>) | undefined;
      let atRelease: boolean | undefined;
      const unlocking = (sql: unknown) =>
        typeof sql === "string" && sql.includes("pg_advisory_unlock_shared");
      // Which write is the release, told before it runs (its check reads on the same queue): the
      // write's function run once over a transaction that only notes its statements.
      const db = new Proxy(c.db, {
        get(target, k) {
          if (k === "write") {
            return async <R>(fn: Parameters<typeof target.write<R>>[0]) => {
              if (recheck !== undefined && atRelease === undefined) {
                let releasing = false;
                const noting = {
                  query: async (sql: string) => {
                    if (unlocking(sql)) releasing = true;
                    return { rows: [], rowCount: 0 };
                  },
                  exec: async () => {},
                } as unknown as Parameters<typeof fn>[0];
                await fn(noting).catch(() => {});
                if (releasing) atRelease = await recheck();
              }
              return target.write(fn);
            };
          }
          const v = Reflect.get(target, k);
          return typeof v === "function" ? v.bind(target) : v;
        },
      });
      const token = await sessionFor(c.store, user);
      const s = await runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => db,
        backend: t.backend,
        discardDatabase: async (d) => {
          checkDiscard(d);
          recheck = d.recheck;
          throw Object.assign(new Error("left to the next opening"), { code: "discard_deferred" });
        },
        now: () => NOW,
      });
      try {
        expect(
          (await send(s, { path: "/v1/slots", headers: { authorization: `Bearer ${token}` } }))
            .status,
        ).toBe(200);
        expect(recheck).toBeDefined();
        // While the lock is held, the check would say yes.
        expect(await recheck?.()).toBe(true);
        await s.close();
        // Retired first: nothing decided while the lock was held goes on once it is let go.
        expect(atRelease).toBe(false);
      } finally {
        await s.close().catch(() => {});
      }
    },
    T,
  );

  it("the default drop: a tenant of another cell, or a database not the tenant's, is refused before any connection", async () => {
    // The cell's host is not one: anything that got as far as connecting would fail otherwise.
    const drop = cellDiscarder(config());
    const tenant = "tn_01234567890123456789012345";
    const request = {
      tenantDatabase: tenant,
      current: tenant,
      database: `${tenant}_im_0123456789abcdef`,
    };
    await expect(drop({ cell: "elsewhere", ...request })).rejects.toThrow(
      "the tenant's database is not in this server's cell",
    );
    await expect(drop({ cell: CELL, ...request, database: "postgres" })).rejects.toMatchObject({
      code: "discard_refused",
    });
    await expect(drop({ cell: CELL, ...request, database: tenant })).rejects.toMatchObject({
      code: "discard_refused",
    });
  });
});

describe("runServer: POST /v1/import", () => {
  const KEYS = [
    "tenant_id",
    "previous_tenant_id",
    "events",
    "seq",
    "principals_disabled",
    "slots",
    "removed",
    "pending_deletions",
    "exported_at",
    "not_imported",
    "restore_count",
  ];

  /**
   * A server with a source tenant (its genesis, a connection) and the source's export file, and a
   * way to add users with empty tenants. The import's drop goes through the backend's guard and
   * then drops the test's storage of that database.
   */
  async function serverWithSource(
    over: {
      importBodyIdleMs?: number;
      discardDatabase?: DiscardDatabase;
      /** The first drop of a staging database waits for this (a slow DROP DATABASE). */
      holdStagingDrop?: Promise<void>;
    } = {},
  ) {
    const { holdStagingDrop, ...overRun } = over;
    let stagingHeld = false;
    const c = await controlDb();
    const t = tenants();
    const cfg = config();
    await CursorKeys.createFile(cfg.handleKeyFile);
    const cp = c.cp as ServerControlPlane;
    const accounts = c.accounts as NonNullable<typeof c.accounts>;
    const user = async (name: string) => {
      const { user: u } = await addLocalUser(accounts, {
        control: cp,
        backend: t.backend,
        name,
        password: "correct horse battery",
        cell: CELL,
        cells: new Set([CELL]),
        now: NOW,
      });
      const tenant = (await cp.tenantOf(u))?.id;
      if (tenant === undefined) throw new Error("no tenant");
      return { tenant, token: await sessionFor(c.store, u) };
    };
    const s = await runServer({
      config: cfg,
      version: "0.0.0-test",
      openControl: async () => c.db,
      backend: t.backend,
      discardDatabase: async (d) => {
        checkDiscard(d);
        if (holdStagingDrop !== undefined && !stagingHeld && d.database !== d.tenantDatabase) {
          stagingHeld = true;
          await holdStagingDrop;
        }
        await dropTestStorage(join(t.dir, d.cell, d.database));
      },
      now: () => NOW,
      ...overRun,
    });
    const source = await user("source");
    const auth = (token: string) => ({ authorization: `Bearer ${token}` });
    const issued = await send(s, {
      method: "POST",
      path: "/v1/connections",
      headers: { ...auth(source.token), "content-type": "application/json" },
      body: '{"name":"desk"}',
    });
    expect(issued.status).toBe(200);
    const exported = await send(s, { path: "/v1/export", headers: auth(source.token) });
    expect(exported.status).toBe(200);
    const file = exported.body.split("\n").filter((l) => l !== "");
    return { s, cp, user, source, file, auth, c, t, cfg };
  }

  /** The file as a request body: a line a chunk; `hold` stops it after the first line. */
  async function* bodyOf(lines: readonly string[], hold?: Promise<void>) {
    for (const [i, l] of lines.entries()) {
      yield Buffer.from(`${l}\n`);
      if (i === 0 && hold !== undefined) await hold;
    }
  }

  /** An import request whose body is written as `body` gives it, chunk by chunk. */
  function upload(
    s: RunningServer,
    token: string,
    body: AsyncIterable<Uint8Array>,
    more: Readonly<Record<string, string>> = {},
  ) {
    return new Promise<Reply>((resolve, reject) => {
      const req = request(
        {
          host: s.address.host,
          port: s.address.port,
          method: "POST",
          path: "/v1/import",
          headers: {
            authorization: `Bearer ${token}`,
            "content-type": "application/x-ndjson",
            "transfer-encoding": "chunked",
            ...more,
          },
        },
        (res) => {
          let text = "";
          res.setEncoding("utf8").on("data", (c: string) => {
            text += c;
          });
          res.on("end", () =>
            resolve({ status: res.statusCode ?? 0, headers: res.headers, body: text }),
          );
        },
      );
      req.on("error", reject);
      void (async () => {
        try {
          for await (const chunk of body) {
            if (!req.write(chunk)) await new Promise((r) => req.once("drain", r));
          }
          req.end();
        } catch {
          // The server answered and closed before the body was all written.
        }
      })();
    });
  }

  /** `p`, or a failure that says it never answered: a hang is a failure, not a test's timeout. */
  const within = <R>(p: Promise<R>, what: string, ms = 30_000) =>
    Promise.race([
      p,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`${what} never answered`)), ms).unref(),
      ),
    ]);

  /**
   * Once the import `upload` asks for, its body held back, has the tenant: its staging database is
   * recorded. Fails when it was answered instead (refused, so it will not begin), saying with what,
   * or when it has not begun in `ms`, saying how long that was.
   */
  const begun = async (
    cp: ServerControlPlane,
    tenant: `tn_${string}`,
    upload: Promise<Reply>,
    ms = 60_000,
  ) => {
    let ended: string | undefined;
    upload.then(
      (r) => {
        ended = `was answered ${r.status} ${r.body}`;
      },
      (e: unknown) => {
        ended = `failed: ${e}`;
      },
    );
    const from = performance.now();
    while ((await cp.tenant(tenant))?.staging === undefined) {
      const waited = Math.round(performance.now() - from);
      if (ended !== undefined) {
        throw new Error(`the import never began: after ${waited} ms it ${ended}`);
      }
      if (waited > ms) throw new Error(`the import had not begun after ${waited} ms, unanswered`);
      await new Promise((r) => setTimeout(r, 10));
    }
  };

  /**
   * The tenant as the anchor and the directory have it: empty, no import left over, once the
   * staging database's drop (after a refusal's answer, outside the exclusive) has finished.
   */
  const leftEmpty = async (cp: ServerControlPlane, tenant: `tn_${string}`) => {
    const a = await cp.anchors.read(tenant);
    expect({ restoreCount: a.restoreCount, importInProgress: a.importInProgress }).toEqual({
      restoreCount: 0,
      importInProgress: undefined,
    });
    // A bounded wait: a drop that never ends is a failure here, not the test's timeout.
    for (let i = 0; i < 600 && (await cp.tenant(tenant))?.staging !== undefined; i++) {
      await new Promise((r) => setTimeout(r, 100));
    }
    expect((await cp.tenant(tenant))?.staging).toBeUndefined();
  };

  it(
    "closed right after an import, the replaced database's drop cut off: close does not wait for it; the tenant's next opening drops it",
    async () => {
      // The drop of the database an import replaced never ends here: as a stop that ends the
      // process in its middle. Other drops go through as usual.
      let reached!: () => void;
      const atDrop = new Promise<void>((r) => {
        reached = r;
      });
      let target: `tn_${string}` | undefined;
      const { s, cp, user, file, c, t, cfg } = await serverWithSource({
        discardDatabase: async (d) => {
          checkDiscard(d);
          if (target !== undefined && d.database === databaseOf(target)) {
            reached();
            await new Promise(() => {});
          }
          await dropTestStorage(join(t.dir, d.cell, d.database));
        },
      });
      const into = await user("target");
      target = into.tenant;
      const r = await within(upload(s, into.token, bodyOf(file)), "the import");
      expect(r.status).toBe(200);
      await atDrop;
      // The answer did not wait for the drop, and neither does closing: the drop is not awaited.
      await within(s.close(), "closing");
      expect((await cp.tenant(into.tenant))?.staging).toBe(databaseOf(into.tenant));
      // The next server, on the same control database and storage: the tenant's first opening
      // drops what the cut-off drop left, and the directory forgets it.
      const dropped: string[] = [];
      const next = await runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => c.db,
        backend: t.backend,
        discardDatabase: async (d) => {
          checkDiscard(d);
          dropped.push(d.database);
          await dropTestStorage(join(t.dir, d.cell, d.database));
        },
        now: () => NOW,
      });
      try {
        const slots = await send(next, {
          path: "/v1/slots",
          headers: { authorization: `Bearer ${into.token}` },
        });
        expect(slots.status).toBe(200);
        expect(dropped).toEqual([databaseOf(into.tenant)]);
        expect((await cp.tenant(into.tenant))?.staging).toBeUndefined();
      } finally {
        await next.close();
      }
    },
    T,
  );

  it(
    "into an empty tenant: 200 with the contract's result and nothing else, the tenant's log the file's",
    async () => {
      const { s, cp, user, source, file } = await serverWithSource();
      try {
        const target = await user("target");
        // Answered at all: the authentication's use of the tenant has ended before the import
        // takes it, or the import would wait for it for ever.
        const r = await within(upload(s, target.token, bodyOf(file)), "the import");
        expect(r.status).toBe(200);
        const result = JSON.parse(r.body);
        expect(Object.keys(result)).toEqual(KEYS);
        const sourceEnd = JSON.parse(file[0] as string).upto;
        expect(result).toMatchObject({
          tenant_id: target.tenant,
          previous_tenant_id: source.tenant,
          events: sourceEnd,
          seq: sourceEnd + 1,
          restore_count: 1,
          not_imported: ["read_log", "credentials", "external_files"],
        });
        const a = await cp.anchors.read(target.tenant);
        expect({ highWater: a.highWater, restoreCount: a.restoreCount }).toEqual({
          highWater: sourceEnd + 1,
          restoreCount: 1,
        });
      } finally {
        await s.close();
      }
    },
    T,
  );

  it(
    "a page of another site: 403 before the import starts, the tenant left as it was; the external origin goes on",
    async () => {
      const { s, cp, user, file } = await serverWithSource();
      try {
        const target = await user("target");
        const foreign = await within(
          upload(s, target.token, bodyOf(file), { origin: "https://evil.example" }),
          "the import",
        );
        expect(foreign.status).toBe(403);
        expect(foreign.headers["content-type"]).toContain("text/plain");
        await leftEmpty(cp, target.tenant);
        const own = await within(
          upload(s, target.token, bodyOf(file), { origin: PUBLIC }),
          "the import",
        );
        expect(own.status).toBe(200);
      } finally {
        await s.close();
      }
    },
    T,
  );

  it(
    "while one holds the tenant: another import is rate_limited (busy) with retry_after, any other request unavailable (importing)",
    async () => {
      const { s, cp, user, file, auth } = await serverWithSource();
      try {
        const target = await user("target");
        let release!: () => void;
        const held = new Promise<void>((r) => {
          release = r;
        });
        const first = upload(s, target.token, bodyOf(file, held));
        // The import holds the tenant once its staging database is recorded.
        await begun(cp, target.tenant, first);
        const second = await within(upload(s, target.token, bodyOf(file)), "the second import");
        expect(second.status).toBe(429);
        expect(second.headers["retry-after"]).toBe("5");
        expect(JSON.parse(second.body).error).toMatchObject({
          code: "rate_limited",
          reason: "busy",
          retry_after: 5,
        });
        const other = await send(s, { path: "/v1/slots", headers: auth(target.token) });
        expect(other.status).toBe(503);
        expect(JSON.parse(other.body).error).toMatchObject({
          code: "unavailable",
          reason: "importing",
        });
        release();
        expect((await within(first, "the first import")).status).toBe(200);
      } finally {
        await s.close();
      }
    },
    T,
  );

  it(
    "refused: a tenant not empty (tenant_not_empty), a file that is not one (import_rejected); the tenant left as it was",
    async () => {
      // The staging database's drop held, as a slow DROP DATABASE holds it on a busy PostgreSQL:
      // the refusal answers anyway, the drop running after it.
      let release = () => {};
      const holdStagingDrop = new Promise<void>((r) => {
        release = r;
      });
      const { s, cp, user, source, file, auth } = await serverWithSource({ holdStagingDrop });
      try {
        const notEmpty = await within(upload(s, source.token, bodyOf(file)), "the import");
        expect(notEmpty.status).toBe(400);
        expect(JSON.parse(notEmpty.body).error).toMatchObject({
          code: "invalid_argument",
          reason: "tenant_not_empty",
        });
        const target = await user("target");
        const bad = await within(upload(s, target.token, bodyOf(["not an export"])), "the import");
        expect(bad.status).toBe(422);
        expect(JSON.parse(bad.body).error).toMatchObject({ code: "import_rejected" });
        // Answered with the drop held: the record stays until the drop has finished.
        expect((await cp.tenant(target.tenant))?.staging).toBeDefined();
        // The tenant's next request opens it: the opening leaves the staging database to the drop
        // under way and serves, rather than waiting on a second DROP of it.
        const next = await within(
          send(s, { path: "/v1/slots", headers: auth(target.token) }),
          "the next request",
        );
        expect(next.status).toBe(200);
        expect((await cp.tenant(target.tenant))?.staging).toBeDefined();
        release();
        await leftEmpty(cp, target.tenant);
      } finally {
        release();
        await s.close();
      }
    },
    T,
  );

  it(
    "a body that stops giving bytes: import_rejected (incomplete), the tenant left empty",
    async () => {
      const { s, cp, user, file } = await serverWithSource({ importBodyIdleMs: 300 });
      try {
        const target = await user("target");
        let release!: () => void;
        const r = await within(
          upload(
            s,
            target.token,
            bodyOf(
              file,
              new Promise<void>((resolve) => {
                release = resolve;
              }),
            ),
          ),
          "the stalled import",
        );
        release();
        expect(r.status).toBe(422);
        expect(JSON.parse(r.body).error).toMatchObject({
          code: "import_rejected",
          reason: "incomplete",
        });
        await leftEmpty(cp, target.tenant);
      } finally {
        await s.close();
      }
    },
    T,
  );

  it(
    "the server stopping while a body is read: the import is abandoned, import_rejected (incomplete), and the stop does not wait for the client",
    async () => {
      // The body may give nothing for ten minutes: only the stop's abort ends the import sooner.
      const { s, cp, user, file } = await serverWithSource({ importBodyIdleMs: 600_000 });
      const target = await user("target");
      let release!: () => void;
      const held = new Promise<void>((r) => {
        release = r;
      });
      const r = upload(s, target.token, bodyOf(file, held));
      await begun(cp, target.tenant, r);
      await within(s.close(), "the stop", 90_000);
      release();
      const answered = await within(r, "the abandoned import");
      expect(answered.status).toBe(422);
      expect(JSON.parse(answered.body).error).toMatchObject({
        code: "import_rejected",
        reason: "incomplete",
      });
      await leftEmpty(cp, target.tenant);
    },
    T,
  );
});

describe("runServer: closing", () => {
  it(
    "the sweep runs while it is open, deleting what has expired (the web viewer's included), and close() stops it",
    async () => {
      const c = await controlDb();
      const cfg = config();
      await CursorKeys.createFile(cfg.handleKeyFile);
      await (await openOAuthStore(c.store)).putForm("expired", "s-1", "2000-01-01T00:00:00.000Z");
      // The web viewer's too, in a deployment that has its tables (13-web-viewer/02-sessions §2.3).
      await initWebTables(c.store);
      await c.store.write((tx) =>
        tx.exec(`INSERT INTO web_codes (code_hash, user_id, login, code_challenge, expires_at)
            VALUES ('c-old', 'u_1', 'l-1', 'x', '2000-01-01T00:00:00.000Z');
          INSERT INTO web_sessions
              (token_hash, user_id, login, name, code_hash, established_at, expires_at)
            VALUES ('t-old', 'u_1', 'l-1', 'robin', 'c-0', '2000-01-01T00:00:00.000Z', '2000-01-01T12:00:00.000Z');`),
      );
      const forms = async () =>
        (
          await c.store.read((tx) =>
            tx.query(`SELECT hash FROM web_forms
              UNION ALL SELECT code_hash FROM web_codes UNION ALL SELECT token_hash FROM web_sessions`),
          )
        ).rows.length;
      expect(await forms()).toBe(3);
      let sweeps = 0;
      const s = await runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => c.db,
        backend: tenants().backend,
        testing: {
          sweepMs: 10,
          onSweep: () => {
            sweeps++;
          },
        },
      });
      const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
      while (sweeps < 2) await wait(10);
      for (let i = 0; i < 100 && (await forms()) > 0; i++) await wait(10);
      expect(await forms()).toBe(0);
      await s.close();
      const atClose = sweeps;
      await wait(100);
      expect(sweeps).toBe(atClose);
    },
    T,
  );

  it(
    "each round of the scan of deletions cleans up the invitations past their time; what fails is logged, and the next round tries again",
    async () => {
      const c = await controlDb();
      const cfg = config();
      await CursorKeys.createFile(cfg.handleKeyFile);
      await c.store.write((tx) =>
        tx.exec(`INSERT INTO tenants (id, owner, cell, database, state)
            VALUES ('tn_1', 'u_1', 'main', 'd', 'active');
          INSERT INTO invitations (id, tenant, kind, token_hash, sent_by, status, created_at, expires_at,
              accepted_by, account_name, artifact)
            VALUES ('in_1', 'tn_1', 'artifact', 'h', 'u_1', 'accepted', '2020-01-01T00:00:00.000Z',
              '2020-01-08T00:00:00.000Z', 'u_2', 'Robin', 'ar_1');
          ALTER TABLE invitations RENAME TO invitations_away`),
      );
      const events: { event: string; fields: Readonly<Record<string, string>> }[] = [];
      const s = await runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => c.db,
        backend: tenants().backend,
        warn: (event, fields) => events.push({ event, fields }),
        testing: { deletionScanMs: 20 },
      });
      const failed = () => events.filter((e) => e.event === "invitation_cleanup_failed");
      await vi.waitFor(() => expect(failed().length).toBeGreaterThan(0), { timeout: 20_000 });
      expect(JSON.stringify(failed())).not.toMatch(/Robin|invitations/);
      await c.store.write((tx) => tx.exec("ALTER TABLE invitations_away RENAME TO invitations"));
      const left = async () =>
        (await c.store.read((tx) => tx.query("SELECT id FROM invitations"))).rows.length;
      await vi.waitFor(async () => expect(await left()).toBe(0), { timeout: 20_000 });
      await s.close();
    },
    T,
  );

  it(
    "a request in progress when it closes still gets its answer; the tenant is closed after it",
    async () => {
      const c = await controlDb();
      let opened!: () => void;
      const reached = new Promise<void>((r) => {
        opened = r;
      });
      let release!: () => void;
      const held = new Promise<void>((r) => {
        release = r;
      });
      const gate: { opened?: () => void; release?: Promise<void> } = {};
      const t = tenants(gate);
      const cfg = config();
      await CursorKeys.createFile(cfg.handleKeyFile);
      const cp = c.cp as ServerControlPlane;
      const { user } = await addLocalUser(c.accounts as NonNullable<typeof c.accounts>, {
        control: cp,
        backend: t.backend,
        name: "casey",
        password: "correct horse battery",
        cell: CELL,
        cells: new Set([CELL]),
        now: NOW,
      });
      const token = await sessionFor(c.store, user);
      const s = await runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => c.db,
        backend: t.backend,
        now: () => NOW,
      });
      // From here the tenant's open waits until released: the request is in progress.
      // Making the user opened and closed its tenant once already.
      const before = t.closed();
      gate.opened = opened;
      gate.release = held;
      const answer = send(s, { path: "/v1/slots", headers: { authorization: `Bearer ${token}` } });
      await reached;
      const closing = s.close();
      release();
      expect((await answer).status).toBe(200);
      expect(c.closes()).toBe(0);
      await closing;
      expect(t.closed()).toBe(before + 1);
      expect(c.closes()).toBe(1);
    },
    T,
  );
});

describe("runServer: closing in three steps", () => {
  /** A server with one user; `gate` holds the tenant's opening back, as tenants() does. */
  async function serverWithUser(
    testing: NonNullable<RunServerOptions["testing"]>,
    gate?: { opened?: () => void; release?: Promise<void> },
  ) {
    const c = await controlDb();
    const t = tenants(gate);
    const cfg = config();
    await CursorKeys.createFile(cfg.handleKeyFile);
    const { user } = await addLocalUser(c.accounts as NonNullable<typeof c.accounts>, {
      control: c.cp as ServerControlPlane,
      backend: t.backend,
      name: "jordan",
      password: "correct horse battery",
      cell: CELL,
      cells: new Set([CELL]),
      now: NOW,
    });
    const token = await sessionFor(c.store, user);
    const warned: string[] = [];
    const events: [string, Readonly<Record<string, string>>][] = [];
    const s = await runServer({
      config: cfg,
      version: "0.0.0-test",
      openControl: async () => c.db,
      backend: t.backend,
      now: () => NOW,
      warn: (event, fields) => {
        warned.push(event);
        events.push([event, fields]);
      },
      testing,
    });
    return { s, token, warned, events, c, t };
  }
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const state = async (s: RunningServer) =>
    (JSON.parse((await send(s, { path: "/health" })).body) as { state: string }).state;

  it(
    "each step done is told (02-architecture §9 «The service log»): drain, in_flight, close, how long each took and the requests still open",
    async () => {
      const { s, events } = await serverWithUser({
        drainMs: 50,
        timeoutMs: 1_000,
        tenantsCloseMs: 1_000,
      });
      await s.close();
      const steps = events.filter(([e]) => e === "shutdown_step").map(([, f]) => f);
      expect(steps.map((f) => f["step"])).toEqual(["drain", "in_flight", "close"]);
      for (const f of steps) {
        expect(Object.keys(f).sort()).toEqual(["left", "ms", "step"]);
        expect(f["ms"]).toMatch(/^\d+$/);
        expect(f["left"]).toBe("0");
      }
      expect(Number(steps[0]?.["ms"])).toBeGreaterThanOrEqual(45);
    },
    T,
  );

  it(
    "during the drain: /ready 503 and /health stopping, while /v1 and MCP are served as before; then new connections are refused",
    async () => {
      // The drain held by the case: long enough never to end on its own while the requests below
      // are made (the first use opens the tenant, slow on a loaded machine), ended by hurry().
      const { s, token } = await serverWithUser({ drainMs: 60_000 });
      const auth = { authorization: `Bearer ${token}` };
      const closing = s.close();
      let closed = false;
      void closing.then(() => {
        closed = true;
      });
      const ready = await send(s, { path: "/ready" });
      expect(ready.status).toBe(503);
      expect(ready.headers["cache-control"]).toBe("no-store");
      expect(JSON.parse(ready.body)).toMatchObject({ state: "stopping" });
      const health = await send(s, { path: "/health" });
      expect(health.status).toBe(200);
      expect(JSON.parse(health.body)).toMatchObject({ state: "stopping" });
      expect((await send(s, { path: "/v1/slots", headers: auth })).status).toBe(200);
      const mcp = await send(s, {
        method: "POST",
        path: "/mcp",
        headers: {
          ...auth,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2025-11-25",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-11-25",
            capabilities: {},
            clientInfo: { name: "example-host", version: "1" },
          },
        }),
      });
      expect(mcp.status).toBe(200);
      // Still draining: the closing waits for the drain.
      expect(closed).toBe(false);
      s.hurry();
      await closing;
      // Past the drain the server listens no more: a new connection is refused (06-cli §4.1
      // `server start` ②). On a new one: the requests above left kept-alive sockets, which the
      // closing closed, and a write on one of those is reset, not refused.
      await expect(send(s, { path: "/ready", fresh: true })).rejects.toMatchObject({
        code: "ECONNREFUSED",
      });
    },
    T,
  );

  it(
    "a request still in progress at the timeout is cut, and close() goes on: a connection counted in the warning",
    async () => {
      const { s, token, warned } = await serverWithUser({ drainMs: 0, timeoutMs: 300 });
      // A body that never comes in full: the request never ends on its own.
      let cut!: (e: Error) => void;
      const gone = new Promise<Error>((r) => {
        cut = r;
      });
      const req = request({
        host: s.address.host,
        port: s.address.port,
        method: "POST",
        path: "/v1/writes",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "content-length": 1000,
        },
      });
      req.on("error", cut);
      req.write('{"sv":1,');
      await wait(100);
      const t0 = performance.now();
      await s.close();
      const took = performance.now() - t0;
      expect(took).toBeGreaterThanOrEqual(250);
      expect(took).toBeLessThan(5000);
      expect((await gone).message).toMatch(/socket hang up|ECONNRESET/);
      expect(warned).toContain("shutdown_connections_cut");
    },
    T,
  );

  it(
    "a use stuck on its tenant does not hold the closing past its bound; the lock is released",
    async () => {
      let opened!: () => void;
      const reached = new Promise<void>((r) => {
        opened = r;
      });
      let release!: () => void;
      const held = new Promise<void>((r) => {
        release = r;
      });
      const gate: { opened?: () => void; release?: Promise<void> } = {};
      const { s, token, warned, c } = await serverWithUser(
        { drainMs: 0, timeoutMs: 200, tenantsCloseMs: 300 },
        gate,
      );
      gate.opened = opened;
      gate.release = held;
      const answer = send(s, {
        path: "/v1/slots",
        headers: { authorization: `Bearer ${token}` },
      }).catch((e: unknown) => e);
      await reached;
      const t0 = performance.now();
      expect(await s.close()).toEqual({ tenantsLeft: true });
      expect(performance.now() - t0).toBeLessThan(5000);
      expect(warned).toEqual(
        expect.arrayContaining(["shutdown_connections_cut", "shutdown_tenants_left"]),
      );
      // Its control database closed: the lock released with it.
      expect(c.closes()).toBe(1);
      expect(await answer).toBeInstanceOf(Error);
      release();
    },
    T,
  );

  it(
    "a request in progress on a keep-alive connection: answered with Connection: close, and close() does not wait out the keep-alive timeout",
    async () => {
      let opened!: () => void;
      const reached = new Promise<void>((r) => {
        opened = r;
      });
      let release!: () => void;
      const held = new Promise<void>((r) => {
        release = r;
      });
      const gate: { opened?: () => void; release?: Promise<void> } = {};
      const { s, token } = await serverWithUser({ drainMs: 0 }, gate);
      gate.opened = opened;
      gate.release = held;
      const agent = new Agent({ keepAlive: true });
      try {
        const answer = new Promise<Reply>((resolve, reject) => {
          const req = request(
            {
              host: s.address.host,
              port: s.address.port,
              path: "/v1/slots",
              headers: { authorization: `Bearer ${token}` },
              agent,
            },
            (res) => {
              let body = "";
              res.setEncoding("utf8").on("data", (c: string) => {
                body += c;
              });
              res.on("end", () =>
                resolve({ status: res.statusCode ?? 0, headers: res.headers, body }),
              );
            },
          );
          req.on("error", reject);
          req.end();
        });
        await reached;
        const closing = s.close();
        await wait(50);
        const t0 = performance.now();
        release();
        const r = await answer;
        expect(r.status).toBe(200);
        expect(r.headers["connection"]).toBe("close");
        await closing;
        // Well inside Node's 5 s keep-alive timeout.
        expect(performance.now() - t0).toBeLessThan(3000);
      } finally {
        agent.destroy();
      }
    },
    T,
  );

  it(
    "with nothing in flight, the closing waits the drain out",
    async () => {
      const { s } = await serverWithUser({ drainMs: 300 });
      const t0 = performance.now();
      await s.close();
      // A lower bound only: a loaded machine makes it longer, never shorter.
      expect(performance.now() - t0).toBeGreaterThanOrEqual(250);
    },
    T,
  );

  it(
    "hurry() (a second signal) cuts the drain short; before close() it does nothing",
    async () => {
      const { s } = await serverWithUser({ drainMs: 60_000 });
      s.hurry();
      expect(await state(s)).toBe("ready");
      const t0 = performance.now();
      const closing = s.close();
      expect(await state(s)).toBe("stopping");
      s.hurry();
      await closing;
      expect(performance.now() - t0).toBeLessThan(5000);
      // Called again, the same closing; nothing was left.
      expect(await s.close()).toEqual({ tenantsLeft: false });
    },
    T,
  );
});

describe("runServer: at most SAVESLOT_TENANT_CONNECTIONS tenants open", () => {
  /** A server allowing one open tenant, with two users; `gate` holds a tenant's opening back. */
  async function oneTenantServer(gate: Gate, openWaitMs = 300) {
    const c = await controlDb();
    const t = tenants(gate);
    const cfg = config({ tenants: { maxOpen: 1, idleSeconds: 300 } });
    await CursorKeys.createFile(cfg.handleKeyFile);
    const make = async (name: string) => {
      const { user } = await addLocalUser(c.accounts as NonNullable<typeof c.accounts>, {
        control: c.cp as ServerControlPlane,
        backend: t.backend,
        name,
        password: "correct horse battery",
        cell: CELL,
        cells: new Set([CELL]),
        now: NOW,
      });
      return sessionFor(c.store, user);
    };
    const first = await make("riley");
    const second = await make("morgan");
    const warned: string[] = [];
    const s = await runServer({
      config: cfg,
      version: "0.0.0-test",
      openControl: async () => c.db,
      backend: t.backend,
      now: () => NOW,
      warn: (event) => warned.push(event),
      testing: { drainMs: 0, openWaitMs },
    });
    return { s, first, second, warned };
  }

  it(
    "with one place, two users' requests in turn are each answered: the idle tenant is closed for the other",
    async () => {
      // The pool's own wait (5 s): closing the other tenant, on PostgreSQL, may take longer than a
      // short one.
      const { s, first, second } = await oneTenantServer({}, 5000);
      for (const token of [first, second, first, second]) {
        expect(
          (await send(s, { path: "/v1/slots", headers: { authorization: `Bearer ${token}` } }))
            .status,
        ).toBe(200);
      }
      await s.close();
    },
    T,
  );

  it(
    "every place held: a request for another tenant gets unavailable (busy) to retry; the control database still answers",
    async () => {
      let opened!: () => void;
      const reached = new Promise<void>((r) => {
        opened = r;
      });
      let release!: () => void;
      const held = new Promise<void>((r) => {
        release = r;
      });
      const gate: Gate = {};
      const { s, first, second, warned } = await oneTenantServer(gate);
      gate.opened = opened;
      gate.release = held;
      // The first user's tenant is being opened: it holds the one place.
      const pending = send(s, { path: "/v1/slots", headers: { authorization: `Bearer ${first}` } });
      await reached;
      delete gate.opened;
      delete gate.release;
      // What needs only the control database is answered at once: a token it does not hold.
      const t0 = performance.now();
      const unknown = await send(s, {
        path: "/v1/slots",
        headers: { authorization: `Bearer slt_${"A".repeat(43)}` },
      });
      expect(unknown.status).toBe(401);
      expect(performance.now() - t0).toBeLessThan(250);
      // The second user's tenant waits for a place, then is refused, to retry.
      const busy = await send(s, {
        path: "/v1/slots",
        headers: { authorization: `Bearer ${second}` },
      });
      expect(busy.status).toBe(503);
      expect(busy.headers["retry-after"]).toBe("1");
      expect(JSON.parse(busy.body).error).toMatchObject({
        code: "unavailable",
        reason: "busy",
        retry_after: 1,
      });
      expect(warned).toContain("tenant_pool_full");
      release();
      expect((await pending).status).toBe(200);
      // The first user's tenant idle now: it is closed for the second's. Its closing is held until
      // the second user's wait for a place is over, so that the wait never depends on how long a
      // close takes (on a loaded runner it took longer than the 300 ms wait): busy again, then,
      // once the first tenant is closed, answered.
      let letClose!: () => void;
      gate.closing = new Promise<void>((r) => {
        letClose = r;
      });
      const closedNow = new Promise<void>((r) => {
        gate.closed = r;
      });
      const waited = await send(s, {
        path: "/v1/slots",
        headers: { authorization: `Bearer ${second}` },
      });
      expect([waited.status, JSON.parse(waited.body).error?.reason]).toEqual([503, "busy"]);
      letClose();
      await closedNow;
      delete gate.closing;
      delete gate.closed;
      expect(
        (await send(s, { path: "/v1/slots", headers: { authorization: `Bearer ${second}` } }))
          .status,
      ).toBe(200);
      await s.close();
    },
    T,
  );
});

// PGlite has one connection to a database: another holder of the lock exists on PostgreSQL only.
describe.skipIf(TEST_BACKEND !== "postgres")("runServer: the server lock, shared and alone", () => {
  const tryLock = (c: Awaited<ReturnType<typeof secondConnection>>) =>
    c.write(async (tx) => {
      const r = await tx.query<{ got: boolean }>("SELECT pg_try_advisory_lock($1) AS got", [
        SERVER_LOCK.toString(),
      ]);
      return r.rows[0]?.got === true;
    });
  const unlock = (c: Awaited<ReturnType<typeof secondConnection>>) =>
    c.write((tx) => tx.query("SELECT pg_advisory_unlock($1)", [SERVER_LOCK.toString()]));

  it(
    "while another session holds the lock alone it does not start within its wait; once released, it does",
    async () => {
      const c = await controlDb();
      const cfg = config();
      await CursorKeys.createFile(cfg.handleKeyFile);
      const other = await secondConnection(c.dir);
      try {
        expect(await tryLock(other)).toBe(true);
        const start = () =>
          runServer({
            config: cfg,
            version: "0.0.0-test",
            openControl: async () => c.db,
            backend: tenants().backend,
            testing: { sharedWaitMs: 300 },
          });
        await expect(start()).rejects.toBeInstanceOf(ServerAlreadyRunning);
        await unlock(other);
        const s = await start();
        await s.close();
      } finally {
        await other.close();
      }
    },
    T,
  );

  it(
    "server restore while it runs: refused, nothing done; once it has closed, restore gets past the lock",
    async () => {
      const c = await controlDb();
      const cfg = config();
      await CursorKeys.createFile(cfg.handleKeyFile);
      const s = await runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => c.db,
        backend: tenants().backend,
      });
      const restore = async () => {
        let err = "";
        const code = await serverRestore(
          cfg,
          { tenant: "tn_99999999999999999999999999" },
          {
            env: {},
            out: () => {},
            err: (l) => {
              err += `${l}\n`;
            },
            openControl: () => secondConnection(c.dir),
            backend: tenants().backend,
          },
        );
        return { code, err };
      };
      try {
        const refused = await restore();
        expect(refused.code).toBe(7);
        expect(refused.err).toContain("server");
      } finally {
        await s.close();
      }
      // Past the lock, the flow is reached: the tenant is not in the directory.
      expect((await restore()).code).toBe(4);
    },
    T,
  );

  it(
    "the lock's connection keeps alive over TCP once it has the lock",
    async () => {
      const c = await controlDb();
      const cfg = config();
      await CursorKeys.createFile(cfg.handleKeyFile);
      // Each statement written on the control database's connection, in order.
      const sql: string[] = [];
      const recording: ControlDatabase = {
        ...c.db,
        write: (fn) =>
          c.db.write((tx) =>
            fn(
              new Proxy(tx, {
                get(t, k) {
                  if (k === "query") {
                    return (text: string, params?: unknown[]) => {
                      sql.push(text);
                      return t.query(text, params as never);
                    };
                  }
                  const v = Reflect.get(t, k, t);
                  return typeof v === "function" ? v.bind(t) : v;
                },
              }),
            ),
          ),
      };
      const s = await runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => recording,
        backend: tenants().backend,
      });
      try {
        const lock = sql.findIndex((q) => q.includes("pg_try_advisory_lock"));
        expect(lock).toBeGreaterThanOrEqual(0);
        // After the lock: the server generation raised (had alone), then the keepalive settings.
        const keepalive = sql.slice(lock + 1).filter((q) => q.startsWith("SET tcp_keepalives"));
        expect(keepalive).toEqual([...HOLD_KEEPALIVE]);
      } finally {
        await s.close();
      }
    },
    T,
  );

  it(
    "a keepalive setting the database refuses on the lock's connection: it starts all the same, and logs it once",
    async () => {
      const c = await controlDb();
      const cfg = config();
      await CursorKeys.createFile(cfg.handleKeyFile);
      const refusing: ControlDatabase = {
        ...c.db,
        write: (fn) =>
          c.db.write((tx) =>
            fn(
              new Proxy(tx, {
                get(t, k) {
                  if (k === "query") {
                    return (text: string, params?: unknown[]) => {
                      if (text.startsWith("SET tcp_keepalives")) {
                        throw Object.assign(new Error("permission denied to set parameter"), {
                          sqlState: "42501",
                        });
                      }
                      return t.query(text, params as never);
                    };
                  }
                  const v = Reflect.get(t, k, t);
                  return typeof v === "function" ? v.bind(t) : v;
                },
              }),
            ),
          ),
      };
      const warned: { event: string; fields: Record<string, unknown> }[] = [];
      const s = await runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => refusing,
        backend: tenants().backend,
        warn: (event, fields) => warned.push({ event, fields: { ...fields } }),
      });
      try {
        expect((await send(s, { path: "/ready" })).status).toBe(200);
        expect(warned.filter((w) => w.event === "keepalive_refused")).toEqual([
          { event: "keepalive_refused", fields: { connection: "server_lock", sql_state: "42501" } },
        ]);
      } finally {
        await s.close();
      }
    },
    T,
  );

  it(
    "held while it runs, released when it closes",
    async () => {
      const c = await controlDb();
      const cfg = config();
      await CursorKeys.createFile(cfg.handleKeyFile);
      const s = await runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => c.db,
        backend: tenants().backend,
      });
      const other = await secondConnection(c.dir);
      try {
        expect(await tryLock(other)).toBe(false);
        await s.close();
        expect(await tryLock(other)).toBe(true);
        await unlock(other);
      } finally {
        await other.close();
      }
    },
    T,
  );
});

describe.skipIf(TEST_BACKEND !== "postgres")(
  "runServer: two servers on one control database",
  () => {
    const processOn = (
      c: Awaited<ReturnType<typeof controlDb>>,
      cfg: ServerConfig,
      o: {
        warn?: (event: string) => void;
        sharedWaitMs?: number;
        tableFormats?: TableFormatOverrides;
      } = {},
    ) =>
      runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: () => secondConnection(c.dir),
        backend: tenants().backend,
        ...(o.warn !== undefined ? { warn: (event: string) => o.warn?.(event) } : {}),
        testing: {
          ...(o.sharedWaitMs !== undefined ? { sharedWaitMs: o.sharedWaitMs } : {}),
          ...(o.tableFormats !== undefined ? { tableFormats: o.tableFormats } : {}),
        },
      });
    const restoreOn = async (c: Awaited<ReturnType<typeof controlDb>>, cfg: ServerConfig) =>
      serverRestore(
        cfg,
        { tenant: "tn_99999999999999999999999999" },
        {
          env: {},
          out: () => {},
          err: () => {},
          openControl: () => secondConnection(c.dir),
          backend: tenants().backend,
        },
      );

    it(
      "both run and serve; a restore is refused while either runs, and gets past the lock once both have closed",
      async () => {
        const c = await controlDb();
        const cfg = config();
        await CursorKeys.createFile(cfg.handleKeyFile);
        const a = await processOn(c, cfg);
        const b = await processOn(c, cfg);
        try {
          for (const s of [a, b]) {
            expect((await send(s, { path: "/ready" })).status).toBe(200);
          }
          expect(await restoreOn(c, cfg)).toBe(7);
          await a.close();
          // B still runs: still refused.
          expect(await restoreOn(c, cfg)).toBe(7);
          expect((await send(b, { path: "/ready" })).status).toBe(200);
        } finally {
          await a.close().catch(() => {});
          await b.close();
        }
        // Past the lock, the flow is reached: the tenant is not in the directory.
        expect(await restoreOn(c, cfg)).toBe(4);
      },
      T,
    );

    it(
      "started at the same time, both start",
      async () => {
        const c = await controlDb();
        const cfg = config();
        await CursorKeys.createFile(cfg.handleKeyFile);
        const [a, b] = await Promise.all([processOn(c, cfg), processOn(c, cfg)]);
        try {
          for (const s of [a, b]) {
            expect((await send(s, { path: "/ready" })).status).toBe(200);
          }
        } finally {
          await a.close();
          await b.close();
        }
      },
      T,
    );

    it(
      "a second server whose shared settings differ does not start; the first serves on",
      async () => {
        const c = await controlDb();
        const cfg = config();
        await CursorKeys.createFile(cfg.handleKeyFile);
        const a = await processOn(c, cfg);
        try {
          await expect(
            processOn(c, { ...cfg, publicUrl: "https://elsewhere.example" }),
          ).rejects.toBeInstanceOf(ServerConfigRefused);
          expect((await send(a, { path: "/ready" })).status).toBe(200);
        } finally {
          await a.close();
        }
      },
      T,
    );

    it(
      "a server still stopping holds the lock until it exits: a start with other settings meanwhile is refused, and after it starts (#1039)",
      async () => {
        const c = await controlDb();
        const cfg = config();
        await CursorKeys.createFile(cfg.handleKeyFile);
        // A drain long enough to start another while it lasts.
        const a = await processOn(c, { ...cfg, shutdown: { drainSeconds: 3, timeoutSeconds: 30 } });
        const stopping = a.close();
        const changed = { ...cfg, publicUrl: "https://elsewhere.example" };
        try {
          await expect(processOn(c, changed, { sharedWaitMs: 0 })).rejects.toBeInstanceOf(
            ServerConfigRefused,
          );
        } finally {
          await stopping;
        }
        // Exited: the lock let go, the new settings are recorded, and it serves.
        const b = await processOn(c, changed);
        try {
          expect((await send(b, { path: "/ready" })).status).toBe(200);
        } finally {
          await b.close();
        }
      },
      T,
    );

    it(
      "a start stopped inside a step of the control database's upgrade leaves it at the step before; the next start upgrades it and serves",
      async () => {
        const c = await controlDb();
        const cfg = config();
        await CursorKeys.createFile(cfg.handleKeyFile);
        // The control database as format 1 left it.
        await c.store.write((tx) => tx.exec(AS_CONTROL_FORMAT_1));
        const readFormat = async () =>
          (
            await c.store.read((tx) =>
              tx.query<{ value: string }>("SELECT value FROM control_meta WHERE key = 'format'"),
            )
          ).rows[0]?.value;
        const hasColumn = async () =>
          (
            await c.store.read((tx) =>
              tx.query(
                "SELECT 1 FROM information_schema.columns WHERE table_name = 'tenants' AND column_name = 'import_holder'",
              ),
            )
          ).rows.length > 0;
        // The first start's connection goes in the middle of the step: after its statement ran,
        // before its transaction committed.
        let cut = true;
        const cutting: ControlDatabase = {
          ...c.db,
          write: (fn) =>
            c.db.write((tx) =>
              fn(
                new Proxy(tx, {
                  get(t, k) {
                    if (k === "exec") {
                      return async (sql: string) => {
                        await t.exec(sql);
                        if (cut && sql.includes("import_holder")) {
                          cut = false;
                          throw new Error("the connection went in the middle of the step");
                        }
                      };
                    }
                    const v = Reflect.get(t, k, t);
                    return typeof v === "function" ? v.bind(t) : v;
                  },
                }),
              ),
            ),
        };
        await expect(
          runServer({
            config: cfg,
            version: "0.0.0-test",
            openControl: async () => cutting,
            backend: tenants().backend,
          }),
        ).rejects.toThrow();
        expect(cut).toBe(false);
        expect(await readFormat()).toBe("1");
        expect(await hasColumn()).toBe(false);
        const s = await runServer({
          config: cfg,
          version: "0.0.0-test",
          openControl: async () => c.db,
          backend: tenants().backend,
        });
        try {
          expect(await readFormat()).toBe(String(CONTROL_FORMAT));
          expect(await hasColumn()).toBe(true);
          expect((await send(s, { path: "/ready" })).status).toBe(200);
        } finally {
          await s.close();
        }
      },
      T,
    );

    it(
      "a second server finding the control database of an older format does not upgrade it: it does not start",
      async () => {
        const c = await controlDb();
        const cfg = config();
        await CursorKeys.createFile(cfg.handleKeyFile);
        const a = await processOn(c, cfg);
        const readFormat = async () =>
          (
            await c.store.read((tx) =>
              tx.query<{ value: string }>("SELECT value FROM control_meta WHERE key = 'format'"),
            )
          ).rows[0]?.value;
        const setFormat = (f: number) =>
          c.store.write((tx) =>
            tx.query("UPDATE control_meta SET value = $1 WHERE key = 'format'", [String(f)]),
          );
        const was = Number(await readFormat());
        try {
          await setFormat(was - 1);
          await expect(processOn(c, cfg)).rejects.toBeInstanceOf(ControlUpgradeNeedsAlone);
          // Left as it was found: no step was run.
          expect(await readFormat()).toBe(String(was - 1));
        } finally {
          await setFormat(was);
          await a.close();
        }
      },
      T,
    );

    it(
      "a second server finding another group of an older format does not upgrade it: it does not start, the group named",
      async () => {
        const c = await controlDb();
        const cfg = config();
        await CursorKeys.createFile(cfg.handleKeyFile);
        const a = await processOn(c, cfg);
        const ran: string[] = [];
        try {
          const e = await processOn(c, cfg, {
            tableFormats: {
              accounts: {
                current: ACCOUNTS_FORMAT + 1,
                steps: [{ from: ACCOUNTS_FORMAT, run: async () => void ran.push("step") }],
              },
            },
          }).catch((x: unknown) => x);
          expect(e).toBeInstanceOf(ControlUpgradeNeedsAlone);
          expect(e).toMatchObject({ tables: "accounts" });
          expect(ran).toEqual([]);
          const f = await c.store.read((tx) =>
            tx.query<{ value: string }>(
              "SELECT value FROM control_meta WHERE key = 'accounts_format'",
            ),
          );
          expect(f.rows[0]?.value).toBe(String(ACCOUNTS_FORMAT));
        } finally {
          await a.close();
        }
      },
      T,
    );

    const readMeta = async (c: Awaited<ReturnType<typeof controlDb>>, key: string) =>
      (
        await c.store.read((tx) =>
          tx.query<{ value: string }>("SELECT value FROM control_meta WHERE key = $1", [key]),
        )
      ).rows[0]?.value;
    const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

    it(
      "a session holds the lock alone and lets it go without becoming a server: the waiting start takes it alone, upgrades, records the settings, and goes down to shared",
      async () => {
        const c = await controlDb();
        const cfg = config();
        await CursorKeys.createFile(cfg.handleKeyFile);
        // The control database as format 1 left it, nothing recorded: as a restore leaves it.
        await c.store.write((tx) => tx.exec(AS_CONTROL_FORMAT_1));
        expect(await readMeta(c, "config_fingerprint")).toBeUndefined();
        const holder = await secondConnection(c.dir);
        const other = await secondConnection(c.dir);
        try {
          expect(await takeServerLock(holder)).toBe(true);
          const starting = processOn(c, cfg, { sharedWaitMs: 20_000 });
          await pause(300);
          await releaseServerLock(holder);
          const s = await starting;
          try {
            expect(await readMeta(c, "format")).toBe(String(CONTROL_FORMAT));
            expect(await readMeta(c, "config_fingerprint")).toBeDefined();
            // Down to shared: another session has it shared, never alone.
            expect(await takeServerLock(other)).toBe(false);
            expect(await awaitServerLock(other, { ms: 0 })).toBe("shared");
            await releaseSharedServerLock(other);
          } finally {
            await s.close();
          }
        } finally {
          await holder.close();
          await other.close();
        }
      },
      T,
    );

    it(
      "two starts waiting while the lock is held alone: one takes it alone and records the changed settings, the other has it shared once that one is down to shared; both run",
      async () => {
        const c = await controlDb();
        const cfg = config();
        await CursorKeys.createFile(cfg.handleKeyFile);
        // Recorded under the settings before the change every process was stopped for.
        await (await processOn(c, cfg)).close();
        const before = await readMeta(c, "config_fingerprint");
        const changed = { ...cfg, allowedOrigins: ["https://app.example"] };
        const holder = await secondConnection(c.dir);
        const warned: string[] = [];
        try {
          expect(await takeServerLock(holder)).toBe(true);
          const o = { sharedWaitMs: 20_000, warn: (e: string) => warned.push(e) };
          const both = Promise.allSettled([processOn(c, changed, o), processOn(c, changed, o)]);
          await pause(300);
          await releaseServerLock(holder);
          const [a, b] = await both;
          const running = [a, b].flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
          try {
            expect([a?.status, b?.status]).toEqual(["fulfilled", "fulfilled"]);
            expect(warned.filter((e) => e === "config_fingerprint_changed")).toHaveLength(1);
            expect(await readMeta(c, "config_fingerprint")).not.toBe(before);
          } finally {
            for (const s of running) await s.close();
          }
        } finally {
          await holder.close();
        }
      },
      T,
    );

    it(
      "had shared with no settings recorded: it does not start, and records nothing",
      async () => {
        const c = await controlDb();
        const cfg = config();
        await CursorKeys.createFile(cfg.handleKeyFile);
        const a = await processOn(c, cfg);
        try {
          await c.store.write((tx) =>
            tx.query("DELETE FROM control_meta WHERE key = 'config_fingerprint'"),
          );
          await expect(processOn(c, cfg)).rejects.toBeInstanceOf(ServerConfigNotRecorded);
          expect(await readMeta(c, "config_fingerprint")).toBeUndefined();
        } finally {
          await a.close();
        }
      },
      T,
    );

    it(
      "a step after the lock is had alone throws: the lock is let go, and another session gets it alone",
      async () => {
        const c = await controlDb();
        // No key file: the start throws after it has the lock alone and has upgraded.
        const cfg = config();
        const other = await secondConnection(c.dir);
        const sql: string[] = [];
        try {
          await expect(
            runServer({
              config: cfg,
              version: "0.0.0-test",
              openControl: async () => {
                const own = await secondConnection(c.dir);
                return {
                  ...own,
                  write: (fn) =>
                    own.write((tx) =>
                      fn(
                        new Proxy(tx, {
                          get(t, k) {
                            if (k === "query") {
                              return (text: string, params?: unknown[]) => {
                                sql.push(text);
                                return t.query(text, params as never);
                              };
                            }
                            const v = Reflect.get(t, k, t);
                            return typeof v === "function" ? v.bind(t) : v;
                          },
                        }),
                      ),
                    ),
                } as ControlDatabase;
              },
              backend: tenants().backend,
            }),
          ).rejects.toBeInstanceOf(HandleKeyFileError);
          // It had it alone on its own session, not this test's.
          expect(sql.some((q) => q.includes("pg_try_advisory_lock("))).toBe(true);
          const got = await other.write((tx) =>
            tx.query<{ got: boolean }>("SELECT pg_try_advisory_lock($1) AS got", [
              SERVER_LOCK.toString(),
            ]),
          );
          expect(got.rows[0]?.got).toBe(true);
        } finally {
          await other.close();
        }
      },
      T,
    );
  },
);

describe.skipIf(TEST_BACKEND !== "postgres")("the server lock, from alone to shared", () => {
  const tryAlone = (c: Awaited<ReturnType<typeof secondConnection>>) =>
    c.write(async (tx) => {
      const r = await tx.query<{ got: boolean }>("SELECT pg_try_advisory_lock($1) AS got", [
        SERVER_LOCK.toString(),
      ]);
      const got = r.rows[0]?.got === true;
      if (got) await tx.query("SELECT pg_advisory_unlock($1)", [SERVER_LOCK.toString()]);
      return got;
    });

  it(
    "going down to shared leaves no moment another session gets it alone",
    async () => {
      const c = await controlDb();
      const holder = await secondConnection(c.dir);
      const other = await secondConnection(c.dir);
      try {
        expect(await takeServerLock(holder)).toBe(true);
        expect(await tryAlone(other)).toBe(false);
        // Each statement of the change looked at from the other session as it is made.
        const seen: boolean[] = [];
        const watched = {
          ...holder,
          write: <R>(fn: (tx: never) => Promise<R>) =>
            holder.write(async (tx) =>
              fn({
                query: async (sql: string, params?: unknown[]) => {
                  const r = await tx.query(sql, params as never);
                  seen.push(await tryAlone(other));
                  return r;
                },
              } as never),
            ),
        } as unknown as typeof holder;
        await shareServerLock(watched);
        expect(seen).toEqual([false, false]);
        expect(await tryAlone(other)).toBe(false);
        await releaseSharedServerLock(holder);
        expect(await tryAlone(other)).toBe(true);
      } finally {
        await holder.close();
        await other.close();
      }
    },
    T,
  );

  it(
    "a wait for it ends at once when it is aborted",
    async () => {
      const c = await controlDb();
      const holder = await secondConnection(c.dir);
      const waiter = await secondConnection(c.dir);
      try {
        expect(await takeServerLock(holder)).toBe(true);
        const abort = new AbortController();
        const started = performance.now();
        const waiting = awaitServerLock(waiter, { ms: 60_000, signal: abort.signal });
        setTimeout(() => abort.abort(), 50);
        expect(await waiting).toBeUndefined();
        expect(performance.now() - started).toBeLessThan(2_000);
      } finally {
        await holder.close();
        await waiter.close();
      }
    },
    T,
  );

  /** `c` with `before` run ahead of each statement that matches `sql`, `after` after it. */
  const hooked = (
    c: Awaited<ReturnType<typeof secondConnection>>,
    sql: string,
    hooks: { before?: () => Promise<void>; after?: () => Promise<void> },
  ) =>
    ({
      ...c,
      write: <R>(fn: (tx: never) => Promise<R>) =>
        c.write(async (tx) =>
          fn({
            query: async (text: string, params?: unknown[]) => {
              const hit = text.includes(sql);
              if (hit) await hooks.before?.();
              const r = await tx.query(text, params as never);
              if (hit) await hooks.after?.();
              return r;
            },
          } as never),
        ),
    }) as unknown as typeof c;

  it(
    "let go between the try alone and the try shared: had alone, and held alone only",
    async () => {
      const c = await controlDb();
      const holder = await secondConnection(c.dir);
      const waiter = await secondConnection(c.dir);
      const other = await secondConnection(c.dir);
      try {
        expect(await takeServerLock(holder)).toBe(true);
        let once = true;
        const w = hooked(waiter, "pg_try_advisory_lock_shared", {
          before: async () => {
            if (!once) return;
            once = false;
            await releaseServerLock(holder);
          },
        });
        expect(await awaitServerLock(w, { ms: 5_000 })).toBe("alone");
        // Alone, and nothing shared besides: once alone is let go, the lock is free.
        expect(await tryAlone(other)).toBe(false);
        await releaseServerLock(waiter);
        expect(await tryAlone(other)).toBe(true);
      } finally {
        await holder.close();
        await waiter.close();
        await other.close();
      }
    },
    T,
  );

  it(
    "aborted before it begins: nothing taken, even with the lock free",
    async () => {
      const c = await controlDb();
      const waiter = await secondConnection(c.dir);
      const other = await secondConnection(c.dir);
      try {
        const abort = new AbortController();
        abort.abort();
        expect(await awaitServerLock(waiter, { signal: abort.signal })).toBeUndefined();
        expect(await tryAlone(other)).toBe(true);
      } finally {
        await waiter.close();
        await other.close();
      }
    },
    T,
  );

  it(
    "aborted during the wait, the lock let go meanwhile: nothing taken",
    async () => {
      const c = await controlDb();
      const holder = await secondConnection(c.dir);
      const waiter = await secondConnection(c.dir);
      const other = await secondConnection(c.dir);
      try {
        expect(await takeServerLock(holder)).toBe(true);
        let failed!: () => void;
        const firstTryDone = new Promise<void>((r) => {
          failed = r;
        });
        const w = hooked(waiter, "pg_try_advisory_lock_shared", { after: async () => failed() });
        const abort = new AbortController();
        const waiting = awaitServerLock(w, { ms: 60_000, signal: abort.signal });
        // In its pause after the first try: the lock let go, then the stop.
        await firstTryDone;
        await releaseServerLock(holder);
        abort.abort();
        expect(await waiting).toBeUndefined();
        expect(await tryAlone(other)).toBe(true);
      } finally {
        await holder.close();
        await waiter.close();
        await other.close();
      }
    },
    T,
  );

  for (const kind of ["alone", "shared"] as const) {
    it(
      `stopped while a try is under way that then has the lock ${kind}: the start does not go on, and the lock is let go`,
      async () => {
        const c = await controlDb();
        const cfg = config();
        await CursorKeys.createFile(cfg.handleKeyFile);
        // Shared: another session holds it shared, as a running server does.
        const runningServer = await secondConnection(c.dir);
        const other = await secondConnection(c.dir);
        const abort = new AbortController();
        // The stop arrives as the try that succeeds is sent.
        const at = kind === "alone" ? "pg_try_advisory_lock(" : "pg_try_advisory_lock_shared(";
        try {
          if (kind === "shared") {
            await runningServer.write((tx) =>
              tx.query("SELECT pg_advisory_lock_shared($1)", [SERVER_LOCK.toString()]),
            );
          }
          const started = runServer({
            config: cfg,
            version: "0.0.0-test",
            signal: abort.signal,
            openControl: async () => {
              const own = await secondConnection(c.dir);
              return {
                ...own,
                write: (fn) =>
                  own.write((tx) =>
                    fn(
                      new Proxy(tx, {
                        get(t, k) {
                          if (k === "query") {
                            return (text: string, params?: unknown[]) => {
                              if (text.includes(at)) abort.abort();
                              return t.query(text, params as never);
                            };
                          }
                          const v = Reflect.get(t, k, t);
                          return typeof v === "function" ? v.bind(t) : v;
                        },
                      }),
                    ),
                  ),
              } as ControlDatabase;
            },
            backend: tenants().backend,
          });
          await expect(started).rejects.toBeInstanceOf(ServerStartStopped);
          if (kind === "shared") {
            await runningServer.write((tx) =>
              tx.query("SELECT pg_advisory_unlock_shared($1)", [SERVER_LOCK.toString()]),
            );
          }
          // Nothing left held: another session gets it alone.
          expect(await tryAlone(other)).toBe(true);
        } finally {
          await runningServer.close();
          await other.close();
        }
      },
      T,
    );
  }
});

// The cell's backend every server command makes (`server start`, `restore`, `user`): an upgrade of a
// tenant's storage format in its log, a failed step with its SQLSTATE and never the database's
// message (02-architecture §8). PostgreSQL only: it is the PostgreSQL backend.
describe.skipIf(TEST_BACKEND !== "postgres")(
  "cellBackend: a tenant's storage format upgrade, logged",
  () => {
    const pg = testPostgres(cellFromEnv());

    it(
      "a step that fails: upgrading, the step, then upgrade_failed with the step and the SQLSTATE; nothing of the message",
      async () => {
        const db = pg.name();
        const made = await pg.backend.open(pg.ref(db), { create: true });
        await made.close();
        const F = Number(
          (await pg.sql(db, "SELECT value FROM meta WHERE key = 'storage_format'")).rows[0]?.[
            "value"
          ],
        );
        const logged: { event: string; fields: Readonly<Record<string, string>> }[] = [];
        const b = cellBackend(
          config({ cell: pg.cell, cellName: pg.ref(db).cell }),
          (event, fields) => logged.push({ event, fields }),
          { format: F + 1, steps: [{ from: F, statements: ["SELECT 'MARK-8b2f-stored'::int"] }] },
        );
        await expect(b.open(pg.ref(db), {})).rejects.toMatchObject({ code: "upgrade_failed" });
        expect(logged.map((l) => l.event)).toEqual(["upgrading", "upgrade_step", "upgrade_failed"]);
        expect(logged.at(-1)?.fields).toEqual({
          database: db,
          step: `${F}->${F + 1}`,
          sql_state: "22P02",
        });
        expect(JSON.stringify(logged)).not.toContain("MARK-8b2f");
      },
      T,
    );
  },
);

// A tenant's connection that went away (02-architecture §7 «Connection»): the next use opens the tenant
// again instead of failing until the tenant is closed for being idle. PostgreSQL only, which can end
// a connection from outside. The tenants' databases are the run's (named for it, dropped with it).
describe.skipIf(TEST_BACKEND !== "postgres")("runServer: a tenant's connection gone", () => {
  const pg = testPostgres(cellFromEnv());

  it(
    "the next request opens the tenant again and is answered",
    async () => {
      const name = pg.name();
      const db = await openControlDatabase(pg.cell, name, { create: true });
      const cp = await initControlPlane(db);
      await initOAuthTables(db);
      const accounts = await initLocalAccounts(db);
      const real = new PostgresBackend({ cells: { [CELL]: pg.cell } });
      const named = new Map<string, string>();
      const runs = (database: string) => {
        let n = named.get(database);
        if (n === undefined) {
          n = pg.name();
          named.set(database, n);
        }
        return n;
      };
      const backend: TenantPoolOptions["backend"] = {
        open: (ref, opts) => {
          if (ref.kind !== "postgres") throw new Error("a server tenant's storage is a database");
          return real.open({ ...ref, database: runs(ref.database) }, opts);
        },
      };
      const { user } = await addLocalUser(accounts, {
        control: cp,
        backend,
        name: "quinn",
        password: "correct horse battery",
        cell: CELL,
        cells: new Set([CELL]),
        now: NOW,
      });
      const token = await db.write((tx) =>
        writeUserSession(tx, user, { expiresAt: "2099-01-01T00:00:00.000Z" }),
      );
      const tenantDb = runs(databaseOf((await cp.tenantOf(user))?.id as TenantId));
      const cfg = config();
      await CursorKeys.createFile(cfg.handleKeyFile);
      const warned: string[] = [];
      const s = await runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => db,
        backend,
        now: () => NOW,
        warn: (event, fields) => warned.push(`${event} ${JSON.stringify(fields)}`),
      });
      const auth = { authorization: `Bearer ${token}` };
      try {
        expect((await send(s, { path: "/v1/slots", headers: auth })).status).toBe(200);
        // The tenant's connection ended from outside (a restart, a middlebox, an operator).
        await pg.admin(
          "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()",
          [tenantDb],
        );
        const after = await send(s, { path: "/v1/slots", headers: auth });
        expect([after.status, after.body.slice(0, 200)]).toEqual([200, expect.any(String)]);
        expect(
          warned.some((w) => w.startsWith("tenant_reopened") && w.includes('"connection"')),
        ).toBe(true);
      } finally {
        await s.close();
      }
    },
    T,
  );
});

// A tenant's connection gone under a use (02-architecture §7 «Connection»): the store learns it only when
// the socket's end comes in, so a use can be lent it in between and meet it at its first statement.
// The wrapping backend holds that moment: its stores report usable until they have failed once.
// Certainly not committed (`connection_lost`): unavailable (busy), and a read-only operation is run
// once more on the tenant opened again. Maybe committed (`commit_unknown`): internal, as before.
describe.skipIf(TEST_BACKEND !== "postgres")("runServer: a use meets its connection gone", () => {
  const pg = testPostgres(cellFromEnv());
  const lost = (code: "connection_lost" | "commit_unknown") =>
    Object.assign(new Error("the connection is gone"), { code });

  /**
   * A server on PostgreSQL whose tenant stores are wrapped: `usable` stays true until a store has
   * failed once (the moment before the socket's end comes in); `failNext` makes the next store
   * transaction fail as given (`connection_lost` before it runs; `commit_unknown` after it
   * committed), `failEveryOpened` makes every store opened from then on fail its first one.
   */
  async function lostServer() {
    const name = pg.name();
    const db = await openControlDatabase(pg.cell, name, { create: true });
    const cp = await initControlPlane(db);
    await initOAuthTables(db);
    const accounts = await initLocalAccounts(db);
    const real = new PostgresBackend({ cells: { [CELL]: pg.cell } });
    const named = new Map<string, string>();
    const runs = (database: string) => {
      let n = named.get(database);
      if (n === undefined) {
        n = pg.name();
        named.set(database, n);
      }
      return n;
    };
    const k = {
      opened: 0,
      failNext: undefined as "connection_lost" | "commit_unknown" | undefined,
      /** Only a write transaction takes `failNext`: the request's reads (its authentication) pass. */
      writesOnly: false,
      /** Transactions let through before `failNext` is taken (a request's authentication). */
      passFirst: 0,
      /** `failNext` set to `connection_lost` once a write transaction has committed. */
      afterWrite: false,
      /** Only a read transaction takes `failNext`. */
      readsOnly: false,
      failEveryOpened: false,
    };
    type Store = Awaited<ReturnType<TenantPoolOptions["backend"]["open"]>>;
    const wrap = (store: Store): Store => {
      let failed = false;
      let failFirst = k.failEveryOpened;
      const run = async <T>(go: () => Promise<T>, write: boolean): Promise<T> => {
        // Failed is final, as the store's own failed state is: every call after it refused.
        if (failed) throw lost("connection_lost");
        let armed = k.failNext !== undefined && (write ? !k.readsOnly : !k.writesOnly);
        if (armed && k.passFirst > 0) {
          k.passFirst--;
          armed = false;
        }
        if (failFirst || (armed && k.failNext === "connection_lost")) {
          failFirst = false;
          k.failNext = undefined;
          failed = true;
          throw lost("connection_lost");
        }
        try {
          const r = await go();
          if (write && k.afterWrite) {
            k.afterWrite = false;
            k.readsOnly = true;
            k.failNext = "connection_lost";
          }
          if (armed && k.failNext === "commit_unknown") {
            k.failNext = undefined;
            failed = true;
            throw lost("commit_unknown");
          }
          return r;
        } catch (e) {
          failed = true;
          throw e;
        }
      };
      return {
        write: (fn) => run(() => store.write(fn), true),
        read: (fn) => run(() => store.read(fn), false),
        // A read's record, written before it answers: counted as a read transaction here.
        ...(store.recordReads !== undefined
          ? {
              recordReads: <T>(fn: Parameters<NonNullable<Store["recordReads"]>>[0]) =>
                run(
                  () => (store.recordReads as NonNullable<Store["recordReads"]>)(fn),
                  false,
                ) as Promise<T>,
            }
          : {}),
        purgeResidue: (t) => store.purgeResidue(t),
        snapshot: () => store.snapshot(),
        formatVersion: store.formatVersion,
        ...(store.enforcesStatementTimeout !== undefined
          ? { enforcesStatementTimeout: store.enforcesStatementTimeout }
          : {}),
        close: () => store.close(),
        // Not the store's own: true until it has failed once, as before the socket's end comes in.
        get usable() {
          return !failed;
        },
      };
    };
    const backend: TenantPoolOptions["backend"] = {
      open: async (ref, opts) => {
        if (ref.kind !== "postgres") throw new Error("a server tenant's storage is a database");
        const store = await real.open({ ...ref, database: runs(ref.database) }, opts);
        k.opened++;
        return wrap(store);
      },
    };
    const { user } = await addLocalUser(accounts, {
      control: cp,
      backend,
      name: "quinn",
      password: "correct horse battery",
      cell: CELL,
      cells: new Set([CELL]),
      now: NOW,
    });
    const token = await db.write((tx) =>
      writeUserSession(tx, user, { expiresAt: "2099-01-01T00:00:00.000Z" }),
    );
    const tenantDb = runs(databaseOf((await cp.tenantOf(user))?.id as TenantId));
    const cfg = config({ callRecords: true });
    await CursorKeys.createFile(cfg.handleKeyFile);
    const warned: string[] = [];
    const callLines: string[] = [];
    const s = await runServer({
      config: cfg,
      version: "0.0.0-test",
      openControl: async () => db,
      backend,
      now: () => NOW,
      warn: (event, fields) => warned.push(`${event} ${JSON.stringify(fields)}`),
      callRecordSink: async (line) => {
        callLines.push(line);
      },
    });
    const auth = { authorization: `Bearer ${token}` };
    /** Ends the tenant's connection from outside. */
    const terminate = async () => {
      await pg.admin(
        "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()",
        [tenantDb],
      );
    };
    const json = (method: string, path: string, body: unknown, more: Record<string, string> = {}) =>
      send(s, {
        method,
        path,
        headers: { ...auth, "content-type": "application/json", ...more },
        body: JSON.stringify(body),
      });
    const reopened = () => warned.filter((w) => w.startsWith("tenant_reopened")).length;
    /** The connections met gone, as logged: one line each, whether the call then succeeded. */
    const lostLines = () => warned.filter((w) => w.startsWith("tenant_connection_lost"));
    /** An MCP POST of `body` as it is: one message, or an array of them. */
    const mcpBody = (body: unknown) =>
      send(s, {
        method: "POST",
        path: "/mcp",
        headers: {
          ...auth,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2025-11-25",
        },
        body: JSON.stringify(body),
      });
    return { s, k, auth, warned, terminate, json, reopened, lostLines, mcpBody, callLines };
  }

  const INSERT = {
    sv: 1,
    ops: [
      {
        intent: "insert",
        table: "household.expenses",
        set: { date: "2026-11-02", amount: 45, note: "lunch" },
      },
    ],
  };
  const rows = async (x: Awaited<ReturnType<typeof lostServer>>) => {
    const r = await x.json("POST", "/v1/query", { table: "household.expenses" });
    expect(r.status).toBe(200);
    return (JSON.parse(r.body) as { rows: unknown[] }).rows.length;
  };

  it(
    "a read whose connection was ended a moment before: answered, the tenant opened again once",
    async () => {
      const x = await lostServer();
      try {
        expect((await send(x.s, { path: "/v1/slots", headers: x.auth })).status).toBe(200);
        const opened = x.k.opened;
        // Ended from outside; the store does not know it yet when the next request is lent it.
        await x.terminate();
        const after = await send(x.s, { path: "/v1/slots", headers: x.auth });
        expect([after.status, after.body.slice(0, 200)]).toEqual([200, expect.any(String)]);
        expect(x.k.opened).toBe(opened + 1);
        expect(x.reopened()).toBe(1);
        expect(x.lostLines()).toEqual([
          expect.stringMatching(/"tenant":"tn_.*"code":"connection_lost"/),
        ]);
        expect(x.warned.some((w) => w.startsWith("internal"))).toBe(false);
      } finally {
        await x.s.close();
      }
    },
    T,
  );

  it(
    "a read whose operation meets it, its authentication done: run once more, answered",
    async () => {
      const x = await lostServer();
      try {
        expect((await send(x.s, { path: "/v1/slots", headers: x.auth })).status).toBe(200);
        const opened = x.k.opened;
        x.k.passFirst = 1;
        x.k.failNext = "connection_lost";
        const after = await send(x.s, { path: "/v1/slots", headers: x.auth });
        expect([after.status, after.body.slice(0, 200)]).toEqual([200, expect.any(String)]);
        expect(x.k.opened).toBe(opened + 1);
        expect(x.reopened()).toBe(1);
        expect(x.lostLines()).toHaveLength(1);
      } finally {
        await x.s.close();
      }
    },
    T,
  );

  it(
    "a read whose record meets it, the read itself done: run once more, answered",
    async () => {
      const x = await lostServer();
      try {
        expect((await send(x.s, { path: "/v1/slots", headers: x.auth })).status).toBe(200);
        const opened = x.k.opened;
        // The authentication's read and the operation's read pass; the record's write meets it.
        x.k.passFirst = 2;
        x.k.failNext = "connection_lost";
        const after = await send(x.s, { path: "/v1/slots", headers: x.auth });
        expect([after.status, after.body.slice(0, 200)]).toEqual([200, expect.any(String)]);
        expect(x.k.opened).toBe(opened + 1);
        expect(x.lostLines()).toHaveLength(1);
      } finally {
        await x.s.close();
      }
    },
    T,
  );

  it(
    "a write that meets it: unavailable (busy) to retry, nothing written; sent again, written once",
    async () => {
      const x = await lostServer();
      try {
        expect((await x.json("POST", "/v1/drafts", { document: SAMPLE_SLOT })).status).toBe(200);
        // Met by the write's own transaction (its authentication read before it, as it was).
        x.k.writesOnly = true;
        x.k.failNext = "connection_lost";
        const refused = await x.json("POST", "/v1/writes", INSERT);
        expect(refused.status).toBe(503);
        expect(JSON.parse(refused.body)).toMatchObject({
          error: { code: "unavailable", reason: "busy", retry_after: 1 },
        });
        expect(x.lostLines()).toEqual([expect.stringContaining('"code":"connection_lost"')]);
        expect((await x.json("POST", "/v1/writes", INSERT)).status).toBe(200);
        expect(await rows(x)).toBe(1);
      } finally {
        await x.s.close();
      }
    },
    T,
  );

  it(
    "a write that committed, its answer's reads meeting it: internal, not busy; in the log once",
    async () => {
      const x = await lostServer();
      try {
        expect((await x.json("POST", "/v1/drafts", { document: SAMPLE_SLOT })).status).toBe(200);
        // Every read after the write's commit meets it: the notices its answer reads.
        x.k.afterWrite = true;
        const r = await x.json("POST", "/v1/writes", INSERT);
        expect(r.status).toBe(500);
        expect(JSON.parse(r.body)).toMatchObject({ error: { code: "internal" } });
        expect(x.lostLines()).toEqual([expect.stringContaining('"after":"effect"')]);
        expect(await rows(x)).toBe(1);
      } finally {
        await x.s.close();
      }
    },
    T,
  );

  it(
    "a write whose commit went unanswered: internal, as before; sent again with its key, the receipt given then",
    async () => {
      const x = await lostServer();
      try {
        expect((await x.json("POST", "/v1/drafts", { document: SAMPLE_SLOT })).status).toBe(200);
        const key = { "idempotency-key": "lunch-2026-11-02" };
        // Committed, and the answer lost on the way back.
        x.k.writesOnly = true;
        x.k.failNext = "commit_unknown";
        const unknown = await x.json("POST", "/v1/writes", INSERT, key);
        expect(unknown.status).toBe(500);
        expect(JSON.parse(unknown.body)).toMatchObject({ error: { code: "internal" } });
        expect(x.lostLines()).toEqual([expect.stringContaining('"code":"commit_unknown"')]);
        const again = await x.json("POST", "/v1/writes", INSERT, key);
        expect(again.status).toBe(200);
        expect(await rows(x)).toBe(1);
      } finally {
        await x.s.close();
      }
    },
    T,
  );

  it(
    "a read whose second try meets it too: unavailable (busy), and no third",
    async () => {
      const x = await lostServer();
      try {
        expect((await send(x.s, { path: "/v1/slots", headers: x.auth })).status).toBe(200);
        const opened = x.k.opened;
        x.k.failNext = "connection_lost";
        x.k.failEveryOpened = true;
        const after = await send(x.s, { path: "/v1/slots", headers: x.auth });
        expect(after.status).toBe(503);
        expect(JSON.parse(after.body)).toMatchObject({
          error: { code: "unavailable", reason: "busy", retry_after: 1 },
        });
        expect(x.k.opened).toBe(opened + 1);
        // Met twice, told twice.
        expect(x.lostLines()).toHaveLength(2);
      } finally {
        await x.s.close();
      }
    },
    T,
  );

  it(
    "an MCP tool whose operation meets it: the request made once more, answered",
    async () => {
      const x = await lostServer();
      const mcp = (method: string, params: unknown, id: number) =>
        send(x.s, {
          method: "POST",
          path: "/mcp",
          headers: {
            ...x.auth,
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            "mcp-protocol-version": "2025-11-25",
          },
          body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
        });
      try {
        expect((await send(x.s, { path: "/v1/slots", headers: x.auth })).status).toBe(200);
        const opened = x.k.opened;
        x.k.passFirst = 1;
        x.k.failNext = "connection_lost";
        const before = x.callLines.length;
        const r = await mcp("tools/call", { name: "slot_list", arguments: {} }, 2);
        expect(r.status).toBe(200);
        expect(r.body).not.toContain('"isError":true');
        expect(x.k.opened).toBe(opened + 1);
        expect(x.lostLines()).toHaveLength(1);
        // Made twice, answered once: one record, the answered try's.
        await new Promise((done) => setTimeout(done, 50));
        const made = x.callLines.slice(before).map((l) => JSON.parse(l) as Record<string, unknown>);
        expect(made.map((m) => [m["route"], m["outcome"]])).toEqual([["slot_list", "ok"]]);
      } finally {
        await x.s.close();
      }
    },
    T,
  );

  it(
    "an MCP request of a write and a read, meeting it after the write committed: not made again; the write once, answered by its first run",
    async () => {
      const x = await lostServer();
      try {
        expect((await x.json("POST", "/v1/drafts", { document: SAMPLE_SLOT })).status).toBe(200);
        const opened = x.k.opened;
        x.k.afterWrite = true;
        const r = await x.mcpBody([
          {
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "record_write", arguments: INSERT },
          },
          {
            jsonrpc: "2.0",
            id: 2,
            method: "tools/call",
            params: { name: "slot_list", arguments: {} },
          },
        ]);
        const said = `${r.status} ${r.body}`;
        // Not made once more: the tenant not opened again within the request, the write in the
        // log once. Met twice (the write's answer, after it committed; the read), told twice.
        expect(x.k.opened).toBe(opened);
        expect(await rows(x)).toBe(1);
        expect(x.lostLines()).toHaveLength(2);
        // Answered by its first and only run: the write internal (it took effect, its answer was
        // not made), the read busy.
        expect(r.status).toBe(200);
        const answers = said
          .split("\n")
          .filter((l) => l.startsWith("data:"))
          .map(
            (l) =>
              JSON.parse(l.slice(5)) as {
                id: number;
                result: { isError?: boolean; content: { text: string }[] };
              },
          );
        const byId = new Map(answers.map((a) => [a.id, a.result]));
        expect(byId.get(1)?.isError).toBe(true);
        expect(byId.get(1)?.content[0]?.text).toContain("internal");
        expect(byId.get(2)?.isError).toBe(true);
        expect(byId.get(2)?.content[0]?.text).toContain("busy");
      } finally {
        await x.s.close();
      }
    },
    T,
  );

  it(
    "an MCP read that meets it: answered, not an error, the tenant opened again once",
    async () => {
      const x = await lostServer();
      const mcp = (method: string, params: unknown, id: number) =>
        send(x.s, {
          method: "POST",
          path: "/mcp",
          headers: {
            ...x.auth,
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            "mcp-protocol-version": "2025-11-25",
          },
          body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
        });
      try {
        expect(
          (
            await mcp(
              "initialize",
              {
                protocolVersion: "2025-11-25",
                capabilities: {},
                clientInfo: { name: "example-host", version: "1" },
              },
              1,
            )
          ).status,
        ).toBe(200);
        expect((await send(x.s, { path: "/v1/slots", headers: x.auth })).status).toBe(200);
        const opened = x.k.opened;
        await x.terminate();
        const r = await mcp("tools/call", { name: "slot_list", arguments: {} }, 2);
        expect(r.status).toBe(200);
        expect(r.body).not.toContain('"isError":true');
        expect(x.k.opened).toBe(opened + 1);
        expect(x.lostLines()).toHaveLength(1);
      } finally {
        await x.s.close();
      }
    },
    T,
  );
});

// What `server start` stands on: the lock is its control database connection's. PostgreSQL only,
// which can end a connection from outside.
describe.skipIf(TEST_BACKEND !== "postgres")("runServer: the server generation", () => {
  const pg = testPostgres(cellFromEnv());

  it(
    "the server generation: raised by a process that starts alone, left by one that starts beside it",
    async () => {
      const name = pg.name();
      const db = await openControlDatabase(pg.cell, name, { create: true });
      await initControlPlane(db);
      await initOAuthTables(db);
      await initLocalAccounts(db);
      const cfg = config();
      await CursorKeys.createFile(cfg.handleKeyFile);
      const before = await serverGeneration(db);
      const first = await runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => db,
        backend: tenants().backend,
      });
      try {
        const other = await openControlDatabase(pg.cell, name);
        expect(await serverGeneration(other)).toBe(before + 1n);
        const beside = await runServer({
          config: cfg,
          version: "0.0.0-test",
          openControl: async () => other,
          backend: tenants().backend,
        });
        try {
          expect(await serverGeneration(db)).toBe(before + 1n);
        } finally {
          await beside.close();
        }
      } finally {
        await first.close();
      }
    },
    T,
  );

  it(
    "raised before anything is upgraded: a start alone that upgrades the tables, then fails, has raised it",
    async () => {
      const name = pg.name();
      const db = await openControlDatabase(pg.cell, name, { create: true });
      await initControlPlane(db);
      await initOAuthTables(db);
      await initLocalAccounts(db);
      // Back to format 3, which has no generation yet: the start upgrades it to this version's.
      await db.write((tx) => tx.exec(AS_CONTROL_FORMAT_3));
      // No handle key file: the start fails after the upgrade.
      const cfg = config();
      await expect(
        runServer({
          config: cfg,
          version: "0.0.0-test",
          openControl: async () => db,
          backend: tenants().backend,
        }),
      ).rejects.toThrow();
      const after = await openControlDatabase(pg.cell, name);
      try {
        const format = await after.read((tx) =>
          tx.query<{ value: string }>("SELECT value FROM control_meta WHERE key = 'format'"),
        );
        expect({
          format: format.rows[0]?.value,
          generation: await serverGeneration(after),
        }).toEqual({
          format: String(CONTROL_FORMAT),
          generation: 1n,
        });
      } finally {
        await after.close();
      }
    },
    T,
  );
});

// A break of the control database's connection (02-architecture §7 «Break of the control database»): the server cuts
// its tenants and takes nothing new while it opens the database again, takes the lock shared again,
// checks the server generation, and serves on; or gives up and stops (exit 7 by its host). The
// connection is cut from another session (`pg_terminate_backend` on the one holding the lock);
// opening it again is held back by the case until it lets it through. PostgreSQL only: PGlite has
// one connection to a database.
describe.skipIf(TEST_BACKEND !== "postgres")(
  "runServer: the control database's connection breaks",
  () => {
    const LOCK_HI = (BigInt.asUintN(64, SERVER_LOCK) >> 32n).toString();
    const LOCK_LO = (BigInt.asUintN(64, SERVER_LOCK) & 0xffff_ffffn).toString();

    /**
     * A server over real connections to the control database, its reopening gated by `mode`: let
     * through, refused, or left unanswered. The tenants' stores record being severed.
     */
    async function broken(reconnectMs = 30_000, discard?: DiscardDatabase) {
      const c = await controlDb();
      const cfg = config();
      await CursorKeys.createFile(cfg.handleKeyFile);
      const gate = {
        mode: "pass" as "pass" | "fail" | "hang" | "hang_keepalive",
        opened: 0,
        /** The connection opened last: the server's own, once it took it on. */
        last: undefined as ControlDatabase | undefined,
      };
      const warned: [string, Readonly<Record<string, string>>][] = [];
      const t = tenants();
      const severed: string[] = [];
      // The next store opened holds its `nth` read until `release` (`holdOpen`): an opening caught
      // between the backend's open and the pool's lending it.
      let hold:
        | { readonly nth: number; readonly reached: () => void; readonly release: Promise<void> }
        | undefined;
      const holdOpen = (nth: number) => {
        let reached!: () => void;
        let release!: () => void;
        const at = new Promise<void>((r) => {
          reached = r;
        });
        hold = { nth, reached, release: new Promise<void>((r) => (release = r)) };
        return { at, release };
      };
      const backend: TenantPoolOptions["backend"] = {
        open: async (ref, opts) => {
          const held = hold;
          hold = undefined;
          const store = await t.backend.open(ref, opts);
          let reads = 0;
          return new Proxy(store, {
            get(target, k) {
              if (k === "read" && held !== undefined) {
                return async <R>(fn: Parameters<typeof target.read<R>>[0]) => {
                  if (++reads === held.nth) {
                    held.reached();
                    await held.release;
                  }
                  return target.read(fn);
                };
              }
              if (k === "sever") {
                return () => {
                  severed.push(ref.kind === "postgres" ? ref.database : "");
                  target.sever?.();
                };
              }
              const v = Reflect.get(target, k);
              return typeof v === "function" ? v.bind(target) : v;
            },
          });
        },
      };
      const { user } = await addLocalUser(c.accounts as NonNullable<typeof c.accounts>, {
        control: c.cp as ServerControlPlane,
        backend,
        name: "drew",
        password: "correct horse battery",
        cell: CELL,
        cells: new Set([CELL]),
        now: NOW,
      });
      const token = await sessionFor(c.store, user);
      const s = await runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => {
          gate.opened++;
          if (gate.opened > 1 && gate.mode === "fail") throw new Error("not reachable now");
          if (gate.opened > 1 && gate.mode === "hang") return new Promise<never>(() => {});
          const conn = await secondConnection(c.dir);
          gate.last = conn;
          if (gate.opened === 1 || gate.mode !== "hang_keepalive") return conn;
          // Opened, the lock and the generation read; its keepalive settings never answered.
          return new Proxy(conn, {
            get(target, k) {
              if (k === "write") {
                return <R>(fn: Parameters<typeof target.write<R>>[0]) =>
                  target.write((tx) =>
                    fn(
                      new Proxy(tx, {
                        get(t, q) {
                          if (q === "query") {
                            return (sql: string, ...rest: unknown[]) =>
                              sql.startsWith("SET tcp_keepalives")
                                ? new Promise<never>(() => {})
                                : (t.query as (...a: unknown[]) => unknown)(sql, ...rest);
                          }
                          const v = Reflect.get(t, q);
                          return typeof v === "function" ? v.bind(t) : v;
                        },
                      }),
                    ),
                  );
              }
              const v = Reflect.get(target, k);
              return typeof v === "function" ? v.bind(target) : v;
            },
          });
        },
        backend,
        now: () => NOW,
        warn: (event, fields) => warned.push([event, fields]),
        testing: { reconnectMs },
        ...(discard !== undefined ? { discardDatabase: discard } : {}),
      });
      const other = await secondConnection(c.dir);
      /** Cuts the server's control connection: the session holding the server lock. */
      const cut = async () => {
        const r = await other.write((tx) =>
          tx.query<{ ok: boolean }>(
            `SELECT pg_terminate_backend(pid) AS ok FROM pg_locks
               WHERE locktype = 'advisory' AND granted AND classid = $1::oid AND objid = $2::oid
                 AND objsubid = 1
                 AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`,
            [LOCK_HI, LOCK_LO],
          ),
        );
        expect(r.rows.map((x) => x.ok)).toEqual([true]);
      };
      const until = async (what: () => Promise<boolean>) => {
        for (let i = 0; i < 1000; i++) {
          if (await what()) return;
          await new Promise((r) => setTimeout(r, 10));
        }
        throw new Error("never so");
      };
      const health = async () => JSON.parse((await send(s, { path: "/health" })).body);
      const slots = () =>
        send(s, { path: "/v1/slots", headers: { authorization: `Bearer ${token}` } });
      const close = async () => {
        await s.close();
        await other.close();
      };
      return {
        c,
        s,
        gate,
        warned,
        other,
        cut,
        until,
        health,
        slots,
        severed,
        close,
        token,
        user,
        holdOpen,
      };
    }

    it(
      "cut and opened again: its tenants cut, meanwhile starting, /ready 503, /v1 unavailable (starting); then ready, serving on",
      async () => {
        const b = await broken();
        try {
          // A tenant opened by a request: open when the connection is cut.
          expect((await b.slots()).status).toBe(200);
          b.gate.mode = "fail";
          await b.cut();
          await b.until(async () => (await b.health()).reason === "control_database_lost");
          expect(b.severed).toHaveLength(1);
          expect(await b.health()).toMatchObject({
            state: "starting",
            reason: "control_database_lost",
          });
          expect((await send(b.s, { path: "/ready" })).status).toBe(503);
          const refused = await b.slots();
          expect(refused.status).toBe(503);
          expect(JSON.parse(refused.body)).toMatchObject({
            error: { code: "unavailable", reason: "starting", retry_after: 1 },
          });
          expect((await send(b.s, { path: LOGIN_PAGE })).status).toBe(503);
          b.gate.mode = "pass";
          await b.until(async () => (await send(b.s, { path: "/ready" })).status === 200);
          expect(await b.health()).not.toHaveProperty("reason");
          // The reconnect bounded its own statements by the window left; taken on, the connection
          // runs at the session's default again, as a new one does.
          const timeout = (db: ControlDatabase | undefined) =>
            db?.write((tx) =>
              tx.query<{ v: string }>("SELECT current_setting('statement_timeout') AS v"),
            );
          expect(b.gate.opened).toBeGreaterThan(1);
          expect((await timeout(b.gate.last))?.rows[0]?.v).toBe(
            (await timeout(b.other))?.rows[0]?.v,
          );
          // Served on a new connection, the tenant opened again: the credential looked up again.
          expect((await b.slots()).status).toBe(200);
          const events = b.warned.map(([e]) => e);
          expect(events).toEqual(
            expect.arrayContaining(["control_database_lost", "control_database_reconnected"]),
          );
          expect(events).not.toContain("control_database_given_up");
        } finally {
          await b.close();
        }
      },
      T,
    );

    it(
      "an import's staging database whose drop read the directory before a break and a reconnect: not dropped, the record kept; dropped by the next opening",
      async () => {
        // The drop is let through to its check just before the DROP; for the first one, the
        // control connection is cut first, and connected again, before the check: the directory
        // reads as before on the new connection, and only the connection having been replaced
        // (the lock let go meanwhile, which a restore could have had alone) stops the drop.
        const asked: { readonly database: string; readonly recheck: boolean | undefined }[] = [];
        let before: (() => Promise<void>) | undefined;
        const b = await broken(30_000, async (d) => {
          checkDiscard(d);
          const now = before;
          before = undefined;
          await now?.();
          const recheck = await d.recheck?.();
          asked.push({ database: d.database, recheck });
          // As the PostgreSQL backend: nothing dropped when the check says no.
          if (recheck === false) {
            throw Object.assign(new Error("not vouched for just before the drop"), {
              code: "discard_deferred",
            });
          }
        });
        try {
          const cp = b.c.cp as ServerControlPlane;
          const tenant = (await cp.tenantOf(b.user))?.id;
          if (tenant === undefined) throw new Error("no tenant");
          const staging = stagingDatabaseOf(tenant, "IM_0123456789ABCDEF");
          await cp.setStaging(tenant, staging);
          before = async () => {
            b.gate.mode = "fail";
            await b.cut();
            await b.until(async () => (await b.health()).reason === "control_database_lost");
            b.gate.mode = "pass";
            await b.until(async () => (await send(b.s, { path: "/ready" })).status === 200);
          };
          // The tenant's first opening drops the record's database, after the server's own
          // reading of the directory.
          await b.slots();
          await b.until(async () => asked.length >= 1);
          expect(asked[0]).toEqual({ database: staging, recheck: false });
          // Opened again (the break severed it): decided again on the current connection,
          // dropped, and the record forgotten. (The record is kept in between, but the next
          // opening may come at once: read here only at the end.)
          expect((await b.slots()).status).toBe(200);
          await b.until(async () => (await cp.tenant(tenant))?.staging === undefined);
          expect(asked).toEqual([
            { database: staging, recheck: false },
            { database: staging, recheck: true },
          ]);
          expect(b.warned.map(([e]) => e)).toContain("tenant_staging_left");
        } finally {
          await b.close();
        }
      },
      T,
    );

    it(
      "a tenant being opened at the break is cut too: its use fails retryable, nothing written without the lock",
      async () => {
        const b = await broken();
        try {
          // The request's tenant is opened for the first time: held after the backend opened it,
          // at the opening's third read (past the log's tail, before the pool lends it).
          const held = b.holdOpen(3);
          const w = send(b.s, {
            method: "POST",
            path: "/v1/drafts",
            headers: { authorization: `Bearer ${b.token}`, "content-type": "application/json" },
            body: JSON.stringify({
              document: {
                slot: "ledger",
                base_version: null,
                timezone: "Asia/Shanghai",
                tables: [
                  {
                    name: "expenses",
                    kind: "base",
                    description: "one row per expense",
                    time: { type: "none" },
                    fields: [{ name: "note", type: "text", description: "what for" }],
                  },
                ],
              },
            }),
          });
          await held.at;
          b.gate.mode = "fail";
          await b.cut();
          await b.until(async () => (await b.health()).reason === "control_database_lost");
          // Another session has the lock alone meanwhile, as a restore would.
          const alone = await b.other.write((tx) =>
            tx.query<{ got: boolean }>("SELECT pg_try_advisory_lock($1) AS got", [
              SERVER_LOCK.toString(),
            ]),
          );
          expect(alone.rows[0]?.got).toBe(true);
          held.release();
          const r = await w;
          await b.other.write((tx) =>
            tx.query("SELECT pg_advisory_unlock($1)", [SERVER_LOCK.toString()]),
          );
          expect({ status: r.status, error: JSON.parse(r.body).error?.code }).toEqual({
            status: 503,
            error: "unavailable",
          });
          expect(b.severed).toHaveLength(1);
        } finally {
          await b.close();
        }
      },
      T,
    );

    it(
      "the lock taken alone by another meanwhile: gives up (lock_taken), the server stops",
      async () => {
        const b = await broken();
        try {
          b.gate.mode = "fail";
          await b.cut();
          await b.until(async () => (await b.health()).reason === "control_database_lost");
          const got = await b.other.write((tx) =>
            tx.query<{ got: boolean }>("SELECT pg_try_advisory_lock($1) AS got", [
              SERVER_LOCK.toString(),
            ]),
          );
          expect(got.rows[0]?.got).toBe(true);
          b.gate.mode = "pass";
          await b.s.failed;
          expect(b.warned).toContainEqual(["control_database_given_up", { why: "lock_taken" }]);
          expect((await b.health()).state).toBe("failed");
        } finally {
          await b.close();
        }
      },
      T,
    );

    it(
      "another process holding the lock shared meanwhile: it takes it shared too, and serves on",
      async () => {
        const b = await broken();
        try {
          b.gate.mode = "fail";
          await b.cut();
          await b.until(async () => (await b.health()).reason === "control_database_lost");
          await b.other.write((tx) =>
            tx.query("SELECT pg_advisory_lock_shared($1)", [SERVER_LOCK.toString()]),
          );
          b.gate.mode = "pass";
          await b.until(async () => (await send(b.s, { path: "/ready" })).status === 200);
          expect(b.warned.map(([e]) => e)).not.toContain("control_database_given_up");
        } finally {
          await b.close();
        }
      },
      T,
    );

    it(
      "the server generation raised meanwhile (the lock had alone and let go, as a restore does): gives up (generation)",
      async () => {
        const b = await broken();
        try {
          b.gate.mode = "fail";
          await b.cut();
          await b.until(async () => (await b.health()).reason === "control_database_lost");
          await b.other.write(async (tx) => {
            await tx.query("SELECT pg_advisory_lock($1)", [SERVER_LOCK.toString()]);
            await tx.query(
              "UPDATE control_meta SET value = ((value)::bigint + 1)::text WHERE key = 'server_generation'",
            );
            await tx.query("SELECT pg_advisory_unlock($1)", [SERVER_LOCK.toString()]);
          });
          b.gate.mode = "pass";
          await b.s.failed;
          expect(b.warned).toContainEqual(["control_database_given_up", { why: "generation" }]);
        } finally {
          await b.close();
        }
      },
      T,
    );

    it(
      "not reachable for the whole window: gives up (unreachable) and stops as before; the lock is free",
      async () => {
        const b = await broken(1_500);
        try {
          b.gate.mode = "fail";
          await b.cut();
          await b.s.failed;
          expect(b.warned).toContainEqual(["control_database_given_up", { why: "unreachable" }]);
          expect(await b.health()).toMatchObject({
            state: "failed",
            reason: "control_database_lost",
          });
          expect((await send(b.s, { path: "/ready" })).status).toBe(503);
          // On /v1/ the contract's error: the server is stopping (05-surfaces §13, §14).
          const v1 = await send(b.s, { path: "/v1/slots" });
          expect(v1.status).toBe(503);
          expect(JSON.parse(v1.body).error).toMatchObject({
            code: "unavailable",
            reason: "stopping",
            retry_after: 1,
          });
          const got = await b.other.write((tx) =>
            tx.query<{ got: boolean }>("SELECT pg_try_advisory_lock($1) AS got", [
              SERVER_LOCK.toString(),
            ]),
          );
          expect(got.rows[0]?.got).toBe(true);
        } finally {
          await b.close();
        }
      },
      T,
    );

    it(
      "a try that hangs, opening or reading the generation, is bounded by the window: gives up (unreachable)",
      async () => {
        // Opening never answers.
        const a = await broken(1_500);
        try {
          a.gate.mode = "hang";
          const at = performance.now();
          await a.cut();
          await a.s.failed;
          expect(performance.now() - at).toBeLessThan(10_000);
          expect(a.warned).toContainEqual(["control_database_given_up", { why: "unreachable" }]);
        } finally {
          await a.close();
        }
        // Opened, the generation's row held by another session's lock: its read waits.
        const b = await broken(1_500);
        const holder = await secondConnection(b.c.dir);
        let release!: () => void;
        const held = new Promise<void>((resolve) => {
          release = resolve;
        });
        let locked!: () => void;
        const isLocked = new Promise<void>((resolve) => {
          locked = resolve;
        });
        const holding = holder.write(async (tx) => {
          await tx.query("LOCK TABLE control_meta IN ACCESS EXCLUSIVE MODE");
          locked();
          await held;
        });
        try {
          await isLocked;
          const at = performance.now();
          await b.cut();
          await b.s.failed;
          expect(performance.now() - at).toBeLessThan(10_000);
          expect(b.warned).toContainEqual(["control_database_given_up", { why: "unreachable" }]);
          // The try given up does not keep its shared hold while its read still hangs: a restore
          // gets the lock alone within moments, the read's table still locked (its statement ends
          // on the server at the window's end, then its connection closes).
          let alone = false;
          for (let i = 0; i < 100 && !alone; i++) {
            const r = await b.other.write((tx) =>
              tx.query<{ got: boolean }>("SELECT pg_try_advisory_lock($1) AS got", [
                SERVER_LOCK.toString(),
              ]),
            );
            alone = r.rows[0]?.got === true;
            if (!alone) await new Promise((f) => setTimeout(f, 50));
          }
          expect(alone).toBe(true);
          await b.other.write((tx) =>
            tx.query("SELECT pg_advisory_unlock($1)", [SERVER_LOCK.toString()]),
          );
        } finally {
          release();
          await holding;
          await holder.close();
          await b.close();
        }
        // Opened, the lock and the generation read, then its keepalive settings never answered.
        const k = await broken(1_500);
        try {
          k.gate.mode = "hang_keepalive";
          const at = performance.now();
          await k.cut();
          await k.s.failed;
          expect(performance.now() - at).toBeLessThan(10_000);
          expect(k.warned).toContainEqual(["control_database_given_up", { why: "unreachable" }]);
        } finally {
          await k.close();
        }
      },
      T,
    );
  },
);

// A tenant's storage of a newer format than this version knows (02-architecture §7): another version
// upgraded it. The call is answered unavailable (outdated), its connection closed, to retry
// elsewhere, and logged; the process stays ready, for its other tenants. The store's refusal stood in
// for by a wrapped store.
describe("runServer: a storage newer than this version", () => {
  it(
    "the call is unavailable (outdated, retry_after 1), its connection closed, on /v1 and /mcp, and logged; /ready stays 200",
    async () => {
      const c = await controlDb();
      const t = tenants();
      let newer = false;
      // Store transactions let through before the refusals start (a request's authentication).
      let passFirst = 0;
      type Store = Awaited<ReturnType<TenantPoolOptions["backend"]["open"]>>;
      const refuse = <T>(go: () => Promise<T>): Promise<T> =>
        newer && passFirst-- <= 0
          ? Promise.reject(
              Object.assign(new Error("storage format 6 is newer than this version's"), {
                code: "format_too_new",
              }),
            )
          : go();
      const backend: TenantPoolOptions["backend"] = {
        open: async (ref, opts) => {
          const store: Store = await t.backend.open(ref, opts);
          return {
            write: (fn) => refuse(() => store.write(fn)),
            read: (fn) => refuse(() => store.read(fn)),
            purgeResidue: (t) => store.purgeResidue(t),
            snapshot: () => store.snapshot(),
            formatVersion: store.formatVersion,
            close: () => store.close(),
          };
        },
      };
      const cfg = config();
      await CursorKeys.createFile(cfg.handleKeyFile);
      const { user } = await addLocalUser(c.accounts as NonNullable<typeof c.accounts>, {
        control: c.cp as ServerControlPlane,
        backend,
        name: "robin",
        password: "correct horse battery",
        cell: CELL,
        cells: new Set([CELL]),
        now: NOW,
      });
      const token = await sessionFor(c.store, user);
      const warned: string[] = [];
      const s = await runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => c.db,
        backend,
        now: () => NOW,
        warn: (event) => warned.push(event),
      });
      const auth = { authorization: `Bearer ${token}` };
      const mcp = () =>
        send(s, {
          method: "POST",
          path: "/mcp",
          headers: {
            ...auth,
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            "mcp-protocol-version": "2025-11-25",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "slot_list", arguments: {} },
          }),
        });
      try {
        const served = await send(s, { path: "/v1/slots", headers: auth });
        expect(served.status).toBe(200);
        expect(served.headers["connection"]).not.toBe("close");
        expect((await send(s, { path: "/ready" })).status).toBe(200);
        newer = true;
        const refused = await send(s, { path: "/v1/slots", headers: auth });
        expect(refused.status).toBe(503);
        expect(JSON.parse(refused.body)).toMatchObject({
          error: { code: "unavailable", reason: "outdated", retry_after: 1 },
        });
        // Closed, so that a retry opens a new connection, which may reach a newer process
        // (05-surfaces §14).
        expect(refused.headers["connection"]).toBe("close");
        expect(warned).toContain("tenant_format_too_new");
        // On /mcp: refused at authentication, as /v1 is; or, authenticated, in the tool call, whose
        // result says so, and the request's answer closes the connection too.
        const atAuth = await mcp();
        expect(atAuth.status).toBe(503);
        expect(JSON.parse(atAuth.body)).toMatchObject({ error: { reason: "outdated" } });
        expect(atAuth.headers["connection"]).toBe("close");
        passFirst = 1;
        const called = await mcp();
        expect(called.status).toBe(200);
        expect(called.body).toContain('"isError":true');
        expect(called.body).toContain("older than the data's storage format");
        expect(called.headers["connection"]).toBe("close");
        const ready = await send(s, { path: "/ready" });
        expect(ready.status).toBe(200);
        expect(JSON.parse(ready.body)).not.toHaveProperty("reason");
      } finally {
        await s.close();
      }
    },
    T,
  );
});

// The call records (02-architecture §9 «Call record»): with SAVESLOT_CALL_RECORDS on, one line a call
// that passed authentication, on the server's output (here a sink of the test's); each /v1 call's ID
// in `Saveslot-Call`, on or off. Nothing of the request in any record: names, task, key and values
// carry a marker no record may hold.
describe("runServer: call records", () => {
  const MARK = "MARKER_q7";
  /** Every record any case here was given: the fields of all of them checked at the end. */
  const all: Record<string, unknown>[] = [];

  async function recordsServer(over: Partial<ServerConfig> = {}) {
    const c = await controlDb();
    const t = tenants();
    const cfg = config({ callRecords: true, ...over });
    await CursorKeys.createFile(cfg.handleKeyFile);
    const { user } = await addLocalUser(c.accounts as NonNullable<typeof c.accounts>, {
      control: c.cp as ServerControlPlane,
      backend: t.backend,
      name: "robin",
      password: "correct horse battery",
      cell: CELL,
      cells: new Set([CELL]),
      now: NOW,
    });
    const token = await sessionFor(c.store, user);
    const lines: string[] = [];
    const logged: Record<string, unknown>[] = [];
    const warned: string[] = [];
    const s = await runServer({
      config: cfg,
      version: "0.0.0-test",
      openControl: async () => c.db,
      backend: t.backend,
      now: () => NOW,
      log: (f) => logged.push({ ...f }),
      warn: (event) => warned.push(event),
      callRecordSink: async (line) => {
        lines.push(line);
      },
    });
    const auth = { authorization: `Bearer ${token}` };
    /** The records once there are `n`: written after the answer, within a moment. */
    const records = async (n: number) => {
      for (let i = 0; i < 200 && lines.length < n; i++) await new Promise((r) => setTimeout(r, 5));
      const out = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
      return out;
    };
    const json = (method: string, path: string, body: unknown, more: Record<string, string> = {}) =>
      send(s, {
        method,
        path,
        headers: { ...auth, "content-type": "application/json", ...more },
        body: JSON.stringify(body),
      });
    const mcp = (body: unknown, as: Record<string, string> = auth) =>
      send(s, {
        method: "POST",
        path: "/mcp",
        headers: {
          ...as,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2025-11-25",
        },
        body: JSON.stringify(body),
      });
    return { s, token, auth, lines, logged, warned, records, json, mcp };
  }
  const INSERT = (note: string) => ({
    sv: 1,
    ops: [
      {
        intent: "insert",
        table: "household.expenses",
        set: { date: "2026-11-02", amount: 45, note },
      },
    ],
  });
  const tool = (id: number, name: string, args: Record<string, unknown>) => ({
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name, arguments: args },
  });

  it(
    "/v1: each call's record, its ID in Saveslot-Call; a write appended and saved, sent again replayed with the same operation",
    async () => {
      const x = await recordsServer();
      try {
        const answers = [
          await x.json("POST", "/v1/drafts", { document: SAMPLE_SLOT }),
          await send(x.s, { path: "/v1/slots", headers: x.auth }),
          await x.json("POST", "/v1/writes", INSERT(`${MARK}_value`), {
            "idempotency-key": `${MARK}_key`,
          }),
          await x.json("POST", "/v1/writes", INSERT(`${MARK}_value`), {
            "idempotency-key": `${MARK}_key`,
          }),
        ];
        expect(answers.map((a) => a.status)).toEqual([200, 200, 200, 200]);
        const r = await x.records(4);
        all.push(...r);
        expect(r.map((a) => a["call"])).toEqual(answers.map((a) => a.headers["saveslot-call"]));
        expect(r[0]).toMatchObject({
          record: "call",
          v: 1,
          via: "session",
          surface: "http",
          operation: "schema_draft",
          route: "drafts",
          outcome: "ok",
          effect: "appended",
          restores: 0,
        });
        expect(r[1]).toMatchObject({ operation: "catalog", route: "slots", outcome: "ok" });
        expect(Object.keys(r[1] as object)).not.toContain("effect");
        expect(r[2]).toMatchObject({
          operation: "write",
          route: "writes",
          effect: "appended",
          status: "saved",
          restores: 0,
        });
        expect(r[3]).toMatchObject({
          effect: "replayed",
          seq: (r[2] as { seq: number }).seq,
          restores: 0,
        });
        // The request lines are told from the call records by `record` (02-architecture §9
        // «The service log»): each is "request".
        expect(x.logged.length).toBeGreaterThan(0);
        expect(x.logged.every((l) => l["record"] === "request")).toBe(true);
        expect(JSON.stringify(r)).not.toContain(MARK);
      } finally {
        await x.s.close();
      }
    },
    T,
  );

  it(
    "a contract error with its reason, one with a name of the caller's: nothing of it in the record",
    async () => {
      const x = await recordsServer();
      try {
        await x.json("POST", "/v1/drafts", { document: SAMPLE_SLOT });
        const bad = await x.json(
          "POST",
          "/v1/writes",
          {
            sv: 1,
            ops: [
              { intent: "insert", table: `household.${MARK}_table`, set: { [`${MARK}_field`]: 1 } },
            ],
          },
          { "x-task-id": `${MARK}_task` },
        );
        expect(bad.status).toBeGreaterThanOrEqual(400);
        const unread = await x.json("POST", "/v1/history", {
          mode: "changes",
          table: "household.expenses",
          since: "my_last_read",
        });
        expect(JSON.parse(unread.body)).toMatchObject({ error: { code: "read_first" } });
        const r = await x.records(3);
        all.push(...r);
        expect(r[1]).toMatchObject({
          operation: "write",
          outcome: JSON.parse(bad.body).error.code,
        });
        expect(r[2]).toMatchObject({
          operation: "history",
          outcome: "read_first",
          reason: "no_read",
        });
        expect(JSON.stringify(r)).not.toContain(MARK);
      } finally {
        await x.s.close();
      }
    },
    T,
  );

  it(
    "no record and no header: a credential not good, a path no route has",
    async () => {
      const x = await recordsServer();
      try {
        const none = await send(x.s, { path: "/v1/slots" });
        expect(none.status).toBe(401);
        expect(none.headers["saveslot-call"]).toBeUndefined();
        const nowhere = await send(x.s, { path: "/v1/nothing-here", headers: x.auth });
        expect(nowhere.status).toBe(404);
        expect(nowhere.headers["saveslot-call"]).toBeUndefined();
        await new Promise((r) => setTimeout(r, 50));
        expect(x.lines).toEqual([]);
      } finally {
        await x.s.close();
      }
    },
    T,
  );

  it(
    "MCP: a record a tool call, none for initialize, the tool list or a name no tool has; a failing call's record its error, the request 200",
    async () => {
      const x = await recordsServer();
      try {
        await x.mcp({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-11-25",
            capabilities: {},
            clientInfo: { name: "example-host", version: "1" },
          },
        });
        await x.mcp({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
        await x.mcp(tool(3, "slot_nonexistent", {}));
        const both = await x.mcp([
          tool(4, "slot_list", {}),
          tool(5, "record_read", { table: `${MARK}_table` }),
        ]);
        expect(both.status).toBe(200);
        expect(both.headers["saveslot-call"]).toBeUndefined();
        // The calls of one request run side by side: their records in either order.
        const r = (await x.records(2)).sort((p, q) =>
          String(p["route"]).localeCompare(String(q["route"])),
        );
        all.push(...r);
        expect(r).toHaveLength(2);
        expect(r.map((a) => [a["surface"], a["route"], a["operation"]])).toEqual([
          ["mcp", "record_read", "query"],
          ["mcp", "slot_list", "catalog"],
        ]);
        expect(r[0]?.["outcome"]).not.toBe("ok");
        expect(r[1]?.["outcome"]).toBe("ok");
        expect(new Set(r.map((a) => a["call"])).size).toBe(2);
        expect(JSON.stringify(r)).not.toContain(MARK);
      } finally {
        await x.s.close();
      }
    },
    T,
  );

  it(
    "a connection token's calls: via token; a tool it may not call is refused 403, a record for that call",
    async () => {
      const x = await recordsServer();
      try {
        const issued = await x.json("POST", "/v1/connections", {
          name: `${MARK}_name`,
          scopes: ["saveslot.read"],
        });
        expect(issued.status).toBe(200);
        const agent = { authorization: `Bearer ${JSON.parse(issued.body).token}` };
        const refused = await x.mcp(tool(1, "record_write", INSERT("x")), agent);
        expect(refused.status).toBe(403);
        const r = await x.records(2);
        all.push(...r);
        expect(r[0]).toMatchObject({
          operation: "connections.issue",
          via: "session",
          effect: "appended",
        });
        expect(r[1]).toMatchObject({
          via: "token",
          surface: "mcp",
          route: "record_write",
          operation: "write",
          outcome: "insufficient_scope",
        });
        expect(r[1]?.["actor"]).toMatch(/^ci_/);
        expect(JSON.stringify(r)).not.toContain(MARK);
      } finally {
        await x.s.close();
      }
    },
    T,
  );

  it(
    "rate limited, on both surfaces: a record each",
    async () => {
      const x = await recordsServer({ rateLimit: { perMinute: 1, burst: 1 } });
      try {
        expect((await send(x.s, { path: "/v1/slots", headers: x.auth })).status).toBe(200);
        const limited = await send(x.s, { path: "/v1/slots", headers: x.auth });
        expect(limited.status).toBe(429);
        expect(limited.headers["saveslot-call"]).toBeDefined();
        await x.mcp(tool(1, "slot_list", {}));
        const r = await x.records(3);
        all.push(...r);
        expect(r.slice(1).map((a) => [a["surface"], a["outcome"], a["reason"]])).toEqual([
          ["http", "rate_limited", "quota"],
          ["mcp", "rate_limited", "quota"],
        ]);
      } finally {
        await x.s.close();
      }
    },
    T,
  );

  it(
    "an export: its record once the stream has ended whole",
    async () => {
      const x = await recordsServer();
      try {
        const e = await send(x.s, { path: "/v1/export", headers: x.auth });
        expect(e.status).toBe(200);
        const r = await x.records(1);
        all.push(...r);
        expect(r[0]).toMatchObject({ operation: "export", outcome: "ok", complete: true });
        expect(r[0]?.["call"]).toBe(e.headers["saveslot-call"]);
      } finally {
        await x.s.close();
      }
    },
    T,
  );

  it(
    "off (the default): no record written; the header given all the same",
    async () => {
      const x = await recordsServer({ callRecords: undefined as never });
      try {
        const a = await send(x.s, { path: "/v1/slots", headers: x.auth });
        expect(a.headers["saveslot-call"]).toMatch(/^call_[0-9a-f]{32}$/);
        await new Promise((r) => setTimeout(r, 50));
        expect(x.lines).toEqual([]);
      } finally {
        await x.s.close();
      }
    },
    T,
  );

  it(
    "every operation that appends gives its record an effect; a first confirmation of an awaiting write: saved",
    async () => {
      const x = await recordsServer();
      try {
        const body = (r: { body: string }) => JSON.parse(r.body) as Record<string, unknown>;
        const steps: { status: number; headers: Record<string, unknown> }[] = [];
        const step = async (p: Promise<Reply>) => {
          const r = await p;
          steps.push(r);
          return r;
        };
        await step(x.json("POST", "/v1/drafts", { document: SAMPLE_SLOT }));
        const spare = body(
          await step(x.json("POST", "/v1/drafts", { document: { ...SAMPLE_SLOT, slot: "spare" } })),
        );
        // A state table: two stretches, then a third across them, left awaiting confirmation.
        const budget = (amount: number, from: string, more = {}) => ({
          intent: "update",
          table: "household.budgets",
          entity_key: { kind: "food" },
          set: { amount },
          valid_from: from,
          ...more,
        });
        await step(x.json("POST", "/v1/writes", { sv: 1, ops: [budget(5000, "2026-10-01")] }));
        await step(x.json("POST", "/v1/writes", { sv: 1, ops: [budget(4000, "2026-11-10")] }));
        await step(
          x.json("POST", "/v1/writes", {
            sv: 1,
            ops: [budget(4500, "2026-10-15", { valid_to: "open" })],
          }),
        );
        const items = body(await send(x.s, { path: "/v1/pending", headers: x.auth }))["items"] as {
          id: string;
          item_ver: string;
        }[];
        const item = items.at(-1) as { id: string; item_ver: string };
        // Read, then confirmed without its version: the answer carries a warning (the version it
        // fell back to), the receipt copied to add it, the case that lost the effect once.
        await send(x.s, { path: `/v1/pending/${item.id}`, headers: x.auth });
        const confirmed = await step(
          x.json("POST", `/v1/pending/${item.id}/resolution`, { decision: "confirm" }),
        );
        expect(confirmed.status).toBe(200);
        expect(JSON.stringify(body(confirmed)["warnings"])).toContain("item_ver_fallback");
        const issued = body(
          await step(x.json("POST", "/v1/connections", { name: "agent one" })),
        ) as { id: string };
        await step(x.json("PATCH", `/v1/connections/${issued.id}`, { name: "agent two" }));
        await step(
          send(x.s, { method: "DELETE", path: `/v1/connections/${issued.id}`, headers: x.auth }),
        );
        await step(
          send(x.s, { method: "DELETE", path: `/v1/slots/${spare["slot_id"]}`, headers: x.auth }),
        );
        // A change of the slot's policy, then the same set again: nothing appended, the effect
        // still told.
        await step(x.json("PUT", "/v1/slots/household/policy", { auto_apply: ["add_table"] }));
        await step(x.json("PUT", "/v1/slots/household/policy", { auto_apply: ["add_table"] }));
        // And on MCP: a write tool's record has its effect too.
        await x.mcp(tool(9, "record_write", INSERT("tea")));
        expect(steps.map((r) => r.status)).toEqual(steps.map(() => 200));
        const r = await x.records(steps.length + 2);
        all.push(...r);
        const appending = r.filter((a) =>
          [
            "write",
            "resolve",
            "schema_draft",
            "connections.issue",
            "connections.update",
            "connections.revoke",
            "slots.remove",
            "policy.set",
          ].includes(String(a["operation"])),
        );
        expect(appending.length).toBe(steps.length + 1);
        // A listed operation's success with no effect is a defect: none here, none told.
        expect(appending.filter((a) => a["effect"] === undefined)).toEqual([]);
        expect(x.warned).not.toContain("call_effect_missing");
        const resolution = r.find((a) => a["operation"] === "resolve");
        expect(resolution).toMatchObject({ effect: "appended", status: "saved" });
        expect(r.find((a) => a["surface"] === "mcp")).toMatchObject({
          operation: "write",
          effect: "appended",
          status: "saved",
        });
      } finally {
        await x.s.close();
      }
    },
    T,
  );

  it(
    "an MCP request made once more for a connection gone: one record, the answered try's (on either backend)",
    async () => {
      const c = await controlDb();
      const t = tenants();
      // The tenant's stores fail one transaction when armed, after the given ones pass, as a
      // connection ended a moment before does; failed, a store says so, and the pool opens again.
      const k = { passFirst: 0, armed: false, opened: 0 };
      type Store = Awaited<ReturnType<TenantPoolOptions["backend"]["open"]>>;
      const wrap = (store: Store): Store => {
        let failed = false;
        const run = async <T>(go: () => Promise<T>): Promise<T> => {
          if (failed)
            throw Object.assign(new Error("the connection is gone"), { code: "connection_lost" });
          if (k.armed) {
            if (k.passFirst > 0) k.passFirst--;
            else {
              k.armed = false;
              failed = true;
              throw Object.assign(new Error("the connection is gone"), { code: "connection_lost" });
            }
          }
          return go();
        };
        return {
          write: (fn) => run(() => store.write(fn)),
          read: (fn) => run(() => store.read(fn)),
          ...(store.recordReads !== undefined
            ? {
                recordReads: <T>(fn: Parameters<NonNullable<Store["recordReads"]>>[0]) =>
                  run(() =>
                    (store.recordReads as NonNullable<Store["recordReads"]>)(fn),
                  ) as Promise<T>,
              }
            : {}),
          purgeResidue: (t) => store.purgeResidue(t),
          snapshot: () => store.snapshot(),
          formatVersion: store.formatVersion,
          ...(store.enforcesStatementTimeout !== undefined
            ? { enforcesStatementTimeout: store.enforcesStatementTimeout }
            : {}),
          close: () => store.close(),
          get usable() {
            return !failed;
          },
        };
      };
      const backend: TenantPoolOptions["backend"] = {
        open: async (ref, opts) => {
          const store = await t.backend.open(ref, opts);
          k.opened++;
          return wrap(store);
        },
      };
      const cfg = config({ callRecords: true });
      await CursorKeys.createFile(cfg.handleKeyFile);
      const { user } = await addLocalUser(c.accounts as NonNullable<typeof c.accounts>, {
        control: c.cp as ServerControlPlane,
        backend,
        name: "robin",
        password: "correct horse battery",
        cell: CELL,
        cells: new Set([CELL]),
        now: NOW,
      });
      const token = await sessionFor(c.store, user);
      const lines: string[] = [];
      const s = await runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => c.db,
        backend,
        now: () => NOW,
        callRecordSink: async (line) => {
          lines.push(line);
        },
      });
      const auth = { authorization: `Bearer ${token}` };
      try {
        expect((await send(s, { path: "/v1/slots", headers: auth })).status).toBe(200);
        const opened = k.opened;
        const before = lines.length;
        // The authentication's read passes; the tool's operation meets the connection gone.
        k.passFirst = 1;
        k.armed = true;
        const r = await send(s, {
          method: "POST",
          path: "/mcp",
          headers: {
            ...auth,
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            "mcp-protocol-version": "2025-11-25",
          },
          body: JSON.stringify(tool(1, "slot_list", {})),
        });
        expect(r.status).toBe(200);
        expect(r.body).not.toContain('"isError":true');
        expect(k.opened).toBe(opened + 1);
        await new Promise((done) => setTimeout(done, 50));
        const made = lines.slice(before).map((l) => JSON.parse(l) as Record<string, unknown>);
        expect(made.map((m) => [m["route"], m["outcome"]])).toEqual([["slot_list", "ok"]]);
      } finally {
        await s.close();
      }
    },
    T,
  );

  it("every record's fields are the table's, and none is left out of it", () => {
    expect(all.length).toBeGreaterThan(0);
    const seen = new Set(all.flatMap((r) => Object.keys(r)));
    expect([...seen].filter((k) => !(CALL_RECORD_FIELDS as readonly string[]).includes(k))).toEqual(
      [],
    );
  });
});

// Telling the cell's server apart (06-cli §4.1 «Settings every process shares»): what a failure is answered as.
describe("runServer: the cell's server told apart", () => {
  class Asked extends PostgresBackend {
    readonly answer: () => Promise<never>;
    constructor(answer: () => Promise<never>) {
      super({ cells: {} });
      this.answer = answer;
    }
    override clusterIdentity(): Promise<never> {
      return this.answer();
    }
  }
  const failing = (code: string, sqlState?: string) =>
    new Asked(() =>
      Promise.reject(
        new PostgresStoreError(
          code as never,
          "refused",
          sqlState !== undefined ? { sqlState } : {},
        ),
      ),
    );

  it("not reached, or its connection broken: unreachable (to retry); any other refusal: refused, with its SQLSTATE", async () => {
    for (const code of ["connection_failed", "connection_lost"]) {
      await expect(cellIdentityOf(failing(code), config())).rejects.toBeInstanceOf(CellUnreachable);
    }
    const refused = await cellIdentityOf(failing("query_failed", "XX000"), config()).catch(
      (e: unknown) => e,
    );
    expect(refused).toBeInstanceOf(CellIdentityRefused);
    expect(refused).toMatchObject({ sqlState: "XX000" });
  });
});

// Two processes on one tenant, one removing a slot while the other reads it (02-architecture §7
// «A read that meets a table another connection dropped», «Dropping a table waits a bounded time»): the reading process's store holds its read
// transaction at a statement on the slot's physical table, before it runs or after. PostgreSQL only:
// PGlite has one connection to a database.
describe.skipIf(TEST_BACKEND !== "postgres")("runServer: a slot removed by another process", () => {
  /** Two servers on one control database; the first's reads held at the slot's table as `gate` says. */
  async function twoProcesses(document: object = LEDGER) {
    const c = await controlDb();
    const cfg = config();
    await CursorKeys.createFile(cfg.handleKeyFile);
    const t = tenants();
    const gate = {
      at: undefined as "before" | "after" | undefined,
      reached: () => {},
      release: () => {},
    };
    let dir: string | undefined;
    type Store = Awaited<ReturnType<TenantPoolOptions["backend"]["open"]>>;
    type Tx = Parameters<Parameters<Store["read"]>[0]>[0];
    const holding: TenantPoolOptions["backend"] = {
      open: async (ref, opts) => {
        const store = await t.backend.open(ref, opts);
        if (ref.kind === "postgres") dir = join(t.dir, ref.cell, ref.database);
        const held = (tx: Tx): Tx => ({
          ...tx,
          query: (async (sql: string, params?: readonly unknown[]) => {
            const onTable = gate.at !== undefined && /\bt_t\d+_v\d+\b/.test(sql);
            const at = onTable ? gate.at : undefined;
            if (at !== undefined) gate.at = undefined;
            if (at === "before") {
              gate.reached();
              await new Promise<void>((resolve) => {
                gate.release = resolve;
              });
            }
            const r = await tx.query(sql, params as never);
            if (at === "after") {
              gate.reached();
              await new Promise<void>((resolve) => {
                gate.release = resolve;
              });
            }
            return r;
          }) as Tx["query"],
        });
        return new Proxy(store, {
          get(target, k) {
            if (k === "read")
              return (fn: (tx: Tx) => Promise<unknown>) => target.read((tx) => fn(held(tx)));
            const v = Reflect.get(target, k);
            return typeof v === "function" ? v.bind(target) : v;
          },
        });
      },
    };
    const { user } = await addLocalUser(c.accounts as NonNullable<typeof c.accounts>, {
      control: c.cp as ServerControlPlane,
      backend: t.backend,
      name: "sasha",
      password: "correct horse battery",
      cell: CELL,
      cells: new Set([CELL]),
      now: NOW,
    });
    const session = await sessionFor(c.store, user);
    const warned: [string, Readonly<Record<string, string>>][] = [];
    const start = (backend: TenantPoolOptions["backend"]) =>
      runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: () => secondConnection(c.dir),
        backend,
        now: () => NOW,
        warn: (event, fields) => warned.push([event, fields]),
      });
    const reader = await start(holding);
    const remover = await start(t.backend);
    const on = (s: RunningServer) => httpDriver(() => s.address);
    const made = await on(remover)(session, "schema_draft", { document: document as never });
    if (!("result" in made)) throw new Error(`no slot made: ${JSON.stringify(made)}`);
    const slotId = made.result["slot_id"] as string;
    /** The reader's next read held at the slot's table, `at` it; resolves once it is held there. */
    const hold = (at: "before" | "after") =>
      new Promise<void>((resolve) => {
        gate.reached = resolve;
        gate.at = at;
      });
    const close = async () => {
      gate.release();
      await reader.close();
      await remover.close();
    };
    /** The directory that stands for the tenant's database. */
    const tenantDir = () => {
      if (dir === undefined) throw new Error("the reader has not opened the tenant");
      return dir;
    };
    // The reader's store open before a test's locks are taken.
    await on(reader)(session, "catalog", {});
    return {
      reader: on(reader),
      remover: on(remover),
      session,
      slotId,
      hold,
      gate,
      close,
      warned,
      tenantDir,
    };
  }

  it(
    "a read whose snapshot still had the slot meets its table gone: done again, answered as the slot removed (unknown_table)",
    async () => {
      const p = await twoProcesses();
      try {
        const held = p.hold("before");
        const reading = p.reader(p.session, "query", { table: "ledger.expenses" });
        await held;
        expect(await p.remover(p.session, "slots.remove", { slot_id: p.slotId })).toMatchObject({
          result: expect.anything(),
        });
        p.gate.release();
        // Answered as the slot removed: its table is a name that is not there (04-contract
        // `unknown_table`), not an internal error.
        const r = await reading;
        expect(r).toMatchObject({ error: { code: "unknown_table" } });
      } finally {
        await p.close();
      }
    },
    T,
  );

  it(
    "a removal waits at most 5 s for a read using the table: busy, nothing changed; once the read ends, removed",
    async () => {
      const p = await twoProcesses();
      try {
        const held = p.hold("after");
        const reading = p.reader(p.session, "query", { table: "ledger.expenses" });
        await held;
        const at = performance.now();
        const r = await p.remover(p.session, "slots.remove", { slot_id: p.slotId });
        const waited = performance.now() - at;
        expect(r).toMatchObject({
          error: { code: "unavailable", reason: "busy", retry_after: 1 },
        });
        expect(waited).toBeGreaterThan(4_000);
        expect(waited).toBeLessThan(15_000);
        p.gate.release();
        expect(await reading).toMatchObject({ result: expect.anything() });
        // Nothing changed: the slot is there, and goes on a second try.
        expect(JSON.stringify(await p.remover(p.session, "catalog", {}))).toContain(p.slotId);
        expect(await p.remover(p.session, "slots.remove", { slot_id: p.slotId })).toMatchObject({
          result: expect.anything(),
        });
      } finally {
        await p.close();
      }
    },
    T,
  );

  // A removal and a transaction that uses the slot's tables in the other order wait for each other;
  // PostgreSQL ends the one that finds it (40P01), the one that began to wait first: it looks
  // `deadlock_timeout` (1 s) after that, and the other session is told not to look for a minute.
  // The other session stands for a third process.
  const TWO_TABLES = {
    ...LEDGER,
    tables: [...LEDGER.tables, { ...LEDGER.tables[0], name: "refunds" }],
  };
  /** Resolves once a session of the tenant's database waits for a lock on a table. */
  const waiting = async (other: Awaited<ReturnType<typeof secondConnection>>) => {
    for (let i = 0; i < 400; i++) {
      const { rows } = await other.read((tx) =>
        tx.query(
          `SELECT 1 FROM pg_locks WHERE NOT granted AND locktype = 'relation'
             AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`,
        ),
      );
      if (rows.length > 0) return;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error("no session waits for a table's lock");
  };

  it(
    "a removal and a read waiting for each other, the removal ended (40P01): busy, nothing changed; sent again, removed",
    async () => {
      const p = await twoProcesses(TWO_TABLES);
      const other = await secondConnection(p.tenantDir());
      const looker = await secondConnection(p.tenantDir());
      try {
        const removal = await other.write(async (tx) => {
          await tx.exec("SET LOCAL deadlock_timeout = '60s'");
          await tx.query("SELECT 1 FROM t_t2_v1");
          const removing = p.remover(p.session, "slots.remove", { slot_id: p.slotId });
          await waiting(looker);
          await tx.query("SELECT 1 FROM t_t1_v1");
          return removing;
        });
        expect(removal).toMatchObject({
          error: { code: "unavailable", reason: "busy", retry_after: 1 },
        });
        expect(p.warned.map(([event]) => event)).toContain("deadlock");
        expect(JSON.stringify(await p.remover(p.session, "catalog", {}))).toContain(p.slotId);
        expect(await p.remover(p.session, "slots.remove", { slot_id: p.slotId })).toMatchObject({
          result: expect.anything(),
        });
      } finally {
        await other.close();
        await looker.close();
        await p.close();
      }
    },
    T,
  );

  it(
    "a read and a removal waiting for each other, the read ended (40P01): done again on a new snapshot, answered",
    async () => {
      const p = await twoProcesses(TWO_TABLES);
      const other = await secondConnection(p.tenantDir());
      const looker = await secondConnection(p.tenantDir());
      const sql = "SELECT count(*) AS n FROM ledger.refunds AS r CROSS JOIN ledger.expenses AS e";
      try {
        // As a removal does, its tables dropped one after another; then rolled back, so that the read
        // done again, which waits for it to end, finds its tables.
        const undone = new Error("rolled back");
        let reading: Promise<unknown> | undefined;
        await other
          .write(async (tx) => {
            await tx.exec("SET LOCAL deadlock_timeout = '60s'");
            await tx.exec("DROP TABLE t_t1_v1");
            reading = p.reader(p.session, "sql", { sql });
            await waiting(looker);
            await tx.exec("DROP TABLE t_t2_v1");
            throw undone;
          })
          .catch((e: unknown) => {
            if (e !== undone) throw e;
          });
        expect(await reading).toMatchObject({ result: expect.anything() });
        expect(p.warned.filter(([event]) => event === "deadlock")).toEqual([
          ["deadlock", { tenant: expect.any(String) }],
        ]);
      } finally {
        await other.close();
        await looker.close();
        await p.close();
      }
    },
    T,
  );
});

// The server's scan for deletions that fell due (02-architecture «Background tasks», «Physical erasure on time»;
// 03-deletion «Cancelling a deletion and the grace period»): `testing.dueScanMs` is its interval, "now" is the server's clock.
describe("runServer: the scan for deletions that fell due", () => {
  /** One user with one confirmed deletion (at NOW); `at` is the server's clock. */
  async function serverWithDeletion(
    testing: NonNullable<RunServerOptions["testing"]>,
    failScan = false,
  ) {
    const c = await controlDb();
    const t = tenants();
    const cfg = config();
    await CursorKeys.createFile(cfg.handleKeyFile);
    const { user, tenant } = await addLocalUser(c.accounts as NonNullable<typeof c.accounts>, {
      control: c.cp as ServerControlPlane,
      backend: t.backend,
      name: "robin",
      password: "correct horse battery",
      cell: CELL,
      cells: new Set([CELL]),
      now: NOW,
    });
    const session = await sessionFor(c.store, user);
    const clock = { at: NOW };
    const warned: [string, Readonly<Record<string, string>>][] = [];
    type Tx = Parameters<Parameters<typeof c.db.read>[0]>[0];
    // The scan's query fails while `failScan` holds; every other read of the control database
    // goes through.
    const db: ControlDatabase = {
      ...c.db,
      read: ((fn: (tx: Tx) => Promise<unknown>) =>
        c.db.read((tx: Tx) =>
          fn({
            ...tx,
            query: ((sql: string, params?: readonly unknown[]) =>
              failScan && /SELECT DISTINCT \S*tenant FROM anchor_deletions/.test(sql)
                ? Promise.reject(new Error("PROBE the scan's read failed"))
                : tx.query(sql, params as never)) as Tx["query"],
          }),
        )) as ControlDatabase["read"],
    };
    const again = () =>
      runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => db,
        backend: t.backend,
        now: () => clock.at,
        warn: (event, fields) => warned.push([event, fields]),
        testing,
      });
    const s = await again();
    const call = httpDriver(() => s.address);
    const result = async (op: string, params: unknown) => {
      const r = (await call(session, op as never, params as never)) as {
        result?: Record<string, unknown>;
      };
      if (r.result === undefined) throw new Error(`${op}: ${JSON.stringify(r)}`);
      return r.result;
    };
    await result("schema_draft", { document: LEDGER });
    await result("write", {
      sv: 1,
      evidence: [{ kind: "user_message", text: "a taxi ride the user wants forgotten" }],
      ops: [{ intent: "insert", table: "ledger.expenses", set: { date: "2026-11-16" } }],
    });
    const source = ((await result("sources", { slot: "ledger" }))["sources"] as { id: string }[])[0]
      ?.id as string;
    const preview = await result("deletion_preview", { kind: "privacy", sources: [source] });
    await result("delete", { confirm: preview["confirm"] });
    /** The registry's states of the deletions of the tenant, in the control database. */
    const states = async () =>
      (
        await c.store.read((tx) =>
          tx.query<{ state: string }>(
            "SELECT entry::jsonb ->> 'state' AS state FROM anchor_deletions WHERE tenant = $1",
            [tenant],
          ),
        )
      ).rows.map((r) => r.state);
    /**
     * How far the residue clean-up got in the tenant's storage open last (02-architecture §7
     * «Physical erasure on time»): the last tombstone it was done after; 0 when none was, or it is closed.
     */
    const residueProgress = async () => {
      const store = t.opened.at(-1);
      if (store === undefined) return 0;
      try {
        const r = await store.read((tx) =>
          tx.query<{ seq: string | number }>(
            "SELECT tombstone_seq AS seq FROM residue_progress WHERE id = 1",
          ),
        );
        return r.rows[0] === undefined ? 0 : Number(r.rows[0].seq);
      } catch {
        return 0;
      }
    };
    /** The register's entry of the deletion, with `patch` written over it by hand when given. */
    const entry = async (patch?: Record<string, unknown>) => {
      if (patch !== undefined)
        await c.db.write((tx: Tx) =>
          tx.query(
            "UPDATE anchor_deletions SET entry = (entry::jsonb || $2::jsonb)::text WHERE tenant = $1",
            [tenant, JSON.stringify(patch)],
          ),
        );
      const r = await c.store.read((tx) =>
        tx.query<{ entry: string }>("SELECT entry FROM anchor_deletions WHERE tenant = $1", [
          tenant,
        ]),
      );
      return JSON.parse(r.rows[0]?.entry ?? "{}") as Record<string, unknown>;
    };
    return { s, clock, warned, states, residueProgress, entry, session, again };
  }
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const DUE = "2026-11-22T08:00:00.000Z";

  it(
    "a deletion due in a tenant is carried out by the scan, none before its time",
    async () => {
      const { s, clock, warned, states } = await serverWithDeletion({ dueScanMs: 50 });
      try {
        expect(await states()).toEqual(["pending"]);
        clock.at = "2026-11-22T07:59:59.000Z";
        await wait(400);
        expect(await states()).toEqual(["pending"]);
        clock.at = DUE;
        for (let i = 0; i < 200 && (await states())[0] !== "executed"; i++) await wait(50);
        expect(await states()).toEqual(["executed"]);
        expect(warned.map(([e]) => e).filter((e) => e.startsWith("deletion_"))).toEqual([]);
      } finally {
        await s.close();
      }
    },
    T,
  );

  // 03-deletion «A held deletion»: the key as a later release writes it, by hand into the register.
  it(
    "a held deletion past its due time: the tenant takes reads and writes and it is left alone, before a restart and after; carried out at heldUntil",
    async () => {
      const held = "2026-11-28T08:00:00.000Z";
      const { s, clock, warned, entry, session, again } = await serverWithDeletion({
        dueScanMs: 50,
      });
      const serves = async (server: RunningServer, date: string) => {
        const call = httpDriver(() => server.address);
        const w = (await call(
          session,
          "write" as never,
          {
            sv: 1,
            evidence: [{ kind: "user_message", text: `a bus ride on ${date}` }],
            ops: [{ intent: "insert", table: "ledger.expenses", set: { date } }],
          } as never,
        )) as { result?: unknown };
        expect(w.result).toBeDefined();
        const read = (await call(session, "sources" as never, { slot: "ledger" } as never)) as {
          result?: unknown;
        };
        expect(read.result).toBeDefined();
      };
      try {
        await entry({ heldUntil: held });
        clock.at = DUE;
        await wait(400);
        await serves(s, "2026-11-17");
        expect(await entry()).toMatchObject({ state: "pending", heldUntil: held });
      } finally {
        await s.close();
      }
      const second = await again();
      try {
        await serves(second, "2026-11-18");
        clock.at = "2026-11-28T07:59:59.000Z";
        await wait(400);
        expect(await entry()).toMatchObject({ state: "pending", heldUntil: held });
        clock.at = held;
        for (let i = 0; i < 200 && (await entry())["state"] !== "executed"; i++) await wait(50);
        const after = await entry();
        expect(after["state"]).toBe("executed");
        expect(after).not.toHaveProperty("heldUntil");
        expect(warned.map(([e]) => e).filter((e) => e.startsWith("deletion_"))).toEqual([]);
      } finally {
        await second.close();
      }
    },
    T,
  );

  it("the residue clean-up runs after the scan carried a deletion out, up to its tombstone", async () => {
    const { s, clock, warned, states, residueProgress } = await serverWithDeletion({
      dueScanMs: 50,
    });
    try {
      expect(await residueProgress()).toBe(0);
      clock.at = DUE;
      for (let i = 0; i < 200 && (await states())[0] !== "executed"; i++) await wait(50);
      expect(await states()).toEqual(["executed"]);
      // Waited for the clean-up's outcome, not for a fixed time: on PostgreSQL it waits until no
      // transaction on the whole instance older than its reference is left (02-architecture §7
      // «How residue is cleaned up»), and the other test files run on the same instance meanwhile;
      // each of its two waits runs out after a minute, logged as not done with what held it.
      const residueLogged = () => warned.filter(([e]) => e.startsWith("residue_cleanup_"));
      for (
        const until = Date.now() + 150_000;
        Date.now() < until && residueLogged().length === 0 && (await residueProgress()) === 0;
      )
        await wait(50);
      expect(residueLogged()).toEqual([]);
      expect(await residueProgress()).toBeGreaterThan(0);
    } finally {
      await s.close();
    }
  }, 180_000);

  it(
    "a scan whose read of the registry fails is told as deletion_scan_failed (the error's name only), the server goes on, and nothing is carried out",
    async () => {
      const { s, clock, warned, states } = await serverWithDeletion({ dueScanMs: 50 }, true);
      try {
        clock.at = DUE;
        for (let i = 0; i < 200 && !warned.some(([e]) => e === "deletion_scan_failed"); i++)
          await wait(50);
        expect(warned.filter(([e]) => e === "deletion_scan_failed")[0]).toEqual([
          "deletion_scan_failed",
          { error: "Error" },
        ]);
        expect(await states()).toEqual(["pending"]);
        expect((await send(s, { path: "/health" })).status).toBe(200);
      } finally {
        await s.close();
      }
    },
    T,
  );
});

// The hourly clean-up of expired Artifact idempotency records in the tenants open (02-architecture
// §8 «Application-layer storage»), its interval shortened: `testing.requestsCleanupMs`, the
// server's clock deciding what has expired.
describe("runServer: the clean-up of expired Artifact idempotency records", () => {
  it(
    "deletes a record once the server's clock passes its expiry, in a tenant open",
    async () => {
      const c = await controlDb();
      const t = tenants();
      const cfg = config();
      await CursorKeys.createFile(cfg.handleKeyFile);
      const { user } = await addLocalUser(c.accounts as NonNullable<typeof c.accounts>, {
        control: c.cp as ServerControlPlane,
        backend: t.backend,
        name: "robin",
        password: "correct horse battery",
        cell: CELL,
        cells: new Set([CELL]),
        now: NOW,
      });
      const session = await sessionFor(c.store, user);
      const clock = { at: NOW };
      const s = await runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => c.db,
        backend: t.backend,
        now: () => clock.at,
        warn: () => {},
        testing: { requestsCleanupMs: 50 },
      });
      try {
        // A request opens the tenant; its storage is the one opened last.
        const r = await httpDriver(() => s.address)(session, "schema_draft", { document: LEDGER });
        if (!("result" in r)) throw new Error(JSON.stringify(r.error));
        const store = t.opened.at(-1);
        if (store === undefined) throw new Error("no tenant opened");
        const EXPIRES = "2026-11-22T08:00:00.000Z";
        await store.write((tx) =>
          withAppStorage(tx, DEFAULT_APP_ROLE, (a) =>
            a.query(
              `INSERT INTO ${APP_SCHEMA}.artifact_requests VALUES ($1, 'r:k', 'h', $2, $3, 1, '1.0', NULL)`,
              [user, EXPIRES, `ar_${"A".repeat(16)}`],
            ),
          ),
        );
        const left = async () =>
          (
            await store.read((tx) =>
              withAppStorage(tx, DEFAULT_APP_ROLE, (a) =>
                a.query(`SELECT 1 FROM ${APP_SCHEMA}.artifact_requests`),
              ),
            )
          ).rows.length;
        // Not yet expired: several runs leave it.
        await new Promise((r) => setTimeout(r, 300));
        expect(await left()).toBe(1);
        clock.at = EXPIRES;
        for (let i = 0; i < 100 && (await left()) > 0; i++)
          await new Promise((r) => setTimeout(r, 50));
        expect(await left()).toBe(0);
      } finally {
        await s.close();
      }
    },
    T,
  );
});

// A tenant's requests in flight in a process, bounded (02-architecture §5 «Rate limiting and
// quotas»): past the bound a request is answered at once, 429 `rate_limited` (`busy`) with
// `Retry-After`, rather than waiting behind the others; another tenant's are not counted. The
// refusals are logged as `tenant_busy`, at most once a tenant a minute.
describe("runServer: a tenant's requests in flight", () => {
  it(
    "past SAVESLOT_TENANT_REQUESTS_MAX: 429 busy at once, Retry-After 1, logged once; another tenant answered; the ones let in answered once the tenant opens",
    async () => {
      const c = await controlDb();
      const t = tenants();
      // The first tenant opened waits until released: its requests stay in flight meanwhile.
      let release = () => {};
      const held = new Promise<void>((r) => {
        release = r;
      });
      // From when the server runs (the users are added with their tenants first), the first read of
      // a tenant's storage is held until released, as a long read holds the tenant's queue.
      let gating = false;
      let opens = 0;
      const backend: TenantPoolOptions["backend"] = {
        open: async (ref, opts) => {
          const store = await t.backend.open(ref, opts);
          let first = true;
          // A proxy whose methods run on the store itself: the PostgreSQL store's private fields
          // are not read through another object.
          return new Proxy(store, {
            get(target, k) {
              if (k === "read")
                return async (fn: Parameters<typeof store.read>[0]) => {
                  if (gating && first && opens++ === 0) {
                    first = false;
                    await held;
                  }
                  return target.read(fn);
                };
              const v = Reflect.get(target, k, target);
              return typeof v === "function" ? v.bind(target) : v;
            },
          });
        },
      };
      const cfg = config({ tenantRequestsMax: 2 });
      await CursorKeys.createFile(cfg.handleKeyFile);
      const add = (name: string) =>
        addLocalUser(c.accounts as NonNullable<typeof c.accounts>, {
          control: c.cp as ServerControlPlane,
          backend,
          name,
          password: "correct horse battery",
          cell: CELL,
          cells: new Set([CELL]),
          now: NOW,
        });
      const a = await add("ana");
      const b = await add("ben");
      gating = true;
      const authA = { authorization: `Bearer ${await sessionFor(c.store, a.user)}` };
      const authB = { authorization: `Bearer ${await sessionFor(c.store, b.user)}` };
      const warned: [string, Readonly<Record<string, string>>][] = [];
      const s = await runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => c.db,
        backend,
        now: () => NOW,
        warn: (event, fields) => warned.push([event, fields]),
      });
      try {
        const first = [
          send(s, { path: "/v1/slots", headers: authA }),
          send(s, { path: "/v1/slots", headers: authA }),
        ];
        // The two let in are waiting on the tenant's opening: the next ones are past the bound.
        while (opens === 0) await new Promise((r) => setTimeout(r, 5));
        // Answered at once, not held with the others: within 10 s, while the tenant stays held.
        const past = await Promise.race([
          Promise.all([1, 2, 3].map(() => send(s, { path: "/v1/slots", headers: authA }))),
          new Promise<never>((_, reject) =>
            setTimeout(
              () => reject(new Error("requests past the bound were held, not answered")),
              10_000,
            ),
          ),
        ]);
        for (const r of past) {
          expect(r.status).toBe(429);
          expect(r.headers["retry-after"]).toBe("1");
          expect(JSON.parse(r.body)).toMatchObject({
            error: { code: "rate_limited", reason: "busy", retry_after: 1 },
          });
        }
        expect(warned.filter(([e]) => e === "tenant_busy")).toEqual([
          ["tenant_busy", { tenant: expect.any(String), limit: "2" }],
        ]);
        // Another tenant's request is not counted with them.
        expect((await send(s, { path: "/v1/slots", headers: authB })).status).toBe(200);
        release();
        for (const r of await Promise.all(first)) expect(r.status).toBe(200);
        // Answered, they leave the count: the tenant takes requests again.
        expect((await send(s, { path: "/v1/slots", headers: authA })).status).toBe(200);
      } finally {
        release();
        await s.close();
      }
    },
    T,
  );
});

// A draft naming a provider of linked tables the deployment does not configure, while it configures
// one (02-architecture «The provider of linked tables»; the linked-tables decision §11): over the
// HTTP surface and over MCP, the detail arrives as the kernel gives it, and the provider is never
// asked to resolve it.
describe("runServer: a linked table naming a provider the deployment does not configure", () => {
  it(
    "/v1/drafts: 422, link_provider_unknown at the provider with the names configured; /mcp slot_create: the same detail and the names in its text",
    async () => {
      const asked: string[] = [];
      const provider = createServer((req, res) => {
        asked.push(`${req.method} ${req.url}`);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            interface_versions: [1],
            calls: ["resolve", "read", "catalog", "channels", "channel_tables"],
          }),
        );
      });
      await new Promise<void>((r) => provider.listen(0, "127.0.0.1", r));
      const port = (provider.address() as AddressInfo).port;
      const keyFile = join(root, `linked-key${n++}`);
      writeFileSync(keyFile, "k-test\n", { mode: 0o600 });
      const c = await controlDb();
      const t = tenants();
      const cfg = config({ linkedProvider: { url: `http://127.0.0.1:${port}`, keyFile } });
      await CursorKeys.createFile(cfg.handleKeyFile);
      const { user } = await addLocalUser(c.accounts as NonNullable<typeof c.accounts>, {
        control: c.cp as ServerControlPlane,
        backend: t.backend,
        name: "sam",
        password: "correct horse battery",
        cell: CELL,
        cells: new Set([CELL]),
        now: NOW,
      });
      const auth = { authorization: `Bearer ${await sessionFor(c.store, user)}` };
      const s = await runServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => c.db,
        backend: t.backend,
        now: () => NOW,
      });
      const document = {
        slot: "nights",
        base_version: null,
        timezone: "UTC",
        tables: [
          {
            name: "sleep",
            kind: "linked",
            description: "nights, from the watch",
            link: { provider: "withings", target: "sleep-v1" },
          },
        ],
      };
      try {
        const http = await send(s, {
          method: "POST",
          path: "/v1/drafts",
          headers: { ...auth, "content-type": "application/json" },
          body: JSON.stringify({ document }),
        });
        expect(http.status).toBe(422);
        expect(JSON.parse(http.body)).toMatchObject({
          error: {
            code: "validation_failed",
            reason: "schema",
            details: [
              {
                path: "tables/0/link/provider",
                code: "link_provider_unknown",
                providers: ["channels"],
              },
            ],
          },
        });
        const mcp = await send(s, {
          method: "POST",
          path: "/mcp",
          headers: {
            ...auth,
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            "mcp-protocol-version": "2025-11-25",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "slot_create", arguments: { document } },
          }),
        });
        expect(mcp.status).toBe(200);
        // An event stream of one message: its data line is the JSON-RPC answer.
        const data = mcp.body.split("\n").find((l) => l.startsWith("data: ")) ?? mcp.body;
        const result = JSON.parse(data.replace(/^data: /, "")).result;
        expect(result.isError).toBe(true);
        const text = result.content.map((x: { text: string }) => x.text).join("\n");
        expect(text).toContain("Refused: validation_failed");
        expect(text).toContain("tables/0/link/provider: link_provider_unknown");
        expect(text).toContain("this SaveSlot's: channels.");
        // The link with the name not configured is never sent to the provider.
        expect(asked.filter((x) => !x.endsWith("/capabilities"))).toEqual([]);
        expect((await send(s, { path: "/v1/slots", headers: auth })).body).not.toContain("nights");
      } finally {
        await s.close();
        await new Promise<void>((r) => provider.close(() => r()));
      }
    },
    T,
  );
});
