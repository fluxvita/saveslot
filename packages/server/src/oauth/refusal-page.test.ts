// A refused sign-in on the pages that send a browser to the identity provider's `beginLogin`
// (02-architecture §12 `paths`): the authorization page, the device code page and the web viewer's
// login entry. When `beginLogin` refuses with a status and no page, each answers with that status,
// the provider's headers and cookies, and the same generic page in the browser's language (429:
// try again later; 5xx: something went wrong; other 4xx: the sign-in can't be finished); its
// request line carries the route's name and the status. Over real HTTP on the loopback, on a real
// control database (on either backend). Fictional IDs, names and clients.

import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { escapeHtml, type IdentityProvider } from "@fluxvita/saveslot-service";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type OAuthTestBed, oauthTestBed } from "../../../service/src/oauth.fixture.ts";
import { testBackend } from "../../../test-backend/src/index.fixture.ts";
import { handleOAuth } from "./routes.ts";
import { oauthTexts } from "./texts.ts";

const T = 120_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-refusal-page-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const EXT = "https://saveslot.example";
const TENANT = `tn_${"6".repeat(26)}` as const;
const USER = `u_${"7".repeat(26)}` as const;
const NOW = "2026-11-21T08:00:00.000Z";
const ID = "https://client.example/oauth/client.json";
const REDIRECT = "https://client.example/callback";
const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

/** The status the stand-in provider's `beginLogin` refuses with. */
let refusal = 400;
let loginsBegun = 0;
/** Never signed in: every request here goes to `beginLogin`, which refuses with no page. */
const identity: IdentityProvider = {
  currentUser: async () => undefined,
  beginLogin: async () => {
    loginsBegun++;
    return {
      kind: "page",
      status: refusal,
      html: "",
      headers: [["x-provider", "kept"]],
      cookies: [{ name: "ext_state", value: "", path: "/", maxAgeSeconds: 0, secure: true }],
    };
  },
  userState: async () => "active",
  endLogin: async () => [],
  paths: new Set<string>(),
  handle: async () => undefined,
  endLoginById: async () => {},
  inLogin: async () => {
    throw new Error("not used here");
  },
  issueUserSession: async () => {
    throw new Error("the pages issue no session");
  },
};

let bed: OAuthTestBed;
let server: Server;
let base: string;
let logged: Readonly<Record<string, string | number>>[] = [];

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
        JSON.stringify({ client_id: ID, client_name: "Example Agent", redirect_uris: [REDIRECT] }),
      ),
    }),
  });
  server = createServer((req, res) => {
    handleOAuth(req, res, {
      deps: bed.deps,
      identity,
      remote: () => "192.0.2.7",
      now: () => NOW,
      log: (f) => logged.push(f),
      warn: () => {},
      web: {
        origin: "https://web.saveslot.example",
        sessions: {
          issueCode: async () => {
            throw new Error("no one signs in here");
          },
        },
      },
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

beforeEach(() => {
  refusal = 400;
  loginsBegun = 0;
  logged = [];
});

const authorize = `/oauth/authorize?${new URLSearchParams({
  client_id: ID,
  redirect_uri: REDIRECT,
  response_type: "code",
  code_challenge: CHALLENGE,
  code_challenge_method: "S256",
  state: "st-1",
})}`;
const PAGES = [
  ["the authorization page", authorize, "oauth.authorize"],
  ["the device code page", "/oauth/device/verify?user_code=BCDF-GHJK", "oauth.device_verify"],
  ["the web viewer's login entry", `/oauth/web?code_challenge=${CHALLENGE}`, "oauth.web"],
] as const;

describe("a refused beginLogin: the same page on every page that begins a sign-in", () => {
  it.each(PAGES)(
    "%s: the status, headers and cookies kept, the page in the browser's language, a request line",
    async (_what, path, route) => {
      const cases = [
        [400, "en", oauthTexts("en").errors.signIn],
        [400, "zh-CN", oauthTexts("zh").errors.signIn],
        [429, "en", oauthTexts("en").errors.clientLimited],
        [429, "zh-CN", oauthTexts("zh").errors.clientLimited],
        [503, "en", oauthTexts("en").errors.internal],
        [503, "zh-CN", oauthTexts("zh").errors.internal],
      ] as const;
      for (const [status, lang, text] of cases) {
        refusal = status;
        const res = await fetch(`${base}${path}`, {
          redirect: "manual",
          headers: { "accept-language": lang },
        });
        const body = await res.text();
        expect([res.status, res.headers.get("content-type")]).toEqual([
          status,
          expect.stringMatching(/^text\/html/),
        ]);
        expect(body).toContain(escapeHtml(text));
        expect(body).toContain(`<html lang="${lang === "en" ? "en" : "zh-CN"}">`);
        expect(res.headers.get("x-provider")).toBe("kept");
        expect(res.headers.get("set-cookie")).toMatch(/^ext_state=;/);
      }
      expect(loginsBegun).toBe(cases.length);
      expect(logged).toEqual(
        cases.map(([status]) =>
          expect.objectContaining({ method: "GET", route, status, ms: expect.any(Number) }),
        ),
      );
    },
    T,
  );
});
