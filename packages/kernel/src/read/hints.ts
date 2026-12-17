// The hints of a slot at `catalog`'s `list` level (docs/zh-CN/spec/04-contract.md §10 `catalog`,
// «`list` 档的提示»; 04-contract-types.md §4.2 `hints`): common values, the latest record and the
// order of magnitude of rows, worked out when read from the slot's visible base tables. Nothing is
// stored, nothing goes into an event, and they carry no row versions.
//
// The same rows and fields serve `lookup`'s matching of `text` values (04-contract §10 `lookup`):
// `countedValues` gives every distinct value of the counted fields, not only the ones shown.
//
// Which rows: each base table's latest 1,000 rows not revoked. Event tables by occurrence time
// descending, timeless tables by latest change descending (their `ver`, kept as `last_ver`), the
// same time by row ID ascending, as `query`'s default order; state tables the segments in effect
// today in the slot's zone, the first 1,000 by entity ID. Nothing is read over the whole table but
// the row count (as `profile.rows`) and the latest time (one end of the time index).

import type {
  CompiledBaseField,
  CompiledBaseTable,
  CompiledTable,
  DateStr,
  Instant,
} from "@fluxvita/saveslot-contract-core";
import { column, INSTANT_TEXT, physical } from "../store/layout.ts";
import type { ReadTx } from "../store/ports.ts";
import { mergedSegments } from "../store/segments.ts";
import { containsPoint, dateInZone, nextDay, startOfDay } from "../time/index.ts";
import { profileOf } from "./profile.ts";
import { cmpText } from "./rows.ts";
import type { VisibleSlot } from "./slots.ts";

/** The numbers of the rule (04-contract §10 `catalog` «`list` 档的提示»); fixed, not tuned. */
export const HINT_ROWS = 1_000;
export const HINT_FIELDS = 6;
export const TEXT_MIN_FILLED = 10;
export const TEXT_MAX_DISTINCT = 50;
/** A value longer than this, in code points after NFC, is not shown and not matched. */
export const VALUE_MAX = 40;
export const COMMON_MAX = 8;
/** The hints of one page at most, as the code points of each `common` value after NFC. */
export const PAGE_HINTS_MAX = 6_000;

// The eval runner's hints switch (10-evals, the row on the hints): off, no slot gets hints and
// `lookup` takes no `text` values, as before them. Not a product setting: not exported from the
// package, set only by evals/tools/unprompted.ts for one process.
let hintsOn = true;

/** For the eval runner only: turns the hints and `lookup`'s `text` values on or off. */
export function setHintsForEvals(on: boolean): void {
  hintsOn = on;
}

export type RowsAbout = "<10" | "10+" | "100+" | "1k+" | "10k+" | "100k+" | "1M+";

export interface SlotHints {
  readonly common?: readonly string[];
  readonly latest?: DateStr;
  readonly rows_about: RowsAbout;
}

/** A value of a counted field: how many of the rows hold it, and the first row (0: latest) that does. */
export interface ValueCount {
  readonly count: number;
  readonly first: number;
}

/** A counted field of a table: its ID, type, and its values (NFC, non-empty), all of them. */
export interface CountedField {
  readonly field: string;
  readonly type: "enum" | "text";
  readonly values: ReadonlyMap<string, ValueCount>;
}

const isBase = (t: CompiledTable): t is CompiledBaseTable => t.kind === "base";
const codePoints = (s: string) => [...s].length;

/** The order of magnitude of a row count. */
export function rowsAbout(n: number): RowsAbout {
  if (n < 10) return "<10";
  if (n < 100) return "10+";
  if (n < 1_000) return "100+";
  if (n < 10_000) return "1k+";
  if (n < 100_000) return "10k+";
  if (n < 1_000_000) return "100k+";
  return "1M+";
}

/** The latest rows the hints read, as SQL over the business table, selecting `cols`. */
function latestRowsSql(t: CompiledBaseTable, cols: string): { sql: string; point?: true } {
  const { business } = physical(t);
  if (t.time.type === "event") {
    const timeId = t.time.field;
    const f = t.fields.find((x) => x.id === timeId) as CompiledBaseField;
    return {
      sql: `SELECT ${cols} FROM ${business} WHERE NOT revoked ORDER BY ${column(f)} DESC NULLS LAST, row_id COLLATE "C" LIMIT ${HINT_ROWS}`,
    };
  }
  if (t.time.type === "state") {
    const cast = t.time.granularity === "date" ? "::date" : "::timestamptz";
    return {
      sql: `SELECT ${cols} FROM ${business} WHERE ${containsPoint("valid_from", "valid_to", `$1${cast}`)} ORDER BY entity_id COLLATE "C" LIMIT ${HINT_ROWS}`,
      point: true,
    };
  }
  return {
    sql: `SELECT ${cols} FROM ${business} WHERE NOT revoked ORDER BY last_ver DESC NULLS LAST, row_id COLLATE "C" LIMIT ${HINT_ROWS}`,
  };
}

/** "Now" for a state table: today's date in the slot's zone, or the instant. */
function pointOf(t: CompiledBaseTable, now: Instant, zone: string): string {
  return t.time.type === "state" && t.time.granularity === "date"
    ? dateInZone(Date.parse(now), zone)
    : now;
}

/**
 * The counted fields of a base table: of its first 6 `enum` and `text` fields in schema order,
 * every `enum` field, and a `text` field whose latest rows hold at least 10 non-empty values, at
 * most 50 distinct ones, and no more than a third as many distinct values as non-empty ones.
 */
