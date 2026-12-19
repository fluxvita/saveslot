import { describe, expect, it } from "vitest";
import { labelTag, pickLabel } from "./label.ts";

describe("a label's tag (07 «Display names»)", () => {
  it("takes a language, an optional script and an optional region, its case booked", () => {
    expect(labelTag("zh")).toBe("zh");
    expect(labelTag("ZH-cn")).toBe("zh-CN");
    expect(labelTag("zh-hant-tw")).toBe("zh-Hant-TW");
    expect(labelTag("es-419")).toBe("es-419");
    expect(labelTag("haw")).toBe("haw");
    expect(labelTag("sr-LATN")).toBe("sr-Latn");
  });

  it("refuses any other form: variants, extensions, private use, and what is not a tag", () => {
    for (const bad of [
      "",
      "e",
      "engl",
      "en-",
      "en_US",
      "de-CH-1901",
      "en-u-ca-gregory",
      "en-x-private",
      "x-private",
      "zh-Hant-TW-x",
      "en-1234",
      "en-USA",
      " en",
    ])
      expect(labelTag(bad), bad).toBeUndefined();
  });
});

describe("picking a display name for a reader's language (07 «Display names»)", () => {
  const label = { "zh-CN": "跑步记录", zh: "跑步", "zh-Hant": "跑步紀錄", en: "Runs" };

  it("the same tag first, its case made as booked", () => {
    expect(pickLabel(label, "zh-CN")).toBe("跑步记录");
    expect(pickLabel(label, "zh-cn")).toBe("跑步记录");
    expect(pickLabel(label, "EN")).toBe("Runs");
  });

  it("then the tag with its last subtag dropped, again and again", () => {
    expect(pickLabel(label, "zh-Hant-TW")).toBe("跑步紀錄");
    expect(pickLabel(label, "zh-TW")).toBe("跑步");
    expect(pickLabel(label, "en-GB")).toBe("Runs");
    // Subtags beyond the form a label takes are dropped on the way.
    expect(pickLabel(label, "en-US-u-ca-gregory")).toBe("Runs");
  });

  it("never across to another language: none, and the reader shows the name", () => {
    expect(pickLabel(label, "fr")).toBeUndefined();
    expect(pickLabel({ "zh-CN": "跑步记录" }, "zh")).toBeUndefined();
    expect(pickLabel(undefined, "en")).toBeUndefined();
  });
});
