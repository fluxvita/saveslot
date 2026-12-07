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
// gives no event time.

import type { TableDocument } from "./model.ts";

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|z|[+-]\d{2}:\d{2})?(?:\[([^\]]+)\])?$/;
const DAY_MS = 86_400_000;

/** The record's event time, or null when it has none. */
export function eventTime(
  table: TableDocument,
  timezone: string,
  data: Readonly<Record<string, unknown>>,
): Date | null {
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
  return ms === undefined ? null : new Date(ms);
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
