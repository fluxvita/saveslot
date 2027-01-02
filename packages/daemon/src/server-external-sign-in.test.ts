// The external login's whole way to a code, end to end (05-surfaces §15; 02-architecture §12), on
// the server mode's process over real HTTP: an authorization request signed out goes to the
// platform's login address, the platform's return comes back signed in to the same request, the
// consent page shows it, and its answer gives a code the token endpoint takes. Then "use another
// account" on that page: the sign-in ends, the same request goes to the platform again, and the
// code is the other account's; the old login's cookie and code are refused. And `prompt=login`:
// the request comes back to the consent page only under a login made after it. And a confirmation
// asked for in the web viewer, on a platform that does not say when a person signed in, and on one
// where they can go on with the sign-in there is. The platform is the
// test's: it signs assertions with the test key. On either backend (`pnpm test:postgres` runs this
// file on PostgreSQL). Fictional names.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CursorKeys,
  initControlPlane,
  initExternalLogin,
  initOAuthTables,
  initWebTables,
  type ServerControlPlane,
  type TenantPoolOptions,
  tokenHash,
} from "@fluxvita/saveslot-service";
import type { ControlDatabase } from "@fluxvita/saveslot-store-postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { wayBack } from "../../server/src/oauth/hand-off.fixture.ts";
import {
  GOOD_HEADER,
  goodClaims,
  signAssertion,
  TEST_KEY,
} from "../../service/src/external-assertion.fixture.ts";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import { type RunningServer, runServer } from "./run-server.ts";
import type { ServerConfig } from "./server-config.ts";

type Store = Awaited<ReturnType<ReturnType<typeof testBackend>["open"]>>;

const T = 120_000;
const PUBLIC = "http://127.0.0.1:8080";
const VIEWER = "https://view.example";
const PLATFORM = "https://platform.example";
const LOGIN_URL = `${PLATFORM}/login`;
const CELL = "main";
const CLIENT_ID = "https://host.example/oauth/client.json";
const REDIRECT = "https://host.example/callback";
const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
const FORM = { "content-type": "application/x-www-form-urlencoded" };

const root = mkdtempSync(join(tmpdir(), "saveslot-external-sign-in-"));
let store: Store | undefined;
let server: RunningServer | undefined;
let cp: ServerControlPlane;
let base = "";
afterAll(async () => {
  await server?.close();
  await store?.close();
  rmSync(root, { recursive: true, force: true });
}, T);

beforeAll(async () => {
  store = await testBackend().open(
    { kind: "pglite", dir: join(root, "control") },
    { create: true },
  );
  cp = await initControlPlane(store);
  await initOAuthTables(store);
  await initExternalLogin(store);
  await initWebTables(store);
  const db: ControlDatabase = {
    read: store.read.bind(store),
    write: store.write.bind(store),
    close: async () => {},
    onLost: () => {},
  };
  const backend: TenantPoolOptions["backend"] = {
    open: (ref, opts) => {
      if (ref.kind !== "postgres") throw new Error("a server tenant's storage is a database");
      return testBackend().open(
        { kind: "pglite", dir: join(root, "tenants", ref.cell, ref.database) },
        opts,
      );
    },
  };
  const keys = join(root, "keys");
  mkdirSync(keys, { mode: 0o700 });
  const keysFile = join(keys, "platform-keys.json");
  writeFileSync(keysFile, JSON.stringify({ keys: [TEST_KEY.public] }), { mode: 0o600 });
  const config: ServerConfig = {
    control: { cell: { host: "unused", user: "unused" }, database: "unused" },
    cell: { host: "unused", user: "unused" },
    cellName: CELL,
    publicUrl: PUBLIC,
    handleKeyFile: join(keys, "handle-key"),
    listen: { host: "127.0.0.1", port: 0 },
    trustedProxies: [],
    allowedOrigins: [],
    shutdown: { drainSeconds: 0, timeoutSeconds: 30 },
    tenants: { maxOpen: 50, idleSeconds: 300 },
    residueRewriteLimitMb: 64,
    identity: { issuer: PLATFORM, loginUrl: LOGIN_URL, keysFile },
    web: { origin: VIEWER },
  };
  await CursorKeys.createFile(config.handleKeyFile);
  // The viewer's files, of which only that they are there matters.
  const webFiles = join(root, "viewer");
  mkdirSync(webFiles);
  writeFileSync(join(webFiles, "index.html"), "<!doctype html><title>saveslot</title>\n");
  server = await runServer({
    config,
    version: "0.0.0-test",
    openControl: async () => db,
    backend,
    now: () => new Date().toISOString(),
    webFiles,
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
  base = `http://${server.address.host}:${server.address.port}`;
}, T);

interface Sent {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
}

/**
 * A request that names the origin's host, which `fetch` cannot: with the viewer on, each host has
 * its own paths. Redirects are not followed.
 */
function send(path: string, init: Sent = {}, origin = PUBLIC): Promise<Response> {
  return new Promise((resolve, reject) => {
    const req = request(
      `${base}${path}`,
      { method: init.method ?? "GET", headers: { ...init.headers, host: new URL(origin).host } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          const headers = new Headers();
          for (const [k, v] of Object.entries(res.headersDistinct))
            for (const x of v ?? []) headers.append(k, x);
          resolve(new Response(Buffer.concat(chunks), { status: res.statusCode ?? 0, headers }));
        });
      },
    );
    req.on("error", reject);
    req.end(init.body);
  });
}

