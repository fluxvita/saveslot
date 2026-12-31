// The web viewer's routes in server mode, end to end through `runServer` (13-web-viewer/02-sessions
// §2, §3, §5): the login entry on the service origin, the redemption, the session's cookie and
// CSRF token, `/web/…` run as its `/v1` route with only the web session's operations, and the
// sign-out. The operations let through are the real set's (`testing.webOperations`). Fictional
// names.

import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { connect } from "node:net";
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
import { WebClient, type WebError } from "../../web/src/client.ts";
import { qualifiedTableName } from "../../web/src/labels.ts";
import { type RunningServer, runServer as startServer } from "./run-server.ts";
import type { ServerConfig } from "./server-config.ts";
import { testRoot } from "./test-root.fixture.ts";
import { WAIT_LIMITS, WatchedWaits } from "./watched-waits.fixture.ts";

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
  /** The tenant stores opened, latest last: a test reads the read record there. */
  const opened: Store[] = [];
  return {
    opened,
    backend: {
      open: async (ref: { kind: string; cell?: string; database?: string }, opts: unknown) => {
        if (ref.kind !== "postgres") throw new Error("a server tenant's storage is a database");
        const t = tmp.track(
          `the tenant database ${ref.database}`,
          await testBackend().open(
            { kind: "pglite", dir: join(dir, ref.cell as string, ref.database as string) },
            opts as never,
          ),
        );
        opened.push(t);
        return t;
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
    residueRewriteLimitMb: 64,
    ...over,
  };
}

interface Reply {
  readonly status: number;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly body: string;
}

/** The host a browser names for each origin: `/web/…` and the viewer's files on the viewer's. */
const SERVICE_HOST = new URL(PUBLIC).host;
const VIEWER_HOST = new URL(VIEWER).host;
/** Hosts that serve only the token API (01-origins §1), one with a port. */
const ALIAS = "app.saveslot.example";
const ALIAS_PORTED = "app2.saveslot.example:8443";

function send(
  s: RunningServer,
  o: {
    method?: string;
    path: string;
    headers?: Record<string, string>;
    body?: string;
    /** The `Host` named; by default the origin the path is on. */
    host?: string;
  },
): Promise<Reply> {
  const host =
    o.host ?? (o.path === "/web" || /^\/(web|s)\//.test(o.path) ? VIEWER_HOST : SERVICE_HOST);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: s.address.host,
        port: s.address.port,
        method: o.method ?? "GET",
        path: o.path,
        headers: { host, ...(o.headers ?? {}) },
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

/** A request written as it is on the socket (two `Host` headers, say): the status line's code. */
function raw(s: RunningServer, text: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const sock = connect(s.address.port, s.address.host);
    let got = "";
    sock.setEncoding("latin1");
    sock.on("data", (c: string) => {
      got += c;
    });
    sock.on("error", reject);
    sock.on("close", () => resolve(Number(got.slice(9, 12))));
    sock.write(text);
  });
}

/** The viewer's built files, as the build lays them out: an entry page and a hashed script. */
const VIEWER_FILES = join(root, "viewer");
const ENTRY =
  '<!doctype html><title>saveslot</title><script type="module" src="/assets/index-Ab12Cd34.js"></script>';
mkdirSync(join(VIEWER_FILES, "assets"), { recursive: true });
writeFileSync(join(VIEWER_FILES, "index.html"), ENTRY);
writeFileSync(join(VIEWER_FILES, "assets", "index-Ab12Cd34.js"), "export {};\n");
writeFileSync(join(VIEWER_FILES, ".hidden"), "never served");
// A file of the build not named with a hash, though its name looks like one: never cached for long.
writeFileSync(join(VIEWER_FILES, "assets", "chart-renderer.js"), "export {};\n");
writeFileSync(join(VIEWER_FILES, "assets", "index-Cc11Dd22.css"), "body{}\n");
writeFileSync(
  join(VIEWER_FILES, "assets", "logo-Ee33Ff44.svg"),
  "<svg xmlns='http://www.w3.org/2000/svg'/>\n",
);
// The build's manifest: only what it lists is hashed.
mkdirSync(join(VIEWER_FILES, ".vite"), { recursive: true });
writeFileSync(
  join(VIEWER_FILES, ".vite", "manifest.json"),
  JSON.stringify({
    "index.html": {
      file: "assets/index-Ab12Cd34.js",
      isEntry: true,
      css: ["assets/index-Cc11Dd22.css"],
      assets: ["assets/logo-Ee33Ff44.svg"],
    },
    // The entry page named as a chunk's file: never cached for long all the same.
    "page.html": { file: "index.html" },
  }),
);
// A link out of the files, to a file beside them.
writeFileSync(join(root, "outside.js"), "a secret\n");
symlinkSync(join(root, "outside.js"), join(VIEWER_FILES, "assets", "out-Zz99Yy88.js"));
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
  let tenantStores: Store[] = [];
  const records: Record<string, unknown>[] = [];
  const logged: Readonly<Record<string, string | number>>[] = [];
  /** The server's waiting long polls, watched: a test acts once one waits. */
  const waits = new WatchedWaits(WAIT_LIMITS);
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
    tenantStores = t.opened;
    const cfg = config({
      web: {
        origin: VIEWER,
        helpUrl: "https://help.saveslot.example/viewer",
        homeUrl: "https://app.saveslot.example/",
      },
      apiAliases: [ALIAS, ALIAS_PORTED],
      trustVerifiedEmail: true,
      allowedOrigins: ["https://console.saveslot.example"],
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
        webFiles: VIEWER_FILES,
        now: () => NOW,
        log: (line) => logged.push(line),
        callRecordSink: async (line) => {
          records.push(JSON.parse(line));
        },
        testing: { webOperations: new Set(WEB_OPERATIONS), activityWaits: waits },
      }),
    );
  }, T);
  afterAll(async () => {
    await s?.close();
  }, T);

  it(
    "POST /v1/web/open: the viewer origin and the path, with no code; the user session's only; not on the viewer origin",
    async () => {
      const open = (headers: Record<string, string>, host?: string) =>
        send(s, {
          method: "POST",
          path: "/v1/web/open",
          headers: { "content-type": "application/json", ...headers },
          body: JSON.stringify({ path: "/artifacts/ar_1" }),
          ...(host !== undefined ? { host } : {}),
        });
      const r = await open({ authorization: `Bearer ${session}` });
      expect([r.status, json(r)]).toEqual([200, { url: `${VIEWER}/artifacts/ar_1` }]);
      const bad = await send(s, {
        method: "POST",
        path: "/v1/web/open",
        headers: { authorization: `Bearer ${session}`, "content-type": "application/json" },
        body: JSON.stringify({ path: "//elsewhere.example" }),
      });
      expect([bad.status, json(bad).error.code, json(bad).error.param]).toEqual([
        400,
        "invalid_argument",
        "path",
      ]);
      expect((await open({})).status).toBe(401);
      // The viewer origin serves no /v1 (01-origins §1).
      expect((await open({ authorization: `Bearer ${session}` }, VIEWER_HOST)).status).toBe(404);
    },
    T,
  );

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
      for (const a of ["Path=/", "HttpOnly", "Secure", "SameSite=Strict", "Max-Age=18144000"])
        expect(set).toContain(a);
      expect(set).not.toContain("Domain");
      expect(json(r).session).toEqual({
        user: { id: user, name: "robin" },
        mode: "server",
        expires_at: "2027-01-13T09:00:00.000Z",
        csrf: expect.stringMatching(/^k[0-9a-f]{16}\.[A-Za-z0-9_-]{43}$/),
        login: `${PUBLIC}/oauth/web`,
        features: [],
        help_url: "https://help.saveslot.example/viewer",
        home_url: "https://app.saveslot.example/",
        version: "0.0.0-test",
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
    "a GET that carries X-CSRF-Token is answered for the session the token is of, and no other: 403 before anything is read; without the header, as before",
    async () => {
      const w = await signedIn();
      const other = await signedIn();
      expect(other.csrf).not.toBe(w.csrf);
      const get = (path: string, csrf?: string) =>
        send(s, {
          path,
          headers: { cookie: w.cookie, ...(csrf !== undefined ? { "x-csrf-token": csrf } : {}) },
        });
      for (const path of [
        "/web/slots",
        "/web/activity?after=end",
        "/web/activity?after=end&wait_ms=20000",
        "/web/session",
      ]) {
        records.length = 0;
        for (const csrf of [other.csrf, "", "not-a-token"]) {
          const r = await get(path, csrf);
          expect([path, csrf, r.status, json(r).error.code]).toEqual([
            path,
            csrf,
            403,
            "csrf_mismatch",
          ]);
          expect(Object.keys(json(r))).toEqual(["error"]);
        }
        // Refused before it is a call of the tenant's: no call record.
        expect(records.filter((r) => r["via"] === "session")).toEqual([]);
        if (path.includes("wait_ms")) continue;
        expect((await get(path, w.csrf)).status).toBe(200);
        expect((await get(path)).status).toBe(200);
      }
    },
    T,
  );

  it(
    "activity through /web (02-sessions «Refreshing with the data»): a long poll on the cookie, answered by the user session's write; the tables mode too",
    async () => {
      const w = await signedIn();
      const v1 = (method: string, path: string, body?: unknown) =>
        send(s, {
          method,
          path,
          headers: { authorization: `Bearer ${session}`, "content-type": "application/json" },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
      const web = (path: string) => send(s, { path, headers: { cookie: w.cookie } });
      const drafted = await v1("POST", "/v1/drafts", {
        document: {
          slot: "grove",
          base_version: null,
          timezone: "UTC",
          tables: [
            {
              name: "nuts",
              kind: "base",
              description: "one row per harvest",
              time: { type: "none" },
              fields: [{ name: "kind", type: "text", description: "the nut" }],
            },
          ],
        },
      });
      expect(drafted.status).toBe(200);
      const end = json(await web("/web/activity?after=end"));
      expect(end).toMatchObject({ mode: "feed", entries: [] });
      // A GET: no Origin and no CSRF token asked for. From a position, not `end`: a write before its
      // first read is read by that read, so it is answered either way, with no pause to guess.
      const waiting = web(
        `/web/activity?after=${end.next_position.seq}:${end.next_position.restore_count}&wait_ms=20000`,
      );
      const wrote = await v1("POST", "/v1/writes", {
        sv: 1,
        ops: [{ intent: "insert", table: "nuts", set: { kind: "walnut" } }],
      });
      expect(wrote.status).toBe(200);
      const answered = await waiting;
      expect(answered.status).toBe(200);
      const entry = json(answered).entries[0];
      expect(entry).toMatchObject({ kind: "write", slot: "grove", event_type: "write.head" });
      expect(entry.tables.map((t: { name: string }) => t.name)).toEqual(["nuts"]);
      const tables = await web(
        `/web/slots/grove/activity/tables?after=${end.next_position.seq}:${end.next_position.restore_count}`,
      );
      expect([tables.status, json(tables).mode]).toEqual([200, "tables"]);
      expect(json(tables).tables.map((t: { table_id: string }) => t.table_id)).toEqual(
        entry.tables.map((t: { table_id: string }) => t.table_id),
      );
    },
    T,
  );

  it(
    "a web session's long poll, the session voided while it waits: the read after the wake-up checks it again, and the wait ends 401",
    async () => {
      const w = await signedIn();
      const v1 = (method: string, path: string, body: unknown) =>
        send(s, {
          method,
          path,
          headers: { authorization: `Bearer ${session}`, "content-type": "application/json" },
          body: JSON.stringify(body),
        });
      const drafted = await v1("POST", "/v1/drafts", {
        document: {
          slot: "hollow",
          base_version: null,
          timezone: "UTC",
          tables: [
            {
              name: "acorns",
              kind: "base",
              description: "one row per count",
              time: { type: "none" },
              fields: [{ name: "note", type: "text", description: "what was seen" }],
            },
          ],
        },
      });
      expect(drafted.status).toBe(200);
      const counted = waits.counted();
      const waiting = send(s, {
        path: "/web/activity?after=end&wait_ms=20000",
        headers: { cookie: w.cookie },
      });
      // Counted: its first read is over and it waits, holding no use of the tenant.
      await Promise.race([
        counted,
        waiting.then((r) => {
          throw new Error(`the long poll answered before it waited: ${r.status} ${r.body}`);
        }),
      ]);
      const out = await send(s, {
        method: "POST",
        path: "/web/logout",
        headers: { cookie: w.cookie, origin: VIEWER, "x-csrf-token": w.csrf },
      });
      expect(out.status).toBe(204);
      // A write wakes it; the read after authenticates the web session again, as a new request.
      const wrote = await v1("POST", "/v1/writes", {
        sv: 1,
        ops: [{ intent: "insert", table: "acorns", set: { note: "three" } }],
      });
      expect(wrote.status).toBe(200);
      const answered = await waiting;
      expect([answered.status, json(answered).error?.code]).toEqual([401, "unauthenticated"]);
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
      // A receipt's link with only the viewer origin set: its slot's page, then the row's
      // (13-web-viewer/01-origins §2).
      const slotId = json(drafted).slot_id as string;
      expect(json(drafted).link).toBe(`${VIEWER}/slots/${slotId}`);
      const wrote = await v1("POST", "/v1/writes", {
        sv: 1,
        ops: [
          { table: "orchard.trees", intent: "insert", set: { kind: "https://attacker.example/x" } },
        ],
      });
      expect(wrote.status).toBe(200);
      const row = json(wrote).ops[0].target.row as string;
      expect(json(wrote).link).toMatch(
        new RegExp(`^${VIEWER}/slots/${slotId}/tables/t[0-9]+/rows/${row}$`),
      );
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
      // Its link: the viewer origin's address of it (13-web-viewer/01-origins §2).
      expect(json(made).artifact.link).toBe(`${VIEWER}/artifacts/${id}`);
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
    "an alias host (01-origins §1): the token API only; every page, /mcp and /web/… 421; the probes as anywhere",
    async () => {
      const w = await signedIn();
      for (const host of [ALIAS, ALIAS_PORTED]) {
        // Served: /v1/…, the token endpoint and revocation, as on the service origin.
        const v1 = await send(s, {
          path: "/v1/slots",
          host,
          headers: { authorization: `Bearer ${session}` },
        });
        expect(v1.status, host).toBe(200);
        for (const path of ["/oauth/token", "/oauth/revoke"]) {
          const r = await send(s, {
            method: "POST",
            path,
            host,
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: "",
          });
          expect(r.status, `${host}${path}`).not.toBe(421);
          expect(r.status, `${host}${path}`).toBe(400);
        }
        // Refused: what relies on the service origin's cookies or renders a page, /mcp, /web/….
        for (const path of [
          "/oauth/authorize",
          "/oauth/device/verify",
          `/oauth/web?code_challenge=${pkce().challenge}`,
          "/account/login",
          "/account/logout",
          "/.well-known/oauth-authorization-server",
          "/mcp",
          "/web/session",
          "/",
        ]) {
          const r = await send(s, { path, host, headers: { cookie: w.login.cookie } });
          expect([r.status, r.body], `${host}${path}`).toEqual([421, "Misdirected Request\n"]);
        }
        const mcp = await send(s, {
          method: "POST",
          path: "/mcp",
          host,
          headers: { authorization: `Bearer ${session}`, "content-type": "application/json" },
          body: "{}",
        });
        expect(mcp.status, host).toBe(421);
        for (const path of ["/health", "/ready"])
          expect((await send(s, { path, host })).status, `${host}${path}`).toBe(200);
      }
      // Written with a trailing dot, it is the alias all the same: not a way around the limit.
      expect(
        (
          await send(s, {
            path: "/v1/slots",
            host: `${ALIAS}.`,
            headers: { authorization: `Bearer ${session}` },
          })
        ).status,
      ).toBe(200);
      expect((await send(s, { path: "/oauth/authorize", host: `${ALIAS}.` })).status).toBe(421);
      expect(
        (await send(s, { path: "/mcp", host: `${ALIAS_PORTED.replace(":", ".:")}` })).status,
      ).toBe(421);
      // The alias's host on another port is not the alias.
      for (const host of [`${ALIAS}:8443`, "app2.saveslot.example"])
        expect(
          (
            await send(s, {
              path: "/v1/slots",
              host,
              headers: { authorization: `Bearer ${session}` },
            })
          ).status,
          host,
        ).toBe(421);
      // Paths that resolve or look like the API but are not: misdirected; HEAD on the API: served.
      for (const path of ["/v1", "/v1/../oauth/authorize", "/oauth/token/", "/oauth/tokens"])
        expect((await send(s, { path, host: ALIAS })).status, path).toBe(421);
      expect(
        (
          await send(s, {
            method: "HEAD",
            path: "/v1/slots",
            host: ALIAS,
            headers: { authorization: `Bearer ${session}` },
          })
        ).status,
      ).not.toBe(421);
      expect(
        (
          await send(s, {
            method: "OPTIONS",
            path: "/account/login",
            host: ALIAS,
            headers: {
              origin: "https://console.saveslot.example",
              "access-control-request-method": "POST",
            },
          })
        ).status,
      ).toBe(421);
      // The front end's origin not listed: a same-origin POST on /v1 carries it, and is refused
      // by the origin guard (01-origins §1: the front end's origin stays in the allowed list).
      const unlisted = await send(s, {
        method: "POST",
        path: "/v1/slots/remove",
        host: ALIAS,
        headers: {
          origin: `https://${ALIAS}`,
          authorization: `Bearer ${session}`,
          "content-type": "application/json",
        },
        body: "{}",
      });
      expect(unlisted.status).toBe(403);
      // A listed origin's preflight is answered on an alias as on the service origin.
      const preflight = await send(s, {
        method: "OPTIONS",
        path: "/v1/slots",
        host: ALIAS,
        headers: {
          origin: "https://console.saveslot.example",
          "access-control-request-method": "GET",
        },
      });
      expect(preflight.status).toBe(204);
    },
    T,
  );

  it(
    "two origins by Host as the request names it: the viewer's files and /web/… on one, the service on the other, 421 for neither; X-Forwarded-Host never read",
    async () => {
      const w = await signedIn();
      // Neither origin: misdirected, whatever the path; the probes answer whatever the host.
      for (const path of ["/v1/slots", "/web/session", "/", "/oauth/web"]) {
        const r = await send(s, { path, host: "elsewhere.example", headers: { cookie: w.cookie } });
        expect([r.status, r.headers["content-type"], r.body], path).toEqual([
          421,
          "text/plain; charset=utf-8",
          "Misdirected Request\n",
        ]);
      }
      // The viewer's host on another port is not the viewer origin.
      expect(
        (
          await send(s, {
            path: "/web/session",
            host: `${VIEWER_HOST}:8443`,
            headers: { cookie: w.cookie },
          })
        ).status,
      ).toBe(421);
      // Two Host headers, either order, their names in any case: 400; not on the probes.
      for (const [a, b] of [
        [VIEWER_HOST, SERVICE_HOST],
        [SERVICE_HOST, VIEWER_HOST],
      ]) {
        expect(
          await raw(
            s,
            `GET /web/session HTTP/1.1\r\nHost: ${a}\r\nHost: ${b}\r\nConnection: close\r\n\r\n`,
          ),
        ).toBe(400);
        expect(
          await raw(
            s,
            `GET /web/session HTTP/1.1\r\nHost: ${a}\r\nhOST: ${b}\r\nConnection: close\r\n\r\n`,
          ),
        ).toBe(400);
      }
      for (const path of ["/health", "/ready"]) {
        expect(
          await raw(
            s,
            `GET ${path} HTTP/1.1\r\nHost: ${VIEWER_HOST}\r\nHost: ${SERVICE_HOST}\r\nConnection: close\r\n\r\n`,
          ),
          path,
        ).toBe(200);
      }
      // By another method: not a probe (they answer GET only), yet never refused for two Hosts.
      for (const path of ["/health", "/ready"]) {
        expect(
          await raw(
            s,
            `HEAD ${path} HTTP/1.1\r\nHost: ${VIEWER_HOST}\r\nHost: ${SERVICE_HOST}\r\nConnection: close\r\n\r\n`,
          ),
          path,
        ).toBe(404);
      }
      // A Host with a trailing dot is neither origin, as written.
      expect(
        (
          await send(s, {
            path: "/web/session",
            host: `${VIEWER_HOST}.`,
            headers: { cookie: w.cookie },
          })
        ).status,
      ).toBe(421);
      for (const path of ["/health", "/ready"])
        expect((await send(s, { path, host: "elsewhere.example" })).status, path).toBe(200);
      // An absolute-form target names its host in its authority, which wins over `Host` (RFC 9112
      // §3.2.2): the target's host is the one compared, whatever `Host` says.
      const target = (t: string, host: string) =>
        raw(s, `GET ${t} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`);
      expect(await target("https://elsewhere.example/web/session", VIEWER_HOST)).toBe(421);
      expect(await target("https://elsewhere.example/", SERVICE_HOST)).toBe(421);
      expect(await target(`https://${VIEWER_HOST}/web/session`, "elsewhere.example")).toBe(
        await raw(
          s,
          `GET /web/session HTTP/1.1\r\nHost: ${VIEWER_HOST}\r\nConnection: close\r\n\r\n`,
        ),
      );
      expect(await target(`https://${VIEWER_HOST}/web/session`, "elsewhere.example")).not.toBe(421);
      // The authority compared as written, as `Host` is: a port the origin does not use is
      // another host, even the target scheme's own default.
      expect(await target(`http://${VIEWER_HOST}:80/web/session`, VIEWER_HOST)).toBe(421);
      // A target this service cannot be the origin of: 400, whatever `Host` says, never a 500.
      for (const t of [
        `ftp://${VIEWER_HOST}/web/session`,
        `https://user@${VIEWER_HOST}/web/session`,
        `https://user:pw@${SERVICE_HOST}/`,
        // Empty user information, which a URL parser drops.
        `https://@${VIEWER_HOST}/web/session`,
        // An empty authority, whose path a URL parser would read as a host.
        `https:///${VIEWER_HOST}/web/session`,
        `http:////${SERVICE_HOST}/`,
        // No URL at all.
        `https://${VIEWER_HOST}:65536/web/session`,
      ])
        expect(await target(t, VIEWER_HOST), t).toBe(400);
      for (const path of ["/health", "/ready"])
        expect(await target(`https:///${VIEWER_HOST}${path}`, VIEWER_HOST), path).toBe(400);
      // Origin form: a path that begins `//` is a path, which no route has, whatever follows (no
      // host read from it, no 500 on what would be a bad port).
      expect(await target(`//${VIEWER_HOST}:99999/web/session`, VIEWER_HOST)).toBe(404);
      expect(await target("//evil.example/", SERVICE_HOST)).toBe(404);
      expect(await target(`//${VIEWER_HOST}/web/session`, VIEWER_HOST)).toBe(404);
      // Paths whose tail a handler would match if it read the target again by itself: each is
      // still not found, never `/mcp`, `/v1/…` or `/oauth/…` (and the checks only those paths get).
      for (const t of [
        "//evil.example/mcp",
        "//evil.example/v1/slots",
        "//evil.example/oauth/authorize",
      ])
        expect(await target(t, SERVICE_HOST), t).toBe(404);
      // Asterisk form, only for OPTIONS.
      expect(await target("*", SERVICE_HOST)).toBe(400);
      expect(
        await raw(s, `OPTIONS * HTTP/1.1\r\nHost: ${SERVICE_HOST}\r\nConnection: close\r\n\r\n`),
      ).not.toBe(400);
      // The probes answer whatever host the target names.
      for (const path of ["/health", "/ready"])
        expect(await target(`https://elsewhere.example${path}`, VIEWER_HOST), path).toBe(200);
      // X-Forwarded-Host names the other origin: not read.
      const forged = await send(s, {
        path: "/web/session",
        host: SERVICE_HOST,
        headers: { cookie: w.cookie, "x-forwarded-host": VIEWER_HOST },
      });
      expect(forged.status).toBe(421);
      const forgedNeither = await send(s, {
        path: "/v1/slots",
        host: "elsewhere.example",
        headers: { authorization: `Bearer ${session}`, "x-forwarded-host": SERVICE_HOST },
      });
      expect(forgedNeither.status).toBe(421);
      // `/web/…` on the service origin: not the viewer origin, so misdirected (02-sessions §5).
      expect(
        (await send(s, { path: "/web/session", host: SERVICE_HOST, headers: { cookie: w.cookie } }))
          .status,
      ).toBe(421);
      // A probe by any method, on any host: never 421.
      expect(
        (await send(s, { method: "HEAD", path: "/health", host: "elsewhere.example" })).status,
      ).not.toBe(421);
      // A preflight the service answers for a listed origin: never on the viewer origin.
      const preflight = (host: string) =>
        send(s, {
          method: "OPTIONS",
          path: "/v1/slots",
          host,
          headers: {
            origin: "https://console.saveslot.example",
            "access-control-request-method": "GET",
          },
        });
      const onService = await preflight(SERVICE_HOST);
      expect([onService.status, onService.headers["access-control-allow-origin"]]).toEqual([
        204,
        "https://console.saveslot.example",
      ]);
      const onViewer = await preflight(VIEWER_HOST);
      expect(onViewer.status).not.toBe(204);
      expect(onViewer.headers["access-control-allow-origin"]).toBeUndefined();
      // The viewer origin: none of the service's paths, not even as a client-side route.
      for (const path of [
        "/v1/slots",
        "/mcp",
        "/oauth/web",
        "/account/login",
        "/.well-known/oauth-protected-resource",
      ]) {
        const r = await send(s, {
          path,
          host: VIEWER_HOST,
          headers: { authorization: `Bearer ${session}` },
        });
        expect([r.status, r.body], path).toEqual([404, ""]);
      }
    },
    T,
  );

  it(
    "the viewer's files: the entry page for / and a client-side route, a hashed file for a year, nothing outside the files, its headers",
    async () => {
      const viewer = (path: string, method = "GET") => send(s, { method, path, host: VIEWER_HOST });
      const policy =
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'; object-src 'none'";
      for (const path of ["/", "/artifacts/ar_0123456789abcdef"]) {
        const r = await viewer(path);
        expect(
          [r.status, r.body, r.headers["content-type"], r.headers["cache-control"]],
          path,
        ).toEqual([200, ENTRY, "text/html; charset=utf-8", "no-cache"]);
        expect(r.headers["content-security-policy"]).toBe(policy);
        expect(r.headers["x-content-type-options"]).toBe("nosniff");
        expect(r.headers["referrer-policy"]).toBe("same-origin");
        expect(r.headers["cross-origin-opener-policy"]).toBe("same-origin");
      }
      const js = await viewer("/assets/index-Ab12Cd34.js");
      expect([js.status, js.headers["content-type"], js.headers["cache-control"]]).toEqual([
        200,
        "text/javascript; charset=utf-8",
        "public, max-age=31536000, immutable",
      ]);
      // The manifest's css and assets: hashed too.
      for (const [path, type] of [
        ["/assets/index-Cc11Dd22.css", "text/css; charset=utf-8"],
        ["/assets/logo-Ee33Ff44.svg", "image/svg+xml"],
      ] as const) {
        const r = await viewer(path);
        expect([r.status, r.headers["content-type"], r.headers["cache-control"]], path).toEqual([
          200,
          type,
          "public, max-age=31536000, immutable",
        ]);
      }
      // A name that only looks hashed: not in the manifest, so not cached for long.
      const plain = await viewer("/assets/chart-renderer.js");
      expect([plain.status, plain.headers["cache-control"]]).toEqual([200, "no-cache"]);
      for (const path of [
        "/.vite/manifest.json",
        "/assets/out-Zz99Yy88.js",
        "/.hidden",
        "/assets/missing.js",
        "/assets/..%2findex.html",
        "/assets%5cindex-Ab12Cd34.js",
      ]) {
        expect((await viewer(path)).status, path).toBe(404);
      }
      // Dot segments, encoded or not, are taken off as the URL is read: no way out of the files,
      // only the entry page for what is left.
      for (const path of ["/%2e%2e/control", "/assets/../../control"]) {
        const r = await viewer(path);
        expect([r.status, r.body], path).toEqual([200, ENTRY]);
      }
      expect((await viewer("/", "POST")).status).toBe(405);
      const head = await viewer("/", "HEAD");
      expect([head.status, head.body]).toEqual([200, ""]);
      // /web/…'s answers on the viewer origin: never cached, kept to the origin.
      const w = await signedIn();
      const api = await send(s, { path: "/web/session", headers: { cookie: w.cookie } });
      expect([api.headers["cache-control"], api.headers["cross-origin-resource-policy"]]).toEqual([
        "no-store",
        "same-origin",
      ]);
      expect(api.headers["content-security-policy"]).toBe(policy);
    },
    T,
  );

  it(
    "the viewer's origin and help link are in the deployment's recorded settings",
    async () => {
      const recorded = await store.read(
        async (tx) =>
          (
            await tx.query<{ value: string }>(
              "SELECT value FROM control_meta WHERE key = 'config_fingerprint'",
            )
          ).rows[0]?.value,
      );
      const items = (JSON.parse(recorded as string) as { items: Record<string, string> }).items;
      const sha = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
      expect(items["web"]).toBe(sha(["on", VIEWER]));
      expect(items["web_help_url"]).toBe(sha("https://help.saveslot.example/viewer"));
      expect(items["web_home_url"]).toBe(sha("https://app.saveslot.example/"));
      expect(items["api_aliases"]).toBe(sha([ALIAS, ALIAS_PORTED].sort()));
      expect(items["artifact_url"]).toBe(sha(null));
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
    "browsing through /web leaves no read record and no last_read; the same reads by the user session are recorded; nothing over /v1 turns that off",
    async () => {
      const w = await signedIn();
      const v1 = (method: string, path: string, body?: unknown, token = session) =>
        send(s, {
          method,
          path,
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
      const web = (method: string, path: string, body?: unknown) =>
        send(s, {
          method,
          path,
          headers: {
            cookie: w.cookie,
            ...(method === "GET" ? {} : { origin: VIEWER, "x-csrf-token": w.csrf }),
            "content-type": "application/json",
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
      const tenantStore = () => tenantStores[tenantStores.length - 1] as Store;
      /**
       * The read record of `actor`: its read_log rows and its last_read rows, the reads buffered
       * written first (the read audit writes them, and records nothing itself).
       */
      const recorded = async (actor: string = user) => {
        expect((await v1("GET", "/v1/reads?limit=1")).status).toBe(200);
        return tenantStore().read(async (tx) => {
          const n = async (table: string) =>
            Number(
              (
                await tx.query<{ n: number }>(
                  `SELECT count(*)::int AS n FROM ${table} WHERE actor = $1`,
                  [actor],
                )
              ).rows[0]?.n,
            );
          return { read_log: await n("read_log"), last_read: await n("last_read") };
        });
      };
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
      const wrote = await v1("POST", "/v1/writes", {
        sv: 1,
        ops: [{ intent: "insert", table: "orchard.trees", set: { kind: "pear" } }],
      });
      expect(wrote.status).toBe(200);
      const row = json(wrote).ops[0].target.row as string;
      const source = json(await v1("GET", "/v1/sources?slot=orchard")).sources[0].id as string;
      // A pending item: a schema change an agent asks for.
      const { token: keeper } = json(
        await v1("POST", "/v1/connections", {
          name: "orchard keeper",
          scopes: ["saveslot.read", "saveslot.schema"],
        }),
      ) as { token: string };
      const now = json(await v1("GET", "/v1/slots/orchard/schema", undefined, keeper)).document;
      const asked = await v1(
        "POST",
        "/v1/drafts",
        {
          document: {
            ...now,
            tables: now.tables.map((t: { fields: unknown[] }) => ({
              ...t,
              fields: [...t.fields, { name: "note", type: "text", description: "a note" }],
            })),
          },
        },
        keeper,
      );
      expect([asked.status, json(asked).outcome]).toEqual([200, "pending"]);
      const item = json(asked).item.id as string;
      // The reads of browsing (05-browsing §1), each as /web runs it and as /v1 does.
      const reads: [string, string, unknown?][] = [
        ["GET", "/slots"],
        ["GET", "/slots/orchard/tables/trees"],
        ["POST", "/query", { table: "orchard.trees" }],
        ["POST", "/history", { table: "orchard.trees", row }],
        ["GET", "/sources?slot=orchard"],
        ["GET", `/sources/${source}`],
        ["GET", "/pending"],
        ["GET", `/pending/${item}`],
        ["GET", "/reads"],
        ["GET", "/connections"],
      ];
      for (const [method, path, body] of reads) {
        const before = await recorded();
        const r = await web(method, `/web${path}`, body);
        expect([path, r.status]).toEqual([path, 200]);
        expect([path, await recorded()]).toEqual([path, before]);
      }
      // The user session's reads of the same: recorded, with their last_read.
      for (const [method, path, body] of reads.slice(0, 8)) {
        const before = await recorded();
        const r = await v1(method, `/v1${path}`, body);
        expect([path, r.status]).toEqual([path, 200]);
        const after = await recorded();
        expect([path, after.read_log]).toEqual([path, before.read_log + 1]);
      }
      // Nothing a /v1 request carries makes its reads unrecorded: not a body member, not a query
      // parameter, not a header; a connection's reads are recorded as well.
      const sneaky = { "x-reads-unrecorded": "true", "x-web": "1", cookie: w.cookie };
      for (const attempt of [
        () => v1("POST", "/v1/query", { table: "orchard.trees", reads_unrecorded: true }),
        () => v1("GET", "/v1/slots?reads_unrecorded=true"),
        () =>
          send(s, {
            method: "POST",
            path: "/v1/query",
            headers: {
              authorization: `Bearer ${session}`,
              "content-type": "application/json",
              ...sneaky,
            },
            body: JSON.stringify({ table: "orchard.trees" }),
          }),
      ]) {
        const before = await recorded();
        const r = await attempt();
        // Refused for the member it does not take, or answered and recorded.
        if (r.status === 200) expect((await recorded()).read_log).toBe(before.read_log + 1);
        else expect(await recorded()).toEqual(before);
      }
      const issued = await v1("POST", "/v1/connections", {
        name: "orchard reader",
        scopes: ["saveslot.read"],
      });
      const conn = json(issued) as { id: string; token: string };
      const connBefore = await recorded(conn.id);
      expect((await v1("POST", "/v1/query", { table: "orchard.trees" }, conn.token)).status).toBe(
        200,
      );
      expect((await recorded(conn.id)).read_log).toBe(connBefore.read_log + 1);
    },
    T,
  );

  it(
    "nothing on /web falls back on the user session's reads: my_last_read and resolve without item_ver answer read_first; schema_updated is not the web session's",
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
            ...(method === "GET" ? {} : { origin: VIEWER, "x-csrf-token": w.csrf }),
            "content-type": "application/json",
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
      const table = {
        name: "bees",
        kind: "base",
        description: "one row per hive",
        time: { type: "none" },
        fields: [{ name: "kind", type: "text", description: "the breed" }],
      };
      const doc = { slot: "apiary", base_version: null, timezone: "UTC", tables: [table] };
      expect((await v1("POST", "/v1/drafts", { document: doc })).status).toBe(200);
      expect(
        (
          await v1("POST", "/v1/writes", {
            sv: 1,
            ops: [{ intent: "insert", table: "apiary.bees", set: { kind: "carniolan" } }],
          })
        ).status,
      ).toBe(200);
      // The user session (the CLI) reads the table first.
      expect((await v1("POST", "/v1/query", { table: "apiary.bees" })).status).toBe(200);
      const changes = { table: "apiary.bees", mode: "changes", since: "my_last_read" };
      expect((await v1("POST", "/v1/history", changes)).status).toBe(200);
      const viaWeb = await web("POST", "/web/history", changes);
      expect([viaWeb.status, json(viaWeb).error]).toEqual([
        409,
        {
          code: "read_first",
          message: expect.any(String),
          reason: "no_read",
          target: "table",
          ref: { table: "apiary.bees" },
          param: "since",
        },
      ]);
      // A version an agent switched to since the user session read: the user session's notice,
      // and not the web session's.
      const agent = json(
        await v1("POST", "/v1/connections", {
          name: "apiary keeper",
          scopes: ["saveslot.read", "saveslot.schema"],
        }),
      ) as { token: string };
      const asAgent = (method: string, path: string, body?: unknown) =>
        send(s, {
          method,
          path,
          headers: { authorization: `Bearer ${agent.token}`, "content-type": "application/json" },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
      const now = json(await asAgent("GET", "/v1/slots/apiary/schema")).document;
      const switched = await asAgent("POST", "/v1/drafts", {
        document: {
          ...now,
          tables: now.tables.map((t: { name: string; fields: unknown[] }) => ({
            ...t,
            fields: [...t.fields, { name: "note", type: "text", description: "a note" }],
          })),
        },
      });
      expect([switched.status, json(switched).outcome]).toEqual([200, "pending"]);
      const item = json(switched).item.id as string;
      // The user session (the CLI) reads the item first; the web session's decision without
      // item_ver does not fall back on that read.
      expect((await v1("GET", `/v1/pending/${item}`)).status).toBe(200);
      const bare = await web("POST", `/web/pending/${item}/resolution`, { decision: "confirm" });
      expect([bare.status, json(bare).error]).toEqual([
        409,
        {
          code: "read_first",
          message: expect.any(String),
          reason: "no_read",
          target: "item",
          ref: item,
          param: "item_ver",
        },
      ]);
      // With the item_ver of the details it was shown: confirmed, the slot at its version 2.
      const shown = json(await web("GET", `/web/pending/${item}`));
      const done = await web("POST", `/web/pending/${item}/resolution`, {
        decision: "confirm",
        item_ver: shown.item_ver,
      });
      expect([done.status, json(done).decision]).toEqual([200, "confirm"]);
      const noticesOf = (r: Reply) =>
        ((json(r).notices ?? []) as { code: string }[]).filter((x) => x.code === "schema_updated");
      // The user session read the slot at version 1, and the web session reads it at 2 and again:
      // never told of a switch since a read of the user session's, which it did not make.
      for (let i = 0; i < 2; i++)
        expect(noticesOf(await web("POST", "/web/query", { table: "apiary.bees" }))).toEqual([]);
    },
    T,
  );

  it(
    "a whole slot's deletion through /web: refused as an operation outside the set, the same answer whole; a deletion by source data is the web session's",
    async () => {
      const w = await signedIn();
      const web = (method: string, path: string, body?: unknown) =>
        send(s, {
          method,
          path,
          headers: {
            cookie: w.cookie,
            ...(method === "GET" ? {} : { origin: VIEWER, "x-csrf-token": w.csrf }),
            "content-type": "application/json",
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
      const outside = await web("GET", "/web/log/end");
      expect([outside.status, json(outside)]).toEqual([
        403,
        {
          error: {
            code: "insufficient_scope",
            message: "a web session may not call this operation",
            required_scope: "user_session",
          },
        },
      ]);
      const slotId = (await (tenantStores[tenantStores.length - 1] as Store).read(
        async (tx) =>
          (
            await tx.query<{ id: string }>("SELECT id FROM slots ORDER BY id LIMIT 1")
          ).rows[0]?.id,
      )) as string;
      for (const [path, body] of [
        ["/web/deletions/preview", { kind: "slot", slot_id: slotId }],
        ["/web/deletions", { confirm: "dc_x", immediate: true }],
      ] as const) {
        const r = await web("POST", path, body);
        expect([path, r.status, json(r)]).toEqual([path, 403, json(outside)]);
        expect(r.headers["www-authenticate"]).toBeUndefined();
      }
      // A slot of its own, written by the user session, its write's source deleted by source data.
      const v1 = (path: string, body: unknown) =>
        send(s, {
          method: "POST",
          path,
          headers: { authorization: `Bearer ${session}`, "content-type": "application/json" },
          body: JSON.stringify(body),
        });
      const drafted = await v1("/v1/drafts", {
        document: {
          slot: "cellar",
          base_version: null,
          timezone: "UTC",
          tables: [
            {
              name: "bottles",
              kind: "base",
              description: "one row per bottle",
              time: { type: "none" },
              fields: [{ name: "label", type: "text", description: "its label" }],
            },
          ],
        },
      });
      expect(drafted.status).toBe(200);
      const wrote = await v1("/v1/writes", {
        sv: 1,
        ops: [{ intent: "insert", table: "cellar.bottles", set: { label: "cider" } }],
      });
      expect(wrote.status).toBe(200);
      const sources = json(await web("GET", "/web/sources?slot=cellar"));
      const preview = await web("POST", "/web/deletions/preview", {
        kind: "privacy",
        sources: [sources.sources[0].id],
      });
      expect([preview.status, json(preview).error]).toEqual([200, undefined]);
      expect(json(preview).confirm).toMatch(/^dc_/);
    },
    T,
  );

  /** The web session's and the user session's requests, and an empty slot made for a test. */
  const manager = async () => {
    const w = await signedIn();
    const as =
      (headers: (method: string) => Record<string, string>) =>
      (method: string, path: string, body?: unknown) =>
        send(s, {
          method,
          path,
          headers: { ...headers(method), "content-type": "application/json" },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
    const web = as((method) => ({
      cookie: w.cookie,
      ...(method === "GET" ? {} : { origin: VIEWER, "x-csrf-token": w.csrf }),
    }));
    const v1 = as(() => ({ authorization: `Bearer ${session}` }));
    const slot = async (name: string): Promise<string> => {
      const r = await v1("POST", "/v1/drafts", {
        document: {
          slot: name,
          base_version: null,
          timezone: "UTC",
          tables: [
            {
              name: `${name}_notes`,
              kind: "base",
              description: "one row per note",
              time: { type: "none" },
              fields: [{ name: "note", type: "text", description: "what was seen" }],
            },
          ],
        },
      });
      expect(r.status).toBe(200);
      return json(await v1("GET", "/v1/slots")).slots.find((x: { slot: string }) => x.slot === name)
        .slot_id;
    };
    const issue = async (name: string, slots?: string[]) => {
      const r = await v1("POST", "/v1/connections", { name, ...(slots ? { slots } : {}) });
      expect(r.status).toBe(200);
      return json(r) as { id: string; token: string };
    };
    const seen = async (token: string) => {
      const r = await send(s, {
        path: "/v1/slots",
        headers: { authorization: `Bearer ${token}` },
      });
      return r.status === 200
        ? json(r).slots.map((x: { slot: string }) => x.slot)
        : [r.status, json(r).error.code, json(r).error.reason];
    };
    /** Where the tenant's log ends: a call refused moves nothing. */
    const last = async () => {
      const r = await v1("GET", "/v1/log/end");
      expect(r.status).toBe(200);
      return json(r);
    };
    return { web, v1, slot, issue, seen, last };
  };

  it(
    "a connection through /web: renamed, and its slot range narrowed; a wider one recorded to be confirmed, with nothing written; an empty list as on /v1",
    async () => {
      const { web, v1, slot, issue, seen, last } = await manager();
      const [a, b, c] = [await slot("paddock"), await slot("pasture"), await slot("quarry")];
      const { id, token } = await issue("Laptop · Agent", undefined);
      const path = `/web/connections/${id}`;

      const renamed = await web("PATCH", path, { name: "Desk · Agent" });
      expect([renamed.status, json(renamed).name]).toEqual([200, "Desk · Agent"]);

      // From all slots to a list: narrower, whatever it lists.
      const narrowed = await web("PATCH", path, { slots: [a, b] });
      expect([
        narrowed.status,
        json(narrowed)
          .slots.map((x: { slot_id: string }) => x.slot_id)
          .sort(),
      ]).toEqual([200, [a, b].sort()]);
      expect((await seen(token)).sort()).toEqual(["paddock", "pasture"]);

      // Recorded, for a person to confirm outside the page (13-web-viewer/08-reverification §3.4).
      const ASKED = {
        error: expect.objectContaining({
          code: "reverification_required",
          pending: expect.stringMatching(/^cf_/),
        }),
      };
      const before = await last();
      const every = json(await v1("GET", "/v1/slots")).slots.map(
        (x: { slot_id: string }) => x.slot_id,
      );
      for (const slots of [[a, b, c], [c], [a, c], every, "all"]) {
        const r = await web("PATCH", path, { slots });
        expect([slots, r.status, json(r)]).toEqual([slots, 403, ASKED]);
        expect(r.headers["www-authenticate"]).toBeUndefined();
      }
      const empty = await web("PATCH", path, { slots: [] });
      expect([empty.status, json(empty).error]).toEqual([
        400,
        expect.objectContaining({ code: "invalid_argument", reason: "empty_slots" }),
      ]);
      // The range as it is: no change, not refused.
      expect((await web("PATCH", path, { slots: [b, a] })).status).toBe(200);
      expect(await last()).toEqual(before);
      expect((await seen(token)).sort()).toEqual(["paddock", "pasture"]);

      expect((await web("PATCH", path, { slots: [a] })).status).toBe(200);
      expect(await seen(token)).toEqual(["paddock"]);

      // A list of every slot there is does not make it all: that includes the slots made later.
      expect((await v1("PATCH", `/v1/connections/${id}`, { slots: every })).status).toBe(200);
      const all = await web("PATCH", path, { slots: "all" });
      expect([all.status, json(all)]).toEqual([403, ASKED]);
      // The user session is not bound by it.
      expect((await v1("PATCH", `/v1/connections/${id}`, { slots: "all" })).status).toBe(200);
      expect((await web("PATCH", path, { slots: "all" })).status).toBe(200);

      const issued = await web("POST", "/web/connections", { name: "Shed · Agent" });
      expect([issued.status, json(issued)]).toEqual([403, ASKED]);
    },
    T,
  );

  it(
    "the user's own name through /web: filled in, changed and cleared, as /v1 then gives it; one that is no name refused",
    async () => {
      const { web, v1 } = await manager();
      const own = async () => json(await v1("GET", "/v1/tenants")).tenants[0].user_name;
      for (const [name, then] of [
        ["Robin", "Robin"],
        ["Robin of the Meadow", "Robin of the Meadow"],
        [null, undefined],
      ]) {
        const r = await web("PATCH", "/web/tenant", { user_name: name });
        expect([r.status, json(r).user_name]).toEqual([200, then]);
        const seen = await web("GET", "/web/tenants");
        expect([seen.status, json(seen).tenants[0].user_name, await own()]).toEqual([
          200,
          then,
          then,
        ]);
      }
      const bad = await web("PATCH", "/web/tenant", { user_name: "a\nb" });
      expect([bad.status, json(bad).error]).toEqual([
        400,
        expect.objectContaining({ code: "invalid_argument", param: "user_name" }),
      ]);
    },
    T,
  );

  it(
    "a connection revoked through /web: a long poll of it that waits ends 401 at its next read, and so does its next request; revoking again answers the same",
    async () => {
      const { web, v1, slot, issue, seen } = await manager();
      await slot("ridge");
      const { id, token } = await issue("Cabin · Agent");
      expect(await seen(token)).toContain("ridge");
      const counted = waits.counted();
      const waiting = send(s, {
        path: "/v1/activity?after=end&wait_ms=20000",
        headers: { authorization: `Bearer ${token}` },
      });
      await Promise.race([
        counted,
        waiting.then((r) => {
          throw new Error(`the long poll answered before it waited: ${r.status} ${r.body}`);
        }),
      ]);
      const revoked = await web("DELETE", `/web/connections/${id}`);
      expect([revoked.status, json(revoked).state]).toEqual([200, "revoked"]);
      const wrote = await v1("POST", "/v1/writes", {
        sv: 1,
        ops: [{ intent: "insert", table: "ridge_notes", set: { note: "fog" } }],
      });
      expect(wrote.status).toBe(200);
      const answered = await waiting;
      expect([answered.status, json(answered).error?.reason]).toEqual([401, "revoked"]);
      expect(await seen(token)).toEqual([401, "unauthenticated", "revoked"]);
      const again = await web("DELETE", `/web/connections/${id}`);
      expect([again.status, json(again)]).toEqual([200, json(revoked)]);
    },
    T,
  );

  it(
    "a slot removed through /web: only an empty one, by its ID; one with records is refused and stays, no deletion begun",
    async () => {
      const { web, v1, slot, last } = await manager();
      const empty = await slot("tarn");
      const full = await slot("upland");
      const wrote = await v1("POST", "/v1/writes", {
        sv: 1,
        ops: [{ intent: "insert", table: "upland_notes", set: { note: "heather" } }],
      });
      expect(wrote.status).toBe(200);
      const before = await last();
      for (const [name, reason] of [
        [full, "slot_not_empty"],
        ["tarn", expect.anything()],
      ] as const) {
        const r = await web("DELETE", `/web/slots/${name}`);
        expect([name, r.status, json(r).error]).toEqual([
          name,
          400,
          expect.objectContaining({ code: "invalid_argument", reason }),
        ]);
      }
      expect(await last()).toEqual(before);
      expect(json(await v1("GET", "/v1/deletions?kind=slot")).deletions ?? []).toEqual([]);
      const removed = await web("DELETE", `/web/slots/${empty}`);
      expect([removed.status, json(removed).name]).toEqual([200, "tarn"]);
      const left = json(await web("GET", "/web/slots")).slots.map((x: { slot: string }) => x.slot);
      expect(left).toContain("upland");
      expect(left).not.toContain("tarn");
    },
    T,
  );

  /**
   * The viewer's own client signed in, on this server as a browser is: the cookie kept, the origin
   * named. `web` sends what the client has no method for, with the same session.
   */
  const viewerClient = async () => {
    let cookie = "";
    const browser = async (input: string | URL | Request, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      const r = await send(s, {
        method,
        path: String(input),
        headers: {
          ...(init.headers as Record<string, string>),
          ...(cookie !== "" ? { cookie } : {}),
          ...(method === "GET" ? {} : { origin: VIEWER }),
        },
        ...(init.body != null ? { body: init.body as string } : {}),
      });
      if (r.headers["set-cookie"] !== undefined) cookie = cookieOf(r);
      return new Response(r.body === "" ? null : r.body, { status: r.status });
    };
    const client = new WebClient({ fetch: browser });
    const { code, verifier } = await codeFor(await login());
    const { csrf } = await client.redeem(code, verifier);
    const web = async (method: string, path: string, body?: unknown) => {
      const r = await browser(path, {
        method,
        headers: { "content-type": "application/json", "x-csrf-token": csrf },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      return { status: r.status, body: JSON.parse(await r.text()) };
    };
    return { client, web };
  };

  /** Two slots with a table of the same name, a row in each, the first slot's corrected once. */
  type Row = `r_${string}`;
  const twoSlotsOfJars = async (first: string, second: string) => {
    const v1 = async (path: string, body: unknown) => {
      const r = await send(s, {
        method: "POST",
        path,
        headers: { authorization: `Bearer ${session}`, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(r.status, r.body).toBe(200);
      return json(r);
    };
    const write = (slot: string, op: Record<string, unknown>) =>
      v1("/v1/writes", { sv: 1, ops: [{ table: `${slot}.jars`, ...op }] });
    const rows: Row[] = [];
    for (const [slot, content] of [
      [first, "plum jam"],
      [second, "honey"],
    ] as const) {
      await v1("/v1/drafts", {
        document: {
          slot,
          base_version: null,
          timezone: "UTC",
          tables: [
            {
              name: "jars",
              kind: "base",
              description: "one row per jar",
              time: { type: "none" },
              fields: [
                { name: "content", type: "text", description: "what is in it" },
                { name: "grams", type: "integer", description: "its weight" },
              ],
            },
          ],
        },
      });
      const wrote = await write(slot, { intent: "insert", set: { content, grams: 300 } });
      rows.push(wrote.ops[0].target.row);
    }
    const row = rows[0] as Row;
    const correct = async (grams: number) => {
      const read = await v1("/v1/query", { table: `${first}.jars`, row });
      return write(first, { intent: "correct", row, ver: read.rows[0].ver, set: { grams } });
    };
    await correct(320);
    return { row, correct };
  };

  it(
    "the viewer's client opens a slot, its table, a record, its history and its sources by the IDs of an address, another slot having a table of the same name",
    async () => {
      const { row } = await twoSlotsOfJars("pantry", "cabin");
      const { client } = await viewerClient();
      const slot = (await client.listSlots()).slots.find((x) => x.slot === "pantry");
      const slotId = slot?.slot_id as string;
      expect((await client.listSlots({ slot: slotId })).slots.map((x) => x.slot)).toEqual([
        "pantry",
      ]);
      const opened = await client.getTableById(slotId, slot?.tables[0]?.table_id as string);
      if (opened === undefined) throw new Error("the table is not found by its ID");
      expect([opened.table.slot, opened.table.table, opened.table.fields.length]).toEqual([
        "pantry",
        "jars",
        2,
      ]);
      const table = qualifiedTableName(opened.table);
      const contents = async (where: { field: string; op: "=" | ">"; value: string | number }[]) =>
        (await client.queryTable({ table, where })).rows.map((r) => r.values["content"]);
      expect(await contents([])).toEqual(["plum jam"]);
      expect(await contents([{ field: "grams", op: ">", value: 310 }])).toEqual(["plum jam"]);
      expect(await contents([{ field: "content", op: "=", value: "honey" }])).toEqual([]);
      const record = await client.queryTable({ table, row, detail: "detailed" });
      expect(record.rows.map((r) => r.values["grams"])).toEqual(["320"]);
      const timeline = await client.history({
        mode: "timeline",
        table,
        row,
        expand_sources: true,
      });
      expect(timeline.entries).toHaveLength(2);
      const before = await client.history({
        mode: "as_of",
        table,
        row,
        as_of: Math.min(...timeline.entries.map((e) => e.seq)),
      });
      expect(before.rows.map((r) => r.values["grams"])).toEqual(["300"]);
      const sources = JSON.stringify(timeline.entries).match(/s_[0-9A-Z]{16}/g) ?? [];
      const source = await client.getSource(sources[0] as string);
      expect(source.produced?.map((p) => p.target.table)).toEqual([table]);

      // What the pages must not send, and the answers the mock gives as they are here.
      const refusal = (p: Promise<unknown>) =>
        p.then(
          () => "answered",
          (e: WebError) => [e.status, e.code, e.reason, e.body?.error],
        );
      expect(await refusal(client.getTable(slotId, "jars"))).toEqual([
        404,
        "unknown_table",
        undefined,
        expect.objectContaining({ param: "tables/0", name: `${slotId}.jars` }),
      ]);
      expect(await refusal(client.queryTable({ table: "jars" as never }))).toEqual([
        400,
        "invalid_argument",
        "ambiguous_table",
        expect.objectContaining({
          param: "table",
          candidates: expect.arrayContaining(["pantry.jars", "cabin.jars"]),
        }),
      ]);
    },
    T,
  );

  it(
    "a privacy deletion through /web: previewed, confirmed and cancelled; a preview outdated by a write is refused with the new one, its confirm beside the preview",
    async () => {
      const { row, correct } = await twoSlotsOfJars("larder", "shed");
      const { client, web } = await viewerClient();
      const timeline = await client.history({
        mode: "timeline",
        table: "larder.jars",
        row,
        expand_sources: true,
      });
      const first = timeline.entries.reduce((a, b) => (a.seq < b.seq ? a : b));
      const source = JSON.stringify(first).match(/s_[0-9A-Z]{16}/)?.[0];
      const asked = { kind: "privacy", sources: [source] };
      const shown = await web("POST", "/web/deletions/preview", asked);
      expect([shown.status, shown.body.confirm]).toEqual([200, expect.stringMatching(/^dc_/)]);
      // This version pages no preview: `limit` is refused.
      const paged = await web("POST", "/web/deletions/preview", { ...asked, limit: 50 });
      expect([paged.status, paged.body.error]).toMatchObject([
        501,
        { code: "not_in_this_version", param: "limit" },
      ]);

      await correct(340);
      const outdated = await web("POST", "/web/deletions", { confirm: shown.body.confirm });
      expect([outdated.status, outdated.body.error]).toMatchObject([
        409,
        {
          code: "preview_outdated",
          preview: { kind: "privacy", rows: [{ after: { values: { grams: "340" } } }] },
          confirm: expect.stringMatching(/^dc_/),
          confirm_expires_at: expect.any(String),
        },
      ]);
      expect(outdated.body.error.preview).not.toHaveProperty("confirm");
      expect(outdated.body.error.confirm).not.toBe(shown.body.confirm);
      const done = await web("POST", "/web/deletions", { confirm: outdated.body.error.confirm });
      expect([done.status, done.body.deletion]).toMatchObject([
        202,
        { id: expect.stringMatching(/^pi_/), item_ver: expect.stringMatching(/^iv_/) },
      ]);
      const { id, item_ver } = done.body.deletion;
      const cancelled = await web("POST", `/web/pending/${id}/resolution`, {
        decision: "cancel",
        item_ver,
      });
      expect([cancelled.status, cancelled.body.error]).toEqual([200, undefined]);
      const kept = await client.queryTable({ table: "larder.jars", row });
      expect(kept.rows.map((r) => r.values["grams"])).toEqual(["340"]);
    },
    T,
  );

  it(
    "a public Artifact is given to anyone with its link, no session looked at; what a privacy deletion takes is gone a second after it is confirmed",
    async () => {
      const { row } = await twoSlotsOfJars("jamshelf", "honeyshelf");
      const { client, web } = await viewerClient();
      const { v1 } = await manager();
      const made = await v1("POST", "/v1/artifacts", {
        slot: "jamshelf",
        spec: {
          spec_version: 1,
          title: "Jars for everyone",
          queries: { rows: { sql: "SELECT content FROM jamshelf.jars" } },
          blocks: [{ id: "all", type: "list", query: "rows", column: "content" }],
        },
      });
      expect(made.status, made.body).toBe(200);
      const at = `/web/artifacts/${json(made).artifact.id}`;
      const { link } = (await web("POST", `${at}/link`)).body;
      const page = new URL(link);
      expect([page.origin, page.pathname]).toEqual([VIEWER, "/s/"]);
      const token = page.hash.slice("#t=".length);
      const visit = (body: unknown, headers: Record<string, string> = {}, method = "POST") =>
        send(s, {
          method,
          path: "/s/evaluate",
          // As a page without an origin sends it.
          headers: { origin: "null", "content-type": "application/json", ...headers },
          ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
        });
      const refused = async (r: Promise<Reply>) => {
        const { status, body } = await r;
        return [status, JSON.parse(body).error.code];
      };
      expect(await refused(visit({ token }))).toEqual([404, "not_found"]);
      const { acceptance } = (await web("GET", `${at}/shares`)).body;
      expect((await web("POST", `${at}/public`, { acceptance })).status).toBe(200);

      const rows = async () => {
        const r = json(await visit({ token }));
        return r.queries?.rows.rows ?? r;
      };
      // Few requests: one source address has 60 a minute.
      await expect.poll(rows, { timeout: 5_000, interval: 500 }).toEqual([["plum jam"]]);
      const shown = await visit({ token });
      expect(shown.headers).toMatchObject({
        "access-control-allow-origin": "*",
        "cache-control": "no-store",
        "x-robots-tag": "noindex",
      });
      expect(shown.headers).not.toHaveProperty("access-control-allow-credentials");
      expect(shown.headers).not.toHaveProperty("set-cookie");
      expect(json(await visit({ token, if_none_match: json(shown).etag }))).toEqual({
        not_modified: true,
        etag: json(shown).etag,
      });
      expect(await refused(visit({ token }, { authorization: "Bearer x" }))).toEqual([
        400,
        "invalid_argument",
      ]);
      expect(await refused(visit({ token, share: "sh_x" }))).toEqual([400, "invalid_argument"]);
      expect(await refused(visit({ token: "wrong" }))).toEqual([404, "not_found"]);
      expect((await visit({}, {}, "GET")).status).toBe(405);
      // What a browser asks before a page without an origin sends JSON; and a refusal can be read.
      const asked = await visit(
        {},
        {
          "access-control-request-method": "POST",
          "access-control-request-headers": "content-type",
        },
        "OPTIONS",
      );
      expect([asked.status, asked.headers["access-control-allow-headers"]]).toEqual([
        204,
        "Content-Type",
      ]);
      for (const r of [asked, await visit({ token: "wrong" })]) {
        expect(r.headers["access-control-allow-origin"]).toBe("*");
        expect(r.headers).not.toHaveProperty("access-control-allow-credentials");
      }
      // The service origin has no such path.
      expect(
        (await send(s, { method: "POST", path: "/s/evaluate", host: SERVICE_HOST })).status,
      ).toBe(404);

      const timeline = await client.history({
        mode: "timeline",
        table: "jamshelf.jars",
        row,
        expand_sources: true,
      });
      // The insert's: the correction after it did not touch what is shown.
      const first = timeline.entries.reduce((a, b) => (a.seq < b.seq ? a : b));
      const source = JSON.stringify(first).match(/s_[0-9A-Z]{16}/)?.[0];
      const { confirm } = (
        await web("POST", "/web/deletions/preview", { kind: "privacy", sources: [source] })
      ).body;
      expect((await web("POST", "/web/deletions", { confirm })).status).toBe(202);
      // The row stands on the correction's own source; what the insert said is gone from it.
      await expect.poll(rows, { timeout: 3_000, interval: 500 }).toEqual([[null]]);
      const visits = logged.filter((l) => l["route"] === "public_evaluate");
      expect(visits.length).toBeGreaterThan(0);
      expect(JSON.stringify(logged)).not.toContain(token);
    },
    T,
  );

  it(
    "every request of the viewer's client that is not a plain read is one the service takes: sent by the client itself, whose bodies a test that writes its own does not see",
    async () => {
      const { row } = await twoSlotsOfJars("cellarium", "loft");
      const { client: signedInClient } = await viewerClient();
      const called = new Set<string>();
      const client = new Proxy(signedInClient, {
        get: (on, name) => {
          const f = Reflect.get(on, name);
          if (typeof f !== "function") return f;
          return (...a: unknown[]) => {
            called.add(String(name));
            return f.apply(on, a);
          };
        },
      });
      const { v1, slot, issue } = await manager();
      // What other tests left waiting counts towards how many may wait.
      expect((await v1("POST", "/v1/confirmations/reject")).status).toBe(200);
      /** The refusal's code and reason: what each is refused for, never its form. */
      const refusal = (p: Promise<unknown>) =>
        p.then(
          () => "answered",
          (e: WebError) => [e.code, e.reason, e.body?.error?.message],
        );
      const ASKED = ["reverification_required", undefined, expect.any(String)];

      // Artifacts.
      const spec = (title: string) => ({
        spec_version: 1,
        title,
        queries: { rows: { sql: "SELECT content FROM cellarium.jars" } },
        blocks: [{ id: "all", type: "list", query: "rows", column: "content" }],
      });
      const made = await v1("POST", "/v1/artifacts", { slot: "cellarium", spec: spec("Jars") });
      expect(made.status, made.body).toBe(200);
      const { id } = json(made).artifact;
      const rev = async () => (await client.getArtifact(id)).artifact.rev_token;
      const seen = await client.evaluateArtifact(id, { params: {} });
      expect(seen).toMatchObject({ queries: { rows: { rows: [["plum jam"]] } } });
      const patch = [{ op: "replace", path: "/title", value: "Jars, renamed" }] as const;
      await client.updateArtifact(id, { base_rev: await rev(), patch: [...patch] });
      await client.restoreArtifact(id, { base_rev: await rev(), to_rev: 1 });
      expect((await client.getArtifact(id)).artifact.title).toBe("Jars");

      // Sharing: what names nothing is not found.
      expect(await client.unshare(id, `sh_${"0".repeat(16)}`).catch((e: WebError) => e.code)).toBe(
        "not_found",
      );
      // Opening asks the control database's clock, which is not this server's.
      await store.write((tx) =>
        tx.query(
          `UPDATE web_sessions SET established_at = '2098-12-31T00:00:00.000Z',
             expires_at = '2099-01-01T00:00:00.000Z'`,
        ),
      );
      // Added by an address, as whoever signed in with a verified one; seen before, and resumed after
      // what it gives changed. An external login gives the address: here it is written.
      await store.write((tx) => tx.query("UPDATE web_sessions SET email = 'robin@example.com'"));
      const acceptance = async () => (await client.listShares(id)).acceptance as string;
      const ann = await client.share(id, { email: "ann@example.com" }, await acceptance());
      expect(ann).toMatchObject({ state: "not_opened", email: "ann@example.com" });
      expect(await client.previewShare(id, new AbortController().signal)).toMatchObject({
        queries: { rows: { rows: [["plum jam"]] } },
      });
      const narrower = "SELECT content FROM cellarium.jars WHERE content <> 'none'";
      const saved = await v1("PATCH", `/v1/artifacts/${id}`, {
        base_rev: await rev(),
        patch: [{ op: "replace", path: "/queries/rows/sql", value: narrower }],
      });
      expect(saved.status, saved.body).toBe(200);
      const [paused] = (await client.listShares(id)).shares;
      expect(paused).toMatchObject({ share: ann.share, state: "paused" });
      expect(
        await client.share(id, { share: ann.share }, paused?.acceptance as string),
      ).toMatchObject({ share: ann.share, state: "not_opened" });
      // Anyone with the link, and not any more; another link.
      expect(await client.publish(id, await acceptance())).toMatchObject({ state: "active" });
      expect((await client.listShares(id)).access).toBe("anyone");
      expect(await client.unpublish(id)).toEqual({ unpublished: true });
      expect((await client.listShares(id)).access).toBe("added");
      const first = await client.artifactLink(id);
      const another = await client.resetLink(id);
      const link = "link" in another ? another.link : undefined;
      expect(link).not.toBe("link" in first ? first.link : undefined);
      expect(await client.unshare(id, ann.share)).toMatchObject({ withdrawn: true });
      // Opened by the owner, their own; by a share or a token that names nothing, not found.
      const own = new URL(link as string).hash.slice("#t=".length);
      expect(await client.openShared({ token: own })).toEqual({ own: id });
      for (const x of [{ token: "none" }, { share: `sh_${"0".repeat(16)}` }])
        expect((await refusal(client.openShared(x))).slice(0, 2)).toEqual(["not_found", "share"]);
      // The sandboxed page's: a credential that is none is told so, for it to get another.
      const bad = await send(s, {
        method: "POST",
        path: "/s/shared/evaluate",
        headers: { origin: "null", "content-type": "application/json" },
        body: JSON.stringify({ view: "none" }),
      });
      expect([bad.status, json(bad).error.reason]).toEqual([401, "view_expired"]);
      expect(bad.headers).toMatchObject({ "access-control-allow-origin": "*" });
      expect(bad.headers).not.toHaveProperty("www-authenticate");
      expect(JSON.stringify(logged)).not.toContain(own);
      expect(await client.setOwnName("Robin")).toEqual({ name: "Robin" });
      expect(await client.setOwnName(null)).toEqual({ name: undefined });
      await client.deleteArtifact(id, await rev());

      // Connections, a policy, an export, a slot.
      expect(await refusal(client.issueConnection({ name: "Shed" }, "all-issue"))).toEqual(ASKED);
      const agent = await issue("Loft · Agent");
      expect((await client.updateConnection(agent.id, { name: "Loft" })).name).toBe("Loft");
      await client.revokeConnection(agent.id);
      expect(
        await refusal(client.setPolicy("loft", { undo_revoke_others: "apply" }, "all-policy")),
      ).toEqual(ASKED);
      expect(await refusal(client.exportAll("all-export"))).toEqual(ASKED);
      await client.removeSlot(await slot("attic"));

      // Records, and a deletion previewed, confirmed and cancelled.
      const table = "cellarium.jars";
      expect((await client.queryTable({ table, row })).rows).toHaveLength(1);
      const timeline = await client.history({ mode: "timeline", table, row, expand_sources: true });
      const source = JSON.stringify(timeline.entries).match(/s_[0-9A-Z]{16}/)?.[0] as `s_${string}`;
      const preview = await client.previewPrivacyDeletion({ sources: [source] });
      const { deletion } = await client.confirmPrivacyDeletion(preview.confirm);
      await client.resolvePendingItem(deletion.id, { decision: "cancel" });

      await client.logout();
      // `redeem` made the session. The rest send a GET with a query: one added to the client is
      // called above, or named here.
      const reads = [
        "artifactHealth",
        "fresh",
        "getActivity",
        "getActivityTables",
        "getConfirmation",
        "getPendingItem",
        "getPolicy",
        "getSource",
        "getTable",
        "getTableById",
        "getTables",
        "listArtifacts",
        "listConnections",
        "listPending",
        "listReads",
        "listShared",
        "listSlots",
        "ownName",
        "readSession",
        "resolveTableById",
      ];
      const all = Object.entries(Object.getOwnPropertyDescriptors(WebClient.prototype))
        .filter(([name, d]) => name !== "constructor" && typeof d.value === "function")
        .map(([name]) => name);
      expect(
        all.filter((x) => !called.has(x) && x !== "redeem").sort(),
        "a method of the client neither called here nor known to be a read",
      ).toEqual(reads);
    },
    T,
  );

  it(
    "activity through /web still notes the moment the user last called it (activity_last_seen)",
    async () => {
      const w = await signedIn();
      const r = await send(s, { path: "/web/activity?after=end", headers: { cookie: w.cookie } });
      expect(r.status).toBe(200);
      const seen = async () =>
        (
          await (tenantStores[tenantStores.length - 1] as Store).read((tx) =>
            tx.query<{ at: string }>("SELECT at FROM activity_last_seen WHERE actor = $1", [user]),
          )
        ).rows[0]?.at;
      // Noted once answered, without holding the answer for it.
      for (let i = 0; i < 50 && (await seen()) === undefined; i++)
        await new Promise((x) => setTimeout(x, 20));
      expect(await seen()).toBe(NOW);
    },
    T,
  );

  it(
    "a session's end moves with a request of its page, and not with one without the token, or one an open page makes by itself",
    async () => {
      const w = await signedIn();
      const hash = createHash("sha256")
        .update(w.cookie.split("=")[1] as string)
        .digest("hex");
      const OLD = "2026-12-24T09:00:00.000Z";
      const RENEWED = "2027-01-13T09:00:00.000Z";
      const set = (established: string, expires: string) =>
        store.write((tx) =>
          tx.query(
            "UPDATE web_sessions SET established_at = $2, expires_at = $3 WHERE token_hash = $1",
            [hash, established, expires],
          ),
        );
      const end = async () =>
        (
          await store.read((tx) =>
            tx.query<{ expires_at: string }>(
              "SELECT expires_at FROM web_sessions WHERE token_hash = $1",
              [hash],
            ),
          )
        ).rows[0]?.expires_at;
      const ask = async (method: string, path: string, headers: Record<string, string> = {}) => {
        await set("2026-12-01T09:00:00.000Z", OLD);
        const r = await send(s, {
          method,
          path,
          headers: { cookie: w.cookie, origin: VIEWER, ...headers },
        });
        expect(r.headers["set-cookie"], path).toBeUndefined();
        return [r.status, await end()];
      };
      const token = { "x-csrf-token": w.csrf };
      expect(await ask("GET", "/web/slots", token)).toEqual([200, RENEWED]);
      expect(await ask("GET", "/web/slots")).toEqual([200, OLD]);
      expect(await ask("GET", "/web/slots", { "x-csrf-token": "k0.no" })).toEqual([
        expect.any(Number),
        OLD,
      ]);
      expect(await ask("GET", "/web/session", token)).toEqual([200, OLD]);
      for (const wait of ["", "&wait_ms=1"])
        expect(await ask("GET", `/web/activity?after=end${wait}`, token)).toEqual([200, OLD]);
      expect(await ask("GET", `/web/confirmations/cf_${"0".repeat(32)}`, token)).toEqual([
        expect.any(Number),
        OLD,
      ]);
      expect(await ask("GET", "/web/no-such-thing", token)).toEqual([404, OLD]);

      // Not past 180 days; a disabled account's is refused, and not moved.
      await set("2026-06-27T09:00:00.000Z", "2026-12-20T09:00:00.000Z");
      const slots = () => send(s, { path: "/web/slots", headers: { cookie: w.cookie, ...token } });
      expect((await slots()).status).toBe(200);
      expect(await end()).toBe("2026-12-24T09:00:00.000Z");
      const state = (to: string) =>
        store.write((tx) => tx.query("UPDATE accounts SET state = $2 WHERE id = $1", [user, to]));
      await set("2026-12-01T09:00:00.000Z", OLD);
      await state("disabled");
      const off = await slots();
      await state("active");
      expect([off.status, json(off).error.reason, await end()]).toEqual([
        401,
        "account_disabled",
        OLD,
      ]);

      // Expired is told from voided, and from no cookie.
      await set("2026-12-01T09:00:00.000Z", NOW);
      const why = async (headers: Record<string, string>) => {
        const r = await send(s, { path: "/web/session", headers });
        return [r.status, json(r).error.reason];
      };
      expect(await why({ cookie: w.cookie })).toEqual([401, "expired"]);
      // Signed out of all the same: the cookie cleared, and no tab told `expired` any more.
      const out = (headers: Record<string, string>) =>
        send(s, {
          method: "POST",
          path: "/web/logout",
          headers: { cookie: w.cookie, origin: VIEWER, ...headers },
        });
      expect((await out({})).status).toBe(401);
      expect((await out({ ...token, origin: "https://elsewhere.example" })).status).toBe(403);
      expect(await end()).toBe(NOW);
      const left = await out(token);
      expect(left.status).toBe(204);
      expect((left.headers["set-cookie"] as string[])[0]).toMatch(
        /^__Host-saveslot-web=; .*Max-Age=0/,
      );
      expect(await why({ cookie: w.cookie })).toEqual([401, "invalid"]);
      expect(await why({})).toEqual([401, "missing"]);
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

describe("the web viewer on, without its files", () => {
  it(
    "the start is refused before anything is served",
    async () => {
      const store = tmp.track(
        "a control database",
        await testBackend().open({ kind: "pglite", dir: join(root, "nofiles") }, { create: true }),
      );
      await initControlPlane(store);
      await initOAuthTables(store);
      await initLocalAccounts(store);
      await initWebTables(store);
      const cfg = config({ web: { origin: VIEWER } });
      await CursorKeys.createFile(cfg.handleKeyFile);
      let opened = 0;
      // No directory, and a directory without the entry page.
      const empty = join(root, "empty-viewer");
      mkdirSync(empty, { recursive: true });
      for (const missing of [join(root, "no-such-viewer"), empty]) {
        await expect(
          startServer({
            config: cfg,
            version: "0.0.0-test",
            openControl: async () => {
              opened++;
              return {
                read: store.read.bind(store),
                write: store.write.bind(store),
                close: async () => {},
                onLost: () => {},
              };
            },
            backend: tenants().backend as never,
            now: () => NOW,
            webFiles: missing,
          }),
        ).rejects.toMatchObject({ name: "WebFilesMissing", dir: missing });
      }
      // Refused before the control database was opened: nothing of it read or written.
      expect(opened).toBe(0);
    },
    T,
  );
});

describe("the web viewer on, its files there, its tables not made", () => {
  it(
    "the start is refused: run server init first",
    async () => {
      const store = tmp.track(
        "a control database",
        await testBackend().open({ kind: "pglite", dir: join(root, "notables") }, { create: true }),
      );
      await initControlPlane(store);
      await initOAuthTables(store);
      await initLocalAccounts(store);
      const cfg = config({ web: { origin: VIEWER } });
      await CursorKeys.createFile(cfg.handleKeyFile);
      await expect(
        startServer({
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
          webFiles: VIEWER_FILES,
        }),
      ).rejects.toMatchObject({
        name: "ServerStartRefused",
        set: "web",
        reason: "not_initialized",
      });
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
      // Its own Artifact address: the deployment's front end, the viewer off.
      // And an alias host, held to the token API with the viewer off as well (01-origins §1).
      const cfg = config({
        artifactUrl: "https://app.saveslot.example/a/{id}",
        apiAliases: [ALIAS],
      });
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
        // Off, as before: Host is not looked at, never 421, and /web/… is 404 on any host.
        for (const host of [SERVICE_HOST, VIEWER_HOST, "elsewhere.example"]) {
          expect((await send(s, { path: "/web/session", host })).status, host).toBe(404);
          expect((await send(s, { path: "/oauth/authorize", host })).status, host).not.toBe(421);
          expect((await send(s, { path: "/health", host })).status, host).toBe(200);
          expect((await send(s, { path: "/v1/slots", host })).status, host).toBe(401);
        }
        expect(
          (await send(s, { path: `/oauth/web?code_challenge=${pkce().challenge}` })).status,
        ).toBe(404);
        // An alias host: the token API only, the viewer off as on; no page, no login form cookie.
        expect((await send(s, { path: "/v1/slots", host: ALIAS })).status).toBe(401);
        expect((await send(s, { path: "/health", host: ALIAS })).status).toBe(200);
        for (const path of [
          "/oauth/authorize",
          "/account/login",
          "/.well-known/oauth-authorization-server",
          "/mcp",
          "/web/session",
          "/",
        ]) {
          for (const host of [ALIAS, `${ALIAS}.`]) {
            const r = await send(s, { path, host });
            expect([r.status, r.headers["set-cookie"]], `${host}${path}`).toEqual([421, undefined]);
          }
        }
        // Two Host headers: not looked at either, as before.
        expect(
          await raw(
            s,
            `GET /health HTTP/1.1\r\nHost: ${SERVICE_HOST}\r\nHost: ${VIEWER_HOST}\r\nConnection: close\r\n\r\n`,
          ),
        ).toBe(200);
        expect(
          await raw(
            s,
            `GET /v1/slots HTTP/1.1\r\nHost: ${SERVICE_HOST}\r\nHost: ${VIEWER_HOST}\r\nConnection: close\r\n\r\n`,
          ),
        ).toBe(401);
        // The Artifact address is one of the settings every process shares, the viewer off too.
        const recorded = await store.read(
          async (tx) =>
            (
              await tx.query<{ value: string }>(
                "SELECT value FROM control_meta WHERE key = 'config_fingerprint'",
              )
            ).rows[0]?.value,
        );
        const items = (JSON.parse(recorded as string) as { items: Record<string, string> }).items;
        const sha = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
        expect([items["artifact_url"], items["web"]]).toEqual([
          sha("https://app.saveslot.example/a/{id}"),
          sha("off"),
        ]);
      } finally {
        await s.close();
      }
    },
    T,
  );
});
