// The web viewer's local access, against a running service (13-web-viewer/03-local-access):
// `POST /v1/web/open` on the unix socket, the user session's only; the loopback listener it opens,
// which serves the viewer's files and `/web/…` only, to the three loopback forms with its own port;
// the one-time code redeemed once for a short-lived token in `X-Web-Session`; and the service log,
// which has when and how a redemption ended, never a code or a token.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VIEWER_CONTENT_SECURITY_POLICY } from "@fluxvita/saveslot-server";
import { initLocalHome, sessionFile } from "@fluxvita/saveslot-service";
import { osFileLock } from "@fluxvita/saveslot-store-pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../store-pglite/src/testing/test-backend.fixture.ts";
import { httpRequest, type Reply } from "./http-driver.fixture.ts";
import { type RunningService, runService, socketFile } from "./service.ts";

const T = 60_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-local-web-"));
const home = join(root, "home");
const files = join(root, "web");
const lines: string[] = [];
let service: RunningService;
let session = "";
/** Everything secret the tests saw: none may be in the log. */
const secrets: string[] = [];

const http = (o: Parameters<typeof httpRequest>[1]) => httpRequest(home, o);
const body = (r: Reply) => JSON.parse(r.body) as Record<string, unknown>;
const err = (r: Reply) => body(r)["error"] as Record<string, unknown>;

/** The viewer's address from `POST /v1/web/open`, its port and its code. */
async function open(path?: string): Promise<{ port: number; code: string; reply: Reply }> {
  const reply = await http({
    method: "POST",
    path: "/v1/web/open",
    token: session,
    body: JSON.stringify(path !== undefined ? { path } : {}),
  });
  expect(reply.status).toBe(200);
  const url = new URL(body(reply)["url"] as string);
  const code = new URLSearchParams(url.hash.slice(1)).get("code") ?? "";
  secrets.push(code);
  return { port: Number(url.port), code, reply };
}

/** One request to the loopback listener at `port`, `Host` as given or its own. */
const loop = (port: number, o: Parameters<typeof httpRequest>[1]) =>
  httpRequest(
    { host: "127.0.0.1", port },
    { ...o, headers: { host: `127.0.0.1:${port}`, ...(o.headers ?? {}) } },
  );

/** Redeems `code` from the listener's own origin. */
const redeem = (port: number, code: string, origin = `http://127.0.0.1:${port}`) =>
  loop(port, {
    method: "POST",
    path: "/web/session",
    headers: { origin },
    body: JSON.stringify({ code }),
  });

/** Writes `text` on a raw connection; the status line of what comes back. */
const raw = (port: number, text: string) =>
  new Promise<string>((resolve, reject) => {
    const c = connect(port, "127.0.0.1");
    let got = "";
    c.on("data", (d) => {
      got += d.toString("latin1");
    });
    c.on("close", () => resolve(got.split("\r\n")[0] ?? ""));
    c.on("error", reject);
    c.write(text);
  });

beforeAll(async () => {
  mkdirSync(join(files, "assets"), { recursive: true });
  mkdirSync(join(files, ".vite"));
  writeFileSync(join(files, "index.html"), "<!doctype html><title>viewer</title>");
  writeFileSync(join(files, "assets", "index-Ab12Cd34.js"), "export {};");
  writeFileSync(
    join(files, ".vite", "manifest.json"),
    JSON.stringify({ "index.html": { file: "assets/index-Ab12Cd34.js", isEntry: true } }),
  );
  await initLocalHome({
    home,
    backend: testBackend(),
    lock: osFileLock,
    now: new Date().toISOString(),
  });
  session = readFileSync(sessionFile(home), "utf8").trim();
  service = await runService({
    home,
    version: "t",
    signals: false,
    webFiles: files,
    log: (l) => lines.push(l),
  });
  expect(service.state).toBe("ready");
}, T);
afterAll(async () => {
  await service?.stop();
  rmSync(root, { recursive: true, force: true });
}, T);

