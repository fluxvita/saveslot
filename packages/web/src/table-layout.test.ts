import { expect, it } from "vitest";
import { columnSize, inOrder, MAX_COLUMN, MIN_COLUMN, moved } from "./table-layout.ts";

const fields = ["a", "b", "c", "d"].map((name) => ({ name }));
const names = (order: readonly string[]) => inOrder(fields, order).map((f) => f.name);

it("puts the columns in the person's order; one added later follows its neighbor", () => {
  expect(names([])).toEqual(["a", "b", "c", "d"]);
  expect(names(["d", "a", "c", "b"])).toEqual(["d", "a", "c", "b"]);
  expect(names(["c", "a", "b"])).toEqual(["c", "d", "a", "b"]);
  expect(names(["c", "gone", "b", "b", "d"])).toEqual(["a", "c", "b", "d"]);
});

it("moves a column before another, or to the end", () => {
  const all = ["a", "b", "c"];
  expect(moved(all, "c", "a")).toEqual(["c", "a", "b"]);
  expect(moved(all, "a", undefined)).toEqual(["b", "c", "a"]);
  expect(moved(all, "a", "c")).toEqual(["b", "a", "c"]);
  expect(moved(all, "b", "b")).toEqual(all);
});

it("keeps a column between the narrowest and the widest", () => {
  expect(columnSize(1)).toBe(MIN_COLUMN);
  expect(columnSize(5000)).toBe(MAX_COLUMN);
  expect(columnSize(120.4)).toBe(120);
});
