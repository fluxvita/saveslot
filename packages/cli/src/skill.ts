// saveslot's skill in a host's user-level skill directory (06-cli §3.5 «Skill»): where it goes for
// each host, and installing, updating and removing it, touching only saveslot's own directory as
// saveslot left it.
//
// - Installed, the directory holds a manifest: the saveslot version that installed it and, for every
//   entry, its path and hash. A directory of the same name is replaced or removed only when it has
//   saveslot's manifest and its entries match the manifest one by one (the same paths, the same
//   hashes; one more file counts as edited).
// - An entry that is a symbolic link is hashed as the link (the path it holds), never followed, on
//   checking or on deletion; a target directory that is itself a link is refused.
// - A replacement leaves the old directory or the new one: the new one is written in a temporary
//   directory beside it, the old one is renamed aside, the new one renamed into place, then the old
//   one deleted; when the second rename fails the first is undone. The manifest is checked again
//   just before the first rename. Temporary directories a crash left beside it are removed; one
//   that cannot be is left for the next run.

import { createHash, randomBytes } from "node:crypto";
import { lstat, mkdir, readdir, readFile, readlink, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { ALL_TOOLS, renderAgentRules } from "@fluxvita/saveslot-client";
import { codexHome, processGone, userHome, type WritableHost } from "./host-file.ts";
import { TEXTS } from "./texts.ts";

type Env = Readonly<Record<string, string | undefined>>;

/** The hosts saveslot installs its skill for (06 §3.4's table, "Skill directory"). */
export const SKILL_HOSTS = ["claude-code", "codex"] as const;
export type SkillHost = WritableHost;
export const isSkillHost = (h: string): h is SkillHost =>
  (SKILL_HOSTS as readonly string[]).includes(h);

/** The skill's directory name, in the package and in a host's skill directory. */
export const SKILL_NAME = "saveslot";
/** The manifest's file name inside an installed skill. */
export const MANIFEST = ".saveslot-manifest.json";

/** The marks around the part of `SKILL.md` rendered from the rules' source. */
export const GENERATED_START =
  "<!-- generated from the rules' source in the contract package: do not edit by hand -->";
export const GENERATED_END = "<!-- /generated -->";

/**
 * The glossary, the routing table and the numbered rules of the skill (06 §3.5): rendered from the
 * contract package's source in the model's voice, word for word as `instructions` has them, for a
 * connection with every tool (as `saveslot help agent` gives them).
 */
export const skillRules = (): string =>
  renderAgentRules(ALL_TOOLS, { range: "all", voice: "names" }).join("\n\n");

/** `SKILL.md` with its generated part rendered again from the source. */
export function withRules(md: string): string {
  const a = md.indexOf(GENERATED_START);
  const b = md.indexOf(GENERATED_END);
  if (a < 0 || b < a) throw new Error("SKILL.md has no generated part");
  return `${md.slice(0, a + GENERATED_START.length)}\n\n${skillRules()}\n\n${md.slice(b)}`;
}

/**
 * Where a skill goes for a host: Claude Code's `~/.claude/skills/<name>/`, Codex's only in its own
 * home (`$CODEX_HOME/skills/<name>/`), never `~/.agents/skills/`, which other agents share. The name
 * is saveslot's own skill's, or an official skill's id (`--skill`), so the two sit side by side.
 */
export function skillTarget(
  host: SkillHost,
  env: Env,
  name: string = SKILL_NAME,
): string | undefined {
  if (host === "codex") {
    const c = codexHome(env);
    return c !== undefined ? join(c, "skills", name) : undefined;
  }
  const home = userHome(env);
  return home !== undefined ? join(home, ".claude", "skills", name) : undefined;
}

const sha256 = (b: string | Uint8Array): string => createHash("sha256").update(b).digest("hex");

/** An entry's hash: a file's content, a link's path (`link:` before it), anything else marked. */
type Entries = Readonly<Record<string, string>>;

/** A directory's entries by their path inside it (`/` between parts), the manifest left out. */
async function entriesOf(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const walk = async (rel: string): Promise<void> => {
    const names = (await readdir(join(dir, rel))).sort();
    for (const n of names) {
      const p = rel === "" ? n : `${rel}/${n}`;
      if (p === MANIFEST) continue;
      const st = await lstat(join(dir, p));
      if (st.isSymbolicLink()) out[p] = sha256(`link:${await readlink(join(dir, p))}`);
      else if (st.isDirectory()) await walk(p);
      else if (st.isFile()) out[p] = sha256(await readFile(join(dir, p)));
      else out[p] = "other";
    }
  };
  await walk("");
  return out;
}

const sameEntries = (a: Entries, b: Entries): boolean => {
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  return ka.length === kb.length && ka.every((k, n) => k === kb[n] && a[k] === b[k]);
};

/** The manifest: the version that installed the skill, and its entries' hashes. */
interface Manifest {
  readonly saveslot: string;
  readonly files: Entries;
}

async function manifestOf(dir: string): Promise<Manifest | undefined> {
  try {
    const st = await lstat(join(dir, MANIFEST));
    if (!st.isFile()) return undefined;
    const x = JSON.parse(await readFile(join(dir, MANIFEST), "utf8")) as Partial<Manifest>;
    if (typeof x.saveslot !== "string" || typeof x.files !== "object" || x.files === null)
      return undefined;
    if (!Object.values(x.files).every((h) => typeof h === "string")) return undefined;
    return { saveslot: x.saveslot, files: x.files };
  } catch {
    return undefined;
  }
}

/**
 * The skill's files as installed by this saveslot: the package's directory, with the version that
 * installs it in the description header of `SKILL.md` (06 §3.5 «Version»).
 */
export async function skillFiles(
  source: string,
  version: string,
): Promise<ReadonlyMap<string, string>> {
  const out = new Map<string, string>();
  const walk = async (rel: string): Promise<void> => {
    for (const n of (await readdir(join(source, rel))).sort()) {
      const p = rel === "" ? n : `${rel}/${n}`;
      const st = await lstat(join(source, p));
      if (st.isDirectory()) await walk(p);
      else if (st.isFile()) out.set(p, await readFile(join(source, p), "utf8"));
    }
  };
  await walk("");
  const md = out.get("SKILL.md");
  if (md === undefined) throw new Error(`no SKILL.md in ${source}`);
  out.set("SKILL.md", withVersion(md, version));
  return out;
}

/**
 * `saveslot skill --out <dir>` (06 §3.5): the files `skill install` installs, without the
 * manifest, written to `dir`, which must not exist or must be an empty directory; anything else
 * there (a file, a link, a directory with entries) is left alone and nothing is written
 * ("not_empty"). The files are rendered before anything is created, so a failed rendering leaves
 * nothing behind. A permission the file system refuses is "denied", not a failure of saveslot.
 * The hosts of `SKILL_HOSTS` read the same format and take the generic rendering, so `--host`
 * selects no layer of its own for them.
 */
export async function writeSkillOut(
  source: string,
  version: string,
  dir: string,
): Promise<readonly string[] | "not_empty" | "denied"> {
  const files = await skillFiles(source, version);
  try {
    try {
      const st = await lstat(dir);
      if (!st.isDirectory() || (await readdir(dir)).length > 0) return "not_empty";
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      await mkdir(dir, { recursive: true });
    }
    for (const [p, content] of files) {
      await mkdir(dirname(join(dir, p)), { recursive: true });
      await writeFile(join(dir, p), content, { flag: "wx" });
    }
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "EACCES" || code === "EPERM" || code === "EROFS") return "denied";
    throw e;
  }
  return [...files.keys()];
}

