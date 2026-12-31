// How a page was left to sign in, taken out once and used only where it belongs (./left-as.ts); with the
// pages in a browser in ./sign-in-again.browser.test.ts.

import { expect, it } from "vitest";
import { forgetLeftAs, keepLeftAs, LEFT_AS_KEY, LEFT_AS_MS, takeLeftAs } from "./left-as.ts";

const memory = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    m,
  };
};
const kept = {
  at: 1_000_000,
  user: "us_1",
  path: "/slots",
  state: { a: 1 },
  scroll: 40,
  opened: ["b1"],
};
const here = { at: kept.at + 5_000, user: "us_1", path: "/slots" };

it("is taken out once, and used by the same person at the same address within the time", () => {
  const store = memory();
  keepLeftAs(store, kept);
  const taken = takeLeftAs(store);
  expect(store.m.size).toBe(0);
  expect(taken(here)).toEqual({ state: { a: 1 }, scroll: 40, opened: ["b1"] });
  expect(taken({ ...here, user: "us_2" })).toBeUndefined();
  expect(taken({ ...here, path: "/slots/sl_1" })).toBeUndefined();
  expect(taken({ ...here, at: kept.at + LEFT_AS_MS })).toBeUndefined();
  // The clock was set back.
  expect(taken({ ...here, at: kept.at - LEFT_AS_MS })).toBeUndefined();
  expect(takeLeftAs(store)(here)).toBeUndefined();
});

it("what is not of this shape, and a storage that refuses: nothing is put back, nothing is thrown", () => {
  for (const text of ["", "null", "3", "{", JSON.stringify({ ...kept, scroll: "40" })]) {
    const store = memory();
    store.setItem(LEFT_AS_KEY, text);
    expect(takeLeftAs(store)(here), text).toBeUndefined();
    expect(store.m.size).toBe(0);
  }
  const refuse = () => {
    throw new Error("storage is blocked");
  };
  const store = { getItem: refuse, setItem: refuse, removeItem: refuse };
  keepLeftAs(store, kept);
  forgetLeftAs(store);
  expect(takeLeftAs(store)(here)).toBeUndefined();
});
