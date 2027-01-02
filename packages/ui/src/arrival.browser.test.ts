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

type Data = Partial<
  Record<"spent" | "month" | "artifact", string> & Record<"runs" | "saved" | "read", number>
> & {
  readonly rows?: readonly Row[];
  readonly days?: Days;
  readonly spans?: readonly Row[];
};
type Row = readonly [string, string, string, string];
const ROWS: readonly Row[] = [
  ["2026-12-27", "Market", "By the river", "86.50"],
  ["2026-12-26", "Fruit", "Corner shop", "74.00"],
  ["2026-12-25", "Dinner", "Old town", "320.00"],
  ["2026-12-24", "Train", "Station", "553.00"],
];
const NEW: Row = ["2026-12-28", "Books", "Harbour", "45.00"];

async function open(
  more: Parameters<Browser["newPage"]>[0] = {},
  show = "hero,stats,goals,text",
): Promise<Page> {
  const page = await (browser as Browser).newPage({
    viewport: { width: 900, height: 900 },
    ...more,
  });
  await page.goto(`${origin}/?show=${show}`);
  await page.locator(".ss-bento > *").nth(1).waitFor();
  return page;
}
const arrive = (page: Page, data: Data) =>
  page.evaluate(
    (d) => (globalThis as unknown as { __arrive: (d: unknown) => void }).__arrive(d),
    data,
  );
const HERO = ".ss-hero .ss-kpi-val";
const told = (page: Page) => page.locator(".ss-arrival-told").textContent();
const marks = (page: Page) => page.locator(".ss-arrival-tint, .ss-arrival-text").count();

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
      // biome-ignore lint/suspicious/noExplicitAny: an element
      const seen = (of: any) => {
        const copy = of.cloneNode(true);
        for (const hidden of copy.querySelectorAll(".ss-arrival-read")) hidden.remove();
        return copy.textContent;
      };
      new g.MutationObserver(() => g.__texts.push(seen(e))).observe(e, {
        subtree: true,
        childList: true,
        characterData: true,
      });
    });
    const before = await page.locator(HERO).textContent();
    await arrive(page, { spent: "1362.50" });
    await expect.poll(() => page.locator(HERO).textContent()).not.toBe(before);
    expect(await told(page)).toBe("New data: 2 blocks changed");
    expect(await page.locator(".ss-hero .ss-arrival-by").textContent()).toMatch(/^\+¥128/);
    // The hero's number and the same number in the stats; not the runs, the goals or the text.
    expect(await marks(page)).toBe(2);
    expect(
      await page.locator(".ss-goals .ss-arrival-tint, .ss-insight-card .ss-arrival-text").count(),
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
  "another Artifact given to the same view is drawn at once with its own values, and is no news",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await open();
    // Two frames after the change: new data would still wait for more.
    const drawn = await page.evaluate(async () => {
      const g = globalThis as unknown as {
        __arrive: (d: unknown) => void;
        requestAnimationFrame: (f: () => void) => void;
        document: { querySelector(s: string): { textContent: string } | null };
      };
      g.__arrive({ artifact: "ar_0000000000000002", spent: "999.00" });
      await new Promise<void>((r) => g.requestAnimationFrame(() => g.requestAnimationFrame(r)));
      return g.document.querySelector(".ss-hero .ss-kpi-val")?.textContent;
    });
    expect(drawn).toContain("999");
    await page.waitForTimeout(600);
    expect(await marks(page)).toBe(0);
    expect(await told(page)).toBe("");
    await page.close();
  },
  T,
);

it(
  "the label of a hero's number ends where the number does, with new data and without",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await open();
    const apart = () =>
      page.locator(".ss-hero").evaluate((e) => {
        const right = (s: string) =>
          (
            e as unknown as {
              querySelector(s: string): { getBoundingClientRect(): { right: number } };
            }
          )
            .querySelector(s)
            .getBoundingClientRect().right;
        return Math.abs(right(".ss-kpi-lbl") - right(".ss-kpi-num"));
      });
    expect(await apart()).toBeLessThan(1);
    await arrive(page, { spent: "1362.50" });
    await expect.poll(() => marks(page)).toBeGreaterThan(0);
    expect(await apart()).toBeLessThan(1);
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
    expect(new Set(names)).toEqual(
      new Set(["ssui-arrival-still", "ssui-arrival-still-text", "ssui-arrival-shown"]),
    );
    await page.waitForTimeout(2_800);
    expect(await marks(page)).toBeGreaterThan(0);
    await expect.poll(() => marks(page), { timeout: 4_000 }).toBe(0);
    await page.close();
  },
  T,
);

