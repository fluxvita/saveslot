// What the Artifact components guarantee a host page, held in a real browser (Chromium; Firefox and
// WebKit in the soak)
// (decision record web-parts-for-host-consoles.md §4, §9): the hostile cases of ../browser/cases.ts,
// every block type in both themes and locales and the layout editor, rendered on a page served
// under a strict content security policy with Trusted Types required and allowing none.
// - User content never makes HTML: no element or event attribute comes from it, and it is never in
//   `id`, `name`, `href`, `src` or `style`.
// - No violation of the policy is reported, and no error is thrown.
// - Only the page's own files are requested; no storage, cookie, message to another window or
//   window opened is touched (a probe installed before the page's scripts counts them).
// Runs where Chromium is installed (`pnpm --filter @fluxvita/saveslot-ui exec playwright install
// chromium`); skipped elsewhere unless SAVESLOT_TEST_BROWSER_REQUIRED=1, as in CI, which fails.

import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, chromium, firefox, type Page, webkit } from "playwright";
import { build } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hostileArtifact, MARK } from "../browser/cases.ts";

const T = 120_000;

// The functions below run in the page, where these are the browser's; the tests' type check has no
// DOM library.
// biome-ignore lint/suspicious/noExplicitAny: the page's globals
declare const window: any;
// biome-ignore lint/suspicious/noExplicitAny: the page's globals
declare const document: any;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REQUIRED = process.env["SAVESLOT_TEST_BROWSER_REQUIRED"] === "1";
/**
 * The browser (SAVESLOT_TEST_BROWSER): Chromium by default, the only one with Trusted Types; the
 * soak runs the same cases in Firefox and WebKit, where the policy's other directives hold.
 */
const ENGINE = { chromium, firefox, webkit }[process.env["SAVESLOT_TEST_BROWSER"] ?? "chromium"];
if (ENGINE === undefined) throw new Error("SAVESLOT_TEST_BROWSER: chromium, firefox or webkit");

/** The page's policy: as the viewer's (13-web-viewer/01-origins §3), with Trusted Types allowing none. */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "require-trusted-types-for 'script'",
  "trusted-types 'none'",
].join("; ");

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
};

/** Counts every touch of what the components must not touch; installed before the page's scripts. */
const PROBE = `(() => {
  const touched = [];
  window.__touched = touched;
  window.__violations = [];
  window.__errors = [];
  document.addEventListener("securitypolicyviolation", (e) => {
    window.__violations.push(e.violatedDirective + " " + e.blockedURI + " " + (e.sample || "") + " @ " + e.sourceFile + ":" + e.lineNumber);
  });
  window.addEventListener("error", (e) => window.__errors.push(String(e.message)));
  for (const name of ["getItem", "setItem", "removeItem", "clear", "key"]) {
    const f = Storage.prototype[name];
    Storage.prototype[name] = function (...a) { touched.push("storage." + name); return f.apply(this, a); };
  }
  for (const name of ["localStorage", "sessionStorage"]) {
    const d = Object.getOwnPropertyDescriptor(window, name);
    if (d && d.get) Object.defineProperty(window, name, { get() { touched.push(name); return d.get.call(window); } });
  }
  const cookie = Object.getOwnPropertyDescriptor(Document.prototype, "cookie");
  Object.defineProperty(Document.prototype, "cookie", {
    get() { touched.push("cookie.get"); return cookie.get.call(this); },
    set(v) { touched.push("cookie.set"); cookie.set.call(this, v); },
  });
  const post = window.postMessage;
  window.postMessage = function (...a) { touched.push("postMessage"); return post.apply(this, a); };
  window.open = function () { touched.push("open"); return null; };
  for (const name of ["pushState", "replaceState"]) {
    const f = History.prototype[name];
    History.prototype[name] = function (...a) { touched.push("history." + name); return f.apply(this, a); };
  }
})();`;

let out = "";
let server: Server | undefined;
let origin = "";
let browser: Browser | undefined;
let skip = false;
const files = new Set<string>();

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

