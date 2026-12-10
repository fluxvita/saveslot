// `pnpm --dir packages/templates build:static <folder> [--list-only]`: writes the static Skill files
// into the folder an app serves at its root (see `buildStatic`). Run before the console builds or
// starts; the admin console, which reads only the templates' names, takes the list alone.
import { buildStatic } from "../src/build-static.ts";
import { skillFiles, skillIds } from "../src/skills-folder.ts";

const [out, ...flags] = process.argv.slice(2);
const listOnly = flags.includes("--list-only");
if (!out || flags.some((flag) => flag !== "--list-only")) {
  console.error("usage: build:static <folder served at the app's root> [--list-only]");
  process.exit(2);
}
const list = buildStatic(
  out,
  skillIds().map((id) => ({ id, files: skillFiles(id) })),
  { listOnly },
);
console.log(
  listOnly
    ? `wrote the list of ${list.skills.length} Skills to ${out}`
    : `wrote ${list.skills.length} Skills to ${out}`,
);
