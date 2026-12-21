// The command line's receipt of a write by source key replayed (05 §6 «Replay»): the counts its
// log does not hold are left out, not given as 0, and an op that entered no event then is said
// as MCP says it. Fictional IDs.

import type { WriteResult } from "@fluxvita/saveslot-client";
import { describe, expect, it } from "vitest";
import { type Boundary, render } from "./text.ts";
import { writeReceipt } from "./writes.ts";

const plain: Boundary = { kind: "plain" };

describe("a replayed write by source key on the command line", () => {
  it("leaves out the counts not recorded, and says what an op without details was", () => {
    const r = {
      status: "saved",
      sv: 1,
      seq: 12,
      replayed: true,
      ops: [
        {
          target: { table: "health.workouts", row: `r_${"1".repeat(26)}` },
          intent: "update",
          ver: "v12.0",
          outcome: "created",
          fields: {},
        },
        { op_index: 1 },
      ],
      external_key_summary: { created: 1, updated: 0, pending: 0 },
      derived: [],
      derived_total: 0,
      pending: [],
      superseded: [],
    } as unknown as WriteResult;
    const x = render(writeReceipt(r), plain);
    expect(x.split("\n")).toContain("  by source key: 1 created, 0 updated, 0 waiting");
    expect(x).toContain("op 1: unchanged or skipped then; its details were not recorded");
  });
});
