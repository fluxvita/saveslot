// The order of the step from storage format 5 to 6 (02-architecture §8 «The log's tables in the 5 → 6 step»):
// the log's tables are replaced first, and the old ones are dropped last, before the commit, under
// a bound on the wait for another session's lock. Nothing after the replacement reads the old
// tables, so a drop moved earlier would pass every test that upgrades a store; this one runs the
// step on a transaction that records each statement and answers every read with no rows (a store
// with no data: the proof compares two empty logs) and holds the order itself.

import { describe, expect, it } from "vitest";
import type { UpgradeTx } from "../store/upgrade.ts";
import { STEP_5_TO_6 } from "./format-6.ts";
import { DROP_LOCK_TIMEOUT } from "./log-tables.ts";

/** The statements the step sends, in order, on a store whose every read gives no rows. */
async function statements(): Promise<string[]> {
  const sent: string[] = [];
  const tx = {
    query: async (sql: string) => {
      sent.push(sql.replace(/\s+/g, " ").trim());
      return { rows: [], fields: [] };
    },
  } as unknown as UpgradeTx;
  await STEP_5_TO_6.run(tx, {} as never);
  return sent;
}

describe("the step from format 5 to 6, in order", () => {
  it("replaces the log's tables first and drops the old ones last, the drop's lock wait bounded", async () => {
    const sent = await statements();
    expect(sent[0]).toMatch(/^CREATE TABLE log_events\b/);
    expect(sent.slice(-4)).toEqual([
      `SET LOCAL lock_timeout = '${DROP_LOCK_TIMEOUT}'`,
      "DROP TABLE content",
      "DROP TABLE events",
      "SET LOCAL lock_timeout TO DEFAULT",
    ]);
    // Each old table dropped once, only there.
    expect(sent.filter((s) => /^DROP TABLE (content|events)$/.test(s))).toHaveLength(2);
  });
});
