# saveslot · Artifacts · 02 Blocks

English · [简体中文](../../zh-CN/spec/12-artifacts/02-blocks.md)

> This chapter sets the **contract**: the common fields of blocks, binding shapes, the shared data semantics, the fields of the blocks, writing guidance for Agents, and layout. The visual specification of each kind of block (how it looks, its empty and error states, dark mode) is implemented by the renderer and is not part of the contract; the theme is fixed by saveslot, and the Spec is not aware of it.

## 1. Common fields

```ts
type Block = HeroBlock | SectionBlock | StatsBlock | ChartBlock | TableBlock
  | CardsBlock | ListBlock | TimelineBlock | TextBlock | CalloutBlock | InsightBlock
  | GoalsBlock | CalendarBlock | BoardBlock | SpansBlock | FunnelBlock;

interface BlockBase {
  id: BlockId;                        // ^[a-z][a-z0-9_]{0,31}$, unique within the Spec
  type: string;
  /** The width taken on a desktop. Default "full". On a phone always a full row. */
  width?: "full" | "two_thirds" | "half" | "third";
  /** The block title, plain text, at most 60 characters. */
  title?: string;
  /** A small note under the block, plain text, at most 200 characters. */
  note?: string;
  /** Not shown, but kept in the Spec. Default false. "Hide block" in the viewing interface changes this. */
  hidden?: boolean;
}

/** Every block that needs data has a query. */
interface DataBlockBase extends BlockBase {
  query: QueryName;
}
```

- **Binding by column name**: a block points to a column in the query result by its name, not by index. Column names are compared character for character with `columns[].name` of the query result.
- **Bound columns** (can be enumerated item by item): in a block, every field named `column` or `x`, or ending in `_column` (including those in objects inside arrays such as `items[]` and `columns[]`), the columns in `y[]` (the string itself, or `column` in an object), and the columns referred to by `{{query_name.column_name}}` in a text body, are the **bound columns** of the block. Wherever the spec speaks of "the columns a block binds" (for example, handing over only the columns the blocks use), it means this definition; binding fields added later follow the same naming, and so fall under the definition automatically.
- **One query can serve several blocks**; at evaluation it runs only once.

## 2. Binding shapes

Each kind of block declares the shape of data it needs. At save time this is checked against the trial run's result ([`01-spec-format.md`](01-spec-format.md) §6); at view time it is judged again against the actual result.

| Shape | Requires | 0 rows | Several rows |
|---|---|---|---|
| **Scalar** (scalar) | One row; the named column of it is taken | Empty state | At save time `binding_shape`; at view time the block shows an error, and the first row is not taken by default |
| **Series** (series) | Several rows; one column as the horizontal axis (date, instant, text or number), one to several columns as the vertical axis (numbers) | Empty state | Normal |
| **Rows** (rows) | Any number of rows; shown by column | Empty state | Normal; beyond `max_rows`, "Showing the first N only" is shown |
| **No data** (none) | Refers to no query | — | — |

The column types required:

| Binding | Column types accepted |
|---|---|
| Number (metric value, vertical axis, progress) | `integer`, `decimal`, `quantity` |
| Time axis | `date`, `datetime`, `zoned_datetime` |
| Category axis, label | `text`, `enum`, and any of the types above (shown as text) |
| Text display | Any type |
| Boolean (`highlight_column`) | `boolean` |
| Value column (`polarity_column`, `tone_column`) | `text`, `enum` |

Paired numeric columns (`target_column` and the numeric column it goes with, `current_column` and `target_column` of `goals`, `delta_column` and the numeric column it goes with) **must have the same unit**; when they differ, `binding_type_mismatch` is reported (with `columns`). No new detail codes are added for these.

A column whose type is `unknown` can only be used for text display ([`01-spec-format.md`](01-spec-format.md) §6.1).

## 3. Shared data semantics

All blocks use the same set, so that the same number is never shown differently in two blocks:

