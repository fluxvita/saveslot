// Steps 7 and 8 of 11-restricted-sql.md «Processing steps» for a `sql` query: the bound tree (./sql-bind.ts)
// rewritten to what is executed, and printed. Nothing of the caller's text is here: the tree is the
// analysis's, printed by ./sql-print.ts with the hooks below, so everything in the text is either
// what the tree holds or what this file puts there.
//
// What this file puts there:
//
// - A table reference becomes a subquery that exposes the table's logical columns under their
//   logical names, over the current version's physical table, with the revoked rows left out (an
//   event or timeless table), or over the segments of a state table as a reader sees them (adjacent
//   same-valued segments merged, ../../store/segments.ts) cut to the time condition. The printed
//   `"t<n>"."<name>"` is therefore a column of that subquery, never a function applied to a row; a
//   physical column the caller cannot see (the revoked flag, the version columns, a zoned
//   date-time's zone) is not in the subquery at all.
// - A parameter, `saveslot_now()`, `saveslot_today()` and each time operand become the call's
//   values, passed as parameters of the statement and cast to the type the analysis gave them: the
//   text holds no value of the caller's.
// - A zoned date-time column compared with a date or a local date-time (11 «Time») becomes a
//   comparison with the instants they stand for in the column's slot time zone, and saveslot_now()
//   moved by an interval the instant it is: each worked out here, by saveslot, from the call's
//   values (../../time/zone.ts), and passed as a parameter; none is worked out in the database.
// - The divisor of `/`, `%` and `mod()` is `NULLIF(divisor, 0)`: a division by zero is NULL.
// - The output columns of the top-level query are `c1 … cN`: the names the caller sees are the
//   result's column descriptions, the text does not depend on them (and two columns may share one).
//
// Run in the session as it is fixed for a `sql` call: `search_path` is `pg_catalog`, so the physical
// tables are written with their schema, and functions are found where the whitelist has them.
//
// The read record is worked out from the same tree: for each base table the statement that gives the
// rows it reads, from the FROM and WHERE of its own level (a superset of the rows read: grouping,
// HAVING, ORDER BY, DISTINCT and LIMIT are left out), and whether that level can run alone.

import type {
  CompiledBaseTable,
  CompiledDerivedTable,
  CompiledLinkedTable,
  CompiledSchema,
  CompiledTable,
  SlotId,
} from "@fluxvita/saveslot-contract-core";
import { column } from "../../store/layout.ts";
import type { SqlValue } from "../../store/ports.ts";
import { mergedSegments } from "../../store/segments.ts";
import { children as childrenOf } from "./analyze.ts";
import { computedAtRead } from "./at-read.ts";
import { evaluateRule } from "./evaluate.ts";
import type {
  CallDate,
  CallValue,
  Expr,
  FromItem,
  NowStep,
  Query,
  SelectBody,
  TableRef,
  TimeClause,
  TimeOperand,
} from "./ir.ts";
import type { SqlAnalysis, SqlSlot } from "./sql-analyze.ts";
import { type PrintHooks, printExpr, printQuery, quoteIdent } from "./sql-print.ts";
import { type Walk, walkExpr, walkFrom, walkQuery } from "./sql-walk.ts";

/** A feature this version of the kernel does not have: an internal error to the caller. */
export class SqlNotImplemented extends Error {
  override readonly name = "SqlNotImplemented";
}

/** A value the call gave makes the query unanswerable (an interval that does not run forward). */
export class SqlRuntime extends Error {
  override readonly name = "SqlRuntime";
}

/** The business time of one state table reference, as it is read. */
export type TimeRead =
  | { readonly at: string }
  | { readonly during: readonly [string, string | null] };

