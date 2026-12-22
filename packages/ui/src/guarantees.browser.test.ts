// What the Artifact components guarantee a host page (packages/ui/README.md "What they guarantee a
// host page", with the attributes user content may be in), held in a real browser (Chromium; Firefox and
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
import {
  type Browser,
  type BrowserContext,
  chromium,
  firefox,
  type Page,
  webkit,
} from "playwright";
import { build } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CHART_KINDS, ECHARTS_KINDS, HOSTILE, hostileArtifact, MARK } from "../browser/cases.ts";
import { uiVersionOnly } from "../version-plugin.ts";

const T = 120_000;
/** The views of the page (browser/main.tsx). */
const VIEWS = 3;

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

/**
 * The viewer's policy (VIEWER_CONTENT_SECURITY_POLICY, packages/server/src/web-files.ts; 13-web-viewer
 * /01-origins §3), read from its source as this package may not import the server's, with Trusted
 * Types required and allowing none.
 */
function viewerPolicy(): string[] {
  const text = readFileSync(join(ROOT, "../server/src/web-files.ts"), "utf8");
  const m = /VIEWER_CONTENT_SECURITY_POLICY = \[([^\]]*)\]/.exec(text);
  const directives = [...(m?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((x) => x[1] as string);
  if (
    directives.length < 5 ||
    !directives.includes("script-src 'self'") ||
    !directives.includes("style-src 'self'") ||
    directives.some((d) => /'unsafe-(inline|eval|hashes)'|'wasm-unsafe-eval'|\*/.test(d))
  )
    throw new Error(
      `VIEWER_CONTENT_SECURITY_POLICY is not the strict policy these tests hold: ${directives.join("; ")}`,
    );
  return directives;
}
const CSP = [...viewerPolicy(), "require-trusted-types-for 'script'", "trusted-types 'none'"].join(
  "; ",
);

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
  if (window.indexedDB) {
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (...a) { touched.push("indexedDB"); return open.apply(this, a); };
  }
  if (window.cookieStore) {
    for (const name of ["get", "getAll", "set", "delete"]) {
      const f = CookieStore.prototype[name];
      CookieStore.prototype[name] = function (...a) { touched.push("cookieStore." + name); return f.apply(this, a); };
    }
  }
  if (window.BroadcastChannel) {
    const B = window.BroadcastChannel;
    window.BroadcastChannel = function (...a) { touched.push("BroadcastChannel"); return new B(...a); };
  }
  window.addEventListener("hashchange", () => touched.push("hashchange"));
  // Every element added, and every attribute set, at any time: what shows only for a moment counts.
  window.__added = [];
  new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === "attributes" && !(document.head && document.head.contains(r.target))) window.__added.push({ attr: r.attributeName, value: String(r.target.getAttribute(r.attributeName) || "") });
      // The page's own document (<html>, <head> and what is in it) aside.
      for (const n of r.addedNodes) if (n.nodeType === 1 && !["HTML", "HEAD", "BODY"].includes(n.tagName) && !(document.head && document.head.contains(n))) {
        window.__added.push({ tag: n.tagName.toLowerCase() });
        for (const a of n.attributes) window.__added.push({ attr: a.name, value: a.value });
      }
    }
  }).observe(document, { subtree: true, childList: true, attributes: true });
  window.addEventListener("popstate", () => touched.push("popstate"));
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
  // The production build a host ships: Vitest sets NODE_ENV to test, which Vite would keep.
  const env = process.env["NODE_ENV"];
  process.env["NODE_ENV"] = "production";
  await build({
    mode: "production",
    root: join(ROOT, "browser"),
    configFile: false,
    logLevel: "silent",
    base: "./",
    plugins: [uiVersionOnly()],
    resolve: { conditions: ["source"] },
    define: {
      __CASES__: JSON.stringify(JSON.stringify(hostileArtifact())),
      // ArtifactView three times (two themes, and a locale the components do not have).
      __CHARTS__: String(ECHARTS_KINDS.length * VIEWS),
    },
    build: {
      outDir: out,
      emptyOutDir: true,
      assetsInlineLimit: 0,
      modulePreload: { polyfill: false },
    },
  });
  if (env === undefined) delete process.env["NODE_ENV"];
  else process.env["NODE_ENV"] = env;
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
  for (const c of opened) await c.close();
  await browser?.close();
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  if (out !== "") rmSync(out, { recursive: true, force: true });
}, T);

