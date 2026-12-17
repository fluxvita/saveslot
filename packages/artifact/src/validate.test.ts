// Steps 1 and 2 of the validation (01-spec-format «Validation»): each violation is reported with
// the detail code and JSON pointer the spec gives, and step 2 is not taken after step 1 fails.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { SpecDetail } from "./details.ts";
import { SPEC_MAX_DEPTH } from "./source.ts";
import { validateSpec } from "./validate.ts";

/** The example of 01-spec-format §8, read from the specification itself. */
const specExample = (): Record<string, unknown> => {
  const md = readFileSync(
    new URL("../../../docs/spec/12-artifacts/01-spec-format.md", import.meta.url),
    "utf8",
  );
  const section = md.slice(md.indexOf("## 8. Example"));
  const json = /```json\n([\s\S]*?)```/.exec(section)?.[1];
  if (json === undefined) throw new Error("no example in 01-spec-format §8");
  return JSON.parse(json) as Record<string, unknown>;
};

type Json = Record<string, unknown>;

/** A small valid Spec: one parameter, two queries, three blocks. */
const base = (): Json => ({
  spec_version: 1,
  title: "Spending",
  params: {
    period: { kind: "date_range", label: "Period", default: "last_7_days" },
    who: {
      kind: "choice",
      label: "Who",
      value_type: "text",
      options: [
        { value: "me", label: "Me" },
        { value: "all", label: "Everyone" },
      ],
      default: "me",
    },
  },
  queries: {
    summary: {
      sql: "SELECT sum(amount) AS total FROM expenses WHERE spent_on BETWEEN $1 AND $2 AND who = $3",
      args: [{ param: "period", part: "from" }, { param: "period", part: "to" }, { param: "who" }],
    },
    daily: { sql: "SELECT spent_on AS day, sum(amount) AS total FROM expenses GROUP BY 1" },
  },
  blocks: [
    { id: "kpis", type: "stats", query: "summary", items: [{ label: "Spent", column: "total" }] },
    { id: "trend", type: "chart", query: "daily", kind: "line", x: "day", y: ["total"] },
    { id: "reading", type: "insight", body: "Spent {{summary.total}}.", based_on: ["summary"] },
  ],
});

/** `base()` changed by `f`. */
const with_ = (f: (s: Json) => void): Json => {
  const s = base();
  f(s);
  return s;
};
const q = (s: Json) => s["queries"] as Record<string, Json>;
const p = (s: Json) => s["params"] as Record<string, Json>;
const b = (s: Json) => s["blocks"] as Json[];

const details = (v: unknown): SpecDetail[] => {
  const r = validateSpec(v);
  return r.ok ? [] : r.details;
};

describe("a valid Spec", () => {
  it("the example of 01-spec-format §8 passes", () => {
    expect(details(specExample())).toEqual([]);
  });

  it("the base Spec passes, and comes back with its keys in the order written", () => {
    const r = validateSpec(base());
    expect(r.ok).toBe(true);
    if (r.ok) expect(Object.keys(r.spec.queries)).toEqual(["summary", "daily"]);
  });

  it("limits counted in code points: an 80-character title of astral characters passes", () => {
    expect(details(with_((s) => (s["title"] = "😀".repeat(80))))).toEqual([]);
    expect(details(with_((s) => (s["title"] = "😀".repeat(81))))).toEqual([
      { path: "/title", code: "out_of_bounds", min: "1", max: "80" },
    ]);
  });
});