it(
  "a number with fewer characters keeps the side it is aligned to, and by how much stands beside it",
  async (ctx) => {
    if (skip) return ctx.skip();
    for (const [width, beside] of [
      [900, true],
      [330, false],
    ] as const) {
      const page = await open({ viewport: { width, height: 900 } });
      // The edges of both numbers in every frame, from before the change to after the movement.
      const seen = page.evaluate(async () => {
        // biome-ignore lint/suspicious/noExplicitAny: the page's globals
        const g = globalThis as any;
        const edges: number[][] = [];
        const until = g.performance.now() + 1_100;
        while (g.performance.now() < until) {
          await new Promise((r) => g.requestAnimationFrame(r));
          const num = (sel: string) => g.document.querySelector(sel).getBoundingClientRect();
          edges.push([num(".ss-kpi-card .ss-kpi-num").left, num(".ss-hero .ss-kpi-num").right]);
        }
        return edges.map((e) => e.map(Math.round).join());
      });
      const long = await page.locator(HERO).textContent();
      await arrive(page, { spent: "1390.00" });
      await page.locator(".ss-kpi-card .ss-arrival-gone").first().waitFor({ state: "attached" });
      // Drawn, and no text; the first and last characters are in place at once.
      const now = await page.locator(`${HERO} .ss-arrival-read`).textContent();
      expect(now?.length).toBeLessThan((long ?? "").length);
      expect(new Set(await seen).size).toBe(1);
      const at = await page.evaluate(() => {
        // biome-ignore lint/suspicious/noExplicitAny: the page's globals
        const d = (globalThis as any).document;
        const card = d.querySelector(".ss-kpi-card");
        const [num, by] = [".ss-kpi-num", ".ss-arrival-by"].map((q) =>
          card.querySelector(q).getBoundingClientRect(),
        );
        return { gap: Math.round(by.left - num.right), above: by.bottom <= num.top + 4 };
      });
      if (beside) expect(at).toEqual({ gap: 9, above: false });
      else expect(at.above || at.gap === 9).toBe(true);
      await page.close();
    }
  },
  T,
);

it(
  "by how much a number changed covers neither the label nor the title nor the number, at any width",
  async (ctx) => {
    if (skip) return ctx.skip();
    const shown: Record<string, boolean> = {};
    for (const title of [
      "A",
      "Everything we spent in the month so",
      "A title of many more words, which takes more than one line on a phone and a good part of a wide page",
    ])
      for (const width of [900, 500, 400, 390, 360, 320, 240]) {
        const page = await open({ viewport: { width, height: 900 } });
        await page.goto(`${origin}/?title=${encodeURIComponent(title)}`);
        await page.locator(HERO).waitFor();
        await arrive(page, { spent: "7362.75" });
        await page.locator(".ss-hero .ss-arrival-by").waitFor({ state: "attached" });
        const got = await page.evaluate(() => {
          // biome-ignore lint/suspicious/noExplicitAny: the page's globals
          const g = globalThis as any;
          return [...g.document.querySelectorAll(".ss-hero-top, .ss-kpi-card")].map((area) => {
            const by = area.querySelector(".ss-arrival-by");
            if (by === null || g.getComputedStyle(by).visibility === "hidden") return null;
            const b = by.getBoundingClientRect();
            const over = [".ss-hero-title", ".ss-kpi-lbl", ".ss-kpi-num"].filter((q) => {
              const e = area.querySelector(q);
              if (e === null) return false;
              const text = g.document.createRange();
              text.selectNodeContents(e);
              return [...text.getClientRects()].some(
                // biome-ignore lint/suspicious/noExplicitAny: a DOMRect
                (r: any) =>
                  r.left < b.right - 0.5 &&
                  b.left < r.right - 0.5 &&
                  r.top < b.bottom - 0.5 &&
                  b.top < r.bottom - 0.5,
              );
            });
            const inside = b.left >= -0.5 && b.right <= g.innerWidth + 0.5;
            return inside ? over : [...over, "outside"];
          });
        });
        const where = `${title.length} characters, ${width} px`;
        expect(
          got.filter((o) => o !== null && o.length > 0),
          where,
        ).toEqual([]);
        shown[where] = got[0] !== null;
        await page.close();
      }
    // It is not left out where there is room: beside the number on a wide page, after it on a line of its own.
    expect(shown).toMatchObject({
      "1 characters, 390 px": true,
      "35 characters, 900 px": true,
      "35 characters, 320 px": true,
    });
  },
  T,
);

it(
  "a screen reader has a moving number as one text, the new value, and as it was before and after",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await open();
    const read = () => page.locator(HERO).ariaSnapshot();
    const before = await read();
    await arrive(page, { spent: "7362.75" });
    await page.locator(`${HERO} .ss-arrival-ch`).first().waitFor({ state: "attached" });
    const moving = await read();
    expect(await page.locator(`${HERO} .ss-arrival-ch`).count()).toBeGreaterThan(0);
    await page.locator(`${HERO} .ss-arrival-ch`).first().waitFor({ state: "detached" });
    expect(moving).toBe(await read());
    expect(moving).toContain("7,362.75");
    expect(moving).not.toBe(before);
    expect(await page.locator(".ss-arrival-read").count()).toBe(0);
    await page.close();
  },
  T,
);

