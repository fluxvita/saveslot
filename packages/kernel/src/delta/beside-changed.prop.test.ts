// `besideChanged`: an operation's delta on a state entity is the same worked out from the cells that
// meet the days it changed as from all of the entity's cells. The entity is written as the version
// table is: an operation closes the cells it covers and opens what is left of them beside its own.

import type { CompiledBaseTable } from "@fluxvita/saveslot-contract-core";
import fc from "fast-check";
import { expect, it } from "vitest";
import { targetDelta } from "./delta.ts";
import type { StateCell } from "./sources.ts";
import { besideChanged, stateFromCells } from "./state.ts";

const table = {
  time: { type: "state", granularity: "date" },
  fields: [
    { id: "f1", name: "a", type: "text" },
    { id: "f2", name: "b", type: "text" },
  ],
} as unknown as CompiledBaseTable;
const TARGETS = ["f1", "f2", "existence"] as const;
const day = (n: number) => `2026-11-${String(n).padStart(2, "0")}`;

interface Step {
  readonly on: readonly (typeof TARGETS)[number][];
  readonly from: number;
  /** Null: open. */
  readonly length: number | null;
  /** Null: no value there (for existence: no revoke there any more). */
  readonly value: string | null;
}
const stepArb: fc.Arbitrary<Step> = fc.record({
  on: fc.subarray([...TARGETS], { minLength: 1 }),
  from: fc.integer({ min: 1, max: 20 }),
  length: fc.oneof(
    { weight: 4, arbitrary: fc.integer({ min: 1, max: 6 }) },
    { weight: 1, arbitrary: fc.constant(null) },
  ),
  value: fc.constantFrom("x", "y", "z", null),
});

/** The cells after a step, those it left alone being the same objects. */
function apply(cells: readonly StateCell[], s: Step): StateCell[] {
  const from = day(s.from);
  const to = s.length === null ? null : day(s.from + s.length);
  const out: StateCell[] = [];
  for (const c of cells) {
    const vf = c.vf as string;
    const meets = (c.vt === null || c.vt > from) && (to === null || vf < to);
    if (!meets || !(s.on as readonly string[]).includes(c.field_id)) {
      out.push(c);
      continue;
    }
    if (vf < from) out.push({ ...c, vt: from });
    if (to !== null && (c.vt === null || c.vt > to)) out.push({ ...c, vf: to });
  }
  for (const field_id of s.on) {
    if (field_id === "existence" && s.value === null) continue;
    out.push({
      field_id,
      vf: from,
      vt: to,
      revoked: field_id === "existence" ? true : null,
      no_value: field_id !== "existence" && s.value === null ? true : null,
      src_event: 1,
      [`c_${field_id}_0`]: s.value,
    });
  }
  return out;
}

const decode = (_: unknown, raw: readonly unknown[]) => (raw[0] ?? null) as string | null;
const alike = (x: unknown, y: unknown) => x !== null && x !== "z" && y !== null && y !== "z";

it("gives the delta all the cells give, and leaves cells out", () => {
  let [left, changes] = [0, 0];
  fc.assert(
    fc.property(fc.array(stepArb, { minLength: 1, maxLength: 14 }), (steps) => {
      let before: StateCell[] = [];
      for (const s of steps) {
        const after = apply(before, s);
        const near = besideChanged([
          ...before.filter((c) => !after.includes(c)),
          ...after.filter((c) => !before.includes(c)),
        ]);
        const delta = (keep: (c: StateCell) => boolean, a?: typeof alike) =>
          targetDelta(
            stateFromCells(table, before.filter(keep), { decode }),
            stateFromCells(table, after.filter(keep), { decode }),
            a,
          );
        const whole = delta(() => true);
        expect(delta(near)).toEqual(whole);
        expect(delta(near, alike)).toEqual(delta(() => true, alike));
        if (whole.length > 0) changes++;
        if (!after.every(near)) left++;
        before = after;
      }
    }),
    { numRuns: 500 },
  );
  expect(changes).toBeGreaterThan(1000);
  expect(left).toBeGreaterThan(1000);
});
