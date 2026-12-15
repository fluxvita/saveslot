// The `## saveslot` section of a host's user-level instruction file (06-cli §3.4 «Finishing a
// connection»): where it is for each host the CLI can write for, how the section is found in the
// file, and how it is written and removed. Only that section is touched; the rest of the file stays
// as it is, byte for byte.
//
// - The section runs from its heading to the next heading of the same or a higher level (`#`,
//   `##`), or the end of the file; a deeper heading belongs to it, and a `#` inside a fenced code
//   block is not a heading.
// - What saveslot last wrote to each file is kept in a record under the home (the path, the hash of
//   the section, and its text, to show the difference when the file's section is not it). A section
//   that differs from the record, or one with no record, is the user's: the consent shows it whole as
//   what would be replaced, and `snippet --remove` leaves it.
// - A write goes to a temporary file in the same directory, then is renamed over the file; a path
//   that is a symbolic link has the file it points to written. Just before the write the file is
//   read again: when it changed since it was shown, nothing is written.
//
// Paths come from the environment handed in (`HOME`, `CODEX_HOME`), never from the process's own.

import { createHash, randomBytes } from "node:crypto";
import {
  chmod,
  lstat,
  mkdir,
  readFile,
  realpath,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";

/** The hosts whose user-level instruction file the CLI writes (06 §3.4, "Can the CLI write it"). */
export const WRITABLE_HOSTS = ["claude-code", "codex"] as const;
export type WritableHost = (typeof WRITABLE_HOSTS)[number];
export const isWritableHost = (h: string): h is WritableHost =>
  (WRITABLE_HOSTS as readonly string[]).includes(h);

type Env = Readonly<Record<string, string | undefined>>;

/** An absolute directory a variable names, or undefined when it is unset, empty or relative. */
function dirOf(env: Env, key: string): string | undefined {
  const v = env[key];
  return v !== undefined && v !== "" && isAbsolute(v) ? v : undefined;
}

/** The user's home directory, `$HOME`, when it is set and absolute. */
export const userHome = (env: Env): string | undefined => dirOf(env, "HOME");

/** Codex's home: `$CODEX_HOME`, or `~/.codex` when it is not set. */
export function codexHome(env: Env): string | undefined {
  const home = dirOf(env, "HOME");
  return dirOf(env, "CODEX_HOME") ?? (home !== undefined ? join(home, ".codex") : undefined);
}

/** The host's user-level instruction file (06 §3.4's host table); undefined without a home. */
export function hostFilePath(host: WritableHost, env: Env): string | undefined {
  if (host === "codex") {
    const c = codexHome(env);
    return c !== undefined ? join(c, "AGENTS.md") : undefined;
  }
  const home = dirOf(env, "HOME");
  return home !== undefined ? join(home, ".claude", "CLAUDE.md") : undefined;
}

// --- the section in a file's text ------------------------------------------------------------------

const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+|$)/;
const SAVESLOT = /^ {0,3}##[ \t]+saveslot(?:[ \t]+#+)?[ \t]*$/i;
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;

/** The lines of a text, without the line ends; and the line end it uses. */
function linesOf(text: string): { readonly lines: string[]; readonly eol: string } {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  if (lines.at(-1) === "") lines.pop();
  return { lines, eol };
}

/**
 * The first `## saveslot` section among `lines`: its first line and the line after its last;
 * undefined when there is none. Headings inside fenced code blocks are not headings.
 */
