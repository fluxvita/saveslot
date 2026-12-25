// The text of an answered lookup (05-surfaces «Key points of the text for each tool»). Fictional data.

import type { LookupResult } from "@fluxvita/saveslot-client";
import { expect, it } from "vitest";
import { lookupResult } from "./reads.ts";
import { render } from "./text.ts";

it("says before the groups when only the first ones are given", () => {
  const answered = {
    status: "answered",
    table: "ledger.expenses",
    time: { type: "event", field: "date" },
    fields: [],
    filters: [],
    matched: [],
    period: { from: "2026-12-01", to: "2026-12-31", timezone: "UTC", applied: true },
    summary: { count: 3 },
    groups: [
      { from: "2026-12-01", count: 1 },
      { from: "2026-12-03", count: 1 },
    ],
    sv: { ledger: 1 },
    queries: {},
  };
  const text = (r: object) => render(lookupResult(r as unknown as LookupResult), { kind: "plain" });
  expect(text({ ...answered, groups_truncated: true })).toContain(
    "Only the first 2 groups are shown. Use a shorter period to see later groups.\nby period:",
  );
  expect(text(answered)).toContain("by period:");
  expect(text(answered)).not.toContain("Only the first");
});
