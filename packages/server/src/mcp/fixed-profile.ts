// The fixed profile's tool list (docs/zh-CN/spec/05-surfaces.md §15 «客户端配置»): what a host that
// keeps the tool list and `instructions` it was given at registration, for every user, is listed.
// Every text is composed for every tool, so it is the same whatever the credential's scopes; the
// input schemas use only what a function declaration's OpenAPI subset takes (no
// `additionalProperties`, `prefixItems`, a list of types or `oneOf`). The server's own checks of the
// arguments are the operation's, the same for every profile: a looser schema is never a looser
// check (a pair written as `items` here is still checked as a pair).

import type { JSONObject, JSONValue } from "@modelcontextprotocol/server";
import { describe, TOOLS, type Tool, type ToolName } from "./tools.ts";

/** Every tool of this version: the fixed profile's texts are composed for all of them. */
export const ALL_TOOLS: ReadonlySet<ToolName> = new Set(TOOLS.map((t) => t.name));

/** The keys a schema of the subset may have. */
export const SUBSET_KEYS: ReadonlySet<string> = new Set([
  "type",
  "format",
  "title",
  "description",
  "nullable",
  "enum",
  "minItems",
  "maxItems",
  "minLength",
  "maxLength",
  "pattern",
  "minimum",
  "maximum",
  "minProperties",
  "maxProperties",
  "properties",
  "required",
  "items",
  "anyOf",
  "default",
  "example",
  "propertyOrdering",
]);

const isObject = (v: unknown): v is JSONObject =>
  v !== null && typeof v === "object" && !Array.isArray(v);

/** A list of types as the subset writes it: one type, or alternatives; `null` as `nullable`. */
function types(list: readonly JSONValue[]): JSONObject {
  const named = list.filter((t): t is string => typeof t === "string" && t !== "null");
  const nullable = list.includes("null") ? { nullable: true } : {};
  if (named.length === 1) return { type: named[0] as string, ...nullable };
  return { anyOf: named.map((t) => ({ type: t })), ...nullable };
}

/** A tuple's items as one schema: their common type, or alternatives. */
function tupleItems(items: JSONObject[]): JSONObject {
  const first = items[0];
  const nullable = items.some((i) => i["nullable"] === true) ? { nullable: true } : {};
  if (
    first !== undefined &&
    typeof first["type"] === "string" &&
    items.every((i) => i["type"] === first["type"] && i["anyOf"] === undefined)
  ) {
    return { type: first["type"], ...nullable };
  }
  return { anyOf: items, ...nullable };
}

/** A schema written in the subset: the same values taken, every alternative and nested schema too. */
export function subsetSchema(schema: JSONObject): JSONObject {
  const out: JSONObject = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === "additionalProperties") continue;
    if (k === "type" && Array.isArray(v)) Object.assign(out, types(v));
    else if (k === "oneOf" || k === "anyOf")
      out["anyOf"] = (v as JSONObject[]).map((x) => subsetSchema(x));
    else if (k === "prefixItems") out["items"] = tupleItems((v as JSONObject[]).map(subsetSchema));
    else if (k === "items" && isObject(v)) out["items"] = subsetSchema(v);
    else if (k === "properties" && isObject(v)) {
      const props: JSONObject = {};
      for (const [name, p] of Object.entries(v)) props[name] = subsetSchema(p as JSONObject);
      out["properties"] = props;
    } else out[k] = v;
  }
  return out;
}

/**
 * What in a schema the subset does not take, as paths: a key outside it, a list of types, a
 * schema that is not an object. Empty: a function declaration's `parameters` takes it.
 */
export function subsetProblems(schema: unknown, at = ""): string[] {
  if (!isObject(schema)) return [`${at}: not a schema object`];
  const out: string[] = [];
  for (const [k, v] of Object.entries(schema)) {
    const here = `${at}/${k}`;
    if (!SUBSET_KEYS.has(k)) out.push(`${here}: not in the subset`);
    else if (k === "type" && typeof v !== "string") out.push(`${here}: not one type`);
    else if (k === "items") out.push(...subsetProblems(v, here));
    else if (k === "anyOf") {
      if (!Array.isArray(v)) out.push(`${here}: not a list`);
      else for (const [i, x] of v.entries()) out.push(...subsetProblems(x, `${here}/${i}`));
    } else if (k === "properties") {
      if (!isObject(v)) out.push(`${here}: not an object`);
      else for (const [n, p] of Object.entries(v)) out.push(...subsetProblems(p, `${here}/${n}`));
    }
  }
  return out;
}

/** A tool as the fixed profile's `tools/list` gives it: its texts for every tool, its schema in the subset. */
export function describeFixed(tool: Tool) {
  const d = describe(tool, ALL_TOOLS, "fixed");
  return { ...d, inputSchema: { ...subsetSchema(d.inputSchema), type: "object" as const } };
}
