// Fictional connections and read records for the dev mock and the tests. Type-only workspace imports,
// as in browsing-fixtures.ts.

import type { Connection, ReadRecord } from "@fluxvita/saveslot-contract";
import {
  MOCK_HEALTH_SLOT_ID,
  MOCK_LEDGER_SLOT_ID,
  MOCK_SOURCE_RECEIPT_ID,
} from "./browsing-fixtures.ts";
import { USER } from "./fixtures.ts";

export const MOCK_CONNECTIONS: readonly Connection[] = [
  {
    id: `ci_${"2".repeat(16)}`,
    name: "Desktop assistant",
    scopes: ["saveslot.read", "saveslot.write"],
    via: "token",
    created_at: "2026-11-02T08:00:00.000Z",
    last_used_at: "2026-12-14T09:15:00.000Z",
    last_activity_at: "2026-12-14T09:10:00.000Z",
  },
  {
    id: `ci_${"5".repeat(16)}`,
    name: "Health sync connector",
    scopes: ["saveslot.write"],
    slots: [{ slot: "health", slot_id: MOCK_HEALTH_SLOT_ID }],
    via: "oauth",
    client: "https://sync.example/client.json",
    created_at: "2026-11-20T08:00:00.000Z",
  },
  {
    id: `ci_${"6".repeat(16)}`,
    name: "Notes assistant",
    scopes: ["saveslot.read"],
    slots: [],
    via: "token",
    created_at: "2026-11-21T08:00:00.000Z",
  },
  {
    id: `ci_${"7".repeat(16)}`,
    name: "Old laptop",
    scopes: ["saveslot.read"],
    slots: [{ slot: "ledger", slot_id: MOCK_LEDGER_SLOT_ID }],
    via: "token",
    created_at: "2026-10-01T08:00:00.000Z",
    state: "revoked",
    revoked_at: "2026-11-30T08:00:00.000Z",
  },
];

const DESKTOP = {
  kind: "connection",
  id: `ci_${"2".repeat(16)}`,
  name: "Desktop assistant",
} as const;

/** The newest first, as `reads.list` gives them. */
export const MOCK_READS: readonly ReadRecord[] = [
  {
    read: `rd_${"1".repeat(16)}`,
    at: "2026-12-14T09:15:00.000Z",
    actor: DESKTOP,
    task: "monthly-review",
    operation: "query",
    slot: "ledger",
    table: "ledger.expenses",
    rows: [
      { target: { table: "ledger.expenses", row: `r_${"1".repeat(16)}` }, seq: 98 },
      { target: { table: "ledger.expenses", row: `r_${"2".repeat(16)}` }, seq: 100 },
    ],
    rows_total: 60,
  },
  {
    read: `rd_${"2".repeat(16)}`,
    at: "2026-12-14T09:12:00.000Z",
    actor: DESKTOP,
    operation: "sql",
    slot: "health",
    coarse: [{ table: "health.workouts", pos: 97 }],
  },
  {
    read: `rd_${"3".repeat(16)}`,
    at: "2026-12-14T09:00:00.000Z",
    actor: DESKTOP,
    operation: "sources",
    slot: "ledger",
    source: MOCK_SOURCE_RECEIPT_ID,
  },
  {
    read: `rd_${"4".repeat(16)}`,
    at: "2026-12-13T20:00:00.000Z",
    actor: { kind: "user", id: USER.id, name: USER.name },
    operation: "query",
    origin: { artifact: `ar_${"1".repeat(16)}`, rev: 2 },
  },
  {
    read: `rd_${"5".repeat(16)}`,
    at: "2026-11-15T08:00:00.000Z",
    actor: { kind: "connection", id: `ci_${"7".repeat(16)}`, name: "Old laptop", state: "revoked" },
    operation: "catalog",
    selfcheck: true,
  },
  // Over two slots: with no slot of its own, and listed under each; one of the tables was dropped since.
  {
    read: `rd_${"6".repeat(16)}`,
    at: "2026-11-14T08:00:00.000Z",
    actor: DESKTOP,
    operation: "sql",
    rows: [
      { target: { table: "ledger.expenses", row: `r_${"1".repeat(16)}` }, seq: 60 },
      {
        target: { table: "health.sleep", row: `r_${"3".repeat(16)}` },
        seq: 61,
        dropped_table: "t901",
      },
    ],
    rows_total: 2,
  },
];
