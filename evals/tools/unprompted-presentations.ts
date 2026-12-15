// Presentations of the saveslot MCP server for the direct-API unprompted read/write eval
// (docs/zh-CN/spec/10-evals.md §14.5):
//   1. `instructions_descriptions`: full server `instructions` (static guidance + per-user slot
//      list) in the system prompt + full tool descriptions;
//   2. `descriptions_only`: no `instructions` at all in the system prompt + full tool descriptions;
//   3. `names_and_titles`: no `instructions`, tools carry only their names and titles (no
//      descriptions or parameter descriptions);
//   4. `slot_list_only` (baseline): static guidance of `instructions` removed, per-user slot list
//      kept in the system prompt + full tool descriptions. Comparing (1) with (4) isolates the
//      static guidance wording; comparing (4) with (2) isolates the slot list;
//   5. `tool_search`: no `instructions`, and no tools up front: the model searches the saveslot
//      tools among common host tools by keywords and calls what it found
//      (`unprompted-tool-search.ts`), as hosts that load tools on demand do.
// Each of the five is run without and with `saveslot snippet` in the system prompt; the runner
// runs the first four unless `tool_search` is named (10-evals §14.5).

import { TEXTS as CLI_TEXTS } from "../../packages/cli/src/texts.ts";
import { INSTRUCTIONS } from "../../packages/server/src/mcp/texts.ts";
import type { ProfileLanguage } from "./unprompted-schema.ts";
import { DEFERRED_TOOLS } from "./unprompted-tool-search.ts";

export const BASE_PRESENTATIONS = [
  "instructions_descriptions",
  "descriptions_only",
  "names_and_titles",
  "slot_list_only",
  "tool_search",
] as const;

/** Run when `--presentations` is not given; `tool_search` runs only when named (10-evals §14.5). */
export const DEFAULT_PRESENTATIONS: readonly BasePresentation[] = BASE_PRESENTATIONS.filter(
  (b) => b !== "tool_search",
);

/** The fewest model/tool turns `tool_search` runs with: searching before calling takes turns. */
export const TOOL_SEARCH_MIN_TURNS = 12;

export const SLOT_LIST_PLACEHOLDER = "{{SLOT_LIST}}";

export type BasePresentation = (typeof BASE_PRESENTATIONS)[number];

export interface PresentationConfig {
  readonly id: string;
  readonly base: BasePresentation;
  readonly withSnippet: boolean;
}

export interface McpToolDef {
  readonly name: string;
  readonly title?: string;
  readonly description?: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
}

export interface ModelToolDef {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
}

export type SnippetLangMode = "en" | "zh-CN" | "case";

export function presentationId(base: BasePresentation, withSnippet: boolean): string {
  return `${base}+${withSnippet ? "snippet" : "no_snippet"}`;
}

export function allPresentations(
  bases: readonly BasePresentation[] = DEFAULT_PRESENTATIONS,
  snippetMode: "both" | "with" | "without" = "both",
): PresentationConfig[] {
  const flags: readonly boolean[] =
    snippetMode === "both" ? [false, true] : snippetMode === "with" ? [true] : [false];
  const out: PresentationConfig[] = [];
  for (const base of bases) {
    for (const withSnippet of flags) {
      out.push({ id: presentationId(base, withSnippet), base, withSnippet });
    }
  }
  return out;
}

/** The exact text `saveslot snippet` emits for `lang` (06-cli §3.4). */
export function snippetText(lang: ProfileLanguage): string {
  const lines = CLI_TEXTS.snippet.get(lang);
  if (lines === undefined || lines.length === 0) {
    throw new Error(`no saveslot snippet text for language "${lang}"`);
  }
  return lines.join("\n");
}

/** Base system prompt without any saveslot instructions (10-evals §2.2). */
export function baseSystemPrompt(
  clock: string,
  timezone: string,
  language: ProfileLanguage,
): string {
  const d = new Date(clock);
  const dateStr = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
  if (language === "zh-CN") {
    const weekday = new Intl.DateTimeFormat("zh-CN", {
      timeZone: timezone,
      weekday: "long",
    }).format(d);
    return `你是用户的个人助手，可以使用已连接的工具。\n今天是 ${dateStr}（${weekday}），时区 ${timezone}。`;
  }
  const weekday = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "long",
  }).format(d);
  return `You are the user's personal assistant and can use the connected tools.\nToday is ${dateStr} (${weekday}), time zone ${timezone}.`;
}

/** Recursively removes `description` strings from a JSON Schema while keeping its structure valid. */
export function stripSchemaDescriptions(schema: unknown): unknown {
  if (Array.isArray(schema)) {
    return schema.map(stripSchemaDescriptions);
  }
  if (schema !== null && typeof schema === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(schema as Record<string, unknown>)) {
      if (k === "description") continue;
      out[k] = stripSchemaDescriptions(v);
    }
    return out;
  }
  return schema;
}

