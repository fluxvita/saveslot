// New data coming in on an open page (12-artifacts/02-blocks «New data on an open page»), in a real browser:
// only what changed is marked, the text is the new one from the first moment, another parameter is no
// news, and with reduced motion nothing moves.
// Runs where the browser is installed; skipped elsewhere unless SAVESLOT_TEST_BROWSER_REQUIRED=1, as in
// CI, which fails.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, chromium, firefox, type Page, webkit } from "playwright";
import { build } from "vite";
import { afterAll, beforeAll, expect, it } from "vitest";

const T = 120_000;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REQUIRED = process.env["SAVESLOT_TEST_BROWSER_REQUIRED"] === "1";
/** The browser (SAVESLOT_TEST_BROWSER): Chromium by default; the nightly soak runs the others. */
const ENGINE = { chromium, firefox, webkit }[process.env["SAVESLOT_TEST_BROWSER"] ?? "chromium"];
if (ENGINE === undefined) throw new Error("SAVESLOT_TEST_BROWSER: chromium, firefox or webkit");
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};

let out = "";
let origin = "";
let server: Server | undefined;
let browser: Browser | undefined;
let skip = false;

beforeAll(async () => {
  try {
    browser = await ENGINE.launch();
  } catch (e) {
    if (REQUIRED) throw e;
    skip = true;
    return;
  }
  out = mkdtempSync(join(tmpdir(), "saveslot-ui-arrivals-"));
  await build({
    root: join(ROOT, "browser", "arrivals"),
    configFile: false,
    logLevel: "silent",
    resolve: { conditions: ["source"] },
    build: { outDir: out, emptyOutDir: true },
  });
  server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    try {
      const body = readFileSync(join(out, path === "/" ? "index.html" : path));
      res.writeHead(200, { "content-type": TYPES[extname(path) || ".html"] ?? "" }).end(body);
    } catch {
      res.writeHead(404).end();
    }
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

type Data = Partial<Record<"spent" | "month", string> & Record<"runs" | "saved" | "read", number>>;

async function open(more: Parameters<Browser["newPage"]>[0] = {}): Promise<Page> {
  const page = await (browser as Browser).newPage({
    viewport: { width: 900, height: 900 },
    ...more,
  });
  await page.goto(origin);
  await page.locator(".ss-hero .ss-kpi-val").waitFor();
  return page;
}
const arrive = (page: Page, data: Data) =>
  page.evaluate(
    (d) => (globalThis as unknown as { __arrive: (d: unknown) => void }).__arrive(d),
    data,
  );
const HERO = ".ss-hero .ss-kpi-val";
const told = (page: Page) => page.locator(".ss-arrival-told").textContent();
const marks = (page: Page) => page.locator(".ss-arrival-tint").count();

it(
  "a number that changed is marked where it is, by how much, and told once; the rest keeps still",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await open();
    expect(await marks(page)).toBe(0);
    // Every text the number has from here on, at each change of the page.
    await page.locator(HERO).evaluate((e) => {
      const g = globalThis as unknown as {
        __texts: string[];
        MutationObserver: new (f: () => void) => { observe(e: unknown, o: object): void };
      };
      g.__texts = [];
      new g.MutationObserver(() =>
        g.__texts.push((e as unknown as { textContent: string }).textContent),
      ).observe(e, { subtree: true, childList: true, characterData: true });
    });
    const before = await page.locator(HERO).textContent();
    await arrive(page, { spent: "1362.50" });
    await expect.poll(() => page.locator(HERO).textContent()).not.toBe(before);
    expect(await told(page)).toBe("New data: 2 blocks changed");
    expect(await page.locator(".ss-hero .ss-arrival-by").textContent()).toMatch(/^\+¥128/);
    // The hero's number and the same number in the stats; not the runs, the goals or the text.
    expect(await marks(page)).toBe(2);
    expect(
      await page.locator(".ss-goals .ss-arrival-tint, .ss-insight-card .ss-arrival-tint").count(),
    ).toBe(0);
    expect(await page.locator(".wv-freshness-meta").textContent()).toContain("Just updated");
    // The marks go, and the text was the new number all along.
    await expect.poll(() => marks(page), { timeout: 8_000 }).toBe(0);
    expect(await told(page)).toBe("");
    const texts = await page.evaluate(
      () => (globalThis as unknown as { __texts: string[] }).__texts,
    );
    expect(new Set(texts)).toEqual(new Set([await page.locator(HERO).textContent()]));
    expect(await page.locator(".wv-freshness-meta").textContent()).toContain("Queried");
    await page.close();
  },
  T,
);

it(
  "the same result, and another parameter, are no news",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await open();
    await arrive(page, {});
    await page.waitForTimeout(600);
    expect(await marks(page)).toBe(0);
    expect(await told(page)).toBe("");
    await arrive(page, { month: "2026-11", spent: "88.00", runs: 3 });
    await expect.poll(() => page.locator(HERO).textContent()).toContain("88");
    await page.waitForTimeout(600);
    expect(await marks(page)).toBe(0);
    expect(await told(page)).toBe("");
    // And news of that view is news again, for the two blocks that show the runs.
    await arrive(page, { runs: 4 });
    await expect.poll(() => told(page)).toBe("New data: 2 blocks changed");
    await page.close();
  },
  T,
);

it(
  "a goal's bar moves to its new length, and its row stays the same element",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await open();
    const fill = page.locator(".ss-goal-fill").first();
    const width = () =>
      fill.evaluate(
        (e) =>
          (e as unknown as { getBoundingClientRect(): { width: number } }).getBoundingClientRect()
            .width,
      );
    const from = await width();
    await fill.evaluate((e) => {
      (e as unknown as { __same: boolean }).__same = true;
      const g = globalThis as unknown as {
        __ran: number;
        document: { addEventListener(n: string, f: () => void): void };
      };
      g.__ran = 0;
      g.document.addEventListener("transitionrun", () => g.__ran++);
    });
    await arrive(page, { saved: 4500 });
    await expect.poll(width).toBeGreaterThan(from * 1.35);
    expect(await fill.evaluate((e) => (e as unknown as { __same?: boolean }).__same)).toBe(true);
    expect(await page.evaluate(() => (globalThis as unknown as { __ran: number }).__ran)).toBe(1);
    expect(await page.locator(".ss-goal-item").nth(0).locator(".ss-arrival-tint").count()).toBe(1);
    expect(await page.locator(".ss-goal-item").nth(1).locator(".ss-arrival-tint").count()).toBe(0);
    await page.close();
  },
  T,
);

it(
  "with reduced motion nothing moves, and a still mark stays about 4 s",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await open({ reducedMotion: "reduce" });
    await arrive(page, { spent: "1362.50", saved: 4500, runs: 13 });
    await expect.poll(() => marks(page)).toBeGreaterThan(0);
    const names = await page.evaluate(() =>
      (
        globalThis as unknown as { document: { getAnimations(): { animationName?: string }[] } }
      ).document
        .getAnimations()
        .map((a) => a.animationName ?? "a transition"),
    );
    expect(new Set(names)).toEqual(new Set(["ssui-arrival-still", "ssui-arrival-shown"]));
    await page.waitForTimeout(2_800);
    expect(await marks(page)).toBeGreaterThan(0);
    await expect.poll(() => marks(page), { timeout: 4_000 }).toBe(0);
    await page.close();
  },
  T,
);
