// The service log's event lines (docs/zh-CN/spec/02-architecture.md §9 «The service log»): one JSON object
// a line on standard error, its `event`, `v` and `at` first. The fields are names, codes, counts
// and durations only, as each event's caller gives them.

/** The event lines' format version. */
export const EVENT_LINE_VERSION = 1;

const RESERVED = new Set(["event", "v", "at"]);

/** An event's line: `event`, `v` and `at`, then its fields, none of which takes those three over. */
export function eventLine(
  event: string,
  fields: Readonly<Record<string, string>>,
  at: string,
): string {
  const rest = Object.fromEntries(Object.entries(fields).filter(([k]) => !RESERVED.has(k)));
  return JSON.stringify({ event, v: EVENT_LINE_VERSION, at, ...rest });
}
