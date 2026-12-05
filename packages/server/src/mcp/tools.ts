// The MCP tools and the contract operations they call (docs/zh-CN/spec/05-surfaces.md §1, §2,
// §8, §9.1). A tool is listed to a credential that has its scope (05 §1 «工具列表按 scope 裁剪»);
// its parameters are the operation's, less the ones MCP does not expose (05 §2), each of which is
// named in `withheld`.

import { SOURCE_KINDS } from "@fluxvita/saveslot-contract";
import type { Operation, Principal, Scope } from "@fluxvita/saveslot-service";
import type { JSONObject } from "@modelcontextprotocol/server";
import type { ToolName } from "./names.ts";
import {
  CATALOG,
  COMMON,
  compose,
  DRAFT_IDEMPOTENCY_KEY,
  HISTORY,
  IDEMPOTENCY_KEY,
  PENDING,
  QUERY,
  RESOLVE,
  SCHEMA_DRAFT,
  SOURCES,
  SQL,
  type Text,
  WRITE,
  WRITE_OP_FIELDS,
} from "./texts.ts";

export type { ToolName };

type JsonSchema = JSONObject;

/** A parameter: its JSON Schema without the description, and the description's text. */
interface Param {
  readonly schema: JsonSchema;
  readonly text: Text;
  readonly required?: true;
  /** An array of objects: the description of each field of its items (`ops[]`: 05 §9). */
  readonly fields?: Readonly<Record<string, Text>>;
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
  readonly description: Text;
  readonly params: Readonly<Record<string, Param>>;
  /** The operation's parameters MCP does not expose (05 §2), with why. */
  readonly withheld: Readonly<Record<string, string>>;
  /** A field inside the arguments MCP does not expose (05 §2), as the path to it, if one is there. */
  readonly refuse?: (args: Readonly<Record<string, unknown>>) => string | undefined;
  /**
   * The arguments as the tool's schema has them, from the forms a host sends when it calls the
   * tool before loading its schema (05 §2 «看不到 schema 时的写法»); anything else as it is.
   */
  readonly read?: (args: Readonly<Record<string, unknown>>) => Readonly<Record<string, unknown>>;
  /** Every hint stated, the read tools' `destructiveHint: false` too: some hosts require each one (05 §8). */
  readonly annotations: {
    readonly readOnlyHint: boolean;
    readonly destructiveHint: boolean;
    readonly idempotentHint?: boolean;
    readonly openWorldHint: false;
  };
  /** Arguments that are right as they stand, checked against the schema and the kernel. */
  readonly examples: readonly Readonly<Record<string, unknown>>[];
}

const str: JsonSchema = { type: "string" };
const bool: JsonSchema = { type: "boolean" };
const names: JsonSchema = { type: "array", items: str };
const limit = (max: number): JsonSchema => ({ type: "integer", minimum: 1, maximum: max });

const task: Param = { schema: str, text: COMMON.task };
const cursor: Param = { schema: str, text: COMMON.cursor };

/** 04-contract-types §4.3 `WhereOp`. */
const WHERE_OPS = ["=", "!=", "<", "<=", ">", ">=", "in", "contains", "is_null"];

/** An evidence segment (04-contract-types §2), without `level`: MCP does not expose it (05 §2). */
// Which fields go with which kind is said in each field's description, not by a `oneOf` per
// kind: a host may flatten or refuse alternatives inside an array's items. `source_ref` (and its
// `id`) is not taken in this version (05 §9 «这一版不出现的句子»).
const fileRefOnly = (what: string) => `${what} \`file_ref\` only.`;
const SEGMENT: JsonSchema = {
  type: "object",
  properties: {
    kind: { type: "string", enum: ["user_message", "agent_note", "tool_result", "file_ref"] },
    text: {
      ...str,
      description:
        "Required for `user_message`, `agent_note` and `tool_result`; not with `file_ref`.",
    },
    stated_at: {
      ...str,
      description: "Any kind: when the words were said, a moment with its offset.",
    },
    name: { ...str, description: fileRefOnly("The file's name. Required, and for") },
    mime: { ...str, description: fileRefOnly("Its media type. Required, and for") },
    size: {
      type: "integer",
      minimum: 0,
      description: fileRefOnly("Its size in bytes. Required, and for"),
    },
    sha256: { ...str, description: fileRefOnly("Its SHA-256, 64 hex digits. Required, and for") },
    origin: { ...str, description: fileRefOnly("Where it came from. Optional, and for") },
    excerpt: { ...str, description: fileRefOnly("The part of it that matters. Optional, and for") },
  },
  required: ["kind"],
  additionalProperties: false,
};

