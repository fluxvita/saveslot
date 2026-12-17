// A store of storage format 5 made of one of the kernel's format (by way of format 6, ./format-6.fixture.ts), for the tests of the step from 5 to 6
// (store-pglite format-6-upgrade.test.ts and format-6-log-tables.test.ts, store-postgres
// upgrade.test.ts). There is no code of format 5 left to make such a store. Format 5's DDL is
// format 6's minus exactly: the kernel's indexes on the base tables and their version tables
// (`<table>__i_…`), the column `last_ver` of timeless tables, the table `entity_keys` (its indexes with it), the function `saveslot_text_sha256`,
// the tables `erased_stretches` and `deletion_versions`, the column `pending_items.other_writer`,
// and part 7's columns and table; and its log's tables are `events` and `content`, whose hash and
// checksum are text columns, in place of `log_events` and `log_content`.

import { META_KEYS } from "../store/format-v1.ts";
import type { Tx } from "../store/ports.ts";
import { toFormat6InTx } from "./format-6.fixture.ts";

const T = 'TEXT COLLATE "C"';

/** Format 5's log tables, as 0.1.0 to 0.3.0 made them, statement by statement. */
const FORMAT_5_LOG = [
  `CREATE TABLE events (
  seq BIGINT PRIMARY KEY CHECK (seq >= 1),
  header ${T} NOT NULL,
  header_hash ${T} NOT NULL,
  type ${T} NOT NULL,
  actor ${T} NOT NULL,
  at ${T} NOT NULL,
  op BIGINT NOT NULL,
  slot ${T},
  target_table ${T},
  target_row ${T},
  target_event BIGINT
)`,
  "CREATE INDEX events_op ON events (op)",
  "CREATE INDEX events_type ON events (type)",
  "CREATE INDEX events_slot ON events (slot, seq)",
  "CREATE INDEX events_target_row ON events (target_table, target_row, seq)",
  "CREATE INDEX events_target_event ON events (target_event)",
  `CREATE TABLE content (
  seq BIGINT NOT NULL,
  path ${T} NOT NULL,
  body ${T},
  checksum ${T},
  removed_by BIGINT,
  key_id ${T},
  placeholder_of BIGINT,
  PRIMARY KEY (seq, path),
  CHECK ((body IS NULL) = (checksum IS NULL)),
  CHECK (removed_by IS NULL OR body IS NULL),
  CHECK (placeholder_of IS NULL OR (body IS NULL AND removed_by IS NULL))
)`,
  // Each hash and checksum as the text it reads back as: what format 5 held.
  `INSERT INTO events SELECT seq, header, COALESCE(header_hash_text, encode(header_hash, 'hex')),
     type, actor, at, op, slot, target_table, target_row, target_event FROM log_events ORDER BY seq`,
  `INSERT INTO content SELECT seq, path, body, COALESCE(checksum_text, encode(checksum, 'hex')),
     removed_by, key_id, placeholder_of FROM log_content ORDER BY seq, path`,
  "DROP TABLE log_content",
  "DROP TABLE log_events",
] as const;

/**
 * Takes the store in `tx`, of the kernel's format, back to the shape of format 5 (first to 6). `DROP COLUMN` leaves a
 * dropped attribute behind, so a column added again has an `ordinal_position` one more than on a
 * real store of format 5: compare column names in order, not positions.
 */
export async function toFormat5InTx(tx: Tx): Promise<void> {
  await toFormat6InTx(tx);
  const idx = await tx.query<{ i: string }>(
    `SELECT indexname AS i FROM pg_indexes
      WHERE schemaname = 'public' AND tablename LIKE 't\\_%' AND indexname LIKE '%\\_\\_i\\_%'`,
  );
  for (const { i } of idx.rows) await tx.query(`DROP INDEX "${i}"`);
  const cols = await tx.query<{ t: string }>(
    `SELECT table_name AS t FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name LIKE 't\\_%' AND column_name = 'last_ver'`,
  );
  for (const { t } of cols.rows) await tx.query(`ALTER TABLE "${t}" DROP COLUMN last_ver`);
  await tx.query("DROP TABLE entity_keys");
  await tx.query("DROP FUNCTION saveslot_text_sha256(text)");
  await tx.query("ALTER TABLE pending_items DROP COLUMN other_writer");
  // Part 7, back as format 5 had it.
  await tx.query("ALTER TABLE slots DROP COLUMN frozen_by");
  await tx.query("ALTER TABLE deletions DROP COLUMN slot_id, DROP COLUMN closed_by");
  await tx.query("DROP TABLE deleted_slot_ids");
  await tx.query("ALTER TABLE request_keys DROP CONSTRAINT request_keys_pkey");
  await tx.query("ALTER TABLE request_keys ADD PRIMARY KEY (key)");
  await tx.query("DROP TABLE erased_stretches");
  await tx.query("DROP TABLE deletion_versions");
  // The column a linked table's read records its rows in.
  await tx.query("ALTER TABLE read_log DROP COLUMN fetched_rows");
  for (const s of FORMAT_5_LOG) await tx.query(s);
  await tx.query("UPDATE meta SET value = '5' WHERE key = $1", [META_KEYS.storageFormat]);
}
