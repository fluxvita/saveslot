// The moments principals last called `activity` (./activity-seen.ts): written at once at most once
// a minute per principal with `recordReads` (server mode), a failure not thrown; kept until the
// reads are flushed without it (local mode).

import { describe, expect, it } from "vitest";
import { flushSeen, noteActivitySeen, SEEN_INTERVAL_MS, seenPending } from "./activity-seen.ts";

const at = (ms: number) => new Date(Date.parse("2026-12-18T00:00:00.000Z") + ms).toISOString();

describe("activity_last_seen", () => {
  it("server mode: written at once, again only a minute later, a failure not thrown", async () => {
    const sent: unknown[][] = [];
    let fail = false;
    const store = {
      recordReads: async (fn: (tx: unknown) => Promise<unknown>) => {
        if (fail) throw new Error("down");
        return fn({ query: async (_q: string, p: unknown[]) => void sent.push(p) });
      },
    } as never;
    await noteActivitySeen(store, "ci_A", at(0));
    await noteActivitySeen(store, "ci_A", at(SEEN_INTERVAL_MS - 1));
    await noteActivitySeen(store, "ci_B", at(1));
    expect(sent).toEqual([
      ["ci_A", at(0)],
      ["ci_B", at(1)],
    ]);
    await noteActivitySeen(store, "ci_A", at(SEEN_INTERVAL_MS));
    expect(sent.at(-1)).toEqual(["ci_A", at(SEEN_INTERVAL_MS)]);
    // A failure leaves the answer alone, and the next call writes it again.
    fail = true;
    await expect(
      noteActivitySeen(store, "ci_B", at(SEEN_INTERVAL_MS + 2)),
    ).resolves.toBeUndefined();
    fail = false;
    await noteActivitySeen(store, "ci_B", at(SEEN_INTERVAL_MS + 3));
    expect(sent.at(-1)).toEqual(["ci_B", at(SEEN_INTERVAL_MS + 3)]);
    // A clock set back: written again, not held until the clock catches up.
    await noteActivitySeen(store, "ci_B", at(5));
    expect(sent.at(-1)).toEqual(["ci_B", at(5)]);
  });

  it("local mode: kept, the latest per principal, written with the flush; put back when it does not commit", async () => {
    const store = {} as never;
    await noteActivitySeen(store, "ci_A", at(0));
    await noteActivitySeen(store, "ci_A", at(5));
    await noteActivitySeen(store, "u_U", at(6));
    expect(seenPending(store)).toBe(2);
    const sent: unknown[][] = [];
    const putBack = await flushSeen(
      { query: async (_q: string, p?: unknown) => void sent.push(p as unknown[]) } as never,
      store,
    );
    expect(sent).toEqual([
      ["ci_A", at(5)],
      ["u_U", at(6)],
    ]);
    expect(seenPending(store)).toBe(0);
    putBack();
    expect(seenPending(store)).toBe(2);
  });
});
