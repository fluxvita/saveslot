import { describe, expect, it } from "vitest";
import {
  dispatchRecordTarget,
  formatRecordValue,
  parseFilterValue,
  validWhereOpsForType,
} from "./record-format.ts";

describe("record-format helpers", () => {
  it("exposes valid WhereOp options per field type including valid_from and valid_to", () => {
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
    expect(validWhereOpsForType("valid_to")).toEqual(["=", "!=", "<", "<=", ">", ">=", "is_null"]);
  });

  it("preserves exact decimal text and handles in/boolean/is_null filter values", () => {
    expect(parseFilterValue("12345678901234567.89", "decimal", "=")).toBe("12345678901234567.89");
    expect(parseFilterValue("Groceries, Dining , ", "enum", "in")).toEqual(["Groceries", "Dining"]);
    expect(parseFilterValue("true", "boolean", "=")).toBe(true);
    expect(parseFilterValue("false", "boolean", "=")).toBe(false);
    expect(parseFilterValue("false", "text", "is_null")).toBe(false);
    expect(parseFilterValue("true", "text", "is_null")).toBe(true);
    expect(parseFilterValue("   ", "text", "contains")).toBeUndefined();
  });

  it("formats quantities, booleans, nulls, and decimals as plain text", () => {
    expect(formatRecordValue({ value: "67.4", unit: "kg" }, "en")).toBe("67.4 kg");
    expect(formatRecordValue(true, "en")).toBe("Yes");
    expect(formatRecordValue(false, "zh-CN")).toBe("否");
    expect(formatRecordValue(null, "en")).toBe("—");
    expect(formatRecordValue("18.50", "en", { fieldType: "decimal", unit: "USD" })).toBe(
      "18.50 USD",
    );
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
    expect(dispatchRecordTarget("linked", "event", "r_0004")).toEqual({
      kind: "row",
      row: "r_0004",
    });
    expect(dispatchRecordTarget("derived", undefined, "r_0005")).toBeUndefined();
  });
});
