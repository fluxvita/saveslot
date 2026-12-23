// The command line's receipt of a write by source key replayed (05 §6 «Replay»): the counts its
// log does not hold are left out, not given as 0, and an op that entered no event then is said
// as MCP says it. Fictional IDs.

import type { WriteResult } from "@fluxvita/saveslot-client";
import { describe, expect, it } from "vitest";
import { type Boundary, render } from "./text.ts";
import { writeReceipt } from "./writes.ts";

const plain: Boundary = { kind: "plain" };

const replayed = {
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

describe("record upsert names its records as MCP does (05 §6 «Writing by source key»)", () => {
  it("each line, the count and the note of a skipped one by its index in records", () => {
    const skipped = {
      ...replayed,
      replayed: false,
      warnings: [{ code: "external_key_skipped", ops: [1] }],
    } as unknown as WriteResult;
    const x = render(writeReceipt(skipped, "record_upsert"), plain).split("\n");
    expect(x[0]).toBe("Saved as #12 (2 records, schema v1)");
    expect(x).toContain(
      "  record 0: update health.workouts r_11111111111111111111111111 · ver v12.0 · created",
    );
    expect(x).toContain("  record 1: unchanged or skipped then; its details were not recorded");
    expect(x.join("\n")).toContain("record 1 was skipped; it says why above");
    expect(x.join("\n")).not.toMatch(/\bops? \d/);
    // record write keeps op.
    const w = render(writeReceipt(skipped, "record_write"), plain);
    expect(w).toContain("  op 1: unchanged or skipped then");
    expect(w).toContain("op 1 was skipped");
  });
});
