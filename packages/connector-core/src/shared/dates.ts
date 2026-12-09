// Built from shared/contract-values/dates.ts by scripts/shared-sources.ts: edit that file, not this copy.
// Instants and dates as the event format writes them (docs/zh-CN/spec/04-contract-types.md §1.2).

/** UTC instant with millisecond precision: `2026-11-10T04:41:07.123Z`. */
export type Instant = `${number}-${number}-${number}T${number}:${number}:${number}.${number}Z`;
/** Calendar date: `YYYY-MM-DD`. */
export type DateStr = `${number}-${number}-${number}`;

const INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A syntactically and calendrically valid UTC instant with millisecond precision. */
export function isInstant(s: string): boolean {
  if (!INSTANT_RE.test(s)) return false;
  const t = Date.parse(s);
  return Number.isFinite(t) && new Date(t).toISOString() === s;
}

/** A syntactically and calendrically valid `YYYY-MM-DD` date. */
export function isDate(s: string): boolean {
  return DATE_RE.test(s) && isInstant(`${s}T00:00:00.000Z`);
}
