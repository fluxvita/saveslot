// `lookup` (docs/zh-CN/spec/04-contract.md §10 `lookup`): from a few of the user's words to one
// table, and the answer from it in one call. The words are matched by ./lookup-match.ts, the
// period read by ./lookup-period.ts; then at most four restricted SQL statements are written
// (the summary, the groups, the latest rows, and when nothing is in the period the latest record's
// time) and run on the path of `sql` (./sql.ts), in the
// same read transaction: the visible range, the whitelist, the rewriting, the time limit, the read
// record and the marks are `sql`'s. Each statement is recorded as `sql` records it; the words of
// `about` are not recorded. Handing a statement in `queries` to `sql` gives the same result.

import {
  type CompiledBaseField,
  type CompiledDerivedField,
  type CompiledTable,
  canonicalize,
  type Instant,
} from "@fluxvita/saveslot-contract-core";
import type { ReadEntry } from "../audit/index.ts";
import { get, has, isObj, keysOf } from "../request/index.ts";
import { rsqlParser } from "../rules/index.ts";
import type { ReadTx } from "../store/ports.ts";
import type { SqlReader } from "../store/sql-reader.ts";
import { dateInZone, nextDay, startOfDay } from "../time/index.ts";
import { countedValues, hintStamps } from "./hints.ts";
import { type MatchTable, match, type Scored, type WordMatch } from "./lookup-match.ts";
import { PERIOD_FORMS, type Period, parsePeriod } from "./lookup-period.ts";
import { taskOf } from "./params.ts";
import { logPosition } from "./select.ts";
import { resolveTable, type Visibility, type VisibleSlot, visibleSlots } from "./slots.ts";
import { type LinkedSqlFetch, refuseFieldLevel, type SqlReadResult, sqlInTx } from "./sql.ts";
import { type InputMarks, invalid, type ReadWarning } from "./types.ts";

const LOOKUP_KEYS: ReadonlySet<string> = new Set(["about", "period", "group_by", "rows", "task"]);
const GROUP_BY = ["day", "week", "month", "year"] as const;
type GroupBy = (typeof GROUP_BY)[number];

/** The latest rows by default, and at most (04-contract-types §4.10). */
export const LOOKUP_DEFAULT_ROWS = 5;
export const LOOKUP_MAX_ROWS = 50;
/** `about`'s length, in code points after NFC. */
const ABOUT_MAX = 200;
/** Fields summarised when no field matched (04-contract §10 `lookup`). */
const MAX_SUMMARY_FIELDS = 6;
/** Slots listed when nothing is close. */
const MAX_SLOTS = 10;
/** Groups read at most: `sql`'s page. */
const MAX_GROUPS = 1_000;

type CompiledField = CompiledBaseField | CompiledDerivedField;

const EXAMPLE = { about: "food spending", period: "this month" };

export interface LookupInput {
  readonly actor: ReadEntry["actor"];
  readonly task: string | null;
  /** The entry instant: today is its day in the table's slot's zone. */
  readonly now: Instant;
  readonly visibility: Visibility;
  readonly params: unknown;
  /** A new read ID for each statement recorded. */
  readonly newRead: () => ReadEntry["read"];
  /**
   * The caller's reads are not recorded (the context's `reads_unrecorded`, a web session): no
   * `possibly_affected` is worked out from what it read (13-web-viewer/02-sessions §1).
   */
  readonly readsUnrecorded?: true;
  /** `sql`'s time limit, for each statement. */
  readonly timeoutMs?: number;
  /** `sql`'s clock, passed on to each statement (tests inject one). */
  readonly clock?: () => number;
  readonly onDatabaseError?: (e: unknown) => void;
  /** The rows fetched for the linked table it reads, by table ID, as `sql` takes them. */
  readonly linked?: ReadonlyMap<string, LinkedSqlFetch>;
  /** The role `sql` runs each statement as, passed on to it. */
  readonly reader?: SqlReader;
}

/** §4.10 `LookupMatched`, by names. */
export interface LookupMatchedOut {
  readonly term: string;
  readonly kind: WordMatch["kind"];
  readonly table: string;
  readonly field?: string;
  readonly value?: string;
}

export interface LookupFieldSummaryOut {
  readonly field: string;
  readonly unit?: string;
  readonly sum?: string;
  readonly avg?: string;
  readonly min?: string;
  readonly max?: string;
}

