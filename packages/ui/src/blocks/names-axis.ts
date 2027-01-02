// The horizontal axis of bars that stand for names (people, categories): every bar drawn has its name
// (12-artifacts/02-blocks «Every bar of a name has it»). A date left out can be told from those beside it,
// a name cannot.

import type { ArtifactColumn } from "@fluxvita/saveslot-contract";

const NOT_NAMES = new Set(["integer", "decimal", "quantity", "date", "datetime", "zoned_datetime"]);
const MONTH =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
/**
 * A day, a month, a week, a quarter, a half year or an hour written as text: `2026-12`, `W14`, `Week 14`,
 * `2026 Q1`, `H1 2026`, `12月`, `12-01 周一`, `Dec 2026`, `29 Nov`, `Dec 3, 2026`, `8 AM`.
 */
const PERIODS = [
  "第?\\d[\\d\\s./:~–年月日周季度时点-]*(?:[QWHT]\\d[\\d:.]*Z?)?(?:\\s*[(（]?(?:周|星期)[一二三四五六日天][)）]?)?",
  "[QWH]\\d+(?:[\\s/-]\\d+)?",
  "week\\s?\\d+",
  "\\d{1,2}(?::\\d\\d)?\\s?[ap]\\.?m\\.?",
  "十?[一二三四五六七八九十]月",
  `${MONTH}\\.?(?:[\\s-]\\d+(?:,?\\s\\d{4})?)?`,
  `\\d{1,2}[\\s-]${MONTH}\\.?(?:,?[\\s-]\\d{4})?`,
];
const PERIOD = new RegExp(`^(?:${PERIODS.join("|")})$`, "i");

/**
 * Whether an axis is of names: not of numbers or times, nor of periods written as text. `labels` are
 * those of the rows that have a value: what stands for an empty one says nothing of the others.
 */
export function isOfNames(column: ArtifactColumn | undefined, labels: readonly string[]): boolean {
  if (column !== undefined && NOT_NAMES.has(column.type)) return false;
  return labels.length > 0 && !labels.every((x) => PERIOD.test(x.trim()));
}

/** The size of the names, in pixels, and the one tried where they do not fit in that. */
export const NAME_SIZE = 11.5;
const SMALLER = 10.5;
/** What a bar has for its name, in pixels: with less it is not shortened, fewer bars are drawn. */
const NARROWEST_NAME = 40;
/** Between two names. */
const GAP = 3;

/** How wide a text is in `NAME_SIZE`. */
type Measure = (text: string) => number;

/** `text`, shortened with an ellipsis where it is wider than `room`. */
function shortened(text: string, room: number, measure: Measure): string {
  if (measure(text) <= room) return text;
  const chars = [...text];
  const cut = (n: number) => `${chars.slice(0, n).join("").trimEnd()}…`;
  let [fits, not] = [1, chars.length];
  while (not - fits > 1) {
    const n = (fits + not) >> 1;
    if (measure(cut(n)) <= room) fits = n;
    else not = n;
  }
  return cut(fits);
}

const WIDE = /[\u2e80-\uffef]/;
/** What does not begin a line. */
const CLOSES = /[，。、：；！？）」』】》％]/;

interface Written {
  /** On one line, or on two that are as even as can be, and how wide that is. */
  readonly lines: string;
  readonly width: number;
}

/** Where `name` can be broken in two: at a space, or next to a character that is a word by itself. */
function* breaks(name: string): Generator<readonly [string, string]> {
  const chars = [...name];
  for (let i = 1; i < chars.length; i++) {
    const [before, after] = [chars[i - 1] ?? "", chars[i] ?? ""];
    if (/\s/.test(after) || CLOSES.test(after)) continue;
    if (!/\s/.test(before) && !WIDE.test(before) && !WIDE.test(after)) continue;
    yield [chars.slice(0, i).join("").trimEnd(), chars.slice(i).join("")];
  }
}

/** The narrowest `name` can be written whole; `undefined` when that is wider than `most`. */
function narrowest(name: string, most: number, measure: Measure): Written | undefined {
  const whole = measure(name);
  // Two lines are half as wide at the best: a long text is not looked at further.
  if (whole > 2 * most + measure(" ")) return undefined;
  let best: Written = { lines: name, width: whole };
  for (const [a, b] of breaks(name)) {
    const first = measure(a);
    if (first > best.width) break;
    const width = Math.max(first, measure(b));
    if (width < best.width || (width === best.width && best.lines !== name))
      best = { lines: `${a}\n${b}`, width };
  }
  return best.width > most ? undefined : best;
}

/** `name` in `room`: whole on one line or two, or with its end left out. */
function written(name: string, room: number, measure: Measure): string {
  if (measure(name) <= room) return name;
  const whole = narrowest(name, room, measure);
  if (whole !== undefined) return whole.lines;
  let last: readonly [string, string] | undefined;
  for (const at of breaks(name)) {
    if (measure(at[0]) > room) break;
    last = at;
  }
  return last === undefined
    ? shortened(name, room, measure)
    : `${last[0]}\n${shortened(last[1], room, measure)}`;
}

export interface NamesShown {
  /** The rows whose bars are drawn, in the order given. */
  readonly rows: readonly number[];
  /** What is written under each of them. */
  readonly labels: readonly string[];
  /** Of the labels, in pixels. */
  readonly size: number;
}

/**
 * The bars that have room for their names in `width` pixels: all of them, or the largest by `sizes`
 * (a row without a size is the smallest), in the order of the rows.
 */
export function namesWithRoom(
  given: readonly string[],
  sizes: readonly (number | null)[],
  width: number,
  measure: Measure,
): NamesShown {
  const names = given.map((x) => x.trim());
  const of = (i: number) => sizes[i] ?? Number.NEGATIVE_INFINITY;
  const largest = names.map((_, i) => i).sort((a, b) => (of(a) === of(b) ? a - b : of(b) - of(a)));
  const drawn = (n: number, size: number): NamesShown => {
    const rows = largest.slice(0, n).sort((a, b) => a - b);
    const room = ((width / n - GAP) * NAME_SIZE) / size;
    return { rows, labels: rows.map((i) => written(names[i] ?? "", room, measure)), size };
  };
  // Each name is measured once, and not for each number of bars: a query gives up to 500. `need[n]` is what
  // the names of the largest `n` need to be whole.
  const need = [0];
  for (const i of largest) {
    const before = need.at(-1) as number;
    // In more room than this none of them would be drawn anyway.
    const most = ((width / need.length - GAP) * NAME_SIZE) / SMALLER;
    need.push(
      before > most
        ? Number.POSITIVE_INFINITY
        : Math.max(
            before,
            narrowest(names[i] ?? "", most, measure)?.width ?? Number.POSITIVE_INFINITY,
          ),
    );
  }
  for (let n = names.length; n > 1; n--) {
    const [room, needed] = [width / n - GAP, need[n] as number];
    if (needed <= room) return drawn(n, NAME_SIZE);
    if ((needed * SMALLER) / NAME_SIZE <= room || width / n >= NARROWEST_NAME)
      return drawn(n, SMALLER);
  }
  return drawn(1, (need[1] ?? 0) <= width - GAP ? NAME_SIZE : SMALLER);
}
