import { readFileSync } from "node:fs";
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PROP_TIME } from "./doc-tests.ts";
import { deadlineOf, holdTo, limitAt } from "./prop-deadline.ts";

describe("a property's time limit in CI", () => {
  const before = fc.readConfigureGlobal();
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    fc.configureGlobal({ interruptAfterTimeLimit: 1_100_000 });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    fc.configureGlobal(before ?? {});
  });
  /** What a property of 60 runs of 20 ms each says when it fails; undefined when it passes. */
  const saying = (holds = true, numRuns = 60) =>
    fc
      .assert(
        fc.asyncProperty(fc.nat(), async () => {
          await new Promise((r) => setTimeout(r, 20));
          return holds;
        }),
        { seed: 42, numRuns },
      )
      .then(
        () => undefined,
        (e: Error) => e.message,
      );

  it("is its own, or what is left when that is less; none when next to nothing is left", () => {
    expect(limitAt(550_000, 2_000_000, 1_000_000)).toBe(550_000);
    expect(limitAt(550_000, 1_300_000, 1_000_000)).toBe(300_000);
    expect(limitAt(undefined, 1_300_000, 1_000_000)).toBe(300_000);
    expect(limitAt(550_000, 1_010_000, 1_000_000)).toBe(0);
    expect(limitAt(550_000, 900_000, 1_000_000)).toBe(0);
  });

  it("stopped for time: a failure, with how many runs it made, its seed and no counterexample", async () => {
    // A file's own limit, short, so that the test does not wait: a deadline stops it the same way.
    fc.configureGlobal({ interruptAfterTimeLimit: 200 });
    holdTo(fc, Date.now() + 60_000);
    const said = await saying();
    expect(said).toMatch(/^Property interrupted after [1-9]\d* tests\n\{ seed: 42 \}/);
    expect(said).not.toContain("Counterexample");
  });

  it("the deadline near or past: a failure before the first run, with its seed", async () => {
    for (const left of [10_000, -1]) {
      holdTo(fc, Date.now() + left);
      expect(await saying()).toMatch(/^Property interrupted after 0 tests\n\{ seed: 42 \}/);
      fc.configureGlobal({ interruptAfterTimeLimit: 1_100_000 });
    }
  });

  it("worked out at each assert, not once: a second one after the deadline is stopped", async () => {
    const now = vi.spyOn(Date, "now");
    now.mockReturnValue(1_000_000);
    holdTo(fc, 1_100_000);
    expect(await saying(true, 2)).toBeUndefined();
    now.mockReturnValue(1_100_000);
    expect(await saying(true, 2)).toMatch(/^Property interrupted after 0 tests/);
  });

  it("a counterexample is told as one, with its seed and path", async () => {
    holdTo(fc, Date.now() + 60_000);
    expect(await saying(false)).toMatch(
      /^Property failed after 1 tests\n\{ seed: 42, path: "[\d:]+".*\}\nCounterexample: /,
    );
  });

  it("no deadline, or one that is no time: none", () => {
    for (const none of [undefined, "", "soon", "12"]) expect(deadlineOf(none)).toBeUndefined();
    expect(deadlineOf("1766700000000")).toBe(1_766_700_000_000);
  });

  it("comes at least 5 minutes before the job's own timeout", () => {
    const ci = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
    const job = ci.slice(ci.indexOf("\n  check-prop-shard:"));
    const minutes = Number(/timeout-minutes: (\d+)/.exec(job)?.[1]);
    expect(minutes * 60_000 - PROP_TIME).toBeGreaterThanOrEqual(5 * 60_000);
  });
});
