// Read operations (docs/zh-CN/spec/04-contract-types.md §4): the row of a read result (§4.1),
// `catalog` (§4.2), `query` (§4.3), `sql` (§4.4), `history` (§4.5), `sources` (§4.6) and
// `lookup` (§4.10).

import type {
  CompiledPrecision,
  FieldType,
  Granularity,
  Label,
  LiteralResult,
  PremiseState,
  PrincipalId,
  RefTarget,
  Rounding,
  Scope,
  TableId,
  TableKind,
  TimeDependency,
  TimeType,
  VersionIntent,
} from "@fluxvita/saveslot-contract-core";
import type {
  Actor,
  BizTime,
  ChangeInterval,
  CommonParams,
  CommonResult,
  Cursor,
  DateStr,
  DraftId,
  EntityId,
  FieldName,
  HistoricalVer,
  Instant,
  Interval,
  ItemId,
  PageParams,
  PageResult,
  ReadId,
  RecordPoint,
  RowId,
  Seq,
  SlotId,
  SlotName,
  SourceId,
  Sv,
  TableName,
  Target,
  TargetRef,
  UntrustedText,
  Value,
  Values,
  Ver,
} from "./common.ts";
import type { InputMarks, Marks, PremiseReason } from "./marks.ts";
import type { CancelLimit, Decision, ItemType, SourceLevel, TombstoneReason } from "./pending.ts";
import type { MigrationStatus, SchemaDocument, SlotPolicy } from "./schema.ts";
import type {
  DerivedChange,
  EndedOpPremiseResult,
  HiddenOpPremiseResult,
  OpPremiseResult,
  SourceKind,
  TimelineResultCode,
} from "./write.ts";

/** The value sets of the types below, for a client that writes them (the CLI's renderers). */
export {
  CHANGE_CLASSES,
  COMPILE_OUTCOMES,
  FIELD_TYPES,
  GRANULARITIES,
  LITERAL_RESULTS,
  PREMISE_REASONS,
  PREMISE_STATES,
  pickLabel,
  REF_TARGETS,
  ROUNDINGS,
  SCHEMA_CHANGE_CODES,
  SOURCE_LEVELS,
  TABLE_KINDS,
  TIME_DEPENDENCIES,
  TIME_TYPES,
  VERSION_INTENTS,
} from "@fluxvita/saveslot-contract-core";

/**
 * 04-contract-types §4.2 `FieldType`, `Rounding`, table `kind` (`TableKind`), time `granularity`,
 * rule `time_dependency`, `ref.target`; §4.1 `literal` (`LiteralResult`); §5.1 `VersionIntent`:
 * the same value sets as the event format's.
 */
export type {
  FieldType,
  Granularity,
  Label,
  LiteralResult,
  RefTarget,
  Rounding,
  TableKind,
  TimeDependency,
  VersionIntent,
};

// ---------------------------------------------------------------------------------------------
// §4.1 A row of a read result

/** 04-contract-types §4.1 `RowDetail`, with `detail: "detailed"`. */
export interface RowDetail {
  /** Last operation that changed it. */
  seq: Seq;
  recorded_at: Instant;
  fields: Record<
    FieldName,
    {
      field_id: string;
      level?: SourceLevel;
      literal: LiteralResult;
      /** ref fields: a summary of the referenced row. */
      ref?: { values: Values };
    }
  >;
  /**
   * All premise declarations in effect on this row (not on `history` `as_of`). One whose target's
   * table the caller cannot see gives only what is of this row, as `Marks.premise_changed` does.
   */
  premises?: Array<
    | {
        premise: TargetRef;
        premise_fields?: FieldName[];
        seen: Ver;
        state: PremiseState;
        reason?: PremiseReason;
        since?: Seq;
        fields: FieldName[];
        declared: { seq: Seq; actor: Actor };
      }
    | { hidden: true; state: PremiseState; since?: Seq; fields: FieldName[] }
  >;
}

