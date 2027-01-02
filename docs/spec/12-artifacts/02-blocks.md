# SaveSlot · Artifacts · 02 Blocks

English · [简体中文](../../zh-CN/spec/12-artifacts/02-blocks.md)

> This chapter sets the **contract**: the common fields of blocks, binding shapes, the shared data semantics, the fields of the blocks, writing guidance for Agents, and layout. The visual specification of each kind of block (how it looks, its empty and error states, dark mode) is implemented by the renderer and is not part of the contract; the style is chosen by the viewer ([`../13-web-viewer/06-styles.md`](../13-web-viewer/06-styles.md)), and the Spec is not aware of it.

## 1. Common fields

```ts
type Block = HeroBlock | SectionBlock | StatsBlock | ChartBlock | TableBlock
  | CardsBlock | ListBlock | TimelineBlock | TextBlock | CalloutBlock | InsightBlock
  | GoalsBlock | CalendarBlock | BoardBlock | SpansBlock | FunnelBlock
  | RecordBlock | WorklistBlock;      // a block that writes data, see 05-actions.md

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

Paired numeric columns (`target_column` and the numeric column it goes with, `current_column` of `goals` and its `target_column` and `start_column`, `delta_column` and the numeric column it goes with) **must have the same unit**; when they differ, `binding_type_mismatch` is reported (with `columns`). No new detail codes are added for these.

A column whose type is `unknown` can only be used for text display ([`01-spec-format.md`](01-spec-format.md) §6.1).

## 3. Shared data semantics

All blocks use the same set, so that the same number is never shown differently in two blocks:

- **Shown by type and unit**: numbers are shown from their decimal text with the column's unit, never through floating point; `quantity` carries its unit; a date is shown as it is, and an instant in a query's result in the time zone of the slot (the evaluation's `timezone`, [`03-evaluation.md`](03-evaluation.md) §5), also in an `unknown` column (a `timestamptz` one, [`../03-data-model/11-restricted-sql.md`](../03-data-model/11-restricted-sql.md) "Types"). A query that groups by day takes the day in the slot's time zone too (`saveslot_date`), and so does a block that groups instants by day, so an instant shows the date of the day it is grouped into, whoever reads it. Before the blocks, the components name the zone when the reader's device is in another ([`../13-web-viewer/05-browsing.md`](../13-web-viewer/05-browsing.md) §12). An evaluation without `timezone`, from an older service, has its instants shown in the time zone of the reader's device; when an `insight` was written is always shown in that one.
- **`null` and `0` are not mixed up**: `null` shows "No record yet", `0` shows `0`.
- **What is missing is not filled in**: dates in a series that have no row are not filled in as 0 (the grouped aggregates of restricted SQL produce no row for a group with no input anyway); in `line` and `area` charts, a `null` point breaks the line rather than connecting across or filling 0.
- **No chart where there is no line to draw** (`line`, `area`): when, among the rows that would be drawn, no series has two points with a value, the block lists those points instead, each with its horizontal value and its number, and the reference band if there is one, and says "Not enough data for a trend". One series with two points is enough for the chart; with no point that has a value, the empty state is shown.
- **Dates are placed by their real distance**: in `line`, `area` and `scatter` with a horizontal axis of `date` or `zoned_datetime`, and in `bar` and `stacked_bar` with one of `date`, the distance between two points is that between their dates or instants, and a gap of some days takes the room of those days. A horizontal axis of text, an enumeration or a number is not affected; bars over instants are evenly spaced, one step for each row, since two bars a few minutes apart would be too thin to see.
  - **Distance**: a `date` counts days of the calendar, each of the same width, whatever daylight saving does; with data by month, the distance varies a little with the days of the months. Instants are placed by the time that passes between them.
  - **The range** runs from the earliest date that has data to the latest; days without a record before and after it are not shown. A single date is placed in the middle; when the date of every row is `null`, the empty state is shown.
  - **Order**: every chart whose horizontal axis is time is drawn in the order of time, however the query sorts its rows, an evenly spaced one too; rows of the same time keep the order the query gives. What is highlighted, what is shown on hover and the reference band stay with their rows. A row whose horizontal value is `null` is not drawn, and a note under the block says how many rows have no date. Where a line has several rows of the same time, hovering lists each of them.
  - **Ticks** are at dates that have data, at some of them where there is no room for all. On an axis of instants they are at midnights or whole hours, in the time zone the instants are shown in; where the range has no whole hour, they are at instants that have data.
  - **Months**: where a horizontal axis of `date` has more than one date and each is the first of a month, a row stands for its month, and the axis names the month (`Jan`), with the year where the axis crosses years (`Jan 2026`). What is shown on hover gives the date as it is.
  - **A line goes on across days that have no row**; only a `null` point breaks it, and the same holds for a reference band that varies by row. With at most 60 rows every point is drawn, so that one can see which days have a record; with more, only highlighted points and those with no line on either side are, at the ends too.
  - **The width of a bar**: the bars side by side on one date together take at most the smallest distance between two neighbouring dates; each is at least 2 pixels wide and has an upper limit, so that a few bars do not run into one mass. When two rows have the same date, or that smallest distance in the chart is below 2 pixels times the number of bars side by side (a stack counts as one), bars would cover each other or not be seen: the whole chart is then evenly spaced, one step for each row (this is judged at the chart's current width, and again when the width changes, so the same chart may be evenly spaced on a phone and by real distance on a wide screen), and a note under the block gives the reason, except where the dates are even anyway.
- **Truncation**: when the number of rows exceeds `max_rows`, "Showing the first N only" is shown; a proportion chart (`donut`) is not drawn when truncated, and shows "Too much data to show the proportions in full" instead.
- **Too many categories**: when a category axis has more than 6 values, the first 6 are taken in descending order of the first numeric column (`donut`, `hbar`).
  - `donut` merges the rest into "Other", and this is noted: it shows shares of a whole, which can be added up.
  - `hbar` does not draw the rest and does not add them up, since its column may be one whose sum says nothing (an average, a rate, a price); it says below the chart how many of how many are drawn.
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
    /** A value column: the tone of this cell, with values "good", "warn" and "bad"; anything else (null included) is not colored. Computed by the query, for example CASE WHEN spent > budget THEN 'bad' END. In a `text` column a colored cell is shown the way an enum value is, and one without color as plain text; in any other type, in an empty cell, and in a first column with bar_column behind it, only the text is colored. */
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
  /** A value column: which kind of goal the row is. Three values are those of stats.polarity, and say whether exceeding the target is good ("up_good"), bad ("down_good": the target is a ceiling, such as a budget) or neither ("neutral"); with "down_to" the target is a value to come down to, such as a weight or a debt. When not given, always up_good; when the value is anything else (null included), treated as neutral: only progress is shown, without color. This is a value in the data; it is not checked at save time, and no detail code is added. */
  polarity_column?: string;
  /** A numeric column: the value at the time the goal was set, used only in "down_to" rows. The unit must be the same as current_column's, otherwise binding_type_mismatch. */
  start_column?: string;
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

The progress of each row of `goals` is as in the table below. A row that is not in it has no progress: its current or target value is `null`, or its target is not above 0 and it is an `up_good` or `neutral` row, or a `down_good` row whose current value is not above the target. For a row without progress, and where the table says that no bar is drawn, the empty track is not drawn either: an empty track reads as "no progress yet".

| The goal of the row | Bar | Text of the progress |
|---|---|---|
| `up_good` or `neutral`, target above 0 | The current value as a share of the target, at most full | That share, which may be above 100% |
| `down_good`, current value not above the target, target above 0 | The current value as a share of the target | That share |
| `down_good`, current value above the target (a target of 0 included) | Full | How much it is over, such as "Over by ¥65"; not a share |
| `down_to`, current value above the target | With a start, the part of the way that is done: (start − current) ÷ (start − target), and 0 when the current value is above the start; without one, not drawn | How much is left, such as "0.7 kg to go", without color |
| `down_to`, current value not above the target | Full with a start; without one, not drawn | "Reached", in the color of an `up_good` goal that is met |

- **With a start**: `start_column` is given, its value in this row is not `null`, and it is above the target. The bar of a goal not yet reached is then rounded down to a whole percent, at most 99%: a full bar only means reached.
- **The amount over and the amount left** are the current value minus the target, computed as decimals and shown with the unit (§3). When the unit is `%`, they are given in percentage points, such as "Over by 5 percentage points", so that they are not read as a share of the target. When the column has no unit, only the number is written, still with the words for over and to go; the author puts the unit in the name of the row, such as "Dining (USD)". An amount that the usual rounding would make 0 is written with all its digits, such as "0.001 kg to go".

## 6. Candidate blocks

The fields and bindings of `chips` (a group of tags), `sequence` (values in a time sequence) and `matrix` (a matrix) are not decided; they will be added additively.

There is no HTML block.

## 7. Writing guidance for Agents

The block catalog (MCP's `artifact_blocks`) gives Agents the following. They are not validation rules, but ways to make a page look good:

- **Width of a block**: timelines and tables usually take a whole row (`width: "full"`), and KPIs do not sit beside them, or the shorter side leaves a large blank. A table of at most 4 columns may take `two_thirds`, with a chart or an `insight` beside it; so may a timeline of at most 8 rows.
- **Width of a calendar**: its cells have a largest size, and in too wide a block both sides are left empty. Use `half` for up to about 20 weeks, `two_thirds` for up to a year, and a whole row beyond that; when the range changes with a parameter, go by the longest.
- **`stats`**: at most 4 items in a row; when there is a previous period to compare with, give `delta_column` and `polarity`.
- **Tables**: do not give the whole table; put the most important columns among the first 3.
- **Only the first N rows**: write `ORDER BY … LIMIT N` in the SQL, with one more column to settle the order when values can be equal, and say in the title that these are the first N. For an N above 100, set `max_rows` to no less than N (at most 500). Do not use `max_rows` as the N: when there are more rows than it, the block shows "Showing the first N only", and a reader takes the data to be incomplete. For the latest N of a timeline, write `ORDER BY <time column> DESC NULLS LAST LIMIT N`; they are still shown ascending.
- **Numbers from several sources in one `stats`**: a `stats` binds one query, of one row. Write each number as a scalar subquery, for example `SELECT (SELECT count(*) FROM tasks) AS tasks, (SELECT sum(amount) FROM orders) AS sales`.
- **Long time series**: beyond about 120 points (for example a year of daily data), group by week in the SQL before drawing; the renderer does not aggregate for you.
- **Kinds of goals**: for what adds up from below and must not pass a ceiling (a budget, screen time in a day) use `down_good`; for what comes down from above to a value (a weight, a debt) use `down_to`, and give the value at the time the goal was set with `start_column`, which the bar needs. `down_to` is for `goals` only: `stats.polarity` says which direction of change is good, and has no such value. A weight goal written as `down_good` shows "Over" until it is reached, since it means not to pass the target; the renderer cannot tell which of the two the author means, and does not change it. For what is to come down to 0, such as conflicts not yet reviewed, use `down_to` too: at 0 it shows "Reached". When the numeric columns have no unit, put it in the text of `label_column`.
- **Ordering**: when sorting descending by a column that may be empty, write `NULLS LAST`, otherwise empty values come first (restricted SQL accepts this).
- **Enumerations**: for text meant for people in legends and tables, use `CASE` in the SQL to turn enum values into display text; do not draw raw English enum values.
- **Coloring is decided by the query**: to mark cells such as overspending, overdue or conflicting in a table, use `tone_column` to have the query compute the tone, whose only values are `good`, `warn` and `bad` (a `callout`'s `tone` has values of its own); the renderer does not guess from column names or text. Display text made with `CASE` is colored in the same way. Do not let color alone tell the state: color the column that names it (such as "Overdue"), and when a name or a number is colored, have another column give the state in words.
- **Direction of a metric**: choose `stats.polarity` by the user's goal (for someone losing weight, weight is `down_good`); when unsure, use `neutral`.
- **Funnels**: the number of a stage is how many have reached it, not how many are in it now; otherwise a later stage can have more than an earlier one. When only the current stage is recorded, count each stage as `n` in a CTE, with `CASE` giving the order of the stages as `ord`, and take `sum(n) OVER (ORDER BY ord DESC)` outside it; count those who dropped out in the first stage only, and say so in `note`.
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
- In a block no wider than 768 px, as on a phone, a table keeps its first 3 columns in sight. Where its columns do not all fit on one line, long text gives way first: it takes two lines, and what is longer ends in an ellipsis and opens to the whole text when pressed. Numbers and dates neither wrap nor are cut. Only when that is not enough does the table scroll, with a part of the next column in sight; the first 3 columns scroll too only where numbers, dates and the least width of text are wider than the block by themselves.
- Dark mode is handled by the renderer; the Spec is not aware of it.

## 9. New data on an open page

An open page takes in new data by itself ([`../13-web-viewer/02-sessions.md`](../13-web-viewer/02-sessions.md) §3.1; a page shared with somebody, [`../13-web-viewer/05-browsing.md`](../13-web-viewer/05-browsing.md) §13). The blocks show what it changed, wherever they are drawn.

- **What counts as new data**: a result with other values for the same Artifact, the same revision and the same parameters. Opening the page, choosing another parameter, another revision and another Artifact show their result at once, without marks. The same values again show nothing, whatever else of the evaluation is different; a refresh by hand still says that it checked.
- **Only what changed is marked**, compared with what was on the screen. The other blocks and values keep still.
- **When it is shown**: only while the page is looked at. What came while it was in the background is shown, and marked, once the page is looked at again. Results within a quarter of a second are shown as one, and none begins while another moves.

| What changed | How it shows |
|---|---|
| A number of `hero` or `stats` | The characters that differ move to the new ones, the number is tinted, and by how much it changed stands beside it for a moment, or on the line of its label where there is no room; it covers no other text, and is left out where neither has room |
| A row of `goals` | The bar moves to its new length and the row is tinted |
| A row of `table`, `list`, `cards`, `timeline` or `board` | A new row opens its place, tinted and with an edge; one that is gone is tinted and then closes; one at another place moves there. A changed cell of a table is tinted alone, a changed row of the others whole |
| A `chart` drawn with axes | The line, the bars or the points move from the old shape to the new one. A ring spreads once from each point of a line, an area or a scatter that is new or changed; where a bar is new or changed, there is a tint behind all the bars of that place. With more than 12 such points, or places with bars, only the shape moves |
| A `hbar` chart or a `funnel` | The bars move to their new length, and the numbers that changed are tinted |
| A `donut` chart | The new ring is there at once and the old one fades over it, and the numbers that changed are tinted |
| "Other" of a `donut` chart | It is tinted when something in it came, went or changed, not when an item only moved into it or out of it |
| A day of `calendar`, a row of `spans` | The day has a frame; the row is tinted |
| The body of `text`, `callout` or `insight`, through a value in it | The new text fades in, tinted |
| The evaluation instant | It says "Just updated" while the marks are there |

- **Nothing moves where the person is**: a row that would move or take away what is under the pointer or has the focus waits, while cells change at once. A button beside the block's title says how many rows wait, and shows them when pressed. A pointer counts until it has been still for 5 seconds, the focus for 30 seconds after the last key or press. A finger counts while it is on the screen and for 5 seconds after.
- **What is in sight keeps its place** when rows come or go above it, out of sight, also in a browser that does not see to it by itself.
- **Which row is which**: a query's rows have no ID. Rows holding the same are the same row, also at another place. Between two of those, rows in the same order with at least half of their values in common are one row that changed. A column the block does not show changes nothing.
- **Folded rows**: only the rows in sight move. A row that goes behind the "show more" button, or comes out from behind it, moves without a mark. When what changed is behind it only, the total is tinted. The block does not open by itself.
- **A table that scrolls sideways** does not scroll by itself. When every changed cell of a row is out of sight, the row's first cell is tinted too.
- **Many at once**: when more than 12 rows come or go together, they are marked and do not move.
- **Short**: a movement takes about half a second, and the marks are gone about 2.6 seconds after the result is shown.
- **The numbers are right at every moment**: the text is the new value from the start. What is read, copied or searched is never the old value or one in between.
- **A screen reader is told once**, in one sentence with how many blocks changed, not for each value. A number that moves is one text to it, the new value.
- **With reduced motion** (`prefers-reduced-motion`) nothing moves or fades: the same places have a still tint, for about 4 seconds.
- The tint is one color of the theme.
