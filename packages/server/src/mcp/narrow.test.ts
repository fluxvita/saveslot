// How a read can ask for less (04-contract-types §9 `narrow_by`): every name `narrowBy` gives is
// said in words, in a refusal for size and in a page's closing line alike, so that neither names
// a parameter as stored data, and a page names only what its tool can be narrowed by. Fictional data.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ResultKind, ToolName } from "./names.ts";
import { narrowBy, pageNarrowBy } from "./narrow.ts";
import { renderError, renderStrict } from "./render.ts";

type R = Record<string, unknown>;

/** Each kind of read, with the shapes its case turns on. `lookup` is held back in this version. */
const CASES: readonly [ResultKind, R][] = [
  ["query", {}],
  ["sql", {}],
  ["history", { mode: "as_of", rows: [{ row: "r_1", values: {}, valid_from: "2026-11-01" }] }],
  ["history", { mode: "changes" }],
  [
    "history",
    {
      entries: [
        { fields: { note: { after: "x", sources: { value: [{ id: "s_1", text: "y" }] } } } },
      ],
    },
  ],
  ["catalog", { level: "schema" }],
  ["catalog", { level: "table" }],
  ["catalog", { level: "list" }],
  ["pending", {}],
  ["sources", { mode: "search" }],
  ["sources", { confirm: "dc_x", totals: {} }],
  ["artifact_catalog", {}],
  ["artifact_list", {}],
  ["artifact_get", { evaluation: {} }],
];

describe("narrow_by in words", () => {
  it("a refusal for size says every name narrowBy and pageNarrowBy give, none as stored data", () => {
    for (const [kind, r] of CASES) {
      for (const names of [
        narrowBy(kind, r, false),
        narrowBy(kind, r, true),
        pageNarrowBy(kind, r),
      ]) {
        if (names.length === 0) continue;
        const text = renderError({
          code: "too_large",
          reason: "result_budget",
          narrow_by: names,
          message: "over the budget",
        });
        const line = text.split("\n").find((l) => l.startsWith("To read less:"));
        expect(line, `${kind} ${JSON.stringify(r)}`).toBeDefined();
        expect(line, `${kind} ${JSON.stringify(r)}`).not.toContain("untrusted-data");
      }
    }
  });

  // The recorded samples of a page (reads.samples.json), the cursor as they give it.
  const samples = JSON.parse(
    readFileSync(new URL("./reads.samples.json", import.meta.url), "utf8"),
  ) as Record<string, { tool: ToolName; result: R }>;
  const page = (name: string, r: R = {}) => {
    const s = samples[name];
    if (s === undefined) throw new Error(name);
    return renderStrict(s.tool, { ...s.result, ...r });
  };

  it("a page of sources names what source_find is narrowed by, from and to together", () => {
    expect(page("sources-list")).toContain(
      "or narrow the request (one slot at a time (slot), one kind of source at a time (kind), a shorter date range (from, to))",
    );
  });

  it("a page of changes names its span of operations, since and until together (05 §3)", () => {
    const text = page("history-changes-event");
    expect(text).toContain("; next page: cursor=");
    expect(text).toContain("or narrow the request (a shorter span of operations (since, until))");
    expect(text).not.toContain("fewer fields");
  });

  it("valid_at only where the table takes it: a state table's rows, not an event table's", () => {
    const asOf = (row: R): string =>
      pageNarrowBy("history", { mode: "as_of", rows: [{ row: "r_1", values: {}, ...row }] }).join();
    expect(asOf({ valid_from: "2026-11-01", valid_to: null })).toBe("valid_at");
    expect(asOf({})).toBe("");
  });

  it("expand_sources only when the evidence text is there, false being the default", () => {
    const show = (text?: string): string[] =>
      pageNarrowBy("history", {
        mode: "timeline",
        entries: [{ fields: { note: { after: "x", sources: { value: [{ id: "s_1", text }] } } } }],
      });
    expect(show("said so")).toContain("expand_sources");
    expect(show()).not.toContain("expand_sources");
    expect(page("history-timeline-state")).not.toContain("expand_sources");
  });
});
