// `lookup`'s `period` (04-contract §10 `lookup` «The forms of period»): every form once, a week from
// Monday, `last week` across a year's end, and what is no form.

import { describe, expect, it } from "vitest";
import { parsePeriod } from "./lookup-period.ts";

// A Wednesday.
const TODAY = "2026-12-02";
const p = (s: string, today = TODAY) => parsePeriod(s, today);

describe("each form", () => {
  it.each([
    ["today", "2026-12-02", "2026-12-02"],
    ["yesterday", "2026-12-01", "2026-12-01"],
    ["this week", "2026-11-30", "2026-12-06"],
    ["this month", "2026-12-01", "2026-12-31"],
    ["this year", "2026-01-01", "2026-12-31"],
    ["last week", "2026-11-23", "2026-11-29"],
    ["last month", "2026-11-01", "2026-11-30"],
    ["last year", "2025-01-01", "2025-12-31"],
    ["last 7 days", "2026-11-26", "2026-12-02"],
    ["last 1 day", "2026-12-02", "2026-12-02"],
    ["last 2 weeks", "2026-11-19", "2026-12-02"],
    ["last 3 months", "2026-09-03", "2026-12-02"],
    ["2026", "2026-01-01", "2026-12-31"],
    ["2026-02", "2026-02-01", "2026-02-28"],
    ["2024-02", "2024-02-01", "2024-02-29"],
    ["2026-11-03", "2026-11-03", "2026-11-03"],
    ["2026-11-01..2026-11-15", "2026-11-01", "2026-11-15"],
    ["2026-11-01 .. 2026-11-15", "2026-11-01", "2026-11-15"],
  ])("%s", (form, from, to) => {
    expect(p(form)).toEqual({ from, to });
  });

  it("case and surrounding space do not matter", () => {
    expect(p("  This  Month ")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });
});

describe("weeks start on Monday", () => {
  it("on a Monday, this week starts that day", () => {
    expect(p("this week", "2026-11-30")).toEqual({ from: "2026-11-30", to: "2026-12-06" });
  });

  it("on a Sunday, this week started six days before", () => {
    expect(p("this week", "2026-12-06")).toEqual({ from: "2026-11-30", to: "2026-12-06" });
  });

  it("last week across the year's end", () => {
    expect(p("last week", "2027-01-01")).toEqual({ from: "2026-12-21", to: "2026-12-27" });
    expect(p("last week", "2027-01-04")).toEqual({ from: "2026-12-28", to: "2027-01-03" });
  });

  it("a month back from the 31st ends on a month's last day", () => {
    expect(p("last 1 months", "2026-03-31")).toEqual({ from: "2026-03-01", to: "2026-03-31" });
  });
});

describe("no form", () => {
  it.each([
    "",
    "now",
    "last 0 days",
    "last 367 days",
    "last 2 fortnights",
    "next week",
    "2026-13",
    "2026-02-30",
    "2026-11-15..2026-11-01",
    "11/03/2026",
    "上个月",
  ])("%j", (form) => {
    expect(p(form)).toBeUndefined();
  });
});
