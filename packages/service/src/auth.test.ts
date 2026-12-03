// The principal a credential stands for, read from its row (auth.ts `principalFromRow`): a
// connection's stored range, absent, a list, or empty. An empty range is no slot, never every slot
// (04-contract §12; 09-event-format §5.3, a range a restore puts back). Fictional IDs.

import { describe, expect, it } from "vitest";
import { principalFromRow } from "./auth.ts";

const CONN = `ci_${"7".repeat(26)}`;
const SLOT = `sl_${"2".repeat(16)}`;
const row = (slots: string | null) => ({
  kind: "connection",
  state: "active",
  scopes: '["saveslot.read","saveslot.write"]',
  slots,
});

describe("principalFromRow: a connection's range", () => {
  it("no slots stored: every slot", () => {
    expect(principalFromRow("connection", CONN, row(null))).toMatchObject({
      visibility: { kind: "all" },
    });
  });

  it("a list: those slots", () => {
    expect(principalFromRow("connection", CONN, row(JSON.stringify([SLOT])))).toMatchObject({
      visibility: { kind: "scoped", slots: [{ slot: SLOT }] },
    });
  });

  it("an empty list: no slot, not every slot", () => {
    expect(principalFromRow("connection", CONN, row("[]"))).toMatchObject({
      visibility: { kind: "scoped", slots: [] },
    });
  });
});
