// The external login's whole way to a code, end to end (05-surfaces §15; 02-architecture §12), on
// the server mode's process over real HTTP: an authorization request signed out goes to the
// platform's login address, the platform's return comes back signed in to the same request, the
// consent page shows it, and its answer gives a code the token endpoint takes. Then "use another
// account" on that page: the sign-in ends, the same request goes to the platform again, and the
// code is the other account's; the old login's cookie and code are refused. And `prompt=login`:
// the request comes back to the consent page only under a login made after it. The platform is the
// test's: it signs assertions with the test key. On either backend (`pnpm test:postgres` runs this
// file on PostgreSQL). Fictional names.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CursorKeys,
  initControlPlane,
  initExternalLogin,
  initOAuthTables,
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
const NOW = "2026-11-21T08:00:00.000Z";
const PUBLIC = "http://127.0.0.1:8080";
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
    identity: { issuer: PLATFORM, loginUrl: LOGIN_URL, keysFile },
  };
  await CursorKeys.createFile(config.handleKeyFile);
  server = await runServer({
    config,
    version: "0.0.0-test",
    openControl: async () => db,
    backend,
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
  base = `http://${server.address.host}:${server.address.port}`;
}, T);

/** A browser's cookies: what each answer sets, a cookie of age 0 taken away. */
class Browser {
  readonly #jar = new Map<string, string>();
  get cookie(): string {
    return [...this.#jar].map(([k, v]) => `${k}=${v}`).join("; ");
  }
  has(name: string): boolean {
    return this.#jar.has(name);
  }
  async fetch(path: string, init: RequestInit = {}): Promise<Response> {
    const r = await fetch(`${base}${path}`, {
      redirect: "manual",
      ...init,
      headers: { ...(init.headers ?? {}), ...(this.#jar.size > 0 ? { cookie: this.cookie } : {}) },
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
async function platformSignsIn(b: Browser, sentTo: string, sub: string): Promise<Response> {
  const at = new URL(sentTo);
  expect(`${at.origin}${at.pathname}`).toBe(LOGIN_URL);
  const state = at.searchParams.get("state") as string;
  // Nothing of the request but the state goes to the platform.
  expect(at.searchParams.get("state")).toMatch(/^[A-Za-z0-9_-]+$/);
  expect(sentTo).not.toContain("host.example");
  const assertion = signAssertion(GOOD_HEADER, {
    ...goodClaims(Date.parse(NOW), { purpose: "authorize", nonce: state, sub }),
    iss: PLATFORM,
    aud: PUBLIC,
    name: `${sub}@example.com`,
  });
  return b.fetch(
    `/oauth/identity/callback?${new URLSearchParams({ state, assertion }).toString()}`,
  );
}

/** The consent page's form token, and who it says is signed in. */
async function consentPage(b: Browser) {
  const r = await b.fetch(PAGE);
  expect(r.status).toBe(200);
  const html = await r.text();
  return {
    html,
    token: /name="form_token" value="([^"]+)"/.exec(html)?.[1] as string,
    who: /Signed in as ([^<]*?)\. You will return/.exec(html)?.[1],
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
  return fetch(`${base}/oauth/token`, {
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
      expect(html).toContain(
        `<meta http-equiv="refresh" content="0;url=${PAGE.replaceAll("&", "&amp;")}">`,
      );
      // The server ended the login, not only the browser's cookie: the old cookie sent again is
      // signed in to nothing, and the code of the ended login is refused.
      const replayed = await fetch(`${base}${PAGE}`, {
        redirect: "manual",
        headers: { cookie: oldLogin },
      });
      expect(replayed.status).toBe(302);
      expect(replayed.headers.get("location")).toMatch(new RegExp(`^${LOGIN_URL}\\?`));
      const refused = await tokenFor(unredeemed);
      expect(refused.status).toBe(400);
      expect(((await refused.json()) as { error: string }).error).toBe("invalid_grant");
      // The login cookie is gone: the same request now starts a sign-in at the platform.
      const resign = await b.fetch(PAGE);
      expect(resign.status).toBe(302);
      const back = await platformSignsIn(b, resign.headers.get("location") as string, "ext_cy");
      expect(back.headers.get("location")).toBe(PAGE);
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
      const bare = await fetch(`${base}${login}`, {
        redirect: "manual",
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
      const back = await platformSignsIn(b, again.headers.get("location") as string, "ext_di");
      expect(back.headers.get("location")).toBe(login);
      const page = await b.fetch(login);
      expect(page.status).toBe(200);
      expect(await page.text()).toContain("Signed in as ext_di@example.com.");
    },
    T,
  );
});
