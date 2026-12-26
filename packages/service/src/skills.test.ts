// The official skills (04-contract «skills»): the list, one file of one skill, the refusals, and
// the skills a deployment hides.

import {
  FIELD_TYPES,
  SLOT_DOCUMENT_DESCRIPTION,
  SLOT_DOCUMENT_GUIDE,
  SLOT_DOCUMENT_ID,
} from "@fluxvita/saveslot-contract";
import {
  compileChange,
  compileNewSlot,
  DEFAULT_SLOT_POLICY,
  filledDocument,
  loadRsql,
} from "@fluxvita/saveslot-kernel";
import { officialCatalog, skillFiles } from "@fluxvita/saveslot-skills";
import { beforeAll, describe, expect, it } from "vitest";
import { readSkillsWith, releasedSkill, skills } from "./skills.ts";

const ids = officialCatalog().skills.map((s) => s.id);
const refused = (params: unknown, hidden?: ReadonlySet<string>) => {
  try {
    skills(params, hidden);
  } catch (e) {
    const x = e as { code: string; detail: Record<string, unknown> };
    return { code: x.code, ...x.detail };
  }
  throw new Error("not refused");
};

describe("skills (04-contract «skills»)", () => {
  it("without id: the built-in guide first, then every skill of the package, by id, with when to use it", () => {
    const r = skills({}) as { skills: readonly { id: string; description: string }[] };
    expect(r.skills.map((s) => s.id)).toEqual([SLOT_DOCUMENT_ID, ...[...ids].sort()]);
    expect(r.skills.length).toBeGreaterThan(0);
    for (const s of r.skills) expect(s.description, s.id).not.toBe("");
    // task is every operation's, and changes nothing.
    expect(skills({ task: "setup" })).toEqual(r);
  });

  it("with id: SKILL.md by default, as the package has it, with the package's files", () => {
    const id = ids[0] as string;
    const files = skillFiles(id);
    const r = skills({ id }) as {
      id: string;
      file: string;
      text: string;
      files: readonly string[];
    };
    expect(r).toMatchObject({ id, file: "SKILL.md" });
    expect(r.text).toBe(files.find((f) => f.path === "SKILL.md")?.content);
    expect(r.files).toEqual(files.map((f) => f.path).sort());
    // Another file of the same skill, by its path in the package.
    const other = r.files.find((f) => f !== "SKILL.md") as string;
    expect(skills({ id, file: other })).toMatchObject({
      file: other,
      text: files.find((f) => f.path === other)?.content,
    });
  });

  it("refuses file without id, an unknown skill or file, and parameters it does not take", () => {
    const id = ids[0] as string;
    expect(refused({ file: "SKILL.md" })).toMatchObject({
      code: "invalid_argument",
      reason: "missing",
      param: "id",
    });
    expect(refused({ id: "no-such-skill" })).toMatchObject({
      code: "not_found",
      reason: "skill",
      param: "id",
    });
    for (const file of ["nothing.md", "../SKILL.md", `../${ids[1]}/SKILL.md`, "/SKILL.md"]) {
      expect(refused({ id, file }), file).toMatchObject({
        code: "not_found",
        reason: "skill_file",
        param: "file",
      });
    }
    expect(refused({ id, slot: "x" })).toMatchObject({ code: "invalid_argument", param: "slot" });
    expect(refused({ id: "" })).toMatchObject({
      code: "invalid_argument",
      reason: "malformed",
      param: "id",
    });
    expect(refused({ id: 3 })).toMatchObject({ code: "invalid_argument", param: "id" });
  });

  it("a skill the deployment hides is not listed, and reads as one that does not exist", () => {
    const [gone, kept] = ids as [string, string];
    const hidden = new Set([gone]);
    const r = skills({}, hidden) as { skills: readonly { id: string }[] };
    expect(r.skills.map((s) => s.id)).not.toContain(gone);
    expect(r.skills.map((s) => s.id)).toContain(kept);
    expect(refused({ id: gone }, hidden)).toEqual(refused({ id: "no-such-skill" }, hidden));
    expect(skills({ id: kept }, hidden)).toMatchObject({ id: kept });
  });
});

