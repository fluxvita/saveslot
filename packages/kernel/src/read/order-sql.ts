// `query`'s order in SQL (04-contract «默认排序», §15): the ORDER BY of a page and the condition
// "after these keys" of a later one, written so that the database puts rows in the order `cmpKeys`
// (./rows.ts) does, key by key: numbers exactly, text by code point (the "C" collation, UTF-8 byte
// order), dates and instants by time (their text forms are fixed width, so the same order), false
// before true, and nulls last whichever the direction.

import type { KeySpec } from "./rows.ts";
import type { Params } from "./select.ts";

/** The SQL type a key's column is compared as. */
export type SqlKeyType = "numeric" | "bigint" | "text" | "date" | "timestamptz" | "boolean";

/** A key as SQL orders it: the column (or expression), its type and its direction. */
export interface SqlKey {
  readonly expr: string;
  readonly type: SqlKeyType;
  readonly spec: KeySpec;
}

/** A key's value as `rowKeys` gives it. */
export type KeyValue = string | boolean | number | null;

const operand = (k: SqlKey): string => (k.type === "text" ? `${k.expr} COLLATE "C"` : k.expr);

const CAST: Readonly<Record<SqlKeyType, string>> = {
  numeric: "::numeric",
  bigint: "::bigint",
  text: "",
  date: "::date",
  timestamptz: "::timestamptz",
  boolean: "::boolean",
};

function literal(k: SqlKey, v: string | boolean | number, p: Params): string {
  if (k.type === "boolean") {
    if (typeof v !== "boolean") throw new TypeError(`not a boolean key: ${JSON.stringify(v)}`);
    return p.add(v, CAST.boolean);
  }
  if (typeof v === "boolean") throw new TypeError(`a boolean for a ${k.type} key`);
  const text = String(v);
  return k.type === "text" ? `${p.add(text)} COLLATE "C"` : p.add(text, CAST[k.type]);
}

/** `ORDER BY`'s list for the keys, nulls last in both directions. */
export function orderBySql(keys: readonly SqlKey[]): string {
  return keys.map((k) => `${operand(k)} ${k.spec.dir.toUpperCase()} NULLS LAST`).join(", ");
}

/** The key equal to `v` (a null key only to null). */
function equalSql(k: SqlKey, v: KeyValue, p: Params): string {
  return v === null ? `${k.expr} IS NULL` : `${operand(k)} = ${literal(k, v, p)}`;
}

/** The key after `v` in its direction: nulls come after every value, nothing after a null. */
function laterSql(k: SqlKey, v: KeyValue, p: Params): string | undefined {
  if (v === null) return undefined;
  const op = k.spec.dir === "asc" ? ">" : "<";
  return `(${operand(k)} ${op} ${literal(k, v, p)} OR ${k.expr} IS NULL)`;
}

/**
 * The rows whose keys come strictly after `after`, as `cmpKeys(keys, after) > 0`: for some key, every
 * key before it equal and that key later. `FALSE` when nothing can come after (every key null).
 */
export function afterKeysSql(
  keys: readonly SqlKey[],
  after: readonly KeyValue[],
  p: Params,
): string {
  if (after.length !== keys.length)
    throw new TypeError(`${after.length} key values for ${keys.length} keys`);
  const alternatives: string[] = [];
  for (let i = 0; i < keys.length; i++) {
    const later = laterSql(keys[i] as SqlKey, after[i] ?? null, p);
    if (later === undefined) continue;
    const equal = keys.slice(0, i).map((k, j) => equalSql(k, after[j] ?? null, p));
    alternatives.push(`(${[...equal, later].join(" AND ")})`);
  }
  return alternatives.length === 0 ? "FALSE" : `(${alternatives.join(" OR ")})`;
}
