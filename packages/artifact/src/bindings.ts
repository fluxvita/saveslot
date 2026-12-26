// Step 4 of saving, the bindings (01-spec-format «Validation»; 02-blocks «Common fields», «Binding
// shapes», «Dynamic values in text»): each column a block binds is checked against the column
// definitions the trial run gives (name, type, unit), and each query against the shape of the
// blocks that use it. Column definitions do not depend on how many rows came back, so this works
// on an empty result; only a scalar binding looks at the number of rows.

import type { BlockShape } from "./catalog.ts";
import { pointer, type SpecDetail, type SpecWarning } from "./details.ts";
import type { ArtifactSpec, Block } from "./schema.ts";
import { templateRefs } from "./template.ts";

/** A column of a query result, as the trial run gives it. */
export interface ResultColumn {
  name: string;
  /** A field type, or `unknown` when the kernel cannot infer one. */
  type: string;
  unit?: string;
}

/** What a query gave in the trial run: its columns, and its rows for the scalar checks. */
export interface QueryResultShape {
  columns: readonly ResultColumn[];
  rows: readonly (readonly unknown[])[];
}

/**
 * What a bound column must be (02-blocks «Binding shapes», the table of column types):
 * - `number`: a metric value, a vertical axis, progress;
 * - `time`: a time axis; `date`: a calendar's day;
 * - `label`: a category axis or label, shown as text: text, enum, and the number and time types;
 * - `text`: shown as text, any type (`unknown` included);
 * - `boolean`: `highlight_column`; `value`: a value column, text or enum.
 */
export type ColumnNeed = "number" | "time" | "date" | "label" | "text" | "boolean" | "value";

const NUMBER = new Set(["integer", "decimal", "quantity"]);
const TIME = new Set(["date", "zoned_datetime"]);
const ACCEPTS: Record<ColumnNeed, (type: string) => boolean> = {
  number: (t) => NUMBER.has(t),
  time: (t) => TIME.has(t),
  date: (t) => t === "date",
  label: (t) => t === "text" || t === "enum" || NUMBER.has(t) || TIME.has(t),
  text: () => true,
  boolean: (t) => t === "boolean",
  value: (t) => t === "text" || t === "enum",
};

/** One bound column: where it is in the Spec, its name, what it must be. */
export interface BoundColumn {
  path: readonly (string | number)[];
  column: string;
  need: ColumnNeed;
}

/** What a block binds: its query and the shape it takes it in, its columns, its paired numbers. */
export interface BlockBindings {
  query?: string;
  shape: BlockShape;
  columns: BoundColumn[];
  /** Numeric columns that must have the same unit: the second is reported. */
  sameUnit: [BoundColumn, BoundColumn][];
}

/**
 * The bindings of block `i` (02-blocks §5): every field named `column` or `x`, or ending in
 * `_column`, and the columns in `y[]`. Body references are apart (`templateBindings`).
 */
