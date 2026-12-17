// A store of storage format 6 made of one of format 7, for the tests of the step from 6 to 7.
// Format 6's DDL is format 7's minus exactly the column `read_log.origin` (./format-7.ts).

import { META_KEYS } from "../store/format-v1.ts";
import type { Tx } from "../store/ports.ts";

/** Takes the store in `tx`, of format 7, back to the shape of format 6. */
export async function toFormat6InTx(tx: Tx): Promise<void> {
  await tx.query("ALTER TABLE read_log DROP COLUMN origin");
  await tx.query("UPDATE meta SET value = '6' WHERE key = $1", [META_KEYS.storageFormat]);
}
