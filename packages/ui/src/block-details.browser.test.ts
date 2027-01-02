// How the blocks of an Artifact are laid out, in a real browser (12-artifacts/02-blocks «Core blocks» and the
// component's own look): what shows that a calendar goes on, where an insight's text folds, the lines of
// a stats block, a line chart that has no line to draw, and the first columns of a table on a phone.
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
  out = mkdtempSync(join(tmpdir(), "saveslot-ui-blocks-"));
  await build({
    root: join(ROOT, "browser", "blocks"),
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

async function show(blocks: string, width: number, more = ""): Promise<Page> {
  const page = await (browser as Browser).newPage({ viewport: { width, height: 900 } });
  await page.goto(`${origin}/?show=${blocks}${more}`);
  await page.locator(".ss-bento > *").first().waitFor();
  return page;
}

it(
  "a calendar of a year on a phone: its dates, and a fade on each side that has weeks out of sight",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await show("year", 390);
    expect(await page.locator(".ss-cal-range").textContent()).toMatch(
      /^Dec 28, 2025 – Dec 27, 2026$/,
    );
    const view = page.locator(".ss-cal-view");
    const sides = async () => {
      const c = (await view.getAttribute("class")) ?? "";
      return [c.includes("has-before"), c.includes("has-after")];
    };
    const scrollTo = (part: number) =>
      page.locator(".ss-cal-cols-wrap").evaluate((e, p) => {
        const el = e as unknown as { scrollLeft: number; scrollWidth: number };
        el.scrollLeft = el.scrollWidth * p;
      }, part);
    // At first at its end, with the latest week.
    await expect.poll(sides).toEqual([true, false]);
    const at = () =>
      page
        .locator(".ss-cal-cols-wrap")
        .evaluate((e) => Math.round((e as unknown as { scrollLeft: number }).scrollLeft));
    /** The phone turned, where the whole year has room, and turned back. */
    const turn = async () => {
      await page.setViewportSize({ width: 844, height: 900 });
      await expect.poll(sides).toEqual([false, false]);
      await page.setViewportSize({ width: 390, height: 900 });
      await page.waitForTimeout(300);
    };
    // Never scrolled: at the latest week again.
    const end = await at();
    await turn();
    expect(await at()).toBe(end);
    expect(await sides()).toEqual([true, false]);
    await scrollTo(0.3);
    await expect.poll(sides).toEqual([true, true]);
    // Scrolled: where the reader left it.
    const left = await at();
    await turn();
    expect(await at()).toBe(left);
    // Where the reader went stays when the width changes, as when a phone is turned.
    await page.setViewportSize({ width: 360, height: 900 });
    await page.waitForTimeout(300);
    expect(await sides()).toEqual([true, true]);
    await scrollTo(0);
    await expect.poll(sides).toEqual([false, true]);
    await page.close();
    const wide = await show("year", 1200);
    await expect
      .poll(async () => (await wide.locator(".ss-cal-view").getAttribute("class"))?.trim())
      .toBe("ss-cal-view");
    await wide.close();
  },
  T,
);

it(
  "a calendar widened and narrowed again in the next frame stays where the reader left it",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await show("year", 390);
    const cols = page.locator(".ss-cal-cols-wrap");
    const at = () =>
      cols.evaluate((e) => Math.round((e as unknown as { scrollLeft: number }).scrollLeft));
    await expect.poll(at).toBeGreaterThan(0);
    await cols.evaluate((e) => {
      (e as unknown as { scrollLeft: number }).scrollLeft = 100;
    });
    await page.waitForTimeout(200);
    // Narrowed as soon as the calendar has seen the wider box: the scroll that the wider box made is
    // told after that, when the box is narrow again.
    await cols.evaluate(
      (e) =>
        new Promise<void>((done) => {
          const g = globalThis as unknown as {
            ResizeObserver: new (
              f: () => void,
            ) => { observe: (x: unknown) => void; disconnect: () => void };
          };
          const box = e as unknown as { style: { width: string }; clientWidth: number };
          const ro = new g.ResizeObserver(() => {
            if (box.clientWidth < 1000) return;
            box.style.width = "";
            ro.disconnect();
            done();
          });
          ro.observe(e);
          box.style.width = "1200px";
        }),
    );
    await page.waitForTimeout(300);
    expect(await at()).toBe(100);
    await page.close();
  },
  T,
);

it(
  "an insight folds after 11 lines in a part of a row, 2 in a whole one and 5 on a phone, and opens",
  async (ctx) => {
    if (skip) return ctx.skip();
    const lines = (page: Page) =>
      page.locator(".ss-insight-body").evaluateAll((all) =>
        all.map((e) => {
          const el = e as unknown as { clientHeight: number };
          return Math.round(el.clientHeight / 19.5);
        }),
      );
    const page = await show("insight", 1200);
    const [third, twoThirds, full] = await lines(page);
    expect([third, full]).toEqual([11, 2]);
    // All of it is there in fewer: nothing to open.
    expect(twoThirds).toBeLessThan(11);
    expect(await page.locator(".ss-insight-toggle").count()).toBe(2);
    await page.locator(".ss-insight-toggle").first().click();
    await expect.poll(async () => (await lines(page))[0]).toBeGreaterThan(11);
    await page.close();
    const phone = await show("insight", 390);
    expect(await lines(phone)).toEqual([5, 5, 5]);
    await phone.locator(".ss-insight-toggle").first().click();
    await expect.poll(async () => (await lines(phone))[0]).toBeGreaterThan(5);
    await phone.close();
  },
  T,
);

