// The response size of an evaluation (12-artifacts/03-evaluation §4) and the least interval of
// checks (§7): what is cut, and what is counted. Fictional data.

import type { QueryOutcome } from "@fluxvita/saveslot-contract";
import { ReadError } from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";
import { boundColumns, columnsOf, cutToSize, failureOf } from "./evaluate.ts";
import { CheckIntervals } from "./interval.ts";
import { readsOnlyTheLog } from "./reads.ts";

const ok = (rows: number, width: number): QueryOutcome => ({
  status: "ok",
  columns: [{ name: "x", type: "text" }],
  rows: Array.from({ length: rows }, (_, i) => [`${i}`.padEnd(width, "x")]),
});

describe("cutToSize", () => {
  it("marks an empty result truncated when linked metadata alone exceeds the budget", () => {
    const a: QueryOutcome = {
      status: "ok",
      rows: [],
      columns: [],
      linked: [
        {
          table: "watch.steps",
          filtered: Array.from({ length: 20 }, () => ({ reason: "🌙".repeat(32) })),
        },
      ],
    };
    const out = cutToSize({ a }, 64 * 1024 + 512);
    expect(Buffer.byteLength(JSON.stringify(out))).toBeLessThanOrEqual(512);
    expect(out["a"]).toMatchObject({ rows: [], truncated: true, truncated_by: "response_size" });
    expect(a.linked?.[0]?.filtered).toHaveLength(20);
  });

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

describe("readsOnlyTheLog", () => {
  const base = (id: string) => ({ id, kind: "base" }) as never;
  const linked = (id: string) => ({ id, kind: "linked" }) as never;
  const derived = (id: string, on: string[], time = "none") =>
    ({
      id,
      kind: "derived",
      rule: { time_dependency: time, depends_on: on.map((table) => ({ table, field: "f1" })) },
    }) as never;
  const tables = [
    base("t1"),
    linked("t2"),
    derived("t3", ["t1"]),
    derived("t4", ["t2"]),
    derived("t5", ["t1"], "now"),
    derived("t6", ["t4"]),
    derived("t7", ["t8"]),
    derived("t8", ["t7"]),
  ];

  it.each([
    ["a base table", ["t1"], true],
    ["a derived table over base tables", ["t3", "t1"], true],
    ["a linked table", ["t2"], false],
    ["a derived table over a linked one", ["t4"], false],
    ["a derived table over that one", ["t6"], false],
    ["a derived table on the clock", ["t5"], false],
    ["a table not among them", ["t9"], false],
    ["rules depending on each other, over nothing else", ["t7"], true],
  ])("%s", (_n, read, ok) => {
    expect(readsOnlyTheLog(tables, read)).toBe(ok);
  });
});

describe("failureOf", () => {
  it("says what the read says of the SQL, and the fix", () => {
    const e = new ReadError("sql_rejected", "concat(): not determined", {
      reason: "function",
      line: 1,
      suggestion: "join text with ||",
    });
    expect(failureOf(e)).toEqual({
      code: "sql_rejected",
      reason: "function",
      line: 1,
      message: "concat(): not determined",
      suggestion: "join text with ||",
    });
  });

  it("gives no words of a timeout, nor of a fault of our own, as `sql` gives none", () => {
    expect(failureOf(new ReadError("sql_timeout", "over 5 s"))).toEqual({ code: "sql_timeout" });
    const role = "restricted SQL would run with another role";
    expect(failureOf(new ReadError("internal", role))).toEqual({ code: "internal" });
    expect(failureOf(new ReadError("internal", role, { reason: "inconsistent" }))).toEqual({
      code: "internal",
      reason: "inconsistent",
    });
    // Told by `sql` too, as `not_in_this_version`.
    expect(
      failureOf(new ReadError("internal", "a path not built yet", { reason: "not_implemented" })),
    ).toMatchObject({ message: "a path not built yet" });
  });
});

describe("columnsOf (12-artifacts/03-evaluation, QueryOutcome.columns)", () => {
  it("gives a field's display name where the read gives one, and nothing where it does not", () => {
    const r = {
      columns: [
        { name: "distance", type: "decimal", label: { en: "Distance" } },
        { name: "km", type: "quantity", unit: "km" },
      ],
    } as unknown as Parameters<typeof columnsOf>[0];
    expect(columnsOf(r)).toEqual([
      { name: "distance", type: "decimal", label: { en: "Distance" } },
      { name: "km", type: "quantity", unit: "km" },
    ]);
  });
});

describe("boundColumns", () => {
  it("what a block binds to and a binding error names: no display name", () => {
    expect(
      boundColumns([
        { name: "distance", type: "decimal", label: { en: "Distance" } },
        { name: "km", type: "quantity", unit: "km" },
      ]),
    ).toEqual([
      { name: "distance", type: "decimal" },
      { name: "km", type: "quantity", unit: "km" },
    ]);
  });
});
