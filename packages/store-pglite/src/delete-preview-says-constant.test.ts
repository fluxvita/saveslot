// A field goes back to a constant a schema switch filled in: the preview and the receipt name the
// schema version, as there is no write to name (04-contract-types `DeletionRowResult.reverted_to`).
// Fictional values.

import { expect, it } from "vitest";
import * as F from "./testing/filled-constants.fixture.ts";

const { AMOUNT, FILLED, T, budget, confirm, draft, preview, say, start, text } = F;
F.useFilledConstants();

it(
  "names the schema version whose constant the field goes back to",
  async () => {
    await draft([budget([AMOUNT, text("owner")])]);
    await start("we said keepone", "2026-01-01", { amount: "1" });
    await draft([budget([AMOUNT, FILLED])]);
    const filledAt = F.sv;
    await say("we said secretword", {
      valid_from: "2026-02-01",
      valid_to: "2026-03-01",
      acknowledge: ["overwrite"],
      set: { owner: "ann" },
    });
    const p = await preview("secretword");
    const receipt = await confirm(p);
    for (const { rows } of [p.preview, receipt]) {
      expect(rows).toHaveLength(1);
      expect(rows[0].reverted_to).toEqual({
        owner: [
          {
            value: "unset",
            schema_const: { sv: filledAt },
            valid: {
              valid_from: "2026-02-01",
              valid_to: "2026-03-01",
              valid_to_inclusive: "2026-02-28",
            },
            reason: "later_write_removed",
          },
        ],
      });
    }
  },
  T,
);
