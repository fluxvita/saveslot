import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bizPoint, recordMoment, taskOf } from "./params.ts";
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

describe("taskOf: one rule for a read's task", () => {
  const refused = (task: unknown) => {
    try {
      taskOf({ task } as never, "ctx");
      return undefined;
    } catch (e) {
      return (e as { detail?: unknown }).detail;
    }
  };

  it("the context's when not given; the given one when it is well formed", () => {
    expect(taskOf({} as never, "ctx")).toBe("ctx");
    expect(taskOf({ task: "weekly review" } as never, null)).toBe("weekly review");
    expect(taskOf({ task: "周报".repeat(128) } as never, null)).toBe("周报".repeat(128));
  });

  it.each([
    ["empty", ""],
    ["not a string", 7],
    ["a lone surrogate", "a\ud800"],
    ["over 256 characters", "x".repeat(257)],
    ["a control character", "weekly\u0007"],
    ["a line break", "weekly\nreview"],
    ["a C1 control character", "weekly\u0085"],
  ])("%s: malformed", (_, task) => {
    expect(refused(task)).toEqual({ reason: "malformed", param: "task" });
  });

  // Every read checks it here, so no read can keep a rule of its own that drifts (record_sql and
  // the lookup once took control characters the other reads refuse).
  it("no read checks a task of its own", () => {
    const dir = new URL("./", import.meta.url);
    const own = readdirSync(dir)
      .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && f !== "params.ts")
      .filter((f) => /get\(params, "task"\)/.test(readFileSync(new URL(f, dir), "utf8")));
    expect(own, "check a read's task with taskOf (read/params.ts)").toEqual([]);
  });
});

describe("recordMoment: a moment of record time without an offset, in the slot's time zone", () => {
  const read = (v: unknown, zone = "Asia/Shanghai") => {
    const warnings: ReadWarning[] = [];
    const ms = recordMoment(v, "as_of", zone, warnings);
    return { at: new Date(ms).toISOString(), warnings };
  };

  it("read in the zone and said; with an offset or Z, as written and not said", () => {
    expect(read("2026-11-03T21:05:00")).toEqual({
      at: "2026-11-03T13:05:00.000Z",
      warnings: [
        {
          code: "timezone_assumed",
          param: "as_of",
          timezone: "Asia/Shanghai",
          to: "2026-11-03T13:05:00.000Z",
        },
      ],
    });
    expect(read("2026-11-03T21:05:00+08:00")).toEqual({
      at: "2026-11-03T13:05:00.000Z",
      warnings: [],
    });
    expect(read("2026-11-03T13:05:00Z").warnings).toEqual([]);
  });

  it("a local time the zone skips or reads twice: said as writes say it", () => {
    expect(read("2026-03-29T02:30:00", "Europe/Paris")).toEqual({
      at: "2026-03-29T01:30:00.000Z",
      warnings: [
        {
          code: "timezone_assumed",
          param: "as_of",
          timezone: "Europe/Paris",
          to: "2026-03-29T01:30:00.000Z",
        },
        {
          code: "local_time_shifted",
          param: "as_of",
          from: "2026-03-29T02:30:00",
          to: "2026-03-29T01:30:00.000Z",
        },
      ],
    });
    expect(read("2026-10-25T02:30:00", "Europe/Paris").warnings.map((w) => w.code)).toEqual([
      "timezone_assumed",
      "local_time_ambiguous",
    ]);
  });

  it("a date alone, a zone in brackets or not a string: malformed", () => {
    for (const v of ["2026-11-03", "2026-11-03T21:05:00[Asia/Shanghai]", 41, "soon"]) {
      expect(() => read(v)).toThrow(expect.objectContaining({ code: "invalid_argument" }));
    }
  });
});