export async function countedValues(
  tx: ReadTx,
  t: CompiledTable,
  now: Instant,
  zone: string,
): Promise<CountedField[]> {
  if (!hintsOn || !isBase(t)) return [];
  const fields = t.fields
    .filter((f) => f.type === "enum" || f.type === "text")
    .slice(0, HINT_FIELDS);
  if (fields.length === 0) return [];
  const cols = fields.map((f, i) => `${column(f)}::text AS "v${i}"`).join(", ");
  const q = latestRowsSql(t, cols);
  const rows = (
    await tx.query<Record<string, string | null>>(
      q.sql,
      q.point ? ([pointOf(t, now, zone)] as never) : undefined,
    )
  ).rows;
  const out: CountedField[] = [];
  fields.forEach((f, i) => {
    const values = new Map<string, ValueCount>();
    let filled = 0;
    rows.forEach((r, at) => {
      const raw = r[`v${i}`];
      if (raw == null) return;
      const v = raw.normalize("NFC");
      if (v.trim() === "") return;
      filled++;
      const seen = values.get(v);
      values.set(v, seen ? { count: seen.count + 1, first: seen.first } : { count: 1, first: at });
    });
    const counts =
      f.type === "enum" ||
      (filled >= TEXT_MIN_FILLED && values.size <= TEXT_MAX_DISTINCT && values.size * 3 <= filled);
    if (counts && values.size > 0)
      out.push({ field: f.id, type: f.type as "enum" | "text", values });
  });
  return out;
}

/** The latest valid time not after today of a base table, as a date in the zone; none: none. */
async function latestOf(
  tx: ReadTx,
  t: CompiledBaseTable,
  now: Instant,
  zone: string,
): Promise<string | undefined> {
  const today = dateInZone(Date.parse(now), zone);
  const { business } = physical(t);
  let r: string | null | undefined;
  if (t.time.type === "event") {
    const timeId = t.time.field;
    const f = t.fields.find((x) => x.id === timeId) as CompiledBaseField;
    const c = column(f);
    if (f.type === "date") {
      r = (
        await tx.query<{ v: string | null }>(
          `SELECT max(${c})::text AS v FROM ${business} WHERE NOT revoked AND ${c} <= $1::date`,
          [today] as never,
        )
      ).rows[0]?.v;
      return r ?? undefined;
    }
    const end = new Date(startOfDay(nextDay(today), zone)).toISOString();
    r = (
      await tx.query<{ v: string | null }>(
        `SELECT to_char(max(${c}), ${INSTANT_TEXT}) AS v FROM ${business} WHERE NOT revoked AND ${c} < $1::timestamptz`,
        [end] as never,
      )
    ).rows[0]?.v;
    return r == null ? undefined : dateInZone(Date.parse(r), zone);
  }
  if (t.time.type === "state") {
    // A segment's start after merging: a physical cut inside a run of the same values is no start.
    if (t.time.granularity === "date") {
      r = (
        await tx.query<{ v: string | null }>(
          `SELECT max(valid_from)::text AS v FROM (${mergedSegments(t, business)}) AS "m" WHERE valid_from <= $1::date`,
          [today] as never,
        )
      ).rows[0]?.v;
      return r ?? undefined;
    }
    // Not after today, as for an event table: a segment starting later today counts.
    const end = new Date(startOfDay(nextDay(today), zone)).toISOString();
    r = (
      await tx.query<{ v: string | null }>(
        `SELECT to_char(max(valid_from), ${INSTANT_TEXT}) AS v FROM (${mergedSegments(t, business)}) AS "m" WHERE valid_from < $1::timestamptz`,
        [end] as never,
      )
    ).rows[0]?.v;
    return r == null ? undefined : dateInZone(Date.parse(r), zone);
  }
  return undefined;
}

/** A slot's hints over its visible base tables; none when they have no rows. */
export async function slotHints(
  tx: ReadTx,
  slot: VisibleSlot,
  now: Instant,
): Promise<SlotHints | undefined> {
  if (!hintsOn) return undefined;
  const zone = slot.timezone;
  const bases = slot.tables.filter(isBase);
  let rows = 0;
  for (const t of bases) rows += (await profileOf(tx, t))?.rows ?? 0;
  if (rows === 0) return undefined;
  // A value in several fields or tables has its counts added; its recency is its first row.
  const merged = new Map<string, ValueCount>();
  let counted = false;
  for (const t of bases) {
    for (const f of await countedValues(tx, t, now, zone)) {
      counted = true;
      for (const [v, c] of f.values) {
        const m = merged.get(v);
        merged.set(
          v,
          m ? { count: m.count + c.count, first: Math.min(m.first, c.first) } : { ...c },
        );
      }
    }
  }
  const common = [...merged]
    .filter(([v]) => codePoints(v) <= VALUE_MAX)
    .sort(([a, x], [b, y]) => y.count - x.count || x.first - y.first || cmpText(a, b))
    .slice(0, COMMON_MAX)
    .map(([v]) => v);
  let latest: string | undefined;
  for (const t of bases) {
    const l = await latestOf(tx, t, now, zone);
    if (l !== undefined && (latest === undefined || l > latest)) latest = l;
  }
  return {
    ...(counted && common.length > 0 ? { common } : {}),
    ...(latest !== undefined ? { latest: latest as DateStr } : {}),
    rows_about: rowsAbout(rows),
  };
}

/** The length a slot's hints take of the page's limit. */
export const hintsLength = (h: SlotHints): number =>
  (h.common ?? []).reduce((n, v) => n + codePoints(v), 0);
