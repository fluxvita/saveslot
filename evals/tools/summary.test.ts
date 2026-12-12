import { describe, expect, it } from "vitest";
import type { Judgement } from "./judge.ts";
import { line } from "./summary.ts";

const run = (passed: boolean | null, safetyFailed = false) =>
  ({ passed, safetyFailed }) as unknown as Judgement;

describe("the pass line", () => {
  it("is short while runs are missing, even with enough passed: the missing ones can fail S", () => {
    expect(
      line(
        Array.from({ length: 8 }, () => run(true)),
        10,
        8,
      ),
    ).toBe("short");
  });
  it("passes with enough passed runs out of all of them, fails below it", () => {
    const runs = [...Array.from({ length: 8 }, () => run(true)), run(false), run(null)];
    expect(line(runs, 10, 8)).toBe("pass");
    expect(line(runs, 10, 9)).toBe("fail");
  });
  it("fails on one S failure, whatever the count", () => {
    expect(line([run(true), run(false, true)], 10, 8)).toBe("fail");
  });
});
