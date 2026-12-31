// The axis of bars that stand for names (12-artifacts/02-blocks «Every bar of a name has it»): what is a
// name, how one that is too long is written, and which bars are drawn. In a browser, with the widths of the
// real letters: names-axis.browser.test.ts.

import { describe, expect, it } from "vitest";
import { isOfNames, namesWithRoom } from "./blocks/names-axis.ts";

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
    ])
      expect(isOfNames(text, period), period.join()).toBe(false);
    // One that is none is enough; and names that only begin as a month does.
    expect(isOfNames(text, ["2026-12", "Other"])).toBe(true);
    expect(isOfNames(text, ["Maria", "Augustin", "Junko"])).toBe(true);
    expect(isOfNames(text, ["3M", "7-Eleven"])).toBe(true);
  });
});

describe("namesWithRoom", () => {
  it("on one line, on two, then shortened", () => {
    expect(shown(["Ann", "Bo"], 200)).toEqual({ rows: [0, 1], labels: ["Ann", "Bo"] });
    expect(shown(["Family dinner", "Bo"], 140).labels).toEqual(["Family\ndinner", "Bo"]);
    expect(shown(["Family dinner outside", "Bo"], 140).labels[0]).toBe("Family\ndinner o…");
    expect(shown(["家庭聚餐与外出", "吃饭"], 100).labels).toEqual(["家庭聚\n餐与外…", "吃饭"]);
    // A word longer than the room is cut inside, not for its last letter or two.
    expect(shown(["Extraordinarily", "Bo"], 140).labels[0]).toBe("Extraord-\ninarily");
    expect(shown(["Clothes", "Bo"], 100).labels[0]).toBe("Clot-\nhes");
    expect(shown(["Dining out", "Bo"], 90).labels[0]).toBe("Din-\ning…");
  });

  it("the largest that have room, in the order given, the first of equals", () => {
    const names = Array.from({ length: 12 }, (_, i) => `Category number ${i}`);
    const sizes = [5, 1, 9, 2, 8, null, 7, 3, 6, 4, 5, -1];
    const some = shown(names, 200, sizes);
    expect(some.rows).toEqual([0, 2, 4, 6, 8]);
    expect(some.labels).toHaveLength(5);
    expect(shown(names, 240, sizes).rows).toEqual([0, 2, 4, 6, 8, 10]);
  });

  it("all of them where whole names fit in less, and one at the least", () => {
    const short = Array.from({ length: 12 }, (_, i) => `A${i % 10}`);
    expect(shown(short, 264).rows).toHaveLength(12);
    expect(shown(["A long name", "Another"], 10).rows).toEqual([1]);
  });
});
