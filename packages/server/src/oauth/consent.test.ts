// The authorization page over real HTTP on the loopback, on a real control database and tenant (on
// either backend): signed out, the whole request goes through the sign-in; signed in, the page
// shows the request, and its answer form is good once and only for its sign-in; every refusal
// before the client and redirect URI pass is a page, never a redirect; consent gives a code that
// the token endpoint turns into a working credential. The identity provider is the test's own,
// signing in by a cookie. Fictional IDs, names and clients.

import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CLIENT_FETCH_BOUNDS,
  type ClientFetchBounds,
  ClientFetchLimits,
  type IdentityProvider,
  type IdentityRequest,
  tokenHash,
} from "@fluxvita/saveslot-service";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type OAuthTestBed, oauthTestBed } from "../../../service/src/oauth.fixture.ts";
import { testBackend } from "../../../test-backend/src/index.fixture.ts";

import { PAGE_SCRIPT, redirectSource } from "./consent.ts";
import { wayBack } from "./hand-off.fixture.ts";
import { type KnownApps, parseKnownApps } from "./known-apps.ts";
import { handleOAuth } from "./routes.ts";

const T = 120_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-consent-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const EXT = "https://saveslot.example";
const TENANT = `tn_${"8".repeat(26)}` as const;
const USER = `u_${"1".repeat(26)}` as const;
const DISABLED = `u_${"2".repeat(26)}` as const;
const NO_TENANT = `u_${"3".repeat(26)}` as const;
const NOW = "2026-11-21T08:00:00.000Z";
const ID = "https://client.example/oauth/client.json";
const REDIRECT = "https://client.example/callback";
const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

const left = (s: number) => new Date(Date.parse(NOW) + s * 1000).toISOString();
/** Sign-ins of the stand-in provider, by the value of its `sid` cookie. */
const SIGN_INS = new Map([
  ["s-user", { user: USER, session: "session-1", name: "Alex <Example>", expiresAt: left(3600) }],
  ["s-user-2", { user: USER, session: "session-2", name: "Alex <Example>", expiresAt: left(3600) }],
  ["s-disabled", { user: DISABLED, session: "session-3", name: "Old", expiresAt: left(3600) }],
  ["s-no-tenant", { user: NO_TENANT, session: "session-4", name: "New", expiresAt: left(3600) }],
  // The login of `s-user`, read again when it has less time left than a code lasts.
  [
    "s-user-ending",
    { user: USER, session: "session-1", name: "Alex <Example>", expiresAt: left(59) },
  ],
  // A login with exactly a code's lifetime left.
  ["s-user-60", { user: USER, session: "session-5", name: "Alex <Example>", expiresAt: left(60) }],
]);
let loginsBegun: string[] = [];
/** The `sid` cookie of each sign-in ended, in order. */
let loginsEnded: string[] = [];
/** The client each sign-in begun was given, in order: undefined where none was. */
let clientsBegun: (string | undefined)[] = [];
/** The options each sign-in begun was given, in order. */
let optionsBegun: (
  | { readonly client?: string; readonly promptLogin?: boolean; readonly loginHint?: string }
  | undefined
)[] = [];
const identity: IdentityProvider = {
  currentUser: async (req: IdentityRequest) => SIGN_INS.get(req.cookies.get("sid") ?? ""),
  beginLogin: async (_req, returnTo, o) => {
    loginsBegun.push(returnTo);
    clientsBegun.push(o?.client);
    optionsBegun.push(o);
    return {
      kind: "redirect",
      location: `/account/login?return_to=${encodeURIComponent(returnTo)}`,
    };
  },
  userState: async (user) => (user === DISABLED ? "disabled" : "active"),
  // Ends the sign-in of the browser's `sid` cookie: recorded, and the cookie cleared.
  endLogin: async (req) => {
    loginsEnded.push(req.cookies.get("sid") ?? "");
    return [{ name: "sid", value: "", path: "/", maxAgeSeconds: 0, secure: true }];
  },
  paths: new Set<string>(),
  handle: async () => undefined,
  // Sessions are the token endpoint's (`bed.deps.identity`), never the page's.
  endLoginById: async () => {},
  inLogin: async () => {
    throw new Error("not used here");
  },
  issueUserSession: async () => {
    throw new Error("the page issues no session");
  },
};

let bed: OAuthTestBed;
/** Bounds on fetching client documents for the next request; the bed's when undefined. */
let bounds: ClientFetchBounds | undefined;
let server: Server;
let base: string;
let clientName = "Example <Agent>";
/** The redirect URIs the client document lists. */
let redirects = [REDIRECT];
/** The deployment's known apps, when a test sets them. */
let known: KnownApps | undefined;
let names = 0;
/** A connection name not used before in this file's tenant. */
const freshName = (what: string) => `${what} ${names++}`;

beforeAll(async () => {
  bed = await oauthTestBed({
    backend: testBackend(),
    dir: root,
    tenant: TENANT,
    user: USER,
    now: NOW,
    external: EXT,
    fetchClient: async () => ({
      body: new TextEncoder().encode(
        JSON.stringify({ client_id: ID, client_name: clientName, redirect_uris: redirects }),
      ),
    }),
  });
  // The CLI's code is redeemed from the login it was consented under.
  bed.logins.set("session-1", USER);
  const deps = bed.deps;
  server = createServer((req, res) => {
    handleOAuth(req, res, {
      deps: bounds === undefined ? deps : { ...deps, clientFetches: new ClientFetchLimits(bounds) },
      identity,
      remote: () => "127.0.0.1",
      now: () => NOW,
      log: () => {},
      warn: () => {},
      ...(known === undefined ? {} : { knownApps: known }),
    }).then((handled) => {
      if (!handled) {
        res.writeHead(404);
        res.end();
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, T);
afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  await bed?.close();
}, T);

beforeEach(async () => {
  loginsBegun = [];
  clientsBegun = [];
  optionsBegun = [];
  loginsEnded = [];
  clientName = "Example <Agent>";
  redirects = [REDIRECT];
  known = undefined;
  await bed.control.write((tx) => tx.exec("DELETE FROM oauth_clients"));
});

const query = (o: Record<string, string | undefined> = {}) => {
  const q = new URLSearchParams();
  const all: Record<string, string | undefined> = {
    client_id: ID,
    redirect_uri: REDIRECT,
    response_type: "code",
    code_challenge: CHALLENGE,
    code_challenge_method: "S256",
    state: "st-1",
    ...o,
  };
  for (const [k, v] of Object.entries(all)) if (v !== undefined) q.append(k, v);
  return q.toString();
};

const get = (q: string, sid?: string, lang?: string) =>
  fetch(`${base}/oauth/authorize?${q}`, {
    redirect: "manual",
    headers: {
      ...(sid === undefined ? {} : { cookie: `__proto__=x; sid=${sid}` }),
      ...(lang === undefined ? {} : { "accept-language": lang }),
    },
  });

const post = (q: string, sid: string | undefined, body: string) =>
  fetch(`${base}/oauth/authorize?${q}`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      ...(sid === undefined ? {} : { cookie: `sid=${sid}` }),
    },
    body,
  });

/** The page's form token and prefilled name. */
async function shown(r: Response) {
  const html = await r.text();
  return {
    html,
    token: /name="form_token" value="([^"]+)"/.exec(html)?.[1] as string,
    name: /name="name" maxlength="100" required value="([^"]*)"/.exec(html)?.[1],
  };
}

