// `referableSince`: a table may be referred to from the switch to the first schema version in which a
// ref field names it, whatever the later ones have.

import type { CompiledSchema } from "@fluxvita/saveslot-contract-core";
import { describe, expect, it } from "vitest";
import { referableSince } from "../apply/cut-off.ts";
import type { SlotVersion } from "../apply/shapes.ts";
import { replayShape } from "./plan.ts";

const table = (id: string, refTo?: string) => ({
  id,
  name: id,
  kind: "base",
  description: id,
  time: { type: "none" },
  physical: { table: `t_${id}_v1` },
  fields: [
    { id: `${id}a`, name: "a", type: "text", description: "a" },
    ...(refTo !== undefined
      ? [
          {
            id: `${id}r`,
            name: "r",
            type: "ref",
            description: "r",
            ref: { table: refTo, target: "row" },
          },
        ]
      : []),
  ],
});
/** The versions, switched to at events 10, 20, … */
const versions = (...of: ReturnType<typeof table>[][]) =>
  of.map((tables, i) => ({
    sv: i + 1,
    switchedSeq: (i + 1) * 10,
    compiled: { tables } as unknown as CompiledSchema,
    changes: [],
  })) as unknown as SlotVersion[];
const plain = [table("t1"), table("t2")];
const referring = [table("t1"), table("t2", "t1")];

describe("referableSince", () => {
  it("the switch to the first version with a ref field naming the table; none in any: false", () => {
    expect(referableSince(versions(plain), "t1")).toBe(false);
    expect(referableSince(versions(plain, referring), "t1")).toBe(20);
    expect(referableSince(versions(referring, plain), "t1")).toBe(10);
    expect(referableSince(versions(plain, referring, plain, referring), "t1")).toBe(20);
    expect(referableSince(versions(plain, referring), "t2")).toBe(false);
  });

  it("a table referring to itself is referable", () => {
    expect(referableSince(versions([table("t1", "t1")]), "t1")).toBe(10);
  });
});

describe("replayShape", () => {
  it("gives referable always, from every version; false once the table is dropped", () => {
    const t1 = plain[0] as never;
    expect(replayShape(t1, versions(plain)).referable).toBe(false);
    expect(replayShape(t1, versions(referring, plain)).referable).toBe(10);
    expect(replayShape(t1, versions(referring, [table("t2")])).referable).toBe(false);
  });
});
