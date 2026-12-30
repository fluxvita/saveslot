// What each test file depends on in the repository, so that a later change can run only the tests a
// pull request reaches. The code a test imports is read from the import statements; what it reads or
// starts otherwise (a source file it opens, a program it runs) is written in READS.
//
// That READS is complete is not taken on trust. In CI, scripts/test-reads-setup.ts watches each test
// file: one that opens, lists, starts or loads code of the repository that is neither imported nor in
// READS fails, and says the line to add.
//
// Only code counts here (CODE). A change to any other file that tests read (a sample, a package.json,
// a fixture's data) is to run every test, and documents have a list of their own
// (scripts/doc-tests.ts).

import { execFileSync } from "node:child_process";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

/**
 * By a test file, or a file tests import: the code it depends on without importing it. A path that
 * ends in `/` is every file under it, and `./` the whole repository. A file named here counts with all
 * it imports, a directory without what its files import: so a program that is started or loaded is named
 * itself, also when it is in a directory named here.
 */
export const READS: Readonly<Record<string, readonly string[]>> = {
  // Programs and workers whose address is put together.
  "packages/daemon/src/start.ts": ["packages/daemon/src/bin.ts"],
  "packages/store-pglite/src/backend.ts": ["packages/store-pglite/src/db-worker.ts"],
  "scripts/mark-bins.test.ts": ["packages/saveslot/src/bin.ts"],
  "scripts/test-reads-cases/starts-in.case.ts": ["scripts/test-reads-cases/"],
  "scripts/test-reads.test.ts": ["./"],
  "scripts/test-tmp.test.ts": [
    "scripts/test-tmp-cases/",
    "scripts/test-tmp-cases/clean.case.ts",
    "scripts/test-tmp-cases/left-process.case.ts",
    "scripts/test-tmp-cases/vitest.config.ts",
  ],
  // Tests served or built by Vite, or that read the sources beside them.
  "packages/daemon/src/shared-page.browser.test.ts": ["packages/ui/", "packages/web/"],
  "packages/ui/src/compat.test.ts": ["packages/ui/"],
  "packages/ui/src/components.test.ts": ["packages/ui/"],
  "packages/ui/src/guarantees.browser.test.ts": ["packages/server/src/web-files.ts"],
  "packages/ui/src/host-properties.browser.test.ts": ["packages/ui/"],
  "packages/ui/src/no-html.test.ts": ["packages/ui/src/"],
  "packages/ui/src/root-types.test.ts": ["packages/ui/src/"],
  "packages/ui/src/theme-properties.test.ts": ["packages/ui/src/"],
  "packages/web/src/admin-pages.test.ts": ["packages/ui/src/", "packages/web/"],
  "packages/web/src/not-loaded.browser.test.ts": ["packages/server/src/web-files.ts"],
  "packages/web/src/viewer-render.test.ts": ["packages/ui/src/", "packages/web/"],
  "packages/web/src/who.test.ts": ["packages/ui/src/", "packages/web/"],
  // Programs that a test starts by their path.
  "evals/tools/linked-run.test.ts": ["evals/tools/fixture.ts"],
  "packages/service/src/local-deletion-registry.test.ts": [
    "packages/service/src/testing/cancel-killed.fixture.ts",
    "packages/service/src/testing/confirm-killed.fixture.ts",
  ],
  "packages/store-pglite/src/backend.test.ts": [
    "packages/store-pglite/src/testing/open-store.fixture.ts",
  ],
  "packages/store-pglite/src/host-fsync-crash.test.ts": [
    "packages/store-pglite/src/testing/crash-writer.fixture.ts",
  ],
  "packages/store-pglite/src/open-tenant.test.ts": [
    "packages/store-pglite/src/testing/derived-tenant.fixture.ts",
  ],
  "packages/store-pglite/src/restore-derived.test.ts": [
    "packages/store-pglite/src/testing/restore-derived.fixture.ts",
  ],
  "packages/test-backend/src/store-template.test.ts": [
    "packages/test-backend/src/make-template.fixture.ts",
  ],
  // Tests that read the sources of a package or a directory.
  "packages/kernel/src/clock-reads.test.ts": ["packages/kernel/src/"],
  "packages/kernel/src/read-record.test.ts": ["packages/kernel/src/"],
  "packages/kernel/src/read/params.test.ts": ["packages/kernel/src/read/"],
  "packages/server/src/mcp/source-scan.test.ts": ["packages/server/src/mcp/"],
  "packages/server/src/request-host.test.ts": ["packages/daemon/src/", "packages/server/src/"],
  "packages/service/src/logged-errors.test.ts": ["packages/"],
  "packages/store-pglite/src/positions-expire.test.ts": ["packages/kernel/src/"],
  // Checks of the whole repository.
  "packages/kernel/src/content-readers.test.ts": ["packages/"],
  "packages/kernel/src/old-log-tables.test.ts": ["packages/"],
  "packages/kernel/src/principal-comparisons.test.ts": ["packages/"],
  "packages/daemon/src/log-events.test.ts": [
    "packages/daemon/src/",
    "packages/server/src/",
    "packages/service/src/",
    "packages/store-postgres/src/",
  ],
  "packages/service/src/identity.test.ts": ["packages/"],
  "scripts/check-company-name.test.ts": ["./"],
  "scripts/check-conflict-markers.test.ts": ["./"],
  "scripts/check-product-name.test.ts": ["./"],
  "scripts/check-spec-refs.test.ts": ["./"],
  "scripts/checks.test.ts": ["./"],
  "scripts/doc-tests.test.ts": ["./"],
  "scripts/package-exports.test.ts": ["packages/"],
  "scripts/release-line.test.ts": ["packages/connector-ts/src/version.ts"],
  "scripts/shards.test.ts": ["./"],
  "scripts/shared-sources.test.ts": ["./"],
  "scripts/smoke-install.test.ts": ["./"],
  "scripts/test-postgres.test.ts": ["./"],
};

