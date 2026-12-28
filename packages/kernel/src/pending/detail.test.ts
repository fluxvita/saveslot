// An item's referrers in its impact (04-contract-types `AwaitingImpact.referrers`): one per row and
// ref field, those in tables the caller can see and by fields the version read still has. Fictional
// IDs.

import { describe, expect, it } from "vitest";
import { type ItemEntries, impactOut, type Naming } from "./detail.ts";

const entries: ItemEntries = {
  id: `it_${"1".repeat(26)}`,
  type: "awaiting_confirmation",
  reason: "referenced_row",
  table: "t_meals",
  row: "r_lunch",
  unit: ["existence"],
  scope: [],
  current: [],
  previous: [],
  proposed: [],
  impact: [],
  candidates: new Map(),
  matched: [],
  opOfEvent: new Map(),
  actorOfOp: new Map(),
  givenBy: new Map(),
};

const referrer = (table: string, row: string, field: string) => ({
  kind: "referencing_row",
  table,
  row,
  field,
});

/** Tables `t_dishes` (its ref field `f_meal`, `meal`) and `t_plans` (no field `f_gone`). */
const naming: Naming<string> = {
  field: (id) => id,
  interval: () => ({}),
  actor: (p) => p,
  value: (v) => v,
  isState: false,
  table: (id) => (id === "t_dishes" ? "food.dishes" : id === "t_plans" ? "food.plans" : undefined),
  fieldOf: (table, field) => (table === "t_dishes" && field === "f_meal" ? "meal" : undefined),
};

describe("impactOut: referrers", () => {
  it("a referrer by a ref field the version read no longer has is not listed", () => {
    const blocks = [
      referrer("t_dishes", "r_soup", "f_meal"),
      referrer("t_plans", "r_plan", "f_gone"),
      referrer("t_dropped", "r_old", "f_meal"),
    ];
    expect(impactOut(entries, naming, blocks)).toEqual({
      referrers: [{ table: "food.dishes", row: "r_soup", field: "meal" }],
    });
  });

  it("none left: no referrers at all", () => {
    expect(impactOut(entries, naming, [referrer("t_plans", "r_plan", "f_gone")])).toEqual({});
  });
});
