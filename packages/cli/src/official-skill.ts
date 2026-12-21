// An official skill installed into a host's skill directory (06-cli §3.5 «An official skill»):
// `saveslot skill install <host> --skill <id>`. Its files are read from the service through the
// `skills` operation (04-contract-types §4.9), `SKILL.md` and the list of its files first, then each
// other file; nothing is bundled into the CLI. Installing, updating and removing go through the same
// path as saveslot's own skill (skill.ts), in a directory named after the id.

import { MANIFEST, SKILL_NAME, withVersion } from "./skill.ts";

/** A skill's id as `--skill` takes it: the official ids' form, a directory's name on any system. */
export const SKILL_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Whether `id` can name an official skill's directory: its form, and not saveslot's own skill. */
export const isOfficialId = (id: string): boolean =>
  id.length <= 64 && SKILL_ID.test(id) && id !== SKILL_NAME;

/** The service's answer could not be installed: what is wrong with it, untrusted text. */
export class SkillAnswerBad extends Error {}

/**
 * A path as a file system that ignores case and Unicode normalization sees it (the macOS default):
 * two paths with one key name the same file there.
 */
const pathKey = (p: string): string => p.normalize("NFC").toLowerCase();

/**
 * A path in a skill as the service gives it, safe to write under the skill's directory: relative,
 * parts joined by `/`, none empty, `.` or `..`, no `\` or control character, and not the manifest
 * in any case.
 */
export function safeSkillPath(p: string): boolean {
  if (p === "" || p.length > 255 || pathKey(p) === MANIFEST) return false;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused.
  if (/[\\\u0000-\u001f\u007f]/.test(p)) return false;
  return p.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

type ReadSkill = (p: { id: string; file?: string }) => Promise<Record<string, unknown>>;

const fileOf = (r: Record<string, unknown>, id: string, file: string): string => {
  if (r["id"] !== id || r["file"] !== file || typeof r["text"] !== "string")
    throw new SkillAnswerBad(`${file}: not the file asked for`);
  return r["text"];
};

/**
 * The official skill's files, read from the service, with the version that installs it in the
 * description header of `SKILL.md`, as saveslot's own skill has it (06 §3.5 «Version»).
 */
export async function officialSkillFiles(
  read: ReadSkill,
  id: string,
  version: string,
): Promise<ReadonlyMap<string, string>> {
  const first = await read({ id });
  const md = fileOf(first, id, "SKILL.md");
  const list = first["files"];
  if (!Array.isArray(list) || !list.every((p): p is string => typeof p === "string"))
    throw new SkillAnswerBad("no list of its files");
  if (!list.includes("SKILL.md")) throw new SkillAnswerBad("no SKILL.md in its files");
  const bad = list.find((p) => !safeSkillPath(p));
  if (bad !== undefined) throw new SkillAnswerBad(`${bad}: not a path inside the skill`);
  const paths = [...new Set(list)].sort();
  // Two paths differing only in case or Unicode normalization would be one file where those are
  // ignored, and the manifest would list both, so the next run would see the directory as edited.
  const keys = paths.map(pathKey);
  const twin = paths.find((_, i) => keys.indexOf(keys[i] as string) !== i);
  if (twin !== undefined)
    throw new SkillAnswerBad(
      `${twin}: another path in the list is the same file where case and Unicode normalization are ignored`,
    );
  // A path that is also another one's directory cannot be written as both.
  const nested = paths.find((_, i) => keys.some((k) => k.startsWith(`${keys[i]}/`)));
  if (nested !== undefined) throw new SkillAnswerBad(`${nested}: both a file and a directory`);
  const out = new Map<string, string>();
  for (const p of paths) {
    out.set(p, p === "SKILL.md" ? md : fileOf(await read({ id, file: p }), id, p));
  }
  try {
    out.set("SKILL.md", withVersion(md, version));
  } catch (e) {
    throw new SkillAnswerBad(`SKILL.md: ${(e as Error).message}`);
  }
  return out;
}
