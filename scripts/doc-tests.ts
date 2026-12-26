// What `test:unit` and `test:prop` run in CI (.github/workflows/ci.yml): everything, or, on a pull
// request that changes documents only, the tests that read documents.
//
// A document here is a Markdown, image, JSON or YAML file under docs/, a changeset (.changeset/*.md) or a Markdown file at the
// root of the repository. A Markdown file inside a package is not one: packages publish and read
// theirs. A pull request changes documents only when every file it adds, changes, deletes or
// renames (both names) is a document; when that cannot be told, everything runs.
//
// DOC_TESTS are the tests that read a document. That no other test does is not taken on trust: when
// everything runs, all the other tests run with the documents made unreadable, so one that reads a
// document and is not listed fails there, in the pull request that adds it.
//
// Usage: node scripts/doc-tests.ts <unit|prop> [vitest arguments, such as --shard=1/2]
// In CI only: it changes the modes of the documents while the other tests run (and puts them back).
// Locally, `pnpm test:unit` and `pnpm test:prop` run everything as it is.

import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The tests that read a document, by path. */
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
  "scripts/check-product-name.test.ts",
  "scripts/check-spec-refs.test.ts",
  "scripts/checks.test.ts",
  "scripts/smoke-install.test.ts",
];

export type Part = "unit" | "prop";

/** Whether `path` is a document: no test but DOC_TESTS reads it. */
export function isDocument(path: string): boolean {
  return (
    /^docs\/.*\.(?:md|png|svg|json|yaml)$/.test(path) || /^(?:\.changeset\/)?[^/]+\.md$/.test(path)
  );
}

/** Whether a change to these files is one to documents only. No file at all: not known, so no. */
export function documentsOnly(changed: readonly string[]): boolean {
  return changed.length > 0 && changed.every(isDocument);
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
 * The slower shard usually takes 9 to 18 minutes. When it goes past 20, look at how the files are
 * divided and at the longest ones again, before properties are stopped.
 */
export const PROP_TIME = 24 * 60_000;

const isProp = (f: string) => /\.(?:prop|slow)\.test\.ts$/.test(f);

/** Runs `part` with `rest` passed on to Vitest; the exit code. */
function main(root: string, part: Part, rest: readonly string[]): number {
  const scripts = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts;
  const args = scriptArgs(scripts[`test:${part}`]);
  const listed = DOC_TESTS.filter((f) => isProp(f) === (part === "prop"));
  const env =
    part === "prop"
      ? { ...process.env, PROP_DEADLINE: String(Date.now() + PROP_TIME) }
      : process.env;
  const vitest = (...a: string[]): number =>
    spawnSync("pnpm", ["exec", "vitest", ...a, ...rest], { cwd: root, stdio: "inherit", env })
      .status ?? 1;
  const readers = () => (listed.length === 0 ? 0 : vitest("run", "--passWithNoTests", ...listed));

  const changed =
    process.env["GITHUB_EVENT_NAME"] === "pull_request" ? changedFiles(root) : undefined;
  if (changed !== undefined && documentsOnly(changed)) {
    console.log(
      `Only documents change (${changed.length} files): of test:${part}, the ${listed.length} test files that read documents run.`,
    );
    return readers();
  }

  const modes: [string, number][] = [
    ["docs", 0o755],
    [".changeset", 0o755],
    ...readdirSync(root)
      .filter((f) => f.endsWith(".md"))
      .map((f): [string, number] => [f, 0o644]),
  ];
  console.log(
    "docs/, .changeset/ and the Markdown files at the root are unreadable in this run: a test that needs one goes in DOC_TESTS (scripts/doc-tests.ts).",
  );
  let others: number;
  try {
    for (const [f] of modes) chmodSync(join(root, f), 0);
    others = vitest(...args, ...listed.flatMap((f) => ["--exclude", f]));
  } finally {
    for (const [f, mode] of modes) chmodSync(join(root, f), mode);
  }
  return readers() || others;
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
