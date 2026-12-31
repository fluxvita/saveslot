// What an open page does about a session that expired (02-sessions §2.3): decided apart from a
// browser. The page itself is in ./sign-in-again.browser.test.ts.

import { describe, expect, it } from "vitest";
import { keepLeft, LEFT_KEY, leftLately, NOT_AGAIN_MS, nextFor } from "./sign-in-again.ts";

const NOW = Date.parse("2026-12-31T08:00:00Z");

describe("nextFor", () => {
  it("leaves only while it is seen, over nothing unsaved, and not twice in a short while", () => {
    const of = (hidden: boolean, unsaved: boolean, lately: boolean) =>
      nextFor({ hidden, unsaved, lately });
    expect(of(false, false, false)).toBe("leave");
    expect(of(true, false, false)).toBe("wait");
    for (const hidden of [true, false]) {
      expect(of(hidden, false, true)).toBe("stop");
      for (const lately of [true, false]) expect(of(hidden, true, lately)).toBe("ask");
    }
  });
});

describe("leftLately", () => {
  const storeOf = (text: string | null) => ({ getItem: () => text, setItem: () => {} });

  it("is true for a while after it left, and false before it ever did", () => {
    const kept = new Map<string, string>();
    const store = {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
    };
    expect(leftLately(store, NOW)).toBe(false);
    expect(keepLeft(store, NOW)).toBe(true);
    expect([...kept.keys()]).toEqual([LEFT_KEY]);
    expect(leftLately(store, NOW + NOT_AGAIN_MS - 1)).toBe(true);
    expect(leftLately(store, NOW + NOT_AGAIN_MS)).toBe(false);
  });

  it("is true where it cannot be known, so that nothing goes round in circles", () => {
    expect(leftLately(storeOf("not a time"), NOW)).toBe(true);
    const refuses = {
      getItem: () => {
        throw new Error("storage is blocked");
      },
      setItem: () => {
        throw new Error("storage is blocked");
      },
    };
    expect(leftLately(refuses, NOW)).toBe(true);
    expect(keepLeft(refuses, NOW)).toBe(false);
  });
});
