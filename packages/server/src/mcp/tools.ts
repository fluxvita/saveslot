// The MCP tools and the contract operations they call (05-surfaces «Tools and the operations they
// map to», «Differences between MCP and the contract», «Annotations», «Parameter descriptions»).
// A tool is named `group_action` and does one thing: several tools call the same operation, each
// with its own part of the parameters, which `toContract` turns into the operation's. A tool is
// listed to a credential that has its scope (05 §1 "The tool list is trimmed by scope").
//
// Every input schema is written in one strict dialect (05 §2 "How `inputSchema` is written"): no
// `additionalProperties`, `prefixItems`, type lists, `oneOf`, `anyOf`, `allOf`, `if` or `not`, and
// no array of objects inside an element of an array of objects. The server does not relax for it:
// `notTaken` refuses a top-level argument a tool does not list, each tool's `refuse` what it does
// not take inside its arrays (record_write's ops, record_upsert's records), and the operation checks
// the rest by the contract; the fields of other elements are not checked against the schema here.

import {
  during as contractDuring,
  duringBack,
  MAX_JSON_DEPTH,
  NOT_IN_THIS_VERSION,
  nestsDeeperThan,
  refuseLevel,
  SOURCE_KINDS,
  sourceRefIn,
  ToolArgumentError,
  WRITE_TOOL_CONTRACT,
  WRITE_TOOL_REFUSE,
  type WriteToolName,
} from "@fluxvita/saveslot-contract";
import {
  ContractError,
  type Operation,
  type Principal,
  type Scope,
  type WriteExtras,
} from "@fluxvita/saveslot-service";
import type { JSONObject } from "@modelcontextprotocol/server";
import type { ToolName } from "./names.ts";
import {
  compose,
  composeDescription,
  type Text,
  TOOL_TEXTS,
  type ToolTexts,
  WRITE_OP_FIELDS,
} from "./texts.ts";

export type { ToolName };

type JsonSchema = JSONObject;
type Args = Readonly<Record<string, unknown>>;

/** A parameter: its JSON Schema without the description, and the description's text. */
interface Param {
  readonly schema: JsonSchema;
  readonly text: Text;
  readonly required?: true;
  /** Listed only with this tool, as a sentence that points to it (05 §9 «Sentences that appear by scope»). */
  readonly needs?: ToolName;
  /** An array of objects: the description of each field of its items. */
  readonly fields?: Readonly<Record<string, Text>>;
}

/** The arguments as the operation takes them, and how to name its parameters back (`paramOf`). */
interface ToContract {
  readonly params: Record<string, unknown>;
  /** A parameter the operation names (`ops/0/revert/undo`), as this tool's (`undo`). */
  readonly paramOf?: (path: string) => string;
  /** What the operation is given besides its parameters: a Spec's text as written. */
  readonly extras?: WriteExtras;
}

export interface Tool {
  readonly name: ToolName;
  readonly operation: Operation;
  /**
   * The scope a credential needs to have the tool listed and to call it. With `anyOf`, any one of
   * those does, and `scope` is the one named when none does.
   */
  readonly scope: Scope;
  readonly anyOf?: readonly Scope[];
  /** The name a host shows a person for the tool (05 §8): plain words, not the identifier. */
  readonly title: string;
  readonly texts: ToolTexts;
  readonly params: Readonly<Record<string, Param>>;
  /**
   * The operation's parameters this tool fills in from its own (`valid_from` and `valid_to` give
   * `valid_during`), by the contract's name; the tool's own name for each is its key in `params`.
   */
  readonly fills?: readonly string[];
  /** The operation's parameters this tool sets itself (`level`, `mode`, `kind`). */
  readonly fixed?: readonly string[];
  /** The operation's parameters MCP does not expose (05 §2), with why. */
  readonly withheld: Readonly<Record<string, string>>;
  /**
   * The arguments as the tool's schema has them, from the forms a host sends when it calls the
   * tool before loading its schema (05 §2 "Forms written without the schema in view"); anything
   * else as it is.
   */
  readonly read?: (args: Args) => Args;
  /** A field inside the arguments MCP does not expose (05 §2), as the path to it, if one is there. */
  readonly refuse?: (args: Args) => string | undefined;
  /** The arguments, checked to be the tool's, as the operation takes them. */
  readonly toContract?: (args: Args) => ToContract;
  /** Every hint stated, the read tools' `destructiveHint: false` too: some hosts require each one (05 §8). */
  readonly annotations: {
    readonly readOnlyHint: boolean;
    readonly destructiveHint: boolean;
    readonly idempotentHint?: boolean;
    readonly openWorldHint: false;
  };
  /** Arguments that are right as they stand, checked against the schema and the kernel. */
  readonly examples: readonly Args[];
  /**
   * Listed only where a provider of linked tables is configured (02-architecture «The provider of
   * linked tables»). A credential limited to some slots has it listed still, and is refused when
   * it calls it (`insufficient_scope`, `all_slots`): so it can learn that a wider range would let it.
   */
  readonly onlyWhere?: { readonly linked: true };
  /**
   * Listed only to a credential that has this scope too (05 §1): calling it by name needs only
   * `scope`, so a credential that is not listed it is still served, never asked to step up.
   */
  readonly listedWith?: Scope;
}

const str: JsonSchema = { type: "string" };
const bool: JsonSchema = { type: "boolean" };
const obj: JsonSchema = { type: "object" };
const names: JsonSchema = { type: "array", items: str };
const int = (minimum: number): JsonSchema => ({ type: "integer", minimum });
const limit = (max: number): JsonSchema => ({ type: "integer", minimum: 1, maximum: max });
const objectOf = (properties: Record<string, JsonSchema>, required: string[] = []): JsonSchema => ({
  type: "object",
  properties,
  ...(required.length > 0 ? { required } : {}),
});

const read = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;
const changes = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const invalid = (message: string, details: Record<string, unknown>) =>
  new ContractError("invalid_argument", message, details as never);

/**
 * An argument given as JSON text (05 §2: an Artifact's `spec`, `patch` and `params`), parsed:
 * text that is not one JSON value of the shape is `invalid_argument` (`malformed`) naming it.
 */