describe("skills: its task, and a package the check refuses", () => {
  it("takes task as every operation does: empty, too long or with a control character is refused", () => {
    for (const task of ["", "x".repeat(5000), "a\u0007b", 3]) {
      expect(refused({ task }), JSON.stringify(task)).toMatchObject({
        code: "invalid_argument",
        reason: "malformed",
        param: "task",
      });
    }
  });

  it("reads a refused package once: every later call fails the same way, not reading it again, but for the built-in guide", () => {
    let reads = 0;
    const broken = new Error("the skills package's check refused it");
    readSkillsWith(() => {
      reads++;
      throw broken;
    });
    try {
      for (let i = 0; i < 3; i++) expect(() => skills({})).toThrow(broken);
      expect(reads).toBe(1);
      // The built-in guide is the service's own: read all the same, so slot_create's document can
      // still be written; another skill's id fails as the list does.
      expect(skills({ id: SLOT_DOCUMENT_ID })).toMatchObject({ text: SLOT_DOCUMENT_GUIDE });
      expect(releasedSkill(SLOT_DOCUMENT_ID)?.files.get("SKILL.md")).toBe(SLOT_DOCUMENT_GUIDE);
      expect(() => skills({ id: "plant-care" })).toThrow(broken);
    } finally {
      readSkillsWith();
    }
    expect((skills({}) as { skills: unknown[] }).skills.length).toBeGreaterThan(0);
  });

  it("the built-in guide: how a slot's document is written, every field type in it; no deployment hides it", () => {
    expect(skills({ id: SLOT_DOCUMENT_ID })).toEqual({
      id: SLOT_DOCUMENT_ID,
      file: "SKILL.md",
      text: SLOT_DOCUMENT_GUIDE,
      files: ["SKILL.md"],
    });
    for (const type of FIELD_TYPES) expect(SLOT_DOCUMENT_GUIDE, type).toContain(`\`${type}\``);
    for (const key of ["`slot`", "`base_version`", "`timezone`", "`tables`", "`time`", "`fields`"])
      expect(SLOT_DOCUMENT_GUIDE, key).toContain(key);
    // Hidden by id: still listed first and read, as the service's own, not a package's skill.
    const hidden = new Set([SLOT_DOCUMENT_ID]);
    const listed = skills({}, hidden) as { skills: readonly { id: string; description: string }[] };
    expect(listed.skills[0]).toEqual({
      id: SLOT_DOCUMENT_ID,
      description: SLOT_DOCUMENT_DESCRIPTION,
    });
    expect(skills({ id: SLOT_DOCUMENT_ID }, hidden)).toMatchObject({ text: SLOT_DOCUMENT_GUIDE });
    // It has one file.
    expect(refused({ id: SLOT_DOCUMENT_ID, file: "references/x.md" })).toMatchObject({
      code: "not_found",
      reason: "skill_file",
    });
    // A surface writes it as saveslot's own (05 §6 `skill_read`).
    expect(releasedSkill(SLOT_DOCUMENT_ID)?.files.get("SKILL.md")).toBe(SLOT_DOCUMENT_GUIDE);
  });

  it("the built-in guide is at most 5,000 bytes (05 §9.1): what is added later fits or replaces something", () => {
    expect(new TextEncoder().encode(SLOT_DOCUMENT_GUIDE).length).toBeLessThanOrEqual(5_000);
  });
});

