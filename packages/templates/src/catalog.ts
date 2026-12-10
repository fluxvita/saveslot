import {
  type LocalizedText,
  type SkillConsoleText,
  type SkillRecommendedSource,
  type SkillSummary,
  TEMPLATE_REGIONS,
  type TemplateCategory,
  type TemplateRegion,
} from "./format/types.ts";

// What a host's own types build on, without any Node API: a browser imports this module.
export {
  type LocalizedText,
  type SkillConsoleText,
  TEMPLATE_CATEGORIES,
  TEMPLATE_REGIONS,
  type TemplateCategory,
  type TemplateRegion,
  type TemplateTableView,
  type TemplateTag,
} from "./format/types.ts";

/** Where the static Skill files are served, under a host's origin: `/skills/<id>/SKILL.md`. */
export const SKILLS_PATH = "/skills";

/**
 * One template in the static list (`/skills/index.json`) a host and agents read: what a host shows
 * in lists, and where the agent reads the Skill. `regions` are the service regions the template is
 * offered in, as its `console.json` names them (all of them when it names none): templates for
 * recording children name `global` alone, since they are not offered in mainland China.
 */
export interface SkillListing {
  id: string;
  name: LocalizedText;
  summary: LocalizedText;
  category: TemplateCategory;
  tags: string[];
  /** For agents: when to use the Skill. */
  description: string;
  /** `SKILL.md`, under the host's origin. */
  path: string;
  regions: TemplateRegion[];
  recommended_sources: SkillRecommendedSource[];
  /**
   * The table references (`references/table-schemas/`), in file order: what the template's page
   * lists. An agent makes the tables, following the Skill.
   */
  references: SkillReference[];
}

/** One table reference: its file, under the Skill's folder, and the table it defines. */
export interface SkillReference {
  path: string;
  table: string;
  kind: "base" | "derived";
  /** The first sentence of the table's description, which says what one row is. */
  about: string;
}

/** The static list: every template, by id. */
export interface SkillList {
  skills: SkillListing[];
}

/** Where a template's `SKILL.md` is served. */
export const skillPath = (id: string, file = "SKILL.md") => `${SKILLS_PATH}/${id}/${file}`;

/**
 * A template's entry in the static list. Every official template's package names it, summarizes it
 * and gives its category (`console.json`); a package without them is refused by the tests.
 */
export function listingOf(
  skill: SkillSummary,
  references: readonly SkillReference[] = [],
): SkillListing {
  const { name, summary, category, tags } = skill.console;
  if (!name || !summary || !category)
    throw new Error(`${skill.name}: console.json needs name, summary and category`);
  return {
    id: skill.name,
    name,
    summary,
    category,
    tags: tags ?? [],
    description: skill.description,
    path: skillPath(skill.name),
    regions: [...(skill.console.regions ?? TEMPLATE_REGIONS)],
    recommended_sources: skill.recommended_sources,
    references: [...references],
  };
}

/** The table references among a package's files, as `listingOf` takes them. */
export function referencesOf(
  files: readonly { path: string; content: string }[],
): SkillReference[] {
  return files
    .filter((file) => /^references\/table-schemas\/[^/]+\.json$/.test(file.path))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((file) => {
      const table = JSON.parse(file.content) as {
        name?: unknown;
        kind?: unknown;
        description?: unknown;
      };
      const description = typeof table.description === "string" ? table.description : "";
      return {
        path: file.path,
        table: String(table.name),
        kind: table.kind === "derived" ? "derived" : "base",
        about: description.split(/(?<=\.)\s/)[0] ?? "",
      };
    });
}
