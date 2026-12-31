// The sandboxed page and the relay page in a real browser, as the service serves them
// (12-artifacts/07-public-links «8. The sandboxed page, the relay page and the endpoints»): a link
// opened by anyone, by somebody added and by somebody who was not; and that the page, whose content
// someone else wrote, has nothing of the visitor's session. Two accounts of the service, the viewer
// as it is built, on HTTPS, as the session's cookie asks for. Fictional names.
// Runs where the browser is installed, as packages/ui's (guarantees.browser.test.ts).

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { createServer as createTlsServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  addLocalUser,
  CursorKeys,
  initControlPlane,
  initLocalAccounts,
  initOAuthTables,
  initWebTables,
  type UserId,
  writeUserSession,
} from "@fluxvita/saveslot-service";
import { useScryptForTests } from "@fluxvita/saveslot-service/testing";
import {
  type Browser,
  type BrowserContext,
  chromium,
  firefox,
  type Page,
  webkit,
} from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import { type RunningServer, runServer } from "./run-server.ts";
import { testRoot } from "./test-root.fixture.ts";

type Any = ReturnType<typeof JSON.parse>;

const T = 180_000;
const CELL = "main";
const PASSWORD = "correct horse battery";
const ENGINE = { chromium, firefox, webkit }[process.env["SAVESLOT_TEST_BROWSER"] ?? "chromium"];
if (ENGINE === undefined) throw new Error("SAVESLOT_TEST_BROWSER: chromium, firefox or webkit");
const RUN =
  process.env["SAVESLOT_TEST_BROWSER_REQUIRED"] === "1" || existsSync(ENGINE.executablePath());

const tmp = testRoot("saveslot-shared-page-", T);

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => resolve(port));
    });
  });

