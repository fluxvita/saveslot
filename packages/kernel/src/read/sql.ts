// `sql` (docs/zh-CN/spec/04-contract.md §10 `sql`; 04-contract-types.md §4.4; 03-data-model/
// 11-restricted-sql.md): the caller's statement checked and bound (rules/rsql `checkSql`), rewritten to
// the physical tables and run in the caller's read transaction, the rows given back as an array per
// row; and the read as `audit` records it (02-integrity-and-records «Read record»; 04-write-and-read
// «What shape a read record keeps», «How many are recorded»).
//
// Not here: the surfaces (contract, service, HTTP, MCP, client and CLI). The cursor of the contract
// is `position` here, unsigned: the service layer wraps it.
//
// The session. A statement of the caller runs with `standard_conforming_strings = on` (the printed
// string literals leave a backslash alone), `search_path = pg_catalog` (functions are printed
// without a schema, tables with theirs), and on a backend that has one, a `statement_timeout`; where
// the deployment has a role for it, as that role (store/sql-reader.ts).
// They are set for the transaction (`SET LOCAL`) and put back before the read record is worked out,
// which reads the kernel's own tables by the search path they are kept under.
//
// What is recorded as read. For each base table of the query, a superset of the rows the query read
// of it: the rows its own level (the FROM and WHERE it is written in) lets through, whatever the
// grouping, HAVING, ORDER BY, DISTINCT and LIMIT above it do, taken in this same transaction. Up to
// 1,000 rows are recorded one by one; more than that, or a level that cannot run alone (a subquery
// that reads the outer query's columns), is one record of the table. A superset only makes an
// impact query say "possibly affected" more often, never less.

import type {
  CompiledBaseTable,
  CompiledLinkedTable,
  CompiledSchema,
  FieldId,
  Instant,
  ItemId,
  SlotId,
  TableId,
} from "@fluxvita/saveslot-contract-core";
import {
  marksOn,
  type ReadEntry,
  type ReadOrigin,
  type ReadRow,
  type ReadValid,
  shownReason,
} from "../audit/index.ts";
import {
  canonical,
  FieldVisibilityNotImplemented,
  get,
  has,
  instantText,
  isObj,
  keysOf,
  parseDateTime,
  rationalOf,
  visibleTables,
} from "../request/index.ts";
import {
  checkSql,
  computedAtRead,
  type FormerNames,
  fingerprintOf,
  IDENTITY_CAP,
  type OutputColumn,
  rewriteSql,
  type SqlError,
  SqlNotImplemented,
  SqlRuntime,
  type SqlSlot,
  type SqlWarning,
  type Statement,
  type TableRead,
} from "../rules/index.ts";
import { type ReadTx, type SqlValue, sqlStateOf } from "../store/ports.ts";
import type { SqlReader } from "../store/sql-reader.ts";
import { startOfDay, zonedText } from "../time/index.ts";
import { formerVersions, switchedVersionAt } from "./former.ts";
import { byDay, linkedWindow } from "./linked.ts";
import { digest } from "./page.ts";
import { taskOf } from "./params.ts";
import { checkRange, rangeOf } from "./rows.ts";
import {
  changedPremiseCovers,
  deletionChangedAt,
  logPosition,
  markedRows,
  reachOf,
  readFlagsOf,
  readTableFlags,
  restoreCount,
  rowFacts,
} from "./select.ts";
import { type Visibility, visibleSlots } from "./slots.ts";
import { callOf, convertParam, type Scalar } from "./sql-values.ts";
import { type InputMarks, invalid, notImplemented, ReadError, type ReadWarning } from "./types.ts";

/**
 * How long a statement of the caller may run, on a backend that enforces it (PostgreSQL's
 * `statement_timeout`; PGlite has none): a first value, until experiments 2 and 4 set it
 * (08-open-questions). Not a configuration key: a call can be given another by its caller.
 */
export const SQL_TIMEOUT_MS = 10_000;

export const SQL_DEFAULT_ROWS = 100;
export const SQL_MAX_ROWS = 1_000;

/** The most rows of a table recorded one by one; more are a record of the table. */
export const READ_ROWS_THRESHOLD = 1_000;

const SQL_KEYS: ReadonlySet<string> = new Set([
  "sql",
  "params",
  "max_rows",
  "at",
  "position",
  "task",
]);

export interface SqlInput {
  /**
   * The role statements must run as: the one noted when the tenant was opened
   * (store/session-role.ts). Absent, nothing is compared.
   */
  readonly role?: string;
  /**
   * The role the statement itself runs as, where the deployment has one and it may read every table
   * the statement names (store/sql-reader.ts). Absent: as the transaction's.
   */
  readonly reader?: SqlReader;
  readonly actor: ReadEntry["actor"];
  readonly task: string | null;
  /** The entry instant: the evaluation time when the call gives no `at`. */
  readonly now: Instant;
  readonly visibility: Visibility;
  readonly params: unknown;
  readonly read: ReadEntry["read"];
  /**
   * The caller's reads are not recorded (the context's `reads_unrecorded`, a web session): no
   * `possibly_affected` is worked out from what it read (13-web-viewer/02-sessions §1).
   */
  readonly readsUnrecorded?: true;
  /** The statement timeout in milliseconds, on a backend that enforces one; none when undefined. */
  readonly timeoutMs?: number;
  /** The clock of the call's one deadline, in milliseconds; the process's by default (tests inject one). */
  readonly clock?: () => number;
  /**
   * Where the database's own error goes when a statement fails: a local log, never the caller. The
   * default writes it to the process's standard error.
   */
  readonly onDatabaseError?: (e: unknown) => void;
  /**
   * The rows fetched for each linked table the statement reads, by table ID (ops/read.ts fetched
   * them outside the transaction: 04-contract «Reading linked tables»).
   */
  readonly linked?: ReadonlyMap<string, LinkedSqlFetch>;
  /**
   * The read origin, recorded on the read (12-artifacts/03-evaluation «Read records and read
   * origin»). Given by the service only: no parameter of the contract's `sql` carries it, so a
   * caller that brings one is refused with the other unknown keys.
   */
  readonly origin?: ReadOrigin;
}

