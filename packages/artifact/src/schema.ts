// The structure of the Artifact Spec, defined once (02-architecture §11 «artifact»): the types,
// the JSON Schema of the block catalog and the structural checks all come from these definitions
// (01-spec-format, 02-blocks). Limits counted in "characters" are counted in code points; a
// violation is a custom issue carrying its detail code, which validate.ts turns into a detail.

import * as z from "zod";
import type { SpecDetailCode } from "./details.ts";

/** How parameter names, query names and block IDs are written (01-spec-format «Top level»). */
export const NAME = /^[a-z][a-z0-9_]{0,31}$/;

/** The custom issue a check of this file raises: the detail code and what goes with it. */
export interface IssueParams {
  code: SpecDetailCode;
  min?: string;
  max?: string;
  reason?: "name";
}
type Ctx = { addIssue: (issue: { code: "custom"; message: string; params: IssueParams }) => void };
const fail = (ctx: Ctx, params: IssueParams): void =>
  ctx.addIssue({ code: "custom", message: params.code, params });

const codePoints = (s: string): number => [...s].length;

/** Line breaks and control characters (C0, DEL, C1, the line and paragraph separators). */
const BREAK_OR_CONTROL = /[\p{Cc}\u{2028}\u{2029}]/u;

/** Plain text of `min`–`max` code points; with `oneLine`, no line breaks or control characters. */
export const text = (min: number, max: number, o: { oneLine?: boolean } = {}) =>
  z
    .string()
    .superRefine((s, ctx) => {
      const n = codePoints(s);
      if (n < min || n > max)
        fail(ctx, { code: "out_of_bounds", min: String(min), max: String(max) });
      if (o.oneLine === true && BREAK_OR_CONTROL.test(s)) fail(ctx, { code: "malformed" });
    })
    .meta(min > 0 ? { minLength: min, maxLength: max } : { maxLength: max });

/** A parameter name, query name or block ID. */
export const name = () =>
  z
    .string()
    .superRefine((s, ctx) => {
      if (!NAME.test(s)) fail(ctx, { code: "duplicate_name", reason: "name" });
    })
    .meta({ pattern: NAME.source });

/** The name of a column of a query's result: compared character for character (02-blocks §1). */
const column = () => z.string().meta({ description: "A column of the query's result, by name" });

/** An integer from `min` to `max`. */
const int = (min: number, max: number) =>
  z
    .number()
    .superRefine((n, ctx) => {
      if (!Number.isInteger(n)) fail(ctx, { code: "malformed" });
      else if (n < min || n > max)
        fail(ctx, { code: "out_of_bounds", min: String(min), max: String(max) });
    })
    .meta({ type: "integer", minimum: min, maximum: max });

/** An array of `min`–`max` items. */
const list = <T extends z.ZodType>(item: T, min: number, max: number) =>
  z
    .array(item)
    .superRefine((a, ctx) => {
      if (a.length < min || a.length > max)
        fail(ctx, { code: "out_of_bounds", min: String(min), max: String(max) });
    })
    .meta(min > 0 ? { minItems: min, maxItems: max } : { maxItems: max });

/** A decimal string, as values of `decimal` are written in the contract. */
const DECIMAL = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/;
const decimal = () =>
  z
    .string()
    .superRefine((s, ctx) => {
      if (!DECIMAL.test(s)) fail(ctx, { code: "malformed" });
    })
    .meta({ pattern: DECIMAL.source });

// ---------------------------------------------------------------------------------------------
// Parameters (01-spec-format «Parameters»)

export const DATE_RANGE_PRESETS = [
  "today",
  "yesterday",
  "last_7_days",
  "last_30_days",
  "last_90_days",
  "this_week",
  "last_week",
  "this_month",
  "last_month",
  "this_year",
] as const;
export const DateRangePreset = z.enum(DATE_RANGE_PRESETS);
export type DateRangePreset = z.infer<typeof DateRangePreset>;

/** The presets a page offers, `default` with them, are at most this many. */
export const PRESETS_MAX = 8;

export const DateRangeParam = z.strictObject({
  kind: z.literal("date_range"),
  label: text(1, 40),
  default: DateRangePreset,
  presets: z.array(DateRangePreset).optional(),
  custom: z.boolean().optional(),
  max_days: int(1, 366).optional(),
});