/** 04-contract-types §4.1 `Row`. */
export interface Row extends TargetRef {
  /** Base rows always; derived rows too unless computed at read time. */
  ver?: Ver | HistoricalVer;
  /** Read by `as_of`. */
  historical?: true;
  values: Values;
  /** State tables: this segment's interval. */
  valid_from?: BizTime;
  valid_to?: BizTime | null;
  valid_to_inclusive?: DateStr;
  marks?: Marks;
  /** The writer of the operation in `ver`, when it is not the caller; base rows only. */
  changed_by?: Actor;
  /** Derived rows only. */
  input_marks?: InputMarks;
  /** With `detail: "detailed"`. */
  detail?: RowDetail;
}

// ---------------------------------------------------------------------------------------------
// §4.2 `catalog`

/** 04-contract-types §4.2 `CatalogParams`. */
export interface CatalogParams extends CommonParams {
  /** Default `list`. */
  level?: "list" | "table" | "schema";
  /** list: only this slot. schema: required. */
  slot?: SlotName;
  /** schema only: read this draft's compiled document. */
  draft?: DraftId;
  /** table: required, 1–10. */
  tables?: TableName[];
  /** list only: default 50, at most 200 (tables). */
  limit?: number;
  /** list only: each table with its `profile`, as `table` gives it. Default false. */
  include_profiles?: boolean;
  /**
   * list only: each slot with its `counts` (its rows and its pending items). Default false; MCP's
   * slot_list does not take it.
   */
  counts?: boolean;
  cursor?: Cursor;
}

/** 04-contract-types §4.2 `CatalogList`. */
export interface CatalogList extends CommonResult, PageResult {
  level: "list";
  /** Slots on this page given no hints: the page's hints reached their limit, or the slot's tables are left for a later call to work out. */
  hints_omitted?: number;
  slots: Array<{
    slot: SlotName;
    slot_id: SlotId;
    sv: Sv;
    timezone: string;
    /** The slot's description (the schema document's slot-level `description`); absent when it has none. */
    description?: UntrustedText;
    /** While a migration runs. */
    migration?: MigrationStatus;
    /**
     * Hints computed when read from this slot's data (04-contract §10 `catalog`, hints at the list
     * level); not stored. Absent when its visible base tables have no rows, on a later page of
     * its tables, past the page's limit, or left for a later call (`hints_omitted`).
     */
    hints?: {
      /** Common values, at most 8, by descending count; absent when no field counts. */
      common?: UntrustedText[];
      /** The latest valid time not after today, a date in the slot's zone. */
      latest?: DateStr;
      rows_about: "<10" | "10+" | "100+" | "1k+" | "10k+" | "100k+";
    };
    /**
     * With `counts: true` only. rows: the sum of the base tables' `profile.rows`, counted as the
     * table level counts them (derived tables not counted); pending: the pending items the caller
     * can see, as `pending`'s default list counts them.
     */
    counts?: { rows: number; pending: number };
    tables: Array<{
      table: TableName;
      /** The table's ID, unchanged by a rename: what a link to the table uses. */
      table_id: TableId;
      kind: TableKind;
      description: UntrustedText;
      aliases?: UntrustedText[];
      /** Its display name by language, when it has one (07 «Display names»); for people only. */
      label?: Record<string, UntrustedText>;
      /** With `include_profiles`: as `CatalogTable.profile`, and absent where that is. */
      profile?: CatalogTable["profile"];
    }>;
  }>;
  /** Who the caller is (04-contract section 10 `catalog`); MCP's slot_list does not show it. */
  caller: {
    actor: PrincipalId;
    kind: "user" | "member" | "connection";
    /** A connection's name, or a member's label; not given for a user session. */
    name?: UntrustedText;
    /** Every scope for a user session. */
    scopes: Scope[];
    slots: "all" | SlotId[];
  };
}

/**
 * Several short values as one line of text, the `common` values of a slot's hints and a table's or
 * field's aliases alike (05-surfaces §6 `slot_list`, `slot_describe`; 06-cli §4.3): joined with
 * ", ", one holding a comma or a double quote written as a JSON string, so that each always reads
 * as one item.
 */