export interface LookupQueryOut {
  readonly sql: string;
  readonly params: readonly (string | number | boolean | null)[];
}

export interface LookupCandidateOut {
  readonly table: string;
  readonly description: string;
  readonly matched: readonly LookupMatchedOut[];
}

/** §4.10 `LookupResult`, the part the kernel gives. */
export type LookupReadResult =
  | {
      readonly status: "answered";
      readonly table: string;
      readonly time:
        | { readonly type: "none" }
        | { readonly type: "event"; readonly field: string }
        | { readonly type: "state"; readonly granularity: "date" | "instant" }
        | { readonly type: "derived" };
      readonly fields: readonly string[];
      readonly filters: readonly { readonly field: string; readonly values: readonly string[] }[];
      readonly matched: readonly LookupMatchedOut[];
      readonly period?: {
        readonly from: string;
        readonly to: string;
        readonly timezone: string;
        readonly applied: boolean;
      };
      readonly summary: {
        readonly count: number;
        readonly fields?: readonly LookupFieldSummaryOut[];
      };
      readonly groups_truncated?: true;
      readonly groups?: readonly {
        readonly from: string;
        readonly count: number;
        readonly fields?: readonly LookupFieldSummaryOut[];
      }[];
      readonly rows?: {
        readonly columns: SqlReadResult["columns"];
        readonly rows: SqlReadResult["rows"];
      };
      readonly latest?: string;
      readonly sv: Readonly<Record<string, number>>;
      readonly marks_summary?: InputMarks;
      readonly linked?: SqlReadResult["linked"];
      readonly queries: {
        readonly summary: LookupQueryOut;
        readonly groups?: LookupQueryOut;
        readonly rows?: LookupQueryOut;
        readonly latest?: LookupQueryOut;
      };
      readonly warnings?: readonly ReadWarning[];
    }
  | { readonly status: "ambiguous"; readonly candidates: readonly LookupCandidateOut[] }
  | {
      readonly status: "no_match";
      readonly closest: readonly LookupCandidateOut[];
      readonly slots?: readonly {
        readonly slot: string;
        readonly description?: string;
        readonly tables: readonly string[];
      }[];
      readonly slots_omitted?: number;
    };

export interface LookupOutput {
  readonly result: LookupReadResult;
  /** The reads to record: one for each statement that ran. */
  readonly entries: readonly ReadEntry[];
}

// --- parameters ---------------------------------------------------------------------------------

interface Asked {
  readonly about: string;
  readonly period?: string;
  readonly groupBy?: GroupBy;
  readonly rows: number;
  readonly task: string | null;
}

function asked(params: unknown, task: string | null): Asked {
  if (!isObj(params)) throw invalid("malformed", "", { example: EXAMPLE });
  for (const k of keysOf(params))
    if (!LOOKUP_KEYS.has(k)) throw invalid("malformed", k, { example: EXAMPLE });
  const about = get(params, "about");
  if (about === undefined) throw invalid("missing", "about", { example: EXAMPLE });
  if (typeof about !== "string" || !about.isWellFormed())
    throw invalid("malformed", "about", { example: EXAMPLE });
  const nfc = about.normalize("NFC").trim();
  if (nfc === "" || [...nfc].length > ABOUT_MAX)
    throw invalid("malformed", "about", { example: EXAMPLE });
  let period: string | undefined;
  if (has(params, "period")) {
    const p = get(params, "period");
    if (typeof p !== "string") throw periodError();
    period = p;
  }
  let groupBy: GroupBy | undefined;
  if (has(params, "group_by")) {
    const g = get(params, "group_by");
    if (typeof g !== "string" || !(GROUP_BY as readonly string[]).includes(g))
      throw invalid("malformed", "group_by", {
        allowed_values: [...GROUP_BY],
        example: { ...EXAMPLE, group_by: "week" },
      });
    groupBy = g as GroupBy;
  }
  let rows = LOOKUP_DEFAULT_ROWS;
  if (has(params, "rows")) {
    const n = get(params, "rows");
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > LOOKUP_MAX_ROWS)
      throw invalid("malformed", "rows", { example: { ...EXAMPLE, rows: 10 } });
    rows = n;
  }
  const t = taskOf(params, task);
  return {
    about: nfc,
    ...(period !== undefined ? { period } : {}),
    ...(groupBy !== undefined ? { groupBy } : {}),
    rows,
    task: t,
  };
}

