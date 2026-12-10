import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { listingOf, referencesOf, SKILLS_PATH, type SkillList } from "./catalog.ts";
import { checkSkillPackage } from "./format/skill-package.ts";
import type { SkillPackageFile } from "./format/types.ts";

/**
 * The templates whose Slots, made before the templates moved here, name a guide at the console's old
 * address (`/template-refs/<folder>/template.md`): the same Skill is published there too, in the old
 * folder's shape, so their agents keep finding it and what it refers to. The old list
 * (`/template-refs/index.json`) is kept in its old shape for whatever still reads it.
 */
export const OLD_GUIDES: Readonly<Record<string, string>> = {
  "fitness-log": "health",
  "baby-care": "baby-care",
};

/** The template library's tags as migration 0021 seeds them, which `console.json` may name. */
export const TEMPLATE_TAGS = ["work", "health", "family", "finance", "other"];

/**
 * Writes the static files the console serves (`docs/06-slot-templates.md`): each Skill's files at
 * `/skills/<id>/…`, the list of them at `/skills/index.json`, and the old guides' addresses. `out` is
 * the folder served at the console's root; what was there under those paths is replaced. Refuses to
 * write anything when a package does not pass its check. With `listOnly`, only the list: what the
 * admin console reads (the templates' names), with no Skill files or old guides beside it.
 */
export function buildStatic(
  out: string,
  packages: { id: string; files: SkillPackageFile[] }[],
  { listOnly = false }: { listOnly?: boolean } = {},
): SkillList {
  const checked = packages.map(({ id, files }) => {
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
    return { id, files, skill };
  });
  const list: SkillList = {
    skills: checked.map(({ skill, files }) => listingOf(skill.summary, referencesOf(files))),
  };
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
  // The old guides: `template.md`, which those Slots name, its references both where the Skill keeps
  // them (`references/`) and where the old guide did (`resources/`), the Skill's own `SKILL.md` for an
  // agent that goes looking for it beside the guide, and the old list of the two.
  const refs = join(out, "template-refs");
  rmSync(refs, { recursive: true, force: true });
  if (listOnly) return list;
  const oldList: unknown[] = [];
  for (const [id, folder] of Object.entries(OLD_GUIDES)) {
    const found = checked.find((item) => item.id === id);
    if (!found) continue;
    const old = join(refs, folder);
    for (const file of found.files) {
      write(join(old, file.path), file.content);
      if (file.path === "SKILL.md") write(join(old, "template.md"), file.content);
      if (file.path.startsWith("references/"))
        write(join(old, `resources/${file.path.slice("references/".length)}`), file.content);
    }
    const listing = list.skills.find((item) => item.id === id);
    if (listing)
      oldList.push({
        id: folder,
        name: { en: listing.name.en, zh: listing.name["zh-CN"] },
        for: { en: listing.summary.en, zh: listing.summary["zh-CN"] },
        tags: listing.tags,
        ...(listing.recommended_sources.length
          ? { sources: listing.recommended_sources.map((source) => source.id) }
          : {}),
        guide: `/template-refs/${folder}/template.md`,
      });
  }
  write(join(refs, "index.json"), `${JSON.stringify({ templates: oldList }, null, 2)}\n`);
  return list;
}
