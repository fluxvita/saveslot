// `query` of a linked table (docs/zh-CN/spec/04-contract.md «Reading linked tables»; linked-tables decision
// §3): the rows its provider gave for this call, read by the compiled definition's types, filtered
// by `where`, ordered and cut at `limit`. The fetch itself is the caller's (ops/read.ts), outside
// any transaction: this module has no provider, only the rows.
//
// - The range asked of the provider (`linkedRange`): an event table's `valid_during` (`valid_at`, a
//   date, as that day), else the default window: the last 30 days up to the context's "now", or the
//   provider's shorter default read window. A timeless table is read with no range.
// - Rows carry `marks.linked` and no `ver`; no paging (no `next_position`); `total` counts every
//   row that meets the conditions. `detail: "detailed"` is not in this version.
// - A row the provider gave that does not fit the compiled types is the provider's defect: thrown
//   as `LinkedRowShape`, which the caller reports as `internal` (`answer_shape`).
// - The read is recorded at table level: no row versions (there are none), the range read.

import {
  type CompiledBaseField,
  type CompiledBaseTable,
  type CompiledLinkedTable,
  canonicalize,
  type FieldValue,
  type Instant,
  type JsonValue,
  type TableId,
} from "@fluxvita/saveslot-contract-core";
import type { ReadEntry } from "../audit/index.ts";
import {
  get,
  has,
  instantText,
  normalizeValue,
  type Obj,
  parseDateTime,
  validDate,
} from "../request/index.ts";
import type { ReadTx } from "../store/ports.ts";
import { nextDay, startOfDay, valueOut, zonedText } from "../time/index.ts";
import { limitOf } from "./page.ts";
import {
  bizPoint,
  bool,
  CONTROL,
  type Condition,
  condition,
  fieldNamed,
  MAX_TASK_CHARS,
  QUERY_KEYS,
} from "./params.ts";
import type { QueryInput, QueryOutput } from "./query-io.ts";
import { cmpKeys, type KeySpec, keyType, keyValue } from "./rows.ts";
import { conditionSql, logPosition, Params } from "./select.ts";
import type { NamedTable } from "./slots.ts";
import {
  detailedNotInThisVersion,
  invalid,
  type ReadWarning,
  type Row,
  type Values,
} from "./types.ts";

/** The default window, in hours, when no business time condition is given (08 «Numeric values and details of the interfaces»): 30 days. */
export const LINKED_DEFAULT_WINDOW_HOURS = 720;
const HOUR_MS = 3_600_000;

/** The default window of a linked table: the kernel's, or the provider's when it is shorter. */
export function linkedWindowHours(t: CompiledLinkedTable): number {
  return Math.min(LINKED_DEFAULT_WINDOW_HOURS, t.link.default_window_hours ?? Infinity);
}

/**
 * The default window's range (04-contract «Reading linked tables»): the hours up to `now`; on a table whose
 * event time is a `date`, whole days of the slot's zone instead, as many as the hours make (rounded
 * up), today the last: from the start of the first to the start of tomorrow. The provider is asked
 * these ends and the kernel keeps the rows within them, the same pair.
 */
export function linkedWindow(
  t: CompiledLinkedTable,
  now: Instant,
  zone: string,
): { readonly range: { from: Instant; to: Instant }; readonly defaultWindowHours: number } {
  const hours = linkedWindowHours(t);
  if (!byDay(t))
    return {
      range: { from: instantText(Date.parse(now) - hours * HOUR_MS) as Instant, to: now },
      defaultWindowHours: hours,
    };
  const today = zonedText(now, zone).slice(0, 10);
  const days = Math.max(1, Math.ceil(hours / 24));
  return {
    range: {
      from: instantText(startOfDay(shiftDays(today, 1 - days) as never, zone)) as Instant,
      to: instantText(startOfDay(nextDay(today as never), zone)) as Instant,
    },
    defaultWindowHours: hours,
  };
}

/** Whether the table's event time is a `date`: its ranges are whole days of the slot's zone. */
export function byDay(t: CompiledLinkedTable): boolean {
  if (t.time.type !== "event") return false;
  const field = t.time.field;
  return t.fields.find((f) => f.id === field)?.type === "date";
}

