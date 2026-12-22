// The owner's etag from the write position (12-artifacts/03-evaluation §7): what it covers, the
// referenced slot's schema version included, so that a change of schema alone (a display name),
// which changes a query's column definitions and not its rows, is never answered "not modified".

import { describe, expect, it } from "vitest";
import { positionEtagValue } from "./reads.ts";

describe("the owner's etag from the write position (12-artifacts/03-evaluation §7)", () => {
  it("changes across midnight or a new schema on the second source alone", () => {
    const at = (now: string, sv = 1) =>
      positionEtagValue(
        {
          artifact: { id: "ar_1" },
          states: [
            { slot: "sl_1", timezone: "UTC", sv: 1 },
            { slot: "sl_2", timezone: "Asia/Shanghai", sv },
          ],
        } as never,
        3,
        {},
        0,
        120,
        now,
      );
    const before = "2026-12-19T15:59:59.000Z";
    expect(at(before)).not.toEqual(at("2026-12-19T16:00:00.000Z"));
    expect(at(before)).not.toEqual(at(before, 2));
  });

  it("covers the referenced slot's schema version: one schema change alone gives another", () => {
    const found = (sv: number) =>
      ({
        artifact: { id: "ar_1" },
        states: [{ slot: "sl_1", name: "fitness", timezone: "UTC", sv, frozen: false }],
      }) as never;
    const at = (sv: number) =>
      positionEtagValue(found(sv), 3, {}, 0, 120, "2026-12-19T12:00:00.000Z");
    expect(at(2)).not.toEqual(at(3));
    expect(at(2)).toEqual(at(2));
  });
});
