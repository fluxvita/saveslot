import { describe, expect, it } from "vitest";
import {
  dispatchRecordTarget,
  type FilterFieldMeta,
  formatRecordValue,
  formatTargetTable,
  isDeletedValue,
  parseFilterValue,
  validateFilterDrafts,
  validWhereOpsForType,
} from "./record-format.ts";

describe("record-format helpers", () => {
  it("exposes valid WhereOp options per declared field type", () => {
    expect(validWhereOpsForType("text")).toEqual(["=", "!=", "contains", "in", "is_null"]);
    expect(validWhereOpsForType("enum")).toEqual(["=", "!=", "in", "is_null"]);
    expect(validWhereOpsForType("boolean")).toEqual(["=", "!=", "is_null"]);
    expect(validWhereOpsForType("decimal")).toEqual([
      "=",
      "!=",
      "<",
      "<=",
      ">",
      ">=",
      "in",
      "is_null",
    ]);
    expect(validWhereOpsForType("date")).toEqual(["=", "!=", "<", "<=", ">", ">=", "is_null"]);
    expect(validWhereOpsForType("zoned_datetime")).toEqual([
      "=",
      "!=",
      "<",
      "<=",
      ">",
      ">=",
      "is_null",
    ]);
  });

  it("preserves exact decimal text and handles in/boolean/is_null/numeric validation", () => {
    expect(parseFilterValue("12345678901234567.89", "decimal", "=")).toBe("12345678901234567.89");
    expect(parseFilterValue("12.3.4", "decimal", "=")).toBeUndefined();
    expect(parseFilterValue("42", "integer", ">=")).toBe("42");
    expect(parseFilterValue("42.5", "integer", ">=")).toBeUndefined();
    expect(parseFilterValue("1, 2, 3", "integer", "in")).toEqual(["1", "2", "3"]);
    expect(parseFilterValue("1, 2.5", "integer", "in")).toBeUndefined();
    expect(parseFilterValue("Groceries, Dining , ", "enum", "in")).toEqual(["Groceries", "Dining"]);
    expect(parseFilterValue("true", "boolean", "=")).toBe(true);
    expect(parseFilterValue("false", "boolean", "=")).toBe(false);
    expect(parseFilterValue("", "boolean", "=")).toBeUndefined();
    expect(parseFilterValue("false", "text", "is_null")).toBe(false);
    expect(parseFilterValue("true", "text", "is_null")).toBe(true);
    expect(parseFilterValue("   ", "text", "contains")).toBeUndefined();
  });

  it("parses quantity filter values as { value, unit } for both scalar and in clauses", () => {
    expect(parseFilterValue("8.1", "quantity", ">=", "km")).toEqual({ value: "8.1", unit: "km" });
    expect(parseFilterValue("5000 m", "quantity", ">=", "km")).toEqual({
      value: "5000",
      unit: "m",
    });
    expect(parseFilterValue("5.0, 8.1", "quantity", "in", "km")).toEqual([
      { value: "5.0", unit: "km" },
      { value: "8.1", unit: "km" },
    ]);
    expect(parseFilterValue("5000 m, 8.1", "quantity", "in", "km")).toEqual([
      { value: "5000", unit: "m" },
      { value: "8.1", unit: "km" },
    ]);
    // Missing unit or non-numeric value must fail rather than emit a bare string.
    expect(parseFilterValue("8.1", "quantity", "=")).toBeUndefined();
    expect(parseFilterValue("8.1", "quantity", "=", "")).toBeUndefined();
    expect(parseFilterValue("abc", "quantity", "=", "km")).toBeUndefined();
    expect(parseFilterValue("8.1, nope", "quantity", "in", "km")).toBeUndefined();
  });

  it("validateFilterDrafts flags invalid drafts instead of silently dropping them", () => {
    const fields = new Map<string, FilterFieldMeta>([
      ["merchant", { name: "merchant", type: "text" }],
      ["done", { name: "done", type: "boolean" }],
      ["distance_km", { name: "distance_km", type: "quantity", unit: "km" }],
    ]);

    const invalid = validateFilterDrafts(
      [
        { id: 1, field: "merchant", op: "contains", value: "Fresh" },
        { id: 2, field: "merchant", op: "contains", value: "   " },
        { id: 3, field: "done", op: "=", value: "" },
        { id: 4, field: "distance_km", op: ">=", value: "5.0", unit: "" },
      ],
      fields,
    );
    expect(invalid).toEqual({ ok: false, invalidIds: [2, 3, 4] });

    const valid = validateFilterDrafts(
      [
        { id: 1, field: "merchant", op: "contains", value: "Fresh" },
        { id: 3, field: "done", op: "=", value: "true" },
        { id: 4, field: "distance_km", op: ">=", value: "5.0", unit: "km" },
      ],
      fields,
    );
    expect(valid).toEqual({
      ok: true,
      filters: [
        { field: "merchant", op: "contains", value: "Fresh" },
        { field: "done", op: "=", value: true },
        { field: "distance_km", op: ">=", value: { value: "5.0", unit: "km" } },
      ],
    });
  });

  it("tells a value a deletion took from an empty one, by the row's mark", () => {
    const deleted = { partially_deleted: true as const };
    expect(isDeletedValue(undefined, deleted)).toBe(true);
    expect(isDeletedValue(null, deleted)).toBe(false);
    expect(isDeletedValue("0", deleted)).toBe(false);
    expect(isDeletedValue(undefined, {})).toBe(false);
    expect(isDeletedValue(undefined, undefined)).toBe(false);
  });

  it("formats quantities, booleans, nulls, decimals, and zoned_datetime without guessing on untyped text", () => {
    expect(formatRecordValue({ value: "67.4", unit: "kg" }, "en")).toBe("67.4 kg");
    expect(formatRecordValue(true, "en")).toBe("Yes");
    expect(formatRecordValue(false, "zh-CN")).toBe("否");
    expect(formatRecordValue(null, "en")).toBe("—");
    expect(formatRecordValue("18.50", "en", { fieldType: "decimal", unit: "USD" })).toBe(
      "18.50 USD",
    );
    // Untyped and text values with ISO prefixes must stay verbatim.
    expect(formatRecordValue("2026-01-02T09:00:00Z", "en")).toBe("2026-01-02T09:00:00Z");
    expect(formatRecordValue("2026-01-02T09:00:00Z", "en", { fieldType: "text" })).toBe(
      "2026-01-02T09:00:00Z",
    );
    // Explicit zoned_datetime values are formatted as instants.
    const formattedInstant = formatRecordValue("2026-01-02T09:00:00Z", "en", {
      fieldType: "zoned_datetime",
      timeZone: "UTC",
    });
    expect(formattedInstant).not.toBe("2026-01-02T09:00:00Z");
    expect(formattedInstant).toContain("2026");
  });

  it("dispatches row vs entity strictly by table temporal type and ID prefix", () => {
    expect(dispatchRecordTarget("base", "event", "r_0001")).toEqual({
      kind: "row",
      row: "r_0001",
    });
    expect(dispatchRecordTarget("base", "event", "e_0001")).toBeUndefined();
    expect(dispatchRecordTarget("base", "none", "r_0002")).toEqual({
      kind: "row",
      row: "r_0002",
    });
    expect(dispatchRecordTarget("base", "state", "e_0003")).toEqual({
      kind: "entity",
      entity: "e_0003",
    });
    expect(dispatchRecordTarget("base", "state", "r_0003")).toBeUndefined();
    expect(dispatchRecordTarget("linked", "event", "r_0004")).toBeUndefined();
    expect(dispatchRecordTarget("derived", undefined, "r_0005")).toBeUndefined();
  });
});

it("formatTargetTable: a table dropped since with its ID, any other by its name", () => {
  const row = `r_${"1".repeat(26)}` as never;
  expect(formatTargetTable({ table: "home.notes", row }, "en")).toBe("home.notes");
  const target = { table: "home.notes", dropped_table: "t3", row } as const;
  expect(formatTargetTable(target, "en")).toBe("home.notes (dropped, t3)");
  expect(formatTargetTable(target, "zh-CN")).toBe("home.notes (已移除, t3)");
});
