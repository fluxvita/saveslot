// The back-off of what the host tries again (02-architecture §7, §8): a minute, doubled, an hour at most.

import { describe, expect, it } from "vitest";
import { nextRetryDelay, RETRY_FIRST_MS, RETRY_MAX_MS } from "./retry.ts";

describe("nextRetryDelay", () => {
  it("a minute first, doubled each time, an hour at most", () => {
    const waits: number[] = [];
    let w: number | null = null;
    for (let i = 0; i < 9; i++) {
      w = nextRetryDelay(w);
      waits.push(w);
    }
    expect([RETRY_FIRST_MS, RETRY_MAX_MS]).toEqual([60_000, 3_600_000]);
    expect(waits).toEqual([
      60_000, 120_000, 240_000, 480_000, 960_000, 1_920_000, 3_600_000, 3_600_000, 3_600_000,
    ]);
  });
});