const periodError = () =>
  invalid("malformed", "period", {
    allowed_values: [...PERIOD_FORMS],
    example: { about: "sleep", period: "last 14 days" },
  });

// --- the table ----------------------------------------------------------------------------------

interface At extends MatchTable {
  readonly visible: VisibleSlot;
}

const fullName = (at: MatchTable) => `${at.slot}.${at.table.name}`;
const fieldName = (t: CompiledTable, id: string | undefined) =>
  t.fields.find((f) => f.id === id)?.name ?? "";

function matchedOut(at: MatchTable, m: readonly WordMatch[]): LookupMatchedOut[] {
  return m.map((x) => ({
    term: x.term,
    kind: x.kind,
    table: fullName(at),
    ...(x.field !== undefined ? { field: fieldName(at.table, x.field) } : {}),
    ...(x.value !== undefined ? { value: x.value } : {}),
  }));
}

const candidateOf = (s: Scored<At>): LookupCandidateOut => ({
  table: fullName(s.at),
  description: s.at.table.description,
  matched: matchedOut(s.at, s.matched),
});

/** `about` written as `slot.table`, or as a table name only one visible table has. */
function named(about: string, visible: readonly VisibleSlot[]): At | undefined {
  if (/^[A-Za-z][A-Za-z0-9_]*\.[A-Za-z][A-Za-z0-9_]*$/.test(about)) {
    const r = resolveTable(about, "about", visible);
    const slot = visible.find((s) => s.slot === r.slot.slot) as VisibleSlot;
    return { slot: slot.name, table: r.table, visible: slot };
  }
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(about)) return undefined;
  const fold = (s: string) => s.toLowerCase();
  const holders = visible.flatMap((s) =>
    s.tables.filter((t) => fold(t.name) === fold(about)).map((table) => ({ s, table })),
  );
  const [one, two] = holders;
  if (one === undefined || two !== undefined) return undefined;
  return { slot: one.s.name, table: one.table, visible: one.s };
}

// --- writing the statements ---------------------------------------------------------------------

/** A name as the statement writes it: bare where it can be, quoted where it must. */
function ident(name: string): string {
  if (/^[a-z_][a-z0-9_]*$/.test(name)) {
    const [t, more] = rsqlParser().scan(name).tokens;
    const kind = (t as { keywordKind?: unknown } | undefined)?.keywordKind;
    const plain =
      kind === undefined ||
      kind === 0 ||
      kind === 1 ||
      kind === "NO_KEYWORD" ||
      kind === "UNRESERVED_KEYWORD";
    if (more === undefined && plain) return name;
  }
  return `"${name.replaceAll('"', '""')}"`;
}

const NUMERIC: ReadonlySet<string> = new Set(["integer", "decimal", "quantity"]);
const scaleOf = (f: CompiledField) =>
  "precision" in f && f.precision !== undefined ? f.precision.scale : 0;
const unitOf = (f: CompiledField) =>
  f.type === "quantity" && "unit" in f && f.unit !== undefined ? f.unit.code : undefined;

/** A statement and its parameters, numbered as they are added. */
class Statement {
  readonly params: (string | number | boolean | null)[] = [];
  param(v: string | number | boolean | null): string {
    this.params.push(v);
    return `$${this.params.length}`;
  }
}

interface Plan {
  readonly at: At;
  readonly filters: readonly {
    readonly field: CompiledField;
    readonly values: readonly string[];
  }[];
  readonly fields: readonly CompiledField[];
  /** The numeric fields summarised (the asked ones that are numeric). */
  readonly summed: readonly CompiledField[];
  readonly period?: Period;
  readonly groupBy?: GroupBy;
  readonly rows: number;
}

/** The time a table's rows fall at: the occurrence-time field of an event table. */
const eventField = (t: CompiledTable): CompiledField | undefined =>
  t.kind !== "derived" && t.time.type === "event"
    ? (t.fields as readonly CompiledField[]).find(
        (f) => f.id === (t.time as { field: string }).field,
      )
    : undefined;

