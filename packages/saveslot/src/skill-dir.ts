// Where saveslot's skill is in this installation (06-cli §3.5 «Skill»), for the entry package.

import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * saveslot's skill (06-cli §3.5) for the module at `moduleUrl` (this one's, `src/` or `dist/`):
 * beside the build in the published package (scripts/bundle-skill.ts copies it there when packed),
 * or the repository's own `skills/saveslot/` in a checkout run from its source or its build;
 * undefined when neither is there. The repository's is taken only from a checkout (its root has
 * `packages/saveslot/`): in an installed package the same relative path is `node_modules/skills/`,
 * another package's.
 */
export function skillDirOf(moduleUrl: string | URL): string | undefined {
  const dir = (u: string) => fileURLToPath(new URL(u, moduleUrl)).replace(/\/$/, "");
  const bundled = dir("../skills/saveslot/");
  if (existsSync(`${bundled}/SKILL.md`)) return bundled;
  const root = dir("../../../");
  const checkout = dir("../../../skills/saveslot/");
  return existsSync(`${root}/packages/saveslot/package.json`) && existsSync(`${checkout}/SKILL.md`)
    ? checkout
    : undefined;
}
