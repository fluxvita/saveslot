// Unit tests for value formatting, timezone-aware dates, strict #607 marks_summary normalization,
// template interpolation, timeline sorting, band resolution, richText escaping, and Wilkinson Y-axis scaling.

import type { Block } from "@fluxvita/saveslot-artifact";
import type { ArtifactEvaluation } from "@fluxvita/saveslot-contract";
import { describe, expect, it } from "vitest";
import {
  computeCartesianYAxis,
  computeNiceYAxis,
  escapeRichText,
  resolveBand,
} from "./blocks/chart-theme.ts";
import {
  extractReferencedQueries,
  hasResponseSizeTruncation,
  interpolateText,
  mergeQueryMarks,
  outcomeToObjects,
  resolveLeadingHeroMode,
  sortTimelineRows,
} from "./blocks/outcome.ts";
import {
  formatAxisDate,
  formatValue,
  formatValueParts,
  hasCrossYearDates,
  normalizeMarks,
  toLocalDateKey,
} from "./i18n.ts";

describe("formatValue & formatValueParts", () => {
  it("distinguishes null from zero and formats decimal text with units", () => {
    expect(formatValue(null, { name: "x", type: "integer" }, { locale: "en" })).toBe(
      "No record yet",
    );
    expect(formatValue(0, { name: "x", type: "integer" }, { locale: "en" })).toBe("0");
    expect(
      formatValue(
        "1834.50",
        { name: "t", type: "decimal", unit: "CNY" },
        { compact: false, locale: "en" },
      ),
    ).toBe("¥1,834.5");
    expect(
      formatValue(
        "32011.7",
        { name: "t", type: "decimal", unit: "CNY" },
        { compact: true, locale: "zh-CN" },
      ),
    ).toBe("¥3.2万");
    expect(
      formatValue(
        "32011.7",
        { name: "t", type: "decimal", unit: "CNY" },
        { compact: true, locale: "en" },
      ),
    ).toBe("¥32k");
  });

  it("formats durations under and over 60 minutes per locale", () => {
    expect(formatValue(43, { name: "d", type: "quantity", unit: "min" }, { locale: "zh-CN" })).toBe(
      "43分",
    );
    expect(formatValue(43, { name: "d", type: "quantity", unit: "min" }, { locale: "en" })).toBe(
      "43 min",
    );
    expect(
      formatValue(1642, { name: "d", type: "quantity", unit: "min" }, { locale: "zh-CN" }),
    ).toBe("27小时22分");
    expect(formatValue(1642, { name: "d", type: "quantity", unit: "min" }, { locale: "en" })).toBe(
      "27h 22m",
    );
    expect(formatValueParts(10972, { name: "c", type: "quantity", unit: "kcal" }, "en")).toEqual({
      main: "10,972",
      unit: "kcal",
    });
  });

  it("preserves exact digits for huge decimal text without floating-point rounding", () => {
    expect(
      formatValue("12345678901234567890.250", { name: "big", type: "decimal" }, { locale: "en" }),
    ).toBe("12,345,678,901,234,567,890.25");
  });

  it("formats cross-year dates with the year and converts datetime to target time zone", () => {
    expect(toLocalDateKey("2026-12-14", "date", "America/New_York")).toBe("2026-12-14");
    expect(toLocalDateKey("2026-12-14T18:30:00Z", "zoned_datetime", "Asia/Shanghai")).toBe(
      "2026-12-15",
    );
    expect(toLocalDateKey("2026-12-15T01:15:00+08:00", "zoned_datetime")).toBe("2026-12-15");

    expect(hasCrossYearDates(["2026-12-01", "2026-12-31"], "date")).toBe(false);
    expect(hasCrossYearDates(["2025-12-28", "2026-01-03"], "date")).toBe(true);
    expect(formatAxisDate("2025-12-28", "date", "en", true)).toBe("2025-12-28");
    expect(formatAxisDate("2025-12-28", "date", "en", false)).toBe("12-28");
    expect(
      formatValue("2025-12-28", { name: "d", type: "date" }, { locale: "en", includeYear: true }),
    ).toBe("Dec 28, 2025");
  });
});

describe("normalizeMarks (strict #607 alignment) & multi-query merging", () => {
  it("handles InputMarks + possibly_affected + partially_deleted", () => {
    const norm = normalizeMarks({
      disputed: 1,
      awaiting: 1,
      flagged: 0,
      premise_changed: 1,
      possibly_affected: 2,
      partially_deleted: true,
      items: ["pi_1", "pi_2"],
    });
    expect(norm).toEqual({
      disputed: 1,
      awaiting: 1,
      flagged: 0,
      premiseChanged: 1,
      possiblyAffected: 2,
      partiallyDeleted: true,
      items: ["pi_1", "pi_2"],
      total: 5,
    });
  });

  it("keeps banner visible when only partially_deleted is true", () => {
    const norm = normalizeMarks({
      disputed: 0,
      awaiting: 0,
      flagged: 0,
      premise_changed: 0,
      items: [],
      partially_deleted: true,
    });
    expect(norm).not.toBeNull();
    expect(norm?.total).toBe(0);
    expect(norm?.partiallyDeleted).toBe(true);
  });

  it("returns null when all counts are zero and partially_deleted is absent", () => {
    expect(
      normalizeMarks({ disputed: 0, awaiting: 0, flagged: 0, premise_changed: 0, items: [] }),
    ).toBeNull();
  });
});

