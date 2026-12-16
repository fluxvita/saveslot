// Checks that every commit of a pull request carries a Developer Certificate of Origin sign-off
// (`Signed-off-by:`) by its author.
//
// Usage: node scripts/check-dco.ts [<base>]
// The pull request's own commits: those HEAD has and neither <base> nor origin/main has, merges left
// out. <base> defaults to the pull or merge request's base (./ci-env.ts). origin/main is excluded
// as well: a pull request that merges main in, with a base older than main, would otherwise take
// in commits already on main, whose squash commits have a hosting account's address as their
// author and the person's own in their sign-off.
//
// A squash merge GitHub made of another pull request is taken as signed off too, though its author
// is the account's noreply address and its sign-off the person's own: a pull request into a spec
// branch, merged later into one that comes to main, brings those in. One counts as such only when
// GitHub committed it (`GitHub <noreply@github.com>`), its author is an account's noreply address,
// it carries at least one `Signed-off-by:`, and `git verify-commit` verifies its signature with
// GitHub's web-flow keys in ./github-web-flow.gpg: the committer alone is anyone's to write, the
// signature is not. The pull request it was squashed from had its own sign-offs checked here.
// Without gpg, or when the signature does not verify, it is judged as any other commit. Every other
// commit is signed off by its author, as before.
//
// ./github-web-flow.gpg is https://github.com/web-flow.gpg as GitHub publishes it, with GitHub's
// two web-flow keys, whose fingerprints are in WEB_FLOW_FINGERPRINTS: the one GitHub signs with
// from January 2024, and the one it signed with until then, expired. When GitHub signs with
// another, its key is added there and its fingerprint to WEB_FLOW_FINGERPRINTS.

import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ciEnv } from "./ci-env.ts";

export interface CommitInfo {
  sha: string;
  authorName: string;
  authorEmail: string;
  committerName: string;
  committerEmail: string;
  message: string;
}

/** GitHub's web-flow keys, as GitHub publishes them. */
export const WEB_FLOW_KEYS = join(import.meta.dirname, "github-web-flow.gpg");

/** The primary fingerprints of the keys in WEB_FLOW_KEYS. */
const WEB_FLOW_FINGERPRINTS: ReadonlySet<string> = new Set([
  "968479A1AFF927E37D1A566BB5690EEEBB952194",
  "5DE3E0509C47EA3CF04A42D34AEE18F83AFDEB23",
]);

/**
 * Whether the commit `sha` in the repository at `cwd` is signed with one of the keys in `keys`
 * (GitHub's web-flow keys by default), by `git verify-commit` with only those keys imported. False
 * when gpg cannot run, the keys cannot be imported, or the signature is missing or not theirs.
 */
export function webFlowSigned(
  cwd: string,
  sha: string,
  o: { readonly keys?: string; readonly gpg?: string } = {},
): boolean {
  const keys = o.keys ?? WEB_FLOW_KEYS;
  const gpg = o.gpg ?? "gpg";
  const home = mkdtempSync(join(tmpdir(), "saveslot-dco-gnupg-"));
  try {
    const imported = spawnSync(gpg, ["--batch", "--quiet", "--homedir", home, "--import", keys], {
      stdio: "pipe",
    });
    if (imported.error !== undefined || imported.status !== 0) return false;
    const fingerprints =
      keys === WEB_FLOW_KEYS ? WEB_FLOW_FINGERPRINTS : importedFingerprints(gpg, home);
    const r = spawnSync("git", ["-c", `gpg.program=${gpg}`, "verify-commit", "--raw", sha], {
      cwd,
      encoding: "utf8",
      stdio: "pipe",
      env: { ...process.env, GNUPGHOME: home },
    });
    if (r.error !== undefined || r.status !== 0) return false;
    // `[GNUPG:] VALIDSIG <key> <date> <time> <expires> <version> <reserved> <pk algo> <hash algo>
    // <class> <primary key>`: the signature is good, and made by that key.
    return r.stderr.split("\n").some((l) => {
      const f = l.trim().split(" ");
      return f[0] === "[GNUPG:]" && f[1] === "VALIDSIG" && fingerprints.has(f.at(-1) ?? "");
    });
  } finally {
    stopGpg(home);
    rmSync(home, { recursive: true, force: true });
  }
}

/** Stops what gpg started for the home `home` (its agent), so that nothing outlives the check. */
export function stopGpg(home: string): void {
  spawnSync("gpgconf", ["--homedir", home, "--kill", "all"], { stdio: "ignore" });
}

/** The primary fingerprints of the keys imported in the gpg home `home`. */
function importedFingerprints(gpg: string, home: string): ReadonlySet<string> {
  const r = spawnSync(gpg, ["--batch", "--homedir", home, "--with-colons", "--fingerprint"], {
    encoding: "utf8",
    stdio: "pipe",
  });
  const out = new Set<string>();
  let primary = false;
  for (const l of (r.stdout ?? "").split("\n")) {
    const f = l.split(":");
    if (f[0] === "pub") primary = true;
    else if (f[0] === "sub") primary = false;
    else if (f[0] === "fpr" && primary && f[9] !== undefined) {
      out.add(f[9]);
      primary = false;
    }
  }
  return out;
}

/** Whether the commit has the shape of a squash merge GitHub made: committer and author. */
function githubSquashShape(c: CommitInfo): boolean {
  return (
    c.committerName === "GitHub" &&
    c.committerEmail.toLowerCase() === "noreply@github.com" &&
    /@users\.noreply\.github\.com$/i.test(c.authorEmail)
  );
}

/**
 * Undefined when the commit is signed off by its author, or is a squash merge GitHub made and
 * signed (`signedByGitHub`, asked only of a commit of that shape) with a sign-off; else the reason
 * it is not taken.
 */
export function dcoProblem(
  c: CommitInfo,
  signedByGitHub: (c: CommitInfo) => boolean = () => false,
): string | undefined {
  const signoffs = [...c.message.matchAll(/^Signed-off-by:\s*(.+?)\s*<([^>]+)>\s*$/gm)];
  if (signoffs.length === 0) return "missing Signed-off-by";
  const byAuthor = signoffs.some((m) => m[2]?.toLowerCase() === c.authorEmail.toLowerCase());
  if (byAuthor) return undefined;
  if (githubSquashShape(c) && signedByGitHub(c)) return undefined;
  return `no Signed-off-by from the author <${c.authorEmail}>`;
}

/** The commits `revs` names in `git log` (merges left out), in the repository at `cwd`. */
export function commitsIn(cwd: string, revs: readonly string[]): CommitInfo[] {
  const SEP = "\u001e";
  const out = execFileSync(
    "git",
    ["log", "--no-merges", `--format=%H%n%an%n%ae%n%cn%n%ce%n%B${SEP}`, ...revs],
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
      const [
        sha = "",
        authorName = "",
        authorEmail = "",
        committerName = "",
        committerEmail = "",
        ...rest
      ] = s.split("\n");
      return {
        sha,
        authorName,
        authorEmail,
        committerName,
        committerEmail,
        message: rest.join("\n"),
      };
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
    const problem = dcoProblem(c, (x) => webFlowSigned(process.cwd(), x.sha));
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
