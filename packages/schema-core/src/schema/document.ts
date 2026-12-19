// The form of the schema document that creates a slot (docs/zh-CN/spec/03-data-model/07-schema-evolution.md
// «Schema document format», «Document structure»): which keys there are, their JSON types, the keys v1 does not
// support. Rules about the values (names, references, ranges) are ./validate.ts.
//
// Keys only a change to an existing slot has (`id`, `rename_to`, `drop_tables`, `drop_fields`,
// `migrate`, `backfill`) are unknown keys here: refused, never ignored, so a misspelt key is not
// silently dropped. A key of the document's vocabulary on a table or field it does not apply to
// (`time` on a derived table, `rule` on a base table, `required` on a derived field) is read as
// present, not by its value: ./validate.ts reports it.

import { type Label, labelTag, type TimeDependency } from "@fluxvita/saveslot-contract-core";
import type {
  CompileError,
  DocAnyTable,
  DocDerivedField,
  DocDerivedTable,
  DocField,
  DocLabel,
  DocLinkedTable,
  DocSlot,
  DocTable,
  DocTime,
} from "./model.ts";

type Obj = Record<string, unknown>;

export const isObject = (v: unknown): v is Obj =>
  v !== null && typeof v === "object" && !Array.isArray(v);

const TOP_KEYS = ["slot", "base_version", "tables"];
/** Top-level keys a document may leave out: the slot's description (07 «Schema document format»). */
// Left out, the time zone is unknown: validation refuses it (timezone_unknown), so the caller can fill in one it knows.
const TOP_OPTIONAL = ["description", "timezone"];
/** Keys only base tables take. */
const BASE_TABLE_KEYS = ["time", "entity_key", "external_key", "together", "duplicate_keys"];
/** Every table key of the vocabulary. */
const TABLE_KEYS = [
  "name",
  "kind",
  "description",
  "aliases",
  "label",
  "fields",
  "rule",
  "link",
  ...BASE_TABLE_KEYS,
];
const LINK_KEYS = ["provider", "target", "refresh"];
const LINK_REQUIRED = ["provider", "target"];
const RULE_KEYS = ["sql", "time_dependency"];
const TIME_DEPENDENCIES: readonly string[] = ["none", "bucketed", "now"];
const FIELD_KEYS = [
  "name",
  "type",
  "description",
  "aliases",
  "label",
  "required",
  "min",
  "max",
  "values",
  "unit",
  "scale",
  "rounding",
  "ref",
];
/** Keys a field of a type must have. */
const NEEDS: Readonly<Record<string, string>> = { enum: "values", quantity: "unit", ref: "ref" };

/**
 * Reserved for official schemas, not in v1 (07 «Document structure · Official schema»; «Kinds of change and means of migration» end).
 */
const OFFICIAL = ["extends", "compatibility"];

const arr = (v: unknown): readonly unknown[] => (Array.isArray(v) ? v : []);
const objs = (v: unknown): [Obj, number][] =>
  arr(v).flatMap((x, i): [Obj, number][] => (isObject(x) ? [[x, i]] : []));

/**
 * The first key v1 does not support, in document order: `extends` / `compatibility` on the
 * document or a table, `reextract` on a field. Looks only where the containers have the right type.
 */
export function unsupportedKey(doc: Obj): CompileError | undefined {
  const at = (param: string): CompileError => ({ code: "not_in_this_version", param });
  for (const k of OFFICIAL) if (k in doc) return at(k);
  for (const [t, i] of objs(doc["tables"])) {
    for (const k of OFFICIAL) if (k in t) return at(`tables/${i}/${k}`);
    for (const [f, j] of objs(t["fields"])) {
      if ("reextract" in f) return at(`tables/${i}/fields/${j}/reextract`);
    }
  }
  return undefined;
}

/**
 * The first thing in v1 that this compiler does not compile yet, in document order: a draft that
 * changes a slot (`base_version` not null).
 */
export function notYet(doc: Obj): CompileError | undefined {
  const at = (what: string, param: string): CompileError => ({
    code: "not_implemented",
    what,
    param,
  });
  const bv = doc["base_version"];
  if (bv !== null && bv !== undefined && typeof bv === "number") {
    return at("a draft changing a slot", "base_version");
  }
  return undefined;
}

/** A form error, thrown to stop at the first one. */
class FormError extends Error {
  readonly reason: "missing" | "malformed";
  readonly param: string;
  constructor(reason: "missing" | "malformed", param: string) {
    super(`${reason} ${param}`);
    this.reason = reason;
    this.param = param;
  }
}

const malformed = (param: string) => new FormError("malformed", param);

