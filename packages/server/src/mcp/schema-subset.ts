// A tool's input schema in the subset of JSON Schema that function-calling APIs built on the OpenAPI
// schema object take (05-surfaces §15 «客户端配置»): the fixed profile lists its tools this way, as a
// platform may hand the schemas to such an API as they are, and one keyword out of it refuses the
// tool. What the subset lacks is said in its own terms where it can be (a type list as `nullable`,
// `oneOf` as `anyOf`, a tuple as `items`), else left out: the operation checks the arguments
// against the contract either way, so a looser schema lets through nothing the tool takes.

type Schema = Readonly<Record<string, unknown>>;

/** Keywords the subset does not have and that are left out. */
const DROPPED: ReadonlySet<string> = new Set(["additionalProperties", "$schema", "$id", "const"]);

/** The keywords whose value is a map of names to schemas. */
const MAPS: ReadonlySet<string> = new Set(["properties"]);
/** The keywords whose value is one schema. */
const ONE: ReadonlySet<string> = new Set(["items"]);
/** The keywords whose value is a list of schemas. */
const LISTS: ReadonlySet<string> = new Set(["anyOf", "oneOf", "allOf", "prefixItems"]);

const isSchema = (v: unknown): v is Schema =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** `schema` in the subset. */
export function subsetSchema(schema: Schema): Schema {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema)) {
    if (DROPPED.has(k)) continue;
    if (k === "type" && Array.isArray(v)) {
      // A type list: its one type besides null, and null as `nullable`. More than one other type
      // has no form in the subset: left out, any type taken.
      const types = v.filter((t) => t !== "null");
      if (types.length === 1) out["type"] = types[0];
      if (v.includes("null")) out["nullable"] = true;
      continue;
    }
    if (k === "prefixItems" && Array.isArray(v)) {
      if (schema["items"] === undefined) out["items"] = tupleItems(v.filter(isSchema));
      continue;
    }
    if (MAPS.has(k) && isSchema(v)) {
      out[k] = Object.fromEntries(
        Object.entries(v).map(([n, s]) => [n, isSchema(s) ? subsetSchema(s) : s]),
      );
    } else if (ONE.has(k) && isSchema(v)) {
      out[k] = subsetSchema(v);
    } else if (LISTS.has(k) && Array.isArray(v)) {
      out[k === "oneOf" ? "anyOf" : k] = v.map((s) => (isSchema(s) ? subsetSchema(s) : s));
    } else {
      out[k] = v;
    }
  }
  return out;
}

/**
 * A tuple's items as one schema: the one they share when they differ in `nullable` alone (nullable
 * when any is), else any of them. The tuple's length stays in `minItems` and `maxItems`.
 */
function tupleItems(items: readonly Schema[]): Schema {
  const each = items.map(subsetSchema);
  const bare = each.map(({ nullable: _, ...rest }) => JSON.stringify(rest));
  const first = each[0];
  if (first !== undefined && bare.every((b) => b === bare[0])) {
    const { nullable: _, ...rest } = first;
    return each.some((s) => s["nullable"] === true) ? { ...rest, nullable: true } : rest;
  }
  return { anyOf: each };
}

/** Keywords no schema in the subset has: what a test scans a profile's tool list for. */
export const OUTSIDE_SUBSET: readonly string[] = [
  "additionalProperties",
  "prefixItems",
  "oneOf",
  "const",
  "$schema",
  "$id",
];
