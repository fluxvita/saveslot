// What a `saveslot mcp` process loads (02-architecture §11 «Code organization»): a host keeps one up for each of
// its connections, so it holds the code of forwarding and of starting the service, and nothing of
// the kernel, the service layer, a store or the other commands. Run as a host runs it, with every
// module it loads listed.

import { execFile, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const T = 180_000;
const BIN = fileURLToPath(new URL("./bin.ts", import.meta.url));
const NODE = ["--conditions=source", "--no-warnings"];
const root = realpathSync(mkdtempSync(join(tmpdir(), "saveslot-mcp-memory-")));
const home = join(root, "home");
const hook = join(root, "loaded.mjs");
const { SAVESLOT_TOKEN: _, ...env } = process.env;
let token = "";

const saveslot = async (...args: string[]) =>
  (await promisify(execFile)(process.execPath, [...NODE, BIN, ...args, "--home", home], { env }))
    .stdout;

beforeAll(async () => {
  writeFileSync(
    hook,
    `import { registerHooks } from "node:module";
import { writeFileSync } from "node:fs";
const urls = new Set();
registerHooks({ load(url, context, next) { urls.add(url); return next(url, context); } });
process.on("exit", () => writeFileSync(process.env.LOADED, JSON.stringify([...urls])));
`,
  );
  await saveslot("init");
  await saveslot("start");
  token =
    /slt_[A-Za-z0-9_-]{43}/.exec(await saveslot("connect", "shell", "--name", "host"))?.[0] ?? "";
  expect(token).not.toBe("");
}, T);
afterAll(async () => {
  await saveslot("stop");
  rmSync(root, { recursive: true, force: true });
}, T);

/** What the process loaded of files: `<package>/<path>` in the workspace, else the npm package. */
async function loadedBy(name: string): Promise<{ answer: unknown; err: string; loaded: string[] }> {
  const out = join(root, `${name}.json`);
  const child = spawn(
    process.execPath,
    [...NODE, "--import", pathToFileURL(hook).href, BIN, "mcp", "--home", home],
    { env: { ...env, SAVESLOT_TOKEN: token, LOADED: out }, stdio: ["pipe", "pipe", "pipe"] },
  );
  let text = "";
  let err = "";
  child.stdout.on("data", (c: Buffer) => {
    text += c.toString("utf8");
  });
  child.stderr.on("data", (c: Buffer) => {
    err += c.toString("utf8");
  });
  const exited = new Promise<number | null>((r) => child.once("exit", r));
  child.stdin.end('{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n');
  expect(await exited).toBe(0);
  const loaded = (JSON.parse(readFileSync(out, "utf8")) as string[])
    .filter((u) => u.startsWith("file:") && u !== pathToFileURL(hook).href)
    .map((u) => {
      const npm = u.split("/node_modules/").at(-1) as string;
      if (npm !== u)
        return npm
          .split("/")
          .slice(0, npm.startsWith("@") ? 2 : 1)
          .join("/");
      return u.split("/packages/").at(-1) as string;
    });
  return { answer: JSON.parse(text), err, loaded: [...new Set(loaded)].sort() };
}

/** The workspace's files a bridge may load, of the packages other than `daemon`. */
const LEAVES = [
  "saveslot/src/ask.ts",
  "saveslot/src/bin.ts",
  "saveslot/src/dispatch.ts",
  "server/src/internal/limits.ts",
  "service/src/internal/local-home.ts",
  "store-pglite/src/errors.ts",
  "store-pglite/src/internal/lock.ts",
  "store-pglite/src/lock.ts",
  "store-postgres/src/internal/locale.ts",
];

/** The npm packages taking a home's lock loads: the addon, and what finds its binary. */
const LOCK_ADDON = [
  "bare-addon-resolve",
  "bare-module-resolve",
  "bare-semver",
  "fs-native-extensions",
  "require-addon",
  "which-runtime",
];

describe("saveslot mcp", () => {
  it.each([
    ["forwarding to a service that runs", false],
    ["starting the service itself", true],
  ])(
    "%s: loads no kernel, service layer, store or other command",
    async (_name, starts) => {
      if (starts) await saveslot("stop");
      const r = await loadedBy(starts ? "starts" : "forwards");
      expect(r.answer).toMatchObject({ id: 1, result: { tools: expect.any(Array) } });
      expect(r.err.includes("autostart")).toBe(starts);
      const files = r.loaded.filter((f) => f.endsWith(".ts"));
      expect(files.filter((f) => !f.startsWith("daemon/"))).toEqual(LEAVES);
      expect(files).toContain("daemon/src/mcp-bridge.ts");
      for (const heavy of ["commands", "main", "service", "doctor", "server-commands"])
        expect(files).not.toContain(`daemon/src/${heavy}.ts`);
      // The configuration's parser, and the lock's addon with what finds its binary.
      const npm = r.loaded.filter((f) => !f.endsWith(".ts"));
      expect(npm).toEqual(starts ? [...LOCK_ADDON, "smol-toml"].sort() : ["smol-toml"]);
    },
    T,
  );
});
