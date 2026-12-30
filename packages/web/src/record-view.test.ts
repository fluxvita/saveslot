import type { Row } from "@fluxvita/saveslot-contract";
import { describe, expect, it } from "vitest";
import type { BrowsingCatalogSlot, BrowsingCatalogTable } from "./browsing-contract.ts";
import { WebError } from "./client.ts";
import { errorText } from "./error-text.ts";
import { getStrings } from "./i18n.ts";
import { slotRowsText } from "./labels.ts";
import {
  columnWidth,
  hasMarks,
  kindTones,
  recordTitle,
  siteOf,
  titleFieldOf,
  webAddress,
} from "./record-view.ts";

const text = (name: string, required = false) => ({
  name,
  type: "text" as const,
  description: "",
  ...(required ? { required } : {}),
});
const table = (fields: unknown[], more: object = {}) =>
  ({ fields, timezone: "UTC", ...more }) as unknown as BrowsingCatalogTable;
const row = (values: Row["values"], marks?: Row["marks"]) =>
  ({ values, ...(marks !== undefined ? { marks } : {}) }) as Row;

describe("what a record is called by", () => {
  it("takes a field with a usual name for a title, one that every record has first", () => {
    const t = table([text("entry", true), text("title"), text("topic", true)], {
      external_key: ["entry"],
    });
    expect(titleFieldOf(t)?.name).toBe("topic");
    expect(titleFieldOf(table([text("entry", true), text("title")]))?.name).toBe("title");
  });

  it("falls back on a key, then on the first required text, then on nothing", () => {
    const fields = [text("note"), text("code", true), text("sku")];
    expect(titleFieldOf(table(fields, { external_key: ["sku"] }))?.name).toBe("sku");
    expect(titleFieldOf(table(fields))?.name).toBe("code");
    expect(titleFieldOf(table([text("note")]))).toBeUndefined();
  });

  it("has no title where the value is empty, blank or deleted", () => {
    const field = text("title") as never;
    const title = (r: Row) => recordTitle(r, field, "en", "UTC");
    expect(title(row({ title: "A walk" }))).toBe("A walk");
    expect(title(row({ title: null }))).toBeUndefined();
    expect(title(row({ title: "  " }))).toBeUndefined();
    expect(title(row({}, { partially_deleted: true }))).toBeUndefined();
  });
});

describe("the columns of a page", () => {
  it("are as wide as the longest text of the page asks for", () => {
    const f = text("a") as never;
    expect(columnWidth(f, [row({ a: "short" }), row({ a: null })])).toBe("short");
    expect(columnWidth(f, [row({ a: "a text of some length" })])).toBe("medium");
    expect(columnWidth(f, [row({ a: "字".repeat(30) })])).toBe("long");
  });

  it("have marks only when a mark says something", () => {
    expect(hasMarks(undefined, undefined)).toBe(false);
    expect(hasMarks({ disputed: [] }, undefined)).toBe(false);
    expect(hasMarks({ corrected: true }, undefined)).toBe(true);
    const none = { disputed: 0, awaiting: 0, flagged: 0, premise_changed: 0, items: [] };
    expect(hasMarks(undefined, none)).toBe(false);
    expect(hasMarks(undefined, { ...none, flagged: 1 })).toBe(true);
  });
});

describe("a value that is a web address (13-web-viewer/01-origins §4)", () => {
  it("is one as a whole, of http or https", () => {
    expect(webAddress("https://example.com/a?b=c#d")).toBe("https://example.com/a?b=c#d");
    expect(webAddress("HTTP://EXAMPLE.com")).toBe("http://example.com/");
  });

  it.each([
    "see https://example.com",
    "https://example.com and more",
    " https://example.com",
    "https://example.com\n",
    "javascript:alert(1)",
    "data:text/html,x",
    "ftp://example.com",
    "//example.com",
    "https://",
    "https://bank.example@evil.example/",
    "https://user:pw@example.com",
    "https:\\\\example.com",
    "https://example.com\\@evil.example",
    42,
    null,
    undefined,
  ])("is not: %j", (value) => {
    expect(webAddress(value)).toBeUndefined();
  });
});

describe("what a page says", () => {
  it("of a failure: what to do, and the code after it", () => {
    const s = getStrings("en").browse;
    const say = (status: number, code: string, typed?: "filters" | "moment") =>
      errorText(new WebError(status, { error: { code, message: "raw" } } as never), "en", typed);
    expect(say(503, "unavailable")).toBe(`${s.errorUnavailable} (unavailable)`);
    expect(say(500, "internal")).toBe(`${s.errorOther} (internal)`);
    expect(say(400, "invalid_argument", "filters")).toBe(`${s.errorQuery} (invalid_argument)`);
    // Of a moment that was typed: what the service said about it.
    expect(say(400, "invalid_argument", "moment")).toBe(
      `${s.errorMoment("raw")} (invalid_argument)`,
    );
    expect(say(400, "invalid_argument")).toBe(`${s.errorOther} (invalid_argument)`);
    expect(errorText(new TypeError("Failed to fetch"), "en")).toBe(s.errorNetwork);
  });

  it("of a slot's rows: a linked table's are not counted as none", () => {
    const slot = (rows: number, ...kinds: string[]) =>
      ({
        counts: { rows },
        tables: kinds.map((kind) => ({ kind })),
      }) as unknown as BrowsingCatalogSlot;
    expect(slotRowsText(slot(0, "linked"), "zh-CN")).toBe("外部数据");
    expect(slotRowsText(slot(3, "base", "linked"), "zh-CN")).toBe("3 条（不含外部数据）");
    expect(slotRowsText(slot(3, "base"), "zh-CN")).toBe("3 条");
    expect(slotRowsText(slot(0), "zh-CN")).toBe("0 条");
  });
});

describe("what tells records apart by color", () => {
  const say = (values: (string | null)[]) => values.map((v) => row({ f: v }));
  const tones = (rows: Row[], type = "text") =>
    kindTones([{ ...text("f"), type } as never], rows).get("f");

  it("is an enum, or a short text that says a few things over and over", () => {
    expect(tones(say(["a"]), "enum")?.size).toBe(1);
    expect(tones(say(["yes", "no", "yes", "no", "yes", null, "no"]))?.size).toBe(2);
  });

  it("is not a text of its own, a long one, a number, or one with too few records to tell", () => {
    expect(tones(say(["a", "b", "c", "d", "e", "f"]))).toBeUndefined();
    expect(tones(say(Array(8).fill("a sentence that goes on and on")))).toBeUndefined();
    expect(tones(say(Array(8).fill("2026-12")))).toBeUndefined();
    expect(tones(say(["50+", "20 to 50", "50+", "50+", "20 to 50", "50+"]))).toBeUndefined();
    expect(tones(say(["a", "a", "a"]))).toBeUndefined();
  });

  it("gives the values of a field different colors, whatever the order of the records", () => {
    const values = ["能接", "部分能接", "先不接", "能接", "部分能接", "先不接"];
    const a = tones(say(values));
    expect(new Set(a?.values()).size).toBe(3);
    expect(tones(say([...values].reverse()))).toEqual(a);
  });
});

it("the site of an address is what the browser would go to", () => {
  expect(siteOf("https://www.example.com/a?b")).toBe("example.com");
  expect(siteOf("https://example.com:8443/a")).toBe("example.com:8443");
  // Letters of another script that look like Latin ones are shown for what they are.
  expect(siteOf("https://ex\u0430mple.com/")).toMatch(/^xn--/);
  expect(siteOf("https://example.com@evil.test/")).toBeUndefined();
  expect(siteOf("see https://example.com")).toBeUndefined();
});
