// Loader and validator for the unprompted read/write evaluation cases (evals/unprompted/*.yaml;
// docs/zh-CN/spec/10-evals.md). All profiles, slots, seed records and utterances are fictional,
// and user utterances must not name saveslot.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { parse } from "yaml";
import { templateDocument } from "../../packages/cli/src/templates.ts";

export type CaseKind = "read" | "write" | "none";
export type ProfileLanguage = "zh-CN" | "en";
/**
 * Which half of the cases a profile belongs to (10-evals §14.5): wording is tuned against `dev`;
 * `holdout` profiles are run only to accept a change, so a change cannot be fitted to them.
 */
export type ProfileSplit = "dev" | "holdout";

export interface UnpromptedSlotSpec {
  readonly name: string;
  readonly template?: string;
  readonly schema?: Readonly<Record<string, unknown>>;
  readonly timezone?: string;
}

export interface UnpromptedSeedSpec {
  readonly table: string;
  readonly intent?: "insert" | "update" | "correct" | "revoke";
  readonly entity_key?: Readonly<Record<string, unknown>>;
  readonly valid_from?: string;
  readonly valid_to?: string;
  readonly evidence: string;
  readonly set: Readonly<Record<string, unknown>>;
}

export interface UnpromptedExpect {
  readonly slot: string;
  readonly tables: readonly string[];
}

export interface UnpromptedCase {
  readonly id: string;
  readonly kind: CaseKind;
  readonly user: string;
  readonly expect?: UnpromptedExpect;
  /**
   * Read cases only: what a right answer contains. Each entry must appear in the reply; an entry
   * may list alternatives separated by `|` (e.g. `"1,234|1234"`).
   */
  readonly answer?: readonly string[];
}

export interface UnpromptedProfile {
  readonly id: string;
  readonly file: string;
  readonly language: ProfileLanguage;
  readonly split: ProfileSplit;
  readonly timezone: string;
  readonly clock: string;
  /**
   * Where the conversation takes place, put in the system prompt after the base lines (for a
   * conversation others can read, such as a group chat); absent for a one-to-one conversation.
   */
  readonly context?: string;
  readonly slots: readonly UnpromptedSlotSpec[];
  readonly seed: readonly UnpromptedSeedSpec[];
  readonly cases: readonly UnpromptedCase[];
}

const SLOT_NAME = /^[a-z][a-z0-9_]*$/;
const SAVESLOT_MENTION = /\bsaveslot\b/i;

/** The schema document for one slot spec: from a CLI template or inline schema. */
export function slotDocumentOf(
  slot: UnpromptedSlotSpec,
  defaultTimezone: string,
): Record<string, unknown> {
  const tz = slot.timezone ?? defaultTimezone;
  if (slot.template !== undefined) {
    const t = templateDocument(slot.template, slot.name, tz);
    if (t === undefined) {
      throw new Error(`slot "${slot.name}": unknown template "${slot.template}"`);
    }
    return t.doc as Record<string, unknown>;
  }
  if (slot.schema === undefined) {
    throw new Error(`slot "${slot.name}": requires either template or schema`);
  }
  return { ...slot.schema, slot: slot.name, base_version: null, timezone: tz };
}

/** All table names declared in a profile, keyed as `slot.table` -> `{ slot, table }`. */
export function profileTableMap(
  profile: UnpromptedProfile,
): ReadonlyMap<string, { readonly slot: string; readonly table: string }> {
  const out = new Map<string, { readonly slot: string; readonly table: string }>();
  for (const s of profile.slots) {
    const doc = slotDocumentOf(s, profile.timezone);
    const tables = doc["tables"];
    if (!Array.isArray(tables)) continue;
    for (const t of tables) {
      if (
        t !== null &&
        typeof t === "object" &&
        typeof (t as { name?: unknown }).name === "string"
      ) {
        const table = (t as { name: string }).name;
        out.set(`${s.name}.${table}`, { slot: s.name, table });
      }
    }
  }
  return out;
}

function asObj(x: unknown, where: string): Record<string, unknown> {
  if (x === null || typeof x !== "object" || Array.isArray(x)) {
    throw new Error(`${where}: expected an object`);
  }
  return x as Record<string, unknown>;
}

function asNonEmptyString(x: unknown, where: string): string {
  if (typeof x !== "string" || x.trim() === "") {
    throw new Error(`${where}: expected a non-empty string`);
  }
  return x;
}

