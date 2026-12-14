// The providers a deployment configures (linked-tables decision §11): looked up by name, and their
// names listed in code point order. Fictional names.

import { describe, expect, it } from "vitest";
import { unsupportedProvider } from "./provider.fixture.ts";
import { linkedProviders, NO_LINKED_PROVIDERS } from "./provider.ts";

describe("linkedProviders", () => {
  it("each by its name; another name: none", () => {
    const p = unsupportedProvider();
    const ps = linkedProviders({ channels: p });
    expect(ps("channels")).toBe(p);
    expect(ps("elsewhere")).toBeUndefined();
    expect(ps.names).toEqual(["channels"]);
  });

  it("the names in code point order, not UTF-16 units: U+FF5E before U+1F600", () => {
    const high = String.fromCodePoint(0x1f600);
    const bmp = String.fromCodePoint(0xff5e);
    const p = unsupportedProvider();
    expect(linkedProviders({ [high]: p, [bmp]: p, b: p, a: p }).names).toEqual([
      "a",
      "b",
      bmp,
      high,
    ]);
  });

  it("none configured: no name, nothing found", () => {
    expect(NO_LINKED_PROVIDERS.names).toEqual([]);
    expect(NO_LINKED_PROVIDERS("channels")).toBeUndefined();
  });
});
