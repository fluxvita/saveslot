// The values the CLI's texts are made of (docs/zh-CN/spec/06-cli.md §6.1): loose readers of a
// result's fields, and how an ID, an operation, a count, a field, a value, a period, a target and an
// actor are written. Shared by the read, pending, admin and reminder texts.

import { code, id, join, name, num, type Part, t, table, untrusted } from "./text.ts";

export type R = Readonly<Record<string, unknown>>;
export const isObj = (x: unknown): x is R =>
  typeof x === "object" && x !== null && !Array.isArray(x);
export const obj = (x: unknown): R => (isObj(x) ? x : {});
export const arr = (x: unknown): readonly unknown[] => (Array.isArray(x) ? x : []);
export const str = (x: unknown): string | undefined => (typeof x === "string" ? x : undefined);
export const int = (x: unknown): number | undefined =>
  typeof x === "number" && Number.isInteger(x) ? x : undefined;

/** An ID or version the service made; inside when it is not one. */
export const idOf = (x: unknown): Part => id(String(x ?? ""));
/** An operation number. */
export const op = (x: unknown): Part[] =>
  t`#${int(x) !== undefined ? num(int(x) as number) : untrusted(String(x))}`;
/** A count or a version number. */
export const count = (x: unknown): Part =>
  int(x) !== undefined ? num(int(x) as number) : untrusted(String(x));
/** "1 row" or "3 rows". */
export const rowCount = (x: unknown): Part[] => (x === 1 ? t`1 row` : t`${count(x)} rows`);
/** A table's name: checked by its shape. */
export const tableOf = (x: unknown): Part => table(String(x ?? ""));
/** A field name; `*` is a row's being there. */
export const fieldOf = (x: unknown): Part[] =>
  x === "*" ? t`whether it exists` : [name(String(x ?? ""))];

/** Who did something: the system, or the name it was given (inside), and its state. */
export function actorOf(x: unknown): Part[] {
  const a = obj(x);
  if (a["kind"] === "system") return t`system`;
  const label = str(a["name"]) ?? str(a["id"]) ?? "";
  const state =
    a["state"] === "revoked" ? t` (revoked)` : a["state"] === "disabled" ? t` (disabled)` : [];
  return [untrusted(label), ...state];
}

const BOOLEANS: ReadonlySet<string> = new Set(["true", "false"]);

/**
 * A field's value: JSON's numbers, booleans and null, and a quantity's number, outside the
 * boundary; every string inside, whatever it looks like (an RFC 9557 moment included).
 */
export function fieldValue(v: unknown): Part[] {
  if (v === null || v === undefined) return t`—`;
  if (typeof v === "boolean") return [code(String(v), BOOLEANS)];
  if (typeof v === "number") return [num(v)];
  if (typeof v === "string") return [untrusted(v)];
  if (isObj(v) && Object.hasOwn(v, "value") && Object.hasOwn(v, "unit")) {
    const value = v["value"];
    return t`${typeof value === "string" ? num(value) : fieldValue(value)} ${untrusted(String(v["unit"]))}`;
  }
  return [untrusted(JSON.stringify(v))];
}

/** Values with their fields: `field value, field value`. */
export const namedValues = (values: unknown): Part[] =>
  join(
    Object.entries(obj(values)).map(([f, v]) => t`${fieldOf(f)} ${fieldValue(v)}`),
    t`, `,
  );

/** A period of business time (05 §4.1): the dates and moments are values, inside. */
export function periodOf(x: unknown): Part[] {
  const p = obj(x);
  const from = p["valid_from"];
  const to = p["valid_to"];
  const last = p["valid_to_inclusive"];
  if (from === null || from === undefined) {
    // Open at the start too: a write-back taking back a revoke of the whole time (09 §1.2).
    if (to === null || to === undefined) return t`all time`;
    return last !== undefined
      ? t`through ${untrusted(String(last))} (inclusive)`
      : t`until ${untrusted(String(to))}`;
  }
  if (to === null || to === undefined) return t`from ${untrusted(String(from))}`;
  if (last !== undefined)
    return t`${untrusted(String(from))} to ${untrusted(String(last))} (inclusive)`;
  return t`${untrusted(String(from))} until ${untrusted(String(to))}`;
}

/**
 * A row's or entity's reference: its table and ID. A table dropped since, by its own ID too: another
 * may have the name it had.
 */
export function targetOf(x: unknown): Part[] {
  const r = obj(x);
  const ref = r["row"] ?? r["entity"];
  const dropped = r["dropped_table"];
  const table =
    dropped === undefined
      ? [tableOf(r["table"])]
      : t`${tableOf(r["table"])} (dropped, ${idOf(dropped)})`;
  return ref !== undefined ? t`${table} ${idOf(ref)}` : table;
}