/** FROM and WHERE: the table, the period on its time, the conditions of matched values. */
function fromWhere(p: Plan, s: Statement, period: Period | undefined): string {
  const t = p.at.table;
  let from = `${ident(p.at.slot)}.${ident(t.name)}`;
  const where: string[] = p.filters.map(
    (f) => `${ident(f.field.name)} IN (${f.values.map((v) => s.param(v)).join(", ")})`,
  );
  const zone = p.at.visible.timezone;
  // A linked event table: the period goes after its name, the range asked of its provider
  // (04-contract §10 `lookup` «Linked tables»; 11-restricted-sql «An event linked table»).
  const lf = t.kind === "linked" ? eventField(t) : undefined;
  if (period !== undefined && lf !== undefined) {
    const [a, b] =
      lf.type === "date"
        ? [period.from, nextDay(period.to)]
        : [instantOf(period.from, zone), instantOf(nextDay(period.to), zone)];
    from += ` FOR VALID_TIME FROM ${s.param(a)} TO ${s.param(b)}`;
  }
  if (period !== undefined && t.kind === "base") {
    if (t.time.type === "state") {
      const [a, b] =
        t.time.granularity === "date"
          ? [period.from, nextDay(period.to)]
          : [instantOf(period.from, zone), instantOf(nextDay(period.to), zone)];
      from += ` FOR VALID_TIME FROM ${s.param(a)} TO ${s.param(b)}`;
    } else {
      const f = eventField(t);
      if (f !== undefined) {
        const c = ident(f.name);
        if (f.type === "date")
          where.push(`${c} >= ${s.param(period.from)}`, `${c} <= ${s.param(period.to)}`);
        else
          where.push(
            `${c} >= ${s.param(instantOf(period.from, zone))}`,
            `${c} < ${s.param(instantOf(nextDay(period.to), zone))}`,
          );
      }
    }
  }
  return `FROM ${from}${where.length > 0 ? ` WHERE ${where.join(" AND ")}` : ""}`;
}

/** The first instant of a day in the zone, as RFC 3339 in UTC. */
const instantOf = (day: string, zone: string) => new Date(startOfDay(day, zone)).toISOString();

/** The aggregate columns of the summed fields: a name each that cannot collide (63-byte names). */
function aggregates(fields: readonly CompiledField[]): { text: string[]; names: string[][] } {
  const text: string[] = [];
  const names: string[][] = [];
  fields.forEach((f, i) => {
    const base = new TextEncoder().encode(f.name).length <= 59 ? f.name : `f${i + 1}`;
    const c = ident(f.name);
    const n = ["sum", "avg", "min", "max"].map((k) => `${base}_${k}`);
    names.push(n);
    const places = Math.min(scaleOf(f) + 2, 12);
    text.push(
      `sum(${c}) AS ${ident(n[0] as string)}`,
      `round(avg(${c}), ${places}) AS ${ident(n[1] as string)}`,
      `min(${c}) AS ${ident(n[2] as string)}`,
      `max(${c}) AS ${ident(n[3] as string)}`,
    );
  });
  return { text, names };
}

const UNIT_OF: Readonly<Record<GroupBy, string>> = {
  day: "day",
  week: "week",
  month: "month",
  year: "year",
};

/** The statements: the summary, the groups and the rows, as `queries` gives them (and `latest`, below). */
function statements(p: Plan, groupable: boolean) {
  const t = p.at.table;
  const agg = aggregates(p.summed);
  const summary = new Statement();
  const summaryText = `SELECT ${["count(*) AS count", ...agg.text].join(", ")} ${fromWhere(p, summary, p.period)}`;
  let groups: { text: string; s: Statement } | undefined;
  const ef = eventField(t);
  if (p.groupBy !== undefined && groupable && ef !== undefined) {
    const s = new Statement();
    const c = ident(ef.name);
    const key =
      p.groupBy === "day" ? c : `date_trunc('${UNIT_OF[p.groupBy]}', ${c}::timestamp)::date`;
    groups = {
      text: `SELECT ${[`${key} AS period`, "count(*) AS count", ...agg.text].join(", ")} ${fromWhere(p, s, p.period)} GROUP BY 1 ORDER BY 1`,
      s,
    };
  }
  let rows: { text: string; s: Statement } | undefined;
  if (p.rows > 0) {
    const s = new Statement();
    const cols = t.fields.map((f) => ident(f.name)).join(", ");
    rows = {
      text: `SELECT ${cols} ${fromWhere(p, s, p.period)} ORDER BY ${orderOf(t)} LIMIT ${p.rows}`,
      s,
    };
  }
  return { summary: { text: summaryText, s: summary }, groups, rows, agg };
}