describe("POST /v1/web/open (05-surfaces §15)", () => {
  it(
    "the user session: the address on 127.0.0.1 with the path and a code after #, valid 60 seconds",
    async () => {
      const before = Date.now();
      const { port, code, reply } = await open("/artifacts/ar_1");
      const url = body(reply)["url"] as string;
      expect(url).toBe(`http://127.0.0.1:${port}/artifacts/ar_1#code=${code}`);
      expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/);
      const left = Date.parse(body(reply)["expires_at"] as string) - before;
      expect(left).toBeGreaterThan(55_000);
      expect(left).toBeLessThanOrEqual(61_000);
    },
    T,
  );

  it("a second call: the same listener, a new code", async () => {
    const a = await open();
    const b = await open();
    expect(b.port).toBe(a.port);
    expect(b.code).not.toBe(a.code);
  });

  it("an app's token: insufficient_scope, and no code made for it", async () => {
    const issued = body(
      await http({
        method: "POST",
        path: "/v1/connections",
        token: session,
        body: JSON.stringify({ name: "web open" }),
      }),
    ) as { token: string };
    const r = await http({
      method: "POST",
      path: "/v1/web/open",
      token: issued.token,
      body: "{}",
    });
    expect([r.status, err(r)["code"], err(r)["required_scope"]]).toEqual([
      403,
      "insufficient_scope",
      "user_session",
    ]);
    expect(r.body).not.toContain("#code=");
  });

  it.each([
    ["no leading slash", "artifacts"],
    ["another host", "//evil.example/x"],
    ["a backslash", "/\\evil.example"],
    ["a fragment", "/a#code=x"],
    ["a control character", "/a\nb"],
    ["a scheme", "http://evil.example/"],
    ["too long", `/${"a".repeat(2048)}`],
    ["not a string", 1],
    // Sent escaped in the JSON (JSON.stringify writes a lone surrogate as \uXXXX).
    ["a lone high surrogate, not well-formed text", "/a\ud800"],
    ["a lone low surrogate, not well-formed text", "/a\udc00b"],
  ])(
    "a path that is not one on the viewer origin (%s): invalid_argument, path",
    async (_, path) => {
      const r = await http({
        method: "POST",
        path: "/v1/web/open",
        token: session,
        body: JSON.stringify({ path }),
      });
      expect([r.status, err(r)["code"], err(r)["param"]]).toEqual([
        400,
        "invalid_argument",
        "path",
      ]);
    },
  );

  it("not through /web: no such route there", async () => {
    const { port, code } = await open();
    const token = body(await redeem(port, code))["token"] as string;
    secrets.push(token);
    const r = await loop(port, {
      method: "POST",
      path: "/web/web/open",
      headers: { origin: `http://127.0.0.1:${port}`, "x-web-session": token },
      body: "{}",
    });
    expect(r.status).not.toBe(200);
    expect(r.body).not.toContain("#code=");
  });
});

