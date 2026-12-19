// An Artifact query's display names (03-data-model/11 «Output columns and their fields»; decision
// record `display-labels` §5): its outcome gives each column's `label`, and what its blocks bind
// to, its binding errors name and its insights' baselines hash have none, so that changing a
// display name changes no binding and no baseline. Through `evaluateQueries`, the read itself
// stood in for by a result whose first column has one.

import { describe, expect, it, vi } from "vitest";

vi.mock("@fluxvita/saveslot-kernel", async (actual) => ({
  ...(await actual<Record<string, unknown>>()),
  sql: vi.fn(async () => ({
    sv: { fitness: 2 },
    columns: [
      { name: "distance", type: "decimal", label: { en: "Distance", "zh-CN": "距离" } },
      { name: "day", type: "date" },
    ],
    rows: [["5.2", "2026-12-01"]],
  })),
}));

const { evaluateQueries } = await import("./evaluate.ts");
const { resultsValue } = await import("./hashes.ts");

describe("an Artifact query's display names", () => {
  it("in the outcome; not in what blocks bind to, nor in what a baseline hashes", async () => {
    const r = await evaluateQueries({
      store: {} as never,
      ctx: {} as never,
      spec: {
        spec_version: 1,
        queries: { runs: { sql: "SELECT distance, day FROM runs" } },
      } as never,
      params: {},
      origin: { artifact: "ar_1", rev: 1 },
      budgetMs: 60_000,
    });
    const outcome = r.queries["runs"] as { status: string; columns: unknown[] };
    expect(outcome.status).toBe("ok");
    expect(outcome.columns).toEqual([
      { name: "distance", type: "decimal", label: { en: "Distance", "zh-CN": "距离" } },
      { name: "day", type: "date" },
    ]);
    expect(r.results.get("runs")?.columns).toEqual([
      { name: "distance", type: "decimal" },
      { name: "day", type: "date" },
    ]);
    expect(JSON.stringify(resultsValue(["runs"], r.results))).not.toContain("label");
  });
});
