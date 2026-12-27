// Dynamic client registration over real HTTP on the loopback, on a real control database and
// tenant (05-surfaces §15 «Dynamic client registration»): the endpoint and what it answers, its bounds, the metadata
// that names it, the authorization page for such a client — where its code goes as its identity,
// its name as its claim, what it asked for ticked — consent to a working credential, the client known by
// its grant once the key it was signed with is gone, the bound on a user's clients, and the
// deployment turning it off. Fictional IDs, names and clients.

import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CLIENT_FETCH_BOUNDS,
  type ClientFetchBounds,
  ClientFetchLimits,
  DCR_CLIENTS_PER_USER,
  type DerivedKeys,
  type IdentityProvider,
  type IdentityRequest,
  registerClient,
  tokenHash,
} from "@fluxvita/saveslot-service";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type OAuthTestBed, oauthTestBed } from "../../../service/src/oauth.fixture.ts";
import { testBackend } from "../../../test-backend/src/index.fixture.ts";
import { wayBack } from "./hand-off.fixture.ts";
import { type KnownApps, parseKnownApps } from "./known-apps.ts";
import { handleOAuth } from "./routes.ts";

const T = 120_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-registration-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const EXT = "https://saveslot.example";
const TENANT = `tn_${"7".repeat(26)}` as const;
const USER = `u_${"4".repeat(26)}` as const;
const NOW = "2026-11-30T08:00:00.000Z";
const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
const REDIRECT = "https://agent.example/oauth/callback";

const keysOf = (current: string): DerivedKeys => ({
  current,
  byId: new Map([[current, Buffer.alloc(32, current)]]),
});

const identity: IdentityProvider = {
  currentUser: async (req: IdentityRequest) =>
    req.cookies.get("sid") === "s-user"
      ? {
          user: USER,
          session: "session-1",
          name: "Alex",
          expiresAt: new Date(Date.parse(NOW) + 3600_000).toISOString(),
        }
      : undefined,
  beginLogin: async () => ({ kind: "redirect", location: "/account/login" }),
  userState: async () => "active",
  endLogin: async () => [],
  paths: new Set<string>(),
  handle: async () => undefined,
  endLoginById: async () => {},
  inLogin: async () => {
    throw new Error("not used here");
  },
  issueUserSession: async () => {
    throw new Error("the page issues no session");
  },
};

let bed: OAuthTestBed;
let server: Server;
let base: string;
/** The registration keys the server holds; undefined: registration is off. */
let keys: DerivedKeys | undefined = keysOf("k1");
let bounds: ClientFetchBounds = { ...CLIENT_FETCH_BOUNDS, perSource: 1_000_000 };
let origin: string | undefined;
let names = 0;
/** The request's source address. */
let remote = "192.0.2.10";
/** Bounds on the authorization page's client lookups, when a test sets its own. */
let lookups: ClientFetchLimits | undefined;
/** The deployment's known apps, when a test sets them. */
let known: KnownApps | undefined;
const LISTED_ICON = "data:image/svg+xml;base64,PHN2Zy8+";

/** The registration endpoint's bounds, one count for as long as `bounds` stays the same. */
let held: { bounds: ClientFetchBounds; limits: ClientFetchLimits } | undefined;
function registrationLimits(): ClientFetchLimits {
  if (held?.bounds !== bounds) held = { bounds, limits: new ClientFetchLimits(bounds) };
  return held.limits;
}

/** What the routes logged as warnings, in order. */
const warned: Array<Record<string, string>> = [];