describe("interpolateText, referenced queries & truncated_by", () => {
  const ev: ArtifactEvaluation = {
    artifact: "ar_0000000000000001",
    rev: 1,
    at: "2026-12-14T08:00:00Z",
    params: {},
    sv: 1,
    etag: "e1",
    queries: {
      summary: {
        status: "ok",
        columns: [
          { name: "total", type: "decimal", unit: "CNY" },
          { name: "cnt", type: "integer" },
          { name: "missing_val", type: "decimal", unit: "CNY" },
        ],
        rows: [["1200.50", 4, null]],
        marks_summary: {
          disputed: 1,
          awaiting: 0,
          flagged: 0,
          premise_changed: 0,
          items: ["pi_1"],
        },
      },
      multi: {
        status: "ok",
        columns: [{ name: "v", type: "integer" }],
        rows: [[1], [2]],
        truncated: true,
        truncated_by: "response_size",
      },
      broken_q: {
        status: "failed",
        error: { code: "sql_rejected", reason: "unknown_name" },
      },
      timed_out: { status: "skipped" },
      gone: { status: "source_removed" },
    },
  };

  it("interpolates scalar refs, null values, and unescapes literal braces", () => {
    expect(
      interpolateText(
        "Spent {{summary.total}} in {{summary.cnt}} items ({{summary.missing_val}}, \\{{raw}}).",
        ev,
        "en",
      ),
    ).toBe("Spent ¥1,200.5 in 4 items (No record yet, {{raw}}).");
  });

  it("shows distinct error/state tokens instead of 'No record yet' for failed, skipped, removed, and multi-row queries", () => {
    expect(interpolateText("{{multi.v}}", ev, "en")).toBe("[Block unavailable (binding_shape)]");
    expect(interpolateText("{{broken_q.v}}", ev, "en")).toBe(
      "[Block unavailable (sql_rejected: unknown_name)]",
    );
    expect(interpolateText("{{timed_out.v}}", ev, "en")).toBe("[Skipped (timed out)]");
    expect(interpolateText("{{gone.v}}", ev, "en")).toBe("[Source removed]");
  });

  it("extracts referenced queries, merges marks, and preserves truncated_by: response_size", () => {
    expect(
      extractReferencedQueries("A {{summary.total}} and \\{{ignored.x}} and {{multi.v}}"),
    ).toEqual(["summary", "multi"]);
    expect(mergeQueryMarks(["summary", "multi"], ev)).toMatchObject({
      disputed: 1,
      items: ["pi_1"],
    });
    expect(outcomeToObjects(ev.queries["multi"]).truncatedBy).toBe("response_size");
    expect(hasResponseSizeTruncation(["summary"], ev)).toBe(false);
    expect(hasResponseSizeTruncation(["summary", "multi"], ev)).toBe(true);
  });
});

describe("sortTimelineRows", () => {
  it("sorts chronologically ascending with null timestamps placed last", () => {
    const rows = [
      { t: "2026-12-10T09:00:00Z", title: "Third" },
      { t: null, title: "Unknown" },
      { t: "2026-12-01T08:00:00Z", title: "First" },
      { t: "2026-12-05T12:00:00Z", title: "Second" },
    ];
    expect(sortTimelineRows(rows, "t").map((r) => r["title"])).toEqual([
      "First",
      "Second",
      "Third",
      "Unknown",
    ]);
  });
});

describe("resolveBand & escapeRichText", () => {
  it("supports single-ended constant bands and per-row varying column bands", () => {
    const rows = [
      { lo: "10", hi: "20" },
      { lo: "15", hi: "30" },
      { lo: null, hi: "25" },
    ];
    expect(resolveBand({ from_value: "50", label: "Floor" }, rows)).toMatchObject({
      kind: "constant",
      from: 50,
      to: undefined,
      label: "Floor",
    });
    expect(resolveBand({ to_value: "100", label: "Cap" }, rows)).toMatchObject({
      kind: "constant",
      from: undefined,
      to: 100,
      label: "Cap",
    });
    expect(resolveBand({ from_column: "lo", to_column: "hi", label: "Range" }, rows)).toEqual({
      kind: "varying",
      hasFrom: true,
      hasTo: true,
      fromValues: [10, 15, null],
      toValues: [20, 30, 25],
      label: "Range",
      rangeNums: [10, 20, 15, 30, 25],
    });
  });

  it("escapes `{`, `}`, and `|` so ZRender rich-text style regex never matches untrusted text", () => {
    const zrenderStyleReg = /\{([a-zA-Z0-9_]+)\|([^}]*)\}/g;
    expect(escapeRichText("Plain text 123")).toBe("Plain text 123");
    for (const sample of ["{a|x}", "foo {bold|hello} bar", "{a|{b|c}}", "a|b", "{}"]) {
      const escaped = escapeRichText(sample);
      expect(escaped.match(zrenderStyleReg)).toBeNull();
      expect(escaped.replace(/\u200B/g, "")).toBe(sample);
    }
  });
});

