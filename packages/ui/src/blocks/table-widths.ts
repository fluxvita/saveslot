// How wide the columns of a table are on a phone (12-artifacts/02-blocks «Layout»): the first three stay
// on the screen, long text gives way first, and what does not fit after that is scrolled to, with a
// part of the next column in sight.

/** A table no wider than this is laid out as on a phone. */
export const PHONE = 768;
/** The columns that stay on the screen. */
const FIRST = 3;
/** What long text is not made narrower than. */
export const LEAST = 80;
/** How wide long text is where the table scrolls anyway. */
const SCROLLED = 160;
/** How much of the next column shows, at most. */
const PEEK = 48;

export interface ColumnSize {
  /** On one line, with its padding. */
  readonly width: number;
  /** Text, which may take two lines. A number or a date may not. */
  readonly wraps: boolean;
}

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
const least = (c: ColumnSize) => (c.wraps ? Math.min(c.width, LEAST) : c.width);

/**
 * What a label `width` wide on one line asks for: room for two lines, broken between words, up to where
 * a long one would push the columns after it off the screen.
 */
export function labelWidth(width: number): number {
  return Math.min(width, Math.max(LEAST - 20, Math.min(width * 0.65, 100)));
}

/** `columns` in `room`: the room that is left over the least goes to the text that wants it. */
function fit(columns: readonly ColumnSize[], room: number): number[] {
  const wanted = sum(columns.map((c) => c.width - least(c)));
  const spare = Math.max(0, room - sum(columns.map(least)));
  const part = wanted > 0 ? Math.min(1, spare / wanted) : 0;
  return columns.map((c) => least(c) + (c.width - least(c)) * part);
}

/** The width of each column in `room`; undefined where every one fits on one line. */
export function phoneWidths(columns: readonly ColumnSize[], room: number): number[] | undefined {
  if (sum(columns.map((c) => c.width)) <= room) return undefined;
  if (sum(columns.map(least)) <= room) return fit(columns, room);
  const first = columns.slice(0, FIRST);
  const rest = columns.slice(FIRST).map((c) => (c.wraps ? Math.min(c.width, SCROLLED) : c.width));
  if (rest.length === 0) return fit(first, room);
  const peek = Math.min(PEEK, (rest[0] as number) / 2);
  const all = [...fit(first, sum(first.map(least)) <= room - peek ? room - peek : room), ...rest];
  // A column that ends right at the edge would hide that there are more: it is made to go past it.
  let end = 0;
  for (const [i, w] of all.entries()) {
    end += w;
    if (i >= FIRST && i < all.length - 1 && end > room - PEEK / 2 && end <= room)
      all[i] = w + PEEK / 2 + (room - end);
  }
  return all;
}