/** A browser's cookies: what each answer sets, a cookie of age 0 taken away. */
class Browser {
  readonly #jar = new Map<string, string>();
  get cookie(): string {
    return [...this.#jar].map(([k, v]) => `${k}=${v}`).join("; ");
  }
  has(name: string): boolean {
    return this.#jar.has(name);
  }
  async fetch(path: string, init: Sent = {}): Promise<Response> {
    const r = await send(path, {
      ...init,
      headers: { ...init.headers, ...(this.#jar.size > 0 ? { cookie: this.cookie } : {}) },
    });
    for (const c of r.headers.getSetCookie()) {
      const [pair = "", ...attrs] = c.split(";").map((x) => x.trim());
      const i = pair.indexOf("=");
      const name = pair.slice(0, i);
      if (attrs.some((a) => a.toLowerCase() === "max-age=0")) this.#jar.delete(name);
      else this.#jar.set(name, pair.slice(i + 1));
    }
    return r;
  }
}

const QUERY = new URLSearchParams({
  client_id: CLIENT_ID,
  redirect_uri: REDIRECT,
  response_type: "code",
  code_challenge: CHALLENGE,
  code_challenge_method: "S256",
  scope: "saveslot.read saveslot.write",
  resource: `${PUBLIC}/mcp`,
  state: "st-ext",
}).toString();
const PAGE = `/oauth/authorize?${QUERY}`;

/**
 * The platform signing the browser in as `sub`, from where the server sent it: the state it was
 * given, and its return to the server's callback with an assertion for that state. Gives the
 * callback's answer.
 */
async function platformSignsIn(
  b: Browser,
  sentTo: string,
  sub: string,
  expected: { readonly prompt?: string | null; readonly loginHint?: string | null } = {},
  claims: Readonly<Record<string, unknown>> = {},
): Promise<Response> {
  const at = new URL(sentTo);
  expect(`${at.origin}${at.pathname}`).toBe(LOGIN_URL);
  const state = at.searchParams.get("state") as string;
  expect(at.searchParams.get("state")).toMatch(/^[A-Za-z0-9_-]+$/);
  expect(at.searchParams.get("prompt")).toBe(expected.prompt ?? null);
  expect(at.searchParams.get("login_hint")).toBe(expected.loginHint ?? null);
  expect(sentTo).not.toContain("host.example");
  const assertion = signAssertion(GOOD_HEADER, {
    ...goodClaims(Date.now(), { purpose: "authorize", nonce: state, sub }),
    iss: PLATFORM,
    aud: PUBLIC,
    name: `${sub}@example.com`,
    ...claims,
  });
  return b.fetch(
    `/oauth/identity/callback?${new URLSearchParams({ state, assertion }).toString()}`,
  );
}

function accountInHeader(html: string): string | undefined {
  return /<header>.*?popovertarget="account"><bdi>([^<]+)<\/bdi>/.exec(html)?.[1];
}

/** The consent page's form token, and who it says is signed in. */
async function consentPage(b: Browser) {
  const r = await b.fetch(PAGE);
  expect(r.status).toBe(200);
  const html = await r.text();
  return {
    html,
    token: /name="form_token" value="([^"]+)"/.exec(html)?.[1] as string,
    who: accountInHeader(html),
  };
}

/** Allows the request on the page shown to `b`; the code the client gets, from its way back. */
async function allow(b: Browser, token: string): Promise<string> {
  const r = await b.fetch(PAGE, {
    method: "POST",
    headers: { ...FORM, origin: PUBLIC },
    body: new URLSearchParams([
      ["form_token", token],
      ["decision", "allow"],
      ["range", "all"],
      ["name", `Example Host ${Math.random().toString(36).slice(2, 8)}`],
      ["scope", "saveslot.read"],
      ["scope", "saveslot.write"],
    ]).toString(),
  });
  const back = await wayBack(r);
  expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
  expect(back.searchParams.get("state")).toBe("st-ext");
  expect(back.searchParams.get("iss")).toBe(PUBLIC);
  return back.searchParams.get("code") as string;
}

/** The token endpoint's answer to the code. */
function tokenFor(code: string): Promise<Response> {
  return send("/oauth/token", {
    method: "POST",
    headers: FORM,
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      code_verifier: VERIFIER,
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT,
      resource: `${PUBLIC}/mcp`,
    }).toString(),
  });
}

