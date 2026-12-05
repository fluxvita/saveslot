// Whether a row that loses a stretch of record history at the execution is marked
// `values_unchanged` (03-deletion «预览与回执要写明的内容»): from its row plan alone, each branch
// on a minimal plan. The whole flow is in store-pglite's delete-history-erased.test.ts; a row not
// listed whose items the deletion restates is hard to reach there, and is fixed here.

import { describe, expect, it } from "vitest";
import { valuesUnchanged } from "./deletion.ts";
import type { RowPlan } from "./deletion-plan.ts";

const plan = (o: {
  isState?: boolean;
  listed: boolean;
  outcome?: string;
  existedBefore?: boolean;
  existsAfter?: boolean;
  restated?: number;
  restatedAlone?: number;
}): RowPlan =>
  ({
    isState: o.isState ?? false,
    result: {
      result: {
        listed: o.listed,
        existedBefore: o.existedBefore ?? true,
        existsAfter: o.existsAfter ?? true,
      },
      ...(o.outcome !== undefined ? { outcome: o.outcome } : {}),
      replay: { restated: Array.from({ length: o.restated ?? 0 }, () => ({})) },
    },
    restatedAlone: Array.from({ length: o.restatedAlone ?? 0 }, () => ({})),
  }) as unknown as RowPlan;

describe("valuesUnchanged", () => {
  it("a listed row: only sources_changed", () => {
    expect(valuesUnchanged(plan({ listed: true, outcome: "sources_changed" }))).toBe(true);
    for (const outcome of ["deleted", "kept_fields_cleared", "fields_reverted", "resegmented"]) {
      expect([outcome, valuesUnchanged(plan({ listed: true, outcome }))]).toEqual([outcome, false]);
    }
  });

  it("a row not listed: marked, unless the deletion restates its items", () => {
    expect(valuesUnchanged(plan({ listed: false }))).toBe(true);
    expect(valuesUnchanged(plan({ listed: false, restated: 1 }))).toBe(false);
    expect(valuesUnchanged(plan({ listed: false, restatedAlone: 1 }))).toBe(false);
  });

  it("an event or timeless row revoked before and after: never, listed or not; a state entity is not this kind", () => {
    const through = { existedBefore: false, existsAfter: false };
    expect(valuesUnchanged(plan({ ...through, listed: true, outcome: "sources_changed" }))).toBe(
      false,
    );
    expect(valuesUnchanged(plan({ ...through, listed: false }))).toBe(false);
    expect(valuesUnchanged(plan({ ...through, isState: true, listed: false }))).toBe(true);
    expect(
      valuesUnchanged(
        plan({ ...through, isState: true, listed: true, outcome: "sources_changed" }),
      ),
    ).toBe(true);
  });
});
