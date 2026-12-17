// The service log's event lines (02-architecture §9 «The service log»): one JSON object, its `event`, `v`
// and `at` first and never taken over by a field of the event's.

import { describe, expect, it } from "vitest";
import { eventLine } from "./log-lines.ts";

describe("eventLine", () => {
  it("is the event's name, the version and the time, then its fields", () => {
    const line = eventLine(
      "tenant_pool_wait",
      { ms: "40", open: "50", limit: "50" },
      "2026-12-03T10:00:00.000Z",
    );
    expect(line).toBe(
      '{"event":"tenant_pool_wait","v":1,"at":"2026-12-03T10:00:00.000Z","ms":"40","open":"50","limit":"50"}',
    );
  });

  it("a field of the event's does not take over event, v or at", () => {
    const line = JSON.parse(
      eventLine(
        "internal",
        { event: "other", v: "9", at: "then", incident: "inc_1" },
        "2026-12-03T10:00:00.000Z",
      ),
    );
    expect(line).toEqual({
      event: "internal",
      v: 1,
      at: "2026-12-03T10:00:00.000Z",
      incident: "inc_1",
    });
  });
});
