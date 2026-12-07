// A record's event time: the instant its table's time field says it happened, kept beside the
// record so its table's records can be read by a range of event time.
//
// Only an event table has one (`time: { type: "event", field }`, 04-contract-types §5.3); a record
// of another table, a record whose time field has no value, and a deleted record have none. The
// time field's value gives the instant this way:
//
// - `zoned_datetime` with an offset: that instant; a zone name after it does not change it.
// - `zoned_datetime` without an offset: its local time in the zone it names, or in the layout's
//   time zone when it names none (04-contract «值的编码»: a time without a zone is in the slot's).
// - `date`: the start of that day in the layout's time zone, as the service buckets an event by
//   the calendar day of the slot's time zone (05-time «查询»).
//
// A local time a zone skips (clocks set forward) is read with the offset before the change, so it
// lands as far after the change as it was meant after the skipped hour's start; a local time a
// zone has twice (clocks set back) is the earlier of the two. A zone the runtime does not know
// gives no event time (a layout's zone is checked when it is made, `isTimeZone`).
//
// An event time goes to the database and back as epoch milliseconds (`toTimestamp`), never as a JS
// `Date`: a driver writes a `Date` as text, in the process's local zone or with a year PostgreSQL
// does not read (year 0 or 10000 UTC, which a `zoned_datetime` of year 1 or 9999 with a large offset
// reaches), so the stored instant would depend on the host.

import { CoreError, isObject, type TableDocument } from "./model.ts";

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|z|[+-]\d{2}:\d{2})?(?:\[([^\]]+)\])?$/;
const DAY_MS = 86_400_000;

/** The record's event time, as epoch milliseconds, or null when it has none. */
export function eventTime(
  table: TableDocument,
  timezone: string,
  data: Readonly<Record<string, unknown>>,
): number | null {
  if (table.time.type !== "event" || typeof table.time.field !== "string") return null;
  const name = table.time.field;
  const field = table.fields.find((f) => f.name === name);
  const value = data[name];
  if (!field || typeof value !== "string") return null;
  const ms =
    field.type === "date"
      ? dateStart(value, timezone)
      : field.type === "zoned_datetime"
        ? zonedInstant(value, timezone)
        : undefined;
  return ms ?? null;
}

/**
 * SQL that makes a `timestamptz` of the epoch milliseconds in parameter `param` (`$n`), null for
 * null: the same instant whatever the process's or the server's zone.
 */
export function toTimestamp(param: string): string {
  return `to_timestamp(${param}::double precision / 1000)`;
}

/** SQL that gives a `timestamptz` column as epoch milliseconds, as text (null for null). */
export function epochMs(column: string): string {
  return `round(extract(epoch from ${column}) * 1000)::bigint::text`;
}

/** The earliest instant PostgreSQL keeps (4714-11-24 BC, 00:00 UTC), in epoch milliseconds. */
export const MIN_INSTANT = -210_866_803_200_000;

/** `UTC`, or an Area/Location name: offsets and short names without a `/` are not zone names. */
const TIME_ZONE_SHAPE = /^(?:UTC|[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)+)$/;

/**
 * Whether a layout's time zone is one the service takes for a slot (04-contract «schema_draft»,
 * `timezone_unknown`): `UTC` or of the IANA shape, and known to the runtime.
 */
export function isTimeZone(name: string): boolean {
  return TIME_ZONE_SHAPE.test(name) && offsetIn(name) !== undefined;
}

const INSTANT =
  /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(?:([Zz])|([+-])(\d{2}):(\d{2}))$/;

/**
 * An instant written as RFC 3339 with its offset, as epoch milliseconds; undefined when it is not
 * one: not that shape, not a date of the calendar, an hour, minute, second or offset out of range,
 * or more precise than a millisecond (digits past the third must be zeros).
 */
export function parseInstant(text: string): number | undefined {
  const m = INSTANT.exec(text);
  if (!m) return undefined;
  const [, y, mo, d, h, mi, s, frac = "", , sign, oh, om] = m;
  if (!/^0*$/.test(frac.slice(3))) return undefined;
  if (Number(h) > 23 || Number(mi) > 59 || Number(s) > 59) return undefined;
  if (oh !== undefined && (Number(oh) > 23 || Number(om) > 59)) return undefined;
  if (!calendarDate(y, mo, d)) return undefined;
  const offset =
    oh === undefined ? 0 : (sign === "-" ? -1 : 1) * (Number(oh) * 60 + Number(om)) * 60_000;
  return wall(y, mo, d, h, mi, s, frac) - offset;
}

function calendarDate(y: string | undefined, mo: string | undefined, d: string | undefined) {
  const t = new Date(0);
  t.setUTCFullYear(Number(y), Number(mo) - 1, Number(d));
  return (
    t.getUTCFullYear() === Number(y) &&
    t.getUTCMonth() === Number(mo) - 1 &&
    t.getUTCDate() === Number(d)
  );
}

/** The start of a `date` in `zone`, as epoch milliseconds. */
function dateStart(value: string, zone: string): number | undefined {
  const m = DATE.exec(value);
  if (!m) return undefined;
  return fromLocal(wall(m[1], m[2], m[3], "0", "0", "0", ""), zone);
}

/** The instant of a `zoned_datetime`, as epoch milliseconds. */
function zonedInstant(value: string, layoutZone: string): number | undefined {
  const m = DATE_TIME.exec(value);
  if (!m) return undefined;
  const [, y, mo, d, h, mi, s, frac = "", offset, zone] = m;
  const local = wall(y, mo, d, h, mi, s, frac);
  if (offset !== undefined) {
    if (offset === "Z" || offset === "z") return local;
    const sign = offset.startsWith("-") ? -1 : 1;
    return local - sign * (Number(offset.slice(1, 3)) * 60 + Number(offset.slice(4, 6))) * 60_000;
  }
  return fromLocal(local, zone ?? layoutZone);
}