/** A linked table the statement reads, and the range to ask its provider for. */
export interface LinkedSqlRef {
  readonly slot: {
    readonly slot: string;
    readonly name: string;
    readonly sv: number;
    readonly timezone: string;
  };
  readonly table: CompiledLinkedTable;
  readonly range?: { readonly from: Instant; readonly to?: Instant };
  readonly defaultWindowHours?: number;
  /**
   * Read by a derived rule computed when read: fetched whole (a rule asks for no range in this
   * version). The references that read it directly still keep their own range or default window.
   */
  readonly whole?: true;
  /** Fetched whole for a rule: the derived table (`slot.table`) whose rule reads it, the first. */
  readonly derived?: string;
  /**
   * The default window of the references that read it directly with no time clause, when the rows
   * are fetched over more (whole for a rule, or a union with another reference's range).
   */
  readonly window?: { readonly from: string; readonly to: string };
}

/**
 * A default window's ends as the statement compares them: instants, or on a table whose event time
 * is a `date`, the slot's dates (the window's ends are the starts of days there).
 */
function windowOf(
  ref: LinkedSqlRef,
  from: Instant,
  to: Instant,
): { readonly from: string; readonly to: string } {
  if (!byDay(ref.table)) return { from, to };
  const day = (i: Instant) => zonedText(i, ref.slot.timezone).slice(0, 10);
  return { from: day(from), to: day(to) };
}

/** What was fetched for one linked table: its rows by field ID, as columns hold them, and its read. */
export interface LinkedSqlFetch {
  readonly cells: readonly Readonly<Record<string, unknown>>[];
  /** Fetched over more than it: the default window its direct references keep (LinkedSqlRef). */
  readonly window?: { readonly from: string; readonly to: string };
  readonly fetchedRows: number;
  readonly read: {
    readonly table: string;
    readonly range?: { readonly from: Instant; readonly to?: Instant };
    readonly default_window_hours?: number;
    readonly whole?: true;
    readonly filtered?: readonly Readonly<Record<string, unknown>>[];
  };
}

export interface SqlColumn {
  readonly name: string;
  readonly type: OutputColumn["type"];
  readonly unit?: string;
  /** A declared field taken as it is: its display name (`OutputColumn.label`). */
  readonly label?: OutputColumn["label"];
}

/** §4.4 `SqlResult`, the part the kernel gives. */
export interface SqlReadResult {
  /** The schema version of each slot the query reads, by the slot's name. */
  readonly sv: Readonly<Record<string, number>>;
  readonly columns: readonly SqlColumn[];
  /** One array per row, in the order of `columns`: quantities and decimals as decimal text. */
  readonly rows: readonly (readonly (string | number | boolean | null)[])[];
  /** The next page's position, unsigned (the service layer wraps it as `next_cursor`). */
  readonly next_position?: string;
  readonly warnings?: readonly (ReadWarning | SqlWarning)[];
  readonly marks_summary?: InputMarks & { readonly possibly_affected?: number };
  /** A statement reading linked tables: not paged; how many rows were shown of how many. */
  readonly truncated?: { readonly shown: number };
  readonly linked?: readonly LinkedSqlFetch["read"][];
}

export interface SqlOutput {
  readonly result: SqlReadResult;
  /** The read to record. */
  readonly entry: ReadEntry;
  /**
   * The tables the statement read, as the analysis bound them (linked tables included), each once:
   * for an Artifact's evaluation (12-artifacts/03-evaluation «Results», `tables`). Not in the result.
   */
  readonly tables: readonly TableId[];
}

// --- errors -------------------------------------------------------------------------------------

/** A refusal of the statement as the error the caller gets. */
function refused(e: SqlError): ReadError {
  if (e.code === "sql_rejected") {
    return new ReadError("sql_rejected", e.message, {
      reason: e.reason,
      ...(e.line !== undefined ? { line: e.line } : {}),
      ...(e.node !== undefined ? { node: e.node } : {}),
      ...(e.use !== undefined ? { use: e.use } : {}),
      ...(e.suggestion !== undefined ? { suggestion: e.suggestion } : {}),
    });
  }
  return new ReadError("invalid_argument", e.message, {
    reason: e.reason,
    param: e.param,
    ...("candidates" in e ? { candidates: e.candidates } : {}),
    ...("line" in e && e.line !== undefined ? { line: e.line } : {}),
  });
}

/**
 * The default log: the process's standard error, with the refusal's SQLSTATE only. The database's
 * text can quote what the statement held (the caller's values, the tenant's data); a caller that
 * wants more gives its own `onDatabaseError`.
 */
function logDatabaseError(e: unknown): void {
  console.error(`sql: the database refused a statement: SQLSTATE ${sqlStateOf(e) ?? "none"}`);
}

/** Our own words for the data errors the caller can cause, by SQLSTATE. */
const RUNTIME_WORDS: Readonly<Record<string, string>> = {
  "22003": "a number is out of range",
  "22012": "division by zero",
  "22008": "a date or time is out of range",
  "21000": "a subquery used as a value returned more than one row",
};

/**
 * Refusals no statement that passed the check causes: a deadlock with another transaction (40P01),
 * and a table not there (42P01), dropped by another process after this transaction's snapshot
 * (02-architecture §7 «A read that meets a table another connection dropped»).
 */
const NOT_THE_STATEMENT = new Set(["40P01", "42P01"]);

/**
 * What a failed statement is to the caller. Whatever the database says, the caller gets `sql_rejected`
 * (or `sql_timeout`) in words of ours: the database's text names generated aliases and internals, so it
 * goes to the log (`log`) and nowhere else. By SQLSTATE: a data error (class 22) and a scalar subquery
 * of several rows (21000) are `runtime`; any other refusal is also `runtime`, the contract's reason
 * for a query that was accepted and failed as it ran. An error that is no refusal of a statement (no
 * SQLSTATE, not a failed query: a lost connection) is not the caller's and is passed on as it is; so
 * is a refusal another process caused (`NOT_THE_STATEMENT`), for the host to do the read again.
 */
