// Bars that stand for names, in a real browser with the widths of its letters: every bar drawn has its
// name, no two names touch, and where there is no room for all the note says how many are drawn
// (12-artifacts/02-blocks «Every bar of a name has it»). Runs where the browser is installed; skipped
// elsewhere unless SAVESLOT_TEST_BROWSER_REQUIRED=1, as in CI, which fails.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, chromium, firefox, type Page, webkit } from "playwright";
import { build } from "vite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { getStrings } from "./i18n.ts";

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
const s = getStrings("en");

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
  out = mkdtempSync(join(tmpdir(), "saveslot-ui-names-"));
  await build({
    root: join(ROOT, "browser", "charts"),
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

interface Axis {
  readonly bars: number;
  readonly width: number;
  readonly texts: readonly { text: string; left: number; right: number }[];
}
async function chart(names: readonly string[], width: number, kind = "bar"): Promise<Page> {
  const page = await (browser as Browser).newPage({ viewport: { width, height: 600 } });
  await page.goto(
    `${origin}/?${new URLSearchParams({ kind, type: "text", names: JSON.stringify(names) })}`,
  );
  await page.locator(".ss-chart-box canvas").first().waitFor();
  return page;
}
const axisOf = (page: Page) => page.evaluate("window.__axis()") as Promise<Axis>;
const notes = (page: Page) => page.locator(".ss-note-foot").allTextContents();

const NAMES = {
  "short, Latin": (i: number) => `Ann${i}`,
  "short, Chinese": (i: number) => `小${"甲乙丙丁戊己庚辛壬癸"[i % 10]}${i}`,
  "long, Latin": (i: number) => `${i} Weekend dinners with the family`,
  "long, Chinese": (i: number) => `${i}周末全家一起外出吃饭`,
};
/** A third, a half and the whole of a page, and a phone. */
const WIDTHS = [330, 500, 1040, 350];

for (const [what, name] of Object.entries(NAMES))
  it(
    `names that are ${what}: as many as bars, none over another`,
    async (ctx) => {
      if (skip) return ctx.skip();
      for (const width of WIDTHS)
        for (const n of [8, 12, 30]) {
          const names = Array.from({ length: n }, (_, i) => name(i));
          const page = await chart(names, width);
          const axis = await axisOf(page);
          const at = `${n} at ${width}`;
          expect(axis.texts.length, at).toBe(axis.bars);
          const sorted = [...axis.texts].sort((a, b) => a.left - b.left);
          for (const [i, x] of sorted.entries()) {
            expect(x.left, at).toBeGreaterThanOrEqual(-1);
            expect(x.right, at).toBeLessThanOrEqual(axis.width + 1);
            const next = sorted[i + 1];
            if (next !== undefined) expect(x.right, `${at}: ${x.text}`).toBeLessThan(next.left);
          }
          // The largest are the last ones here; each is told by how it begins.
          expect(axis.bars, at).toBeGreaterThanOrEqual(Math.min(n, 6));
          expect(await notes(page), at).toEqual(
            axis.bars < n ? [s.chartLargestBars(axis.bars, n)] : [],
          );
          // All of them, whole, for a screen reader.
          const spoken = (await page.locator(".ss-chart-box").getAttribute("aria-label")) ?? "";
          for (const x of names) expect(spoken, at).toContain(x);
          await page.close();
        }
    },
    T,
  );

it(
  "at another width the names are fitted anew",
  async (ctx) => {
    if (skip) return ctx.skip();
    const names = Array.from({ length: 12 }, (_, i) => NAMES["long, Latin"](i));
    const page = await chart(names, 1040, "stacked_bar");
    expect((await axisOf(page)).bars).toBe(12);
    expect(await notes(page)).toEqual([]);
    await page.setViewportSize({ width: 350, height: 600 });
    await page.locator(".ss-note-foot").waitFor();
    const narrow = await axisOf(page);
    expect(narrow.bars).toBeLessThan(12);
    expect(await notes(page)).toEqual([s.chartLargestBars(narrow.bars, 12)]);
    await page.setViewportSize({ width: 1040, height: 600 });
    await page.locator(".ss-note-foot").waitFor({ state: "detached" });
    expect((await axisOf(page)).bars).toBe(12);
    await page.close();
  },
  T,
);

it(
  "months written as text are not names: all bars, and some of the labels",
  async (ctx) => {
    if (skip) return ctx.skip();
    const months = Array.from(
      { length: 24 },
      (_, i) => `${2025 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`,
    );
    const page = await chart(months, 350);
    const axis = await axisOf(page);
    expect(axis.bars).toBe(24);
    expect(axis.texts.length).toBeLessThan(24);
    expect(axis.texts.length).toBeGreaterThan(2);
    expect(await notes(page)).toEqual([]);
    await page.close();
  },
  T,
);
