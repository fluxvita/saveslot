import { compileNewSlot, loadRsql } from "@fluxvita/saveslot-kernel";
import { beforeAll, describe, expect, it } from "vitest";
import { TEMPLATE_TAGS } from "./build-static.ts";
import { listingOf } from "./catalog.ts";
import { checkSkillPackage } from "./format/skill-package.ts";
import { BUILTIN_TEMPLATES } from "./schemas/index.ts";
import { skillFiles, skillIds } from "./skills-folder.ts";

const TAGS = TEMPLATE_TAGS;

/**
 * The data sources a package recommends, as the check takes them. Which sources a host offers is
 * the host's to say, so here every one is taken as offered.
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
    expect(skill.summary.console.opener?.en).not.toMatch(/\btemplates?\b/i);
    expect(skill.summary.console.opener?.["zh-CN"]).not.toMatch(/模板/);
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
    // for a longer origin than this one.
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

  // A derived table's rule is compiled with the kernel's restricted SQL, which loads apart.
  beforeAll(loadRsql);

  it("compiles every table reference as a kernel draft, derived tables and alternatives too", () => {
    // A template's references together (they refer to each other). Two files naming one table are
    // alternative designs of it: every way of choosing one per table is compiled, base tables alone,
    // and a derived table's rule, written for one of the designs, must compile with one of them.
    const compile = (tables: Record<string, unknown>[]) =>
      compileNewSlot({
        document: { slot: "checked", base_version: null, timezone: "Asia/Shanghai", tables },
        slotId: `sl_${"4".repeat(16)}`,
        nextTableNumber: 1,
        nextRuleNumber: 1,
        existingSlotNames: [],
      } as never);
    const refused: { template: string; files: string; error: unknown }[] = [];
    const unmatched: string[] = [];
    let derived = 0;
    for (const id of ids) {
      const references = skillFiles(id)
        .filter((file) => /^references\/table-schemas\/[^/]+\.json$/.test(file.path))
        .map((file) => ({
          file: file.path,
          table: JSON.parse(file.content) as Record<string, unknown>,
        }));
      const byName = new Map<string, typeof references>();
      for (const r of references.filter((x) => x.table["kind"] !== "derived")) {
        const name = String(r.table["name"]);
        byName.set(name, [...(byName.get(name) ?? []), r]);
      }
      const choices = [...byName.values()].reduce<(typeof references)[]>(
        (all, designs) => all.flatMap((chosen) => designs.map((d) => [...chosen, d])),
        [[]],
      );
      for (const chosen of choices) {
        const result = compile(chosen.map((r) => r.table));
        if (!result.ok)
          refused.push({
            template: id,
            files: chosen.map((r) => r.file).join(", "),
            error: result.error,
          });
      }
      for (const rule of references.filter((x) => x.table["kind"] === "derived")) {
        derived += 1;
        const fits = choices.some((chosen) => compile([...chosen, rule].map((r) => r.table)).ok);
        if (!fits) unmatched.push(`${id}/${rule.file}`);
      }
    }
    expect(refused).toEqual([]);
    expect(unmatched).toEqual([]);
    // The derived tables were compiled with the rest, not passed over.
    expect(derived).toBeGreaterThan(0);
  });

  it("gives every table reference, and each of its fields, a display name in Chinese and English", () => {
    // A Slot made from a reference is shown by them from the start (03-data-model/07 «Display names»).
    const without: string[] = [];
    for (const id of ids)
      for (const file of skillFiles(id).filter((f) =>
        /^references\/table-schemas\/[^/]+\.json$/.test(f.path),
      )) {
        const table = JSON.parse(file.content) as Record<string, unknown> & {
          fields: Record<string, unknown>[];
        };
        for (const [at, label] of [
          ["", table["label"]],
          ...table.fields.map((f) => [`.${String(f["name"])}`, f["label"]] as const),
        ] as const) {
          const tags = label && typeof label === "object" ? Object.keys(label).sort() : [];
          if (tags.join() !== "en,zh-CN") without.push(`${id}/${file.path}${at}`);
        }
      }
    expect(without).toEqual([]);
  });

  it("fitness-log makes or updates one overview or trend page once a goal has two values, without asking (10-evals 12d)", () => {
    const guide = skillFiles("fitness-log").find((f) => f.path === "SKILL.md")?.content ?? "";
    const steps = guide.slice(guide.indexOf("## Guiding the person, step by step"));
    const step = steps.slice(steps.indexOf("\n4. "), steps.indexOf("\n5. "));
    for (const words of [
      "at least two values to compare",
      "without asking",
      "`artifact_list` for this Slot",
      "`artifact_blocks`",
      "`artifact_create`",
      "Give the link its result returns",
      "`artifact_update`",
      "rather than make another",
      "With a single value, record it",
    ])
      expect(step).toContain(words);
    // A source connected later leads to the same step.
    const sources = guide.slice(guide.indexOf("## Data sources"), guide.indexOf("## Two kinds"));
    expect(sources).toContain("make or update the page of step 4");
  });

  it.each(ids)(
    "%s says how to write and keep display names where it guides writing tables",
    (id) => {
      // The same words as the built-in guide `slot-document`, which it points to for the rest.
      const guide = skillFiles(id).find((f) => f.path === "SKILL.md")?.content ?? "";
      for (const words of [
        "`label`",
        "`aliases`",
        "`slot_definition`",
        "`label_invalid`",
        "skill_read slot-document",
      ])
        expect(guide).toContain(words);
    },
  );
});
