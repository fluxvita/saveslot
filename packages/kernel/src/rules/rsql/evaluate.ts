// Evaluating a derived rule (docs/zh-CN/spec/03-data-model/11-restricted-sql.md «Processing steps» 7–8;
// 06-derived.md): the rule's ID-bound text (09-event-format §7 `rule.sql`) rewritten into a query
// over the physical tables, and the decoding of its result into derived rows. Pure: it gives SQL
// and parameters; the caller runs them in its own transaction.
//
// Rewriting:
//
// - The bound text is parsed and checked again (./derived.ts checkedBoundRule) and printed from
//   the tree for evaluation (./print.ts `evaluate`): divisors in NULLIF, guarded quotients, and for
//   a whole aggregate the count of its input rows.
// - The logical table (06 «A rule reads logical tables, and a logical table contains only rows that are not revoked»: the rows not revoked) is a common table expression
//   named by the table ID, put in front: `WITH "t1" AS (SELECT row_id, "f_f1" AS "f1", … FROM
//   "t_t1_v1" WHERE NOT revoked)`. The bound text names only that table and its columns, never an
//   alias or a table expression of its own (this version compiles neither WITH, JOIN nor subqueries),
//   so nothing in it can shadow or be shadowed by that name.
// - Results come back as text and are decoded here (09 §1.3), rounded to each field's precision
//   (10-types-and-units «Precision and rounding»). Quotients are computed to GUARD_SCALE places first (see
//   there for why that rounding equals rounding the exact quotient for stored values).
// - A whole aggregate (no group key) with no input row has no derived row: it is an emptied
//   partition, like a group that lost its last row (06 «Refresh scope and admission of writes»).
//
// - A rule computed when read (computedAtRead: it depends on today, or reads a state table with no
//   time condition; 06 «Time dependence») is evaluated at the instant the call gives (RuleCall), never at
//   the machine's clock: `saveslot_now()` is that instant and `saveslot_today()` its day in the
//   slot's zone, both parameters of the statement; a state table is the segment of each entity
//   holding that instant (that day, by date granularity), adjacent same-valued segments merged
//   (../../store/segments.ts), as `sql` reads it (11 «Time»).
//
// `saveslot_date` needs the internal date column, not yet built: it is refused when a slot is
// created and is an internal error here.

import { createHash } from "node:crypto";
import {
  type CompiledBaseTable,
  type CompiledDerivedField,
  type CompiledDerivedTable,
  type CompiledSchema,
  canonicalize,
  type FieldId,
  type FieldValue,
  type JcsValue,
  type TableId,
} from "@fluxvita/saveslot-contract-core";
import { sqlStateOf } from "../../store/ports.ts";
import { mergedSegments } from "../../store/segments.ts";
import type { Analysis, Column, DeclaredField } from "./analyze.ts";
import { computedAtRead } from "./at-read.ts";
import { checkedBoundRule } from "./derived.ts";
import type { Expr, RuleStatement } from "./ir.ts";
import { isLinkedView, linkedRuleTables } from "./linked-rule.ts";
import { INPUTS, printRule } from "./print.ts";
import { COMPILED_RSQL_VERSION } from "./whitelist.ts";

/** A query for the caller to run: `$n` placeholders, parameters in order. */
export interface RuleQuery {
  readonly sql: string;
  readonly params: readonly (string | boolean | null)[];
}

/**
 * The instant a rule computed when read is evaluated at (11 «When it is evaluated»): `now` is the call's
 * evaluation instant (`at`, or the entry's instant), `today` its day in the slot's zone. Given by
 * the caller: evaluation never reads a clock.
 */
export interface RuleCall {
  readonly now: string;
  readonly today: string;
  /**
   * The rows fetched for the linked table the rule reads, by its table ID: each row's cells by
   * `f_<field ID>`, as `sql` holds them (read/sql.ts). Given when the rule reads one.
   */
  readonly linked?: ReadonlyMap<string, readonly Readonly<Record<string, unknown>>[]>;
}

/** A value the evaluation places as a parameter, and the type it is cast to. */
type Placed = "date" | "timestamptz" | "jsonb";

/** One derived row: its values by field ID (09 §1.3), and its group key in the rule's key order. */
export interface DerivedRow {
  readonly values: Readonly<Record<FieldId, FieldValue>>;
  /** The values of `rule.scope.key`, in that order; empty for a whole aggregate. */
  readonly key: readonly FieldValue[];
}

/**
 * A partition a live write recomputed before appending its `write.derived` (derive's refresh), for
 * apply of that event to take instead of recomputing it again on the same state: the derived
 * table, the rule and its version it was computed with, the group key as JCS, and its rows (none
 * when emptied, else one).
 */
export interface RecomputedPartition {
  readonly table: string;
  readonly rule: string;
  readonly ruleVersion: number;
  readonly key: string;
  readonly rows: readonly DerivedRow[];
}

