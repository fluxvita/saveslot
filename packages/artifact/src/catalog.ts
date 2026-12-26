// The block catalog (`artifact.catalog`, 04-contract-types §10.2): for each kind of block, one line
// and the shape of data it takes; for one kind, its JSON Schema, exported from the definition in
// schema.ts, and a minimal example. Writing guidance and page patterns follow 02-blocks §7.

import * as z from "zod";
import { BLOCK_TYPES, BLOCKS, type BlockType } from "./schema.ts";

export type BlockShape = "scalar" | "series" | "rows" | "none";

export interface CatalogBlock {
  type: string;
  summary: string;
  shape: BlockShape;
  schema?: object;
  example?: object;
}

export interface Catalog {
  spec_version: 1;
  blocks: CatalogBlock[];
  patterns: Array<{ name: string; summary: string; blocks: string[] }>;
  guidance: string[];
}

interface Entry {
  summary: string;
  shape: BlockShape;
  example: Record<string, unknown>;
}

/** One line, the shape (02-blocks «Binding shapes») and a minimal example, by block type. */
export const ENTRIES: Record<BlockType, Entry> = {
  hero: {
    summary: "Page header: a large title and an optional key number from a one-row query.",
    shape: "scalar",
    example: { id: "header", type: "hero", title: "Spending" },
  },
  section: {
    summary: "A section heading; needs no data.",
    shape: "none",
    example: { id: "details", type: "section", title: "Details" },
  },
  stats: {
    summary: "1-4 metric cards from one row, with optional target, change and direction.",
    shape: "scalar",
    example: {
      id: "kpis",
      type: "stats",
      query: "summary",
      items: [{ label: "Spent", column: "total" }],
    },
  },
  chart: {
    summary: "A line, area, bar, stacked bar, horizontal bar, donut or scatter chart.",
    shape: "series",
    example: { id: "trend", type: "chart", query: "daily", kind: "line", x: "day", y: ["total"] },
  },
  table: {
    summary:
      "A table of 1-8 columns, with optional cell tones (good, warn or bad) and a proportional bar.",
    shape: "rows",
    example: {
      id: "list",
      type: "table",
      query: "daily",
      columns: [{ label: "Date", column: "day" }],
    },
  },
  cards: {
    summary: "One card per row, with a title, subtitle and up to 4 fields.",
    shape: "rows",
    example: { id: "people", type: "cards", query: "contacts", title_column: "name" },
  },
  list: {
    summary: "A simple list, one line per row.",
    shape: "rows",
    example: { id: "todo", type: "list", query: "open", column: "title" },
  },
  timeline: {
    summary: "A timeline, one entry per row in time order.",
    shape: "rows",
    example: {
      id: "events",
      type: "timeline",
      query: "recent",
      time_column: "at",
      title_column: "what",
    },
  },
  text: {
    summary: "Plain text; can show one-row values as {{query.column}}.",
    shape: "none",
    example: { id: "intro", type: "text", body: "Total so far: {{summary.total}}" },
  },
  callout: {
    summary: "A notice box: info, success or warning.",
    shape: "none",
    example: {
      id: "notice",
      type: "callout",
      tone: "info",
      body: "Amounts are in the slot's currency.",
    },
  },
  insight: {
    summary:
      "The agent's interpretation of the queries it is based on, numbers as {{query.column}}.",
    shape: "none",
    example: {
      id: "reading",
      type: "insight",
      body: "Spending is {{summary.total}}.",
      based_on: ["summary"],
    },
  },
  goals: {
    summary: "Goals and progress, one goal per row.",
    shape: "rows",
    example: {
      id: "goals",
      type: "goals",
      query: "goals",
      label_column: "goal",
      current_column: "done",
      target_column: "target",
    },
  },
  calendar: {
    summary: "A calendar heat map: one date column and one number column.",
    shape: "series",
    example: {
      id: "days",
      type: "calendar",
      query: "daily",
      date_column: "day",
      value_column: "total",
    },
  },
  board: {
    summary: "A read-only board: one card per row, in columns by a group column.",
    shape: "rows",
    example: {
      id: "stages",
      type: "board",
      query: "deals",
      group_column: "stage",
      title_column: "name",
    },
  },
  spans: {
    summary: "Stage spans: when each object was in each stage.",
    shape: "rows",
    example: {
      id: "spans",
      type: "spans",
      query: "stays",
      label_column: "customer",
      stage_column: "stage",
      start_column: "start_on",
      end_column: "end_on",
    },
  },
  funnel: {
    summary: "A funnel, one stage per row from top to bottom.",
    shape: "rows",
    example: {
      id: "funnel",
      type: "funnel",
      query: "stages",
      stage_column: "stage",
      value_column: "count",
    },
  },
};

/** The writing guidance of 02-blocks §7. */
export const GUIDANCE: string[] = [
  "Timelines, tables and calendars take a whole row (width full); do not put KPIs beside them.",
  "stats: at most 4 items in a row; with a previous period to compare with, give delta_column and polarity.",
  "Tables: set the query's max_rows to what is to be shown; put the most important columns among the first 3.",
  "Long time series: beyond about 120 points, group by week in the SQL; the renderer does not aggregate.",
  "Sorting descending by a column that may be empty: write NULLS LAST.",
  "Turn enum values into display text with CASE in the SQL; do not show raw enum values.",
  "Coloring is decided by the query: compute the tone with tone_column; the renderer does not guess.",
  "Choose stats.polarity by the user's goal; when unsure, use neutral.",
  "Sentences in text and insight must still read well when a value is 0 or null.",
  "{{query.column}} carries its unit when shown; do not write the unit again.",
  "description is shown under the title: one sentence, only when the title does not say enough.",
];

/** Page patterns (02-blocks §7). */
export const PATTERNS: Catalog["patterns"] = [
  {
    name: "daily_overview",
    summary: "Key numbers first, then a trend chart, then the details.",
    blocks: ["stats", "chart", "table"],
  },
  {
    name: "trend_review",
    summary: "Period metrics, a time-series chart with a breakdown, and an agent reading.",
    blocks: ["stats", "chart", "insight"],
  },
  {
    name: "goal_progress",
    summary: "Summary numbers, goal bars against targets, and a daily habit calendar.",
    blocks: ["stats", "goals", "calendar"],
  },
  {
    name: "record_list",
    summary: "Totals at the top, followed by the full record table or cards.",
    blocks: ["stats", "table", "cards"],
  },
  {
    name: "timeline",
    summary: "An optional headline metric followed by events in time order.",
    blocks: ["hero", "timeline"],
  },
];

/** The JSON Schema of a block type, from its definition. */
export const blockSchema = (type: BlockType): object => {
  const { $schema: _, ...schema } = z.toJSONSchema(BLOCKS[type]) as Record<string, unknown>;
  return schema;
};

/**
 * The catalog: every block type with its line and shape; with `blockType`, that one only, with its
 * JSON Schema and example. `undefined` for a block type this version does not know.
 */
export const catalog = (blockType?: string): Catalog | undefined => {
  if (blockType !== undefined && !Object.hasOwn(BLOCKS, blockType)) return undefined;
  const types = blockType === undefined ? BLOCK_TYPES : [blockType as BlockType];
  return {
    spec_version: 1,
    blocks: types.map((type) => ({
      type,
      summary: ENTRIES[type].summary,
      shape: ENTRIES[type].shape,
      ...(blockType !== undefined
        ? { schema: blockSchema(type), example: ENTRIES[type].example }
        : {}),
    })),
    patterns: PATTERNS,
    guidance: GUIDANCE,
  };
};
