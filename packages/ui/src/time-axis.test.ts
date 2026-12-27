// Where a chart puts dates and instants, by 12-artifacts/02-blocks «Dates are placed by their real
// distance».

import { describe, expect, it } from "vitest";
import {
  inOrderOfTime,
  instantTicks,
  standsAlone,
  timeKind,
  timePlace,
  timeRange,
  withRoom,
} from "./blocks/time-axis.ts";

const DAY = 86_400_000;
const at = (text: string) => Date.parse(text);
const dates = (...d: (string | null)[]) =>
  inOrderOfTime(
    d.map((date, i) => ({ date, i })),
    "date",
    "date",
  );
const ticks = (zone: string | undefined, ...places: string[]) =>
  instantTicks(places.map(at), zone).map((t) => new Date(t.at).toISOString().slice(0, 16));

describe("dates", () => {
  it("are apart by the days between them, across a change of clocks too", () => {
    const { places } = dates("2026-03-28", "2026-03-29", "2026-03-30", "2026-04-03");
    expect(places.slice(1).map((p, i) => (p - (places[i] ?? 0)) / DAY)).toEqual([1, 1, 4]);
  });

  it("are put in order; rows of one date keep theirs, and those without a date are counted", () => {
    const timed = dates("2026-12-03", null, "2026-12-01", "2026-12-03", "2026-12-02", "");
    expect(timed.rows.map((r) => r["i"])).toEqual([2, 4, 0, 3]);
    expect(timed).toMatchObject({ undated: 2, sameTime: true, smallestGap: DAY, regular: false });
  });

  it("know whether their steps are all the same", () => {
    expect(dates("2026-12-01", "2026-12-08", "2026-12-15")).toMatchObject({
      sameTime: false,
      smallestGap: 7 * DAY,
      regular: true,
    });
    expect(dates("2026-01-01", "2026-02-01", "2026-03-01").regular).toBe(false);
    expect(dates("2026-01-01")).toMatchObject({ sameTime: false, smallestGap: 0, regular: true });
    expect(dates(null).rows).toEqual([]);
  });

  it("a single date is in the middle; bars at the ends have their room", () => {
    const one = dates("2026-12-01");
    const { min, max } = timeRange(one, true);
    expect((min + max) / 2).toBe(one.places[0]);
    const two = timeRange(dates("2026-12-01", "2026-12-03"), true);
    expect([two.min, two.max]).toEqual([at("2026-11-30"), at("2026-12-04")]);
  });
});

describe("the kind of the horizontal axis", () => {
  it("is the column's type, or without one what the values are", () => {
    const col = (type: "date" | "zoned_datetime" | "text") => ({ name: "x", type });
    expect(timeKind(col("date"), [])).toBe("date");
    expect(timeKind(col("zoned_datetime"), [])).toBe("instant");
    expect(timeKind(col("text"), ["2026-12-01"])).toBeUndefined();
    expect(timeKind(undefined, ["2026-12-01", null])).toBe("date");
    expect(timeKind(undefined, ["2026-12-01T10:00:00Z"])).toBe("instant");
    expect(timeKind(undefined, ["2026-12-01", "Total"])).toBeUndefined();
    expect(timeKind(undefined, [null])).toBeUndefined();
  });

  it("an instant is placed by the time that passes", () => {
    expect(timePlace("2026-12-01T10:00:00+08:00", "instant")).toBe(at("2026-12-01T02:00:00Z"));
    expect(timePlace(null, "instant")).toBeNaN();
  });
});

describe("the ticks of instants", () => {
  it("are midnights in the time zone", () => {
    expect(ticks("Asia/Shanghai", "2026-12-01T03:00Z", "2026-12-06T03:00Z")).toEqual([
      "2026-12-01T16:00",
      "2026-12-02T16:00",
      "2026-12-03T16:00",
      "2026-12-04T16:00",
      "2026-12-05T16:00",
    ]);
  });

  it("are whole hours in the time zone, one half an hour off UTC too", () => {
    expect(ticks("Asia/Kolkata", "2026-12-01T03:10Z", "2026-12-01T05:40Z")).toEqual([
      "2026-12-01T03:30",
      "2026-12-01T04:30",
      "2026-12-01T05:30",
    ]);
  });

  it("are the instants of the data where there is no whole hour between them", () => {
    expect(ticks("UTC", "2026-12-01T03:10Z", "2026-12-01T03:20Z", "2026-12-01T03:20Z")).toEqual([
      "2026-12-01T03:10",
      "2026-12-01T03:20",
    ]);
    expect(ticks("UTC", "2026-12-01T03:10Z")).toEqual(["2026-12-01T03:10"]);
  });

  it("stay at midnight over a change of clocks, and leave out a midnight that is skipped", () => {
    expect(ticks("Europe/Paris", "2026-03-27T12:00Z", "2026-04-01T00:00Z")).toEqual([
      "2026-03-27T23:00",
      "2026-03-28T23:00",
      "2026-03-29T22:00",
      "2026-03-30T22:00",
      "2026-03-31T22:00",
    ]);
    // Clocks in Beirut go from 0:00 to 1:00 on 29 March 2026.
    expect(ticks("Asia/Beirut", "2026-03-27T12:00Z", "2026-04-01T12:00Z")).toEqual([
      "2026-03-27T22:00",
      "2026-03-29T21:00",
      "2026-03-30T21:00",
      "2026-03-31T21:00",
    ]);
  });

  it("are first days of months and of years over a long time, never many", () => {
    expect(ticks("UTC", "2026-01-15T00:00Z", "2026-06-15T00:00Z")).toEqual([
      "2026-02-01T00:00",
      "2026-03-01T00:00",
      "2026-04-01T00:00",
      "2026-05-01T00:00",
      "2026-06-01T00:00",
    ]);
    const years = ticks("UTC", "1990-05-01T00:00Z", "2026-05-01T00:00Z");
    expect(years.every((t) => t.endsWith("-01-01T00:00"))).toBe(true);
    expect(years.length).toBeGreaterThan(3);
    expect(years.length).toBeLessThan(10);
  });
});

it("ticks without room for their label are left out, from the first on", () => {
  expect(withRoom([0, 1, 2, 5, 6, 7, 8], () => 2)).toEqual([0, 2, 5, 7]);
  expect(withRoom([0, 0, 3], () => 1)).toEqual([0, 3]);
  expect(withRoom([], () => 1)).toEqual([]);
});

it("a point stands alone where no line reaches it, at the ends too", () => {
  const v = [1, null, "2", null, 3, 4, null, 5];
  expect(v.map((_, i) => standsAlone(v, i))).toEqual([
    true,
    false,
    true,
    false,
    false,
    false,
    false,
    true,
  ]);
});
