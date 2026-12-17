// The values a `sql` call works out for the date forms it reads (03-data-model/11-restricted-sql.md
// «Time»), with saveslot's own time zone arithmetic (../time/zone.ts): the start of a day in a
// zone, a local date-time there, saveslot_now() moved by calendar days. In America/New_York, whose
// clocks change at 02:00 local time: 2026-03-08 has 23 hours, 2026-11-01 has 25. Cases taken over
// from a reference implementation of the same issue, written to the rules this version keeps.

import { describe, expect, it } from "vitest";
import { callOf } from "./sql-values.ts";
import type { ReadWarning } from "./types.ts";

const NY = "America/New_York";
const callAt = (at: string) => callOf(at as never, () => null, [] as ReadWarning[]);
const call = callAt("2026-07-01T12:00:00.000Z");

describe("a day in a zone whose clocks change", () => {
  it("the day the clocks go forward runs 23 hours, the day they go back 25", () => {
    expect(call.dayBounds("2026-03-08", NY)).toEqual([
      "2026-03-08T05:00:00.000Z",
      "2026-03-09T04:00:00.000Z",
    ]);
    expect(call.dayBounds("2026-11-01", NY)).toEqual([
      "2026-11-01T04:00:00.000Z",
      "2026-11-02T05:00:00.000Z",
    ]);
  });
});

describe("a local date-time in a zone whose clocks change", () => {
  it("a time the clocks skip is read later by the length of the gap", () => {
    // 2026-03-08: 02:00 EST becomes 03:00 EDT; 02:30 and 02:15 do not exist.
    expect(call.local("2026-03-08 02:30", NY)).toBe("2026-03-08T07:30:00.000Z"); // 03:30 EDT
    expect(call.local("2026-03-08T02:15", NY)).toBe("2026-03-08T07:15:00.000Z"); // 03:15 EDT
  });

  it("a time that occurs twice is the earlier one", () => {
    // 2026-11-01: 02:00 EDT becomes 01:00 EST; 01:30 occurs at -04:00, then at -05:00.
    expect(call.local("2026-11-01 01:30", NY)).toBe("2026-11-01T05:30:00.000Z");
  });

  it("an ordinary time is the one instant it names", () => {
    expect(call.local("2026-07-01 09:00", NY)).toBe("2026-07-01T13:00:00.000Z");
  });
});

describe("saveslot_now() moved in a zone whose clocks change", () => {
  it("a day back keeps the wall-clock time across the change, then hours back exactly", () => {
    // 08:00 EDT on 2026-03-08 (the clocks went forward at 02:00 that day); a day back is 08:00 EST
    // on 2026-03-07, 23 hours earlier, then two hours back.
    const c = callAt("2026-03-08T12:00:00.000Z");
    expect(c.nowMoved([{ days: -1 }], NY)).toBe("2026-03-07T13:00:00.000Z");
    expect(c.nowMoved([{ days: -1 }, { hours: -2 }], NY)).toBe("2026-03-07T11:00:00.000Z");
  });
});
