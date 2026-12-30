// What `test:unit` and `test:prop` run in CI (.github/workflows/ci.yml): everything, or, on a pull
// request that changes nothing but documents and the web packages, the tests such a change can reach.
//
// A document here is a Markdown, image, JSON or YAML file under docs/, a changeset (.changeset/*.md) or a Markdown file at the
// root of the repository, and any file under examples/: they are run by hand against a published
// version, and no test runs them. A Markdown file inside a package is not one: packages publish and
// read theirs. The web packages are WEB_PACKAGES: every file in them but package.json, which says what
// depends on what. Every file the pull request adds, changes, deletes or renames (both names) must be
// one or the other; with any other file among them, or when they cannot be told, everything runs.
//
// - Documents changed: DOC_TESTS, the tests that read a document.
// - A web package changed: the tests of the web packages and of every package that depends on one, as
//   the packages' package.json files have it, and WEB_TESTS, the tests elsewhere that read their files.
//
// That no other test reads them is not taken on trust: when everything runs, each test runs with what
// it is not listed for made unreadable, so one that reads a document or a web package and is not
// listed fails there, in the pull request that adds it. One that passes over a file it cannot read
// does not fail: those known to (check-company-name, check-conflict-markers, check-product-name,
// old-log-tables) are listed by hand. What is made unreadable of a web package is each thing in it,
// not its directory: a test that asks whether `src` is there is told so, and fails when it reads it.
//
// Usage: node scripts/doc-tests.ts <unit|prop> [vitest arguments, such as --shard=1/2]
// In CI only: it changes the modes of the documents and the web packages while tests run (and puts
// them back). Locally, `pnpm test:unit` and `pnpm test:prop` run everything as it is.

import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { GRAPH, graphFile } from "./test-reads-global.ts";

/** The tests that read a document or an example, by path. */
export const DOC_TESTS: readonly string[] = [
  "packages/artifact/src/validate.test.ts",
  "packages/cli/src/errors.test.ts",
  "packages/cli/src/results.test.ts",
  "packages/cli/src/where.test.ts",
  "packages/contract/src/marks.test.ts",
  "packages/contract/src/types.test.ts",
  "packages/daemon/src/log-events.test.ts",
  "packages/kernel/src/rules/rsql/whitelist.test.ts",
  "packages/kernel/src/store/format-v1.test.ts",
  "packages/kernel/src/write/literal.test.ts",
  "packages/server/src/mcp/tools.test.ts",
  "scripts/check-company-name.test.ts",
  "scripts/check-conflict-markers.test.ts",
  "scripts/check-product-name.test.ts",
  "scripts/check-spec-refs.test.ts",
  "scripts/checks.test.ts",
  "scripts/smoke-install.test.ts",
];

/** The packages, by directory, that only what is shown in a browser is made of. */
export const WEB_PACKAGES: readonly string[] = ["ui", "web"];

/** The tests that read a file of a web package, by path, outside those packages and their dependents. */
export const WEB_TESTS: readonly string[] = [
  "packages/daemon/src/server-web.test.ts",
  "packages/kernel/src/content-readers.test.ts",
  "packages/kernel/src/old-log-tables.test.ts",
  "packages/kernel/src/principal-comparisons.test.ts",
  "packages/server/src/web-files.test.ts",
  "packages/service/src/identity.test.ts",
  "scripts/check-company-name.test.ts",
  "scripts/check-conflict-markers.test.ts",
  "scripts/check-product-name.test.ts",
  "scripts/check-spec-refs.test.ts",
  "scripts/checks.test.ts",
  "scripts/doc-tests.test.ts",
  "scripts/package-exports.test.ts",
  "scripts/release-line.test.ts",
  "scripts/shared-sources.test.ts",
  "scripts/smoke-install.test.ts",
  "scripts/test-postgres.test.ts",
];

export type Part = "unit" | "prop";

/** Whether `path` is a document: no test but DOC_TESTS reads it. */
export function isDocument(path: string): boolean {
  return (
    /^docs\/.*\.(?:md|png|svg|json|yaml)$/.test(path) ||
    /^(?:\.changeset\/)?[^/]+\.md$/.test(path) ||
    path.startsWith("examples/")
  );
}

/** Whether `path` is a web package's: no test but those `webTests` gives reads it. */
export function isWebFile(path: string): boolean {
  return WEB_PACKAGES.some(
    (p) => path.startsWith(`packages/${p}/`) && path !== `packages/${p}/package.json`,
  );
}