/** A `YYYY-MM-DD` date `n` days later (earlier when negative). */
function shiftDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const t = new Date(0);
  t.setUTCFullYear(y, m - 1, d + n);
  return t.toISOString().slice(0, 10);
}

/**
 * The range as the provider is asked it (02 «Calls and shapes», `read`): on a table whose event time is a
 * `date`, each end written with the slot zone's offset at it, so that the provider, reading each
 * end's date in its own offset, gets the slot's day; other tables' ends as they are.
 */
export function providerRange(
  t: CompiledLinkedTable,
  range: { readonly from: Instant; readonly to?: Instant } | undefined,
  zone: string,
): { readonly from: string; readonly to?: string } | undefined {
  if (range === undefined || t.time.type !== "event") return range;
  const field = t.time.field;
  if (t.fields.find((f) => f.id === field)?.type !== "date") return range;
  const inZone = (i: Instant) => zonedText(i, zone).replace(/\[[^\]]*\]$/, "");
  return { from: inZone(range.from), ...(range.to !== undefined ? { to: inZone(range.to) } : {}) };
}

/** What the provider gave for one linked table in this call (ops/read.ts fetched it). */
export interface LinkedFetch {
  readonly rows: readonly Readonly<Record<string, unknown>>[];
  readonly filtered: readonly {
    readonly from?: string;
    readonly to?: string;
    readonly fields?: readonly string[];
    readonly reason: string;
    readonly reason_truncated?: true;
  }[];
}

/** The range asked of the provider: none for a timeless table. */
export interface LinkedRange {
  readonly range?: { readonly from: Instant; readonly to?: Instant };
  /** No business time condition was given: the range is the default window of this many hours. */
  readonly defaultWindowHours?: number;
  /** How the range's ends were read (`time_truncated`, `timezone_assumed`), as for a base table. */
  readonly warnings?: readonly ReadWarning[];
}

/** A row the provider gave that does not fit the compiled definition. */
export class LinkedRowShape extends Error {
  override readonly name = "LinkedRowShape";
}

/** A business time point: a date (its start in the slot's zone) or a moment. */
/**
 * An end of `valid_during`, read as a base table's is (read/params.ts `bizPoint`): on a table
 * whose event time is a `date`, an instant takes its day in the slot's zone (`time_truncated`);
 * on one whose event time is an instant, a date takes its day's first instant; a time with no
 * offset is in the slot's zone (`timezone_assumed`).
 */
function point(
  v: unknown,
  param: string,
  t: CompiledLinkedTable,
  zone: string,
  warnings: ReadWarning[],
): number {
  if (byDay(t)) return startOfDay(bizPoint(v, param, "date", zone, warnings) as never, zone);
  return Date.parse(bizPoint(v, param, "instant", zone, warnings, true));
}

/**
 * The range a `query` of the linked table asks of its provider, by its parameters and the
 * context's "now" (K7: the kernel reads no clock).
 */