/** The pages' policy; `formSource`, where the consent page's forms may go besides this service. */
const csp = (formSource?: string) =>
  `default-src 'none'; script-src 'sha256-${createHash("sha256").update(PAGE_SCRIPT).digest("base64")}'; style-src 'unsafe-inline'; img-src data:; form-action 'self'${formSource === undefined ? "" : ` ${formSource}`}; frame-ancestors 'none'; base-uri 'none'`;

/** Headers of a page; its forms go to this service only unless `formSource` is given. */
function expectPageHeaders(r: Response, formSource?: string) {
  expect(r.headers.get("content-security-policy")).toBe(csp(formSource));
  expect(r.headers.get("x-frame-options")).toBe("DENY");
  expect(r.headers.get("cache-control")).toBe("no-store");
  // Not no-referrer: under it a browser posts the page's forms with `Origin: null`.
  expect(r.headers.get("referrer-policy")).toBe("same-origin");
}

const entities = (s: string) =>
  s
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&amp;", "&");

/** The answer; `range`, its slot range, all when not given. */
const allow = (token: string, more = "", range = "range=all") =>
  `form_token=${encodeURIComponent(token)}&decision=allow&${range}&scope=saveslot.read&scope=saveslot.write&name=${encodeURIComponent(freshName("Laptop"))}${more}`;

