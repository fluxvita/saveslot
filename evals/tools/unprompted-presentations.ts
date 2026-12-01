// Presentations of the saveslot MCP server for the direct-API unprompted read/write eval
// (docs/zh-CN/spec/10-evals.md):
//   1. `instructions_descriptions`: server `instructions` in the system prompt + full tool descriptions;
//   2. `descriptions_only`: no `instructions` in the system prompt + full tool descriptions;
//   3. `names_and_titles`: no `instructions`, tools carry only their names and titles (no
//      descriptions or parameter descriptions);
//   4. `empty_instructions`: baseline — same host slot for server `instructions` as (1), with
//      empty `instructions` (no server wording and no slot list) + full tool descriptions.
// Each of the four is run without and with `saveslot snippet` in the system prompt.

import { TEXTS as CLI_TEXTS } from "../../packages/cli/src/texts.ts";
import type { ProfileLanguage } from "./unprompted-schema.ts";

export const BASE_PRESENTATIONS = [
  "instructions_descriptions",
  "descriptions_only",
  "names_and_titles",
  "empty_instructions",
] as const;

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
  bases: readonly BasePresentation[] = BASE_PRESENTATIONS,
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
  if (base === "names_and_titles") {
    return tools.map((t) => ({
      name: t.name,
      description: t.title ?? t.name,
      inputSchema: stripSchemaDescriptions(t.inputSchema) as Readonly<Record<string, unknown>>,
    }));
  }
  // For full-description presentations (instructions_descriptions, descriptions_only,
  // empty_instructions), include the tool's title ahead of its description so changes to titles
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

/** Builds the system prompt for one presentation. */
export function buildSystemPrompt(o: {
  readonly base: BasePresentation;
  readonly withSnippet: boolean;
  readonly clock: string;
  readonly timezone: string;
  readonly language: ProfileLanguage;
  readonly serverInstructions: string;
  readonly snippetLangMode: SnippetLangMode;
}): string {
  const parts: string[] = [baseSystemPrompt(o.clock, o.timezone, o.language)];

  if (o.withSnippet) {
    const lang: ProfileLanguage = o.snippetLangMode === "case" ? o.language : o.snippetLangMode;
    parts.push(snippetText(lang));
  }

  if (o.base === "instructions_descriptions") {
    const trimmed = o.serverInstructions.trim();
    if (trimmed !== "") {
      parts.push(`## MCP server instructions (saveslot)\n${trimmed}`);
    }
  }
  // For `empty_instructions` (baseline), `descriptions_only`, and `names_and_titles`, no server
  // instructions text is added to the system prompt (not even a heading naming saveslot).

  return parts.join("\n\n");
}