export function linkedRange(params: Obj, named: NamedTable, now: Instant): LinkedRange {
  const t = named.table as CompiledLinkedTable;
  const zone = named.slot.timezone;
  // The evaluation time, as for any table (read/params.ts): with no time condition the default
  // window ends there, as `sql`'s does at its `at` (04-contract «Reading linked tables»).
  let evaluated = now;
  if (has(params, "at")) {
    const v = get(params, "at");
    const p = typeof v === "string" ? parseDateTime(v, "UTC", false) : undefined;
    if (p === undefined || !p.ok || p.assumed) throw invalid("malformed", "at");
    evaluated = instantText(p.epochMs) as Instant;
  }
  const during = has(params, "valid_during");
  const at = has(params, "valid_at");
  if (during && at) throw invalid("mutually_exclusive", "valid_during");
  if (t.time.type === "none") {
    if (during || at) throw invalid("no_time_table", at ? "valid_at" : "valid_during");
    return {};
  }
  if (at) {
    const v = get(params, "valid_at");
    // A calendar day, as a base table's `valid_at` is (read/params.ts): 2026-02-31 is refused,
    // never rolled over into March.
    if (typeof v !== "string" || !validDate(v)) throw invalid("malformed", "valid_at");
    return {
      range: {
        from: instantText(startOfDay(v as never, zone)) as Instant,
        to: instantText(startOfDay(nextDay(v as never), zone)) as Instant,
      },
    };
  }
  if (during) {
    const v = get(params, "valid_during");
    if (!Array.isArray(v) || v.length !== 2) throw invalid("malformed", "valid_during");
    const warnings: ReadWarning[] = [];
    const told = () => (warnings.length > 0 ? { warnings } : {});
    const from = point(v[0], "valid_during/0", t, zone, warnings);
    if (v[1] === null) return { range: { from: instantText(from) as Instant }, ...told() };
    const to = point(v[1], "valid_during/1", t, zone, warnings);
    if (to <= from) throw invalid("malformed", "valid_during/1");
    return {
      range: { from: instantText(from) as Instant, to: instantText(to) as Instant },
      ...told(),
    };
  }
  return linkedWindow(t, evaluated, zone);
}

/** The linked table as a base table, for the parameter checks shared with base tables. */
export function linkedAsBase(t: CompiledLinkedTable): CompiledBaseTable {
  return {
    id: t.id,
    name: t.name,
    kind: "base",
    description: t.description,
    physical: { table: `linked_${t.id}` },
    time: t.time,
    fields: t.fields as unknown as CompiledBaseField[],
  } as CompiledBaseTable;
}

/** Each row's values by field ID, as the compiled types read them; the provider's defect thrown. */
export function decodeLinkedRows(
  t: CompiledLinkedTable,
  fetched: LinkedFetch,
  zone: string,
): Record<string, FieldValue>[] {
  const base = linkedAsBase(t);
  return fetched.rows.map((row, i) => {
    const out: Record<string, FieldValue> = Object.create(null);
    for (const f of base.fields) {
      const raw = Object.hasOwn(row, f.name) ? row[f.name] : null;
      if (raw === null || raw === undefined) {
        out[f.id] = null;
        continue;
      }
      const r = normalizeValue(f, raw, { op: i, name: f.name, zone, kept: true });
      if (!r.ok) throw new LinkedRowShape(`row ${i}, field ${f.id}: ${r.detail.code}`);
      out[f.id] = r.value;
    }
    return out;
  });
}

/**
 * The rows inside the range asked for: an event table's rows whose time is in it (a date by its
 * day's start in the slot's zone); a provider keeping to the interface gives no other.
 */
export function withinRange(
  t: CompiledLinkedTable,
  rows: readonly Record<string, FieldValue>[],
  asked: LinkedRange,
  zone: string,
): Record<string, FieldValue>[] {
  const timeField = t.time.type === "event" ? t.time.field : undefined;
  const from = asked.range !== undefined ? Date.parse(asked.range.from) : undefined;
  const to = asked.range?.to !== undefined ? Date.parse(asked.range.to) : undefined;
  return rows.filter((r) => {
    if (timeField === undefined || from === undefined) return true;
    const v = r[timeField];
    const ms =
      v !== null && typeof v === "object" && "instant" in v
        ? Date.parse(v.instant)
        : typeof v === "string"
          ? startOfDay(v as never, zone)
          : Number.NaN;
    return ms >= from && (to === undefined || ms < to);
  });
}

/** The SQL type a field's value is held in, for the conditions (as a physical column would be). */
const HELD: Readonly<Record<string, string>> = {
  text: "text",
  enum: "text",
  integer: "bigint",
  decimal: "numeric",
  quantity: "numeric",
  boolean: "boolean",
  date: "date",
  zoned_datetime: "timestamptz",
};

/** The value as a column holds it: a quantity's number, a zoned date-time's instant. */
export function cell(v: FieldValue): unknown {
  if (v !== null && typeof v === "object")
    return "instant" in v ? v.instant : (v as { value: string }).value;
  return v;
}

