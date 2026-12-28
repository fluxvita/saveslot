// A store of storage format 8 made of one of the kernel's format, for the tests of the steps from 8
// and before it. Format 8's DDL is format 9's plus the column ./format-9.ts drops,
// without the index it adds.

import { META_KEYS } from "../store/format-v1.ts";
import type { Tx } from "../store/ports.ts";

/**
 * Takes the store in `tx`, of the kernel's format, back to the shape of format 8. The column is
 * back empty and last in its table: nothing reads it, and the step from 8 drops it.
 */
export async function toFormat8InTx(tx: Tx): Promise<void> {
  await tx.query(`ALTER TABLE base_sources ADD COLUMN corroboration_ends TEXT COLLATE "C"`);
  await tx.query("DROP INDEX external_keys_yielded");
  await tx.query("UPDATE meta SET value = '8' WHERE key = $1", [META_KEYS.storageFormat]);
}
