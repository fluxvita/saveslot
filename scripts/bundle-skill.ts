// Puts saveslot's skill beside the `saveslot` package's build, so that it is published with the
// package (06-cli §3.5: "The same copy is published with the `saveslot` package"): the repository's
// `skills/saveslot/` copied to `packages/saveslot/skills/saveslot/`. Run by the package's `prepack`,
// before `pnpm pack` and `pnpm publish`; the copy is not committed.
//
// Usage: node scripts/bundle-skill.ts

import { cpSync, existsSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

/** Copies the skill under `root` into the entry package; returns the directory written. */
export function bundleSkill(root: string): string {
  const from = join(root, "skills", "saveslot");
  const to = join(root, "packages", "saveslot", "skills", "saveslot");
  if (!existsSync(join(from, "SKILL.md"))) throw new Error(`no skill at ${from}`);
  rmSync(join(root, "packages", "saveslot", "skills"), { recursive: true, force: true });
  cpSync(from, to, { recursive: true });
  return to;
}

if (import.meta.main) {
  console.log(bundleSkill(resolve(import.meta.dirname, "..")));
}