/**
 * The conditions of the matched values, by field ID, at most one per word (04-contract §10 `lookup`
 * «Words are matched against four things»): a word that matched values of one field only gives that field's values; a word that
 * matched values of two or more fields, or that also matched the table's name or an alias of it,
 * gives none (it still scored and qualified the table). A `text` value covering several words of
 * `about` counts as matched by each of them, and gives no condition if any of them gives none.
 * Values of one field from different words make one `IN`.
 */
export function conditionsOf(matched: readonly WordMatch[]): Map<string, Set<string>> {
  const isValue = (x: WordMatch): x is WordMatch & { field: string; value: string } =>
    (x.kind === "enum_value" || x.kind === "text_value") &&
    x.field !== undefined &&
    x.value !== undefined;
  const wordsOf = (x: WordMatch) => x.covers ?? [x.term];
  const byWord = new Map<string, WordMatch[]>();
  for (const x of matched) for (const w of wordsOf(x)) byWord.set(w, [...(byWord.get(w) ?? []), x]);
  // The field each word gives its condition on; none when it gives none.
  const fieldOf = new Map<string, string | undefined>();
  for (const [w, ms] of byWord) {
    const values = ms.filter(isValue);
    const [first] = values;
    const gives =
      first !== undefined &&
      !ms.some((x) => x.kind === "table" || x.kind === "table_alias") &&
      values.every((x) => x.field === first.field);
    fieldOf.set(w, gives ? first.field : undefined);
  }
  const out = new Map<string, Set<string>>();
  for (const x of matched) {
    if (!isValue(x) || !wordsOf(x).every((w) => fieldOf.get(w) === x.field)) continue;
    const set = out.get(x.field) ?? new Set<string>();
    set.add(x.value);
    out.set(x.field, set);
  }
  return out;
}

/** The latest first; ties by the row's or entity's ID (04-contract §10 `lookup` «The answer»). */
function orderOf(t: CompiledTable): string {
  if (t.kind === "derived") {
    const key = t.rule.scope.kind === "group" ? t.rule.scope.key : [];
    const names = key.map((id) => ident(fieldName(t, id))).filter((n) => n !== "");
    return names.length > 0 ? names.join(", ") : "1";
  }
  if (t.time.type === "state") return "valid_from DESC, entity_id";
  const ef = eventField(t);
  // A linked table's rows have no IDs (11-restricted-sql «System columns»), and the provider's order has no
  // column: by its occurrence time descending, else by its first field ascending (the first
  // column, the rows statement selecting every field in schema order); ties in no defined order.
  if (t.kind === "linked") return ef !== undefined ? `${ident(ef.name)} DESC` : "1";
  if (ef !== undefined) return `${ident(ef.name)} DESC, row_id`;
  // A timeless table: its rows' IDs are given in the order they were made.
  return "row_id DESC";
}

// --- running them -------------------------------------------------------------------------------

interface Ran {
  readonly result: SqlReadResult;
  readonly entry: ReadEntry;
}

const num = (v: unknown) => (typeof v === "number" ? v : Number(v));
const dec = (v: unknown) => (v === null || v === undefined ? undefined : String(v));

function fieldSummaries(
  fields: readonly CompiledField[],
  names: readonly string[][],
  columns: SqlReadResult["columns"],
  row: readonly unknown[],
): LookupFieldSummaryOut[] {
  const at = (n: string) => row[columns.findIndex((c) => c.name === n)];
  return fields.map((f, i) => {
    const [s, a, mi, ma] = names[i] as [string, string, string, string];
    const unit = unitOf(f);
    const out: Record<string, string> = {};
    for (const [k, n] of [
      ["sum", s],
      ["avg", a],
      ["min", mi],
      ["max", ma],
    ] as const) {
      const v = dec(at(n));
      if (v !== undefined) out[k] = v;
    }
    return { field: f.name, ...(unit !== undefined ? { unit } : {}), ...out };
  });
}

/** What was decided before anything runs: the table, the period, the statements. */
interface Planned {
  readonly a: Asked;
  readonly chosen: { readonly at: At; readonly matched: readonly WordMatch[] };
  readonly zone: string;
  readonly period: Period | undefined;
  readonly fields: readonly CompiledField[];
  readonly summed: readonly CompiledField[];
  readonly filters: Plan["filters"];
  readonly isEvent: boolean;
  readonly applied: boolean;
  readonly warnings: ReadWarning[];
  readonly ef: CompiledField | undefined;
  readonly plan: Plan;
  readonly st: ReturnType<typeof statements>;
}

