import { describe, expect, it } from "vitest";
import { bizPoint } from "./params.ts";
import type { ReadWarning } from "./types.ts";

describe("bizPoint: a local time its zone skips or reads twice (04-contract-types §1.3)", () => {
  // Europe/Paris: 2026-03-29 02:30 does not exist; 2026-10-25 02:30 occurs twice.
  const point = (v: string, g: "date" | "instant", zone = "Europe/Paris") => {
    const warnings: ReadWarning[] = [];
    const value = bizPoint(v, "valid_at", g, zone, warnings);
    return { value, warnings };
  };
  const tz = { code: "timezone_assumed", param: "valid_at", timezone: "Europe/Paris" };

  it("an instant point: the instant taken", () => {
    expect(point("2026-03-29T02:30:00", "instant")).toEqual({
      value: "2026-03-29T01:30:00.000Z",
      warnings: [
        tz,
        {
          code: "local_time_shifted",
          param: "valid_at",
          from: "2026-03-29T02:30:00",
          to: "2026-03-29T01:30:00.000Z",
        },
      ],
    });
    expect(point("2026-10-25T02:30:00", "instant")).toEqual({
      value: "2026-10-25T00:30:00.000Z",
      warnings: [
        tz,
        {
          code: "local_time_ambiguous",
          param: "valid_at",
          from: "2026-10-25T02:30:00",
          to: "2026-10-25T00:30:00.000Z",
        },
      ],
    });
    expect(point("2026-10-25T02:30:00+01:00", "instant").warnings).toEqual([]);
    expect(point("2026-10-25T04:30:00", "instant").warnings).toEqual([tz]);
  });

  it("a day point: only a shift that changes the day", () => {
    const codes = (v: string, zone?: string) => point(v, "date", zone).warnings.map((w) => w.code);
    expect(codes("2026-10-25T02:30:00")).toEqual(["timezone_assumed", "time_truncated"]);
    expect(codes("2026-03-29T02:30:00")).toEqual(["timezone_assumed", "time_truncated"]);
    // Pacific/Apia skipped 2011-12-30 whole: its noon is read on the 31st.
    expect(point("2011-12-30T12:00:00", "date", "Pacific/Apia").warnings).toContainEqual({
      code: "local_time_shifted",
      param: "valid_at",
      from: "2011-12-30T12:00:00",
      to: "2011-12-31",
    });
  });
});