it(
  "what came while the page was hidden is shown once it is seen again, as one, and marked",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await open();
    // A page of Playwright's is never hidden, so the page is told so.
    const see = (state: "hidden" | "visible") =>
      page.evaluate((v) => {
        // biome-ignore lint/suspicious/noExplicitAny: the page's globals
        const g = globalThis as any;
        g.Object.defineProperty(g.document, "visibilityState", { configurable: true, value: v });
        g.document.dispatchEvent(new g.Event("visibilitychange"));
      }, state);
    const before = await page.locator(HERO).textContent();
    await see("hidden");
    await arrive(page, { spent: "1300.00" });
    await page.waitForTimeout(600);
    await arrive(page, { spent: "1390.00", runs: 13 });
    await page.waitForTimeout(600);
    expect(await page.locator(HERO).textContent()).toBe(before);
    expect([await marks(page), await told(page)]).toEqual([0, ""]);
    await see("visible");
    await expect.poll(() => told(page)).toBe("New data: 3 blocks changed");
    // From what was on the screen, not from the result in between.
    expect(await page.locator(".ss-hero .ss-arrival-by").textContent()).toBe("+¥155.5");
    // The tint of a text is as wide as the text.
    const wide = await page.locator(".ss-insight-body").evaluate((e) => {
      // biome-ignore lint/suspicious/noExplicitAny: the page's globals
      const el = e as any;
      return el.querySelector(".ss-arrival-text").getBoundingClientRect().width / el.clientWidth;
    });
    expect(wide).toBeLessThan(0.6);
    await page.close();
  },
  T,
);

const rowsOf = (page: Page) =>
  page
    .locator("tbody tr")
    .evaluateAll((all) =>
      all.map((r) => (r as unknown as { cells: { textContent: string }[] }).cells[1]?.textContent),
    );
const marked = (page: Page) =>
  page.locator("tbody .ss-arrival-tint").evaluateAll((all) =>
    all.map((e) => {
      // biome-ignore lint/suspicious/noExplicitAny: the page's globals
      const cell = (e as any).closest("td");
      return `${cell.parentElement.cells[1].textContent}:${cell.cellIndex}`;
    }),
  );
/** How many rows of the table are moving now. */
const moving = (page: Page) =>
  page
    .locator("tbody tr")
    .evaluateAll(
      (all) =>
        all.filter(
          (r) => (r as unknown as { getAnimations(): unknown[] }).getAnimations().length > 0,
        ).length,
    );

it(
  "a table: a row that came opens its place, a changed cell is marked alone, a row gone is seen going",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await open({}, "stats,table");
    await arrive(page, { rows: [NEW, ...ROWS] });
    await expect.poll(() => rowsOf(page)).toEqual(["Books", "Market", "Fruit", "Dinner", "Train"]);
    expect(await marked(page)).toEqual(["Books:0", "Books:1", "Books:2", "Books:3"]);
    await expect.poll(() => moving(page), { timeout: 3_000 }).toBe(0);
    const changed = ROWS.map((r): Row => (r[1] === "Fruit" ? [r[0], r[1], r[2], "79.00"] : r));
    await arrive(page, { rows: [NEW, ...changed] });
    await expect.poll(() => marked(page)).toContain("Fruit:3");
    expect((await marked(page)).filter((m) => m.startsWith("Fruit"))).toEqual(["Fruit:3"]);
    await page.waitForTimeout(600);
    await arrive(page, { rows: changed });
    // Marked while it is still there, then away.
    await expect.poll(() => marked(page)).toContain("Books:1");
    await expect.poll(() => rowsOf(page)).toEqual(["Market", "Fruit", "Dinner", "Train"]);
    await expect.poll(() => marks(page), { timeout: 8_000 }).toBe(0);
    await page.close();
  },
  T,
);

