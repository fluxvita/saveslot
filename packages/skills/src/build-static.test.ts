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
import { buildStatic, catalogOf, officialCatalog } from "./build-static.ts";
import type { SkillList } from "./catalog.ts";
import { officialPackages, skillIds } from "./skills-folder.ts";

const all = officialPackages;

describe("the static Skill files", () => {
  it("are every Skill's files and their list, and nothing else in the folder changes", () => {
    const out = mkdtempSync(join(tmpdir(), "skills-"));
    // What an earlier build left there goes.
    mkdirSync(join(out, "skills/gone"), { recursive: true });
    writeFileSync(join(out, "skills/gone/SKILL.md"), "old");
    // What the host keeps beside them stays.
    writeFileSync(join(out, "index.html"), "host");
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
      expect.objectContaining({
        path: "references/table-schemas/search_funnel.json",
        table: "search_funnel",
        kind: "derived",
      }),
      expect.objectContaining({
        path: "references/table-schemas/search_radar.json",
        table: "search_radar",
        kind: "derived",
      }),
    ]);
    expect(
      list.skills.find((s) => s.id === "fitness-log")?.references.map((r) => r.kind),
    ).toContain("derived");
    expect(
      existsSync(join(out, "skills/job-search/references/table-schemas/interviews.json")),
    ).toBe(true);
    expect(existsSync(join(out, "skills/gone"))).toBe(false);
    expect(read("index.html")).toBe("host");
    expect(list).toEqual(catalogOf(all()));
    expect(list).toEqual(officialCatalog());
  });

  it("are the list alone, when that is all a host asks for", () => {
    const out = mkdtempSync(join(tmpdir(), "skills-"));
    // A full build before: its Skill files go.
    buildStatic(out, all());
    const list = buildStatic(out, all(), { listOnly: true });
    expect(JSON.parse(readFileSync(join(out, "skills/index.json"), "utf8"))).toEqual(list);
    expect(readdirSync(join(out, "skills"))).toEqual(["index.json"]);
  });

  it("writes nothing when a package fails its check", () => {
    const out = mkdtempSync(join(tmpdir(), "skills-"));
    const broken = all().map((item) =>
      item.id === "job-search"
        ? { ...item, files: item.files.filter((file) => file.path !== "SKILL.md") }
        : item,
    );
    expect(() => buildStatic(out, broken)).toThrow(/job-search/);
    expect(() => catalogOf(broken)).toThrow(/job-search/);
    expect(existsSync(join(out, "skills"))).toBe(false);
  });
});
