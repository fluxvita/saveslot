// Checks that the product's name is written SaveSlot where people read it, and lowercase saveslot
// only where it is something a person or a program types: the command, a package, a path, an
// environment variable, an identifier. The rule is in CONTRIBUTING.md, "Writing the product's name".
//
// Where it looks:
// - Packages' manifests: the description, which npm shows.
// - Markdown: the prose of every tracked .md file outside fenced blocks, code spans, link targets,
//   HTML tags and autolinks, except the documents listed in NOT_CHECKED.
// - Code: the string literals and JSX text of the packages' sources (tests and fixtures aside),
//   which hold the command line's output and help, the MCP texts and the web viewer's texts.
//   Comments are not read: they address contributors, like identifiers. Nor are the lines given
//   to console.*: they are tagged `saveslot …:` for operators to find in a log.
//
// A lowercase "saveslot" in those places is the product's name, and fails, unless it is:
// - part of a longer token: a package (`@fluxvita/saveslot`, `saveslot-cli`), a path
//   (`~/.saveslot`, `saveslot.log`), a scope (`saveslot.read`), a domain (`saveslot.ai`), a version
//   (`saveslot@0.5.0`), an identifier (`saveslot_now`, `SAVESLOT_HOME`);
// - quoted (`"saveslot"`, the name a host's MCP entry has) or the `## saveslot` section heading;
// - the command: followed by one of its commands (`saveslot start`, `saveslot slot list`), a flag
//   (`saveslot --version`), an argument (`saveslot <command>`) or, in a template, a value
//   (`saveslot ${command}`); or preceded by what installs or runs a package or names an entry
//   (`npx saveslot`, `npm i -g saveslot`, `mcp get saveslot`, an entry named saveslot).
//
// Usage: node scripts/check-product-name.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { trackedFiles } from "./check-forbidden-terms.ts";

/**
 * Documents not checked, each with why. Chinese-only process and research records keep the
 * wording they were written with; eval cases and experiments are inputs to model runs, whose
 * wording is part of what is measured; changelogs record what each release said.
 */
const NOT_CHECKED = [
  "docs/zh-CN/process/",
  "docs/zh-CN/research/",
  "docs/process/",
  "docs/research/",
  "evals/",
  "experiments/",
  "third_party/",
];

/**
 * Lines still writing the name in lowercase, per file: debt that may only go down. A file with
 * more such lines than its count fails; one with fewer is reported, not failed, so that pull
 * requests changing these files do not all have to edit this list, and the counts are lowered in
 * a change of their own. It is empty at present: every checked file writes the name as the rule
 * says.
 */
export const DEBT: Readonly<Record<string, number>> = JSON.parse(
  readFileSync(join(import.meta.dirname, "product-name-debt.json"), "utf8"),
) as Record<string, number>;

/** Top-level commands that are never anything else after "saveslot". */
const COMMANDS = new Set([
  "approve",
  "init",
  "start",
  "stop",
  "status",
  "mcp",
  "setup",
  "connect",
  "login",
  "logout",
  "doctor",
  "snippet",
  "open",
  "export",
  "import",
  "migrate",
  "delete",
  "verify",
  "jobs",
  "help",
]);

/** Commands whose word also reads as a noun or a verb after the name: a command only with these after it. */
const SUBCOMMANDS: Readonly<Record<string, readonly string[]>> = {
  server: ["downgrade", "init", "restore", "start", "stop", "status", "tenant", "user", "web"],
  service: ["install", "uninstall", "status", "remove"],
  connection: ["list", "rename", "revoke", "slots"],
  record: ["lookup", "read", "sql", "undo", "upsert", "write"],
  config: ["get", "set"],
  policy: ["set", "show"],
  source: ["find", "get"],
  channel: ["list", "tables"],
  skill: ["install", "uninstall", "read", "list", "update", "remove"],
  history: ["as-of", "changes", "composition", "show"],
  deletion: ["apply", "cancel", "list", "preview", "status"],
  pending: ["list", "resolve", "show"],
  activity: ["list", "tables"],
  artifact: [
    "blocks",
    "create",
    "delete",
    "get",
    "health",
    "list",
    "restore",
    "share",
    "share-confirm",
    "shares",
    "unshare",
    "update",
  ],
  slot: ["change", "create", "definition", "delete", "describe", "list", "remove", "templates"],
  profile: ["list", "add", "remove", "use", "show"],
  reads: [],
  sources: [],
};

/** Commands of SUBCOMMANDS that also run alone, and whose word does not read as a part of the product. */
const RUNS_ALONE = new Set(["pending", "reads", "sources"]);

