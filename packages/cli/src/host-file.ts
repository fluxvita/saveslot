// The `## saveslot` section of a host's user-level instruction file (06-cli §3.4 «Finishing a
// connection»): where it is for each host the CLI can write for, how the section is found in the
// file, and how it is written and removed. Only that section is touched; the rest of the file stays
// as it is, byte for byte.
//
// - The section runs from its heading to the next heading of the same or a higher level (`#`,
//   `##`, or a setext heading), the start of an HTML block (CommonMark's), or the end of the file; a deeper heading
//   belongs to it, a `#` inside a fenced code block is not a heading, and a fence never closed is
//   read as text. The section is spliced in at its offsets: the bytes before and after it are never
//   rewritten, and a file that is not UTF-8 or is read-only is not written at all.
// - What saveslot last wrote to each file is kept in a record under the home (the path with its
//   links resolved, the hash of the section, and its text, to show the difference when the file's
//   section is not it). A section
//   that differs from the record, or one with no record, is the user's: the consent shows it whole as
//   what would be replaced, and `snippet --remove` leaves it.
// - The record is written before the file and again after it, so a write stopped between the two
//   never leaves saveslot's section unknown to the record.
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
  readdir,
  readFile,
  realpath,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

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

/**
 * `$CODEX_HOME` when it is set but not an absolute path: it is ignored (Codex's home is then
 * `~/.codex`), and the commands that use it say so.
 */
export function codexHomeIgnored(env: Env): string | undefined {
  const v = env["CODEX_HOME"];
  return v !== undefined && v !== "" && !isAbsolute(v) ? v : undefined;
}

/** Codex's home: `$CODEX_HOME`, or `~/.codex` when it is not set (or not absolute). */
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
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
/** A setext heading's underline (`===` level 1, `---` level 2), under a line of paragraph text. */
const SETEXT = /^ {0,3}(?:=+|-+)[ \t]*$/;
/**
 * The start of an HTML block of CommonMark's types 1 to 6, which may interrupt a paragraph; saveslot
 * writes none, so one is the user's text.
 */