export function blockBindings(block: Block, i: number): BlockBindings {
  const at = (...rest: (string | number)[]) => ["blocks", i, ...rest];
  const col = (need: ColumnNeed, column: string | undefined, ...rest: (string | number)[]) =>
    column === undefined ? undefined : { path: at(...rest), column, need };
  const some = (...xs: (BoundColumn | undefined)[]) =>
    xs.filter((x): x is BoundColumn => x !== undefined);
  const b = block as Block & Record<string, unknown>;
  const query = typeof b["query"] === "string" ? (b["query"] as string) : undefined;
  switch (block.type) {
    case "hero":
      return {
        ...(query !== undefined ? { query } : {}),
        shape: "scalar",
        columns: some(col("number", block.value?.column, "value", "column")),
        sameUnit: [],
      };
    case "stats": {
      const columns: BoundColumn[] = [];
      const sameUnit: [BoundColumn, BoundColumn][] = [];
      block.items.forEach((item, k) => {
        const value = col("number", item.column, "items", k, "column") as BoundColumn;
        const target = col("number", item.target_column, "items", k, "target_column");
        const delta = col("number", item.delta_column, "items", k, "delta_column");
        columns.push(
          ...some(
            value,
            target,
            delta,
            col("text", item.context_column, "items", k, "context_column"),
          ),
        );
        if (target !== undefined) sameUnit.push([value, target]);
        if (delta !== undefined) sameUnit.push([value, delta]);
      });
      return { ...(query !== undefined ? { query } : {}), shape: "scalar", columns, sameUnit };
    }
    case "chart": {
      const y = block.y.map((v, k) =>
        typeof v === "string"
          ? { path: at("y", k), column: v, need: "number" as const }
          : { path: at("y", k, "column"), column: v.column, need: "number" as const },
      );
      return {
        ...(query !== undefined ? { query } : {}),
        shape: block.kind === "donut" ? "rows" : "series",
        columns: [
          ...some(col("label", block.x, "x")),
          ...y,
          ...some(
            col("boolean", block.highlight_column, "highlight_column"),
            col("number", block.band?.from_column, "band", "from_column"),
            col("number", block.band?.to_column, "band", "to_column"),
          ),
        ],
        sameUnit: [],
      };
    }
    case "table":
      return {
        ...(query !== undefined ? { query } : {}),
        shape: "rows",
        columns: [
          ...block.columns.flatMap((c, k) =>
            some(
              col("text", c.column, "columns", k, "column"),
              col("value", c.tone_column, "columns", k, "tone_column"),
            ),
          ),
          ...some(col("number", block.bar_column, "bar_column")),
        ],
        sameUnit: [],
      };
    case "cards":
      return {
        ...(query !== undefined ? { query } : {}),
        shape: "rows",
        columns: [
          ...some(
            col("text", block.title_column, "title_column"),
            col("text", block.subtitle_column, "subtitle_column"),
          ),
          ...(block.fields ?? []).flatMap((f, k) =>
            some(col("text", f.column, "fields", k, "column")),
          ),
        ],
        sameUnit: [],
      };
    case "list":
      return {
        ...(query !== undefined ? { query } : {}),
        shape: "rows",
        columns: some(
          col("text", block.column, "column"),
          col("text", block.secondary_column, "secondary_column"),
        ),
        sameUnit: [],
      };
    case "timeline":
      return {
        ...(query !== undefined ? { query } : {}),
        shape: "rows",
        columns: some(
          col("time", block.time_column, "time_column"),
          col("text", block.title_column, "title_column"),
          col("text", block.detail_column, "detail_column"),
        ),
        sameUnit: [],
      };
    case "goals": {
      const current = col("number", block.current_column, "current_column") as BoundColumn;
      const target = col("number", block.target_column, "target_column") as BoundColumn;
      const start = col("number", block.start_column, "start_column");
      return {
        ...(query !== undefined ? { query } : {}),
        shape: "rows",
        columns: [
          ...some(col("label", block.label_column, "label_column")),
          current,
          target,
          ...some(col("value", block.polarity_column, "polarity_column")),
          ...some(start),
        ],
        sameUnit: [
          [current, target],
          ...some(start).map((s): [BoundColumn, BoundColumn] => [current, s]),
        ],
      };
    }
    case "calendar":
      return {
        ...(query !== undefined ? { query } : {}),
        shape: "series",
        columns: some(
          col("date", block.date_column, "date_column"),
          col("number", block.value_column, "value_column"),
        ),
        sameUnit: [],
      };
    case "board":
      return {
        ...(query !== undefined ? { query } : {}),
        shape: "rows",
        columns: some(
          col("value", block.group_column, "group_column"),
          col("text", block.title_column, "title_column"),
          col("text", block.value_column, "value_column"),
          col("text", block.meta_column, "meta_column"),
        ),
        sameUnit: [],
      };
    case "spans":
      return {
        ...(query !== undefined ? { query } : {}),
        shape: "rows",
        columns: some(
          col("label", block.label_column, "label_column"),
          col("label", block.stage_column, "stage_column"),
          col("date", block.start_column, "start_column"),
          col("date", block.end_column, "end_column"),
        ),
        sameUnit: [],
      };
    case "funnel":
      return {
        ...(query !== undefined ? { query } : {}),
        shape: "rows",
        columns: some(
          col("label", block.stage_column, "stage_column"),
          col("number", block.value_column, "value_column"),
        ),
        sameUnit: [],
      };
    default:
      // section, text, callout, insight: no query of their own.
      return { shape: "none", columns: [], sameUnit: [] };
  }
}