/** `SKILL.md` with the installing version in its header, as `metadata.saveslot-version`. */
export function withVersion(md: string, version: string): string {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(md);
  if (m === null) throw new Error("SKILL.md has no description header");
  const header = (m[1] as string)
    .split("\n")
    .filter((l) => !/^metadata:\s*$/.test(l) && !/^ {2}saveslot-version:/.test(l));
  return `---\n${[...header, "metadata:", `  saveslot-version: "${version}"`].join("\n")}\n---\n${md.slice(m[0].length)}`;
}

/** What is at the target, as installing or removing sees it. */
export type SkillState =
  | { readonly kind: "none" }
  | { readonly kind: "link" }
  | { readonly kind: "not_dir" }
  /** A directory without saveslot's manifest: the user's own skill of that name. */
  | { readonly kind: "foreign" }
  /** saveslot's, edited since it was installed (or the manifest does not match it). */
  | { readonly kind: "edited"; readonly version: string }
  | { readonly kind: "saveslot"; readonly version: string; readonly files: Entries };

export async function skillState(dir: string): Promise<SkillState> {
  let st: Awaited<ReturnType<typeof lstat>>;
  try {
    st = await lstat(dir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { kind: "none" };
    throw e;
  }
  if (st.isSymbolicLink()) return { kind: "link" };
  if (!st.isDirectory()) return { kind: "not_dir" };
  const m = await manifestOf(dir);
  if (m === undefined) return { kind: "foreign" };
  const now = await entriesOf(dir);
  return sameEntries(now, m.files)
    ? { kind: "saveslot", version: m.saveslot, files: m.files }
    : { kind: "edited", version: m.saveslot };
}

/** What `skill install` would do: write a new directory, update saveslot's, nothing, or refuse. */
export type InstallPlan =
  | {
      readonly kind: "install" | "update";
      readonly dir: string;
      readonly files: ReadonlyMap<string, string>;
      readonly from?: string;
    }
  | { readonly kind: "same"; readonly dir: string }
  | { readonly kind: "refused"; readonly dir: string; readonly why: SkillState["kind"] };

export async function planInstall(
  dir: string,
  source: string,
  version: string,
): Promise<InstallPlan> {
  return planInstallOf(dir, await skillFiles(source, version), version);
}

/** The same, for files already in hand (an official skill read from the service). */
export async function planInstallOf(
  dir: string,
  files: ReadonlyMap<string, string>,
  version: string,
): Promise<InstallPlan> {
  const state = await skillState(dir);
  if (state.kind === "none") return { kind: "install", dir, files };
  if (state.kind !== "saveslot") return { kind: "refused", dir, why: state.kind };
  const wanted = Object.fromEntries([...files].map(([p, c]) => [p, sha256(c)]));
  if (state.version === version && sameEntries(state.files, wanted)) return { kind: "same", dir };
  return { kind: "update", dir, files, from: state.version };
}

/** A temporary directory beside the skill: the new one being written, or the old one set aside. */
const SIDE = /^\.saveslot-skill-(?:new|old)-(\d+)-[0-9a-f]{12}$/;

/** A temporary directory's name, with this process's ID so a crash's can be told from a live one. */
const sideName = (kind: "new" | "old"): string =>
  `.saveslot-skill-${kind}-${process.pid}-${randomBytes(6).toString("hex")}`;

/**
 * Removes the temporary directories beside the skill that a process no longer running left (a
 * crash): each holds a `SKILL.md` named saveslot, which a host would read as a second skill. One
 * that cannot be removed (another user's, say) does not stop the command; the next run tries again.
 */
async function clearSides(parent: string): Promise<void> {
  const names = await readdir(parent).catch(() => [] as string[]);
  for (const n of names) {
    const m = SIDE.exec(n);
    if (m === null || !processGone(Number(m[1]))) continue;
    const st = await lstat(join(parent, n)).catch(() => undefined);
    if (st?.isDirectory())
      await rm(join(parent, n), { recursive: true, force: true }).catch(() => {});
  }
}

/** Thrown when the directory changed between the plan and the rename: nothing replaced. */
export class SkillChanged extends Error {
  readonly why: SkillState["kind"];
  constructor(why: SkillState["kind"]) {
    super(`the skill directory changed: ${why}`);
    this.why = why;
  }
}

/** Installs or updates as planned: the old directory or the new one is left, never half of each. */
export async function applyInstall(
  plan: Extract<InstallPlan, { kind: "install" | "update" }>,
  version: string,
): Promise<void> {
  const parent = dirname(plan.dir);
  await mkdir(parent, { recursive: true });
  await clearSides(parent);
  const fresh = join(parent, sideName("new"));
  const aside = join(parent, sideName("old"));
  try {
    await mkdir(fresh);
    const hashes: Record<string, string> = {};
    for (const [p, content] of plan.files) {
      await mkdir(dirname(join(fresh, p)), { recursive: true });
      await writeFile(join(fresh, p), content, { flag: "wx" });
      hashes[p] = sha256(content);
    }
    const manifest: Manifest = { saveslot: version, files: hashes };
    await writeFile(join(fresh, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`, {
      flag: "wx",
    });
    let moved = false;
    if (plan.kind === "update") {
      // Checked again just before the first rename: an edit since the plan is not replaced.
      const state = await skillState(plan.dir);
      if (state.kind !== "saveslot") throw new SkillChanged(state.kind);
      await rename(plan.dir, aside);
      moved = true;
    } else {
      const state = await skillState(plan.dir);
      if (state.kind !== "none") throw new SkillChanged(state.kind);
    }
    try {
      await rename(fresh, plan.dir);
    } catch (e) {
      if (moved) await rename(aside, plan.dir);
      throw e;
    }
    if (moved) await rm(aside, { recursive: true, force: true });
  } finally {
    await rm(fresh, { recursive: true, force: true }).catch(() => {});
  }
}

/** What `skill uninstall` would do: remove saveslot's directory, nothing, or refuse. */
export type UninstallPlan =
  | { readonly kind: "remove"; readonly dir: string; readonly files: readonly string[] }
  | { readonly kind: "none"; readonly dir: string }
  | { readonly kind: "refused"; readonly dir: string; readonly why: SkillState["kind"] };

export async function planUninstall(dir: string, force: boolean): Promise<UninstallPlan> {
  const state = await skillState(dir);
  if (state.kind === "none") return { kind: "none", dir };
  if (state.kind === "saveslot" || (state.kind === "edited" && force))
    return { kind: "remove", dir, files: Object.keys(await entriesOf(dir)).sort() };
  return { kind: "refused", dir, why: state.kind };
}

/** Removes the directory as planned, checked again first; links in it are removed, not followed. */
export async function applyUninstall(
  plan: Extract<UninstallPlan, { kind: "remove" }>,
  force: boolean,
): Promise<void> {
  const state = await skillState(plan.dir);
  if (!(state.kind === "saveslot" || (state.kind === "edited" && force)))
    throw new SkillChanged(state.kind);
  await clearSides(dirname(plan.dir));
  const aside = join(dirname(plan.dir), sideName("old"));
  await rename(plan.dir, aside);
  await rm(aside, { recursive: true, force: true });
}

/** Whether version `a` is older than `b` (`x.y.z`, a pre-release older than its release). */
export function olderThan(a: string, b: string): boolean {
  const parse = (v: string) => {
    const [core = "", pre] = v.split("-", 2);
    return { nums: core.split(".").map((x) => Number.parseInt(x, 10) || 0), pre };
  };
  const x = parse(a);
  const y = parse(b);
  for (let k = 0; k < 3; k++) {
    const d = (x.nums[k] ?? 0) - (y.nums[k] ?? 0);
    if (d !== 0) return d < 0;
  }
  if (x.pre === y.pre) return false;
  if (x.pre === undefined) return false;
  if (y.pre === undefined) return true;
  // Pre-release identifiers compare one by one, numbers as numbers (semver §11).
  const xs = x.pre.split(".");
  const ys = y.pre.split(".");
  for (let k = 0; k < Math.min(xs.length, ys.length); k++) {
    const p = xs[k] as string;
    const q = ys[k] as string;
    if (p === q) continue;
    const pn = /^\d+$/.test(p);
    const qn = /^\d+$/.test(q);
    if (pn && qn) return Number(p) < Number(q);
    if (pn !== qn) return pn;
    return p < q;
  }
  return xs.length < ys.length;
}

/** Each host's installed skill older than `version`: the host, its directory, its version. */
export async function olderSkills(
  env: Env,
  version: string,
): Promise<{ readonly host: SkillHost; readonly dir: string; readonly version: string }[]> {
  const out: { host: SkillHost; dir: string; version: string }[] = [];
  for (const host of SKILL_HOSTS) {
    const dir = skillTarget(host, env);
    if (dir === undefined) continue;
    const st = await lstat(dir).catch(() => undefined);
    if (st === undefined || !st.isDirectory()) continue;
    const m = await manifestOf(dir).catch(() => undefined);
    if (m !== undefined && olderThan(m.saveslot, version))
      out.push({ host, dir, version: m.saveslot });
  }
  return out;
}

/** The hint `status` and `doctor` give for each installed skill older than this saveslot. */
export async function skillHints(env: Env, version: string): Promise<string[]> {
  return (await olderSkills(env, version)).map((x) =>
    TEXTS.skillOlder(x.host, x.dir, x.version, version),
  );
}
