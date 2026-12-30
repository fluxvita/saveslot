// The browser's one long poll of `activity` (./activity-hub.ts; 13-web-viewer/02-sessions
// «One long poll a browser»), held in a real browser: pages of one browser, each the
// page ../browser/main.ts, served with the mock of /web/… (./mock/handler.ts) behind them.
// - However many pages are open, one of them polls: the mock has one waiter.
// - Every page hears the entries that page reads.
// - When it closes, its lock is released, another page takes over from where it was, and no
//   entry is missed.
// And the viewer itself, built, on an Artifact's page with the browser's clock under the test's
// hand: a write in its slot makes one evaluation, sent with the `etag`, at the 30 seconds' mark
// after the page's last one, and the writes of the next 2 seconds join one more (02-sessions
// «Joining entries»).
// Then several pages of the viewer: those showing the same Artifact and parameters make one
// evaluation (../src/evaluation-share.ts), and one of another revision reads the Artifact again,
// losing neither a choice nor an edit made meanwhile. And two users' pages, which share nothing.
// Runs where Chromium is installed (`pnpm --filter @fluxvita/saveslot-ui exec playwright install
// chromium`); skipped elsewhere unless SAVESLOT_TEST_BROWSER_REQUIRED=1, as in CI, which fails.

import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { ActivityEntry } from "@fluxvita/saveslot-contract";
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
import { ACTIVITY_LOCK } from "./activity-hub.ts";
import { EVALUATION_CHANNEL } from "./evaluation-share.ts";
import { getStrings, type ViewerLocale } from "./i18n.ts";
import { MOCK_LEDGER_SLOT_ID, MOCK_TABLE_EXPENSES_ID } from "./mock/browsing-fixtures.ts";
import { USER } from "./mock/fixtures.ts";
import {
  appendMockActivity,
  createMockStore,
  handleMock,
  type MockScenario,
  restoreMockActivity,
} from "./mock/handler.ts";

const T = 120_000;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REQUIRED = process.env["SAVESLOT_TEST_BROWSER_REQUIRED"] === "1";
/** The browser (SAVESLOT_TEST_BROWSER): Chromium by default; the nightly soak runs the others. */
const ENGINE = { chromium, firefox, webkit }[process.env["SAVESLOT_TEST_BROWSER"] ?? "chromium"];
if (ENGINE === undefined) throw new Error("SAVESLOT_TEST_BROWSER: chromium, firefox or webkit");
/** The pages' language, which the viewer follows: WebKit otherwise takes the machine's own. */
const ENGLISH = { locale: "en-US" };
const SLOT = `sl_${"3".repeat(16)}` as ActivityEntry["slot_id"];
const TABLE = `t_${"a".repeat(16)}` as ActivityEntry["tables"][number]["table_id"];
/** The mock's Artifact that evaluates (src/mock/fixtures.ts), in SLOT. */
const ARTIFACT = `ar_${"A".repeat(16)}`;

// biome-ignore lint/suspicious/noExplicitAny: the page's globals
declare const window: any;
// biome-ignore lint/suspicious/noExplicitAny: the page's globals
declare const document: any;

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
/** The evaluations asked of the mock, each its `If-None-Match` and, at the same place, its body. */
const evaluations: Array<string | undefined> = [];
const bodies: string[] = [];