function failed(e: unknown, elapsed: number, log: (e: unknown) => void): Error {
  const state = sqlStateOf(e);
  const refusedQuery = (e as { code?: unknown } | null)?.code === "query_failed";
  if (state === undefined ? !refusedQuery : NOT_THE_STATEMENT.has(state))
    return e instanceof Error ? e : new Error(String(e));
  log(e);
  if (state === "57014") {
    return new ReadError("sql_timeout", "the query ran past its time limit", {
      elapsed_ms: Math.round(elapsed),
    });
  }
  const words =
    state !== undefined && RUNTIME_WORDS[state] !== undefined
      ? RUNTIME_WORDS[state]
      : state?.startsWith("22") === true
        ? "a value is out of range or not valid"
        : "the database refused the query";
  return new ReadError("sql_rejected", words as string, { reason: "runtime" });
}

// --- the position of a later page ---------------------------------------------------------------

interface Position {
  /** The caller's range at the first page (`rangeOf` in ./rows.ts). */
  readonly range: string;
  readonly seq: number;
  readonly at: Instant;
  readonly restoreCount: number;
  readonly offset: number;
}

function encodePosition(identity: string, p: Position): string {
  return Buffer.from(
    JSON.stringify({
      v: 1,
      q: identity,
      s: p.seq,
      t: p.at,
      r: p.restoreCount,
      w: p.range,
      o: p.offset,
    }),
    "utf8",
  ).toString("base64url");
}

function decodePosition(
  text: string,
  check: {
    identity: string;
    restoreCount: number;
    latest: number;
    range: string;
    deletionChangedAt: number;
  },
): Position {
  const bad = () => invalid("malformed", "position");
  if (!/^[A-Za-z0-9_-]+$/.test(text) || text.length > 4096) throw bad();
  let o: unknown;
  try {
    o = JSON.parse(Buffer.from(text, "base64url").toString("utf8"));
  } catch {
    throw bad();
  }
  if (
    !isObj(o) ||
    [...keysOf(o)]
      .filter((k) => k !== "w")
      .sort()
      .join(",") !== "o,q,r,s,t,v" ||
    get(o, "v") !== 1
  )
    throw bad();
  const seq = get(o, "s");
  const at = get(o, "t");
  const r = get(o, "r");
  const offset = get(o, "o");
  if (get(o, "q") !== check.identity) throw bad();
  if (typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 0 || seq > check.latest)
    throw bad();
  if (typeof at !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(at)) throw bad();
  if (typeof r !== "number" || !Number.isSafeInteger(r) || r < 0) throw bad();
  if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 1) throw bad();
  if (r !== check.restoreCount) {
    throw new ReadError("handle_expired", "the position is from before a restore", {
      reason: "restored",
      param: "position",
    });
  }
  checkRange(get(o, "w"), check.range, "position");
  // A deletion confirmed or cancelled since the first page (04-contract §15), before the write
  // check below, which it would meet too, so that the reason says so.
  if (check.deletionChangedAt > seq) {
    throw new ReadError(
      "handle_expired",
      "a deletion was confirmed or cancelled since the first page",
      {
        reason: "deletion_changed",
        param: "position",
      },
    );
  }
  // The statement reads the tables as they are now: it cannot read them as they were after the
  // first page's operation, so a write since makes the later pages another result.
  if (seq !== check.latest) {
    throw new ReadError("handle_expired", "the data changed since the first page was read", {
      reason: "expired",
      param: "position",
    });
  }
  return { range: check.range, seq, at: at as Instant, restoreCount: r, offset };
}

// --- former names -------------------------------------------------------------------------------

/** Names the visible tables and fields had in the last 10 schema versions (11 «Names»). */
async function formerNamesOf(
  tx: ReadTx,
  slots: readonly {
    readonly slot: SlotId;
    readonly sv: number;
    readonly tables: SqlSlot["tables"];
  }[],
): Promise<Map<string, NonNullable<SqlSlot["formerNames"]>>> {
  const out = new Map<string, NonNullable<SqlSlot["formerNames"]>>();
  if (slots.length === 0) return out;
  const per = await formerVersions(
    tx,
    slots.map((s) => s.slot),
  );
  for (const s of slots) {
    const f = formerNamesFrom(s.tables, per.get(s.slot) ?? []);
    if (f !== undefined) out.set(s.slot, f);
  }
  return out;
}

/**
 * The names `tables` (a slot's tables at one version) had in `recent` (the versions before it, the
 * latest first) and no longer have: undefined when none.
 */
function formerNamesFrom(
  tables: SqlSlot["tables"],
  recent: readonly CompiledSchema[],
): NonNullable<SqlSlot["formerNames"]> | undefined {
  const formerTables: { name: string; table: TableId }[] = [];
  const fields: { table: TableId; name: string; field: FieldId }[] = [];
  for (const old of recent) {
    for (const ot of old.tables) {
      const now = tables.find((t) => t.id === ot.id);
      if (now === undefined) continue;
      if (ot.name !== now.name) formerTables.push({ name: ot.name, table: now.id as TableId });
      for (const of of ot.fields) {
        const nf = (now.fields as readonly { id: string; name: string }[]).find(
          (f) => f.id === of.id,
        );
        if (nf !== undefined && nf.name !== of.name)
          fields.push({ table: now.id as TableId, name: of.name, field: of.id as FieldId });
      }
    }
  }
  return formerTables.length > 0 || fields.length > 0
    ? { tables: formerTables, fields }
    : undefined;
}

// --- the cells of a row -------------------------------------------------------------------------

type Cell = string | number | boolean | null;

const TIMESTAMPTZ = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)(\.\d+)?\+00$/;

const DATE_TEXT = /^\d{4}-\d\d-\d\d$/;
/** A year before 0001 (`… BC`) or after 9999 (five digits), which PostgreSQL computes and the contract has no form for. */
const OUT_OF_YEARS = /^\d{5,}-\d\d-\d\d| BC$/;
const outOfRange = () =>
  new ReadError("sql_rejected", "a date is out of range (0001-01-01 to 9999-12-31)", {
    reason: "runtime",
  });