describe("the loopback listener (03-local-access §1)", () => {
  it.each([
    ["127.0.0.1", (p: number) => `127.0.0.1:${p}`],
    ["[::1]", (p: number) => `[::1]:${p}`],
    ["localhost", (p: number) => `localhost:${p}`],
    ["LOCALHOST, in any case", (p: number) => `LOCALHOST:${p}`],
  ])(
    "Host %s with its port: the entry page, with the viewer's headers and no CORS",
    async (_, host) => {
      const { port } = await open();
      const r = await loop(port, { method: "GET", path: "/", headers: { host: host(port) } });
      expect(r.status).toBe(200);
      expect(r.body).toContain("<title>viewer</title>");
      expect(r.headers["content-security-policy"]).toBe(VIEWER_CONTENT_SECURITY_POLICY);
      expect(r.headers["x-content-type-options"]).toBe("nosniff");
      expect(r.headers["referrer-policy"]).toBe("same-origin");
      expect(r.headers["cross-origin-opener-policy"]).toBe("same-origin");
      expect(r.headers["access-control-allow-origin"]).toBeUndefined();
      expect(r.headers["keep-alive"]).toBe("timeout=80");
    },
  );

  it("listens on ::1 at the same port too, where this machine has it", async () => {
    const { port } = await open();
    const has6 = await new Promise<boolean>((resolve) => {
      const probe = createServer();
      probe.once("error", () => resolve(false));
      probe.listen(0, "::1", () => probe.close(() => resolve(true)));
    });
    if (!has6) return;
    const r = await httpRequest(
      { host: "::1", port },
      { method: "GET", path: "/", headers: { host: `[::1]:${port}` } },
    );
    expect(r.status).toBe(200);
  });

  it("a file the manifest names is immutable", async () => {
    const { port } = await open();
    const r = await loop(port, { method: "GET", path: "/assets/index-Ab12Cd34.js" });
    expect([r.status, r.headers["cache-control"]]).toEqual([
      200,
      "public, max-age=31536000, immutable",
    ]);
  });

  it.each([
    ["another port", (p: number) => `127.0.0.1:${p + 1}`],
    ["no port", () => "127.0.0.1"],
    ["a rebound name", (p: number) => `evil.example:${p}`],
    ["the service's own name", (p: number) => `saveslot.local:${p}`],
  ])("Host with %s: 421", async (_, host) => {
    const { port } = await open();
    const r = await loop(port, { method: "GET", path: "/", headers: { host: host(port) } });
    expect(r.status).toBe(421);
    const w = await loop(port, {
      method: "GET",
      path: "/web/session",
      headers: { host: host(port) },
    });
    expect(w.status).toBe(421);
  });

  it("two Host headers: 400; no Host (HTTP/1.0): 421", async () => {
    const { port } = await open();
    expect(
      await raw(
        port,
        `GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nhost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`,
      ),
    ).toBe("HTTP/1.1 400 Bad Request");
    expect(await raw(port, "GET / HTTP/1.0\r\n\r\n")).toBe("HTTP/1.1 421 Misdirected Request");
  });

  it("an absolute-form target: its authority is the host compared, not Host; another scheme or user information: 400", async () => {
    const { port } = await open();
    const get = (t: string, host: string) =>
      raw(port, `GET ${t} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`);
    // A rebound name in the target, the listener's own in Host: misdirected.
    expect(await get("http://evil.example/", `127.0.0.1:${port}`)).toBe(
      "HTTP/1.1 421 Misdirected Request",
    );
    // The listener's own in the target, another name in Host: answered as its own.
    expect(await get(`http://127.0.0.1:${port}/`, "evil.example")).toBe(
      await raw(port, `GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`),
    );
    // Origin form: a path that begins `//` is a path no route has, never read as a host.
    for (const t of [
      "//x:99999/",
      "//evil.example/",
      `//127.0.0.1:${port}/`,
      // One whose tail is the viewer's API: still not found.
      "//evil.example/web/session",
    ])
      expect(await get(t, `127.0.0.1:${port}`), t).toBe("HTTP/1.1 404 Not Found");
    expect(await get("*", `127.0.0.1:${port}`)).toBe("HTTP/1.1 400 Bad Request");
    // Compared as written, as Host is: another spelling of the address is not one of its three.
    expect(await get(`http://127.1:${port}/`, `127.0.0.1:${port}`)).toBe(
      "HTTP/1.1 421 Misdirected Request",
    );
    for (const t of [
      `ftp://127.0.0.1:${port}/`,
      `http://u@127.0.0.1:${port}/`,
      `http://@127.0.0.1:${port}/`,
      `http:///127.0.0.1:${port}/`,
      `http://127.0.0.1:65536/`,
    ])
      expect(await get(t, `127.0.0.1:${port}`), t).toBe("HTTP/1.1 400 Bad Request");
  });

  it("an Origin not its own: 403 origin_mismatch, a GET too", async () => {
    const { port } = await open();
    for (const origin of [
      "http://evil.example",
      `http://127.0.0.1:${port + 1}`,
      `https://127.0.0.1:${port}`,
      "null",
    ]) {
      const r = await loop(port, { method: "GET", path: "/", headers: { origin } });
      expect([origin, r.status, err(r)["code"]]).toEqual([origin, 403, "origin_mismatch"]);
      expect(r.headers["access-control-allow-origin"]).toBeUndefined();
    }
  });

  it.each([
    ["GET", "/v1/slots"],
    ["POST", "/v1/web/open"],
    ["POST", "/mcp"],
    ["GET", "/health"],
  ])("%s %s is the unix socket's: 404 here, with the user session too", async (method, path) => {
    const { port } = await open();
    const r = await loop(port, {
      method,
      path,
      token: session,
      headers: { origin: `http://127.0.0.1:${port}` },
      ...(method === "POST" ? { body: "{}" } : {}),
    });
    expect([r.status, r.body]).toEqual([404, ""]);
  });

  it("on the unix socket, /web is no route", async () => {
    const r = await http({ method: "GET", path: "/web/session", token: session });
    expect(r.status).toBe(404);
  });
});

