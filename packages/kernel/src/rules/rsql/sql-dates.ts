// The common date forms a `sql` query may use from `rsql@2` (11-restricted-sql.md «sql 里的常用日期写法»):
// what they are read as, and the values saveslot works out for them.
//
// The analysis (./analyze.ts, ./sql-analyze.ts) recognises each form and gives it a replacement in
// the forms `rsql@1` already has, or in a `saveslot_value(…)` call: a value saveslot works out for the
// call in a slot's time zone, by its own zone data (../../time/zone.ts), never by the database's.
// The kernel (./sql-rewrite.ts) passes that value as a parameter of the statement.
//
// What is here is pure: no storage, no clock.

import { offsetAt, offsetToMinute } from "../../time/zone.ts";
import type { Expr } from "./ir.ts";
import { type PrintHooks, printExpr } from "./sql-print.ts";

// --- intervals --------------------------------------------------------------------------------

export type IntervalUnit = "day" | "week" | "month" | "year" | "hour" | "minute" | "second";

/** A constant interval: a whole number of one unit, as `INTERVAL '7 days'` writes it. */
export interface Interval {
  readonly n: number;
  readonly unit: IntervalUnit;
}

const UNITS: ReadonlyMap<string, IntervalUnit> = new Map(
  (
    [
      ["day", ["d", "day", "days"]],
      ["week", ["w", "week", "weeks"]],
      ["month", ["mon", "mons", "month", "months"]],
      ["year", ["y", "yr", "yrs", "year", "years"]],
      ["hour", ["h", "hr", "hrs", "hour", "hours"]],
      ["minute", ["m", "min", "mins", "minute", "minutes"]],
      ["second", ["s", "sec", "secs", "second", "seconds"]],
    ] as const
  ).flatMap(([unit, names]) => names.map((n) => [n, unit] as const)),
);

/** The interval a string constant writes (`'7 days'`, `'-1 month'`), or undefined. */
export function parseInterval(text: string): Interval | undefined {
  const m = /^\s*([+-]?\d{1,6})\s*([a-z]+)\s*$/i.exec(text);
  if (m === null) return undefined;
  const unit = UNITS.get((m[2] as string).toLowerCase());
  const n = Number(m[1]);
  return unit === undefined || !Number.isSafeInteger(n) ? undefined : { n, unit };
}

/** Units that move a date by whole days, and by how many days each. */
export const DAYS_OF: Partial<Record<IntervalUnit, number>> = { day: 1, week: 7 };

/** Units of a calendar: they move the wall clock, not the instant. */
export const CALENDAR: ReadonlySet<IntervalUnit> = new Set(["day", "week", "month", "year"]);

// --- literals ---------------------------------------------------------------------------------

const DATE_LIT = /^\d{4}-\d{2}-\d{2}$/;
/** A wall-clock date and time with no offset (A6). */
export const LOCAL_LIT =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?$/;

