// The version a closed pending item is read in (./pending.ts `closedItemVersion`): the one in
// effect before the operation that closed it; none in effect is the store at odds with itself.

import type { CompiledSchema } from "@fluxvita/saveslot-contract-core";
import { describe, expect, it } from "vitest";
import type { SlotVersion } from "../schema/index.ts";
import { closedItemVersion } from "./item-version.ts";
import { ReadError } from "./types.ts";

const version = (sv: number, switchedSeq: number): SlotVersion => ({
  sv,
  switchedSeq: switchedSeq as never,
  compiled: { sv } as unknown as CompiledSchema,
  changes: [],
});

describe("closedItemVersion", () => {
  const versions = [version(1, 5), version(2, 40), version(3, 90)];

  it("is the version in effect before the closing operation", () => {
    expect(closedItemVersion(versions, 20).sv).toBe(1);
    expect(closedItemVersion(versions, 60).sv).toBe(2);
    expect(closedItemVersion(versions, 100).compiled).toBe(versions[2]?.compiled);
  });

  it("closed by a switch's own operation: the version before it", () => {
    expect(closedItemVersion(versions, 40).sv).toBe(1);
  });

  it("with no version in effect before it: internal, not another version", () => {
    for (const [vs, op] of [
      [[], 20],
      [versions, 5],
    ] as const) {
      let thrown: unknown;
      try {
        closedItemVersion(vs, op);
      } catch (e) {
        thrown = e;
      }
      expect(thrown).toBeInstanceOf(ReadError);
      expect((thrown as ReadError).code).toBe("internal");
    }
  });
});
