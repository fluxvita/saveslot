// On event and timeless tables a revoke no longer counts after a restoration of existence that is
// in effect (03-deletion «Replay rules», the value of a field), also for what a revert writes back:
// the value from before the revoke, judged by the kernel and by the reference evaluator.

import { evaluateLog, itemsOf, type Op } from "@fluxvita/saveslot-reference";
import { expect, it } from "vitest";
import { judged } from "./scenarios.fixture.ts";

it.each(["event", "timeless"] as const)(
  "%s table: the undo of a write made after a taken candidate restored the row goes back below the revoke",
  (kind) => {
    const schema = { kind, required: ["f2"] } as never;
    const ops = [
      {
        kind: "write",
        op: 10,
        event: 11,
        seen: 0,
        fields: { f2: { value: "1", sources: ["S1"] }, f3: { value: "a", sources: ["S1"] } },
      },
      { kind: "revoke", op: 20, event: 21, seen: 10 },
      {
        kind: "write",
        op: 30,
        event: 31,
        seen: 10,
        fields: { f2: { value: "2", sources: ["S3"] } },
      },
      {
        kind: "resolve",
        op: 40,
        event: 41,
        decision: "take_candidate",
        candidates: [31],
        unit: "existence",
        take: 31,
      },
      {
        kind: "write",
        op: 50,
        event: 51,
        seen: 40,
        fields: { f3: { value: "b", sources: ["S5"] } },
      },
      { kind: "undo", op: 60, event: 61, seen: 50, target: 50 },
    ] as unknown as Op[];
    const { steps, refused } = judged(schema, ops, []);
    expect(refused).toEqual([]);
    expect(
      steps
        .at(-1)
        ?.state.items.filter((x) => x.event === 61)
        .map((x) => [x.target, x.status, x.content, x.carried?.map((c) => c.event)]),
    ).toEqual([["f3", "applied", { kind: "value", value: "a" }, [11]]]);
    expect(itemsOf(evaluateLog(schema, ops).final, 61)).toEqual([
      'f3/0 applied [-inf, inf) "a" carried #11/f3/0',
    ]);
  },
);
