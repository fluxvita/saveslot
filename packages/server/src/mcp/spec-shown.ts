// A Spec's strings that MCP shows in part, and a change that hands one back as it was shown
// (05-surfaces §3 «Writing such a value back»): over MCP, `artifact_get` shows each string of a
// Spec as JSON as written, its first SHOWN_CHARS characters only (05 §3 «Long values»). A change
// that carries a string equal to the shown part of such a string, wherever it stands, would store
// the cut text: refused, `partially_shown`. Only a string handed back whole as it was shown is
// told; one changed within the part shown is not (05 §3).

import { SHOWN_CHARS } from "./text.ts";

/** A string of the Spec longer than MCP shows: where it is, and how long. */
export interface ShownInPart {
  /** A JSON pointer to it in the Spec (its key's place, for a key). */
  readonly path: string;
  /** Its length in code points. */
  readonly length: number;
}

const pointer = (path: readonly (string | number)[]) =>
  path.map((p) => `/${String(p).replaceAll("~", "~0").replaceAll("/", "~1")}`).join("");

/** Every string of `v`, keys too, with where it is. */
function strings(v: unknown, at: (string | number)[] = []): { s: string; path: string }[] {
  if (typeof v === "string") return [{ s: v, path: pointer(at) }];
  if (Array.isArray(v)) return v.flatMap((x, i) => strings(x, [...at, i]));
  if (v !== null && typeof v === "object") {
    return Object.entries(v).flatMap(([k, x]) => [
      { s: k, path: pointer([...at, k]) },
      ...strings(x, [...at, k]),
    ]);
  }
  return [];
}

/** The strings of a Spec MCP shows in part, by the part it shows. */
export function shownInPart(spec: unknown): ReadonlyMap<string, ShownInPart> {
  const out = new Map<string, ShownInPart>();
  for (const { s, path } of strings(spec)) {
    const cs = Array.from(s);
    if (cs.length > SHOWN_CHARS) {
      const shown = cs.slice(0, SHOWN_CHARS).join("");
      if (!out.has(shown)) out.set(shown, { path, length: cs.length });
    }
  }
  return out;
}

/**
 * The first string of `change` (a whole Spec, or a JSON Patch's values) that is the shown part of
 * one of `base`'s, whatever its place: the string of `base` it cuts, and where in `change` it is.
 */
export function handedBackCut(
  base: unknown,
  change: { readonly spec: unknown } | { readonly patch: readonly unknown[] },
): (ShownInPart & { readonly param: string }) | undefined {
  const cut = shownInPart(base);
  if (cut.size === 0) return undefined;
  const found = (v: unknown, param: (at: string) => string) => {
    for (const { s, path } of strings(v)) {
      const of = cut.get(s);
      if (of !== undefined) return { ...of, param: param(path) };
    }
    return undefined;
  };
  if ("spec" in change) return found(change.spec, (at) => `spec${at}`);
  for (const [i, op] of change.patch.entries()) {
    if (op === null || typeof op !== "object" || !Object.hasOwn(op, "value")) continue;
    const r = found((op as { value: unknown }).value, (at) => `patch/${i}/value${at}`);
    if (r !== undefined) return r;
  }
  return undefined;
}
