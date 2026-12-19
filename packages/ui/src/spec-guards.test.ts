// Drift guard tests ensuring the lightweight browser guards in `src/blocks/spec-guards.ts`
// stay strictly synchronized with `BLOCK_TYPES` (@fluxvita/saveslot-artifact) and
// `DATE_RANGE_PRESETS` (@fluxvita/saveslot-contract).

import { BLOCK_TYPES } from "@fluxvita/saveslot-artifact";
import { DATE_RANGE_PRESETS } from "@fluxvita/saveslot-contract";
import { describe, expect, it } from "vitest";
import {
  isKnownBlock,
  isParamDecl,
  KNOWN_BLOCK_TYPES,
  KNOWN_PRESETS,
} from "./blocks/spec-guards.ts";

describe("spec-guards drift protection", () => {
  it("KNOWN_BLOCK_TYPES matches BLOCK_TYPES from @fluxvita/saveslot-artifact exactly", () => {
    expect([...KNOWN_BLOCK_TYPES].sort()).toEqual([...BLOCK_TYPES].sort());
  });

  it("KNOWN_PRESETS matches DATE_RANGE_PRESETS from @fluxvita/saveslot-contract exactly", () => {
    expect([...KNOWN_PRESETS].sort()).toEqual([...DATE_RANGE_PRESETS].sort());
  });

  it("narrows valid blocks and rejects unknown future block types", () => {
    expect(isKnownBlock({ id: "s1", type: "section", title: "Overview" })).toBe(true);
    expect(isKnownBlock({ id: "m1", type: "matrix", query: "q1" })).toBe(false);
    expect(isKnownBlock({ id: "c1", type: "chart", kind: "line", x: "d", y: ["v"] })).toBe(true);
    expect(isKnownBlock({ id: "c2", type: "chart", kind: "line", x: "d" })).toBe(false);
  });

  it("validates date_range and choice parameter declarations", () => {
    expect(isParamDecl({ kind: "date_range", label: "Period", default: "this_month" })).toBe(true);
    expect(isParamDecl({ kind: "date_range", label: "Period", default: "bad_preset" })).toBe(false);
    expect(
      isParamDecl({
        kind: "choice",
        label: "Group",
        default: "a",
        options: [{ value: "a", label: "A" }],
      }),
    ).toBe(true);
  });
});
