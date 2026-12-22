// The browser's one long poll of `activity` (./activity-hub.ts; 13-web-viewer/02-sessions
// «One long poll a browser»), held in a real browser (Chromium): pages of one browser, each the
// page ../browser/main.ts, served with the mock of /web/… (./mock/handler.ts) behind them.
// - However many pages are open, one of them polls: the mock has one waiter.
// - Every page hears the entries that page reads.
// - When it closes, its lock is released, another page takes over from where it was, and no
//   entry is missed.
// And the viewer itself, built, on an Artifact's page with the browser's clock under the test's
// hand: a write in its slot makes one evaluation, sent with the `etag`, at the 30 seconds' mark
// after the page's last one, and the writes of the next 2 seconds join one more (02-sessions
// «Joining entries»).
// Runs where Chromium is installed (`pnpm --filter @fluxvita/saveslot-ui exec playwright install
// chromium`); skipped elsewhere unless SAVESLOT_TEST_BROWSER_REQUIRED=1, as in CI, which fails.

import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { ActivityEntry } from "@fluxvita/saveslot-contract";
import { type Browser, chromium, type Page } from "playwright";
import { build } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  appendMockActivity,
  createMockStore,
  handleMock,
  type MockScenario,
} from "./mock/handler.ts";

const T = 120_000;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REQUIRED = process.env["SAVESLOT_TEST_BROWSER_REQUIRED"] === "1";
const SLOT = `sl_${"3".repeat(16)}` as ActivityEntry["slot_id"];
const TABLE = `t_${"a".repeat(16)}` as ActivityEntry["tables"][number]["table_id"];
/** The mock's Artifact that evaluates (src/mock/fixtures.ts), in SLOT. */
const ARTIFACT = `ar_${"A".repeat(16)}`;

// biome-ignore lint/suspicious/noExplicitAny: the page's globals
declare const window: any;

interface Probe {
  start: { seq: number; restore_count: number } | null | undefined;
  role: string;
  heard: number[];
  resyncs: number;
  unauthorized: number;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
};

let out = "";
let server: Server | undefined;
let origin = "";
let browser: Browser | undefined;
let skip = false;
/** The hub's page under /hub/, the viewer at the root. */
const files = new Set<string>();
const store = createMockStore();
const scenario: MockScenario = { mode: "local", state: "ok", store };
/** The evaluations asked of the mock: when (by the page's clock, ms) and with what `If-None-Match`. */
const evaluations: Array<string | undefined> = [];

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

beforeAll(async () => {
  try {
    browser = await chromium.launch();
  } catch (e) {
    if (REQUIRED) throw e;
    skip = true;
    return;
  }
  out = mkdtempSync(join(tmpdir(), "saveslot-web-browser-"));
  await build({
    root: join(ROOT, "browser"),
    configFile: false,
    logLevel: "silent",
    base: "./",
    resolve: { conditions: ["source"] },
    build: { outDir: join(out, "hub"), emptyOutDir: true, modulePreload: { polyfill: false } },
  });
  await build({
    root: ROOT,
    configFile: join(ROOT, "vite.config.ts"),
    logLevel: "silent",
    build: { outDir: join(out, "app"), emptyOutDir: true },
  });
  for (const f of walk(out)) {
    const rel = relative(out, f).split("\\").join("/");
    files.add(rel.startsWith("hub/") ? `/${rel}` : `/${rel.slice("app/".length)}`);
  }
  server = createServer((req, res) => {
    const url = req.url ?? "/";
    const path = new URL(url, "http://x").pathname;
    if (path.startsWith("/web/")) {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", async () => {
        const gone = new AbortController();
        res.on("close", () => {
          if (!res.writableEnded) gone.abort();
        });
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(req.headers))
          if (typeof v === "string") headers[k.toLowerCase()] = v;
        if (/\/evaluate$/.test(path)) evaluations.push(headers["if-none-match"]);
        const a = await handleMock(scenario, {
          method: req.method ?? "GET",
          url,
          headers,
          body: Buffer.concat(chunks).toString("utf8"),
          signal: gone.signal,
        });
        if (res.writableEnded || res.destroyed) return;
        res.writeHead(a.status, { "content-type": "application/json", ...a.headers });
        res.end(a.body === undefined ? "" : JSON.stringify(a.body));
      });
      return;
    }
    // The viewer's routes are its entry page.
    const file = path.endsWith("/")
      ? `${path}index.html`
      : files.has(path)
        ? path
        : extname(path) === ""
          ? "/index.html"
          : path;
    if (!files.has(file)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    res.end(readFileSync(join(out, file.startsWith("/hub/") ? "" : "app", file)));
  });
  await new Promise<void>((r) => server?.listen(0, "127.0.0.1", r));
  const a = server.address();
  origin = `http://127.0.0.1:${typeof a === "object" && a !== null ? a.port : 0}`;
}, T);

afterAll(async () => {
  await browser?.close();
  server?.closeAllConnections();
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  if (out !== "") rmSync(out, { recursive: true, force: true });
}, T);

const probe = (page: Page) => page.evaluate(() => window.__hub) as Promise<Probe>;

