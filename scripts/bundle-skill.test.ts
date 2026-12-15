// The skill copied beside the entry package's build, as it is packed and published (06-cli §3.5).

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { bundleSkill } from "./bundle-skill.ts";

const REPO = resolve(import.meta.dirname, "..");
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("bundling the skill", () => {
  it("copies skills/saveslot/ into the entry package, replacing an older copy whole", () => {
    const root = mkdtempSync(join(tmpdir(), "saveslot-bundle-"));
    dirs.push(root);
    mkdirSync(join(root, "skills", "saveslot", "references"), { recursive: true });
    writeFileSync(join(root, "skills", "saveslot", "SKILL.md"), "body\n");
    writeFileSync(join(root, "skills", "saveslot", "references", "a.md"), "a\n");
    mkdirSync(join(root, "packages", "saveslot", "skills", "saveslot"), { recursive: true });
    writeFileSync(join(root, "packages", "saveslot", "skills", "saveslot", "old.md"), "old\n");
    const to = bundleSkill(root);
    expect(to).toBe(join(root, "packages", "saveslot", "skills", "saveslot"));
    expect(readFileSync(join(to, "SKILL.md"), "utf8")).toBe("body\n");
    expect(readFileSync(join(to, "references", "a.md"), "utf8")).toBe("a\n");
    expect(() => readFileSync(join(to, "old.md"))).toThrow();
  });

  it("fails without a skill to copy", () => {
    const root = mkdtempSync(join(tmpdir(), "saveslot-bundle-"));
    dirs.push(root);
    expect(() => bundleSkill(root)).toThrow(/no skill/);
  });

  it("is run when the entry package is packed, and the package ships it", () => {
    const pkg = JSON.parse(readFileSync(join(REPO, "packages/saveslot/package.json"), "utf8")) as {
      scripts?: Record<string, string>;
      files: string[];
    };
    expect(pkg.scripts?.["prepack"]).toBe("node ../../scripts/bundle-skill.ts");
    expect(pkg.files).toContain("skills");
  });
});