export interface RuleEvaluation {
  readonly table: TableId;
  /** Every partition of the rule on the current base data. */
  readonly all: RuleQuery;
  /**
   * The fields of the base table that decide which group a row is in and whether it counts there
   * (the group key's, WHERE's), so whether a group has a derived row; undefined where others may
   * decide that too (HAVING, or a rule not `narrowable`).
   */
  readonly placing: readonly FieldId[] | undefined;
  /** Every partition on the rows of the event or timeless base table but these. */
  without(rows: readonly string[]): {
    readonly sql: string;
    readonly params: readonly (string | boolean | null | readonly string[])[];
  };
  /** The partition with this group key (values in `rule.scope.key` order); at most one row. */
  partition(key: readonly FieldValue[]): RuleQuery;
  /** A result row of either query; undefined when it stands for no derived row. */
  decode(row: Readonly<Record<string, unknown>>): DerivedRow | undefined;
  /** The base table the rule reads. */
  readonly base: TableId;
  /**
   * Whether a change to some rows of the base table can change only the groups those rows are in,
   * before or after (06-derived «Refresh scope and admission of writes»: the affected groups): the rule reads one event
   * or timeless table, a row by itself, with no window function and no subquery, so a row's value
   * goes into its own group and no other. Otherwise every group is recomputed («Cannot be analyzed»).
   */
  readonly narrowable: boolean;
  /**
   * The rows as a reader embedding the rule sees them (`sql`): columns by field ID, the values of
   * the fields' types rounded to their precision as a stored row holds them; a whole aggregate
   * with no input row has no row. `place` gives the text of each of the call's values (each is
   * placed once). Not checked against the whitelist again: the kernel's own text.
   */
  rowsText(place: (value: string, type: Placed) => string): string;
  /**
   * The rule's members: every row of the base table the rule reads after WHERE, with the group key
   * it falls in (the key of the same expressions, decoded alike). A group HAVING drops has members
   * but no derived row.
   */
  readonly members: RuleQuery;
  /** The members among these base rows only (`members` restricted to the row IDs given). */
  membersAmong(rows: readonly string[]): {
    readonly sql: string;
    readonly params: readonly (string | boolean | null | readonly string[])[];
  };
  /** A row of `members`: its group key (in `rule.scope.key` order) and its row ID. */
  decodeMember(row: Readonly<Record<string, unknown>>): {
    readonly key: readonly FieldValue[];
    readonly row: string;
  };
}

const TABLE_ID = /^t[1-9][0-9]{0,8}$/;
const FIELD_ID = /^f[1-9][0-9]{0,8}$/;

/** The SQL type a key parameter is cast to, by derived field type. */
const KEY_TYPE: Readonly<Record<CompiledDerivedField["type"], string | undefined>> = {
  text: "text",
  enum: "text",
  ref: "text",
  integer: "bigint",
  decimal: "numeric",
  quantity: "numeric",
  boolean: "boolean",
  date: "date",
  zoned_datetime: undefined,
};

/** Whether the tree calls `saveslot_date`. */
/** The parts of a rule statement whose shape `narrowableShape` knows. */
const NARROWABLE_STATEMENT = new Set(["targets", "from", "where", "groupBy", "having"]);
/** The parts of its FROM: one table, named, maybe aliased; no join, no subquery. */
const NARROWABLE_FROM = new Set(["slot", "table", "alias", "loc"]);
/**
 * The kinds of expression node that compute on one row, or aggregate the rows of a group: a row's
 * value goes into its own group and no other. Not here, so not narrowed: a window function (a row's
 * value reaches other rows), a subquery (other rows of any table), and whatever kind comes later.
 */
const NARROWABLE_NODES = new Set([
  "col",
  "int",
  "num",
  "str",
  "bool",
  "null",
  "cast",
  "op",
  "distinct",
  "not_distinct",
  "nullif",
  "in",
  "like",
  "between",
  "and",
  "or",
  "not",
  "isnull",
  "booltest",
  "case",
  "coalesce",
  "greatest",
  "least",
  "func",
  "extract",
  "agg",
  "param",
  "ordinal",
]);

/** Whether every node of the tree `x` that has a kind is of a kind in `kinds`. */
function onlyNodes(x: unknown, kinds: ReadonlySet<string>): boolean {
  if (Array.isArray(x)) return x.every((y) => onlyNodes(y, kinds));
  if (x === null || typeof x !== "object") return true;
  const o = x as Record<string, unknown>;
  if (typeof o["k"] === "string" && !kinds.has(o["k"])) return false;
  return Object.values(o).every((y) => onlyNodes(y, kinds));
}

/**
 * Whether the affected groups are known for a rule of this shape over a table of time type `time`
 * (RuleEvaluation `narrowable`): a list of what is known, so that a shape not known (a join, a
 * window function, a subquery, anything later) is recomputed whole rather than narrowed wrongly.
 * Known: an event or timeless table, read alone; targets, WHERE, GROUP BY and HAVING made of the
 * expression nodes above.
 */
