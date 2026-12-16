// The official skills (04-contract «skills»): the guides for keeping one kind of record that are
// released with saveslot, from the skills package this version depends on, so that they name this
// version's tools. Without `id`, the list; with one, one file of that skill as its package has it.
// It reads no data of the tenant: the same answer for every credential with saveslot.read,
// whatever its range, and nothing in the read_log. A deployment may hide skills by id: a hidden
// one is not listed, and reading it is `not_found`, as for one that does not exist.

import { officialCatalog, officialPackages } from "@fluxvita/saveslot-skills";
import { ContractError } from "./contract-error.ts";

/** One skill: when to use it, and its files by path. */
export interface ReleasedSkill {
  readonly description: string;
  readonly files: ReadonlyMap<string, string>;
}
type Skill = ReleasedSkill;

let loaded: ReadonlyMap<string, Skill> | undefined;

/** The skills of the package, read once: they do not change while the service runs. */
function all(): ReadonlyMap<string, Skill> {
  if (loaded !== undefined) return loaded;
  const files = new Map(
    officialPackages().map((p) => [p.id, new Map(p.files.map((f) => [f.path, f.content]))]),
  );
  loaded = new Map(
    officialCatalog().skills.map((s) => [
      s.id,
      { description: s.description, files: files.get(s.id) ?? new Map<string, string>() },
    ]),
  );
  return loaded;
}

/**
 * A skill as this version releases it, hidden or not: what a surface checks a result's text
 * against before it writes it as saveslot's own (05-surfaces «`skill_read`»).
 */
export const releasedSkill = (id: string): ReleasedSkill | undefined => all().get(id);

/** Every skill this version releases, by id, hidden or not. */
export const releasedSkills = (): ReadonlyMap<string, ReleasedSkill> => all();

const PARAMS: ReadonlySet<string> = new Set(["id", "file", "task"]);

function text(params: Record<string, unknown>, k: string): string | undefined {
  const v = params[k];
  if (v === undefined) return undefined;
  if (typeof v !== "string" || v === "")
    throw new ContractError("invalid_argument", `${k} is a non-empty string`, {
      reason: "malformed",
      param: k,
    });
  return v;
}

export interface SkillsList {
  readonly skills: readonly { readonly id: string; readonly description: string }[];
}

export interface SkillsFile {
  readonly id: string;
  readonly file: string;
  readonly text: string;
  readonly files: readonly string[];
}

/** `skills`: the list, or one file of one skill; `hidden`, the ids the deployment hides. */
export function skills(
  params: unknown,
  hidden: ReadonlySet<string> = new Set(),
): SkillsList | SkillsFile {
  if (typeof params !== "object" || params === null || Array.isArray(params))
    throw new ContractError("invalid_argument", "malformed", { reason: "malformed", param: "" });
  const p = params as Record<string, unknown>;
  for (const k of Object.keys(p))
    if (!PARAMS.has(k))
      throw new ContractError("invalid_argument", "malformed", { reason: "malformed", param: k });
  const id = text(p, "id");
  const file = text(p, "file");
  const shown = [...all()].filter(([k]) => !hidden.has(k)).sort(([a], [b]) => (a < b ? -1 : 1));
  if (id === undefined) {
    if (file !== undefined)
      throw new ContractError("invalid_argument", "file goes with id", {
        reason: "missing",
        param: "id",
      });
    return { skills: shown.map(([k, s]) => ({ id: k, description: s.description })) };
  }
  const skill = shown.find(([k]) => k === id)?.[1];
  if (skill === undefined)
    throw new ContractError("not_found", "no such skill", { reason: "skill", param: "id" });
  const path = file ?? "SKILL.md";
  const content = skill.files.get(path);
  if (content === undefined)
    throw new ContractError("not_found", "no such file in this skill", {
      reason: "skill_file",
      param: "file",
    });
  return { id, file: path, text: content, files: [...skill.files.keys()].sort() };
}
