import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildStatic } from "./build-static.ts";
import type { SkillList } from "./catalog.ts";
import { skillFiles, skillIds } from "./skills-folder.ts";

const all = () => skillIds().map((id) => ({ id, files: skillFiles(id) }));

describe("the static Skill files", () => {
  it("are every Skill's files, their list, and the old guides' addresses", () => {
    const out = mkdtempSync(join(tmpdir(), "skills-"));
    // What an earlier build left there goes.
    mkdirSync(join(out, "skills/gone"), { recursive: true });
    writeFileSync(join(out, "skills/gone/SKILL.md"), "old");
    const list = buildStatic(out, all());
    const read = (path: string) => readFileSync(join(out, path), "utf8");
    expect(JSON.parse(read("skills/index.json")) as SkillList).toEqual(list);
    expect(list.skills.map((s) => s.id)).toEqual(skillIds());
    expect(read("skills/job-search/SKILL.md")).toContain("name: job-search");
    // What the template's page lists.
    expect(list.skills.find((s) => s.id === "job-search")?.references).toEqual([
      expect.objectContaining({
        path: "references/table-schemas/interviews.json",
        table: "interviews",
        kind: "base",
      }),
      expect.objectContaining({
        path: "references/table-schemas/job_applications.json",
        table: "job_applications",
      }),
      expect.objectContaining({ path: "references/table-schemas/memory.json", table: "memory" }),
    ]);
    expect(
      list.skills.find((s) => s.id === "fitness-log")?.references.map((r) => r.kind),
    ).toContain("derived");
    expect(
      existsSync(join(out, "skills/job-search/references/table-schemas/interviews.json")),
    ).toBe(true);
    expect(existsSync(join(out, "skills/gone"))).toBe(false);
    // Slots made before keep reading these.
    expect(read("template-refs/health/template.md")).toBe(read("skills/fitness-log/SKILL.md"));
    expect(read("template-refs/baby-care/template.md")).toBe(read("skills/baby-care/SKILL.md"));
    for (const path of [
      "template-refs/health/SKILL.md",
      "template-refs/health/references/table-schemas/memory.json",
      // Where the old guide kept them, which agents that read it may still ask for.
      "template-refs/health/resources/table-schemas/memory.json",
      "template-refs/baby-care/resources/table-schemas/daily-care.json",
    ])
      expect(existsSync(join(out, path)), path).toBe(true);
    // The old list, in its old shape.
    expect(JSON.parse(read("template-refs/index.json"))).toMatchObject({
      templates: [
        {
          id: "health",
          name: { en: "Fitness Log" },
          sources: expect.arrayContaining(["apple-health"]),
          guide: "/template-refs/health/template.md",
        },
        {
          id: "baby-care",
          name: { zh: "宝宝照护" },
          guide: "/template-refs/baby-care/template.md",
        },
      ],
    });
  });

  it("are the list alone, for the admin console, when that is all it asks for", () => {
    const out = mkdtempSync(join(tmpdir(), "skills-"));
    // A full build before: its Skill files and old guides go.
    buildStatic(out, all());
    const list = buildStatic(out, all(), { listOnly: true });
    expect(JSON.parse(readFileSync(join(out, "skills/index.json"), "utf8"))).toEqual(list);
    expect(readdirSync(join(out, "skills"))).toEqual(["index.json"]);
    expect(existsSync(join(out, "template-refs"))).toBe(false);
  });

  it("writes nothing when a package fails its check", () => {
    const out = mkdtempSync(join(tmpdir(), "skills-"));
    const broken = all().map((item) =>
      item.id === "job-search"
        ? { ...item, files: item.files.filter((file) => file.path !== "SKILL.md") }
        : item,
    );
    expect(() => buildStatic(out, broken)).toThrow(/job-search/);
    expect(existsSync(join(out, "skills"))).toBe(false);
  });
});
