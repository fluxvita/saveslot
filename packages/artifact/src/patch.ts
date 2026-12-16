// The JSON Patch of `artifact.update` (04-contract-types §10.3): a subset of RFC 6902, `test`,
// `add`, `remove`, `replace` and `move`, at most 50 operations, applied in order to the Spec of
// `base_rev`. When one fails, none is applied; the whole Spec is validated afterwards.

import { pointer, type SpecDetail, tokensOf } from "./details.ts";
import { SPEC_MAX_DEPTH } from "./source.ts";

export const PATCH_MAX = 50;
const OPS = new Set(["test", "add", "remove", "replace", "move"]);
const KEYS = new Set(["op", "path", "from", "value"]);

export type PatchResult = { ok: true; value: unknown } | { ok: false; details: SpecDetail[] };

type Container = Record<string, unknown> | unknown[];
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** RFC 6901 array index: `0` or digits without a leading zero. */
const index = (t: string): number | undefined =>
  /^(0|[1-9][0-9]*)$/.test(t) ? Number(t) : undefined;

/** Equality of JSON values, as `test` compares them (RFC 6902 §4.6). */
export const jsonEqual = (a: unknown, b: unknown): boolean => {
  if (Array.isArray(a))
    return Array.isArray(b) && a.length === b.length && a.every((x, k) => jsonEqual(x, b[k]));
  if (isObject(a)) {
    if (!isObject(b)) return false;
    const ka = Object.keys(a);
    return (
      ka.length === Object.keys(b).length &&
      ka.every((k) => Object.hasOwn(b, k) && jsonEqual(a[k], b[k]))
    );
  }
  return a === b;
};

/**
 * Whether two Specs differ in their query part, `queries` and `params` (04-contract §18 "A web
 * session cannot change the query part"; the rest is the display part). Compared as JSON values,
 * which is what comparing their JCS forms byte for byte comes to: keys in any order, numbers by
 * value. No `params` is `{}`.
 */
export const queryPartChanged = (a: object, b: object): boolean => {
  const x = a as { readonly queries?: unknown; readonly params?: unknown };
  const y = b as { readonly queries?: unknown; readonly params?: unknown };
  return !jsonEqual(x.queries, y.queries) || !jsonEqual(x.params ?? {}, y.params ?? {});
};

class Missing extends Error {}

/** Whether `v` nests objects and arrays more than `max` deep; never goes below `max + 1`. */
const deeperThan = (v: unknown, max: number): boolean => {
  if (typeof v !== "object" || v === null) return false;
  if (max === 0) return true;
  const items = Array.isArray(v) ? v : Object.values(v);
  return items.some((x) => deeperThan(x, max - 1));
};

/** The container holding the last token of `tokens`, and that token. */
const parentOf = (doc: unknown, tokens: string[]): { parent: Container; last: string } => {
  let cur: unknown = doc;
  for (const t of tokens.slice(0, -1)) {
    if (Array.isArray(cur)) {
      const k = index(t);
      if (k === undefined || k >= cur.length) throw new Missing();
      cur = cur[k];
    } else if (isObject(cur) && Object.hasOwn(cur, t)) cur = cur[t];
    else throw new Missing();
  }
  if (!Array.isArray(cur) && !isObject(cur)) throw new Missing();
  return { parent: cur, last: tokens.at(-1) as string };
};

const get = (doc: unknown, tokens: string[]): unknown => {
  if (tokens.length === 0) return doc;
  const { parent, last } = parentOf(doc, tokens);
  if (Array.isArray(parent)) {
    const k = index(last);
    if (k === undefined || k >= parent.length) throw new Missing();
    return parent[k];
  }
  if (!Object.hasOwn(parent, last)) throw new Missing();
  return parent[last];
};

const setOwn = (o: Record<string, unknown>, k: string, v: unknown): void => {
  Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
};

