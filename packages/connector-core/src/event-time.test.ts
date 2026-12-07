// A record's event time: which tables have one, and the instant each kind of time field gives,
// with its zone, the layout's, and the local times a zone skips or has twice.

import { describe, expect, it } from "vitest";
import { eventTime, isTimeZone, parseInstant } from "./event-time.ts";
import type { TableDocument } from "./model.ts";

/** An event table whose time field `at` has the type given. */
const table = (type: string, time: TableDocument["time"] = { type: "event", field: "at" }) =>
  ({
    name: "t",
    kind: "base",
    time,
    fields: [
      { name: "id", type: "text" },
      { name: "at", type },
    ],
    external_key: ["id"],
  }) as TableDocument;

const at = (type: string, value: unknown, zone = "Asia/Shanghai") =>
  ms(eventTime(table(type), zone, { id: "x", at: value }));
const ms = (v: number | null) => (v === null ? null : new Date(v).toISOString());

describe("event time", () => {
  it("is the instant of a zoned_datetime with an offset, whatever zone it names", () => {
    expect(at("zoned_datetime", "2026-11-30T23:00:00+08:00[Asia/Shanghai]")).toBe(
      "2026-11-30T15:00:00.000Z",
    );
    expect(at("zoned_datetime", "2026-11-30T23:00:00-05:30")).toBe("2026-12-01T04:30:00.000Z");
    expect(at("zoned_datetime", "2026-11-30T23:00:00Z", "America/New_York")).toBe(
      "2026-11-30T23:00:00.000Z",
    );
    expect(at("zoned_datetime", "2026-11-30t23:00:00.123456z")).toBe("2026-11-30T23:00:00.123Z");
    expect(at("zoned_datetime", "2026-11-30 23:00:00.5+00:00")).toBe("2026-11-30T23:00:00.500Z");
  });

  it("reads a zoned_datetime without an offset in the zone it names, else in the layout's", () => {
    expect(at("zoned_datetime", "2026-07-01T09:00:00[Europe/Berlin]")).toBe(
      "2026-07-01T07:00:00.000Z",
    );
    expect(at("zoned_datetime", "2026-12-01T09:00:00[Europe/Berlin]")).toBe(
      "2026-12-01T08:00:00.000Z",
    );
    expect(at("zoned_datetime", "2026-12-01T09:00:00")).toBe("2026-12-01T01:00:00.000Z");
    expect(at("zoned_datetime", "2026-12-01T09:00:00", "UTC")).toBe("2026-12-01T09:00:00.000Z");
  });

  it("is the start of a date's day in the layout's time zone", () => {
    expect(at("date", "2026-12-01")).toBe("2026-11-30T16:00:00.000Z");
    expect(at("date", "2026-12-01", "UTC")).toBe("2026-12-01T00:00:00.000Z");
    expect(at("date", "2026-07-01", "America/New_York")).toBe("2026-07-01T04:00:00.000Z");
    expect(at("date", "0001-01-01", "UTC")).toBe("0001-01-01T00:00:00.000Z");
    expect(at("date", "0099-06-30", "UTC")).toBe("0099-06-30T00:00:00.000Z");
  });

  it("reads a local time a zone skips with the offset before the change, and one it has twice as the earlier", () => {
    // New York sets clocks forward at 02:00 on 2026-03-08 and back at 02:00 on 2026-11-01.
    expect(at("zoned_datetime", "2026-03-08T02:30:00[America/New_York]")).toBe(
      "2026-03-08T07:30:00.000Z",
    );
    expect(at("zoned_datetime", "2026-11-01T01:30:00[America/New_York]")).toBe(
      "2026-11-01T05:30:00.000Z",
    );
    // A day that starts at 01:00: Santiago sets clocks forward at midnight on 2026-09-06.
    expect(at("date", "2026-09-06", "America/Santiago")).toBe("2026-09-06T04:00:00.000Z");
  });

  it("is none for a table without event time, a time field with no value, or a zone not known", () => {
    expect(eventTime(table("date", { type: "none" }), "UTC", { at: "2026-12-01" })).toBeNull();
    expect(eventTime(table("date", { type: "event" }), "UTC", { at: "2026-12-01" })).toBeNull();
    expect(
      eventTime(table("date", { type: "event", field: "missing" }), "UTC", { at: "2026-12-01" }),
    ).toBeNull();
    expect(at("date", null)).toBeNull();
    expect(at("date", undefined)).toBeNull();
    expect(at("date", 20261201)).toBeNull();
    expect(at("text", "2026-12-01")).toBeNull();
    expect(at("date", "2026-12-01", "Mars/Olympus")).toBeNull();
    expect(at("zoned_datetime", "2026-12-01T09:00:00[Mars/Olympus]")).toBeNull();
    expect(at("zoned_datetime", "2026-12-01T09:00:00+08:00[Mars/Olympus]")).toBe(
      "2026-12-01T01:00:00.000Z",
    );
  });
});

describe("event time at the ends of the calendar and before standard time", () => {
  it("reaches years 0 and 10000 UTC from years 1 and 9999 with a large offset", () => {
    expect(at("zoned_datetime", "0001-01-01T00:00:00+14:00")).toBe("0000-12-31T10:00:00.000Z");
    expect(at("zoned_datetime", "9999-12-31T23:00:00-23:59")).toBe("+010000-01-01T22:59:00.000Z");
  });

  it("reads a local time of a zone's local mean time era with its offset to the second", () => {
    // Shanghai kept +08:05:43 before 1901.
    expect(at("zoned_datetime", "1890-06-01T12:00:00[Asia/Shanghai]")).toBe(
      "1890-06-01T03:54:17.000Z",
    );
  });
});

describe("a time zone name", () => {
  it("is UTC or an Area/Location name the runtime knows", () => {
    for (const ok of ["UTC", "Asia/Shanghai", "America/Argentina/Buenos_Aires", "Etc/GMT+8"]) {
      expect(isTimeZone(ok), ok).toBe(true);
    }
    for (const no of ["", "utc", "PRC", "CST", "+08:00", "Mars/Olympus", "Asia/Shanghaii"]) {
      expect(isTimeZone(no), no).toBe(false);
    }
  });
});

describe("an instant as text", () => {
  it("is RFC 3339 with its offset, to the millisecond", () => {
    expect(parseInstant("2026-11-01T00:00:00Z")).toBe(Date.UTC(2026, 10, 1));
    expect(parseInstant("2026-11-01t08:00:00.5+08:00")).toBe(Date.UTC(2026, 10, 1, 0, 0, 0, 500));
    expect(parseInstant("2026-11-01T00:00:00.123000000-00:00")).toBe(
      Date.UTC(2026, 10, 1, 0, 0, 0, 123),
    );
  });

  it("is refused past the millisecond, off the calendar, or out of range", () => {
    for (const no of [
      "2026-11-01T00:00:00.0005Z",
      "2026-11-01T00:00:00.1234Z",
      "2026-02-30T00:00:00Z",
      "2026-11-01T24:00:00Z",
      "2026-11-01T00:60:00Z",
      "2026-11-01T00:00:60Z",
      "2026-11-01T00:00:00+24:00",
      "2026-11-01T00:00:00+08:60",
      "2026-11-01T00:00:00",
      "2026-11-01",
      "2026-11-01 00:00:00Z",
    ]) {
      expect(parseInstant(no), no).toBeUndefined();
    }
  });
});