/** One cell as the contract gives it, from the text the database gave (a boolean as it is). */
function cellOf(type: OutputColumn["type"], v: unknown): Cell {
  if (v === null || v === undefined) return null;
  if (typeof v === "boolean") return v;
  const text = String(v);
  switch (type) {
    case "integer":
    case "decimal":
    case "quantity":
      return canonical(rationalOf(text));
    case "date":
      if (!DATE_TEXT.test(text) || text.startsWith("0000")) throw outOfRange();
      return text;
    case "unknown": {
      // A time stamp is an instant in the event format's form; anything else is text.
      if (OUT_OF_YEARS.test(text)) throw outOfRange();
      const m = TIMESTAMPTZ.exec(text);
      return m === null ? text : instantText(Date.parse(`${m[1]}T${m[2]}${m[3] ?? ""}Z`));
    }
    default:
      return text;
  }
}

/** The page of the statement: every column as text (a boolean as it is), `limit` rows from `offset`. */
function pageOf(main: Statement, columns: readonly OutputColumn[], offset: number, limit: number) {
  const cols = columns.map((c, i) =>
    c.type === "boolean" ? `"p"."c${i + 1}"` : `CAST("p"."c${i + 1}" AS text) AS "c${i + 1}"`,
  );
  return {
    text: `SELECT ${cols.join(", ")} FROM (${main.text}) AS "p" OFFSET ${offset} LIMIT ${limit}`,
    params: main.params,
  };
}

// --- the read record ----------------------------------------------------------------------------

interface Recorded {
  readonly rows: ReadRow[];
  readonly coarse: TableId[];
  readonly marks: InputMarks & { readonly possibly_affected?: number };
}

/** The identities each statement gives, run in the read transaction: undefined for more than the cap. */
async function identitiesOf(
  tx: ReadTx,
  t: TableRead,
  arm: () => Promise<void>,
): Promise<string[] | undefined> {
  const ids = new Set<string>();
  for (const s of t.refs) {
    if (s === undefined) return undefined;
    await arm();
    const r = await tx.query<{ id: string | null }>(s.text, s.params);
    // The null-extended side of an outer join has no row: nothing was read of it.
    for (const x of r.rows) if (x.id !== null) ids.add(String(x.id));
    if (r.rows.length >= IDENTITY_CAP || ids.size > READ_ROWS_THRESHOLD) return undefined;
  }
  return [...ids];
}

/** `marked`: whose impact query's marks are counted; undefined for none (reads not recorded). */
async function recordedOf(
  tx: ReadTx,
  marked: string | undefined,
  tables: readonly TableRead[],
  restore: number,
  identities: ReadonlyMap<string, string[] | undefined>,
): Promise<Recorded> {
  const rows: ReadRow[] = [];
  const coarse: TableId[] = [];
  const flagged = {
    disputed: new Set<string>(),
    awaiting: new Set<string>(),
    flagged: new Set<string>(),
  };
  const items = new Set<ItemId>();
  // Rows whose values rest on a changed premise, once each (`table/row`), on any field or segment
  // in effect, as the other kinds are counted here.
  const premised = new Set<string>();
  // Rows the caller has an impact query's mark on (`possibly_affected`), once each, by entity; a
  // table read whole counts its marked rows, as the other kinds are counted there.
  const affected = new Set<string>();
  const mark = (table: string, row: string, flags: readonly { flag: string; item: ItemId }[]) => {
    for (const f of flags) {
      if (f.flag === "disputed" || f.flag === "awaiting" || f.flag === "flagged") {
        flagged[f.flag].add(`${table}/${row}`);
        items.add(f.item);
      }
    }
  };
  for (const t of tables) {
    const id = t.table.id as TableId;
    const ids = identities.get(`${t.slot}/${t.table.id}`);
    if (ids === undefined) {
      coarse.push(id);
      if (t.table.kind === "base") {
        for (const [row, flags] of await readTableFlags(tx, id)) mark(id, row, flags);
        for (const row of (await changedPremiseCovers(tx, t.table as CompiledBaseTable)).keys())
          premised.add(`${id}/${row}`);
        if (marked !== undefined)
          for (const row of await markedRows(tx, marked, t.table as CompiledBaseTable))
            affected.add(`${id}/${row}`);
      }
      continue;
    }
    if (t.table.kind === "derived") {
      for (const target of ids) rows.push({ table: id, target });
      continue;
    }
    const facts = await rowFacts(tx, t.table as CompiledBaseTable, ids);
    for (const target of ids) {
      const op = facts.ver.get(target);
      rows.push({
        table: id,
        target,
        ...(op !== undefined ? { ver: { op: op as never, restoreCount: restore } } : {}),
      });
    }
    for (const [row, flags] of await readFlagsOf(tx, id, ids)) mark(id, row, flags);
    for (const row of (await changedPremiseCovers(tx, t.table as CompiledBaseTable, ids)).keys())
      premised.add(`${id}/${row}`);
    if (marked === undefined) continue;
    const marks = await marksOn(tx, marked, id, ids);
    for (const target of ids)
      if (shownReason(marks, target) !== undefined) affected.add(`${id}/${target}`);
  }
  return {
    rows,
    coarse,
    marks: {
      disputed: flagged.disputed.size,
      awaiting: flagged.awaiting.size,
      flagged: flagged.flagged.size,
      premise_changed: premised.size,
      ...(affected.size > 0 ? { possibly_affected: affected.size } : {}),
      items: [...items].sort().slice(0, 10),
    },
  };
}

/**
 * The business time a read is recorded with: the one condition all its state table references
 * share (a point, or a stretch), none when they differ, where the impact query then reads it as
 * the whole time (more reports, never fewer).
 */
