// What a picture of an Artifact can show, from its blocks and their results: the numbers and charts the page
// has, as it has them. Nothing is added up here but in "against last year", which says so on the picture.

import {
  type ChartBlockType,
  isDateless,
  normalizeYSpec,
  plotted,
  textWidth,
  tooFewPoints,
} from "../blocks/cartesian-option.ts";
import { toFiniteNumber } from "../blocks/chart-theme.ts";
import { outcomeToObjects, type QueryRow, type ShownEvaluation } from "../blocks/outcome.ts";
import { isKnownBlock, unknownDrawing } from "../blocks/spec-guards.ts";
import {
  formatValueParts,
  getStrings,
  instantDate,
  knownTimeZone,
  type ShownColumn,
  type ViewerLocale,
} from "../i18n.ts";

export interface PictureNumber {
  readonly id: string;
  readonly name: string;
  /** The text the page shows, and its unit where that is beside it. */
  readonly value: string;
  readonly unit: string;
}

export interface PictureChart {
  readonly id: string;
  readonly name: string;
  readonly block: ChartBlockType;
  readonly rows: readonly QueryRow[];
  readonly colMap: ReadonlyMap<string, ShownColumn>;
  readonly lastYear?: AgainstLastYear;
}

/** One series of bars, added up day by day in this year and in the one before, up to the same day. */
export interface AgainstLastYear {
  readonly year: number;
  /** The first and the last day added up in this year, as `MM-DD`; of whole months, the first of each. */
  readonly from: string;
  readonly to: string;
  /** Each bar is a month. */
  readonly monthly: boolean;
  /** The place in the year (days from its first) and the sum up to it. */
  readonly now: readonly (readonly [number, number])[];
  readonly before: readonly (readonly [number, number])[];
  /** By how much more this year is, in percent. Absent where that says nothing: a value below zero, or no sum. */
  readonly percent?: number;
}

export type Layout = "number" | "compare" | "overview";

/** More series than this are too many for the smaller charts of the overview, unless chosen. */
const MANY_SERIES = 4;
const MONTH_DAY = /^(\d{4})-(\d{2}-\d{2})/;

/** The kinds a picture has. */
const KINDS: readonly string[] = [
  "line",
  "area",
  "bar",
  "stacked_bar",
  "scatter",
  "hbar",
  "donut",
] satisfies ChartBlockType["kind"][];
/** How wide the narrowest picture is, in pixels of the page. */
const NARROWEST = 400;

/** How many lines the names of the series take; none where there is one series. */
export function legendLines(block: ChartBlockType, width: number): number {
  if (block.y.length < 2) return 0;
  let [lines, at] = [1, 0];
  for (const y of block.y) {
    const w = 25 + textWidth(normalizeYSpec(y).label);
    if (at > 0 && at + w > width) [lines, at] = [lines + 1, 0];
    at += w + 10;
  }
  return lines;
}

/** A day by its place in a year. 29 February has its own, so that the same day has the same one every year. */
const placeInYear = (monthDay: string) =>
  (Date.parse(`2024-${monthDay}T00:00:00Z`) - Date.UTC(2024, 0, 1)) / 86_400_000;

/**
 * Whether each bar is a day or a calendar month, as far as the dates tell. `undefined` for any other length:
 * weeks begin on other days each year, and a quarter that is not over would be put beside a whole one.
 */
function barLength(
  days: readonly { readonly year: number; readonly at: number; readonly day: string }[],
): "day" | "month" | undefined {
  let [least, common] = [Number.POSITIVE_INFINITY, 0];
  for (const [i, d] of days.entries()) {
    const was = days[i - 1];
    // Within a year: what is counted from its first day on begins anew with it.
    if (was === undefined || was.year !== d.year || was.at === d.at) continue;
    const apart =
      (Date.parse(`${d.year}-${d.day}`) - Date.parse(`${d.year}-${was.day}`)) / 86_400_000;
    least = Math.min(least, apart);
    let rest = apart;
    while (rest > 0) [common, rest] = [rest, common % rest];
  }
  if (days.every((d) => d.day.endsWith("-01"))) return least <= 31 ? "month" : undefined;
  return common === 1 && least < 7 ? "day" : undefined;
}

/** `undefined` where bars do not say how much there was in each day or month of two years. */
export function againstLastYear(
  block: ChartBlockType,
  rows: readonly QueryRow[],
  colMap: ReadonlyMap<string, ShownColumn>,
  /** The day the data is of, as `YYYY-MM-DD`. */
  today: string,
): AgainstLastYear | undefined {
  // Bars say how much there was in a time and can be added up. A line can be a weight or a balance.
  if (block.kind !== "bar" || block.y.length !== 1 || colMap.get(block.x)?.type !== "date") return;
  const column = normalizeYSpec(block.y[0] as ChartBlockType["y"][number]).column;
  const days: { year: number; at: number; day: string; value: number }[] = [];
  for (const r of rows) {
    const m = MONTH_DAY.exec(String(r[block.x] ?? ""));
    const value = toFiniteNumber(r[column]);
    if (m === null || value === null) continue;
    days.push({ year: Number(m[1]), at: placeInYear(m[2] ?? ""), day: m[2] ?? "", value });
  }
  days.sort((a, b) => a.year - b.year || a.at - b.at);
  const length = barLength(days);
  if (length === undefined) return;
  const monthly = length === "month";
  // A day or a month that is not over is less than the whole one of the year before.
  const end = days.at(-1);
  if (end !== undefined && `${end.year}-${end.day}`.startsWith(monthly ? today.slice(0, 7) : today))
    days.pop();
  const last = days.at(-1);
  if (last === undefined) return;
  const now = days.filter((d) => d.year === last.year);
  const before = days.filter((d) => d.year === last.year - 1 && d.at <= last.at);
  const [first, then] = [now[0], before[0]];
  // The year before has to have what this one is compared with, from its beginning on.
  if (first === undefined || then === undefined || now.length < 2 || then.at > first.at) return;
  const same = before.filter((d) => d.at >= first.at);
  if (same.length < 2) return;
  const run = (list: typeof days) => {
    let sum = 0;
    return list.map((d) => {
      sum += d.value;
      return [d.at, sum] as const;
    });
  };
  const [a, b] = [run(now), run(same)];
  const [is, was] = [a.at(-1)?.[1] ?? 0, b.at(-1)?.[1] ?? 0];
  const plain = [...now, ...same].every((d) => d.value >= 0) && was > 0;
  return {
    year: last.year,
    from: first.day,
    to: last.day,
    monthly,
    now: a,
    before: b,
    ...(plain ? { percent: Math.round(((is - was) / was) * 100) } : {}),
  };
}