describe("the slot range (05-surfaces «Choosing the slot range»)", () => {
  const A = `sl_${"A".repeat(16)}`;
  const B = `sl_${"B".repeat(16)}`;
  const NEW = `sl_${"C".repeat(16)}`;
  beforeEach(async () => {
    await bed.tenant.write((tx) =>
      tx.exec(`DELETE FROM slots; UPDATE principals SET state = 'revoked' WHERE kind = 'connection';
        INSERT INTO slots (id, name, timezone) VALUES ('${B}', 'home <b>', 'UTC'), ('${A}', 'health', 'UTC')`),
    );
  });
  // The other tests' tenant has no slot, and no connection in use with only some.
  afterAll(async () => {
    await bed.tenant.write((tx) =>
      tx.exec(
        "DELETE FROM slots; UPDATE principals SET state = 'revoked' WHERE kind = 'connection'",
      ),
    );
  }, T);

  const sql = (s: string) => bed.tenant.write((tx) => tx.exec(s));
  /** What the page has chosen: its choice, and the slots ticked. */
  const chosen = (html: string) => ({
    choice: /name="range" value="([^"]+)" checked/.exec(html)?.[1],
    ticked: [...html.matchAll(/name="slot" value="([^"]+)" checked/g)].map((m) => m[1]),
  });
  const codes = async () =>
    (
      await bed.control.read((tx) =>
        tx.query<{ slot_range: string }>("SELECT slot_range FROM oauth_codes"),
      )
    ).rows.map((r) => JSON.parse(r.slot_range));
  /** Authorizes with a range and redeems the code. */
  const authorize = async (range: string) => {
    const q = query();
    const a = await shown(await get(q, "s-user"));
    const to = await wayBack(await post(q, "s-user", allow(a.token, "", range)));
    const r = await fetch(`${base}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: to.searchParams.get("code") as string,
        code_verifier: VERIFIER,
        client_id: ID,
        redirect_uri: REDIRECT,
      }).toString(),
    });
    expect(r.status).toBe(200);
    // The app is not told its range: all it is given, whole. The random parts by their shape, not
    // searched for a word: one may hold any few letters.
    expect(`${to.origin}${to.pathname}${to.hash}`).toBe(REDIRECT);
    expect(Object.fromEntries(to.searchParams)).toEqual({
      code: expect.stringMatching(/^[\w-]{43}$/),
      state: "st-1",
      iss: EXT,
    });
    expect(await r.json()).toEqual({
      access_token: expect.stringMatching(/^[a-z]+_[\w-]{43}$/),
      token_type: "Bearer",
      expires_in: expect.any(Number),
      scope: "saveslot.read saveslot.write",
      refresh_token: expect.stringMatching(/^[a-z]+_[\w-]{43}$/),
    });
  };
  const LAST =
    "WHERE id = (SELECT id FROM principals WHERE via = 'oauth' ORDER BY registered_seq DESC LIMIT 1)";

  it(
    "all is chosen beforehand; the slots are listed by name, escaped, none ticked, one being deleted left out",
    async () => {
      await sql(
        `INSERT INTO slots (id, name, timezone, frozen_by) VALUES ('${NEW}', 'old', 'UTC', 'pi_x')`,
      );
      const { html } = await shown(await get(query(), "s-user"));
      expect(chosen(html)).toEqual({ choice: "all", ticked: [] });
      const names = [...html.matchAll(/name="slot" value="[^"]+"><bdi>([^<]*)<\/bdi>/g)];
      expect(names.map((m) => m[1])).toEqual(["health", "home &lt;b&gt;"]);
      expect(html).toContain("Slots created later are not included.");
      expect(html).toContain("With only some slots, the app");
      const reads = await shown(await get(query({ scope: "saveslot.read" }), "s-user"));
      expect(reads.html).not.toContain("With only some slots, the app");
      // The CLI's sign-in has no range.
      const cli = await get(
        query({ client_id: "saveslot-cli", redirect_uri: "http://127.0.0.1:5123/callback" }),
        "s-user",
      );
      expect(cli.status).toBe(200);
      expect(await cli.text()).not.toContain('name="range"');
    },
    T,
  );

  it.each([
    ["no range", "x=1", "Choose which slots the app can use.", undefined, []],
    ["none ticked", "range=chosen", "Tick at least one slot", "chosen", []],
    [
      "a slot that is gone",
      `range=chosen&slot=${A}&slot=${NEW}`,
      "A slot you chose is gone.",
      "chosen",
      [A],
    ],
  ])(
    "%s: the page again with what was filled in, no code",
    async (_, range, problem, choice, ticked) => {
      const q = query();
      const before = (await codes()).length;
      const a = await shown(await get(q, "s-user"));
      const { html, name } = await shown(await post(q, "s-user", allow(a.token, "", range)));
      expect(html).toContain(problem);
      expect(chosen(html)).toEqual({ choice, ticked });
      expect(name).toMatch(/^Laptop /);
      expect(html).not.toContain('value="saveslot.schema" checked');
      expect(await codes()).toHaveLength(before);
    },
    T,
  );

  it.each(["range=some", "range=all&range=chosen", "range="])(
    "%s: an error page, no code",
    async (range) => {
      const q = query();
      const before = (await codes()).length;
      const a = await shown(await get(q, "s-user"));
      const r = await post(q, "s-user", allow(a.token, "", range));
      expect(r.status).toBe(400);
      expect(await r.text()).not.toContain("form_token");
      expect(await codes()).toHaveLength(before);
    },
    T,
  );

  it(
    "a name refused: the range stays as it was filled in; Deny does not look at it",
    async () => {
      const q = query();
      const a = await shown(await get(q, "s-user"));
      const sent = `form_token=${a.token}&decision=allow&range=chosen&slot=${B}&scope=saveslot.read&name=`;
      const again = await shown(await post(q, "s-user", sent));
      expect(chosen(again.html)).toEqual({ choice: "chosen", ticked: [B] });
      const denied = await post(
        q,
        "s-user",
        `form_token=${again.token}&decision=deny&range=chosen`,
      );
      expect((await wayBack(denied)).searchParams.get("error")).toBe("access_denied");
    },
    T,
  );

  it(
    "an app whose connection has some slots: those are filled in when it authorizes again, also after a used form",
    async () => {
      await authorize(`range=chosen&slot=${B}&slot=${A}&slot=${A}`);
      expect((await shown(await get(query(), "s-user"))).html).toContain(
        "Filled in from the connection",
      );
      await sql(`UPDATE slots SET frozen_by = 'pi_x' WHERE id = '${A}'`);
      const { html } = await shown(await get(query(), "s-user"));
      expect(chosen(html)).toEqual({ choice: "chosen", ticked: [B] });
      expect(html).toContain("1 of its slots is gone.");
      const used = await shown(await post(query(), "s-user", allow("not-a-token")));
      expect(used.html).toContain("back to its defaults");
      expect(chosen(used.html)).toEqual({ choice: "chosen", ticked: [B] });
      // Widened since: all again.
      await sql(`UPDATE principals SET slots = NULL ${LAST}`);
      expect(chosen((await shown(await get(query(), "s-user"))).html).choice).toBe("all");
    },
    T,
  );

  it(
    "with none of its slots left, or no slot at all: still only the slots chosen, none ticked; both choices given",
    async () => {
      await authorize(`range=chosen&slot=${A}`);
      await sql(`DELETE FROM slots WHERE id = '${A}'`);
      const some = await shown(await get(query(), "s-user"));
      expect(chosen(some.html)).toEqual({ choice: "chosen", ticked: [] });
      await sql("DELETE FROM slots");
      const q = query();
      const none = await shown(await get(q, "s-user"));
      expect(chosen(none.html)).toEqual({ choice: "chosen", ticked: [] });
      expect(none.html).toContain('type="radio" name="range" value="all"');
      const again = await shown(await post(q, "s-user", allow(none.token, "", "range=chosen")));
      expect(again.html).toContain("Tick at least one slot");
      expect(chosen(again.html).choice).toBe("chosen");
      await wayBack(await post(q, "s-user", allow(again.token)));
      expect((await codes()).at(-1)).toBe("all");
    },
    T,
  );
});

describe("signed out", () => {
  it(
    "the sign-in starts with the whole request as the way back",
    async () => {
      const q = query({ scope: "saveslot.read" });
      const r = await get(q);
      expect(r.status).toBe(302);
      expect(loginsBegun).toEqual([`/oauth/authorize?${q}`]);
      // The request's client goes with it, for the external login to keep.
      expect(clientsBegun).toEqual([ID]);
      expect(r.headers.get("location")).toBe(
        `/account/login?return_to=${encodeURIComponent(`/oauth/authorize?${q}`)}`,
      );
    },
    T,
  );

  it(
    "a request too long to go through the sign-in: a page",
    async () => {
      const r = await get(query({ state: "x".repeat(5000) }));
      expect(r.status).toBe(400);
      expect(loginsBegun).toEqual([]);
    },
    T,
  );
});

describe("fetching the client document bounded: its own page, not the client's error", () => {
  it.each<[string, Partial<ClientFetchBounds>, number, string]>([
    ["past the source's fetches", { perSource: 0 }, 429, "Too many requests"],
    ["fetches under way at their bound", { concurrent: 0 }, 503, "SaveSlot is busy"],
  ])(
    "%s: %i",
    async (_, b, status, text) => {
      bounds = { ...CLIENT_FETCH_BOUNDS, ...b };
      try {
        const r = await get(query(), "s-user");
        expect(r.status).toBe(status);
        expect(r.headers.get("location")).toBeNull();
        expect(await r.text()).toContain(text);
      } finally {
        bounds = undefined;
      }
    },
    T,
  );
});

describe("refused before the client and its redirect URI pass: a page, never a redirect", () => {
  it.each([
    ["an unusable client", { client_id: "http://client.example/c.json" }],
    ["a redirect URI the client did not list", { redirect_uri: "https://evil.example/cb" }],
  ])(
    "%s",
    async (_, change) => {
      const r = await get(query(change), "s-user");
      expect(r.status).toBe(400);
      expect(r.headers.get("location")).toBeNull();
      expectPageHeaders(r);
    },
    T,
  );

  it(
    "after they pass, an error goes back to the client with state and issuer",
    async () => {
      const r = await get(query({ response_type: "token" }), "s-user");
      expect(r.status).toBe(302);
      const to = new URL(r.headers.get("location") as string);
      expect(`${to.origin}${to.pathname}`).toBe(REDIRECT);
      expect(Object.fromEntries(to.searchParams)).toEqual({
        error: "unsupported_response_type",
        state: "st-1",
        iss: EXT,
      });
    },
    T,
  );
});

describe("signed in", () => {
  it(
    "the page: the client's name escaped, its host, who is signed in, a free name, the scopes",
    async () => {
      const r = await get(query(), "s-user");
      expect(r.status).toBe(200);
      // The tab's icon: the SaveSlot mark, written in the page, nothing loaded.
      expect(await r.clone().text()).toContain('<link rel="icon" href="data:image/svg+xml,');
      expectPageHeaders(r, "https://client.example");
      const { html, token, name } = await shown(r);
      expect(html).not.toContain("<Agent>");
      expect(html).toContain("Example &lt;Agent&gt;");
      expect(html).toContain('<p class="host">client.example</p>');
      expect(html).toContain("Alex &lt;Example&gt;");
      expect(entities(name as string)).toBe("Example <Agent>");
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(html).toContain('name="scope" value="saveslot.write" checked');
    },
    T,
  );

  it(
    "a client asking for no scope: all five offered and ticked, making schemas and deleting marked",
    async () => {
      const { html } = await shown(await get(query(), "s-user"));
      expect(html).toContain('name="scope" value="saveslot.write" checked');
      expect(html).toContain('name="scope" value="saveslot.schema" checked');
      expect(html).toContain('name="scope" value="saveslot.delete" checked');
      expect(html).toContain('name="scope" value="saveslot.artifact" checked');
      expect(html.match(/ checked/g)).toHaveLength(5);
      expect(html.match(/<b class="risk">High risk<\/b>/g)).toHaveLength(2);
      expect(html).toMatch(
        /<legend>Slot range<\/legend><p class="sub">All slots, including ones created later<\/p><input type="hidden" name="range" value="all">/,
      );
      // The mark to think twice stays on making schemas and deleting only.
      const label = (scope: string) =>
        new RegExp(
          `<label class="scope"><input type="checkbox" name="scope" value="${scope}"[^]*?</label>`,
        ).exec(html)?.[0] ?? "";
      expect(label("saveslot.write")).not.toContain('class="risk"');
      expect(label("saveslot.schema")).toContain('class="risk"');
      expect(label("saveslot.delete")).toContain('class="risk"');
      expect(label("saveslot.artifact")).not.toContain('class="risk"');
    },
    T,
  );

  it(
    "a client document whose host the deployment knows: the list's name and icon, prefilled as the name",
    async () => {
      const icon = "data:image/png;base64,iVBORw0KGgo=";
      known = parseKnownApps(
        JSON.stringify([{ name: "Listed Client", icon, hosts: ["client.example"] }]),
      );
      const { html, name } = await shown(await get(query(), "s-user"));
      expect(html).toContain(
        `<h1 class="app"><img src="${icon}" alt="" width="32" height="32"><span>Allow Listed Client to access SaveSlot</span></h1>`,
      );
      expect(html).not.toContain("Example &lt;Agent&gt;");
      expect(entities(name as string)).toMatch(/^Listed Client( \d+)?$/);
    },
    T,
  );

  it(
    "a known app with its operator and notice: both shown in the page's language, the link the only markup",
    async () => {
      const icon = "data:image/png;base64,iVBORw0KGgo=";
      const entry = {
        name: "Listed Client",
        icon,
        operator: "Example <Data> Ltd.",
        notice: {
          en: "Reads your records <b>to answer</b>; withdraw under Connections. See https://client.example/privacy?a=1&b=2.",
          "zh-CN": "读取你的记录用于回答；在“连接”里撤回。详见 https://client.example/privacy。",
        },
      };
      known = parseKnownApps(JSON.stringify([{ ...entry, hosts: ["client.example"] }]));
      const en = (await shown(await get(query(), "s-user", "en"))).html;
      expect(en).toContain(
        '<span>Allow Listed Client to access SaveSlot</span></h1>\n<p class="sub">Operated by Example &lt;Data&gt; Ltd.</p>',
      );
      expect(en).toContain(
        '<p class="note notice">Reads your records &lt;b&gt;to answer&lt;/b&gt;; withdraw under Connections. See <a href="https://client.example/privacy?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">https://client.example/privacy?a=1&amp;b=2</a>.</p>',
      );
      const zh = (await shown(await get(query(), "s-user", "zh-CN"))).html;
      expect(zh).toContain(
        '<span>授权 Listed Client 访问 SaveSlot</span></h1>\n<p class="sub">运营方：Example &lt;Data&gt; Ltd.</p>',
      );
      expect(zh).toContain(
        '<p class="note notice">读取你的记录用于回答；在“连接”里撤回。详见 <a href="https://client.example/privacy" target="_blank" rel="noopener noreferrer">https://client.example/privacy</a>。</p>',
      );

      // A notice without a link: escaped all the same.
      known = parseKnownApps(
        JSON.stringify([
          {
            ...entry,
            notice: { en: 'Reads <b>records</b> & "notes"; no link.' },
            hosts: ["client.example"],
          },
        ]),
      );
      const plain = (await shown(await get(query(), "s-user", "en"))).html;
      expect(plain).toContain(
        '<p class="note notice">Reads &lt;b&gt;records&lt;/b&gt; &amp; &quot;notes&quot;; no link.</p>',
      );

      // A client the list does not have: no operator, no notice, the page as before.
      known = parseKnownApps(JSON.stringify([{ ...entry, hosts: ["other.example"] }]));
      const other = (await shown(await get(query(), "s-user", "en"))).html;
      expect(other).not.toContain("Example &lt;Data&gt; Ltd.");
      expect(other).not.toContain('class="note notice"');
      expect(other).toContain('<p class="host">client.example</p>');
    },
    T,
  );

  it(
    "the client host follows its name in both languages",
    async () => {
      for (const lang of ["en", "zh-CN"]) {
        const { html } = await shown(await get(query(), "s-user", lang));
        expect(html, lang).toMatch(/<h1>[^<]*Example &lt;Agent&gt;[^<]*<\/h1>/);
        expect(html, lang).toContain('<p class="host">client.example</p>');
      }
    },
    T,
  );

  it(
    "shows the account only in the header; the CLI's page, whose callback is always loopback, says nothing of where it returns",
    async () => {
      for (const lang of ["en", "zh-CN"]) {
        for (const q of [
          query(),
          query({ client_id: "saveslot-cli", redirect_uri: "http://127.0.0.1:49152/callback" }),
        ]) {
          const { html } = await shown(await get(q, "s-user", lang));
          expect(html).not.toMatch(/name-hint/);
          expect(html).toMatch(
            /<header>.*popovertarget="account".*Alex &lt;Example&gt;.*<\/header>/,
          );
          expect(html.match(/Alex &lt;Example&gt;/g)).toHaveLength(1);
        }
        const cli = await shown(
          await get(
            query({ client_id: "saveslot-cli", redirect_uri: "http://127.0.0.1:49152/callback" }),
            "s-user",
            lang,
          ),
        );
        expect(cli.html).not.toMatch(/Returns to|完成后回到|127[.]0[.]0[.]1:49152/);
      }
    },
    T,
  );

  it(
    "a client ID document, on the deployment's list or not: the page says where the code goes, a loopback callback as this computer, an app's scheme as this device",
    async () => {
      // The client ID's host vouches for the name, not for the callback: any program on this
      // computer can start a request with a listed app's ID and a loopback callback of its own
      // (05 §15).
      const icon = "data:image/png;base64,iVBORw0KGgo=";
      for (const listed of [false, true]) {
        known = listed
          ? parseKnownApps(
              JSON.stringify([{ name: "Listed Client", icon, hosts: ["client.example"] }]),
            )
          : undefined;
        redirects = ["http://localhost:49152/callback"];
        await bed.control.write((tx) => tx.exec("DELETE FROM oauth_clients"));
        const q = query({ redirect_uri: "http://localhost:49152/callback" });
        const en = (await shown(await get(q, "s-user", "en"))).html;
        expect(en, `listed ${listed}`).toContain(
          '<p class="sub returns">Returns to <strong>localhost:49152</strong> on this computer</p>',
        );
        const zh = (await shown(await get(q, "s-user", "zh-CN"))).html;
        expect(zh, `listed ${listed}`).toContain(
          '<p class="sub returns">完成后回到本机的 <strong>localhost:49152</strong></p>',
        );
      }
      // A web callback: its host.
      known = undefined;
      redirects = [REDIRECT];
      await bed.control.write((tx) => tx.exec("DELETE FROM oauth_clients"));
      const web = (await shown(await get(query(), "s-user", "en"))).html;
      expect(web).toContain(
        '<p class="sub returns">Returns to <strong>client.example</strong></p>',
      );
      // An app's own scheme: the scheme, on this device.
      redirects = ["com.example.app:/oauth/callback"];
      await bed.control.write((tx) => tx.exec("DELETE FROM oauth_clients"));
      const app = query({ redirect_uri: "com.example.app:/oauth/callback" });
      expect((await shown(await get(app, "s-user", "en"))).html).toContain(
        '<p class="sub returns">Returns to <strong>com.example.app:</strong> on this device</p>',
      );
      expect((await shown(await get(app, "s-user", "zh-CN"))).html).toContain(
        '<p class="sub returns">完成后回到本机应用 <strong>com.example.app:</strong></p>',
      );
    },
    T,
  );

  it(
    "deleting records, asked for: offered and ticked, labelled as deleting, in both page languages",
    async () => {
      // An app holding the scope can confirm a deletion (05-surfaces §15): the label says no more
      // than that.
      const q = query({ scope: "saveslot.read saveslot.delete" });
      for (const [lang, label] of [
        ["en", "Delete records</"],
        ["zh-CN", "删除记录</"],
      ] as const) {
        const { html } = await shown(await get(q, "s-user", lang));
        expect(html, lang).toContain('name="scope" value="saveslot.delete" checked');
        expect(html, lang).toContain(label);
      }
    },
    T,
  );

  it(
    "a client asking for all four scopes: all four offered and ticked",
    async () => {
      const q = query({ scope: "saveslot.read saveslot.write saveslot.schema saveslot.delete" });
      const { html } = await shown(await get(q, "s-user"));
      expect(html).toContain('name="scope" value="saveslot.write" checked');
      expect(html).toContain('name="scope" value="saveslot.schema" checked');
      expect(html).toContain('name="scope" value="saveslot.delete" checked');
      expect(html.match(/ checked/g)).toHaveLength(4);
      // Asked for read and schema only: those two offered and ticked, writing not offered.
      const narrow = await shown(
        await get(query({ scope: "saveslot.read saveslot.schema" }), "s-user"),
      );
      expect(narrow.html).toContain('name="scope" value="saveslot.schema" checked');
      expect(narrow.html).not.toContain('value="saveslot.write"');
      expect(narrow.html.match(/ checked/g)).toHaveLength(2);
    },
    T,
  );

  it(
    "in Chinese when the browser's first language is Chinese, in English otherwise",
    async () => {
      expect((await shown(await get(query(), "s-user", "zh-CN,en;q=0.8"))).html).toContain(
        '<html lang="zh-CN">',
      );
      expect((await shown(await get(query(), "s-user", "en-US,zh;q=0.9"))).html).toContain(
        '<html lang="en">',
      );
    },
    T,
  );

  it(
    "the page's forms may go to this service and to the origin of the request's redirect URI only",
    async () => {
      // A browser checks the redirect after the answer against form-action too (05
      // «The response headers of the authorization page, the verification page and their error pages»): without the redirect URI's origin the client never
      // gets its code. Only the origin, or the scheme, is written: never the rest of the URI.
      for (const [uri, source] of [
        ["http://127.0.0.1:61433/callback", "http://127.0.0.1:61433"],
        ["http://localhost:58520/callback", "http://localhost:58520"],
        ["https://client.example:8443/cb?from=app", "https://client.example:8443"],
        ["com.example.app:/oauth/callback", "com.example.app:"],
        ["https://client.example/cb;form-action%20*", "https://client.example"],
        ["https://client.example/cb;form-action *", "https://client.example"],
      ]) {
        redirects = [uri as string];
        await bed.control.write((tx) => tx.exec("DELETE FROM oauth_clients"));
        const r = await get(query({ redirect_uri: uri }), "s-user");
        expect(r.status, uri).toBe(200);
        expectPageHeaders(r, source);
      }
    },
    T,
  );

  it(
    "the page shown again after an answer it refused allows the redirect URI's origin too",
    async () => {
      const q = query();
      const a = await shown(await get(q, "s-user"));
      const r = await post(
        q,
        "s-user",
        `form_token=${encodeURIComponent(a.token)}&decision=allow&scope=saveslot.read&name=`,
      );
      expect(r.status).toBe(200);
      expect((await shown(r)).token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expectPageHeaders(r, "https://client.example");
    },
    T,
  );

  it(
    "a disabled user, or one without a tenant: a page",
    async () => {
      expect((await get(query(), "s-disabled")).status).toBe(403);
      expect((await get(query(), "s-no-tenant")).status).toBe(403);
    },
    T,
  );
});

describe("the answer", () => {
  it(
    "to an https client, a page that refreshes to its redirect URI, not a redirect: a callback that sends the browser on to another origin is not stopped by form-action",
    async () => {
      const state = `a"b<c>&d'e`;
      const q = query({ state });
      const a = await shown(await get(q, "s-user"));
      const r = await post(q, "s-user", allow(a.token));
      const html = await r.clone().text();
      expect(html).not.toContain("<c>");
      expect(html).toContain('<span class="screen" aria-hidden="true">OK</span>');
      expect(html).toContain('<span class="host">client.example</span>');
      const to = await wayBack(r);
      expect(`${to.origin}${to.pathname}`).toBe(REDIRECT);
      expect(to.searchParams.get("state")).toBe(state);
      expect(to.searchParams.get("iss")).toBe(EXT);
      expect(to.searchParams.get("code")).toBeTruthy();
    },
    T,
  );

  it(
    "a form token is good once, and only for the sign-in it was shown to",
    async () => {
      const q = query();
      const codes = async () =>
        (await bed.control.read((tx) => tx.query("SELECT 1 FROM oauth_codes"))).rows.length;
      const a = await shown(await get(q, "s-user"));
      // Another sign-in of the same user: the page again, nothing issued, and the token is used up.
      const before = await codes();
      expect((await post(q, "s-user-2", allow(a.token))).status).toBe(400);
      expect((await post(q, "s-user", allow(a.token))).status).toBe(400);
      expect(await codes()).toBe(before);
      const b = await shown(await get(q, "s-user"));
      const sent = await post(q, "s-user", allow(b.token));
      // The way back to the client carries the code: no referrer goes with it (checked by wayBack).
      expect((await wayBack(sent)).searchParams.has("code")).toBe(true);
      // Sent a second time (a second tap): the page again, with a new token that answers.
      const again = await post(q, "s-user", allow(b.token));
      expect(again.status).toBe(400);
      expectPageHeaders(again, "https://client.example");
      const c = await shown(again);
      expect(c.html).toContain("This page expired and is back to its defaults.");
      expect(c.token).not.toBe(b.token);
      await wayBack(await post(q, "s-user", allow(c.token)));
      expect((await post(q, "s-user", allow("not-a-token"))).status).toBe(400);
      // No token, or two: refused.
      expect((await post(q, "s-user", "decision=allow&scope=saveslot.read&name=x")).status).toBe(
        403,
      );
      const d = await shown(await get(q, "s-user"));
      const twice = `form_token=${encodeURIComponent(d.token)}&${allow(d.token)}`;
      expect((await post(q, "s-user", twice)).status).toBe(403);
    },
    T,
  );

  it(
    "the page shown again for a used form has its defaults, not what that form held",
    async () => {
      const q = query({ scope: "saveslot.read saveslot.write saveslot.schema saveslot.delete" });
      const r = await post(
        q,
        "s-user",
        "form_token=not-a-token&decision=allow&scope=saveslot.read&name=Chosen",
      );
      expect(r.status).toBe(400);
      const { html, name } = await shown(r);
      // The refused form unticked the other three; the defaults tick all four asked for.
      expect(html).toContain('name="scope" value="saveslot.write" checked');
      expect(html).toContain('name="scope" value="saveslot.schema" checked');
      expect(html).toContain('name="scope" value="saveslot.delete" checked');
      expect(html.match(/ checked/g)).toHaveLength(4);
      expect(name).not.toBe("Chosen");
      // The name is not the problem: its field stays folded.
      expect(html).toContain("<details><summary>");
    },
    T,
  );

  it(
    "answered once: the form is not filled back in by the browser, and is marked sent at the first submit",
    async () => {
      const { html } = await shown(await get(query(), "s-user"));
      expect(html).toMatch(/<form method="post" action="[^"]+" autocomplete="off">/);
      expect(html).toContain('value="allow" data-busy="Authorizing…">Allow access</button>');
      expect(html).toContain(`<script>${PAGE_SCRIPT}</script>`);
    },
    T,
  );

  it(
    "a form token is good only for the request its page was shown for",
    async () => {
      // The page of a read-only request; its token sent with another query (another redirect URI
      // and challenge, more scopes): refused, and used up.
      const readOnly = query({ scope: "saveslot.read" });
      const a = await shown(await get(readOnly, "s-user"));
      const other = query({
        scope: "saveslot.read saveslot.write",
        code_challenge: "A".repeat(43),
      });
      expect((await post(other, "s-user", allow(a.token))).status).toBe(400);
      expect((await post(readOnly, "s-user", allow(a.token))).status).toBe(400);
    },
    T,
  );

  it(
    "a login with less time left than a code lasts: the sign-in starts again, on GET",
    async () => {
      const q = query();
      const r = await get(q, "s-user-ending");
      expect(r.status).toBe(302);
      expect(loginsBegun).toEqual([`/oauth/authorize?${q}`]);
      expect(new URL(r.headers.get("location") as string, base).pathname).toBe("/account/login");
      // Exactly a code's lifetime left is enough.
      expect((await get(q, "s-user-60")).status).toBe(200);
    },
    T,
  );

  it(
    "the login nearing its end by the time of the answer: the sign-in starts again, no code",
    async () => {
      const q = query();
      const codes = async () =>
        (await bed.control.read((tx) => tx.query("SELECT 1 FROM oauth_codes"))).rows.length;
      const before = await codes();
      const a = await shown(await get(q, "s-user"));
      const r = await post(q, "s-user-ending", allow(a.token));
      expect(r.status).toBe(302);
      expect(loginsBegun).toEqual([`/oauth/authorize?${q}`]);
      const to = new URL(r.headers.get("location") as string, base);
      expect(to.pathname).toBe("/account/login");
      expect(to.searchParams.has("code")).toBe(false);
      expect(await codes()).toBe(before);
    },
    T,
  );

  it(
    "signed out at the answer: the sign-in starts again, nothing issued",
    async () => {
      const q = query();
      const a = await shown(await get(q, "s-user"));
      const r = await post(q, undefined, allow(a.token));
      expect(r.status).toBe(302);
      expect(loginsBegun).toEqual([`/oauth/authorize?${q}`]);
      expect(new URL(r.headers.get("location") as string, base).pathname).toBe("/account/login");
    },
    T,
  );

  it(
    "deny: access_denied back to the client, no code",
    async () => {
      const q = query();
      const a = await shown(await get(q, "s-user"));
      const r = await post(q, "s-user", `form_token=${encodeURIComponent(a.token)}&decision=deny`);
      const html = await r.clone().text();
      expect(html).not.toContain('class="screen"');
      expect(html).toContain('class="handoff denied"');
      expect(html).toContain("Access denied");
      expect(html).toContain('<span class="host">client.example</span>');
      const to = await wayBack(r);
      expect(Object.fromEntries(to.searchParams)).toEqual({
        error: "access_denied",
        state: "st-1",
        iss: EXT,
      });
    },
    T,
  );

  it.each([
    [
      "without saveslot.read",
      "form_token=TOKEN&decision=allow&scope=saveslot.write&name=n",
      undefined,
    ],
    // A request with no scope is offered every one, so this one asks for reading and writing only.
    [
      "a scope the request did not offer",
      "form_token=TOKEN&decision=allow&scope=saveslot.read&scope=saveslot.delete&name=n",
      "saveslot.read saveslot.write",
    ],
  ])(
    "scopes tampered %s: refused, no code",
    async (_, body, scope) => {
      const q = query({ scope });
      const a = await shown(await get(q, "s-user"));
      const r = await post(q, "s-user", body.replace("TOKEN", encodeURIComponent(a.token)));
      expect(r.status).toBe(400);
      expect(r.headers.get("location")).toBeNull();
    },
    T,
  );

  it(
    "a name taken: the page again, with the problem and a new form token",
    async () => {
      const q = query();
      const first = await shown(await get(q, "s-user"));
      const name = freshName("Desk");
      const ok = await post(
        q,
        "s-user",
        `form_token=${encodeURIComponent(first.token)}&decision=allow&range=all&scope=saveslot.read&name=${encodeURIComponent(name)}`,
      );
      const code = (await wayBack(ok)).searchParams.get("code") as string;
      // Redeemed: the name is now a connection instance's.
      await fetch(`${base}/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          code_verifier: VERIFIER,
          client_id: ID,
          redirect_uri: REDIRECT,
        }).toString(),
      });
      const second = await shown(await get(q, "s-user"));
      const again = await post(
        q,
        "s-user",
        `form_token=${encodeURIComponent(second.token)}&decision=allow&range=all&scope=saveslot.read&name=${encodeURIComponent(name)}`,
      );
      expect(again.status).toBe(200);
      const page = await shown(again);
      expect(page.html).toContain("That name is taken");
      expect(page.token).not.toBe(second.token);
    },
    T,
  );

  it(
    "form fields named __proto__ and constructor are fields like any other",
    async () => {
      const q = query();
      const a = await shown(await get(q, "s-user"));
      const r = await post(q, "s-user", allow(a.token, "&__proto__=1&constructor=2"));
      await wayBack(r);
    },
    T,
  );
});

describe("consent to token", () => {
  it(
    "a connection instance: the code redeemed is a credential that expires in an hour",
    async () => {
      const q = query();
      const a = await shown(await get(q, "s-user"));
      const r = await post(q, "s-user", allow(a.token));
      const to = await wayBack(r);
      expect(to.searchParams.get("state")).toBe("st-1");
      expect(to.searchParams.get("iss")).toBe(EXT);
      const t = await fetch(`${base}/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: to.searchParams.get("code") as string,
          code_verifier: VERIFIER,
          client_id: ID,
          redirect_uri: REDIRECT,
        }).toString(),
      });
      expect(t.status).toBe(200);
      const body = (await t.json()) as { access_token: string; scope: string };
      expect(body.scope).toBe("saveslot.read saveslot.write");
      expect(await bed.cp.credential(tokenHash(body.access_token))).toMatchObject({
        kind: "connection",
        tenant: TENANT,
        expiresAt: "2026-11-21T09:00:00.000Z",
      });
    },
    T,
  );

  it(
    "a client assertion sent along is ignored: a public client's code is redeemed on PKCE alone",
    async () => {
      // A client that prefers private_key_jwt may still send one; it is neither checked nor refused.
      const q = query();
      const a = await shown(await get(q, "s-user"));
      const r = await post(q, "s-user", allow(a.token));
      const t = await fetch(`${base}/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: (await wayBack(r)).searchParams.get("code") as string,
          code_verifier: VERIFIER,
          client_id: ID,
          redirect_uri: REDIRECT,
          client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
          client_assertion: "eyJhbGciOiJSUzI1NiJ9.eyJpc3MiOiJ4In0.c2ln",
        }).toString(),
      });
      expect(t.status).toBe(200);
      const body = (await t.json()) as { access_token: string };
      expect(await bed.cp.credential(tokenHash(body.access_token))).toMatchObject({
        kind: "connection",
        tenant: TENANT,
      });
    },
    T,
  );

  it(
    "the CLI: no name, no scopes; its code is a user session",
    async () => {
      const cli = "http://127.0.0.1:49152/callback";
      const q = query({ client_id: "saveslot-cli", redirect_uri: cli });
      const page = await shown(await get(q, "s-user"));
      expect(page.name).toBeUndefined();
      expect(page.html).not.toContain('name="scope"');
      const r = await post(
        q,
        "s-user",
        `form_token=${encodeURIComponent(page.token)}&decision=allow`,
      );
      // A loopback redirect URI: the 302 itself, as nothing there sends the browser on.
      expect(r.status).toBe(302);
      const code = new URL(r.headers.get("location") as string).searchParams.get("code") as string;
      const t = await fetch(`${base}/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          code_verifier: VERIFIER,
          client_id: "saveslot-cli",
          redirect_uri: cli,
        }).toString(),
      });
      expect(((await t.json()) as { access_token: string }).access_token).toMatch(/^sls_/);
    },
    T,
  );
});

