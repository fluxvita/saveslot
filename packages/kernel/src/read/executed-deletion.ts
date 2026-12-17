// The latest executed deletion of a slot (02-architecture §4 «Contract operations and internal
// operations», `lastExecutedDeletion`): the `seq` of the latest tombstone (`deletion.executed`,
// 09-event-format §5.9) whose header names the slot, one deletion concerning one slot. The service
// judges by it whether an `insight`'s comparison baseline still counts (12-artifacts/04-lifecycle
// §4). Nothing is written, no event made and no read recorded; the result stays in the service.

import type { SlotId } from "@fluxvita/saveslot-contract-core";
import type { ReadTx } from "../store/ports.ts";

/** The `seq` of the slot's latest tombstone, or undefined when none was executed on it. */
export async function lastExecutedDeletionInTx(
  tx: ReadTx,
  slot: SlotId,
): Promise<number | undefined> {
  const r = await tx.query<{ seq: string | number | null }>(
    "SELECT max(seq) AS seq FROM log_events WHERE type = 'deletion.executed' AND slot = $1",
    [slot],
  );
  const seq = r.rows[0]?.seq;
  return seq === null || seq === undefined ? undefined : Number(seq);
}