it(
  "stats, with a foot and without, beside a label of two lines: values level, rows from one edge",
  async (ctx) => {
    if (skip) return ctx.skip();
    for (const width of [1200, 390]) {
      const page = await show("stats", width);
      const at = (block: number, part: string) =>
        page
          .locator(".ss-stats-grid")
          .nth(block)
          .locator(part)
          .evaluateAll((all) =>
            all.map((e) => {
              const b = (
                e as unknown as { getBoundingClientRect(): { x: number; y: number } }
              ).getBoundingClientRect();
              return [Math.round(b.x), Math.round(b.y)] as const;
            }),
          );
      for (const block of [0, 1]) {
        const perRow = block === 0 || width === 390 ? 2 : 4;
        const labels = await at(block, ".ss-kpi-lbl");
        const values = await at(block, ".ss-kpi-val");
        expect(values).toHaveLength(4);
        values.forEach(([x, y], i) => {
          const first = i - (i % perRow);
          expect(y).toBe(values[first]?.[1]);
          expect(labels[i]?.[1]).toBe(labels[first]?.[1]);
          // Under its label, and in line with the items above it.
          expect(y).toBeGreaterThan(labels[i]?.[1] ?? 0);
          expect(x).toBe(labels[i]?.[0]);
          expect(x).toBe(values[i % perRow]?.[0]);
        });
      }
      await page.close();
    }
  },
  T,
);

it(
  "a line chart without two points in a series: the points, the band and why; no canvas",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await show("few", 1200);
    const cards = page.locator(".ss-card:has(.ss-few)");
    await expect.poll(() => cards.count()).toBe(2);
    expect(await page.locator("canvas").count()).toBe(0);
    const text = async (i: number) => (await cards.nth(i).innerText()).replace(/\s+/g, " ");
    expect(await text(0)).toBe(
      "few_one 2026-12-20 Weight 71.8 kg Not enough data for a trend 1 row has no date and is not drawn",
    );
    // Each series has one point, on a day of its own; the band, the same for both, once.
    expect(await text(1)).toBe(
      "few_two 2026-12-20 Weight 71.8 kg 2026-12-21 Target 70.2 kg Healthy range 68 kg – 71 kg Not enough data for a trend 1 row has no date and is not drawn",
    );
    await page.close();
  },
  T,
);

// biome-ignore lint/suspicious/noExplicitAny: an element of the page; there is no DOM library here
type El = any;
/** Of each column: where it ends from the block's left edge, and whether a cell of it is cut. */
const columnsOf = (page: Page) =>
  page.locator(".ss-tbl-wrap").evaluate((e) => {
    const el = e as El;
    const left = el.getBoundingClientRect().left;
    const rows = [...el.querySelectorAll("tr")] as El[];
    return {
      room: el.clientWidth as number,
      all: el.scrollWidth as number,
      columns: [...rows[0].cells].map((th: El, i: number) => ({
        label: (() => {
          const t = th.querySelector(".ss-trunc") as El;
          return t.scrollHeight <= t.clientHeight + 1 && t.scrollWidth <= t.clientWidth + 1;
        })(),
        ends: Math.round(th.getBoundingClientRect().right - left),
        lines: rows.slice(1).map((r) => {
          const t = r.cells[i].querySelector(".ss-trunc") as El;
          // A line is about 1.3 of the letters' height.
          const { fontSize } = el.ownerDocument.defaultView.getComputedStyle(t);
          return Math.round(t.clientHeight / (Number.parseFloat(fontSize) * 1.3));
        }),
        cut: rows.slice(1).map((r) => {
          const t = r.cells[i].querySelector(".ss-trunc") as El;
          return t.scrollWidth > t.clientWidth + 1 || t.scrollHeight > t.clientHeight + 1;
        }),
      })),
    };
  });

