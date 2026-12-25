// The keyboard in the viewer's drawers and dialogs (./components/Overlay.tsx), in a real browser: the
// viewer as it is built, on the mock of /web/…. Opening one moves the focus into it; Tab and Shift+Tab reach nothing
// of the page behind; closing it, with Escape or its button, gives the focus back to what opened it.
// One over another works the same way, and closes alone. Escape does not close the layout editor,
// which holds an edit.
// Runs where Chromium is installed (`pnpm --filter @fluxvita/saveslot-ui exec playwright install
// chromium`); skipped elsewhere unless SAVESLOT_TEST_BROWSER_REQUIRED=1, as in CI, which fails.

import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, chromium, firefox, type Locator, type Page, webkit } from "playwright";
import { build } from "vite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createMockStore, handleMock, type MockScenario } from "./mock/handler.ts";

const T = 120_000;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REQUIRED = process.env["SAVESLOT_TEST_BROWSER_REQUIRED"] === "1";
/** The browser (SAVESLOT_TEST_BROWSER): Chromium by default; the nightly soak runs the others. */
const ENGINE = { chromium, firefox, webkit }[process.env["SAVESLOT_TEST_BROWSER"] ?? "chromium"];
if (ENGINE === undefined) throw new Error("SAVESLOT_TEST_BROWSER: chromium, firefox or webkit");

// The functions below run in the page; the tests' type check has no DOM library.
// biome-ignore lint/suspicious/noExplicitAny: the page's globals
declare const document: any;

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
};
const ARTIFACT = `/artifacts/ar_${"A".repeat(16)}`;
const ROW = `/slots/sl_${"4".repeat(16)}/tables/t104/rows/r_0000000000000201`;

let out = "";
let server: Server | undefined;
let origin = "";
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
  out = mkdtempSync(join(tmpdir(), "saveslot-web-overlay-"));
  // As it is shipped: Vitest sets NODE_ENV to test, which Vite would keep, and React's development
  // build opens each overlay twice.
  const env = process.env["NODE_ENV"];
  process.env["NODE_ENV"] = "production";
  await build({
    root: ROOT,
    configFile: join(ROOT, "vite.config.ts"),
    logLevel: "silent",
    mode: "production",
    build: { outDir: out, emptyOutDir: true },
  });
  if (env === undefined) delete process.env["NODE_ENV"];
  else process.env["NODE_ENV"] = env;
  // Server mode, signed in: a page can be opened by its address.
  const scenario: MockScenario = { mode: "server", state: "ok", store: createMockStore() };
  server = createServer(async (req, res) => {
    const url = req.url ?? "/";
    const path = new URL(url, "http://x").pathname;
    if (path.startsWith("/web/")) {
      const chunks: Buffer[] = [];
      try {
        for await (const c of req) chunks.push(c as Buffer);
      } catch {
        return; // The page went away while it was sending.
      }
      const gone = new AbortController();
      res.on("close", () => gone.abort());
      const a = await handleMock(scenario, {
        method: req.method ?? "GET",
        url,
        headers: req.headers as Record<string, string>,
        body: Buffer.concat(chunks).toString("utf8"),
        signal: gone.signal,
      });
      if (res.destroyed) return;
      res.writeHead(a.status, { "content-type": "application/json", ...a.headers });
      res.end(a.body === undefined ? "" : JSON.stringify(a.body));
      return;
    }
    const file = extname(path) === "" ? "/index.html" : path;
    if (!existsSync(join(out, file))) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    res.end(readFileSync(join(out, file)));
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

async function open(path: string): Promise<Page> {
  const context = await (browser as Browser).newContext({ locale: "en-US" });
  const page = await context.newPage();
  await page.goto(`${origin}${path}`);
  return page;
}

/** The label of the dialog the focus is in, "page" when it is behind them all, "" when on nothing. */
const focusIn = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const e = document.activeElement;
    if (e === null || e === document.body || e === document.documentElement) return "";
    return e.closest("dialog")?.getAttribute("aria-label") ?? "page";
  });

