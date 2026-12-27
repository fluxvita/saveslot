// The first sign-in to the web viewer with a local account, in a real browser on two origins, the
// service's and the viewer's (13-web-viewer/02-sessions §2.1; 05-surfaces «The login page of local
// accounts»): the password form's answer leads on to the viewer. Chromium and WebKit check every
// redirect after a form's answer against the form page's `form-action`, which names this service
// only, so there a redirect that ends on the viewer's origin leaves the person on the password
// page; a test that sends requests itself does not see it. Fictional names.
// Runs where the browser is installed, as packages/ui's (guarantees.browser.test.ts).

import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import {
  addLocalUser,
  CursorKeys,
  initControlPlane,
  initLocalAccounts,
  initOAuthTables,
  initWebTables,
} from "@fluxvita/saveslot-service";
import { useScryptForTests } from "@fluxvita/saveslot-service/testing";
import { type Browser, chromium, firefox, type Page, webkit } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import { type RunningServer, runServer } from "./run-server.ts";
import { testRoot } from "./test-root.fixture.ts";

const T = 120_000;
const CELL = "main";
const PASSWORD = "correct horse battery";
const ENGINE = { chromium, firefox, webkit }[process.env["SAVESLOT_TEST_BROWSER"] ?? "chromium"];
if (ENGINE === undefined) throw new Error("SAVESLOT_TEST_BROWSER: chromium, firefox or webkit");
const RUN =
  process.env["SAVESLOT_TEST_BROWSER_REQUIRED"] === "1" || existsSync(ENGINE.executablePath());

const tmp = testRoot("saveslot-viewer-sign-in-", T);

/** A port free now: the server's two origins are in its configuration before it listens. */
const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => resolve(port));
    });
  });

describe.skipIf(!RUN)("the first sign-in to the viewer, in a browser", () => {
  let browser: Browser;
  let server: RunningServer;
  let service = "";
  let viewer = "";

  beforeAll(async () => {
    useScryptForTests({ N: 2 ** 10, r: 8, p: 1 });
    const port = await freePort();
    service = `http://localhost:${port}`;
    viewer = `http://127.0.0.1:${port}`;
    const store = tmp.track(
      "the control database",
      await testBackend().open(
        { kind: "pglite", dir: join(tmp.root, "control") },
        { create: true },
      ),
    );
    const control = await initControlPlane(store);
    await initOAuthTables(store);
    const accounts = await initLocalAccounts(store);
    await initWebTables(store);
    const backend = {
      open: async (ref: { cell?: string; database?: string }, opts: unknown) =>
        tmp.track(
          `the tenant database ${ref.database}`,
          await testBackend().open(
            {
              kind: "pglite",
              dir: join(tmp.root, "tenants", ref.cell as string, ref.database as string),
            },
            opts as never,
          ),
        ),
    } as never;
    for (const name of ["robin", "blair"]) {
      await addLocalUser(accounts, {
        control,
        backend,
        name,
        password: PASSWORD,
        cell: CELL,
        cells: new Set([CELL]),
        now: new Date().toISOString(),
      });
    }
    // The viewer's files: a page that does nothing, so that the address it is opened at stays.
    const files = join(tmp.root, "viewer");
    mkdirSync(files);
    writeFileSync(join(files, "index.html"), "<!doctype html><title>the viewer</title>");
    const keys = join(tmp.root, "keys");
    mkdirSync(keys, { mode: 0o700 });
    const handleKeyFile = join(keys, "handle-key");
    await CursorKeys.createFile(handleKeyFile);
    server = tmp.track(
      "the server",
      await runServer({
        config: {
          control: { cell: { host: "unused", user: "unused" }, database: "unused" },
          cell: { host: "unused", user: "unused" },
          cellName: CELL,
          publicUrl: service,
          handleKeyFile,
          listen: { host: "127.0.0.1", port },
          trustedProxies: [],
          allowedOrigins: [],
          shutdown: { drainSeconds: 0, timeoutSeconds: 30 },
          tenants: { maxOpen: 50, idleSeconds: 300 },
          residueRewriteLimitMb: 64,
          web: { origin: viewer },
        },
        version: "0.0.0-test",
        openControl: async () => ({
          read: store.read.bind(store),
          write: store.write.bind(store),
          close: async () => {},
          onLost: () => {},
        }),
        backend,
        webFiles: files,
      }),
    );
    browser = await ENGINE.launch();
  }, T);
  afterAll(async () => {
    await browser?.close();
    await server?.close();
    useScryptForTests(undefined);
  }, T);

  /**
   * From the viewer's login entry through the password form to the viewer; the name of the person
   * the code it was given is for.
   */
  const signIn = async (page: Page, name: string): Promise<string> => {
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    await page.goto(`${service}/oauth/web?code_challenge=${challenge}`);
    await page.locator('input[name="name"]').fill(name);
    await page.locator('input[name="password"]').fill(PASSWORD);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL(`${viewer}/#code=*`, { timeout: 15_000 });
    expect(await page.title()).toBe("the viewer");
    const code = decodeURIComponent(new URL(page.url()).hash.slice("#code=".length));
    const redeemed = await fetch(`${viewer}/web/session`, {
      method: "POST",
      headers: { origin: viewer, "content-type": "application/json" },
      body: JSON.stringify({ code, code_verifier: verifier }),
    });
    expect(redeemed.status).toBe(200);
    return ((await redeemed.json()) as { session: { user: { name: string } } }).session.user.name;
  };

  it(
    "the password form leads to the viewer, with scripts or without",
    async () => {
      for (const javaScriptEnabled of [true, false]) {
        const context = await browser.newContext({ javaScriptEnabled });
        expect(await signIn(await context.newPage(), "robin")).toBe("robin");
        await context.close();
      }
    },
    T,
  );

  it(
    "another person signing in after a sign-out in the same browser comes to the viewer too",
    async () => {
      const context = await browser.newContext();
      const page = await context.newPage();
      expect(await signIn(page, "robin")).toBe("robin");
      const out = await context.request.post(`${service}/account/logout`, {
        headers: { origin: service },
      });
      expect(out.status()).toBe(200);
      expect(await signIn(page, "blair")).toBe("blair");
      await context.close();
    },
    T,
  );
});