describe("redirectSource", () => {
  it("is the origin of an http or https URI, the scheme of another, nothing else of the URI", () => {
    expect(redirectSource("http://127.0.0.1:61433/callback")).toBe("http://127.0.0.1:61433");
    expect(redirectSource("https://client.example:443/cb")).toBe("https://client.example");
    expect(redirectSource("https://client.example/cb;x y\nz")).toBe("https://client.example");
    expect(redirectSource("com.example.app:/cb; script-src *")).toBe("com.example.app:");
    expect(redirectSource("not a URI")).toBeUndefined();
  });
});

describe("use another account", () => {
  it(
    "the page offers it after its answers, so that Enter still allows, sent without the name's check",
    async () => {
      const { html } = await shown(await get(query(), "s-user"));
      const allowAt = html.indexOf('name="decision" value="allow"');
      const switchAt = html.indexOf('name="decision" value="switch"');
      expect(allowAt).toBeGreaterThan(0);
      expect(switchAt).toBeGreaterThan(allowAt);
      expect(html).toMatch(
        /<button type="submit" id="account" popover name="decision" value="switch" formnovalidate>Switch account<\/button>\s*<\/form>/,
      );
      // The CLI's page has it too.
      const cli = await shown(
        await get(
          query({ client_id: "saveslot-cli", redirect_uri: "http://127.0.0.1:8123/callback" }),
          "s-user",
        ),
      );
      expect(cli.html).toContain('value="switch"');
    },
    T,
  );

  it(
    "answered: the sign-in ends, and a page moves on to the same request; no code, the form used",
    async () => {
      const q = query({ scope: "saveslot.read saveslot.write" });
      const { token } = await shown(await get(q, "s-user"));
      const r = await post(q, "s-user", `form_token=${encodeURIComponent(token)}&decision=switch`);
      expect(r.status).toBe(200);
      expectPageHeaders(r);
      expect(loginsEnded).toEqual(["s-user"]);
      expect(r.headers.get("set-cookie")).toMatch(/^sid=; Path=\/; Max-Age=0;/);
      expect(r.headers.get("location")).toBeNull();
      const html = await r.text();
      const to = `/oauth/authorize?${query({ scope: "saveslot.read saveslot.write", prompt: "login" })}`;
      expect(
        entities(/<meta http-equiv="refresh" content="0;url=([^"]+)">/.exec(html)?.[1] ?? ""),
      ).toBe(to);
      expect(entities(/<a href="([^"]+)">Continue/.exec(html)?.[1] ?? "")).toBe(to);
      expect(html).not.toContain("code=");
      // The token was used: allowing with it now is refused, and the page shown again.
      const again = await post(q, "s-user", allow(token));
      expect(again.status).toBe(400);
      expect(loginsEnded).toEqual(["s-user"]);
    },
    T,
  );

  it(
    "the request's own encoding kept byte for byte: only its `prompt` swapped for `prompt=login`",
    async () => {
      // An unencoded redirect_uri and scope, and a `prompt` field of its own: re-encoding them
      // would make the address longer than the one the client sent.
      const q = `${query({ redirect_uri: undefined, scope: undefined })}&prompt=consent&redirect_uri=${REDIRECT}&scope=saveslot.read+saveslot.write`;
      const { token } = await shown(await get(q, "s-user"));
      const r = await post(q, "s-user", `form_token=${encodeURIComponent(token)}&decision=switch`);
      expect(r.status).toBe(200);
      const html = await r.text();
      const to = `/oauth/authorize?${query({ redirect_uri: undefined, scope: undefined })}&redirect_uri=${REDIRECT}&scope=saveslot.read+saveslot.write&prompt=login`;
      expect(entities(/<a href="([^"]+)">Continue/.exec(html)?.[1] ?? "")).toBe(to);
    },
    T,
  );

  it(
    "with a form that is not good: nothing ended, the page shown again",
    async () => {
      const q = query();
      const r = await post(q, "s-user", "form_token=not-one&decision=switch");
      expect(r.status).toBe(400);
      expect(loginsEnded).toEqual([]);
      expect(await r.text()).toContain('name="form_token"');
    },
    T,
  );
});