/** A body's references, each a scalar binding shown as text, its path the body's. */
export function templateBindings(block: Block, i: number): { query: string; bound: BoundColumn }[] {
  if (block.type !== "text" && block.type !== "callout" && block.type !== "insight") return [];
  return (templateRefs(block.body) ?? []).map((r) => ({
    query: r.query,
    bound: { path: ["blocks", i, "body"], column: r.column, need: "text" },
  }));
}

/**
 * Step 4: the bindings of every block against the trial run's results. A query with no result
 * (it failed, so step 3 already reported it) is passed over. `columns` on a binding error is what
 * the query actually has.
 */
export function checkBindings(
  spec: ArtifactSpec,
  results: ReadonlyMap<string, QueryResultShape>,
): SpecDetail[] {
  const details: SpecDetail[] = [];
  const columnsOf = (r: QueryResultShape) =>
    r.columns.map((c) => ({
      name: c.name,
      type: c.type,
      ...(c.unit !== undefined ? { unit: c.unit } : {}),
    }));
  const check = (query: string, b: BoundColumn): ResultColumn | undefined => {
    const r = results.get(query);
    if (r === undefined) return undefined;
    const c = r.columns.find((x) => x.name === b.column);
    if (c === undefined) {
      details.push({
        path: pointer(b.path),
        code: "binding_column_missing",
        columns: columnsOf(r),
      });
      return undefined;
    }
    if (!ACCEPTS[b.need](c.type)) {
      details.push({ path: pointer(b.path), code: "binding_type_mismatch", columns: columnsOf(r) });
      return undefined;
    }
    return c;
  };
  const scalarRows = (query: string, path: readonly (string | number)[]) => {
    const r = results.get(query);
    if (r !== undefined && r.rows.length > 1)
      details.push({ path: pointer(path), code: "binding_shape" });
  };
  spec.blocks.forEach((block, i) => {
    const b = blockBindings(block, i);
    if (b.query !== undefined) {
      const found = new Map<BoundColumn, ResultColumn>();
      for (const bound of b.columns) {
        const c = check(b.query, bound);
        if (c !== undefined) found.set(bound, c);
      }
      for (const [first, second] of b.sameUnit) {
        const a = found.get(first);
        const z = found.get(second);
        if (a !== undefined && z !== undefined && a.unit !== z.unit) {
          const r = results.get(b.query) as QueryResultShape;
          details.push({
            path: pointer(second.path),
            code: "binding_type_mismatch",
            columns: columnsOf(r),
          });
        }
      }
      if (b.shape === "scalar") scalarRows(b.query, ["blocks", i, "query"]);
    }
    for (const t of templateBindings(block, i)) {
      check(t.query, t.bound);
      scalarRows(t.query, t.bound.path);
    }
  });
  return details;
}

/**
 * The warnings a trial run's results give (01-spec-format «Warnings»): a query that returned no
 * rows (`query_empty`, at the query), a scalar value that is null (`scalar_missing`, at the
 * binding). Only once the bindings passed.
 */
export function trialWarnings(
  spec: ArtifactSpec,
  results: ReadonlyMap<string, QueryResultShape>,
): SpecWarning[] {
  const warnings: SpecWarning[] = [];
  for (const [name, r] of results)
    if (r.rows.length === 0)
      warnings.push({ code: "query_empty", path: pointer(["queries", name]) });
  const nullAt = (query: string, b: BoundColumn) => {
    const r = results.get(query);
    const k = r?.columns.findIndex((c) => c.name === b.column) ?? -1;
    if (r !== undefined && r.rows.length === 1 && k >= 0 && r.rows[0]?.[k] === null)
      warnings.push({ code: "scalar_missing", path: pointer(b.path) });
  };
  spec.blocks.forEach((block, i) => {
    const b = blockBindings(block, i);
    if (b.query !== undefined && b.shape === "scalar")
      for (const bound of b.columns) nullAt(b.query, bound);
    for (const t of templateBindings(block, i)) nullAt(t.query, t.bound);
  });
  return warnings;
}
