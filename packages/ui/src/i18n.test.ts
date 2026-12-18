// The components' texts: a locale they do not have (a host's mistake) gives English's, no error
// (packages/ui/README.md "What they guarantee a host page").

import { describe, expect, it } from "vitest";
import { getStrings, presetLabels } from "./i18n.ts";

describe("the components' texts", () => {
  it("a locale they do not have gives English's texts and preset labels", () => {
    for (const locale of ["fr", "", "EN", "zh"]) {
      expect(getStrings(locale as never)).toEqual(getStrings("en"));
      expect(presetLabels(locale as never)).toEqual(presetLabels("en"));
    }
    expect(getStrings("zh-CN")).not.toEqual(getStrings("en"));
  });
});
