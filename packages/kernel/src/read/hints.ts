// The hints of a slot at `catalog`'s `list` level (docs/zh-CN/spec/04-contract.md §10 `catalog`,
// «Hints at the list level»; 04-contract-types.md §4.2 `hints`): common values, the latest record and the
// order of magnitude of rows, worked out from the slot's visible base tables. Nothing goes into the
// store or an event, and they carry no row versions.
//
// What is worked out for a table is kept in this process until its slot is written: the key is the
// slot's latest event in the log (and the tenant's latest restore or import, and the tenant's first
// event, so two stores never share an entry), with the day in the slot's zone; a state table at
// instant granularity is worked out again, too, once a segment of it starts or ends. A call works
// out again only the tables of slots written since; the visible range is applied after, as before.
// What is kept is bounded by its estimated bytes, with a share for each tenant
// (./hints-kept.ts); a table dropped from it is worked out again at its next call.
//
// The same rows and fields serve `lookup`'s matching of `text` values (04-contract §10 `lookup`):
// `countedValues` gives every distinct value of the counted fields, not only the ones shown, but
// none over 40 code points: those are neither shown nor matched, so they are not kept.
//
// Which rows: each base table's latest 1,000 rows not revoked. Event tables by occurrence time
// descending, timeless tables by latest change descending (their `ver`, kept as `last_ver`), the
// same time by row ID ascending, as `query`'s default order; state tables the segments in effect
// today in the slot's zone, the first 1,000 by entity ID. Nothing is read over the whole table but
// the row count (as `profile.rows`, stopping one past the comfortable line) and the latest time (one
// end of the time index).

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
import { Kept, stringsBytes } from "./hints-kept.ts";
import { rowsUpTo, SCALE_BOUNDS } from "./profile.ts";
import { cmpText } from "./rows.ts";
import type { VisibleSlot } from "./slots.ts";

/** The numbers of the rule (04-contract §10 `catalog` «Hints at the list level»); fixed, not tuned. */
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

export type RowsAbout = "<10" | "10+" | "100+" | "1k+" | "10k+" | "100k+";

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

/**
 * A counted field of a table: its ID, type, and its values (NFC, non-empty) of at most `VALUE_MAX`
 * code points. A longer one is never shown or matched, so it is not kept: it counts only toward
 * whether the field is counted.
 */
export interface CountedField {
  readonly field: string;
  readonly type: "enum" | "text";
  readonly values: ReadonlyMap<string, ValueCount>;
}

const isBase = (t: CompiledTable): t is CompiledBaseTable => t.kind === "base";
const codePoints = (s: string) => [...s].length;

/**
 * How far a table's rows are counted for the hints: one past the kernel's comfortable line
 * (02-architecture «Capacity limits and measured values», `comfortable_rows`), so a table past it reads `100k+`
 * whatever its size, and costs no more to count than one at it.
 */
export const HINT_COUNT_MAX = SCALE_BOUNDS.comfortable_rows + 1;

