// `saveslot open` (06-cli §4, 13-web-viewer/03-local-access §2) against a stand-in service on a
// home's socket: the address asked for as the user session, the path encoded, opened in the
// browser with its arguments as given or only written with `--print`; refused with SAVESLOT_TOKEN.
// The browser's opener itself is ./browser.ts's, tested here by the arguments it would be given.

import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { opener, runOpener } from "./browser.ts";
import { run, viewerPath } from "./run.ts";
import { TEXTS } from "./texts.ts";

const SESSION = `sls_${"S".repeat(43)}`;
const CODE = "Ab-_".repeat(10) + "xyz";
const ADDRESS = `http://127.0.0.1:43123/artifacts/ar_1#code=${CODE}`;

const root = mkdtempSync(join(tmpdir(), "saveslot-cli-open-"));
const home = join(root, "home");
const seen: IncomingMessage[] = [];
const bodies: unknown[] = [];
let answer: (req: IncomingMessage, res: ServerResponse) => void;
/** Whether the stand-in browser opens. */
let browserOpens = true;
let server: Server;
beforeAll(async () => {
  mkdirSync(join(home, "run"), { recursive: true, mode: 0o700 });
  mkdirSync(join(home, "credentials"), { recursive: true, mode: 0o700 });
  chmodSync(home, 0o700);
  writeFileSync(join(home, "credentials", "session"), SESSION, { mode: 0o600 });
  server = createServer((req, res) => {
    seen.push(req);
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      bodies.push(text === "" ? undefined : JSON.parse(text));
      answer(req, res);
    });
  });
  await new Promise<void>((r) => server.listen(join(home, "run", "saveslot.sock"), r));
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  rmSync(root, { recursive: true, force: true });
});

const json = (res: ServerResponse, status: number, v: unknown) =>
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(v));

async function cli(argv: string[], env: Record<string, string | undefined> = {}) {
  let out = "";
  let err = "";
  const opened: string[] = [];
  seen.length = 0;
  bodies.length = 0;
  const code = await run(["--home", home, ...argv], env, {
    out: (s) => {
      out += s;
    },
    err: (s) => {
      err += s;
    },
    stdoutIsTTY: false,
    stderrIsTTY: false,
    openBrowser: async (url) => {
      opened.push(url);
      return browserOpens;
    },
  });
  return { code, out, err, opened };
}

