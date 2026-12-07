// Checks that every commit of a pull request carries a Developer Certificate of Origin sign-off
// (`Signed-off-by:`) by its author.
//
// Usage: node scripts/check-dco.ts [<base>]
// The pull request's own commits: those HEAD has and neither <base> nor origin/main has, merges left
// out. <base> defaults to the pull or merge request's base (./ci-env.ts). origin/main is excluded
// as well: a pull request that merges main in, with a base older than main, would otherwise take
// in commits already on main, whose squash commits have a hosting account's address as their
// author and the person's own in their sign-off.

import { execFileSync } from "node:child_process";
import { ciEnv } from "./ci-env.ts";

export interface CommitInfo {
  sha: string;
  authorName: string;
  authorEmail: string;
  message: string;
}

/** Undefined when the commit is signed off by its author; else the reason it is not. */
export function dcoProblem(c: CommitInfo): string | undefined {
  const signoffs = [...c.message.matchAll(/^Signed-off-by:\s*(.+?)\s*<([^>]+)>\s*$/gm)];
  if (signoffs.length === 0) return "missing Signed-off-by";
  const byAuthor = signoffs.some((m) => m[2]?.toLowerCase() === c.authorEmail.toLowerCase());
  if (!byAuthor) return `no Signed-off-by from the author <${c.authorEmail}>`;
  return undefined;
}

/** The commits `revs` names in `git log` (merges left out), in the repository at `cwd`. */
export function commitsIn(cwd: string, revs: readonly string[]): CommitInfo[] {
  const SEP = "\u001e";
  const out = execFileSync(
    "git",
    ["log", "--no-merges", `--format=%H%n%an%n%ae%n%B${SEP}`, ...revs],
    {
      cwd,
      encoding: "utf8",
    },
  );
  return out
    .split(SEP)
    .map((s) => s.replace(/^\n/, ""))
    .filter((s) => s.trim() !== "")
    .map((s) => {
      const [sha = "", authorName = "", authorEmail = "", ...rest] = s.split("\n");
      return { sha, authorName, authorEmail, message: rest.join("\n") };
    });
}

/** Whether `ref` names a commit in the repository at `cwd`. */
function isCommit(cwd: string, ref: string): boolean {
  try {
    execFileSync("git", ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], {
      cwd,
      stdio: "pipe",
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * The pull request's own commits: those HEAD has and none of `excluded` has (the ones that name no
 * commit here left out). Throws when none of them does: the range would be the whole history.
 */
export function ownCommits(cwd: string, excluded: readonly string[]): CommitInfo[] {
  const known = [...new Set(excluded)].filter((r) => isCommit(cwd, r));
  if (known.length === 0) throw new Error(`none of ${excluded.join(", ")} names a commit`);
  return commitsIn(cwd, ["HEAD", "--not", ...known]);
}

if (import.meta.main) {
  const base = process.argv[2] ?? ciEnv(process.env).base;
  const excluded = [...(base === undefined ? [] : [base]), "origin/main"];
  const commits = ownCommits(process.cwd(), excluded);
  let bad = 0;
  for (const c of commits) {
    const problem = dcoProblem(c);
    if (problem !== undefined) {
      bad++;
      console.error(`${c.sha.slice(0, 12)} ${c.message.split("\n")[0]}: ${problem}`);
    }
  }
  if (bad > 0) {
    console.error(
      `\n${bad} of ${commits.length} commit(s) lack a DCO sign-off. Use git commit -s.`,
    );
    process.exit(1);
  }
  console.log(
    `DCO OK: ${commits.length} commit(s) on HEAD and not on ${excluded.join(" or ")} signed off.`,
  );
}