function jsonArg(args: Args, name: string, shape: "object" | "array"): unknown {
  const v = args[name];
  if (v === undefined) return undefined;
  if (typeof v !== "string")
    throw invalid(`${name} is JSON text`, { reason: "malformed", param: name });
  // Over HTTP the value sits a level inside the body: no deeper than the body may hold it there,
  // and refused before it is parsed (05 §13).
  if (nestsDeeperThan(v, MAX_JSON_DEPTH - 1)) {
    throw invalid(`${name} nests deeper than ${MAX_JSON_DEPTH - 1} levels of objects and arrays`, {
      reason: "malformed",
      param: name,
    });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(v);
  } catch {
    throw invalid(`${name} is JSON text`, { reason: "malformed", param: name });
  }
  const isArray = Array.isArray(parsed);
  if (parsed === null || typeof parsed !== "object" || (shape === "array" ? !isArray : isArray)) {
    throw invalid(`${name} is the JSON text of ${shape === "array" ? "an array" : "an object"}`, {
      reason: "malformed",
      param: name,
    });
  }
  return parsed;
}

/** An Artifact write's arguments: `spec` and `patch` parsed, the Spec's text kept as written. */
function artifactWrite(args: Args): ToContract {
  const spec = jsonArg(args, "spec", "object");
  const patch = jsonArg(args, "patch", "array");
  return {
    params: {
      ...args,
      ...(spec !== undefined ? { spec } : {}),
      ...(patch !== undefined ? { patch } : {}),
    },
    ...(spec !== undefined ? { extras: { specText: args["spec"] as string } } : {}),
  };
}

/**
 * A conversion of the contract package's (its write tools', shared with the CLI): its refusal as
 * the contract's error.
 */
function asContract<A extends unknown[], R>(f: (...a: A) => R): (...a: A) => R {
  return (...a) => {
    try {
      return f(...a);
    } catch (e) {
      if (e instanceof ToolArgumentError) throw invalid(e.message, e.details);
      throw e;
    }
  };
}

const during = asContract(contractDuring);
/** Why a write tool refuses a `source_ref` segment (05 §2): this version's MCP does not take it. */
const SOURCE_REF_LATER =
  "a source_ref segment is not taken over MCP in this version (07-scope-v1 §7)";
/** The write tools' conversion and refusals, from the contract package (06-cli §2). */
const writeTool = (n: WriteToolName) => ({
  refuse: (args: Args) => WRITE_TOOL_REFUSE[n](args) ?? sourceRefIn(args),
  toContract: asContract(WRITE_TOOL_CONTRACT[n]),
});

// The items of `where`, `order`, `evidence`, `premises` and `records` are listed as objects: their
// fields are said in the descriptions (05 §9 "Budget"), and the operation checks them by the
// contract, as it checks every argument (05 §2: the server does not relax because the schema is
// written loosely). What MCP does not expose inside them is refused by the tool (`refuse`).
const objects: JsonSchema = { type: "array", items: obj };

/**
 * An op of record_write (04-contract-types §5.1 `WriteOp`), its `acknowledge` with
 * `discard_unseen` only (05 §2), without `revert` (record_undo) and `premises` (record_write's own,
 * at the top), and without what this version does not take.
 */
const WRITE_OP: JsonSchema = objectOf(
  {
    intent: { type: "string", enum: ["insert", "update", "correct", "revoke"] },
    table: str,
    as: str,
    row: str,
    entity: str,
    entity_key: obj,
    external_key: obj,
    ver: str,
    set: obj,
    valid_from: str,
    valid_to: str,
    evidence_refs: { type: "array", items: int(0) },
    evidence_by_field: obj,
    acknowledge: { type: "array", items: { type: "string", enum: ["discard_unseen"] } },
  },
  // record_write has no default intent (an op without one is refused), so it is required.
  ["intent", "table"],
);

/**
 * A table named by `slot` and `table` apart, or by `slot` alone, as one name (05 §2 "Forms written
 * without the schema in view"): `slot` and a bare `table` are `slot.table`; `slot` with no `table`
 * is the table's name, bare or `slot.table`, which the operation resolves as any table name: one
 * visible slot having a bare name reads it, two are `ambiguous_table` with both. A `table` that
 * names its slot already drops a `slot` that is that slot, and keeps any other, which the
 * operation refuses.
 */
const tableNamed = (args: Args): Args => slotAndTable(args, true);

/**
 * The same for the write tools, but for `slot` alone (05 §2): that is not the table's name, since
 * a caller who gave only the slot could then write to a table of that name in another slot. It is
 * refused as a missing `table`, the slot said, for the text to name its tables.
 */
const tableNamedToWrite = (args: Args): Args => slotAndTable(args, false);

function slotAndTable(args: Args, slotAlone: boolean): Args {
  const { slot, table, ...rest } = args;
  if (typeof slot !== "string" || slot === "") return args;
  if (table === undefined) {
    if (slotAlone) return { ...rest, table: slot };
    throw invalid("table is required: a slot alone does not name the table to write to", {
      reason: "missing",
      param: "table",
      slot,
    });
  }
  if (typeof table !== "string" || table === "") return args;
  const dot = table.indexOf(".");
  if (dot < 0) return { ...rest, table: `${slot}.${table}` };
  return fold(table.slice(0, dot)) === fold(slot) ? { ...rest, table } : args;
}

/** A name as the kernel compares names: ASCII letters folded. */
const fold = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());

/**
 * A point in record time as one string (05 §2 "`as_of`, `since` and `until` of `history`"): `#41`
 * (or `41`) is an operation number; with `withRead`, `read:rd_…` and `task:<label>` are what that
 * read or task saw; anything else (a moment, `my_last_read`) is taken as it is, for the operation
 * to judge. A number is taken as it is too.
 */
function recordPoint(v: unknown, withRead: boolean): unknown {
  if (typeof v !== "string") return v;
  const s = v.trim();
  const n = /^#?(0|[1-9][0-9]{0,15})$/.exec(s);
  if (n !== null) return Number(n[1]);
  if (withRead && s.startsWith("read:")) return { read: s.slice("read:".length) };
  if (withRead && s.startsWith("task:")) return { task: s.slice("task:".length) };
  return v;
}

/** The arguments of a tool whose operation takes them as they are, with some set by the tool. */
const withFixed =
  (fixed: Record<string, unknown>) =>
  (args: Args): ToContract => ({ params: { ...args, ...fixed } });

