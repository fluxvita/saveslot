// Where the skill is taken from (06-cli §3.5 «Skill»): the copy shipped beside the build, or the
// repository's own in a checkout; never another package's directory of the same relative path.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { skillDirOf } from "./skill-dir.ts";

const dirs: string[] = [];
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), "saveslot-skilldir-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const skill = (dir: string) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), "---\nname: saveslot\n---\n");
};
const moduleIn = (dir: string) => pathToFileURL(join(dir, "dispatch.js"));

describe("the skill's directory", () => {
  it("an installed package: its own copy; without one, not node_modules/skills/saveslot", () => {
    const nm = join(temp(), "node_modules");
    const dist = join(nm, "@fluxvita", "saveslot", "dist");
    mkdirSync(dist, { recursive: true });
    // Another package named `skills` at the same relative path as the repository's.
    skill(join(nm, "skills", "saveslot"));
    expect(skillDirOf(moduleIn(dist))).toBeUndefined();
    skill(join(nm, "@fluxvita", "saveslot", "skills", "saveslot"));
    expect(skillDirOf(moduleIn(dist))).toBe(
      join(nm, "@fluxvita", "saveslot", "skills", "saveslot"),
    );
  });

  it("a checkout: the repository's skills/saveslot, from the source or the build", () => {
    const root = temp();
    mkdirSync(join(root, "packages", "saveslot", "src"), { recursive: true });
    writeFileSync(join(root, "packages", "saveslot", "package.json"), "{}");
    skill(join(root, "skills", "saveslot"));
    expect(skillDirOf(moduleIn(join(root, "packages", "saveslot", "src")))).toBe(
      join(root, "skills", "saveslot"),
    );
  });

  it("this repository's, as the tests run it", () => {
    expect(skillDirOf(new URL("./dispatch.ts", import.meta.url))).toMatch(/\/skills\/saveslot$/);
  });
});