export function validDay(s: string): boolean {
  if (!DATE_LIT.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** A wall-clock date and time as milliseconds "in UTC", or undefined when it names no such time. */
export function localOf(s: string): number | undefined {
  const m = LOCAL_LIT.exec(s);
  if (m === null || !validDay(s.slice(0, 10))) return undefined;
  const [h, mi, se] = [Number(m[4]), Number(m[5]), Number(m[6] ?? 0)];
  if (h > 23 || mi > 59 || se > 59) return undefined;
  const frac = Math.floor(Number(`0.${m[7] ?? "0"}`) * 1000);
  return dayMs(s.slice(0, 10)) + ((h * 60 + mi) * 60 + se) * 1000 + frac;
}

// --- the forms --------------------------------------------------------------------------------

/** The internal call that stands for a value saveslot works out (never written by a caller). */
export const VALUE_FN = "saveslot_value";

/**
 * How a `saveslot_value(x, zone, kind)` call is worked out. `zone` is the slot's time zone, or ""
 * for the zone of the slots the query reads (one zone, as for `saveslot_today()`).
 *
 * - `start`: the first instant of day x in the zone; `next`: that of the day after;
 * - `local`: the instant the wall-clock time x (a string constant) names in the zone;
 * - `instant`: x, an instant moved by an interval, the calendar units on the zone's wall clock.
 */
export type ValueKind = "start" | "next" | "local" | "instant";

export function valueCall(x: Expr, zone: string, kind: ValueKind, loc: number): Expr {
  return {
    k: "func",
    name: VALUE_FN,
    args: [x, { k: "str", value: zone, loc }, { k: "str", value: kind, loc }],
    loc,
  };
}

/** The parts of a `saveslot_value(…)` call. */
export function valueParts(
  e: Expr & { k: "func" },
): { readonly x: Expr; readonly zone: string; readonly kind: ValueKind } | undefined {
  const [x, zone, kind] = e.args;
  if (e.name !== VALUE_FN || x === undefined || zone?.k !== "str" || kind?.k !== "str")
    return undefined;
  return { x, zone: zone.value, kind: kind.value as ValueKind };
}

/**
 * Whether an expression is a day fixed for the call, which saveslot can work out (A4): a date
 * literal, `DATE '…'`, a parameter cast to date, `saveslot_today()` or `CURRENT_DATE`, with whole
 * days or a constant interval of days, weeks, months or years added or taken away.
 */
export function isCallDay(e: Expr): boolean {
  switch (e.k) {
    case "str":
      return validDay(e.value);
    case "cast":
      return (
        e.to.t === "date" &&
        ((e.arg.k === "str" && validDay(e.arg.value)) || e.arg.k === "param" || isCallDay(e.arg))
      );
    case "func":
      return (e.name === "saveslot_today" || e.name === "current_date") && e.args.length === 0;
    case "op": {
      const [a, b] = e.args;
      if (a === undefined || b === undefined) return false;
      const step = (x: Expr) => x.k === "int" || isDayInterval(x);
      if (e.op === "-") return isCallDay(a) && step(b);
      if (e.op === "+") return (isCallDay(a) && step(b)) || (step(a) && isCallDay(b));
      return false;
    }
    default:
      return false;
  }
}

/** A constant interval of calendar units (`INTERVAL '7 days'`), as the caller wrote it. */
function isDayInterval(e: Expr): boolean {
  if (e.k !== "cast" || e.to.t !== "interval" || e.arg.k !== "str") return false;
  const i = parseInterval(e.arg.value);
  return i !== undefined && CALENDAR.has(i.unit);
}

// --- working values out ----------------------------------------------------------------------

const DAY = 86_400_000;

/** Midnight of a `YYYY-MM-DD` day as milliseconds "in UTC". */
function dayMs(day: string): number {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const t = new Date(0);
  t.setUTCFullYear(y, m - 1, d);
  return t.getTime();
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** `YYYY-MM-DD` of milliseconds "in UTC". */
function dayText(ms: number): string {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  if (y < 1 || y > 9999) throw new SqlValueError("a date outside 0001-01-01 to 9999-12-31");
  return `${pad(y, 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Wall-clock milliseconds moved by an interval: months end-clamped, as PostgreSQL does. */
function moveLocal(ms: number, i: Interval, sign: 1 | -1): number {
  const n = i.n * sign;
  switch (i.unit) {
    case "month":
    case "year": {
      const d = new Date(ms);
      const months = i.unit === "year" ? n * 12 : n;
      const target = new Date(0);
      target.setUTCFullYear(d.getUTCFullYear(), d.getUTCMonth() + months, 1);
      const last = new Date(0);
      last.setUTCFullYear(target.getUTCFullYear(), target.getUTCMonth() + 1, 0);
      target.setUTCDate(Math.min(d.getUTCDate(), last.getUTCDate()));
      return target.getTime() + (ms - Math.floor(ms / DAY) * DAY);
    }
    case "day":
    case "week":
      return ms + n * (DAYS_OF[i.unit] as number) * DAY;
    case "hour":
      return ms + n * 3_600_000;
    case "minute":
      return ms + n * 60_000;
    case "second":
      return ms + n * 1000;
  }
}

/**
 * The instant a wall-clock time names in a zone (11 «sql 里的常用日期写法»): a time the clocks skip
 * is the first instant after the gap; a time that occurs twice is the earlier one.
 */
export function instantOfLocal(local: number, zone: string): number {
  const before = offsetAt(local - DAY, zone);
  const after = offsetAt(local + DAY, zone);
  const hits = [...new Set([local - before, local - after])]
    .filter((t) => t + offsetAt(t, zone) === local)
    .sort((a, b) => a - b);
  const [first] = hits;
  if (first !== undefined) return first;
  // In a gap (the clocks went forward: after > before): the instant the new offset starts, found
  // between the two readings of the wall-clock time.
  let lo = local - after;
  let hi = local - before;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (offsetAt(mid, zone) === after) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** An instant as RFC 3339 with the zone's offset at it (`2026-12-01T00:00:00+08:00`). */
export function offsetText(epochMs: number, zone: string): string {
  const offset = offsetAt(epochMs, zone);
  const local = new Date(epochMs + offset);
  const r = offsetToMinute(offset);
  const minutes = Math.abs(r) / 60_000;
  const ms = local.getUTCMilliseconds();
  return (
    `${dayText(local.getTime())}T${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())}` +
    `${ms === 0 ? "" : `.${pad(ms, 3)}`}${r < 0 ? "-" : "+"}${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`
  );
}

/** A value of the call that makes the query unanswerable (a date beyond 9999). */
export class SqlValueError extends Error {
  override readonly name = "SqlValueError";
}

/** What working a value out needs from the call. */
export interface ValueEnv {
  /** A parameter's value as given (a string for a date). */
  readonly param: (n: number) => unknown;
  /** The entry instant, or `at`. */
  readonly now: string;
  /** The day of the evaluation instant in a zone. */
  readonly today: (zone: string) => string;
}

/**
 * A wall-clock value of the call: a day (`YYYY-MM-DD` at midnight) or a timestamp, as milliseconds
 * "in UTC", for the expressions `isCallDay` admits after the analysis replaced what it reads as
 * something else (intervals of days are whole days; of months, a timestamp moved and cast back).
 */
function wallOf(e: Expr, zone: string, env: ValueEnv): number {
  switch (e.k) {
    case "str":
      if (!validDay(e.value)) throw new Error("not a day to work out");
      return dayMs(e.value);
    case "param": {
      const v = env.param(e.n);
      if (typeof v !== "string" || !validDay(v)) throw new Error("not a date parameter");
      return dayMs(v);
    }
    case "cast":
      if (e.to.t === "date") return Math.floor(wallOf(e.arg, zone, env) / DAY) * DAY;
      if (e.to.t === "timestamp") return wallOf(e.arg, zone, env);
      throw new Error("not a cast to work out");
    case "func":
      if (e.name === "saveslot_today" || e.name === "current_date") return dayMs(env.today(zone));
      throw new Error("not a function to work out");
    case "op": {
      const [a, b] = e.args as [Expr, Expr];
      const sign = e.op === "-" ? -1 : 1;
      const step = (base: Expr, by: Expr) => {
        const w = wallOf(base, zone, env);
        if (by.k === "int") return w + sign * Number(by.text) * DAY;
        const i = intervalOf(by);
        return moveLocal(w, i, sign);
      };
      if (b.k === "int" || isIntervalCast(b)) return step(a, b);
      return step(b, a);
    }
    default:
      throw new Error("not a value to work out");
  }
}

const isIntervalCast = (e: Expr) => e.k === "cast" && e.to.t === "interval";

function intervalOf(e: Expr): Interval {
  const i = e.k === "cast" && e.arg.k === "str" ? parseInterval(e.arg.value) : undefined;
  if (i === undefined) throw new Error("not an interval to work out");
  return i;
}

/**
 * An instant of the call: `saveslot_now()` moved by intervals (A5). Moved twice, the inner move is
 * already a `saveslot_value(…)` call in the bound statement: worked out from what it stands for.
 */
function instantOf(e: Expr, zone: string, env: ValueEnv): number {
  if (e.k === "func" && e.args.length === 0) return Date.parse(env.now);
  if (e.k === "func" && e.name === VALUE_FN) {
    const inner = valueParts(e);
    if (inner?.kind !== "instant") throw new Error("not an instant to work out");
    return instantOf(inner.x, zone, env);
  }
  if (e.k === "op") {
    const [a, b] = e.args as [Expr, Expr];
    const sign: 1 | -1 = e.op === "-" ? -1 : 1;
    const [base, by] = isIntervalCast(b) ? [a, b] : [b, a];
    const t = instantOf(base, zone, env);
    const i = intervalOf(by);
    if (!CALENDAR.has(i.unit)) return moveLocal(t, i, sign);
    const local = t + offsetAt(t, zone);
    return instantOfLocal(moveLocal(local, i, sign), zone);
  }
  throw new Error("not an instant to work out");
}

/** The value of a `saveslot_value(…)` call: a date, or an instant in RFC 3339 with the zone's offset. */
export function workOut(
  parts: { readonly x: Expr; readonly kind: ValueKind },
  zone: string,
  env: ValueEnv,
): string {
  switch (parts.kind) {
    case "start":
    case "next": {
      const day = dayText(wallOf(parts.x, zone, env));
      const local = dayMs(day) + (parts.kind === "next" ? DAY : 0);
      return offsetText(instantOfLocal(local, zone), zone);
    }
    case "local": {
      const x = parts.x;
      const local = x.k === "str" ? localOf(x.value) : undefined;
      if (local === undefined) throw new Error("not a wall-clock time to work out");
      return offsetText(instantOfLocal(local, zone), zone);
    }
    case "instant":
      return offsetText(instantOf(parts.x, zone, env), zone);
  }
}

// --- showing an expression to the caller ----------------------------------------------------------

const PLAIN = /^[a-z_][a-z0-9_]*$/;

/**
 * An expression as a caller would write it, for messages and for what a rewrite was read as: names
 * without quotes where they need none, CURRENT_DATE as written, intervals as `INTERVAL '…'`.
 */
export function shown(e: Expr, hooks: PrintHooks = {}): string {
  const inner: PrintHooks = {
    ...hooks,
    col: (c) => c.parts.map((p) => (PLAIN.test(p) ? p : `"${p.replaceAll('"', '""')}"`)).join("."),
    func: (f) => {
      const own = hooks.func?.(f);
      if (own !== undefined) return own;
      if (f.name === "current_date") return "CURRENT_DATE";
      if (f.name === "current_timestamp") return "CURRENT_TIMESTAMP";
      return undefined;
    },
  };
  // INTERVAL '…' prints as a cast; the caller wrote it as a typed literal.
  const text = printExpr(e, inner).replace(/CAST\(('(?:[^']|'')*') AS interval\)/g, "INTERVAL $1");
  // The printer parenthesizes every compound expression; the outermost pair says nothing.
  return text.startsWith("(") && text.endsWith(")") && balanced(text.slice(1, -1))
    ? text.slice(1, -1)
    : text;
}

function balanced(s: string): boolean {
  let depth = 0;
  for (const c of s) {
    if (c === "(") depth++;
    if (c === ")" && --depth < 0) return false;
  }
  return depth === 0;
}

/** The unit of date_trunc a to_char pattern stands for (`'YYYY-MM'` → month). */
export function truncUnitOf(pattern: Expr | undefined): string {
  const p = pattern?.k === "str" ? pattern.value.toUpperCase() : "";
  if (/D/.test(p)) return "day";
  if (/IW|WW/.test(p)) return "week";
  if (/MM|MON/.test(p)) return "month";
  if (/Q/.test(p)) return "quarter";
  if (/Y/.test(p)) return "year";
  return "month";
}
