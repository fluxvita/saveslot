// The kernel's preview row against the contract (04-contract-types §4.7 `DeletionRowResult`).
// The MCP server and the command line read a preview row in the contract's shape; their own tests
// give it samples written by hand, so a kernel row of another shape would pass them and still be
// written wrong (a stretch read from a missing `valid` is written as "all time").

import type { DeletionRowResult } from "@fluxvita/saveslot-contract";
import type { previewRows } from "@fluxvita/saveslot-kernel/testing";
import { describe, expectTypeOf, it } from "vitest";

type KernelRow = ReturnType<typeof previewRows>[number];

describe("a deletion preview's row", () => {
  it("gaps_opened: each stretch as the contract gives it, { valid, cause }", () => {
    expectTypeOf<NonNullable<KernelRow["gaps_opened"]>[number]>().toExtend<
      NonNullable<DeletionRowResult["gaps_opened"]>[number]
    >();
  });
});