function validOf(times: readonly { readonly read: ReadValid }[]): ReadValid | undefined {
  const [first] = times;
  if (first === undefined) return undefined;
  const same = times.every((t) => JSON.stringify(t.read) === JSON.stringify(first.read));
  return same ? first.read : undefined;
}

// --- the operation ------------------------------------------------------------------------------

/** Field-level visibility is not in this version: a call carrying it is refused before anything runs. */
export function refuseFieldLevel(v: Visibility): void {
  if (v.kind === "scoped" && v.slots.some((s) => s.tables?.some((t) => t.fields !== undefined))) {
    throw new ReadError("internal", "visibility by field is not implemented", {
      reason: "not_implemented",
    });
  }
}

/**
 * Sets the session a caller's statement runs in, for the transaction, and gives what puts it back.
 * With a `reader`, its role too, where it may read every one of `tables`, those the statement as
 * rewritten names: asked once, here, before it runs. Whether the role may be set goes by the
 * session's user, as the database judges it, not by a role the login sets by default. Where it may
 * not, the statement runs as it would without one, and the reader is told.
 */
async function enterSession(
  tx: ReadTx,
  tables: readonly string[],
  reader: SqlReader | undefined,
): Promise<{ readonly leave: () => Promise<void> }> {
  const was = (
    reader === undefined
      ? await tx.query<{ search_path: string }>("SHOW search_path")
      : await tx.query<{ search_path: string; role: string; readable: number | null }>(
          `SELECT current_setting('search_path') AS search_path, current_setting('role') AS role, (
             SELECT CASE WHEN pg_has_role(session_user, r.oid, 'SET')
                 AND has_schema_privilege(r.oid, 'public', 'USAGE') THEN (
               SELECT count(*)::int FROM pg_catalog.pg_class c
                 JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
               WHERE n.nspname = 'public' AND c.relname = ANY($2::text[])
                 AND has_table_privilege(r.oid, c.oid, 'SELECT')) END
             FROM pg_catalog.pg_roles r WHERE r.rolname = $1) AS readable`,
          [reader.role, tables] as never,
        )
  ).rows[0] as { search_path?: string; role?: string; readable?: number | null } | undefined;
  if (was?.search_path === undefined) throw new Error("the search path is not readable");
  const as = reader !== undefined && was.readable === tables.length ? reader.role : undefined;
  if (reader !== undefined && as === undefined)
    reader.onMissing?.(typeof was.readable === "number" ? tables.length - was.readable : undefined);
  const settings =
    "set_config('standard_conforming_strings', 'on', true), set_config('search_path', 'pg_catalog', true)";
  if (as === undefined) await tx.query(`SELECT ${settings}`);
  else await tx.query(`SELECT ${settings}, set_config('role', $1, true)`, [as]);
  return {
    leave: async () => {
      const path = was.search_path as string;
      if (as === undefined) await tx.query("SELECT set_config('search_path', $1, true)", [path]);
      else
        await tx.query("SELECT set_config('role', $2, true), set_config('search_path', $1, true)", [
          path,
          was.role as string,
        ]);
    },
  };
}

