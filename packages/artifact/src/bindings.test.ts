// Step 4 of saving, the bindings (01-spec-format «Validation»; 02-blocks «Binding shapes»): each
// bound column is found, of a type its binding takes, paired numbers of one unit, and a scalar
// query of at most one row; the trial run's warnings. Fictional data.

import { describe, expect, it } from "vitest";
import { checkBindings, type QueryResultShape, trialWarnings } from "./bindings.ts";
import type { ArtifactSpec } from "./schema.ts";
import { validateSpec } from "./validate.ts";

const specOf = (json: Record<string, unknown>): ArtifactSpec => {
  const r = validateSpec(json);
  if (!r.ok) throw new Error(JSON.stringify(r.details));
  return r.spec;
};

const spec = specOf({
  spec_version: 1,
  title: "Spending",
  queries: {
    summary: { sql: "SELECT 1 AS total, 2 AS budget, 'x' AS note" },
    daily: { sql: "SELECT 1 AS day, 1 AS total" },
    goals: { sql: "SELECT 1 AS name, 1 AS spent, 1 AS cap" },
  },
  blocks: [
    {
      id: "kpis",
      type: "stats",
      query: "summary",
      items: [{ label: "Spent", column: "total", target_column: "budget", context_column: "note" }],
    },
    { id: "trend", type: "chart", query: "daily", kind: "line", x: "day", y: ["total"] },
    {
      id: "caps",
      type: "goals",
      query: "goals",
      label_column: "name",
      current_column: "spent",
      target_column: "cap",
    },
    { id: "say", type: "text", body: "Spent {{summary.total}} so far." },
  ],
});

const col = (name: string, type: string, unit?: string) => ({
  name,
  type,
  ...(unit !== undefined ? { unit } : {}),
});
const ok = (): Map<string, QueryResultShape> =>
  new Map<string, QueryResultShape>([
    [
      "summary",
      {
        columns: [
          col("total", "quantity", "CNY"),
          col("budget", "quantity", "CNY"),
          col("note", "unknown"),
        ],
        rows: [["120.00", "500.00", "a note"]],
      },
    ],
    ["daily", { columns: [col("day", "date"), col("total", "decimal")], rows: [] }],
    [
      "goals",
      {
        columns: [
          col("name", "text"),
          col("spent", "quantity", "CNY"),
          col("cap", "quantity", "CNY"),
        ],
        rows: [
          ["food", "1", "2"],
          ["rent", "3", "4"],
        ],
      },
    ],
  ]);

