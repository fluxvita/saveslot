// The deletions a missed-deletion refusal names (`missedDeletions`), on a log given by a stub.

import { describe, expect, it } from "vitest";
import type { ReadTx } from "../store/ports.ts";
import { missedDeletions } from "./reads.ts";

/**
 * A read transaction answering `deletionChanges`' three queries: the deletion events in range, the
 * result targets naming the row, and each event's own target (its deletion's ID).
 */
function stub(events: { seq: number; deletion: string; outcome: string }[]): ReadTx {
  return {
    query: async <R>(sql: string) => {
      const rows = sql.includes("FROM log_events")
        ? events.map((e) => ({ seq: e.seq }))
        : sql.includes("results/%/target")
          ? events.map((e) => ({
              seq: e.seq,
              body: JSON.stringify({ row: "r_1", outcome: e.outcome }),
            }))
          : events.map((e) => ({ seq: e.seq, body: JSON.stringify({ deletion: e.deletion }) }));
      return { rows: rows as R[] } as never;
    },
  };
}

describe("the deletions a missed-deletion refusal names", () => {
  it("by the operation number of each deletion's first event, not by ID; a cancellation and a sources_changed outcome counted", async () => {
    // pi_Z… confirmed at 10 and cancelled at 30; pi_A… confirmed at 20 (its outcome
    // `sources_changed`). By operation number pi_Z… comes first, though its ID sorts after pi_A….
    const tx = stub([
      { seq: 10, deletion: "pi_ZZZZZZZZZZZZZZZZ", outcome: "fields_changed" },
      { seq: 20, deletion: "pi_AAAAAAAAAAAAAAAA", outcome: "sources_changed" },
      { seq: 30, deletion: "pi_ZZZZZZZZZZZZZZZZ", outcome: "fields_changed" },
    ]);
    expect(await missedDeletions(tx, "r_1", 5, 40)).toEqual([
      "pi_ZZZZZZZZZZZZZZZZ",
      "pi_AAAAAAAAAAAAAAAA",
    ]);
  });
});