/** What the call decides: the values the text is given, and how time is read in the call's zone. */
export interface SqlCall {
  /** The value of `$n`, converted to the type the analysis inferred for it. */
  readonly param: (n: number) => SqlValue;
  /** The entry instant, or `at`: `saveslot_now()`. */
  readonly now: string;
  /** The day of the evaluation instant in a zone: `saveslot_today()`. */
  readonly today: (zone: string) => string;
  /**
   * The value of a clause's operand for a table by `granularity`, in the table's slot's zone: a
   * date, or an instant. Throws what the call refuses.
   */
  readonly operand: (o: TimeOperand, granularity: "date" | "instant", zone: string) => string;
  /** The point a state table is read at when it has no clause: the evaluation instant, or its day. */
  readonly current: (granularity: "date" | "instant", zone: string) => string;
  /**
   * A date the call fixes (11 «Time»): a literal, `$n` or saveslot_today() in `zone`, moved by
   * whole days or months (a month end clamps). Throws what the call refuses.
   */
  readonly date: (d: CallDate, zone: string) => string;
  /** The first instant of a day in a zone, and the first of the day after. */
  readonly dayBounds: (date: string, zone: string) => readonly [string, string];
  /**
   * The instant a local date-time names in a zone: a time skipped by a forward transition later by
   * the length of the gap, one that occurs twice the earlier.
   */
  readonly local: (text: string, zone: string) => string;
  /** saveslot_now() moved: hours exactly, days as calendar days in `zone`, the wall-clock time kept. */
  readonly nowMoved: (steps: readonly NowStep[], zone: string) => string;
}

/** What the caller is told of an expression read as another form (04-contract-types §7 `Warning`). */
export interface SqlRewrittenWarning {
  readonly code: "sql_rewritten";
  readonly from: string;
  readonly to: string;
  readonly line?: number;
}

export interface Statement {
  readonly text: string;
  readonly params: readonly SqlValue[];
}

/** What is read of one base table (or stored derived table) of one slot. */
export interface TableRead {
  readonly slot: SlotId;
  readonly slotName: string;
  readonly table: CompiledTable;
  /**
   * For each reference to it in the query: the statement that gives the identities of the rows it
   * reads (a row's or an entity's ID, a derived row's partition), or undefined where its level
   * cannot run alone (a subquery that reads the outer query's columns, a level that reads a
   * common table expression no statement can carry): then the whole table is recorded.
   */
  readonly refs: readonly (Statement | undefined)[];
}

export interface Rewritten {
  readonly main: Statement;
  readonly tables: readonly TableRead[];
  /** The physical tables the statements name, as they were printed: what a role has to be let read. */
  readonly physical: readonly string[];
  /** The time conditions of the state table references, in the order printed. */
  readonly times: readonly { readonly slot: SlotId; readonly read: TimeRead }[];
  /** One for each expression read as another form, in the order of the text. */
  readonly warnings: readonly SqlRewrittenWarning[];
}

export interface RewriteInput {
  readonly analysis: SqlAnalysis;
  readonly slots: readonly SqlSlot[];
  readonly call: SqlCall;
  /**
   * The rows fetched for each linked table the statement reads (04-contract «Reading linked tables»), by
   * table ID: each row by field ID, as a column of its type holds the value (a quantity's number, a
   * zoned date-time's instant).
   */
  readonly linked?: ReadonlyMap<string, readonly Readonly<Record<string, unknown>>[]>;
  /**
   * A linked table fetched over more than its default window (read/sql.ts): the window its direct
   * references with no time clause keep, by table ID; instants, or on a table whose event time is
   * a `date`, the slot's dates.
   */
  readonly linkedWindows?: ReadonlyMap<string, { readonly from: string; readonly to: string }>;
}

/** Most identities the read record keeps of a table's rows: one more than the threshold says. */
export const IDENTITY_CAP = 1001;

const TABLE_ID = /^t[1-9][0-9]{0,8}$/;
const ALIAS = /^[tc][1-9][0-9]{0,8}$/;

const fold = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());

/** A statement's parameters, numbered as they are first used. */
class Book {
  readonly list: SqlValue[] = [];
  /** `CAST($n AS type)`. */
  add(
    v: SqlValue,
    type:
      | "bigint"
      | "numeric"
      | "text"
      | "boolean"
      | "date"
      | "timestamptz"
      | "timestamp"
      | "jsonb",
  ): string {
    this.list.push(v);
    return `CAST($${this.list.length} AS ${type})`;
  }
  readonly #once = new Map<string, string>();
  /** One parameter however many times it is used, by `key`: a linked table's rows, passed once. */
  once(key: string, v: () => SqlValue, type: "jsonb"): string {
    const had = this.#once.get(key);
    if (had !== undefined) return had;
    const made = this.add(v(), type);
    this.#once.set(key, made);
    return made;
  }
}