it(
  "a row that would move the one under the pointer waits, a cell changes at once; the button shows it, and so does time",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await open({}, "stats,table");
    const top = () =>
      page
        .locator("tbody tr", { hasText: "Dinner" })
        .evaluate((e) =>
          Math.round(
            (e as unknown as { getBoundingClientRect(): { top: number } }).getBoundingClientRect()
              .top,
          ),
        );
    await page.locator("tbody tr", { hasText: "Dinner" }).hover();
    const at = await top();
    const cheaper = ROWS.map((r): Row => (r[1] === "Market" ? [r[0], r[1], r[2], "80.00"] : r));
    await arrive(page, { rows: [NEW, ...cheaper] });
    const button = page.getByRole("button", { name: "Show 1 changed row" });
    await button.waitFor();
    expect(await marked(page)).toEqual(["Market:3"]);
    expect(await rowsOf(page)).toEqual(["Market", "Fruit", "Dinner", "Train"]);
    expect(await top()).toBe(at);
    await button.click();
    await expect.poll(() => rowsOf(page)).toEqual(["Books", "Market", "Fruit", "Dinner", "Train"]);
    expect(await button.count()).toBe(0);
    // One after the row the pointer is at does not wait.
    await page.locator("tbody tr", { hasText: "Fruit" }).hover();
    await arrive(page, { rows: [NEW, ...cheaper, ["2026-12-23", "Shoes", "Old town", "210.00"]] });
    await expect.poll(() => rowsOf(page)).toContain("Shoes");
    // And a pointer that keeps still is not waited for longer than 5 s.
    await page.locator("tbody tr", { hasText: "Train" }).hover();
    await arrive(page, { rows: cheaper });
    await page.getByRole("button", { name: /changed row/ }).waitFor();
    expect(await rowsOf(page)).toContain("Books");
    await expect
      .poll(() => rowsOf(page), { timeout: 9_000 })
      .toEqual(["Market", "Fruit", "Dinner", "Train"]);
    await page.close();
  },
  T,
);

it(
  "a folded table: the row pushed under the fold is no news, and a change under the fold marks the total",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await open({}, "stats,table");
    const many = Array.from(
      { length: 14 },
      (_, i): Row => ["2026-12-20", `Row ${i}`, "Old town", `${i + 1}.00`],
    );
    await arrive(page, { month: "2026-11", rows: many });
    await expect.poll(async () => (await rowsOf(page)).length).toBe(10);
    await arrive(page, { rows: [NEW, ...many] });
    await expect.poll(() => rowsOf(page)).toEqual(["Books", ...many.slice(0, 9).map((r) => r[1])]);
    expect(new Set((await marked(page)).map((m) => m.split(":")[0]))).toEqual(new Set(["Books"]));
    await expect.poll(() => marks(page), { timeout: 8_000 }).toBe(0);
    const total = page.locator(".ss-tbl-foot .ss-arrival-tint");
    await arrive(page, {
      rows: [NEW, ...many.slice(0, 13), ["2026-12-20", "Row 13", "Old town", "99.00"]],
    });
    await expect.poll(() => total.count()).toBe(1);
    expect(await marked(page)).toEqual([]);
    await page.close();
  },
  T,
);

it(
  "a cell out of sight to the side marks the first cell of its row too, and the table does not scroll",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await open({ viewport: { width: 330, height: 900 } }, "stats,table");
    // Wide enough in any font that the second column is out of sight at the far end.
    const LONG = "987654321098765";
    const wide = ROWS.map(
      (r): Row => [r[0], r[1], `${r[2]} and a longer name that needs its room`, `${LONG}${r[3]}`],
    );
    await arrive(page, { month: "2026-11", rows: wide });
    await expect.poll(() => page.locator("tbody").textContent()).toContain("longer");
    const wrap = page.locator(".ss-tbl-wrap");
    const left = () => wrap.evaluate((e) => (e as unknown as { scrollLeft: number }).scrollLeft);
    await wrap.evaluate((e) => {
      const el = e as unknown as { scrollLeft: number; scrollWidth: number };
      el.scrollLeft = el.scrollWidth;
    });
    const at = await left();
    expect(at).toBeGreaterThan(80);
    await arrive(page, {
      rows: wide.map((r, i): Row => (i === 1 ? [r[0], "Pears", r[2], r[3]] : r)),
    });
    await expect.poll(() => marked(page)).toEqual(["Pears:0", "Pears:1"]);
    // The one in sight is marked alone.
    await arrive(page, {
      rows: wide.map((r, i): Row => (i === 1 ? [r[0], "Pears", r[2], `${LONG}.00`] : r)),
    });
    await expect.poll(() => marked(page)).toEqual(["Pears:3"]);
    expect(await left()).toBe(at);
    await page.close();
  },
  T,
);

it(
  "a list, cards, a timeline and a board take a row in, let one go, and end with what the data has",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await open(
      { viewport: { width: 1100, height: 1400 } },
      "list,cards,timeline,board",
    );
    const kinds = [".ss-list", ".ss-cards-grid", ".ss-tl-item", ".ss-board-cols"];
    const names = (sel: string) =>
      page
        .locator(sel)
        .allTextContents()
        .then((all) => all.join(" "));
    await arrive(page, { rows: [NEW, ...ROWS.slice(0, 3)] });
    for (const kind of kinds) {
      await expect.poll(() => names(kind)).toContain("Books");
      await expect.poll(() => names(kind)).not.toContain("Train");
    }
    expect(await page.locator("[data-row] > .ss-arrival-tint.is-new").count()).toBe(4);
    await expect.poll(() => marks(page), { timeout: 8_000 }).toBe(0);
    await page.close();
  },
  T,
);

