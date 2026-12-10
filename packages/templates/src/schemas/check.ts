import { fieldDescription, type Locale, type TemplateDef, tableDescription } from "./define.ts";

/** One thing wrong with a definition: where it is, and what to change it to. */
export interface Problem {
  template: string;
  table: string;
  /** Empty when the table itself is at fault. */
  field: string;
  fix: string;
}

/** The kernel's names: a letter, then letters, digits and `_`; lowercase by our own rule. */
const NAME = /^[a-z][a-z0-9_]{0,62}$/;
/** Field names the kernel keeps for itself. */
const RESERVED = new Set(["valid", "valid_from", "valid_to", "row_id", "entity_id"]);
/**
 * Unit codes and their spellings: a name or label carrying one says the unit belongs in `unit`
 * (or, for a unit the kernel has no code for, in `note`).
 */
const UNIT_WORD =
  /(^|_)(kg|g|mg|lb|cm|mm|km|ml|l|kcal|kj|min|mins|minutes|hours|ms|bpm|pct|percent|mmhg)($|_)/;
const UNIT_IN_LABEL =
  /[(（]\s*(kg|g|mg|lb|cm|mm|km|ml|mL|L|kcal|kJ|min|ms|bpm|%|mmHg|mmol\/L|IU)\s*[)）]/;
/** As long as the console shows a description as a column or table heading (`columnName`, `tableTitle`). */
const HEADING = 40;
const DESCRIPTION = 500;
const LOCALES: readonly Locale[] = ["en", "zh"];

/**
 * What docs/08-template-schema-rules.md asks of a template's definition, as far as a machine can
 * tell: every table says what kind of time it has, an event table names a required date or instant,
 * a number with a unit is not text, names are plain, and what the console shows fits its headings.
 * Whether the kernel accepts the tables is checked separately, by compiling them.
 */
export function problemsOf(template: TemplateDef): Problem[] {
  const problems: Problem[] = [];
  const tableNames = new Set<string>();
  for (const table of template.tables) {
    const at = (field: string, fix: string) =>
      problems.push({ template: template.id, table: table.name, field, fix });

    if (!NAME.test(table.name)) at("", "name the table in lowercase English with underscores");
    if (tableNames.has(table.name))
      at("", "give the table a name no other table of the template has");
    tableNames.add(table.name);
    for (const locale of LOCALES) {
      if (table.label[locale === "zh" ? 1 : 0].length > HEADING)
        at("", `shorten the ${locale} label to ${HEADING} characters, the console's table title`);
      if (tableDescription(table, locale).length > DESCRIPTION)
        at("", `shorten the ${locale} description to ${DESCRIPTION} characters`);
    }

    const names = new Set<string>();
    const byName = new Map(table.fields.map((f) => [f.name, f]));
    for (const f of table.fields) {
      if (!NAME.test(f.name) || RESERVED.has(f.name))
        at(f.name, "name the field in lowercase English with underscores, not a reserved name");
      if (names.has(f.name)) at(f.name, "give the field a name no other field of the table has");
      names.add(f.name);
      if (UNIT_WORD.test(f.name))
        at(f.name, "drop the unit from the name; declare it as the quantity's unit");
      for (const locale of LOCALES) {
        if (fieldDescription(f, locale).length > HEADING)
          at(
            f.name,
            `shorten the ${locale} label and note to ${HEADING} characters, the console's column heading`,
          );
      }
      const labelled = f.label.some((l) => UNIT_IN_LABEL.test(l));
      if (labelled)
        at(f.name, "move the unit out of the label: `unit` for a quantity, `note` otherwise");
      if (f.type === "text" && f.note?.some((n) => UNIT_IN_LABEL.test(`(${n})`)))
        at(
          f.name,
          "a number with a unit is a quantity, or an integer or decimal with the unit in its note; not text",
        );
      if (f.type === "quantity" && !f.unit) at(f.name, "declare the quantity's unit");
      if (f.type !== "quantity" && f.unit) at(f.name, "only a quantity declares a unit");
      if (f.type === "decimal" && f.scale === undefined) at(f.name, "declare the decimal's scale");
      if (f.type === "enum") {
        if (!f.values?.length) at(f.name, "list the enum's values");
        for (const v of f.values ?? [])
          if (!/^[a-z][a-z0-9_]*$/.test(v))
            at(f.name, `write the enum value ${JSON.stringify(v)} in lowercase English`);
      }
      if (f.type === "ref" && !template.tables.some((t) => t.name === f.ref))
        at(f.name, `point the ref at a table of this template, not ${JSON.stringify(f.ref)}`);
    }

    const time = table.time;
    if (time.type === "event") {
      const when = byName.get(time.field);
      if (!when) at(time.field, "name an existing field as the event table's time field");
      else {
        if (when.type !== "date" && when.type !== "zoned_datetime")
          at(when.name, "make the event table's time field a date or a zoned_datetime");
        if (!when.required) at(when.name, "make the event table's time field required");
      }
    }
    if (time.type === "state") {
      if (!table.entityKey?.length) at("", "name the state table's entity key");
      for (const key of table.entityKey ?? []) {
        if (!byName.get(key)?.required) at(key, "make the entity key an existing, required field");
      }
    } else if (table.entityKey) at("", "only a state table has an entity key");

    for (const group of table.together ?? []) {
      for (const member of group)
        if (!byName.has(member)) at(member, "list only existing fields in a `together` group");
    }
    // An amount means nothing without its currency: the two are one group.
    if (byName.has("currency")) {
      const grouped = (table.together ?? []).some((g) => g.includes("currency") && g.length > 1);
      if (!grouped) at("currency", "group the currency with its amount in `together`");
    }
  }
  return problems;
}