describe("saveslot open", () => {
  it("asks for the address as the user session and opens it; the address with its code is not written", async () => {
    answer = (_, res) => json(res, 200, { url: ADDRESS, expires_at: "2026-12-15T10:01:00.000Z" });
    const r = await cli(["open", "/artifacts/ar_1"]);
    expect(r.code).toBe(0);
    expect(seen[0]?.method).toBe("POST");
    expect(seen[0]?.url).toBe("/v1/web/open");
    expect(seen[0]?.headers["authorization"]).toBe(`Bearer ${SESSION}`);
    expect(bodies[0]).toEqual({ path: "/artifacts/ar_1" });
    expect(r.opened).toEqual([ADDRESS]);
    expect(r.out).toBe("");
    expect(r.err).toContain(TEXTS.openOpened);
    expect(r.err).not.toContain(CODE);
  });

  it("no path: the body names none, and the service gives the viewer's start", async () => {
    answer = (_, res) => json(res, 200, { url: "http://127.0.0.1:43123/#code=x" });
    const r = await cli(["open"]);
    expect([r.code, bodies[0]]).toEqual([0, {}]);
  });

  it("--print: the address on stdout alone, the browser not opened", async () => {
    answer = (_, res) => json(res, 200, { url: ADDRESS, expires_at: "2026-12-15T10:01:00.000Z" });
    const r = await cli(["open", "/artifacts/ar_1", "--print"]);
    expect([r.code, r.out, r.opened]).toEqual([0, `${ADDRESS}\n`, []]);
    const j = await cli(["open", "--print", "--json"]);
    expect(JSON.parse(j.out)).toEqual({ url: ADDRESS, expires_at: "2026-12-15T10:01:00.000Z" });
    expect(j.opened).toEqual([]);
  });

  it("--json without --print: opened, and no address", async () => {
    answer = (_, res) => json(res, 200, { url: ADDRESS, expires_at: "2026-12-15T10:01:00.000Z" });
    const r = await cli(["open", "--json"]);
    expect(JSON.parse(r.out)).toEqual({ opened: true, expires_at: "2026-12-15T10:01:00.000Z" });
    expect(r.out).not.toContain(CODE);
  });

  it("the browser could not be opened: said, with --print to use instead; exit 1; still no address", async () => {
    answer = (_, res) => json(res, 200, { url: ADDRESS });
    browserOpens = false;
    try {
      const r = await cli(["open"]);
      expect([r.code, r.opened]).toEqual([1, [ADDRESS]]);
      expect(r.err).toContain(TEXTS.openNotOpened);
      expect(r.err).not.toContain(TEXTS.openOpened);
      expect(r.err).not.toContain(CODE);
      const j = await cli(["open", "--json"]);
      expect([j.code, JSON.parse(j.out)]).toEqual([1, { opened: false }]);
    } finally {
      browserOpens = true;
    }
  });

  it("SAVESLOT_TOKEN set: refused, exit 6, before anything is asked", async () => {
    answer = (_, res) => json(res, 200, { url: ADDRESS });
    const r = await cli(["open"], { SAVESLOT_TOKEN: `slt_${"A".repeat(43)}` });
    expect([r.code, seen.length, r.opened]).toEqual([6, 0, []]);
    expect(r.err).toContain(TEXTS.openNeedsSession);
  });

  it("the viewer turned off (not_found): exit 4, nothing opened", async () => {
    answer = (_, res) =>
      json(res, 404, {
        error: { code: "not_found", message: "the web viewer is not turned on", reason: "route" },
      });
    const r = await cli(["open"]);
    expect([r.code, r.opened]).toEqual([4, []]);
  });

  it.each([
    ["not an address", "here"],
    ["another scheme", "javascript:alert(1)"],
    ["a file", "file:///etc/passwd"],
    ["a space in it", "http://127.0.0.1:1/a b"],
    ["a control character", "http://127.0.0.1:1/\u0007"],
    ["not a string", 7],
    ["a scheme in capitals", "HTTP://127.0.0.1:1/a"],
    ["a dot segment", "http://127.0.0.1:1/a/../b"],
    ["a host the parser rewrites", "http://127.0.0.1.:1/a"],
  ])("an address that is not http or https (%s): nothing opened, exit 1", async (_, url) => {
    answer = (_, res) => json(res, 200, { url });
    const r = await cli(["open"]);
    expect([r.code, r.opened]).toEqual([1, []]);
    expect(r.err).toContain(TEXTS.openBadAddress);
  });

  it.each([
    ["no leading slash", ["artifacts"]],
    ["another host", ["//evil.example/x"]],
    ["two paths", ["/a", "/b"]],
    ["a lone surrogate", ["/a\uD800b"]],
  ])("usage (%s): exit 2, nothing asked", async (_, args) => {
    answer = (_, res) => json(res, 200, { url: ADDRESS });
    const r = await cli(["open", ...args]);
    expect([r.code, seen.length]).toEqual([2, 0]);
  });
});

describe("viewerPath", () => {
  it.each([
    ["/artifacts/ar_1", "/artifacts/ar_1"],
    ["/a b", "/a%20b"],
    ["/a#code=x", "/a%23code=x"],
    ["/\\evil.example", "/%5Cevil.example"],
    ["/a\nb", "/a%0Ab"],
    ["/健康", "/%E5%81%A5%E5%BA%B7"],
    ["/a%20b", "/a%20b"],
    ["/100%", "/100%25"],
    ["/a?x=1&y=2", "/a?x=1&y=2"],
    ["/a\"<b>'", "/a%22%3Cb%3E'"],
  ])("%j → %j", (given, path) => {
    expect(viewerPath(given)).toBe(path);
    // Whatever it is, the address stays on the viewer's origin.
    expect(new URL(`http://127.0.0.1:1${viewerPath(given)}`).origin).toBe("http://127.0.0.1:1");
  });
});

describe("the browser's opener", () => {
  it.each([
    ["darwin", ["open", [ADDRESS]]],
    ["linux", ["xdg-open", [ADDRESS]]],
    ["win32", ["rundll32", ["url.dll,FileProtocolHandler", ADDRESS]]],
  ] as const)("%s: the address one argument, as given; no shell in between", (platform, want) => {
    expect(opener(ADDRESS, platform)).toEqual(want);
  });
});

describe("runOpener", () => {
  const node = process.execPath;
  it.each([
    ["exits 0", [node, ["-e", ""]], 5000, true],
    ["exits non-zero", [node, ["-e", "process.exit(3)"]], 5000, false],
    ["cannot be started", ["saveslot-no-such-opener", []], 5000, false],
    ["still running past the wait", [node, ["-e", "setTimeout(() => {}, 3000)"]], 200, true],
  ] as const)("an opener that %s: %s", async (_, [cmd, args], wait, want) => {
    expect(await runOpener(cmd, args, wait)).toBe(want);
  });

  it("its argument is given as it is, no shell reading it", async () => {
    const odd = "http://127.0.0.1:1/a&b;c|d$(e)`f`'g\"h#code=i";
    const said = await runOpener(node, [
      "-e",
      `process.exit(process.argv[1] === ${JSON.stringify(odd)} ? 0 : 1)`,
      odd,
    ]);
    expect(said).toBe(true);
  });
});