it(
  "with reduced motion a row comes and goes at once, still marked",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await open({ reducedMotion: "reduce" }, "stats,table");
    await arrive(page, { rows: [NEW, ...ROWS.slice(0, 3)] });
    await expect.poll(() => rowsOf(page)).toEqual(["Books", "Market", "Fruit", "Dinner"]);
    expect(await moving(page)).toBe(0);
    expect(await marked(page)).toHaveLength(4);
    await page.close();
  },
  T,
);

it(
  "a row at another place slides there as the same row, and waits where the person is on its way",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await open({}, "stats,table");
    const [a, b, c, d] = ROWS as [Row, Row, Row, Row];
    const train = page.locator("tbody tr", { hasText: "Train" });
    await train.evaluate((e) => {
      (e as unknown as { __same: boolean }).__same = true;
    });
    await arrive(page, { rows: [d, a, b, c] });
    await expect.poll(() => rowsOf(page)).toEqual(["Train", "Market", "Fruit", "Dinner"]);
    expect(await train.evaluate((e) => (e as unknown as { __same?: boolean }).__same)).toBe(true);
    expect(await marked(page)).toEqual([]);
    await page.waitForTimeout(600);
    await page.locator("tbody tr", { hasText: "Fruit" }).hover();
    await arrive(page, { rows: [a, b, c, d] });
    await page.getByRole("button", { name: "Show 1 changed row" }).waitFor();
    expect(await rowsOf(page)).toEqual(["Train", "Market", "Fruit", "Dinner"]);
    await page.mouse.move(5, 5);
    await expect.poll(() => rowsOf(page)).toEqual(["Market", "Fruit", "Dinner", "Train"]);
    await page.close();
  },
  T,
);

it.each([
  ["is at its new place still", true],
  ["is gone altogether", false],
] as const)(
  "a row waiting to move, and new data once more, in which it %s: shown once while it waits, and then as the data has it",
  async (_, stays) => {
    if (skip) return;
    const page = await open({}, "stats,table");
    const [a, b, c, d] = ROWS as [Row, Row, Row, Row];
    await arrive(page, { rows: [d, a, b, c] });
    await expect.poll(() => rowsOf(page)).toEqual(["Train", "Market", "Fruit", "Dinner"]);
    await page.waitForTimeout(600);
    await page.locator("tbody tr", { hasText: "Fruit" }).hover();
    await arrive(page, { rows: [a, b, c, d] });
    const button = page.getByRole("button", { name: "Show 1 changed row" });
    await button.waitFor();
    const dearer: Row = [a[0], a[1], a[2], "99.00"];
    await arrive(page, { rows: stays ? [dearer, b, c, d] : [dearer, b, c] });
    await expect.poll(() => marked(page)).toEqual(["Market:3"]);
    expect(await rowsOf(page)).toEqual(["Train", "Market", "Fruit", "Dinner"]);
    expect(await button.count()).toBe(1);
    await page.mouse.move(5, 5);
    await expect
      .poll(() => rowsOf(page))
      .toEqual(["Market", "Fruit", "Dinner", ...(stays ? ["Train"] : [])]);
    expect(await button.count()).toBe(0);
    await page.close();
  },
  T,
);

it.each([
  ["up", ["Market", "Fruit", "Dinner", "Train"], ["Train", "Market", "Fruit", "Dinner"]],
  ["down", ["Train", "Market", "Fruit", "Dinner"], ["Market", "Fruit", "Dinner", "Train"]],
] as const)(
  "a row just come that waits to move %s is there while it waits, and moves once its mark is over",
  async (_, was, is) => {
    if (skip) return;
    const page = await open({}, "stats,table");
    const named = (names: readonly string[]) =>
      names.map((n) => ROWS.find((r) => r[1] === n) as Row);
    await arrive(page, { rows: named(was.filter((n) => n !== "Train")) });
    await expect.poll(() => rowsOf(page)).toEqual(["Market", "Fruit", "Dinner"]);
    await arrive(page, { rows: named(was) });
    await expect.poll(() => rowsOf(page)).toEqual(was);
    await page.waitForTimeout(600);
    await page.locator("tbody tr", { hasText: "Fruit" }).hover();
    await arrive(page, { rows: named(is) });
    await page.getByRole("button", { name: "Show 1 changed row" }).waitFor();
    await expect.poll(() => marks(page), { timeout: 8_000 }).toBe(0);
    expect(await rowsOf(page)).toEqual(was);
    await page.mouse.move(5, 5);
    await expect.poll(() => rowsOf(page)).toEqual(is);
    // No second one of it stays behind, and it is no news.
    await page.waitForTimeout(600);
    expect(await rowsOf(page)).toEqual(is);
    expect(await marked(page)).toEqual([]);
    await page.close();
  },
  T,
);