export function narrowableShape(stmt: unknown, time: string): boolean {
  if (time === "state") return false;
  if (stmt === null || typeof stmt !== "object" || Array.isArray(stmt)) return false;
  const o = stmt as Record<string, unknown>;
  if (!Object.keys(o).every((k) => NARROWABLE_STATEMENT.has(k))) return false;
  const from = o["from"];
  if (from === null || typeof from !== "object" || Array.isArray(from)) return false;
  if (!Object.keys(from).every((k) => NARROWABLE_FROM.has(k))) return false;
  if (typeof (from as Record<string, unknown>)["table"] !== "string") return false;
  return ["targets", "where", "groupBy", "having"].every((k) => onlyNodes(o[k], NARROWABLE_NODES));
}

function callsSaveslotDate(x: unknown): boolean {
  if (Array.isArray(x)) return x.some(callsSaveslotDate);
  if (x === null || typeof x !== "object") return false;
  const o = x as Record<string, unknown>;
  if (o["k"] === "func" && o["name"] === "saveslot_date") return true;
  return Object.values(o).some(callsSaveslotDate);
}

/** An integer constant's value: `n` or `-n` (a prefix minus over a constant). */
function intConstant(e: Expr | undefined): number | undefined {
  if (e === undefined) return undefined;
  if (e.k === "int") return Number(e.text);
  if (e.k === "op" && e.op === "-" && e.args.length === 1) {
    const n = intConstant(e.args[0]);
    return n === undefined ? undefined : -n;
  }
  return undefined;
}

/**
 * An upper bound of the decimal places of an expression's value, or undefined when there is none.
 * `scaleOf` gives a column's places (a field's declared scale, 0 for an integer field), undefined
 * for a column of no number type.
 *
 * - a decimal constant: the places it is written with; an integer constant, NULL: 0;
 * - `+`, `-`, `%`, `mod`: the larger of the two; `*`: their sum (numeric multiplication is
 *   exact); `/`, `avg`: none;
 * - `round(x, n)` / `trunc(x, n)` with a constant n: n (0 when below 0); with x alone, `floor`,
 *   `ceil`, `sign`, `EXTRACT`: 0; a cast to `numeric(p, s)`: s; `abs`, a prefix minus, any other
 *   cast: the argument's;
 * - `CASE`, `COALESCE`, `GREATEST`, `LEAST`, `NULLIF`: the largest of the results (a `WHEN`
 *   condition is not a result);
 * - anything else: none.
 *
 * This version takes a decimal or quantity group key only when the bound is within the scale
 * inferred for it: the database groups by the value as computed, the partition is keyed by the
 * value rounded to the field's precision, and the two must agree.
 */
export function placesBound(
  e: Expr,
  scaleOf: (c: Expr & { k: "col" }) => number | undefined,
): number | undefined {
  const b = (x: Expr) => placesBound(x, scaleOf);
  const most = (xs: readonly (Expr | undefined)[]) => {
    let m = 0;
    for (const x of xs) {
      const v = x === undefined ? 0 : b(x);
      if (v === undefined) return undefined;
      m = Math.max(m, v);
    }
    return m;
  };
  switch (e.k) {
    case "col":
      return scaleOf(e);
    case "int":
    case "null":
      return 0;
    case "num":
      return (e.text.split(".")[1] ?? "").length;
    case "cast":
      if (e.to.t === "numeric") return e.to.scale ?? b(e.arg);
      if (e.to.t === "bigint") return 0;
      return undefined;
    case "op": {
      const [x, y] = e.args;
      if (x === undefined) return undefined;
      if (y === undefined) return e.op === "-" || e.op === "+" ? b(x) : undefined;
      if (e.op === "+" || e.op === "-" || e.op === "%") return most([x, y]);
      if (e.op === "*") {
        const l = b(x);
        const r = b(y);
        return l === undefined || r === undefined ? undefined : l + r;
      }
      return undefined;
    }
    case "func": {
      const [x, n] = e.args;
      switch (e.name) {
        // The result's places are pinned, whatever the argument's.
        case "round":
        case "trunc": {
          if (x === undefined) return undefined;
          if (n === undefined) return 0;
          const k = intConstant(n);
          return k === undefined ? undefined : Math.max(0, k);
        }
        case "floor":
        case "ceil":
        case "sign":
          return x === undefined ? undefined : 0;
        case "abs":
          return x === undefined ? undefined : b(x);
        case "mod":
          return e.args.length === 2 ? most(e.args) : undefined;
        default:
          return undefined;
      }
    }
    case "extract":
      return 0;
    case "coalesce":
    case "greatest":
    case "least":
      return most(e.args);
    case "nullif":
      return b(e.l);
    case "case":
      return most([...e.whens.map((w) => w.result), e.else]);
    default:
      return undefined;
  }
}

/** Why this version does not evaluate a derived table's rule, or undefined when it does. */
export type EvaluationRefusal =
  | { readonly kind: "saveslot_date" }
  | { readonly kind: "decimal_key"; readonly field: FieldId };