/** What a change to these files can reach; undefined: anything (no file at all: not known). */
export function reach(
  changed: readonly string[] | undefined,
): { docs: boolean; web: boolean } | undefined {
  if (!changed?.length || !changed.every((f) => isDocument(f) || isWebFile(f))) return;
  return { docs: changed.some(isDocument), web: changed.some(isWebFile) };
}

/**
 * The files the pull request checked out at `cwd` changes: HEAD is GitHub's merge of it into its
 * base, so its first parent is the base. Undefined when HEAD is no such merge.
 */
export function changedFiles(cwd: string): string[] | undefined {
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" });
  // `<commit> <parent>…`; in a clone without the parents, the commit alone.
  if (git("rev-list", "--parents", "-n", "1", "HEAD").trim().split(" ").length !== 3) return;
  return git("diff", "--name-only", "--no-renames", "-z", "HEAD^1", "HEAD")
    .split("\0")
    .filter((f) => f !== "");
}

/** The package.json script's Vitest arguments, so that what a part is stays written once. */
export function scriptArgs(script: string): string[] {
  const [bin, ...args] = script.split(/\s+/).map((a) => a.replace(/^'(.*)'$/, "$1"));
  if (bin !== "vitest") throw new Error(`not a vitest script: ${script}`);
  return args;
}

/**
 * How long after this script starts the properties of test:prop are to have stopped (ms), so that one
 * that takes too long prints its seed (scripts/prop-deadline.ts). The job has 30 minutes
 * (`check-prop-shard` in ci.yml); of them 6 are left for what comes before (the checkout and the
 * install, usually under 30 s) and after. The cases that are no property are not stopped: they go on
 * after the deadline and can still meet the job's timeout, so a seed is printed as its property fails.
 *
 * When the slowest of the three shards goes past 20 minutes, write the table they are divided by
 * again (scripts/test-times.ts) and look at the longest files, before properties are stopped.
 */
export const PROP_TIME = 24 * 60_000;

const inPart = (part: Part) => (f: string) =>
  !f.endsWith(".browser.test.ts") && /\.(?:prop|slow)\.test\.ts$/.test(f) === (part === "prop");

/** The packages, by directory, that are one of `of` or depend on one, through others too. */
export function withDependents(root: string, of: readonly string[]): string[] {
  const packages = readdirSync(join(root, "packages")).flatMap((dir) => {
    const file = join(root, "packages", dir, "package.json");
    if (!existsSync(file)) return [];
    const m = JSON.parse(readFileSync(file, "utf8"));
    const needs = [m.dependencies, m.devDependencies, m.peerDependencies, m.optionalDependencies];
    return [{ dir, name: m.name as string, needs: needs.flatMap((d) => Object.keys(d ?? {})) }];
  });
  const found = new Set(of);
  // A Set's iteration also visits what is added during it.
  for (const dir of found) {
    const name = packages.find((p) => p.dir === dir)?.name;
    if (name === undefined) throw new Error(`no package in packages/${dir}`);
    for (const p of packages) if (p.needs.includes(name)) found.add(p.dir);
  }
  return [...found].sort();
}

/** The tests that can read a file of a web package. */
export function webTests(root: string): string[] {
  const dirs = withDependents(root, WEB_PACKAGES).map((p) => `packages/${p}/src`);
  const own = execFileSync("git", ["ls-files", "-z", "--", ...dirs], {
    cwd: root,
    encoding: "utf8",
  })
    .split("\0")
    .filter((f) => f.endsWith(".test.ts"));
  return [...new Set([...own, ...WEB_TESTS])].sort();
}

/** One run of Vitest: these files, or all of the part but those in `except`; what it cannot read. */
export interface Run {
  files: readonly string[] | { except: readonly string[] };
  closed: readonly ("docs" | "web")[];
}

/** The runs of `part` for a pull request that changes `changed`; undefined: not known, or no pull request. */
export function plan(root: string, part: Part, changed: readonly string[] | undefined): Run[] {
  const docs = DOC_TESTS.filter(inPart(part));
  const web = webTests(root).filter(inPart(part));
  const to = reach(changed);
  if (to !== undefined) {
    return [
      { files: [...new Set([...(to.docs ? docs : []), ...(to.web ? web : [])])], closed: [] },
    ];
  }
  return [
    { files: { except: [...new Set([...docs, ...web])] }, closed: ["docs", "web"] },
    { files: web.filter((f) => !docs.includes(f)), closed: ["docs"] },
    { files: docs.filter((f) => !web.includes(f)), closed: ["web"] },
    { files: docs.filter((f) => web.includes(f)), closed: [] },
  ];
}

