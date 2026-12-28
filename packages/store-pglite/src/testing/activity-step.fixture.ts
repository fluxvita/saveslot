// What the step from format 7 fills from the log (kernel upgrade/format-8-activity.ts): the latest
// operation on each table (`table_activity`) and each principal's last range change
// (`principals.scope_seq`). A tenant taken back to format 7 and given the step has what `apply`
// kept live.

import { META_KEYS, STORAGE_FORMAT_VERSION, type TenantStore } from "@fluxvita/saveslot-kernel";
import {
  activity7To8,
  dropCorroborationEnds8To9,
  toFormat7InTx,
  yieldedIndex8To9,
} from "@fluxvita/saveslot-kernel/testing";
import { expect } from "vitest";

/** The rows the step fills, in a fixed order. */
export const activityFilled = (s: TenantStore) =>
  s.read(async (tx) => ({
    table_activity: (
      await tx.query(
        "SELECT table_id, slot_id, last_op::text AS last_op, at, actor FROM table_activity ORDER BY table_id",
      )
    ).rows,
    scope_seq: (
      await tx.query("SELECT id, scope_seq::text AS scope_seq FROM principals ORDER BY id")
    ).rows,
  }));

/** The latest operation on one table (`undefined` with no row). */
export const lastOpOf = async (s: TenantStore, table: string): Promise<number | undefined> => {
  const r = await s.read((tx) =>
    tx.query<{ n: unknown }>("SELECT last_op AS n FROM table_activity WHERE table_id = $1", [
      table,
    ]),
  );
  return r.rows[0] === undefined ? undefined : Number(r.rows[0].n);
};

/**
 * `s` taken back to format 7 (its activity tables and column gone) and given the step's activity
 * part, in place: what it fills is what it had. Expects `want` when given, else what `s` had.
 */
export async function stepGivesTheSame(
  s: TenantStore,
  want?: Awaited<ReturnType<typeof activityFilled>>,
): Promise<void> {
  const had = want ?? (await activityFilled(s));
  // One transaction, which leaves the format the store was opened with: a PostgreSQL store checks
  // it at the start of each. The step from 8 drops the column the way back put in and
  // makes the index it took away.
  await s.write(async (tx) => {
    await toFormat7InTx(tx);
    await activity7To8(tx);
    await dropCorroborationEnds8To9(tx);
    await yieldedIndex8To9(tx);
    await tx.query("UPDATE meta SET value = $1 WHERE key = $2", [
      String(STORAGE_FORMAT_VERSION),
      META_KEYS.storageFormat,
    ]);
  });
  expect(await activityFilled(s)).toEqual(had);
}
