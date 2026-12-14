// The web viewer's routes in server mode, end to end through `runServer` (13-web-viewer/02-sessions
// §2, §3, §5): the login entry on the service origin, the redemption, the session's cookie and
// CSRF token, `/web/…` run as its `/v1` route with only the web session's operations, and the
// sign-out. The operations let through are the real set's and `catalog` (`testing.webOperations`),
// so that a read with no Artifact is let through too. Fictional names.

import { createHash, randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import {
  addLocalUser,
  CursorKeys,
  initControlPlane,
  initLocalAccounts,
  initOAuthTables,
  initWebTables,
  type ServerControlPlane,
  type UserId,
  WEB_OPERATIONS,
  writeUserSession,
} from "@fluxvita/saveslot-service";
import { useScryptForTests } from "@fluxvita/saveslot-service/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import { type RunningServer, runServer as startServer } from "./run-server.ts";
import type { ServerConfig } from "./server-config.ts";
import { testRoot } from "./test-root.fixture.ts";

type Store = Awaited<ReturnType<ReturnType<typeof testBackend>["open"]>>;

const T = 120_000;
const NOW = "2026-12-14T09:00:00.000Z";
const PUBLIC = "http://127.0.0.1:8080";
const VIEWER = "https://view.saveslot.example";
const CELL = "main";
const tmp = testRoot("saveslot-server-web-", T);
const root = tmp.root;
let n = 0;

beforeAll(() => useScryptForTests({ N: 2 ** 10, r: 8, p: 1 }));
afterAll(() => useScryptForTests(undefined));

function tenants() {
  const dir = join(root, `tenants${n++}`);
  return {
    backend: {
      open: async (ref: { kind: string; cell?: string; database?: string }, opts: unknown) => {
        if (ref.kind !== "postgres") throw new Error("a server tenant's storage is a database");
        return tmp.track(
          `the tenant database ${ref.database}`,
          await testBackend().open(
            { kind: "pglite", dir: join(dir, ref.cell as string, ref.database as string) },
            opts as never,
          ),
        );
      },
    },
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
    shutdown: { drainSeconds: 0, timeoutSeconds: 30 },
    tenants: { maxOpen: 50, idleSeconds: 300 },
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
  o: { method?: string; path: string; headers?: Record<string, string>; body?: string },
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: s.address.host,
        port: s.address.port,
        method: o.method ?? "GET",
        path: o.path,
        headers: o.headers ?? {},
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

const json = (r: Reply) => JSON.parse(r.body);
const pkce = () => {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
};
const cookieOf = (r: Reply): string => {
  const set = r.headers["set-cookie"];
  const line = (Array.isArray(set) ? set : [set ?? ""]).find((c) =>
    c.startsWith("__Host-saveslot-web="),
  );
  return (line ?? "").split(";")[0] as string;
};

describe("the web viewer's routes, server mode", () => {
  let s: RunningServer;
  let store: Store;
  let user: UserId;
  let session = "";
  const records: Record<string, unknown>[] = [];
  /** A login of the account in the local accounts' table, by its cookie. */
  const login = async (): Promise<{ id: string; cookie: string }> => {
    const id = `wl_${randomBytes(8).toString("hex")}`;
    const cookie = randomBytes(24).toString("base64url");
    await store.write((tx) =>
      tx.query(
        "INSERT INTO web_logins (id, cookie_hash, user_id, expires_at) VALUES ($1, $2, $3, $4)",
        [id, createHash("sha256").update(cookie).digest("hex"), user, "2026-12-14T10:00:00.000Z"],
      ),
    );
    return { id, cookie: `saveslot_login=${cookie}` };
  };
  /** A one-time code for a login, through the login entry, and its verifier. */
  const codeFor = async (l: { cookie: string }) => {
    const p = pkce();
    const r = await send(s, {
      path: `/oauth/web?code_challenge=${p.challenge}`,
      headers: { cookie: l.cookie },
    });
    expect(r.status).toBe(302);
    const location = r.headers["location"] as string;
    expect(location.startsWith(`${VIEWER}/#code=`)).toBe(true);
    return { code: decodeURIComponent(location.slice(`${VIEWER}/#code=`.length)), ...p };
  };
  const redeem = (c: { code: string; verifier: string }, headers: Record<string, string> = {}) =>
    send(s, {
      method: "POST",
      path: "/web/session",
      headers: { origin: VIEWER, "content-type": "application/json", ...headers },
      body: JSON.stringify({ code: c.code, code_verifier: c.verifier }),
    });
  /** A web session: its cookie and its CSRF token. */
  const signedIn = async () => {
    const l = await login();
    const r = await redeem(await codeFor(l));
    expect(r.status).toBe(200);
    return { login: l, cookie: cookieOf(r), csrf: json(r).session.csrf as string };
  };

  beforeAll(async () => {
    store = tmp.track(
      "the control database",
      await testBackend().open({ kind: "pglite", dir: join(root, "control") }, { create: true }),
    );
    const cp = await initControlPlane(store);
    await initOAuthTables(store);
    const accounts = await initLocalAccounts(store);
    await initWebTables(store);
    const t = tenants();
    const cfg = config({
      web: { origin: VIEWER },
      callRecords: true,
      rateLimit: { perMinute: 600, burst: 600 },
    });
    await CursorKeys.createFile(cfg.handleKeyFile);
    ({ user } = await addLocalUser(accounts, {
      control: cp as ServerControlPlane,
      backend: t.backend as never,
      name: "robin",
      password: "correct horse battery",
      cell: CELL,
      cells: new Set([CELL]),
      now: NOW,
    }));
    session = await store.write((tx) =>
      writeUserSession(tx, user, { expiresAt: "2099-01-01T00:00:00.000Z" }),
    );
    s = tmp.track(
      "the server",
      await startServer({
        config: cfg,
        version: "0.0.0-test",
        openControl: async () => ({
          read: store.read.bind(store),
          write: store.write.bind(store),
          close: async () => {},
          onLost: () => {},
        }),
        backend: t.backend as never,
        now: () => NOW,
        callRecordSink: async (line) => {
          records.push(JSON.parse(line));
        },
        testing: { webOperations: new Set(["catalog", ...WEB_OPERATIONS]) },
      }),
    );
  }, T);
  afterAll(async () => {
    await s?.close();
  }, T);

  it(
    "the login entry: not signed in, to the login with this request as the way back; a challenge not of its form, 400",
    async () => {
      const p = pkce();
      const away = await send(s, { path: `/oauth/web?code_challenge=${p.challenge}` });
      expect(away.status).toBe(302);
      expect(away.headers["location"]).toContain("/account/login");
      expect(away.headers["location"]).toContain(encodeURIComponent("/oauth/web?code_challenge="));
      for (const q of ["", "?code_challenge=short", `?code_challenge=${p.challenge}&x=1`]) {
        expect((await send(s, { path: `/oauth/web${q}` })).status, q).toBe(400);
      }
    },
    T,
  );

  it(
    "the redemption: from the viewer origin only; its verifier checked; the cookie and the session given; a second one refused and the first voided",
    async () => {
      const l = await login();
      const c = await codeFor(l);
      const foreign = await redeem(c, { origin: "https://elsewhere.example" });
      expect([foreign.status, json(foreign).error.code]).toEqual([403, "origin_mismatch"]);
      const wrong = await redeem({ ...c, verifier: pkce().verifier });
      expect([wrong.status, json(wrong).error]).toEqual([
        400,
        { code: "code_invalid", message: expect.any(String), reason: "verifier_mismatch" },
      ]);
      const c2 = await codeFor(l);
      const r = await redeem(c2);
      expect(r.status).toBe(200);
      const set = (r.headers["set-cookie"] as string[])[0] as string;
      expect(set).toMatch(/^__Host-saveslot-web=[^;]+; /);
      for (const a of ["Path=/", "HttpOnly", "Secure", "SameSite=Strict", "Max-Age=43200"])
        expect(set).toContain(a);
      expect(set).not.toContain("Domain");
      expect(json(r).session).toEqual({
        user: { id: user, name: "robin" },
        mode: "server",
        expires_at: "2026-12-14T21:00:00.000Z",
        csrf: expect.stringMatching(/^k[0-9a-f]{16}\.[A-Za-z0-9_-]{43}$/),
        features: [],
      });
      const again = await redeem(c2);
      expect([again.status, json(again).error.code]).toEqual([400, "code_used"]);
      const gone = await send(s, { path: "/web/session", headers: { cookie: cookieOf(r) } });
      expect(gone.status).toBe(401);
    },
    T,
  );

  it(
    "GET /web/session: the session and its CSRF token again; none, 401 naming the login, no OAuth challenge; two cookies or Authorization, 401",
    async () => {
      const w = await signedIn();
      const r = await send(s, { path: "/web/session", headers: { cookie: w.cookie } });
      expect(r.status).toBe(200);
      expect(json(r)).toMatchObject({ user: { id: user, name: "robin" }, csrf: w.csrf });
      const none = await send(s, { path: "/web/session" });
      expect(none.status).toBe(401);
      expect(json(none)).toEqual({
        error: { code: "unauthenticated", message: expect.any(String), reason: "missing" },
        login: `${PUBLIC}/oauth/web`,
      });
      expect(none.headers["www-authenticate"]).toBeUndefined();
      const twice = await send(s, {
        path: "/web/session",
        headers: { cookie: `${w.cookie}; ${w.cookie}` },
      });
      expect(twice.status).toBe(401);
      const bearer = await send(s, {
        path: "/web/session",
        headers: { cookie: w.cookie, authorization: `Bearer ${session}` },
      });
      expect(bearer.status).toBe(401);
    },
    T,
  );

  it(
    "/web/… as its /v1 route: an operation of the set answered; a non-GET without the CSRF token or from elsewhere, 403; a user session's token is no web session",
    async () => {
      const w = await signedIn();
      const slots = await send(s, { path: "/web/slots", headers: { cookie: w.cookie } });
      expect(slots.status).toBe(200);
      expect(json(slots)).toHaveProperty("slots");
      expect(slots.headers["saveslot-call"]).toMatch(/^call_/);
      const noCsrf = await send(s, {
        method: "POST",
        path: "/web/drafts",
        headers: { cookie: w.cookie, origin: VIEWER, "content-type": "application/json" },
        body: "{}",
      });
      expect([noCsrf.status, json(noCsrf).error.code]).toEqual([403, "csrf_mismatch"]);
      const foreign = await send(s, {
        method: "POST",
        path: "/web/drafts",
        headers: { cookie: w.cookie, "x-csrf-token": w.csrf, "content-type": "application/json" },
        body: "{}",
      });
      expect([foreign.status, json(foreign).error.code]).toEqual([403, "origin_mismatch"]);
      const asUser = await send(s, {
        path: "/web/slots",
        headers: { authorization: `Bearer ${session}` },
      });
      expect(asUser.status).toBe(401);
    },
    T,
  );

  it(
    "an operation outside the set: 403 user_session, no challenge, before its idempotency record is looked up or made",
    async () => {
      const w = await signedIn();
      const draft = JSON.stringify({
        document: {
          slot: "garden",
          base_version: null,
          timezone: "UTC",
          tables: [
            {
              name: "plants",
              kind: "base",
              description: "one row per plant",
              time: { type: "none" },
              fields: [{ name: "kind", type: "text", description: "the species" }],
            },
          ],
        },
      });
      const key = "draft-garden-1";
      const viaV1 = () =>
        send(s, {
          method: "POST",
          path: "/v1/drafts",
          headers: {
            authorization: `Bearer ${session}`,
            "content-type": "application/json",
            "idempotency-key": key,
          },
          body: draft,
        });
      // The user session's request first, under its key: recorded.
      const first = await viaV1();
      expect(first.status).toBe(200);
      expect(json(await viaV1()).replayed).toBe(true);
      // The web session's same request, same key: refused before the record is looked up, not
      // replayed (the same caller, the user principal).
      const viaWeb = await send(s, {
        method: "POST",
        path: "/web/drafts",
        headers: {
          cookie: w.cookie,
          origin: VIEWER,
          "x-csrf-token": w.csrf,
          "content-type": "application/json",
          "idempotency-key": key,
        },
        body: draft,
      });
      expect([viaWeb.status, json(viaWeb).error]).toEqual([
        403,
        {
          code: "insufficient_scope",
          message: expect.any(String),
          required_scope: "user_session",
        },
      ]);
      expect(json(viaWeb)).not.toHaveProperty("replayed");
      expect(viaWeb.headers["www-authenticate"]).toBeUndefined();
    },
    T,
  );

  it(
    "the session's endpoints and /web/… are calls: an ID, a record with the /web route's name, via session",
    async () => {
      const w = await signedIn();
      records.length = 0;
      const r = await send(s, { path: "/web/session", headers: { cookie: w.cookie } });
      expect(r.headers["saveslot-call"]).toMatch(/^call_/);
      const slots = await send(s, { path: "/web/slots", headers: { cookie: w.cookie } });
      const out = await send(s, {
        method: "POST",
        path: "/web/logout",
        headers: { cookie: w.cookie, origin: VIEWER, "x-csrf-token": w.csrf },
      });
      expect(out.headers["saveslot-call"]).toMatch(/^call_/);
      await new Promise((r) => setTimeout(r, 50));
      expect(records.map((x) => [x["route"], x["via"], x["call"]])).toEqual([
        ["web.session", "session", r.headers["saveslot-call"]],
        ["web.slots", "session", slots.headers["saveslot-call"]],
        ["web.logout", "session", out.headers["saveslot-call"]],
      ]);
    },
    T,
  );

  it(
    "an Artifact operation through /web: listed, its display part changed, its query part refused as queries_need_agent",
    async () => {
      const w = await signedIn();
      const v1 = (method: string, path: string, body?: unknown) =>
        send(s, {
          method,
          path,
          headers: { authorization: `Bearer ${session}`, "content-type": "application/json" },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
      const web = (method: string, path: string, body?: unknown) =>
        send(s, {
          method,
          path,
          headers: {
            cookie: w.cookie,
            "content-type": "application/json",
            ...(method !== "GET" ? { origin: VIEWER, "x-csrf-token": w.csrf } : {}),
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
      const drafted = await v1("POST", "/v1/drafts", {
        document: {
          slot: "orchard",
          base_version: null,
          timezone: "UTC",
          tables: [
            {
              name: "trees",
              kind: "base",
              description: "one row per tree",
              time: { type: "none" },
              fields: [{ name: "kind", type: "text", description: "the species" }],
            },
          ],
        },
      });
      expect(drafted.status).toBe(200);
      const spec = {
        spec_version: 1,
        title: "Trees",
        queries: { total: { sql: "SELECT count(*) AS n FROM trees" } },
        blocks: [
          { id: "kpis", type: "stats", query: "total", items: [{ label: "Trees", column: "n" }] },
        ],
      };
      const made = await v1("POST", "/v1/artifacts", { slot: "orchard", spec });
      expect(made.status).toBe(200);
      const id = json(made).artifact.id as string;
      const listed = await web("GET", "/web/artifacts");
      expect(listed.status).toBe(200);
      expect(json(listed).artifacts.map((a: { id: string }) => a.id)).toContain(id);
      const shown = await web("PATCH", `/web/artifacts/${id}`, {
        base_rev: json(made).artifact.rev_token,
        spec: { ...spec, title: "Orchard" },
      });
      expect([shown.status, json(shown).artifact.title]).toEqual([200, "Orchard"]);
      const changed = await web("PATCH", `/web/artifacts/${id}`, {
        base_rev: json(shown).artifact.rev_token,
        spec: { ...spec, queries: { total: { sql: "SELECT count(*) + 1 AS n FROM trees" } } },
      });
      expect([changed.status, json(changed).error.code, json(changed).error.reason]).toEqual([
        400,
        "invalid_argument",
        "queries_need_agent",
      ]);
      // create is not a web session's: refused under a fresh key before anything is done, so it
      // makes no Artifact and records no key; the user session's same request under that key is
      // made, not replayed.
      const count = async () => json(await v1("GET", "/v1/artifacts")).artifacts.length as number;
      const before = await count();
      const create = await send(s, {
        method: "POST",
        path: "/web/artifacts",
        headers: {
          cookie: w.cookie,
          origin: VIEWER,
          "x-csrf-token": w.csrf,
          "content-type": "application/json",
          "idempotency-key": "create-orchard-1",
        },
        body: JSON.stringify({ slot: "orchard", spec }),
      });
      expect([create.status, json(create).error.required_scope]).toEqual([403, "user_session"]);
      expect(await count()).toBe(before);
      const mine = await send(s, {
        method: "POST",
        path: "/v1/artifacts",
        headers: {
          authorization: `Bearer ${session}`,
          "content-type": "application/json",
          "idempotency-key": "create-orchard-1",
        },
        body: JSON.stringify({ slot: "orchard", spec }),
      });
      expect(mine.status).toBe(200);
      expect(json(mine).replayed).not.toBe(true);
      expect(await count()).toBe(before + 1);
    },
    T,
  );

  it(
    "a new redemption replaces the browser's session, which is voided",
    async () => {
      const w = await signedIn();
      const r = await redeem(await codeFor(w.login), { cookie: w.cookie });
      expect(r.status).toBe(200);
      expect(cookieOf(r)).not.toBe(w.cookie);
      expect((await send(s, { path: "/web/session", headers: { cookie: w.cookie } })).status).toBe(
        401,
      );
      expect(
        (await send(s, { path: "/web/session", headers: { cookie: cookieOf(r) } })).status,
      ).toBe(200);
    },
    T,
  );

  it(
    "POST /web/logout: with its CSRF token, ends the login and voids the session by the session's own login; the cookie cleared",
    async () => {
      const w = await signedIn();
      const other = await signedIn();
      // The request names the other login, in its query and its body: never read.
      const out = await send(s, {
        method: "POST",
        path: `/web/logout?user=${user}&login=${other.login.id}`,
        headers: {
          cookie: w.cookie,
          origin: VIEWER,
          "x-csrf-token": w.csrf,
          "content-type": "application/json",
        },
        body: JSON.stringify({ user, login: other.login.id }),
      });
      expect(out.status).toBe(204);
      expect((out.headers["set-cookie"] as string[])[0]).toMatch(
        /^__Host-saveslot-web=; .*Max-Age=0/,
      );
      expect((await send(s, { path: "/web/session", headers: { cookie: w.cookie } })).status).toBe(
        401,
      );
      const logins = await store.read(async (tx) =>
        (
          await tx.query<{ id: string }>("SELECT id FROM web_logins WHERE id IN ($1, $2)", [
            w.login.id,
            other.login.id,
          ])
        ).rows.map((x) => x.id),
      );
      expect(logins).toEqual([other.login.id]);
      // The other login's session is not touched.
      expect(
        (await send(s, { path: "/web/session", headers: { cookie: other.cookie } })).status,
      ).toBe(200);
    },
    T,
  );
});

describe("the web viewer off", () => {
  it(
    "neither /web/… nor the login entry is answered",
    async () => {
      const store = tmp.track(
        "a control database",
        await testBackend().open({ kind: "pglite", dir: join(root, "off") }, { create: true }),
      );
      await initControlPlane(store);
      await initOAuthTables(store);
      await initLocalAccounts(store);
      const cfg = config();
      await CursorKeys.createFile(cfg.handleKeyFile);
      const s = tmp.track(
        "a server",
        await startServer({
          config: cfg,
          version: "0.0.0-test",
          openControl: async () => ({
            read: store.read.bind(store),
            write: store.write.bind(store),
            close: async () => {},
            onLost: () => {},
          }),
          backend: tenants().backend as never,
          now: () => NOW,
        }),
      );
      try {
        expect((await send(s, { path: "/web/session" })).status).toBe(404);
        expect(
          (await send(s, { path: `/oauth/web?code_challenge=${pkce().challenge}` })).status,
        ).toBe(404);
      } finally {
        await s.close();
      }
    },
    T,
  );
});