/** Another user's service state: used for the requests of its token (local mode) or cookie. */
const OTHER_USER = `u_${"2".repeat(26)}`;
const other: MockScenario = {
  mode: "local",
  state: "ok",
  user: { id: OTHER_USER, name: "blair" },
  store: createMockStore(),
};
function userOf(headers: Record<string, string>, path: string, body: string): "A" | "B" {
  if (path === "/web/session" && body.includes("other-user")) return "B";
  if (headers["x-web-session"]?.endsWith(OTHER_USER)) return "B";
  return /(?:^|; )who=B/.test(headers["cookie"] ?? "") ? "B" : "A";
}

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
        const body = Buffer.concat(chunks).toString("utf8");
        if (/\/evaluate$/.test(path)) {
          evaluations.push(headers["if-none-match"]);
          bodies.push(body);
        }
        const as = userOf(headers, path, body);
        const a = await handleMock(as === "B" ? other : scenario, {
          method: req.method ?? "GET",
          url,
          headers,
          body,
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
      const context = await (browser as Browser).newContext(ENGLISH);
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
      const context = await (browser as Browser).newContext(ENGLISH);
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

  /** What a page was sent over the browser's channels, as it arrived: its own messages too. */
  interface Heard {
    /** When, by the page's clock. */
    at: number;
    /** Entries of the long poll, by `seq`. */
    entries: number[];
    /** A restore. */
    restored: boolean;
    /** An evaluation made: its parameters (`paramsKey`) and when it was sent. */
    evaluation?: { params: string; startedAt: number };
  }
  /** Each page opened in the context keeps what it is sent (`heard`), of either user. */
  const listen = (context: BrowserContext) =>
    context.addInitScript(
      (names) => {
        const all: Heard[] = [];
        window.__heard = all;
        window.__heardOn = names.map((name) => {
          const channel = new window.BroadcastChannel(name);
          // biome-ignore lint/suspicious/noExplicitAny: either channel's message
          channel.onmessage = ({ data }: { data: any }) =>
            all.push({
              at: Date.now(),
              entries: (data.entries ?? []).map((e: { seq: number }) => e.seq),
              restored: data.t === "restored",
              ...(data.evaluation === undefined
                ? {}
                : { evaluation: { params: data.params, startedAt: data.startedAt } }),
            });
          return channel;
        });
      },
      [USER.id, OTHER_USER].flatMap((id) => [
        `${ACTIVITY_LOCK}:${id}`,
        `${EVALUATION_CHANNEL}:${id}`,
      ]),
    );
  const heardOf = (page: Page) => page.evaluate(() => window.__heard) as Promise<Heard[]>;
  /**
   * Each page has been sent such a message. What a page does next depends on it, so a case waits for
   * this, and not for a time, before it moves the clocks or lets a held answer go.
   */
  const heard = async (pages: Page[], what: string, ok: (h: Heard) => boolean) => {
    for (const [i, page] of pages.entries())
      await until(
        `page ${i} sent ${what}`,
        () => heardOf(page),
        (all) => all.some(ok),
      );
  };

  /** Opens the mock's Artifact in a new page of the context, and waits for its first evaluation. */
  const openArtifact = async (context: BrowserContext, errors: string[], preset = "") => {
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    const code = scenario.mode === "local" ? "#code=browser-test" : "";
    await page.goto(`${origin}/artifacts/${ARTIFACT}${code}`);
    await page.locator(".wv-detail-title").waitFor({ timeout: 30_000 });
    if (preset !== "") {
      const asked = evaluations.length;
      await page.locator("select.wv-param-select").first().selectOption(preset);
      await until(
        "the evaluation with the preset",
        () => evaluations.length,
        (n) => n > asked,
      );
    }
    return page;
  };
  const setHidden = (page: Page, hidden: boolean) =>
    page.evaluate((h) => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => (h ? "hidden" : "visible"),
      });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
  const asOf = (page: Page) => page.locator(".wv-freshness-meta").first().textContent();

  it(
    "pages showing the same Artifact and parameters make one evaluation, and all show it",
    async (ctx) => {
      if (skip) return ctx.skip();
      scenario.store = createMockStore();
      const appStore = scenario.store;
      const context = await (browser as Browser).newContext(ENGLISH);
      await context.clock.install();
      await listen(context);
      let held: Array<() => void> = [];
      let holding = false;
      await context.route(/\/evaluate$/, async (route) => {
        if (holding) await new Promise<void>((go) => held.push(go));
        await route.continue();
      });
      /**
       * The write `seq` is evaluated: sent to every page before the clocks move, and the first
       * evaluations answered only once every page is past its 2 seconds, so each has found whether
       * another evaluates. A page counts from when it was sent the write; answered sooner, an
       * evaluation could be over before the last page's turn, its result still on the way.
       */
      const evaluated = async (seq: number) => {
        const isWrite = (h: Heard) => h.entries.includes(seq);
        await heard(context.pages(), "the write", isWrite);
        holding = true;
        await context.clock.runFor(1_000);
        await until(
          "an evaluation for each set of parameters",
          () => held.length,
          (n) => n >= 2,
        );
        for (const [i, page] of context.pages().entries()) {
          const at = (await heardOf(page)).find(isWrite)?.at ?? Number.NaN;
          await until(
            `page ${i} past its 2 seconds`,
            () => page.evaluate(() => Date.now()) as Promise<number>,
            (now) => now >= at + 2_100,
          );
        }
        holding = false;
        for (const go of held) go();
        held = [];
      };
      /**
       * Each of these pages shows the evaluation of the data as of that day. Only then do the clocks
       * run on: a page not yet sent the result looks again after a second, and would evaluate.
       */
      const allShow = async (pages: Page[], day: string) => {
        for (const [i, page] of pages.entries())
          await until(
            `page ${i} shows the data as of ${day}`,
            () => asOf(page),
            (t) => t?.startsWith(`Queried ${day}`) === true,
          );
      };
      const errors: string[] = [];
      const same = [
        await openArtifact(context, errors),
        await openArtifact(context, errors),
        await openArtifact(context, errors),
      ];
      await openArtifact(context, errors, "last_month");
      await until(
        "one waiter",
        () => appStore.activity.waiting,
        (n) => n === 1,
      );
      const background = same[1] as Page;
      await setHidden(background, true);
      evaluations.length = 0;
      bodies.length = 0;

      // Far from the hour's check and from the 30 seconds after the opening evaluations.
      await context.clock.runFor(60_000);
      expect(evaluations).toEqual([]);
      appendMockActivity(appStore, {
        slot_id: SLOT,
        tables: [{ table_id: TABLE }],
        at: "2026-12-20T12:00:00.000Z",
      });
      await evaluated(101);
      // One for the three pages with the default, one for the page with another period.
      await until(
        "the evaluations",
        () => evaluations.length,
        (n) => n >= 2,
      );
      await allShow(same, "Dec 20");
      await context.clock.runFor(120_000);
      await setHidden(background, false);
      await context.clock.runFor(60_000);
      expect(bodies.filter((b) => b.includes("last_month"))).toHaveLength(1);
      expect(evaluations).toHaveLength(2);
      expect(evaluations.every((e) => e !== undefined)).toBe(true);

      // A page of the three is closed: another of those showing the same evaluates. Each group sends
      // the `etag` of its own parameters: no page took a result of the other's.
      await (same.shift() as Page).close();
      await until(
        "one waiter after closing",
        () => appStore.activity.waiting,
        (n) => n === 1,
      );
      appendMockActivity(appStore, {
        slot_id: SLOT,
        tables: [{ table_id: TABLE }],
        at: "2026-12-21T12:00:00.000Z",
      });
      await evaluated(102);
      await until(
        "one more evaluation for each",
        () => evaluations.length,
        (n) => n >= 4,
      );
      await allShow(same, "Dec 21");
      await context.clock.runFor(60_000);
      expect(evaluations).toHaveLength(4);
      for (const i of [2, 3])
        expect(evaluations[i]?.includes("last_month"), `evaluation ${i}`).toBe(
          bodies[i]?.includes("last_month"),
        );
      expect(bodies.slice(2).filter((b) => b.includes("last_month"))).toHaveLength(1);
      expect(errors).toEqual([]);
      await context.close();
    },
    T,
  );

  it(
    "messages between the pages slower than an evaluation: still one evaluation, and all show it",
    async (ctx) => {
      if (skip) return ctx.skip();
      scenario.store = createMockStore();
      const context = await (browser as Browser).newContext(ENGLISH);
      // Before the clock is replaced: late in real time, as a busy browser's messages are.
      await context.addInitScript(() => {
        const later = window.setTimeout.bind(window);
        const own = window.Object.getOwnPropertyDescriptor(
          window.BroadcastChannel.prototype,
          "onmessage",
        );
        window.Object.defineProperty(window.BroadcastChannel.prototype, "onmessage", {
          configurable: true,
          get: own.get,
          set(heard: ((e: unknown) => void) | null) {
            own.set.call(this, heard && ((e: unknown) => later(() => heard(e), 200)));
          },
        });
      });
      await context.clock.install();
      await listen(context);
      const pages: Page[] = [];
      for (let i = 0; i < 3; i++) pages.push(await openArtifact(context, []));
      // Each has the opening evaluation of the last before the count starts.
      const opened = Date.now() + 1_000;
      await until(
        "the opening evaluations sent",
        () => Date.now(),
        (now) => now > opened,
      );
      await context.clock.runFor(60_000);
      evaluations.length = 0;
      await writeHeard(context);
      // Each page's turn is 2 seconds after it was sent the write: the last page's comes when the
      // first has its answer, and the result is still on its way.
      await context.clock.runFor(1_500);
      await until(
        "an evaluation",
        () => evaluations.length,
        (n) => n >= 1,
      );
      const passed = Date.now() + 2_500;
      await until(
        "the turns after it",
        () => Date.now(),
        (now) => now > passed,
      );
      expect(evaluations).toHaveLength(1);
      expect(new Set(await Promise.all(pages.map(asOf))).size).toBe(1);
      await context.close();
    },
    T,
  );

  it(
    "an evaluation of a newer revision makes the page read the Artifact again",
    async (ctx) => {
      if (skip) return ctx.skip();
      scenario.store = createMockStore();
      const appStore = scenario.store;
      const context = await (browser as Browser).newContext(ENGLISH);
      await context.clock.install();
      const errors: string[] = [];
      const page = await openArtifact(context, errors);
      await until(
        "the page polling",
        () => appStore.activity.waiting,
        (n) => n === 1,
      );
      const art = appStore.artifacts.find((a) => a.summary.id === ARTIFACT);
      if (art?.evaluation === undefined) throw new Error("no such Artifact in the mock");
      art.summary.rev += 1;
      art.evaluation.rev = art.summary.rev;
      (art.spec as Record<string, unknown>)["title"] = "Renamed by another client";
      await context.clock.runFor(60_000);
      expect(await page.locator(".wv-detail-title").textContent()).not.toContain("Renamed");
      appendMockActivity(appStore, { slot_id: SLOT, tables: [{ table_id: TABLE }] });
      await until(
        "the poll heard the write",
        () => appStore.activity.calls.at(-1),
        (c) => c?.includes("after=101") === true,
      );
      await context.clock.runFor(3_000);
      await until(
        "the new title",
        () => page.locator(".wv-detail-title").textContent(),
        (t) => t === "Renamed by another client",
      );
      expect(errors).toEqual([]);
      await context.close();
    },
    T,
  );

  type Entry = { summary: { rev: number; rev_token: string }; spec: unknown };
  const artifactIn = (sc: MockScenario) => {
    const a = sc.store?.artifacts.find((x) => x.summary.id === ARTIFACT);
    if (a?.evaluation === undefined) throw new Error("no such Artifact in the mock");
    return a;
  };
  const rename = (
    a: Entry & { evaluation?: { rev: number } | undefined },
    title: string,
    by = 1,
  ) => {
    a.summary.rev += by;
    a.summary.rev_token = `${a.summary.rev}.0`;
    if (a.evaluation !== undefined) a.evaluation.rev = a.summary.rev;
    (a.spec as Record<string, unknown>)["title"] = title;
  };
  const title = (page: Page) => page.locator(".wv-detail-title").textContent();
  /** Time for a request that must not come: never for something a case then relies on. */
  const settle = () => new Promise((r) => setTimeout(r, 300));
  const readings = (url: URL) => url.pathname === `/web/artifacts/${ARTIFACT}`;
  /** One page on the Artifact, polling, its opening evaluation more than 30 seconds ago. */
  const ready = async (mode: "local" | "server" = "local") => {
    Object.assign(scenario, { mode, store: createMockStore() });
    const context = await (browser as Browser).newContext(ENGLISH);
    await context.clock.install();
    await listen(context);
    const errors: string[] = [];
    const page = await openArtifact(context, errors);
    await until(
      "the page polling",
      () => scenario.store?.activity.waiting,
      (n) => n === 1,
    );
    await context.clock.runFor(60_000);
    evaluations.length = 0;
    bodies.length = 0;
    return { context, page, errors };
  };
  /** A write in the Artifact's slot, sent to every page. */
  const writeHeard = async (context: BrowserContext, sc: MockScenario = scenario) => {
    const store = sc.store as NonNullable<MockScenario["store"]>;
    const e = appendMockActivity(store, { slot_id: SLOT, tables: [{ table_id: TABLE }] });
    await heard(context.pages(), "the write", (h) => h.entries.includes(e.seq));
  };
  /** A restore, sent to every page. */
  const restoreHeard = async (context: BrowserContext) => {
    const restores = async (page: Page) => (await heardOf(page)).filter((h) => h.restored).length;
    const pages = context.pages();
    const before = await Promise.all(pages.map(restores));
    restoreMockActivity(scenario.store as NonNullable<MockScenario["store"]>);
    for (const [i, page] of pages.entries())
      await until(
        `page ${i} sent the restore`,
        () => restores(page),
        (n) => n > (before[i] ?? 0),
      );
  };

  it(
    "after a restore the page shows the Artifact restored, at a lower or the same revision number",
    async (ctx) => {
      if (skip) return ctx.skip();
      const { context, page } = await ready();
      for (const [by, name] of [
        [-1, "As in the backup"],
        [0, "As in another backup"],
      ] as const) {
        const a = artifactIn(scenario);
        rename(a, name, by);
        if (a.evaluation !== undefined) a.evaluation.etag = `restored${by}`;
        await restoreHeard(context);
        await context.clock.runFor(35_000);
        await until(
          name,
          () => title(page),
          (t) => t === name,
        );
      }
      await context.close();
    },
    T,
  );

  it(
    "a reading that fails is made again; one passed by a parameter chosen meanwhile keeps the choice",
    async (ctx) => {
      if (skip) return ctx.skip();
      const { context, page } = await ready();
      rename(artifactIn(scenario), "Second");
      let failed = 0;
      await page.route(readings, async (route) => {
        if (failed++ > 0) return route.continue();
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "unavailable", message: "x" } }),
        });
      });
      await writeHeard(context);
      await context.clock.runFor(3_000);
      await until(
        "the failure",
        () => failed,
        (n) => n === 1,
      );
      await context.clock.runFor(31_000);
      await until(
        "read again",
        () => title(page),
        (t) => t === "Second",
      );
      await page.unroute(readings);

      rename(artifactIn(scenario), "Third");
      let release = () => {};
      const gate = new Promise<void>((r) => {
        release = r;
      });
      let held = 0;
      await page.route(readings, async (route) => {
        const response = await route.fetch();
        // Held from here on: before it, what the test changes next could still be in the answer.
        held += 1;
        await gate;
        await route.fulfill({ response });
      });
      await context.clock.runFor(35_000);
      await writeHeard(context);
      await context.clock.runFor(3_000);
      await until(
        "the reading held",
        () => held,
        (n) => n === 1,
      );
      const select = page.locator("select.wv-param-select").first();
      await select.selectOption("last_month");
      await heard(
        [page],
        "the choice's evaluation",
        (h) => h.evaluation?.params.includes("last_month") === true,
      );
      release();
      await until(
        "the third name",
        () => title(page),
        (t) => t === "Third",
      );
      expect(await select.inputValue()).toBe("last_month");
      // The choice's own evaluation, then the reading made once more with it: what is shown is its.
      expect(bodies.filter((b) => b.includes("last_month"))).toHaveLength(2);
      await context.close();
    },
    T,
  );

  it(
    "a layout edited over a revision read meanwhile is refused as outdated, not saved over it",
    async (ctx) => {
      if (skip) return ctx.skip();
      const { context, page } = await ready();
      const a = artifactIn(scenario);
      const base = a.summary.rev_token;
      rename(a, "Renamed by another client");
      let release = () => {};
      const gate = new Promise<void>((r) => {
        release = r;
      });
      let held = false;
      const patches: string[] = [];
      await page.route(readings, async (route) => {
        if (route.request().method() === "GET") {
          held = true;
          await gate;
        } else patches.push(route.request().postData() ?? "");
        await route.continue();
      });
      await writeHeard(context);
      await context.clock.runFor(3_000);
      await until(
        "the reading held",
        () => held,
        (h) => h,
      );
      await page.locator(".wv-detail-actions .wv-btn-subtle").last().click();
      const input = page.locator(".wv-drawer input[type=text], .wv-drawer input:not([type])");
      await input.first().fill("My name");
      release();
      await until(
        "the new name behind the drawer",
        () => title(page),
        (t) => t === "Renamed by another client",
      );
      const answered = page.waitForResponse((res) => res.request().method() === "PATCH");
      await page.locator(".wv-drawer .wv-btn-primary").last().click();
      expect((await answered).status()).toBe(409);
      expect(patches).toHaveLength(1);
      expect(JSON.parse(patches[0] ?? "")).toMatchObject({ base_rev: base });
      expect((a.spec as Record<string, unknown>)["title"]).toBe("Renamed by another client");
      await context.close();
    },
    T,
  );

  it(
    "a parameter the new revision refuses: the Artifact is read again, without it",
    async (ctx) => {
      if (skip) return ctx.skip();
      const { context, page } = await ready();
      const select = page.locator("select.wv-param-select").first();
      await select.selectOption("last_month");
      await heard(
        [page],
        "the choice's evaluation",
        (h) => h.evaluation?.params.includes("last_month") === true,
      );
      const a = artifactIn(scenario);
      rename(a, "Without last month");
      const params = (a.spec as { params: Record<string, { presets?: string[] }> }).params;
      for (const p of Object.values(params))
        if (p.presets !== undefined) p.presets = p.presets.filter((x) => x !== "last_month");
      let refused = 0;
      await page.route(/\/evaluate$/, async (route) => {
        if (!(route.request().postData() ?? "").includes("last_month")) return route.continue();
        refused += 1;
        await route.fulfill({
          status: 400,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "invalid_argument", reason: "malformed" } }),
        });
      });
      await context.clock.runFor(35_000);
      await writeHeard(context);
      await context.clock.runFor(3_000);
      await until(
        "the new name",
        () => title(page),
        (t) => t === "Without last month",
      );
      expect(refused).toBe(1);
      expect(await select.inputValue()).toBe("this_month");
      await context.close();
    },
    T,
  );

  it(
    "pages of two users in one browser share no poll, no entry and no evaluation",
    async (ctx) => {
      if (skip) return ctx.skip();
      const { context, page } = await ready();
      other.store = createMockStore();
      rename(artifactIn(other), "Of the other user");
      const theirs = await context.newPage();
      await theirs.goto(`${origin}/artifacts/${ARTIFACT}#code=other-user`);
      await until(
        "the other user's page",
        () => theirs.locator(".wv-detail-title").textContent(),
        (t) => t === "Of the other user",
      );
      await until(
        "a waiter for each",
        () => [scenario.store?.activity.waiting, other.store?.activity.waiting],
        (n) => n.join() === "1,1",
      );
      await context.clock.runFor(60_000);
      const mine = await title(page);
      const before = [await asOf(page), await asOf(theirs)];
      evaluations.length = 0;
      await writeHeard(context, other);
      await context.clock.runFor(35_000);
      await until(
        "the other user's evaluation",
        () => evaluations.length,
        (n) => n >= 1,
      );
      await settle();
      expect(evaluations).toHaveLength(1);
      expect(await title(page)).toBe(mine);
      expect(await asOf(page)).toBe(before[0]);
      expect(await title(theirs)).toBe("Of the other user");
      await context.close();
    },
    T,
  );

  it(
    "server mode: a tab signed in as another user turns the pages still open into that user's",
    async (ctx) => {
      if (skip) return ctx.skip();
      const { context, page } = await ready("server");
      Object.assign(other, { mode: "server", store: createMockStore() });
      rename(artifactIn(other), "Of the other user");
      await context.addCookies([{ name: "who", value: "B", url: origin }]);
      expect(await title(page)).not.toBe("Of the other user");
      const fresh = await context.newPage();
      await fresh.goto(`${origin}/artifacts/${ARTIFACT}`);
      for (const p of [fresh, page])
        await until(
          "the other user's Artifact",
          () => title(p),
          (t) => t === "Of the other user",
        );
      await until(
        "one waiter, of the other user",
        () => [scenario.store?.activity.waiting, other.store?.activity.waiting],
        (n) => n.join() === "0,1",
      );
      Object.assign(other, { mode: "local" });
      Object.assign(scenario, { mode: "local" });
      await context.close();
    },
    T,
  );

  /** Server mode, the page alex's, the cookie then blair's: no page has said so. */
  const replaced = async (path: string) => {
    Object.assign(scenario, { mode: "server", store: createMockStore() });
    Object.assign(other, { mode: "server", store: createMockStore() });
    for (const a of other.store?.artifacts ?? []) a.summary.title = `Of blair: ${a.summary.title}`;
    const context = await (browser as Browser).newContext(ENGLISH);
    const page = await context.newPage();
    await page.goto(`${origin}${path}`);
    await page.locator(".wv-user-pill").waitFor({ timeout: 30_000 });
    const name = () => page.locator(".wv-user-pill").textContent();
    const alex = await name();
    const change = () => context.addCookies([{ name: "who", value: "B", url: origin }]);
    const end = async () => {
      Object.assign(other, { mode: "local" });
      Object.assign(scenario, { mode: "local" });
      await context.close();
    };
    return { context, page, name, alex, change, end };
  };

  it(
    "server mode: a page that heard nothing of the other user shows nothing of theirs under its own user's name",
    async (ctx) => {
      if (skip) return ctx.skip();
      const { page, name, alex, change, end } = await replaced(`/artifacts/${ARTIFACT}`);
      await page.locator(".wv-detail-title").waitFor();
      // Every title the page ever shows, with the name over it.
      await page.evaluate(() => {
        window.__seen = [];
        new window.MutationObserver(() => {
          const user = document.querySelector(".wv-user-pill")?.textContent;
          for (const t of document.querySelectorAll(".wv-artifact-card-title"))
            window.__seen.push([user, t.textContent]);
        }).observe(document.body, { childList: true, subtree: true, characterData: true });
      });
      await change();
      await page.locator(".wv-crumb-link").click();
      await until("the other user's page", name, (n) => n === "blair");
      await page.locator(".wv-artifact-card-title").first().waitFor();
      const seen = (await page.evaluate(() => window.__seen)) as [string, string][];
      expect(seen.some(([user]) => user === "blair")).toBe(true);
      for (const [user, title] of seen)
        expect([user, title.startsWith("Of blair")]).toEqual([user, user !== alex]);
      await end();
    },
    T,
  );

  it(
    "server mode: nothing of the user before stays while the other's is read: the open items' count, the list",
    async (ctx) => {
      if (skip) return ctx.skip();
      const { page, name, change, end } = await replaced("/artifacts");
      const cards = page.locator(".wv-artifact-card-title");
      const badge = page.locator(".wv-nav-badge");
      await cards.first().waitFor();
      await badge.first().waitFor();
      let release = () => {};
      const gate = new Promise<void>((r) => {
        release = r;
      });
      const held = new Set<string>();
      await page.route(/\/web\/(artifacts|pending)\b/, async (route) => {
        held.add(new URL(route.request().url()).pathname);
        await gate;
        await route.continue();
      });
      await change();
      // Restored by the browser as it was left; the first reading of the session fails.
      let failed = 0;
      await page.route(/\/web\/session$/, async (route) => {
        if (failed++ > 0) return route.continue();
        await route.fulfill({ status: 503, body: "" });
      });
      await page.evaluate(() =>
        window.dispatchEvent(new window.PageTransitionEvent("pageshow", { persisted: true })),
      );
      await until("the other user's page", name, (n) => n === "blair");
      expect(failed).toBe(2);
      await until(
        "the other user's readings",
        () => [...held].sort().join(),
        (h) => h === "/web/artifacts,/web/pending",
      );
      expect([await cards.count(), await badge.count()]).toEqual([0, 0]);
      release();
      await cards.first().waitFor();
      expect(await cards.first().textContent()).toContain("Of blair");
      await badge.first().waitFor();
      await end();
    },
    T,
  );

  it(
    "a link's parameters stay when another page's evaluation arrives while the page opens",
    async (ctx) => {
      if (skip) return ctx.skip();
      const { context, page } = await ready("server");
      const spec = artifactIn(scenario).spec as { params: Record<string, { presets?: string[] }> };
      const param = Object.entries(spec.params).find(([, p]) => p.presets !== undefined)?.[0];
      const linked = await context.newPage();
      let release = () => {};
      const gate = new Promise<void>((r) => {
        release = r;
      });
      let held = 0;
      await linked.route(/\/evaluate$/, async (route) => {
        held += 1;
        await gate;
        await route.continue();
      });
      await linked.goto(`${origin}/artifacts/${ARTIFACT}#p.${param}=last_month`);
      await until(
        "the link's evaluation held",
        () => held,
        (n) => n === 1,
      );
      const asked = evaluations.length;
      await page
        .getByRole("button", { name: /^refresh/i })
        .first()
        .click();
      await until(
        "the other page's evaluation",
        () => evaluations.length,
        (n) => n > asked,
      );
      await heard([linked], "the other page's evaluation", (h) => h.evaluation !== undefined);
      release();
      await until(
        "the link's evaluation",
        () => bodies.filter((b) => b.includes("last_month")).length,
        (n) => n >= 1,
      );
      await heard(
        [linked],
        "the link's evaluation",
        (h) => h.evaluation?.params.includes("last_month") === true,
      );
      await settle();
      expect(await linked.locator("select.wv-param-select").first().inputValue()).toBe(
        "last_month",
      );
      expect(bodies.filter((b) => b.includes("last_month"))).toHaveLength(1);
      Object.assign(scenario, { mode: "local" });
      await context.close();
    },
    T,
  );

  it(
    "a restore at the same revision number: the Artifact restored is shown though a later evaluation arrived while it was read",
    async (ctx) => {
      if (skip) return ctx.skip();
      const { context, page } = await ready();
      const second = await openArtifact(context, []);
      await context.clock.runFor(60_000);
      let release = () => {};
      const gate = new Promise<void>((r) => {
        release = r;
      });
      let held = 0;
      await page.route(readings, async (route) => {
        const response = await route.fetch();
        // Held from here on: before it, what the test changes next could still be in the answer.
        held += 1;
        await gate;
        await route.fulfill({ response });
      });
      const a = artifactIn(scenario);
      rename(a, "As in the backup", 0);
      if (a.evaluation !== undefined) a.evaluation.etag = "restored";
      await restoreHeard(context);
      await context.clock.runFor(3_000);
      await until(
        "the reading held",
        () => held,
        (n) => n === 1,
      );
      await until(
        "the second page's reading",
        () => title(second),
        (t) => t === "As in the backup",
      );
      await context.clock.runFor(1_000);
      const asked = evaluations.length;
      const clicked = (await second.evaluate(() => Date.now())) as number;
      await second
        .getByRole("button", { name: /^refresh/i })
        .first()
        .click();
      await until(
        "a later evaluation",
        () => evaluations.length,
        (n) => n > asked,
      );
      await heard([page], "the later evaluation", (h) => (h.evaluation?.startedAt ?? 0) >= clicked);
      release();
      await until(
        "the Artifact restored",
        () => title(page),
        (t) => t === "As in the backup",
      );
      await context.close();
    },
    T,
  );

  it(
    "a restore while the Artifact is read: it is read again, at the same revision number",
    async (ctx) => {
      if (skip) return ctx.skip();
      const { context, page } = await ready();
      let release = () => {};
      const gate = new Promise<void>((r) => {
        release = r;
      });
      let held = 0;
      await page.route(readings, async (route) => {
        const response = await route.fetch();
        // Held from here on: before it, what the test changes next could still be in the answer.
        held += 1;
        await gate;
        await route.fulfill({ response });
      });
      const restore = async (name: string) => {
        const a = artifactIn(scenario);
        rename(a, name, 0);
        if (a.evaluation !== undefined) a.evaluation.etag = name;
        await restoreHeard(context);
      };
      await restore("As in the backup");
      await context.clock.runFor(3_000);
      await until(
        "the reading held",
        () => held,
        (n) => n === 1,
      );
      await restore("As in another backup");
      release();
      await context.clock.runFor(35_000);
      await until(
        "the last restore's",
        () => title(page),
        (t) => t === "As in another backup",
      );
      await context.close();
    },
    T,
  );

  it(
    "server mode: an Artifact's page, a drawer open over it, keeps nothing of the user before",
    async (ctx) => {
      if (skip) return ctx.skip();
      const { context, page, name, change, end } = await replaced(`/artifacts/${ARTIFACT}`);
      await page.locator(".wv-detail-title").waitFor();
      await page.locator(".wv-detail-actions .wv-btn-subtle").last().click();
      await page.locator(".wv-drawer").waitFor();
      let release = () => {};
      const gate = new Promise<void>((r) => {
        release = r;
      });
      let held = 0;
      await page.route(readings, async (route) => {
        held += 1;
        await gate;
        await route.continue();
      });
      await change();
      await (await context.newPage()).goto(`${origin}/artifacts`);
      await until("the other user's page", name, (n) => n === "blair");
      await until(
        "the other user's reading",
        () => held,
        (n) => n >= 1,
      );
      expect(await page.locator(".wv-detail-title, .wv-drawer").count()).toBe(0);
      release();
      await page.locator(".wv-detail-title").waitFor();
      expect(await page.locator(".wv-drawer").count()).toBe(0);
      await end();
    },
    T,
  );

  it(
    "server mode: a long poll answered 401 because another user signed in turns the page into theirs, not signed out",
    async (ctx) => {
      if (skip) return ctx.skip();
      const { page, name, change, end } = await replaced("/artifacts");
      let release = () => {};
      const gate = new Promise<void>((r) => {
        release = r;
      });
      let held = 0;
      await page.route(/\/web\/activity\?.*wait_ms=[1-9]/, async (route) => {
        if (held++ > 0) return route.continue();
        await gate;
        await route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "unauthenticated", reason: "invalid" } }),
        });
      });
      // From the list, which makes no poll: the first one is the Artifact page's.
      await page.goto(`${origin}/artifacts/${ARTIFACT}`);
      await page.locator(".wv-detail-title").waitFor();
      await until(
        "the poll held",
        () => held,
        (n) => n === 1,
      );
      await change();
      await page.evaluate(() => {
        window.__signedOut = false;
        new window.MutationObserver(() => {
          if (document.querySelector(".wv-user-pill") === null) window.__signedOut = true;
        }).observe(document.body, { childList: true, subtree: true });
      });
      release();
      await until("the other user's page", name, (n) => n === "blair");
      await page.locator(".wv-detail-title").waitFor();
      expect(await page.evaluate(() => window.__signedOut)).toBe(false);
      await end();
    },
    T,
  );

  it(
    "server mode: a request refused while the session cannot be read: it is read again by itself",
    async (ctx) => {
      if (skip) return ctx.skip();
      const { page, name, alex, change, end } = await replaced("/artifacts");
      const cards = page.locator(".wv-artifact-card-title");
      await cards.first().waitFor();
      await change();
      let read = 0;
      await page.route(/\/web\/session$/, async (route) => {
        if (read++ > 0) return route.continue();
        await route.fulfill({ status: 503, body: "" });
      });
      // The list's own refresh button: one request, and no other after it.
      await page.locator(".wv-list-head .wv-icon-btn").click();
      await until(
        "the reading that failed",
        () => read,
        (n) => n === 1,
      );
      expect(await name()).toBe(alex);
      await until("the other user's page", name, (n) => n === "blair");
      await cards.first().waitFor();
      expect(await cards.first().textContent()).toContain("Of blair");
      await end();
    },
    T,
  );

  const TABLE_PAGE = `/slots/${MOCK_LEDGER_SLOT_ID}/tables/${MOCK_TABLE_EXPENSES_ID}`;
  for (const [what, path, records] of [
    ["a table's records", TABLE_PAGE, ".wv-records-table"],
    ["a row", `${TABLE_PAGE}/rows/r_${"0".repeat(15)}1`, ".wv-schema-table"],
  ] as const)
    it(
      `server mode: ${what}, its poll answered 401 or refused for another user's session: the page becomes theirs, with nothing of the user before`,
      async (ctx) => {
        if (skip) return ctx.skip();
        for (const status of [401, 403]) {
          const { page, name, change, end } = await replaced("/artifacts");
          const tokens = new Set<string | undefined>();
          page.on("request", (r) => {
            const url = new URL(r.url());
            if (url.pathname.startsWith("/web/") && url.pathname !== "/web/session")
              tokens.add(r.headers()["x-csrf-token"]);
          });
          let answer = () => {};
          const polled = new Promise<void>((r) => {
            answer = r;
          });
          let polls = 0;
          await page.route(/\/web\/activity\?.*wait_ms=[1-9]/, async (route) => {
            if (polls++ > 0) return route.continue();
            await polled;
            if (status === 403) return route.continue();
            await route.fulfill({
              status,
              contentType: "application/json",
              body: JSON.stringify({ error: { code: "unauthenticated", reason: "invalid" } }),
            });
          });
          await page.goto(`${origin}${path}`);
          await page.locator(records).first().waitFor();
          await until(
            "the poll held",
            () => polls,
            (n) => n === 1,
          );
          expect([...tokens]).toEqual(["mock-csrf-token"]);
          await change();
          // The other user's readings are held: what is shown meanwhile is what was left.
          let release = () => {};
          const gate = new Promise<void>((r) => {
            release = r;
          });
          await page.route(/\/web\/(slots|query|pending)\b/, async (route) => {
            await gate;
            await route.continue();
          });
          await page.evaluate(() => {
            window.__signedOut = false;
            new window.MutationObserver(() => {
              if (document.querySelector(".wv-user-pill") === null) window.__signedOut = true;
            }).observe(document.body, { childList: true, subtree: true });
          });
          tokens.clear();
          answer();
          await until("the other user's page", name, (n) => n === "blair");
          expect(await page.locator(records).count()).toBe(0);
          release();
          await page.locator(records).first().waitFor();
          expect(await page.evaluate(() => window.__signedOut)).toBe(false);
          expect(tokens.has(`mock-csrf-token-${OTHER_USER}`)).toBe(true);
          await end();
        }
      },
      T,
    );

  /** The deletion dialog of the source of 64 rows, its preview read, and Confirm's requests. */
  const deletionDialog = async (width: number, height: number, locale: ViewerLocale = "en") => {
    const s = getStrings(locale);
    Object.assign(scenario, { mode: "server", store: createMockStore() });
    const context = await (browser as Browser).newContext({
      locale: locale === "en" ? ENGLISH.locale : locale,
      viewport: { width, height },
    });
    const page = await context.newPage();
    const answers: { status: number; body: unknown }[] = [];
    const sent: string[] = [];
    await page.route(/\/web\/deletions$/, async (route) => {
      sent.push(route.request().postDataJSON().confirm);
      const a = answers.shift();
      if (a === undefined) return route.continue();
      await route.fulfill({
        status: a.status,
        contentType: "application/json",
        body: JSON.stringify(a.body),
      });
    });
    await page.goto(`${origin}${TABLE_PAGE}/rows/r_${"0".repeat(15)}1`);
    await page.getByRole("tab", { name: s.rowTabHistory }).click();
    await page.locator(".wv-tl-sources button, .wv-tl-sources a").first().click();
    await page.getByRole("button", { name: s.sourceDeleteAction }).click();
    const modal = page.locator(".wv-modal-wide");
    await modal.locator(".wv-grace-box").waitFor();
    const confirm = modal.locator(".wv-btn-danger");
    /**
     * The focus is on the answer. The page scrolls to an answer and gives it the focus just after it
     * shows it: until then a long one reaches below the window, for a millisecond or so, in every
     * browser.
     */
    const answered = () => modal.locator(".wv-modal-answer:focus").waitFor();
    /** Whether the whole element is inside the window. */
    const inView = (selector: string) =>
      modal.locator(selector).evaluate((e) => {
        // biome-ignore lint/suspicious/noExplicitAny: a DOM element
        const r = (e as any).getBoundingClientRect();
        return r.height > 0 && r.top >= 0 && r.bottom <= window.innerHeight;
      });
    const end = async () => {
      Object.assign(scenario, { mode: "local" });
      await context.close();
    };
    return { modal, confirm, answers, sent, answered, inView, end };
  };

  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ] as const)
    it(
      `a deletion refused under a long preview: the answer is in view beside the buttons, at ${width} by ${height}`,
      async (ctx) => {
        if (skip) return ctx.skip();
        const refused = {
          error: {
            code: "preview_outdated",
            preview_refused: {
              code: "not_found",
              reason: "source",
              param: "sources",
              sources: [{ id: `s_${"3".repeat(16)}`, state: "unknown" }],
            },
          },
        };
        const expired = { error: { code: "handle_expired", reason: "expired" } };
        const executed = {
          error: { code: "handle_expired", reason: "executed", deletion: `pi_${"4".repeat(16)}` },
        };
        const unsupported = (kind: string) => ({
          error: {
            code: "not_in_this_version",
            reason: "not_implemented",
            kind,
            ...(kind === "pending_items_touched" ? { items: [`pi_${"5".repeat(16)}`] } : {}),
          },
        });
        const kinds = ["premise", "pending_items_touched", "external_key"];
        for (const [locale, status, body, kind] of [
          ["en", 409, refused, undefined],
          ["en", 410, expired, undefined],
          ["en", 410, executed, undefined],
          ["en", 500, { error: { code: "internal" } }, undefined],
          ...(["en", "zh-CN"] as const).flatMap((locale) =>
            kinds.map((kind) => [locale, 501, unsupported(kind), kind] as const),
          ),
        ] as const) {
          const { modal, confirm, answers, answered, inView, end } = await deletionDialog(
            width,
            height,
            locale,
          );
          // The dialog is in the middle, and its text does not touch its border.
          const box = await modal.boundingBox();
          const text = await modal.locator(".wv-grace-box").boundingBox();
          if (box === null || text === null) throw new Error("the dialog has no box");
          expect(Math.abs(box.x * 2 + box.width - width)).toBeLessThan(2);
          expect(text.x - box.x).toBeGreaterThan(12);
          // As long as it gets: every row shown.
          const more = modal.locator(".wv-load-more button");
          while ((await more.count()) > 0) await more.click();
          answers.push({ status, body });
          await confirm.click();
          const banner = modal.locator(".wv-modal-answer .wv-banner");
          await banner.waitFor();
          await answered();
          const which = `${locale} ${JSON.stringify(body)}`;
          expect(await inView(".wv-modal-answer .wv-banner"), which).toBe(true);
          if (kind !== undefined)
            expect(await banner.textContent(), which).toContain(
              getStrings(locale).privacyDeleteUnsupportedBanner(kind),
            );
          await end();
        }
      },
      T,
    );

  it(
    "a deletion whose preview is outdated: nothing is sent until the box says the new one was read",
    async (ctx) => {
      if (skip) return ctx.skip();
      const { modal, confirm, answers, sent, answered, inView, end } = await deletionDialog(
        1440,
        900,
      );
      // The mock's own answer to an outdated confirmation, with the one that replaces it.
      const outdated = await handleMock(scenario, {
        method: "POST",
        url: "/web/deletions",
        headers: { "x-csrf-token": "mock-csrf-token", "content-type": "application/json" },
        body: JSON.stringify({ confirm: "dc_mock_outdated" }),
      });
      expect(outdated.status).toBe(409);
      answers.push({ status: 409, body: outdated.body });
      await confirm.click();
      const box = modal.locator(".wv-reconfirm-box");
      await box.waitFor();
      await answered();
      expect(await inView(".wv-reconfirm-box")).toBe(true);
      expect(await confirm.isDisabled()).toBe(true);
      await confirm.click({ force: true });
      // A press the page would act on although the button looks disabled.
      await confirm.evaluate((b) => {
        // biome-ignore lint/suspicious/noExplicitAny: a DOM element
        (b as any).click();
      });
      await settle();
      expect(sent).toHaveLength(1);
      await box.locator("input").check();
      await confirm.click();
      await modal.getByRole("button", { name: "Cancel deletion" }).waitFor();
      expect(sent).toHaveLength(2);
      expect(sent[1]).toBe("dc_mock_refreshed_1");
      await end();
    },
    T,
  );
});