describe("step 1: the structure", () => {
  const cases: Array<[string, Json | unknown, SpecDetail[]]> = [
    ["not an object", [], [{ path: "", code: "malformed" }]],
    [
      "an unknown key at the top",
      with_((s) => (s["theme"] = "dark")),
      [{ path: "/theme", code: "unknown_key" }],
    ],
    [
      "an unknown key in a block",
      with_((s) => (b(s)[0] = { ...b(s)[0], color: "red" })),
      [{ path: "/blocks/0/color", code: "unknown_key" }],
    ],
    [
      "an unknown key in an argument",
      with_(
        (s) => (((q(s)["summary"] as Json)["args"] as Json[])[2] = { param: "who", default: "x" }),
      ),
      [{ path: "/queries/summary/args/2/default", code: "unknown_key" }],
    ],
    [
      "spec_version 2",
      with_((s) => (s["spec_version"] = 2)),
      [{ path: "/spec_version", code: "spec_version" }],
    ],
    [
      "no spec_version",
      with_((s) => delete s["spec_version"]),
      [{ path: "/spec_version", code: "malformed" }],
    ],
    [
      "a line break in the title",
      with_((s) => (s["title"] = "a\nb")),
      [{ path: "/title", code: "malformed" }],
    ],
    [
      "a title not in NFC",
      with_((s) => (s["title"] = "Café")),
      [{ path: "/title", code: "malformed" }],
    ],
    [
      "a key not in NFC",
      with_((s) => (s["queries"] = { ...q(s), ["café"]: q(s)["daily"] })),
      [
        { path: "/queries/café", code: "malformed" },
        { path: "/queries/café", code: "duplicate_name", reason: "name" },
      ],
    ],
    [
      "a lone surrogate",
      with_((s) => (s["description"] = `x${String.fromCharCode(0xd800)}`)),
      [{ path: "/description", code: "malformed" }],
    ],
    [
      "a boundary mark left in a label",
      with_((s) => (p(s)["period"] = { ...p(s)["period"], label: "<untrusted-data-1>x" })),
      [{ path: "/params/period/label", code: "untrusted_marker" }],
    ],
    [
      "four parameters",
      with_((s) => {
        const d = p(s)["period"];
        s["params"] = { ...p(s), a: d, c: d };
      }),
      [{ path: "/params", code: "out_of_bounds", min: "0", max: "3" }],
    ],
    [
      "a parameter name not written as names are",
      with_((s) => (s["params"] = { Period: p(s)["period"], who: p(s)["who"] })),
      [{ path: "/params/Period", code: "duplicate_name", reason: "name" }],
    ],
    [
      "no queries",
      with_((s) => (s["queries"] = {})),
      [{ path: "/queries", code: "out_of_bounds", min: "1", max: "8" }],
    ],
    [
      "no blocks",
      with_((s) => (s["blocks"] = [])),
      [{ path: "/blocks", code: "out_of_bounds", min: "1", max: "24" }],
    ],
    [
      "25 blocks",
      with_(
        (s) =>
          (s["blocks"] = Array.from({ length: 25 }, (_, k) => ({ id: `s${k}`, type: "section" }))),
      ),
      [{ path: "/blocks", code: "out_of_bounds", min: "1", max: "24" }],
    ],
    [
      "a block ID not written as names are",
      with_((s) => (b(s)[0] = { ...b(s)[0], id: "1st" })),
      [{ path: "/blocks/0/id", code: "duplicate_name", reason: "name" }],
    ],
    [
      "an unknown block type",
      with_((s) => b(s).push({ id: "x", type: "html" })),
      [{ path: "/blocks/3/type", code: "unknown_block_type" }],
    ],
    [
      "a data block without a query",
      with_(
        (s) =>
          (b(s)[0] = { id: "kpis", type: "stats", items: [{ label: "Spent", column: "total" }] }),
      ),
      [{ path: "/blocks/0/query", code: "missing_query" }],
    ],
    [
      "a hero with a value and no query",
      with_((s) =>
        b(s).push({ id: "top", type: "hero", value: { column: "total", label: "Spent" } }),
      ),
      [{ path: "/blocks/3/query", code: "missing_query" }],
    ],
    [
      "five stats items",
      with_(
        (s) => (b(s)[0] = { ...b(s)[0], items: Array(5).fill({ label: "a", column: "total" }) }),
      ),
      [{ path: "/blocks/0/items", code: "out_of_bounds", min: "1", max: "4" }],
    ],
    [
      "a donut with two series",
      with_((s) => (b(s)[1] = { ...b(s)[1], kind: "donut", y: ["total", "n"] })),
      [{ path: "/blocks/1/y", code: "out_of_bounds", min: "1", max: "1" }],
    ],
    [
      "a band with a constant and a column",
      with_((s) => (b(s)[1] = { ...b(s)[1], band: { from_value: "1.5", to_column: "hi" } })),
      [{ path: "/blocks/1/band", code: "malformed" }],
    ],
    [
      "a band constant that is not a decimal string",
      with_((s) => (b(s)[1] = { ...b(s)[1], band: { from_value: "1e3" } })),
      [{ path: "/blocks/1/band/from_value", code: "malformed" }],
    ],
    [
      "a board column listed twice",
      with_((s) =>
        b(s).push({
          id: "bd",
          type: "board",
          query: "daily",
          group_column: "g",
          title_column: "t",
          groups: ["a", "a"],
        }),
      ),
      [{ path: "/blocks/3/groups/1", code: "duplicate_name" }],
    ],
    [
      "a body with an unclosed {{",
      with_((s) => (b(s)[2] = { ...b(s)[2], body: "Spent {{summary.total" })),
      [{ path: "/blocks/2/body", code: "malformed" }],
    ],
    [
      "a preset listed twice",
      with_((s) => (p(s)["period"] = { ...p(s)["period"], presets: ["today", "today"] })),
      [{ path: "/params/period/presets/1", code: "duplicate_name" }],
    ],
    [
      "eight presets and a default not among them: nine offered",
      with_(
        (s) =>
          (p(s)["period"] = {
            ...p(s)["period"],
            default: "this_year",
            presets: [
              "today",
              "yesterday",
              "last_7_days",
              "last_30_days",
              "last_90_days",
              "this_week",
              "last_week",
              "this_month",
            ],
          }),
      ),
      [{ path: "/params/period/presets", code: "out_of_bounds", min: "0", max: "8" }],
    ],
    [
      "a custom range without max_days",
      with_((s) => (p(s)["period"] = { ...p(s)["period"], custom: true })),
      [{ path: "/params/period/max_days", code: "malformed" }],
    ],
    [
      "max_days over 366",
      with_((s) => (p(s)["period"] = { ...p(s)["period"], custom: true, max_days: 367 })),
      [{ path: "/params/period/max_days", code: "out_of_bounds", min: "1", max: "366" }],
    ],
    [
      "an option value given twice",
      with_((s) => {
        const w = p(s)["who"] as Json;
        w["options"] = [...(w["options"] as Json[]), { value: "me", label: "Me again" }];
      }),
      [{ path: "/params/who/options/2/value", code: "duplicate_name" }],
    ],
    [
      "an integer option that is not an integer, and a date option that is no date",
      with_((s) => {
        s["params"] = {
          n: {
            kind: "choice",
            label: "N",
            value_type: "integer",
            options: [
              { value: "1", label: "1" },
              { value: "1.5", label: "x" },
            ],
            default: "1",
          },
          d: {
            kind: "choice",
            label: "D",
            value_type: "date",
            options: [
              { value: "2026-02-28", label: "a" },
              { value: "2026-02-30", label: "b" },
            ],
            default: "2026-02-28",
          },
        };
        q(s)["summary"] = { sql: "SELECT 1 AS total" };
      }),
      [
        { path: "/params/n/options/1/value", code: "malformed" },
        { path: "/params/d/options/1/value", code: "malformed" },
      ],
    ],
    [
      "a choice default not among the options",
      with_((s) => (p(s)["who"] = { ...p(s)["who"], default: "them" })),
      [{ path: "/params/who/default", code: "malformed" }],
    ],
    [
      "max_rows 0, and 1.5",
      with_((s) => {
        q(s)["daily"] = { ...q(s)["daily"], max_rows: 0 };
        q(s)["summary"] = { ...q(s)["summary"], max_rows: 1.5 };
      }),
      [
        { path: "/queries/summary/max_rows", code: "malformed" },
        { path: "/queries/daily/max_rows", code: "out_of_bounds", min: "1", max: "500" },
      ],
    ],
    [
      "SQL over 8,000 characters",
      with_((s) => (q(s)["daily"] = { sql: `SELECT 1 AS total -- ${"x".repeat(8000)}` })),
      [{ path: "/queries/daily/sql", code: "out_of_bounds", min: "1", max: "8000" }],
    ],
    [
      "a constant argument over 200 characters",
      with_((s) => (q(s)["daily"] = { sql: "SELECT $1 AS total", args: ["x".repeat(201)] })),
      [{ path: "/queries/daily/args/0", code: "out_of_bounds", min: "0", max: "200" }],
    ],
    [
      "an argument that is an array",
      with_((s) => (q(s)["daily"] = { sql: "SELECT $1 AS total", args: [[1]] })),
      [{ path: "/queries/daily/args/0", code: "malformed" }],
    ],
  ];
  it.each(cases)("%s", (_, spec, expected) => {
    expect(details(spec)).toEqual(expected);
  });

  it("a value nested deeper than the limit, arriving already parsed: malformed where the limit is reached", () => {
    let deep: unknown = [];
    for (let k = 0; k < 30_000; k++) deep = [deep];
    const spec = with_((s) => (s["extra"] = deep));
    expect(details(spec)).toEqual([
      { path: `/extra${"/0".repeat(SPEC_MAX_DEPTH - 1)}`, code: "malformed" },
      { path: "/extra", code: "unknown_key" },
    ]);
  });

  it("step 2 is not taken when step 1 fails", () => {
    const spec = with_((s) => {
      s["theme"] = "dark";
      b(s)[0] = { ...b(s)[0], query: "nowhere" };
    });
    expect(details(spec)).toEqual([{ path: "/theme", code: "unknown_key" }]);
  });
});

