// The confirmation page's impact list for a pending item: what confirming would remove and the
// stretches without a value it would fill, each named by its field. Fictional values.

import { describe, expect, it } from "vitest";
import { confirmTexts } from "./confirm-texts.ts";
import { impactHtml } from "./pending-item-kind.ts";

const stretch = {
  valid_from: "2026-11-15",
  valid_to: "2026-11-20",
  valid_to_inclusive: "2026-11-19",
};

describe("the impact on the confirmation page", () => {
  it("two fields over one gap: one item each, named by its field, not two alike", () => {
    const html = impactHtml(confirmTexts("en"), {
      filled_gaps: [
        { field: "notes", valid: stretch, revoked_by: 10 },
        { field: "amount", valid: stretch, revoked_by: 10 },
      ],
    });
    const items = [...html.matchAll(/<li>([^<]*)<\/li>/g)].map((m) => m[1]);
    expect(items).toEqual([
      "notes [2026-11-15 – 2026-11-20) (#10)",
      "amount [2026-11-15 – 2026-11-20) (#10)",
    ]);
  });

  it("a gap with no field (a whole row on a table without time): its stretch or a dash, as before", () => {
    const html = impactHtml(confirmTexts("en"), { filled_gaps: [{ revoked_by: 9 }] });
    expect([...html.matchAll(/<li>([^<]*)<\/li>/g)].map((m) => m[1])).toEqual(["— (#9)"]);
  });
});