export async function sqlInTx(tx: ReadTx, input: SqlInput): Promise<SqlOutput> {
  const begun = (input.clock ?? (() => performance.now()))();
  const params = input.params;
  if (!isObj(params)) throw invalid("malformed", "");
  refuseFieldLevel(input.visibility);
  for (const k of keysOf(params)) if (!SQL_KEYS.has(k)) throw invalid("malformed", k);

  // The call's own values, before anything is read.
  const sql = get(params, "sql");
  if (sql === undefined) throw invalid("missing", "sql");
  if (typeof sql !== "string") throw invalid("malformed", "sql");
  let values: Scalar[] = [];
  if (has(params, "params")) {
    const v = get(params, "params");
    if (!Array.isArray(v)) throw invalid("malformed", "params");
    v.forEach((x, i) => {
      if (x !== null && typeof x !== "string" && typeof x !== "number" && typeof x !== "boolean")
        throw invalid("malformed", `params/${i}`);
    });
    values = v as Scalar[];
  }
  let rowsPerPage = SQL_DEFAULT_ROWS;
  if (has(params, "max_rows")) {
    const n = get(params, "max_rows");
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > SQL_MAX_ROWS)
      throw invalid("malformed", "max_rows");
    rowsPerPage = n;
  }
  const task = taskOf(params, input.task);
  let at: Instant = input.now;
  const atGiven = has(params, "at");
  if (atGiven) {
    const v = get(params, "at");
    const p = typeof v === "string" ? parseDateTime(v, "UTC", false) : undefined;
    if (p === undefined || !p.ok || p.assumed) throw invalid("malformed", "at");
    at = instantText(p.epochMs);
  }

  // From here on statements run, each as the role noted when the tenant was opened, never with
  // another set: the application-layer role a transaction may set is reset before anything else
  // runs in it (02-architecture §8 «Application-layer storage»), and a role left set is a fault.
  if (input.role !== undefined) {
    const own = (await tx.query<{ own: boolean }>("SELECT current_user = $1 AS own", [input.role]))
      .rows[0]?.own;
    if (own !== true)
      throw new ReadError(
        "internal",
        "restricted SQL would run with a role other than the tenant's when it was opened",
      );
  }
  // The names the call can see, and the statement bound against them.
  const visible = await visibleSlots(tx, input.visibility);
  const former = await formerNamesOf(tx, visible);
  const slots: SqlSlot[] = visible.map((s) => ({
    slot: s.slot,
    name: s.name,
    timezone: s.timezone,
    sv: s.sv,
    tables: s.tables,
    ...(former.has(s.slot) ? { formerNames: former.get(s.slot) as FormerNames } : {}),
  }));
  const checked = checkSql({ sql, params: values, slots, context: "S" });
  if (!checked.ok) throw refused(checked.error);
  const { analysis } = checked;

  // The page asked for: its position fixes the evaluation time of the first page.
  const restore = await restoreCount(tx);
  const latest = await logPosition(tx);
  const identity = digest({ sql, params: values, at: atGiven ? at : null });
  const position = has(params, "position")
    ? decodePosition(String(get(params, "position")), {
        identity,
        restoreCount: restore,
        latest,
        range: rangeOf(input.visibility),
        // Confined to the slots of the tables it names (04-contract §15).
        deletionChangedAt: await deletionChangedAt(
          tx,
          reachOf(input.visibility, [...analysis.slots.keys()]),
        ),
      })
    : undefined;
  if (position !== undefined && !atGiven) at = position.at;
  const offset = position === undefined ? 0 : position.offset;

  // The values of `$n`, converted by the type each was found to have.
  const converted = new Map<number, SqlValue>();
  for (const [n, t] of analysis.params)
    converted.set(n, convertParam(values[n - 1] as Scalar, t, n - 1));
  const warnings: ReadWarning[] = [];
  const call = callOf(at, (n) => converted.get(n) as SqlValue, warnings);
  let rewritten: ReturnType<typeof rewriteSql>;
  try {
    rewritten = rewriteSql({
      analysis,
      slots,
      call,
      ...(input.linked !== undefined
        ? {
            linked: new Map([...input.linked].map(([id, l]) => [id, l.cells])),
            linkedWindows: new Map(
              [...input.linked].flatMap(([id, l]) =>
                l.window !== undefined ? [[id, l.window] as const] : [],
              ),
            ),
          }
        : {}),
    });
  } catch (e) {
    if (e instanceof SqlNotImplemented) throw notImplemented("sql", e.message);
    if (e instanceof SqlRuntime)
      throw new ReadError("sql_rejected", e.message, { reason: "runtime" });
    throw e;
  }

  // The session, then the statement.
  const session = await enterSession(tx, rewritten.physical, input.reader);
  if (input.timeoutMs !== undefined) {
    if (!Number.isSafeInteger(input.timeoutMs) || input.timeoutMs < 1)
      throw new Error("a statement timeout is a whole number of milliseconds");
  }
  // One deadline for the whole call: each statement gets what is left of it, not a limit of its own.
  const clock = input.clock ?? (() => performance.now());
  const arm = async (): Promise<void> => {
    if (input.timeoutMs === undefined) return;
    const left = input.timeoutMs - (clock() - begun);
    if (left < 1) {
      throw new ReadError("sql_timeout", "the query ran past its time limit", {
        elapsed_ms: Math.round(clock() - begun),
      });
    }
    await tx.query(`SET LOCAL statement_timeout = ${Math.floor(left)}`);
  };
  await arm();
  const page = pageOf(rewritten.main, analysis.columns, offset, rowsPerPage + 1);
  let fetched: readonly Record<string, unknown>[];
  const identities = new Map<string, string[] | undefined>();
  try {
    fetched = (await tx.query<Record<string, unknown>>(page.text, page.params)).rows;
    // What the statement read, from the same state: one statement of each table's level.
    for (const t of rewritten.tables)
      identities.set(`${t.slot}/${t.table.id}`, await identitiesOf(tx, t, arm));
  } catch (e) {
    // Not the database's: the transaction goes on taking statements, as the role it had.
    if (e instanceof ReadError) {
      // Cancelled by the last statement's limit: the transaction is aborted, and runs nothing more.
      await session.leave().catch(() => {});
      throw e;
    }
    // Refused by the database, for want of a privilege too: never run again as another role.
    throw failed(e, clock() - begun, input.onDatabaseError ?? logDatabaseError);
  }
  // Under the last statement's limit still.
  await session.leave().catch((e: unknown) => {
    throw failed(e, clock() - begun, input.onDatabaseError ?? logDatabaseError);
  });

  const shown = fetched.slice(0, rowsPerPage);
  // Linked tables read: one fetch a call, so no later page (04-contract «Reading linked tables»).
  const linked = [...(input.linked?.values() ?? [])];
  const result: SqlReadResult = {
    sv: Object.fromEntries([...analysis.slots.values()].map((s) => [s.name, s.sv])),
    columns: analysis.columns,
    rows: shown.map((r) => analysis.columns.map((c, i) => cellOf(c.type, r[`c${i + 1}`]))),
    ...(linked.length > 0
      ? {
          linked: linked.map((l) => l.read),
          ...(fetched.length > rowsPerPage ? { truncated: { shown: shown.length } } : {}),
        }
      : fetched.length > rowsPerPage
        ? {
            next_position: encodePosition(identity, {
              range: rangeOf(input.visibility),
              seq: position?.seq ?? latest,
              at,
              restoreCount: restore,
              offset: offset + rowsPerPage,
            }),
          }
        : {}),
  };

  const recorded = await recordedOf(
    tx,
    input.readsUnrecorded === true ? undefined : input.actor,
    rewritten.tables,
    restore,
    identities,
  );
  const readIds = [
    ...new Set([
      ...rewritten.tables.map((t) => t.table.id as string),
      ...(input.linked?.keys() ?? []),
    ]),
  ];
  const outWarnings = [
    ...analysis.warnings,
    ...new Map(warnings.map((w) => [JSON.stringify(w), w])).values(),
    // One for each expression read as another form, in the order of the text.
    ...rewritten.warnings,
  ];
  const valid = validOf(rewritten.times);
  const slotsRead = [...analysis.slots];
  const only = slotsRead.length === 1 ? slotsRead[0] : undefined;
  const entry: ReadEntry = {
    read: input.read,
    actor: input.actor,
    task,
    at: input.now,
    // The state read: a later page's is the first page's.
    pos: (position?.seq ?? latest) as never,
    operation: "sql",
    ...(only !== undefined ? { slot: only[0] as SlotId, sv: only[1].sv } : {}),
    // The one table the statement read, linked tables counted.
    ...(readIds.length === 1 ? { table: readIds[0] as TableId } : {}),
    shape: fingerprintOf(analysis),
    ...(valid !== undefined ? { valid } : {}),
    rows: recorded.rows,
    // A linked table read is recorded at table level, with the rows fetched (decision §3).
    coarse: [...recorded.coarse, ...[...(input.linked?.keys() ?? [])].map((id) => id as TableId)],
    ...(linked.length > 0 ? { fetchedRows: linked.reduce((n, l) => n + l.fetchedRows, 0) } : {}),
    ...(input.origin !== undefined ? { origin: input.origin } : {}),
    // `sql` is no read of a row's version for the fallback, only of the slot's `sv`.
    lastRead: slotsRead.map(([slot, s]) => ({
      kind: "sv" as const,
      target: slot,
      op: s.sv,
      restoreCount: 0,
    })),
  };
  return {
    result: {
      ...result,
      ...(outWarnings.length > 0 ? { warnings: outWarnings } : {}),
      marks_summary: recorded.marks,
    },
    entry,
    tables: readIds as TableId[],
  };
}