/** The history tools: a mode each, the points in record time read from their strings. */
function historyOf(mode: "timeline" | "as_of" | "changes") {
  return (args: Args): ToContract => {
    const { as_of, since, until, ...rest } = args;
    return {
      params: {
        ...rest,
        ...(mode !== "timeline" ? { mode } : {}),
        ...(as_of !== undefined ? { as_of: recordPoint(as_of, true) } : {}),
        ...(since !== undefined ? { since: recordPoint(since, false) } : {}),
        ...(until !== undefined ? { until: recordPoint(until, false) } : {}),
      },
      // A point read from its string (`read:rd_…`, `task:…`) is an object to the operation: what
      // it names inside one is the tool's as_of, the string as given.
      paramOf: (q) => (q === "as_of" || q.startsWith("as_of/") ? "as_of" : q),
    };
  };
}

/** The draft tools' own parameters; any other the service names is a path inside the document. */
const DRAFT_PARAMS: ReadonlySet<string> = new Set(["document", "idempotency_key", "task"]);

/**
 * A document of slot_create has `base_version: null` (or none); one of slot_change has a version.
 * A document that is no object is refused here, as `malformed` `document`: before the service
 * would take it as a new slot's (and refuse a scoped credential for that) or name no parameter.
 * What the service names inside the document is named back as this check names it,
 * `document/<path>`.
 */
function draftOf(creates: boolean) {
  return (args: Args): ToContract => {
    const doc = args["document"];
    if (doc !== undefined && (doc === null || typeof doc !== "object" || Array.isArray(doc))) {
      throw invalid("the document is a JSON object: the whole schema document", {
        reason: "malformed",
        param: "document",
      });
    }
    const paramOf = (q: string) =>
      q === "" ? "document" : DRAFT_PARAMS.has(q) ? q : `document/${q}`;
    if (doc !== undefined) {
      const base = (doc as Record<string, unknown>)["base_version"];
      if (creates && base !== undefined && base !== null) {
        throw invalid(
          "a new slot's document has base_version null; to change a slot, use slot_change",
          {
            reason: "malformed",
            param: "document/base_version",
          },
        );
      }
      if (!creates && (base === undefined || base === null)) {
        throw invalid(
          "a changed slot's document keeps its base_version; to create a slot, use slot_create",
          {
            reason: base === undefined ? "missing" : "malformed",
            param: "document/base_version",
          },
        );
      }
      if (creates && base === undefined) {
        return { params: { ...args, document: { ...doc, base_version: null } }, paramOf };
      }
    }
    return { params: args, paramOf };
  };
}

const TEXT = TOOL_TEXTS;
const p = <N extends ToolName>(n: N, k: keyof (typeof TEXT)[N]["params"]): Text =>
  (TEXT[n].params as Record<string, Text>)[k as string] as Text;

/** A row or entity, as the history tools and record_undo take one. */
const target = <N extends "history_show" | "history_as_of" | "history_changes" | "record_undo">(
  n: N,
) => ({
  row: { schema: str, text: p(n, "row" as never) },
  entity: { schema: str, text: p(n, "entity" as never) },
  entity_key: { schema: obj, text: p(n, "entity_key" as never) },
});

const R = `r_${"1".repeat(26)}`;

/**
 * `detail` takes only its default, `concise`, in this version: a parameter with nothing to choose
 * is left out of the tool list (05 §9 "Sentences that do not appear in this version"); `detailed`
 * comes with P2, and the parameter with it.
 */
const DETAIL_LATER = "only concise in this version; detailed comes with P2 (05 §9.1)";

