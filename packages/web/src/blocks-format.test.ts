// Unit tests for value formatting, strict #607 marks_summary normalization, template interpolation,
// and Wilkinson nice Y-axis scaling.

import type { ArtifactEvaluation } from "@fluxvita/saveslot-contract";
import { describe, expect, it } from "vitest";
import { computeNiceYAxis } from "./blocks/echarts-setup.ts";
import { interpolateText } from "./blocks/outcome.ts";
import { formatValue, formatValueParts, normalizeMarks } from "./i18n.ts";

describe("formatValue & formatValueParts", () => {
  it("distinguishes null from zero and formats decimal text with units", () => {
    expect(formatValue(null, { name: "x", type: "integer" }, { locale: "en" })).toBe("No records");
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
});

describe("normalizeMarks (strict #607 alignment)", () => {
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

describe("interpolateText", () => {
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
        ],
        rows: [["1200.50", 4]],
      },
    },
  };

  it("interpolates scalar refs and unescapes literal braces as plain text", () => {
    expect(
      interpolateText("Spent {{summary.total}} in {{summary.cnt}} items (\\{{raw}}).", ev, "en"),
    ).toBe("Spent ¥1,200.5 in 4 items ({{raw}}).");
  });
});

describe("computeNiceYAxis", () => {
  it("snaps bounds to clean multiples of interval", () => {
    const axis = computeNiceYAxis(68.2, 70.4);
    expect(axis.min).toBeLessThanOrEqual(68.2);
    expect(axis.max).toBeGreaterThanOrEqual(70.4);
    expect(axis.interval).toBeGreaterThan(0);
    expect(Number.isInteger(Math.round((axis.max - axis.min) / axis.interval))).toBe(true);
  });
});
