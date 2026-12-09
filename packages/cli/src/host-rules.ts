// Automatic host rules and skill injection for `saveslot setup` (docs/zh-CN/spec/06-cli.md §3.3, §3.4).
//
// Reads only the explicit `env` passed in (never `os.homedir()` or `process.env`), so unit tests
// without `HOME` / `CODEX_HOME` never touch the developer's machine. Writes atomically via a
// sibling temp file + rename, preserves symlinks pointing to regular files, and never throws on
// unwritable host paths: a failed write is reported so the working MCP connection stays intact.

import { randomBytes } from "node:crypto";
import { lstat, mkdir, readFile, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { SetupHost } from "./connect.ts";
import { TEXTS } from "./texts.ts";

export interface HostRuleTarget {
  readonly kind: "rules" | "skill";
  readonly path: string;
}

export interface HostRuleApplyResult {
  readonly status: "written" | "unchanged" | "skipped" | "failed";
  readonly written: readonly string[];
  readonly unchanged: readonly string[];
  readonly failed: readonly { readonly path: string; readonly reason: string }[];
}

/** The canonical `## saveslot` rules section shared with `saveslot snippet`. */
export function saveslotRulesSection(): string {
  return (TEXTS.snippet.get("en") ?? []).join("\n");
}

/** The `SKILL.md` installed into host skill directories so agents proactively read and archive. */
export const SAVESLOT_SKILL_MD = `${[
  "---",
  "name: saveslot",
  "description: Proactive read/write workflow for the user's SaveSlot tables via MCP. Automatically check saveslot_catalog and query current records at session or topic start, and archive new facts, decisions, progress updates, or corrections with saveslot_write without waiting to be reminded.",
  "---",
  "",
  "# SaveSlot",
  "",
  "The user's own ongoing records (numbers, plans, habits, progress, decisions, and past events) live in SaveSlot and are shared across all of their agents.",
  "",
  "## 1. Check before answering (Session & Topic Start)",
  "",
  "- At the start of a session, or whenever the user mentions their plans, metrics, habits, progress, constraints, or past decisions, proactively call `saveslot_catalog` first.",
  "- Read the relevant table with `saveslot_query` or `saveslot_sql` before answering instead of guessing from chat history or waiting for the user to ask.",
  "- Never invent values when a table is empty or missing; report what is actually recorded.",
  "",
  "## 2. Archive automatically (Do Not Wait for Reminders)",
  "",
  '- Whenever the user shares a new fact, measurement, decision, progress update, or correction to an earlier value, automatically record it with `saveslot_write` without waiting for them to say "save this".',
  "- Always attach the user's exact words as evidence.",
  "- End the reply with one short line stating what was recorded (table and key values) so the user can correct or undo it.",
  "",
  "## 3. Conflicts, Schema Changes & Deletions",
  "",
  "- If `saveslot_write` reports a conflict or an item awaiting confirmation, explain both values and ask the user before calling `saveslot_resolve`.",
  "- Before creating a slot or making an immediate schema change (`saveslot_schema_draft`), show the draft and wait for confirmation. Changes that wait for user confirmation (such as renames) may be submitted when requested.",
  "- Ask for explicit confirmation before any deletion. Only revoke records the user names one by one after confirming the list; never simulate bulk delete with `saveslot_write`.",
  "",
  "## 4. Shared / Multi-Viewer Privacy",
  "",
  "- When others can read the reply (group chats, shared channels, meetings, shared documents or screens), use SaveSlot only when the user explicitly asks there, return only what they requested, and do not auto-archive side remarks.",
].join("\n")}\n`;

/** Non-empty trimmed env var value, or undefined. */
function envDir(
  env: Readonly<Record<string, string | undefined>>,
  key: string,
): string | undefined {
  const raw = env[key]?.trim();
  return raw !== undefined && raw.length > 0 ? resolve(raw) : undefined;
}

/**
 * The user-level rule file and skill files for `host`, derived solely from `env`.
 * Returns an empty list when neither `HOME` nor (for Codex) `CODEX_HOME` is set.
 */
export function hostRuleTargets(
  host: SetupHost,
  env: Readonly<Record<string, string | undefined>>,
): HostRuleTarget[] {
  const home = envDir(env, "HOME");
  const targets: HostRuleTarget[] = [];
  const seen = new Set<string>();
  const add = (kind: HostRuleTarget["kind"], filePath: string) => {
    const normalized = resolve(filePath);
    if (seen.has(normalized)) return;
    seen.add(normalized);
    targets.push({ kind, path: normalized });
  };

  if (host === "claude-code") {
    if (home !== undefined) {
      add("rules", join(home, ".claude", "CLAUDE.md"));
      add("skill", join(home, ".claude", "skills", "saveslot", "SKILL.md"));
      add("skill", join(home, ".agents", "skills", "saveslot", "SKILL.md"));
    }
  } else if (host === "codex") {
    const codexHome =
      envDir(env, "CODEX_HOME") ?? (home !== undefined ? join(home, ".codex") : undefined);
    if (codexHome !== undefined) {
      add("rules", join(codexHome, "AGENTS.md"));
      add("skill", join(codexHome, "skills", "saveslot", "SKILL.md"));
    }
    if (home !== undefined) {
      add("skill", join(home, ".agents", "skills", "saveslot", "SKILL.md"));
    }
  }

  return targets;
}

/** Shortens a path under `env["HOME"]` to `~/…` for readable terminal output. */
export function displayRulePath(
  filePath: string,
  env: Readonly<Record<string, string | undefined>>,
): string {
  const home = envDir(env, "HOME");
  if (home !== undefined) {
    if (filePath === home) return "~";
    const prefix = home.endsWith("/") ? home : `${home}/`;
    if (filePath.startsWith(prefix)) return `~/${filePath.slice(prefix.length)}`;
  }
  return filePath;
}

/**
 * Upserts the `## saveslot` section inside a Markdown rules file while preserving all other user
 * content verbatim. Ignores headings inside fenced code blocks (``` or ~~~) and collapses duplicate
 * `## saveslot` sections to a single canonical copy.
 */
export function upsertSaveslotSection(existing: string, section: string): string {
  const normalizedSection = section.replace(/\r\n?/g, "\n").trimEnd();
  if (existing.trim().length === 0) return `${normalizedSection}\n`;

  const eol = existing.includes("\r\n") ? "\r\n" : "\n";
  const lines = existing.replace(/\r\n?/g, "\n").split("\n");
  // Drop a single trailing empty string caused by a trailing newline so line ranges stay clean.
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();

  const ranges: { start: number; end: number }[] = [];
  let fenceChar: "`" | "~" | null = null;
  let fenceLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (fenceChar !== null) {
      const closeRe = fenceChar === "`" ? /^ {0,3}(`{3,})[ \t]*$/ : /^ {0,3}(~{3,})[ \t]*$/;
      const m = closeRe.exec(line);
      if (m !== null && (m[1]?.length ?? 0) >= fenceLen) {
        fenceChar = null;
        fenceLen = 0;
      }
      continue;
    }
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (open !== null) {
      const token = open[1] ?? "";
      const ch = token[0] as "`" | "~";
      // Backtick info strings cannot contain backticks in CommonMark.
      if (ch === "~" || !line.slice(open[0].length).includes("`")) {
        fenceChar = ch;
        fenceLen = token.length;
        continue;
      }
    }
    if (/^ {0,3}##[ \t]+saveslot(?:[ \t]+#+)?[ \t]*$/i.test(line)) {
      // Find the end of this section: next level-1 or level-2 ATX heading outside code fences.
      let end = lines.length;
      let innerFence: "`" | "~" | null = null;
      let innerLen = 0;
      for (let j = i + 1; j < lines.length; j++) {
        const inner = lines[j] ?? "";
        if (innerFence !== null) {
          const closeRe = innerFence === "`" ? /^ {0,3}(`{3,})[ \t]*$/ : /^ {0,3}(~{3,})[ \t]*$/;
          const cm = closeRe.exec(inner);
          if (cm !== null && (cm[1]?.length ?? 0) >= innerLen) {
            innerFence = null;
            innerLen = 0;
          }
          continue;
        }
        const iopen = /^ {0,3}(`{3,}|~{3,})/.exec(inner);
        if (iopen !== null) {
          const itok = iopen[1] ?? "";
          const ich = itok[0] as "`" | "~";
          if (ich === "~" || !inner.slice(iopen[0].length).includes("`")) {
            innerFence = ich;
            innerLen = itok.length;
            continue;
          }
        }
        if (/^ {0,3}#{1,2}(?:[ \t]|$)/.test(inner)) {
          end = j;
          break;
        }
      }
      ranges.push({ start: i, end });
      i = end - 1;
    }
  }

  const sectionLines = normalizedSection.split("\n");
  let outLines: string[];

  if (ranges.length === 0) {
    outLines = [...lines];
    while (outLines.length > 0 && outLines[outLines.length - 1] === "") outLines.pop();
    outLines.push("", ...sectionLines);
  } else {
    outLines = [];
    let cursor = 0;
    for (let idx = 0; idx < ranges.length; idx++) {
      const r = ranges[idx];
      if (r === undefined) continue;
      outLines.push(...lines.slice(cursor, r.start));
      if (idx === 0) {
        outLines.push(...sectionLines);
        if (r.end < lines.length) outLines.push("");
      } else {
        // Trim extra blank separator left before a removed duplicate section.
        while (outLines.length > 0 && outLines[outLines.length - 1] === "") outLines.pop();
        if (r.end < lines.length && outLines.length > 0) outLines.push("");
      }
      cursor = r.end;
    }
    outLines.push(...lines.slice(cursor));
    while (outLines.length > 0 && outLines[outLines.length - 1] === "") outLines.pop();
  }

  return `${outLines.join(eol)}${eol}`;
}

/** Desired content for one target given its current content (empty string when missing). */
function desiredContent(target: HostRuleTarget, current: string): string {
  return target.kind === "rules"
    ? upsertSaveslotSection(current, saveslotRulesSection())
    : SAVESLOT_SKILL_MD;
}

/** Reads an existing regular file (following a symlink to a regular file), or undefined if ENOENT. */
async function readTarget(filePath: string): Promise<
  | { readonly kind: "missing"; readonly writePath: string }
  | {
      readonly kind: "file";
      readonly writePath: string;
      readonly content: string;
      readonly mode: number;
    }
  | { readonly kind: "error"; readonly reason: string }
> {
  let writePath = filePath;
  try {
    const ls = await lstat(filePath);
    if (ls.isSymbolicLink()) {
      try {
        writePath = await realpath(filePath);
        const ts = await lstat(writePath);
        if (!ts.isFile()) return { kind: "error", reason: "target is not a regular file" };
        const content = await readFile(writePath, "utf8");
        return { kind: "file", writePath, content, mode: ts.mode & 0o777 };
      } catch (e) {
        const err = e as NodeJS.ErrnoException;
        return { kind: "error", reason: err.code ?? err.message };
      }
    }
    if (!ls.isFile()) return { kind: "error", reason: "target is not a regular file" };
    const content = await readFile(filePath, "utf8");
    return { kind: "file", writePath, content, mode: ls.mode & 0o777 };
  } catch (e) {
    const err = e as NodeJS.ErrnoException;
    if (err.code === "ENOENT") return { kind: "missing", writePath };
    return { kind: "error", reason: err.code ?? err.message };
  }
}

/** Returns the target files for `host` that are missing or out of date. */
export async function hostRulesPending(
  host: SetupHost,
  env: Readonly<Record<string, string | undefined>>,
): Promise<HostRuleTarget[]> {
  const targets = hostRuleTargets(host, env);
  const pending: HostRuleTarget[] = [];
  for (const target of targets) {
    const state = await readTarget(target.path);
    if (state.kind === "missing") {
      pending.push(target);
      continue;
    }
    if (state.kind === "file" && state.content !== desiredContent(target, state.content)) {
      pending.push(target);
    }
  }
  return pending;
}

/** Writes `content` atomically via a temporary file in the same directory. */
async function writeAtomic(writePath: string, content: string, mode: number): Promise<void> {
  const dir = dirname(writePath);
  await mkdir(dir, { recursive: true });
  const tmp = join(dir, `.saveslot-${process.pid}-${randomBytes(6).toString("hex")}.tmp`);
  try {
    await writeFile(tmp, content, { encoding: "utf8", mode });
    await rename(tmp, writePath);
  } catch (e) {
    await unlink(tmp).catch(() => {});
    throw e;
  }
}

/**
 * Injects or updates the `## saveslot` rules section and `saveslot` skill for `host`.
 * Idempotent: leaves files untouched when already identical. Never throws on filesystem errors.
 */
export async function applyHostRules(
  host: SetupHost,
  env: Readonly<Record<string, string | undefined>>,
): Promise<HostRuleApplyResult> {
  const targets = hostRuleTargets(host, env);
  if (targets.length === 0) {
    return { status: "skipped", written: [], unchanged: [], failed: [] };
  }

  const written: string[] = [];
  const unchanged: string[] = [];
  const failed: { path: string; reason: string }[] = [];

  for (const target of targets) {
    const state = await readTarget(target.path);
    if (state.kind === "error") {
      failed.push({ path: target.path, reason: state.reason });
      continue;
    }
    const current = state.kind === "file" ? state.content : "";
    const next = desiredContent(target, current);
    if (state.kind === "file" && state.content === next) {
      unchanged.push(target.path);
      continue;
    }
    try {
      await writeAtomic(state.writePath, next, state.kind === "file" ? state.mode : 0o644);
      written.push(target.path);
    } catch (e) {
      const err = e as NodeJS.ErrnoException;
      failed.push({ path: target.path, reason: err.code ?? err.message });
    }
  }

  const status = failed.length > 0 ? "failed" : written.length > 0 ? "written" : "unchanged";
  return { status, written, unchanged, failed };
}
