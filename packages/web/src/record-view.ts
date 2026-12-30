// How a table's records are laid out for reading: which field names a record, how wide a column is,
// and which columns a person hid.

import type { InputMarks, Marks, Row } from "@fluxvita/saveslot-contract";
import type { BrowsingCatalogTable } from "./browsing-contract.ts";
import type { ViewerLocale } from "./i18n.ts";
import { formatRecordValue, isDeletedValue } from "./record-format.ts";

type Field = BrowsingCatalogTable["fields"][number];

/** Names a schema gives the field a record is known by, the likeliest first. */
const TITLE_NAMES = ["title", "name", "subject", "topic", "headline", "merchant", "summary"];

/**
 * The field a record is called by, as its ID says nothing to a person: a text field with a usual
 * name for one (one that is required first, since every record then has it), else the first field of
 * the entity key or the external key, else the first required text field.
 */
export function titleFieldOf(table: BrowsingCatalogTable): Field | undefined {
  const named = TITLE_NAMES.flatMap((n) =>
    table.fields.filter((f) => f.name === n && f.type === "text"),
  );
  const key = table.entity_key?.[0] ?? table.external_key?.[0];
  return (
    named.find((f) => f.required === true) ??
    named[0] ??
    table.fields.find((f) => f.name === key) ??
    table.fields.find((f) => f.type === "text" && f.required === true)
  );
}

/** What a record is called: the value of its title field; undefined when it has none to show. */
export function recordTitle(
  row: Pick<Row, "values" | "marks">,
  field: Field | undefined,
  locale: ViewerLocale,
  timeZone: string,
): string | undefined {
  if (field === undefined) return undefined;
  const value = row.values[field.name];
  if (value === null || value === undefined || isDeletedValue(value, row.marks)) return undefined;
  const text = formatRecordValue(value, locale, {
    fieldType: field.type,
    ...(field.unit !== undefined ? { unit: field.unit } : {}),
    timeZone,
  }).trim();
  return text === "" ? undefined : text;
}

/** The fields after the title, those of the external key last: they tell a machine which record it is. */
export function fieldsInOrder(table: BrowsingCatalogTable, title: Field | undefined): Field[] {
  const isKey = (f: Field) => table.external_key?.includes(f.name) === true;
  const others = table.fields.filter((f) => f !== title);
  return [...others.filter((f) => !isKey(f)), ...others.filter(isKey)];
}

/** A text's width in Latin letters: a CJK character is about as wide as two. */
export function textWidth(text: string): number {
  let width = 0;
  for (const ch of text) width += (ch.codePointAt(0) ?? 0) >= 0x2e80 ? 2 : 1;
  return width;
}

export type ColumnWidth = "short" | "medium" | "long";

/** A column's width, by the type of its field and the longest text of the page in it. */
export function columnWidth(field: Field, rows: readonly Row[]): ColumnWidth {
  if (field.type !== "text" && field.type !== "ref") return "short";
  let longest = 0;
  for (const row of rows) {
    const v = row.values[field.name];
    // Of an address the list shows the site.
    if (typeof v === "string") longest = Math.max(longest, textWidth(siteOf(v) ?? v));
  }
  return longest > 48 ? "long" : longest > 16 ? "medium" : "short";
}

export const isNumberField = (field: Field): boolean =>
  field.type === "integer" || field.type === "decimal" || field.type === "quantity";

/** The site of an address, for a list: its host, as the browser reads the address and not as it is written. */
export function siteOf(value: unknown): string | undefined {
  const address = webAddress(value);
  return address === undefined ? undefined : new URL(address).host.replace(/^www\./, "");
}

/** How many different values make a kind of thing, and no longer a text of its own. */
const MOST_KINDS = 8;

/**
 * Whether the values of a field say of what kind a record is, so that a list can tell them apart by
 * color: an `enum`, or a text that is short and says the same few things over and over. What starts with
 * a digit (`50+`, `2026-01-02`, `20 to 50`) is an amount or a date and not a kind.
 */
export function isKindField(field: Field, rows: readonly Row[]): boolean {
  if (field.type === "enum") return true;
  if (field.type !== "text") return false;
  const values = rows.flatMap((r) => {
    const v = r.values[field.name];
    return typeof v === "string" && v !== "" ? [v] : [];
  });
  const kinds = new Set(values);
  return (
    values.length >= 6 &&
    kinds.size <= MOST_KINDS &&
    kinds.size * 2 <= values.length &&
    [...kinds].every((v) => textWidth(v) <= 24 && !/^\d/.test(v))
  );
}

/** How many colors kinds have in viewer.css (`.wv-kind.is-0` and on). */
const TONES = 6;

/** The color of each kind of a page, by field and value (`isKindField`). */
export type KindTones = ReadonlyMap<string, ReadonlyMap<string, number>>;

/**
 * The colors of the kinds. A value has the color its text gives, so that it mostly keeps it from page
 * to page, and the next free one where another value of the field has that already.
 */
export function kindTones(fields: readonly Field[], rows: readonly Row[]): KindTones {
  const all = new Map<string, ReadonlyMap<string, number>>();
  for (const field of fields) {
    if (!isKindField(field, rows)) continue;
    const values = [...new Set(rows.map((r) => r.values[field.name]))];
    const tones = new Map<string, number>();
    for (const value of values.filter((v) => typeof v === "string" && v !== "").sort()) {
      let hash = 0;
      for (const ch of String(value)) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
      let tone = hash % TONES;
      const taken = new Set(tones.values());
      while (taken.has(tone) && taken.size < TONES) tone = (tone + 1) % TONES;
      tones.set(String(value), tone);
    }
    all.set(field.name, tones);
  }
  return all;
}

/** Whether a row has a mark to show: one that is absent, false or empty shows nothing. */
export function hasMarks(marks: Marks | undefined, input: InputMarks | undefined): boolean {
  const says = (v: unknown): boolean =>
    Array.isArray(v) ? v.length > 0 : v !== undefined && v !== false && v !== 0;
  return [marks, input].some((m) => m !== undefined && Object.values(m).some(says));
}

/**
 * The address a value is, when the whole of it is one `http` or `https` address
 * (docs/spec/13-web-viewer/01-origins.md «The boundary of rendering»). One with a user name is not:
 * what stands before the `@` reads as the host.
 */
export function webAddress(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^https?:\/\/[^\s\\]+$/i.test(value)) return undefined;
  try {
    const url = new URL(value);
    return url.username === "" && url.password === "" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

// ---- The columns a person hid, on this device -------------------------------------------------

const HIDDEN_COLUMNS_ITEM = "saveslot.web.columns.v1";

function readHidden(): Record<string, string[]> {
  try {
    const all: unknown = JSON.parse(localStorage.getItem(HIDDEN_COLUMNS_ITEM) ?? "{}");
    if (typeof all !== "object" || all === null || Array.isArray(all)) return {};
    return Object.fromEntries(
      Object.entries(all).filter(
        (e): e is [string, string[]] =>
          Array.isArray(e[1]) && e[1].every((n) => typeof n === "string"),
      ),
    );
  } catch {
    return {};
  }
}

/** The names of the hidden fields of a table; `key` is made of IDs only. */
export const hiddenColumns = (key: string): readonly string[] => readHidden()[key] ?? [];

export function saveHiddenColumns(key: string, names: readonly string[]): void {
  const all = readHidden();
  delete all[key];
  if (names.length > 0) all[key] = [...names];
  try {
    localStorage.setItem(HIDDEN_COLUMNS_ITEM, JSON.stringify(all));
  } catch {
    // No storage here: the choice lasts as long as the page.
  }
}