export function sectionRange(
  lines: readonly string[],
): { readonly start: number; readonly end: number } | undefined {
  let fence: { readonly ch: string; readonly len: number } | undefined;
  let start: number | undefined;
  for (let k = 0; k < lines.length; k++) {
    const line = lines[k] as string;
    if (fence !== undefined) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (close !== null && close[1]?.[0] === fence.ch && (close[1]?.length ?? 0) >= fence.len)
        fence = undefined;
      continue;
    }
    const open = FENCE_OPEN.exec(line);
    // A backtick fence's info string cannot hold a backtick (CommonMark).
    if (open !== null && (open[1]?.[0] === "~" || !line.slice(open[0].length).includes("`"))) {
      fence = { ch: open[1]?.[0] as string, len: open[1]?.length as number };
      continue;
    }
    if (start === undefined) {
      if (SAVESLOT.test(line)) start = k;
      continue;
    }
    const h = HEADING.exec(line);
    if (h !== null && (h[1]?.length ?? 0) <= 2) return { start, end: k };
  }
  return start !== undefined ? { start, end: lines.length } : undefined;
}

/** A section's text as compared and hashed: its lines joined by `\n`, no blank lines at its end. */
const normal = (lines: readonly string[]): string => {
  const xs = [...lines];
  while (xs.length > 0 && (xs.at(-1) as string).trim() === "") xs.pop();
  return xs.join("\n");
};

/** The text of the file's `## saveslot` section, or undefined when it has none. */
export function sectionOf(text: string): string | undefined {
  const { lines } = linesOf(text);
  const r = sectionRange(lines);
  return r === undefined ? undefined : normal(lines.slice(r.start, r.end));
}

/** The file's text with its `## saveslot` section replaced by `section`, or it added at the end. */
export function withSection(text: string, section: string): string {
  const { lines, eol } = linesOf(text);
  const mine = section.split("\n");
  const r = sectionRange(lines);
  let out: string[];
  if (r === undefined) {
    const before = [...lines];
    while (before.length > 0 && (before.at(-1) as string).trim() === "") before.pop();
    out = before.length > 0 ? [...before, "", ...mine] : mine;
  } else {
    const after = lines.slice(r.end);
    // The blank lines that ended the old section stay between the new one and what follows.
    const kept = lines.slice(r.start, r.end);
    let blanks = 0;
    while (blanks < kept.length && (kept[kept.length - 1 - blanks] as string).trim() === "")
      blanks++;
    out = [
      ...lines.slice(0, r.start),
      ...mine,
      ...(after.length > 0 ? Array(Math.max(blanks, 1)).fill("") : []),
      ...after,
    ];
  }
  return `${out.join(eol)}${eol}`;
}

/** The file's text without its `## saveslot` section (and the blank lines that ended it). */
export function withoutSection(text: string): string {
  const { lines, eol } = linesOf(text);
  const r = sectionRange(lines);
  if (r === undefined) return text;
  const before = lines.slice(0, r.start);
  const after = lines.slice(r.end);
  while (before.length > 0 && (before.at(-1) as string).trim() === "" && after.length === 0)
    before.pop();
  const out = [...before, ...after];
  return out.length === 0 ? "" : `${out.join(eol)}${eol}`;
}

export const hashOf = (text: string): string => createHash("sha256").update(text).digest("hex");

// --- the record of what saveslot wrote ----------------------------------------------------------

/** What saveslot last wrote to one file: the section's hash, and its text. */
interface Written {
  readonly sha256: string;
  readonly text: string;
}

/** The record under the home (06 §3.4): by the file's path, what saveslot last wrote there. */
export const recordPath = (home: string): string => join(home, "host-files.json");