const HTML_BLOCK =
  /^ {0,3}(?:<(?:script|pre|style|textarea)(?:[ \t>]|$)|<!--|<\?|<![A-Za-z]|<!\[CDATA\[|<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:[ \t]|\/?>|$))/i;
/**
 * The start of an HTML block of CommonMark's type 7: a line holding one whole open or closing tag
 * and nothing else. It does not interrupt a paragraph; an autolink (`<https://…>`) is not one.
 */
const HTML_TAG_LINE =
  /^ {0,3}(?:<[A-Za-z][A-Za-z0-9-]*(?:[ \t]+[A-Za-z_:][A-Za-z0-9_.:-]*(?:[ \t]*=[ \t]*(?:[^ \t"'=<>`]+|'[^']*'|"[^"]*"))?)*[ \t]*\/?>|<\/[A-Za-z][A-Za-z0-9-]*[ \t]*>)[ \t]*$/;
/** A thematic break: it ends a paragraph, a list item and a block quote (CommonMark). */
const THEMATIC = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
/** A list item's first line: text under it is in the item, not a paragraph. */
const LIST_ITEM = /^ {0,3}(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/;
/** A block quote's line: text under it, up to a blank line, is in the quote, not a paragraph. */
const QUOTE = /^ {0,3}>/;
const BLANK = /^[ \t]*$/;

/** One line of a text: its text without the line end, where it starts, and where the next starts. */
interface Line {
  readonly text: string;
  readonly start: number;
  readonly next: number;
}

/**
 * The lines of a text, each with its offsets; a line ends at `\r\n`, `\n` or a lone `\r`. A byte
 * order mark before the first line is not part of it. The text is never rebuilt from these: what is
 * outside the section is kept as it is in the file.
 */
function linesOf(text: string): Line[] {
  const out: Line[] = [];
  let at = text.startsWith("\uFEFF") ? 1 : 0;
  const re = /\r\n|\n|\r/g;
  re.lastIndex = at;
  for (let m = re.exec(text); m !== null; m = re.exec(text)) {
    out.push({ text: text.slice(at, m.index), start: at, next: m.index + m[0].length });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at), start: at, next: text.length });
  return out;
}

/** The line end a text uses (its first), for the lines saveslot writes into it. */
const eolOf = (text: string): string => /\r\n|\n|\r/.exec(text)?.[0] ?? "\n";

/**
 * The first `## saveslot` section among `lines`: its first line and the line after its last;
 * undefined when there is none. It ends at the next heading of level 1 or 2 (ATX, or setext: the
 * first line of its paragraph is where it ends) or the start of an HTML block; a thematic break ends a
 * paragraph, a list item and a block quote. This follows CommonMark approximately, not exactly. Headings inside fenced code blocks are not
 * headings; a fence never closed (which would run to the end of the file) is read as text, so a
 * section after it is still found.
 */
export function sectionRange(
  lines: readonly { readonly text: string }[],
): { readonly start: number; readonly end: number } | undefined {
  const plain = new Set<number>();
  for (;;) {
    const r = scan(lines, plain);
    if (r.unclosed === undefined || r.range !== undefined) return r.range;
    plain.add(r.unclosed);
  }
}

function scan(
  lines: readonly { readonly text: string }[],
  plain: ReadonlySet<number>,
): {
  readonly range: { readonly start: number; readonly end: number } | undefined;
  readonly unclosed: number | undefined;
} {
  let fence: { readonly ch: string; readonly len: number; readonly at: number } | undefined;
  let start: number | undefined;
  // Whether the line before is paragraph text at the top level, which a setext underline makes a
  // heading; and whether it is text at all (in a list item or a quote too), which a type 7 HTML block
  // does not interrupt.
  let para = false;
  let text = false;
  // The paragraph's first line: a setext heading is the whole paragraph above its underline.
  let paraFrom = 0;
  // Whether the lines are in a list item or a block quote: there, `---` under text is a rule.
  let list = false;
  let quote = false;
  let blankBefore = false;
  for (let k = 0; k < lines.length; k++) {
    const line = (lines[k] as { readonly text: string }).text;
    if (fence !== undefined) {
      const close = FENCE_CLOSE.exec(line);
      if (close !== null && close[1]?.[0] === fence.ch && (close[1]?.length ?? 0) >= fence.len)
        fence = undefined;
      continue;
    }
    const open = plain.has(k) ? null : FENCE_OPEN.exec(line);
    // A backtick fence's info string cannot hold a backtick (CommonMark).
    if (open !== null && (open[1]?.[0] === "~" || !line.slice(open[0].length).includes("`"))) {
      fence = { ch: open[1]?.[0] as string, len: open[1]?.length as number, at: k };
      para = text = list = quote = blankBefore = false;
      continue;
    }
    if (start === undefined) {
      if (SAVESLOT.test(line)) start = k;
      para = text = list = quote = blankBefore = false;
      continue;
    }
    const h = HEADING.exec(line);
    if (h !== null && (h[1]?.length ?? 0) <= 2)
      return { range: { start, end: k }, unclosed: undefined };
    if (para && SETEXT.test(line)) return { range: { start, end: paraFrom }, unclosed: undefined };
    if (HTML_BLOCK.test(line) || (!text && HTML_TAG_LINE.test(line)))
      return { range: { start, end: k }, unclosed: undefined };
    if (BLANK.test(line)) {
      // A blank line ends a block quote (CommonMark); a list item goes on past it.
      para = text = quote = false;
      blankBefore = true;
      continue;
    }
    if (THEMATIC.test(line)) {
      para = text = list = quote = blankBefore = false;
      continue;
    }
    if (h !== null) list = quote = false;
    else if (QUOTE.test(line)) quote = true;
    else if (LIST_ITEM.test(line)) list = true;
    // Text under an item stays in it, lazily or indented after a blank line; else the item ends.
    else if (list && blankBefore && !/^(?: {2,}|\t)/.test(line)) list = false;
    blankBefore = false;
    text = h === null;
    const wasPara = para;
    para = text && !list && !quote && !/^ {4}/.test(line);
    if (para && !wasPara) paraFrom = k;
  }
  return {
    range: start !== undefined ? { start, end: lines.length } : undefined,
    unclosed: start === undefined ? fence?.at : undefined,
  };
}

/** A section's text as compared and hashed: its lines joined by `\n`, no blank lines at its end. */
const normal = (lines: readonly Line[]): string => {
  const xs = lines.map((l) => l.text);
  while (xs.length > 0 && BLANK.test(xs.at(-1) as string)) xs.pop();
  return xs.join("\n");
};

/** Where the file's section is: its lines, and the offsets of its first byte and the byte after it. */
function located(text: string) {
  const lines = linesOf(text);
  const r = sectionRange(lines);
  if (r === undefined) return undefined;
  const from = (lines[r.start] as Line).start;
  const to = r.end < lines.length ? (lines[r.end] as Line).start : text.length;
  return { lines: lines.slice(r.start, r.end), from, to, last: r.end === lines.length };
}

/** The text of the file's `## saveslot` section, or undefined when it has none. */
export function sectionOf(text: string): string | undefined {
  const at = located(text);
  return at === undefined ? undefined : normal(at.lines);
}

/**
 * The file's text with its `## saveslot` section replaced by `section`, or it added at the end after
 * one blank line. Only the section's own bytes change: the text before and after it is kept as it is
 * (line ends, a byte order mark, every other byte); the section is written with the file's line end.
 */
export const withSection = (text: string, section: string): string => placed(text, section).text;

/**
 * As `withSection`, with the line ends added before the section when it is added at the end (the
 * end of the file's last line, when it had none, and the blank line), so that a removal can take
 * exactly those away again; "" when the section replaces one in place.
 */
export function placed(
  text: string,
  section: string,
): { readonly text: string; readonly lead: string } {
  const eol = eolOf(text);
  const mine = section.split("\n").join(eol) + eol;
  const at = located(text);
  if (at === undefined) {
    if (linesOf(text).length === 0) return { text: text + mine, lead: "" };
    const lead = (/[\r\n]$/.test(text) ? "" : eol) + eol;
    return { text: text + lead + mine, lead };
  }
  // The blank lines that ended the old section stay between the new one and what follows.
  let blanks = 0;
  while (
    blanks < at.lines.length &&
    BLANK.test((at.lines[at.lines.length - 1 - blanks] as Line).text)
  )
    blanks++;
  const gap = at.last ? "" : eol.repeat(Math.max(blanks, 1));
  return { text: text.slice(0, at.from) + mine + gap + text.slice(at.to), lead: "" };
}

/**
 * The file's text without its `## saveslot` section. When the section is still the last thing in the
 * file and the line before it is still an empty line, `lead` (the line ends `placed` added before it)
 * goes too, so the file is as it was before the section was added; nothing else outside it changes.
 */
export function withoutSection(text: string, lead = ""): string {
  const at = located(text);
  if (at === undefined) return text;
  const head = text.slice(0, at.from);
  const from =
    at.last && lead !== "" && head.endsWith(lead) && emptyLineBefore(head)
      ? at.from - lead.length
      : at.from;
  return text.slice(0, from) + text.slice(at.to);
}

/**
 * Whether the line before the section (`head` is the text before it) is an empty line: `lead` ends
 * with the blank line `placed` added, and only while it is still there is `lead` taken away.
 */
function emptyLineBefore(head: string): boolean {
  const body = head.slice(0, head.length - (head.endsWith("\r\n") ? 2 : 1));
  return body === "" || body === "\uFEFF" || /[\r\n]$/.test(body);
}

export const hashOf = (text: string): string => createHash("sha256").update(text).digest("hex");

// --- the record of what saveslot wrote ----------------------------------------------------------

/**
 * What saveslot last wrote to one file: the section's hash, and its text. While a write is under way
 * the section it replaces, when that was saveslot's, is kept as `prior`: the record is written before
 * the file, so a write stopped between the two leaves a section the record still knows.
 */
interface Written {
  readonly sha256: string;
  readonly text: string;
  readonly prior?: { readonly sha256: string; readonly text: string };
  /** The line ends added before the section when it was added at the end of the file. */
  readonly lead?: string;
}

const LEAD = /^(?:\r\n|\n|\r)*$/;

const valid = (w: unknown): w is { sha256: string; text: string } =>
  typeof w === "object" &&
  w !== null &&
  typeof (w as Written).sha256 === "string" &&
  typeof (w as Written).text === "string" &&
  hashOf((w as Written).text) === (w as Written).sha256;

/** Whether `section` is what the record says saveslot wrote (or, mid-write, what it replaced). */
const isSaveslots = (w: Written | undefined, section: string): boolean => {
  const h = hashOf(section);
  return w !== undefined && (w.sha256 === h || w.prior?.sha256 === h);
};

/** The record under the home (06 §3.4): by the file's path, what saveslot last wrote there. */
export const recordPath = (home: string): string => join(home, "host-files.json");

/**
 * The key of a file in the record: its path with every link resolved, so that two hosts whose files
 * link to one file share its entry. While the file or its directories do not exist yet, the nearest
 * existing ancestor is resolved and the rest kept as given: the key is then the same before the
 * write creates them and after. A path that cannot be resolved for another reason (a directory
 * that cannot be searched, a loop of links) throws: a key taken from the unresolved path would
 * differ from the one taken once it resolves, so the file is not written or removed by it.
 */
async function keyOf(path: string): Promise<string> {
  const rest: string[] = [];
  let at = resolve(path);
  for (;;) {
    try {
      return join(await realpath(at), ...rest);
    } catch (e) {
      const up = dirname(at);
      if (up === at || (e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      rest.unshift(basename(at));
      at = up;
    }
  }
}

/** The file's key, or why it cannot be taken, as a plan's `unusable` reason. */
async function keyOrReason(path: string): Promise<{ key: string } | { reason: string }> {
  try {
    return { key: await keyOf(path) };
  } catch (e) {
    const x = e as NodeJS.ErrnoException;
    return { reason: x.code ?? x.message };
  }
}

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
    Object.entries(files)
      .filter(([, w]) => valid(w))
      .map(([k, w]) => [
        k,
        {
          sha256: w.sha256,
          text: w.text,
          ...(valid(w.prior) ? { prior: { sha256: w.prior.sha256, text: w.prior.text } } : {}),
          ...(typeof w.lead === "string" && w.lead !== "" && LEAD.test(w.lead)
            ? { lead: w.lead }
            : {}),
        },
      ]),
  );
}

async function writeRecord(home: string, files: Record<string, Written>): Promise<void> {
  await mkdir(home, { recursive: true, mode: 0o700 });
  await writeAtomic(recordPath(home), `${JSON.stringify({ files }, null, 2)}\n`, 0o600);
}

/** Whether no process has the ID `pid` now (another user's counts as there). */
export function processGone(pid: number): boolean {
  if (pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ESRCH";
  }
}

/** A temporary file of `writeAtomic`, with the ID of the process that made it. */
const TEMP = /^\.saveslot-(\d+)-[0-9a-f]{12}\.tmp$/;

/** Removes the temporary files in `dir` that a process no longer running left (a crash). */
async function clearTemps(dir: string): Promise<void> {
  const names = await readdir(dir).catch(() => [] as string[]);
  for (const n of names) {
    const m = TEMP.exec(n);
    if (m !== null && processGone(Number(m[1]))) await unlink(join(dir, n)).catch(() => {});
  }
}

/**
 * Writes `content` to a temporary file beside `path`, then renames it over `path`; `mode` is the
 * file's permission bits, or none for a new file, which takes what the umask leaves. The rename gives
 * the file a new inode: extended attributes and ACLs are not carried over, and a hard link to the old
 * file keeps the old text (06 §3.4). Temporary files a crashed write left beside it are removed.
 */
export async function writeAtomic(
  path: string,
  content: string,
  mode: number | undefined,
): Promise<void> {
  const dir = dirname(path);
  await mkdir(dir, { recursive: true });
  await clearTemps(dir);
  const tmp = join(dir, `.saveslot-${process.pid}-${randomBytes(6).toString("hex")}.tmp`);
  try {
    await writeFile(tmp, content, { encoding: "utf8", mode: mode ?? 0o666, flag: "wx" });
    if (mode !== undefined) await chmod(tmp, mode);
    await rename(tmp, path);
  } catch (e) {
    await unlink(tmp).catch(() => {});
    throw e;
  }
}

// --- planning and writing ------------------------------------------------------------------------

const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/**
 * The file as it is now: where a write goes (a link's target), its text, its mode. A file that is not
 * UTF-8, or that no one may write (the user made it read-only), cannot be used: its text is printed
 * instead, and it is left as it is.
 */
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
    if ((st.mode & 0o222) === 0) return { kind: "unusable", reason: "read-only" };
    let text: string;
    try {
      text = UTF8.decode(await readFile(target));
    } catch (e) {
      if (e instanceof TypeError) return { kind: "unusable", reason: "not UTF-8" };
      throw e;
    }
    return { kind: "file", target, text, mode: st.mode & 0o777 };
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
  const k = await keyOrReason(path);
  if ("reason" in k) return { kind: "unusable", path, reason: k.reason };
  const record = await readRecord(home).catch(() => ({}) as Record<string, Written>);
  const last = record[k.key];
  return {
    kind: "write",
    path,
    section,
    create: now.kind === "missing",
    ...(existing !== undefined
      ? {
          replaces: { text: existing, own: !isSaveslots(last, existing) },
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
    const record = await readRecord(home).catch(() => ({}) as Record<string, Written>);
    const key = await keyOf(plan.path);
    const old = plan.replaces !== undefined && !plan.replaces.own ? record[key] : undefined;
    const next = placed(text ?? "", plan.section);
    // Added at the end: what was added before it; replacing a section, what was added when saveslot
    // first wrote it, even when the user changed it since (a removal checks the blank line is there).
    const lead = plan.replaces === undefined ? next.lead : (record[key]?.lead ?? "");
    const mine: Written = {
      sha256: hashOf(plan.section),
      text: plan.section,
      ...(lead !== "" ? { lead } : {}),
    };
    const prior =
      old === undefined
        ? undefined
        : old.sha256 === hashOf(plan.replaces?.text ?? "")
          ? { sha256: old.sha256, text: old.text }
          : old.prior;
    // The record first, keeping what is replaced: stopped before the file is written, the file's
    // section is still known as saveslot's.
    await writeRecord(home, { ...record, [key]: { ...mine, ...(prior ? { prior } : {}) } });
    await writeAtomic(now.target, next.text, now.kind === "file" ? now.mode : undefined);
    await writeRecord(home, { ...record, [key]: mine });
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
  const k = await keyOrReason(path);
  if ("reason" in k) return { kind: "unusable", path, reason: k.reason };
  const last = (await readRecord(home).catch(() => ({}) as Record<string, Written>))[k.key];
  return isSaveslots(last, section)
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
    const record = await readRecord(home).catch(() => ({}) as Record<string, Written>);
    const { [await keyOf(plan.path)]: last, ...rest } = record;
    await writeAtomic(now.target, withoutSection(now.text, last?.lead), now.mode);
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
