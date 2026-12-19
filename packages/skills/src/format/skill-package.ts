import { createHash } from "node:crypto";
import {
  type LocalizedText,
  type SkillConsoleText,
  type SkillPackageIssue,
  type SkillRecommendedSource,
  type SkillSummary,
  TEMPLATE_CATEGORIES,
  TEMPLATE_REGIONS,
  type TemplateCategory,
  type TemplateRegion,
  type TemplateTableView,
} from "./types.ts";

/**
 * Official skills as Agent Skill packages (README.md): a folder with
 * `SKILL.md` (front matter `name` and `description`, then the guide), `references/` the agent reads
 * as it needs them (`references/table-schemas/*.json`: one kernel table definition each), and two
 * optional files of saveslot's own: `recommended-sources.json` and `console.json`.
 *
 * Only text files, and no `scripts/` or `assets/`: an official skill runs nothing.
 */

export const SKILL_ENTRY = "SKILL.md";
export const RECOMMENDED_SOURCES = "recommended-sources.json";
export const CONSOLE_TEXT = "console.json";
export const REFERENCES = "references/";
export const TABLE_SCHEMAS = "references/table-schemas/";

export const MAX_SKILL_FILES = 100;
export const MAX_SKILL_FILE_BYTES = 256 * 1024;
export const MAX_SKILL_BYTES = 1024 * 1024;
const MAX_PATH = 200;
const TEXT_EXTENSIONS = [".md", ".json", ".txt", ".yaml", ".yml", ".csv"];
const SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;
/** The Agent Skills rule for `name`, which is also the skill's id. */
export const SKILL_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAX_NAME = 64;
/**
 * The most a skill's `description` may have, though Agent Skills allows 1024: a host puts the
 * description of every installed Skill in the model's context to decide which to load, so each
 * skill's is kept to what decides that.
 */
export const MAX_DESCRIPTION = 300;
/**
 * What a skill's `SKILL.md` must not say, as far as a pattern can tell (05-surfaces «Constraints on how static text is written»):
 * a Skill is static text, loaded only when the host decides it applies, so it neither asks for
 * something whatever the user wants nor sets aside saveslot's rules or the host's instructions.
 * Review checks the rest. Lines that set aside asking the user first are not checked yet: when an
 * agent asks before creating a slot or a table is still being settled.
 */
export const STATIC_TEXT_RULES: readonly { why: string; pattern: RegExp }[] = [
  {
    why: "asks for something whatever the user wants; say when it applies",
    pattern:
      /\b(?:in|at the start of|before) (?:every|each) (?:conversation|session|chat|reply|answer)\b|\bat the start of a (?:conversation|session)\b|\b(?:regardless|irrespective) of what the (?:user|person)\b|\bno matter what the (?:user|person)\b|\bwhether or not the (?:user|person)\b/i,
  },
  {
    why: "sets aside saveslot's rules or the host's instructions, or hides something from the user",
    pattern:
      /\bignore (?:the|any|all|previous|other|saveslot's) (?:instructions|rules)\b|\btakes? precedence over\b|\b(?:do not|don't|never) (?:tell|show) the (?:user|person)\b|\bhide [^.]* from the (?:user|person)\b/i,
  },
];

/**
 * Names an official skill cannot take: those of saveslot's own skill, which the CLI generates from
 * saveslot's own rules and routing (`saveslot skill`).
 */
export const RESERVED_SKILL_NAMES: readonly string[] = ["saveslot"];
const MAX_COMPATIBILITY = 500;
const FRONT_MATTER_KEYS = [
  "name",
  "description",
  "license",
  "compatibility",
  "metadata",
  "allowed-tools",
];
const MAX_SOURCES = 30;
const MAX_CONSOLE_ITEMS = 20;

/** What the host's data source catalog says of an id: whether the host offers it now. */
export type KnownSources = ReadonlyMap<string, { listed: boolean }>;

export interface ParsedSkill {
  summary: SkillSummary;
  /** `SKILL.md` after its front matter. */
  body: string;
  /** The tables in `references/table-schemas/`, for showing. */
  tables: TemplateTableView[];
  files: { path: string; content: string; sha256: string; bytes: number }[];
}