/** The tools of this version, in the order they are listed. */
export const TOOLS: readonly Tool[] = [
  {
    name: "slot_list",
    operation: "catalog",
    scope: "saveslot.read",
    title: TEXT.slot_list.title,
    texts: TEXT.slot_list,
    params: {
      slot: { schema: str, text: p("slot_list", "slot") },
      limit: { schema: limit(200), text: p("slot_list", "limit") },
      cursor: { schema: str, text: p("slot_list", "cursor") },
      task: { schema: str, text: p("slot_list", "task") },
    },
    fixed: ["level"],
    withheld: {
      include_profiles:
        "the list's row counts are for a client's home page in one call; this version's MCP tools take no new parameter (05 §2)",
      counts:
        "each slot's row and pending counts are for the viewer's slot list; this version's MCP tools take no new parameter (05 §2)",
    },
    toContract: withFixed({ level: "list" }),
    annotations: read,
    examples: [{}, { limit: 10 }, { slot: "ledger" }],
  },
  {
    name: "slot_describe",
    operation: "catalog",
    scope: "saveslot.read",
    title: TEXT.slot_describe.title,
    texts: TEXT.slot_describe,
    params: {
      tables: {
        schema: { ...names, minItems: 1, maxItems: 10 },
        text: p("slot_describe", "tables"),
        required: true,
      },
      task: { schema: str, text: p("slot_describe", "task") },
    },
    fixed: ["level"],
    withheld: {},
    toContract: withFixed({ level: "table" }),
    annotations: read,
    examples: [{ tables: ["ledger.expenses"] }],
  },
  {
    name: "slot_definition",
    operation: "catalog",
    scope: "saveslot.read",
    // Its document is for changing a slot, so it is listed where slot_change is; the read itself
    // is saveslot.read's (04-contract §12), as over HTTP and the CLI.
    listedWith: "saveslot.schema",
    title: TEXT.slot_definition.title,
    texts: TEXT.slot_definition,
    params: {
      slot: { schema: str, text: p("slot_definition", "slot"), required: true },
      draft: { schema: str, text: p("slot_definition", "draft") },
      task: { schema: str, text: p("slot_definition", "task") },
    },
    fixed: ["level"],
    withheld: {},
    toContract: withFixed({ level: "schema" }),
    annotations: read,
    examples: [{ slot: "ledger" }, { slot: "ledger", draft: `d_${"1".repeat(16)}` }],
  },
  {
    name: "record_lookup",
    operation: "lookup",
    scope: "saveslot.read",
    title: TEXT.record_lookup.title,
    texts: TEXT.record_lookup,
    params: {
      about: { schema: str, text: p("record_lookup", "about"), required: true },
      period: { schema: str, text: p("record_lookup", "period") },
      group_by: {
        schema: { type: "string", enum: ["day", "week", "month", "year"] },
        text: p("record_lookup", "group_by"),
      },
      rows: {
        schema: { type: "integer", minimum: 0, maximum: 50 },
        text: p("record_lookup", "rows"),
      },
      task: { schema: str, text: p("record_lookup", "task") },
    },
    withheld: {},
    annotations: read,
    examples: [
      { about: "food spending", period: "this month" },
      {
        about: "ledger.expenses",
        period: "last 14 days",
        group_by: "week",
        rows: 0,
        task: "weekly-review",
      },
    ],
  },
  {
    name: "record_read",
    operation: "query",
    scope: "saveslot.read",
    title: TEXT.record_read.title,
    texts: TEXT.record_read,
    params: {
      table: { schema: str, text: p("record_read", "table"), required: true },
      where: { schema: objects, text: p("record_read", "where") },
      order: { schema: objects, text: p("record_read", "order") },
      // An empty list is refused (`malformed`): the schema says so before the call.
      fields: { schema: { ...names, minItems: 1 }, text: p("record_read", "fields") },
      valid_at: { schema: str, text: p("record_read", "valid_at") },
      valid_from: { schema: str, text: p("record_read", "valid_from") },
      valid_to: { schema: str, text: p("record_read", "valid_to") },
      clip: { schema: bool, text: p("record_read", "clip") },
      coalesce: { schema: bool, text: p("record_read", "coalesce") },
      at: { schema: str, text: p("record_read", "at") },
      include_revoked: { schema: bool, text: p("record_read", "include_revoked") },
      limit: { schema: limit(200), text: p("record_read", "limit") },
      cursor: { schema: str, text: p("record_read", "cursor") },
      task: { schema: str, text: p("record_read", "task") },
    },
    fills: ["valid_during"],
    withheld: {
      detail: DETAIL_LATER,
      row: "one row by its ID is for the viewer's record page; this version's MCP tools take no new parameter (05 §2)",
      entity:
        "one entity by its ID is for the viewer's record page; this version's MCP tools take no new parameter (05 §2)",
    },
    read: tableNamed,
    toContract: (args) => {
      const { valid_from, valid_to, ...rest } = args;
      const stretch = during(valid_from, valid_to, "");
      return {
        params: { ...rest, ...(stretch !== undefined ? { valid_during: stretch } : {}) },
        paramOf: (q) => duringBack("")(q) ?? q,
      };
    },
    annotations: read,
    examples: [
      { table: "ledger.expenses" },
      {
        table: "expenses",
        where: [{ field: "note", op: "contains", value: "tea" }],
        order: [{ field: "date", dir: "asc" }],
        fields: ["date", "note"],
        valid_from: "2026-11-01",
        limit: 5,
        task: "weekly-review",
      },
    ],
  },
  {
    name: "record_sql",
    operation: "sql",
    scope: "saveslot.read",
    title: TEXT.record_sql.title,
    texts: TEXT.record_sql,
    params: {
      sql: { schema: str, text: p("record_sql", "sql"), required: true },
      // A value is a string, a number, true or false, or null: no one type, and a type list is
      // not in the dialect, so the items say none (05 §2).
      params: { schema: { type: "array", items: {} }, text: p("record_sql", "params") },
      max_rows: { schema: limit(1000), text: p("record_sql", "max_rows") },
      at: { schema: str, text: p("record_sql", "at") },
      task: { schema: str, text: p("record_sql", "task") },
    },
    withheld: {
      cursor:
        "no next page over MCP: the text says there are more rows, to narrow or aggregate (05 §3)",
    },
    // The statement under `query`, as hosts call it before loading the schema (05 §2).
    read: (args) => {
      const { query, ...rest } = args;
      return typeof query === "string" && rest["sql"] === undefined
        ? { ...rest, sql: query }
        : args;
    },
    annotations: read,
    examples: [
      { sql: "SELECT count(*) AS n FROM expenses" },
      {
        sql: "SELECT note, count(*) AS n FROM expenses WHERE date >= $1 GROUP BY 1 ORDER BY 2 DESC",
        params: ["2026-11-01"],
        max_rows: 20,
        task: "weekly-review",
      },
    ],
  },
  {
    name: "history_show",
    operation: "history",
    scope: "saveslot.read",
    title: TEXT.history_show.title,
    texts: TEXT.history_show,
    params: {
      table: { schema: str, text: p("history_show", "table"), required: true },
      ...target("history_show"),
      expand_sources: { schema: bool, text: p("history_show", "expand_sources") },
      limit: { schema: limit(200), text: p("history_show", "limit") },
      cursor: { schema: str, text: p("history_show", "cursor") },
      task: { schema: str, text: p("history_show", "task") },
    },
    fixed: ["mode"],
    withheld: {
      external_key: "a read takes no source key (04-contract-types §1.5)",
      key: "history takes no derived row as its target (05 §9.1)",
    },
    read: tableNamed,
    toContract: historyOf("timeline"),
    annotations: read,
    examples: [{ table: "ledger.expenses", row: R }],
  },
  {
    name: "history_as_of",
    operation: "history",
    scope: "saveslot.read",
    title: TEXT.history_as_of.title,
    texts: TEXT.history_as_of,
    params: {
      table: { schema: str, text: p("history_as_of", "table"), required: true },
      ...target("history_as_of"),
      as_of: { schema: str, text: p("history_as_of", "as_of"), required: true },
      valid_at: { schema: str, text: p("history_as_of", "valid_at") },
      limit: { schema: limit(200), text: p("history_as_of", "limit") },
      cursor: { schema: str, text: p("history_as_of", "cursor") },
      task: { schema: str, text: p("history_as_of", "task") },
    },
    fixed: ["mode"],
    withheld: { detail: DETAIL_LATER },
    read: tableNamed,
    toContract: historyOf("as_of"),
    annotations: read,
    examples: [
      { table: "ledger.expenses", row: R, as_of: "#1" },
      { table: "expenses", row: R, as_of: "task:weekly-review" },
    ],
  },
  {
    name: "history_changes",
    operation: "history",
    scope: "saveslot.read",
    title: TEXT.history_changes.title,
    texts: TEXT.history_changes,
    params: {
      table: { schema: str, text: p("history_changes", "table"), required: true },
      ...target("history_changes"),
      since: { schema: str, text: p("history_changes", "since"), required: true },
      until: { schema: str, text: p("history_changes", "until") },
      limit: { schema: limit(200), text: p("history_changes", "limit") },
      cursor: { schema: str, text: p("history_changes", "cursor") },
      task: { schema: str, text: p("history_changes", "task") },
    },
    fixed: ["mode"],
    withheld: {},
    read: tableNamed,
    toContract: historyOf("changes"),
    annotations: read,
    examples: [
      { table: "ledger.expenses", since: "#1" },
      { table: "expenses", since: "#1", until: "2026-12-01T00:00:00Z", limit: 5 },
    ],
  },
  {
    name: "source_find",
    operation: "sources",
    scope: "saveslot.read",
    title: TEXT.source_find.title,
    texts: TEXT.source_find,
    params: {
      // Not empty: no words to find is the list, asked for by leaving q out (05 §1).
      q: { schema: { type: "string", minLength: 1 }, text: p("source_find", "q") },
      slot: { schema: str, text: p("source_find", "slot") },
      kind: { schema: { type: "string", enum: [...SOURCE_KINDS] }, text: p("source_find", "kind") },
      from: { schema: str, text: p("source_find", "from") },
      to: { schema: str, text: p("source_find", "to") },
      limit: { schema: limit(200), text: p("source_find", "limit") },
      cursor: { schema: str, text: p("source_find", "cursor") },
      task: { schema: str, text: p("source_find", "task") },
    },
    fixed: ["mode"],
    withheld: {},
    // With words to find, a search; without, the list (05 §1).
    toContract: (args) => ({
      params: { ...args, mode: args["q"] !== undefined ? "search" : "list" },
    }),
    annotations: read,
    examples: [
      {},
      { slot: "ledger", kind: "user_message", limit: 5 },
      { q: "lunch" },
      // Without `slot`, a moment needs its offset: the refusal of one without it shows this (05 §6).
      { from: "2026-11-03T00:00:00+08:00", to: "2026-11-04T00:00:00+08:00" },
    ],
  },
  {
    name: "source_get",
    operation: "sources",
    scope: "saveslot.read",
    title: TEXT.source_get.title,
    texts: TEXT.source_get,
    params: {
      id: { schema: str, text: p("source_get", "id"), required: true },
      task: { schema: str, text: p("source_get", "task") },
    },
    fixed: ["mode"],
    withheld: {},
    toContract: withFixed({ mode: "get" }),
    annotations: read,
    examples: [{ id: `s_${"1".repeat(16)}` }],
  },
  {
    name: "pending_list",
    operation: "pending",
    scope: "saveslot.read",
    title: TEXT.pending_list.title,
    texts: TEXT.pending_list,
    params: {
      slot: { schema: str, text: p("pending_list", "slot") },
      type: {
        schema: {
          type: "string",
          enum: ["conflict", "awaiting_confirmation", "flagged", "schema_change", "deletion"],
        },
        text: p("pending_list", "type"),
      },
      status: {
        schema: { type: "string", enum: ["open", "resolved", "superseded", "all"] },
        text: p("pending_list", "status"),
      },
      limit: { schema: limit(200), text: p("pending_list", "limit") },
      cursor: { schema: str, text: p("pending_list", "cursor") },
      task: { schema: str, text: p("pending_list", "task") },
    },
    withheld: {
      summary:
        "each item's one-line summary without values is for the viewer's pending list; this version's MCP tools take no new parameter (05 §2)",
    },
    annotations: read,
    examples: [{}, { slot: "ledger", status: "all", limit: 5 }],
  },
  {
    name: "pending_show",
    operation: "pending",
    scope: "saveslot.read",
    title: TEXT.pending_show.title,
    texts: TEXT.pending_show,
    params: {
      id: { schema: str, text: p("pending_show", "id"), required: true },
      task: { schema: str, text: p("pending_show", "task") },
    },
    withheld: {},
    annotations: read,
    examples: [{ id: `pi_${"1".repeat(16)}` }],
  },
  {
    name: "deletion_preview",
    operation: "deletion_preview",
    scope: "saveslot.read",
    title: TEXT.deletion_preview.title,
    texts: TEXT.deletion_preview,
    params: {
      sources: {
        schema: { type: "array", minItems: 1, items: str },
        text: p("deletion_preview", "sources"),
      },
      slot_id: {
        schema: str,
        text: p("deletion_preview", "slot_id"),
        needs: "deletion_apply",
      },
      task: { schema: str, text: p("deletion_preview", "task") },
    },
    fixed: ["kind"],
    withheld: {
      confirm:
        "the preview again by a dc_ is for a caller that got one from someone else; an agent previews again (05 §2)",
      rows: "not in this version (04-contract-types §0.2)",
      limit: "a preview has no page in this version (05 §3)",
      cursor: "a preview has no page in this version (05 §3)",
    },
    // The kind follows from which is given (05 §2): `slot_id` a whole slot, `sources` otherwise.
    // Exactly one of them; null, which a client filling optional parameters sends, is not given.
    toContract: ({ sources, slot_id, ...rest }) => {
      const [bySources, bySlot] = [sources ?? undefined, slot_id ?? undefined];
      if (bySources !== undefined && bySlot !== undefined)
        throw invalid("give exactly one of sources and slot_id", {
          reason: "mutually_exclusive",
          param: "slot_id",
        });
      const whole = bySlot !== undefined;
      return {
        params: {
          ...rest,
          ...(bySources !== undefined ? { sources: bySources } : {}),
          ...(whole ? { slot_id: bySlot } : {}),
          kind: whole ? "slot" : "privacy",
        },
        paramOf: (q) => (q === "kind" ? (whole ? "slot_id" : "sources") : q),
      };
    },
    annotations: read,
    examples: [{ sources: [`s_${"1".repeat(16)}`] }],
  },
  {
    name: "record_write",
    operation: "write",
    scope: "saveslot.write",
    title: TEXT.record_write.title,
    texts: TEXT.record_write,
    params: {
      sv: { schema: int(1), text: p("record_write", "sv") },
      // Its segments' fields are said in the description, which a model reads; the server holds
      // the argument to all of them (05 §9 "counted in the budget").
      evidence: { schema: objects, text: p("record_write", "evidence") },
      op_evidence: { schema: objects, text: p("record_write", "op_evidence") },
      ops: {
        schema: { type: "array", minItems: 1, items: WRITE_OP },
        text: p("record_write", "ops"),
        fields: WRITE_OP_FIELDS,
        required: true,
      },
      premises: { schema: objects, text: p("record_write", "premises") },
      idempotency_key: { schema: str, text: p("record_write", "idempotency_key") },
      task: { schema: str, text: p("record_write", "task") },
    },
    // `premises` goes into the ops (05 §2).
    fills: ["ops"],
    withheld: {
      mode: "jobs are not in this version (04-contract-types §0.2)",
      "ops/*/evidence":
        "an op's own evidence is op_evidence, at the top, each segment with its op (05 §2)",
      "evidence/*/kind": SOURCE_REF_LATER,
      "op_evidence/*/kind": SOURCE_REF_LATER,
    },
    ...writeTool("record_write"),
    annotations: changes,
    examples: [
      {
        sv: 1,
        evidence: [{ kind: "user_message", text: "tea, 11-16" }],
        ops: [
          { intent: "insert", table: "ledger.expenses", set: { date: "2026-11-16", note: "tea" } },
        ],
        task: "examples",
      },
    ],
  },
  {
    name: "record_undo",
    operation: "write",
    scope: "saveslot.write",
    title: TEXT.record_undo.title,
    texts: TEXT.record_undo,
    params: {
      table: { schema: str, text: p("record_undo", "table"), required: true },
      ...target("record_undo"),
      undo: { schema: int(1), text: p("record_undo", "undo"), required: true },
      include_later: { schema: bool, text: p("record_undo", "include_later") },
      evidence: { schema: objects, text: p("record_undo", "evidence") },
      idempotency_key: { schema: str, text: p("record_undo", "idempotency_key") },
      task: { schema: str, text: p("record_undo", "task") },
    },
    fills: ["ops"],
    withheld: {
      sv: "an undo names no field: the version its write was in is the one undone (05 §2)",
      "evidence/*/kind": SOURCE_REF_LATER,
    },
    read: tableNamedToWrite,
    ...writeTool("record_undo"),
    annotations: changes,
    examples: [{ table: "ledger.expenses", row: R, undo: 1 }],
  },
  {
    name: "record_upsert",
    operation: "write",
    scope: "saveslot.write",
    title: TEXT.record_upsert.title,
    texts: TEXT.record_upsert,
    params: {
      table: { schema: str, text: p("record_upsert", "table"), required: true },
      records: {
        schema: { type: "array", minItems: 1, items: obj },
        text: p("record_upsert", "records"),
        required: true,
      },
      sv: { schema: int(1), text: p("record_upsert", "sv") },
      evidence: { schema: objects, text: p("record_upsert", "evidence") },
      idempotency_key: { schema: str, text: p("record_upsert", "idempotency_key") },
      task: { schema: str, text: p("record_upsert", "task") },
    },
    fills: ["ops"],
    withheld: { "evidence/*/kind": SOURCE_REF_LATER },
    read: tableNamedToWrite,
    ...writeTool("record_upsert"),
    annotations: changes,
    examples: [
      {
        // Its table is an example's, as slot_create's is: not a table to write to.
        table: "example_slot.example_table",
        records: [{ key: { source_id: "w-1" }, set: { minutes: 30 } }],
        evidence: [{ kind: "tool_result", text: "workouts export, 1 record" }],
      },
    ],
  },
  {
    name: "pending_resolve",
    operation: "resolve",
    // The service's rule for resolve: any decision scope lets it in; the one the item's type needs
    // is checked when it is called (04-contract §6).
    scope: "saveslot.write",
    anyOf: ["saveslot.write", "saveslot.schema", "saveslot.delete"],
    title: TEXT.pending_resolve.title,
    texts: TEXT.pending_resolve,
    params: {
      id: { schema: str, text: p("pending_resolve", "id"), required: true },
      decision: {
        schema: {
          // The items are conflicts, changes awaiting confirmation, flagged records (`keep`,
          // `revoke`), schema changes and deletions (`cancel`).
          type: "string",
          enum: [
            "keep_effective",
            "take_candidate",
            "take_previous",
            "confirm",
            "reject",
            "keep",
            "revoke",
            "cancel",
          ],
        },
        text: p("pending_resolve", "decision"),
        required: true,
      },
      item_ver: { schema: str, text: p("pending_resolve", "item_ver") },
      candidate: { schema: int(0), text: p("pending_resolve", "candidate") },
      note: { schema: str, text: p("pending_resolve", "note") },
      evidence: { schema: objects, text: p("pending_resolve", "evidence") },
      idempotency_key: { schema: str, text: p("pending_resolve", "idempotency_key") },
      task: { schema: str, text: p("pending_resolve", "task") },
    },
    withheld: {
      evidence_by_field: "not taken in the first version (04-contract-types §5.2)",
      diff_upto: "migration differences are not in this version (04-contract-types §0.2)",
      rows: "migration differences are not in this version (04-contract-types §0.2)",
    },
    refuse: refuseLevel,
    annotations: changes,
    examples: [
      { id: `pi_${"1".repeat(16)}`, decision: "confirm", item_ver: `iv_${"1".repeat(16)}.1.0` },
    ],
  },
  {
    name: "slot_create",
    operation: "schema_draft",
    scope: "saveslot.schema",
    title: TEXT.slot_create.title,
    texts: TEXT.slot_create,
    params: {
      document: { schema: obj, text: p("slot_create", "document"), required: true },
      idempotency_key: { schema: str, text: p("slot_create", "idempotency_key") },
      task: { schema: str, text: p("slot_create", "task") },
    },
    withheld: {},
    toContract: draftOf(true),
    // 05 §8: creating a slot only adds one; submitting the same one again gives the same receipt.
    annotations: { ...changes, destructiveHint: false },
    // The shape of a document only: its names say they are an example, not a table to copy.
    examples: [
      {
        document: {
          slot: "example_slot",
          base_version: null,
          timezone: "UTC",
          tables: [
            {
              name: "example_table",
              kind: "base",
              description: "an example: one row per happening",
              time: { type: "event", field: "day" },
              fields: [
                { name: "day", type: "date", required: true, description: "the day it happened" },
                { name: "what", type: "text", required: true, description: "what happened" },
              ],
            },
          ],
        },
        task: "examples",
      },
    ],
  },
  {
    name: "slot_change",
    operation: "schema_draft",
    scope: "saveslot.schema",
    title: TEXT.slot_change.title,
    texts: TEXT.slot_change,
    params: {
      document: { schema: obj, text: p("slot_change", "document"), required: true },
      idempotency_key: { schema: str, text: p("slot_change", "idempotency_key") },
      task: { schema: str, text: p("slot_change", "task") },
    },
    withheld: {},
    toContract: draftOf(false),
    // 05 §8: it can rename or drop tables, which take effect once the user confirms them.
    annotations: changes,
    examples: [
      {
        document: {
          slot: "example_slot",
          base_version: 1,
          timezone: "UTC",
          tables: [
            {
              id: "t1",
              name: "example_table",
              kind: "base",
              description: "an example: one row per happening",
              time: { type: "event", field: "day" },
              fields: [
                {
                  id: "f1",
                  name: "day",
                  type: "date",
                  required: true,
                  description: "the day it happened",
                },
              ],
            },
          ],
        },
      },
    ],
  },
  {
    name: "deletion_apply",
    operation: "delete",
    scope: "saveslot.delete",
    title: TEXT.deletion_apply.title,
    texts: TEXT.deletion_apply,
    params: {
      confirm: { schema: str, text: p("deletion_apply", "confirm"), required: true },
      idempotency_key: { schema: str, text: p("deletion_apply", "idempotency_key") },
      task: { schema: str, text: p("deletion_apply", "task") },
    },
    withheld: {
      immediate: "only a whole slot's deletion takes it, confirmed by a user session only (05 §2)",
    },
    // 05 §8: destructive; the same `dc_` again gives the first receipt.
    annotations: changes,
    examples: [{ confirm: `dc_${"1".repeat(22)}` }],
  },
  {
    name: "channel_list",
    operation: "channels.list",
    scope: "saveslot.read",
    onlyWhere: { linked: true },
    title: TEXT.channel_list.title,
    texts: TEXT.channel_list,
    params: {},
    withheld: {},
    annotations: read,
    examples: [{}],
  },
  {
    name: "channel_tables",
    operation: "channels.tables",
    scope: "saveslot.read",
    onlyWhere: { linked: true },
    title: TEXT.channel_tables.title,
    texts: TEXT.channel_tables,
    params: {
      channel: { schema: str, text: p("channel_tables", "channel"), required: true },
    },
    withheld: {},
    annotations: read,
    examples: [{ channel: "ch_example" }],
  },
  {
    name: "skill_read",
    operation: "skills",
    // Listed where slot_create is (05 §1): the guides are for setting up a new kind of record. The
    // operation needs only saveslot.read; HTTP and the command line give it to any reader.
    scope: "saveslot.schema",
    title: TEXT.skill_read.title,
    texts: TEXT.skill_read,
    params: {
      id: { schema: str, text: p("skill_read", "id") },
      file: { schema: str, text: p("skill_read", "file") },
      task: { schema: str, text: p("skill_read", "task") },
    },
    withheld: {},
    annotations: read,
    examples: [{}, { id: "fitness-log" }],
  },
  // 05 §1, §2: listed only with saveslot.artifact, the three reads too, though the contract's reads
  // need only saveslot.read: an Agent that cannot use Artifacts pays nothing for their texts.
  {
    name: "artifact_blocks",
    operation: "artifact.catalog",
    scope: "saveslot.artifact",
    title: TEXT.artifact_blocks.title,
    texts: TEXT.artifact_blocks,
    params: {
      block_type: { schema: str, text: p("artifact_blocks", "block_type") },
      task: { schema: str, text: p("artifact_blocks", "task") },
    },
    withheld: {},
    annotations: read,
    examples: [{}, { block_type: "stats" }],
  },
  {
    name: "artifact_list",
    operation: "artifact.list",
    scope: "saveslot.artifact",
    title: TEXT.artifact_list.title,
    texts: TEXT.artifact_list,
    params: {
      slot: { schema: str, text: p("artifact_list", "slot") },
      cursor: { schema: str, text: p("artifact_list", "cursor") },
      task: { schema: str, text: p("artifact_list", "task") },
    },
    withheld: {
      limit: "a page shows what the result budget lets it; the cursor goes on from there (05 §2)",
    },
    annotations: read,
    examples: [{}, { slot: "health" }],
  },
  {
    name: "artifact_get",
    operation: "artifact.get",
    scope: "saveslot.artifact",
    title: TEXT.artifact_get.title,
    texts: TEXT.artifact_get,
    params: {
      artifact: { schema: str, text: p("artifact_get", "artifact"), required: true },
      rev: { schema: int(1), text: p("artifact_get", "rev") },
      evaluate: { schema: bool, text: p("artifact_get", "evaluate") },
      params: { schema: str, text: p("artifact_get", "params") },
      check: { schema: bool, text: p("artifact_get", "check") },
      cursor: { schema: str, text: p("artifact_get", "cursor") },
      task: { schema: str, text: p("artifact_get", "task") },
    },
    withheld: {
      limit: "a page shows what the result budget lets it; the cursor goes on from there (05 §2)",
    },
    toContract: (args) => {
      const params = jsonArg(args, "params", "object");
      return { params: { ...args, ...(params !== undefined ? { params } : {}) } };
    },
    annotations: read,
    examples: [
      { artifact: "ar_0123456789ABCDEF" },
      {
        artifact: "ar_0123456789ABCDEF",
        evaluate: true,
        params: '{"period":{"preset":"last_30_days"}}',
        check: true,
      },
    ],
  },
  {
    name: "artifact_create",
    operation: "artifact.create",
    scope: "saveslot.artifact",
    title: TEXT.artifact_create.title,
    texts: TEXT.artifact_create,
    params: {
      slot: { schema: str, text: p("artifact_create", "slot"), required: true },
      spec: { schema: str, text: p("artifact_create", "spec"), required: true },
      idempotency_key: { schema: str, text: p("artifact_create", "idempotency_key") },
      task: { schema: str, text: p("artifact_create", "task") },
    },
    withheld: {
      note: "a revision's note is for people, written on the command line or in the viewer (05 §2)",
    },
    toContract: artifactWrite,
    // 05 §8: it only adds a view; idempotent on the server.
    annotations: { ...changes, destructiveHint: false },
    examples: [
      {
        slot: "health",
        spec: '{"spec_version":1,"title":"Weight","queries":{"w":{"sql":"SELECT day, kg FROM weight ORDER BY day"}},"blocks":[{"id":"trend","type":"chart","query":"w","kind":"line","x":"day","y":["kg"]}]}',
      },
    ],
  },
  {
    name: "artifact_update",
    operation: "artifact.update",
    scope: "saveslot.artifact",
    title: TEXT.artifact_update.title,
    texts: TEXT.artifact_update,
    params: {
      artifact: { schema: str, text: p("artifact_update", "artifact"), required: true },
      base_rev: { schema: str, text: p("artifact_update", "base_rev"), required: true },
      spec: { schema: str, text: p("artifact_update", "spec") },
      patch: { schema: str, text: p("artifact_update", "patch") },
      task: { schema: str, text: p("artifact_update", "task") },
    },
    withheld: {
      note: "a revision's note is for people, written on the command line or in the viewer (05 §2)",
      idempotency_key:
        "with base_rev, the same request again gives the first receipt: a new key has no use (05 §2)",
    },
    toContract: artifactWrite,
    // 05 §8: it replaces the view the user sees.
    annotations: changes,
    examples: [
      {
        artifact: "ar_0123456789ABCDEF",
        base_rev: "3.0",
        patch: '[{"op":"replace","path":"/title","value":"Weight, weekly"}]',
      },
    ],
  },
  {
    name: "artifact_delete",
    operation: "artifact.delete",
    scope: "saveslot.artifact",
    title: TEXT.artifact_delete.title,
    texts: TEXT.artifact_delete,
    params: {
      artifact: { schema: str, text: p("artifact_delete", "artifact"), required: true },
      base_rev: { schema: str, text: p("artifact_delete", "base_rev"), required: true },
      task: { schema: str, text: p("artifact_delete", "task") },
    },
    withheld: {
      idempotency_key:
        "with base_rev, the same request again gives the first receipt: a new key has no use (05 §2)",
    },
    annotations: changes,
    examples: [{ artifact: "ar_0123456789ABCDEF", base_rev: "3.0" }],
  },
];

