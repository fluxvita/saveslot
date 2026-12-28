// Decisions on a field group whose writes repeat values with evidence of their own, on random short
// histories: a write often only corroborates one field of the group and is a candidate on the other.
// The kernel and the reference evaluator leave the same items after every operation and refuse the
// same decisions (01-objects «Execution semantics of each decision», 05-time «Intervals without a
// value»). The histories of `reference.prop.test.ts` seldom reach this. Fictional data.

import type { BizPoint } from "@fluxvita/saveslot-contract-core";
import { evaluateLog, type Op, type TableSchema } from "@fluxvita/saveslot-reference";
import { Hits, propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { describe, expect, it, onTestFailed } from "vitest";
import { type Decision, judged } from "./scenarios.fixture.ts";

const RUNS = propRuns(1000);
const SEED = process.env["PROP_SEED"] === undefined ? undefined : Number(process.env["PROP_SEED"]);
const PATH = process.env["PROP_PATH"];

const DAYS = ["10-01", "10-05", "10-10", "10-15", "10-20", "10-25"];
const point = (i: number) => ({ mode: "given" as const, value: `2026-${DAYS[i]}` as BizPoint });

interface Step {
  readonly fields: Readonly<Partial<Record<"f2" | "f3", string>>> | null;
  readonly from: number;
  readonly length: number | "open" | "next_change";
  readonly lag: number;
  readonly ack: boolean;
}
const value = fc.constantFrom("1", "2", "3");
const stepOf: fc.Arbitrary<Step> = fc.record({
  fields: fc.oneof(
    { weight: 3, arbitrary: fc.record({ f2: value, f3: value }) },
    { weight: 1, arbitrary: fc.record({ f2: value }) },
    { weight: 1, arbitrary: fc.record({ f3: value }) },
    { weight: 1, arbitrary: fc.constant(null) },
  ),
  from: fc.nat({ max: 4 }),
  length: fc.oneof(
    fc.integer({ min: 1, max: 3 }),
    fc.constantFrom("open" as const, "next_change" as const),
  ),
  lag: fc.nat({ max: 2 }),
  ack: fc.boolean(),
});
const decision: fc.Arbitrary<Decision> = fc.record({
  after: fc.nat(),
  pick: fc.nat(),
  kind: fc.constantFrom<Decision["kind"]>("take", "take", "take", "confirm", "previous", "undo"),
  flag: fc.nat({ max: 7 }),
  focus: fc.boolean(),
});

const opOf = (s: Step, i: number, isState: boolean): Op => {
  const op = (i + 2) * 10;
  const to =
    typeof s.length === "number"
      ? point(Math.min(s.from + s.length, DAYS.length - 1))
      : { mode: s.length };
  return {
    kind: s.fields === null ? "revoke" : "write",
    op,
    event: op + 1,
    seen: Math.max(10, op - 10 * (1 + s.lag)),
    ...(isState ? { valid: { from: point(s.from), to } } : {}),
    ...(s.fields === null
      ? {}
      : {
          fields: Object.fromEntries(
            Object.entries(s.fields).map(([f, v]) => [
              f,
              { value: v, sources: [`S${op}`], explicit: true },
            ]),
          ),
        }),
    ...(s.ack ? { acknowledge: ["overwrite"] } : {}),
  } as unknown as Op;
};

const itemOf = (x: {
  event: number;
  target: string;
  k: number;
  status: string;
  valid: unknown;
  content: { kind: string; value?: unknown };
}) =>
  JSON.stringify([
    x.event,
    x.target,
    x.k,
    x.status,
    x.valid,
    x.content.kind === "no_value" ? "noValue" : x.content.kind,
    x.content.value ?? null,
  ]);

describe("decisions on a group whose writes corroborate one field and change the other", () => {
  it.each([
    ["state", { kind: "state", required: ["f2"], groups: [["f2", "f3"]] }],
    ["event", { kind: "event", required: ["f2"], groups: [["f2", "f3"]] }],
  ] as [string, TableSchema][])("%s table: as the reference evaluator judges them", (_, schema) => {
    const isState = schema.kind === "state";
    // Told on any failure: fast-check tells it of a counterexample only, not of the counts below.
    const seed = SEED ?? Math.floor(Math.random() * 2 ** 31);
    onTestFailed(() => console.log(`${schema.kind} table: PROP_SEED=${seed}`));
    // About 4.5% of the samples hit on a state table and 2.6% on an event table.
    const hits = new Hits(0.005);
    let missing = 0;
    const first = opOf(
      { fields: { f2: "1", f3: "1" }, from: 0, length: "open", lag: 0, ack: false },
      -1,
      isState,
    );
    fc.assert(
      fc.property(
        fc.array(stepOf, { minLength: 2, maxLength: 5 }),
        fc.array(decision, { minLength: 1, maxLength: 3 }),
        hits.track((rest: Step[], decisions: Decision[]) => {
          const ops = [{ ...first, seen: 0 } as Op, ...rest.map((s, i) => opOf(s, i, isState))];
          const { steps, refused } = judged(schema, ops, decisions);
          const theirs = evaluateLog(
            schema,
            steps.map((x) => x.op),
          );
          const partly = new Set<number>();
          steps.forEach((x, i) => {
            const s = theirs.steps[i];
            expect({ op: x.op.op, refused: s?.refused }).toEqual({ op: x.op.op, refused: false });
            const proposals = new Set(
              x.state.records.flatMap((r) =>
                r.kind === "undo" && r.status === "awaiting" ? [r.event] : [],
              ),
            );
            const mine = x.state.items.filter((y) => !proposals.has(y.event));
            expect({ op: x.op.op, items: mine.map(itemOf).sort() }).toEqual({
              op: x.op.op,
              items: (s?.state.items ?? []).map((y) => itemOf(y as never)).sort(),
            });
            for (const y of mine)
              if (
                y.status === "corroborated" &&
                mine.some((z) => z.event === y.event && z.status === "candidate")
              )
                partly.add(y.event);
            if (x.op.kind === "resolve" && x.op.take !== undefined && partly.has(x.op.take))
              hits.hit();
          });
          for (const r of refused) {
            if (r.op.kind !== "resolve" && r.op.kind !== "confirm") continue;
            const why = evaluateLog(schema, [...r.before, r.op]).steps.at(-1)?.rejected;
            const gap = why === "missing_required" || why === "required_in_gap";
            expect({ op: r.op.op, reason: r.reason }).toEqual({
              op: r.op.op,
              reason: gap ? "validation_failed" : why,
            });
            if (gap) missing++;
          }
        }),
      ),
      {
        numRuns: RUNS,
        seed,
        ...(PATH ? { path: PATH, endOnFailure: true } : {}),
      },
    );
    hits.check();
    if (process.env["JUDGE_STATS"]) console.log(schema.kind, { missing });
    // Only a state table has days without a value. How many samples come to a required field left
    // out there is by chance, none at times; the fixed cases of both reasons are in
    // decision-gaps.test.ts.
    if (!isState) expect(missing).toBe(0);
  });
});
