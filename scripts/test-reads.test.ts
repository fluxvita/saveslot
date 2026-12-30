// What a test file depends on (./test-reads.ts), and that a test file which depends on more fails
// (./test-reads-setup.ts).

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  AROUND,
  codeFiles,
  covers,
  coversRun,
  dependenciesOf,
  type Graph,
  importGraph,
  isCode,
  pathIn,
  READS,
} from "./test-reads.ts";
import { GRAPH } from "./test-reads-global.ts";

const ROOT = join(import.meta.dirname, "..");

const FILES: Record<string, string> = {
  "packages/a/package.json": JSON.stringify({
    name: "@x/a",
    exports: { ".": { source: "./src/index.ts" }, "./sub": { source: "./src/sub.ts" } },
  }),
  "packages/b/package.json": JSON.stringify({ name: "@x/b" }),
  "packages/a/src/index.ts": 'export * from "./deep.ts";',
  "packages/a/src/deep.ts": "export const deep = 1;",
  "packages/a/src/sub.ts": "export const sub = 1;",
  "packages/a/src/types.ts": "export type T = 1;",
  "packages/a/src/worker.ts": 'import "./deep.ts";',
  "packages/b/src/b.test.ts": `import { deep } from "@x/a";
    import type { T } from "../../a/src/types.ts";
    const later = () => import("@x/a/sub");
    // import "./comment.ts";
    const text = 'import "./text.ts"';`,
  "packages/b/src/w.test.ts": 'new Worker(new URL("../../a/src/worker.ts", import.meta.url));',
  "packages/b/src/bad.test.ts": 'import "./gone.ts";',
};
const graphOf = (...names: string[]) =>
  importGraph(
    Object.keys(FILES).filter((f) => isCode(f) && (names.length === 0 || names.includes(f))),
    (f) => FILES[f] as string,
  );

describe("importGraph", () => {
  const graph = graphOf();

  it("follows a package's source entry, a type and an import made later, not a comment or a text", () => {
    expect(graph.imports["packages/b/src/b.test.ts"]).toEqual([
      "packages/a/src/index.ts",
      "packages/a/src/sub.ts",
      "packages/a/src/types.ts",
    ]);
  });

  it("follows a program named by its address", () => {
    expect(graph.imports["packages/b/src/w.test.ts"]).toEqual(["packages/a/src/worker.ts"]);
  });

  it("says what it cannot follow", () => {
    expect(graph.unresolved).toEqual(["packages/b/src/bad.test.ts: ./gone.ts"]);
  });
});

describe("dependenciesOf", () => {
  const graph = graphOf();
  const test = "packages/b/src/b.test.ts";

  it("has what the imports import, and what Vitest runs around every file", () => {
    const of = dependenciesOf(test, graph, {});
    expect(covers(of, "packages/a/src/deep.ts")).toBe(true);
    expect(covers(of, "packages/a/src/worker.ts")).toBe(false);
    for (const f of AROUND) expect(covers(of, f)).toBe(true);
  });

  it("has what an imported file reads, with what that imports, and a directory whole", () => {
    const worker = dependenciesOf("packages/b/src/x.test.ts", graph, {
      "packages/b/src/x.test.ts": ["packages/a/src/worker.ts"],
    });
    expect(covers(worker, "packages/a/src/deep.ts")).toBe(true);
    const dir = dependenciesOf(test, graph, { "packages/a/src/deep.ts": ["packages/c/"] });
    expect(covers(dir, "packages/c/src/new.ts")).toBe(true);
    expect(covers(dir, "packages/cc/src/new.ts")).toBe(false);
    // A program in it has imports that the directory does not bring.
    expect(coversRun(dir, "packages/c/src/new.ts")).toBe(false);
    expect(coversRun(worker, "packages/a/src/worker.ts")).toBe(true);
    expect(coversRun(dependenciesOf(test, graph, { [test]: ["./"] }), "evals/x.ts")).toBe(true);
    expect(covers(dependenciesOf(test, graph, { [test]: ["./"] }), "evals/x.ts")).toBe(true);
  });
});

describe("pathIn", () => {
  it("is the path from the root, undefined outside of it and in an installed package", () => {
    expect(pathIn("/r", "/r/a/b.ts")).toBe("a/b.ts");
    expect(pathIn("/r", new URL("file:///r/a%20b.ts"))).toBe("a b.ts");
    expect(pathIn("/r", "../r/x.ts", "/r")).toBe("x.ts");
    expect(pathIn("/r", "/r")).toBe("./");
    expect(pathIn("/r", "/rr/a.ts")).toBeUndefined();
    expect(pathIn("/r", "/r/packages/a/node_modules/b/i.js")).toBeUndefined();
    expect(pathIn("/r", 3)).toBeUndefined();
  });
});

describe("the repository", () => {
  it("has no import the graph cannot follow, and every path of READS is there", () => {
    // In CI some of the files cannot be read by now: the graph was made before that.
    const made = process.env[GRAPH];
    const graph: Graph =
      made === undefined
        ? importGraph(codeFiles(ROOT), (f) => readFileSync(join(ROOT, f), "utf8"))
        : JSON.parse(readFileSync(made, "utf8"));
    expect(graph.unresolved).toEqual([]);
    const named = [...Object.keys(READS), ...Object.values(READS).flat(), ...AROUND];
    // A file in a directory that cannot be read is not found there, but the graph has it.
    const there = (p: string) => p in graph.imports || existsSync(join(ROOT, p));
    expect(named.filter((p) => !there(p))).toEqual([]);
  });
});

describe("a run with the check on", () => {
  // The cases of scripts/test-reads-cases, each a test file of its own that passes by itself.
  const run = (name: string) => {
    const r = spawnSync(
      "pnpm",
      [
        "exec",
        "vitest",
        "run",
        "--config",
        "scripts/test-reads-cases/vitest.config.ts",
        `/${name}.case.ts`,
      ],
      { cwd: ROOT, encoding: "utf8", env: { ...process.env, TEST_READS: "1" } },
    );
    return { status: r.status, said: `${r.stdout}${r.stderr}` };
  };

  it("passes a file that reads only what it imports", () => {
    expect(run("clean").status).toBe(0);
  });

  it.each([
    ["reads", '"scripts/gen-currencies.ts"'],
    ["lists", '"scripts/test-reads-cases/"'],
    ["starts", '"scripts/test-reads-cases/program.ts"'],
    ["starts-later", '"scripts/test-reads-cases/program.ts"'],
    // In a directory that is declared: the program itself is not.
    ["starts-in", '"scripts/test-reads-cases/program.ts"'],
    ["loads", '"scripts/test-reads-cases/program.ts"'],
  ])("fails one that %s other code, and says which", (name, missing) => {
    const { status, said } = run(name);
    expect(status).toBe(1);
    expect(said).toContain(`"scripts/test-reads-cases/${name}.case.ts": [${missing}],`);
  });
});