function object(v: unknown, at: string, allowed: readonly string[], required: readonly string[]) {
  if (!isObject(v)) throw malformed(at);
  const prefix = at === "" ? "" : `${at}/`;
  for (const k of Object.keys(v)) if (!allowed.includes(k)) throw malformed(`${prefix}${k}`);
  for (const k of required) if (!(k in v)) throw new FormError("missing", `${prefix}${k}`);
  return v;
}

/** A string, well-formed Unicode: a lone surrogate cannot be encoded into the log (09 §1.2). */
function string(v: unknown, at: string): string {
  if (typeof v !== "string" || !v.isWellFormed()) throw malformed(at);
  return v;
}

function strings(v: unknown, at: string): string[] {
  if (!Array.isArray(v)) throw malformed(at);
  return v.map((x, i) => string(x, `${at}/${i}`));
}

function groups(v: unknown, at: string): string[][] {
  if (!Array.isArray(v)) throw malformed(at);
  return v.map((g, i) => strings(g, `${at}/${i}`));
}

/**
 * `aliases`: an array of strings, each in NFC (07 «Aliases»: booked after NFC; the rules on the
 * values are ./validate.ts, on the normalized text).
 */
function aliases(v: unknown, at: string): string[] {
  return strings(v, at).map((a) => a.normalize("NFC"));
}

/**
 * `label`: an object of strings by language tag, each value in NFC (07 «Display names»: booked
 * after NFC). The tags as written, in order: their form, case and repeats, and the values, are
 * ./validate.ts's rules.
 */
function label(v: unknown, at: string): DocLabel {
  if (!isObject(v)) throw malformed(at);
  return Object.entries(v).map(([tag, x]) => {
    if (typeof x !== "string") throw malformed(`${at}/${pointer(tag)}`);
    return [tag, x.normalize("NFC")] as const;
  });
}

/**
 * A `label` as compiled (09 §7): its tags in their booked case; undefined when none was written.
 * Only for a `label` validation found no fault in (./validate.ts): a tag not of the form is a
 * mistake of the caller's, thrown.
 */
export function compiledLabel(l: DocLabel | undefined): Label | undefined {
  if (l === undefined) return undefined;
  return Object.fromEntries(
    l.map(([tag, v]) => {
      const booked = labelTag(tag);
      if (booked === undefined) throw new Error(`a label tag not of the form: ${tag}`);
      return [booked, v];
    }),
  );
}

/** `{ label }` when there is one: spread into a compiled table or field. */
export const withLabel = (l: DocLabel | undefined): { label?: Label } => {
  const c = compiledLabel(l);
  return c !== undefined ? { label: c } : {};
};