beforeAll(async () => {
  bed = await oauthTestBed({
    backend: testBackend(),
    dir: root,
    tenant: TENANT,
    user: USER,
    now: NOW,
    external: EXT,
    fetchClient: async () => {
      throw new Error("a registration fetches nothing");
    },
  });
  server = createServer((req, res) => {
    handleOAuth(req, res, {
      deps: {
        ...bed.deps,
        ...(keys === undefined ? {} : { registration: { keys } }),
        ...(lookups === undefined ? {} : { clientFetches: lookups }),
      },
      identity,
      remote: () => remote,
      now: () => NOW,
      log: () => {},
      warn: (event, fields) => warned.push({ event, ...fields }),
      registrations: registrationLimits(),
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

const register = (body: unknown, type = "application/json") =>
  fetch(`${base}/oauth/register`, {
    method: "POST",
    headers: { "content-type": type, ...(origin === undefined ? {} : { origin }) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

async function registered(body: unknown): Promise<string> {
  const r = await register(body);
  expect(r.status).toBe(201);
  return ((await r.json()) as { client_id: string }).client_id;
}

const query = (clientId: string, redirect = REDIRECT) =>
  new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirect,
    response_type: "code",
    code_challenge: CHALLENGE,
    code_challenge_method: "S256",
    state: "st-1",
  }).toString();

const page = (q: string, lang = "en") =>
  fetch(`${base}/oauth/authorize?${q}`, {
    redirect: "manual",
    headers: { cookie: "sid=s-user", "accept-language": lang },
  });

/** Consents with the scopes given; gives the redirect's code. */
async function consent(q: string, scopes: string[]): Promise<Response> {
  const html = await (await page(q)).text();
  const token = /name="form_token" value="([^"]+)"/.exec(html)?.[1] as string;
  const body = new URLSearchParams({ form_token: token, decision: "allow", range: "all" });
  for (const s of scopes) body.append("scope", s);
  body.append("name", `Agent ${names++}`);
  return fetch(`${base}/oauth/authorize?${q}`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie: "sid=s-user" },
    body: body.toString(),
  });
}

async function redeem(clientId: string, r: Response, redirect = REDIRECT) {
  const code = (await wayBack(r)).searchParams.get("code") as string;
  return fetch(`${base}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      code_verifier: VERIFIER,
      client_id: clientId,
      redirect_uri: redirect,
    }).toString(),
  });
}

describe("the registration endpoint", () => {
  it(
    "201 with the client ID and what was registered, not to be stored",
    async () => {
      const r = await register({ client_name: "Example Agent", redirect_uris: [REDIRECT] });
      expect(r.status).toBe(201);
      expect(r.headers.get("cache-control")).toBe("no-store");
      const body = (await r.json()) as Record<string, unknown>;
      expect(body["client_id"]).toMatch(/^dcr_/);
      expect(body).toMatchObject({
        client_name: "Example Agent",
        redirect_uris: [REDIRECT],
        token_endpoint_auth_method: "none",
      });
      expect(body["client_secret"]).toBeUndefined();
    },
    T,
  );

  it(
    "writes nothing: no client row, no grant",
    async () => {
      const count = async () =>
        (
          await bed.control.read((tx) =>
            tx.query<{ n: number }>(
              "SELECT (SELECT count(*) FROM oauth_clients) + (SELECT count(*) FROM oauth_grants) AS n",
            ),
          )
        ).rows[0]?.n;
      const before = Number(await count());
      for (let i = 0; i < 5; i++) await registered({ redirect_uris: [REDIRECT] });
      expect(Number(await count())).toBe(before);
    },
    T,
  );

  it.each<[string, () => Promise<Response>, number, string | undefined]>([
    [
      "metadata it refuses",
      () => register({ redirect_uris: ["javascript:x"] }),
      400,
      "invalid_redirect_uri",
    ],
    ["a body not JSON", () => register("{"), 400, "invalid_client_metadata"],
    [
      "a body of another type",
      () => register("redirect_uris=x", "application/x-www-form-urlencoded"),
      400,
      "invalid_client_metadata",
    ],
    [
      "a body past 4 KiB",
      () => register({ redirect_uris: [REDIRECT], pad: "x".repeat(4096) }),
      413,
      "invalid_client_metadata",
    ],
    ["a GET", () => fetch(`${base}/oauth/register`), 405, undefined],
  ])(
    "%s: %i",
    async (_, send, status, code) => {
      const r = await send();
      expect(r.status).toBe(status);
      if (code !== undefined) expect(((await r.json()) as { error: string }).error).toBe(code);
    },
    T,
  );

  it(
    "a refused registration is logged with its reason and name, and without its redirect URIs",
    async () => {
      warned.length = 0;
      const r = await register({
        client_name: "Example Agent",
        redirect_uris: ["https://agent.example/cb?token=x", "http://agent.example/cb?token=y"],
      });
      expect(r.status).toBe(400);
      expect(warned).toEqual([
        {
          event: "oauth.register_refused",
          code: "invalid_redirect_uri",
          reason: "redirect_uris[1] is not taken: http to a host that is not loopback",
          client_name: "Example Agent",
        },
      ]);
      expect(JSON.stringify(warned)).not.toContain("token=");
      warned.length = 0;
      expect((await register({ redirect_uris: [REDIRECT] })).status).toBe(201);
      expect(warned).toEqual([]);
    },
    T,
  );

  it(
    "the name logged with a refusal has no control character, and at most 64 characters (02-architecture §9 «The service log»)",
    async () => {
      const refusedAs = async (client_name: string) => {
        warned.length = 0;
        const r = await register({ client_name, redirect_uris: ["http://agent.example/cb"] });
        expect(r.status).toBe(400);
        expect(warned).toHaveLength(1);
        return (warned[0] as Record<string, unknown>)["client_name"];
      };
      // Line breaks, C0 and C1 controls, DEL, and the line and paragraph separators: none kept.
      expect(
        await refusedAs('Agent\n{"event":"forged"}\r\u0000\u001b[31m\u007f\u0085\u2028\u2029end'),
      ).toBe('Agent{"event":"forged"}[31mend');
      // Taken out before the cut: 64 characters are kept, counted as code points.
      const long = `${"a\n".repeat(40)}${"b".repeat(23)}\u{1F600}${"c".repeat(10)}`;
      const kept = (await refusedAs(long)) as string;
      expect([...kept]).toHaveLength(64);
      expect(kept).toBe(`${"a".repeat(40)}${"b".repeat(23)}\u{1F600}`);
      // A JSON string field only, never in another field's text.
      expect(String((warned[0] as Record<string, unknown>)["reason"])).not.toContain("aaaa");
    },
    T,
  );

  it(
    "a page's request is refused unless it is from the external address",
    async () => {
      origin = "https://elsewhere.example";
      try {
        expect((await register({ redirect_uris: [REDIRECT] })).status).toBe(403);
        origin = EXT;
        expect((await register({ redirect_uris: [REDIRECT] })).status).toBe(201);
      } finally {
        origin = undefined;
      }
    },
    T,
  );

  it.each<[string, Partial<ClientFetchBounds>, number, string]>([
    ["past the source's registrations", { perSource: 0 }, 429, "900"],
    ["registrations under way at their bound", { concurrent: 0 }, 503, "1"],
  ])(
    "%s: %i with Retry-After",
    async (_, b, status, after) => {
      const was = bounds;
      bounds = { ...CLIENT_FETCH_BOUNDS, ...b };
      try {
        const r = await register({ redirect_uris: [REDIRECT] });
        expect(r.status).toBe(status);
        expect(r.headers.get("retry-after")).toBe(after);
      } finally {
        bounds = was;
      }
    },
    T,
  );

  it(
    "counted per IPv6 /48 as well as per address",
    async () => {
      const was = bounds;
      bounds = { ...CLIENT_FETCH_BOUNDS, perSource: 1_000_000, perWideSource: 2 };
      try {
        const from = async (address: string) => {
          remote = address;
          return (await register({ redirect_uris: [REDIRECT] })).status;
        };
        expect(await from("2001:db8:1:1::1")).toBe(201);
        expect(await from("2001:db8:1:2::1")).toBe(201);
        expect(await from("2001:db8:1:3::1")).toBe(429);
        expect(await from("2001:db8:2::1")).toBe(201);
      } finally {
        bounds = was;
        remote = "192.0.2.10";
      }
    },
    T,
  );

  it(
    "named in the authorization server's metadata",
    async () => {
      const m = (await (
        await fetch(`${base}/.well-known/oauth-authorization-server`)
      ).json()) as Record<string, unknown>;
      expect(m["registration_endpoint"]).toBe(`${EXT}/oauth/register`);
      expect(m["client_id_metadata_document_supported"]).toBe(true);
    },
    T,
  );
});

describe("the authorization page for a dynamically registered client", () => {
  it(
    "HTTPS: its host as identity, its name as its claim and escaped, the note, what it asked for ticked",
    async () => {
      const id = await registered({ client_name: "Example <Agent>", redirect_uris: [REDIRECT] });
      const r = await page(query(id));
      expect(r.status).toBe(200);
      const html = await r.text();
      expect(html).toContain(
        "An app calling itself “Example &lt;Agent&gt;” · <strong>agent.example</strong>",
      );
      expect(html).toContain("SaveSlot hasn&#39;t verified this app’s name");
      expect(html).toContain('<input type="hidden" name="scope" value="saveslot.read">');
      expect(html).toContain('name="scope" value="saveslot.write" checked');
      expect(html).not.toContain('<img src="http');
      expect(html).not.toMatch(/<a [^>]*agent\.example/);
    },
    T,
  );

  it(
    "a form token not good, sent with writing unticked: the page again ticks what it asked for",
    async () => {
      const id = await registered({ client_name: "Example Agent", redirect_uris: [REDIRECT] });
      const q = query(id);
      const r = await fetch(`${base}/oauth/authorize?${q}`, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded", cookie: "sid=s-user" },
        body: "form_token=not-a-token&decision=allow&scope=saveslot.read&name=Chosen",
      });
      expect(r.status).toBe(400);
      const html = await r.text();
      expect(html).toContain("This page expired and is back to its defaults.");
      expect(html).toContain('name="scope" value="saveslot.write" checked');
      expect(html).not.toContain('value="Chosen"');
    },
    T,
  );

  it(
    "loopback, an app's scheme, no name; in Chinese",
    async () => {
      const loop = "http://127.0.0.1:8787/callback";
      const app = "cursor://anysphere.cursor-mcp/oauth/callback";
      const id = await registered({ redirect_uris: [loop, app] });
      const en = await (await page(query(id, loop.replace("8787", "50123")))).text();
      expect(en).toContain("An unnamed app · This computer");
      const zh = await (await page(query(id, app), "zh-CN")).text();
      expect(zh).toContain("未命名应用 · 本机 <strong>cursor:</strong>");
      expect(zh).toContain("应用名称未经核实，仅在你主动发起连接时授权。");
    },
    T,
  );

  it(
    "an app the deployment knows by its https redirect's host: the list's name and icon, where the code goes, no claim or note",
    async () => {
      known = parseKnownApps(
        JSON.stringify([
          { name: "Listed Agent", icon: LISTED_ICON, hosts: ["agent.example", "other.example"] },
        ]),
      );
      try {
        const id = await registered({ client_name: "Other <Name>", redirect_uris: [REDIRECT] });
        const html = await (await page(query(id))).text();
        expect(html).toContain(
          `<h1 class="app"><img src="${LISTED_ICON}" alt="" width="32" height="32"><span>Allow Listed Agent to access SaveSlot</span></h1>`,
        );
        expect(html).not.toContain("calling itself");
        expect(html).not.toContain("Other &lt;Name&gt;");
        expect(html).not.toContain("SaveSlot hasn&#39;t verified this app’s name");
        expect(html).toMatch(/name="name"[^>]*value="Listed Agent( \d+)?"/);
        // An entry may name several hosts: the name alone does not say which one gets the code.
        expect(html).toContain(
          '<p class="sub returns">Returns to <strong>agent.example</strong></p>',
        );
        const zh = await (await page(query(id), "zh-CN")).text();
        expect(zh).toContain("授权 Listed Agent 访问 SaveSlot");
        expect(zh).toContain(
          '<p class="sub returns">完成后回到 <strong>agent.example</strong></p>',
        );
        // Loopback and an app's scheme are never known, whatever is listed.
        const loop = "http://127.0.0.1:8787/callback";
        const app = "agent.example://oauth/callback";
        const other = await registered({ client_name: "Listed Agent", redirect_uris: [loop, app] });
        expect(await (await page(query(other, loop))).text()).toContain(
          "An app calling itself “Listed Agent” · This computer",
        );
        expect(await (await page(query(other, app))).text()).not.toContain(LISTED_ICON);
        // A host not on the list: the page as before.
        const unlisted = "https://unlisted.example/cb";
        const third = await registered({ client_name: "Listed Agent", redirect_uris: [unlisted] });
        expect(await (await page(query(third, unlisted))).text()).toContain("calling itself");
      } finally {
        known = undefined;
      }
    },
    T,
  );

  it(
    "a listed app's operator and notice: never for a client that only calls itself by the listed name",
    async () => {
      known = parseKnownApps(
        JSON.stringify([
          {
            name: "Listed Agent",
            icon: LISTED_ICON,
            hosts: ["agent.example"],
            operator: "Listed Operator Ltd",
            notice: { en: "Listed notice text.", "zh-CN": "名单上的告知。" },
          },
        ]),
      );
      try {
        // The listed host: shown, so the absences below are not a page that never shows them.
        const listed = await registered({ client_name: "Listed Agent", redirect_uris: [REDIRECT] });
        const shown = await (await page(query(listed))).text();
        expect(shown).toContain("Listed Operator Ltd");
        expect(shown).toContain("Listed notice text.");
        // The same name on an unlisted https host, on loopback, on an app's scheme (one whose
        // authority is a listed host included): neither the operator nor the notice.
        const unlisted = "https://unlisted.example/cb";
        const loop = "http://127.0.0.1:8787/callback";
        const scheme = "com.example.app://agent.example/cb";
        for (const uri of [unlisted, loop, scheme]) {
          const id = await registered({ client_name: "Listed Agent", redirect_uris: [uri] });
          for (const lang of ["en", "zh-CN"]) {
            const html = await (await page(query(id, uri), lang)).text();
            expect(html, `${uri} ${lang}`).toContain("Listed Agent");
            expect(html, `${uri} ${lang}`).not.toContain("Listed Operator Ltd");
            expect(html, `${uri} ${lang}`).not.toContain("Listed notice text.");
            expect(html, `${uri} ${lang}`).not.toContain("名单上的告知。");
            expect(html, `${uri} ${lang}`).not.toContain('class="note notice"');
            expect(html, `${uri} ${lang}`).not.toContain(LISTED_ICON);
          }
        }
      } finally {
        known = undefined;
      }
    },
    T,
  );

  it(
    "a client registered with a listed and an unlisted redirect: authorizing with the unlisted one shows the unknown-app page",
    async () => {
      known = parseKnownApps(
        JSON.stringify([{ name: "Listed Agent", icon: LISTED_ICON, hosts: ["agent.example"] }]),
      );
      try {
        const unlisted = "https://unlisted.example/cb";
        const id = await registered({
          client_name: "Listed Agent",
          redirect_uris: [REDIRECT, unlisted],
        });
        const html = await (await page(query(id, unlisted))).text();
        expect(html).toContain("calling itself");
        expect(html).toContain("unlisted.example");
        expect(html).toContain("SaveSlot hasn&#39;t verified this app’s name");
        expect(html).not.toContain(LISTED_ICON);
        // Authorizing the same client with its listed redirect still shows the listed app.
        const listedHtml = await (await page(query(id, REDIRECT))).text();
        expect(listedHtml).toContain(LISTED_ICON);
        expect(listedHtml).not.toContain("calling itself");
      } finally {
        known = undefined;
      }
    },
    T,
  );

  it(
    "a redirect URI it did not register: a page, never a redirect",
    async () => {
      const id = await registered({ redirect_uris: [REDIRECT] });
      const r = await page(query(id, "https://agent.example/other"));
      expect(r.status).toBe(400);
      expect(r.headers.get("location")).toBeNull();
    },
    T,
  );
});

describe("consent to token", () => {
  it(
    "reading only, when the user unticks writing: a connection credential with saveslot.read",
    async () => {
      const id = await registered({ client_name: "Example Agent", redirect_uris: [REDIRECT] });
      const t = await redeem(id, await consent(query(id), ["saveslot.read"]));
      expect(t.status).toBe(200);
      const body = (await t.json()) as { access_token: string; scope: string };
      expect(body.scope).toBe("saveslot.read");
      expect(await bed.cp.credential(tokenHash(body.access_token))).toMatchObject({
        kind: "connection",
        tenant: TENANT,
      });
    },
    T,
  );

  it(
    "writing, as ticked by default",
    async () => {
      const id = await registered({ redirect_uris: [REDIRECT] });
      const t = await redeem(id, await consent(query(id), ["saveslot.read", "saveslot.write"]));
      expect(((await t.json()) as { scope: string }).scope).toBe("saveslot.read saveslot.write");
    },
    T,
  );
});

describe("once the key it was signed with is gone", () => {
  it(
    "a client with a grant in use is still known; one never authorized is not, with a page saying what to do",
    async () => {
      // Registrations alike in the same second are the same client: these differ by name.
      const authorized = await registered({ client_name: "Kept", redirect_uris: [REDIRECT] });
      expect(
        (await redeem(authorized, await consent(query(authorized), ["saveslot.read"]))).status,
      ).toBe(200);
      const never = await registered({ client_name: "Never", redirect_uris: [REDIRECT] });
      const was = keys;
      keys = keysOf("k2");
      try {
        expect((await page(query(authorized))).status).toBe(200);
        const r = await page(query(never));
        expect(r.status).toBe(400);
        expect(await r.text()).toContain("Remove SaveSlot in the app, then add it again.");
      } finally {
        keys = was;
      }
    },
    T,
  );

  it(
    "a grant for one ID makes no other ID known, however alike",
    async () => {
      const authorized = await registered({ client_name: "Alike", redirect_uris: [REDIRECT] });
      expect(
        (await redeem(authorized, await consent(query(authorized), ["saveslot.read"]))).status,
      ).toBe(200);
      const [payload, sig] = authorized.slice(4).split(".") as [string, string];
      const alike = [
        `dcr_${payload}.${sig.slice(0, -1)}${sig.endsWith("A") ? "B" : "A"}`,
        `dcr_${payload}.${"A".repeat(43)}`,
      ];
      const was = keys;
      keys = keysOf("k2");
      try {
        expect((await page(query(authorized))).status).toBe(200);
        for (const id of alike) expect((await page(query(id))).status).toBe(400);
      } finally {
        keys = was;
      }
    },
    T,
  );

  it(
    "looking up its grants is bounded per source, as a client document fetch is; a forged ID under a key still held is refused before any lookup",
    async () => {
      const id = await registered({ client_name: "Bounded", redirect_uris: [REDIRECT] });
      const [payload, sig] = id.slice(4).split(".") as [string, string];
      const forged = `dcr_${payload}.${sig.slice(0, -1)}${sig.endsWith("A") ? "B" : "A"}`;
      lookups = new ClientFetchLimits({ ...CLIENT_FETCH_BOUNDS, perSource: 0 });
      try {
        // Under the key held: no lookup, so not counted.
        expect((await page(query(forged))).status).toBe(400);
        const was = keys;
        keys = keysOf("k2");
        try {
          const r = await page(query(id));
          expect(r.status).toBe(429);
          expect(await r.text()).toContain("Too many requests.");
        } finally {
          keys = was;
        }
      } finally {
        lookups = undefined;
      }
    },
    T,
  );
});

describe("a client whose grant has ended", () => {
  it(
    "issued more than 90 days ago, its key still held: still a client, and the user can authorize it again",
    async () => {
      // A host that registers once per connection and keeps that client: its grant revoked, the
      // same ID comes back. Only retiring the key that signed it ends it.
      const id = registerClient(
        { client_name: "Kept for good", redirect_uris: [REDIRECT] },
        { keys: keys as DerivedKeys },
        new Date(Date.parse(NOW) - 200 * 24 * 60 * 60 * 1000).toISOString(),
      ).client_id;
      expect((await redeem(id, await consent(query(id), ["saveslot.read"]))).status).toBe(200);
      await bed.control.write((tx) =>
        tx.query("UPDATE oauth_grants SET voided_at = $1 WHERE client_id = $2", [NOW, id]),
      );
      expect(await bed.deps.store.clientGranted(id, NOW)).toBe(false);
      expect((await page(query(id))).status).toBe(200);
      expect((await redeem(id, await consent(query(id), ["saveslot.read"]))).status).toBe(200);
    },
    T,
  );
});

describe("a user's dynamically registered clients in use are bounded", () => {
  it(
    `past ${DCR_CLIENTS_PER_USER}, a new one is refused; one in use still re-authorizes`,
    async () => {
      // Grants in use stand for the clients the user authorized: one row each, with a live refresh token.
      const ids = Array.from(
        { length: DCR_CLIENTS_PER_USER },
        (_, i) =>
          registerClient(
            { client_name: `Bound ${i}`, redirect_uris: [REDIRECT] },
            { keys: keys as DerivedKeys },
            new Date(Date.parse(NOW) - i * 1000).toISOString(),
          ).client_id,
      );
      await bed.control.write(async (tx) => {
        // The grants of the tests before: voided, so that only these count.
        await tx.query("UPDATE oauth_grants SET voided_at = $1 WHERE voided_at IS NULL", [NOW]);
        for (const [i, id] of ids.entries()) {
          await tx.query(
            `INSERT INTO oauth_grants (id, kind, tenant, client_id, resource, created_at)
               VALUES ($1, 'connection', $2, $3, $4, $5)`,
            [`gr_bound_${i}`, TENANT, id, `${EXT}/mcp`, NOW],
          );
          await tx.query(
            `INSERT INTO oauth_refresh_tokens (hash, grant_id, issued_at, expires_at)
               VALUES ($1, $2, $3, '2027-01-01T00:00:00.000Z')`,
            [`bound-${i}`, `gr_bound_${i}`, NOW],
          );
        }
      });
      try {
        const fresh = await registered({ redirect_uris: [REDIRECT] });
        const refused = await consent(query(fresh), ["saveslot.read"]);
        expect(refused.status).toBe(403);
        expect(await refused.text()).toContain("Revoke ones you don&#39;t use");
        const again = await consent(query(ids[0] as string), ["saveslot.read"]);
        await wayBack(again);
      } finally {
        await bed.control.write(async (tx) => {
          await tx.query("DELETE FROM oauth_refresh_tokens WHERE hash LIKE 'bound-%'");
          await tx.query("DELETE FROM oauth_grants WHERE id LIKE 'gr_bound_%'");
        });
      }
    },
    T,
  );
});

describe("turned off by the deployment", () => {
  it(
    "no endpoint, not in the metadata, and no dynamically registered client taken, granted or not",
    async () => {
      const authorized = await registered({ redirect_uris: [REDIRECT] });
      expect(
        (await redeem(authorized, await consent(query(authorized), ["saveslot.read"]))).status,
      ).toBe(200);
      const was = keys;
      keys = undefined;
      try {
        expect((await register({ redirect_uris: [REDIRECT] })).status).toBe(404);
        const m = (await (
          await fetch(`${base}/.well-known/oauth-authorization-server`)
        ).json()) as Record<string, unknown>;
        expect(m["registration_endpoint"]).toBeUndefined();
        const r = await page(query(authorized));
        expect(r.status).toBe(400);
        const html = await r.text();
        expect(html).toContain("doesn&#39;t take apps that register themselves");
        expect(html).not.toContain("add it again");
      } finally {
        keys = was;
      }
    },
    T,
  );

  it(
    "connections it already gave still refresh and can be revoked",
    async () => {
      const id = await registered({ client_name: "Before off", redirect_uris: [REDIRECT] });
      const t = (await (await redeem(id, await consent(query(id), ["saveslot.read"]))).json()) as {
        access_token: string;
        refresh_token: string;
      };
      const was = keys;
      keys = undefined;
      try {
        const refreshed = await fetch(`${base}/oauth/token`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "refresh_token",
            refresh_token: t.refresh_token,
            client_id: id,
          }).toString(),
        });
        expect(refreshed.status).toBe(200);
        const next = (await refreshed.json()) as { access_token: string; refresh_token: string };
        expect(await bed.cp.credential(tokenHash(next.access_token))).toBeDefined();
        const revoked = await fetch(`${base}/oauth/revoke`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token: next.refresh_token, client_id: id }).toString(),
        });
        expect(revoked.status).toBe(200);
        expect(await bed.deps.store.clientGranted(id, NOW)).toBe(false);
      } finally {
        keys = was;
      }
    },
    T,
  );
});