/**
 * A rule's evaluation failing on the data (11-restricted-sql «Determinism» 6): a result this version
 * cannot represent (a date outside 0001-01-01 – 9999-12-31, a decimal with more than 18 integer
 * digits; `field` is the field), or the evaluation query failing on the data in the database
 * (SQLSTATE class 22: a value out of range, a division the guard does not cover; `reason` is the
 * SQLSTATE, `field` undefined), or two groups the database tells apart whose key is one once read
 * (`two_rows_one_key`: a row an earlier version left with more decimals than its field has). Not a
 * kernel fault: the write whose refresh meets it is refused
 * (`rule_eval_failed`).
 */
export class RuleEvaluationError extends Error {
  readonly code = "rule_eval_failed";
  readonly reason: "date_out_of_range" | "number_out_of_range" | "two_rows_one_key" | `22${string}`;
  readonly field: FieldId | undefined;
  constructor(
    field: FieldId | undefined,
    reason: RuleEvaluationError["reason"],
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.field = field;
    this.reason = reason;
  }
}

/**
 * Runs the step that executes a rule's evaluation query and decodes its result. A statement of it
 * failing on the data (SQLSTATE class 22) is the rule failing on the data: thrown as
 * RuleEvaluationError with the SQLSTATE as `reason`. Any other error, and the RuleEvaluationErrors
 * decoding throws, as they are. Only that step is to be wrapped: reading the derived table or its
 * partitions failing on the data is not the rule's failure.
 */
export async function evaluating<T>(step: () => Promise<T>): Promise<T> {
  try {
    return await step();
  } catch (e) {
    const state = sqlStateOf(e);
    if (state?.startsWith("22") === true)
      throw new RuleEvaluationError(
        undefined,
        state as `22${string}`,
        `database: ${(e as Error).message}`,
        { cause: e },
      );
    throw e;
  }
}

/** Integer digits a decimal or quantity value may have (10-types-and-units «Field types and value ranges»). */
const DECIMAL_INTEGER_DIGITS = 18;

const internal = (what: string): never => {
  throw new Error(`derived rule evaluation: ${what}`);
};

/** The field as the compiler would declare it again from its compiled form. */
function declared(f: CompiledDerivedField): DeclaredField {
  switch (f.type) {
    case "decimal":
      return {
        name: f.name,
        type: "decimal",
        scale: f.precision.scale,
        rounding: f.precision.rounding,
      };
    case "quantity":
      return {
        name: f.name,
        unit: f.unit,
        scale: f.precision.scale,
        rounding: f.precision.rounding,
      };
    default:
      return { name: f.name };
  }
}

/**
 * The logical table of a base table, columns named by ID: an event or timeless table's rows not
 * revoked; a state table's merged segments holding the evaluation instant (`point`: a placeholder
 * of the instant, or of its day by date granularity), with the entity ID also as `row_id`, the
 * identity its members are known by. `schema` qualifies the physical table (`"public".` for a
 * session whose search path does not have it).
 */
function logicalTable(
  t: CompiledBaseTable,
  point: (type: "date" | "timestamptz") => string,
  schema = "",
  also?: string,
): string {
  const name = t.physical.table;
  if (!TABLE_ID.test(t.id) || !new RegExp(`^t_${t.id}_v[1-9][0-9]{0,8}$`).test(name))
    internal(`not a physical table name: ${JSON.stringify(name)}`);
  const cols = t.fields.map((f) => {
    if (!FIELD_ID.test(f.id)) internal(`not a field ID: ${JSON.stringify(f.id)}`);
    return `"f_${f.id}" AS "${f.id}"`;
  });
  const from = `${schema}"${name}"`;
  if (t.time.type !== "state")
    return `"${t.id}" AS (SELECT row_id, ${cols.join(", ")} FROM ${from} WHERE NOT revoked${also === undefined ? "" : ` AND ${also}`})`;
  const p = point(t.time.granularity === "date" ? "date" : "timestamptz");
  const keys = `"entity_id" AS "row_id", "entity_id", "valid_from", "valid_to"`;
  return `"${t.id}" AS (SELECT ${keys}, ${cols.join(", ")} FROM (${mergedSegments(t, from)}) AS "s" WHERE "valid_from" <= ${p} AND ("valid_to" IS NULL OR "valid_to" > ${p}))`;
}

/**
 * The logical table of a linked table a rule reads (linked-rule.ts): the rows fetched for it, a
 * parameter row set of the compiled types, numbered as `row_id` (the members query's identity; a
 * linked row has none of its own and no flags to mark).
 */