/** Tab and Shift+Tab, more often than there are stops in it: on none of them in another place. */
async function staysIn(page: Page, label: string): Promise<void> {
  expect(await focusIn(page)).toBe(label);
  const stops = await page
    .getByRole("dialog", { name: label })
    .locator("button:enabled, a[href], input:enabled, select:enabled, textarea:enabled")
    .count();
  // In WebKit on a Mac, Tab passes over buttons and links unless Option is held.
  const keys = ["Tab", "Shift+Tab", ...(ENGINE === webkit ? ["Alt+Tab", "Alt+Shift+Tab"] : [])];
  for (const key of keys) {
    const met = new Set<string>();
    for (let i = 0; i < Math.min(stops, 40) + 3; i++) {
      await page.keyboard.press(key);
      met.add(await focusIn(page));
    }
    // Past its last stop the focus may be the browser's own, on nothing of the page.
    met.delete("");
    expect([...met], key).toEqual([label]);
  }
}

const focused = (l: Locator) => l.evaluate((e) => e === document.activeElement);

/** Opens it with the keyboard, tabs around, and closes it both ways. */
async function holds(
  page: Page,
  label: string,
  opener: Locator,
  openIt: () => Promise<void>,
  closesOnEscape = true,
): Promise<void> {
  const dialog = page.getByRole("dialog", { name: label });
  await openIt();
  await dialog.waitFor();
  await staysIn(page, label);
  await page.keyboard.press("Escape");
  if (closesOnEscape) {
    await dialog.waitFor({ state: "detached" });
    expect(await focused(opener), "after Escape").toBe(true);
    await openIt();
    await dialog.waitFor();
  } else {
    // Twice: a browser lets a page stop only the first.
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    expect(await dialog.isVisible()).toBe(true);
  }
  await dialog.getByRole("button", { name: "Close", exact: true }).first().press("Enter");
  await dialog.waitFor({ state: "detached" });
  expect(await focused(opener), "after its button").toBe(true);
}

it(
  "the Artifact page's drawers and its deletion dialog",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await open(ARTIFACT);
    const edit = page.getByRole("button", { name: "Edit layout" }).first();
    await edit.waitFor();
    await holds(page, "Adjust layout", edit, () => edit.press("Enter"), false);
    // From an item of the menu, which closes: the focus goes back to the menu's button.
    const more = page.getByRole("button", { name: "More actions" });
    for (const [item, label] of [
      ["Revisions", "Revisions"],
      ["Health", "Artifact health"],
      ["Delete", "Delete Artifact"],
    ] as const)
      await holds(page, label, more, async () => {
        await more.press("Enter");
        await page.locator(".wv-menu-item").filter({ hasText: item }).press("Enter");
      });
    await page.context().close();
  },
  T,
);

it(
  "Escape with the focus on nothing leaves the layout editor open, with its edit",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await open(ARTIFACT);
    await page.getByRole("button", { name: "Edit layout" }).first().press("Enter");
    const dialog = page.getByRole("dialog", { name: "Adjust layout" });
    const cards = dialog.locator(".wv-layout-block-id");
    const before = await cards.allTextContents();
    // The second card goes first: the button that had the focus is disabled, and it is on nothing.
    await dialog.getByRole("button", { name: "Up", exact: true }).nth(1).press("Enter");
    await expect.poll(() => focusIn(page)).toBe("");
    const moved = await cards.allTextContents();
    expect(moved).not.toEqual(before);
    // The key does not go through the dialog, and a browser lets a page stop its closing only once.
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(100);
    }
    expect(await dialog.isVisible()).toBe(true);
    expect(await focusIn(page)).toBe("Adjust layout");
    expect(await cards.allTextContents()).toEqual(moved);
    await page.context().close();
  },
  T,
);

it(
  "a source's drawer, and the deletion dialog over it, which closes alone",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await open(ROW);
    await page.getByRole("tab", { name: "History" }).click();
    const chip = page.locator(".wv-source-chip").first();
    await chip.waitFor();
    const drawer = page.getByRole("dialog").first();
    await chip.press("Enter");
    await drawer.waitFor();
    const label = (await drawer.getAttribute("aria-label")) ?? "";
    const remove = drawer.locator(".wv-btn-danger");
    await remove.waitFor();
    await holds(page, "Privacy deletion by source", remove, () => remove.press("Enter"));
    expect(await focusIn(page)).toBe(label);
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    expect(await focused(chip)).toBe(true);
    await holds(page, label, chip, () => chip.press("Enter"));
    await page.context().close();
  },
  T,
);
