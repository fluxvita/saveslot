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
>;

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
      expect((await page.locator(HERO).textContent())?.length).toBeLessThan((long ?? "").length);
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