/**
 * A `zoned_datetime` as the contract writes it (04-contract-types §1.3): with its offset, and the
 * zone's name in brackets when it has one. One without an offset takes it from the zone it names,
 * or from the layout's time zone, which it then names; a local time the zone skips or has twice is
 * read as `eventTime` reads it. Null when it is not one, or its zone is unknown.
 */
export function zonedWithOffset(value: string, layoutZone: string): string | null {
  const m = DATE_TIME.exec(value);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, frac, offset, zone] = m;
  const fraction = frac === undefined ? "" : `.${frac}`;
  const named = zone === undefined ? "" : `[${zone}]`;
  if (offset !== undefined) {
    const off = offset === "z" ? "Z" : offset;
    return `${y}-${mo}-${d}T${h}:${mi}:${s}${fraction}${off}${named}`;
  }
  const where = zone ?? layoutZone;
  const offsetAt = offsetIn(where);
  const at = fromLocal(wall(y, mo, d, h, mi, s, ""), where);
  if (offsetAt === undefined || at === undefined) return null;
  const minutes = Math.round(offsetAt(at) / 60_000);
  const local = new Date(at + minutes * 60_000).toISOString();
  if (!/^\d{4}-/.test(local)) return null;
  const sign = minutes < 0 ? "-" : "+";
  const abs = Math.abs(minutes);
  const off = `${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
  return `${local.slice(0, 19)}${fraction}${off}[${where}]`;
}

/** A wall-clock time as if it were UTC, in milliseconds; digits past the millisecond dropped. */
function wall(
  y: string | undefined,
  mo: string | undefined,
  d: string | undefined,
  h: string | undefined,
  mi: string | undefined,
  s: string | undefined,
  frac: string,
): number {
  const t = new Date(0);
  // Not `Date.UTC`: it reads the years 0–99 as 1900–1999.
  t.setUTCFullYear(Number(y), Number(mo) - 1, Number(d));
  t.setUTCHours(Number(h), Number(mi), Number(s), Number(frac.slice(0, 3).padEnd(3, "0")));
  return t.getTime();
}

/** The instant a wall-clock time (`wall`) has in `zone`; undefined for a zone the runtime does not know. */
export function fromLocal(local: number, zone: string): number | undefined {
  const offset = offsetIn(zone);
  if (!offset) return undefined;
  // The zone's offsets a day before and a day after: a local time is at most one change away
  // from both. Of the instants they give, those whose local time is `local` are the answers.
  const before = offset(local - DAY_MS);
  const after = offset(local + DAY_MS);
  const fits = [local - before, local - after].filter((t) => t + offset(t) === local);
  if (fits.length > 0) return Math.min(...fits);
  // Skipped: read with the offset before the change.
  return local - before;
}

const offsets = new Map<string, ((instant: number) => number) | undefined>();

/** The offset of `zone` at an instant, in milliseconds; undefined for a zone the runtime does not know. */
function offsetIn(zone: string): ((instant: number) => number) | undefined {
  if (offsets.has(zone)) return offsets.get(zone);
  let format: Intl.DateTimeFormat | undefined;
  try {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      era: "short",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
  } catch {
    format = undefined;
  }
  const f = format;
  const offset = f
    ? (instant: number) => {
        const whole = Math.floor(instant / 1000) * 1000;
        const parts: Record<string, string> = {};
        for (const p of f.formatToParts(new Date(whole))) parts[p.type] = p.value;
        const year = parts["era"] === "BC" ? 1 - Number(parts["year"]) : Number(parts["year"]);
        const t = new Date(0);
        t.setUTCFullYear(year, Number(parts["month"]) - 1, Number(parts["day"]));
        t.setUTCHours(Number(parts["hour"]), Number(parts["minute"]), Number(parts["second"]), 0);
        return t.getTime() - whole;
      }
    : undefined;
  offsets.set(zone, offset);
  return offset;
}

/** Epoch milliseconds of an instant PostgreSQL keeps (a `Date` cannot go past its latest). */
function instantMs(v: unknown): v is number {
  return Number.isSafeInteger(v) && (v as number) >= MIN_INSTANT && (v as number) <= 8.64e15;
}

/** The range of event time `records` is given, checked: its ends in epoch milliseconds. */
export function timeRange(
  time: unknown,
  table: TableDocument,
): { from: number | undefined; to: number | undefined } {
  const refuse = (message: string): never => {
    throw new CoreError(400, "invalid_argument", message, { reason: "time" });
  };
  if (!isObject(time) || time instanceof Date) {
    return refuse("time must be a range: { from?, to? }");
  }
  // A misspelled end would otherwise read as an open one, and give more than was asked for.
  const unknown = Object.keys(time).filter((k) => k !== "from" && k !== "to");
  if (unknown.length > 0) {
    return refuse(`time takes from and to only, not ${unknown.join(", ")}`);
  }
  if (table.time.type !== "event") {
    return refuse(`the table ${table.name} is not an event table: its records have no event time`);
  }
  const end = (name: "from" | "to"): number | undefined => {
    const v = time[name];
    if (v === undefined) return undefined;
    const at =
      v instanceof Date ? v.getTime() : typeof v === "string" ? parseInstant(v) : undefined;
    if (at === undefined || !instantMs(at)) {
      return refuse(
        `time.${name} must be an instant: a Date, or RFC 3339 text with its offset, to the millisecond`,
      );
    }
    return at;
  };
  const from = end("from");
  const to = end("to");
  if (from !== undefined && to !== undefined && from > to) {
    return refuse("time.from is after time.to");
  }
  return { from, to };
}
