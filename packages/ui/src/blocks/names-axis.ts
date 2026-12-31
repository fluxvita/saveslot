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

/** The size of the names, in pixels, and the one tried where they do not fit in that. */
export const NAME_SIZE = 11.5;
const SMALLER = 10.5;
/** What a bar has for its name, in pixels: with less it is not shortened, fewer bars are drawn. */
const NARROWEST_NAME = 40;
/** Between two names. */
const GAP = 3;

/** How wide a text is in `NAME_SIZE`. */
type Measure = (text: string) => number;

interface Written {
  readonly text: string;
  /** Not shortened. */
  readonly whole: boolean;
}

/** `text`, shortened with an ellipsis where it is wider than `room`. */
function shortened(text: string, room: number, measure: Measure): string {
  if (measure(text) <= room) return text;
  const chars = [...text];
  while (chars.length > 1 && measure(`${chars.join("").trimEnd()}…`) > room) chars.pop();
  return `${chars.join("").trimEnd()}…`;
}

const WIDE = /[\u2e80-\uffef]/;
/** What does not begin a line. */
const CLOSES = /[，。、：；！？）」』】》％]/;

/**
 * On one line, else on two that are as even as can be: broken at a space, or next to a character that is
 * a word by itself, never inside a word. Where two are not enough either, the end is left out.
 */
function written(name: string, room: number, measure: Measure): Written {
  const text = name.trim();
  if (measure(text) <= room) return { text, whole: true };
  const chars = [...text];
  let even: { readonly text: string; readonly width: number } | undefined;
  let first: string | undefined;
  for (let i = 1; i < chars.length; i++) {
    const [before, after] = [chars[i - 1] ?? "", chars[i] ?? ""];
    if (/\s/.test(after) || CLOSES.test(after)) continue;
    if (!/\s/.test(before) && !WIDE.test(before) && !WIDE.test(after)) continue;
    const [a, b] = [chars.slice(0, i).join("").trimEnd(), chars.slice(i).join("")];
    if (measure(a) > room) break;
    first = `${a}\n${shortened(b, room, measure)}`;
    const width = Math.max(measure(a), measure(b));
    if (width <= room && (even === undefined || width <= even.width))
      even = { text: `${a}\n${b}`, width };
  }
  if (even !== undefined) return { text: even.text, whole: true };
  return { text: first ?? shortened(text, room, measure), whole: false };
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
  names: readonly string[],
  sizes: readonly (number | null)[],
  width: number,
  measure: Measure,
): NamesShown {
  const of = (i: number) => sizes[i] ?? Number.NEGATIVE_INFINITY;
  const largest = names.map((_, i) => i).sort((a, b) => (of(a) === of(b) ? a - b : of(b) - of(a)));
  for (let n = names.length; ; n--) {
    const rows = largest.slice(0, n).sort((a, b) => a - b);
    const each = width / n;
    const inSize = (size: number) => {
      const labels = rows.map((i) =>
        written(names[i] ?? "", each - GAP, (text) => (measure(text) * size) / NAME_SIZE),
      );
      return {
        shown: { rows, labels: labels.map((x) => x.text), size },
        whole: labels.every((x) => x.whole),
      };
    };
    const usual = inSize(NAME_SIZE);
    if (usual.whole) return usual.shown;
    const smaller = inSize(SMALLER);
    if (smaller.whole || n <= 1 || each >= NARROWEST_NAME) return smaller.shown;
  }
}