describe("every key the built-in guide names compiles (05 §9.1)", () => {
  beforeAll(() => loadRsql());

  /** A document using each key and value the guide names; fictional names. */
  const DOC = {
    slot: "diet",
    base_version: null,
    timezone: "Asia/Shanghai",
    description: "What the user eats and weighs.",
    tables: [
      {
        name: "meals",
        kind: "base",
        description: "Meals eaten",
        aliases: ["food log", "runs"],
        label: { "zh-CN": "跑步记录", en: "Runs" },
        time: { type: "event", field: "date" },
        external_key: ["origin", "external_id"],
        duplicate_keys: [["date", "food"]],
        together: [["start", "end"]],
        fields: [
          { name: "date", type: "date", description: "the day", required: true },
          { name: "origin", type: "enum", values: ["app", "watch"], description: "the source" },
          { name: "external_id", type: "text", description: "its ID there" },
          { name: "food", type: "text", description: "what was eaten" },
          { name: "start", type: "zoned_datetime", description: "began" },
          { name: "end", type: "zoned_datetime", description: "ended" },
          { name: "count", type: "integer", min: 0, max: 100, description: "servings" },
          { name: "ok", type: "boolean", description: "as planned" },
          {
            name: "energy",
            type: "quantity",
            unit: "kcal",
            min: 0,
            scale: 1,
            rounding: "half_up",
            description: "energy",
          },
          {
            name: "share",
            type: "decimal",
            max: 1,
            scale: 2,
            rounding: "half_even",
            description: "the part eaten",
          },
          { name: "rate", type: "quantity", unit: "/min", description: "heart rate" },
          {
            name: "plan",
            type: "ref",
            ref: { table: "plans", target: "row" },
            description: "plan",
          },
          {
            name: "mood",
            type: "ref",
            ref: { table: "moods", target: "entity" },
            description: "mood",
          },
        ],
      },
      {
        name: "moods",
        kind: "base",
        description: "How the user feels",
        time: { type: "state", granularity: "instant" },
        entity_key: ["who"],
        fields: [{ name: "who", type: "text", description: "whose", required: true }],
      },
      {
        name: "weights",
        kind: "base",
        description: "Weight by day",
        time: { type: "state", granularity: "date" },
        fields: [{ name: "kg", type: "quantity", unit: "kg", description: "weight" }],
      },
      {
        name: "plans",
        kind: "base",
        description: "Meal plans",
        time: { type: "none" },
        fields: [{ name: "title", type: "text", description: "the plan" }],
      },
      {
        name: "sleep",
        kind: "linked",
        description: "Nights from a channel",
        link: { provider: "channels", target: "sleep-v1" },
      },
      {
        name: "daily",
        kind: "derived",
        description: "Meals a day",
        rule: {
          sql: "SELECT date AS day, count(*) AS meals FROM meals GROUP BY date",
          time_dependency: "bucketed",
        },
        fields: [
          { name: "day", description: "the day" },
          { name: "meals", description: "how many" },
        ],
      },
      {
        name: "total",
        kind: "derived",
        description: "Meals in all",
        rule: {
          sql: "SELECT food AS food, count(*) AS meals FROM meals GROUP BY food",
          time_dependency: "none",
        },
        fields: [
          { name: "food", description: "what was eaten" },
          { name: "meals", description: "how many" },
        ],
      },
    ],
  };

  /** Every key and every string value in the document. */
  /** The words of the document's keys and string values, split as the guide's code spans are. */
  const WORD = /[A-Za-z_][A-Za-z0-9_]*/g;
  function words(x: unknown, out = new Set<string>()): Set<string> {
    const add = (s: string) => {
      for (const w of s.match(WORD) ?? []) out.add(w);
    };
    if (typeof x === "string") add(x);
    else if (Array.isArray(x)) for (const v of x) words(v, out);
    else if (typeof x === "object" && x !== null)
      for (const [k, v] of Object.entries(x)) {
        add(k);
        words(v, out);
      }
    return out;
  }

  const compiledNew = () =>
    compileNewSlot({
      document: DOC,
      slotId: `sl_${"4".repeat(16)}`,
      nextTableNumber: 1,
      nextRuleNumber: 1,
      existingSlotNames: [],
      linked: new Map([
        [
          "tables/4",
          {
            fields: [{ name: "start_at", type: "zoned_datetime", description: "when it began" }],
            time: { type: "event", field: "start_at" },
            structure_version: "1",
          },
        ],
      ]),
    } as never);

  /** A change of the slot above as slot_change takes it: its `base_version`, one listed table,
   * a field left out and named in `drop_fields`. */
  function change(): Record<string, unknown> {
    const v1 = compiledNew();
    if (!v1.ok) throw new Error(JSON.stringify(v1.error));
    const doc = filledDocument(DOC as never, v1.compiled) as { tables: Record<string, unknown>[] };
    const meals = doc.tables.find((t) => t["name"] === "meals") as {
      fields: { name: string }[];
    } & Record<string, unknown>;
    meals.fields = meals.fields.filter((f) => f.name !== "ok");
    meals["drop_fields"] = ["ok"];
    return { ...doc, tables: [meals] };
  }

  it("a document with each of them compiles as a new slot", () => {
    const result = compiledNew();
    expect(result.ok ? [] : result.error).toEqual([]);
  });

  it("a change with the keys only a change takes compiles as a change of that slot", () => {
    const v1 = compiledNew();
    if (!v1.ok) throw new Error(JSON.stringify(v1.error));
    const result = compileChange({
      document: change(),
      current: v1.compiled,
      existingSlotNames: ["diet"],
      nextTableNumber: 8,
      autoApply: DEFAULT_SLOT_POLICY.auto_apply,
      unused: () => false,
      neverWritten: () => true,
      targetVersion: v1.compiled.sv + 1,
      formerNames: { tables: [], fields: new Map() },
    });
    expect(result.ok ? [] : result.error).toEqual([]);
    expect(result.ok && result.changes.map((c) => c.change)).toContain("drop_field");
  });

  it("each word in the guide's code spans is a key or a value of that document", () => {
    // A key the guide teaches is in one of the documents above, which compile: the guide cannot
    // teach a key that is refused. Add a new one to a document when the guide names it.
    const known = words(DOC);
    // And in the change above, the keys a new slot has no place for.
    words(change(), known);
    for (const t of FIELD_TYPES) known.add(t);
    // Not keys: JSON literals, the `_` names may hold, SQL's `AS`, and the tools' `document`
    // parameter the document above is passed in.
    for (const word of ["null", "true", "_", "AS", "document"]) known.add(word);
    const spans = [...SLOT_DOCUMENT_GUIDE.matchAll(/`([^`]+)`/g)].map((m) => m[1] as string);
    const named = new Set(spans.flatMap((x) => x.match(WORD) ?? []));
    expect([...named].filter((w) => !known.has(w))).toEqual([]);
    for (const key of ["external_key", "granularity", "instant", "min", "max", "scale"])
      expect(named, key).toContain(key);
    for (const key of ["rounding", "duplicate_keys", "together", "link"])
      expect(named, key).toContain(key);
  });
});
