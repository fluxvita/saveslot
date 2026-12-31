// That the person signed out, kept for all tabs (./signed-out.ts); with the pages in a browser in
// ./sign-in-again.browser.test.ts.

import { expect, it } from "vitest";
import { forgetSignedOut, hasSignedOut, keepSignedOut } from "./signed-out.ts";

it("is kept until it is forgotten, and says nothing of who it was", () => {
  const m = new Map<string, string>();
  const store = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
  expect(hasSignedOut(store)).toBe(false);
  keepSignedOut(store);
  expect(hasSignedOut(store)).toBe(true);
  expect([...m.values()]).toEqual(["1"]);
  forgetSignedOut(store);
  expect([hasSignedOut(store), m.size]).toEqual([false, 0]);
});

it("where the browser keeps nothing: as if nobody had signed out, and nothing is thrown", () => {
  const refuse = () => {
    throw new Error("storage is blocked");
  };
  const store = { getItem: refuse, setItem: refuse, removeItem: refuse };
  keepSignedOut(store);
  forgetSignedOut(store);
  expect(hasSignedOut(store)).toBe(false);
  expect(hasSignedOut(undefined)).toBe(false);
});
