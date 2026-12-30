// Watches what a test file reads, lists, starts and loads of the repository's code, and fails the file
// when some of it is neither imported nor in READS (scripts/test-reads.ts). Vitest runs this before
// each test file (vitest.config.ts, `setupFiles`), in CI or with TEST_READS=1. TEST_READS=print says
// what is missing and fails nothing.
//
// Not seen: what a program that a test starts reads by itself, beyond what it imports; a path a shell
// script has relative to its directory; and whether a file is there (`existsSync`, `stat`).

import childProcess from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join, relative, sep } from "node:path";
import { promisify } from "node:util";
import worker from "node:worker_threads";
import { afterAll, expect } from "vitest";
import { covers, coversRun, dependenciesOf, type Graph, isCode, pathIn } from "./test-reads.ts";

const ROOT = join(import.meta.dirname, "..");

/** Programs that work on the directory they are started in. */
const IN_PLACE = /(?:^|\/)(?:git|pnpm|npm|npx)$/;

type Call = (...args: unknown[]) => unknown;

/**
 * Watches the calls of this process; `seen` gets each path from the root, a directory's with a `/`, and
 * `run` those of the programs started.
 */
function watch(seen: Set<string>, run: Set<string>): void {
  const statSync = fs.statSync;
  const list = fs.readdirSync as (dir: string) => string[];
  const isDirectory = (path: string) =>
    statSync(join(ROOT, path), { throwIfNoEntry: false })?.isDirectory() === true;
  const see = (at: unknown, cwd?: string, one = false, started = false) => {
    let path: string | undefined;
    try {
      path = pathIn(ROOT, at, cwd);
      if (path === undefined) return;
      // What a build made of a source file stands for that file.
      path = path.replace(
        /^(packages\/[^/]+)\/dist\/(.*?)(?:\.d\.ts|\.js)?$/,
        (_, p, f) => `${p}/src/${f}.ts`,
      );
      if (isCode(path)) {
        seen.add(path);
        if (started) run.add(path);
      } else if (path === "./" || isDirectory(path)) {
        const dir = path.endsWith("/") ? path : `${path}/`;
        // Of a directory listed without those in it, only the code right there counts.
        if (!one) seen.add(dir);
        else if (dir !== "./" && list(join(ROOT, dir)).some((f) => isCode(`${dir}${f}`)))
          seen.add(dir);
      }
    } catch {
      // No path at all: the call itself says so.
    }
  };
  const over = (on: object, name: string, before: (args: unknown[]) => void) => {
    const real = (on as Record<string, Call>)[name];
    if (real === undefined) return;
    const custom = (real as unknown as Record<symbol, Call | undefined>)[promisify.custom];
    if (custom !== undefined) {
      // What `promisify` gives of it calls the original by itself, and cannot be replaced on it: a
      // function with one of its own.
      const own = function (this: unknown, ...args: unknown[]) {
        before(args);
        return Reflect.apply(real, this, args);
      };
      Object.defineProperty(own, promisify.custom, {
        value: (...args: unknown[]) => {
          before(args);
          return custom(...args);
        },
      });
      (on as Record<string, unknown>)[name] = own;
      return;
    }
    (on as Record<string, unknown>)[name] = new Proxy(real, {
      apply(f, self, args) {
        before(args);
        return Reflect.apply(f, self, args);
      },
      construct(f, args, as) {
        before(args);
        return Reflect.construct(f, args, as) as object;
      },
    });
  };
  const listed = ([at, options]: unknown[]) =>
    see(at, undefined, (options as { recursive?: boolean } | undefined)?.recursive !== true);
  for (const r of ["readdir", "opendir"]) {
    over(fs, r, listed);
    over(fs, `${r}Sync`, listed);
    over(fs.promises, r, listed);
  }
  const reads = ["readFile", "open", "cp", "copyFile", "symlink"];
  for (const r of reads) {
    over(fs, r, ([at]) => see(at));
    over(fs, `${r}Sync`, ([at]) => see(at));
    over(fs.promises, r, ([at]) => see(at));
  }
  over(fs, "createReadStream", ([at]) => see(at));
  for (const start of ["spawn", "execFile", "fork", "exec"])
    for (const name of [start, `${start}Sync`])
      over(childProcess, name, ([program, ...rest]) => {
        const list = rest.find(Array.isArray) as unknown[] | undefined;
        const options = rest.find(
          (x) => typeof x === "object" && x !== null && !Array.isArray(x),
        ) as { cwd?: unknown } | undefined;
        const at = options?.cwd === undefined ? process.cwd() : options.cwd;
        const cwd = at instanceof URL ? at.pathname : String(at);
        const words = [program, ...(list ?? [])].map(String);
        for (const w of words) {
          if (/^\S*[/.]\S+$/.test(w)) see(w, cwd, false, true);
          // A path inside of a longer text: a script for a shell, `--import=<file>`.
          for (const [path] of w.matchAll(
            new RegExp(`${ROOT.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}/[^\\s"'\`;,)]+`, "g"),
          ))
            see(path, undefined, false, true);
        }
        if (IN_PLACE.test(words[0] ?? "")) see(cwd);
      });
  over(worker, "Worker", ([at]) => see(at, undefined, false, true));
  syncBuiltinESMExports();
}

const graphFile = process.env["TEST_READS_GRAPH"];
if (graphFile !== undefined) {
  const graph = JSON.parse(fs.readFileSync(graphFile, "utf8")) as Graph;
  const seen = new Set<string>();
  const run = new Set<string>();
  watch(seen, run);
  afterAll(() => {
    const test = relative(ROOT, expect.getState().testPath ?? "")
      .split(sep)
      .join("/");
    const of = dependenciesOf(test, graph);
    // The modules Vitest loaded for this file: an import the graph does not have shows here.
    const state = (
      globalThis as {
        __vitest_worker__?: { evaluatedModules?: { fileToModulesMap?: Map<string, unknown> } };
      }
    ).__vitest_worker__;
    const loaded = state?.evaluatedModules?.fileToModulesMap;
    if (loaded === undefined) throw new Error("Vitest no longer says which modules it loaded");
    for (const f of loaded.keys()) {
      const path = pathIn(ROOT, f);
      if (path === undefined || !isCode(path)) continue;
      seen.add(path);
      run.add(path);
    }
    const code = Object.keys(graph.imports);
    // A program made by a test, which the graph does not have, has no imports to be told.
    const alone = (p: string) => run.has(p) && p in graph.imports && !coversRun(of, p);
    const missing = [...seen]
      .filter((p) => !covers(of, p) || alone(p))
      .filter((p) => !p.endsWith("/") || p === "./" || code.some((c) => c.startsWith(p)))
      .sort()
      // What is under a directory that is missing too is said once, by the directory.
      .filter(
        (p, _, all) =>
          alone(p) ||
          !all.some((d) => d !== p && d.endsWith("/") && (d === "./" || p.startsWith(d))),
      );
    if (missing.length === 0) return;
    const said = `${test} depends on code it does not import. In READS (scripts/test-reads.ts):\n  ${JSON.stringify(test)}: ${JSON.stringify(missing)},`;
    if (process.env["TEST_READS"] === "print")
      // Vitest keeps what `console` is given here to itself.
      process.stderr.write(`TEST_READS ${JSON.stringify([test, missing])}`.concat("\n"));
    else throw new Error(said);
  });
}