/**
 * Of `files`, those of the shard in `args` (`--shard=2/3`), and the arguments without it. Vitest's
 * own shards refuse fewer files than shards; here a shard can be empty.
 */
export function shardOf(
  files: readonly string[],
  args: readonly string[],
): { files: string[]; args: string[] } {
  const shard = args.map((a) => /^--shard=(\d+)\/(\d+)$/.exec(a)).find((m) => m !== null);
  if (!shard) return { files: [...files], args: [...args] };
  const [index, count] = [Number(shard[1]), Number(shard[2])];
  return {
    files: files.filter((_, i) => i % count === index - 1),
    args: args.filter((a) => a !== shard[0]),
  };
}

/** Runs `run` with the modes of `paths` at 0, and puts them back. */
function closing(root: string, paths: readonly string[], run: () => number): number {
  const modes = paths.map((p): [string, number] => [join(root, p), statSync(join(root, p)).mode]);
  try {
    for (const [p] of modes) chmodSync(p, 0);
    return run();
  } finally {
    for (const [p, mode] of modes) chmodSync(p, mode & 0o7777);
  }
}

/** Runs every one, also after one that failed; the first code that is not 0. */
export function runAll(runs: readonly (() => number)[]): number {
  const codes = runs.map((run) => run());
  return codes.find((c) => c !== 0) ?? 0;
}

/** Runs `part` with `rest` passed on to Vitest; the exit code. */
function main(root: string, part: Part, rest: readonly string[]): number {
  const scripts = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts;
  const all = scriptArgs(scripts[`test:${part}`]);
  // Read before the files below are made unreadable.
  const graph = graphFile(root);
  const env = {
    ...process.env,
    [GRAPH]: graph.path,
    ...(part === "prop" ? { PROP_DEADLINE: String(Date.now() + PROP_TIME) } : {}),
  };
  const vitest = (...a: string[]): number =>
    spawnSync("pnpm", ["exec", "vitest", ...a], { cwd: root, stdio: "inherit", env }).status ?? 1;

  const paths = {
    docs: ["docs", "examples", ".changeset", ...readdirSync(root).filter((f) => f.endsWith(".md"))],
    web: WEB_PACKAGES.flatMap((p) =>
      readdirSync(join(root, "packages", p))
        .map((f) => `packages/${p}/${f}`)
        .filter((f) => isWebFile(f) && !f.endsWith("/node_modules")),
    ),
  };
  const names = {
    docs: "the documents and the examples",
    web: `the web packages (${WEB_PACKAGES.join(", ")})`,
  };

  const changed =
    process.env["GITHUB_EVENT_NAME"] === "pull_request" ? changedFiles(root) : undefined;
  const to = reach(changed);
  console.log(
    to === undefined
      ? `All of test:${part} runs. A test that fails because it cannot read a document, an example or a web package goes in DOC_TESTS or WEB_TESTS (scripts/doc-tests.ts).`
      : `The pull request changes only ${[to.docs ? names.docs : [], to.web ? names.web : []].flat().join(" and ")} (${changed?.length} files): of test:${part}, only the tests that can read them run.`,
  );
  const runs = plan(root, part, changed).map(({ files, closed }) => () => {
    const without =
      closed.length === 0 ? "" : `, ${closed.map((c) => names[c]).join(" and ")} unreadable`;
    const shut = closed.flatMap((c) => paths[c]);
    if ("except" in files) {
      console.log(`\nEvery test file but the ${files.except.length} that read them${without}.`);
      const except = files.except.flatMap((f) => ["--exclude", f]);
      return closing(root, shut, () => vitest(...all, ...except, ...rest));
    }
    const mine = shardOf(files, rest);
    console.log(
      `\n${mine.files.length} of ${files.length} test files in this shard${without}:${mine.files.map((f) => `\n  ${f}`).join("")}`,
    );
    if (mine.files.length === 0) return 0;
    return closing(root, shut, () => vitest("run", ...mine.files, ...mine.args));
  });
  try {
    return runAll(runs);
  } finally {
    graph.remove();
  }
}

if (import.meta.main) {
  const [part, ...rest] = process.argv.slice(2);
  if (part !== "unit" && part !== "prop") {
    console.error("usage: node scripts/doc-tests.ts <unit|prop> [vitest arguments]");
    process.exit(2);
  }
  if (process.env["CI"] === undefined) {
    console.error("doc-tests.ts is for CI: locally, run pnpm test:unit or pnpm test:prop.");
    process.exit(2);
  }
  process.exit(main(process.cwd(), part, rest));
}
