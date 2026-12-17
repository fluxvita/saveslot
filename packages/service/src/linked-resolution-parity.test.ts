// The conformance kit holds a provider's resolution to the rules the kernel compiles one by
// (02-architecture «The provider of linked tables», the interface): the kit restates them, as the contract package
// may import only contract-core. Here, where both are reachable, the two are given the same cases
// and must give the same verdict on each: the same problem, or none.

import { resolutionProblem } from "@fluxvita/saveslot-contract/linked-provider";
import { RESOLUTION_CASES } from "@fluxvita/saveslot-contract/linked-provider/resolution-cases";
import { linkedResolutionProblem } from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";

describe("a provider's resolution: the kit and the kernel", () => {
  it.each(RESOLUTION_CASES)("%s: the same verdict (%s)", (_, r, problem) => {
    expect(linkedResolutionProblem(r)).toBe(problem);
    expect(resolutionProblem(r)).toBe(problem);
  });
});