interface Loaded {
  readonly page: Page;
  /** Every request, and those refused (not a file of the page). */
  readonly requested: string[];
  readonly refused: string[];
  /** Errors thrown in the page, and logged as errors. */
  readonly errors: string[];
  /** Navigations of the page after it loaded. */
  readonly navigations: string[];
  /** How many charts had drawn when the page gave up waiting for them; absent when all had. */
  readonly timedOut: number | undefined;
}

const opened: BrowserContext[] = [];

/**
 * The page loaded and rendered, then used as a person would: each chart hovered, each parameter
 * changed and a custom range applied, the refresh pressed, a mark's pending item opened, and in the layout editor a block moved,
 * a width and a title changed and the update saved.
 */
async function load(): Promise<Loaded> {
  const context = await (browser as Browser).newContext();
  opened.push(context);
  const page = await context.newPage();
  const requested: string[] = [];
  const refused: string[] = [];
  const errors: string[] = [];
  const navigations: string[] = [];
  await page.addInitScript(PROBE);
  await context.route("**/*", (route) => {
    const url = route.request().url();
    requested.push(url);
    const u = new URL(url);
    const file = u.pathname === "/" ? "/index.html" : u.pathname;
    if (u.origin === origin && files.has(file)) return route.continue();
    refused.push(url);
    return route.abort();
  });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  await page.goto(`${origin}/`);
  page.on("framenavigated", (f) => navigations.push(f.url()));
  await page
    .waitForFunction(() => window.__rendered === true, undefined, { timeout: 30_000 })
    .catch((e: unknown) => {
      throw new Error(`the page did not render: ${errors.join("; ")} (${String(e)})`);
    });
  const crashed = (await page.evaluate(() => window.__crashed)) as string | undefined;
  if (crashed !== undefined) throw new Error(`the page crashed: ${crashed}; ${errors.join("; ")}`);
  const timedOut = (await page.evaluate(() => window.__timedOut)) as number | undefined;

  // Each chart's tooltip on each point (the pointer may miss a donut's ring or a scatter's points).
  const tips = (await page.evaluate(() => window.__showTips())) as number[];
  if (tips.length !== ECHARTS_KINDS.length * VIEWS || tips.some((n) => n === 0))
    throw new Error(`not every chart showed its tooltip: ${JSON.stringify(tips)}`);
  for (const chart of await page.locator(".ss-chart-box, .ss-donut-canvas-inner").all()) {
    await chart.scrollIntoViewIfNeeded();
    const box = await chart.boundingBox();
    if (box !== null) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(50);
  }
  const selects = page.locator(".wv-param-select");
  await selects.nth(0).selectOption("__custom__");
  await page.locator(".wv-custom-range .wv-btn-primary").first().click();
  await selects.nth(1).selectOption({ index: 1 });
  await page.locator(".wv-freshness-row .wv-icon-btn").first().click();
  await page.locator("button.ss-mark-item-tag").first().click();
  await page.locator(".wv-layout-block-controls .wv-btn").nth(1).click();
  await page.locator(".wv-layout-row-grid select").first().selectOption("half");
  await page.locator(".wv-layout-row-grid input").first().fill(`${MARK} title`);
  await page.locator(".wv-drawer-foot .wv-btn-primary").click();
  await page.waitForTimeout(300);
  return { page, requested, refused, errors, navigations, timedOut };
}

