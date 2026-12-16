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
// A commit GitHub signed when it made it on the web (a pull request's squash merge, among others)
// is taken as signed off too, though its author is the account's noreply address and its sign-off
// the person's own address: a pull request that merges a spec branch into another, or into main,
// brings in that branch's squash merges. One counts as such only when GitHub committed it
// (`GitHub <noreply@github.com>`), its author is an account's noreply address, one of its
// `Signed-off-by:` lines carries the author's name, and gpg's status lines for its signature, by
// `git verify-commit` with only GitHub's web-flow key imported, say it is good (`GOODSIG`) and made
// by a key on WEB_FLOW_FINGERPRINTS (`VALIDSIG`), and none says it is bad, by an expired or revoked
// key, or not checkable. The committer alone is anyone's to write; the signature is not. Without
// gpg, past the time limit, or with any other answer, it is judged as any other commit. Every other
// commit is signed off by its author, as before.
//
// ./github-web-flow.gpg is https://github.com/web-flow.gpg, byte for byte as GitHub publishes it.
// It holds two keys; only the one GitHub signs with since January 2024 is on the list,
// 968479A1AFF927E37D1A566BB5690EEEBB952194. The other, 5DE3E0509C47EA3CF04A42D34AEE18F83AFDEB23,
// expired on 2024-01-16, when GitHub replaced it, and can sign nothing acceptable. When GitHub
// signs with another key, the file is fetched again and its fingerprint added to the list.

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

/** The primary fingerprints of the keys in WEB_FLOW_KEYS that GitHub signs with now. */
const WEB_FLOW_FINGERPRINTS: readonly string[] = ["968479A1AFF927E37D1A566BB5690EEEBB952194"];

/** How long one gpg or git call may take; past it, the commit is not taken as GitHub's. */
const CALL_TIMEOUT_MS = 30_000;

/** The status lines that refuse a signature, whatever else gpg says (gpg's doc/DETAILS). */
const REFUSING = new Set(["BADSIG", "EXPSIG", "EXPKEYSIG", "REVKEYSIG", "ERRSIG", "NO_PUBKEY"]);

/**
 * Whether the commit `sha` in the repository at `cwd` has a good signature by a key whose primary
 * fingerprint is on `fingerprints` (GitHub's web-flow key by default), checked by `git verify-commit`
 * with only the keys in `keys` imported, by gpg's status lines and not by any exit code. False when
 * gpg cannot run, the keys cannot be imported, a call takes too long, or any status line refuses.
 */
export function webFlowSigned(
  cwd: string,
  sha: string,
  o: {
    readonly keys?: string;
    readonly fingerprints?: readonly string[];
    readonly gpg?: string;
  } = {},
): boolean {
  const keys = o.keys ?? WEB_FLOW_KEYS;
  const listed = new Set(o.fingerprints ?? WEB_FLOW_FINGERPRINTS);
  const gpg = o.gpg ?? "gpg";
  const home = mkdtempSync(join(tmpdir(), "saveslot-dco-gnupg-"));
  try {
    const imported = spawnSync(gpg, ["--batch", "--quiet", "--homedir", home, "--import", keys], {
      stdio: "pipe",
      timeout: CALL_TIMEOUT_MS,
    });
    if (imported.error !== undefined || imported.status !== 0) return false;
    const r = spawnSync("git", ["-c", `gpg.program=${gpg}`, "verify-commit", "--raw", sha], {
      cwd,
      encoding: "utf8",
      stdio: "pipe",
      timeout: CALL_TIMEOUT_MS,
      env: { ...process.env, GNUPGHOME: home },
    });
    if (r.error !== undefined) return false;
    const status = (r.stderr ?? "")
      .split("\n")
      .map((l) => l.trim().split(" "))
      .filter((f) => f[0] === "[GNUPG:]")
      .map((f) => f.slice(1));
    if (status.some(([kw]) => REFUSING.has(kw ?? ""))) return false;
    // `GOODSIG <key> <user id>`: the signature is good. `VALIDSIG <key> <date> <time> <expires>
    // <version> <reserved> <pk algo> <hash algo> <class> <primary key>`: made by that key.
    const good = status.some(([kw]) => kw === "GOODSIG");
    const byListed = status.some(([kw, ...f]) => kw === "VALIDSIG" && listed.has(f.at(-1) ?? ""));
    return good && byListed;
  } finally {
    stopGpg(home);
    rmSync(home, { recursive: true, force: true });
  }
}

/** Stops what gpg started for the home `home` (its agent), so that nothing outlives the check. */
export function stopGpg(home: string): void {
  spawnSync("gpgconf", ["--homedir", home, "--kill", "all"], {
    stdio: "ignore",
    timeout: CALL_TIMEOUT_MS,
  });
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
  // GitHub's web merge: one sign-off by the author's name, and its signature (asked last).
  const byAuthorName = signoffs.some((m) => m[1] === c.authorName);
  if (githubSquashShape(c) && byAuthorName && signedByGitHub(c)) return undefined;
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
