// Checks that a pull request whose change a user can notice says so in a changeset (RELEASING.md,
// "Versions"): the changelogs are written from the changesets, so a change without one is missing
// from the next version's changelogs.
//
// A changeset is needed when the title's type is fix, feat or perf, and the change touches a file
// under src/ of a published package (packages/<dir>/ whose package.json is not private) that is not a
// test: not *.test.*, not *.fixture.* (left out of the published files) and not under __golden__/.
// It is given by an added .changeset/*.md or .changeset/<version>/*.md (kept back for that version),
// or by a line in the description that begins
// `No changeset: <reason>`. Anything else passes.
//
// Every changeset the pull request adds or changes must also be one `changeset version` takes: it
// names only the packages under packages/, no private package (they are not versioned here, and
// Changesets refuses a changeset that mixes them with versioned ones), and only packages of one
// version line, the fixed group or a package on its own line (RELEASING.md, "Packages on their own
// version line"), as the lines are versioned apart.
//
// Usage: node scripts/check-changesets.ts
// Reads the pull request's base, title and description from SAVESLOT_CI_BASE, SAVESLOT_CI_TITLE
// and SAVESLOT_CI_BODY (./ci-env.ts), never from the command line.
//
// With --local (in `pnpm check:static`), before there is a pull request: the commits HEAD has and
// origin/main has not stand for it. One of the types above is enough to ask for a changeset, one that
// any of them adds is enough to have it, and the line `No changeset: <reason>` is looked for in their
// messages, and in SAVESLOT_CI_BODY when it is given. Nothing is checked in CI, whose own job has the
// title and the description, nor where there is no origin/main.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ciEnv } from "./ci-env.ts";
import { FIXED_LINE, lineOf, parseChangeset } from "./release-line.ts";

/** A changed file: its path and git's status letter (A added, M modified, D deleted, …). */
export interface Changed {
  readonly path: string;
  readonly status: string;
}

/** The title types whose changes reach users. */
export const NEEDS = ["fix", "feat", "perf"] as const;

const TYPE = /^([a-z]+)(?:\([^)]*\))?!?:/;
const SOURCE = /^packages\/([^/]+)\/src\//;
const TEST = /(?:\.(?:test|fixture)\.[^/]+$)|(?:\/__golden__\/)/;
/** A changeset, or one kept back in the folder of the version it waits for (.changeset/0.7.1/). */
const CHANGESET = /^\.changeset\/(?:\d+\.\d+\.\d+\/)?[^/]+\.md$/;
/** A line of the description that says why no changeset is needed; the reason may not be empty. */
const NO_CHANGESET = /^No changeset:[ \t]*(\S.*)$/m;

/** The title's Conventional Commit type, or undefined when it has none. */
export function titleType(title: string): string | undefined {
  return TYPE.exec(title.trim())?.[1];
}

/** The reason a `No changeset:` line gives, comments and the template's placeholder left out. */
export function noChangesetReason(body: string): string | undefined {
  const text = body.replace(/<!--[\s\S]*?-->/g, "");
  const reason = NO_CHANGESET.exec(text)?.[1]?.trim();
  if (reason === undefined || reason === "" || reason === "<reason>") return undefined;
  return reason;
}

/**
 * The changed files that a user can notice: non-test files under src/ of a published package.
 * `published` says whether packages/<dir>/ is published.
 */
export function noticeable(
  changed: readonly Changed[],
  published: (dir: string) => boolean,
): string[] {
  return changed
    .filter((c) => {
      const m = SOURCE.exec(c.path);
      return m?.[1] !== undefined && published(m[1]) && !TEST.test(c.path);
    })
    .map((c) => c.path);
}

/** Undefined when the pull request passes; else what it lacks. */
export function changesetProblem(
  title: string,
  body: string,
  changed: readonly Changed[],
  published: (dir: string) => boolean,
): string | undefined {
  const type = titleType(title);
  if (type === undefined || !(NEEDS as readonly string[]).includes(type)) return undefined;
  const files = noticeable(changed, published);
  if (files.length === 0) return undefined;
  if (
    changed.some(
      (c) => c.status === "A" && CHANGESET.test(c.path) && !c.path.endsWith("/README.md"),
    )
  ) {
    return undefined;
  }
  if (noChangesetReason(body) !== undefined) return undefined;
  const shown =
    files.slice(0, 5).join(", ") + (files.length > 5 ? `, and ${files.length - 5} more` : "");
  return `a ${type} that changes a published package (${shown}) adds no changeset: add one with \`pnpm changeset\`, or write a line in the description that begins "No changeset: " and says why`;
}

/** A package of the workspace as a changeset may name it: its name and whether it is private. */
export interface WorkspacePackage {
  readonly name: string;
  readonly private: boolean;
}

/**
 * What is wrong with the changeset `file` (its text `text`), one line each: a package it names
 * that is not one of `packages` (those under packages/), a private package it names, and the
 * version lines when it names packages of more than one (`lineOf` gives a package on a line of its
 * own its line; every other package is the fixed group's).
 */
