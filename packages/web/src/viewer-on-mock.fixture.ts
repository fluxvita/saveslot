// The viewer as it is built, on the mock of /web/…, in a real browser: for the tests that use a page.
// Runs where Chromium is installed (`pnpm --filter @fluxvita/saveslot-ui exec playwright install
// chromium`); skipped elsewhere unless SAVESLOT_TEST_BROWSER_REQUIRED=1, as in CI, which fails.

import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, chromium, firefox, type Page, webkit } from "playwright";
import { build } from "vite";
import { afterAll, beforeAll } from "vitest";
import { createMockStore, handleMock, type MockScenario, type MockStore } from "./mock/handler.ts";

export const T = 120_000;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REQUIRED = process.env["SAVESLOT_TEST_BROWSER_REQUIRED"] === "1";
/** The browser (SAVESLOT_TEST_BROWSER): Chromium by default; the nightly soak runs the others. */
const engine = { chromium, firefox, webkit }[process.env["SAVESLOT_TEST_BROWSER"] ?? "chromium"];
if (engine === undefined) throw new Error("SAVESLOT_TEST_BROWSER: chromium, firefox or webkit");
export const ENGINE = engine;

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
};
/** Serves the viewer for the tests of the file that calls it. */
export function viewerOnMock(): {
  /**
   * Opens a page, on a device in `timezoneId` (the machine's by default), in a context of its own: closing
   * that (`page.context().close()`) ends the page's handlers too.
   */
  readonly open: (path: string, timezoneId?: string) => Promise<Page>;
  /** No browser is installed here, and none is required. */
  readonly skipped: () => boolean;
  /** What the mock keeps, for a test to change as somebody else would. */
  readonly store: () => MockStore;
} {
  let out = "";
  let server: Server | undefined;
  let origin = "";
  let browser: Browser | undefined;
  let skip = false;
  const store = createMockStore();

  beforeAll(async () => {
    try {
      browser = await ENGINE.launch();
    } catch (e) {
      if (REQUIRED) throw e;
      skip = true;
      return;
    }
    out = mkdtempSync(join(tmpdir(), "saveslot-web-on-mock-"));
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
    const scenario: MockScenario = { mode: "server", state: "ok", store };
    server = createServer(async (req, res) => {
      const url = req.url ?? "/";
      const path = new URL(url, "http://x").pathname;
      // The login entry too: it signs in at once, as where the platform still knows the person.
      if (path.startsWith("/web/") || path === "/oauth/web") {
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

  async function open(path: string, timezoneId?: string): Promise<Page> {
    const context = await (browser as Browser).newContext({
      locale: "en-US",
      ...(timezoneId !== undefined ? { timezoneId } : {}),
    });
    // A page reads again by itself, also when its test is over. A handler (`page.route`) answering such a
    // read as the context closes throws outside every test, which fails the run with all of them passed.
    const close = context.close.bind(context);
    context.close = async (options) => {
      await Promise.all(context.pages().map((p) => p.unrouteAll({ behavior: "ignoreErrors" })));
      await close(options);
    };
    const page = await context.newPage();
    await page.goto(`${origin}${path}`);
    return page;
  }

  return { open, skipped: () => skip, store: () => store };
}