/**
 * The linked tables a statement reads, each with the range to ask its provider for (04-contract
 * «Reading linked tables»): the union of its references' `FOR VALID_TIME FROM … TO …`, or, when none has
 * one, the default window up to the evaluation time. Read before the fetch, outside the read
 * transaction that runs the statement; a statement the checks refuse gives none here and is
 * refused there.
 */
export async function sqlLinkedRefs(tx: ReadTx, input: SqlInput): Promise<LinkedSqlRef[]> {
  const params = input.params;
  if (!isObj(params)) return [];
  const sql = get(params, "sql");
  if (typeof sql !== "string") return [];
  const given = has(params, "params") ? get(params, "params") : [];
  if (!Array.isArray(given)) return [];
  const values = given as Scalar[];
  let at: Instant = input.now;
  if (has(params, "at")) {
    const v = get(params, "at");
    const p = typeof v === "string" ? parseDateTime(v, "UTC", false) : undefined;
    if (p === undefined || !p.ok || p.assumed) return [];
    at = instantText(p.epochMs);
  }
  const visible = await visibleSlots(tx, input.visibility);
  const former = await formerNamesOf(tx, visible);
  const slots: SqlSlot[] = visible.map((s) => ({
    slot: s.slot,
    name: s.name,
    timezone: s.timezone,
    sv: s.sv,
    tables: s.tables,
    ...(former.has(s.slot) ? { formerNames: former.get(s.slot) as FormerNames } : {}),
  }));
  const checked = checkSql({ sql, params: values, slots, context: "S" });
  if (!checked.ok) return [];
  const { analysis } = checked;
  const converted = new Map<number, SqlValue>();
  try {
    for (const [n, t] of analysis.params)
      converted.set(n, convertParam(values[n - 1] as Scalar, t, n - 1));
  } catch {
    return [];
  }
  const call = callOf(at, (n) => converted.get(n) as SqlValue, []);
  const byTable = new Map<string, LinkedSqlRef[]>();
  for (const [ref, rt] of analysis.tables) {
    const slot = slots.find((s) => s.slot === rt.slot);
    const t = slot?.tables.find((x) => x.id === rt.table);
    if (slot === undefined || t === undefined) continue;
    // A derived table computed when read: the linked tables its rule reads, fetched whole.
    if (t.kind === "derived" && computedAtRead(t)) {
      const ids = new Set(t.rule.depends_on.map((d) => d.table as string));
      for (const l of slot.tables)
        if (l.kind === "linked" && ids.has(l.id))
          byTable.set(l.id, [
            ...(byTable.get(l.id) ?? []),
            { slot, table: l, whole: true, derived: `${slot.name}.${t.name}` },
          ]);
      continue;
    }
    if (t.kind !== "linked") continue;
    const zone = slot.timezone;
    let one: LinkedSqlRef;
    if (ref.time !== undefined && ref.time.k === "during" && t.time.type === "event") {
      const timeField = t.time.field;
      const byDay = t.fields.find((f) => f.id === timeField)?.type === "date";
      const end = (o: typeof ref.time.from) => {
        const v = call.operand(o, byDay ? "date" : "instant", zone);
        return (byDay ? instantText(startOfDay(v as never, zone)) : v) as Instant;
      };
      one = { slot, table: t, range: { from: end(ref.time.from), to: end(ref.time.to) } };
    } else if (t.time.type === "event") {
      one = { slot, table: t, ...linkedWindow(t, at as Instant, zone) };
    } else one = { slot, table: t };
    byTable.set(t.id, [...(byTable.get(t.id) ?? []), one]);
  }
  // One fetch a table: the union of its references' ranges (04-contract «Reading linked tables»).
  return [...byTable.values()].map((refs) => {
    const first = refs[0] as LinkedSqlRef;
    const direct = refs.find((r) => r.defaultWindowHours !== undefined && r.range !== undefined);
    const forRule = refs.find((r) => r.whole === true);
    if (forRule !== undefined)
      return {
        slot: first.slot,
        table: first.table,
        whole: true,
        ...(forRule.derived !== undefined ? { derived: forRule.derived } : {}),
        // A reference with no time clause read beside it keeps its default window: said too.
        ...(direct !== undefined
          ? { defaultWindowHours: direct.defaultWindowHours as number }
          : {}),
        ...(direct?.range?.to !== undefined
          ? { window: windowOf(first, direct.range.from, direct.range.to) }
          : {}),
      };
    const ranges = refs.map((r) => r.range).filter((r) => r !== undefined);
    if (ranges.length === 0) return first;
    const from = ranges.map((r) => r.from).sort()[0] as Instant;
    const to = ranges.some((r) => r.to === undefined)
      ? undefined
      : (ranges
          .map((r) => r.to as string)
          .sort()
          .at(-1) as Instant);
    return {
      slot: first.slot,
      table: first.table,
      range: { from, ...(to !== undefined ? { to } : {}) },
      // The references with no time clause keep the default window, however wide the fetch: said
      // whenever there is one (04-contract-types `LinkedRead`).
      ...(direct !== undefined ? { defaultWindowHours: direct.defaultWindowHours as number } : {}),
      // A reference with no time clause keeps (and is recorded with) its default window, whatever
      // range the fetch took (11-restricted-sql «An event linked table»).
      ...(direct?.range?.to !== undefined
        ? { window: windowOf(first, direct.range.from, direct.range.to) }
        : {}),
    };
  });
}

