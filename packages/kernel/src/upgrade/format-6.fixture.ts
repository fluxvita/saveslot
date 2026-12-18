// A store of storage format 6 made of one of the kernel's format (by way of format 7,
// ./format-7.fixture.ts), for the tests of the step from 6 to 7. Format 6's DDL is format 7's minus
// exactly the column `read_log.origin` (./format-7.ts).

import { META_KEYS } from "../store/format-v1.ts";
import type { Tx } from "../store/ports.ts";
import { toFormat7InTx } from "./format-7.fixture.ts";

/** Takes the store in `tx`, of the kernel's format, back to the shape of format 6. */
export async function toFormat6InTx(tx: Tx): Promise<void> {
  await toFormat7InTx(tx);
  await tx.query("ALTER TABLE read_log DROP COLUMN origin");
  await tx.query("UPDATE meta SET value = '6' WHERE key = $1", [META_KEYS.storageFormat]);
}
