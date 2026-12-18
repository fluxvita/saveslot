// The official skills (04-contract «skills»), after the built-in guide to writing a slot's schema
// document: the guides for keeping one kind of record that are released with saveslot, from the skills package this version depends on, so that they name this
// version's tools. Without `id`, the list; with one, one file of that skill as its package has it.
// It reads no data of the tenant: the same answer for every credential with saveslot.read,
// whatever its range, and nothing in the read_log. A deployment may hide skills by id: a hidden
// one is not listed, and reading it is `not_found`, as for one that does not exist.

import {
  SLOT_DOCUMENT_DESCRIPTION,
  SLOT_DOCUMENT_GUIDE,
  SLOT_DOCUMENT_ID,
} from "@fluxvita/saveslot-contract";
import { taskOf } from "@fluxvita/saveslot-kernel";
import { officialCatalog, officialPackages } from "@fluxvita/saveslot-skills";
import { ContractError } from "./contract-error.ts";

/** One skill: when to use it, and its files by path. */
export interface ReleasedSkill {
  readonly description: string;
  readonly files: ReadonlyMap<string, string>;
}
type Skill = ReleasedSkill;

/**
 * The built-in guide (04-contract «skills»): how a slot's schema document is written, released
 * with the service itself, so that it is there whatever skills package or hidden ids a deployment
 * has.
 */
const BUILT_IN: Skill = {
  description: SLOT_DOCUMENT_DESCRIPTION,
  files: new Map([["SKILL.md", SLOT_DOCUMENT_GUIDE]]),
};

let loaded: ReadonlyMap<string, Skill> | { readonly failed: unknown } | undefined;

/** The skills as the package has them, each with when to use it and its files by path. */
function fromPackage(): ReadonlyMap<string, Skill> {
  const files = new Map(
    officialPackages().map((p) => [p.id, new Map(p.files.map((f) => [f.path, f.content]))]),
  );
  return new Map(
    officialCatalog().skills.map((s) => [
      s.id,
      { description: s.description, files: files.get(s.id) ?? new Map<string, string>() },
    ]),
  );
}

let load: () => ReadonlyMap<string, Skill> = fromPackage;

/**
 * The skills, read once. A package the check refuses fails the same way on every later call,
 * with the same error, and is not read again.
 */
function all(): ReadonlyMap<string, Skill> {
  if (loaded === undefined) {
    try {
      loaded = load();
    } catch (e) {
      loaded = { failed: e };
    }
  }
  if ("failed" in loaded) throw loaded.failed;
  return loaded as ReadonlyMap<string, Skill>;
}

/** For a test: read the skills with `from` (the package's by default) on the next call. */
export function readSkillsWith(from: () => ReadonlyMap<string, ReleasedSkill> = fromPackage): void {
  load = from;
  loaded = undefined;
}

/**
 * A skill as this version releases it, hidden or not: what a surface checks a result's text
 * against before it writes it as saveslot's own (05-surfaces «`skill_read`»).
 */
export const releasedSkill = (id: string): ReleasedSkill | undefined =>
  id === SLOT_DOCUMENT_ID ? BUILT_IN : all().get(id);

/** Every skill this version releases, by id, hidden or not: the built-in guide first. */
export const releasedSkills = (): ReadonlyMap<string, ReleasedSkill> =>
  new Map([[SLOT_DOCUMENT_ID, BUILT_IN], ...[...all()].filter(([k]) => k !== SLOT_DOCUMENT_ID)]);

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
  // As every operation's (04-contract «Tasks, paging and accompanying information»): the kernel's rules for it.
  taskOf(p, null);
  const id = text(p, "id");
  const file = text(p, "file");
  // The built-in guide, read before the package is: slot_create's document can be written even
  // when the skills package is refused.
  if (id === SLOT_DOCUMENT_ID) return fileOf(id, BUILT_IN, file);
  // The built-in guide first, which no deployment hides (it is how slot_create's document is
  // written); then the official skills, by id.
  const shown: [string, Skill][] = [
    [SLOT_DOCUMENT_ID, BUILT_IN],
    ...[...all()]
      .filter(([k]) => !hidden.has(k) && k !== SLOT_DOCUMENT_ID)
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  ];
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
  return fileOf(id, skill, file);
}

/** One file of a skill: `SKILL.md` when `file` is not given. */
function fileOf(id: string, skill: Skill, file: string | undefined): SkillsFile {
  const path = file ?? "SKILL.md";
  const content = skill.files.get(path);
  if (content === undefined)
    throw new ContractError("not_found", "no such file in this skill", {
      reason: "skill_file",
      param: "file",
    });
  return { id, file: path, text: content, files: [...skill.files.keys()].sort() };
}