/** What Vitest runs around every test file (vitest.config.ts): every test depends on them. */
export const AROUND: readonly string[] = [
  "scripts/prop-deadline.ts",
  "scripts/test-reads-setup.ts",
  "packages/test-backend/src/interval-ends-setup.fixture.ts",
  "scripts/test-reads-global.ts",
  "scripts/test-tmp.ts",
  "packages/test-backend/src/databases.fixture.ts",
];

/** Whether `path`, from the repository's root, is code whose dependants can be told. */
export function isCode(path: string): boolean {
  return /^(?:packages|scripts|evals)\/.*\.(?:ts|tsx|mts|mjs|js)$/.test(path);
}

export interface Graph {
  /** By a code file: the code files it imports, or names in `new URL("…", import.meta.url)`. */
  readonly imports: Readonly<Record<string, readonly string[]>>;
  /** What was named and not found, as `<file>: <what>`. */
  readonly unresolved: readonly string[];
}

type Exports = string | { readonly [condition: string]: Exports } | null | undefined;

/** The file an entry of a package's `exports` gives with the condition the tests use. */
function sourceOf(e: Exports): string | undefined {
  if (typeof e === "string") return e;
  return e ? (sourceOf(e["source"]) ?? sourceOf(e["import"]) ?? sourceOf(e["default"])) : undefined;
}

/** The code files tracked at `root`, and those not yet added. */
export function codeFiles(root: string): string[] {
  const out = execFileSync(
    "git",
    [
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
      "packages",
      "scripts",
      "evals",
    ],
    { cwd: root, encoding: "utf8", maxBuffer: 1 << 26 },
  );
  return [...new Set(out.split("\0").filter(isCode))].sort();
}