const ISO_DATE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const isDate = (s: string): boolean => {
  if (!ISO_DATE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
const INTEGER = /^-?(0|[1-9][0-9]*)$/;

export const ChoiceParam = z.strictObject({
  kind: z.literal("choice"),
  label: text(1, 40),
  value_type: z.enum(["text", "integer", "date"]),
  options: list(z.strictObject({ value: text(1, 60), label: text(1, 60) }), 2, 50),
  default: z.string(),
});

export const PARAM_KINDS = { date_range: DateRangeParam, choice: ChoiceParam } as const;
export const ParamDecl = z.discriminatedUnion("kind", [DateRangeParam, ChoiceParam]);
export type ParamDecl = z.infer<typeof ParamDecl>;

/** Whether `value` is written as the parameter's `value_type` (01-spec-format «Parameters»). */
export const choiceValueOk = (type: "text" | "integer" | "date", value: string): boolean =>
  type === "text" || (type === "integer" ? INTEGER.test(value) : isDate(value));

// ---------------------------------------------------------------------------------------------
// Queries (01-spec-format «Queries»)

export const ParamArg = z.strictObject({
  param: z.string(),
  part: z.enum(["from", "to"]).optional(),
});
export const ConstantArg = z.union([text(0, 200), z.number(), z.boolean(), z.null()]);
export const QueryArg = z.union([ParamArg, ConstantArg]);
export type QueryArg = z.infer<typeof QueryArg>;

export const QueryDecl = z.strictObject({
  sql: text(1, 8000),
  args: z.array(QueryArg).optional(),
  max_rows: int(1, 500).optional(),
});
export type QueryDecl = z.infer<typeof QueryDecl>;

// ---------------------------------------------------------------------------------------------
// Blocks (02-blocks)

/** The fields every block has (02-blocks «Common fields»). */
const common = {
  id: name(),
  width: z.enum(["full", "two_thirds", "half", "third"]).optional(),
  title: text(0, 60).optional(),
  note: text(0, 200).optional(),
  hidden: z.boolean().optional(),
};
/**
 * A query a block refers to: any string here. One that names no query, written as a name or not,
 * is `unknown_reference` in step 2 (01-spec-format «Errors»); `duplicate_name` is for names
 * declared wrongly. Documented as a name in the JSON Schema.
 */
const queryRef = () => z.string().meta({ pattern: NAME.source });
/**
 * The query of a block that needs data. Optional in the definition so that a block without one
 * reports `missing_query` (01-spec-format «Errors») rather than a missing key; validate.ts checks it.
 */
const query = () => queryRef().optional();

const polarity = z.enum(["up_good", "down_good", "neutral"]);

export const HeroBlock = z.strictObject({
  ...common,
  type: z.literal("hero"),
  query: query(),
  value: z.strictObject({ column: column(), label: z.string() }).optional(),
});
export const SectionBlock = z.strictObject({ ...common, type: z.literal("section") });
export const StatsBlock = z.strictObject({
  ...common,
  type: z.literal("stats"),
  query: query(),
  items: list(
    z.strictObject({
      label: text(1, 60),
      column: column(),
      target_column: column().optional(),
      delta_column: column().optional(),
      polarity: polarity.optional(),
      context_column: column().optional(),
    }),
    1,
    4,
  ),
});
export const ChartBlock = z.strictObject({
  ...common,
  type: z.literal("chart"),
  query: query(),
  kind: z.enum(["line", "area", "bar", "stacked_bar", "hbar", "donut", "scatter"]),
  x: column(),
  y: list(z.union([column(), z.strictObject({ column: column(), label: text(1, 40) })]), 1, 4),
  highlight_column: column().optional(),
  band: z
    .strictObject({
      from_value: decimal().optional(),
      to_value: decimal().optional(),
      from_column: column().optional(),
      to_column: column().optional(),
      label: text(1, 60).optional(),
    })
    .optional(),
});
export const TableBlock = z.strictObject({
  ...common,
  type: z.literal("table"),
  query: query(),
  columns: list(
    z.strictObject({
      label: text(1, 60),
      column: column(),
      tone_column: z
        .string()
        .meta({
          description:
            "A column of the query's result with this cell's tone: good, warn or bad; any other value is not colored. A colored cell of a text column is shown as a tag, as an enum value is",
        })
        .optional(),
    }),
    1,
    8,
  ),
  bar_column: column().optional(),
});
export const CardsBlock = z.strictObject({
  ...common,
  type: z.literal("cards"),
  query: query(),
  title_column: column(),
  subtitle_column: column().optional(),
  fields: list(z.strictObject({ label: text(1, 60), column: column() }), 0, 4).optional(),
});
export const ListBlock = z.strictObject({
  ...common,
  type: z.literal("list"),
  query: query(),
  column: column(),
  secondary_column: column().optional(),
});
export const TimelineBlock = z.strictObject({
  ...common,
  type: z.literal("timeline"),
  query: query(),
  time_column: column(),
  title_column: column(),
  detail_column: column().optional(),
});
export const TextBlock = z.strictObject({
  ...common,
  type: z.literal("text"),
  body: text(0, 2000),
});
export const CalloutBlock = z.strictObject({
  ...common,
  type: z.literal("callout"),
  tone: z.enum(["info", "success", "warning"]),
  body: text(0, 500),
});
export const InsightBlock = z.strictObject({
  ...common,
  type: z.literal("insight"),
  body: text(0, 2000),
  based_on: list(queryRef(), 1, 4),
});
export const GoalsBlock = z.strictObject({
  ...common,
  type: z.literal("goals"),
  query: query(),
  label_column: column(),
  current_column: column(),
  target_column: column(),
  polarity_column: z
    .string()
    .meta({
      description:
        "A column of the query's result with the kind of goal of each row: up_good, down_good (the target is a ceiling), neutral, or down_to (the target is a value to come down to); any other value is neutral. Not given: up_good",
    })
    .optional(),
  start_column: z
    .string()
    .meta({
      description:
        "A numeric column: the value when the goal was set, for the bar of a down_to row; its unit is current_column's",
    })
    .optional(),
});
export const CalendarBlock = z.strictObject({
  ...common,
  type: z.literal("calendar"),
  query: query(),
  date_column: column(),
  value_column: column(),
});
export const BoardBlock = z.strictObject({
  ...common,
  type: z.literal("board"),
  query: query(),
  group_column: column(),
  groups: list(text(1, 40), 0, 12).optional(),
  title_column: column(),
  value_column: column().optional(),
  meta_column: column().optional(),
});
export const SpansBlock = z.strictObject({
  ...common,
  type: z.literal("spans"),
  query: query(),
  label_column: column(),
  stage_column: column(),
  start_column: column(),
  end_column: column(),
});
export const FunnelBlock = z.strictObject({
  ...common,
  type: z.literal("funnel"),
  query: query(),
  stage_column: column(),
  value_column: column(),
});

/** Each block type and its definition, in the order 02-blocks lists them. */
export const BLOCKS = {
  hero: HeroBlock,
  section: SectionBlock,
  stats: StatsBlock,
  chart: ChartBlock,
  table: TableBlock,
  cards: CardsBlock,
  list: ListBlock,
  timeline: TimelineBlock,
  text: TextBlock,
  callout: CalloutBlock,
  insight: InsightBlock,
  goals: GoalsBlock,
  calendar: CalendarBlock,
  board: BoardBlock,
  spans: SpansBlock,
  funnel: FunnelBlock,
} as const;
export type BlockType = keyof typeof BLOCKS;
export const BLOCK_TYPES = Object.keys(BLOCKS) as BlockType[];

/** The blocks whose data comes from a query: `query` is required (02-blocks «Common fields»). */
export const DATA_BLOCKS: ReadonlySet<BlockType> = new Set([
  "stats",
  "chart",
  "table",
  "cards",
  "list",
  "timeline",
  "goals",
  "calendar",
  "board",
  "spans",
  "funnel",
]);

/** The blocks with a body that may hold `{{query_name.column_name}}` (02-blocks «Dynamic values in text»). */
export const BODY_BLOCKS: ReadonlySet<BlockType> = new Set(["text", "callout", "insight"]);

export const Block = z.discriminatedUnion("type", [
  HeroBlock,
  SectionBlock,
  StatsBlock,
  ChartBlock,
  TableBlock,
  CardsBlock,
  ListBlock,
  TimelineBlock,
  TextBlock,
  CalloutBlock,
  InsightBlock,
  GoalsBlock,
  CalendarBlock,
  BoardBlock,
  SpansBlock,
  FunnelBlock,
]);
export type Block = z.infer<typeof Block>;

// ---------------------------------------------------------------------------------------------
// The top level (01-spec-format «Top level»)

export const PARAMS_MAX = 3;
export const QUERIES_MIN = 1;
export const QUERIES_MAX = 8;

/** The top level, with the members of params, queries and blocks left to their own checks. */
export const SpecTop = z.strictObject({
  spec_version: z.literal(1),
  title: text(1, 80, { oneLine: true }),
  description: text(0, 500).optional(),
  params: z.record(z.string(), z.unknown()).optional(),
  queries: z.record(z.string(), z.unknown()),
  blocks: z.array(z.unknown()),
});

/** The whole Spec: the type of a Spec that passed the checks, and its JSON Schema. */
export const ArtifactSpec = z.strictObject({
  spec_version: z.literal(1),
  title: text(1, 80, { oneLine: true }),
  description: text(0, 500).optional(),
  params: z.record(name(), ParamDecl).optional().meta({ maxProperties: PARAMS_MAX }),
  queries: z
    .record(name(), QueryDecl)
    .meta({ minProperties: QUERIES_MIN, maxProperties: QUERIES_MAX }),
  blocks: list(Block, 1, 24),
});
export type ArtifactSpec = z.infer<typeof ArtifactSpec>;

/** The blocks of a Spec: 1–24 (01-spec-format «Top level»). */
export const BLOCKS_MIN = 1;
export const BLOCKS_MAX = 24;