/** Which rows meet the conditions, by the same condition SQL a stored table is read with. */
async function meeting(
  tx: ReadTx,
  t: CompiledBaseTable,
  rows: readonly Record<string, FieldValue>[],
  where: readonly Condition[],
): Promise<Set<number>> {
  if (where.length === 0 || rows.length === 0) return new Set(rows.map((_, i) => i));
  const json = rows.map((r, i) => {
    const o: Record<string, unknown> = { i };
    for (const f of t.fields) o[`f_${f.id}`] = cell(r[f.id] ?? null);
    return o;
  });
  const p = new Params();
  const data = p.add(JSON.stringify(json), "::jsonb");
  const cols = [`"i" integer`, ...t.fields.map((f) => `"f_${f.id}" ${HELD[f.type] ?? "text"}`)];
  const conds = where.map((c) => conditionSql(c, p));
  const r = await tx.query<{ i: number }>(
    `SELECT "i" FROM jsonb_to_recordset(${data}) AS x(${cols.join(", ")}) WHERE ${conds.join(" AND ")}`,
    p.list,
  );
  return new Set(r.rows.map((x) => Number(x.i)));
}

/**
 * `query` of a linked table on the rows fetched for it (`fetched`), with the range they were asked
 * for (`asked`).
 */
export async function queryLinked(
  tx: ReadTx,
  input: QueryInput,
  params: Obj,
  named: NamedTable,
  asked: LinkedRange,
  fetched: LinkedFetch,
): Promise<QueryOutput> {
  const t = named.table as CompiledLinkedTable;
  const base = linkedAsBase(t);
  const qualified = `${named.slot.name}.${t.name}`;
  const zone = named.slot.timezone;
  for (const k of Object.keys(params)) if (!QUERY_KEYS.has(k)) throw invalid("malformed", k);
  const warnings: ReadWarning[] = [...(asked.warnings ?? [])];

  let task = input.task;
  if (has(params, "task")) {
    const v = get(params, "task");
    if (
      typeof v !== "string" ||
      v === "" ||
      !v.isWellFormed() ||
      [...v].length > MAX_TASK_CHARS ||
      CONTROL.test(v)
    )
      throw invalid("malformed", "task");
    task = v;
  }
  if (has(params, "detail")) {
    const d = get(params, "detail");
    if (d === "detailed") throw detailedNotInThisVersion();
    if (d !== "concise") throw invalid("malformed", "detail");
  }
  // No paging: the rows of one fetch are not there to page through another time.
  for (const k of ["position", "cursor"]) if (has(params, k)) throw invalid("malformed", k);
  for (const k of ["clip", "coalesce"]) if (has(params, k)) throw invalid("not_state_table", k);
  bool(params, "include_revoked", false);

  let fields = base.fields;
  if (has(params, "fields")) {
    const v = get(params, "fields");
    if (!Array.isArray(v) || v.length === 0) throw invalid("malformed", "fields");
    const chosen = new Set<string>();
    v.forEach((x, i) => {
      const f = fieldNamed(base, x, `fields/${i}`);
      if (chosen.has(f.id)) throw invalid("malformed", `fields/${i}`);
      chosen.add(f.id);
    });
    fields = base.fields.filter((f) => chosen.has(f.id));
  }
  const where: Condition[] = [];
  if (has(params, "where")) {
    const v = get(params, "where");
    if (!Array.isArray(v)) throw invalid("malformed", "where");
    const ctx = { zone, g: undefined, during: false, warnings };
    v.forEach((c, i) => {
      where.push(condition(base, c, `where/${i}`, ctx));
    });
  }
  const order: { field: CompiledBaseField; dir: "asc" | "desc" }[] = [];
  if (has(params, "order")) {
    const v = get(params, "order");
    if (!Array.isArray(v)) throw invalid("malformed", "order");
    v.forEach((o, i) => {
      const p = `order/${i}`;
      if (o === null || typeof o !== "object" || Array.isArray(o)) throw invalid("malformed", p);
      for (const k of Object.keys(o as object))
        if (k !== "field" && k !== "dir") throw invalid("malformed", `${p}/${k}`);
      if (!has(o as Obj, "field")) throw invalid("missing", `${p}/field`);
      const field = fieldNamed(base, get(o as Obj, "field"), `${p}/field`);
      const dir = has(o as Obj, "dir") ? get(o as Obj, "dir") : "asc";
      if (dir !== "asc" && dir !== "desc") throw invalid("malformed", `${p}/dir`);
      if (order.some((x) => x.field.id === field.id)) throw invalid("malformed", `${p}/field`);
      order.push({ field, dir });
    });
  }
  const limit = limitOf(params);

  // The rows: read by the compiled types, those outside the range asked for left out (a provider
  // keeping to the interface gives none), then the conditions.
  const inRange = withinRange(t, decodeLinkedRows(t, fetched, zone), asked, zone);
  const timeField = t.time.type === "event" ? t.time.field : undefined;
  const kept = await meeting(tx, base, inRange, where);
  const timeSpec =
    timeField !== undefined ? base.fields.find((f) => f.id === timeField) : undefined;
  // The order asked for, then an event table's time descending (as any event table), then the order
  // the provider gave them in.
  const specs: KeySpec[] = [
    ...order.map((o) => ({ type: keyType(o.field), dir: o.dir })),
    ...(timeSpec !== undefined ? [{ type: keyType(timeSpec), dir: "desc" as const }] : []),
    { type: "number" as never, dir: "asc" },
  ];
  const items = inRange
    .map((values, i) => ({ values, i }))
    .filter((x) => kept.has(x.i))
    .map((x) => ({
      values: x.values,
      keys: [
        ...order.map((o) => keyValue(x.values[o.field.id])),
        ...(timeSpec !== undefined ? [keyValue(x.values[timeSpec.id])] : []),
        x.i,
      ],
    }));
  items.sort((a, b) => cmpKeys(specs, a.keys, b.keys));
  const page = items.slice(0, limit);

  const rows: Row[] = page.map((x) => {
    const values: Record<string, Values[string]> = Object.create(null);
    for (const f of fields) values[f.name] = valueOut(x.values[f.id] ?? null);
    return { table: qualified, values, marks: { linked: true as const } };
  });
  const result = {
    table: qualified,
    slot: named.slot.name,
    sv: named.slot.sv,
    total: items.length,
    rows,
    linked: {
      table: qualified,
      ...(asked.range !== undefined ? { range: asked.range } : {}),
      ...(asked.defaultWindowHours !== undefined
        ? { default_window_hours: asked.defaultWindowHours }
        : {}),
      ...(fetched.filtered.length > 0 ? { filtered: fetched.filtered.map((f) => ({ ...f })) } : {}),
    },
    ...(warnings.length > 0 ? { warnings } : {}),
  };

  const tableId = t.id as TableId;
  const entry: ReadEntry = {
    read: input.read,
    actor: input.actor,
    task,
    at: input.now,
    pos: (await logPosition(tx)) as never,
    operation: "query",
    slot: named.slot.slot,
    sv: named.slot.sv,
    table: tableId,
    shape: canonicalize({
      table: t.id,
      fields: fields.map((f) => f.id as string).sort(),
      where: where.map((c) => ({
        field: typeof c.column === "string" ? c.column : c.column.id,
        op: c.op,
        value: "?",
      })),
      order: order.map((o) => ({ field: o.field.id, dir: o.dir })),
      page: has(params, "limit"),
      time: asked.range === undefined ? "none" : "during",
    } as JsonValue),
    ...(asked.range !== undefined
      ? { valid: { during: [asked.range.from, asked.range.to ?? null] as const } }
      : {}),
    rows: [],
    fetchedRows: fetched.rows.length,
    // Recorded at table level: a linked table's rows have no versions (decision §3 «Read record»).
    coarse: [tableId],
    // Its rows cannot be written with: only the slot version counts as read.
    lastRead: [{ kind: "sv", target: named.slot.slot, op: named.slot.sv, restoreCount: 0 }],
  };
  return { result: result as never, entry };
}
