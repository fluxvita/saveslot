// A reported value in the contract's encoding, as a linked table's read gives it.

import { describe, expect, it } from "vitest";
import { contractValue, decimalText } from "./contract-values.ts";
import { zonedWithOffset } from "./event-time.ts";

describe("decimal text", () => {
  it.each([
    [42, undefined, false, "42"],
    ["42", undefined, false, "42"],
    [-0.5, undefined, false, "-0.5"],
    ["1e3", undefined, false, "1000"],
    ["2.15e1", undefined, false, "21.5"],
    ["1.50", undefined, false, "1.5"],
    [1e21, undefined, false, "1000000000000000000000"],
    ["0.000001", undefined, false, "0.000001"],
    // Rounded half up to the scale.
    [61.25, 1, false, "61.3"],
    ["61.24", 1, false, "61.2"],
    ["-61.25", 1, false, "-61.3"],
    ["0.04", 1, false, "0"],
    ["-0.04", 1, false, "0"],
    ["9.99", 1, false, "10"],
    // An integer: a whole number only.
    ["4.0", 0, true, "4"],
    ["4.5", 0, true, null],
    ["4e2", 0, true, "400"],
    [Number.NaN, undefined, false, null],
    ["abc", undefined, false, null],
    [true, undefined, false, null],
  ] as const)("%j at scale %j, integer %j: %j", (v, scale, integer, out) => {
    expect(decimalText(v, scale, integer)).toBe(out);
  });
});

describe("a value by its field", () => {
  it.each([
    [{ type: "text" }, "hi", "hi"],
    [{ type: "text" }, 3, null],
    [{ type: "enum", values: ["a", "b"] }, "b", "b"],
    [{ type: "enum", values: ["a", "b"] }, "c", null],
    [{ type: "boolean" }, false, false],
    [{ type: "date" }, "2026-12-01", "2026-12-01"],
    [{ type: "date" }, "2026-13-01", null],
    [{ type: "integer" }, 7, "7"],
    [{ type: "decimal", scale: 2 }, 1.23456, "1.23"],
    [
      { type: "quantity", scale: 1 },
      { value: 61.25, unit: "kg" },
      { value: "61.3", unit: "kg" },
    ],
    [{ type: "quantity", scale: 1 }, { value: "x", unit: "kg" }, null],
    [{ type: "zoned_datetime" }, "2026-12-01T08:00:00z", "2026-12-01T08:00:00Z"],
    [{ type: "ref" }, "r_x", null],
    [{ type: "text" }, undefined, null],
  ] as const)("%j, %j: %j", (field, v, out) => {
    expect(contractValue(field, v, "UTC")).toEqual(out);
  });
});

describe("a zoned date-time with its offset", () => {
  it.each([
    ["2026-11-30T23:00:00+08:00[Asia/Shanghai]", "2026-11-30T23:00:00+08:00[Asia/Shanghai]"],
    ["2026-11-30t23:00:00Z", "2026-11-30T23:00:00Z"],
    ["2026-11-30 23:00:00", "2026-11-30T23:00:00+08:00[Asia/Shanghai]"],
    ["2026-07-01T12:00:00[America/New_York]", "2026-07-01T12:00:00-04:00[America/New_York]"],
    // Skipped (clocks forward at 02:00): read with the offset before, so 03:30 local.
    ["2026-03-08T02:30:00[America/New_York]", "2026-03-08T03:30:00-04:00[America/New_York]"],
    // Twice (clocks back at 02:00): the earlier.
    ["2026-11-01T01:30:00[America/New_York]", "2026-11-01T01:30:00-04:00[America/New_York]"],
    ["2026-11-30T23:00:00.250[Asia/Kolkata]", "2026-11-30T23:00:00.250+05:30[Asia/Kolkata]"],
    ["2026-11-30T23:00:00[Not/AZone]", null],
    ["yesterday", null],
  ])("%s: %s", (v, out) => {
    expect(zonedWithOffset(v, "Asia/Shanghai")).toBe(out);
  });
});