function linkedLogicalTable(t: CompiledBaseTable, data: () => string, also?: string): string {
  const cols = t.fields.map((f) => {
    if (!FIELD_ID.test(f.id)) internal(`not a field ID: ${JSON.stringify(f.id)}`);
    return f;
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
  const rows = `SELECT row_number() OVER () AS row_id, ${cols.map((f) => `"f_${f.id}" AS "${f.id}"`).join(", ")} FROM jsonb_to_recordset(${data()}) AS "x"(${cols.map((f) => `"f_${f.id}" ${held(f.type)}`).join(", ")})`;
  return `"${t.id}" AS (SELECT * FROM (${rows}) AS "l"${also === undefined ? "" : ` WHERE ${also}`})`;
}

/** PostgreSQL's numeric text rounded to `scale` places, in the canonical form (09 §1.2). */
export function roundDecimalText(
  text: string,
  scale: number,
  mode: "half_up" | "half_even",
): `${number}` {
  const m = /^(-?)([0-9]+)(?:\.([0-9]+))?$/.exec(text);
  if (m === null) return internal(`not a decimal: ${JSON.stringify(text)}`);
  const neg = m[1] === "-";
  const frac = m[3] ?? "";
  const kept = frac.slice(0, scale).padEnd(scale, "0");
  const rest = frac.slice(scale);
  let q = BigInt(`${m[2]}${kept}`);
  // Away from zero above half; at exactly half, half_up goes away from zero, half_even to even.
  const first = rest.charAt(0);
  const half = first === "5" && /^0*$/.test(rest.slice(1));
  if (first > "5" || (first === "5" && !half) || (half && (mode === "half_up" || q % 2n === 1n)))
    q += 1n;
  if (q === 0n) return "0";
  const digits = q.toString().padStart(scale + 1, "0");
  const int = digits.slice(0, digits.length - scale);
  const f = digits.slice(digits.length - scale).replace(/0+$/, "");
  return `${neg ? "-" : ""}${int}${f === "" ? "" : `.${f}`}` as `${number}`;
}

/** A result cell decoded as the field's value (09 §1.3). */
export function decodeValue(f: CompiledDerivedField, v: unknown): FieldValue {
  if (v === null || v === undefined) return null;
  switch (f.type) {
    case "boolean":
      if (typeof v !== "boolean") return internal(`${f.id}: not a boolean`);
      return v;
    case "integer": {
      const s = String(v);
      if (!/^-?(0|[1-9][0-9]*)$/.test(s)) return internal(`${f.id}: not an integer`);
      return s as `${number}`;
    }
    case "decimal":
    case "quantity": {
      const d = roundDecimalText(String(v), f.precision.scale, f.precision.rounding);
      if ((d.replace(/^-/, "").split(".")[0] as string).length > DECIMAL_INTEGER_DIGITS) {
        throw new RuleEvaluationError(
          f.id,
          "number_out_of_range",
          `${f.id}: more than ${DECIMAL_INTEGER_DIGITS} integer digits`,
        );
      }
      return f.type === "decimal" ? d : { value: d, unit: f.unit.code };
    }
    case "date": {
      const s = String(v);
      // ISO text of a date within 0001–9999; beyond, the database writes more year digits or BC.
      if (/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(s)) return s as FieldValue;
      if (/^[0-9]{4,}-[0-9]{2}-[0-9]{2}( BC)?$/.test(s)) {
        throw new RuleEvaluationError(
          f.id,
          "date_out_of_range",
          `${f.id}: ${s} is not a date of 0001–9999`,
        );
      }
      return internal(`${f.id}: not a date: ${s}`);
    }
    case "text":
    case "enum":
    case "ref":
      if (typeof v !== "string") return internal(`${f.id}: not text`);
      return v;
    case "zoned_datetime":
      return internal(`${f.id}: a zoned_datetime derived field`);
  }
}

/** A key value as a query parameter. */
function keyParam(v: FieldValue): string | boolean | null {
  if (v === null || typeof v === "string" || typeof v === "boolean") return v;
  if ("value" in v) return v.value;
  return internal("a key value of no key type");
}

interface Checked {
  readonly derived: CompiledDerivedTable;
  readonly stmt: RuleStatement;
  readonly a: Analysis;
  /** The derived field of each output column. */
  readonly outputs: readonly FieldId[];
  /** The group key fields in `rule.scope.key` order. */
  readonly key: readonly CompiledDerivedField[];
  readonly refusal: EvaluationRefusal | undefined;
}

/** The derived table's rule checked again from its bound text, against its compiled definition. */
function checkRule(schema: CompiledSchema, table: TableId): Checked {
  const derived = schema.tables.find(
    (t): t is CompiledDerivedTable => t.kind === "derived" && t.id === table,
  );
  if (derived === undefined) return internal(`no derived table ${table}`);
  const rule = derived.rule;
  if (rule.rsql !== COMPILED_RSQL_VERSION) internal(`rule of ${rule.rsql}`);
  const bases = schema.tables.filter((t): t is CompiledBaseTable => t.kind === "base");
  const { stmt, analysis: a } = checkedBoundRule({
    linkedTables: linkedRuleTables(schema.tables),
    sql: rule.sql,
    declaredTimeDependency: rule.time_dependency,
    fields: derived.fields.map(declared),
    slot: { name: schema.name },
    tables: bases,
    derivedTables: schema.tables.filter((t) => t.kind === "derived").map((t) => t.name),
    path: `tables/${table}/rule/sql`,
  });
  // The checked rule agrees with the compiled definition it was printed for. Outputs are taken by
  // position as f1…fn: a table whose field IDs are not exactly that is not evaluated.
  if (a.fields.length !== derived.fields.length) internal("fields differ");
  derived.fields.forEach((f, i) => {
    if (f.id !== `f${i + 1}`)
      internal(`derived field IDs are not f1…f${derived.fields.length} in order`);
  });
  derived.fields.forEach((f, i) => {
    const r = a.fields[i];
    if (
      r === undefined ||
      r.type !== f.type ||
      ("unit" in r ? r.unit.code : undefined) !== ("unit" in f ? f.unit.code : undefined) ||
      ("precision" in r ? r.precision.scale : undefined) !==
        ("precision" in f ? f.precision.scale : undefined) ||
      ("precision" in r ? r.precision.rounding : undefined) !==
        ("precision" in f ? f.precision.rounding : undefined)
    )
      internal(`field ${f.id} differs from its compiled definition`);
  });
  const outputs = a.outputs.map((i): FieldId => `f${i + 1}`);
  const key: readonly CompiledDerivedField[] =
    rule.scope.kind === "tenant"
      ? []
      : rule.scope.key.map(
          (id) => derived.fields.find((f) => f.id === id) ?? internal(`no key field ${id}`),
        );
  if ((rule.scope.kind === "tenant") !== (a.groupKey.length === 0))
    internal("scope and group key differ");
  let refusal: EvaluationRefusal | undefined;
  if (callsSaveslotDate(stmt)) refusal = { kind: "saveslot_date" };
  else {
    for (const f of key) {
      const target = stmt.targets[outputs.indexOf(f.id)];
      if (target === undefined) return internal(`key field ${f.id} is not an output`);
      if (f.type !== "decimal" && f.type !== "quantity") continue;
      const bound = placesBound(target.expr, (c) => {
        const col = a.columnOf(c);
        if (col.kind !== "field") return undefined;
        const bf = col.field;
        if (bf.type === "integer") return 0;
        return bf.type === "decimal" || bf.type === "quantity" ? bf.precision.scale : undefined;
      });
      if (bound === undefined || bound > f.precision.scale) {
        refusal = { kind: "decimal_key", field: f.id };
        break;
      }
    }
  }
  return { derived, stmt, a, outputs, key, refusal };
}

/**
 * Why this version does not evaluate derived table `table` of `schema` (a slot holding it is not
 * created), or undefined when it does: `saveslot_date` (the internal date column), a decimal or
 * quantity group key that may have more places than its scale (placesBound).
 */
export function evaluationRefusal(
  schema: CompiledSchema,
  table: TableId,
): EvaluationRefusal | undefined {
  return checkRule(schema, table).refusal;
}

/** The length of a bucket of each `date_trunc` unit this version rewrites, as `interval` text. */
const BUCKET_LENGTH: Readonly<Record<string, string>> = {
  day: "1 day",
  week: "7 days",
  month: "1 month",
  quarter: "3 months",
  year: "1 year",
};

/**
 * The bucket a group key's expression puts a row in, when it is one this version can read through
 * the time field: an event table's `date` time field itself (a bucket of a day), or `date_trunc` of
 * it by day, week, month, quarter or year, either maybe cast to `date` (the field to `timestamp` or
 * `date` inside). A key of any other shape is undefined, and read as before. A `zoned_datetime`
 * time field is never one: its day in the slot's time zone is the application's, not the
 * database's, and bounds computed here could disagree with it near a transition.
 */
function bucketOf(
  e: Expr,
  table: CompiledBaseTable,
  columnOf: (c: Expr & { k: "col" }) => Column,
): { readonly field: FieldId; readonly length: string } | undefined {
  if (table.time.type !== "event") return undefined;
  const timeField = table.time.field as FieldId;
  const isTime = (x: Expr): boolean => {
    const c = x.k === "cast" && (x.to.t === "timestamp" || x.to.t === "date") ? x.arg : x;
    if (c.k !== "col") return false;
    const col = columnOf(c);
    return col.kind === "field" && col.field.id === timeField && col.field.type === "date";
  };
  const inner = e.k === "cast" && e.to.t === "date" ? e.arg : e;
  if (inner.k === "col") return isTime(inner) ? { field: timeField, length: "1 day" } : undefined;
  if (inner.k !== "func" || inner.name !== "date_trunc" || inner.args.length !== 2)
    return undefined;
  const [unit, arg] = inner.args as [Expr, Expr];
  if (unit.k !== "str" || !isTime(arg)) return undefined;
  // The rule language takes these units in lower case only.
  const length = Object.hasOwn(BUCKET_LENGTH, unit.value) ? BUCKET_LENGTH[unit.value] : undefined;
  return length === undefined ? undefined : { field: timeField, length };
}

/**
 * The evaluation of derived table `table` of `schema`. A table computed when read
 * (computedAtRead) needs the instant it is evaluated at (`call`); any other table takes none, its
 * value not depending on one. Throws when the table's rule is one this version does not evaluate
 * (evaluationRefusal): a slot holding it is not created, so here that is an internal error.
 */
export function evaluateRule(
  schema: CompiledSchema,
  table: TableId,
  call?: RuleCall,
): RuleEvaluation {
  const { derived, stmt, a, outputs, key, refusal } = checkRule(schema, table);
  if (refusal !== undefined) internal(`not evaluated in this version: ${refusal.kind}`);
  const atRead = computedAtRead(derived);
  if (atRead !== (call !== undefined))
    internal(
      atRead
        ? "a rule computed when read without its instant"
        : "an instant for a rule not computed when read",
    );
  const whole = a.groupKey.length === 0;

  /**
   * The rule printed with `add` placing each of the call's values: the logical table, the rule's
   * body and its members' body.
   */
  const printed = (add: (v: string, type: Placed) => string, schema = "") => {
    const point = (type: "date" | "timestamptz") => {
      if (call === undefined) return internal("a state table read with no instant");
      return add(type === "date" ? call.today : call.now, type);
    };
    const func = (e: Expr & { k: "func" }): string | undefined => {
      if (e.name !== "saveslot_now" && e.name !== "saveslot_today") return undefined;
      if (call === undefined) return internal(`${e.name} in a rule not computed when read`);
      return e.name === "saveslot_now" ? add(call.now, "timestamptz") : add(call.today, "date");
    };
    const names = {
      table: a.table.id,
      column: (e: Expr & { k: "col" }) => {
        const col = a.columnOf(e);
        return col.kind === "field"
          ? col.field.id
          : (col.name as "row_id" | "entity_id" | "valid_from" | "valid_to");
      },
      outputs,
      groupKey: a.groupKey,
      hints: a.hints,
      evaluate: true,
      func,
    } as const;
    // Printed when asked for: a statement places only the values of the parts it prints.
    return {
      logical: (also?: string) =>
        isLinkedView(a.table)
          ? linkedLogicalTable(
              a.table,
              () => {
                const rows = call?.linked?.get(a.table.id);
                if (rows === undefined)
                  return internal(`no rows fetched for linked table ${a.table.id}`);
                return add(JSON.stringify(rows), "jsonb");
              },
              also,
            )
          : logicalTable(a.table, point, schema, also),
      body: () => printRule(stmt, names),
      membersBody: () => printRule(stmt, { ...names, members: true }),
    };
  };
  /** `place` called once per value however often it is printed: one placeholder per type. */
  const once = (place: (v: string, type: Placed) => string) => {
    const placed = new Map<string, string>();
    return (v: string, type: Placed) => {
      let ph = placed.get(type);
      if (ph === undefined) {
        ph = place(v, type);
        placed.set(type, ph);
      }
      return ph;
    };
  };

  /**
   * A statement and the call's values its text uses, numbered from `$1` in the order printed: the
   * first parameters of the statement, its own after them. Each statement has exactly the values
   * it prints, never another's (the members' text may have none of the rule's output columns or
   * HAVING, where today may be the only place it appears).
   */
  const statement = (build: (p: ReturnType<typeof printed>) => string) => {
    const pre: string[] = [];
    const text = build(
      printed(
        once((v, type) => {
          pre.push(v);
          return `CAST($${pre.length} AS ${type})`;
        }),
      ),
    );
    return { text, pre };
  };
  const cols = derived.fields.map((f) => {
    if (!FIELD_ID.test(f.id)) internal(`not a field ID: ${JSON.stringify(f.id)}`);
    return f.type === "boolean" ? `"r"."${f.id}"` : `CAST("r"."${f.id}" AS text) AS "${f.id}"`;
  });
  if (whole) cols.push(`"r"."${INPUTS}"`);
  const head = statement(
    (p) => `WITH ${p.logical()} SELECT ${cols.join(", ")} FROM (${p.body()}) AS "r"`,
  );
  // Which group keys read their bucket through the time field (bucketOf); only a `date` key field.
  const buckets = key.map((f) => {
    const target = stmt.targets[outputs.indexOf(f.id)];
    if (target === undefined) return internal(`key field ${f.id} is not an output`);
    return f.type === "date" ? bucketOf(target.expr, a.table, a.columnOf) : undefined;
  });
  const keyCols = key.map((f) =>
    f.type === "boolean" ? `"m"."${f.id}"` : `CAST("m"."${f.id}" AS text) AS "${f.id}"`,
  );
  const members = statement(
    (p) =>
      `WITH ${p.logical()} SELECT ${[...keyCols, `"m"."row_id"`].join(", ")} FROM (${p.membersBody()}) AS "m"`,
  );

  const narrowable = narrowableShape(stmt, a.table.time.type);
  /** The fields `x` names, at any depth. */
  const fieldsIn = (x: unknown): FieldId[] => {
    if (Array.isArray(x)) return x.flatMap(fieldsIn);
    if (x === null || typeof x !== "object") return [];
    if ((x as Expr).k !== "col") return Object.values(x).flatMap(fieldsIn);
    const col = a.columnOf(x as Expr & { k: "col" });
    return col.kind === "field" ? [col.field.id as FieldId] : [];
  };
  return {
    table,
    base: a.table.id,
    narrowable,
    placing:
      narrowable && stmt.having === undefined
        ? [...new Set(fieldsIn([stmt.where, a.groupKey.map((i) => stmt.targets[i]?.expr)]))]
        : undefined,
    rowsText(place) {
      // Embedded in a `sql` statement, whose session's search path is pg_catalog only.
      const p = printed(once(place), `"public".`);
      const out = derived.fields.map((f) => {
        const c = `"r"."${f.id}"`;
        if (f.type !== "decimal" && f.type !== "quantity") return `${c} AS "${f.id}"`;
        const { scale, rounding } = f.precision;
        if (rounding === "half_up") return `round(${c}, ${scale}) AS "${f.id}"`;
        // Half to even: PostgreSQL's round goes away from zero at exactly half; at exactly half
        // with an even digit before it, truncating gives the even one.
        const unit = `1${"0".repeat(scale)}`;
        return `CASE WHEN mod(abs(${c}) * ${unit}, 2) = 0.5 THEN trunc(${c}, ${scale}) ELSE round(${c}, ${scale}) END AS "${f.id}"`;
      });
      return `WITH ${p.logical()} SELECT ${out.join(", ")} FROM (${p.body()}) AS "r"${whole ? ` WHERE "r"."${INPUTS}" > 0` : ""}`;
    },
    members: { sql: members.text, params: [...members.pre] },
    membersAmong: (rows) => ({
      sql: `${members.text} WHERE "m"."row_id" = ANY($${members.pre.length + 1})`,
      params: [...members.pre, [...rows]],
    }),
    decodeMember(row) {
      const id = row["row_id"];
      if (typeof id !== "string") return internal("a member without its row ID");
      return { key: key.map((f) => decodeValue(f, row[f.id])), row: id };
    },
    all: { sql: head.text, params: [...head.pre] },
    without(rows) {
      // Numbered after the call's values, as a bounded partition's (below).
      const others = `NOT ("row_id" = ANY($${head.pre.length + 1}))`;
      const rest = statement(
        (p) => `WITH ${p.logical(others)} SELECT ${cols.join(", ")} FROM (${p.body()}) AS "r"`,
      );
      if (rest.pre.length !== head.pre.length)
        internal("the rule on some rows places other values than the rule");
      return { sql: rest.text, params: [...rest.pre, [...rows]] };
    },
    partition(values) {
      if (values.length !== key.length) internal("key of another length");
      if (whole) return { sql: head.text, params: [...head.pre] };
      // A bucket key also bounds the rows read to its bucket, on the time field itself, so that an
      // index on that field can serve it: a half-open range from the bucket's start, bounds
      // computed by the database from the key's value, or `IS NULL` for the group without a value.
      // The condition on the result below stays, so the rows read are exactly the group's in any
      // case: a value that starts no bucket has no row in its group, bounded or not. The range
      // places no value of its own: the key's parameter follows the call's values, which the
      // body prints as the head does, so its number is known before the statement is printed.
      const param = (i: number) => `CAST($${head.pre.length + i + 1} AS date)`;
      const ranges = buckets.flatMap((b, i) => {
        if (b === undefined) return [];
        const col = `"f_${b.field}"`;
        return [
          values[i] === null
            ? `${col} IS NULL`
            : `${col} >= ${param(i)} AND ${col} < (${param(i)} + interval '${b.length}')::date`,
        ];
      });
      const bounded =
        ranges.length === 0
          ? head
          : statement(
              (p) =>
                `WITH ${p.logical(ranges.join(" AND "))} SELECT ${cols.join(", ")} FROM (${p.body()}) AS "r"`,
            );
      if (bounded.pre.length !== head.pre.length)
        internal("a bounded partition places other values than the rule");
      const n = head.pre.length;
      const conds = key.map((f, i) => {
        const t = KEY_TYPE[f.type] ?? internal(`key field ${f.id} of type ${f.type}`);
        return `"r"."${f.id}" IS NOT DISTINCT FROM CAST($${n + i + 1} AS ${t})`;
      });
      return {
        sql: `${bounded.text} WHERE ${conds.join(" AND ")}`,
        params: [...bounded.pre, ...values.map(keyParam)],
      };
    },
    decode(row) {
      if (whole) {
        const n = String(row[INPUTS]);
        if (!/^[0-9]+$/.test(n)) internal("no input count");
        if (n === "0") return undefined;
      }
      const values: Record<FieldId, FieldValue> = {};
      for (const f of derived.fields) {
        if (!Object.hasOwn(row, f.id)) internal(`no column ${f.id}`);
        values[f.id] = decodeValue(f, row[f.id]);
      }
      return { values, key: key.map((f) => values[f.id] as FieldValue) };
    },
  };
}

/** The checksum of one derived row (09 §5.13): SHA-256 of the JCS of its values by field ID. */
export function rowChecksum(values: Readonly<Record<FieldId, FieldValue>>): string {
  return createHash("sha256")
    .update(canonicalize(values as unknown as JcsValue))
    .digest("hex");
}
