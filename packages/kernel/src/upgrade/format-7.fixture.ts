// A store of storage format 7 made of one of the kernel's format (by way of format 8,
// ./format-8.fixture.ts), for the tests of the step from 7 to 8 and of the steps before it.
// Format 7's DDL is format 8's minus what ./format-8-activity.ts adds: the tables `table_activity`
// and `activity_last_seen`, the column `principals.scope_seq`, and the head events' partial indexes
// of `log_events`. A later part of format 8 takes its own out here too.

import { META_KEYS } from "../store/format-v1.ts";
import type { Tx } from "../store/ports.ts";
import { toFormat8InTx } from "./format-8.fixture.ts";

/** Takes the store in `tx`, of the current format, back to the shape of format 7. */
export async function toFormat7InTx(tx: Tx): Promise<void> {
  await toFormat8InTx(tx);
  await tx.query("DROP TABLE table_activity");
  await tx.query("DROP TABLE activity_last_seen");
  await tx.query("ALTER TABLE principals DROP COLUMN scope_seq");
  for (const i of [
    "log_events_head_slot",
    "log_events_head_unslotted",
    "log_events_head_deletion",
    "log_events_head_actor",
  ])
    await tx.query(`DROP INDEX ${i}`);
  await tx.query("UPDATE meta SET value = '7' WHERE key = $1", [META_KEYS.storageFormat]);
}
