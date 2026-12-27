// The entry page when the viewer's own files do not come (13-web-viewer/01-origins «Response
// headers»), in a real browser: the viewer as it is built, served under its policy by a server that
// holds back, fails or delays its scripts or its stylesheet. The page says so in both languages and
// offers to load again, which keeps the address's one-time code; once the files come, the viewer
// takes the words' place, and an ordinary load does not leave them.
// Runs where Chromium is installed (`pnpm --filter @fluxvita/saveslot-ui exec playwright install
// chromium`); skipped elsewhere unless SAVESLOT_TEST_BROWSER_REQUIRED=1, as in CI, which fails.

import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, chromium, firefox, type Page, webkit } from "playwright";
import { build } from "vite";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

// The function below runs in the page; the tests' type check has no DOM library.
// biome-ignore lint/suspicious/noExplicitAny: the page's globals
declare const document: any;

const T = 120_000;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REQUIRED = process.env["SAVESLOT_TEST_BROWSER_REQUIRED"] === "1";
/** The browser (SAVESLOT_TEST_BROWSER): Chromium by default; the nightly soak runs the others. */
const ENGINE = { chromium, firefox, webkit }[process.env["SAVESLOT_TEST_BROWSER"] ?? "chromium"];
if (ENGINE === undefined) throw new Error("SAVESLOT_TEST_BROWSER: chromium, firefox or webkit");

/** The viewer's policy, from its source, as this package may not import the server's. */
const POLICY = [
  ...(
    /VIEWER_CONTENT_SECURITY_POLICY = \[([^\]]*)\]/.exec(
      readFileSync(join(ROOT, "../server/src/web-files.ts"), "utf8"),
    )?.[1] ?? ""
  ).matchAll(/"([^"]+)"/g),
]
  .map((m) => m[1])
  .join("; ");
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
/** What becomes of a file with one of these extensions; the others are served. */
let meet: { readonly kinds: readonly string[]; readonly how: "hold" | "fail" } | undefined;
/** The files held back, to be let go. */
let held: (() => void)[] = [];
/** Whether the stylesheet is held back too, whatever becomes of the scripts. */
let holdStyles = false;
let entryPages = 0;