/** Whether `principal` may call `tool`: its scope, or any of its `anyOf`. */
export const mayCall = (principal: Principal, tool: Tool): boolean =>
  (tool.anyOf ?? [tool.scope]).some((x) => principal.scopes.includes(x));

/** Where the tools are listed: whether a provider of linked tables is configured. */
export interface ToolsWhere {
  readonly linked: boolean;
}

/** The tools this version does not offer (the contract package's), for the server's callers. */
export { NOT_IN_THIS_VERSION };

/** The tools listed to `principal`. */
export function toolsFor(
  principal: Principal,
  where: ToolsWhere = { linked: false },
): readonly Tool[] {
  return callableBy(principal, where).filter(
    (t) => t.listedWith === undefined || principal.scopes.includes(t.listedWith),
  );
}

/**
 * The tools `principal` may call: those listed to it, and those listed only with a scope their
 * call does not need (`listedWith`, 05 §1), which it may still call by name.
 */
export function callableBy(
  principal: Principal,
  where: ToolsWhere = { linked: false },
): readonly Tool[] {
  return TOOLS.filter(
    (t) =>
      !NOT_IN_THIS_VERSION.has(t.name) &&
      mayCall(principal, t) &&
      (t.onlyWhere === undefined || where.linked),
  );
}

/**
 * An array's schema with each field of its items described: every field the items have must have
 * a text, and every text a field, so that a field added later is not left without one.
 */