/** What may stand between a command and its next word: a value, a flag, an optional or required argument. */
const ARGUMENT_START = /^(?:-|<|\[|\$\{|`)/;

const NAME = /saveslot/g;

/** Words that, right before the name, run or install it as a package. */
const RUNS_PACKAGE =
  /(?:^|\s)(?:npx|pnpx|bunx|i|install|add|-g|--global|dlx|exec|show|named|get|remove|login|auth)\s+$/;

/** Whether the lowercase name at `at` in `text` is the command, a package, a path or an identifier. */
export function isTyped(text: string, at: number, valueAfter = false): boolean {
  const before = text.slice(0, at);
  const after = text.slice(at + "saveslot".length);
  // In a string literal, an escaped line break or tab before the name is a space.
  const prev = /\\[nt]$/.test(before) ? " " : (before.at(-1) ?? "");
  // A string that is only the name is a name typed or matched: a host's MCP entry, the binary.
  if (before.trim() === "" && after.trim() === "" && !valueAfter) return true;
  // So is one that is only a prefix: "saveslot." of a scope.
  if (before === "" && /^[.:]$/.test(after)) return true;
  if (/[\w@/.~$`\\-]/.test(prev)) return true;
  // Quoted alone, it is a name typed or matched: the entry "saveslot", the prefix "saveslot.".
  if (/['"“‘]/.test(prev) && /^[.:]?\\?['"”’]/.test(after)) return true;
  if (/(?:^|\s)##\s+$/.test(before)) return true;
  if (/^[\w@/\\`-]/.test(after) || /^[.:][\w/]/.test(after)) return true;
  if (RUNS_PACKAGE.test(before)) return true;
  if (/^ [-<[]/.test(after)) return true;
  if ((after === " " || after === "." || after === ":") && valueAfter) return true;
  const m = /^ ([a-z][a-z-]*)(.*)$/s.exec(after);
  if (m === null) return false;
  const [, word = "", rest = ""] = m;
  if (COMMANDS.has(word)) return true;
  const subs = SUBCOMMANDS[word];
  if (subs === undefined) return false;
  const next = rest.trimStart();
  if (ARGUMENT_START.test(next)) return true;
  // A usage error names the command it is about: "saveslot skill takes --path alone", "saveslot server alone".
  if (/^(?:takes|alone)\b/.test(next)) return true;
  // A command that also runs alone, named in parentheses: "(see saveslot pending)".
  if (rest.startsWith(")") && RUNS_ALONE.has(word)) return true;
  if (rest.startsWith(" ") && valueAfter && next === "") return true;
  const nextWord = /^[a-z][a-z-]*/.exec(next)?.[0];
  return nextWord !== undefined && subs.includes(nextWord);
}

/** The offsets in `text` of each lowercase name that is the product's name. */
export function productNameOffsets(text: string, valueAfter = false): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(NAME)) {
    if (!isTyped(text, m.index, valueAfter)) out.push(m.index);
  }
  return out;
}

export interface Segment {
  /** 1-based line of the segment's start. */
  line: number;
  /** Offset of the segment in the whole text. */
  start: number;
  text: string;
  /** In a template, a value follows the segment. */
  valueAfter?: boolean;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** The prose of a Markdown text: outside fenced blocks, code spans, link targets, HTML tags and autolinks. */
export function markdownSegments(text: string): Segment[] {
  const out: Segment[] = [];
  let fence: string | undefined;
  let offset = 0;
  // A front matter's `name:` is an identifier (an Agent Skill's name is lowercase): not prose.
  let frontMatter = text.startsWith("---\n");
  text.split("\n").forEach((line, i) => {
    const lineStart = offset;
    offset += line.length + 1;
    if (frontMatter && i > 0) {
      if (line === "---") frontMatter = false;
      if (/^name:\s/.test(line) || !frontMatter) return;
    }
    if (frontMatter && i === 0) return;
    const f = FENCE.exec(line)?.[1];
    if (fence !== undefined) {
      if (f !== undefined && f[0] === fence[0] && f.length >= fence.length) fence = undefined;
      return;
    }
    if (f !== undefined) {
      fence = f;
      return;
    }
    // Blank out what is not prose, keeping offsets.
    const blank = (s: string): string => " ".repeat(s.length);
    let prose = line
      .replace(/(`+)(?:(?!\1).)+?\1/g, blank)
      .replace(/\]\([^)]*\)/g, (s) => `]${blank(s.slice(1))}`)
      .replace(/<[^<>\n]*>/g, blank)
      .replace(/https?:\/\/\S+/g, blank);
    // A code span left open on this line (it goes on in the next) is not prose either.
    const tick = prose.indexOf("`");
    if (tick >= 0) prose = prose.slice(0, tick) + blank(prose.slice(tick));
    out.push({ line: i + 1, start: lineStart, text: prose });
  });
  return out;
}

