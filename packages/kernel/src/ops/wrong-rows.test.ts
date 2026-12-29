// What a row listed as wrong reads as before and after (04-contract §17 `values.repair`), where the
// stretches it is stored in are not those it settles to.

import type { FieldId, FieldValue } from "@fluxvita/saveslot-contract-core";
import { describe, expect, it } from "vitest";
import { type StoredRow, valuesChanged } from "./wrong-rows.ts";

const [title, rate] = ["f1", "f2"] as unknown as [FieldId, FieldId];
const row = (from: string | null, to: string | null, t: FieldValue, r: FieldValue): StoredRow => ({
  from,
  to,
  values: new Map([
    [title, t],
    [rate, r],
  ]),
});

describe("the values a wrong row changes from and to", () => {
  it("two stretches that settle to one: each value as it reads now, and only of the field that changes", () => {
    expect(
      valuesChanged(
        [title, rate],
        [row("2026-01-04", "2026-02-01", "both", "2.26"), row("2026-02-01", null, "both", "2.34")],
        [row("2026-01-04", null, "both", "2.3")],
      ),
    ).toEqual([
      { field: rate, from: "2026-01-04", to: "2026-02-01", before: "2.26", after: "2.3" },
      { field: rate, from: "2026-02-01", to: null, before: "2.34", after: "2.3" },
    ]);
  });

  it("one stretch that settles to two, one of them the same: only the other is listed", () => {
    expect(
      valuesChanged(
        [title, rate],
        [row("2026-01-04", null, "both", "2")],
        [row("2026-01-04", "2026-02-01", "both", "2"), row("2026-02-01", null, "both", "3")],
      ),
    ).toEqual([{ field: rate, from: "2026-02-01", to: null, before: "2", after: "3" }]);
  });

  it("a cut of another field does not split a change", () => {
    expect(
      valuesChanged(
        [title, rate],
        [row("2026-01-04", "2026-02-01", "a", "1"), row("2026-02-01", null, "b", "1")],
        [row("2026-01-04", "2026-02-01", "a", "9"), row("2026-02-01", null, "b", "9")],
      ),
    ).toEqual([{ field: rate, from: "2026-01-04", to: null, before: "1", after: "9" }]);
  });

  it("a stretch only one of the two has: no value on the other side", () => {
    expect(
      valuesChanged(
        [rate],
        [row("2026-01-04", "2026-02-01", null, "1"), row("2026-03-01", null, null, "1")],
        [row("2026-01-04", "2026-02-01", null, "1")],
      ),
    ).toEqual([{ field: rate, from: "2026-03-01", to: null, before: "1", after: null }]);
  });

  it("a row with no business time: its one value", () => {
    expect(
      valuesChanged([title, rate], [row(null, null, "x", "1.34")], [row(null, null, "x", "1.3")]),
    ).toEqual([{ field: rate, from: null, to: null, before: "1.34", after: "1.3" }]);
  });
});
