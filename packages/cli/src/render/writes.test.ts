// The command line's write receipt for an undo (06-cli §5: what MCP's says): the parts it left
// as they are, with their stretch on a state table, and the later writes it undid with them.
// Fictional IDs.

import type { WriteResult } from "@fluxvita/saveslot-client";
import { describe, expect, it } from "vitest";
import { type Boundary, render } from "./text.ts";
import { writeReceipt } from "./writes.ts";

const plain: Boundary = { kind: "plain" };
const USER = { kind: "user", id: `u_${"1".repeat(26)}` };

const undone = (fields: Record<string, unknown>) =>
  ({
    status: "saved",
    sv: 1,
    seq: 9,
    ops: [
      {
        target: { table: "plan.budget", entity: `e_${"2".repeat(26)}` },
        intent: "update",
        ver: "v9.0",
        fields,
        undo: {
          of: 3,
          skipped_superseded: [
            {
              field: "amount",
              valid: { valid_from: "2026-11-01", valid_to: "2026-11-08" },
              by: 4,
              actor: USER,
            },
          ],
          reverted_later: [{ seq: 5, actor: USER, fields: ["note"] }],
          dropped_fields: ["due"],
        },
      },
    ],
    derived: [],
    derived_total: 0,
    pending: [],
    superseded: [],
  }) as unknown as WriteResult;

describe("an undo's receipt on the command line", () => {
  it("names a skipped stretch and a later write undone with it", () => {
    const x = render(writeReceipt(undone({})), plain);
    expect(x).toContain("skipped amount (2026-11-01 until 2026-11-08): changed since by #4");
    expect(x).toContain('"include_later": true');
    expect(x).toContain("also undoes #5");
    expect(x).toContain("not written back: due (dropped from the schema since)");
  });

  it("while it awaits confirmation, leaves the later writes to its item", () => {
    const x = render(
      writeReceipt(undone({ note: { result: "awaiting", item: `pi_${"3".repeat(16)}` } })),
      plain,
    );
    expect(x).toContain("skipped amount");
    expect(x).not.toContain("also undoes");
  });
});