// --- analysis for the service -------------------------------------------------------------------

/** What a statement resolves to (`analyzeSqlInTx`): table and field IDs, each once, in order. */
export interface SqlNames {
  readonly tables: readonly { readonly slot: SlotId; readonly table: TableId }[];
  /**
   * The result can change with the evaluation instant alone: `saveslot_now()` or
   * `saveslot_today()` in any spelling `sql` reads as them (`now()`, `CURRENT_TIMESTAMP`, …), or a
   * state table read without a time clause (the segment holding the instant).
   */
  readonly usesNow: boolean;
  readonly fields: readonly {
    readonly slot: SlotId;
    readonly table: TableId;
    readonly field: FieldId;
  }[];
  /**
   * The slots a table is named with by the slot's name (`slot_name.table_name`), each once, in
   * order: such a name stops resolving once the slot is renamed (07-schema-evolution «How long an
   * old name is still recognized»), where a bare table name does not.
   */
  readonly qualifiedSlots: readonly SlotId[];
}

/**
 * The version `analyzeSqlInTx` was asked to bind a slot at is not one the slot was ever switched
 * to (none of that number, a version above the current one, or a draft's that never took effect).
 */
export class UnknownVersion extends Error {
  override readonly name = "UnknownVersion";
}

/**
 * SQL analysis (02-architecture §4 «Contract operations and internal operations», `analyzeSql`):
 * one restricted statement checked and bound as `sql` binds it, against what `visibility` sees
 * and the names of the last 10 schema versions, and the table and field IDs its names resolve to.
 * It is not executed and no read is recorded. The service works out an Artifact's
 * `affected_artifacts` from it (12-artifacts/04-lifecycle §5).
 *
 * The check is `sql`'s whole front end: names are resolved in the same pass that infers types, so
 * a statement whose types no longer agree is refused here too, as `sql` refuses it.
 * `paramCount`: how many positional parameters the caller will give, as `sql`'s `params`.
 *
 * `at`: the slot `at.slot` bound at its version `at.sv` instead of the current one (the base version
 * of a schema draft, 12-artifacts/04-lifecycle §5): its name and tables then, and the names they had in the last
 * 10 versions retired before `at.sv`, counted as `sql` counts them back from the current version.
 * The other visible slots are bound at their current version. A version the slot was never switched
 * to: `UnknownVersion`. A slot not visible (removed, or out of range) is not bound at all, as `sql`.
 */
export async function analyzeSqlInTx(
  tx: ReadTx,
  input: {
    readonly sql: string;
    readonly paramCount: number;
    readonly visibility: Visibility;
    readonly at?: { readonly slot: SlotId; readonly sv: number };
  },
): Promise<SqlNames> {
  const visible = await visibleSlots(tx, input.visibility);
  const at = input.at;
  const atSlot = at === undefined ? undefined : visible.find((s) => s.slot === at.slot);
  let atVersion: { name: string; tables: SqlSlot["tables"]; formerNames?: FormerNames } | undefined;
  if (at !== undefined && atSlot !== undefined) {
    const version = await switchedVersionAt(tx, at.slot, at.sv);
    if (version === undefined)
      throw new UnknownVersion(`${at.slot} was never switched to version ${at.sv}`);
    let tables: SqlSlot["tables"] | undefined;
    try {
      tables = visibleTables(input.visibility, at.slot, version.compiled.tables);
    } catch (e) {
      if (e instanceof FieldVisibilityNotImplemented) throw new ReadError("internal", e.message);
      throw e;
    }
    const names = formerNamesFrom(tables ?? [], version.former);
    atVersion = {
      name: version.compiled.name,
      tables: tables ?? [],
      ...(names !== undefined ? { formerNames: names } : {}),
    };
  }
  const former = await formerNamesOf(
    tx,
    visible.filter((s) => s !== atSlot),
  );
  const slots: SqlSlot[] = visible.map((s) =>
    s === atSlot && at !== undefined && atVersion !== undefined
      ? {
          slot: s.slot,
          // The name the slot had then: after a rename, a qualified name written with the old one
          // binds at the old version as it did.
          name: atVersion.name,
          timezone: s.timezone,
          sv: at.sv,
          tables: atVersion.tables,
          ...(atVersion.formerNames !== undefined ? { formerNames: atVersion.formerNames } : {}),
        }
      : {
          slot: s.slot,
          name: s.name,
          timezone: s.timezone,
          sv: s.sv,
          tables: s.tables,
          ...(former.has(s.slot) ? { formerNames: former.get(s.slot) as FormerNames } : {}),
        },
  );
  const checked = checkSql({
    sql: input.sql,
    // Only their number: `checkSql` types a parameter by where it is used, never by its value
    // (`SqlInput.params`), so `null`s bind as the caller's values will. Were it ever to type one by
    // its value, the analysis could differ from a real call.
    params: Array.from({ length: input.paramCount }, () => null),
    slots,
    context: "S",
  });
  if (!checked.ok) throw refused(checked.error);
  const { analysis } = checked;
  const tables = new Map<string, { slot: SlotId; table: TableId }>();
  const qualified = new Set<SlotId>();
  for (const t of analysis.tables.values()) {
    tables.set(`${t.slot}\u0000${t.table}`, { slot: t.slot as SlotId, table: t.table });
    if (t.qualified === true) qualified.add(t.slot as SlotId);
  }
  const fields = new Map<string, { slot: SlotId; table: TableId; field: FieldId }>();
  for (const c of analysis.resolved.values())
    if (c.kind === "field")
      fields.set(`${c.slot}\u0000${c.table}\u0000${c.field}`, {
        slot: c.slot as SlotId,
        table: c.table,
        field: c.field,
      });
  const ordered = <T>(m: Map<string, T>): T[] =>
    [...m.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, v]) => v);
  return {
    tables: ordered(tables),
    fields: ordered(fields),
    usesNow: analysis.usesNow,
    qualifiedSlots: [...qualified].sort(),
  };
}
