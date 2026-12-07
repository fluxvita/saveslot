// A JSON Schema check of the keywords the linked provider's schemas use (schemas.ts), and no
// others: a schema with any other keyword is refused, so that no keyword is silently passed over
// and a check never says yes to what it did not look at. Not a general validator.

type Schema = Readonly<Record<string, unknown>>;

/** The keywords understood. Annotations (`$schema`, `$id`, `title`, `description`) do nothing. */
const KEYWORDS: ReadonlySet<string> = new Set([
  "$schema",
  "$id",
  "title",
  "description",
  "type",
  "properties",
  "required",
  "additionalProperties",
  "items",
  "minItems",
  "enum",
  "const",
  "oneOf",
  "minLength",
  "minimum",
  "format",
]);

/** RFC 3339 `date-time`, with an offset or `Z`, on a day of the calendar (no 31 February). */
const DATE_TIME =
  /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])[Tt]([01]\d|2[0-3]):[0-5]\d:([0-5]\d|60)(\.\d+)?([Zz]|[+-]([01]\d|2[0-3]):[0-5]\d)$/;

const isDateTime = (s: string): boolean => {
  const m = DATE_TIME.exec(s);
  if (m === null) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate();
};

const typeOf = (v: unknown): string =>
  v === null
    ? "null"
    : Array.isArray(v)
      ? "array"
      : typeof v === "number"
        ? Number.isInteger(v)
          ? "integer"
          : "number"
        : typeof v;

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Where `value` does not fit `schema`: each problem with its JSON pointer; none when it fits. */
export function validate(schema: Schema, value: unknown, at = ""): string[] {
  for (const k of Object.keys(schema)) {
    if (!KEYWORDS.has(k)) throw new Error(`a keyword this check does not know: ${k}`);
  }
  const out: string[] = [];
  const t = schema["type"];
  if (t !== undefined) {
    const actual = typeOf(value);
    const ok = t === actual || (t === "number" && actual === "integer");
    if (!ok) return [`${at || "/"}: expected ${String(t)}, got ${actual}`];
  }
  if (schema["const"] !== undefined && value !== schema["const"])
    out.push(`${at || "/"}: expected ${JSON.stringify(schema["const"])}`);
  const en = schema["enum"];
  if (Array.isArray(en) && !en.includes(value))
    out.push(`${at || "/"}: not one of ${JSON.stringify(en)}`);
  if (schema["format"] !== undefined && schema["format"] !== "date-time")
    throw new Error(`a format this check does not know: ${String(schema["format"])}`);
  if (typeof value === "string") {
    const min = schema["minLength"];
    if (typeof min === "number" && Array.from(value).length < min)
      out.push(`${at || "/"}: shorter than ${min}`);
    if (schema["format"] === "date-time" && !isDateTime(value))
      out.push(`${at || "/"}: not an RFC 3339 date-time`);
  }
  if (typeof value === "number") {
    const min = schema["minimum"];
    if (typeof min === "number" && value < min) out.push(`${at || "/"}: below ${min}`);
  }
  if (Array.isArray(value)) {
    const min = schema["minItems"];
    if (typeof min === "number" && value.length < min)
      out.push(`${at || "/"}: fewer than ${min} items`);
    const items = schema["items"];
    if (isObj(items))
      for (const [i, x] of value.entries()) out.push(...validate(items, x, `${at}/${i}`));
  }
  if (isObj(value)) {
    const props = isObj(schema["properties"]) ? schema["properties"] : {};
    const required = Array.isArray(schema["required"]) ? (schema["required"] as string[]) : [];
    for (const r of required) if (!Object.hasOwn(value, r)) out.push(`${at}/${r}: missing`);
    const extra = schema["additionalProperties"];
    for (const [k, v] of Object.entries(value)) {
      const p = props[k];
      if (isObj(p)) out.push(...validate(p, v, `${at}/${k}`));
      else if (extra === false) out.push(`${at}/${k}: not a member`);
      else if (isObj(extra)) out.push(...validate(extra, v, `${at}/${k}`));
    }
  }
  const one = schema["oneOf"];
  if (Array.isArray(one)) {
    const each = one.map((b) => validate(b as Schema, value, at));
    const fits = each.filter((x) => x.length === 0).length;
    if (fits > 1) out.push(`${at || "/"}: fits more than one shape`);
    // None fits: what is wrong by the shape it comes nearest to (the fewest problems).
    else if (fits === 0 && each.length === 0) out.push(`${at || "/"}: no shape`);
    else if (fits === 0) out.push(...each.reduce((a, b) => (b.length < a.length ? b : a)));
  }
  return out;
}

/** Every keyword in `schema` and the schemas inside it is one this check knows; throws if not. */
export function assertKnownKeywords(schema: Schema): void {
  for (const [k, v] of Object.entries(schema)) {
    if (!KEYWORDS.has(k)) throw new Error(`a keyword this check does not know: ${k}`);
    if (k === "properties" && isObj(v))
      for (const s of Object.values(v)) assertKnownKeywords(s as Schema);
    if ((k === "items" || k === "additionalProperties") && isObj(v)) assertKnownKeywords(v);
    if (k === "oneOf" && Array.isArray(v)) for (const s of v) assertKnownKeywords(s as Schema);
  }
}