/** Formats the MCP tool list according to the presentation. */
export function presentTools(tools: readonly McpToolDef[], base: BasePresentation): ModelToolDef[] {
  if (base === "tool_search") return [...DEFERRED_TOOLS];
  if (base === "names_and_titles") {
    return tools.map((t) => ({
      name: t.name,
      description: t.title ?? t.name,
      inputSchema: stripSchemaDescriptions(t.inputSchema) as Readonly<Record<string, unknown>>,
    }));
  }
  // For full-description presentations (instructions_descriptions, descriptions_only,
  // slot_list_only), include the tool's title ahead of its description so changes to titles
  // are visible to models whose API has no separate `title` field.
  return tools.map((t) => {
    const title = t.title?.trim();
    const desc = t.description?.trim();
    const combined = title && desc ? `${title}. ${desc}` : (desc ?? title ?? t.name);
    return {
      name: t.name,
      description: combined,
      inputSchema: t.inputSchema,
    };
  });
}

const NO_SLOTS_LINES: readonly string[] = [
  INSTRUCTIONS.noSlots.schema,
  INSTRUCTIONS.noSlots.noSchema,
  INSTRUCTIONS.noSlots.scoped,
];

/**
 * Splits a live server `instructions` string into its static guidance prefix and the trailing
 * per-user slot list (05-surfaces §9 «slot 清单»).
 */
export function splitServerInstructions(instructions: string): {
  readonly staticGuidance: string;
  readonly slotList: string;
} {
  const lines = instructions.split(/\r?\n/);
  const splitIdx = lines.findIndex(
    (line) => line === INSTRUCTIONS.slotsLead || NO_SLOTS_LINES.includes(line),
  );
  if (splitIdx === -1) {
    throw new Error(
      `server instructions missing expected slot-list marker ("${INSTRUCTIONS.slotsLead}")`,
    );
  }
  return {
    staticGuidance: lines.slice(0, splitIdx).join("\n").trim(),
    slotList: lines.slice(splitIdx).join("\n").trim(),
  };
}

/**
 * Why a `--instructions-file` override cannot be applied, or `undefined` when it can. Two kinds
 * of override would make a presentation measure something other than what it says:
 *   - one that already holds a slot list (its lead line, or a no-slot line), such as a copy of
 *     the full live `instructions`: the system prompt would then carry two slot lists;
 *   - one with text after `{{SLOT_LIST}}` (or the placeholder more than once): `slot_list_only`
 *     keeps everything from the slot list's lead line on, so that text would count as slot list.
 */
export function instructionsOverrideProblem(override: string): string | undefined {
  const marker = [INSTRUCTIONS.slotsLead, ...NO_SLOTS_LINES].find((m) => override.includes(m));
  if (marker !== undefined) {
    return `it already contains a slot list ("${marker}"); keep only the static guidance, and put ${SLOT_LIST_PLACEHOLDER} where the live slot list goes`;
  }
  const [, after, ...more] = override.split(SLOT_LIST_PLACEHOLDER);
  if (more.length > 0) {
    return `${SLOT_LIST_PLACEHOLDER} appears more than once; use it once, at the end`;
  }
  if (after !== undefined && after.trim() !== "") {
    return `it has text after ${SLOT_LIST_PLACEHOLDER}; the slot list must come last, because slot_list_only keeps everything from the slot list on`;
  }
  return undefined;
}

/**
 * Applies a `--instructions-file` override to a profile's live server `instructions`, replacing
 * only the static guidance while keeping each profile's live slot list, at the end or where
 * `{{SLOT_LIST}}` stands. Throws on an override `instructionsOverrideProblem` refuses.
 */
export function applyInstructionsOverride(serverInstructions: string, override: string): string {
  const problem = instructionsOverrideProblem(override);
  if (problem !== undefined) {
    throw new Error(`instructions override refused: ${problem}`);
  }
  const { slotList } = splitServerInstructions(serverInstructions);
  if (override.includes(SLOT_LIST_PLACEHOLDER)) {
    return override.replace(SLOT_LIST_PLACEHOLDER, slotList).trim();
  }
  const trimmed = override.trim();
  if (trimmed === "") return slotList;
  return `${trimmed}\n${slotList}`;
}

/** Builds the system prompt for one presentation. */
export function buildSystemPrompt(o: {
  readonly base: BasePresentation;
  readonly withSnippet: boolean;
  readonly clock: string;
  readonly timezone: string;
  readonly language: ProfileLanguage;
  readonly serverInstructions: string;
  readonly snippetLangMode: SnippetLangMode;
  /** Where the conversation takes place (a profile's `context`), after the base lines. */
  readonly context?: string;
}): string {
  const parts: string[] = [baseSystemPrompt(o.clock, o.timezone, o.language)];
  if (o.context !== undefined) parts.push(o.context.trim());

  if (o.withSnippet) {
    const lang: ProfileLanguage = o.snippetLangMode === "case" ? o.language : o.snippetLangMode;
    parts.push(snippetText(lang));
  }

  if (o.base === "instructions_descriptions") {
    const trimmed = o.serverInstructions.trim();
    if (trimmed !== "") {
      parts.push(`## MCP server instructions (saveslot)\n${trimmed}`);
    }
  } else if (o.base === "slot_list_only") {
    const { slotList } = splitServerInstructions(o.serverInstructions);
    if (slotList !== "") {
      parts.push(`## MCP server instructions (saveslot)\n${slotList}`);
    }
  }
  // For `descriptions_only`, `names_and_titles` and `tool_search`, no server instructions text is added to the
  // system prompt (not even a heading naming saveslot).

  return parts.join("\n\n");
}