it(
  "on a touch screen the row touched last is where the person is, for a while",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await open(
      { hasTouch: true, viewport: { width: 390, height: 900 } },
      "stats,table",
    );
    await page.locator("tbody tr", { hasText: "Dinner" }).tap();
    await arrive(page, { rows: [NEW, ...ROWS] });
    await page.getByRole("button", { name: "Show 1 changed row" }).waitFor();
    expect(await rowsOf(page)).toEqual(["Market", "Fruit", "Dinner", "Train"]);
    await expect.poll(() => rowsOf(page), { timeout: 9_000 }).toContain("Books");
    await page.close();
  },
  T,
);

it.each([
  ["above the screen", ".ss-hbar-list", {}],
  ["above the screen, with reduced motion", ".ss-hbar-list", { reducedMotion: "reduce" }],
  ["in a table that is in sight", "tbody tr:nth-child(3)", {}],
] as const)(
  "a row that comes %s leaves what is in sight in its place, in a browser that does not anchor",
  async (_, sel, more) => {
    if (skip) return;
    const page = await open({ ...more, viewport: { width: 900, height: 400 } }, "table,stats");
    const got = await page.evaluate(
      async ([selector, rows]) => {
        // biome-ignore lint/suspicious/noExplicitAny: the page's globals
        const g = globalThis as any;
        const root = g.document.documentElement;
        // As Safari 26 is.
        root.style.overflowAnchor = "none";
        const supports = g.CSS.supports.bind(g.CSS);
        g.CSS.supports = (...a: string[]) => a[0] !== "overflow-anchor" && supports(...a);
        const below = g.document.createElement("div");
        below.className = "ss-hbar-list";
        below.style.cssText = "grid-column: 1 / -1; height: 1500px";
        g.document.querySelector(".ss-bento").append(below);
        const el = g.document.querySelector(selector);
        g.scrollTo(0, el.getBoundingClientRect().top + g.scrollY - 20);
        await new Promise((r) => setTimeout(r, 100));
        const [top, height] = [el.getBoundingClientRect().top, root.scrollHeight];
        let off = 0;
        g.__arrive({ rows });
        const until = g.performance.now() + 1_300;
        while (g.performance.now() < until) {
          await new Promise((r) => g.requestAnimationFrame(r));
          off = Math.max(off, Math.abs(el.getBoundingClientRect().top - top));
        }
        return { off, higher: root.scrollHeight - height };
      },
      [sel, [NEW, ...ROWS]] as const,
    );
    // The row did come.
    expect(got.higher).toBeGreaterThan(20);
    expect(got.off).toBeLessThanOrEqual(1);
    await page.close();
  },
  T,
);

/** A day, and the values of the first line and of the second, which is 50 where it is not given. */
type Days = readonly (readonly [string, number | null, (number | null)?])[];
const DAYS: Days = [40, 60, 30, 80, 55, 90].map((v, i) => [`2026-12-${i + 21}`, v] as const);
/** What a chart has on its canvas for `ms`, frame by frame: where its line ends, and how many marks. */
const drawn = (page: Page, days: Days, ms: number) =>
  page.evaluate(
    async ([data, time]) => {
      // biome-ignore lint/suspicious/noExplicitAny: the page's globals
      const g = globalThis as any;
      const chart = g.__echarts.getInstanceByDom(g.document.querySelector(".ss-chart-box"));
      const look = () => {
        // biome-ignore lint/suspicious/noExplicitAny: zrender's elements
        const all = chart.getZr().storage.getDisplayList(true) as any[];
        const line = [...(all.find((e) => e.type === "ec-polyline")?.shape.points ?? [])];
        const color = g
          .getComputedStyle(g.document.querySelector(".ss-chart-box"))
          .getPropertyValue("--ssui-arrival")
          .trim();
        const marks = all.filter((e) => e.style.stroke === color || e.style.fill === color);
        return { end: line.slice(-2).map(Math.round).join(), marks: marks.length };
      };
      const frames = [look()];
      g.__arrive({ days: data });
      const until = g.performance.now() + time;
      while (g.performance.now() < until) {
        await new Promise((r) => g.requestAnimationFrame(r));
        frames.push(look());
      }
      return { ends: [...new Set(frames.map((f) => f.end))], marks: frames.map((f) => f.marks) };
    },
    [days, ms] as const,
  );