function withFields(
  schema: JsonSchema,
  fields: Readonly<Record<string, Text>> | undefined,
  listed: ReadonlySet<ToolName>,
): JsonSchema {
  if (fields === undefined) return schema;
  const items = schema["items"] as JsonSchema;
  const props = items["properties"] as Record<string, JsonSchema>;
  const names = Object.keys(props);
  if (names.length !== Object.keys(fields).length || names.some((n) => !Object.hasOwn(fields, n)))
    throw new Error(`the fields described are not the items' fields: ${names.join(", ")}`);
  const described: Record<string, JsonSchema> = {};
  for (const n of names)
    described[n] = { ...props[n], description: compose(fields[n] as Text, listed) };
  return { ...schema, items: { ...items, properties: described } };
}

/** A tool as `tools/list` gives it to a credential whose tools are `listed`. */
export function describe(tool: Tool, listed: ReadonlySet<ToolName>) {
  const properties: Record<string, JsonSchema> = {};
  const required: string[] = [];
  for (const [name, param] of Object.entries(tool.params)) {
    if (param.needs !== undefined && !listed.has(param.needs)) continue;
    // A parameter another one's description already explains has none of its own.
    const said = compose(param.text, listed);
    properties[name] = {
      ...withFields(param.schema, param.fields, listed),
      ...(said !== "" ? { description: said } : {}),
    };
    if (param.required) required.push(name);
  }
  return {
    name: tool.name,
    title: tool.title,
    description: composeDescription(tool.texts.description, listed),
    inputSchema: {
      type: "object" as const,
      properties,
      ...(required.length > 0 ? { required } : {}),
    },
    // The title also among the annotations: MCP's display order is `title`, then
    // `annotations.title`, then `name`, and some hosts read only the annotations.
    annotations: { title: tool.title, ...tool.annotations },
  };
}