describe("prompt", () => {
  const back = (o: Record<string, string>) =>
    `${REDIRECT}?${new URLSearchParams({ ...o, state: "st-1", iss: EXT }).toString()}`;

  const REAUTH = "__Host-saveslot_reauth";
  /** The `prompt=login` marker a response sets, as the cookie the browser sends back. */
  const markerOf = (r: Response) => {
    const set = r.headers.getSetCookie().find((c) => c.startsWith(`${REAUTH}=`));
    return set?.split(";")[0] as string;
  };
  const getWith = (q: string, cookie: string) =>
    fetch(`${base}/oauth/authorize?${q}`, { redirect: "manual", headers: { cookie } });

  it(
    "login: a sign-in, signed in or not, coming back to the same request with a one-time marker",
    async () => {
      for (const sid of ["s-user", undefined]) {
        loginsBegun = [];
        const q = query({ prompt: "login", scope: "saveslot.read" });
        optionsBegun = [];
        const r = await get(q, sid);
        expect(r.status).toBe(302);
        expect(loginsBegun).toEqual([`/oauth/authorize?${q}`]);
        expect(optionsBegun).toEqual([{ client: ID, promptLogin: true }]);
        expect(loginsEnded).toEqual([]);
        const set = r.headers.getSetCookie().find((c) => c.startsWith(`${REAUTH}=`));
        expect(set).toMatch(/; Path=\/; Max-Age=600; HttpOnly; SameSite=Lax; Secure$/);
      }
      // With another value beside it, the same.
      loginsBegun = [];
      optionsBegun = [];
      const hinted = query({ prompt: "consent login", login_hint: "  sam@example.com " });
      await get(hinted, "s-user");
      expect(loginsBegun).toEqual([`/oauth/authorize?${hinted}`]);
      expect(optionsBegun).toEqual([
        { client: ID, promptLogin: true, loginHint: "sam@example.com" },
      ]);
      // A login_hint the page would not show is not sent either.
      for (const bad of ["sam\u202eother", "sam\u200bother", `s${"\u0301".repeat(4)}am`]) {
        optionsBegun = [];
        await get(query({ prompt: "login", login_hint: bad }), "s-user");
        expect(optionsBegun).toEqual([{ client: ID, promptLogin: true }]);
      }
    },
    T,
  );

  it(
    "login: back under a login that began after the request, the consent page, once",
    async () => {
      const q = query({ prompt: "login" });
      // Signed in before, and signed out.
      for (const before of ["s-user", undefined]) {
        const marker = markerOf(await get(q, before));
        loginsBegun = [];
        const back = await getWith(q, `${marker}; sid=s-user-2`);
        expect(back.status).toBe(200);
        expect(await back.text()).toContain('value="allow"');
        expect(loginsBegun).toEqual([]);
        // The marker is used: the same return again is a first arrival, so a sign-in.
        const again = await getWith(q, `${marker}; sid=s-user-2`);
        expect(again.status).toBe(302);
        expect(loginsBegun).toEqual([`/oauth/authorize?${q}`]);
      }
    },
    T,
  );

  it(
    "login: the old login on the way back is not used: a sign-in without the marker, login_required with it",
    async () => {
      const q = query({ prompt: "login" });
      const marker = markerOf(await get(q, "s-user"));
      // The return address with the old login and no marker: sent to sign in again.
      loginsBegun = [];
      const bare = await get(q, "s-user");
      expect(bare.status).toBe(302);
      expect(loginsBegun).toEqual([`/oauth/authorize?${q}`]);
      // With the marker and the old login: the sign-in did not happen, and the client is told.
      const old = await getWith(q, `${markerOf(bare)}; sid=s-user`);
      expect([old.status, old.headers.get("location")]).toEqual([
        302,
        back({ error: "login_required" }),
      ]);
      // A marker made for another request, or with another login recorded: not this one's.
      const other = markerOf(await get(query({ prompt: "login", scope: "saveslot.read" })));
      loginsBegun = [];
      expect((await getWith(q, `${other}; sid=s-user-2`)).status).toBe(302);
      const [name, value] = marker.split("=") as [string, string];
      const [m, , key] = value.split(".") as [string, string, string];
      const altered = `${name}=${m}.-.${key}`;
      expect((await getWith(q, `${altered}; sid=s-user-2`)).status).toBe(302);
      expect(loginsBegun).toHaveLength(2);
    },
    T,
  );

  it(
    "login: two requests waiting at once each keep their marker, and each comes back to the consent page",
    async () => {
      // A signed in, sent to sign in; B arrives while A is at its sign-in, with A's marker.
      const a = query({ prompt: "login" });
      const b = query({ prompt: "login", scope: "saveslot.read" });
      const ma = markerOf(await get(a, "s-user"));
      const mb = markerOf(await getWith(b, `${ma}; sid=s-user`));
      // B's cookie keeps A's entry beside its own.
      expect(mb.split("~")).toHaveLength(2);
      expect(mb).toContain(ma.split("=")[1] as string);
      loginsBegun = [];
      // A back under a new login: the consent page; only A's entry taken out.
      const backA = await getWith(a, `${mb}; sid=s-user-2`);
      expect(backA.status).toBe(200);
      const left = markerOf(backA);
      expect(left.split("~")).toHaveLength(1);
      expect(mb).toContain(left.split("=")[1] as string);
      // B back under that login, with what is left: the consent page too; the cookie cleared.
      const backB = await getWith(b, `${left}; sid=s-user-2`);
      expect(backB.status).toBe(200);
      expect(backB.headers.getSetCookie().find((c) => c.startsWith(`${REAUTH}=`))).toMatch(
        /^__Host-saveslot_reauth=; Path=\/; Max-Age=0;/,
      );
      expect(loginsBegun).toEqual([]);
      // In the other order the same: B first, then A.
      const mb2 = markerOf(await get(b, "s-user"));
      const ma2 = markerOf(await getWith(a, `${mb2}; sid=s-user`));
      loginsBegun = [];
      const backB2 = await getWith(b, `${ma2}; sid=s-user-2`);
      expect(backB2.status).toBe(200);
      expect((await getWith(a, `${markerOf(backB2)}; sid=s-user-2`)).status).toBe(200);
      expect(loginsBegun).toEqual([]);
    },
    T,
  );

  it(
    "login: the cookie keeps the four newest requests' markers; an older one's return is a first arrival",
    async () => {
      const qs = ["a", "b", "c", "d", "e"].map((x) => query({ prompt: "login", state: `st-${x}` }));
      let cookie = "";
      for (const q of qs)
        cookie = markerOf(await getWith(q, `${cookie}${cookie === "" ? "" : "; "}sid=s-user`));
      expect(cookie.split("~")).toHaveLength(4);
      loginsBegun = [];
      // The first request's entry was dropped: sent to sign in again.
      expect((await getWith(qs[0] as string, `${cookie}; sid=s-user-2`)).status).toBe(302);
      expect(loginsBegun).toHaveLength(1);
      // The newest comes back to the consent page.
      expect((await getWith(qs[4] as string, `${cookie}; sid=s-user-2`)).status).toBe(200);
    },
    T,
  );

  it(
    "login: back under a new login whose user or tenant is not active, the error page takes the marker out too",
    async () => {
      const q = query({ prompt: "login" });
      for (const sid of ["s-disabled", "s-no-tenant"]) {
        const marker = markerOf(await get(q, "s-user"));
        const r = await getWith(q, `${marker}; sid=${sid}`);
        expect(r.status).toBe(403);
        expect(r.headers.getSetCookie().find((c) => c.startsWith(`${REAUTH}=`))).toMatch(
          /^__Host-saveslot_reauth=; Path=\/; Max-Age=0;/,
        );
      }
    },
    T,
  );

  it(
    "login: a request whose characters a re-encoding would lengthen comes back as it was, to the consent page",
    async () => {
      // 1,755 characters, its `state` 1,500 raw `~`: re-encoded, 4,000 more than the limit allows.
      const q = `${query({ state: undefined, prompt: "login" })}&state=${"~".repeat(1500)}`;
      expect(`/oauth/authorize?${q}`).toHaveLength(1755);
      const r = await get(q, "s-user");
      expect(r.status).toBe(302);
      expect(loginsBegun).toEqual([`/oauth/authorize?${q}`]);
      loginsBegun = [];
      const back = await getWith(q, `${markerOf(r)}; sid=s-user-2`);
      expect(back.status).toBe(200);
      expect(loginsBegun).toEqual([]);
    },
    T,
  );

  it(
    "none: no page; login_required signed out, consent_required signed in; with another value, invalid_request",
    async () => {
      const out = await get(query({ prompt: "none" }));
      expect([out.status, out.headers.get("location")]).toEqual([
        302,
        back({ error: "login_required" }),
      ]);
      // A sign-in ending before a code could be redeemed is one to make again.
      const ending = await get(query({ prompt: "none" }), "s-user-ending");
      expect(ending.headers.get("location")).toBe(back({ error: "login_required" }));
      const signedIn = await get(query({ prompt: "none" }), "s-user");
      expect([signedIn.status, signedIn.headers.get("location")]).toEqual([
        302,
        back({ error: "consent_required" }),
      ]);
      const both = await get(query({ prompt: "none login" }), "s-user");
      expect(both.headers.get("location")).toBe(back({ error: "invalid_request" }));
      expect(loginsBegun).toEqual([]);
      // A redirect URI that is not the client's: a page, never a redirect.
      const bad = await get(query({ prompt: "none", redirect_uri: "https://evil.example/cb" }));
      expect(bad.status).toBe(400);
      expect(bad.headers.get("location")).toBeNull();
    },
    T,
  );

  it(
    "consent, select_account, and a value it does not know: the consent page as without prompt",
    async () => {
      for (const prompt of ["consent", "select_account", "consent select_account", "later"]) {
        const r = await get(query({ prompt }), "s-user");
        expect(r.status).toBe(200);
        expect(await r.text()).toContain('value="switch"');
      }
      expect(loginsBegun).toEqual([]);
    },
    T,
  );
});