const MORE: Days = [
  ...DAYS.map((d, i) => (i === 2 ? ([d[0], 70] as const) : d)),
  ["2026-12-27", 45],
];

it(
  "a line goes from its old shape to the new one, its two new points are marked, and the marks go",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await open({}, "line,bar");
    await page.locator(".ss-chart-box canvas").nth(1).waitFor();
    const got = await drawn(page, MORE, 1_200);
    // In between, not from one to the other.
    expect(got.ends.length).toBeGreaterThan(4);
    expect(Math.max(...got.marks)).toBe(2);
    // The same again draws nothing.
    await page.waitForTimeout(3_600);
    const again = await drawn(page, MORE, 700);
    expect(again.ends).toEqual([got.ends.at(-1)]);
    expect(Math.max(...again.marks)).toBe(0);
    await page.close();
  },
  T,
);

it(
  "of two lines only the points that changed are marked, and none when there are more than 12",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await open({}, "two");
    await page.locator(".ss-chart-box canvas").first().waitFor();
    const most = async (days: Days) => {
      const { marks } = await drawn(page, days, 1_200);
      await page.waitForTimeout(3_600);
      return Math.max(...marks);
    };
    // One line has another value on a day, and the other line has not.
    expect(await most(DAYS.map((d, i) => (i === 2 ? [d[0], 70] : d)))).toBe(1);
    // A new day is new on both.
    expect(await most(MORE)).toBe(2);
    // Six days of both lines are 12 points; with a seventh day there are 14, on 7 places.
    const other = (days: Days): Days => days.map(([d, v]) => [d, Number(v) + 1, 51]);
    expect(await most(other(DAYS))).toBe(12);
    expect(await most(MORE)).toBe(0);
    await page.close();
  },
  T,
);

it(
  "of two rows of one day whose values are written out, only the one that changed is marked",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await open({}, "two");
    const values = page.locator(".ss-few-val");
    const day = "2026-12-21";
    await arrive(page, {
      days: [
        [day, 5, null],
        [day, null, 7],
      ],
    });
    await expect.poll(() => values.allInnerTexts()).toEqual(["5", "7"]);
    await page.waitForTimeout(3_600);
    await arrive(page, {
      days: [
        [day, 5, null],
        [day, null, 8],
      ],
    });
    await expect.poll(() => values.allInnerTexts()).toEqual(["5", "8"]);
    expect(await page.locator(".ss-few-val:has(.ss-arrival-tint)").allInnerTexts()).toEqual(["8"]);
    await page.close();
  },
  T,
);

it(
  "with reduced motion a chart has its new shape at once, with still marks",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await open({ reducedMotion: "reduce" }, "line,bar");
    await page.locator(".ss-chart-box canvas").nth(1).waitFor();
    const got = await drawn(page, MORE, 1_000);
    expect(got.ends).toHaveLength(2);
    expect(got.marks.at(-1)).toBe(2);
    await page.close();
  },
  T,
);

it(
  "a donut, bars across, a funnel and a calendar mark what changed, and nothing else",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await open(
      { viewport: { width: 1000, height: 1400 } },
      "donut,hbar,funnel,calendar",
    );
    await page.locator(".ss-donut-canvas canvas").waitFor();
    await arrive(page, { days: DAYS.map((d, i) => (i === 2 ? ([d[0], 70] as const) : d)) });
    const on = (sel: string) => page.locator(`${sel} .ss-arrival-tint`).count();
    await expect.poll(() => on(".ss-donut-list")).toBe(1);
    expect([await on(".ss-hbar-list"), await on(".ss-funnel"), await on(".ss-cal-weeks")]).toEqual([
      1, 1, 1,
    ]);
    // The newest day is in the last column: nothing of its frame is out of what the weeks scroll in.
    await arrive(page, { days: MORE });
    const frame = page.locator('.ss-cal-cell[title*="27"] .ss-arrival-tint');
    await frame.waitFor({ state: "attached" });
    const { shadow, out } = await frame.evaluate((e) => {
      // biome-ignore lint/suspicious/noExplicitAny: the page's elements
      const [tint, g] = [e as any, globalThis as any];
      const [a, b] = [tint, tint.closest(".ss-cal-cols-wrap")].map((x) =>
        x.getBoundingClientRect(),
      );
      return {
        shadow: g.getComputedStyle(tint).boxShadow as string,
        out: Math.max(b.left - a.left, a.right - b.right, b.top - a.top, a.bottom - b.bottom),
      };
    });
    expect(shadow).toMatch(/inset/);
    expect(out).toBeLessThanOrEqual(0);
    await page.close();
  },
  T,
);

