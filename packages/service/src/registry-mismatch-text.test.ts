// How a deletion registry the log cannot have reached is named when a tenant does not serve for it
// (`log_behind_deletion_registry`): in server mode the refusal's text, in local mode the service
// log's `deletions` field. Each its ID and the two states; a whole slot's deletion its slot too, by
// ID: no slot name. Fictional IDs.

import { describe, expect, it } from "vitest";
import { mismatchesText } from "./tenant-pool.ts";

describe("the refusal's text of a registry the log is behind", () => {
  it("a privacy deletion as before; a whole slot's with its slot", () => {
    expect(
      mismatchesText([
        { deletion: "pi_0000000000000001", registry: "cancelled", log: "none", kind: "privacy" },
        {
          deletion: "pi_0000000000000002",
          registry: "executed",
          log: "pending",
          kind: "slot",
          slotId: "sl_AAAAAAAAAAAAAAAA",
        },
      ]),
    ).toBe(
      "pi_0000000000000001 (registry cancelled, log none), pi_0000000000000002 (whole slot sl_AAAAAAAAAAAAAAAA, registry executed, log pending)",
    );
  });
});