beforeAll(async () => {
  expect(POLICY).toContain("script-src 'self'");
  try {
    browser = await ENGINE.launch();
  } catch (e) {
    if (REQUIRED) throw e;
    skip = true;
    return;
  }
  out = mkdtempSync(join(tmpdir(), "saveslot-web-not-loaded-"));
  await build({
    root: ROOT,
    configFile: join(ROOT, "vite.config.ts"),
    logLevel: "silent",
    build: { outDir: out, emptyOutDir: true },
  });
  server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    if (path.startsWith("/web/")) {
      res.writeHead(401, { "content-type": "application/json" }).end("{}");
      return;
    }
    const file = extname(path) !== "" && existsSync(join(out, path)) ? path : "/index.html";
    if (file === "/index.html") entryPages++;
    const serve = () => {
      res.writeHead(200, {
        "content-type": TYPES[extname(file)] ?? "application/octet-stream",
        "content-security-policy": POLICY,
        "cache-control": "no-store",
      });
      res.end(readFileSync(join(out, file)));
    };
    if (holdStyles && extname(file) === ".css") held.push(serve);
    else if (meet?.kinds.includes(extname(file)) !== true) serve();
    else if (meet.how === "hold") held.push(serve);
    else req.socket.destroy();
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

beforeEach(() => {
  meet = undefined;
  held = [];
  holdStyles = false;
  entryPages = 0;
});

const words = (page: Page) => page.locator(".wv-not-loaded");
const viewer = (page: Page) => page.getByRole("heading", { name: "Sign in required" });

async function open(): Promise<Page> {
  const context = await (browser as Browser).newContext({ locale: "en-US" });
  const page = await context.newPage();
  // Not until the page has loaded: a file held back keeps it from that.
  await page.goto(`${origin}/#code=one-time`, { waitUntil: "commit" });
  return page;
}

async function saysSo(page: Page): Promise<void> {
  // The words themselves, not first that the notice is visible: before the stylesheet comes it is, and
  // the stylesheet then hides it for some seconds, in which what is read of it is empty.
  await expect
    .poll(() => words(page).innerText(), { timeout: 20_000 })
    .toMatch(/load the page again[\s\S]*重新加载/);
}

for (const [what, kinds] of [
  ["the script", [".js"]],
  ["the script and the stylesheet", [".js", ".css"]],
] as const)
  it(
    `${what} failing: the page says so, and loading again keeps the one-time code and opens the viewer`,
    async (ctx) => {
      if (skip) return ctx.skip();
      meet = { kinds, how: "fail" };
      const page = await open();
      await saysSo(page);
      expect(await viewer(page).count()).toBe(0);
      // Again while the files still fail: the page is asked for again, the code still in its address.
      const before = entryPages;
      await words(page).getByRole("button").click();
      await expect.poll(() => entryPages).toBeGreaterThan(before);
      await saysSo(page);
      expect(new URL(page.url()).hash).toBe("#code=one-time");
      meet = undefined;
      await page.reload();
      await viewer(page).waitFor();
      expect(await words(page).count()).toBe(0);
      await page.context().close();
    },
    T,
  );

it(
  "the script failing and the stylesheet late: whenever the notice is visible, its words are there",
  async (ctx) => {
    if (skip) return ctx.skip();
    meet = { kinds: [".js"], how: "fail" };
    holdStyles = true;
    const context = await (browser as Browser).newContext({ locale: "en-US" });
    const page = await context.newPage();
    // Each state of the notice as the page itself sees it, visibility and words at one moment.
    await page.addInitScript(`(() => {
      const seen = (globalThis.seen = []);
      const look = () => {
        const e = document.querySelector(".wv-not-loaded");
        if (e !== null) {
          const s = getComputedStyle(e).visibility + (e.innerText.trim() === "" ? ", no words" : ", words");
          if (s !== seen.at(-1)) seen.push(s);
        }
        setTimeout(look, 2);
      };
      look();
    })()`);
    await page.goto(`${origin}/#code=one-time`, { waitUntil: "commit" });
    const seen = () => page.evaluate("globalThis.seen");
    await expect.poll(seen, { timeout: 20_000 }).toEqual(["visible, words"]);
    await expect.poll(() => held.length).toBeGreaterThan(0);
    for (const serve of held) serve();
    await expect
      .poll(seen, { timeout: 20_000 })
      .toEqual(["visible, words", "hidden, no words", "visible, words"]);
    await context.close();
  },
  T,
);

for (const [what, kind] of [
  ["script", ".js"],
  ["stylesheet", ".css"],
] as const)
  it(
    `a ${what} that is slow: the page is not blank meanwhile, and the viewer opens once it comes`,
    async (ctx) => {
      if (skip) return ctx.skip();
      meet = { kinds: [kind], how: "hold" };
      const page = await open();
      // WebKit runs the script without waiting for the stylesheet: then the viewer is there already,
      // asked for by its text, as the document is still loading.
      const shown = () => page.evaluate(() => document.body?.textContent ?? "");
      await expect
        .poll(shown, { timeout: 20_000 })
        .toMatch(/Sign in required|load the page again[\s\S]*重新加载/);
      meet = undefined;
      for (const serve of held) serve();
      await viewer(page).waitFor();
      expect(await words(page).count()).toBe(0);
      await page.context().close();
    },
    T,
  );

it(
  "an ordinary load leaves none of these words, and they are hidden at first while a script is on its way",
  async (ctx) => {
    if (skip) return ctx.skip();
    const page = await open();
    await viewer(page).waitFor();
    expect(await words(page).count()).toBe(0);
    await page.context().close();
    meet = { kinds: [".js"], how: "hold" };
    const slow = await open();
    await words(slow).waitFor({ state: "attached" });
    await slow.waitForFunction("document.styleSheets.length > 0");
    expect(await words(slow).isVisible()).toBe(false);
    await slow.context().close();
  },
  T,
);