beforeAll(async () => {
  try {
    browser = await ENGINE.launch();
  } catch (e) {
    if (REQUIRED) throw e;
    skip = true;
    return;
  }
  out = mkdtempSync(join(tmpdir(), "saveslot-ui-browser-"));
  await build({
    root: join(ROOT, "browser"),
    configFile: false,
    logLevel: "silent",
    base: "./",
    resolve: { conditions: ["source"] },
    define: { __CASES__: JSON.stringify(JSON.stringify(hostileArtifact())) },
    build: {
      outDir: out,
      emptyOutDir: true,
      assetsInlineLimit: 0,
      modulePreload: { polyfill: false },
    },
  });
  for (const f of walk(out)) files.add(`/${relative(out, f).split("\\").join("/")}`);
  server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    const file = path === "/" ? "/index.html" : path;
    if (!files.has(file)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      "content-type": TYPES[extname(file)] ?? "application/octet-stream",
      "content-security-policy": CSP,
      "cache-control": "no-store",
    });
    res.end(readFileSync(join(out, file)));
  });
  await new Promise<void>((r) => server?.listen(0, "127.0.0.1", r));
  const a = server.address();
  origin = `http://127.0.0.1:${typeof a === "object" && a !== null ? a.port : 0}`;
}, T);

afterAll(async () => {
  await browser?.close();
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  if (out !== "") rmSync(out, { recursive: true, force: true });
}, T);

/** The page loaded and rendered, with every request it made and those refused. */
async function load(): Promise<{ page: Page; requested: string[]; refused: string[] }> {
  const context = await (browser as Browser).newContext();
  const page = await context.newPage();
  const requested: string[] = [];
  const refused: string[] = [];
  await page.addInitScript(PROBE);
  await page.route("**/*", (route) => {
    const url = route.request().url();
    requested.push(url);
    const u = new URL(url);
    const file = u.pathname === "/" ? "/index.html" : u.pathname;
    if (u.origin === origin && files.has(file)) return route.continue();
    refused.push(url);
    return route.abort();
  });
  page.on("pageerror", (e) => requested.push(`pageerror: ${e.message}`));
  await page.goto(`${origin}/`);
  await page.waitForFunction(() => (window as unknown as { __rendered?: boolean }).__rendered);
  return { page, requested, refused };
}

describe("the Artifact components in a browser, under a strict policy", () => {
  it(
    "user content makes no element, no event attribute, and is never in id, name, href, src or style",
    async (ctx) => {
      if (skip) return ctx.skip();
      const { page } = await load();
      const found = await page.evaluate((mark) => {
        const root = document.getElementById("root");
        const all: {
          tagName: string;
          attributes: { name: string }[];
          getAttribute(n: string): string | null;
        }[] = [...root.querySelectorAll("*")];
        const tags = [...new Set(all.map((e) => e.tagName.toLowerCase()))];
        const events = all.flatMap((e) =>
          [...e.attributes].filter((a) => a.name.startsWith("on")).map((a) => a.name),
        );
        const carried = all.flatMap((e) =>
          ["id", "name", "href", "src", "style", "for", "srcset", "action", "formaction"]
            .filter((n) => (e.getAttribute(n) ?? "").toLowerCase().includes(mark))
            .map((n) => `${e.tagName.toLowerCase()}[${n}=${e.getAttribute(n)?.slice(0, 40)}]`),
        );
        const blocks = root.querySelectorAll(".ss-card").length;
        return {
          tags,
          events,
          carried,
          blocks,
          pwned: (window as unknown as { __pwned?: unknown }).__pwned,
          text: root.textContent?.includes(mark) ?? false,
        };
      }, MARK);
      // The hostile texts are shown, as text.
      expect(found.text).toBe(true);
      expect(found.blocks).toBeGreaterThan(10);
      for (const t of ["script", "img", "iframe", "object", "embed", "a", "link", "style", "base"])
        expect(found.tags).not.toContain(t);
      expect(found.events).toEqual([]);
      expect(found.carried).toEqual([]);
      expect(found.pwned).toBeUndefined();
    },
    T,
  );

  it(
    "no violation of the policy (Trusted Types included) and no error",
    async (ctx) => {
      if (skip) return ctx.skip();
      const { page, requested } = await load();
      const state = await page.evaluate(() => {
        const w = window as unknown as { __violations: string[]; __errors: string[] };
        return { violations: w.__violations, errors: w.__errors };
      });
      expect(state.violations).toEqual([]);
      expect(state.errors).toEqual([]);
      expect(requested.filter((r) => r.startsWith("pageerror:"))).toEqual([]);
    },
    T,
  );

  it(
    "only the page's own files are requested; no storage, cookie, message or window is touched",
    async (ctx) => {
      if (skip) return ctx.skip();
      const { page, requested, refused } = await load();
      const touched = await page.evaluate(
        () => (window as unknown as { __touched: string[] }).__touched,
      );
      expect(refused).toEqual([]);
      expect(requested.every((r) => r.startsWith(`${origin}/`))).toBe(true);
      expect(touched).toEqual([]);
    },
    T,
  );
});
