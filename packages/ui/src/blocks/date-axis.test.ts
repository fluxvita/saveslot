import { expect, it } from "vitest";
import { dailyRows } from "./date-axis.ts";

it("leaves a missing leap day empty and preserves the supplied order", () => {
  const rows = [
    { d: "2024-02-28", y: 70 },
    { d: "2024-03-01", y: 71 },
  ];
  const filled = dailyRows(rows, "d");
  expect(filled.map((r) => [r["d"], r["y"]])).toEqual([
    ["2024-02-28", 70],
    ["2024-02-29", undefined],
    ["2024-03-01", 71],
  ]);
  expect(dailyRows([...rows].reverse(), "d")).toEqual([...filled].reverse());
});
it("does not reinterpret categories, monthly buckets, duplicates or long ranges as daily series", () => {
  for (const dates of [
    ["A", "B"],
    ["2025-01-01", "2025-02-01", "2025-03-01"],
    ["2025-01-01", "2025-01-01"],
    ["0001-01-01", "9999-12-31"],
  ]) {
    const rows = dates.map((d) => ({ d }));
    expect(dailyRows(rows, "d")).toBe(rows);
  }
});