const keyValues: JsonSchema = { type: "object" };

/**
 * A premise of a write op (04-contract-types §5.1 `PremiseRef`). Which target is given, how many
 * premises and the rest are the kernel's checks, as on every entry.
 */
const PREMISE: JsonSchema = {
  type: "object",
  properties: {
    table: str,
    row: str,
    entity: str,
    entity_key: keyValues,
    fields: names,
    ver: str,
    valid_at: str,
    valid_during: {
      type: "array",
      prefixItems: [str, { type: ["string", "null"] }],
      minItems: 2,
      maxItems: 2,
    },
  },
  required: ["table"],
  additionalProperties: false,
};

/**
 * A write op (04-contract-types §5.1 `WriteOp`), without `acknowledge` (05 §2), and without what
 * this version does not take.
 */
const WRITE_OP: JsonSchema = {
  type: "object",
  properties: {
    intent: { type: "string", enum: ["insert", "update", "correct", "revoke"] },
    table: str,
    row: str,
    entity: str,
    entity_key: keyValues,
    external_key: keyValues,
    ver: str,
    set: { type: "object" },
    revert: {
      type: "object",
      properties: { undo: { type: "integer", minimum: 1 }, include_later: bool },
      required: ["undo"],
      additionalProperties: false,
    },
    valid_from: str,
    valid_to: str,
    // `as`, an op's own `evidence` and `evidence_by_field` are not taken in this
    // version, and not listed (05 §9 «这一版不出现的句子»).
    evidence_refs: { type: "array", items: { type: "integer", minimum: 0 } },
    premises: { type: "array", items: PREMISE },
  },
  required: ["table"],
  additionalProperties: false,
};

/**
 * A table named by `slot` and `table` apart, or by `slot` alone, as one name (05 §2 «看不到 schema
 * 时的写法»): `slot` and a bare `table` are `slot.table`; `slot` with no `table` is the table's name,
 * bare or `slot.table`, which the operation resolves as any table name: one visible slot having a
 * bare name reads it, two are `ambiguous_table` with both. A `table` that names its slot already
 * drops a `slot` that is that slot, and keeps any other, which the operation refuses.
 */
function tableNamed(args: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  const { slot, table, ...rest } = args;
  if (typeof slot !== "string" || slot === "") return args;
  if (table === undefined) return { ...rest, table: slot };
  if (typeof table !== "string" || table === "") return args;
  const dot = table.indexOf(".");
  if (dot < 0) return { ...rest, table: `${slot}.${table}` };
  return fold(table.slice(0, dot)) === fold(slot) ? { ...rest, table } : args;
}

/** A name as the kernel compares names: ASCII letters folded. */
const fold = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());

/** The index of an evidence segment that carries `level`, if any. */
function levelIn(evidence: unknown): number | undefined {
  if (!Array.isArray(evidence)) return undefined;
  const i = evidence.findIndex((e) => e !== null && typeof e === "object" && "level" in e);
  return i < 0 ? undefined : i;
}