/** The type a parameter is cast to. */
const castOf = (
  t: string,
): "bigint" | "numeric" | "text" | "boolean" | "date" | "timestamptz" | "timestamp" => {
  switch (t) {
    case "bigint":
    case "numeric":
    case "text":
    case "boolean":
    case "date":
    case "timestamptz":
    case "timestamp":
      return t;
    default:
      throw new Error(`not a parameter type: ${t}`);
  }
};

/** The divisor guarded: a division by zero is NULL, as the spec says (11 «Processing steps» 7). */
function guardDivisor(done: WeakSet<Expr>) {
  return (e: Expr): Expr | undefined => {
    if (done.has(e)) return undefined;
    const zero = (loc: number): Expr => ({ k: "int", text: "0", loc });
    let out: Expr | undefined;
    if (e.k === "op" && (e.op === "/" || e.op === "%") && e.args.length === 2) {
      const [a, b] = e.args as [Expr, Expr];
      out = { ...e, args: [a, { k: "nullif", l: b, r: zero(b.loc), loc: b.loc }] };
    } else if (e.k === "func" && e.name === "mod" && e.args.length === 2) {
      const [a, b] = e.args as [Expr, Expr];
      out = { ...e, args: [a, { k: "nullif", l: b, r: zero(b.loc), loc: b.loc }] };
    }
    if (out !== undefined) done.add(out);
    return out;
  };
}

/** The top-level query with its output columns named `c1 … cN` (the select's own objects are shared). */
function positional(q: Query): Query {
  const b = q.body;
  if (b.k === "select") {
    return {
      ...q,
      body: {
        ...b,
        targets: b.targets.map((t, i) => ("star" in t ? t : { ...t, name: `c${i + 1}` })),
      },
    };
  }
  return { ...q, body: { ...b, left: positional(b.left), right: positional(b.right) } };
}