export function itemsText(items: readonly string[]): string {
  return items.map((v) => (/[,"]/.test(v) ? JSON.stringify(v) : v)).join(", ");
}

/** 04-contract-types §4.2 one field of `CatalogTables.tables[].fields`. */
export interface CatalogField {
  name: FieldName;
  type: FieldType;
  description: UntrustedText;
  /** At most 8; not used for name resolution. */
  aliases?: UntrustedText[];
  /**
   * Its display name by language, when it has one (07 «Display names»): for people only, not used
   * for name resolution nor for matching words.
   */
  label?: Record<string, UntrustedText>;
  required?: true;
  unit?: string;
  min?: string;
  max?: string;
  values?: string[];
  ref?: { table: TableName; target: RefTarget };
  /** decimal, quantity: scale and rounding. */
  precision?: CompiledPrecision;
  /** Last K distinct values. */
  examples?: UntrustedText[];
}

/** A table's `time` of one of the event format's time types (`TimeType`). */
type TimeOf<T extends TimeType, X = unknown> = { type: T } & X;

/** 04-contract-types §4.2 one table of `CatalogTables.tables`. */
export interface CatalogTable {
  table: TableName;
  slot: SlotName;
  sv: Sv;
  timezone: string;
  /** The table's ID, unchanged by a rename: what a link to the table uses. */
  table_id: TableId;
  kind: TableKind;
  description: UntrustedText;
  /** At most 8; not used for name resolution. */
  aliases?: UntrustedText[];
  /**
   * Its display name by language, when it has one (07 «Display names»): for people only, not used
   * for name resolution nor for matching words.
   */
  label?: Record<string, UntrustedText>;
  /**
   * A linked table: the provider its rows are read from (not its target), and what the provider
   * tells of its rows: hints asked once for this catalog, the earliest and latest business time as
   * UTC instants; or `unavailable` when it cannot tell them now.
   */
  link?: {
    provider: string;
    facts?: { rows?: number; earliest?: Instant; latest?: Instant } | { unavailable: true };
  };
  /** Absent for a derived table, which none of the three fits. */
  time?:
    | TimeOf<"none">
    | TimeOf<"event", { field: FieldName }>
    | TimeOf<"state", { granularity: Granularity }>;
  entity_key?: FieldName[];
  /** Event tables and timeless tables. */
  external_key?: FieldName[];
  duplicate_keys?: FieldName[][];
  /** Field groups that form one conflict unit. */
  together?: FieldName[][];
  fields: CatalogField[];
  /** `depends_on` items are `"table.field"` within the slot. */
  rule?: {
    id: string;
    version: number;
    sql: UntrustedText;
    time_dependency: TimeDependency;
    depends_on: string[];
  };
  profile?: {
    rows: number;
    /** A state table with a segment that runs on has no `to`. */
    time_range?: { from: BizTime; to?: BizTime };
    scale?: { level: "large" | "beyond_tested"; comfortable_rows: number; tested_rows: number };
  };
  described_by?: { actor: Actor; sv: Sv };
}

/** 04-contract-types §4.2 `CatalogTables`. */
export interface CatalogTables extends CommonResult {
  level: "table";
  tables: CatalogTable[];
}

/** 04-contract-types §4.2 `CatalogSchema`. */
export interface CatalogSchema extends CommonResult {
  level: "schema";
  slot: SlotName;
  /** With `draft`: the version it would become; otherwise the current one. */
  sv: Sv;
  draft?: DraftId;
  document: SchemaDocument;
  /** The policy in effect. */
  policy: SlotPolicy;
}

/** 04-contract-types §4.2 `CatalogResult`. */
export type CatalogResult = CatalogList | CatalogTables | CatalogSchema;

// ---------------------------------------------------------------------------------------------
// §4.3 `query`

/** 04-contract-types §4.3 `WhereOp`. */
export const WHERE_OPS = ["=", "!=", "<", "<=", ">", ">=", "in", "contains", "is_null"] as const;
/** 04-contract-types §4.3 `WhereOp`. */
export type WhereOp = (typeof WHERE_OPS)[number];

/** 04-contract-types §4.3 `QueryParams`. */
export interface QueryParams extends CommonParams, PageParams {
  table: TableName;
  /**
   * Only this row (event tables, timeless tables) or this entity (state tables), together with
   * `where` and the other conditions. One that does not exist, is not in this table, or is revoked
   * (without `include_revoked`) gives empty rows, not an error. Both given: `invalid_argument`
   * (`mutually_exclusive`). MCP's record_read does not take them.
   */
  row?: RowId;
  entity?: EntityId;
  /** Conditions are ANDed. */
  where?: Array<{
    field: FieldName | "valid_from" | "valid_to";
    op: WhereOp;
    value?: Value | Value[] | boolean;
  }>;
  order?: Array<{ field: FieldName; dir?: "asc" | "desc" }>;
  fields?: FieldName[];
  /** State tables only. */
  valid_at?: BizTime;
  /** [a, b). */
  valid_during?: [BizTime, BizTime | null];
  /** Default false. */
  clip?: boolean;
  /** Default true. */
  coalesce?: boolean;
  /** Evaluation instant; default the entry instant. */
  at?: Instant;
  /** Default false. */
  include_revoked?: boolean;
  /** Default `concise`. */
  detail?: "concise" | "detailed";
}

/** 04-contract-types §4.3 `QueryResult`. */
/** One linked table a read used (04-contract-types §4.2 `LinkedRead`). */
export interface LinkedRead {
  table: TableName;
  /** The business time range asked of the provider, start included, end not; none when timeless. */
  range?: { from: Instant; to?: Instant };
  /** No business time condition was given: `range` is the default window of this many hours. */
  default_window_hours?: number;
  /** Fetched whole, with no time range, for a derived table computed from it (`sql` through it). */
  whole?: true;
  /**
   * What the provider filtered out for the caller: the stretches, the fields withheld (by the
   * table's field names), and why (outside text).
   */
  filtered?: Array<{
    from?: Instant;
    to?: Instant;
    fields?: string[];
    reason: string;
    reason_truncated?: true;
  }>;
}

export interface QueryResult extends CommonResult, PageResult {
  table: TableName;
  slot: SlotName;
  sv: Sv;
  rows: Row[];
  /** When it reads a linked table. */
  linked?: LinkedRead;
  /**
   * Read at a moment (a later page reads at its first page's), and a row of the table lies then in
   * a stretch an executed deletion erased: such a row is not listed.
   */
  partially_deleted?: true;
}

// ---------------------------------------------------------------------------------------------
// §4.4 `sql`

/** 04-contract-types §4.4 `SqlParams`: one restricted `SELECT` (03-data-model/11-restricted-sql). */
export interface SqlParams extends CommonParams {
  /** One SELECT, tables and fields by name; no NOW(). */
  sql: string;
  /** Values of `$1`, `$2`…; a quantity as decimal text in the column's declared unit. */
  params?: Array<string | number | boolean | null>;
  /** Rows per page. Default 100, at most 1,000. */
  max_rows?: number;
  /** Evaluation instant; default the entry instant. */
  at?: Instant;
  /** Not on MCP. */
  cursor?: Cursor;
}

/** 04-contract-types §4.4 `SqlResult`. No `ver`, no row IDs unless selected. */
export interface SqlResult extends CommonResult {
  /** The schema version of each slot the query reads. */
  sv: Record<SlotName, Sv>;
  /**
   * `label`: a column that is a declared field taken as it is (11 «Output columns and their
   * fields»), that field's display name by language, when it has one; for people only.
   */
  columns: Array<{
    name: string;
    type: FieldType | "unknown";
    unit?: string;
    label?: Record<string, UntrustedText>;
  }>;
  /** One array per row, in the order of `columns`; numbers of every kind as decimal text. Untrusted. */
  rows: Array<Array<string | number | boolean | null>>;
  /** When it can be had cheaply. */
  total?: number;
  next_cursor?: Cursor;
  truncated?: { shown: number; total?: number };
  /** Over the row versions the query read. */
  marks_summary?: InputMarks & { possibly_affected?: number; partially_deleted?: true };
  /** The linked tables it references, one each. */
  linked?: LinkedRead[];
}

// ---------------------------------------------------------------------------------------------
// §4.10 `lookup`

/** The units of `LookupParams.group_by`. */
export const LOOKUP_GROUP_BY = ["day", "week", "month", "year"] as const;

/** 04-contract-types §4.10 `LookupParams`. */
export interface LookupParams extends CommonParams {
  /** What is wanted, a few words in the user's own words; or `slot.table`. 1–200 characters after NFC. */
  about: string;
  /** The period, one of the forms of 04-contract §10 `lookup`; absent: all. */
  period?: string;
  group_by?: (typeof LOOKUP_GROUP_BY)[number];
  /** How many latest rows: default 5, 0–50; 0 gives none. */
  rows?: number;
}

/** 04-contract-types §4.10 `LookupMatched`: what a word of `about` matched. */
export interface LookupMatched {
  term: UntrustedText;
  kind: "slot" | "table" | "table_alias" | "field" | "field_alias" | "enum_value" | "text_value";
  /** The full name `slot.table`. */
  table: TableName;
  /** For `field`, `field_alias`, `enum_value`, `text_value`. */
  field?: FieldName;
  /** For `enum_value` and `text_value`: the value that matched. */
  value?: UntrustedText;
}

/** 04-contract-types §4.10 `LookupQuery`: a statement `sql` takes as it is. */
export interface LookupQuery {
  sql: string;
  params: Array<string | number | boolean | null>;
}

/** 04-contract-types §4.10 `LookupFieldSummary`: decimal text; none when no value is in the period. */
export interface LookupFieldSummary {
  field: FieldName;
  unit?: string;
  sum?: string;
  avg?: string;
  min?: string;
  max?: string;
}

/** 04-contract-types §4.10 `LookupAnswered`. */
export interface LookupAnswered extends CommonResult {
  status: "answered";
  /** The full name `slot.table`. */
  table: TableName;
  time:
    | { type: "none" }
    | { type: "event"; field: FieldName }
    | { type: "state"; granularity: Granularity }
    | { type: "derived" };
  fields: FieldName[];
  filters: Array<{ field: FieldName; values: UntrustedText[] }>;
  matched: LookupMatched[];
  period?: { from: DateStr; to: DateStr; timezone: string; applied: boolean };
  /** On a state table, `count` is of segments and there are no `fields`. */
  summary: { count: number; fields?: LookupFieldSummary[] };
  /** More groups follow this page. The summary still covers the entire requested range. */
  groups_truncated?: true;
  groups?: Array<{ from: DateStr; count: number; fields?: LookupFieldSummary[] }>;
  /** Untrusted as a whole. Absent when `rows` is 0. */
  rows?: { columns: SqlResult["columns"]; rows: SqlResult["rows"] };
  latest?: DateStr | Instant;
  sv: Record<SlotName, Sv>;
  marks_summary?: SqlResult["marks_summary"];
  /** From a linked table: as `sql`'s, the stretch asked of its provider and what it filtered out. */
  linked?: LinkedRead[];
  /** The statements that ran, each giving to `sql` as it is the same summary, groups, rows and `latest`. */
  queries: { summary: LookupQuery; groups?: LookupQuery; rows?: LookupQuery; latest?: LookupQuery };
}

/** 04-contract-types §4.10 `LookupCandidate`. */
export interface LookupCandidate {
  table: TableName;
  description: UntrustedText;
  matched: LookupMatched[];
}

/** 04-contract-types §4.10 `LookupAmbiguous`. */
export interface LookupAmbiguous extends CommonResult {
  status: "ambiguous";
  /** At most 5, by full name. */
  candidates: LookupCandidate[];
}

/** 04-contract-types §4.10 `LookupNoMatch`. */
export interface LookupNoMatch extends CommonResult {
  status: "no_match";
  /** At most 3. */
  closest: LookupCandidate[];
  /** When `closest` is empty: at most 10 slots by name. */
  slots?: Array<{ slot: SlotName; description?: UntrustedText; tables: TableName[] }>;
  slots_omitted?: number;
}

/** 04-contract-types §4.10 `LookupResult`. */
export type LookupResult = LookupAnswered | LookupAmbiguous | LookupNoMatch;

// ---------------------------------------------------------------------------------------------
// §4.5 `history`

/** 04-contract-types §4.5 `TimelineParams`. */
export interface TimelineParams extends CommonParams, PageParams, Target {
  /** Default. */
  mode?: "timeline";
  /** Attach source text excerpts. */
  expand_sources?: boolean;
}

/** 04-contract-types §4.5 `AsOfParams`. */
export interface AsOfParams extends CommonParams, PageParams, Target {
  mode: "as_of";
  /** Record time: an operation number, an instant, or "at that read". */
  as_of: RecordPoint | { read: ReadId } | { task: string };
  valid_at?: BizTime;
  detail?: "concise" | "detailed";
}

/** 04-contract-types §4.5 `ChangesParams`. */
export interface ChangesParams extends CommonParams, PageParams {
  mode: "changes";
  /** A base table. */
  table: TableName;
  row?: RowId;
  entity?: EntityId;
  entity_key?: Record<FieldName, Value>;
  /** Exclusive. */
  since: RecordPoint | "my_last_read";
  /** Inclusive; default latest. */
  until?: RecordPoint;
}

/** 04-contract-types §4.5 `HistoryParams`. */
export type HistoryParams = TimelineParams | AsOfParams | ChangesParams;

/**
 * 04-contract-types §4.5: every `mode` of `history`, `composition` too (a later version's: §0.1,
 * refused as `not_in_this_version`). A refusal names its mode from this list (§9).
 */
export const HISTORY_MODES = ["timeline", "as_of", "changes", "composition"] as const;
// Every mode of this version's params is listed.
const _modes: readonly (typeof HISTORY_MODES)[number][] = [] as NonNullable<
  HistoryParams["mode"]
>[];

/** 04-contract-types §4.5 `SourceRef`. */
export interface SourceRef {
  id: SourceId;
  kind: SourceKind;
  correction?: true;
  level?: SourceLevel;
  literal?: LiteralResult;
  /** With `expand_sources: true`; not for removed sources. */
  text?: UntrustedText;
  removed?: true;
}

/** 04-contract-types §4.5 `TimelineField`. */
export interface TimelineField {
  result: TimelineResultCode;
  no_value?: true;
  uncovered?: true;
  /**
   * On an item of `"*"` only: `false`, the item revokes the record (on a state table, over its
   * interval); `true`, it brings the record back. As the item is now, like
   * `result`: a deletion can turn one into the other. In effect or not: see `result`.
   */
  exists?: boolean;
  before?: Value;
  after?: Value;
  /** State tables: the interval of this item. */
  valid?: Interval;
  /** Content removed by a deletion. */
  removed?: true;
  sources?: { value: SourceRef[]; operation: SourceRef[]; schema_const?: { sv: Sv } };
}

/** 04-contract-types §4.5 `TimelineEntry`. */
export interface TimelineEntry {
  seq: Seq;
  recorded_at: Instant;
  actor: Actor;
  intent: VersionIntent;
  /** How the write came about; absent for a plain write. */
  via?:
    | { resolve: ItemId; decision: Decision }
    | { deletion: ItemId; action: "confirm" | "cancel" }
    | { undo: Seq }
    | { schema: { sv: Sv } };
  /** State tables: the widest interval this write touched. */
  valid?: Interval;
  fields: Record<FieldName | "*", TimelineField | TimelineField[]>;
  /**
   * The write also wrote fields the current version no longer has: not in `fields`, no name and no
   * value; `history` `as_of` at this entry's `seq` reads them.
   */
  dropped_fields?: true;
  /**
   * Premises declared by this write, one for one with its request; `state` is the current one, or
   * `ended` (`EndedOpPremiseResult`) for one superseded or cleared since. A target the reader cannot
   * see gives `HiddenOpPremiseResult`. Both only here, never in a receipt.
   */
  premises?: Array<OpPremiseResult | EndedOpPremiseResult | HiddenOpPremiseResult>;
  affected?: { derived: DerivedChange[]; reads: number };
}

/** 04-contract-types §4.5 `TimelineResult`. */
export interface TimelineResult extends CommonResult, PageResult {
  mode: "timeline";
  target: TargetRef;
  sv: Sv;
  /** The slot's time zone (as in `catalog`): the instants of the result are shown in it. */
  timezone: string;
  /** The current version: the only one usable for writes. */
  ver: Ver;
  /** Newest first. */
  entries: TimelineEntry[];
  /**
   * The target has a stretch of record time an executed deletion erased (data-model 03-deletion):
   * on every page. For the operations numbered in (o, c] of a stretch [o, c), the target's `before`
   * is not given; o keeps its own.
   */
  partially_deleted?: true;
  /** Reads of the versions; first page only. */
  reads?: Array<{ read: ReadId; seq: Seq; at: Instant; actor: Actor; task?: string }>;
}

/** 04-contract-types §4.5 `AsOfResult`. */
export interface AsOfResult extends CommonResult, PageResult {
  /** Before the first operation: `seq` 0 and no `recorded_at`. */
  mode: "as_of";
  as_of: { seq: Seq; recorded_at?: Instant };
  /** The schema version then. */
  sv: Sv;
  /** The slot's time zone now (as in `catalog`): the instants of the result are shown in it. */
  timezone: string;
  rows: Row[];
  /**
   * Something a deletion still pending removed was left out: a row is marked `partially_deleted`,
   * or a stretch is not listed (nothing of it left; or a `valid_at` only a withheld end could decide).
   */
  partially_deleted?: true;
  /** `as_of: {task}`: the task's other reads of this target. */
  other_reads?: Array<{ read: ReadId; seq: Seq; at: Instant }>;
}

/** 04-contract-types §4.5 `ChangedField`. */
export interface ChangedField {
  /** `*`: whether the row exists, true for existing. */
  before?: Value;
  after?: Value;
}

/** 04-contract-types §4.5 `ChangesResult`. */
export interface ChangesResult extends CommonResult, PageResult {
  mode: "changes";
  /** The table, or the row or entity, asked about. */
  target: TargetRef;
  /** The slot's time zone (as in `catalog`): the instants of the result are shown in it. */
  timezone: string;
  /**
   * The current version: every value, unit and field name of `changes` is in its shape, a value
   * from before a switch as the rebuilt table converted it.
   */
  sv: Sv;
  /** As resolved: the operations after `since` up to `until`. */
  since: Seq;
  until: Seq;
  /** Newest first. */
  changes: Array<{
    seq: Seq;
    recorded_at: Instant;
    actor: Actor;
    intent: VersionIntent;
    target: TargetRef;
    fields: Record<FieldName | "*", ChangedField | Array<ChangedField & { valid: ChangeInterval }>>;
    /**
     * A field's `before` or `after` came from a contribution a deletion removed: that side is not
     * given; or an end of a stretch's `valid` is left out (`ChangeInterval`). Also the entries at
     * the two ends of a stretch of record time an executed deletion erased (o and c): at o `"*"`
     * is a single object with `before` only, at c a single object with `after` only.
     */
    partially_deleted?: true;
  }>;
  /**
   * A row of the target has a stretch of record time an executed deletion erased sharing an
   * operation with the window (by the operations' numbers), with no entry at all included: that
   * time is not without change, it cannot be read.
   */
  partially_deleted?: true;
}

/** 04-contract-types §4.5: the result of `history`, by `mode`. */
export type HistoryResult = TimelineResult | AsOfResult | ChangesResult;

// ---------------------------------------------------------------------------------------------
// §4.6 `sources`

/** 04-contract-types §4.6 `SourcesParams`. */
export interface SourcesParams extends CommonParams, PageParams {
  /** Default `list`. */
  mode?: "list" | "search" | "get";
  slot?: SlotName;
  kind?: SourceKind;
  /** Recorded time, `[from, to)`. */
  from?: Instant;
  to?: Instant;
  /** search: required; a substring (NFC, ASCII letters folded) in this version. */
  q?: string;
  /** get: required. */
  id?: SourceId;
}

/** 04-contract-types §4.6 `SourceDeletion`: pending (in the grace period) or removed. */
export type SourceDeletion =
  | ({
      state: "pending";
      item: ItemId;
      expires_at: Instant;
      /** Past its expiry and not carried out yet: it can no longer be cancelled. */
      overdue?: true;
    } & CancelLimit)
  | { state: "removed"; at: Instant; reason: TombstoneReason };

/** 04-contract-types §4.6 `SourcesListResult`: newest first (by `seq`). */
export interface SourcesListResult extends CommonResult, Omit<PageResult, "total"> {
  mode: "list" | "search";
  /**
   * Always for `list`. For `search`, all the matches, only when the sources the filters take fit
   * in one call's scan; otherwise absent, and `next_cursor` alone says more may follow.
   */
  total?: number;
  sources: Array<{
    id: SourceId;
    kind: SourceKind;
    slot: SlotName;
    recorded_at: Instant;
    stated_at?: Instant;
    actor: Actor;
    /** Used as a value source by a correction. */
    correction?: true;
    /** The text's first 200 characters (an `api_call`'s or a `page_action`'s request as JCS); none when deleted. */
    excerpt?: UntrustedText;
    file?: { name: UntrustedText; mime: string; size: number };
    deletion?: SourceDeletion;
  }>;
}

/** 04-contract-types §4.6 `SourcesGetResult`. */
export interface SourcesGetResult extends CommonResult {
  mode: "get";
  id: SourceId;
  kind: SourceKind;
  level: SourceLevel;
  slot: SlotName;
  recorded_at: Instant;
  stated_at?: Instant;
  actor: Actor;
  correction?: true;
  /** The text (an `api_call`'s or a `page_action`'s request as JCS). */
  text?: UntrustedText;
  file?: {
    name: UntrustedText;
    mime: string;
    size: number;
    sha256: string;
    origin?: UntrustedText;
    excerpt?: UntrustedText;
  };
  /** What it produced: in the tables the caller sees. */
  produced?: Array<{
    target: TargetRef;
    seq: Seq;
    fields: FieldName[];
    /**
     * `value`: a value source of the items (listed once when it is also their operation's or
     * their interval's); `operation`: the operation's source; `interval`: only the source of the
     * items' interval.
     */
    role: "value" | "operation" | "interval";
  }>;
  /** At most 50 in `produced`, the earliest by operation; this is how many there are in all. */
  produced_total?: number;
  /** With it, no `text`, `file` or `produced`. */
  deletion?: SourceDeletion;
}

export type SourcesResult = SourcesListResult | SourcesGetResult;

// --- 4.11 activity ------------------------------------------------------------------------------

/**
 * 04-contract-types §4.11 `ActivityPosition`: operation number and restore count. Unsigned, never
 * expires; a restore count that differs from the current one is `handle_expired` (`restored`).
 */
export interface ActivityPosition {
  seq: Seq;
  restore_count: number;
}

/** 04-contract-types §4.11 `ActivityFeedParams`. */
export interface ActivityFeedParams extends CommonParams {
  mode?: "feed";
  slot?: SlotName;
  order?: "asc" | "desc";
  after?: ActivityPosition | "end";
  before?: ActivityPosition;
  exclude_actor?: PrincipalId | "self";
  include_principals?: boolean;
  limit?: number;
  wait_ms?: number;
}

export type ActivityKind =
  | "write"
  | "resolve"
  | "schema_change"
  | "slot"
  | "deletion"
  | "principal"
  | "tenant";

/** 04-contract-types §4.11 `ActivityEntry`. */
export interface ActivityEntry {
  seq: Seq;
  at: Instant;
  slot_id: SlotId | null;
  /** Given while the slot still exists and is not frozen. */
  slot?: SlotName;
  actor: {
    id: PrincipalId;
    kind: "user" | "connection" | "member" | "system";
    /** A connection's current name, or a member's label; not given for a user or system. */
    name?: UntrustedText;
  };
  kind: ActivityKind;
  event_type: string;
  /** `name` given while the table still exists. */
  tables: Array<{ table_id: TableId; name?: TableName }>;
  item_count?: number;
  item_kinds?: ItemType[];
}

/** 04-contract-types §4.11 `ActivityFeedResult`. */
export interface ActivityFeedResult extends CommonResult {
  mode: "feed";
  restore_count: number;
  head_seq: Seq;
  entries: ActivityEntry[];
  next_position: ActivityPosition;
  has_more: boolean;
}

/** 04-contract-types §4.11 `ActivityTablesParams`. */
export interface ActivityTablesParams extends CommonParams {
  mode: "tables";
  slot: SlotName;
  after?: ActivityPosition;
}

/** 04-contract-types §4.11 `ActivityTablesResult`. */
export interface ActivityTablesResult extends CommonResult {
  mode: "tables";
  slot: SlotName;
  slot_id: SlotId;
  restore_count: number;
  head_seq: Seq;
  sv: Sv;
  tables: Array<{
    table_id: TableId;
    table: TableName;
    kind: "base" | "derived";
    last_op: Seq;
    last_at: Instant;
    last_actor: PrincipalId;
  }>;
}
