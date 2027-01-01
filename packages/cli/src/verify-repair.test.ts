// The text of `saveslot verify --repair` (06-cli §4.8): each value as it is and as it is put right,
// what is left as it is and why, and what was done.

import type { ValuesRepairResult } from "@fluxvita/saveslot-client";
import { describe, expect, it } from "vitest";
import { valuesRepaired, valuesToRepair } from "./render/admin.ts";
import { type Boundary, render } from "./render/text.ts";

const terminal: Boundary = { kind: "terminal", color: false };
const lines = (x: Parameters<typeof render>[0]) => render(x, terminal).split("\n");

const FOUND: ValuesRepairResult = {
  confirm: `vr_${"0".repeat(64)}`,
  wrong: [
    {
      slot: "home",
      table: "food",
      row: "r_1",
      fields: ["amount", "rate"],
      values: [
        {
          field: "amount",
          before: { value: "5", unit: "g" },
          after: { value: "5000", unit: "g" },
        },
      ],
    },
    {
      slot: "home",
      table: "budget",
      entity: "e_1",
      fields: ["limit"],
      values: [
        { field: "limit", valid: { from: "2026-01-04", to: null }, before: null, after: "6.0" },
      ],
    },
    {
      slot: "home",
      table: "food",
      row: "r_2",
      fields: ["amount"],
      values: [],
      blocked: "pending_deletion",
    },
    { slot: "home", table: "daily", group: { d: "2026-11-02" }, whole: "extra", values: [] },
  ],
};

describe("verify --repair", () => {
  it("the list: each value before and after, and what is left", () => {
    expect(lines(valuesToRepair(FOUND))).toEqual([
      "values that differ from what the log gives: 4",
      "  「home.food」 「r_1」",
      '    「amount」: 「{"value":"5","unit":"g"}」 -> 「{"value":"5000","unit":"g"}」',
      "    「rate」: right now, wrong in the history",
      "  「home.budget」 「e_1」",
      "    「limit」 (「2026-01-04」 to 「…」): 「none」 -> 「6.0」",
      "  「home.food」 「r_2」: left as it is; a pending deletion touches it: run this again once that is carried out or cancelled",
      "  「home.daily」 「2026-11-02」: a derived row that should not be there, removed",
    ]);
    expect(lines(valuesToRepair({ wrong: [] }))).toEqual([
      "no value differs from what the log gives",
    ]);
  });

  it("content earlier deletions left: where and of which kind, that it cannot be undone, and what was cleared", () => {
    const left = [
      { slot: "home", seq: 12, path: "confirmation", kind: "decision" as const, deletion: "pi_1" },
      { slot: "home", seq: 9, path: "key", kind: "group_key" as const, deletion: "pi_1" },
    ];
    expect(lines(valuesToRepair({ wrong: [], left }))).toEqual([
      "no value differs from what the log gives",
      "content deletions of earlier versions left: 2; clearing it cannot be undone, and a backup made before can then only be restored with this version or a later one, in rare histories not at all: make a new backup right after",
      "    hashes of decisions, from which something short can be found by trying:",
      "      #12 at 「confirmation」 (deletion 「pi_1」)",
      "    group keys of derived tables, the deleted text itself:",
      "      #9 at 「key」 (deletion 「pi_1」)",
    ]);
    const cleared = [{ slot: "home", deletion: "pi_1", op: 42 }];
    expect(lines(valuesRepaired({ wrong: [], left, repaired: [], cleared }))).toEqual([
      "cleared what deletions of earlier versions left; backups and export files made before still have it",
      "  「home」, deletion 「pi_1」: #42",
    ]);
  });

  it("a derived table not checked is named: in the list, with nothing wrong, and once done", () => {
    const unchecked = [{ slot: "home", table: "daily" }];
    const said = "  not checked, the rule fails on the data as it is: 「home.daily」";
    expect(lines(valuesToRepair({ ...FOUND, unchecked })).at(-1)).toBe(said);
    expect(lines(valuesToRepair({ wrong: [], unchecked }))).toEqual([
      "no value found that differs from what the log gives",
      said,
    ]);
    expect(
      lines(valuesRepaired({ wrong: [], unchecked, repaired: [{ slot: "home", op: 41 }] })).at(-1),
    ).toBe("  could not be checked before: 「home.daily」; run saveslot verify again");
  });

  it("a derived table not worked out in time: it follows the rows, and is not shown first", () => {
    const unchecked = [
      { slot: "home", table: "daily", reason: "took_too_long" as const },
      { slot: "home", table: "weekly" },
    ];
    expect(lines(valuesToRepair({ ...FOUND, unchecked })).slice(-2)).toEqual([
      "  not checked, the rule fails on the data as it is: 「home.weekly」",
      "  worked out again once the rows are right; the new values could not be shown first, as working them out took too long: 「home.daily」",
    ]);
  });

  it("left since a derived rule fails: which one, and what to do", () => {
    const wrong: ValuesRepairResult["wrong"] = [
      {
        slot: "home",
        table: "food",
        row: "r_1",
        fields: ["amount"],
        values: [],
        blocked: "rule_failed",
        rule_of: "daily",
      },
    ];
    expect(lines(valuesRepaired({ wrong, repaired: [{ slot: "home", op: 41 }] }))).toEqual([
      "put right: 0",
      "  「home」: #41",
      "  「home.food」 「r_1」: left as it is; with it put right, the rule of 「daily」 fails on the data: change that rule or drop that table, or wait for a pending deletion that touches the data to end, then run this again",
    ]);
  });

  it("done: the operations, and only what was left", () => {
    const { confirm: _, ...done } = FOUND;
    expect(lines(valuesRepaired({ ...done, repaired: [{ slot: "home", op: 41 }] }))).toEqual([
      "put right: 3",
      "  「home」: #41",
      "  「home.food」 「r_2」: left as it is; a pending deletion touches it: run this again once that is carried out or cancelled",
    ]);
  });
});