/**
 * The first argument the tool does not take, as a path: a top-level parameter its schema does not
 * list (answered by the MCP side with `invalid_argument`: 05 §9 "Sentences that do not appear in
 * this version"), or a field inside one that MCP does not expose (05 §2).
 */
/** A reference to the spec in a text, `(05 §2)`, `(04-contract-types §0.2)`: not for an agent. */
const SPEC_REF = /\s*\([0-9]{2}[^()]*§[^()]*\)/g;

/** Why a tool does not take a parameter, as an agent is told it: the text without spec references. */
export function withheldWhy(tool: Pick<Tool, "withheld">, param: string): string | undefined {
  // A path inside a list (`ops/0/evidence`) as the tool lists it, each index a `*`.
  const key = param.replace(/\/\d+(?=\/|$)/g, "/*");
  const why = Object.hasOwn(tool.withheld, key) ? tool.withheld[key] : undefined;
  return why?.replace(SPEC_REF, "");
}

export function notTaken(tool: Tool, args: Args): string | undefined {
  return Object.keys(args).find((k) => !Object.hasOwn(tool.params, k)) ?? tool.refuse?.(args);
}

/** Every tool's reasons for what it does not take, as `withheldWhy` gives them: saveslot's own words. */
export const WITHHELD_WHY: ReadonlySet<string> = new Set(
  TOOLS.flatMap((t) =>
    Object.keys(t.withheld).flatMap((k) => {
      const why = withheldWhy(t, k);
      return why !== undefined ? [why] : [];
    }),
  ),
);

/** The first parameter the tool requires that `args` does not give (05 §2: what the schema says). */
export function missingParam(tool: Tool, args: Args): string | undefined {
  return Object.entries(tool.params).find(
    ([k, p]) => p.required === true && args[k] === undefined,
  )?.[0];
}