describe("computeNiceYAxis & computeCartesianYAxis", () => {
  it("snaps bounds to clean multiples of interval", () => {
    const axis = computeNiceYAxis(68.2, 70.4);
    expect(axis.min).toBeLessThanOrEqual(68.2);
    expect(axis.max).toBeGreaterThanOrEqual(70.4);
    expect(axis.interval).toBeGreaterThan(0);
    expect(Number.isInteger(Math.round((axis.max - axis.min) / axis.interval))).toBe(true);
  });

  it("uses summed negative stacks for stacked_bar lower bound when a reference band is present", () => {
    const rows = [
      { a: -35, b: -45 },
      { a: 25, b: 30 },
    ];
    const { niceY, axisMax } = computeCartesianYAxis("stacked_bar", rows, ["a", "b"], [10, 60]);
    expect(niceY).not.toBeNull();
    // Negative stack sums to -80 (not single-series min -45)
    expect(niceY?.min).toBeLessThanOrEqual(-80);
    expect(niceY?.max).toBeGreaterThanOrEqual(60);
    expect(axisMax).toBeGreaterThanOrEqual(80);
  });

  it("expands bar Y-axis upper bound to include a reference band above the tallest bar", () => {
    const rows = [{ sleep: 420 }, { sleep: 492 }];
    const { niceY } = computeCartesianYAxis("bar", rows, ["sleep"], [420, 540]);
    expect(niceY).not.toBeNull();
    expect(niceY?.min).toBe(0);
    expect(niceY?.max).toBeGreaterThanOrEqual(540);
  });

  it("leaves bar and stacked_bar on default auto-scaling when no band is present", () => {
    const rows = [
      { a: -30, b: -50 },
      { a: 40, b: 20 },
    ];
    const stacked = computeCartesianYAxis("stacked_bar", rows, ["a", "b"], []);
    expect(stacked.niceY).toBeNull();
    expect(stacked.axisMax).toBe(80);
    const bar = computeCartesianYAxis("bar", rows, ["a", "b"], []);
    expect(bar.niceY).toBeNull();
    expect(bar.axisMax).toBe(50);
  });
});

describe("resolveLeadingHeroMode", () => {
  const okEval: ArtifactEvaluation = {
    artifact: "ar_0000000000000001",
    rev: 1,
    at: "2026-12-18T06:00:00Z",
    params: {},
    sv: 1,
    etag: '"1"',
    queries: {
      summary: {
        status: "ok",
        columns: [
          { name: "reached", type: "integer" },
          { name: "converted", type: "integer" },
        ],
        rows: [[305, 23]],
      },
    },
  };

  it("skips a leading hero whose title and metric duplicate the page header and adjacent stats", () => {
    const hero: Block = {
      id: "h1",
      type: "hero",
      title: "Growth Console",
      query: "summary",
      value: { column: "reached", label: "Reached" },
    };
    const stats: Block = {
      id: "s1",
      type: "stats",
      query: "summary",
      items: [
        { column: "reached", label: "Reached" },
        { column: "converted", label: "Converted" },
      ],
    };
    expect(resolveLeadingHeroMode(hero, stats, "growth console", okEval)).toBe("skip");
  });

  it("skips a title-only leading hero duplicating the page title", () => {
    const hero: Block = { id: "h1", type: "hero", title: "Growth Console" };
    expect(resolveLeadingHeroMode(hero, undefined, "Growth Console", okEval)).toBe("skip");
  });

  it("omits only the duplicate title when the hero carries a unique metric or non-ok state", () => {
    const hero: Block = {
      id: "h1",
      type: "hero",
      title: "Growth Console",
      query: "summary",
      value: { column: "reached", label: "Reached" },
    };
    const otherStats: Block = {
      id: "s1",
      type: "stats",
      query: "summary",
      items: [{ column: "converted", label: "Converted" }],
    };
    expect(resolveLeadingHeroMode(hero, otherStats, "Growth Console", okEval)).toBe("omit_title");

    const failedEval: ArtifactEvaluation = {
      ...okEval,
      queries: { summary: { status: "failed", error: { code: "invalid_argument" } } },
    };
    const dupStats: Block = {
      id: "s1",
      type: "stats",
      query: "summary",
      items: [{ column: "reached", label: "Reached" }],
    };
    expect(resolveLeadingHeroMode(hero, dupStats, "Growth Console", failedEval)).toBe("omit_title");
  });

  it("keeps full rendering when the leading hero title differs from the page title", () => {
    const hero: Block = {
      id: "h1",
      type: "hero",
      title: "Q4 North Star",
      query: "summary",
      value: { column: "reached", label: "Reached" },
    };
    expect(resolveLeadingHeroMode(hero, undefined, "Growth Console", okEval)).toBe("full");
  });
});
