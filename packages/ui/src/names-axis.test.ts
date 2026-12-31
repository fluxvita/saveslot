// The axis of bars that stand for names (12-artifacts/02-blocks «Every bar of a name has it»): what is a
// name, how one that is too long is written, and which bars are drawn. In a browser, with the widths of the
// real letters: names-axis.browser.test.ts.

import { describe, expect, it } from "vitest";
import { barNames, barSizes, type ChartBlockType, plotted } from "./blocks/cartesian-option.ts";
import { isOfNames, namesWithRoom } from "./blocks/names-axis.ts";
import type { QueryRow } from "./blocks/outcome.ts";
import type { ShownColumn } from "./i18n.ts";

const measure = (text: string) => [...text].reduce((n, c) => n + (c > "\u2e7f" ? 12 : 7), 0);
const shown = (names: readonly string[], width: number, sizes?: readonly (number | null)[]) =>
  namesWithRoom(names, sizes ?? names.map((_, i) => i), width, measure);

describe("isOfNames", () => {
  it("not numbers, times, nor periods written as text", () => {
    const text = { name: "x", type: "text" } as const;
    expect(isOfNames(text, ["Ann", "Bo"])).toBe(true);
    expect(isOfNames(undefined, ["Ann"])).toBe(true);
    expect(isOfNames(text, [])).toBe(false);
    expect(isOfNames({ name: "x", type: "integer" }, ["1", "2"])).toBe(false);
    expect(isOfNames({ name: "x", type: "date" }, ["Dec 1"])).toBe(false);
    for (const period of [
      ["2026-11", "2026-12"],
      ["W13", "W14"],
      ["2026-W14"],
      ["2026 Q1", "Q2"],
      ["11月", "12月"],
      ["2026年12月", "第14周"],
      ["08:00", "9"],
      ["Jan", "Dec 2026", "September"],
      ["2026-12-03T10:00Z"],
      ["29 Nov", "1 Dec 2026", "30-Nov"],
      ["Dec 3, 2026", "Dec 4"],
      ["Week 14", "week 15"],
      ["8 AM", "12:30 pm"],
      ["H1 2026", "2026 H2"],
      ["12-01 周一", "12月2日（周二）"],
      ["十二月", "一月"],
    ])
      expect(isOfNames(text, period), period.join()).toBe(false);
    // One that is none is enough; and names that only begin as a month does.
    expect(isOfNames(text, ["2026-12", "Other"])).toBe(true);
    expect(isOfNames(text, ["Maria", "Augustin", "Junko"])).toBe(true);
    expect(isOfNames(text, ["3M", "7-Eleven"])).toBe(true);
    expect(isOfNames(text, ["Weekly", "May Lin", "2 March Street"])).toBe(true);
  });
});

describe("the bars of a chart", () => {
  const chart = (kind: "bar" | "stacked_bar", y: string[]) =>
    ({ id: "b1", type: "chart", kind, query: "q", x: "x", y }) as ChartBlockType;
  const columns = new Map<string, ShownColumn>([["x", { name: "x", type: "text" }]]);
  const names = (rows: readonly QueryRow[]) => {
    const block = chart("bar", ["v"]);
    return barNames(block, plotted(block, rows, columns), columns, "en");
  };

  it("an empty value among months does not make them names, nor is it left without its text", () => {
    expect(names([{ x: "2026-11" }, { x: null }, { x: "2026-12" }])).toBeUndefined();
    expect(names([{ x: null }])).toBeUndefined();
    expect(names([{ x: "Ann" }, { x: null }])).toEqual(["Ann", "No record yet"]);
  });

  it("are as large as they reach from zero, up or down; what is stacked does not cancel out", () => {
    const rows = [{ v: "-900", w: "1" }, { v: "100", w: "-100" }, { v: null, w: "3" }, {}];
    expect(barSizes(chart("bar", ["v", "w"]), rows)).toEqual([900, 100, null, null]);
    expect(barSizes(chart("stacked_bar", ["v", "w"]), rows)).toEqual([901, 200, 3, null]);
  });
});

describe("namesWithRoom", () => {
  it("on one line, or on two as even as can be, broken between words or Chinese characters", () => {
    const usual = { rows: [0, 1], size: 11.5 };
    expect(shown(["Ann", "Bo"], 200)).toEqual({ ...usual, labels: ["Ann", "Bo"] });
    expect(shown(["Family dinner", "Bo"], 140)).toEqual({
      ...usual,
      labels: ["Family\ndinner", "Bo"],
    });
    expect(shown(["Out for a meal", "Bo"], 140).labels[0]).toBe("Out for\na meal");
    // No character by itself on the second line where it can be helped, and no comma at its beginning.
    expect(shown(["欧阳文静", "周末聚餐吧"], 80).labels).toEqual(["欧阳\n文静", "周末聚\n餐吧"]);
    expect(shown(["水果，肉", "Bo"], 80).labels[0]).toBe("水果，\n肉");
  });

  it("smaller where that is enough, then shortened, never cut inside a word without saying so", () => {
    // 42 pixels of 40: they fit in the smaller size.
    expect(shown(["Health", "Travel"], 84)).toEqual({
      rows: [0, 1],
      labels: ["Health", "Travel"],
      size: 10.5,
    });
    expect(shown(["Subscriptions", "Bo"], 100)).toEqual({
      rows: [0, 1],
      labels: ["Subscr…", "Bo"],
      size: 10.5,
    });
    expect(shown(["Dining out with friends", "Bo"], 100).labels[0]).toBe("Dining\nout wi…");
    expect(shown(["家庭聚餐与外出活动", "吃饭"], 90).labels[0]).toMatch(/^\S{3}\n\S{2,3}…$/);
  });

  it("the largest that have room, in the order given, the first of equals", () => {
    const names = Array.from({ length: 12 }, (_, i) => `Category number ${i}`);
    const sizes = [5, 1, 9, 2, 8, null, 7, 3, 6, 4, 5, -1];
    const some = shown(names, 200, sizes);
    expect(some.rows).toEqual([0, 2, 4, 6, 8]);
    expect(some.labels).toHaveLength(5);
    expect(shown(names, 240, sizes).rows).toEqual([0, 2, 4, 6, 8, 10]);
  });

  it("measures each name a few times, however many rows there are", () => {
    const names = Array.from({ length: 500 }, (_, i) => `Category number ${i} of the ledger`);
    let measured = 0;
    const some = namesWithRoom(
      names,
      names.map((_, i) => i),
      330,
      (text) => {
        measured++;
        return measure(text);
      },
    );
    expect(some.rows).toHaveLength(8);
    expect(measured).toBeLessThan(500 * 10);
  });

  it("all of them where whole names fit in less, and one at the least", () => {
    const short = Array.from({ length: 12 }, (_, i) => `A${i % 10}`);
    expect(shown(short, 264).rows).toHaveLength(12);
    expect(shown(["A long name", "Another"], 10).rows).toEqual([1]);
  });
});