async function until<V>(what: string, read: () => Promise<V> | V, ok: (v: V) => boolean) {
  const end = Date.now() + 15_000;
  let v = await read();
  while (!ok(v)) {
    if (Date.now() > end) throw new Error(`${what}: still ${JSON.stringify(v)}`);
    await new Promise((r) => setTimeout(r, 50));
    v = await read();
  }
  return v;
}

describe("the activity hub in a browser", () => {
  it(
    "several pages hold one long poll; when its page closes, another takes over and misses nothing",
    async (ctx) => {
      if (skip) return ctx.skip();
      const context = await (browser as Browser).newContext();
      const errors: string[] = [];
      const pages: Page[] = [];
      for (let i = 0; i < 3; i++) {
        const page = await context.newPage();
        page.on("pageerror", (e) => errors.push(e.message));
        await page.goto(`${origin}/hub/`);
        await until(
          `page ${i} started`,
          () => probe(page),
          (p) => p?.start != null,
        );
        pages.push(page);
      }
      const roles = async () => Promise.all(pages.map(async (p) => (await probe(p)).role));
      await until(
        "one leader, the others following",
        roles,
        (r) => r.filter((x) => x === "leader").length === 1 && r.every((x) => x !== "pending"),
      );
      await until(
        "one waiter",
        () => store.activity.waiting,
        (n) => n === 1,
      );
      // Every page started from the end the mock had (100), asked of the leader or read.
      for (const p of pages) expect((await probe(p)).start).toEqual({ seq: 100, restore_count: 0 });

      const first = appendMockActivity(store, { slot_id: SLOT });
      for (const p of pages)
        await until(
          "the entry heard",
          async () => (await probe(p)).heard,
          (h) => h.includes(first.seq),
        );

      const leaderAt = (await roles()).indexOf("leader");
      const leader = pages[leaderAt] as Page;
      await leader.close();
      pages.splice(leaderAt, 1);
      await until(
        "another page took over",
        roles,
        (r) => r.filter((x) => x === "leader").length === 1,
      );
      await until(
        "one waiter again",
        () => store.activity.waiting,
        (n) => n === 1,
      );
      const second = appendMockActivity(store, { slot_id: SLOT });
      const third = appendMockActivity(store, { slot_id: SLOT });
      for (const p of pages)
        await until(
          "the entries after the takeover heard, once each",
          async () => (await probe(p)).heard,
          (h) => h.join(",") === [first.seq, second.seq, third.seq].join(","),
        );
      // The end was read once, by the first page: the others asked it, and the page that took
      // over went on from the position it had heard.
      expect(store.activity.calls.filter((c) => c.includes("after=end"))).toHaveLength(1);
      expect(errors).toEqual([]);
      await context.close();
    },
    T,
  );

  it(
    "an Artifact's page evaluates for a write in its slot, with the etag, at the 30 seconds' mark",
    async (ctx) => {
      if (skip) return ctx.skip();
      scenario.store = createMockStore();
      const appStore = scenario.store;
      evaluations.length = 0;
      const context = await (browser as Browser).newContext();
      const page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.clock.install();
      await page.goto(`${origin}/artifacts/${ARTIFACT}#code=browser-test`);
      await page.locator(".wv-detail-title").waitFor({ timeout: 30_000 });
      await until(
        "the page polling",
        () => appStore.activity.waiting,
        (n) => n === 1,
      );
      // Opened with `evaluate: true` on the get: no evaluation request yet.
      expect(evaluations).toEqual([]);
      const etag = appStore.artifacts.find((a) => a.summary.id === ARTIFACT)?.evaluation?.etag;
      appendMockActivity(appStore, { slot_id: SLOT, tables: [{ table_id: TABLE }] });
      await until(
        "the poll heard the write",
        () => appStore.activity.calls.at(-1),
        (c) => c?.includes("after=101") === true,
      );
      await page.clock.runFor(20_000);
      expect(evaluations).toEqual([]);
      await page.clock.runFor(11_000);
      await until(
        "one evaluation, with the etag",
        () => [...evaluations],
        (e) => e.length === 1,
      );
      expect(evaluations).toEqual([etag]);
      const etag2 = appStore.artifacts.find((a) => a.summary.id === ARTIFACT)?.evaluation?.etag;
      expect(etag2).not.toBe(etag);

      // Two writes within 2 seconds, then 30 seconds after that evaluation: one more, with the
      // etag the last one answered.
      appendMockActivity(appStore, { slot_id: SLOT, tables: [{ table_id: TABLE }] });
      await page.clock.runFor(1_000);
      appendMockActivity(appStore, { slot_id: SLOT, tables: [{ table_id: TABLE }] });
      await until(
        "the poll heard both",
        () => appStore.activity.calls.at(-1),
        (c) => c?.includes("after=103") === true,
      );
      await page.clock.runFor(27_000);
      expect(evaluations).toHaveLength(1);
      await page.clock.runFor(3_000);
      await until(
        "one more evaluation",
        () => [...evaluations],
        (e) => e.length === 2,
      );
      await page.clock.runFor(120_000);
      expect(evaluations).toEqual([etag, etag2]);
      expect(errors).toEqual([]);
      await context.close();
    },
    T,
  );
});