/** The code turned into a token at the token endpoint; the user the token's credential is for. */
async function redeem(code: string): Promise<string | undefined> {
  const r = await tokenFor(code);
  expect(r.status).toBe(200);
  const body = (await r.json()) as { access_token: string; scope: string };
  expect(body.scope).toBe("saveslot.read saveslot.write");
  const credential = await cp.credential(tokenHash(body.access_token));
  return credential?.tenant;
}

/** The tenant of the platform's account `sub`, made at its first sign-in. */
async function tenantOf(sub: string): Promise<string | undefined> {
  const r = await (store as Store).read((tx) =>
    tx.query<{ user_id: string }>("SELECT user_id FROM external_users WHERE subject = $1", [sub]),
  );
  const user = r.rows[0]?.user_id;
  if (user === undefined) return undefined;
  return (await cp.tenantOf(user as `u_${string}`))?.id;
}

describe("the external login, from the authorization request to the code", () => {
  it(
    "signed out: to the platform, back signed in to the same request, the consent page, a code that redeems",
    async () => {
      const b = new Browser();
      const out = await b.fetch(PAGE);
      expect(out.status).toBe(302);
      const back = await platformSignsIn(b, out.headers.get("location") as string, "ext_ada");
      expect([back.status, back.headers.get("location")]).toEqual([303, PAGE]);
      const page = await consentPage(b);
      expect(page.who).toBe("ext_ada@example.com");
      expect(await redeem(await allow(b, page.token))).toBe(await tenantOf("ext_ada"));
    },
    T,
  );

  it(
    "use another account: the sign-in ends, the same request goes to the platform again, the code is the other account's",
    async () => {
      const b = new Browser();
      const first = await b.fetch(PAGE);
      await platformSignsIn(b, first.headers.get("location") as string, "ext_bo");
      const asBo = await consentPage(b);
      expect(asBo.who).toBe("ext_bo@example.com");
      expect(await redeem(await allow(b, asBo.token))).toBe(await tenantOf("ext_bo"));
      // A code consented to and not redeemed yet, and the login's cookie, kept from before.
      const unredeemed = await allow(b, (await consentPage(b)).token);
      const oldLogin = b.cookie;
      const again = await consentPage(b);

      const switched = await b.fetch(PAGE, {
        method: "POST",
        headers: { ...FORM, origin: PUBLIC },
        body: new URLSearchParams([
          ["form_token", again.token],
          ["decision", "switch"],
        ]).toString(),
      });
      expect(switched.status).toBe(200);
      const html = await switched.text();
      const pageWithPrompt = `${PAGE}&prompt=login`;
      expect(html).toContain(
        `<meta http-equiv="refresh" content="0;url=${pageWithPrompt.replaceAll("&", "&amp;")}">`,
      );
      // The server ended the login, not only the browser's cookie: the old cookie sent again is
      // signed in to nothing, and the code of the ended login is refused.
      const replayed = await send(PAGE, {
        headers: { cookie: oldLogin },
      });
      expect(replayed.status).toBe(302);
      expect(replayed.headers.get("location")).toMatch(new RegExp(`^${LOGIN_URL}\\?`));
      const refused = await tokenFor(unredeemed);
      expect(refused.status).toBe(400);
      expect(((await refused.json()) as { error: string }).error).toBe("invalid_grant");
      // The login cookie is gone: the same request, with prompt=login, starts a sign-in at the
      // platform that asks it for a fresh one.
      const resign = await b.fetch(pageWithPrompt);
      expect(resign.status).toBe(302);
      const back = await platformSignsIn(b, resign.headers.get("location") as string, "ext_cy", {
        prompt: "login",
      });
      expect(back.headers.get("location")).toBe(pageWithPrompt);
      // Back under the new login: the consent page of the request, as ext_cy.
      const shown = await b.fetch(pageWithPrompt);
      expect(shown.status).toBe(200);
      expect(accountInHeader(await shown.text())).toBe("ext_cy@example.com");
      const asCy = await consentPage(b);
      expect(asCy.who).toBe("ext_cy@example.com");
      expect(await redeem(await allow(b, asCy.token))).toBe(await tenantOf("ext_cy"));
      expect(await tenantOf("ext_cy")).not.toBe(await tenantOf("ext_bo"));
      // The form of the page shown before the switch answers nothing now.
      const stale = await b.fetch(PAGE, {
        method: "POST",
        headers: { ...FORM, origin: PUBLIC },
        body: new URLSearchParams([
          ["form_token", again.token],
          ["decision", "allow"],
        ]).toString(),
      });
      expect(stale.status).toBe(400);
    },
    T,
  );

  it(
    "prompt=login signed in: to the platform, back to the same request under the new login, the consent page; the old login is not taken",
    async () => {
      const b = new Browser();
      const first = await b.fetch(PAGE);
      await platformSignsIn(b, first.headers.get("location") as string, "ext_di");
      const oldLogin = b.cookie;
      const login = `/oauth/authorize?${QUERY}&prompt=login`;
      const sent = await b.fetch(login);
      expect(sent.status).toBe(302);
      // The old login on the request's own address, with no sign-in between: a sign-in again.
      const bare = await send(login, {
        headers: { cookie: oldLogin },
      });
      expect(bare.status).toBe(302);
      expect(bare.headers.get("location")).toMatch(new RegExp(`^${LOGIN_URL}\\?`));
      // The browser goes back without signing in: the client is told the sign-in did not happen.
      const skipped = await b.fetch(login);
      const told = new URL(skipped.headers.get("location") as string);
      expect(`${told.origin}${told.pathname}`).toBe(REDIRECT);
      expect(told.searchParams.get("error")).toBe("login_required");
      // Signing in at the platform: back to the same request, and its consent page.
      const again = await b.fetch(login);
      const back = await platformSignsIn(b, again.headers.get("location") as string, "ext_di", {
        prompt: "login",
      });
      expect(back.headers.get("location")).toBe(login);
      const page = await b.fetch(login);
      expect(page.status).toBe(200);
      expect(accountInHeader(await page.text())).toBe("ext_di@example.com");
    },
    T,
  );

  it(
    "login_hint is forwarded to the platform on sign-in, and device verification supports use another account",
    async () => {
      // Authorization request carrying login_hint forwards it to the platform login address.
      const b1 = new Browser();
      const hintedPage = `${PAGE}&login_hint=${encodeURIComponent("ext_ada@example.com")}`;
      const hintedOut = await b1.fetch(hintedPage);
      expect(hintedOut.status).toBe(302);
      const hintedBack = await platformSignsIn(
        b1,
        hintedOut.headers.get("location") as string,
        "ext_ada",
        { loginHint: "ext_ada@example.com" },
      );
      expect([hintedBack.status, hintedBack.headers.get("location")]).toEqual([303, hintedPage]);

      // Device code verification: sign in as ext_bo, switch to ext_cy keeping user_code, approve.
      const devStart = await send("/oauth/device", {
        method: "POST",
        headers: FORM,
        body: new URLSearchParams({ client_id: "saveslot-cli" }).toString(),
      });
      expect(devStart.status).toBe(200);
      const dev = (await devStart.json()) as { device_code: string; user_code: string };

      const b2 = new Browser();
      const verifyUrl = `/oauth/device/verify?user_code=${encodeURIComponent(dev.user_code)}`;
      const devOut = await b2.fetch(verifyUrl);
      expect(devOut.status).toBe(302);
      const devBack = await platformSignsIn(b2, devOut.headers.get("location") as string, "ext_bo");
      expect([devBack.status, devBack.headers.get("location")]).toEqual([303, verifyUrl]);

      const verifyAs1 = await b2.fetch(verifyUrl);
      expect(verifyAs1.status).toBe(200);
      const verifyHtml1 = await verifyAs1.text();
      expect(accountInHeader(verifyHtml1)).toBe("ext_bo@example.com");
      const devToken1 = /name="form_token" value="([^"]+)"/.exec(verifyHtml1)?.[1] as string;

      // Switch account on the device verification page: moves on with user_code and prompt=login.
      const devSwitch = await b2.fetch("/oauth/device/verify", {
        method: "POST",
        headers: { ...FORM, origin: PUBLIC },
        body: new URLSearchParams([
          ["form_token", devToken1],
          ["user_code", dev.user_code],
          ["decision", "switch"],
        ]).toString(),
      });
      expect(devSwitch.status).toBe(200);
      const devSwitchNext = `/oauth/device/verify?user_code=${encodeURIComponent(dev.user_code)}&prompt=login`;
      expect(await devSwitch.text()).toContain(
        `<meta http-equiv="refresh" content="0;url=${devSwitchNext.replaceAll("&", "&amp;")}">`,
      );

      // Following the refresh sends prompt=login to the platform, and returns without prompt.
      const devResign = await b2.fetch(devSwitchNext);
      expect(devResign.status).toBe(302);
      const devBack2 = await platformSignsIn(
        b2,
        devResign.headers.get("location") as string,
        "ext_cy",
        { prompt: "login" },
      );
      expect([devBack2.status, devBack2.headers.get("location")]).toEqual([303, verifyUrl]);

      const verifyAs2 = await b2.fetch(verifyUrl);
      expect(verifyAs2.status).toBe(200);
      const verifyHtml2 = await verifyAs2.text();
      expect(accountInHeader(verifyHtml2)).toBe("ext_cy@example.com");
      const devToken2 = /name="form_token" value="([^"]+)"/.exec(verifyHtml2)?.[1] as string;

      const approved = await b2.fetch("/oauth/device/verify", {
        method: "POST",
        headers: { ...FORM, origin: PUBLIC },
        body: new URLSearchParams([
          ["form_token", devToken2],
          ["user_code", dev.user_code],
          ["decision", "approve"],
        ]).toString(),
      });
      expect(approved.status).toBe(200);
      expect(await approved.text()).toContain("Signed in. You can close this page");

      const poll = await send("/oauth/token", {
        method: "POST",
        headers: FORM,
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:device_code",
          device_code: dev.device_code,
          client_id: "saveslot-cli",
        }).toString(),
      });
      expect(poll.status).toBe(200);
      const tok = (await poll.json()) as { access_token: string };
      const cred = await cp.credential(tokenHash(tok.access_token));
      expect(cred?.tenant).toBe(await tenantOf("ext_cy"));
      expect(cred?.tenant).not.toBe(await tenantOf("ext_bo"));
    },
    T,
  );
});