describe("the Artifact components in a browser, under a strict policy", () => {
  it("the cases cover every chart kind the schema takes", () => {
    const covered = new Set(
      (hostileArtifact().spec["blocks"] as { type: string; kind?: string }[])
        .filter((b) => b.type === "chart")
        .map((b) => b.kind),
    );
    expect(CHART_KINDS.length).toBeGreaterThan(5);
    expect(CHART_KINDS.filter((k) => !covered.has(k))).toEqual([]);
  });

  it(
    "the built files name no address but XML namespaces and React's documentation, which nothing fetches",
    (ctx) => {
      if (skip) return ctx.skip();
      const names = new Set(
        [...files]
          .filter((f) => /\.(js|css|html)$/.test(f))
          .flatMap((f) => [
            ...readFileSync(join(out, f), "utf8").matchAll(
              /(?:https?:|wss?:)?\/\/(?:localhost|\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-fA-F:]+\]|[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,})(?::\d+)?[A-Za-z0-9./_#?=%-]*/g,
            ),
          ])
          .map((m) => m[0]),
      );
      // The addresses in the cases' own hostile texts, which the page holds as data.
      const ours = new Set(
        HOSTILE.flatMap((t) =>
          [...t.matchAll(/(?:https?:)?\/\/[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)].map((m) => m[0]),
        ),
      );
      const known = new Set([
        "http://www.w3.org/1999/xlink",
        "http://www.w3.org/2000/svg",
        "http://www.w3.org/XML/1998/namespace",
        "http://www.w3.org/1998/Math/MathML",
        "http://www.w3.org/1999/xhtml",
      ]);
      // React's messages link its documentation; they are text, never fetched.
      expect(
        [...names].filter(
          (n) => !known.has(n) && !n.startsWith("https://react.dev/") && !ours.has(n),
        ),
      ).toEqual([]);
    },
    T,
  );

  it(
    "every block renders its content; user content makes no element or event attribute, and is only text or a title, label, value or placeholder",
    async (ctx) => {
      if (skip) return ctx.skip();
      const { page, timedOut } = await load();
      expect(timedOut).toBeUndefined();
      const found = await page.evaluate((mark: string) => {
        const all: {
          tagName: string;
          attributes: { name: string; value: string }[];
          textContent: string | null;
          querySelectorAll(s: string): unknown[];
        }[] = [...document.body.querySelectorAll("*")]; // the page's own <head> aside
        const tags = [...new Set(all.map((e) => e.tagName.toLowerCase()))];
        const events = all.flatMap((e) =>
          [...e.attributes].filter((a) => a.name.startsWith("on")).map((a) => a.name),
        );
        // The only attributes user content may be in (the decision record's allowlist).
        const allowed = new Set(["title", "aria-label", "value", "placeholder"]);
        const carried = all.flatMap((e) =>
          [...e.attributes]
            .filter((a) => a.value.toLowerCase().includes(mark) && !allowed.has(a.name))
            .map((a) => `${e.tagName.toLowerCase()}[${a.name}=${a.value.slice(0, 40)}]`),
        );
        // Each block, in each view: the grid's children.
        const cards = [...document.querySelectorAll(".ss-bento > *")] as typeof all;
        return {
          tags,
          events,
          carried,
          cards: cards.length,
          // A card without user content, or falling back to a state: it did not render what it was given.
          blank: cards.filter((c) => !(c.textContent ?? "").toLowerCase().includes(mark)).length,
          states: document.querySelectorAll(".ss-empty-compact").length,
          pwned: window.__pwned,
          // At any time, not only at the end.
          addedTags: [
            ...new Set(
              window.__added
                .filter((a: { tag?: string }) => a.tag)
                .map((a: { tag: string }) => a.tag),
            ),
          ],
          addedAttrs: window.__added
            .filter(
              (a: { attr?: string; value?: string }) =>
                a.attr !== undefined &&
                (a.attr.startsWith("on") ||
                  ((a.value ?? "").toLowerCase().includes(mark) && !allowed.has(a.attr))),
            )
            .map((a: { attr: string; value: string }) => `${a.attr}=${a.value.slice(0, 40)}`),
          // The view in a locale the components do not have shows English's texts.
          fallback: document.querySelectorAll(".ss-artifact-view")[2]?.textContent ?? "",
        };
      }, MARK);
      const blocks = (hostileArtifact().spec["blocks"] as unknown[]).length;
      expect(found.cards).toBe(blocks * VIEWS);
      expect(found.states).toBe(0);
      expect(found.blank).toBe(0);
      for (const t of [
        "script",
        "img",
        "iframe",
        "frame",
        "object",
        "embed",
        "a",
        "link",
        "base",
        "form",
      ])
        expect(found.tags).not.toContain(t);
      expect(found.events).toEqual([]);
      expect(found.carried).toEqual([]);
      expect(found.pwned).toBeUndefined();
      for (const t of [
        "script",
        "img",
        "iframe",
        "frame",
        "object",
        "embed",
        "a",
        "link",
        "base",
        "form",
      ])
        expect(found.addedTags).not.toContain(t);
      expect(found.addedAttrs).toEqual([]);
      expect(found.fallback).toContain("Data as of");
      // English's formatting too, not the other locale's (its characters, its colon, its units).
      expect(found.fallback).not.toMatch(/[\u3000-\u303f\u4e00-\u9fff\uff01-\uff5e]/);
    },
    T,
  );

  it(
    "a mark's pending item is given to a host that takes the event, once a click; text for a host that does not",
    async (ctx) => {
      if (skip) return ctx.skip();
      const { page } = await load();
      const tags = await page.evaluate(() => ({
        opened: window.__openedItems,
        perView: [...document.querySelectorAll(".ss-artifact-view")].map((v) => [
          v.querySelectorAll("button.ss-mark-item-tag").length > 0,
          v.querySelectorAll("span.ss-mark-item-tag").length > 0,
        ]),
        first: document.querySelector("button.ss-mark-item-tag")?.textContent,
      }));
      expect(tags.opened).toEqual([tags.first]);
      expect(tags.first).toContain("pi_1");
      expect(tags.perView).toEqual([
        [true, false],
        [false, true],
        [false, true],
      ]);
    },
    T,
  );

  it(
    "a chart whose chunk does not load says so in its own card: the other blocks and a layout being edited stay, and the page loaded again draws it",
    async (ctx) => {
      if (skip) return ctx.skip();
      const context = await (browser as Browser).newContext();
      opened.push(context);
      const page = await context.newPage();
      const charts = ECHARTS_KINDS.length * VIEWS;
      const blocks = (hostileArtifact().spec["blocks"] as unknown[]).length * VIEWS;
      const cards = page.locator(".ss-bento > *");
      const said = page.getByText(/This chart did not load|图表没有加载出来/);
      // The chunk held back, until the layout has been edited.
      let fail = () => {};
      const edited = new Promise<void>((r) => {
        fail = r;
      });
      await page.route("**/ChartBlocks*", async (route) => {
        await edited;
        await route.abort();
      });
      await page.goto(`${origin}/`, { waitUntil: "commit" });
      const title = page.locator(".wv-layout-row-grid input").first();
      await title.fill("a title being written");
      expect(await said.count()).toBe(0);
      fail();
      await said.nth(charts - 1).waitFor({ timeout: 30_000 });
      expect(await said.count()).toBe(charts);
      expect(await cards.count()).toBe(blocks);
      expect(await page.locator(".ss-tbl").count()).toBeGreaterThan(0);
      expect(await title.inputValue()).toBe("a title being written");

      await page.unroute("**/ChartBlocks*");
      await page.reload();
      await page.waitForFunction(() => window.__rendered === true, undefined, { timeout: 30_000 });
      expect(await page.evaluate(() => window.__timedOut)).toBeUndefined();
      expect(await said.count()).toBe(0);
      expect(await cards.count()).toBe(blocks);
    },
    T,
  );

  it(
    "linked coverage stays visible on narrow screens in each theme, without provider prose",
    async (ctx) => {
      if (skip) return ctx.skip();
      const { page } = await load();
      await page.setViewportSize({ width: 375, height: 812 });
      const views = page.locator(".ss-artifact-view");
      expect(await views.count()).toBeGreaterThanOrEqual(2);
      for (const view of await views.all()) {
        const notice = view.locator(".ss-marks-row").filter({ hasText: "watch.steps" }).first();
        expect(await notice.isVisible()).toBe(true);
        expect(await notice.textContent()).toContain("2026-11-18");
        expect(await notice.textContent()).toContain("2026-12-18");
        expect(
          await notice.evaluate((el) => {
            const e = el as unknown as { scrollWidth: number; clientWidth: number };
            return e.scrollWidth <= e.clientWidth;
          }),
        ).toBe(true);
        expect(await view.textContent()).not.toContain("provider-only reason");
      }
      await page.close();
    },
    T,
  );

  it(
    "no violation of the policy (Trusted Types included) and no error",
    async (ctx) => {
      if (skip) return ctx.skip();
      const { page, errors } = await load();
      const state = await page.evaluate(() => ({
        violations: window.__violations,
        errors: window.__errors,
      }));
      expect(state.violations).toEqual([]);
      expect(state.errors).toEqual([]);
      expect(errors).toEqual([]);
    },
    T,
  );

  it(
    "only the page's own files are requested; no storage, cookie, message, window or navigation, while it is used",
    async (ctx) => {
      if (skip) return ctx.skip();
      const { page, requested, refused, navigations } = await load();
      const touched = await page.evaluate(() => window.__touched);
      expect(refused).toEqual([]);
      expect(requested.every((r) => r.startsWith(`${origin}/`))).toBe(true);
      expect(touched).toEqual([]);
      expect(navigations).toEqual([]);
    },
    T,
  );
});
