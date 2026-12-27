// What a chart over time says of how it is drawn (12-artifacts/02-blocks «Dates are placed by their
// real distance»), in a real browser: when bars go back to even spacing depends on the width the chart
// has, and is judged again when that changes. Where things are placed is in time-charts.test.ts.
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
const TIGHT = s.chartEvenBars("tight");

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
  out = mkdtempSync(join(tmpdir(), "saveslot-ui-charts-"));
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

async function chart(
  kind: string,
  dates: readonly string[],
  o: {
    readonly width?: number;
    readonly type?: string;
    readonly two?: boolean;
    readonly band?: string;
  } = {},
): Promise<Page> {
  const page = await (browser as Browser).newPage({
    viewport: { width: o.width ?? 900, height: 600 },
  });
  const asked = new URLSearchParams({ kind, dates: dates.join(","), type: o.type ?? "date" });
  if (o.two === true) asked.set("two", "");
  if (o.band !== undefined) asked.set("band", o.band);
  await page.goto(`${origin}/?${asked}`);
  await page.locator(".ss-chart-box canvas, .ss-empty-compact").first().waitFor();
  return page;
}
const notes = (page: Page) => page.locator(".ss-note-foot").allTextContents();

it(
  "bars too close at one width are by date at another, and back",
  async (ctx) => {
    if (skip) return ctx.skip();
    // 250 days, with two neighbours: a day is over 3 pixels at 900, under 2 at 390.
    const page = await chart("bar", ["2026-01-01", "2026-09-06", "2026-09-07"]);
    expect(await notes(page)).toEqual([]);
    const wide = await page.locator(".ss-chart-box").screenshot();
    await page.setViewportSize({ width: 390, height: 600 });
    await page.getByText(TIGHT, { exact: true }).waitFor();
    await page.setViewportSize({ width: 900, height: 600 });
    await page.getByText(TIGHT, { exact: true }).waitFor({ state: "detached" });
    expect((await page.locator(".ss-chart-box").screenshot()).equals(wide)).toBe(true);
    await page.close();
  },
  T,
);

it(
  "three records in two years, two of them neighbours, are evenly spaced on a wide screen too",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await chart("stacked_bar", ["2025-01-10", "2026-12-10", "2026-12-11"]);
    expect(await notes(page)).toEqual([TIGHT]);
    await page.close();
  },
  T,
);

it(
  "two bars on a date need twice the room of one, or of two stacked",
  async (ctx) => {
    if (skip) return ctx.skip();
    /** Two neighbouring days at the end of a time so long that a day has about this many pixels. */
    const daysOf = (pixels: number) =>
      [-Math.round(845 / pixels), -1, 0].map((n) =>
        new Date(Date.parse("2026-12-11") + n * 86_400_000).toISOString().slice(0, 10),
      );
    for (const [kind, pixels, two, said] of [
      ["bar", 3.6, true, [TIGHT]],
      ["bar", 4.4, true, []],
      ["bar", 3.6, false, []],
      ["stacked_bar", 3.6, true, []],
      ["stacked_bar", 1.8, true, [TIGHT]],
    ] as const) {
      const page = await chart(kind, daysOf(pixels), { two });
      expect(await notes(page), `${kind} ${pixels}`).toEqual(said);
      await page.close();
    }
  },
  T,
);

it(
  "no note where even spacing says the same, for a line, or for bars over instants",
  async (ctx) => {
    if (skip) return ctx.skip();
    const day = (i: number) =>
      new Date(Date.parse("2024-01-01") + i * 86_400_000).toISOString().slice(0, 10);
    for (const [kind, dates, type] of [
      ["bar", Array.from({ length: 700 }, (_, i) => day(i)), "date"],
      ["line", ["2025-01-10", "2026-12-10", "2026-12-11", "2026-12-11"], "date"],
      [
        "bar",
        ["2026-12-01T10:00:00Z", "2026-12-01T10:02:00Z", "2026-12-09T10:00:00Z"],
        "zoned_datetime",
      ],
    ] as const) {
      const page = await chart(kind, dates, { type });
      expect(await notes(page), kind).toEqual([]);
      await page.close();
    }
  },
  T,
);

it(
  "the name of a band is above the chart, all of it on a narrow one too; a band without a name has none",
  async (ctx) => {
    if (skip) return ctx.skip();
    const dates = ["2026-12-01", "2026-12-09"];
    const long = "The range agreed with the clinic for the first half of the year";
    const page = await chart("line", dates, { width: 390, band: long });
    const name = page.locator(".ss-chart-band");
    expect(await name.textContent()).toBe(long);
    const [above, canvas] = [await name.boundingBox(), await page.locator("canvas").boundingBox()];
    if (above === null || canvas === null) throw new Error("not drawn");
    expect(above.x + above.width).toBeLessThanOrEqual(390);
    expect(above.y + above.height).toBeLessThanOrEqual(canvas.y);
    await page.close();
    const unnamed = await chart("line", dates, { band: "" });
    expect(await unnamed.locator(".ss-chart-band").count()).toBe(0);
    await unnamed.close();
  },
  T,
);

it(
  "two rows on one date, rows without a date, and no date at all are said",
  async (ctx) => {
    if (skip) return ctx.skip();
    const same = await chart("bar", ["2026-12-01", "2026-12-02", "", "2026-12-02", ""]);
    expect(await notes(same)).toEqual([s.chartUndatedRows(2), s.chartEvenBars("same_date")]);
    const none = await chart("line", ["", ""]);
    expect(await none.locator(".ss-empty-compact").textContent()).toBe(s.noRecords);
    expect(await none.locator("canvas").count()).toBe(0);
    await Promise.all([same.close(), none.close()]);
  },
  T,
);
