// How wide the columns of a table are in a narrow block, as on a phone (12-artifacts/02-blocks «Layout»):
// the first three stay in sight, long text gives way first, and what does not fit after that is scrolled
// to, with a part of the next column in sight.

/** A block no wider than this is narrow: on a phone, or beside another one in a wider window. */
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
  /** With its padding: what it holds on one line, its label on two. */
  readonly width: number;
  /** The same with its label on one line too. */
  readonly whole: number;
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

/**
 * The same once it is laid out in that room: `lines` are the widths of its lines there. On two lines it
 * needs no more than the wider one.
 */
export function brokenLabelWidth(width: number, lines: readonly number[]): number {
  const asked = labelWidth(width);
  return lines.length > 2 ? asked : Math.min(asked, Math.max(LEAST - 20, ...lines));
}

/** `columns` in `room`: the room that is left over the least goes to the text that wants it. */
function fit(columns: readonly ColumnSize[], room: number): number[] {
  const wanted = sum(columns.map((c) => c.width - least(c)));
  const spare = Math.max(0, room - sum(columns.map(least)));
  const part = wanted > 0 ? Math.min(1, spare / wanted) : 0;
  return columns.map((c) => least(c) + (c.width - least(c)) * part);
}

/** The width of each column in `room`; undefined where every one fits on one line, its label too. */
export function phoneWidths(columns: readonly ColumnSize[], room: number): number[] | undefined {
  const whole = sum(columns.map((c) => c.whole));
  if (whole <= room) return undefined;
  const width = sum(columns.map((c) => c.width));
  // Only labels take two lines: what is left over goes to those that want it.
  if (width <= room)
    return columns.map((c) => c.width + ((c.whole - c.width) * (room - width)) / (whole - width));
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
