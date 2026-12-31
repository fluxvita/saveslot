// The horizontal axis of bars that stand for names (people, categories): every bar drawn has its name
// (12-artifacts/02-blocks «Every bar of a name has it»). A date left out can be told from those beside it,
// a name cannot.

import type { ArtifactColumn } from "@fluxvita/saveslot-contract";

const NOT_NAMES = new Set(["integer", "decimal", "quantity", "date", "datetime", "zoned_datetime"]);
const MONTH =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
/** A month, a week, a quarter or an hour written as text: `2026-12`, `W14`, `2026 Q1`, `12月`, `Dec 2026`. */
const PERIOD = new RegExp(
  `^(?:第?\\d[\\d\\s./:~–年月日周季度时点-]*(?:[QWT]\\d[\\d:.]*Z?)?|[QW]\\d+(?:[\\s/-]\\d+)?|${MONTH}\\.?(?:[\\s-]\\d+)?)$`,
  "i",
);

/** Whether an axis is of names: not of numbers or times, nor of periods written as text. */
export function isOfNames(column: ArtifactColumn | undefined, labels: readonly string[]): boolean {
  if (column !== undefined && NOT_NAMES.has(column.type)) return false;
  return labels.length > 0 && !labels.every((x) => PERIOD.test(x.trim()));
}

/** Of a name on the axis, in pixels: narrower than this it is not shortened, fewer bars are drawn. */
const NARROWEST_NAME = 40;
/** Between two names. */
const GAP = 6;

type Measure = (text: string) => number;

/** `text`, shortened with an ellipsis where it is wider than `room`. */
function shortened(text: string, room: number, measure: Measure): string {
  if (measure(text) <= room) return text;
  const chars = [...text];
  while (chars.length > 1 && measure(`${chars.join("")}…`) > room) chars.pop();
  return `${chars.join("").trimEnd()}…`;
}

const WIDE = /[\u2e80-\uffef]/;

/** On one line, else on two, the second shortened. */
function onTwoLines(text: string, room: number, measure: Measure): string {
  if (measure(text) <= room) return text;
  const chars = [...text];
  let fits = 0;
  while (fits < chars.length && measure(chars.slice(0, fits + 1).join("")) <= room) fits++;
  // Between two words, or next to a character that is one by itself.
  let at = 0;
  for (let i = Math.max(1, fits); i > 0; i--) {
    const before = chars[i - 1] ?? "";
    const after = chars[i] ?? "";
    if (/[\s\-/]/.test(before) || /\s/.test(after) || WIDE.test(before) || WIDE.test(after)) {
      at = i;
      break;
    }
  }
  if (at === 0) {
    // Inside a word: with a hyphen, and not for a letter or two of it.
    const end = chars.findIndex((c) => /\s/.test(c));
    at = Math.min(Math.max(1, fits), Math.max(1, (end < 0 ? chars.length : end) - 3));
    while (at > 1 && measure(`${chars.slice(0, at).join("")}-`) > room) at--;
    const rest = shortened(chars.slice(at).join(""), room, measure);
    return `${chars.slice(0, at).join("")}-\n${rest}`;
  }
  const first = chars.slice(0, at).join("").trimEnd();
  return `${first}\n${shortened(chars.slice(at).join("").trimStart(), room, measure)}`;
}

export interface NamesShown {
  /** The rows whose bars are drawn, in the order given. */
  readonly rows: readonly number[];
  /** What is written under each of them. */
  readonly labels: readonly string[];
}

/**
 * The bars that have room for their names in `width` pixels: all of them, or the largest by `sizes`
 * (a row without a size is the smallest), in the order of the rows.
 */
export function namesWithRoom(
  names: readonly string[],
  sizes: readonly (number | null)[],
  width: number,
  measure: Measure,
): NamesShown {
  const size = (i: number) => sizes[i] ?? Number.NEGATIVE_INFINITY;
  const largest = names
    .map((_, i) => i)
    .sort((a, b) => (size(a) === size(b) ? a - b : size(b) - size(a)));
  for (let n = names.length; ; n--) {
    const rows = largest.slice(0, n).sort((a, b) => a - b);
    const room = width / n - GAP;
    const labels = rows.map((i) => onTwoLines(names[i] ?? "", room, measure));
    if (n <= 1 || room + GAP >= NARROWEST_NAME || !labels.some((x) => x.endsWith("…")))
      return { rows, labels };
  }
}