export function changesetFileProblems(
  file: string,
  text: string,
  packages: readonly WorkspacePackage[],
  line: (name: string) => string | undefined = lineOf,
): string[] {
  let names: string[];
  try {
    names = parseChangeset(text).packages.map(([n]) => n);
  } catch (err) {
    return [`${file}: ${err instanceof Error ? err.message : String(err)}`];
  }
  const problems: string[] = [];
  const known = new Set(packages.map((p) => p.name));
  for (const n of names) {
    if (!known.has(n))
      problems.push(`${file} names ${n}, which is not one of the packages under packages/`);
  }
  const isPrivate = new Set(packages.filter((p) => p.private).map((p) => p.name));
  for (const n of names) {
    if (isPrivate.has(n))
      problems.push(
        `${file} names ${n}, a private package, which is not versioned: take its line out`,
      );
  }
  const lines = new Map<string, string[]>();
  for (const n of names.filter((x) => known.has(x) && !isPrivate.has(x))) {
    const l = line(n) ?? FIXED_LINE;
    lines.set(l, [...(lines.get(l) ?? []), n]);
  }
  if (lines.size > 1)
    problems.push(
      `${file} names packages of ${lines.size} version lines (${[...lines]
        .map(([l, ns]) => `${l}: ${ns.join(", ")}`)
        .join("; ")}), which are versioned apart: give each line a changeset of its own`,
    );
  return problems;
}

/** The packages under packages/, by their package.json. */
export function packagesIn(root: string): WorkspacePackage[] {
  return readdirSync(join(root, "packages"))
    .filter((d) => existsSync(join(root, "packages", d, "package.json")))
    .map((d) => {
      const m = JSON.parse(readFileSync(join(root, "packages", d, "package.json"), "utf8")) as {
        name: string;
        private?: unknown;
      };
      return { name: m.name, private: m.private === true };
    });
}

/** The changesets among `changed` that are there after the change: added or changed. */
export function changesetsIn(changed: readonly Changed[]): string[] {
  return changed
    .filter((c) => c.status !== "D" && CHANGESET.test(c.path) && !c.path.endsWith("/README.md"))
    .map((c) => c.path);
}

/** Whether packages/<dir>/ is a published package: its package.json is there and not private. */
export function publishedIn(root: string): (dir: string) => boolean {
  return (dir) => {
    const file = join(root, "packages", dir, "package.json");
    if (!existsSync(file)) return false;
    return (JSON.parse(readFileSync(file, "utf8")) as { private?: unknown }).private !== true;
  };
}

/** The files changed between `base` and HEAD, with their status (renames as a deletion and an addition). */
export function changedSince(root: string, base: string): Changed[] {
  const out = execFileSync("git", ["diff", "--name-status", "--no-renames", base, "HEAD"], {
    cwd: root,
    encoding: "utf8",
  });
  return out
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => {
      const [status = "", path = ""] = l.split("\t");
      return { status: status.slice(0, 1), path };
    });
}

/** What stands for the pull request before there is one; undefined without origin/main. */
export function localChange(
  root: string,
): { readonly base: string; readonly title: string; readonly body: string } | undefined {
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  let base: string;
  try {
    base = git("merge-base", "origin/main", "HEAD").trim();
  } catch {
    return undefined;
  }
  const commits = git("log", "--no-merges", "--format=%B%x00", `${base}..HEAD`)
    .split("\0")
    .map((c) => c.trim())
    .filter((c) => c !== "");
  const subjects = commits.map((c) => c.split("\n", 1)[0] as string);
  const asks = (s: string) => (NEEDS as readonly string[]).includes(titleType(s) ?? "");
  return { base, title: subjects.find(asks) ?? subjects[0] ?? "", body: commits.join("\n\n") };
}

/** The changesets that a commit after `base` adds, also when a later one takes them out: a release. */
export function changesetsAdded(root: string, base: string): Changed[] {
  return execFileSync(
    "git",
    ["log", "--diff-filter=A", "--no-renames", "--name-only", "--format=", `${base}..HEAD`],
    { cwd: root, encoding: "utf8" },
  )
    .split("\n")
    .filter((path) => CHANGESET.test(path))
    .map((path) => ({ path, status: "A" }));
}

if (import.meta.main) {
  const root = process.cwd();
  const local = process.argv.includes("--local");
  if (local && (process.env["CI"] ?? "") !== "") {
    console.log("Changesets: not checked here; in CI the job of that name does.");
    process.exit(0);
  }
  const here = local ? localChange(root) : undefined;
  if (local && here === undefined) {
    console.log("Changesets: not checked, as there is no origin/main to compare with.");
    process.exit(0);
  }
  const given = ciEnv(process.env);
  const { base, title } = here ?? given;
  const body = [given.body, here?.body].filter((x) => x !== undefined).join("\n\n");
  if (base === undefined || title === undefined) {
    console.error(
      "Not a pull request: set SAVESLOT_CI_BASE and SAVESLOT_CI_TITLE (and SAVESLOT_CI_BODY for its description).",
    );
    process.exit(2);
  }
  const changed = changedSince(root, base);
  const packages = packagesIn(root);
  const problems = changesetsIn(changed).flatMap((f) =>
    changesetFileProblems(f, readFileSync(join(root, f), "utf8"), packages),
  );
  const problem = changesetProblem(
    title,
    body,
    here === undefined ? changed : [...changed, ...changesetsAdded(root, base)],
    publishedIn(root),
  );
  if (problem !== undefined)
    problems.push(
      here === undefined
        ? problem
        : `${problem}; before there is a description, the line may be in a commit's message, or in SAVESLOT_CI_BODY`,
    );
  if (problems.length > 0) {
    for (const p of problems) console.error(`Changesets: ${p}.`);
    process.exit(1);
  }
  console.log("Changesets OK.");
}