/** The string literals and JSX text of a TypeScript source, outside module specifiers. */
export function codeSegments(text: string, file: string): Segment[] {
  const source = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const out: Segment[] = [];
  const add = (node: ts.Node, from: number, to: number, valueAfter: boolean): void => {
    const start = node.getStart(source) + from;
    const end = node.getEnd() - to;
    out.push({
      line: source.getLineAndCharacterOfPosition(start).line + 1,
      start,
      text: text.slice(start, end),
      valueAfter,
    });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isImportTypeNode(node))
      return;
    if (ts.isLiteralTypeNode(node)) return;
    // Log lines are tagged for operators to find them: `saveslot tenant pool: …`.
    if (ts.isCallExpression(node) && /^console\.\w+$/.test(node.expression.getText(source))) return;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (
        !(ts.isCallExpression(node.parent) && node.parent.expression.getText(source) === "require")
      )
        add(node, 1, 1, false);
    } else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node)) {
      add(node, 1, 2, true);
    } else if (ts.isTemplateTail(node)) {
      add(node, 1, 1, false);
    } else if (ts.isJsxText(node)) {
      out.push({
        line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
        start: node.getStart(source),
        text: node.getText(source),
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

/** The description of a package's manifest, which npm shows. */
export function manifestSegments(text: string): Segment[] {
  const m = /^(\s*"description":\s*")((?:[^"\\]|\\.)*)"/m.exec(text);
  if (m === null) return [];
  const start = m.index + (m[1] ?? "").length;
  return [{ line: text.slice(0, start).split("\n").length, start, text: m[2] ?? "" }];
}

export type Kind = "markdown" | "code" | "manifest";

/** Whether a tracked file is checked, and how. */
export function kindOf(file: string): Kind | undefined {
  if (NOT_CHECKED.some((p) => file.startsWith(p))) return undefined;
  if (/(?:^|\/)CHANGELOG\.md$/.test(file)) return undefined;
  if (file.endsWith(".md")) return "markdown";
  if (/^packages\/[^/]+\/package\.json$/.test(file)) return "manifest";
  if (
    /^packages\/[^/]+\/src\/.*\.tsx?$/.test(file) &&
    !/\.(?:test|fixture)\.tsx?$/.test(file) &&
    !file.endsWith(".d.ts")
  )
    return "code";
  return undefined;
}

/** The 1-based lines of a file's text that write the product's name in lowercase. */
export function segmentsOf(text: string, kind: Kind, file = "x.ts"): Segment[] {
  if (kind === "markdown") return markdownSegments(text);
  if (kind === "manifest") return manifestSegments(text);
  return codeSegments(text, file);
}

/** The 1-based lines of a file's text that write the product's name in lowercase. */
export function lowercaseLines(text: string, kind: Kind, file = "x.ts"): number[] {
  const segments = segmentsOf(text, kind, file);
  const lines = new Set<number>();
  for (const s of segments) {
    for (const at of productNameOffsets(s.text, s.valueAfter)) {
      lines.add(s.line + (s.text.slice(0, at).match(/\n/g)?.length ?? 0));
    }
  }
  return [...lines].sort((a, b) => a - b);
}

export interface Result {
  /** "path:line" of each line that fails. */
  hits: string[];
  /** Files whose debt went down: their entry in product-name-debt.json can be lowered (not a failure). */
  paidDown: string[];
  files: number;
}

/** The exit code of the check: it fails only on lines over a file's count, never on a count left higher. */
export function exitCode(result: Pick<Result, "hits">): 0 | 1 {
  return result.hits.length > 0 ? 1 : 0;
}

/** The check over the tracked files of the repository at `root`. */
export function checkProductName(
  root: string,
  debt: Readonly<Record<string, number>> = DEBT,
): Result {
  const hits: string[] = [];
  const paidDown: string[] = [];
  let files = 0;
  for (const file of trackedFiles(root)) {
    const kind = kindOf(file);
    if (kind === undefined) continue;
    let text: string;
    try {
      text = readFileSync(join(root, file), "utf8");
    } catch {
      continue;
    }
    files++;
    const lines = lowercaseLines(text, kind, file);
    const owed = debt[file] ?? 0;
    if (lines.length > owed) for (const l of lines) hits.push(`${file}:${l}`);
    else if (lines.length < owed) paidDown.push(`${file}: ${owed} → ${lines.length}`);
  }
  return { hits, paidDown, files };
}

if (import.meta.main) {
  const { hits, paidDown, files } = checkProductName(process.cwd());
  for (const h of hits) console.error(`${h}: the product's name in lowercase`);
  for (const p of paidDown) console.log(`scripts/product-name-debt.json can be lowered: ${p}`);
  if (hits.length > 0) {
    console.error(
      `\n${hits.length} line(s) write the product's name in lowercase where people read it. Write SaveSlot there; keep saveslot only for what is typed (the command, a package, a path, an identifier), and put a command in a code span in Markdown. See CONTRIBUTING.md, "Writing the product's name".`,
    );
  }
  if (exitCode({ hits }) !== 0) process.exit(1);
  console.log(`Product name OK: ${files} files write SaveSlot where people read it.`);
}