/** The answer when no table is taken (`ambiguous`, `no_match`), or what to run. */
async function planOf(tx: ReadTx, input: LookupInput): Promise<LookupOutput | Planned> {
  refuseFieldLevel(input.visibility);
  const a = asked(input.params, input.task);
  // A period in no form is refused before the words are matched, whatever they come to: its form
  // does not depend on the day (the table's zone, known only once it is taken, sets only the day).
  if (
    a.period !== undefined &&
    parsePeriod(a.period, dateInZone(Date.parse(input.now), "UTC")) === undefined
  )
    throw periodError();
  const visible = await visibleSlots(tx, input.visibility);
  const tables: At[] = visible.flatMap((s) =>
    s.tables.map((table) => ({ slot: s.name, table, visible: s })),
  );

  // The table: named, or matched by the words.
  let chosen: { at: At; matched: readonly WordMatch[] } | undefined;
  const direct = named(a.about, visible);
  if (direct !== undefined) chosen = { at: direct, matched: [] };
  else {
    // The counted `text` fields' values in the latest rows, by the rule of `catalog`'s hints
    // (./hints.ts): read without versions, so nothing is recorded for them, matched or not.
    const withTexts: At[] = [];
    const stamps = await hintStamps(
      tx,
      visible.map((s) => s.slot),
    );
    for (const at of tables) {
      const texts = (await countedValues(tx, at.table, at.visible, input.now, stamps))
        .filter((f) => f.type === "text")
        .map((f) => ({ field: f.field, values: [...f.values.keys()] }));
      withTexts.push(texts.length > 0 ? { ...at, texts } : at);
    }
    const m = match(a.about, withTexts);
    if (m.status === "ambiguous") {
      // Its candidates can show a `text` value taken from rows, so it is recorded as `catalog` is
      // (data-model «What shape a read record keeps»): one entry, the opaque IDs of the candidate tables and their
      // slots; no row versions. A read record's operation has no `lookup` (its statements are `sql`).
      // With the slot when every candidate is in one (03-data-model «Read record»: a whole slot's
      // deletion takes a read of that slot only, by its record's slot), as `catalog` records one.
      const tiedSlots = [...new Map(m.tied.map((x) => [x.at.visible.slot, x.at.visible])).values()];
      const one = tiedSlots.length === 1 ? tiedSlots[0] : undefined;
      const entry: ReadEntry = {
        read: input.newRead(),
        actor: input.actor,
        task: a.task,
        at: input.now,
        pos: (await logPosition(tx)) as never,
        operation: "catalog",
        ...(one !== undefined ? { slot: one.slot, sv: one.sv } : {}),
        shape: canonicalize({
          slots: tiedSlots.map((x) => x.slot as string).sort(),
          tables: m.tied.map((x) => x.at.table.id as string).sort(),
        }),
        rows: [],
        coarse: [],
        lastRead: [],
      };
      return {
        result: { status: "ambiguous", candidates: m.tied.map(candidateOf) },
        entries: [entry],
      };
    }
    if (m.status === "no_match") {
      if (m.closest.length > 0)
        return { result: { status: "no_match", closest: m.closest.map(candidateOf) }, entries: [] };
      const slots = [...visible].sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
      return {
        result: {
          status: "no_match",
          closest: [],
          slots: slots.slice(0, MAX_SLOTS).map((s) => ({
            slot: s.name,
            ...(s.compiled.description !== undefined
              ? { description: s.compiled.description }
              : {}),
            tables: s.tables.map((t) => `${s.name}.${t.name}`),
          })),
          ...(slots.length > MAX_SLOTS ? { slots_omitted: slots.length - MAX_SLOTS } : {}),
        },
        entries: [],
      };
    }
    chosen = { at: m.best.at, matched: m.best.matched };
  }
  const { at } = chosen;
  const t = at.table;
  const zone = at.visible.timezone;
  const today = dateInZone(Date.parse(input.now), zone);
  let period: Period | undefined;
  if (a.period !== undefined) {
    period = parsePeriod(a.period, today);
    if (period === undefined) throw periodError();
  }

  // What was asked of it: the matched fields, the conditions of the matched values.
  const askedIds = new Set(
    chosen.matched
      .filter((x) => x.kind === "field" || x.kind === "field_alias")
      .map((x) => x.field),
  );
  const valuesOf = conditionsOf(chosen.matched);
  const filters = t.fields.flatMap((f) => {
    const vs = valuesOf.get(f.id);
    if (vs === undefined) return [];
    const declared = "values" in f ? (f.values as readonly string[]) : [...vs];
    return [{ field: f, values: declared.filter((v) => vs.has(v)) }];
  });
  const askedFields = t.fields.filter((f) => askedIds.has(f.id));
  const isEvent = t.kind !== "derived" && t.time.type === "event";
  // No field matched: the numeric fields summarised, which only an event table has (04-contract-types
  // §4.10 `LookupAnswered.fields`); none on another table.
  const fields =
    askedFields.length > 0
      ? askedFields
      : isEvent
        ? t.fields.filter((f) => NUMERIC.has(f.type)).slice(0, MAX_SUMMARY_FIELDS)
        : [];
  // Sums only on event tables (04-contract §10 `lookup` «The answer»).
  const summed = isEvent ? fields.filter((f) => NUMERIC.has(f.type)) : [];
  // A linked table without time is as a timeless one: nothing to apply the period to.
  const applied = t.kind !== "derived" && t.time.type !== "none";
  const warnings: ReadWarning[] = [];
  if (period !== undefined && !applied)
    warnings.push({ code: "period_not_applied", table: fullName(at) });
  const ef = eventField(t);
  const groupable = ef !== undefined && ef.type === "date";
  if (a.groupBy !== undefined && !groupable) {
    warnings.push({
      code: "group_by_unavailable",
      table: fullName(at),
      ...(ef !== undefined ? { field: ef.name } : {}),
    });
  }
  const plan: Plan = {
    at,
    filters,
    fields,
    summed,
    ...(period !== undefined && applied ? { period } : {}),
    ...(a.groupBy !== undefined ? { groupBy: a.groupBy } : {}),
    rows: a.rows,
  };
  const st = statements(plan, groupable);
  return {
    a,
    chosen,
    zone,
    period,
    fields,
    summed,
    filters,
    isEvent,
    applied,
    warnings,
    ef,
    plan,
    st,
  };
}

