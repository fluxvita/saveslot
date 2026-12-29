// A store of storage format 8 made of one of the kernel's format, for the tests of the steps from 8
// and before it. Format 8's DDL is format 9's with what ./format-9.ts changes put back: the column
// `base_sources.corroboration_ends`, and `possibly_affected` in place of `affected_marks`, without the index
// and less what it adds to `principals`.

import { META_KEYS } from "../store/format-v1.ts";
import type { Tx } from "../store/ports.ts";
import { run8To9 } from "./format-9.ts";

/** Format 8's table of marks, as 0.6 made it; it never held a row. */
const POSSIBLY_AFFECTED_8 = [
  `CREATE TABLE possibly_affected (
  read_id BIGINT NOT NULL,
  actor TEXT COLLATE "C" NOT NULL,
  since_op BIGINT NOT NULL,
  PRIMARY KEY (read_id)
)`,
  "CREATE INDEX possibly_affected_actor ON possibly_affected (actor)",
];

/**
 * Takes the store in `tx`, of the kernel's format, back to the shape of format 8. The column is
 * back empty and last in its table, the old marks table back empty: nothing reads either, and the
 * step from 8 drops both.
 */
export async function toFormat8InTx(tx: Tx): Promise<void> {
  await tx.query(`ALTER TABLE base_sources ADD COLUMN corroboration_ends TEXT COLLATE "C"`);
  await tx.query("DROP INDEX external_keys_yielded");
  await tx.query("ALTER TABLE principals DROP COLUMN issuer");
  await tx.query("ALTER TABLE principals DROP CONSTRAINT principals_kind_check");
  await tx.query(
    "ALTER TABLE principals ADD CONSTRAINT principals_kind_check CHECK (kind IN ('user', 'connection', 'system'))",
  );
  await tx.query("DROP TABLE affected_marks");
  for (const st of POSSIBLY_AFFECTED_8) await tx.query(st);
  await tx.query("UPDATE meta SET value = '8' WHERE key = $1", [META_KEYS.storageFormat]);
}

/**
 * Brings the store in `tx`, of format 8, to format 9 with the step itself: for a test that took a
 * store back to an older format in place, filled it as a step does, and goes on with it.
 */
export async function fromFormat8InTx(tx: Tx): Promise<void> {
  await run8To9(tx);
  await tx.query("UPDATE meta SET value = '9' WHERE key = $1", [META_KEYS.storageFormat]);
}
