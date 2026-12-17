// A provider's resolution of a linked table's target, checked before anything is compiled or
// logged (02-architecture «The provider of linked tables», «What a provider gives back that the kernel cannot use»; 07 «Changes to linked tables»):
// the provider is outside, its answer untyped input. It is held to the rules a schema document's
// fields are held to (names, folding, reserved names, lengths, counts, types, scales, enum values,
// descriptions), and to the interface's (an event or timeless time, a bounded structure version, a
// window of whole hours). The first problem found is given by a fixed code, never the provider's text:
// the caller reports it as `internal` with `linked_problem`, in the service log only.

import { fold } from "../fold.ts";
import { unitOf } from "./units.ts";
import { DESCRIPTION_MAX, FIELDS_MAX, MARKERS, NAME, RESERVED_FIELDS } from "./validate.ts";

/** What is wrong with a resolution (02 §9 `linked_problem`): a fixed set, no provider text. */
export type LinkedResolutionProblem =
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

/** The longest structure version kept, in code points (08 «Numeric values and details of the interfaces»). */
export const STRUCTURE_VERSION_MAX = 256;
/** An enum's values: as a document's (07 «Schema document format»). */
const ENUM_VALUES_MAX = 200;
const ENUM_VALUE_MAX = 64;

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
/** A field's aliases: as a document's field's (07 «Schema document format · Aliases»). */
const ALIASES_MAX = 8;
const ALIAS_LENGTH_MAX = 64;

/**
 * Whether a field's `aliases` break a document field's rules: a list of at most 8, each in NFC,
 * not empty, at most 64 code points, no control character or line or paragraph separator, no
 * white space around it, no boundary marker, none twice in the field, none a field's name
 * (`names`, folded). Absent is none.
 */
function aliasesBroken(v: unknown, names: ReadonlySet<string>): boolean {
  if (v === undefined) return false;
  if (!Array.isArray(v) || v.length > ALIASES_MAX) return true;
  const seen = new Set<string>();
  for (const a of v) {
    if (
      typeof a !== "string" ||
      a === "" ||
      !a.isWellFormed() ||
      a.normalize("NFC") !== a ||
      codePoints(a) > ALIAS_LENGTH_MAX ||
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

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const codePoints = (s: string): number => [...s].length;
/** A C0 or C1 control but tab and line feed, which a description may hold. */
const hasControl = (s: string): boolean => /\p{Cc}/u.test(s.replace(/[\t\n]/g, ""));

/** The first problem of a resolution, or none: then it is a `LinkedTableResolution`. */
export function linkedResolutionProblem(r: unknown): LinkedResolutionProblem | undefined {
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
  // Aliases last: none may be any field's name.
  for (const f of fields)
    if (aliasesBroken((f as Record<string, unknown>)["aliases"], seen)) return "aliases";
  const time = r["time"];
  if (time["type"] === "event") {
    if (Object.keys(time).some((k) => k !== "type" && k !== "field")) return "time_type";
    const field = time["field"];
    if (typeof field !== "string") return "time_field";
    const t = [...types].find(([n]) => n === field)?.[1];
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
  const known = new Set(["fields", "time", "structure_version", "default_window_hours"]);
  if (Object.keys(r).some((k) => !known.has(k))) return "answer_shape";
  return undefined;
}
