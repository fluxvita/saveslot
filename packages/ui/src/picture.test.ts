// What a picture of an Artifact can show, and which layouts there are (12-artifacts/06-sharing «A picture
// to share»).

import { describe, expect, it } from "vitest";
import type { ShownEvaluation } from "./blocks/outcome.ts";
import { firstLayout, layoutsFor, pictureContent } from "./picture/content.ts";

type Cell = string | number | null;
const result = (types: Record<string, string>, rows: Cell[][], more: object = {}) => ({
  status: "ok",
  columns: Object.entries(types).map(([name, type]) => ({ name, type })),
  rows,
  truncated: false,
  ...more,
});
const of = (
  blocks: readonly object[],
  queries: Record<string, unknown>,
  at = "2026-12-30T21:40:00Z",
) => pictureContent(blocks, { queries, timezone: "UTC", at } as unknown as ShownEvaluation, "en");
const chart = (more: object = {}) => ({
  id: "c",
  type: "chart",
  kind: "bar",
  title: "Distance",
  query: "q",
  x: "d",
  y: ["v"],
  ...more,
});
const stats = {
  id: "s",
  type: "stats",
  query: "n",
  items: [{ column: "a" }, { column: "b" }, { column: "c" }],
};
const numbers = result({ a: "integer", b: "integer", c: "integer" }, [[1, 2, 3]]);
const dated = (...rows: [string, number | null][]) => result({ d: "date", v: "decimal" }, rows);
const months = (year: number, n: number, v = 10): [string, number][] =>
  Array.from({ length: n }, (_, m) => [`${year}-${String(m + 1).padStart(2, "0")}-01`, v]);
const against = (rows: [string, number | null][], more: object = {}, at?: string) =>
  of([chart(more)], { q: dated(...rows) }, at).charts[0]?.lastYear;

describe("which layouts a page has", () => {
  const two = [chart(), chart({ id: "c2" })];
  const q = dated(["2026-12-01", 1], ["2026-12-02", 2]);
  const given = (blocks: readonly object[]) => {
    const { numbers: n, charts } = of(blocks, { q, n: numbers });
    return [layoutsFor(n, charts), firstLayout(n, charts)];
  };
  it("depend on its numbers and charts; one with neither has none", () => {
    expect(given([stats, ...two])).toEqual([["number", "overview"], "overview"]);
    expect(given([stats, chart()])).toEqual([["number"], "number"]);
    expect(given([stats])).toEqual([["number"], "number"]);
    expect(given(two)).toEqual([["overview"], "overview"]);
    expect(given([chart()])).toEqual([["overview"], "overview"]);
    expect(given([{ id: "t", type: "text", text: "Hello" }])).toEqual([[], undefined]);
  });
  it("do not begin with against last year", () => {
    const { numbers: n, charts } = of([stats, chart()], {
      n: numbers,
      q: dated(...months(2025, 12), ...months(2026, 12)),
    });
    expect(layoutsFor(n, charts)).toEqual(["number", "compare"]);
    expect(firstLayout(n, charts)).toBe("number");
  });
});

describe("what is left out", () => {
  const q = dated(["2026-12-01", 1], ["2026-12-02", 2]);
  it("hidden blocks, and results that are cut off or failed", () => {
    expect(of([chart({ hidden: true })], { q }).charts).toEqual([]);
    expect(of([chart()], { q: { ...q, truncated: true } }).charts).toEqual([]);
    expect(of([chart()], { q: { status: "error", code: "query_failed" } }).charts).toEqual([]);
    expect(of([stats], { n: { ...numbers, truncated: true } }).numbers).toEqual([]);
    expect(of([chart()], { q }).charts).toHaveLength(1);
  });
  it("series whose names need more than two lines, and rows or a ring of several series", () => {
    const names = (n: number, label: string) => ({
      kind: "line",
      y: Array.from({ length: n }, (_, i) => ({ column: "v", label: `${label} ${i}` })),
    });
    expect(of([chart(names(3, "Food"))], { q }).charts).toHaveLength(1);
    expect(of([chart(names(8, "A rather long name of a series"))], { q }).charts).toEqual([]);
    const texts = result({ d: "text", v: "decimal" }, [
      ["a", 1],
      ["b", 2],
    ]);
    for (const kind of ["hbar", "donut"]) {
      expect(of([chart({ kind })], { q: texts }).charts).toHaveLength(1);
      expect(of([chart({ kind, y: ["v", "v"] })], { q: texts }).charts).toEqual([]);
    }
  });
});

