// The response size of an evaluation (12-artifacts/03-evaluation §4) and the least interval of
// checks (§7): what is cut, and what is counted. Fictional data.

import type { QueryOutcome } from "@fluxvita/saveslot-contract";
import { describe, expect, it } from "vitest";
import { cutToSize } from "./evaluate.ts";
import { CheckIntervals } from "./interval.ts";

const ok = (rows: number, width: number): QueryOutcome => ({
  status: "ok",
  columns: [{ name: "x", type: "text" }],
  rows: Array.from({ length: rows }, (_, i) => [`${i}`.padEnd(width, "x")]),
});

describe("cutToSize", () => {
  it("under the limit: as it is", () => {
    const q = { a: ok(3, 10), b: ok(3, 10) };
    expect(cutToSize(q, 1_000_000)).toBe(q);
  });

  it("over it: rows cut from the later queries first, each one cut marked; the earlier kept whole", () => {
    const q = { a: ok(100, 1_000), b: ok(100, 1_000), c: { status: "skipped" } as QueryOutcome };
    const out = cutToSize(q, 64 * 1024 + 150 * 1_010);
    const a = out["a"] as Extract<QueryOutcome, { status: "ok" }>;
    const b = out["b"] as Extract<QueryOutcome, { status: "ok" }>;
    expect(a.rows).toHaveLength(100);
    expect(a.truncated).toBeUndefined();
    expect(b.rows.length).toBeLessThan(100);
    expect(b.rows.length).toBeGreaterThan(30);
    expect(b).toMatchObject({ truncated: true, truncated_by: "response_size" });
    expect(Buffer.byteLength(JSON.stringify(out)) + 64 * 1024).toBeLessThanOrEqual(
      64 * 1024 + 150 * 1_010,
    );
    expect(out["c"]).toEqual({ status: "skipped" });
  });

  it("far over it: the later query emptied, then the earlier one cut", () => {
    const q = { a: ok(100, 1_000), b: ok(100, 1_000) };
    const out = cutToSize(q, 64 * 1024 + 50 * 1_010);
    expect((out["b"] as { rows: unknown[] }).rows).toHaveLength(0);
    expect((out["a"] as { rows: unknown[] }).rows.length).toBeLessThan(100);
    expect(out["a"]).toMatchObject({ truncated_by: "response_size" });
  });
});

describe("CheckIntervals", () => {
  it("the same key within the interval: the seconds left; another key, or after it: free", () => {
    const c = new CheckIntervals(30_000);
    expect(c.take("k", 0)).toBeUndefined();
    expect(c.take("k", 10_000)).toBe(20);
    expect(c.take("k", 29_500)).toBe(1);
    expect(c.take("other", 10_000)).toBeUndefined();
    expect(c.take("k", 30_000)).toBeUndefined();
    // A check refused was not counted: the interval runs from the last one taken.
    expect(c.take("k", 45_000)).toBe(15);
  });
});