/** The ID column a table's identity statement reads. */
function identityOf(t: CompiledTable): string {
  if (t.kind === "derived") {
    // A name no field has: the derived table's partition is not a column the caller can name.
    const taken = new Set(t.fields.map((f) => fold(f.name)));
    let n = "partition_id";
    while (taken.has(n)) n += "_";
    return n;
  }
  return t.time.type === "state" ? "entity_id" : "row_id";
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function rewriteSql(input: RewriteInput): Rewritten {
  const { analysis, call } = input;
  const slotOf = new Map(input.slots.map((s) => [s.slot as string, s]));
  // The query's one time zone, where a day is taken without a column's (saveslot_today()): the
  // analysis has refused a query whose slots differ in it.
  const [queryZone = "UTC"] = new Set(
    [...analysis.slots.keys()].map((id) => slotOf.get(id)?.timezone ?? "UTC"),
  );

  /** A bound of a zoned comparison: an instant, or the two instants a day runs between. */
  type Bound =
    | { readonly day: true; readonly date: string; readonly lo: Expr; readonly hi: Expr }
    | { readonly day: false; readonly at: Expr; readonly given: boolean };
  const instant = (text: string, loc: number): Expr => ({
    k: "at_call",
    v: { k: "instant", text },
    loc,
  });
  const boundOf = (v: CallValue, zone: string, loc: number): Bound => {
    const day = (date: string): Bound => {
      const [lo, hi] = call.dayBounds(date, zone);
      return { day: true, date, lo: instant(lo, loc), hi: instant(hi, loc) };
    };
    switch (v.k) {
      case "date":
        return day(call.date(v.date, queryZone));
      case "param": {
        // A date or an instant, by the value (the analysis typed it timestamptz that takes a date).
        const x = call.param(v.n);
        if (typeof x === "string" && DATE.test(x)) return day(x);
        return { day: false, at: { k: "param", n: v.n, loc }, given: true };
      }
      case "local":
        return { day: false, at: instant(call.local(v.text, zone), loc), given: false };
      case "instant":
        return { day: false, at: { k: "str", value: v.text, loc }, given: true };
      case "expr":
        return { day: false, at: v.e, given: true };
    }
  };

  /** A zoned comparison as the comparisons with instants it stands for (11 «Time»). */
  const zonedExpansion = (e: Expr & { k: "zoned_cmp" }): { expr: Expr; read: boolean } => {
    const loc = e.loc;
    const cmp = (op: string, at: Expr): Expr => ({ k: "op", op, args: [e.arg, at], loc });
    const bounds = e.values.map((v) => boundOf(v, e.zone, loc));
    // Read as another form only where a value was a date or a local date-time.
    const read = bounds.some((b) => b.day || !b.given);
    const [b0, b1] = bounds as [Bound, Bound | undefined];
    const lower = (b: Bound): Expr => (b.day ? cmp(">=", b.lo) : cmp(">=", b.at));
    const upper = (b: Bound): Expr => (b.day ? cmp("<", b.hi) : cmp("<=", b.at));
    switch (e.op) {
      case "between":
      case "not_between": {
        const both: Expr = { k: "and", args: [lower(b0), upper(b1 as Bound)], loc };
        return { expr: e.op === "between" ? both : { k: "not", arg: both, loc }, read };
      }
      case "=":
        return {
          expr: b0.day
            ? { k: "and", args: [cmp(">=", b0.lo), cmp("<", b0.hi)], loc }
            : cmp("=", b0.at),
          read,
        };
      case "<>":
        return {
          expr: b0.day
            ? { k: "or", args: [cmp("<", b0.lo), cmp(">=", b0.hi)], loc }
            : cmp("<>", b0.at),
          read,
        };
      case "<":
        return { expr: cmp("<", b0.day ? b0.lo : b0.at), read };
      case "<=":
        return { expr: b0.day ? cmp("<", b0.hi) : cmp("<=", b0.at), read };
      case ">":
        return { expr: b0.day ? cmp(">=", b0.hi) : cmp(">", b0.at), read };
      case ">=":
        return { expr: cmp(">=", b0.day ? b0.lo : b0.at), read };
    }
  };
  const physical = new Set<string>();
  const times = new Map<TableRef, { slot: SlotId; read: TimeRead }>();
  const tablesRead = new Map<string, { slot: SlotId; slotName: string; table: CompiledTable }>();

  const paramTypes = analysis.params;
  const typeOfParam = (n: number) => {
    const t = paramTypes.get(n);
    if (t === undefined) throw new Error(`no type for $${n}`);
    return castOf(t.t);
  };

  /** The subquery a table reference stands for. */
  function tableText(f: TableRef, book: Book, withIdentity: boolean): string {
    const rt = analysis.tables.get(f);
    if (rt === undefined) {
      // A reference to a common table expression of the tree.
      if (
        f.slot !== undefined ||
        f.time !== undefined ||
        !ALIAS.test(f.table) ||
        f.alias === undefined
      )
        throw new Error("a table reference that is neither a table nor a CTE");
      return `${quoteIdent(f.table)} AS ${quoteIdent(f.alias)}`;
    }
    if (f.alias === undefined || !ALIAS.test(f.alias)) throw new Error("a table without its alias");
    const slot = slotOf.get(rt.slot);
    const table = slot?.tables.find((t) => t.id === rt.table);
    if (slot === undefined || table === undefined) throw new Error("a table the call cannot see");
    if (table.kind === "linked")
      return `(${linkedText(table, f, slot, book)}) AS ${quoteIdent(f.alias)}`;
    tablesRead.set(`${slot.slot}/${table.id}`, {
      slot: slot.slot as SlotId,
      slotName: slot.name,
      table,
    });
    const inner =
      table.kind === "derived"
        ? derivedText(table, f, slot, book, withIdentity)
        : baseText(table, f, slot, book);
    return `(${inner}) AS ${quoteIdent(f.alias)}`;
  }

  /**
   * A linked table: the rows fetched for it, a parameter row set of the compiled types, as if a
   * table that exists for this statement only; nothing physical, no identity (its rows have none).
   * The rows were fetched once for every reference to the table, over the union of their ranges:
   * a reference with `FOR VALID_TIME FROM … TO …` keeps the rows in its own range.
   */
  function linkedText(t: CompiledLinkedTable, f: TableRef, slot: SqlSlot, book: Book): string {
    const rows = input.linked?.get(t.id);
    if (rows === undefined) throw new Error(`no rows fetched for linked table ${t.id}`);
    const cols = t.fields.map((x) => {
      if (!/^f[1-9][0-9]{0,8}$/.test(x.id))
        throw new Error(`not a field ID: ${JSON.stringify(x.id)}`);
      return x;
    });
    const held = (type: string) =>
      type === "integer"
        ? "bigint"
        : type === "decimal" || type === "quantity"
          ? "numeric"
          : type === "boolean"
            ? "boolean"
            : type === "date"
              ? "date"
              : type === "zoned_datetime"
                ? "timestamptz"
                : "text";
    // One parameter for the table's rows, whatever the number of its references: up to the
    // statement's 16 MiB, not that many times over.
    const data = book.once(`linked ${t.id}`, () => JSON.stringify(rows), "jsonb");
    const text = `SELECT ${cols.map((x) => `"f_${x.id}" AS ${quoteIdent(x.name)}`).join(", ")} FROM jsonb_to_recordset(${data}) AS "x"(${cols.map((x) => `"f_${x.id}" ${held(x.type)}`).join(", ")})`;
    const clause = f.time;
    if (t.time.type !== "event") return text;
    const timeField = t.time.field;
    const byDay = t.fields.find((x) => x.id === timeField)?.type === "date";
    if (clause === undefined || clause.k !== "during") {
      // Fetched over more than its default window (whole for a rule, or with another reference's
      // range): a reference with no time clause keeps its default window, on a table by day its
      // ends given as the slot's dates.
      const w = input.linkedWindows?.get(t.id);
      if (w === undefined || clause !== undefined) return text;
      // The range read, recorded as a time clause's would be (04-contract «Reading linked tables»).
      times.set(f, { slot: slot.slot as SlotId, read: { during: [w.from, w.to] } });
      const col = `"f_${timeField}"`;
      const type = byDay ? "date" : "timestamptz";
      return `${text} WHERE ${col} >= ${book.add(w.from, type)} AND ${col} < ${book.add(w.to, type)}`;
    }
    const g = byDay ? "date" : "instant";
    const a = call.operand(clause.from, g, slot.timezone);
    const b = call.operand(clause.to, g, slot.timezone);
    if (!(a < b))
      throw new SqlRuntime("FOR VALID_TIME FROM … TO …: the interval does not run forward");
    times.set(f, { slot: slot.slot as SlotId, read: { during: [a, b] } });
    const type = byDay ? "date" : "timestamptz";
    const col = `"f_${timeField}"`;
    return `${text} WHERE ${col} >= ${book.add(a, type)} AND ${col} < ${book.add(b, type)}`;
  }

  /**
   * A derived table computed when read: its rule as a subquery, evaluated at the call's instant
   * (`saveslot_today()` in the table's slot's zone), its values rounded as a stored row holds
   * them. A state table the rule reads is read at that instant: its time condition is recorded.
   */
  function computedText(t: CompiledDerivedTable, f: TableRef, slot: SqlSlot, book: Book): string {
    const schema = { name: slot.name, tables: slot.tables } as unknown as CompiledSchema;
    const today = call.today(slot.timezone);
    const e = evaluateRule(schema, t.id, {
      now: call.now,
      today,
      ...(input.linked !== undefined ? { linked: input.linked } : {}),
    });
    const rows = e.rowsText((v, type) => book.add(v, type));
    for (const d of t.rule.depends_on) {
      const b = slot.tables.find((x) => x.id === d.table);
      if (b?.kind === "base") physical.add(b.physical.table);
      if (b?.kind === "base" && b.time.type === "state") {
        times.set(f, {
          slot: slot.slot as SlotId,
          read: { at: b.time.granularity === "date" ? today : call.now },
        });
      }
    }
    const cols = t.fields.map((x) => {
      if (!/^f[1-9][0-9]{0,8}$/.test(x.id))
        throw new Error(`not a field ID: ${JSON.stringify(x.id)}`);
      return `"${x.id}" AS ${quoteIdent(x.name)}`;
    });
    return `SELECT ${cols.join(", ")} FROM (${rows}) AS "x"`;
  }

  function derivedText(
    t: CompiledDerivedTable,
    f: TableRef,
    slot: SqlSlot,
    book: Book,
    withIdentity: boolean,
  ): string {
    // Its reads are recorded on the base tables it reads, as a whole: no identity statement.
    if (computedAtRead(t)) return computedText(t, f, slot, book);
    const name = t.physical.table;
    if (!TABLE_ID.test(t.id) || !new RegExp(`^d_${t.id}_v[1-9][0-9]{0,8}$`).test(name))
      throw new Error(`not a physical table name: ${JSON.stringify(name)}`);
    const cols = t.fields.map((f) => {
      if (!/^f[1-9][0-9]{0,8}$/.test(f.id))
        throw new Error(`not a field ID: ${JSON.stringify(f.id)}`);
      return `"f_${f.id}" AS ${quoteIdent(f.name)}`;
    });
    physical.add(name);
    if (withIdentity) cols.unshift(`"partition_id" AS ${quoteIdent(identityOf(t))}`);
    return `SELECT ${cols.join(", ")} FROM "public"."${name}"`;
  }

  function baseText(t: CompiledBaseTable, f: TableRef, slot: SqlSlot, book: Book): string {
    const name = t.physical.table;
    if (!TABLE_ID.test(t.id) || !new RegExp(`^t_${t.id}_v[1-9][0-9]{0,8}$`).test(name))
      throw new Error(`not a physical table name: ${JSON.stringify(name)}`);
    const fields = t.fields.map((x) => `${column(x)} AS ${quoteIdent(x.name)}`);
    const business = `"public"."${name}"`;
    physical.add(name);
    if (t.time.type !== "state") {
      if (f.time !== undefined)
        throw new Error("a time clause on a table that is not a state table");
      return `SELECT ${['"row_id" AS "row_id"', ...fields].join(", ")} FROM ${business} WHERE NOT "revoked"`;
    }
    const g = t.time.granularity;
    const type = g === "date" ? "date" : "timestamptz";
    const point = (v: string) => book.add(v, type);
    const clause: TimeClause | undefined = f.time;
    let cond: string;
    let read: TimeRead;
    if (clause === undefined || clause.k === "as_of") {
      const p =
        clause === undefined
          ? call.current(g, slot.timezone)
          : call.operand(clause.at, g, slot.timezone);
      read = { at: p };
      cond = `"valid_from" <= ${point(p)} AND ("valid_to" IS NULL OR "valid_to" > ${point(p)})`;
    } else {
      const a = call.operand(clause.from, g, slot.timezone);
      const b = call.operand(clause.to, g, slot.timezone);
      if (!(a < b))
        throw new SqlRuntime("FOR VALID_TIME FROM … TO …: the interval does not run forward");
      read = { during: [a, b] };
      cond = `"valid_from" < ${point(b)} AND ("valid_to" IS NULL OR "valid_to" > ${point(a)})`;
    }
    times.set(f, { slot: slot.slot as SlotId, read });
    const cols = [
      `"entity_id" AS "entity_id"`,
      `"valid_from" AS "valid_from"`,
      `"valid_to" AS "valid_to"`,
      ...t.fields.map((x) => `${column(x)} AS ${quoteIdent(x.name)}`),
    ];
    return `SELECT ${cols.join(", ")} FROM (${mergedSegments(t, business)}) AS "m" WHERE ${cond}`;
  }

  const hooks = (book: Book, withIdentity: boolean): PrintHooks => {
    const guard = guardDivisor(new WeakSet());
    // An integer sum is numeric in PostgreSQL: cast back to bigint, so that a sum beyond 64 bits is
    // an overflow, a runtime failure of the query (11 «Determinism» 6).
    const cast = new WeakSet<Expr>();
    return {
      table: (f) => tableText(f, book, withIdentity),
      konst: (e) => {
        if (e.k !== "param") return undefined;
        return book.add(call.param(e.n), typeOfParam(e.n));
      },
      func: (e) => {
        if (e.name === "saveslot_now") return book.add(call.now, "timestamptz");
        if (e.name === "saveslot_today") return book.add(call.today(queryZone), "date");
        if (e.name === "saveslot_date") {
          throw new SqlNotImplemented(
            "saveslot_date needs the internal date column, not built yet",
          );
        }
        return undefined;
      },
      atCall: (e) =>
        book.add(
          e.v.k === "instant" ? e.v.text : call.nowMoved(e.v.steps, queryZone),
          "timestamptz",
        ),
      rewrite: (e) => {
        if (e.k === "zoned_cmp") return zonedExpansion(e).expr;
        const g = guard(e);
        if (g !== undefined) return g;
        if (!analysis.widened.has(e) || cast.has(e)) return undefined;
        cast.add(e);
        return { k: "cast", arg: e, to: { t: "bigint" }, loc: e.loc };
      },
    };
  };

  const book = new Book();
  const main: Statement = (() => {
    const text = printQuery(positional(analysis.query), hooks(book, false));
    return { text, params: book.list };
  })();

  // --- the read record ------------------------------------------------------------------------

  /**
   * Whether a level reads a column of a FROM item it does not define: a level that reads the outer
   * query's columns cannot run alone.
   */
  const readsOuter = (s: SelectBody): boolean => {
    const refs = new Set<number>();
    const defs = new Set<number>();
    const w: Walk = {
      from: (f) => {
        if (f.k !== "join" && f.alias !== undefined) defs.add(Number(f.alias.slice(1)));
      },
      expr: (e) => {
        if (e.k !== "col") return;
        const r = analysis.resolved.get(e);
        if (r !== undefined && "source" in r) refs.add(r.source);
      },
    };
    for (const f of s.from) walkFrom(f, w);
    if (s.where !== undefined) walkExpr(s.where, w);
    return [...refs].some((x) => !defs.has(x));
  };

  const found: { f: TableRef; level: SelectBody }[] = [];
  walkQuery(analysis.query, {
    select: (s) => {
      const visit = (f: FromItem): void => {
        if (f.k === "table" && analysis.tables.get(f) !== undefined) found.push({ f, level: s });
        else if (f.k === "join") {
          visit(f.left);
          visit(f.right);
        }
      };
      for (const f of s.from) visit(f);
    },
  });

  /** The statement for a table reference at its level, or undefined when the level cannot run alone. */
  const identityStatement = (r: (typeof found)[number]): Statement | undefined => {
    const s = r.level;
    // A level of two or more references (a join, a comma) runs again at the cost of the product of its
    // tables, whatever the caller's LIMIT did to the statement itself: it is recorded for the whole
    // table, with no statement of its own. One reference is recorded by row, when its WHERE has no
    // subquery.
    if (s.from.reduce((n, f) => n + leavesOf(f), 0) >= 2) return undefined;
    // The same for a WHERE with a subquery in it: the statement carries the subquery along and runs
    // it for every row of the level's table, at whatever cost it has.
    if (s.where !== undefined && hasSubquery(s.where)) return undefined;
    if (readsOuter(s)) return undefined;
    const rt = analysis.tables.get(r.f);
    if (rt === undefined) return undefined;
    const slot = slotOf.get(rt.slot);
    const table = slot?.tables.find((t) => t.id === rt.table);
    if (table === undefined || r.f.alias === undefined) return undefined;
    if (table.kind === "derived" && computedAtRead(table)) return undefined;
    const idBook = new Book();
    const loc = s.loc;
    const body: SelectBody = {
      k: "select",
      distinct: true,
      targets: [
        {
          expr: { k: "col", parts: [r.f.alias, identityOf(table)], loc },
          name: "id",
          loc,
        },
      ],
      from: s.from,
      ...(s.where !== undefined ? { where: s.where } : {}),
      groupBy: [],
      windows: [],
      loc,
    };
    const q: Query = {
      with: [],
      body,
      orderBy: [],
      limit: { k: "int", text: String(IDENTITY_CAP), loc },
      loc,
    };
    return { text: printQuery(q, hooks(idBook, true)), params: idBook.list };
  };

  const byTable = new Map<string, { head: TableRead; refs: (Statement | undefined)[] }>();
  const add = (slot: SqlSlot, table: CompiledTable, ref: Statement | undefined) => {
    const key = `${slot.slot}/${table.id}`;
    let e = byTable.get(key);
    if (e === undefined) {
      e = {
        head: { slot: slot.slot as SlotId, slotName: slot.name, table, refs: [] },
        refs: [],
      };
      byTable.set(key, e);
    }
    e.refs.push(ref);
  };
  for (const r of found) {
    const rt = analysis.tables.get(r.f);
    if (rt === undefined) continue;
    const slot = slotOf.get(rt.slot);
    const table = slot?.tables.find((t) => t.id === rt.table);
    if (slot === undefined || table === undefined) throw new Error("a table the call cannot see");
    // A linked table's rows have no identity: its read is recorded at table level, with the rows
    // fetched, by the caller (read/sql.ts), not here.
    if (table.kind === "linked") continue;
    if (table.kind === "derived" && computedAtRead(table)) {
      // A derived table computed when read has no rows of its own: what is read is the base tables
      // its rule reads, each recorded whole (a superset of the rows its aggregate read).
      for (const id of new Set(table.rule.depends_on.map((d) => d.table))) {
        const b = slot.tables.find((t) => t.id === id);
        if (b === undefined) throw new Error(`a rule reading a table not in its slot: ${id}`);
        add(slot, b, undefined);
      }
      continue;
    }
    add(slot, table, identityStatement(r));
  }
  // A table with one reference that cannot be read by row is recorded whole, whatever its other
  // references are: no statement is run for it at all.
  for (const e of byTable.values()) {
    if (e.refs.some((x) => x === undefined)) e.refs = [undefined];
  }

  // --- what the caller is told --------------------------------------------------------------

  /** An expression as a person reads it: the caller's names, the call's values. */
  const shown = (e: Expr): string => {
    const inner = (x: Expr): string => {
      const t = shown(x);
      return x.k === "op" || x.k === "and" || x.k === "or" || x.k === "between" ? `(${t})` : t;
    };
    switch (e.k) {
      case "col":
        return e.parts.join(".");
      case "int":
      case "num":
        return e.text;
      case "str":
        return `'${e.value.replaceAll("'", "''")}'`;
      case "param":
        return `$${e.n}`;
      case "func":
        return `${e.name}(${e.args.map(shown).join(", ")})`;
      case "cast":
        if (e.to.t === "interval" && e.arg.k === "str") return `interval ${shown(e.arg)}`;
        return `${e.arg.k === "col" || e.arg.k === "func" || e.arg.k === "str" ? shown(e.arg) : `(${shown(e.arg)})`}::${e.to.t}`;
      case "op":
        return e.args.length === 1
          ? `${e.op}${inner(e.args[0] as Expr)}`
          : `${inner(e.args[0] as Expr)} ${e.op} ${inner(e.args[1] as Expr)}`;
      case "and":
      case "or":
        // A comparison needs no parentheses beside AND and OR; another AND or OR does.
        return e.args
          .map((x) => (x.k === "and" || x.k === "or" ? `(${shown(x)})` : shown(x)))
          .join(e.k === "and" ? " AND " : " OR ");
      case "not":
        return `NOT (${shown(e.arg)})`;
      case "at_call":
        return `'${e.v.k === "instant" ? e.v.text : call.nowMoved(e.v.steps, queryZone)}'`;
      default:
        return printExpr(e);
    }
  };
  const usesToday = (e: Expr): boolean =>
    (e.k === "func" && e.name === "saveslot_today") ||
    (e.k === "zoned_cmp"
      ? e.values.some((v) => v.k === "date" && v.date.base.k === "today")
      : childrenOf(e).some(usesToday));
  const toText = (to: Expr): string | undefined => {
    if (to.k === "zoned_cmp") {
      const z = zonedExpansion(to);
      return z.read ? `${shown(z.expr)} (in ${to.zone})` : undefined;
    }
    if (to.k === "at_call" && to.v.k === "now") {
      const days = to.v.steps.some((s) => "days" in s);
      return `${shown(to)}${days ? ` (days in ${queryZone})` : ""}`;
    }
    if (to.k === "func" && to.name === "saveslot_today") return `saveslot_today() in ${queryZone}`;
    return `${shown(to)}${usesToday(to) ? ` (saveslot_today() in ${queryZone})` : ""}`;
  };
  const warnings: SqlRewrittenWarning[] = [];
  for (const r of analysis.rewrites) {
    const to = toText(r.to);
    if (to === undefined) continue;
    warnings.push({
      code: "sql_rewritten",
      from: r.from ?? shown(r.to),
      to,
      ...(r.line !== undefined ? { line: r.line } : {}),
    });
  }

  return {
    main,
    tables: [...byTable.values()].map(({ head, refs }) => ({ ...head, refs })),
    physical: [...physical],
    times: [...times.values()],
    warnings,
  };
}

/** Whether an expression has a subquery in it, at any depth. */
function hasSubquery(e: Expr): boolean {
  let found = false;
  walkExpr(e, {
    expr: (x) => {
      if (x.k === "sublink") found = true;
    },
  });
  return found;
}

/** The references (tables, CTEs, subqueries) a FROM item joins. */
function leavesOf(f: FromItem): number {
  return f.k === "join" ? leavesOf(f.left) + leavesOf(f.right) : 1;
}