describe.skipIf(!RUN)("what someone else shares, in a browser", () => {
  let browser: Browser;
  let server: RunningServer;
  let front: Server;
  let store: Awaited<ReturnType<ReturnType<typeof testBackend>["open"]>>;
  let service = "";
  let viewer = "";
  let ownerToken = "";
  const users: Record<string, UserId> = {};

  let context: BrowserContext;
  let page: Page;
  let errors: string[] = [];
  /** The viewer as 0.7.0 laid its files out, and whether it is what the front serves. */
  let earlier = "";
  let isEarlier = false;
  /** The paths of the pages and the files asked for. */
  let got: string[] = [];
  /** The requests to the page's two endpoints: their cookie and origin. */
  let sent: { path: string; cookie: string | undefined; origin: string | undefined }[] = [];

  beforeAll(async () => {
    useScryptForTests({ N: 2 ** 10, r: 8, p: 1 });
    const [port, tlsPort] = [await freePort(), await freePort()];
    service = `http://localhost:${port}`;
    viewer = `https://127.0.0.1:${tlsPort}`;
    store = tmp.track(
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
    for (const name of ["robin", "blair"])
      users[name] = (
        await addLocalUser(accounts, {
          control,
          backend,
          name,
          password: PASSWORD,
          cell: CELL,
          cells: new Set([CELL]),
          now: new Date().toISOString(),
        })
      ).user;
    ownerToken = await store.write((tx) =>
      writeUserSession(tx, users["robin"] as UserId, { expiresAt: "2099-01-01T00:00:00.000Z" }),
    );
    const files = join(tmp.root, "viewer");
    earlier = join(tmp.root, "earlier");
    for (const [to, ...more] of [[files], [earlier, "--assetsDir", "assets"]] as const)
      execFileSync(
        "pnpm",
        ["exec", "vite", "build", "--outDir", to, "--emptyOutDir", "--logLevel", "error", ...more],
        {
          cwd: fileURLToPath(new URL("../../web", import.meta.url)),
          env: { ...process.env, NODE_ENV: "production" },
          stdio: "inherit",
        },
      );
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
          trustedProxies: ["127.0.0.1"],
          allowedOrigins: [],
          shutdown: { drainSeconds: 0, timeoutSeconds: 30 },
          tenants: { maxOpen: 50, idleSeconds: 300 },
          residueRewriteLimitMb: 64,
          trustVerifiedEmail: true,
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
    // HTTPS before the viewer's origin, as a deployment has it.
    const [key, cert] = [join(tmp.root, "key.pem"), join(tmp.root, "cert.pem")];
    execFileSync(
      "openssl",
      [
        ...["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2"],
        ...["-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1"],
        ...["-keyout", key, "-out", cert],
      ],
      { stdio: "ignore" },
    );
    front = createTlsServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
      const path = req.url ?? "/";
      if (req.method === "GET") got.push(path);
      if (isEarlier && req.method === "GET" && !path.startsWith("/web/")) {
        // As 0.7.0: kept for a year, and nothing said of other origins.
        const kept = path.startsWith("/assets/");
        const type = path.endsWith(".js") ? "text/javascript" : "text/css";
        res.writeHead(200, {
          "content-type": kept ? type : "text/html; charset=utf-8",
          "cache-control": kept ? "public, max-age=31536000, immutable" : "no-cache",
        });
        res.end(readFileSync(join(earlier, kept ? path : "index.html")));
        return;
      }
      if (path.startsWith("/s/") && req.method === "POST")
        sent.push({ path, cookie: req.headers.cookie, origin: req.headers.origin });
      const on = request(
        { host: "127.0.0.1", port, method: req.method, path, headers: req.headers },
        (r) => {
          res.writeHead(r.statusCode ?? 502, r.headers);
          r.pipe(res);
        },
      );
      on.on("error", () => res.destroy());
      req.pipe(on);
    });
    await new Promise<void>((r) => front.listen(tlsPort, "127.0.0.1", r));
    browser = await ENGINE.launch();
  }, T);
  afterAll(async () => {
    await browser?.close();
    front?.closeAllConnections();
    front?.close();
    await server?.close();
    useScryptForTests(undefined);
  }, T);
  beforeEach(async () => {
    context = await browser.newContext({ locale: "en-US", ignoreHTTPSErrors: true });
    page = await context.newPage();
    [errors, sent, got, isEarlier] = [[], [], [], false];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(String(e)));
  }, T);
  afterEach(() => context.close(), T);

  /** As the owner, with the command line's session. */
  const v1 = async (method: string, path: string, body?: unknown): Promise<Any> => {
    const r = await fetch(`${service}${path}`, {
      method,
      headers: { authorization: `Bearer ${ownerToken}`, "content-type": "application/json" },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const answer = await r.json();
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(answer)}`);
    return answer;
  };
  let n = 0;
  /** An Artifact of the owner's with a choice, its default the plums. */
  const made = async (): Promise<{ id: string; title: string }> => {
    const slot = `larder${++n}`;
    await v1("POST", "/v1/drafts", {
      document: {
        slot,
        base_version: null,
        timezone: "UTC",
        tables: [
          {
            name: "jars",
            kind: "base",
            description: "one row per jar",
            time: { type: "none" },
            fields: [
              { name: "fruit", type: "text", required: true, description: "of what" },
              { name: "label", type: "text", required: true, description: "what is written on it" },
            ],
          },
        ],
      },
    });
    for (const [fruit, label] of [
      ["plum", "plum jam of August"],
      ["quince", "quince jelly of October"],
    ])
      await v1("POST", "/v1/writes", {
        sv: 1,
        evidence: [{ kind: "user_message", text: label }],
        ops: [{ intent: "insert", table: `${slot}.jars`, set: { fruit, label } }],
      });
    const title = `Jars of the larder ${n}`;
    const { artifact } = await v1("POST", "/v1/artifacts", { slot, spec: specOf(slot, title) });
    return { id: artifact.id, title };
  };
  const specOf = (slot: string, title: string, columns = "label") => ({
    spec_version: 1,
    title,
    params: {
      fruit: {
        kind: "choice",
        label: "Fruit",
        value_type: "text",
        default: "plum",
        options: [
          { value: "plum", label: "Plum" },
          { value: "quince", label: "Quince" },
        ],
      },
    },
    queries: {
      rows: {
        sql: `SELECT ${columns} FROM ${slot}.jars WHERE fruit = $1`,
        args: [{ param: "fruit" }],
      },
    },
    blocks: [{ id: "all", type: "list", query: "rows", column: "label" }],
  });

  /** Signs in on the page the viewer has gone to: the service's password form, and back. */
  const signIn = async (p: Page, name: string) => {
    await p.locator('input[name="password"]').waitFor({ timeout: 30_000 });
    // A verified address comes with an external login: here it is written to the sessions made.
    await p.locator('input[name="name"]').fill(name);
    await p.locator('input[name="password"]').fill(PASSWORD);
    const redeemed = p.waitForResponse(
      (r) => r.url() === `${viewer}/web/session` && r.request().method() === "POST",
      { timeout: 30_000 },
    );
    await p.locator('button[type="submit"]').click();
    expect((await redeemed).status()).toBe(200);
  };
  /** The relay page, to somebody not signed in: it says no more than that. */
  const askedToSignIn = async (p: Page) => {
    await heading(p, "Sign in to view").waitFor({ timeout: 30_000 });
    expect(new URL(p.url()).pathname).toBe("/shared/open");
    await p.locator(".wv-center-actions .wv-btn-primary").click();
  };
  const verified = (name: string) =>
    store.write((tx) =>
      tx.query("UPDATE web_sessions SET email = $2 WHERE user_id = $1", [
        users[name] as UserId,
        `${name}@example.com`,
      ]),
    );
  /** The owner's web session, in a context of its own: what giving access asks for. */
  const asOwner = async () => {
    const own = await browser.newContext({ locale: "en-US", ignoreHTTPSErrors: true });
    const p = await own.newPage();
    await p.goto(`${viewer}/artifacts`);
    await signIn(p, "robin");
    await verified("robin");
    const web = async (method: string, path: string, body?: unknown): Promise<Any> => {
      const [status, answer] = await p.evaluate(
        async ([m, at, b]) => {
          const session = (await (await fetch("/web/session")).json()) as Any;
          const r = await fetch(at as string, {
            method: m as string,
            headers: {
              "content-type": "application/json",
              "x-csrf-token": session.csrf,
            },
            ...(b !== undefined ? { body: b } : {}),
          });
          return [r.status, await r.json()] as const;
        },
        [method, path, body === undefined ? undefined : JSON.stringify(body)] as const,
      );
      if (status !== 200) throw new Error(`${method} ${path}: ${status} ${JSON.stringify(answer)}`);
      return answer;
    };
    return { web, close: () => own.close() };
  };

  /** Answers the next `times` evaluations as the service does a credential that is over. */
  const refuseCredential = async (p: Page, times: number) => {
    const seen = { refused: 0, relayed: 0 };
    p.on("request", (r) => {
      if (r.url().endsWith("/web/shared/open")) seen.relayed++;
    });
    await p.route("**/s/shared/evaluate", (r) => {
      if (r.request().method() !== "POST" || seen.refused >= times) return r.continue();
      seen.refused++;
      return r.fulfill({
        status: 401,
        headers: { "access-control-allow-origin": "*" },
        json: { error: { code: "unauthenticated", message: "x", reason: "view_expired" } },
      });
    });
    return seen;
  };
  const heading = (p: Page, name: string) => p.getByRole("heading", { level: 1, name });
  const shows = (p: Page, words: string) =>
    p.getByText(words, { exact: false }).first().waitFor({ timeout: 30_000 });
  /** What the page can reach of the visitor's session, and what it is refused. */
  const reach = (p: Page) =>
    p.evaluate(async () => {
      const { window, document } = globalThis as Any;
      const tried = (f: () => unknown): string => {
        try {
          return String(f());
        } catch (e) {
          return (e as Error).name;
        }
      };
      return {
        origin: window.origin,
        cookie: tried(() => document.cookie),
        storage: tried(() => typeof window.localStorage.length),
        session: await fetch("/web/session", { credentials: "include" }).then(
          (r) => `answered ${r.status}`,
          () => "refused",
        ),
      };
    });
  const NOTHING = {
    origin: "null",
    cookie: "SecurityError",
    storage: "SecurityError",
    session: "refused",
  };

  it(
    "public: anyone sees it with the link, somebody signed in too, whose session the page cannot reach; once stopped, nobody",
    async () => {
      const owner = await asOwner();
      const { id, title } = await made();
      const at = `/web/artifacts/${id}`;
      const { link } = await owner.web("POST", `${at}/link`);
      const { acceptance } = await owner.web("GET", `${at}/shares`);
      await owner.web("POST", `${at}/public`, { acceptance });

      // Signed in to the viewer in this browser, as somebody else.
      await page.goto(`${viewer}/artifacts`);
      await signIn(page, "blair");
      expect(await reach(page)).toMatchObject({ origin: viewer, session: "answered 200" });
      errors = [];
      await page.goto(link);
      await heading(page, title).waitFor({ timeout: 30_000 });
      await shows(page, "plum jam of August");
      await shows(page, "does not speak for this site");
      // Public pages include a direct Copy link action in the header.
      const copyBtn = page.getByRole("button", { name: "Copy link" });
      await copyBtn.waitFor();
      await copyBtn.click();
      expect(errors).toEqual([]);
      expect(sent.length).toBeGreaterThan(0);
      expect(new Set(sent.map((x) => `${x.cookie} ${x.origin}`))).toEqual(
        new Set(["undefined null"]),
      );
      expect(await reach(page)).toEqual(NOTHING);
      // Whoever it is of is not said.
      const words = await page.locator("body").textContent();
      expect(words).not.toMatch(/robin|sh_|pl_|ar_/i);

      await v1("DELETE", `/v1/artifacts/${id}/public`);
      await new Promise((r) => setTimeout(r, 1_100));
      await page.reload();
      await shows(page, "Not shared with this account");
      expect(new URL(page.url()).pathname).toBe("/shared/open");
      expect(await page.getByText(title).count()).toBe(0);
      await owner.close();
    },
    T,
  );

  it(
    "without the sandbox the same page reaches the visitor's session: what is held above is the header's doing",
    async () => {
      const owner = await asOwner();
      const { id, title } = await made();
      const at = `/web/artifacts/${id}`;
      const { link } = await owner.web("POST", `${at}/link`);
      const { acceptance } = await owner.web("GET", `${at}/shares`);
      await owner.web("POST", `${at}/public`, { acceptance });
      await page.goto(`${viewer}/artifacts`);
      await signIn(page, "blair");
      await page.route(`${viewer}/s/`, async (r) => {
        const answer = await r.fetch();
        const headers = answer.headers();
        const policy = headers["content-security-policy"] ?? "";
        expect(policy).toContain("sandbox ");
        await r.fulfill({
          response: answer,
          headers: { ...headers, "content-security-policy": policy.replace(/^sandbox [^;]*;/, "") },
        });
      });
      await page.goto(link);
      await heading(page, title).waitFor({ timeout: 30_000 });
      expect(await reach(page)).toMatchObject({ origin: viewer, session: "answered 200" });
      await owner.close();
    },
    T,
  );

  it(
    "a browser that keeps the files of 0.7.0, which another origin may not read: the page shows after the upgrade",
    async () => {
      const owner = await asOwner();
      const { id, title } = await made();
      const at = `/web/artifacts/${id}`;
      const { link } = await owner.web("POST", `${at}/link`);
      const { acceptance } = await owner.web("GET", `${at}/shares`);
      await owner.web("POST", `${at}/public`, { acceptance });
      await owner.close();

      isEarlier = true;
      got = [];
      await page.goto(`${viewer}/shared/open`);
      await heading(page, "Sign in to view").waitFor({ timeout: 30_000 });
      const before = got.filter((p) => p.startsWith("/assets/"));
      expect(before.length).toBeGreaterThan(1);
      isEarlier = false;
      got = [];
      await page.goto(link);
      await heading(page, title).waitFor({ timeout: 30_000 });
      await shows(page, "plum jam of August");
      // No address of a file kept from then is asked for by the page.
      const files = got.filter((p) => /\.(js|css)$/.test(p));
      expect(files.length).toBeGreaterThan(1);
      expect(files.filter((p) => !p.startsWith("/static/1/"))).toEqual([]);
      expect(errors.filter((e) => /CORS|Access-Control|Content.Security/i.test(e))).toEqual([]);
    },
    T,
  );

  it(
    "somebody added: signs in from the link, sees it, keeps what they chose over a reload, and nothing once removed",
    async () => {
      const owner = await asOwner();
      const { id, title } = await made();
      const at = `/web/artifacts/${id}`;
      const { link } = await owner.web("POST", `${at}/link`);
      const { acceptance } = await owner.web("GET", `${at}/shares`);
      await owner.web("POST", `${at}/shares`, { email: "blair@example.com", acceptance });

      // Not signed in: led by itself to where they are asked to, and back to what was opened.
      await page.goto(link);
      await heading(page, "Sign in to view").waitFor({ timeout: 30_000 });
      // Trying the link again asks for it from the start.
      const again = page.waitForRequest((r) => r.url() === `${viewer}/s/evaluate`);
      await page.locator(".wv-center-actions .wv-btn:not(.wv-btn-primary)").click();
      await again;
      await askedToSignIn(page);
      await signIn(page, "blair");
      // A session without the address is told so, and nothing of the Artifact.
      await shows(page, "no verified email address");
      expect(await page.getByText(title).count()).toBe(0);
      await verified("blair");
      await page.reload();
      await heading(page, title).waitFor({ timeout: 30_000 });
      await shows(page, "plum jam of August");
      // Private recipient pages do not show a public Copy link button.
      expect(await page.getByRole("button", { name: "Copy link" }).count()).toBe(0);
      const shown = new URL(page.url());
      expect([shown.pathname, shown.hash]).toEqual(["/s/", expect.stringMatching(/^#s=sh_\w+$/)]);
      expect(await reach(page)).toEqual(NOTHING);

      const chosen = page.waitForResponse(
        (r) => r.url().endsWith("/s/shared/evaluate") && r.request().method() === "POST",
      );
      await page.locator("select").first().selectOption({ label: "Quince" });
      const answered = await chosen;
      expect(answered.request().postDataJSON()).toMatchObject({ params: { fruit: "quince" } });
      await shows(page, "quince jelly of October");
      expect(errors.filter((e) => /Content.Security.Policy/i.test(e))).toEqual([]);
      // Loaded again it has no credential: by the relay page and back, the choice kept.
      await page.reload();
      await heading(page, title).waitFor({ timeout: 30_000 });
      await shows(page, "quince jelly of October");

      // What could not be updated stays, and is said to be old; what is no longer there goes.
      let refused = { status: 503, code: "unavailable" };
      await page.route("**/s/shared/evaluate", (r) =>
        r.request().method() === "POST"
          ? r.fulfill({
              status: refused.status,
              headers: { "access-control-allow-origin": "*" },
              json: { error: { code: refused.code, message: "x", reason: "share" } },
            })
          : r.continue(),
      );
      await page
        .getByRole("button", { name: /refresh/i })
        .first()
        .click();
      await page.getByRole("alert").getByText("Could not be updated").waitFor();
      await shows(page, "quince jelly of October");
      refused = { status: 404, code: "not_found" };
      await page.getByRole("alert").getByRole("button", { name: "Try again" }).click();
      await page.getByRole("heading", { name: "This page cannot be seen now" }).waitFor();
      expect(await page.getByText(title).count()).toBe(0);
      expect(new URL(page.url()).pathname).toBe("/s/");
      await page.unroute("**/s/shared/evaluate");

      // A credential refused after it was good, its hour being over: for a new one, by itself.
      await page.reload();
      await heading(page, title).waitFor({ timeout: 30_000 });
      const turns = await refuseCredential(page, 1);
      await page
        .getByRole("button", { name: /refresh/i })
        .first()
        .click();
      await expect.poll(() => turns.relayed, { timeout: 30_000 }).toBe(1);
      await shows(page, "quince jelly of October");
      expect(turns.refused).toBe(1);
      await page.unroute("**/s/shared/evaluate");
      // One refused at its first use: said, and not sent back and forth for another.
      const never = await refuseCredential(page, Number.POSITIVE_INFINITY);
      await page.reload();
      await page.getByRole("heading", { name: "This page cannot be seen now" }).waitFor();
      await page.waitForTimeout(2_000);
      expect(never).toEqual({ refused: 1, relayed: 1 });
      expect(await page.getByText(title).count()).toBe(0);
      await page.unroute("**/s/shared/evaluate");

      const [share] = (await v1("GET", `/v1/artifacts/${id}/shares`)).shares;
      await v1("DELETE", `/v1/artifacts/${id}/shares/${share.id ?? share.share}`);
      await page.reload();
      await shows(page, "Not shared with this account");
      expect(await page.getByText(title).count()).toBe(0);
      await owner.close();
    },
    T,
  );

  it(
    "public and paused: said without the title, with a way to sign in for somebody added; the owner goes to their own page",
    async () => {
      const owner = await asOwner();
      const { id, title } = await made();
      const at = `/web/artifacts/${id}`;
      const { link } = await owner.web("POST", `${at}/link`);
      const { acceptance } = await owner.web("GET", `${at}/shares`);
      await owner.web("POST", `${at}/public`, { acceptance });
      const { artifact } = await v1("GET", `/v1/artifacts/${id}`);
      await v1("PATCH", `/v1/artifacts/${id}`, {
        base_rev: artifact.rev_token,
        spec: specOf(`larder${n}`, title, "label, fruit"),
      });
      await page.goto(link);
      await page.getByRole("heading", { name: "This page is not available now" }).waitFor();
      expect(await page.getByText(title).count()).toBe(0);
      await page.getByRole("button", { name: "Sign in to view" }).click();
      await askedToSignIn(page);
      await signIn(page, "robin");
      await page.waitForURL(`${viewer}/artifacts/${id}**`, { timeout: 30_000 });
      await owner.close();
    },
    T,
  );
});
