// A provider's resolution held to the rules saveslot holds it to before it compiles a linked table
// (02-architecture «The provider of linked tables»; linked-tables decision §3): the rules a schema document's
// fields are held to (names, folding, reserved names, lengths, counts, types, units, scales, enum
// values, descriptions), and the interface's own (an event or timeless time, a bounded structure
// version, a window of whole hours). The kernel's check is schema-core's `linkedResolutionProblem`;
// the contract package may import only contract-core, so the rules are restated here, the unit
// vocabulary shared through contract-core, and a test where both are reachable gives the two the
// same cases and expects the same verdicts.

import { unitOf } from "@fluxvita/saveslot-contract-core";

/** What is wrong with a resolution: the kernel's `linked_problem` for it. */
export type ResolutionProblem =
  | "answer_shape"
  | "no_fields"
  | "too_many_fields"
  | "field_name"
  | "duplicate_field"
  | "field_type"
  | "description"
  | "enum_without_values"
  | "enum_values"
  | "aliases"
  | "quantity_without_unit"
  | "decimal_without_scale"
  | "scale"
  | "time_type"
  | "time_field"
  | "no_structure_version"
  | "structure_version"
  | "default_window";

/** What each problem means, as the kit reports it. */
export const RESOLUTION_PROBLEMS: Readonly<Record<ResolutionProblem, string>> = {
  answer_shape: "a member the interface does not have, or one of the wrong kind",
  no_fields: "no fields",
  too_many_fields: "more than 200 fields",
  field_name:
    "a field name not of the form [A-Za-z][A-Za-z0-9_]{0,62}, or a reserved one (valid, valid_from, valid_to, row_id, entity_id)",
  duplicate_field: "two field names alike without ASCII case",
  field_type: "a field type a linked table cannot have",
  description:
    "a description empty, over 500 code points, with a control character other than tab and line feed, or with a boundary marker",
  enum_without_values: "an enum without its values",
  enum_values:
    "an enum's values: over 200, one empty, over 64 code points, not NFC, with a control character or surrounding space, or one twice; or values on a field that is not an enum",
  aliases:
    "a field's aliases breaking a schema field's rules: more than 8, not NFC text of 1 to 64 code points, a control character, surrounding white space, a boundary marker, one twice or a field's name",
  quantity_without_unit: "a quantity whose unit is not in the unit vocabulary units@1",
  decimal_without_scale: "a decimal or quantity without its scale",
  scale: "a scale not an integer from 0 to 12",
  time_type: "a time neither {type: event, field} nor {type: none}",
  time_field: "the time field is not a date or zoned_datetime field of the table",
  no_structure_version: "no structure version",
  structure_version: "a structure version over 256 code points, or with a control character",
  default_window: "a default window that is not a whole number of hours, at least 1",
};

/** The most fields a table has (07 «Schema document format»). */
const FIELDS_MAX = 200;
/** A field's description, in code points. */
const DESCRIPTION_MAX = 500;
/** An enum's values, and one value's length in code points. */
const ENUM_VALUES_MAX = 200;
const ENUM_VALUE_MAX = 64;
/** The longest structure version kept, in code points (08 «Numeric values and details of the interfaces»). */
const STRUCTURE_VERSION_MAX = 256;
const NAME = /^[A-Za-z][A-Za-z0-9_]{0,62}$/;
/** Field names reserved by the write and query parameters and restricted SQL's system columns. */
const RESERVED_FIELDS: ReadonlySet<string> = new Set([
  "valid",
  "valid_from",
  "valid_to",
  "row_id",
  "entity_id",
]);
/** The boundary markers of the surfaces' untrusted text (04-contract §8). */
const MARKERS = ["<untrusted-data-", "</untrusted-data-"];

const LINKED_TYPES: ReadonlySet<string> = new Set([
  "text",
  "integer",
  "decimal",
  "quantity",
  "boolean",
  "enum",
  "date",
  "zoned_datetime",
]);
const TIME_TYPES: ReadonlySet<string> = new Set(["date", "zoned_datetime"]);
const FIELD_KEYS: ReadonlySet<string> = new Set([
  "name",
  "type",
  "description",
  "aliases",
  "values",
  "unit",
  "scale",
]);
const RESOLUTION_KEYS: ReadonlySet<string> = new Set([
  "fields",
  "time",
  "structure_version",
  "default_window_hours",
]);

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const codePoints = (s: string): number => [...s].length;
/** ASCII case folding: names are unique without ASCII case (04-contract-types §1.1). */
const fold = (s: string): string => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
/** A C0 or C1 control but tab and line feed, which a description may hold. */
const hasControl = (s: string): boolean => /\p{Cc}/u.test(s.replace(/[\t\n]/g, ""));

/**
 * Whether a field's `aliases` break a schema field's rules: at most 8, each well-formed NFC text,
 * not empty, at most 64 code points, no control character or line or paragraph separator, no white
 * space around it, no boundary marker, none twice in the field nor any field's name (`names`,
 * folded). Absent or `[]` is none.
 */
