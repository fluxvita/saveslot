import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { SkillPackageFile } from "./format/types.ts";

/** The folder of the official templates' Skill packages, one folder per template id. */
export const SKILLS_DIR = join(import.meta.dirname, "../skills");

/** The template ids there are packages for, in order. */
export const skillIds = (): string[] =>
  readdirSync(SKILLS_DIR)
    .filter((name) => statSync(join(SKILLS_DIR, name)).isDirectory())
    .sort();

/** A package's files, with paths from its root. */
export function skillFiles(id: string): SkillPackageFile[] {
  const root = join(SKILLS_DIR, id);
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? walk(path) : [path];
    });
  return walk(root).map((path) => ({
    path: relative(root, path).split("\\").join("/"),
    content: readFileSync(path, "utf8"),
  }));
}

/** Every official template's package: its id and its files, in id order. */
export const officialPackages = (): { id: string; files: SkillPackageFile[] }[] =>
  skillIds().map((id) => ({ id, files: skillFiles(id) }));