/** What of the two answers is read: the session, alone or in the redemption's, and a refusal. */
interface ViewerAnswer {
  readonly confirms_in_browser?: false;
  readonly session: { readonly csrf: string; readonly confirms_in_browser?: false };
  readonly error: { readonly code: string; readonly pending: string; readonly confirm_url: string };
}

async function toViewer(
  method: string,
  path: string,
  headers: Readonly<Record<string, string>>,
  body?: unknown,
): Promise<{ status: number; cookie: string; json: ViewerAnswer }> {
  const r = await send(
    path,
    {
      method,
      headers: { origin: VIEWER, "content-type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    VIEWER,
  );
  return {
    status: r.status,
    cookie: r.headers.getSetCookie()[0]?.split(";")[0] ?? "",
    json: (await r.json()) as ViewerAnswer,
  };
}

describe("asked for in the web viewer, where signing in again may bring no newer sign-in", () => {
  // The accounts of the cases above: one address may make only so many new ones.
  it(
    "a platform that never says when the person signed in: the viewer is told at once; the page then gives the command line",
    async () => {
      const sub = "ext_ada";
      const b = new Browser();
      const out = await b.fetch(`/oauth/web?code_challenge=${CHALLENGE}`);
      const back = await platformSignsIn(b, out.headers.get("location") as string, sub);
      expect(back.status).toBe(303);
      const entry = await b.fetch(back.headers.get("location") as string);
      const code = decodeURIComponent(
        new URL(entry.headers.get("location") as string).hash.slice("#code=".length),
      );
      const made = await toViewer("POST", "/web/session", {}, { code, code_verifier: VERIFIER });
      expect(made.status).toBe(200);
      const own = { cookie: made.cookie, "x-csrf-token": made.json.session.csrf };
      // The same from the code and read again, as a page loaded later does.
      expect(made.json.session.confirms_in_browser).toBe(false);
      const read = await toViewer("GET", "/web/session", own);
      expect([read.status, read.json.confirms_in_browser]).toEqual([200, false]);

      const asked = await toViewer("POST", "/web/connections", own, {
        name: "helper",
        scopes: ["saveslot.read"],
      });
      expect(asked.json.error.code).toBe("reverification_required");
      const page = new URL(asked.json.error.confirm_url).pathname;
      const shown = await (await b.fetch(page)).text();
      const AGAIN = ">Sign in again to continue</a>";
      expect(shown).toContain(AGAIN);
      const link = /<a href="([^"]+)">/.exec(shown)?.[1] as string;
      const again = await platformSignsIn(
        b,
        (await b.fetch(link)).headers.get("location") as string,
        sub,
        { prompt: "login" },
      );
      const marked = await b.fetch(again.headers.get("location") as string);
      expect(marked.headers.get("location")).toBe(page);
      const after = await (await b.fetch(page)).text();
      expect(after).not.toContain(AGAIN);
      expect(after).not.toContain('value="do"');
      expect(after).toContain(`saveslot approve ${asked.json.error.pending}`);
    },
    T,
  );

  it(
    "going on with the platform's sign-in from before leaves the link, and signing in again then does it",
    async () => {
      const b = new Browser();
      const old = { auth_time: Math.floor(Date.now() / 1000) - 3600 };
      const out = await b.fetch(`/oauth/web?code_challenge=${CHALLENGE}`);
      const sentTo = out.headers.get("location") as string;
      const back = await platformSignsIn(b, sentTo, "ext_cy", {}, old);
      const entry = await b.fetch(back.headers.get("location") as string);
      const code = decodeURIComponent(
        new URL(entry.headers.get("location") as string).hash.slice("#code=".length),
      );
      const made = await toViewer("POST", "/web/session", {}, { code, code_verifier: VERIFIER });
      const own = { cookie: made.cookie, "x-csrf-token": made.json.session.csrf };
      // Only this page can tell.
      expect(made.json.session.confirms_in_browser).toBeUndefined();
      const asked = await toViewer("POST", "/web/connections", own, {
        name: "helper",
        scopes: ["saveslot.read"],
      });
      const page = new URL(asked.json.error.confirm_url).pathname;
      const command = `saveslot approve ${asked.json.error.pending}`;
      const linkOn = (html: string) =>
        /<a href="([^"]+)">Sign in again to continue<\/a>/.exec(html)?.[1] as string;
      const signIn = async (link: string, claims: Readonly<Record<string, unknown>>) => {
        const to = (await b.fetch(link)).headers.get("location") as string;
        const r = await platformSignsIn(b, to, "ext_cy", { prompt: "login" }, claims);
        const marked = await b.fetch(r.headers.get("location") as string);
        return (await b.fetch(marked.headers.get("location") as string)).text();
      };
      const first = await (await b.fetch(page)).text();
      expect(first).not.toContain("a sign-in from before");

      const once = await signIn(linkOn(first), old);
      expect(once).toContain("a sign-in from before");
      expect(once).not.toContain('value="do"');
      expect(linkOn(once)).toBeDefined();
      expect(once.indexOf(command)).toBeGreaterThan(once.indexOf(linkOn(once)));

      const twice = await signIn(linkOn(once), old);
      expect(twice).not.toContain('value="do"');
      expect(twice.indexOf(command)).toBeGreaterThan(0);
      expect(twice.indexOf(command)).toBeLessThan(twice.indexOf(linkOn(twice)));

      const really = await signIn(linkOn(twice), { auth_time: Math.floor(Date.now() / 1000) });
      expect(really).toContain('value="do"');
      expect(really).not.toContain(command);
      expect(really).not.toContain("a sign-in from before");
      const field = (name: string) =>
        new RegExp(`name="${name}" value="([^"]*)"`).exec(really)?.[1] as string;
      // Not before the page has been there for a second.
      await new Promise((done) => setTimeout(done, 1_100));
      const done = await b.fetch(page, {
        method: "POST",
        headers: { ...FORM, origin: PUBLIC },
        body: new URLSearchParams({
          form_token: field("form_token"),
          offered: field("offered"),
          choice: "do",
        }).toString(),
      });
      const token = /<code>([^<]+)<\/code>/.exec(await done.text())?.[1] as string;
      expect(done.status).toBe(200);
      expect((await cp.credential(tokenHash(token)))?.tenant).toBe(await tenantOf("ext_cy"));
    },
    T,
  );
});