function aliasesBroken(v: unknown, names: ReadonlySet<string>): boolean {
  if (v === undefined) return false;
  if (!Array.isArray(v) || v.length > 8) return true;
  const seen = new Set<string>();
  for (const a of v) {
    if (
      typeof a !== "string" ||
      a === "" ||
      !a.isWellFormed() ||
      a.normalize("NFC") !== a ||
      codePoints(a) > 64 ||
      /[\p{Cc}\p{Zl}\p{Zp}]/u.test(a) ||
      /^\s|\s$/u.test(a) ||
      MARKERS.some((m) => a.includes(m)) ||
      seen.has(fold(a)) ||
      names.has(fold(a))
    )
      return true;
    seen.add(fold(a));
  }
  return false;
}

/**
 * The first problem of a resolution, or none. `extra` names the members besides a resolution's
 * that the answer may have there (a channel table's `table` and `target`).
 */
export function resolutionProblem(
  r: unknown,
  extra: readonly string[] = [],
): ResolutionProblem | undefined {
  if (!isObj(r) || !Array.isArray(r["fields"]) || !isObj(r["time"])) return "answer_shape";
  const fields = r["fields"];
  if (fields.length === 0) return "no_fields";
  if (fields.length > FIELDS_MAX) return "too_many_fields";
  const seen = new Set<string>();
  const types = new Map<string, string>();
  for (const f of fields) {
    if (!isObj(f) || Object.keys(f).some((k) => !FIELD_KEYS.has(k))) return "answer_shape";
    const name = f["name"];
    if (typeof name !== "string" || !NAME.test(name) || RESERVED_FIELDS.has(fold(name)))
      return "field_name";
    if (seen.has(fold(name))) return "duplicate_field";
    seen.add(fold(name));
    const type = f["type"];
    if (typeof type !== "string" || !LINKED_TYPES.has(type)) return "field_type";
    types.set(name, type);
    const d = f["description"];
    if (
      typeof d !== "string" ||
      !d.isWellFormed() ||
      d.trim() === "" ||
      codePoints(d) > DESCRIPTION_MAX ||
      hasControl(d) ||
      MARKERS.some((m) => d.includes(m))
    )
      return "description";
    const values = f["values"];
    if (type === "enum") {
      if (!Array.isArray(values) || values.length === 0) return "enum_without_values";
      if (values.length > ENUM_VALUES_MAX) return "enum_values";
      const vs = new Set<string>();
      for (const v of values) {
        if (
          typeof v !== "string" ||
          v === "" ||
          !v.isWellFormed() ||
          codePoints(v) > ENUM_VALUE_MAX ||
          v.normalize("NFC") !== v ||
          /\p{Cc}/u.test(v) ||
          /^\s|\s$/u.test(v) ||
          vs.has(v)
        )
          return "enum_values";
        vs.add(v);
      }
    } else if (values !== undefined) return "enum_values";
    const unit = f["unit"];
    if (type === "quantity") {
      if (typeof unit !== "string" || unitOf(unit) === undefined) return "quantity_without_unit";
    } else if (unit !== undefined) return "answer_shape";
    const scale = f["scale"];
    if (type === "decimal" || type === "quantity") {
      if (scale === undefined) return "decimal_without_scale";
      if (typeof scale !== "number" || !Number.isInteger(scale) || scale < 0 || scale > 12)
        return "scale";
    } else if (scale !== undefined) return "answer_shape";
  }
  // Aliases last: none may be any field's name (a schema field's rules).
  for (const f of fields)
    if (aliasesBroken((f as Record<string, unknown>)["aliases"], seen)) return "aliases";
  const time = r["time"];
  if (time["type"] === "event") {
    if (Object.keys(time).some((k) => k !== "type" && k !== "field")) return "time_type";
    const field = time["field"];
    if (typeof field !== "string") return "time_field";
    const t = types.get(field);
    if (t === undefined || !TIME_TYPES.has(t)) return "time_field";
  } else if (time["type"] !== "none" || Object.keys(time).length !== 1) return "time_type";
  const sv = r["structure_version"];
  if (sv === undefined || sv === "") return "no_structure_version";
  if (
    typeof sv !== "string" ||
    !sv.isWellFormed() ||
    codePoints(sv) > STRUCTURE_VERSION_MAX ||
    /\p{Cc}/u.test(sv)
  )
    return "structure_version";
  const w = r["default_window_hours"];
  if (w !== undefined && (typeof w !== "number" || !Number.isSafeInteger(w) || w < 1))
    return "default_window";
  if (Object.keys(r).some((k) => !RESOLUTION_KEYS.has(k) && !extra.includes(k)))
    return "answer_shape";
  return undefined;
}

/** What saveslot finds wrong with a resolution, as the kit reports it: none, or the first. */
export function resolutionProblems(
  r: unknown,
  at = "/resolution",
  extra: readonly string[] = [],
): string[] {
  const p = resolutionProblem(r, extra);
  return p === undefined ? [] : [`${at}: ${p}: ${RESOLUTION_PROBLEMS[p]}`];
}