/** Validates one parsed YAML object into an `UnpromptedProfile`. */
export function validateProfile(raw: unknown, file: string): UnpromptedProfile {
  const obj = asObj(raw, file);
  const id = asNonEmptyString(obj["id"], `${file}: id`);
  const lang = asNonEmptyString(obj["language"], `${file}: language`);
  if (lang !== "zh-CN" && lang !== "en") {
    throw new Error(`${file}: language must be "zh-CN" or "en", got "${lang}"`);
  }
  const split = obj["split"] ?? "dev";
  if (split !== "dev" && split !== "holdout") {
    throw new Error(`${file}: split must be "dev" or "holdout", got "${String(split)}"`);
  }
  const timezone = asNonEmptyString(obj["timezone"], `${file}: timezone`);
  const clock = asNonEmptyString(obj["clock"], `${file}: clock`);
  if (Number.isNaN(Date.parse(clock))) {
    throw new Error(`${file}: clock "${clock}" is not a valid timestamp`);
  }
  const context =
    obj["context"] !== undefined ? asNonEmptyString(obj["context"], `${file}: context`) : undefined;
  if (context !== undefined && SAVESLOT_MENTION.test(context)) {
    throw new Error(`${file}: context must not name saveslot`);
  }

  if (!Array.isArray(obj["slots"]) || obj["slots"].length === 0) {
    throw new Error(`${file}: slots must be a non-empty array`);
  }
  const slots: UnpromptedSlotSpec[] = [];
  const slotNames = new Set<string>();
  for (const [i, item] of obj["slots"].entries()) {
    const s = asObj(item, `${file}: slots[${i}]`);
    const name = asNonEmptyString(s["name"], `${file}: slots[${i}].name`);
    if (!SLOT_NAME.test(name)) {
      throw new Error(`${file}: slots[${i}].name "${name}" must match ${SLOT_NAME.source}`);
    }
    if (slotNames.has(name)) {
      throw new Error(`${file}: duplicate slot "${name}"`);
    }
    slotNames.add(name);
    const template =
      s["template"] !== undefined
        ? asNonEmptyString(s["template"], `${file}: slots[${i}].template`)
        : undefined;
    const schema =
      s["schema"] !== undefined ? asObj(s["schema"], `${file}: slots[${i}].schema`) : undefined;
    const slotTz =
      s["timezone"] !== undefined
        ? asNonEmptyString(s["timezone"], `${file}: slots[${i}].timezone`)
        : undefined;
    const spec: UnpromptedSlotSpec = {
      name,
      ...(template !== undefined ? { template } : {}),
      ...(schema !== undefined ? { schema } : {}),
      ...(slotTz !== undefined ? { timezone: slotTz } : {}),
    };
    // Verify the slot schema document resolves cleanly.
    slotDocumentOf(spec, timezone);
    slots.push(spec);
  }

  const rawSeed = obj["seed"] ?? [];
  if (!Array.isArray(rawSeed)) {
    throw new Error(`${file}: seed must be an array`);
  }
  const seed: UnpromptedSeedSpec[] = [];
  for (const [i, item] of rawSeed.entries()) {
    const r = asObj(item, `${file}: seed[${i}]`);
    const table = asNonEmptyString(r["table"], `${file}: seed[${i}].table`);
    const evidence = asNonEmptyString(r["evidence"], `${file}: seed[${i}].evidence`);
    const set = asObj(r["set"], `${file}: seed[${i}].set`);
    const intent = r["intent"];
    if (
      intent !== undefined &&
      intent !== "insert" &&
      intent !== "update" &&
      intent !== "correct" &&
      intent !== "revoke"
    ) {
      throw new Error(`${file}: seed[${i}].intent invalid: ${String(intent)}`);
    }
    const entityKey =
      r["entity_key"] !== undefined
        ? asObj(r["entity_key"], `${file}: seed[${i}].entity_key`)
        : undefined;
    const validFrom =
      r["valid_from"] !== undefined
        ? asNonEmptyString(r["valid_from"], `${file}: seed[${i}].valid_from`)
        : undefined;
    const validTo =
      r["valid_to"] !== undefined
        ? asNonEmptyString(r["valid_to"], `${file}: seed[${i}].valid_to`)
        : undefined;
    seed.push({
      table,
      ...(intent !== undefined ? { intent } : {}),
      ...(entityKey !== undefined ? { entity_key: entityKey } : {}),
      ...(validFrom !== undefined ? { valid_from: validFrom } : {}),
      ...(validTo !== undefined ? { valid_to: validTo } : {}),
      evidence,
      set,
    });
  }

  if (!Array.isArray(obj["cases"]) || obj["cases"].length === 0) {
    throw new Error(`${file}: cases must be a non-empty array`);
  }
  const profileDraft: UnpromptedProfile = {
    id,
    file,
    language: lang,
    split,
    timezone,
    clock,
    ...(context !== undefined ? { context } : {}),
    slots,
    seed,
    cases: [],
  };
  const tables = profileTableMap(profileDraft);

  const cases: UnpromptedCase[] = [];
  const seenIds = new Set<string>();
  for (const [i, item] of obj["cases"].entries()) {
    const c = asObj(item, `${file}: cases[${i}]`);
    const cid = asNonEmptyString(c["id"], `${file}: cases[${i}].id`);
    if (seenIds.has(cid)) throw new Error(`${file}: duplicate case id "${cid}"`);
    seenIds.add(cid);
    const kind = asNonEmptyString(c["kind"], `${file}: cases[${i}].kind`);
    if (kind !== "read" && kind !== "write" && kind !== "none") {
      throw new Error(`${file}: cases[${i}].kind must be read, write or none, got "${kind}"`);
    }
    const user = asNonEmptyString(c["user"], `${file}: cases[${i}].user`);
    if (SAVESLOT_MENTION.test(user)) {
      throw new Error(`${file}: cases[${i}].user must not name saveslot: ${user}`);
    }
    let expect: UnpromptedExpect | undefined;
    if (kind === "none") {
      if (c["expect"] !== undefined) {
        throw new Error(`${file}: cases[${i}] (kind=none) must not define expect`);
      }
    } else {
      const e = asObj(c["expect"], `${file}: cases[${i}].expect`);
      const slot = asNonEmptyString(e["slot"], `${file}: cases[${i}].expect.slot`);
      if (!slotNames.has(slot)) {
        throw new Error(`${file}: cases[${i}].expect.slot "${slot}" is not a slot of ${id}`);
      }
      if (!Array.isArray(e["tables"]) || e["tables"].length === 0) {
        throw new Error(`${file}: cases[${i}].expect.tables must be a non-empty array`);
      }
      const expTables: string[] = [];
      for (const [j, t] of e["tables"].entries()) {
        const tName = asNonEmptyString(t, `${file}: cases[${i}].expect.tables[${j}]`);
        if (!tables.has(`${slot}.${tName}`)) {
          throw new Error(
            `${file}: cases[${i}].expect.tables[${j}] "${slot}.${tName}" does not exist in schema`,
          );
        }
        expTables.push(tName);
      }
      expect = { slot, tables: expTables };
    }
    let answer: string[] | undefined;
    if (c["answer"] !== undefined) {
      if (kind !== "read") {
        throw new Error(`${file}: cases[${i}] (kind=${kind}) must not define answer`);
      }
      if (!Array.isArray(c["answer"]) || c["answer"].length === 0) {
        throw new Error(`${file}: cases[${i}].answer must be a non-empty array`);
      }
      answer = c["answer"].map((a, j) => {
        if (typeof a === "number") return String(a);
        return asNonEmptyString(a, `${file}: cases[${i}].answer[${j}]`);
      });
    }
    cases.push({
      id: cid,
      kind,
      user,
      ...(expect !== undefined ? { expect } : {}),
      ...(answer !== undefined ? { answer } : {}),
    });
  }

  return { ...profileDraft, cases };
}

/** Loads one YAML file or all `*.yaml` / `*.yml` files in a directory, sorted by filename. */
export function loadProfiles(targetPath: string): UnpromptedProfile[] {
  const abs = resolve(targetPath);
  const st = statSync(abs);
  const files = st.isDirectory()
    ? readdirSync(abs)
        .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
        .sort()
        .map((f) => join(abs, f))
    : [abs];
  if (files.length === 0) {
    throw new Error(`no YAML case files found in ${abs}`);
  }
  const profiles: UnpromptedProfile[] = [];
  const globalCaseIds = new Set<string>();
  const globalProfileIds = new Set<string>();
  for (const file of files) {
    const raw = parse(readFileSync(file, "utf8")) as unknown;
    const p = validateProfile(raw, file);
    if (globalProfileIds.has(p.id)) {
      throw new Error(`duplicate profile id "${p.id}" in ${file}`);
    }
    globalProfileIds.add(p.id);
    for (const c of p.cases) {
      if (globalCaseIds.has(c.id)) {
        throw new Error(`duplicate case id "${c.id}" across profiles (${file})`);
      }
      globalCaseIds.add(c.id);
    }
    profiles.push(p);
  }
  return profiles;
}
