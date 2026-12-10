import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { listingOf } from "./catalog.ts";
import { checkSkillPackage } from "./format/skill-package.ts";
import { BUILTIN_TEMPLATES } from "./schemas/index.ts";
import { skillFiles, skillIds } from "./skills-folder.ts";

/** The template library's tags as migration 0021 seeds them. */
const TAGS = ["work", "health", "family", "finance", "other"];

/**
 * The data sources a package recommends, as the check takes them. Which sources the console offers
 * is decided where the catalog is (the admin console), so here every one is taken as offered.
 */
const sourcesOf = (id: string) => {
  const file = skillFiles(id).find((f) => f.path === "recommended-sources.json");
  const ids = file ? (JSON.parse(file.content) as { id: string }[]).map((s) => s.id) : [];
  return new Map(ids.map((source) => [source, { listed: true }]));
};

describe("the official templates' Skill packages", () => {
  const ids = skillIds();

  it("are every official template, each in a folder named for its id", () => {
    expect(ids).toEqual(BUILTIN_TEMPLATES.map((t) => t.id).sort());
  });

  it.each(ids)("%s passes the package check, and lists with a name, summary and category", (id) => {
    const files = skillFiles(id);
    const { issues, skill } = checkSkillPackage(files, sourcesOf(id), TAGS);
    expect(issues).toEqual([]);
    expect(skill?.summary.name).toBe(id);
    if (!skill) return;
    const listing = listingOf(skill.summary);
    expect(listing.path).toBe(`/skills/${id}/SKILL.md`);
    expect(skill.summary.console.opener?.en).toContain("{skill_url}");
    expect(skill.summary.console.opener?.["zh-CN"]).toContain("{skill_url}");
    // The memory table names the Skill it was made from, as the agent fills in.
    const memory = JSON.parse(
      files.find((f) => f.path === "references/table-schemas/memory.json")?.content ?? "{}",
    ) as { description?: string };
    const described = memory.description ?? "";
    expect(described).toContain("<Skill URL>");
    // In English and in Chinese, with the template's name in each.
    expect(described).toContain(`"${skill.summary.console.name?.en}"`);
    expect(described).toContain(`「${skill.summary.console.name?.["zh-CN"]}」`);
    // Within the kernel's 500 characters once the agent writes the address in, with room to spare
    // for a longer origin than the console's.
    const address = `https://app.saveslot.example.com/skills/${id}/SKILL.md`;
    expect([...described.replaceAll("<Skill URL>", address)].length).toBeLessThanOrEqual(500);
  });

  it("offers the templates for recording children only outside mainland China", () => {
    const regions = Object.fromEntries(
      ids.map((id) => {
        const { skill } = checkSkillPackage(skillFiles(id), sourcesOf(id), TAGS);
        return [id, skill ? listingOf(skill.summary).regions : []];
      }),
    );
    expect(regions["baby-care"]).toEqual(["global"]);
    expect(regions["school-family"]).toEqual(["global"]);
    expect(regions["fitness-log"]).toEqual(["global", "cn"]);
  });

  it("compiles every base table reference as a kernel draft", () => {
    const env = { ...process.env };
    delete env["NODE_OPTIONS"];
    const out = execFileSync(
      process.execPath,
      [fileURLToPath(new URL("./kernel-compile.fixture.ts", import.meta.url))],
      { env, encoding: "utf8" },
    );
    const { refused, skipped } = JSON.parse(out);
    expect(refused).toEqual([]);
    // Derived tables are checked for form only: see the fixture.
    expect(skipped).toEqual(["fitness-log/references/table-schemas/rule-derived.json"]);
  });
});