/** The import graph of `files`, whose texts `read` gives. */
export function importGraph(files: readonly string[], read: (path: string) => string): Graph {
  const known = new Set(files);
  const packages = new Map<string, { dir: string; exports: Exports }>();
  for (const dir of new Set(files.flatMap((f) => /^packages\/[^/]+/.exec(f)?.[0] ?? []))) {
    let text: string;
    try {
      text = read(`${dir}/package.json`);
    } catch {
      continue;
    }
    const { name, exports } = JSON.parse(text) as { name: string; exports?: Exports };
    packages.set(name, { dir, exports });
  }
  const fileAt = (path: string): string | undefined =>
    [path, path.replace(/\.js$/, ".ts"), `${path}.ts`, `${path}/index.ts`].find((p) =>
      known.has(p),
    );
  const unresolved: string[] = [];
  const imports: Record<string, string[]> = {};
  for (const file of files) {
    const text = read(file);
    const found = new Set<string>();
    const add = (path: string, named: string) => {
      const at = fileAt(path);
      if (at !== undefined) found.add(at);
      // What is no code here (a style sheet, a sample, a file at the root) is not followed.
      else if (/^(?:packages|scripts|evals)\//.test(path) && !/\.(?:css|json|yaml|svg)$/.test(path))
        unresolved.push(`${file}: ${named}`);
    };
    for (const { fileName } of ts.preProcessFile(text, true, true).importedFiles) {
      const name = fileName.replace(/\?.*$/, "");
      if (name.startsWith(".")) {
        add(join(dirname(file), name).split(sep).join("/"), fileName);
        continue;
      }
      const own = /^(?:@[^/]+\/)?[^/]+/.exec(name)?.[0] ?? name;
      const p = packages.get(own);
      if (p === undefined) continue;
      const entry = `.${name.slice(own.length)}`;
      const at = sourceOf(
        typeof p.exports === "object" && p.exports !== null ? p.exports[entry] : p.exports,
      );
      if (at === undefined) unresolved.push(`${file}: ${fileName}`);
      else add(join(p.dir, at).split(sep).join("/"), fileName);
    }
    // A program or a worker beside the file, started by its address.
    for (const [, name] of text.matchAll(
      /new URL\(\s*"(\.[^"]+)"\s*,\s*import\.meta\.url\s*,?\s*\)/g,
    )) {
      const at = fileAt(
        join(dirname(file), name as string)
          .split(sep)
          .join("/"),
      );
      if (at !== undefined) found.add(at);
    }
    imports[file] = [...found].sort();
  }
  return { imports, unresolved };
}

/** What a test file depends on: the files themselves, and the directories (each ends in `/`). */
export interface Dependencies {
  readonly files: ReadonlySet<string>;
  readonly directories: readonly string[];
}

/** What `test` depends on: all it imports, and what those files read (`reads`), with what that imports. */
export function dependenciesOf(
  test: string,
  graph: Graph,
  reads: Readonly<Record<string, readonly string[]>> = READS,
): Dependencies {
  const files = new Set<string>();
  const directories = new Set<string>();
  const left = [test, ...AROUND];
  for (let f = left.pop(); f !== undefined; f = left.pop()) {
    if (files.has(f)) continue;
    files.add(f);
    left.push(...(graph.imports[f] ?? []));
    for (const r of reads[f] ?? []) {
      if (r.endsWith("/")) directories.add(r);
      else left.push(r);
    }
  }
  return { files, directories: [...directories] };
}

/** Whether `path` (a directory when it ends in `/`) is among `d`. */
export function covers(d: Dependencies, path: string): boolean {
  return d.files.has(path) || d.directories.some((x) => x === "./" || path.startsWith(x));
}

/** The same of a program that is started or loaded: with what it imports, which a directory leaves out. */
export function coversRun(d: Dependencies, path: string): boolean {
  return d.files.has(path) || d.directories.includes("./");
}

/**
 * `at`, a path or an address a test gave, as a path from `root`; undefined when it is outside of it or
 * an installed package's.
 */
export function pathIn(root: string, at: unknown, cwd: string = process.cwd()): string | undefined {
  let path: string;
  if (at instanceof URL || (typeof at === "string" && at.startsWith("file:"))) {
    const url = new URL(at);
    if (url.protocol !== "file:") return undefined;
    path = fileURLToPath(url);
  } else if (typeof at === "string") path = at;
  else if (Buffer.isBuffer(at)) path = at.toString();
  else return undefined;
  const full = fileURLToPath(
    new URL(path.startsWith("/") ? pathToFileURL(path) : pathToFileURL(join(cwd, path))),
  );
  const from = relative(root, full).split(sep).join("/");
  if (from === "") return "./";
  if (from === ".." || from.startsWith("../") || /(?:^|\/)node_modules(?:\/|$)/.test(from))
    return undefined;
  return from;
}
