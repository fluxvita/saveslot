/**
 * How a built-in template's tables are written down. The rules are in the package's README.md
 * ("How a skill's tables are written"); `check.ts` holds the ones a machine can check.
 *
 * A definition is language-neutral except for what people read: every table and field carries its
 * label in English and Chinese, and `tablesOf` turns a definition into kernel schema tables
 * described in one of them, with both labels as their display names (`label`). Names (`body`, `measured_at`) and enum values (`breakfast`) are the same in both.
 */

/** Text in the two languages a template is written in: English, then Chinese. */
export type Text = readonly [en: string, zh: string];

export type Locale = "en" | "zh";

export type FieldType =
  | "text"
  | "integer"
  | "decimal"
  | "quantity"
  | "boolean"
  | "enum"
  | "date"
  | "zoned_datetime"
  | "ref";

export interface FieldDef {
  name: string;
  type: FieldType;
  /** What the column is called on screen. */
  label: Text;
  /** What the label alone does not say: a unit the kernel has no code for, or a convention. */
  note?: Text;
  required?: boolean;
  /** `quantity`: a code from the kernel's unit list. */
  unit?: string;
  /** `decimal` and `quantity`: decimal places kept. */
  scale?: number;
  min?: number;
  max?: number;
  /** `enum`: lowercase English, never changed once shipped. */
  values?: readonly string[];
  /** `ref`: the table of the same template it points into. */
  ref?: string;
}

export type TimeDef =
  | { type: "none" }
  /** One row is something that happened; `field` says when and is required. */
  | { type: "event"; field: string }
  /** One row is what holds for an entity over a period; the kernel keeps the period. */
  | { type: "state"; granularity: "date" | "instant" };

export interface TableDef {
  name: string;
  /** The table's title on screen. */
  label: Text;
  /** What one row is, and how to read "the current value" from this kind of table. */
  about: Text;
  time: TimeDef;
  /** State tables: the fields that tell one entity from another. */
  entityKey?: readonly string[];
  /** Fields that mean something only together, such as an amount and its currency. */
  together?: readonly (readonly string[])[];
  fields: readonly FieldDef[];
}

export interface TemplateDef {
  /** The template's id in the catalog (`fitness-log`). */
  id: string;
  tables: readonly TableDef[];
}

type Extra = Omit<FieldDef, "name" | "type" | "label">;

const field =
  (type: FieldType) =>
  (name: string, en: string, zh: string, extra: Extra = {}): FieldDef => ({
    name,
    type,
    label: [en, zh],
    ...extra,
  });

export const text = field("text");
export const integer = field("integer");
export const boolean = field("boolean");
export const date = field("date");
export const datetime = field("zoned_datetime");

/** A number in a unit the kernel has no code for (mmHg, mmol/L): `note` names the unit. */
export const decimal = (name: string, en: string, zh: string, scale: number, extra: Extra = {}) =>
  field("decimal")(name, en, zh, { scale, ...extra });

/** A number with a unit from the kernel's list; never negative unless `extra` says otherwise. */
export const quantity = (name: string, en: string, zh: string, unit: string, extra: Extra = {}) =>
  field("quantity")(name, en, zh, { unit, min: 0, ...extra });

export const choice = (
  name: string,
  en: string,
  zh: string,
  values: readonly string[],
  extra: Extra = {},
) => field("enum")(name, en, zh, { values, ...extra });

/** A row of another table of the same template. */
export const ref = (name: string, en: string, zh: string, table: string, extra: Extra = {}) =>
  field("ref")(name, en, zh, { ref: table, ...extra });

/** A 1–5 rating. */
export const rating = (name: string, en: string, zh: string) =>
  integer(name, en, zh, { min: 1, max: 5, note: ["1–5", "1–5"] });

/**
 * An amount and the currency it is in: two fields declared as one group (`together`), so a change
 * to either is a change to both. Not a `quantity`: one such field takes a single currency.
 */
export const CURRENCY: FieldDef = text("currency", "Currency", "币种", {
  note: ["ISO 4217 code, such as USD", "ISO 4217 代码，如 CNY"],
});
export const amount = (name: string, en: string, zh: string, extra: Extra = {}) =>
  decimal(name, en, zh, 4, { min: 0, ...extra });

/** When an event table's row happened, to the instant. */
export const happenedAt = (name: string, en: string, zh: string) =>
  datetime(name, en, zh, {
    required: true,
    note: ["00:00 if day only", "只知道日期时写 00:00"],
  });
/** When an event table's row happened, by the day. */
export const happenedOn = (name: string, en: string, zh: string, extra: Extra = {}) =>
  date(name, en, zh, { required: true, ...extra });

/** How "the current value" is read, written into every table's description. */
export const READ = {
  event: ["The latest is the row with the latest time.", "「现在是多少」读发生时间最晚的一行。"],
  state: [
    "The current value is the period in effect today; a change starts a new period.",
    "「现在是多少」读当前生效的那一段；改动从某天起生效，不覆盖之前的。",
  ],
  none: ["One row per item; correct a row in place.", "一项一行，记错或过时了就改这一行。"],
} as const satisfies Record<TimeDef["type"], Text>;

/** The kernel's `tables` of a schema document, as a host sends them in a draft. */
export type SchemaTable = Record<string, unknown> & { name: string; kind: "base" };

const pick = (t: Text, locale: Locale) => t[locale === "zh" ? 1 : 0];

/** A field's description: its label, with the note in brackets. */
export function fieldDescription(f: FieldDef, locale: Locale): string {
  const label = pick(f.label, locale);
  if (!f.note) return label;
  return locale === "zh"
    ? `${label}（${pick(f.note, locale)}）`
    : `${label} (${pick(f.note, locale)})`;
}

/** A table's description: its title as the first clause, then what a row is and how to read it. */
export function tableDescription(t: TableDef, locale: Locale): string {
  const sentences = `${pick(t.about, locale)}${locale === "zh" ? "" : " "}${pick(READ[t.time.type], locale)}`;
  return locale === "zh"
    ? `${pick(t.label, locale)}。${sentences}`
    : `${pick(t.label, locale)}. ${sentences}`;
}

/** A display name in both languages (03-data-model/07 «Display names»), whichever one describes. */
const labelOf = (t: Text) => ({ "zh-CN": t[1], en: t[0] });

/** A template's tables as kernel schema tables, described in one language. */
export function tablesOf(template: TemplateDef, locale: Locale): SchemaTable[] {
  return template.tables.map((t) => ({
    name: t.name,
    kind: "base",
    description: tableDescription(t, locale),
    label: labelOf(t.label),
    time: t.time,
    ...(t.entityKey ? { entity_key: [...t.entityKey] } : {}),
    ...(t.together ? { together: t.together.map((group) => [...group]) } : {}),
    fields: t.fields.map((f) => ({
      name: f.name,
      type: f.type,
      description: fieldDescription(f, locale),
      label: labelOf(f.label),
      ...(f.required ? { required: true } : {}),
      ...(f.unit !== undefined ? { unit: f.unit } : {}),
      ...(f.scale !== undefined ? { scale: f.scale } : {}),
      ...(f.min !== undefined ? { min: f.min } : {}),
      ...(f.max !== undefined ? { max: f.max } : {}),
      ...(f.values ? { values: [...f.values] } : {}),
      ...(f.ref
        ? {
            ref: {
              table: f.ref,
              target:
                template.tables.find((x) => x.name === f.ref)?.time.type === "state"
                  ? "entity"
                  : "row",
            },
          }
        : {}),
    })),
  }));
}
