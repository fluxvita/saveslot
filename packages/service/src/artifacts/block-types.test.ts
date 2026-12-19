// The kinds of block the contract names as saveslot's own codes (`ARTIFACT_BLOCK_TYPES`, given as
// `allowed_values` of `unknown_block_type` and written as they are by MCP and the CLI) are the
// block catalog's: the contract cannot import the artifact package, so this holds the two equal.

import { BLOCK_TYPES } from "@fluxvita/saveslot-artifact";
import { ARTIFACT_BLOCK_TYPES } from "@fluxvita/saveslot-contract";
import { describe, expect, it } from "vitest";

describe("the kinds of block", () => {
  it("the contract's list is the block catalog's", () => {
    expect([...ARTIFACT_BLOCK_TYPES].sort()).toEqual([...BLOCK_TYPES].sort());
  });
});