it.each([390, 360])(
  "a table of five columns, %i wide: the first three are on the screen before any scrolling, and long text opens",
  async (width) => {
    if (skip) return;
    const page = await show("table", width);
    await expect.poll(() => page.locator(".ss-tbl.is-fitted").count()).toBe(1);
    const { room, all, columns } = await columnsOf(page);
    expect(columns[2]?.ends).toBeLessThanOrEqual(room);
    // Each label is whole, on two lines at most.
    expect(columns.map((c) => c.label)).toEqual([true, true, true, true, true]);
    // There is more, and it shows: the fourth begins on the screen and goes past its edge.
    expect(all).toBeGreaterThan(room);
    expect((columns[2]?.ends as number) + 20).toBeLessThan(room);
    expect(columns[3]?.ends).toBeGreaterThan(room);
    // No date and no number is cut, or on a second line; only the text that two lines do not hold is.
    for (const i of [0, 2]) {
      expect(columns[i]?.cut).toEqual([false, false, false]);
      expect(columns[i]?.lines).toEqual([1, 1, 1]);
    }
    expect(columns[1]?.cut[1]).toBe(true);
    expect(columns[1]?.lines[1]).toBe(2);
    const long = page.getByRole("button", { name: /^Train tickets/ });
    expect(await long.getAttribute("aria-expanded")).toBe("false");
    await long.click();
    expect(await long.getAttribute("aria-expanded")).toBe("true");
    const opened = (await columnsOf(page)).columns;
    expect(opened[1]?.cut[1]).toBe(false);
    expect(opened.map((c) => c.ends)).toEqual(columns.map((c) => c.ends));
    await long.click();
    expect((await columnsOf(page)).columns[1]?.cut[1]).toBe(true);
    // The page itself never scrolls sideways.
    expect(
      await page.locator("html").evaluate((e) => (e as El).scrollWidth - (e as El).clientWidth),
    ).toBe(0);
    await page.close();
  },
  T,
);

it.each([
  [390, "the font as it is"],
  [360, "the font as it is"],
  // As wide as DejaVu Sans, which a browser on Linux takes; its labels fit only as they are broken.
  [360, "a wide font"],
] as const)(
  "a table whose labels are what is wide, %i wide, %s: the first three columns are in sight, each label whole",
  async (width, font) => {
    if (skip) return;
    const page = await show("table_labels", font === "a wide font" ? width + 40 : width);
    if (font === "a wide font") {
      const letters = await page
        .locator(".ss-tbl th")
        .first()
        .evaluate((e) => {
          const c = (e as El).ownerDocument.createElement("canvas").getContext("2d");
          const css = (e as El).ownerDocument.defaultView.getComputedStyle(e);
          c.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
          return (121 - c.measureText("Amount paid in yuan").width) / 19;
        });
      await page.addStyleTag({ content: `.ss-tbl th { letter-spacing: ${letters}px }` });
      await page.setViewportSize({ width, height: 900 });
    }
    await expect.poll(() => page.locator(".ss-tbl.is-fitted").count()).toBe(1);
    // All four fit once the labels take two lines, and they take the whole width. The table is laid out
    // again after its block has the new width.
    await expect
      .poll(async () => {
        const { room, all } = await columnsOf(page);
        return [room, all];
      })
      .toEqual([width - 32, width - 32]);
    const { room, columns } = await columnsOf(page);
    expect(columns[2]?.ends).toBeLessThanOrEqual(room);
    expect(columns.map((c) => c.label)).toEqual([true, true, true, true]);
    expect(columns.flatMap((c) => c.cut)).toEqual([false, false, false, false]);
    expect(Math.abs((columns[3]?.ends as number) - room)).toBeLessThanOrEqual(1);
    await page.close();
  },
  T,
);

it(
  "a text opened in a table stays open where its row goes when the rows change, and opens none in its place",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await show("table", 390);
    await page.getByRole("button", { name: /^Train tickets/ }).click();
    const first = page.locator(".ss-tbl tbody tr").first();
    await page.evaluate('location.hash = "#turned"');
    // The pointer and the focus are at the text just opened: what would move it waits to be asked for.
    await page.getByRole("button", { name: "Show 1 changed row" }).click();
    await expect.poll(() => first.innerText()).toContain("Fruit and flowers");
    // "Market" is now where the long text was: it is no button, and the long one is still open.
    const buttons = page.locator(".ss-cell-btn");
    await expect.poll(() => buttons.count()).toBe(1);
    expect(await buttons.innerText()).toMatch(/^Train tickets/);
    expect(await buttons.getAttribute("aria-expanded")).toBe("true");
    await page.close();
  },
  T,
);

it(
  "a table on a phone turned to where there is room, and back; numbers too long for the screen are scrolled to, not cut",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await show("table", 390);
    const fitted = () => page.locator(".ss-tbl.is-fitted").count();
    await expect.poll(fitted).toBe(1);
    const before = await columnsOf(page);
    await page.setViewportSize({ width: 1200, height: 900 });
    await expect.poll(fitted).toBe(0);
    await page.setViewportSize({ width: 390, height: 900 });
    await expect.poll(fitted).toBe(1);
    expect(await columnsOf(page)).toEqual(before);
    await page.close();

    const wide = await show("table_wide", 390);
    await expect.poll(() => wide.locator(".ss-tbl.is-fitted").count()).toBe(1);
    const { room, all, columns } = await columnsOf(wide);
    expect(all).toBeGreaterThan(room);
    for (const i of [0, 1, 2]) expect(columns[i]?.cut).toEqual([false]);
    await wide.close();
  },
  T,
);