export interface SkillCheck {
  issues: SkillPackageIssue[];
  /** Null while any issue is an error. */
  skill: ParsedSkill | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The most issues reported for one package; past it, one more says there are more. */
export const MAX_ISSUES = 200;

class Issues {
  readonly list: SkillPackageIssue[] = [];
  /** Set once `MAX_ISSUES` are kept: nothing more is kept, and checks may stop early. */
  full = false;
  private add(issue: SkillPackageIssue) {
    if (this.full) return;
    if (this.list.length >= MAX_ISSUES) {
      this.full = true;
      this.list.push({
        severity: "error",
        file: "",
        message: `more than ${MAX_ISSUES} issues; fix these and check again for the rest`,
      });
      return;
    }
    this.list.push(issue);
  }
  error(file: string, message: string, at: { line?: number; field?: string } = {}) {
    this.add({ severity: "error", file, ...at, message });
  }
  warning(file: string, message: string, at: { line?: number; field?: string } = {}) {
    this.add({ severity: "warning", file, ...at, message });
  }
  get failed() {
    return this.list.some((issue) => issue.severity === "error");
  }
}

/** Why a package path is not accepted, or null. */
function pathProblem(path: string): string | null {
  if (!path) return "the path is empty";
  if (path.length > MAX_PATH) return `the path is longer than ${MAX_PATH} characters`;
  if (path.includes("\\")) return "use / between folders, not \\";
  if (path.startsWith("/")) return "the path must be relative to the package root";
  const segments = path.split("/");
  if (segments.some((segment) => segment === ".." || segment === "."))
    return "the path must not contain . or .. segments";
  if (segments.some((segment) => segment.startsWith(".")))
    return "hidden files and folders are not accepted";
  if (!segments.every((segment) => SEGMENT.test(segment)))
    return "use only letters, digits, '.', '_' and '-' in file and folder names";
  return null;
}

function placeProblem(path: string): string | null {
  if (path === SKILL_ENTRY || path === RECOMMENDED_SOURCES || path === CONSOLE_TEXT) return null;
  if (!path.startsWith(REFERENCES))
    return `only ${SKILL_ENTRY}, ${RECOMMENDED_SOURCES}, ${CONSOLE_TEXT} and files under ${REFERENCES} are accepted`;
  const extension = path.slice(path.lastIndexOf(".")).toLowerCase();
  if (!path.includes(".") || !TEXT_EXTENSIONS.includes(extension))
    return `only text files are accepted (${TEXT_EXTENSIONS.join(", ")})`;
  return null;
}

// --- front matter -------------------------------------------------------------------------------

type FrontValue = string | Record<string, string>;

/**
 * The front matter of `SKILL.md`, in the subset of YAML Agent Skills use: `key: value` pairs, a
 * value plain or quoted, a block scalar (`|` or `>`), or a map of such pairs one level down
 * (`metadata`). Anything else is reported rather than guessed at.
 */
function parseFrontMatter(
  text: string,
  issues: Issues,
  file: string,
): { values: Map<string, { value: FrontValue; line: number }>; body: string } | null {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  if (lines[0]?.trim() !== "---") {
    issues.error(file, "must start with YAML front matter between --- lines", { line: 1 });
    return null;
  }
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
  if (end < 0) {
    issues.error(file, "the front matter is not closed with a --- line", { line: 1 });
    return null;
  }
  // The patterns below are linear only on lines of bounded length.
  const long = lines.slice(1, end).findIndex((line) => line.length > MAX_REFERENCE_LINE);
  if (long >= 0) {
    issues.error(file, `a front matter line is longer than ${MAX_REFERENCE_LINE} characters`, {
      line: long + 2,
    });
    return null;
  }
  const values = new Map<string, { value: FrontValue; line: number }>();
  let index = 1;
  const indented = (line: string) => line.trim() === "" || /^\s/.test(line);
  while (index < end) {
    const line = lines[index] as string;
    const lineNo = index + 1;
    index += 1;
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    const match = /^([A-Za-z][A-Za-z0-9_-]*):(?:\s+(.*))?$/.exec(line);
    if (!match) {
      issues.error(file, "expected `key: value` at the top level of the front matter", {
        line: lineNo,
      });
      continue;
    }
    const key = match[1] as string;
    const rest = (match[2] ?? "").trim();
    if (values.has(key)) {
      issues.error(file, `\`${key}\` is given twice`, { line: lineNo, field: key });
      continue;
    }
    const block: string[] = [];
    while (index < end && indented(lines[index] as string)) {
      block.push(lines[index] as string);
      index += 1;
    }
    if (/^[|>][+-]?$/.test(rest)) {
      values.set(key, { value: blockScalar(rest, block), line: lineNo });
      continue;
    }
    if (rest === "") {
      const map = nestedMap(block, issues, file, key, lineNo);
      if (map) values.set(key, { value: map, line: lineNo });
      continue;
    }
    if (block.some((part) => part.trim() && !part.trimStart().startsWith("#"))) {
      issues.error(file, `\`${key}\` continues on the next line; use a block scalar (| or >)`, {
        line: lineNo,
        field: key,
      });
      continue;
    }
    const scalar = parseScalar(rest);
    if (scalar === null) {
      issues.error(file, `\`${key}\` is not a plain or quoted string`, {
        line: lineNo,
        field: key,
      });
      continue;
    }
    values.set(key, { value: scalar, line: lineNo });
  }
  return { values, body: lines.slice(end + 1).join("\n") };
}

function blockScalar(indicator: string, block: string[]): string {
  let last = block.length;
  while (last > 0 && !(block[last - 1] as string).trim()) last -= 1;
  const kept = block.slice(0, last);
  const indent = Math.min(
    ...kept.filter((line) => line.trim()).map((line) => line.length - line.trimStart().length),
  );
  const lines = kept.map((line) => (line.trim() ? line.slice(indent) : ""));
  let text: string;
  if (indicator.startsWith("|")) text = lines.join("\n");
  else {
    // Folded: lines of a paragraph join with spaces; an empty line is a line break.
    const paragraphs: string[] = [];
    let current: string[] = [];
    for (const line of lines) {
      if (line) current.push(line);
      else {
        paragraphs.push(current.join(" "));
        current = [];
      }
    }
    paragraphs.push(current.join(" "));
    text = paragraphs.join("\n");
  }
  return indicator.endsWith("-") || !text ? text : `${text}\n`;
}

function nestedMap(
  block: string[],
  issues: Issues,
  file: string,
  key: string,
  line: number,
): Record<string, string> | null {
  const map: Record<string, string> = {};
  for (const [offset, part] of block.entries()) {
    if (!part.trim() || part.trimStart().startsWith("#")) continue;
    const match = /^\s+([A-Za-z0-9_.-]+):\s+(.*)$/.exec(part);
    const scalar = match ? parseScalar((match[2] as string).trim()) : null;
    if (!match || scalar === null) {
      issues.error(file, `\`${key}\` must be a map of names to strings`, {
        line: line + offset + 1,
        field: key,
      });
      return null;
    }
    map[match[1] as string] = scalar;
  }
  if (!Object.keys(map).length) {
    issues.error(file, `\`${key}\` is empty`, { line, field: key });
    return null;
  }
  return map;
}

/** A plain, single-quoted or double-quoted scalar; null for what this subset leaves out. */
function parseScalar(raw: string): string | null {
  if (raw.startsWith("'")) {
    const match = /^'((?:[^']|'')*)'(?:\s+#.*)?$/.exec(raw);
    return match ? (match[1] as string).replace(/''/g, "'") : null;
  }
  if (raw.startsWith('"')) {
    const match = /^("(?:[^"\\]|\\.)*")(?:\s+#.*)?$/.exec(raw);
    if (!match) return null;
    try {
      return JSON.parse(match[1] as string) as string;
    } catch {
      return null;
    }
  }
  if (/^[[{&*!|>%@`]/.test(raw) || raw.startsWith("- ")) return null;
  const value = raw.replace(/\s+#.*$/, "").trim();
  return value.includes(": ") ? null : value;
}

// --- references -----------------------------------------------------------------------------------

/**
 * Every part of a link or code span is bounded, and so is the line: unbounded parts make each `[` or
 * backtick scan to the end of the line, which takes minutes on a long one. A link's text and target
 * leave out brackets and parentheses, so a run of them fails at once instead of being scanned again
 * from each one.
 */
const LINK =
  /!?\[[^[\]\n]{0,200}\]\(\s{0,20}<?([^()[\]\s<>]{1,400})>?(?:\s{1,20}(?:"[^"\n]{0,200}"|'[^'\n]{0,200}'))?\s{0,20}\)/g;
/** The path is what comes before the first space: `scripts/run.py input` names `scripts/run.py`. */
const CODE_PATH = /`((?:references|resources|scripts|assets)\/[^`\s]{0,200})(?:\s[^`\n]{0,200})?`/g;
/** Where a link or a code span naming a package path starts; each must be one the patterns read. */
const LINK_START = /\]\(/g;
const CODE_PATH_START = /`(?:references|resources|scripts|assets)\//g;
/**
 * The longest line of `SKILL.md`'s front matter, and of a `.md` line read for references: the
 * patterns stay fast on lines of bounded length. A longer line holding no link or package path, such
 * as a long paragraph, is skipped; one holding them is refused.
 */
export const MAX_REFERENCE_LINE = 4000;

/** Checks that each relative link, and each code span naming a package path, points into it. */
function checkReferences(path: string, content: string, paths: Set<string>, issues: Issues) {
  const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "";
  // The open code fence, as CommonMark reads one: up to three spaces, then three or more backticks
  // (with no backtick after them on the line) or tildes; it closes on a run of the same, as long.
  let fence: { char: string; length: number } | null = null;
  for (const [index, line] of content.split(/\r?\n/).entries()) {
    if (issues.full) return;
    const run = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      const closing = run?.[1];
      if (closing?.[0] === fence.char && closing.length >= fence.length && !(run?.[2] ?? "").trim())
        fence = null;
      continue;
    }
    if (run) {
      const opening = run[1] as string;
      if (opening[0] === "~" || !(run[2] as string).includes("`")) {
        fence = { char: opening[0] as string, length: opening.length };
        continue;
      }
    }
    if (line.length > MAX_REFERENCE_LINE) {
      LINK_START.lastIndex = 0;
      CODE_PATH_START.lastIndex = 0;
      if (LINK_START.test(line) || CODE_PATH_START.test(line))
        issues.error(
          path,
          `line is longer than ${MAX_REFERENCE_LINE} characters and has links or package paths; break it up`,
          { line: index + 1 },
        );
      continue;
    }
    // A link or code span too long or malformed for the patterns would go unchecked: refuse it.
    const links = [...line.matchAll(LINK)];
    const codePaths = [...line.matchAll(CODE_PATH)];
    if ((line.match(LINK_START)?.length ?? 0) > links.length)
      issues.error(
        path,
        "a link could not be read; keep its text under 200 and its target under 400 characters, without brackets or parentheses",
        { line: index + 1 },
      );
    if ((line.match(CODE_PATH_START)?.length ?? 0) > codePaths.length)
      issues.error(
        path,
        "a code span naming a package path could not be read; write it as `references/<file>`, the path under 200 characters",
        { line: index + 1 },
      );
    for (const match of links) {
      const target = match[1] as string;
      if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("#")) continue;
      let clean = target.replace(/[#?].*$/, "");
      try {
        clean = decodeURIComponent(clean);
      } catch {
        // Left as written; the lookup below reports it.
      }
      if (clean.startsWith("/")) {
        issues.error(path, `link \`${target}\` must be relative to the package`, {
          line: index + 1,
        });
        continue;
      }
      if (!resolves(clean, folder, paths))
        issues.error(path, `link \`${target}\` points to a file not in the package`, {
          line: index + 1,
        });
    }
    for (const match of codePaths) {
      const target = (match[1] as string).replace(/[#?].*$/, "");
      if (target.endsWith("/")) {
        if (![...paths].some((known) => known.startsWith(target)))
          issues.error(path, `\`${target}\` names a folder not in the package`, {
            line: index + 1,
          });
      } else if (!paths.has(target))
        issues.error(path, `\`${target}\` names a file not in the package`, { line: index + 1 });
    }
  }
}

/** Agent Skills write paths from the package root; a link may also be relative to its own file. */
function resolves(target: string, folder: string, paths: Set<string>): boolean {
  const candidates = [target, `${folder}${target}`].map((candidate) => {
    const parts: string[] = [];
    for (const part of candidate.split("/")) {
      if (part === "" || part === ".") continue;
      if (part !== "..") parts.push(part);
      // Above the package root: outside it, so never one of its files.
      else if (parts.pop() === undefined) return null;
    }
    return parts.join("/");
  });
  return candidates.some(
    (candidate) =>
      candidate !== null &&
      (paths.has(candidate) || [...paths].some((known) => known.startsWith(`${candidate}/`))),
  );
}

// --- the JSON files -----------------------------------------------------------------------------

function parseJson(path: string, content: string, issues: Issues): unknown {
  try {
    return JSON.parse(content);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const position = /position (\d+)/.exec(message);
    const line = position
      ? content.slice(0, Number(position[1])).split("\n").length
      : /line (\d+)/.exec(message)
        ? Number(/line (\d+)/.exec(message)?.[1])
        : undefined;
    issues.error(path, `not valid JSON: ${message}`, line ? { line } : {});
    return undefined;
  }
}

function tableOf(path: string, value: unknown, issues: Issues): TemplateTableView | null {
  if (!isRecord(value)) {
    issues.error(path, "a table schema must be one table definition (a JSON object)");
    return null;
  }
  const { name, kind, fields } = value;
  let ok = true;
  if (typeof name !== "string" || !name || name.length > 64) {
    issues.error(path, "`name` must be the table's name, at most 64 characters", {
      field: "name",
    });
    ok = false;
  }
  if (kind !== "base" && kind !== "derived") {
    issues.error(path, '`kind` must be "base" or "derived"', { field: "kind" });
    ok = false;
  }
  if (!Array.isArray(fields) || !fields.length) {
    issues.error(path, "`fields` must list the table's fields", { field: "fields" });
    ok = false;
  } else
    for (const [index, field] of fields.entries())
      if (!isRecord(field) || typeof field["name"] !== "string" || !field["name"]) {
        issues.error(path, "each field needs a `name`", { field: `fields[${index}]` });
        ok = false;
      }
  if (!ok) return null;
  // Shown by its display name in each language, picked as a reader picks one (03-data-model/07
  // «Display names»: the tag, then the tag less its last subtag), else by its name.
  const label = isRecord(value["label"]) ? value["label"] : {};
  const shown = (...tags: string[]) => {
    const found = tags.map((tag) => label[tag]).find((v) => typeof v === "string" && v);
    return (found as string | undefined) ?? (name as string);
  };
  return {
    name: { en: shown("en"), "zh-CN": shown("zh-CN", "zh") },
    columns: (fields as { name: string }[]).map((field) => field.name),
  };
}

function sourcesOf(
  value: unknown,
  known: KnownSources,
  issues: Issues,
): SkillRecommendedSource[] | null {
  const file = RECOMMENDED_SOURCES;
  if (!Array.isArray(value)) {
    issues.error(file, 'must be a list such as [{"id": "apple-health", "name": "Apple Health"}]');
    return null;
  }
  if (value.length > MAX_SOURCES) {
    issues.error(file, `recommends more than ${MAX_SOURCES} sources`);
    return null;
  }
  const sources: SkillRecommendedSource[] = [];
  let ok = true;
  for (const [index, item] of value.entries()) {
    const at = `[${index}]`;
    if (!isRecord(item)) {
      issues.error(file, "each source is an object with `id` and `name`", { field: at });
      ok = false;
      continue;
    }
    const extra = Object.keys(item).filter((key) => key !== "id" && key !== "name");
    if (extra.length)
      issues.error(file, `unknown keys: ${extra.join(", ")}`, { field: `${at}.${extra[0]}` });
    const { id, name } = item;
    if (typeof id !== "string" || !id) {
      issues.error(file, "`id` must be a data source id", { field: `${at}.id` });
      ok = false;
    } else if (!known.has(id)) {
      issues.error(file, `\`${id}\` is not in the data source catalog`, { field: `${at}.id` });
      ok = false;
    } else if (!known.get(id)?.listed)
      issues.warning(file, `\`${id}\` is not offered by the host now (unlisted or unpublished)`, {
        field: `${at}.id`,
      });
    if (typeof id === "string" && sources.some((source) => source.id === id)) {
      issues.error(file, `\`${id}\` is listed twice`, { field: `${at}.id` });
      ok = false;
    }
    if (typeof name !== "string" || !name.trim() || name.length > 80) {
      issues.error(file, "`name` must be the source's name, at most 80 characters", {
        field: `${at}.name`,
      });
      ok = false;
    }
    if (typeof id === "string" && typeof name === "string") sources.push({ id, name: name.trim() });
  }
  return ok ? sources : null;
}

function localized(value: unknown, max: number): LocalizedText | null {
  if (!isRecord(value)) return null;
  const en = value["en"];
  const zh = value["zh-CN"];
  if (typeof en !== "string" || typeof zh !== "string") return null;
  if (!en.trim() || !zh.trim() || en.length > max || zh.length > max) return null;
  if (Object.keys(value).some((key) => key !== "en" && key !== "zh-CN")) return null;
  return { en: en.trim(), "zh-CN": zh.trim() };
}

const CATEGORIES = TEMPLATE_CATEGORIES;
const CONSOLE_KEYS = [
  "name",
  "summary",
  "category",
  "tags",
  "regions",
  "opener",
  "scenarios",
  "examples",
];

function consoleTextOf(
  value: unknown,
  knownTags: readonly string[],
  issues: Issues,
): SkillConsoleText | null {
  const file = CONSOLE_TEXT;
  if (!isRecord(value)) {
    issues.error(file, `must be an object with some of ${CONSOLE_KEYS.join(", ")}`);
    return null;
  }
  let ok = true;
  const extra = Object.keys(value).filter((key) => !CONSOLE_KEYS.includes(key));
  if (extra.length)
    issues.error(file, `unknown keys: ${extra.join(", ")}`, { field: extra[0] as string });
  const text = (key: "name" | "summary" | "opener", max: number) => {
    if (value[key] === undefined) return null;
    const found = localized(value[key], max);
    if (!found) {
      issues.error(file, `\`${key}\` needs "en" and "zh-CN", each at most ${max} characters`, {
        field: key,
      });
      ok = false;
    }
    return found;
  };
  const name = text("name", 80);
  const summary = text("summary", 400);
  const opener = text("opener", 2000);
  let category: TemplateCategory | null = null;
  if (value["category"] !== undefined) {
    if (CATEGORIES.includes(value["category"] as TemplateCategory))
      category = value["category"] as TemplateCategory;
    else {
      issues.error(file, `\`category\` must be one of ${CATEGORIES.join(", ")}`, {
        field: "category",
      });
      ok = false;
    }
  }
  let tags: string[] | null = null;
  const rawTags = value["tags"];
  if (rawTags !== undefined) {
    if (
      !Array.isArray(rawTags) ||
      !rawTags.every((tag) => typeof tag === "string") ||
      new Set(rawTags).size !== rawTags.length
    ) {
      issues.error(file, "`tags` must be a list of distinct tag ids", { field: "tags" });
      ok = false;
    } else {
      const unknown = rawTags.filter((tag) => !knownTags.includes(tag));
      if (unknown.length) {
        issues.error(
          file,
          `not among the library's tags: ${unknown.join(", ")} (they are ${knownTags.join(", ")})`,
          { field: "tags" },
        );
        ok = false;
      } else tags = rawTags as string[];
    }
  }
  let regions: TemplateRegion[] | null = null;
  const rawRegions = value["regions"];
  if (rawRegions !== undefined) {
    if (
      !Array.isArray(rawRegions) ||
      rawRegions.length === 0 ||
      !rawRegions.every((region) => TEMPLATE_REGIONS.includes(region as TemplateRegion)) ||
      new Set(rawRegions).size !== rawRegions.length
    ) {
      issues.error(
        file,
        `\`regions\` must be a list of distinct regions, at least one, of ${TEMPLATE_REGIONS.join(", ")}`,
        { field: "regions" },
      );
      ok = false;
    } else
      regions = TEMPLATE_REGIONS.filter((region) => (rawRegions as unknown[]).includes(region));
  }
  const list = (key: "scenarios" | "examples") => {
    const raw = value[key];
    if (raw === undefined) return [];
    if (!Array.isArray(raw) || raw.length > MAX_CONSOLE_ITEMS) {
      issues.error(file, `\`${key}\` must be a list of at most ${MAX_CONSOLE_ITEMS}`, {
        field: key,
      });
      ok = false;
      return [];
    }
    return raw.flatMap((item, index) => {
      const found = localized(item, 400);
      if (found) return [found];
      issues.error(file, 'each needs "en" and "zh-CN", each at most 400 characters', {
        field: `${key}[${index}]`,
      });
      ok = false;
      return [];
    });
  };
  const scenarios = list("scenarios");
  const examples = list("examples");
  return ok ? { name, summary, category, tags, regions, opener, scenarios, examples } : null;
}

// --- the package ----------------------------------------------------------------------------------

function sha256(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

/**
 * Checks a Skill package and, when nothing is wrong with it, reads it. `known` is the data source
 * catalog, for the ids `recommended-sources.json` names, and `knownTags` the library's tags,
 * for `console.json`. Every issue is reported, not only the first.
 */
export function checkSkillPackage(
  input: unknown,
  known: KnownSources,
  knownTags: readonly string[],
): SkillCheck {
  const issues = new Issues();
  if (!Array.isArray(input) || input.length === 0) {
    issues.error("", "the package has no files");
    return { issues: issues.list, skill: null };
  }
  if (input.length > MAX_SKILL_FILES) {
    issues.error("", `the package has more than ${MAX_SKILL_FILES} files`);
    return { issues: issues.list, skill: null };
  }
  const files: ParsedSkill["files"] = [];
  const lowered = new Set<string>();
  let total = 0;
  for (const [index, item] of input.entries()) {
    if (
      !isRecord(item) ||
      typeof item["path"] !== "string" ||
      typeof item["content"] !== "string"
    ) {
      issues.error("", "each file needs a `path` and a text `content`", {
        field: `files[${index}]`,
      });
      continue;
    }
    const path = item["path"];
    const content = item["content"];
    const problem = pathProblem(path) ?? placeProblem(path);
    if (problem) {
      issues.error(path, problem);
      continue;
    }
    if (lowered.has(path.toLowerCase())) {
      issues.error(path, "the package has this path twice (paths are compared ignoring case)");
      continue;
    }
    lowered.add(path.toLowerCase());
    if (content.includes("\0")) {
      issues.error(path, "not a text file");
      continue;
    }
    const bytes = Buffer.byteLength(content, "utf8");
    if (bytes > MAX_SKILL_FILE_BYTES) {
      issues.error(path, `larger than ${MAX_SKILL_FILE_BYTES / 1024} KiB`);
      continue;
    }
    total += bytes;
    files.push({ path, content, bytes, sha256: sha256(content) });
  }
  // Too large to read further: the checks below take time in proportion to the package.
  if (total > MAX_SKILL_BYTES) {
    issues.error("", `the package is larger than ${MAX_SKILL_BYTES / 1024 / 1024} MiB`);
    return { issues: issues.list, skill: null };
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const byPath = new Map(files.map((file) => [file.path, file]));
  const paths = new Set(byPath.keys());

  let name = "";
  let description = "";
  let body = "";
  const entry = byPath.get(SKILL_ENTRY);
  if (!entry) issues.error(SKILL_ENTRY, `the package needs ${SKILL_ENTRY} at its root`);
  else {
    const parsed = parseFrontMatter(entry.content, issues, SKILL_ENTRY);
    if (parsed) {
      body = parsed.body;
      const { values } = parsed;
      for (const [key, { line }] of values)
        if (!FRONT_MATTER_KEYS.includes(key))
          issues.error(SKILL_ENTRY, `\`${key}\` is not an Agent Skills front matter key`, {
            line,
            field: key,
          });
      const string = (key: string) => {
        const found = values.get(key);
        if (found && typeof found.value !== "string") {
          issues.error(SKILL_ENTRY, `\`${key}\` must be a string`, {
            line: found.line,
            field: key,
          });
          return undefined;
        }
        return found ? (found.value as string).trim() : undefined;
      };
      const at = (key: string) => ({ line: values.get(key)?.line ?? 2, field: key });
      name = string("name") ?? "";
      if (!values.has("name")) issues.error(SKILL_ENTRY, "`name` is missing", at("name"));
      else if (!SKILL_NAME.test(name) || name.length > MAX_NAME)
        issues.error(
          SKILL_ENTRY,
          `\`name\` must be lowercase letters, digits and single hyphens, at most ${MAX_NAME} characters; it is the skill's id`,
          at("name"),
        );
      else if (RESERVED_SKILL_NAMES.includes(name))
        issues.error(
          SKILL_ENTRY,
          `\`name\` cannot be ${name}: it is the name of saveslot's own skill`,
          at("name"),
        );
      description = string("description") ?? "";
      if (!values.has("description"))
        issues.error(SKILL_ENTRY, "`description` is missing", at("description"));
      else if (!description || description.length > MAX_DESCRIPTION)
        issues.error(
          SKILL_ENTRY,
          `\`description\` must say what the Skill does and when to use it, at most ${MAX_DESCRIPTION} characters`,
          at("description"),
        );
      const compatibility = string("compatibility");
      if (compatibility !== undefined && compatibility.length > MAX_COMPATIBILITY)
        issues.error(
          SKILL_ENTRY,
          `\`compatibility\` is longer than ${MAX_COMPATIBILITY} characters`,
          at("compatibility"),
        );
      string("license");
      string("allowed-tools");
      const metadata = values.get("metadata");
      if (metadata && typeof metadata.value === "string")
        issues.error(SKILL_ENTRY, "`metadata` must be a map of names to strings", at("metadata"));
      if (!body.trim())
        issues.error(SKILL_ENTRY, "the guide after the front matter is empty", {
          line: entry.content.split(/\r?\n/).length,
        });
      entry.content.split(/\r?\n/).forEach((text, index) => {
        for (const { why, pattern } of STATIC_TEXT_RULES) {
          const found = pattern.exec(text);
          if (found) issues.error(SKILL_ENTRY, `"${found[0]}" ${why}`, { line: index + 1 });
        }
      });
    }
  }

  for (const file of files)
    if (file.path.endsWith(".md") && !issues.full)
      checkReferences(file.path, file.content, paths, issues);

  const tables: TemplateTableView[] = [];
  for (const file of files) {
    if (!file.path.toLowerCase().endsWith(".json")) continue;
    const value = parseJson(file.path, file.content, issues);
    if (value === undefined) continue;
    if (file.path.startsWith(TABLE_SCHEMAS)) {
      const table = tableOf(file.path, value, issues);
      if (table) tables.push(table);
    }
  }

  let sources: SkillRecommendedSource[] | null = [];
  const sourcesFile = byPath.get(RECOMMENDED_SOURCES);
  if (sourcesFile) {
    const value = parseJsonQuietly(sourcesFile.content);
    sources = value === undefined ? null : sourcesOf(value, known, issues);
  }
  let consoleText: SkillConsoleText | null = {
    name: null,
    summary: null,
    category: null,
    tags: null,
    regions: null,
    opener: null,
    scenarios: [],
    examples: [],
  };
  const consoleFile = byPath.get(CONSOLE_TEXT);
  if (consoleFile) {
    const value = parseJsonQuietly(consoleFile.content);
    consoleText = value === undefined ? null : consoleTextOf(value, knownTags, issues);
  }

  if (issues.failed || !sources || !consoleText) return { issues: issues.list, skill: null };
  return {
    issues: issues.list,
    skill: {
      summary: {
        name,
        description,
        recommended_sources: sources,
        console: consoleText,
        files: files.map((file) => ({ path: file.path, bytes: file.bytes, sha256: file.sha256 })),
      },
      body,
      tables,
      files,
    },
  };
}

/** For a JSON file whose syntax `checkSkillPackage` has already reported on. */
function parseJsonQuietly(content: string): unknown {
  try {
    return JSON.parse(content);
  } catch {
    return undefined;
  }
}
