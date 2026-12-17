// The one-line refusals that name the form restricted SQL does take, with the caller's own column
// (11-restricted-sql.md «What is reported on rejection»): a model that reads the refusal can write the accepted form
// next. Where `sql` (S) reads a form in place of refusing it and a derived rule (D) does not, the
// form named differs by place.

import type { Place } from "./errors.ts";
import type { Expr } from "./ir.ts";

/** A sample date in the forms named. */
const DAY = "'2026-12-01'";

/** The column an expression is, as written, or undefined when it is not a bare column. */
export function columnName(e: Expr | undefined): string | undefined {
  return e?.k === "col" ? e.parts.join(".") : undefined;
}

/** The accepted spelling of a date's month, week…: S reads date_trunc on a date as it is. */
export const truncForm = (unit: string, col: string, place: Place): string =>
  place === "S"
    ? `date_trunc('${unit}', ${col})`
    : `date_trunc('${unit}', ${col}::timestamp)::date`;

/** The day of a zoned date-time: no accepted form in this version. */
export function zonedDay(
  col: string | undefined,
  place: Place,
): { message: string; form?: string } {
  const c = col ?? "<field>";
  const subject = col !== undefined ? `"${col}"` : "a zoned date-time";
  if (place === "S") {
    return {
      message: `${subject} is a zoned date-time: its day is not available in this version; filter it by a date (${c} >= ${DAY}), and for totals by day use a date field`,
      form: `${c} >= ${DAY}`,
    };
  }
  return {
    message: `${subject} is a zoned date-time: its day is not available in this version; for totals by day use a date field`,
  };
}

/** The unit a to_char format asks for, for the date_trunc that gives it. */
function unitOfFormat(format: string | undefined): string {
  const f = format ?? "";
  if (/DD|J/.test(f)) return "day";
  if (/IW|WW/.test(f)) return "week";
  if (/Q/.test(f)) return "quarter";
  if (/MM|MON/i.test(f)) return "month";
  if (/Y/.test(f)) return "year";
  return "month";
}

/**
 * `to_char(d, …)`: its output follows session settings; a date's bucket is date_trunc. Refused
 * before types are known, so it names both kinds of column.
 */
export function toChar(arg: Expr | undefined, format: Expr | undefined, place: Place): string {
  const col = columnName(arg);
  if (col === undefined) return "to_char is not available (its output follows session settings)";
  const unit = unitOfFormat(format?.k === "str" ? format.value : undefined);
  return `to_char is not available: for a date field write ${truncForm(unit, col, place)}; the day of a zoned date-time is not available in this version`;
}

/** A cast to text: its output follows session settings. Refused before types are known. */
export function textCast(col: string | undefined, place: Place): string {
  if (col === undefined)
    return "a cast to text is not available (its format follows session settings)";
  return `a cast to text is not available: compare a date field with a date (${col} >= ${DAY}) or group by ${truncForm("month", col, place)}`;
}

/** A cast to timestamptz: it would follow the session time zone. Refused before types are known. */
export function toInstant(col: string | undefined, place: Place): string {
  const what = col !== undefined ? `"${col}"` : "a value";
  return place === "S"
    ? `a cast of ${what} to timestamptz is not available: compare a zoned date-time column with a date directly (started >= ${DAY})`
    : `a cast of ${what} to timestamptz is not available in this version`;
}

/** A date compared with an instant literal that has an offset. */
export const dateWithInstant = (col: string | undefined): string =>
  col !== undefined
    ? `"${col}" is a date: compare it with a date, as ${col} >= ${DAY}`
    : `a date is compared with a date (YYYY-MM-DD), as <field> >= ${DAY}`;

/** A zoned date-time compared with a date that is not a constant of the call. */
export function zonedWithDate(
  zoned: string | undefined,
  date: string | undefined,
  place: Place,
  slotless: boolean,
): string {
  const z = zoned !== undefined ? `"${zoned}"` : "a zoned date-time";
  if (slotless) {
    return `${z} is a zoned date-time with no slot time zone here (a subquery's, a CTE's or a USING column): compare the table's own zoned_datetime column with the date (started >= ${DAY})`;
  }
  const d = date !== undefined ? ` and "${date}" a date` : " and the other side a date";
  return place === "S"
    ? `${z} is a zoned date-time${d}: compare ${zoned ?? "it"} with a date constant (${zoned ?? "<field>"} >= ${DAY}); a date field is not compared with it in this version`
    : `${z} is a zoned date-time${d}: they are not compared in this version`;
}

/** A date or a local time compared with an instant that is no table's own zoned column. */
export const instantExpected = (place: Place): string =>
  place === "S"
    ? "a date or a time without an offset is read only beside a table's own zoned_datetime column (in its slot time zone): here write an instant with an offset ('2026-12-01T00:00:00Z')"
    : "an instant with an offset is expected ('2026-12-01T00:00:00Z')";

export const INTERVAL_ALONE =
  "an interval is accepted only added to or taken from a date or saveslot_now(): write <date> + INTERVAL '1 day' or saveslot_now() - INTERVAL '2 hours'";

export const INTERVAL_NOT_CONSTANT =
  "an interval must be a constant of whole hours, days, weeks, months or years: write INTERVAL '7 days'";

export const intervalUnits = (written: string): string =>
  `INTERVAL '${written}': an interval is one whole number of hours, days, weeks, months or years: write INTERVAL '2 weeks'`;

export const hoursOnDate = (col: string | undefined): string =>
  `${col !== undefined ? `"${col}"` : "a date"} is a date: add days, weeks, months or years (${col ?? "<date>"} + INTERVAL '1 day'); hours go with saveslot_now()`;

export const NOW_BY_MONTHS =
  "saveslot_now() moves by hours, days or weeks (saveslot_now() - INTERVAL '7 days'); for months move a date: saveslot_today() - INTERVAL '1 month'";
