// `lookup`'s `period` (04-contract §10 `lookup` «The forms of period»): a closed set of English forms,
// read against "today" in the time zone of the slot the table belongs to; a week starts on Monday.
// Pure: today is given.

/** The forms, as `allowed_values` lists them. */
export const PERIOD_FORMS: readonly string[] = [
  "today",
  "yesterday",
  "this week",
  "this month",
  "this year",
  "last week",
  "last month",
  "last year",
  "last N days",
  "last N weeks",
  "last N months",
  "YYYY",
  "YYYY-MM",
  "YYYY-MM-DD",
  "YYYY-MM-DD..YYYY-MM-DD",
];

/** Both ends included. */
export interface Period {
  readonly from: string;
  readonly to: string;
}

const MAX_N = 366;

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** A `YYYY-MM-DD` day as a UTC date, or undefined when it names no day. */
function dayOf(s: string): Date | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m === null) return undefined;
  const d = utc(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return text(d) === s ? d : undefined;
}

function utc(y: number, m: number, d: number): Date {
  const t = new Date(0);
  t.setUTCFullYear(y, m, d);
  return t;
}

const text = (d: Date) =>
  `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const plusDays = (d: Date, n: number) =>
  utc(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + n);
/** Moved by whole months, the day kept or the month's last day when it has none. */
function plusMonths(d: Date, n: number): Date {
  const first = utc(d.getUTCFullYear(), d.getUTCMonth() + n, 1);
  const last = utc(first.getUTCFullYear(), first.getUTCMonth() + 1, 0).getUTCDate();
  return utc(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d.getUTCDate(), last));
}
/** The Monday of the week of a day. */
const monday = (d: Date) => plusDays(d, -((d.getUTCDay() + 6) % 7));

const span = (from: Date, to: Date): Period => ({ from: text(from), to: text(to) });

/** The year span 0001–9999: a period beyond it names no days the contract has. */
const inRange = (p: Period) => p.from >= "0001-01-01" && p.to <= "9999-12-31";

/**
 * The days a `period` names, given today (`YYYY-MM-DD` in the table's slot's zone); undefined
 * when it is none of the forms.
 */
export function parsePeriod(period: string, today: string): Period | undefined {
  const p = period.trim().toLowerCase().replace(/\s+/g, " ");
  const now = dayOf(today);
  if (now === undefined) throw new Error("today is not a day");
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  let out: Period | undefined;
  switch (p) {
    case "today":
      out = span(now, now);
      break;
    case "yesterday":
      out = span(plusDays(now, -1), plusDays(now, -1));
      break;
    case "this week":
      out = span(monday(now), plusDays(monday(now), 6));
      break;
    case "this month":
      out = span(utc(y, m, 1), utc(y, m + 1, 0));
      break;
    case "this year":
      out = span(utc(y, 0, 1), utc(y, 11, 31));
      break;
    case "last week":
      out = span(plusDays(monday(now), -7), plusDays(monday(now), -1));
      break;
    case "last month":
      out = span(utc(y, m - 1, 1), utc(y, m, 0));
      break;
    case "last year":
      out = span(utc(y - 1, 0, 1), utc(y - 1, 11, 31));
      break;
    default:
      out = lastN(p, now) ?? dates(p);
  }
  return out !== undefined && inRange(out) ? out : undefined;
}

/** `last N days`, `last N weeks`, `last N months`: ending today, today included. */
function lastN(p: string, now: Date): Period | undefined {
  const m = /^last (\d{1,3}) (day|week|month)s?$/.exec(p);
  if (m === null) return undefined;
  const n = Number(m[1]);
  if (n < 1 || n > MAX_N) return undefined;
  switch (m[2]) {
    case "day":
      return span(plusDays(now, -(n - 1)), now);
    case "week":
      return span(plusDays(now, -(7 * n - 1)), now);
    default:
      return span(plusDays(plusMonths(now, -n), 1), now);
  }
}

/** `YYYY`, `YYYY-MM`, `YYYY-MM-DD`, `YYYY-MM-DD..YYYY-MM-DD`. */
function dates(p: string): Period | undefined {
  if (/^\d{4}$/.test(p)) {
    const y = Number(p);
    return y < 1 ? undefined : span(utc(y, 0, 1), utc(y, 11, 31));
  }
  const ym = /^(\d{4})-(\d{2})$/.exec(p);
  if (ym !== null) {
    const [y, m] = [Number(ym[1]), Number(ym[2])];
    if (y < 1 || m < 1 || m > 12) return undefined;
    return span(utc(y, m - 1, 1), utc(y, m, 0));
  }
  const one = dayOf(p);
  if (one !== undefined) return span(one, one);
  const range = /^(\S+)\s*\.\.\s*(\S+)$/.exec(p);
  if (range === null) return undefined;
  const a = dayOf(range[1] as string);
  const b = dayOf(range[2] as string);
  if (a === undefined || b === undefined || a > b) return undefined;
  return span(a, b);
}
