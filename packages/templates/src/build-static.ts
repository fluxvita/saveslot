import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { listingOf, referencesOf, SKILLS_PATH, type SkillList } from "./catalog.ts";
import { checkSkillPackage } from "./format/skill-package.ts";
import type { SkillPackageFile } from "./format/types.ts";
import { officialPackages } from "./skills-folder.ts";

/** The template library's tags the official templates may carry in `console.json`. */
export const TEMPLATE_TAGS: readonly string[] = ["work", "health", "family", "finance", "other"];

/** A template's package: its id and its files. */
export interface TemplatePackage {
  id: string;
  files: SkillPackageFile[];
}

/**
 * Checks every package, and lists them as `/skills/index.json` has them. Throws, naming the
 * package and its errors, when one does not pass its check or is not named for its id. Every data
 * source a package recommends is taken as offered: which ones a host offers is the host's to say.
 */
export function catalogOf(packages: readonly TemplatePackage[]): SkillList {
  return { skills: checkedOf(packages).map(({ listing }) => listing) };
}

/** The official templates' list, from the packages this package ships. */
export const officialCatalog = (): SkillList => catalogOf(officialPackages());

function checkedOf(packages: readonly TemplatePackage[]) {
  return packages.map(({ id, files }) => {
    const sources = files.find((f) => f.path === "recommended-sources.json");
    const known = new Map(
      (sources ? (JSON.parse(sources.content) as { id: string }[]) : []).map((s) => [
        s.id,
        { listed: true },
      ]),
    );
    const { issues, skill } = checkSkillPackage(files, known, TEMPLATE_TAGS);
    const errors = issues.filter((issue) => issue.severity === "error");
    if (!skill || errors.length || skill.summary.name !== id)
      throw new Error(`${id}: ${JSON.stringify(errors.length ? errors : "name does not match")}`);
    return { id, files, listing: listingOf(skill.summary, referencesOf(files)) };
  });
}

/**
 * Writes the static files a host serves: each Skill's files at `/skills/<id>/…` and the list of
 * them at `/skills/index.json`. `out` is the folder the host serves at its root; what was under
 * `skills/` there is replaced, and nothing else is touched. Refuses to write anything when a
 * package does not pass its check. With `listOnly`, only the list (for a host that needs the
 * templates' names alone), with no Skill files beside it.
 */
export function buildStatic(
  out: string,
  packages: readonly TemplatePackage[],
  { listOnly = false }: { listOnly?: boolean } = {},
): SkillList {
  const checked = checkedOf(packages);
  const list: SkillList = { skills: checked.map(({ listing }) => listing) };
  const write = (path: string, content: string) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  };
  const skills = join(out, SKILLS_PATH);
  rmSync(skills, { recursive: true, force: true });
  if (!listOnly)
    for (const { id, files } of checked)
      for (const file of files) write(join(skills, id, file.path), file.content);
  write(join(skills, "index.json"), `${JSON.stringify(list, null, 2)}\n`);
  return list;
}

/**
 * The official templates' static files, as `buildStatic` writes them, from the packages this
 * package ships.
 */
export function buildOfficialStatic(out: string, options: { listOnly?: boolean } = {}): SkillList {
  return buildStatic(out, officialPackages(), options);
}
