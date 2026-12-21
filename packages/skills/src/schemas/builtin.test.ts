import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { compileNewSlot } from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";
import { SKILLS_DIR } from "../skills-folder.ts";
import { type TemplateDef, text } from "./define.ts";
import { BUILTIN_TEMPLATES, builtinTables, type Problem, problemsOf, tablesOf } from "./index.ts";

const UPGRADED_SKILL_IDS = BUILTIN_TEMPLATES.map((t) => t.id).filter(
  (id) => id !== "fitness-log" && id !== "baby-care",
);

const say = (p: Problem) => `${p.template} · ${p.table}${p.field ? ` · ${p.field}` : ""}: ${p.fix}`;

const fieldsOf = (id: string, table: string, locale: "en" | "zh" = "en") =>
  (builtinTables(id, locale)?.find((t) => t.name === table)?.["fields"] ?? []) as Record<
    string,
    unknown
  >[];

describe("the built-in templates' tables", () => {
  it("has the 17 templates the catalog lists, each once", () => {
    const ids = BUILTIN_TEMPLATES.map((t) => t.id);
    expect(new Set(ids).size).toBe(17);
    expect(ids).toHaveLength(17);
  });

  it.each(BUILTIN_TEMPLATES.map((t) => [t.id, t] as const))(
    "%s follows the template schema rules",
    (_id, template) => {
      expect(problemsOf(template).map(say)).toEqual([]);
    },
  );

  it("compiles as a kernel draft, every template in both languages", () => {
    // The kernel's own answer to "can a Slot be made from this".
    const refused: { template: string; locale: string; error: unknown }[] = [];
    for (const template of BUILTIN_TEMPLATES) {
      for (const locale of ["en", "zh"] as const) {
        const result = compileNewSlot({
          document: {
            slot: "checked",
            base_version: null,
            timezone: "Asia/Shanghai",
            tables: tablesOf(template, locale),
          },
          slotId: `sl_${"4".repeat(16)}`,
          nextTableNumber: 1,
          nextRuleNumber: 1,
          existingSlotNames: [],
        } as never);
        if (!result.ok) refused.push({ template: template.id, locale, error: result.error });
      }
    }
    expect(refused).toEqual([]);
  });

  it("declares a time type for every table: 26 event, 1 state, the rest timeless", () => {
    const kinds = BUILTIN_TEMPLATES.flatMap((t) => t.tables.map((x) => x.time.type));
    expect(kinds.filter((k) => k === "event")).toHaveLength(26);
    expect(kinds.filter((k) => k === "state")).toHaveLength(1);
  });

  it.each(UPGRADED_SKILL_IDS)(
    "%s built-in tables match references/table-schemas/*.json base tables",
    (id) => {
      const schemaDir = join(SKILLS_DIR, id, "references/table-schemas");
      const refTables = readdirSync(schemaDir)
        .filter((file) => file.endsWith(".json") && file !== "memory.json")
        .map(
          (file) =>
            JSON.parse(readFileSync(join(schemaDir, file), "utf8")) as Record<string, unknown>,
        )
        .filter((table) => table["kind"] === "base")
        .sort((a, b) => String(a["name"]).localeCompare(String(b["name"])));

      const builtTables = [...(builtinTables(id, "en") ?? [])].sort((a, b) =>
        a.name.localeCompare(b.name),
      );
      const normalizeField = (f: Record<string, unknown>) => ({
        name: f["name"],
        type: f["type"],
        required: f["required"] ?? false,
        unit: f["unit"] ?? null,
        scale: f["scale"] ?? null,
        min: f["min"] ?? null,
        max: f["max"] ?? null,
        values: f["values"] ?? null,
        ref: f["ref"] ?? null,
      });
      const normalizeTable = (t: Record<string, unknown>) => ({
        name: t["name"],
        time: t["time"],
        entity_key: t["entity_key"] ?? null,
        together: t["together"] ?? null,
        fields: (t["fields"] as Record<string, unknown>[]).map(normalizeField),
      });
      expect(builtTables.map(normalizeTable)).toEqual(refTables.map(normalizeTable));
    },
  );

  it("keeps weight as a number in kg on an event table (Fitness Log)", () => {
    const body = builtinTables("fitness-log", "zh")?.find((t) => t.name === "body");
    expect(body?.["time"]).toEqual({ type: "event", field: "measured_at" });
    const fields = fieldsOf("fitness-log", "body", "zh");
    expect(fields.find((f) => f["name"] === "weight")).toMatchObject({
      type: "quantity",
      unit: "kg",
      scale: 2,
      description: "体重",
    });
    expect(fields.find((f) => f["name"] === "measured_at")).toMatchObject({
      type: "zoned_datetime",
      required: true,
    });
    // Display names in both languages, whichever one describes it.
    expect(body?.["label"]).toEqual({ "zh-CN": "身体测量", en: "Body" });
    expect(fields.find((f) => f["name"] === "weight")?.["label"]).toEqual({
      "zh-CN": "体重",
      en: "Weight",
    });
    // The daily summary no longer keeps a second copy of it.
    expect(fieldsOf("fitness-log", "daily_summary").map((f) => f["name"])).toEqual([
      "date",
      "steps",
      "active_energy",
      "resting_heart_rate",
      "hrv",
    ]);
  });

  it("keeps profile and goals as a state table by the day, keyed by whose it is", () => {
    const profile = builtinTables("fitness-log", "en")?.find((t) => t.name === "profile_and_goals");
    expect(profile).toMatchObject({
      time: { type: "state", granularity: "date" },
      entity_key: ["who"],
    });
  });

  it("keeps bottle milk as a number in mL (Baby care)", () => {
    expect(
      fieldsOf("baby-care", "daily_care").find((f) => f["name"] === "bottle_milk"),
    ).toMatchObject({ type: "quantity", unit: "mL" });
  });

  it("gives null for an id that is not a built-in template", () => {
    expect(builtinTables("blank", "en")).toBeNull();
  });
});

describe("problemsOf", () => {
  const broken: TemplateDef = {
    id: "broken",
    tables: [
      {
        name: "readings",
        label: ["Readings", "读数"],
        about: ["One row per reading.", "每次读数一行。"],
        time: { type: "event", field: "taken" },
        fields: [
          text("taken", "Taken", "时间"),
          text("weight_kg", "Weight (kg)", "体重（kg）"),
          text("currency", "Currency", "币种"),
        ],
      },
    ],
  };

  it("says which template, table and field is wrong and what to change it to", () => {
    const said = problemsOf(broken).map(say);
    expect(said).toContain(
      "broken · readings · taken: make the event table's time field a date or a zoned_datetime",
    );
    expect(said).toContain("broken · readings · taken: make the event table's time field required");
    expect(said).toContain(
      "broken · readings · weight_kg: drop the unit from the name; declare it as the quantity's unit",
    );
    expect(said).toContain(
      "broken · readings · weight_kg: move the unit out of the label: `unit` for a quantity, `note` otherwise",
    );
    expect(said).toContain(
      "broken · readings · currency: group the currency with its amount in `together`",
    );
  });
});