describe("checkBindings", () => {
  it("passes bindings that fit, a scalar of one row, an empty series, a text column of unknown type", () => {
    expect(checkBindings(spec, ok())).toEqual([]);
  });

  it("a bound column not in the result: binding_column_missing at the field, with the columns there are", () => {
    const r = ok();
    r.set("daily", { columns: [col("date", "date"), col("total", "decimal")], rows: [] });
    expect(checkBindings(spec, r)).toEqual([
      {
        path: "/blocks/1/x",
        code: "binding_column_missing",
        columns: [
          { name: "date", type: "date" },
          { name: "total", type: "decimal" },
        ],
      },
    ]);
  });

  it("a type the binding does not take: a number from text, a number from unknown (cast it in the SQL)", () => {
    const r = ok();
    r.set("daily", { columns: [col("day", "date"), col("total", "text")], rows: [] });
    r.set("summary", {
      columns: [col("total", "unknown"), col("budget", "quantity", "CNY"), col("note", "text")],
      rows: [],
    });
    expect(checkBindings(spec, r).map((d) => [d.path, d.code])).toEqual([
      ["/blocks/0/items/0/column", "binding_type_mismatch"],
      ["/blocks/1/y/0", "binding_type_mismatch"],
    ]);
  });

  it("paired numbers of different units: binding_type_mismatch at the second (stats target, goals target)", () => {
    const r = ok();
    r.set("summary", {
      columns: [
        col("total", "quantity", "CNY"),
        col("budget", "quantity", "USD"),
        col("note", "text"),
      ],
      rows: [],
    });
    r.set("goals", {
      columns: [col("name", "text"), col("spent", "quantity", "kg"), col("cap", "quantity", "lb")],
      rows: [],
    });
    expect(checkBindings(spec, r).map((d) => [d.path, d.code])).toEqual([
      ["/blocks/0/items/0/target_column", "binding_type_mismatch"],
      ["/blocks/2/target_column", "binding_type_mismatch"],
    ]);
  });

  it("the start of a goal: a number, in the unit of the current value", () => {
    const goals = {
      ...spec,
      blocks: spec.blocks.map((b) => (b.type === "goals" ? { ...b, start_column: "began" } : b)),
    } as typeof spec;
    const found = (type: string, unit?: string) => {
      const r = ok();
      r.set("goals", {
        columns: [
          col("name", "text"),
          col("spent", "quantity", "kg"),
          col("cap", "quantity", "kg"),
          unit === undefined ? col("began", type) : col("began", type, unit),
        ],
        rows: [],
      });
      return checkBindings(goals, r).map((d) => [d.path, d.code]);
    };
    expect(found("quantity", "kg")).toEqual([]);
    expect(found("quantity", "lb")).toEqual([["/blocks/2/start_column", "binding_type_mismatch"]]);
    expect(found("text")).toEqual([["/blocks/2/start_column", "binding_type_mismatch"]]);
  });

  it("a scalar query of several rows: binding_shape at the block's query and at a body referring to it", () => {
    const r = ok();
    r.set("summary", {
      columns: [
        col("total", "quantity", "CNY"),
        col("budget", "quantity", "CNY"),
        col("note", "text"),
      ],
      rows: [
        ["1", "2", "a"],
        ["3", "4", "b"],
      ],
    });
    expect(checkBindings(spec, r).map((d) => [d.path, d.code])).toEqual([
      ["/blocks/0/query", "binding_shape"],
      ["/blocks/3/body", "binding_shape"],
    ]);
  });

  it("a body's column not in its query: binding_column_missing at the body", () => {
    const r = ok();
    r.set("summary", {
      columns: [col("sum", "decimal"), col("budget", "decimal"), col("note", "text")],
      rows: [],
    });
    expect(checkBindings(spec, r).map((d) => [d.path, d.code])).toEqual([
      ["/blocks/0/items/0/column", "binding_column_missing"],
      ["/blocks/3/body", "binding_column_missing"],
    ]);
  });

  it("a query with no result (failed in the trial run) is passed over", () => {
    const r = ok();
    r.delete("daily");
    expect(checkBindings(spec, r)).toEqual([]);
  });

  it("a donut takes rows: several rows are fine; a highlight takes a boolean only", () => {
    const donut = specOf({
      spec_version: 1,
      title: "Share",
      queries: { share: { sql: "SELECT 1 AS cat, 1 AS amount, true AS big" } },
      blocks: [
        {
          id: "pie",
          type: "chart",
          query: "share",
          kind: "donut",
          x: "cat",
          y: ["amount"],
          highlight_column: "big",
        },
      ],
    });
    const rows = (bigType: string) =>
      new Map([
        [
          "share",
          {
            columns: [col("cat", "enum"), col("amount", "integer"), col("big", bigType)],
            rows: [
              ["a", 1, true],
              ["b", 2, false],
            ],
          },
        ],
      ]);
    expect(checkBindings(donut, rows("boolean"))).toEqual([]);
    expect(checkBindings(donut, rows("text")).map((d) => d.path)).toEqual([
      "/blocks/0/highlight_column",
    ]);
  });
});

describe("trialWarnings", () => {
  it("a query with no rows: query_empty; a scalar value that is null: scalar_missing, at the binding and at the body", () => {
    const r = ok();
    r.set("summary", {
      columns: [
        col("total", "quantity", "CNY"),
        col("budget", "quantity", "CNY"),
        col("note", "text"),
      ],
      rows: [[null, "500", null]],
    });
    expect(trialWarnings(spec, r)).toEqual([
      { code: "query_empty", path: "/queries/daily" },
      { code: "scalar_missing", path: "/blocks/0/items/0/column" },
      { code: "scalar_missing", path: "/blocks/0/items/0/context_column" },
      { code: "scalar_missing", path: "/blocks/3/body" },
    ]);
  });
});
