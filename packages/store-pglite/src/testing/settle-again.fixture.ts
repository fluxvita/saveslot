// A `values.resettled` (09-event-format §5.14) of one row, appended and applied. Nothing in the
// kernel writes the event yet.

import {
  appendOperation,
  applyEvents,
  eventsOf,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";
import { expect } from "vitest";

/**
 * Settles the row again from its contributions, copying the block that last gave each item: with
 * `value` in place of its own, when given, which `apply` does not judge. `also`: the id of a field
 * to list which none of them gives.
 */
export async function settleAgain(
  store: TenantStore,
  on: { row?: string; entity?: string },
  by: { actor: string; at: string; value?: string | undefined; also?: string },
): Promise<number> {
  const id = (on.row ?? on.entity) as string;
  const { actor, at, value, also } = by;
  return store.write(async (tx) => {
    const given = await tx.query<{ body: string }>(
      `SELECT DISTINCT c.body, b.event_seq FROM base_sources b
       JOIN log_content c ON c.seq = b.given_seq AND c.path = b.given_path
       WHERE b.row_id = $1 ORDER BY b.event_seq`,
      [id],
    );
    const blocks = given.rows
      .map((x) => JSON.parse(x.body))
      .filter((b) => "value" in b)
      .map((b) => (value === undefined ? b : { ...b, value }));
    if (also === undefined) expect(blocks).not.toEqual([]);
    const o = await appendOperation(tx, {
      actor: actor as never,
      now: at as never,
      events: [
        {
          type: "values.resettled",
          v: 5,
          slot: (await tx.query<{ id: string }>("SELECT id FROM slots")).rows[0]?.id as never,
          blocks: {
            ctx: { now: at, today: at.slice(0, 10), ruleset_version: 1, policy_version: 1 },
            target: {},
            "rows/0": {
              table: (
                await tx.query<{ table_id: string }>(
                  "SELECT table_id FROM row_origins WHERE row_id = $1",
                  [id],
                )
              ).rows[0]?.table_id,
              [on.row === undefined ? "entity" : "row"]: id,
              fields: [
                ...new Set([...blocks.map((b) => b.field), ...(also === undefined ? [] : [also])]),
              ].sort(),
            },
            ...Object.fromEntries(blocks.map((b, k) => [`restated/${k}`, b])),
          },
        } as never,
      ],
    });
    await applyEvents(tx, eventsOf(o));
    return o.op;
  });
}