/** Removes and returns the value at `tokens` (not the root). */
const take = (doc: unknown, tokens: string[]): unknown => {
  const { parent, last } = parentOf(doc, tokens);
  if (Array.isArray(parent)) {
    const k = index(last);
    if (k === undefined || k >= parent.length) throw new Missing();
    return parent.splice(k, 1)[0];
  }
  if (!Object.hasOwn(parent, last)) throw new Missing();
  const v = parent[last];
  delete parent[last];
  return v;
};

/** Adds `value` at `tokens` (not the root): inserts into an array, sets a member of an object. */
const put = (doc: unknown, tokens: string[], value: unknown): void => {
  const { parent, last } = parentOf(doc, tokens);
  if (Array.isArray(parent)) {
    const k = last === "-" ? parent.length : index(last);
    if (k === undefined || k > parent.length) throw new Missing();
    parent.splice(k, 0, value);
  } else setOwn(parent, last, value);
};

/** Applies the patch to a copy of `spec`. */
export const applyPatch = (spec: unknown, patch: unknown): PatchResult => {
  const fail = (
    path: string,
    code: SpecDetail["code"],
    extra: Partial<SpecDetail> = {},
  ): PatchResult => ({
    ok: false,
    details: [{ path, code, ...extra }],
  });
  if (!Array.isArray(patch)) return fail("/patch", "malformed");
  if (patch.length > PATCH_MAX) return fail("/patch", "out_of_bounds", { max: String(PATCH_MAX) });
  let doc: unknown = structuredClone(spec);
  for (const [n, op] of patch.entries()) {
    const at = pointer(["patch", n]);
    if (!isObject(op)) return fail(at, "malformed");
    const unknown = Object.keys(op).find((k) => !KEYS.has(k));
    if (unknown !== undefined) return fail(pointer(["patch", n, unknown]), "unknown_key");
    const path = typeof op["path"] === "string" ? tokensOf(op["path"]) : undefined;
    const from = typeof op["from"] === "string" ? tokensOf(op["from"]) : undefined;
    const hasValue = Object.hasOwn(op, "value");
    if (typeof op["op"] !== "string" || !OPS.has(op["op"]) || path === undefined)
      return fail(at, "malformed");
    // `from` belongs to `move` alone, and there is a pointer (04-contract §18 «Writes»).
    const hasFrom = Object.hasOwn(op, "from");
    if ((op["op"] === "move") !== hasFrom || (hasFrom && from === undefined))
      return fail(at, "malformed");
    if ((op["op"] === "test" || op["op"] === "add" || op["op"] === "replace") !== hasValue)
      return fail(at, "malformed");
    // A value nested deeper than a Spec can be (01-spec-format «Top level»), before it is copied
    // or compared: both go down one level a call.
    if (hasValue && deeperThan(op["value"], SPEC_MAX_DEPTH)) return fail(at, "malformed");
    try {
      switch (op["op"]) {
        case "test":
          if (!jsonEqual(get(doc, path), op["value"])) return fail(at, "patch_test_failed");
          break;
        case "add":
          if (path.length === 0) doc = structuredClone(op["value"]);
          else put(doc, path, structuredClone(op["value"]));
          break;
        case "remove":
          if (path.length === 0) return fail(at, "malformed");
          take(doc, path);
          break;
        case "replace":
          if (path.length === 0) doc = structuredClone(op["value"]);
          else {
            // In place: an object keeps the key where it was.
            get(doc, path);
            const { parent, last } = parentOf(doc, path);
            if (Array.isArray(parent)) parent[index(last) as number] = structuredClone(op["value"]);
            else setOwn(parent, last, structuredClone(op["value"]));
          }
          break;
        case "move": {
          const src = from as string[];
          // A value cannot be moved into itself (RFC 6902 §4.4).
          if (src.length === 0 || (path.length > src.length && src.every((t, k) => path[k] === t)))
            return fail(at, "malformed");
          get(doc, src);
          parentOf(doc, path);
          put(doc, path, take(doc, src));
          break;
        }
      }
    } catch (e) {
      if (e instanceof Missing) return fail(at, "patch_path_missing");
      throw e;
    }
  }
  return { ok: true, value: doc };
};
