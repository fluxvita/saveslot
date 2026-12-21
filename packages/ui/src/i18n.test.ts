// The components' texts and formatting: a locale they do not have (a host's mistake) gives
// English's, with no error (packages/ui/README.md "What they guarantee a host page").

import { describe, expect, it } from "vitest";
import { formatValue, formatValueParts, getStrings, presetLabels } from "./i18n.ts";

describe("a locale the components do not have", () => {
  it("gives English's texts and preset labels", () => {
    for (const locale of ["fr", "", "EN", "zh"]) {
      expect(getStrings(locale as never)).toEqual(getStrings("en"));
      expect(presetLabels(locale as never)).toEqual(presetLabels("en"));
    }
    expect(getStrings("zh-CN")).not.toEqual(getStrings("en"));
  });

  it("formats as English does: null, booleans, numbers and durations", () => {
    const fr = "fr" as never;
    for (const v of [null, true, false, "1234.5", "125"]) {
      const col = { name: "x", type: typeof v === "boolean" ? "boolean" : "decimal" } as never;
      expect(formatValue(v, col, { locale: fr })).toBe(formatValue(v, col, { locale: "en" }));
      expect(formatValueParts(v, col, fr)).toEqual(formatValueParts(v, col, "en"));
    }
    const minutes = { name: "t", type: "integer", unit: "min" } as never;
    expect(formatValue("125", minutes, { locale: fr })).toBe(
      formatValue("125", minutes, { locale: "en" }),
    );
  });
});
