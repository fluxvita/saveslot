// Review probe: as zz-lr-a's Z shapes, but the deletion cancelled is of the staying candidate itself (X), of its
// competitor, of the decision's words, or of another candidate: two deletions only, no __origin.
import { appendFileSync, writeFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { type Any, type Case, close, compare, open } from "./zz-lr-harness.ts";
vi.setConfig({ testTimeout: 1_500_000, hookTimeout: 300_000 });
beforeAll(open); afterAll(close);
const OUT = process.env["OUT11"] ?? "/tmp/shapes.txt";
const C = { w: "C", from: "2026-10-01" };
const W = (w: string, from: string, to?: string, more: Any = {}) => ({ w, from, ...(to ? { to } : {}), ...more });
const SH: [string, Any[]][] = [
  ["T55", [C, W("A", "2026-10-20", "2026-12-10"), W("D", "2026-11-05", "2026-11-20"), W("X", "2026-10-20", undefined, { seen: "A" })]],
  ["T55 without D", [C, W("A", "2026-10-20", "2026-12-10"), W("X", "2026-10-25", undefined, { seen: "C" })]],
  ["Z1 correct without dates", [C, W("A", "2026-10-15", "2026-11-20"), W("D", "2026-11-01", "2026-11-15"), { w: "X", intent: "correct", seen: "A" }]],
  ["Z2 next change at A's start", [C, W("A", "2026-11-20"), W("D", "2026-10-20", "2026-11-01"), W("X", "2026-10-15", undefined, { seen: "A" })]],
  ["Z3 another candidate", [C, W("A", "2026-11-20"), W("D", "2026-10-20", "2026-11-01"), W("X", "2026-10-15", undefined, { seen: "A" }), W("Y", "2026-10-22", "2026-10-28", { seen: "A" })]],
  ["Z0 control, X's own dates", [C, W("A", "2026-10-15", "2026-11-20"), W("X", "2026-10-10", "2026-12-01", { seen: "C" })]],
];
const cases: Case[] = [];
for (const [n, steps] of SH) for (const how of ["keep_effective", "take_previous", "take_candidate"]) {
  const has = (l: string) => steps.some((z) => z.w === l);
  for (const a of has("D") ? [["A"], ["A", "D"]] : [["A"]])
    for (const b of [["X"], ["R"], ...(has("D") && a.length === 1 ? [["D"]] : []), ...(has("Y") ? [["Y"], ["X", "Y"]] : [])])
      for (const back of [false, true]) {
        const dels = [["A", a], ["B", b]] as [string, string[]][];
        cases.push({ name: `${n}, ${how}, A=${a} B=${b}${back ? " [B then A]" : " [A then B]"}`, steps: [...steps, { r: how, c: 0, as: "R" }], dels: back ? dels.reverse() : dels, orders: [["cB", "xA"], ["xA", "cB"]] });
      }
}
it("shapes", async () => {
  writeFileSync(OUT, ""); const sum: Any = {};
  for (let i = 0; i < cases.length; i += 20) {
    for (const [k, v] of Object.entries(await compare(cases.slice(i, i + 20), OUT, true))) sum[k] = (sum[k] ?? 0) + (v as number);
    console.log(`${i} ${JSON.stringify(sum)}`);
  }
  appendFileSync(OUT, `\nEND ${cases.length} ${JSON.stringify(sum)}\n`); expect(cases.length).toBeGreaterThan(0);
});