- **Shown by type and unit**: numbers are shown from their decimal text with the column's unit, never through floating point; `quantity` carries its unit; a date is shown as it is, and an instant in the time zone of the reader's device, also in an `unknown` column (a `timestamptz` one, [`../03-data-model/11-restricted-sql.md`](../03-data-model/11-restricted-sql.md) "Types"). A query that groups by day takes the day in the slot's time zone (`saveslot_date`), and that date does not change with the reader; so for a reader in another time zone, the date an instant shows can differ from the day it is grouped into.
- **`null` and `0` are not mixed up**: `null` shows "No record yet", `0` shows `0`.
- **What is missing is not filled in**: dates in a series that have no row are not filled in as 0 (the grouped aggregates of restricted SQL produce no row for a group with no input anyway); in `line` and `area` charts, a `null` point breaks the line rather than connecting across or filling 0.
- **Dates are placed by their real distance**: in `line`, `area` and `scatter` with a horizontal axis of `date` or `zoned_datetime`, and in `bar` and `stacked_bar` with one of `date`, the distance between two points is that between their dates or instants, and a gap of some days takes the room of those days. A horizontal axis of text, an enumeration or a number is not affected; bars over instants are evenly spaced, one step for each row, since two bars a few minutes apart would be too thin to see.
  - **Distance**: a `date` counts days of the calendar, each of the same width, whatever daylight saving does; with data by month, the distance varies a little with the days of the months. Instants are placed by the time that passes between them.
  - **The range** runs from the earliest date that has data to the latest; days without a record before and after it are not shown. A single date is placed in the middle; when the date of every row is `null`, the empty state is shown.
  - **Order**: every chart whose horizontal axis is time is drawn in the order of time, however the query sorts its rows, an evenly spaced one too; rows of the same time keep the order the query gives. What is highlighted, what is shown on hover and the reference band stay with their rows. A row whose horizontal value is `null` is not drawn, and a note under the block says how many rows have no date.
  - **Ticks** are at dates that have data, at some of them where there is no room for all. On an axis of instants they are at midnights or whole hours, in the time zone the instants are shown in; where the range has no whole hour, they are at instants that have data.
  - **A line goes on across days that have no row**; only a `null` point breaks it, and the same holds for a reference band that varies by row. With at most 60 rows every point is drawn, so that one can see which days have a record; with more, only highlighted points and those with no line on either side are, at the ends too.
  - **The width of a bar** is at most the smallest distance between two neighbouring dates and at least 2 pixels, and has an upper limit, so that a few bars do not run into one mass. When two rows have the same date, or that smallest distance is below 2 pixels in the chart, bars would cover each other or not be seen: the whole chart is then evenly spaced, one step for each row (this is judged at the chart's current width, and again when the width changes, so the same chart may be evenly spaced on a phone and by real distance on a wide screen), and a note under the block gives the reason, except where the dates are even anyway.
- **Truncation**: when the number of rows exceeds `max_rows`, "Showing the first N only" is shown; a proportion chart (`donut`) is not drawn when truncated, and shows "Too much data to show the proportions in full" instead.
- **Too many categories**: when a category axis has more than 6 values, the first 6 are taken in descending order of the first numeric column, the rest are merged into "Other", and this is noted (`donut`, `hbar`).
- **Non-negative proportions (`donut`)**: rows with `null` or negative values are omitted from a `donut`; when no row has a non-negative value, the block shows the empty state ("No record yet") instead of drawing a ring.
- **Data marks**: when a query result carries `marks_summary` (disputed, awaiting confirmation, possibly affected, partially deleted, [`04-contract-types.md`](../04-contract-types.md) §4.4), every block that refers to this query shows a line "Includes N disputed or unconfirmed records", and the owner can click through to the pending items.
- **Read range of a linked table**: when a query result carries `linked` ([`03-evaluation.md`](03-evaluation.md) §4), every block that refers to this query shows a line for each linked table read, on an empty result too: the table, the range read and whether it is the default window, and how many parts the provider left out. The reason the provider gives for leaving a part out is not shown in the viewer; the CLI and MCP give it as untrusted text.
- **Query failure**: only the blocks that refer to this query show "This block is unavailable for now"; the owner can also see the error code and `path`.
- **Untrusted**: strings in query results are shown only as text, never interpreted as markup, links or formatting.

## 4. Dynamic values in text

The bodies of `text`, `callout` and `insight` can embed `{{query_name.column_name}}`:

- Only queries of **scalar shape** can be referred to (checked at save time; several rows report `binding_shape`).
- When shown, the value is formatted by the rules of §3 and **carries its own unit** (`quantity` with its unit, a duration written by the renderer's rules in a form such as "7 h 20 min"); do not write the unit again in the body. A `null` value shows "No record yet".
- The rest of the body is plain text; no syntax is interpreted outside `{{` and `}}`. To show a literal `{{`, write `\{{`.
- **How a reference is written**: a `{{` is closed by the next `}}` and holds exactly `query_name.column_name`, with no spaces around the names: the query name written as a name ([`01-spec-format.md`](01-spec-format.md) §1), the column name not empty and with no `{` or `}`. A `{{` that is not closed, or that holds anything else, makes the body `malformed` (step 1, with `path` pointing to `body`).
- **Checks at save time**, the same for all three blocks ([`01-spec-format.md`](01-spec-format.md) §6): a referenced query not in `queries` reports `unknown_reference` (step 2); a query that is there but without the column in its result reports `binding_column_missing` (step 4, with `columns`). Both have `path` pointing to the `body` string (such as `"/blocks/3/body"`). `insight` has the `based_on` check as well (§5).
- **A query referred to only by a body counts as used**: no `query_unused` is given ([`01-spec-format.md`](01-spec-format.md) §6.2).

## 5. Core blocks

The fields and bindings of each block follow.

```ts
/** Page header: a large title and an optional key number. */
interface HeroBlock extends BlockBase {
  type: "hero";
  query?: QueryName;                    // scalar; must be given when value is given (otherwise validation_failed, missing_query)
  value?: { column: string; label: string };
}

/** A section heading; needs no data. */
interface SectionBlock extends BlockBase { type: "section" }

/** A set of metric cards. Scalar. */
interface StatsBlock extends DataBlockBase {
  type: "stats";
  /** 1–4 items (4 cards fit in a row; for more, split into two stats, or put them in a later section). */
  items: Array<{
    label: string;                      // 1–60 characters
    column: string;
    target_column?: string;             // the target value, same row
    delta_column?: string;              // the change from the previous period (a number), same row
    /** Which direction of change counts as good: for weight or spending, down is good (down_good); for steps or income, up is good (up_good). Default neutral: only the direction is shown, without color. */
    polarity?: "up_good" | "down_good" | "neutral";
    context_column?: string;            // one line of supplementary text at the bottom of the card, same row
  }>;
}

/** A chart. Series; donut is rows (category + one number). */
interface ChartBlock extends DataBlockBase {
  type: "chart";
  kind: "line" | "area" | "bar" | "stacked_bar" | "hbar" | "donut" | "scatter";
  x: string;                            // the horizontal-axis column (donut: the category column)
  /** 1–4 numeric columns (donut: exactly 1). When written as an object, label (1–40 characters) is the series name in the legend and on hover; when only the column name is written, the column name is used. */
  y: Array<string | { column: string; label: string }>;
  /** A boolean column: points or bars where it is true are highlighted (for example an outlying day). Computed by the query; the Spec holds no data values. */
  highlight_column?: string;
  /** A reference band: give constants (decimal strings) or columns of the same query, one or the other. */
  band?: { from_value?: string; to_value?: string; from_column?: string; to_column?: string; label?: string };   // label 1–60 characters
}

/** A table. Rows. */
interface TableBlock extends DataBlockBase {
  type: "table";
  /** 1–8 columns. On a phone only the first 3 columns are guaranteed visible (the rest scroll sideways within the block); put the most important columns (amounts, status) among the first 3. */
  columns: Array<{
    label: string;                      // 1–60 characters
    column: string;
    /** A value column: the tone of this cell, with values "good", "warn" and "bad"; anything else (null included) is not colored. Computed by the query, for example CASE WHEN spent > budget THEN 'bad' END. */
    tone_column?: string;
  }>;
  /** A numeric column: a light proportional bar is drawn behind the first column (for example the amount of each category). It need not appear in columns; negative values and null get no bar. */
  bar_column?: string;
  // Display: 10 rows are shown first, the rest folded into "Show the other N rows"; expanded, at most as many rows as the query returned (max_rows).
}

/** A list of cards: one card per row. Rows. */
interface CardsBlock extends DataBlockBase {
  type: "cards";
  title_column: string;
  subtitle_column?: string;
  fields?: Array<{ label: string; column: string }>;   // at most 4 items; label 1–60 characters
}

/** A simple list. Rows. */
interface ListBlock extends DataBlockBase {
  type: "list";
  column: string;
  secondary_column?: string;
}

/** A timeline. Rows, shown ordered ascending by time_column (earliest first, with null timestamps last). */
interface TimelineBlock extends DataBlockBase {
  type: "timeline";
  time_column: string;                  // a time type
  title_column: string;
  detail_column?: string;
}

/** Plain text, can embed scalar values. */
interface TextBlock extends BlockBase { type: "text"; body: string }        // at most 2,000 characters

/** A prominent notice box. */
interface CalloutBlock extends BlockBase {
  type: "callout";
  tone: "info" | "success" | "warning";
  body: string;                         // at most 500 characters
}

/** The Agent's interpretation. */
interface InsightBlock extends BlockBase {
  type: "insight";
  body: string;                         // at most 2,000 characters
  /** The names of the queries it is based on, 1–4. */
  based_on: QueryName[];
}
```

**The rules of `insight`**:

- The queries that `{{query_name.column_name}}` references in the body must be in `based_on`, otherwise `validation_failed` (`template_query_not_based_on`) is reported: "the data has been updated since" is judged by `based_on` only.
- Every number in the body is written as a `{{query_name.column_name}}` reference, never hard-coded. At save time, a number (a run of Arabic digits) in the body outside `{{…}}` gets the warning `insight_literal_number`.
- The block shows when it was written (the time of the revision in which this block was last changed) and the queries of `based_on`.
- When the results of the `based_on` queries have changed since it was written, "This interpretation was written at …; the data has been updated since" is shown **to the owner only**: judged by comparing results, not by write position ([`03-evaluation.md`](03-evaluation.md) §5).
- When it was written, and "the data has been updated since", are given by `blocks_meta` in the evaluation result ([`03-evaluation.md`](03-evaluation.md) §5), not written into the Spec.

### 5.1 Goals, calendar, board, spans, funnel

```ts
/** Goals and progress. Rows: one goal per row. */
interface GoalsBlock extends DataBlockBase {
  type: "goals";
  label_column: string;
  current_column: string;               // a number; null shows "No record yet"
  target_column: string;                // a number; the unit must be the same as current_column's (§2), otherwise binding_type_mismatch
  /** A value column, with values "up_good", "down_good" or "neutral", the same as stats.polarity: whether exceeding the target is good or not. When not given, always up_good; when the value is anything else (null included), treated as neutral: only progress is shown, without color. This is a value in the data; it is not checked at save time, and no detail code is added. */
  polarity_column?: string;
}

/** A calendar heat map. Series: one date column, one numeric column. Days with null and days with no row are both drawn as empty cells (what is missing is not filled in); 0 is drawn as the lightest cell. The range runs from the earliest date in the result to the latest, laid out by week. */
interface CalendarBlock extends DataBlockBase {
  type: "calendar";
  date_column: string;                  // date only (one cell per day; deliberately narrower than a time axis)
  value_column: string;                 // a number
}

/** A read-only board with columns. Rows: one card per row, placed in columns by group_column. */
interface BoardBlock extends DataBlockBase {
  type: "board";
  group_column: string;                 // enum or text
  /** The order of the columns; a listed column is shown even with 0 cards (for example a stage that is currently empty). At most 12 items, each 1–40 characters, without repeats (a repeat reports duplicate_name, over the limit reports out_of_bounds).
   *  Values that appear in the result but are not listed here are appended after them in order of appearance, never dropped. When not given, in order of appearance.
   *  These are display items declared by the author, not data values (the exception of 01-spec-format §2). */
  groups?: string[];
  title_column: string;
  value_column?: string;
  meta_column?: string;
}

/** Stage spans. Rows: one span per row (the start and end dates of one object in one stage). */
interface SpansBlock extends DataBlockBase {
  type: "spans";
  label_column: string;                 // the object, such as a customer name
  stage_column: string;
  start_column: string;                 // date
  end_column: string;                   // date; null means still in this stage, drawn up to the evaluation date
}

/** A funnel. Rows: one stage per row, top to bottom in row order. */
interface FunnelBlock extends DataBlockBase {
  type: "funnel";
  stage_column: string;
  value_column: string;                 // a number
}
```

## 6. Candidate blocks

The fields and bindings of `chips` (a group of tags), `sequence` (values in a time sequence) and `matrix` (a matrix) are not decided; they will be added additively.

There is no HTML block.

## 7. Writing guidance for Agents

The block catalog (MCP's `artifact_blocks`) gives Agents the following. They are not validation rules, but ways to make a page look good:

- **Full-width blocks**: timelines, tables and calendars take a whole row (`width: "full"`); KPIs do not sit beside them, or the shorter side leaves a large blank.
- **`stats`**: at most 4 items in a row; when there is a previous period to compare with, give `delta_column` and `polarity`.
- **Tables**: set the query's `max_rows` to the amount to be shown, not the whole table; put the most important columns among the first 3.
- **Long time series**: beyond about 120 points (for example a year of daily data), group by week in the SQL before drawing; the renderer does not aggregate for you.
- **Ordering**: when sorting descending by a column that may be empty, write `NULLS LAST`, otherwise empty values come first (restricted SQL accepts this).
- **Enumerations**: for text meant for people in legends and tables, use `CASE` in the SQL to turn enum values into display text; do not draw raw English enum values.
- **Coloring is decided by the query**: to mark cells such as overspending, overdue or conflicting in a table, use `tone_column` to have the query compute the tone; the renderer does not guess from column names or text.
- **Direction of a metric**: choose `stats.polarity` by the user's goal (for someone losing weight, weight is `down_good`); when unsure, use `neutral`.
- **Text should not assume values**: sentences in `text` and `insight` must still read well when a value is 0 or `null`; do not write something like "{{q.n}} of them, follow up on these first", which does not hold at 0; when needed, put the judgement in the query, for example compute the phrase to show with `CASE`, and refer to it with `{{query.column}}`.
- **Dynamic values in text**: `{{query.column}}` already carries its unit when shown; do not write it again in the body (write "Total {{q.total_min}}", not "Total {{q.total_min}} minutes").
- **`description`** is shown under the title: write one sentence only when the title does not say enough, and do not restate the title or the user's words.
- **Page patterns**: the catalog (`patterns`) lists five common page shapes, each with a one-line summary and its blocks:
  - `daily_overview`: Key numbers first, then a trend chart, then the details (`stats`, `chart`, `table`).
  - `trend_review`: Period metrics, a time-series chart with a breakdown, and an agent reading (`stats`, `chart`, `insight`).
  - `goal_progress`: Summary numbers, goal bars against targets, and a daily habit calendar (`stats`, `goals`, `calendar`).
  - `record_list`: Totals at the top, followed by the full record table or cards (`stats`, `table`, `cards`).
  - `timeline`: An optional headline metric followed by events in time order (`hero`, `timeline`).

## 8. Layout

- On a desktop, blocks are laid out on a 12-column grid: `full` takes 12 columns, `two_thirds` 8, `half` 6, `third` 4; what does not fit in a row wraps to the next.
- On a phone (768px and narrower), blocks are laid out in a single column in the order of `blocks`, with no whole-page horizontal scrolling at 390px wide; tables scroll horizontally within the block.
- Dark mode is handled by the renderer; the Spec is not aware of it.
