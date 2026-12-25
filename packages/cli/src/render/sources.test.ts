// `saveslot source get` on a source removed by a deletion (04-contract-types `TombstoneReason`):
// when, and why, as MCP says it. Fictional IDs.

import type { SourcesGetResult } from "@fluxvita/saveslot-client";
import { describe, expect, it } from "vitest";
import { sourceDetail } from "./sources.ts";
import { type Boundary, render } from "./text.ts";

const plain: Boundary = { kind: "plain" };

describe("a source removed, on the command line", () => {
  it("says when and why", () => {
    for (const [reason, why] of [
      ["expiry", "its deletion was carried out"],
      ["restore_backfill", "deleted before a backup was restored"],
      ["import_placeholder", "already deleted in the data imported"],
    ] as const) {
      const r = {
        id: `s_${"1".repeat(16)}`,
        kind: "user_message",
        slot: "plan",
        recorded_at: "2026-11-10T04:31:00.000Z",
        actor: { kind: "user", id: `u_${"1".repeat(26)}` },
        produced: [],
        deletion: { state: "removed", at: "2026-11-15T08:00:00.000Z", reason },
      } as unknown as SourcesGetResult;
      expect(render(sourceDetail(r), plain), reason).toMatch(
        new RegExp(`deleted \\([^)]*, ${why}\\)`),
      );
    }
  });
});