describe("login_hint", () => {
  const note = /<span>This app asked for ([^<]*)\.<\/span>/;

  it(
    "another account than the one signed in: said next to the switch, escaped; the same account: nothing",
    async () => {
      const other = await shown(await get(query({ login_hint: "Sam <Other>" }), "s-user"));
      expect(entities(note.exec(other.html)?.[1] ?? "")).toBe("Sam <Other>");
      expect(other.html).not.toContain("Sam <Other>");
      // The signed-in account, in other case and with space around it.
      const same = await shown(await get(query({ login_hint: "  alex <EXAMPLE> " }), "s-user"));
      expect(same.html).not.toMatch(note);
      expect((await shown(await get(query(), "s-user"))).html).not.toMatch(note);
    },
    T,
  );

  it(
    "one too long, with a control, separator or format character, or a run of combining marks: not shown",
    async () => {
      const refused = ["x".repeat(129), "sam\nother", "sam\u0085other", "sam\u2028other"];
      // Format characters: bidirectional controls, zero-width ones, the soft hyphen, a tag.
      const format = ["\u202e", "\u2066", "\u200b", "\u200d", "\u2060", "\u00ad", "\u{e0041}"];
      const marks = "e\u0301\u0302\u0303\u0304";
      for (const hint of [
        ...refused,
        "sam\u2029other",
        ...format.map((c) => `alex${c} <example>`),
        marks,
      ]) {
        const { html } = await shown(await get(query({ login_hint: hint }), "s-user"));
        expect(html).not.toMatch(note);
      }
      const { html } = await shown(await get(query({ login_hint: "x".repeat(128) }), "s-user"));
      expect(html).toMatch(note);
      // Combining marks as a script stacks them, decomposed: shown.
      const stacked = "nguye\u0323\u0302n@example.com";
      expect((await shown(await get(query({ login_hint: stacked }), "s-user"))).html).toMatch(note);
    },
    T,
  );

  it(
    "said again on the page shown again for a form that is not good",
    async () => {
      const r = await post(
        query({ login_hint: "sam@example.com" }),
        "s-user",
        "form_token=x&decision=allow",
      );
      expect(r.status).toBe(400);
      expect(await r.text()).toMatch(note);
    },
    T,
  );
});