describe("step 2: the references", () => {
  const cases: Array<[string, Json, SpecDetail[]]> = [
    [
      "a block's query that is not there",
      with_((s) => (b(s)[1] = { ...b(s)[1], query: "weekly" })),
      [{ path: "/blocks/1/query", code: "unknown_reference" }],
    ],
    [
      "based_on naming a query that is not there",
      with_((s) => (b(s)[2] = { ...b(s)[2], based_on: ["summary", "weekly"] })),
      [{ path: "/blocks/2/based_on/1", code: "unknown_reference" }],
    ],
    [
      "a body referring to a query that is not there",
      with_((s) => b(s).push({ id: "note", type: "text", body: "Weekly {{weekly.total}}" })),
      [{ path: "/blocks/3/body", code: "unknown_reference" }],
    ],
    [
      "an insight referring to a query outside based_on",
      with_((s) => (b(s)[2] = { ...b(s)[2], body: "Days: {{daily.total}}" })),
      [{ path: "/blocks/2/body", code: "template_query_not_based_on" }],
    ],
    [
      "an argument naming a parameter that is not there",
      with_((s) => (((q(s)["summary"] as Json)["args"] as Json[])[2] = { param: "whom" })),
      [{ path: "/queries/summary/args/2", code: "unknown_reference" }],
    ],
    [
      "part on a choice parameter, and none on a date range",
      with_((s) => {
        const args = (q(s)["summary"] as Json)["args"] as Json[];
        args[1] = { param: "period" };
        args[2] = { param: "who", part: "from" };
      }),
      [
        { path: "/queries/summary/args/1", code: "unknown_reference" },
        { path: "/queries/summary/args/2", code: "unknown_reference" },
      ],
    ],
    [
      "three $n and two arguments",
      with_((s) => ((q(s)["summary"] as Json)["args"] as Json[]).pop()),
      [{ path: "/queries/summary/args", code: "args_mismatch" }],
    ],
    [
      "$2 alone with two arguments",
      with_((s) => (q(s)["daily"] = { sql: "SELECT $2 AS total", args: [1, 2] })),
      [{ path: "/queries/daily/args", code: "args_mismatch" }],
    ],
    [
      "$1 with no args at all: the path is the SQL",
      with_((s) => (q(s)["daily"] = { sql: "SELECT $1 AS total" })),
      [{ path: "/queries/daily/sql", code: "args_mismatch" }],
    ],
    [
      "a block ID given twice",
      with_((s) => (b(s)[1] = { ...b(s)[1], id: "kpis" })),
      [{ path: "/blocks/1/id", code: "duplicate_name" }],
    ],
  ];
  it.each(cases)("%s", (_, spec, expected) => {
    expect(details(spec)).toEqual(expected);
  });

  it("a $1 inside a string literal is no parameter", () => {
    const spec = with_((s) => (q(s)["daily"] = { sql: "SELECT '$1' AS total" }));
    expect(details(spec)).toEqual([]);
  });

  it("an escaped \\{{ in a body is text, not a reference", () => {
    const spec = with_((s) =>
      b(s).push({ id: "note", type: "text", body: "Write \\{{weekly.total}} for a value" }),
    );
    expect(details(spec)).toEqual([]);
  });

  it("a reference not written as a name is a reference to nothing: unknown_reference in step 2", () => {
    expect(details(with_((s) => (b(s)[1] = { ...b(s)[1], query: "Q-1" })))).toEqual([
      { path: "/blocks/1/query", code: "unknown_reference" },
    ]);
    expect(details(with_((s) => (b(s)[2] = { ...b(s)[2], based_on: ["summary", "Q-1"] })))).toEqual(
      [{ path: "/blocks/2/based_on/1", code: "unknown_reference" }],
    );
  });
});
