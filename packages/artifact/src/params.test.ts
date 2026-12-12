// The parameters of an evaluation (12-artifacts/03-evaluation «Parameters»; 01-spec-format
// «Parameters»): checked, defaulted, date ranges in the slot's time zone, and positional args.

import { describe, expect, it } from "vitest";
import { atDefaults, localDate, presetRange, queryArgs, resolveParams } from "./params.ts";
import type { ArtifactSpec, QueryDecl } from "./schema.ts";
import { validateSpec } from "./validate.ts";

const spec = ((): ArtifactSpec => {
  const r = validateSpec({
    spec_version: 1,
    title: "Plans",
    params: {
      period: {
        kind: "date_range",
        label: "Period",
        default: "this_month",
        presets: ["last_7_days", "this_week"],
        custom: true,
        max_days: 31,
      },
      size: {
        kind: "choice",
        label: "Size",
        value_type: "integer",
        options: [
          { value: "10", label: "Ten" },
          { value: "20", label: "Twenty" },
        ],
        default: "10",
      },
    },
    queries: {
      plans: {
        sql: "SELECT due AS day, title FROM plans WHERE due BETWEEN $1 AND $2 AND kind <> $4 LIMIT $3",
        args: [
          { param: "period", part: "from" },
          { param: "period", part: "to" },
          { param: "size" },
          "x",
        ],
      },
    },
    blocks: [{ id: "list", type: "list", query: "plans", column: "title" }],
  });
  if (!r.ok) throw new Error(JSON.stringify(r.details));
  return r.spec;
})();

// 2026-12-13 01:30 in Shanghai is still 2026-12-12 in UTC: the slot's zone decides "today".
const AT = "2026-12-12T17:30:00.000Z";
const SH = { timezone: "Asia/Shanghai", at: AT };

describe("localDate and presetRange", () => {
  it("today is the slot's date at the instant", () => {
    expect(localDate(AT, "Asia/Shanghai")).toBe("2026-12-13");
    expect(localDate(AT, "UTC")).toBe("2026-12-12");
  });

  it.each([
    ["today", "2026-12-13", "2026-12-13"],
    ["yesterday", "2026-12-12", "2026-12-12"],
    ["last_7_days", "2026-12-07", "2026-12-13"],
    ["last_30_days", "2026-11-14", "2026-12-13"],
    ["last_90_days", "2026-09-15", "2026-12-13"],
    // 2026-12-13 is a Sunday: its week began on Monday the 7th.
    ["this_week", "2026-12-07", "2026-12-13"],
    ["last_week", "2026-11-30", "2026-12-06"],
    // The whole month, days after today included: a plan due on the 31st is in it.
    ["this_month", "2026-12-01", "2026-12-31"],
    ["last_month", "2026-11-01", "2026-11-30"],
    ["this_year", "2026-01-01", "2026-12-31"],
  ] as const)("%s from 2026-12-13: %s to %s", (preset, from, to) => {
    expect(presetRange(preset, "2026-12-13")).toEqual({ from, to });
  });

  it("this_week from a Monday runs to the Sunday after; last_month across a year", () => {
    expect(presetRange("this_week", "2026-12-07")).toEqual({
      from: "2026-12-07",
      to: "2026-12-13",
    });
    expect(presetRange("last_month", "2027-01-05")).toEqual({
      from: "2026-12-01",
      to: "2026-12-31",
    });
    expect(presetRange("this_month", "2028-02-10")).toEqual({
      from: "2028-02-01",
      to: "2028-02-29",
    });
  });
});

describe("resolveParams", () => {
  it("none given: each its default, the range in the slot's zone, at the defaults", () => {
    const r = resolveParams(spec, undefined, SH);
    expect(r).toEqual({
      ok: true,
      params: {
        period: { kind: "date_range", preset: "this_month", from: "2026-12-01", to: "2026-12-31" },
        size: { kind: "choice", value: "10" },
      },
    });
    expect(r.ok && atDefaults(spec, r.params)).toBe(true);
  });

  it("given: an offered preset, a choice, a custom range within max_days; not at the defaults", () => {
    const r = resolveParams(spec, { period: { preset: "this_week" }, size: "20" }, SH);
    expect(r).toEqual({
      ok: true,
      params: {
        period: { kind: "date_range", preset: "this_week", from: "2026-12-07", to: "2026-12-13" },
        size: { kind: "choice", value: "20" },
      },
    });
    expect(r.ok && atDefaults(spec, r.params)).toBe(false);
    expect(
      resolveParams(spec, { period: { from: "2026-12-01", to: "2026-12-31" } }, SH),
    ).toMatchObject({
      ok: true,
      params: { period: { kind: "date_range", from: "2026-12-01", to: "2026-12-31" } },
    });
  });

  it.each([
    ["a name not declared", { other: "1" }, "params/other", "unknown"],
    ["a choice not offered", { size: "30" }, "params/size", "not_offered"],
    ["a choice not a string", { size: 10 }, "params/size", "malformed"],
    ["a preset not offered", { period: { preset: "this_year" } }, "params/period", "not_offered"],
    [
      "a range over max_days",
      { period: { from: "2026-11-01", to: "2026-12-31" } },
      "params/period",
      "too_long",
    ],
    [
      "a range backwards",
      { period: { from: "2026-12-31", to: "2026-12-01" } },
      "params/period",
      "malformed",
    ],
    [
      "a date that is not one",
      { period: { from: "2026-02-30", to: "2026-03-01" } },
      "params/period",
      "malformed",
    ],
    [
      "a range with another key",
      { period: { from: "2026-12-01", to: "2026-12-02", x: 1 } },
      "params/period",
      "malformed",
    ],
    ["params not an object", "x", "params", "malformed"],
  ])("refused: %s", (_n, given, param, reason) => {
    expect(resolveParams(spec, given, SH)).toEqual({ ok: false, refusal: { param, reason } });
  });

  it("a custom range where custom is not allowed: not_offered", () => {
    const strict = {
      ...spec,
      params: { period: { kind: "date_range", label: "P", default: "today" } },
    };
    expect(
      resolveParams(
        strict as ArtifactSpec,
        { period: { from: "2026-12-01", to: "2026-12-02" } },
        SH,
      ),
    ).toEqual({ ok: false, refusal: { param: "params/period", reason: "not_offered" } });
  });
});

describe("queryArgs", () => {
  it("the range's parts as dates, an integer choice as a number, a constant as it is", () => {
    const r = resolveParams(spec, undefined, SH);
    if (!r.ok) throw new Error("refused");
    expect(queryArgs(spec, spec.queries["plans"] as QueryDecl, r.params)).toEqual([
      "2026-12-01",
      "2026-12-31",
      10,
      "x",
    ]);
  });
});