async function readRecord(home: string): Promise<Record<string, Written>> {
  let raw: string;
  try {
    raw = await readFile(recordPath(home), "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw e;
  }
  const x = JSON.parse(raw) as { files?: Record<string, Written> };
  const files = x.files ?? {};
  // Only entries of the shape written here count; any other is as if there were no record.
  return Object.fromEntries(
    Object.entries(files).filter(
      ([, w]) =>
        typeof w === "object" &&
        w !== null &&
        typeof w.sha256 === "string" &&
        typeof w.text === "string" &&
        hashOf(w.text) === w.sha256,
    ),
  );
}

async function writeRecord(home: string, files: Record<string, Written>): Promise<void> {
  await mkdir(home, { recursive: true, mode: 0o700 });
  await writeAtomic(recordPath(home), `${JSON.stringify({ files }, null, 2)}\n`, 0o600);
}

/** Writes `content` to a temporary file beside `path`, then renames it over `path`. */
export async function writeAtomic(path: string, content: string, mode: number): Promise<void> {
  const dir = dirname(path);
  await mkdir(dir, { recursive: true });
  const tmp = join(dir, `.saveslot-${process.pid}-${randomBytes(6).toString("hex")}.tmp`);
  try {
    await writeFile(tmp, content, { encoding: "utf8", mode, flag: "wx" });
    await chmod(tmp, mode);
    await rename(tmp, path);
  } catch (e) {
    await unlink(tmp).catch(() => {});
    throw e;
  }
}

// --- planning and writing ------------------------------------------------------------------------

/** The file as it is now: where a write goes (a link's target), its text, its mode. */
type FileNow =
  | { readonly kind: "missing"; readonly target: string }
  | { readonly kind: "file"; readonly target: string; readonly text: string; readonly mode: number }
  | { readonly kind: "unusable"; readonly reason: string };

async function fileNow(path: string): Promise<FileNow> {
  let target = path;
  try {
    if ((await lstat(path)).isSymbolicLink()) target = await realpath(path);
    const st = await stat(target);
    if (!st.isFile()) return { kind: "unusable", reason: "not a regular file" };
    return { kind: "file", target, text: await readFile(target, "utf8"), mode: st.mode & 0o777 };
  } catch (e) {
    const x = e as NodeJS.ErrnoException;
    // A missing file is made; a link pointing nowhere is not followed somewhere new.
    if (x.code === "ENOENT" && target === path) {
      const isLink = await lstat(path).then(
        (s) => s.isSymbolicLink(),
        () => false,
      );
      if (!isLink) return { kind: "missing", target };
    }
    return { kind: "unusable", reason: x.code ?? x.message };
  }
}

/**
 * What writing the section to a host's file would do (06 §3.4), shown in the consent:
 * - `same`: the file has this section already; nothing to write.
 * - `write`: the section goes in; `replaces` is the section it replaces, `own` when it is the user's
 *   (not what saveslot last wrote, or written with no record), so it is shown whole.
 * - `unusable`: the file cannot be read as a file; the text is printed instead.
 */
export type HostFilePlan =
  | { readonly kind: "same"; readonly path: string }
  | {
      readonly kind: "write";
      readonly path: string;
      readonly section: string;
      readonly create: boolean;
      readonly replaces?: { readonly text: string; readonly own: boolean };
      /** The file as it was read (undefined: missing), to see that it did not change since. */
      readonly before: string | undefined;
    }
  | { readonly kind: "unusable"; readonly path: string; readonly reason: string };

export async function planHostFile(
  home: string,
  path: string,
  section: string,
): Promise<HostFilePlan> {
  const now = await fileNow(path);
  if (now.kind === "unusable") return { kind: "unusable", path, reason: now.reason };
  const before = now.kind === "file" ? now.text : undefined;
  const existing = before !== undefined ? sectionOf(before) : undefined;
  if (existing === section) return { kind: "same", path };
  const record = await readRecord(home).catch(() => ({}) as Record<string, Written>);
  const last = record[path];
  return {
    kind: "write",
    path,
    section,
    create: now.kind === "missing",
    ...(existing !== undefined
      ? {
          replaces: { text: existing, own: last === undefined || last.sha256 !== hashOf(existing) },
        }
      : {}),
    before,
  };
}

/** The outcome of a write or a removal: done, or why not (the text is printed instead). */
export type FileOutcome = { readonly ok: true } | { readonly ok: false; readonly reason: string };

const failure = (e: unknown): FileOutcome => {
  const x = e as NodeJS.ErrnoException;
  return { ok: false, reason: x.code ?? x.message };
};

/** Writes the section as planned, and records it; the file changed since the plan: not written. */
export async function applyHostFile(
  home: string,
  plan: Extract<HostFilePlan, { kind: "write" }>,
): Promise<FileOutcome> {
  try {
    const now = await fileNow(plan.path);
    if (now.kind === "unusable") return { ok: false, reason: now.reason };
    const text = now.kind === "file" ? now.text : undefined;
    if (text !== plan.before) return { ok: false, reason: "changed" };
    await writeAtomic(
      now.target,
      withSection(text ?? "", plan.section),
      now.kind === "file" ? now.mode : 0o644,
    );
    const record = await readRecord(home).catch(() => ({}) as Record<string, Written>);
    await writeRecord(home, {
      ...record,
      [plan.path]: { sha256: hashOf(plan.section), text: plan.section },
    });
    return { ok: true };
  } catch (e) {
    return failure(e);
  }
}

/**
 * What `snippet --remove` would do (06 §3.4): `none`, no section; `remove`, the section is what
 * saveslot last wrote; `differs`, it is not (`last` what saveslot wrote, if it has a record), and it
 * is left; `unusable`, the file cannot be read as a file.
 */
export type RemovePlan =
  | { readonly kind: "none"; readonly path: string }
  | {
      readonly kind: "remove";
      readonly path: string;
      readonly section: string;
      readonly before: string;
    }
  | {
      readonly kind: "differs";
      readonly path: string;
      readonly section: string;
      readonly last: string | undefined;
    }
  | { readonly kind: "unusable"; readonly path: string; readonly reason: string };

export async function planRemove(home: string, path: string): Promise<RemovePlan> {
  const now = await fileNow(path);
  if (now.kind === "unusable") return { kind: "unusable", path, reason: now.reason };
  if (now.kind === "missing") return { kind: "none", path };
  const section = sectionOf(now.text);
  if (section === undefined) return { kind: "none", path };
  const last = (await readRecord(home).catch(() => ({}) as Record<string, Written>))[path];
  return last !== undefined && last.sha256 === hashOf(section)
    ? { kind: "remove", path, section, before: now.text }
    : { kind: "differs", path, section, last: last?.text };
}

export async function applyRemove(
  home: string,
  plan: Extract<RemovePlan, { kind: "remove" }>,
): Promise<FileOutcome> {
  try {
    const now = await fileNow(plan.path);
    if (now.kind !== "file")
      return { ok: false, reason: now.kind === "unusable" ? now.reason : "ENOENT" };
    if (now.text !== plan.before) return { ok: false, reason: "changed" };
    await writeAtomic(now.target, withoutSection(now.text), now.mode);
    const { [plan.path]: _, ...rest } = await readRecord(home).catch(
      () => ({}) as Record<string, Written>,
    );
    await writeRecord(home, rest);
    return { ok: true };
  } catch (e) {
    return failure(e);
  }
}

/** The lines of a difference between two texts: `-` only in `from`, `+` only in `to`. */
export function lineDiff(from: string, to: string): string[] {
  const a = from.split("\n");
  const b = to.split("\n");
  // The longest common subsequence, by lines.
  const m = a.length;
  const n = b.length;
  const l: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--)
    for (let j = n - 1; j >= 0; j--)
      (l[i] as number[])[j] =
        a[i] === b[j]
          ? ((l[i + 1] as number[])[j + 1] as number) + 1
          : Math.max((l[i + 1] as number[])[j] as number, (l[i] as number[])[j + 1] as number);
  const out: string[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push(`  ${a[i]}`);
      i++;
      j++;
    } else if (((l[i + 1] as number[])[j] as number) >= ((l[i] as number[])[j + 1] as number)) {
      out.push(`- ${a[i++]}`);
    } else out.push(`+ ${b[j++]}`);
  }
  while (i < m) out.push(`- ${a[i++]}`);
  while (j < n) out.push(`+ ${b[j++]}`);
  return out;
}
