import { describe, expect, it } from "vitest";
import { pickDisplayName, shortTableName } from "./labels.ts";

describe("pickDisplayName", () => {
  it("matches exact language tags and drops subtags per RFC 4647 lookup", () => {
    const label = { en: "Expenses", zh: "支出", "zh-Hant": "支出紀錄" };
    expect(pickDisplayName(label, "expenses", "en")).toBe("Expenses");
    expect(pickDisplayName(label, "expenses", "en-GB")).toBe("Expenses");
    expect(pickDisplayName(label, "expenses", "zh-CN")).toBe("支出");
    expect(pickDisplayName(label, "expenses", "zh-Hant-TW")).toBe("支出紀錄");
  });

  it("never falls back across languages; uses technical name instead", () => {
    expect(pickDisplayName({ "zh-CN": "日常支出" }, "expenses", "en")).toBe("expenses");
    expect(pickDisplayName({ en: "Expenses" }, "expenses", "zh-CN")).toBe("expenses");
    expect(pickDisplayName({ fr: "Dépenses" }, "expenses", "en")).toBe("expenses");
    expect(pickDisplayName(undefined, "expenses", "en")).toBe("expenses");
  });

  it("strips slot prefix cleanly in shortTableName", () => {
    expect(shortTableName("ledger.expenses", "ledger")).toBe("expenses");
    expect(shortTableName("ledger.expenses")).toBe("expenses");
    expect(shortTableName("expenses")).toBe("expenses");
  });
});
