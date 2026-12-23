import type { QueryRow } from "./outcome.ts";

// Use UTC ordinals only for calendar arithmetic. No synthetic measurement is supplied.
const DAY = 86_400_000;
export function dailyRows(rows: readonly QueryRow[], x: string): readonly QueryRow[] {
  if (rows.length < 2) return rows;
  const times: number[] = [];
  for (const row of rows) {
    const date = row[x];
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return rows;
    const time = Date.parse(date);
    if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== date) return rows;
    times.push(time);
  }
  const span = (times[times.length - 1] as number) - (times[0] as number);
  // A dashboard may also plot weekly/monthly buckets or centuries of history.
  if (Math.abs(span) > 2 * 366 * DAY || span === 0) return rows;
  const step = DAY * Math.sign(span);
  const filled: QueryRow[] = [];
  let shortest = Infinity;
  let previous = times[0] as number;
  for (const [i, row] of rows.entries()) {
    const t = times[i] as number;
    if (i > 0) {
      const days = (t - previous) / step;
      if (days < 1) return rows;
      shortest = Math.min(shortest, days);
      for (let j = 1; j < days; j++)
        filled.push({ [x]: new Date(previous + j * step).toISOString().slice(0, 10) });
    }
    filled.push(row);
    previous = t;
  }
  return shortest < 7 && filled.length !== rows.length ? filled : rows;
}