/** The order of magnitude of a row count; `100k+` is the top, as the count stops past the line. */
export function rowsAbout(n: number): RowsAbout {
  if (n < 10) return "<10";
  if (n < 100) return "10+";
  if (n < 1_000) return "100+";
  if (n < 10_000) return "1k+";
  if (n < 100_000) return "10k+";
  return "100k+";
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
async function workCounted(
  tx: ReadTx,
  t: CompiledBaseTable,
  now: Instant,
  zone: string,
): Promise<CountedField[]> {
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
    // Only after the field's qualification: the numbers count every value (04-contract §10).
    for (const v of [...values.keys()]) if (codePoints(v) > VALUE_MAX) values.delete(v);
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

/** What the hints take from one base table. */
interface TableHints {
  readonly rows: number;
  readonly counted: readonly CountedField[];
  readonly latest?: string;
}

/**
 * At most this many estimated bytes of the kept hints over every tenant of the process, the least
 * recently used dropped first (./hints-kept.ts). Entries are typically a few KB, so this keeps
 * several thousand tables' hints, in tens of MB of heap at most.
 */
export const HINTS_KEPT_BYTES = 32 * 1024 * 1024;
/**
 * One tenant's share: past it, the tenant's own least recently used are dropped, not others'. A
 * quarter leaves room for a few tenants at once, and a single-tenant process still well over a
 * thousand tables.
 */
export const HINTS_TENANT_BYTES = HINTS_KEPT_BYTES / 4;

interface KeptHints {
  readonly stamp: string;
  readonly hints: TableHints;
  /** A state table at instant granularity: the next start or end of a segment after the read, ms. */
  readonly until?: number;
}

const kept = new Kept<KeptHints>(
  { bytes: HINTS_KEPT_BYTES, tenantBytes: HINTS_TENANT_BYTES },
  (k) =>
    stringsBytes([k.stamp, k.hints.latest ?? ""]) +
    k.hints.counted.reduce(
      (n, f) => n + stringsBytes([f.field]) + stringsBytes(f.values.keys()),
      0,
    ),
);

/** For tests: the estimated bytes of the kept hints, over every tenant. */
export const hintsKeptBytes = (): number => kept.bytes();
let worked = 0;

/** For tests: how many tables' hints were worked out (not taken from what was kept) so far. */
export const hintsWorkedOut = (): number => worked;

let rowsCounted = 0;
/** For tests: how many rows the hints' row counts have read so far, each stopping at `HINT_COUNT_MAX`. */
export const hintRowsCounted = (): number => rowsCounted;

/**
 * What changes when each slot's tables may, by slot ID: the slot's latest event, the tenant's
 * latest restore or import (they change rows without naming the slot), and the tenant's first
 * event, which tells two stores apart. One statement, an index lookup per slot.
 */
export async function hintStamps(
  tx: ReadTx,
  slots: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (slots.length === 0) return new Map();
  const head = (w: string) =>
    `(SELECT seq::text || ':' || COALESCE(encode(header_hash, 'hex'), header_hash_text) FROM log_events WHERE ${w} ORDER BY seq DESC LIMIT 1)`;
  const rows = (
    await tx.query<{ slot: string; g: string | null; s: string | null; r: string | null }>(
      `SELECT u.slot, ${head("seq = 1")} AS g, ${head("slot = u.slot")} AS s, ${head("type IN ('tenant.restored', 'tenant.imported')")} AS r FROM (VALUES ${slots.map((_, i) => `($${i + 1}::text)`).join(", ")}) AS u(slot)`,
      slots as never,
    )
  ).rows;
  return new Map(rows.map((x) => [x.slot, `${x.g ?? ""}|${x.s ?? ""}|${x.r ?? ""}`]));
}

const stampOf = async (tx: ReadTx, slot: string): Promise<string> =>
  (await hintStamps(tx, [slot])).get(slot) ?? "";

/**
 * Where a base table's hints are kept, and what they must have been kept under to be used. The
 * tenant is told apart by its first event, the stamp's first part.
 */
function keyOf(t: CompiledBaseTable, slot: string, stamp: string, now: Instant, zone: string) {
  const tenant = stamp.slice(0, stamp.indexOf("|"));
  return {
    tenant,
    id: `${tenant}|${slot}|${t.id}|${physical(t).business}`,
    full: `${stamp}|${zone}|${dateInZone(Date.parse(now), zone)}`,
  };
}

type Key = ReturnType<typeof keyOf>;

/**
 * The kept hints of a table when its slot is unwritten, the day the same and, for a state table at
 * instant granularity, no segment has started or ended since they were worked out; none otherwise.
 */
function keptHints(key: Key, now: Instant): TableHints | undefined {
  const have = kept.get(key.id);
  if (have === undefined || have.stamp !== key.full) return undefined;
  if (have.until !== undefined && Date.parse(now) >= have.until) return undefined;
  return have.hints;
}

/**
 * For a state table at instant granularity, the first start or end of a segment after `now`, in ms:
 * its rows in effect change there, though nothing is written (the day is in the key, and a table at
 * date granularity changes only with the day). None for other tables, or when no segment changes.
 */
async function nextBoundary(
  tx: ReadTx,
  t: CompiledBaseTable,
  now: Instant,
): Promise<number | undefined> {
  if (t.time.type !== "state" || t.time.granularity === "date") return undefined;
  const { business } = physical(t);
  const r = (
    await tx.query<{ v: string | null }>(
      `SELECT to_char(least((SELECT min(valid_from) FROM ${business} WHERE valid_from > $1::timestamptz), (SELECT min(valid_to) FROM ${business} WHERE valid_to > $1::timestamptz)), ${INSTANT_TEXT}) AS v`,
      [now] as never,
    )
  ).rows[0]?.v;
  return r == null ? undefined : Date.parse(r);
}

/** Works out one base table's hints and keeps them. */
async function workHints(
  tx: ReadTx,
  t: CompiledBaseTable,
  key: Key,
  now: Instant,
  zone: string,
): Promise<TableHints> {
  worked++;
  const rows = await rowsUpTo(tx, t, HINT_COUNT_MAX);
  rowsCounted += rows;
  const latest = await latestOf(tx, t, now, zone);
  const hints: TableHints = {
    rows,
    counted: await workCounted(tx, t, now, zone),
    ...(latest !== undefined ? { latest } : {}),
  };
  const until = await nextBoundary(tx, t, now);
  kept.set(key.tenant, key.id, {
    stamp: key.full,
    hints,
    ...(until !== undefined ? { until } : {}),
  });
  return hints;
}

/** One base table's hints: kept ones while the slot is unwritten and the day the same, else worked out. */
async function tableHints(
  tx: ReadTx,
  t: CompiledBaseTable,
  slot: string,
  stamp: string,
  now: Instant,
  zone: string,
): Promise<TableHints> {
  const key = keyOf(t, slot, stamp, now, zone);
  return keptHints(key, now) ?? (await workHints(tx, t, key, now, zone));
}

/** The counted fields of a table of `slot` with every value, as `lookup` matches them; kept as the hints are. */
export async function countedValues(
  tx: ReadTx,
  t: CompiledTable,
  slot: VisibleSlot,
  now: Instant,
  stamps?: ReadonlyMap<string, string>,
): Promise<readonly CountedField[]> {
  if (!hintsOn || !isBase(t)) return [];
  const stamp = stamps?.get(slot.slot) ?? (await stampOf(tx, slot.slot));
  return (await tableHints(tx, t, slot.slot, stamp, now, slot.timezone)).counted;
}

/**
 * How many tables one `list` call works out at most (04-contract §10 `catalog` «Hints at the list level»,
 * «When they are worked out again»); the tables of the page's slots past it are worked out by later calls. A count, not
 * a time, so the same kept state gives the same result.
 */
export const HINTS_WORK_MAX = 16;

/** What is left of one call's tables to work out. */
export interface HintsWork {
  left: number;
}

/** A slot whose tables are not all worked out yet in this call: no hints this time. */
export const HINTS_LATER = "later";

/**
 * A slot's hints over its visible base tables; none when they have no rows. With `work`, a table
 * not kept is worked out only while `work.left` lasts; when one is left over, the slot has no
 * hints this call (`HINTS_LATER`), and what was worked out is kept for the next.
 */
export async function slotHints(
  tx: ReadTx,
  slot: VisibleSlot,
  now: Instant,
  stamps?: ReadonlyMap<string, string>,
  work?: HintsWork,
): Promise<SlotHints | typeof HINTS_LATER | undefined> {
  if (!hintsOn) return undefined;
  const zone = slot.timezone;
  const bases = slot.tables.filter(isBase);
  if (bases.length === 0) return undefined;
  const stamp = stamps?.get(slot.slot) ?? (await stampOf(tx, slot.slot));
  const per: TableHints[] = [];
  let later = false;
  for (const t of bases) {
    const key = keyOf(t, slot.slot, stamp, now, zone);
    const have = keptHints(key, now);
    if (have !== undefined) per.push(have);
    else if (work === undefined) per.push(await workHints(tx, t, key, now, zone));
    else if (work.left > 0) {
      work.left--;
      per.push(await workHints(tx, t, key, now, zone));
    } else later = true;
  }
  if (later) return HINTS_LATER;
  const rows = per.reduce((n, h) => n + h.rows, 0);
  if (rows === 0) return undefined;
  // A value in several fields or tables has its counts added; its recency is its first row.
  const merged = new Map<string, ValueCount>();
  let counted = false;
  for (const h of per) {
    for (const f of h.counted) {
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
  for (const { latest: l } of per)
    if (l !== undefined && (latest === undefined || l > latest)) latest = l;
  return {
    ...(counted && common.length > 0 ? { common } : {}),
    ...(latest !== undefined ? { latest: latest as DateStr } : {}),
    rows_about: rowsAbout(rows),
  };
}

/** The length a slot's hints take of the page's limit. */
export const hintsLength = (h: SlotHints): number =>
  (h.common ?? []).reduce((n, v) => n + codePoints(v), 0);
