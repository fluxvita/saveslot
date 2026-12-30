import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enoughSamples } from "./prop-coverage.fixture.ts";

beforeEach(() => vi.stubEnv("PROP_PATH", undefined));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const at = (runs: number) => ({ check: "stale writes", needs: 60, runs });

it("a check is made from the run count it needs on", () => {
  expect(enoughSamples(at(60))).toBe(true);
  expect(enoughSamples(at(61))).toBe(true);
});

it("a run with too few samples fails, naming the check, the count it needs and the one it had", () => {
  expect(() => enoughSamples(at(59))).toThrow(
    /Too few samples to check: stale writes\. It needs a run count of 60 .*this run had 59\./,
  );
});

it("a replay of one sample leaves the check out", () => {
  vi.stubEnv("PROP_PATH", "3:1");
  expect(enoughSamples(at(1))).toBe(false);
  expect(enoughSamples(at(60))).toBe(false);
});

it("a check that holds at one seed is left out at another, and says so", () => {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  for (const used of [undefined, 8]) {
    expect(enoughSamples({ ...at(60), seed: { at: 7, used } })).toBe(false);
    expect(log).toHaveBeenLastCalledWith("Not checked: stale writes. It holds at seed 7 only.");
  }
  expect(log).toHaveBeenCalledTimes(2);
  expect(enoughSamples({ ...at(60), seed: { at: 7, used: 7 } })).toBe(true);
  expect(() => enoughSamples({ ...at(59), seed: { at: 7, used: 7 } })).toThrow(/this run had 59/);
});
