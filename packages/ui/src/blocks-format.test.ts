// Unit tests for value formatting, timezone-aware dates, strict #607 marks_summary normalization,
// template interpolation, timeline sorting, band resolution, richText escaping, and Wilkinson Y-axis scaling.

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
  sortTimelineRows,
} from "./blocks/outcome.ts";
import {
  deviceTimeZone,
  formatAxisDate,
  formatValue,
  formatValueParts,
  hasCrossYearDates,
  hoverText,
  knownTimeZone,
  normalizeMarks,
  otherTimeZone,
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

describe("an instant in a column of type unknown (03-data-model/11-restricted-sql «The type of a result column»)", () => {
  const at = "2026-12-18T06:59:04.000Z";
  const col = { name: "event_time", type: "unknown" } as const;
  const there = { ...col, timeZone: "Asia/Singapore" };

  it("is shown as a time in the slot's zone, with its year, not as its UTC text", () => {
    expect(formatValue(at, there, { locale: "en" })).toBe("Dec 18, 2026, 14:59");
    expect(formatValue(at, there, { locale: "zh-CN" })).toBe("2026年12月18日 14:59");
    // The day is the slot's; midnight is 00:00.
    expect(formatValue("2026-12-18T16:00:00Z", there, { locale: "en" })).toBe(
      "Dec 19, 2026, 00:00",
    );
  });

  it("a date is a calendar day: the same in every zone, also where the instant it came from is on another day", () => {
    // 00:30 on the 19th in the slot's zone (Asia/Singapore), which the slot's day is taken from.
    const instant = "2026-12-18T16:30:00.000Z";
    const day = "2026-12-19";
    const date = { name: "day", type: "date" } as const;
    const shown = (timeZone: string) => [
      formatValue(instant, { ...col, timeZone }, { locale: "en" }),
      formatValue(day, { ...date, timeZone }, { locale: "en", includeYear: true }),
      toLocalDateKey(day, "date", timeZone),
      formatAxisDate(day, "date", "en", true, timeZone),
    ];
    const same = ["Dec 19, 2026", day, day];
    expect(shown("Asia/Singapore")).toEqual(["Dec 19, 2026, 00:30", ...same]);
    expect(shown("Pacific/Honolulu")).toEqual(["Dec 18, 2026, 06:30", ...same]);
    expect(shown("Pacific/Kiritimati")).toEqual(["Dec 19, 2026, 06:30", ...same]);
  });

  it("its hover text is the whole instant with its zone; any other value's is what is shown", () => {
    expect(hoverText(at, there, "x", "en")).toBe("Dec 18, 2026, 14:59:04 GMT+8");
    expect(hoverText(at, there, "x", "zh-CN")).toMatch(/14:59:04.*GMT\+8|GMT\+8.*14:59:04/);
    expect(hoverText("2026-12-18", { name: "day", type: "date" }, "Dec 18", "en")).toBe("Dec 18");
    expect(hoverText("tea", col, "tea", "en")).toBe("tea");
  });

  it("anything else in such a column, and an instant in a text column, stays as it is", () => {
    for (const text of ["2026-12-18", "2026-12-18T06:59", "at 2026-12-18T06:59:04Z", "tea", ""])
      expect(formatValue(text, there, { locale: "en" })).toBe(text);
    expect(formatValue(null, col, { locale: "en" })).toBe("No record yet");
    expect(formatValue(at, { ...there, type: "text" }, { locale: "en" })).toBe(at);
  });
});

describe("the zone of an evaluation (12-artifacts/02-blocks «Shared data semantics»)", () => {
  const outcome = {
    status: "ok",
    columns: [{ name: "at", type: "zoned_datetime" }],
    rows: [],
  } as const;
  const col = (timeZone?: string) =>
    outcomeToObjects(outcome as never, "", timeZone).colMap.get("at");
  const show = (text: string, timeZone?: string) =>
    formatValue(text, col(timeZone), { locale: "en" });

  it("is its columns'; a value written in another zone is shown in it", () => {
    expect(show("2026-12-12T11:10:00+01:00[Europe/Paris]", "Asia/Shanghai")).toBe("Dec 12, 18:10");
    expect(show("2026-12-12T10:10:00Z", "Asia/Shanghai")).toBe("Dec 12, 18:10");
    expect(
      toLocalDateKey("2026-12-12T18:10:00+01:00[Europe/Paris]", "zoned_datetime", "Asia/Shanghai"),
    ).toBe("2026-12-13");
  });

  it("without one, or with one this place does not have, the device's", () => {
    expect(col()).toEqual({ name: "at", type: "zoned_datetime" });
    expect(col("Mars/Olympus")).toEqual({ name: "at", type: "zoned_datetime" });
    const text = "2026-12-12T10:10:00Z";
    expect(show(text, "Mars/Olympus")).toBe(show(text, deviceTimeZone()));
  });

  it("the offset is the one at the instant, on both sides of a change of the clocks", () => {
    // Paris leaves summer time at 01:00 UTC on 25 October 2026: 02:30 comes twice.
    const at = (text: string) => [
      show(text, "Europe/Paris"),
      hoverText(text, col("Europe/Paris"), "", "en"),
    ];
    expect(at("2026-10-25T00:30:00Z")).toEqual(["Oct 25, 02:30", "Oct 25, 2026, 02:30:00 GMT+2"]);
    expect(at("2026-10-25T01:30:00Z")).toEqual(["Oct 25, 02:30", "Oct 25, 2026, 02:30:00 GMT+1"]);
    expect(at("2026-07-01T10:00:00Z")).toEqual(["Jul 1, 12:00", "Jul 1, 2026, 12:00:00 GMT+2"]);
    // The day before it 22:30 UTC is already the 25th, after it 23:30 UTC still the 25th.
    const day = (text: string) => toLocalDateKey(text, "zoned_datetime", "Europe/Paris");
    expect(day("2026-10-24T22:30:00Z")).toBe("2026-10-25");
    expect(day("2026-10-25T22:30:00Z")).toBe("2026-10-25");
    expect(day("2026-10-25T23:30:00Z")).toBe("2026-10-26");
  });

  it("is named only when it is another than the device's, however either is spelled", () => {
    const device = deviceTimeZone();
    expect(otherTimeZone(device)).toBeUndefined();
    expect(otherTimeZone(undefined)).toBeUndefined();
    expect(otherTimeZone("Mars/Olympus")).toBeUndefined();
    expect(otherTimeZone(device === "Pacific/Apia" ? "Asia/Tokyo" : "Pacific/Apia")).toBeDefined();
    expect(knownTimeZone("Asia/Calcutta")).toBe(knownTimeZone("Asia/Kolkata"));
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