it(
  "the ring of a donut is whole in every frame, and other is not marked for what is only pushed into it",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await open({ viewport: { width: 1000, height: 1400 } }, "donut,hbar");
    await page.locator(".ss-donut-canvas canvas").waitFor();
    await page.waitForTimeout(300);
    const got = await page.evaluate(
      async (days) => {
        // biome-ignore lint/suspicious/noExplicitAny: the page's globals
        const g = globalThis as any;
        const box = g.document.querySelector(".ss-donut-canvas-inner");
        /** The longest stretch of the ring's middle, in degrees, with nothing drawn on any canvas. */
        const gap = () => {
          const layers = [...box.querySelectorAll("canvas")].map((c) => ({
            at: c.getContext("2d"),
            shown: Number(g.getComputedStyle(c).opacity),
            w: c.width,
            h: c.height,
          }));
          let [longest, run] = [0, 0];
          for (let a = 0; a < 720; a++) {
            const drawn = layers.reduce((most, { at, shown, w, h }) => {
              const r = (Math.min(w, h) / 2) * 0.77;
              const angle = (a * Math.PI) / 360;
              const x = Math.round(w / 2 + r * Math.cos(angle));
              const y = Math.round(h / 2 + r * Math.sin(angle));
              return Math.max(most, (at.getImageData(x, y, 1, 1).data[3] / 255) * shown);
            }, 0);
            run = drawn > 0.9 ? 0 : run + 1;
            longest = Math.max(longest, run);
          }
          return longest / 2;
        };
        const still = gap();
        const gaps: number[] = [];
        let layers = 0;
        g.__arrive({ days });
        const until = g.performance.now() + 1_100;
        while (g.performance.now() < until) {
          await new Promise((r) => g.requestAnimationFrame(r));
          gaps.push(gap());
          layers = Math.max(layers, box.querySelectorAll("canvas").length);
        }
        return {
          still,
          most: Math.max(...gaps),
          layers,
          left: box.querySelectorAll("canvas").length,
        };
      },
      [...DAYS, ["2026-12-27", 45]] as Days,
    );
    // It did fade, and nothing of it is left.
    expect([got.layers, got.left]).toEqual([2, 1]);
    // Between two parts there is always a little room.
    expect(got.still).toBeGreaterThan(0);
    expect(got.most).toBeLessThanOrEqual(got.still + 2);
    // The new one is marked; what it pushed out of the first six is as it was.
    const marked = (sel: string) =>
      page
        .locator(`${sel}:has(.ss-arrival-tint)`)
        .evaluateAll((all) =>
          all.map((e) => (e as unknown as { textContent: string }).textContent.trim()),
        );
    expect([await marked(".ss-donut-val"), await marked(".ss-hbar-val")]).toEqual([["45"], ["45"]]);
    await page.close();
  },
  T,
);

it(
  "a bar across that comes up among the largest is not new, and how many there are is said anew",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await open({ viewport: { width: 1000, height: 1400 } }, "hbar");
    const values = () => page.locator(".ss-hbar-val").allInnerTexts();
    const foot = page.locator(".ss-note-foot");
    // A seventh, the smallest: it is counted and not drawn, so nothing is marked.
    await arrive(page, { days: [...DAYS, ["2026-12-27", 20]] });
    await expect.poll(() => foot.innerText()).toMatch(/6.*7/);
    expect(await values()).toEqual(["90", "80", "60", "55", "40", "30"]);
    expect(await page.locator(".ss-hbar-list .ss-arrival-tint").count()).toBe(0);
    // The largest goes and it comes up, while another one changes: that one alone is marked.
    const next = DAYS.filter(([, v]) => v !== 90).map(([d, v]) => [d, v === 30 ? 35 : v] as const);
    await arrive(page, { days: [...next, ["2026-12-27", 20]] });
    await expect.poll(values).toEqual(["80", "60", "55", "40", "35", "20"]);
    expect(await page.locator(".ss-hbar-val:has(.ss-arrival-tint)").allInnerTexts()).toEqual([
      "35",
    ]);
    expect(await foot.count()).toBe(0);
    await page.close();
  },
  T,
);

it(
  "a row of spans is marked when a stretch of it changed, and the others are not",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await open({}, "stats,spans");
    const spans = (to: string): readonly Row[] => [
      ["Kitchen", "Plan", "2026-11-01", "2026-11-20"],
      ["Kitchen", "Build", "2026-11-21", to],
      ["Garden", "Plan", "2026-12-01", "2026-12-15"],
    ];
    await arrive(page, { spans: spans("2026-12-20") });
    await page.waitForTimeout(500);
    expect(await marks(page)).toBe(0);
    await arrive(page, { spans: spans("2026-12-24") });
    const marked = page.locator(".ss-span-row:has(.ss-arrival-tint)");
    await expect.poll(() => marked.count()).toBe(1);
    expect(await marked.textContent()).toContain("Kitchen");
    await page.close();
  },
  T,
);