describe("the one-time code and the short-lived token (03-local-access §2)", () => {
  it(
    "redeemed from its origin: {session, token}, mode local, no cookie; the token then serves /web",
    async () => {
      const { port, code } = await open();
      const r = await redeem(port, code);
      expect(r.status).toBe(200);
      expect(r.headers["set-cookie"]).toBeUndefined();
      expect(r.headers["cache-control"]).toBe("no-store");
      const got = body(r) as {
        session: Record<string, unknown> & { user: { id: string; name: string } };
        token: string;
      };
      secrets.push(got.token);
      expect(got.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(got.session["mode"]).toBe("local");
      expect(got.session["csrf"]).toBeUndefined();
      expect(got.session["features"]).toEqual([]);
      expect(got.session["version"]).toBe("t");
      expect(got.session.user.id).toMatch(/^u_/);
      expect(got.session.user.name).not.toBe("");
      const left = Date.parse(got.session["expires_at"] as string) - Date.now();
      expect(left).toBeGreaterThan(12 * 3600_000 - 60_000);
      expect(left).toBeLessThanOrEqual(12 * 3600_000);
      const me = await loop(port, {
        method: "GET",
        path: "/web/session",
        headers: { "x-web-session": got.token },
      });
      expect([me.status, body(me)["mode"]]).toEqual([200, "local"]);
      // `/web/…` answers carry the viewer's headers, and its own (01-origins §3).
      expect(me.headers["content-security-policy"]).toBe(VIEWER_CONTENT_SECURITY_POLICY);
      expect(me.headers["x-content-type-options"]).toBe("nosniff");
      expect(me.headers["cross-origin-opener-policy"]).toBe("same-origin");
      expect(me.headers["cache-control"]).toBe("no-store");
      expect(me.headers["cross-origin-resource-policy"]).toBe("same-origin");
      expect(me.headers["access-control-allow-origin"]).toBeUndefined();
      const list = await loop(port, {
        method: "GET",
        path: "/web/artifacts",
        headers: { "x-web-session": got.token },
      });
      expect(list.status).toBe(200);
      expect(list.headers["saveslot-call"]).toBeUndefined();
    },
    T,
  );

  it("without Origin, or from another origin: 403 origin_mismatch, the code still good", async () => {
    const { port, code } = await open();
    const none = await loop(port, {
      method: "POST",
      path: "/web/session",
      body: JSON.stringify({ code }),
    });
    expect([none.status, err(none)["code"]]).toEqual([403, "origin_mismatch"]);
    const other = await redeem(port, code, "http://evil.example");
    expect([other.status, err(other)["code"]]).toEqual([403, "origin_mismatch"]);
    const r = await redeem(port, code, `http://localhost:${port}`);
    expect(r.status).toBe(200);
    secrets.push(body(r)["token"] as string);
  });

  it("redeemed again: code_used, and the token the first gave is voided", async () => {
    const { port, code } = await open();
    const first = body(await redeem(port, code))["token"] as string;
    secrets.push(first);
    const again = await redeem(port, code);
    expect([again.status, err(again)["code"]]).toEqual([400, "code_used"]);
    const me = await loop(port, {
      method: "GET",
      path: "/web/session",
      headers: { "x-web-session": first },
    });
    expect([me.status, err(me)["code"]]).toEqual([401, "unauthenticated"]);
  });

  it("an unknown code: code_invalid, unknown", async () => {
    const { port } = await open();
    const r = await redeem(port, "A".repeat(43));
    expect([r.status, err(r)["code"], err(r)["reason"]]).toEqual([400, "code_invalid", "unknown"]);
    const none = await loop(port, {
      method: "POST",
      path: "/web/session",
      headers: { origin: `http://127.0.0.1:${port}` },
      body: "{}",
    });
    expect([none.status, err(none)["code"]]).toEqual([400, "code_invalid"]);
  });

  it("no token, a wrong one, or Authorization: 401 with no login", async () => {
    const { port, code } = await open();
    const token = body(await redeem(port, code))["token"] as string;
    secrets.push(token);
    for (const headers of [
      {},
      { "x-web-session": "B".repeat(43) },
      { authorization: `Bearer ${session}` },
      { authorization: `Bearer ${session}`, "x-web-session": token },
      { cookie: `__Host-saveslot-web=${token}` },
    ]) {
      const r = await loop(port, { method: "GET", path: "/web/session", headers });
      expect([r.status, err(r)["code"], body(r)["login"]]).toEqual([
        401,
        "unauthenticated",
        undefined,
      ]);
    }
  });

  it("a non-GET with the token needs Origin too", async () => {
    const { port, code } = await open();
    const token = body(await redeem(port, code))["token"] as string;
    secrets.push(token);
    const r = await loop(port, {
      method: "POST",
      path: "/web/logout",
      headers: { "x-web-session": token },
    });
    expect([r.status, err(r)["code"]]).toEqual([403, "origin_mismatch"]);
  });

  it("activity on the short-lived token: the feed, read only (02-sessions «Refreshing with the data»)", async () => {
    const { port, code } = await open();
    const token = body(await redeem(port, code))["token"] as string;
    secrets.push(token);
    const r = await loop(port, {
      method: "GET",
      path: "/web/activity?after=end",
      headers: { "x-web-session": token },
    });
    expect(r.status).toBe(200);
    expect(body(r)).toMatchObject({ mode: "feed", restore_count: 0 });
  });

  it(
    "the read audit on the short-lived token writes the reads another session has just buffered, and lists them",
    async () => {
      const { port, code } = await open();
      const token = body(await redeem(port, code))["token"] as string;
      secrets.push(token);
      const v1 = (method: string, path: string, b?: unknown) =>
        http({
          method,
          path,
          token: session,
          ...(b !== undefined ? { body: JSON.stringify(b) } : {}),
        });
      // The read audit as the web session lists it: not a read of its own, but the flush it asks
      // for is everyone's, so a read buffered a moment ago is in it.
      const listed = async () => {
        const r = await loop(port, {
          method: "GET",
          path: "/web/reads?limit=200",
          headers: { "x-web-session": token },
        });
        expect(r.status).toBe(200);
        return (body(r)["reads"] as unknown[]).length;
      };
      const drafted = await v1("POST", "/v1/drafts", {
        document: {
          slot: "larder",
          base_version: null,
          timezone: "UTC",
          tables: [
            {
              name: "shelves",
              kind: "base",
              description: "one row per shelf",
              time: { type: "none" },
              fields: [{ name: "label", type: "text", description: "its label" }],
            },
          ],
        },
      });
      expect(drafted.status).toBe(200);
      const before = await listed();
      // The user session's read: kept in the buffer, not yet written.
      const read = await v1("POST", "/v1/query", { table: "larder.shelves" });
      expect(read.status).toBe(200);
      expect(await listed()).toBe(before + 1);
    },
    T,
  );

  it(
    "browsing on the short-lived token leaves no read record; my_last_read answers read_first though the user session read the table (02-sessions §1)",
    async () => {
      const { port, code } = await open();
      const token = body(await redeem(port, code))["token"] as string;
      secrets.push(token);
      const v1 = (method: string, path: string, b?: unknown) =>
        http({
          method,
          path,
          token: session,
          ...(b !== undefined ? { body: JSON.stringify(b) } : {}),
        });
      const web = (method: string, path: string, b?: unknown) =>
        loop(port, {
          method,
          path,
          headers: {
            "x-web-session": token,
            ...(method === "GET" ? {} : { origin: `http://127.0.0.1:${port}` }),
          },
          ...(b !== undefined ? { body: JSON.stringify(b) } : {}),
        });
      // The reads the user principal has recorded: the read audit writes the buffered ones first.
      const recorded = async () => {
        const r = await v1("GET", "/v1/reads?limit=200");
        expect(r.status).toBe(200);
        return (body(r)["reads"] as unknown[]).length;
      };
      const drafted = await v1("POST", "/v1/drafts", {
        document: {
          slot: "pantry",
          base_version: null,
          timezone: "UTC",
          tables: [
            {
              name: "jars",
              kind: "base",
              description: "one row per jar",
              time: { type: "none" },
              fields: [{ name: "label", type: "text", description: "its label" }],
            },
          ],
        },
      });
      expect(drafted.status).toBe(200);
      const wrote = await v1("POST", "/v1/writes", {
        sv: 1,
        ops: [{ intent: "insert", table: "pantry.jars", set: { label: "plum" } }],
      });
      expect(wrote.status).toBe(200);
      const row = (body(wrote)["ops"] as { target: { row: string } }[])[0]?.target.row;
      const before = await recorded();
      for (const [method, path, b] of [
        ["GET", "/web/slots"],
        ["GET", "/web/slots/pantry/tables/jars"],
        ["POST", "/web/query", { table: "pantry.jars" }],
        ["POST", "/web/history", { table: "pantry.jars", row }],
        ["GET", "/web/sources"],
        ["GET", "/web/pending"],
      ] as [string, string, unknown?][]) {
        const r = await web(method, path, b);
        expect([path, r.status]).toEqual([path, 200]);
      }
      expect(await recorded()).toBe(before);
      // The user session's read of the table: recorded.
      expect((await v1("POST", "/v1/query", { table: "pantry.jars" })).status).toBe(200);
      expect(await recorded()).toBe(before + 1);
      const changes = { table: "pantry.jars", mode: "changes", since: "my_last_read" };
      expect((await v1("POST", "/v1/history", changes)).status).toBe(200);
      const r = await web("POST", "/web/history", changes);
      expect([r.status, err(r)["code"], err(r)["reason"]]).toEqual([409, "read_first", "no_read"]);
    },
    T,
  );

  it("an operation outside the viewer's set: insufficient_scope", async () => {
    const { port, code } = await open();
    const token = body(await redeem(port, code))["token"] as string;
    secrets.push(token);
    const r = await loop(port, {
      method: "GET",
      path: "/web/log/end",
      headers: { "x-web-session": token },
    });
    expect([r.status, err(r)["code"]]).toEqual([403, "insufficient_scope"]);
  });

  it("logout voids this token only: 204, then 401; another token and the user session go on", async () => {
    const a = await open();
    const ta = body(await redeem(a.port, a.code))["token"] as string;
    const b = await open();
    const tb = body(await redeem(b.port, b.code))["token"] as string;
    secrets.push(ta, tb);
    const out = await loop(a.port, {
      method: "POST",
      path: "/web/logout",
      headers: { origin: `http://127.0.0.1:${a.port}`, "x-web-session": ta },
    });
    expect(out.status).toBe(204);
    const gone = await loop(a.port, {
      method: "GET",
      path: "/web/session",
      headers: { "x-web-session": ta },
    });
    expect(gone.status).toBe(401);
    const kept = await loop(a.port, {
      method: "GET",
      path: "/web/session",
      headers: { "x-web-session": tb },
    });
    expect(kept.status).toBe(200);
    expect((await http({ method: "GET", path: "/v1/slots", token: session })).status).toBe(200);
  });

  it("the log: each redemption's result, never a code or a token", () => {
    const redeemed = lines.filter((l) => l.split(" ")[1] === "web_code_redeemed");
    expect(redeemed.some((l) => l.endsWith(" result=ok"))).toBe(true);
    expect(redeemed.some((l) => l.endsWith(" result=code_used"))).toBe(true);
    expect(redeemed.some((l) => l.endsWith(" result=code_invalid"))).toBe(true);
    for (const l of redeemed) expect(l).toMatch(/^\S+ web_code_redeemed result=\w+$/);
    const all = lines.join("\n");
    expect(secrets.length).toBeGreaterThan(5);
    for (const s of secrets) expect(all).not.toContain(s);
  });
});

describe("while an import holds the tenant", () => {
  it(
    "/web/… is unavailable (importing), the code still good after; the service goes on",
    async () => {
      // Its own service: an import holds only an empty tenant for long.
      const r2 = mkdtempSync(join(tmpdir(), "saveslot-local-web-import-"));
      const h2 = join(r2, "home");
      await initLocalHome({
        home: h2,
        backend: testBackend(),
        lock: osFileLock,
        now: new Date().toISOString(),
      });
      const s2 = readFileSync(sessionFile(h2), "utf8").trim();
      const svc = await runService({
        home: h2,
        version: "t",
        signals: false,
        webFiles: files,
        log: (l) => lines.push(l),
      });
      try {
        const opened = await httpRequest(h2, {
          method: "POST",
          path: "/v1/web/open",
          token: s2,
          body: "{}",
        });
        const url = new URL(body(opened)["url"] as string);
        const port = Number(url.port);
        const code = new URLSearchParams(url.hash.slice(1)).get("code") ?? "";
        secrets.push(code);
        // An import whose body stops before its first line ends: it holds the tenant meanwhile.
        const upload = request({
          socketPath: socketFile(h2),
          method: "POST",
          path: "/v1/import",
          headers: {
            authorization: `Bearer ${s2}`,
            "content-type": "application/x-ndjson",
          },
        });
        const ended = new Promise<void>((resolve) => {
          upload.on("response", (r) => {
            r.resume();
            r.on("end", resolve);
          });
          upload.on("error", () => resolve());
          upload.on("close", () => resolve());
        });
        // A redemption whose headers came before the import began, its body still to come.
        const slow = request({
          host: "127.0.0.1",
          port,
          method: "POST",
          path: "/web/session",
          headers: {
            host: `127.0.0.1:${port}`,
            origin: `http://127.0.0.1:${port}`,
            "content-type": "application/json",
            "transfer-encoding": "chunked",
          },
        });
        const slowReply = new Promise<Reply>((resolve, reject) => {
          slow.on("response", (r) => {
            let text = "";
            r.setEncoding("utf8").on("data", (c: string) => {
              text += c;
            });
            r.on("end", () =>
              resolve({ status: r.statusCode ?? 0, headers: r.headers, body: text }),
            );
          });
          slow.on("error", reject);
        });
        slow.write('{"code":');
        slow.flushHeaders();
        await new Promise((r) => setTimeout(r, 200));
        upload.write('{"format"');
        let during: Reply | undefined;
        for (const until = Date.now() + 30_000; Date.now() < until; ) {
          during = await httpRequest(h2, { method: "GET", path: "/v1/log/end", token: s2 });
          if (during.status === 503) break;
          await new Promise((r) => setTimeout(r, 20));
        }
        expect(during?.status).toBe(503);
        // Its body lands during the import: unavailable, the code not consumed.
        slow.end(`${JSON.stringify(code)}}`);
        const raced = await slowReply;
        expect([raced.status, err(raced)["code"], err(raced)["reason"]]).toEqual([
          503,
          "unavailable",
          "importing",
        ]);
        for (const [method, path] of [
          ["GET", "/web/session"],
          ["POST", "/web/session"],
          ["GET", "/web/artifacts"],
        ] as const) {
          const r = await loop(port, {
            method,
            path,
            headers: { origin: `http://127.0.0.1:${port}` },
            ...(method === "POST" ? { body: JSON.stringify({ code }) } : {}),
          });
          expect([path, r.status, err(r)["code"], err(r)["reason"]]).toEqual([
            path,
            503,
            "unavailable",
            "importing",
          ]);
        }
        upload.destroy();
        await ended;
        let after: Reply | undefined;
        for (const until = Date.now() + 60_000; Date.now() < until; ) {
          after = await httpRequest(h2, { method: "GET", path: "/v1/log/end", token: s2 });
          if (after.status === 200) break;
          await new Promise((r) => setTimeout(r, 100));
        }
        expect(after?.status).toBe(200);
        const r = await redeem(port, code);
        expect(r.status).toBe(200);
        secrets.push(body(r)["token"] as string);
      } finally {
        await svc.stop();
        rmSync(r2, { recursive: true, force: true });
      }
    },
    T,
  );
});

describe("an import that replaced the tenant's data", () => {
  it(
    "every token and every code not yet redeemed is forgotten, as at a restart",
    async () => {
      // The export file: this file's service's log.
      const exported = await http({ method: "GET", path: "/v1/export", token: session });
      expect(exported.status).toBe(200);
      const r3 = mkdtempSync(join(tmpdir(), "saveslot-local-web-imported-"));
      const h3 = join(r3, "home");
      await initLocalHome({
        home: h3,
        backend: testBackend(),
        lock: osFileLock,
        now: new Date().toISOString(),
      });
      const s3 = readFileSync(sessionFile(h3), "utf8").trim();
      const svc = await runService({
        home: h3,
        version: "t",
        signals: false,
        webFiles: files,
        log: (l) => lines.push(l),
      });
      try {
        const codeOf = async () => {
          const r = await httpRequest(h3, {
            method: "POST",
            path: "/v1/web/open",
            token: s3,
            body: "{}",
          });
          const url = new URL(body(r)["url"] as string);
          const code = new URLSearchParams(url.hash.slice(1)).get("code") ?? "";
          secrets.push(code);
          return { port: Number(url.port), code };
        };
        const a = await codeOf();
        const token = body(await redeem(a.port, a.code))["token"] as string;
        secrets.push(token);
        const b = await codeOf();
        const me = () =>
          loop(a.port, {
            method: "GET",
            path: "/web/session",
            headers: { "x-web-session": token },
          });
        expect((await me()).status).toBe(200);
        const imported = await httpRequest(h3, {
          method: "POST",
          path: "/v1/import",
          token: s3,
          headers: { "content-type": "application/x-ndjson" },
          body: exported.body,
        });
        expect(imported.status).toBe(200);
        // The user session still serves; what the viewer was given does not.
        expect(
          (await httpRequest(h3, { method: "GET", path: "/v1/slots", token: s3 })).status,
        ).toBe(200);
        const gone = await me();
        expect([gone.status, err(gone)["code"]]).toEqual([401, "unauthenticated"]);
        const late = await redeem(b.port, b.code);
        expect([late.status, err(late)["code"], err(late)["reason"]]).toEqual([
          400,
          "code_invalid",
          "unknown",
        ]);
      } finally {
        await svc.stop();
        rmSync(r3, { recursive: true, force: true });
      }
    },
    T,
  );
});

/** A service of its own in a fresh home, its files the viewer's, stopped and removed after. */
async function ownService<R>(
  o: { clock?: () => string },
  f: (x: { home: string; session: string; svc: RunningService; log: string[] }) => Promise<R>,
): Promise<R> {
  const r = mkdtempSync(join(tmpdir(), "saveslot-local-web-own-"));
  const h = join(r, "home");
  const log: string[] = [];
  await initLocalHome({
    home: h,
    backend: testBackend(),
    lock: osFileLock,
    now: new Date().toISOString(),
  });
  const s = readFileSync(sessionFile(h), "utf8").trim();
  const svc = await runService({
    home: h,
    version: "t",
    signals: false,
    webFiles: files,
    log: (l) => {
      log.push(l);
      lines.push(l);
    },
    ...(o.clock !== undefined ? { clock: o.clock } : {}),
  });
  try {
    return await f({ home: h, session: s, svc, log });
  } finally {
    await svc.stop();
    rmSync(r, { recursive: true, force: true });
  }
}

/** `POST /v1/web/open` on the service in `h`: its port and its code. */
async function openOn(h: string, s: string): Promise<{ port: number; code: string }> {
  const r = await httpRequest(h, { method: "POST", path: "/v1/web/open", token: s, body: "{}" });
  expect(r.status).toBe(200);
  const url = new URL(body(r)["url"] as string);
  const code = new URLSearchParams(url.hash.slice(1)).get("code") ?? "";
  secrets.push(code);
  return { port: Number(url.port), code };
}

describe("a code past its 60 seconds (02-sessions §5, 03-local-access §2)", () => {
  it(
    "expired is told apart from used, after its record would have been swept too; 12 hours on, unknown",
    async () => {
      let at = Date.parse("2026-12-01T09:00:00.000Z");
      await ownService(
        { clock: () => new Date(at).toISOString() },
        async ({ home: h, session: s }) => {
          const late = await openOn(h, s);
          const used = await openOn(h, s);
          const token = body(await redeem(used.port, used.code))["token"] as string;
          secrets.push(token);
          const out = await loop(used.port, {
            method: "POST",
            path: "/web/logout",
            headers: { origin: `http://127.0.0.1:${used.port}`, "x-web-session": token },
          });
          expect(out.status).toBe(204);
          at += 61_000;
          // A new code sweeps what has expired.
          await openOn(h, s);
          const a = await redeem(late.port, late.code);
          expect([a.status, err(a)["code"], err(a)["reason"]]).toEqual([
            400,
            "code_invalid",
            "expired",
          ]);
          const b = await redeem(used.port, used.code);
          expect([b.status, err(b)["code"]]).toEqual([400, "code_used"]);
          at += 12 * 3600_000;
          await openOn(h, s);
          const c = await redeem(late.port, late.code);
          expect([c.status, err(c)["reason"]]).toEqual([400, "unknown"]);
        },
      );
    },
    T,
  );
});

describe("a web/open in flight when the service stops", () => {
  it(
    "is unavailable (stopping), and no listener is opened",
    async () => {
      await ownService({}, async ({ home: h, session: s, svc, log }) => {
        // Its headers in before the stop, its body after: it is past the ready check.
        const req = request({
          socketPath: socketFile(h),
          method: "POST",
          path: "/v1/web/open",
          headers: {
            authorization: `Bearer ${s}`,
            "content-type": "application/json",
            "transfer-encoding": "chunked",
          },
        });
        const reply = new Promise<Reply>((resolve, reject) => {
          req.on("response", (r) => {
            let text = "";
            r.setEncoding("utf8").on("data", (c: string) => {
              text += c;
            });
            r.on("end", () =>
              resolve({ status: r.statusCode ?? 0, headers: r.headers, body: text }),
            );
          });
          req.on("error", reject);
        });
        req.write("{");
        req.flushHeaders();
        await new Promise((r) => setTimeout(r, 200));
        const stopped = svc.stop();
        await new Promise((r) => setTimeout(r, 100));
        req.end("}");
        const r = await reply;
        await stopped;
        expect([r.status, err(r)["code"], err(r)["reason"]]).toEqual([
          503,
          "unavailable",
          "stopping",
        ]);
        expect(log.some((l) => l.split(" ")[1] === "web_listening")).toBe(false);
      });
    },
    T,
  );
});

describe("without the viewer's files", () => {
  it(
    "POST /v1/web/open is not_found, and no listener is opened",
    async () => {
      const r2 = mkdtempSync(join(tmpdir(), "saveslot-local-web-none-"));
      const h2 = join(r2, "home");
      try {
        await initLocalHome({
          home: h2,
          backend: testBackend(),
          lock: osFileLock,
          now: new Date().toISOString(),
        });
        const s2 = readFileSync(sessionFile(h2), "utf8").trim();
        const own: string[] = [];
        const svc = await runService({
          home: h2,
          version: "t",
          signals: false,
          webFiles: join(r2, "nothing"),
          log: (l) => own.push(l),
        });
        try {
          const r = await httpRequest(h2, {
            method: "POST",
            path: "/v1/web/open",
            token: s2,
            body: "{}",
          });
          expect([r.status, err(r)["code"]]).toEqual([404, "not_found"]);
          expect(own.some((l) => l.includes("web_listening"))).toBe(false);
        } finally {
          await svc.stop();
        }
      } finally {
        rmSync(r2, { recursive: true, force: true });
      }
    },
    T,
  );
});

describe("when the service stops", () => {
  it(
    "the loopback listener is closed with it",
    async () => {
      const { port } = await open();
      expect((await loop(port, { method: "GET", path: "/" })).status).toBe(200);
      await service.stop();
      await expect(loop(port, { method: "GET", path: "/" })).rejects.toThrow(/ECONNREFUSED/);
    },
    T,
  );
});