describe("against last year", () => {
  it("adds up the same months of both years, without the one that is not over", () => {
    const rows = [...months(2025, 12), ...months(2026, 12, 12)];
    expect(against(rows)).toMatchObject({
      year: 2026,
      from: "01-01",
      to: "11-01",
      monthly: true,
      percent: 20,
    });
    expect(against(rows)?.now.at(-1)?.[1]).toBe(132);
    expect(against(rows)?.before.at(-1)?.[1]).toBe(110);
    // Once the month is over it counts.
    expect(against(rows, {}, "2027-01-02T00:00:00Z")?.to).toBe("12-01");
  });
  it("by day it leaves out today, which is not over, by the time zone of the data", () => {
    const rows: [string, number][] = [2026, 2027].flatMap((y) =>
      Array.from({ length: 9 }, (_, i): [string, number] => [`${y}-01-0${i + 1}`, 10]),
    );
    const to = (at: string, timezone = "UTC") =>
      pictureContent(
        [chart()],
        { queries: { q: dated(...rows) }, timezone, at } as unknown as ShownEvaluation,
        "en",
      ).charts[0]?.lastYear;
    // The last bar is today's.
    expect(to("2027-01-09T12:00:00Z")).toMatchObject({ to: "01-08", percent: 0 });
    expect(to("2027-01-09T12:00:00Z")?.before.at(-1)?.[1]).toBe(80);
    // It is yesterday's.
    expect(to("2027-01-10T00:00:00Z")).toMatchObject({ to: "01-09", percent: 0 });
    // The same instant is another day elsewhere.
    expect(to("2027-01-10T00:00:00Z", "America/New_York")?.to).toBe("01-08");
    expect(to("2027-01-09T20:00:00Z", "Asia/Shanghai")?.to).toBe("01-09");
  });
  it("by day it goes up to the same day, and 29 February is a day of its own", () => {
    const got = against(
      [
        ["2027-01-01", 5],
        ["2027-02-28", 5],
        ["2027-03-01", 5],
        ["2027-12-31", 100],
        ["2028-01-01", 6],
        ["2028-02-29", 6],
        ["2028-03-01", 6],
      ],
      {},
      "2028-03-02T12:00:00Z",
    );
    expect(got).toMatchObject({ from: "01-01", to: "03-01", monthly: false, percent: 20 });
    expect(got?.before.at(-1)?.[1]).toBe(15);
  });
  it("is only for bars of one series over dates, with the year before from the same day on", () => {
    const rows = [...months(2025, 12), ...months(2026, 12)];
    expect(against(rows)).toBeDefined();
    expect(against(rows, { kind: "line" })).toBeUndefined();
    expect(against(rows, { y: ["v", { column: "v", label: "w" }] })).toBeUndefined();
    expect(against(months(2026, 12))).toBeUndefined();
    expect(against([...months(2025, 12).slice(3), ...months(2026, 12)])).toBeUndefined();
  });
  it("is not for bars of another length: they do not cover the same stretch of both years", () => {
    /** Bars from `from` on over two years, each `next` after the one before, 1 for each day in it. */
    const bars = (from: string, next: (d: Date) => void, until: string): [string, number][] => {
      const out: [string, number][] = [];
      for (let d = new Date(from); d < new Date(until); ) {
        const start = d.toISOString().slice(0, 10);
        const end = new Date(d);
        next(end);
        out.push([start, (+end - +d) / 86_400_000]);
        d = end;
      }
      return out;
    };
    const months = (n: number) => (d: Date) => d.setUTCMonth(d.getUTCMonth() + n);
    const days = (n: number) => (d: Date) => d.setUTCDate(d.getUTCDate() + n);
    const at = "2026-11-15T12:00:00Z";
    for (const n of [2, 3, 6])
      expect([n, against(bars("2025-01-01", months(n), at), {}, at)]).toEqual([n, undefined]);
    // From a Monday on, in a year pair where the weeks begin near enough to be compared.
    const week = "2025-02-04T12:00:00Z";
    expect(against(bars("2024-01-01", days(7), week), {}, week)).toBeUndefined();
    for (const n of [2, 10, 14])
      expect([n, against(bars("2025-01-01", days(n), at), {}, at)]).toEqual([n, undefined]);
    // A month from the 15th on is none of the calendar's.
    expect(against(bars("2025-01-15", months(1), at), {}, at)).toBeUndefined();
    // By day and by month it is there, and two years alike are 0% apart.
    expect(against(bars("2025-01-01", days(1), at), {}, at)).toMatchObject({
      monthly: false,
      percent: 0,
    });
    expect(against(bars("2025-01-01", months(1), at), {}, at)).toMatchObject({
      monthly: true,
      to: "10-01",
      percent: 0,
    });
    // Days and months without a bar do not matter.
    const some = bars("2025-01-01", days(1), at).filter((_, i) => i % 5 === 0 || i % 7 === 0);
    expect(against(some, {}, at)?.monthly).toBe(false);
    const most = bars("2025-01-01", months(1), at).filter(([d]) => !d.endsWith("-04-01"));
    expect(against(most, {}, at)?.monthly).toBe(true);
  });
  it("has no percentage with a value below zero or nothing in the year before", () => {
    const negative = [...months(2025, 12), ...months(2026, 12)].map(
      ([d, v], i): [string, number] => [d, i === 14 ? -v : v],
    );
    expect(against(negative)).toBeDefined();
    expect(against(negative)).not.toHaveProperty("percent");
    const none = against([...months(2025, 12, 0), ...months(2026, 12)]);
    expect(none).toBeDefined();
    expect(none).not.toHaveProperty("percent");
  });
});