/** The tools of this version, in the order they are listed. */
export const TOOLS: readonly Tool[] = [
  {
    name: "saveslot_catalog",
    operation: "catalog",
    scope: "saveslot.read",
    title: CATALOG.title,
    description: CATALOG.description,
    params: {
      level: {
        schema: { type: "string", enum: ["list", "table", "schema"] },
        text: CATALOG.params.level,
      },
      slot: { schema: str, text: CATALOG.params.slot },
      tables: {
        schema: { ...names, minItems: 1, maxItems: 10 },
        text: CATALOG.params.tables,
      },
      draft: { schema: str, text: CATALOG.params.draft },
      limit: { schema: limit(200), text: CATALOG.params.limit },
      cursor,
      task,
    },
    withheld: {},
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    examples: [{}, { level: "list", limit: 10 }, { level: "table", tables: ["ledger.expenses"] }],
  },
  {
    name: "saveslot_query",
    operation: "query",
    scope: "saveslot.read",
    title: QUERY.title,
    description: QUERY.description,
    params: {
      table: { schema: str, text: QUERY.params.table, required: true },
      where: {
        schema: {
          type: "array",
          items: {
            type: "object",
            properties: { field: str, op: { type: "string", enum: WHERE_OPS }, value: {} },
            required: ["field", "op"],
            additionalProperties: false,
          },
        },
        text: QUERY.params.where,
      },
      order: {
        schema: {
          type: "array",
          items: {
            type: "object",
            properties: { field: str, dir: { type: "string", enum: ["asc", "desc"] } },
            required: ["field"],
            additionalProperties: false,
          },
        },
        text: QUERY.params.order,
      },
      fields: { schema: names, text: QUERY.params.fields },
      valid_at: { schema: str, text: QUERY.params.valid_at },
      valid_during: {
        schema: {
          type: "array",
          prefixItems: [str, { type: ["string", "null"] }],
          minItems: 2,
          maxItems: 2,
        },
        text: QUERY.params.valid_during,
      },
      clip: { schema: bool, text: QUERY.params.clip },
      coalesce: { schema: bool, text: QUERY.params.coalesce },
      at: { schema: str, text: QUERY.params.at },
      include_revoked: { schema: bool, text: QUERY.params.include_revoked },
      detail: { schema: { type: "string", enum: ["concise"] }, text: COMMON.detail },
      limit: { schema: limit(200), text: COMMON.limit },
      cursor,
      task,
    },
    withheld: {},
    read: tableNamed,
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    examples: [
      { table: "ledger.expenses" },
      {
        table: "expenses",
        where: [{ field: "note", op: "contains", value: "tea" }],
        order: [{ field: "date", dir: "asc" }],
        fields: ["date", "note"],
        valid_during: ["2026-11-01", null],
        limit: 5,
        detail: "concise",
        task: "weekly-review",
      },
    ],
  },
  {
    name: "saveslot_sql",
    operation: "sql",
    scope: "saveslot.read",
    title: SQL.title,
    description: SQL.description,
    params: {
      sql: { schema: str, text: SQL.params.sql, required: true },
      params: {
        schema: { type: "array", items: { type: ["string", "number", "boolean", "null"] } },
        text: SQL.params.params,
      },
      max_rows: { schema: limit(1000), text: SQL.params.max_rows },
      at: { schema: str, text: SQL.params.at },
      task,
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
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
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
    name: "saveslot_history",
    operation: "history",
    scope: "saveslot.read",
    title: HISTORY.title,
    description: HISTORY.description,
    params: {
      mode: {
        schema: { type: "string", enum: ["timeline", "as_of", "changes"] },
        text: HISTORY.params.mode,
      },
      table: { schema: str, text: HISTORY.params.table, required: true },
      row: { schema: str, text: HISTORY.params.row },
      entity: { schema: str, text: HISTORY.params.entity },
      entity_key: { schema: { type: "object" }, text: HISTORY.params.entity_key },
      expand_sources: { schema: bool, text: HISTORY.params.expand_sources },
      as_of: {
        schema: {
          oneOf: [
            { type: "integer", minimum: 1 },
            str,
            {
              type: "object",
              properties: { read: str },
              required: ["read"],
              additionalProperties: false,
            },
            {
              type: "object",
              properties: { task: str },
              required: ["task"],
              additionalProperties: false,
            },
          ],
        },
        text: HISTORY.params.as_of,
      },
      valid_at: { schema: str, text: HISTORY.params.valid_at },
      since: {
        schema: {
          oneOf: [{ type: "integer", minimum: 0 }, str],
        },
        text: HISTORY.params.since,
      },
      until: {
        schema: {
          oneOf: [{ type: "integer", minimum: 0 }, str],
        },
        text: HISTORY.params.until,
      },
      detail: { schema: { type: "string", enum: ["concise"] }, text: COMMON.detail },
      limit: { schema: limit(200), text: COMMON.limit },
      cursor,
      task,
    },
    withheld: {
      external_key: "a read takes no source key (04-contract-types §1.5)",
      key: "05 §9.1 gives history no derived-row target",
    },
    read: tableNamed,
    // Which parameters go with which `mode` is said in each parameter's description, and the
    // operation refuses a mode with the wrong ones (`mode_mismatch`) or without its own
    // (`missing`): not a top-level `oneOf` by mode, which a host that clamps the arguments to the
    // schema reads as closed branches and strips every other argument against (05 §2).
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    examples: [
      { table: "ledger.expenses", row: `r_${"1".repeat(26)}` },
      { mode: "as_of", table: "expenses", row: `r_${"1".repeat(26)}`, as_of: 1 },
      { mode: "changes", table: "ledger.expenses", since: 1 },
      { mode: "changes", table: "expenses", since: 1, until: "2026-12-01T00:00:00Z", limit: 5 },
    ],
  },
  {
    name: "saveslot_sources",
    operation: "sources",
    scope: "saveslot.read",
    title: SOURCES.title,
    description: SOURCES.description,
    params: {
      mode: {
        schema: { type: "string", enum: ["list", "search", "get"] },
        text: SOURCES.params.mode,
      },
      slot: { schema: str, text: SOURCES.params.slot },
      kind: {
        schema: { type: "string", enum: [...SOURCE_KINDS] },
        text: SOURCES.params.kind,
      },
      from: { schema: str, text: SOURCES.params.from },
      to: { schema: str, text: SOURCES.params.to },
      q: { schema: str, text: SOURCES.params.q },
      id: { schema: str, text: SOURCES.params.id },
      limit: { schema: limit(200), text: COMMON.limit },
      cursor,
      task,
    },
    // `deletion` (with `mode: "deletion_preview"`) is `deletion_preview`'s, a later version's
    // operation (07-scope-v1 P3): not a parameter of `sources`, and not taken.
    withheld: {},
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    examples: [
      {},
      { slot: "ledger", kind: "user_message", limit: 5 },
      { mode: "search", q: "lunch" },
      { mode: "get", id: `s_${"1".repeat(16)}` },
    ],
  },
  {
    name: "saveslot_pending",
    operation: "pending",
    scope: "saveslot.read",
    title: PENDING.title,
    description: PENDING.description,
    params: {
      id: { schema: str, text: PENDING.params.id },
      slot: { schema: str, text: PENDING.params.slot },
      type: {
        schema: {
          type: "string",
          enum: ["conflict", "awaiting_confirmation", "flagged", "schema_change", "deletion"],
        },
        text: PENDING.params.type,
      },
      status: {
        schema: { type: "string", enum: ["open", "resolved", "superseded", "all"] },
        text: PENDING.params.status,
      },
      limit: { schema: limit(200), text: COMMON.limit },
      cursor,
      task,
    },
    withheld: {},
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    examples: [{}, { slot: "ledger", status: "all", limit: 5 }, { id: `pi_${"1".repeat(16)}` }],
  },
  {
    name: "saveslot_write",
    operation: "write",
    scope: "saveslot.write",
    title: WRITE.title,
    description: WRITE.description,
    params: {
      sv: { schema: { type: "integer", minimum: 1 }, text: WRITE.params.sv },
      evidence: { schema: { type: "array", items: SEGMENT }, text: WRITE.params.evidence },
      ops: {
        schema: { type: "array", minItems: 1, items: WRITE_OP },
        text: WRITE.params.ops,
        fields: WRITE_OP_FIELDS,
        required: true,
      },
      idempotency_key: { schema: str, text: IDEMPOTENCY_KEY },
      task,
    },
    withheld: { mode: "jobs are not in this version (04-contract-types §0.2)" },
    refuse: (args) => {
      const ops = Array.isArray(args["ops"]) ? (args["ops"] as unknown[]) : [];
      for (const [i, op] of ops.entries()) {
        if (op !== null && typeof op === "object" && "acknowledge" in op) {
          return `ops/${i}/acknowledge`;
        }
        const at = levelIn((op as { evidence?: unknown } | null)?.evidence);
        if (at !== undefined) return `ops/${i}/evidence/${at}/level`;
      }
      const at = levelIn(args["evidence"]);
      return at !== undefined ? `evidence/${at}/level` : undefined;
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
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
    name: "saveslot_resolve",
    operation: "resolve",
    // The service's rule for resolve: any decision scope lets it in; the one the item's type needs
    // is checked when it is called (04-contract §6).
    scope: "saveslot.write",
    anyOf: ["saveslot.write", "saveslot.schema", "saveslot.delete"],
    title: RESOLVE.title,
    description: RESOLVE.description,
    params: {
      id: { schema: str, text: RESOLVE.params.id, required: true },
      decision: {
        schema: {
          // This version's items are conflicts, changes awaiting confirmation and schema changes;
          // the other decisions come with flagged items (P2) and deletions (P3).
          type: "string",
          enum: ["keep_effective", "take_candidate", "take_previous", "confirm", "reject"],
        },
        text: RESOLVE.params.decision,
        required: true,
      },
      item_ver: { schema: str, text: RESOLVE.params.item_ver },
      candidate: { schema: { type: "integer", minimum: 0 }, text: RESOLVE.params.candidate },
      note: { schema: str, text: RESOLVE.params.note },
      evidence: { schema: { type: "array", items: SEGMENT }, text: RESOLVE.params.evidence },
      idempotency_key: { schema: str, text: IDEMPOTENCY_KEY },
      task,
    },
    withheld: {
      evidence_by_field: "not taken in this version (07-scope-v1 P2)",
      diff_upto: "migration differences are not in this version (04-contract-types §0.2)",
      rows: "migration differences are not in this version (04-contract-types §0.2)",
    },
    refuse: (args) => {
      const at = levelIn(args["evidence"]);
      return at !== undefined ? `evidence/${at}/level` : undefined;
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    examples: [
      { id: `pi_${"1".repeat(16)}`, decision: "confirm", item_ver: `iv_${"1".repeat(16)}.1.0` },
    ],
  },
  {
    name: "saveslot_schema_draft",
    operation: "schema_draft",
    scope: "saveslot.schema",
    title: SCHEMA_DRAFT.title,
    description: SCHEMA_DRAFT.description,
    params: {
      document: { schema: { type: "object" }, text: SCHEMA_DRAFT.params.document, required: true },
      idempotency_key: { schema: str, text: DRAFT_IDEMPOTENCY_KEY },
      task,
    },
    withheld: {},
    // 05 §8: a draft is not destructive; submitting the same one again gives the same receipt.
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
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
  // Pages (experiment): a page of a slot, made of preset blocks bound to read-only queries.
  {
    name: "saveslot_page_catalog",
    operation: "pages.catalog",
    scope: "saveslot.read",
    title: "See how to make a page",
    description: [
      "How to make a page of a slot (a dashboard or report the user opens in SaveSlot): the page templates, the block types and their fields.",
      "Read it before saveslot_page_write. A page holds no values: its queries run when it is opened, so it stays current.",
    ],
    params: { task },
    withheld: {},
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    examples: [{ task: "Review the available page templates" }],
  },
  {
    name: "saveslot_page_read",
    operation: "pages.read",
    scope: "saveslot.read",
    title: "Read pages",
    description: [
      "Without id: the pages of the user's slots (or of one slot). With id: one page, its spec, `ver` and revisions; `run: true` also runs its queries and gives their results, to check what the page shows.",
      "Read a page before changing it, and send its `ver` back with the change.",
    ],
    params: {
      slot: { schema: str, text: ["Only the pages of this slot, by name."] },
      id: { schema: str, text: ["A page's id (pg_…)."] },
      run: { schema: bool, text: ["With id: run the page's queries and give their results."] },
      task,
    },
    withheld: {},
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    examples: [{}, { slot: "ledger" }, { id: `pg_${"1".repeat(16)}`, run: true }],
  },
  {
    name: "saveslot_page_write",
    operation: "pages.write",
    scope: "saveslot.write",
    title: "Make or change a page",
    description: [
      "Makes, changes, deletes or reverts a page of a slot. Do not write HTML: pick a template, or write a spec of preset blocks (saveslot_page_catalog has both).",
      "create: {slot, template, bind} (the table and fields from saveslot_catalog), or {slot, spec}.",
      "update: {id, ver, …} with set_blocks, remove_blocks, move_blocks, set_queries, remove_queries, title, summary, or a whole spec.",
      "delete: {id, ver}. revert: {id, ver, to}.",
      "Before anything is kept, the spec is checked and every query runs; when that fails nothing changes and the error lists each problem with its path: fix those and send again.",
      "dry_run: true checks without keeping. Tell the user the page is in SaveSlot under Pages.",
    ],
    params: {
      op: {
        schema: { type: "string", enum: ["create", "update", "delete", "revert"] },
        text: ["What to do."],
        required: true,
      },
      slot: { schema: str, text: ["create: the slot, by name."] },
      template: {
        schema: { type: "string", enum: ["trend", "month", "records", "calendar", "breakdown"] },
        text: ["create: a page template (saveslot_page_catalog says what each is for)."],
      },
      bind: {
        schema: { type: "object" },
        text: [
          "create with template: {table, date?, value?, agg?, category?, columns?, label?, days?, title?, lang?}: names from saveslot_catalog.",
        ],
      },
      spec: {
        schema: { type: "object" },
        text: [
          "A whole Page Spec: {spec_version: 1, title, summary?, queries: {name: {sql}}, blocks: [...]}.",
        ],
      },
      id: { schema: str, text: ["update, delete, revert: the page's id."] },
      ver: {
        schema: { type: "integer", minimum: 1 },
        text: ["update, delete, revert: the `ver` you read."],
      },
      title: { schema: str, text: ["update: a new title."] },
      summary: { schema: str, text: ["update: a new summary line."] },
      set_blocks: {
        schema: { type: "array", items: { type: "object" } },
        text: [
          "update: blocks to add or replace, matched by id; a new one may say `after` (a block id).",
        ],
      },
      remove_blocks: { schema: names, text: ["update: block ids to remove."] },
      move_blocks: { schema: names, text: ["update: block ids in their new order."] },
      set_queries: {
        schema: { type: "object" },
        text: ["update: queries to add or replace, {name: {sql, note?}}."],
      },
      remove_queries: { schema: names, text: ["update: query names to remove."] },
      to: {
        schema: { type: "integer", minimum: 1 },
        text: ["revert: the revision's ver to go back to."],
      },
      note: { schema: str, text: ["Why, for the page's revisions."] },
      dry_run: { schema: bool, text: ["Check only; keep nothing."] },
      task,
    },
    withheld: {},
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    examples: [
      {
        op: "create",
        slot: "ledger",
        template: "records",
        bind: { table: "expenses", date: "date", columns: ["date", "note"] },
        dry_run: true,
      },
    ],
  },
];

/** Whether `principal` may call `tool`: its scope, or any of its `anyOf`. */
export const mayCall = (principal: Principal, tool: Tool): boolean =>
  (tool.anyOf ?? [tool.scope]).some((x) => principal.scopes.includes(x));

/** The tools listed to `principal`. */
export function toolsFor(principal: Principal): readonly Tool[] {
  return TOOLS.filter((t) => mayCall(principal, t));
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
  for (const [name, p] of Object.entries(tool.params)) {
    properties[name] = {
      ...withFields(p.schema, p.fields, listed),
      description: compose(p.text, listed),
    };
    if (p.required) required.push(name);
  }
  return {
    name: tool.name,
    title: tool.title,
    description: compose(tool.description, listed),
    inputSchema: {
      type: "object" as const,
      properties,
      ...(required.length > 0 ? { required } : {}),
      additionalProperties: false,
    },
    // The title also among the annotations: MCP's display order is `title`, then
    // `annotations.title`, then `name`, and some hosts read only the annotations.
    annotations: { title: tool.title, ...tool.annotations },
  };
}