/**
 * The summary statement when the table taken can read a linked one (a linked table, or a derived
 * table, whose rule may be computed at read from one): what `sql` names the linked tables by, to
 * fetch them before the read transaction runs it (ops/read.ts `lookup`). The other statements read
 * the same table, so the same linked tables.
 */
export async function lookupLinkedStatement(
  tx: ReadTx,
  input: LookupInput,
): Promise<{ readonly sql: string; readonly params: readonly unknown[] } | undefined> {
  const p = await planOf(tx, input);
  if ("result" in p || p.chosen.at.table.kind === "base") return undefined;
  return { sql: p.st.summary.text, params: p.st.summary.s.params };
}

export async function lookupInTx(tx: ReadTx, input: LookupInput): Promise<LookupOutput> {
  const planned = await planOf(tx, input);
  if ("result" in planned) return planned;
  const {
    a,
    chosen,
    zone,
    period,
    fields,
    summed,
    filters,
    isEvent,
    applied,
    warnings,
    ef,
    plan,
    st,
  } = planned;
  const { at } = chosen;
  const t = at.table;

  // Each through `sql`, each under `sql`'s time limit (04-contract §10 `lookup` «The answer»): the
  // kernel reads no clock of its own here (K7), `sql` keeps the time of each.
  const entries: ReadEntry[] = [];
  const run = async (text: string, params: readonly unknown[], maxRows: number): Promise<Ran> => {
    const timeoutMs = input.timeoutMs;
    const out = await sqlInTx(tx, {
      actor: input.actor,
      task: a.task,
      now: input.now,
      visibility: input.visibility,
      params: { sql: text, params, max_rows: maxRows },
      read: input.newRead(),
      ...(input.readsUnrecorded === true ? { readsUnrecorded: true as const } : {}),
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      ...(input.clock !== undefined ? { clock: input.clock } : {}),
      ...(input.onDatabaseError !== undefined ? { onDatabaseError: input.onDatabaseError } : {}),
      ...(input.linked !== undefined ? { linked: input.linked } : {}),
      ...(input.reader !== undefined ? { reader: input.reader } : {}),
    });
    entries.push(out.entry);
    return out;
  };

  const summary = await run(st.summary.text, st.summary.s.params, 1);
  const first = summary.result.rows[0] ?? [];
  const count = num(first[0]);
  const groups =
    st.groups === undefined ? undefined : await run(st.groups.text, st.groups.s.params, MAX_GROUPS);
  const rows =
    st.rows === undefined ? undefined : await run(st.rows.text, st.rows.s.params, a.rows);

  // Nothing in the period: when the latest record is.
  let latest: string | undefined;
  let latestQuery: { text: string; s: Statement } | undefined;
  // Not on a linked table: it would ask its provider for rows outside the period.
  if (count === 0 && plan.period !== undefined && t.kind !== "linked") {
    const s = new Statement();
    const noPeriod = { ...plan };
    delete (noPeriod as { period?: Period }).period;
    let text: string | undefined;
    if (t.kind === "base" && t.time.type === "state") {
      const [lo, hi] =
        t.time.granularity === "date"
          ? ["0001-01-01", "9999-12-31"]
          : ["0001-01-01T00:00:00Z", "9999-12-31T00:00:00Z"];
      const fw = fromWhere(noPeriod, s, undefined).replace(
        /^FROM (\S+\.\S+)/,
        (_, x: string) => `FROM ${x} FOR VALID_TIME FROM ${s.param(lo)} TO ${s.param(hi)}`,
      );
      text = `SELECT max(valid_from) AS latest ${fw}`;
    } else if (ef !== undefined) {
      text = `SELECT max(${ident(ef.name)}) AS latest ${fromWhere(noPeriod, s, undefined)}`;
    }
    if (text !== undefined) {
      latestQuery = { text, s };
      const r = await run(text, s.params, 1);
      latest = dec(r.result.rows[0]?.[0]);
    }
  }

  const time: Extract<LookupReadResult, { status: "answered" }>["time"] =
    t.kind === "derived"
      ? { type: "derived" }
      : t.time.type === "event"
        ? { type: "event", field: ef?.name ?? "" }
        : t.time.type === "state"
          ? { type: "state", granularity: t.time.granularity }
          : { type: "none" };
  const stmtWarnings = [summary, groups, rows].flatMap(
    (r) => (r?.result.warnings ?? []) as ReadWarning[],
  );
  const allWarnings = [
    ...new Map([...stmtWarnings, ...warnings].map((w) => [JSON.stringify(w), w])).values(),
  ];
  const summaryFields =
    isEvent && fields.length > 0
      ? summed.length > 0
        ? fieldSummaries(summed, st.agg.names, summary.result.columns, first)
        : undefined
      : undefined;
  const result: LookupReadResult = {
    status: "answered",
    table: fullName(at),
    time,
    fields: fields.map((f) => f.name),
    filters: filters.map((f) => ({ field: f.field.name, values: f.values })),
    matched: matchedOut(at, chosen.matched),
    ...(period !== undefined
      ? { period: { from: period.from, to: period.to, timezone: zone, applied } }
      : {}),
    summary: { count, ...(summaryFields !== undefined ? { fields: summaryFields } : {}) },
    ...(groups !== undefined
      ? {
          ...(groups.result.next_position !== undefined || groups.result.truncated !== undefined
            ? { groups_truncated: true as const }
            : {}),
          groups: groups.result.rows.map((r) => ({
            from: String(r[0]),
            count: num(r[1]),
            ...(summed.length > 0
              ? {
                  fields: fieldSummaries(summed, st.agg.names, groups.result.columns, r),
                }
              : {}),
          })),
        }
      : {}),
    ...(rows !== undefined
      ? { rows: { columns: rows.result.columns, rows: rows.result.rows } }
      : {}),
    ...(latest !== undefined ? { latest } : {}),
    sv: summary.result.sv,
    ...(summary.result.marks_summary !== undefined
      ? { marks_summary: summary.result.marks_summary }
      : {}),
    ...(summary.result.linked !== undefined ? { linked: summary.result.linked } : {}),
    queries: {
      summary: { sql: st.summary.text, params: st.summary.s.params },
      ...(st.groups !== undefined
        ? { groups: { sql: st.groups.text, params: st.groups.s.params } }
        : {}),
      ...(st.rows !== undefined ? { rows: { sql: st.rows.text, params: st.rows.s.params } } : {}),
      ...(latestQuery !== undefined
        ? { latest: { sql: latestQuery.text, params: latestQuery.s.params } }
        : {}),
    },
    ...(allWarnings.length > 0 ? { warnings: allWarnings } : {}),
  };
  return { result: result, entries };
}
