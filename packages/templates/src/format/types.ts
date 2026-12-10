/** Text in the two languages a template is written in: English and Simplified Chinese. */
export interface LocalizedText {
  en: string;
  "zh-CN": string;
}

/** Where a template sits in a host's picker. */
export type TemplateCategory = "personal" | "work" | "family";

/** The categories, in order. */
export const TEMPLATE_CATEGORIES: readonly TemplateCategory[] = ["personal", "work", "family"];

/**
 * A template library tag's id, one of those a host lists (`TEMPLATE_TAGS` for the official
 * templates); a template may carry several.
 */
export type TemplateTag = string;

/**
 * A service region a template can be offered in: `global`, or `cn` for mainland China. A host
 * filters its list by the region of the account it shows it to.
 */
export type TemplateRegion = "global" | "cn";

/** Every region, in order: where a template that names none is offered. */
export const TEMPLATE_REGIONS: readonly TemplateRegion[] = ["global", "cn"];

/** One table a template makes: its name and, when known, its column names, for showing. */
export interface TemplateTableView {
  name: LocalizedText;
  columns?: string[];
}

/** One file of a Skill package: a path relative to the package root, and its text. */
export interface SkillPackageFile {
  path: string;
  content: string;
}

/** A data source a Skill recommends, from its `recommended-sources.json`, in order. */
export interface SkillRecommendedSource {
  id: string;
  name: string;
}

/**
 * What a host's console shows from a Skill's optional `console.json`. `name`, `summary`, `category`
 * and `tags` are the template's details; null where the package does not give them.
 */
export interface SkillConsoleText {
  name: LocalizedText | null;
  summary: LocalizedText | null;
  category: TemplateCategory | null;
  tags: TemplateTag[] | null;
  /** The regions the template is offered in; null for all of them. */
  regions: TemplateRegion[] | null;
  /**
   * What a person copies to their agent to start; `{skill_url}` stands for the address the Skill is
   * read from.
   */
  opener: LocalizedText | null;
  /** When to use the template. */
  scenarios: LocalizedText[];
  /** Things a person might say that the template records. */
  examples: LocalizedText[];
}

/** A Skill package, summed up; its files are read separately. */
export interface SkillSummary {
  /** `name` in `SKILL.md`'s front matter: the template's id. */
  name: string;
  /** `description` in `SKILL.md`'s front matter: for agents, when to use the Skill. */
  description: string;
  recommended_sources: SkillRecommendedSource[];
  console: SkillConsoleText;
  files: { path: string; bytes: number; sha256: string }[];
}

/**
 * Something wrong with a Skill package (`error`) or worth a look (`warning`). `file` is the package
 * path at fault, or empty for the package as a whole; `line` (1-based) and `field` narrow it down.
 */
export interface SkillPackageIssue {
  severity: "error" | "warning";
  file: string;
  line?: number;
  field?: string;
  message: string;
}