/** The day of an instant in the time zone of the data, as `YYYY-MM-DD`. */
function dayOf(at: string, timeZone: string | undefined): string {
  const zone = knownTimeZone(timeZone) ?? "UTC";
  return new Intl.DateTimeFormat("en-CA", { dateStyle: "short", timeZone: zone }).format(
    instantDate(at),
  );
}

/** The numbers and the charts of a page that a picture can show, in the order of the page. */
export function pictureContent(
  rawBlocks: readonly unknown[],
  evaluation: ShownEvaluation,
  locale: ViewerLocale,
): { readonly numbers: readonly PictureNumber[]; readonly charts: readonly PictureChart[] } {
  const s = getStrings(locale);
  const numbers: PictureNumber[] = [];
  const charts: PictureChart[] = [];
  const today = dayOf(evaluation.at, evaluation.timezone);
  for (const b of rawBlocks) {
    if (typeof b !== "object" || b === null || !isKnownBlock(b) || unknownDrawing(b) !== undefined)
      continue;
    if (b.hidden === true || !("query" in b) || b.query === undefined) continue;
    const res = outcomeToObjects(
      evaluation.queries[b.query],
      s.valueNeedsUpdate,
      evaluation.timezone,
    );
    // What a note on the page says of a result that is cut off would be missing on the picture.
    if (res.status !== "ok" || res.truncated) continue;
    const add = (id: string, name: string, column: string) => {
      const value = res.rows[0]?.[column];
      if (res.rows.length !== 1 || value === null || value === undefined) return;
      const parts = formatValueParts(value, res.colMap.get(column), locale);
      numbers.push({ id, name, value: parts.main, unit: parts.unit ?? "" });
    };
    if (b.type === "hero" && b.value !== undefined)
      add(b.id, b.value.label ?? b.title ?? b.value.column, b.value.column);
    else if (b.type === "stats")
      for (const [i, it] of b.items.entries())
        add(`${b.id}:${i}`, it.label ?? it.column, it.column);
    else if (b.type === "chart") {
      // One series is drawn of these two, and names of more than two lines leave a picture no room.
      const single = b.kind === "hbar" || b.kind === "donut";
      if (!KINDS.includes(b.kind) || (single ? b.y.length > 1 : legendLines(b, NARROWEST) > 2))
        continue;
      const plot = plotted(b, res.rows, res.colMap);
      if (plot.rows.length === 0 || isDateless(b, res.rows, res.colMap) || tooFewPoints(b, plot))
        continue;
      const lastYear = againstLastYear(b, res.rows, res.colMap, today);
      charts.push({
        id: b.id,
        name: b.title || b.y.map((y) => normalizeYSpec(y).label).join(" · "),
        block: b,
        rows: res.rows,
        colMap: res.colMap,
        ...(lastYear !== undefined ? { lastYear } : {}),
      });
    }
  }
  return { numbers, charts };
}

/** Which layouts there is enough for, in the order they are offered. */
export function layoutsFor(
  numbers: readonly PictureNumber[],
  charts: readonly PictureChart[],
): Layout[] {
  const out: Layout[] = [];
  if (numbers.length >= 1) out.push("number");
  if (charts.some((c) => c.lastYear !== undefined)) out.push("compare");
  if (numbers.length === 0 ? charts.length >= 1 : numbers.length >= 3 && charts.length >= 2)
    out.push("overview");
  return out;
}

/** The charts in the order in which a picture takes them: those with too many series for a small one come last. */
export const smallFirst = (charts: readonly PictureChart[]): PictureChart[] => [
  ...charts.filter((c) => c.block.y.length <= MANY_SERIES),
  ...charts.filter((c) => c.block.y.length > MANY_SERIES),
];

/** The one a picture begins with. Never "against last year": whether adding up makes sense, a person knows. */
export function firstLayout(
  numbers: readonly PictureNumber[],
  charts: readonly PictureChart[],
): Layout | undefined {
  const offered = layoutsFor(numbers, charts);
  const small = charts.filter((c) => c.block.y.length <= MANY_SERIES);
  if (offered.includes("overview") && (numbers.length === 0 || small.length >= 2))
    return "overview";
  return offered.includes("number") ? "number" : undefined;
}
