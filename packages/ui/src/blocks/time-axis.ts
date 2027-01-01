// Where a chart puts dates and instants (12-artifacts/02-blocks «Dates are placed by their real
// distance»): the rows in the order of time, the place of each, the ticks, and when bars are evenly
// spaced instead. No ECharts here.

import { instantDate, type ShownColumn } from "../i18n.ts";
import type { CellValue, QueryRow } from "./outcome.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export type TimeKind = "date" | "instant";

/** What the horizontal axis holds; `undefined`: not time. A result without its columns' types is judged by its values. */
export function timeKind(
  column: ShownColumn | undefined,
  values: readonly (CellValue | undefined)[],
): TimeKind | undefined {
  if (column !== undefined)
    return column.type === "date"
      ? "date"
      : column.type === "zoned_datetime"
        ? "instant"
        : undefined;
  const given = values.filter((v) => v !== null && v !== undefined);
  if (given.length === 0) return undefined;
  if (given.every((v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v)))) return "date";
  return given.every((v) => /^\d{4}-\d{2}-\d{2}/.test(String(v))) ? "instant" : undefined;
}

/** The place on the axis: an instant's milliseconds; of a date those of its midnight in UTC, so that every day is as wide as another. */
export function timePlace(value: CellValue | undefined, kind: TimeKind): number {
  if (typeof value !== "string" || value.trim() === "") return Number.NaN;
  return kind === "date"
    ? Date.parse(`${value.trim().slice(0, 10)}T00:00:00Z`)
    : instantDate(value).getTime();
}

export interface TimedRows {
  /** Those with a date, from the earliest on; rows of one time in the order given. */
  readonly rows: readonly QueryRow[];
  /** The place of each. */
  readonly places: readonly number[];
  /** How many have none. */
  readonly undated: number;
  readonly sameTime: boolean;
  /** Between neighbours, leaving out those of the same time; 0 where there is one time only. */
  readonly smallestGap: number;
  /** Every step is as long as another: real distances and even spacing give the same picture. */
  readonly regular: boolean;
  /** Dates of which each is the first of a month, and more than one: a row stands for its month. */
  readonly monthly: boolean;
}

export function inOrderOfTime(
  rows: readonly QueryRow[],
  column: string,
  kind: TimeKind,
): TimedRows {
  const dated = rows
    .map((row) => ({ row, at: timePlace(row[column], kind) }))
    .filter(({ at }) => Number.isFinite(at))
    .sort((a, b) => a.at - b.at);
  const places = dated.map(({ at }) => at);
  const gaps = places.slice(1).map((at, i) => at - (places[i] ?? at));
  const apart = gaps.filter((g) => g > 0);
  const smallestGap = apart.reduce((a, b) => Math.min(a, b), apart[0] ?? 0);
  return {
    rows: dated.map(({ row }) => row),
    places,
    undated: rows.length - dated.length,
    sameTime: apart.length < gaps.length,
    smallestGap,
    regular: gaps.every((g) => g === smallestGap),
    monthly:
      kind === "date" && smallestGap > 0 && places.every((at) => new Date(at).getUTCDate() === 1),
  };
}

/**
 * The ends of the axis: the first and the last time, with room for what is drawn at them: half of
 * the smallest gap for bars, a little for points. A single time is in the middle.
 */
export function timeRange(timed: TimedRows, bars: boolean): { min: number; max: number } {
  const first = timed.places[0] ?? 0;
  const last = timed.places.at(-1) ?? first;
  const room = first === last ? DAY / 2 : bars ? timed.smallestGap / 2 : (last - first) * 0.02;
  return { min: first - room, max: last + room };
}

/** What a clock in the time zone shows, as the milliseconds UTC would have when showing it. */
function clockIn(timeZone: string | undefined): (at: number) => number {
  const format = new Intl.DateTimeFormat("en-US", {
    ...(timeZone !== undefined ? { timeZone } : {}),
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  });
  return (at) => {
    const part: Record<string, number> = {};
    for (const { type, value } of format.formatToParts(at)) part[type] = Number(value);
    const { year = 0, month = 1, day = 1, hour = 0, minute = 0, second = 0 } = part;
    return Date.UTC(year, month - 1, day, hour, minute, second);
  };
}

/** About how many ticks an axis of instants has at most; those without room are left out later. */
const MOST = 8;
/** Steps in hours, days and months, from the shortest. */
const STEPS: readonly (readonly ["hour" | "day" | "month", number, number])[] = [
  ["hour", 1, HOUR],
  ["hour", 3, 3 * HOUR],
  ["hour", 6, 6 * HOUR],
  ["hour", 12, 12 * HOUR],
  ["day", 1, DAY],
  ["day", 2, 2 * DAY],
  ["day", 7, 7 * DAY],
  ["month", 1, 30 * DAY],
  ["month", 3, 91 * DAY],
  ["month", 6, 182 * DAY],
];

export interface InstantTick {
  readonly at: number;
  readonly midnight: boolean;
}

/** The ticks of an axis of instants: midnights or whole hours in the time zone, or the instants themselves where the range has no whole hour. */
export function instantTicks(
  places: readonly number[],
  timeZone: string | undefined,
): readonly InstantTick[] {
  const first = places[0];
  const last = places.at(-1);
  if (first === undefined || last === undefined) return [];
  const clock = clockIn(timeZone);
  const span = last - first;
  const [unit, step] = STEPS.find(([, , length]) => span / length <= MOST) ?? [
    "month" as const,
    12 * Math.max(1, Math.ceil(span / (365 * DAY) / MOST)),
  ];
  const start = new Date(clock(first));
  const [y, m, d] = [start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()];
  const ticks: InstantTick[] = [];
  for (let i = 0; ; i++) {
    const shown =
      unit === "hour"
        ? Date.UTC(y, m, d, i * step)
        : unit === "day"
          ? Date.UTC(y, m, d + i * step)
          : Date.UTC(y, (step >= 12 ? 0 : m - (m % step)) + i * step, 1);
    // From what the clock shows back to the instant; a time a clock change skips has none.
    const near = shown - (clock(shown) - shown);
    const at = shown - (clock(near) - near);
    if (at > last) break;
    if (at >= first && clock(at) === shown) ticks.push({ at, midnight: shown % DAY === 0 });
  }
  if (ticks.length > 0) return ticks;
  return [...new Set(places)].map((at) => ({ at, midnight: false }));
}

/** The times that have room for their label, from the first on; `room` is what one takes, in the axis's unit. */
export function withRoom(times: readonly number[], room: (at: number) => number): number[] {
  const kept: number[] = [];
  for (const at of times) {
    const before = kept.at(-1);
    if (before === undefined || (at > before && at - before >= (room(at) + room(before)) / 2))
      kept.push(at);
  }
  return kept;
}

/** The narrowest a bar is drawn, in pixels. */
export const NARROWEST_BAR = 2;

/** Whether each point of a line is one to be seen by itself: no line reaches it from either side. */
export function standsAlone(values: readonly (CellValue | undefined)[], i: number): boolean {
  const has = (v: CellValue | undefined) =>
    v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v));
  return has(values[i]) && !has(values[i - 1]) && !has(values[i + 1]);
}
