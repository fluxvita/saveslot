// The official skills (04-contract «skills»): the list, one file of one skill, the refusals, and
// the skills a deployment hides.

import {
  FIELD_TYPES,
  SLOT_DOCUMENT_DESCRIPTION,
  SLOT_DOCUMENT_GUIDE,
  SLOT_DOCUMENT_ID,
} from "@fluxvita/saveslot-contract";
import { officialCatalog, skillFiles } from "@fluxvita/saveslot-skills";
import { describe, expect, it } from "vitest";
import { readSkillsWith, releasedSkill, skills } from "./skills.ts";

const ids = officialCatalog().skills.map((s) => s.id);
const refused = (params: unknown, hidden?: ReadonlySet<string>) => {
  try {
    skills(params, hidden);
  } catch (e) {
    const x = e as { code: string; detail: Record<string, unknown> };
    return { code: x.code, ...x.detail };
  }
  throw new Error("not refused");
};

describe("skills (04-contract «skills»)", () => {
  it("without id: the built-in guide first, then every skill of the package, by id, with when to use it", () => {
    const r = skills({}) as { skills: readonly { id: string; description: string }[] };
    expect(r.skills.map((s) => s.id)).toEqual([SLOT_DOCUMENT_ID, ...[...ids].sort()]);
    expect(r.skills.length).toBeGreaterThan(0);
    for (const s of r.skills) expect(s.description, s.id).not.toBe("");
    // task is every operation's, and changes nothing.
    expect(skills({ task: "setup" })).toEqual(r);
  });

  it("with id: SKILL.md by default, as the package has it, with the package's files", () => {
    const id = ids[0] as string;
    const files = skillFiles(id);
    const r = skills({ id }) as {
      id: string;
      file: string;
      text: string;
      files: readonly string[];
    };
    expect(r).toMatchObject({ id, file: "SKILL.md" });
    expect(r.text).toBe(files.find((f) => f.path === "SKILL.md")?.content);
    expect(r.files).toEqual(files.map((f) => f.path).sort());
    // Another file of the same skill, by its path in the package.
    const other = r.files.find((f) => f !== "SKILL.md") as string;
    expect(skills({ id, file: other })).toMatchObject({
      file: other,
      text: files.find((f) => f.path === other)?.content,
    });
  });

  it("refuses file without id, an unknown skill or file, and parameters it does not take", () => {
    const id = ids[0] as string;
    expect(refused({ file: "SKILL.md" })).toMatchObject({
      code: "invalid_argument",
      reason: "missing",
      param: "id",
    });
    expect(refused({ id: "no-such-skill" })).toMatchObject({
      code: "not_found",
      reason: "skill",
      param: "id",
    });
    for (const file of ["nothing.md", "../SKILL.md", `../${ids[1]}/SKILL.md`, "/SKILL.md"]) {
      expect(refused({ id, file }), file).toMatchObject({
        code: "not_found",
        reason: "skill_file",
        param: "file",
      });
    }
    expect(refused({ id, slot: "x" })).toMatchObject({ code: "invalid_argument", param: "slot" });
    expect(refused({ id: "" })).toMatchObject({
      code: "invalid_argument",
      reason: "malformed",
      param: "id",
    });
    expect(refused({ id: 3 })).toMatchObject({ code: "invalid_argument", param: "id" });
  });

  it("a skill the deployment hides is not listed, and reads as one that does not exist", () => {
    const [gone, kept] = ids as [string, string];
    const hidden = new Set([gone]);
    const r = skills({}, hidden) as { skills: readonly { id: string }[] };
    expect(r.skills.map((s) => s.id)).not.toContain(gone);
    expect(r.skills.map((s) => s.id)).toContain(kept);
    expect(refused({ id: gone }, hidden)).toEqual(refused({ id: "no-such-skill" }, hidden));
    expect(skills({ id: kept }, hidden)).toMatchObject({ id: kept });
  });
});

describe("skills: its task, and a package the check refuses", () => {
  it("takes task as every operation does: empty, too long or with a control character is refused", () => {
    for (const task of ["", "x".repeat(5000), "a\u0007b", 3]) {
      expect(refused({ task }), JSON.stringify(task)).toMatchObject({
        code: "invalid_argument",
        reason: "malformed",
        param: "task",
      });
    }
  });

  it("reads a refused package once: every later call fails the same way, not reading it again, but for the built-in guide", () => {
    let reads = 0;
    const broken = new Error("the skills package's check refused it");
    readSkillsWith(() => {
      reads++;
      throw broken;
    });
    try {
      for (let i = 0; i < 3; i++) expect(() => skills({})).toThrow(broken);
      expect(reads).toBe(1);
      // The built-in guide is the service's own: read all the same, so slot_create's document can
      // still be written; another skill's id fails as the list does.
      expect(skills({ id: SLOT_DOCUMENT_ID })).toMatchObject({ text: SLOT_DOCUMENT_GUIDE });
      expect(releasedSkill(SLOT_DOCUMENT_ID)?.files.get("SKILL.md")).toBe(SLOT_DOCUMENT_GUIDE);
      expect(() => skills({ id: "plant-care" })).toThrow(broken);
    } finally {
      readSkillsWith();
    }
    expect((skills({}) as { skills: unknown[] }).skills.length).toBeGreaterThan(0);
  });

  it("the built-in guide: how a slot's document is written, every field type in it; no deployment hides it", () => {
    expect(skills({ id: SLOT_DOCUMENT_ID })).toEqual({
      id: SLOT_DOCUMENT_ID,
      file: "SKILL.md",
      text: SLOT_DOCUMENT_GUIDE,
      files: ["SKILL.md"],
    });
    for (const type of FIELD_TYPES) expect(SLOT_DOCUMENT_GUIDE, type).toContain(`\`${type}\``);
    for (const key of ["`slot`", "`base_version`", "`timezone`", "`tables`", "`time`", "`fields`"])
      expect(SLOT_DOCUMENT_GUIDE, key).toContain(key);
    // Hidden by id: still listed first and read, as the service's own, not a package's skill.
    const hidden = new Set([SLOT_DOCUMENT_ID]);
    const listed = skills({}, hidden) as { skills: readonly { id: string; description: string }[] };
    expect(listed.skills[0]).toEqual({
      id: SLOT_DOCUMENT_ID,
      description: SLOT_DOCUMENT_DESCRIPTION,
    });
    expect(skills({ id: SLOT_DOCUMENT_ID }, hidden)).toMatchObject({ text: SLOT_DOCUMENT_GUIDE });
    // It has one file.
    expect(refused({ id: SLOT_DOCUMENT_ID, file: "references/x.md" })).toMatchObject({
      code: "not_found",
      reason: "skill_file",
    });
    // A surface writes it as saveslot's own (05 §6 `skill_read`).
    expect(releasedSkill(SLOT_DOCUMENT_ID)?.files.get("SKILL.md")).toBe(SLOT_DOCUMENT_GUIDE);
  });
});