/** A key as a JSON pointer token (RFC 6901): `~` as `~0`, `/` as `~1`. */
export const pointer = (k: string): string => k.replace(/~/g, "~0").replace(/\//g, "~1");

const DECIMAL_TEXT = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/;

/** Canonical text of a decimal written without an exponent (09 §1.2): no trailing zeros, no `-0`. */
function canonical(text: string): string {
  const s = text.includes(".") ? text.replace(/0+$/, "").replace(/\.$/, "") : text;
  return s === "-0" ? "0" : s;
}

/**
 * `min` / `max`: a decimal string, or a JSON number that is a safe integer. A bound with a fraction
 * is written as a string: once parsed, a JSON number no longer tells what the caller wrote.
 */
function decimal(v: unknown, at: string): string {
  if (typeof v === "string") {
    if (!DECIMAL_TEXT.test(v)) throw malformed(at);
    return canonical(v);
  }
  if (typeof v === "number" && Number.isSafeInteger(v)) return canonical(String(v));
  throw malformed(at);
}

function time(v: unknown, at: string): DocTime {
  if (!isObject(v)) throw malformed(at);
  const type = v["type"];
  if (!("type" in v)) throw new FormError("missing", `${at}/type`);
  if (type === "none") {
    object(v, at, ["type"], ["type"]);
    return { type };
  }
  if (type === "event") {
    const t = object(v, at, ["type", "field"], ["type", "field"]);
    return { type, field: string(t["field"], `${at}/field`) };
  }
  if (type === "state") {
    const t = object(v, at, ["type", "granularity"], ["type", "granularity"]);
    const g = t["granularity"];
    if (g !== "date" && g !== "instant") throw malformed(`${at}/granularity`);
    return { type, granularity: g };
  }
  throw malformed(`${at}/type`);
}

function field(v: unknown, at: string): DocField {
  const f = object(v, at, FIELD_KEYS, ["name", "type"]);
  const type = string(f["type"], `${at}/type`);
  const need = Object.hasOwn(NEEDS, type) ? NEEDS[type] : undefined;
  if (need !== undefined && !(need in f)) throw new FormError("missing", `${at}/${need}`);
  const out: {
    -readonly [K in keyof DocField]: DocField[K];
  } = {
    path: at,
    name: string(f["name"], `${at}/name`),
    type,
    required: false,
    keys: new Set(Object.keys(f)),
  };
  if ("description" in f) out.description = string(f["description"], `${at}/description`);
  if ("aliases" in f) out.aliases = aliases(f["aliases"], `${at}/aliases`);
  if ("label" in f) out.label = label(f["label"], `${at}/label`);
  if ("required" in f) {
    if (typeof f["required"] !== "boolean") throw malformed(`${at}/required`);
    out.required = f["required"];
  }
  if ("min" in f) out.min = decimal(f["min"], `${at}/min`);
  if ("max" in f) out.max = decimal(f["max"], `${at}/max`);
  if ("values" in f) {
    out.values = strings(f["values"], `${at}/values`);
    // Writes compare the same string: NFC, no control characters, no surrounding white space
    // (10 type table, enum).
    out.values.forEach((x, i) => {
      if (x.normalize("NFC") !== x || /\p{Cc}/u.test(x) || /^\s|\s$/u.test(x)) {
        throw malformed(`${at}/values/${i}`);
      }
    });
  }
  if ("unit" in f) out.unit = string(f["unit"], `${at}/unit`);
  precision(f, at, out);
  if ("ref" in f) {
    const r = object(f["ref"], `${at}/ref`, ["table", "target"], ["table", "target"]);
    const target = r["target"];
    if (target !== "row" && target !== "entity") throw malformed(`${at}/ref/target`);
    out.ref = { table: string(r["table"], `${at}/ref/table`), target };
  }
  return out;
}

/** The precision keys of a field: an integer scale, a known rounding. */
function precision(
  f: Record<string, unknown>,
  at: string,
  out: { scale?: number; rounding?: "half_up" | "half_even" },
) {
  if ("scale" in f) {
    const s = f["scale"];
    if (typeof s !== "number" || !Number.isInteger(s)) throw malformed(`${at}/scale`);
    out.scale = s === 0 ? 0 : s;
  }
  if ("rounding" in f) {
    const r = f["rounding"];
    if (r !== "half_up" && r !== "half_even") throw malformed(`${at}/rounding`);
    out.rounding = r;
  }
}

/** A derived field: name, description, and type, unit and precision where inference needs them. */
function derivedField(v: unknown, at: string): DocDerivedField {
  const f = object(v, at, FIELD_KEYS, ["name"]);
  const out: { -readonly [K in keyof DocDerivedField]: DocDerivedField[K] } = {
    path: at,
    name: string(f["name"], `${at}/name`),
    keys: new Set(Object.keys(f)),
  };
  if ("description" in f) out.description = string(f["description"], `${at}/description`);
  if ("aliases" in f) out.aliases = aliases(f["aliases"], `${at}/aliases`);
  if ("label" in f) out.label = label(f["label"], `${at}/label`);
  if ("type" in f) out.type = string(f["type"], `${at}/type`);
  if ("unit" in f) out.unit = string(f["unit"], `${at}/unit`);
  precision(f, at, out);
  return out;
}

function derivedTable(t: Record<string, unknown>, at: string): DocDerivedTable {
  const fields = t["fields"];
  if (!Array.isArray(fields)) throw malformed(`${at}/fields`);
  const r = object(t["rule"], `${at}/rule`, RULE_KEYS, RULE_KEYS);
  const td = r["time_dependency"];
  if (typeof td !== "string" || !TIME_DEPENDENCIES.includes(td))
    throw malformed(`${at}/rule/time_dependency`);
  const out: { -readonly [K in keyof DocDerivedTable]: DocDerivedTable[K] } = {
    kind: "derived",
    path: at,
    name: string(t["name"], `${at}/name`),
    keys: new Set(Object.keys(t)),
    rule: { sql: string(r["sql"], `${at}/rule/sql`), time_dependency: td as TimeDependency },
    fields: fields.map((f, i) => derivedField(f, `${at}/fields/${i}`)),
  };
  if ("description" in t) out.description = string(t["description"], `${at}/description`);
  if ("aliases" in t) out.aliases = aliases(t["aliases"], `${at}/aliases`);
  if ("label" in t) out.label = label(t["label"], `${at}/label`);
  return out;
}

/**
 * A linked table: its link read, its other keys kept as present (a time, fields or a key only base
 * tables take is ./validate.ts's to report as `linked_structure`).
 */
function linkedTable(t: Record<string, unknown>, at: string): DocLinkedTable {
  const l = object(t["link"], `${at}/link`, LINK_KEYS, LINK_REQUIRED);
  if ("refresh" in l && typeof l["refresh"] !== "boolean") throw malformed(`${at}/link/refresh`);
  const out: { -readonly [K in keyof DocLinkedTable]: DocLinkedTable[K] } = {
    kind: "linked",
    path: at,
    name: string(t["name"], `${at}/name`),
    keys: new Set(Object.keys(t)),
    link: {
      provider: string(l["provider"], `${at}/link/provider`),
      target: string(l["target"], `${at}/link/target`),
      ...(l["refresh"] === true ? { refresh: true } : {}),
    },
  };
  if ("description" in t) out.description = string(t["description"], `${at}/description`);
  if ("aliases" in t) out.aliases = aliases(t["aliases"], `${at}/aliases`);
  if ("label" in t) out.label = label(t["label"], `${at}/label`);
  return out;
}

function table(v: unknown, at: string): DocAnyTable {
  const kind = object(v, at, TABLE_KEYS, ["name", "kind"])["kind"];
  if (kind === "linked")
    return linkedTable(object(v, at, TABLE_KEYS, ["name", "kind", "link"]), at);
  if (kind === "derived") {
    return derivedTable(object(v, at, TABLE_KEYS, ["name", "kind", "rule", "fields"]), at);
  }
  const t = object(v, at, TABLE_KEYS, ["name", "kind", "time", "fields"]);
  if (kind !== "base") throw malformed(`${at}/kind`);
  const fields = t["fields"];
  if (!Array.isArray(fields)) throw malformed(`${at}/fields`);
  const out: { -readonly [K in keyof DocTable]: DocTable[K] } = {
    kind: "base",
    keys: new Set(Object.keys(t)),
    path: at,
    name: string(t["name"], `${at}/name`),
    time: time(t["time"], `${at}/time`),
    fields: fields.map((f, i) => field(f, `${at}/fields/${i}`)),
  };
  if ("description" in t) out.description = string(t["description"], `${at}/description`);
  if ("aliases" in t) out.aliases = aliases(t["aliases"], `${at}/aliases`);
  if ("label" in t) out.label = label(t["label"], `${at}/label`);
  if ("entity_key" in t) out.entity_key = strings(t["entity_key"], `${at}/entity_key`);
  if ("external_key" in t) out.external_key = strings(t["external_key"], `${at}/external_key`);
  if ("together" in t) out.together = groups(t["together"], `${at}/together`);
  if ("duplicate_keys" in t)
    out.duplicate_keys = groups(t["duplicate_keys"], `${at}/duplicate_keys`);
  return out;
}

/**
 * What a derived table's rule looks like (04-contract «schema_draft»): the `example` of a form
 * error at a rule, at its keys, or at a `sql` written on the table instead of in its rule.
 */
const RULE_EXAMPLE = {
  sql: "SELECT sum(distance) AS total_distance, count(*) AS run_count FROM runs",
  time_dependency: "none",
};
/** The time dependencies a slot is created with in this version: all three. */
const TIME_DEPENDENCIES_TAKEN = ["none", "bucketed", "now"];

/** What a form error at `param` carries besides its reason: the rule's example, its values. */
function formExtra(
  param: string,
): Pick<Extract<CompileError, { code: "invalid_argument" }>, "example" | "allowed_values"> {
  if (/^tables\/[0-9]+\/rule\/time_dependency$/.test(param))
    return { example: RULE_EXAMPLE, allowed_values: TIME_DEPENDENCIES_TAKEN };
  if (/^tables\/[0-9]+\/(?:sql|rule(?:\/[^/]+)?)$/.test(param)) return { example: RULE_EXAMPLE };
  return {};
}

/** Reads the document's form, or the first form error in document order. */
export function readDocument(doc: Obj): DocSlot | CompileError {
  try {
    const d = object(doc, "", [...TOP_KEYS, ...TOP_OPTIONAL], TOP_KEYS);
    // A slot is created only from a draft without a base version (07 «Concurrency»).
    if (d["base_version"] !== null) throw malformed("base_version");
    const tables = d["tables"];
    if (!Array.isArray(tables)) throw malformed("tables");
    return {
      slot: string(d["slot"], "slot"),
      timezone: "timezone" in d ? string(d["timezone"], "timezone") : "",
      ...("description" in d ? { description: string(d["description"], "description") } : {}),
      tables: tables.map((t, i) => table(t, `tables/${i}`)),
    };
  } catch (e) {
    if (e instanceof FormError) {
      return { code: "invalid_argument", reason: e.reason, param: e.param, ...formExtra(e.param) };
    }
    throw e;
  }
}
