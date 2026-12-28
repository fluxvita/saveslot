// Storage format v1: the kernel's own tables in a tenant's storage
// (docs/zh-CN/spec/02-architecture.md §8 «Storage format v1»). One DDL script shared by both backends.
//
// The spec lists each table's primary key, key columns and maintainer; the remaining columns here
// are the implementation's. Until the first public release of local mode the format is not frozen:
// modules implemented in P1 and later may refine columns, and such changes stay at version 1.
//
// Not here: business tables `t_<table>_v<n>`, version tables `t_<table>_v<n>__ver` and derived
// tables `d_<table>_v<n>`. Their shape follows each slot's compiled schema and they are created by
// `apply` / `schema`.
//
// Conventions:
// - Every text column uses the "C" collation (fixed session settings: kernel tables sort by "C").
// - `seq`, operation numbers and counts are BIGINT. Instants are TEXT in the event format's fixed
//   form (`2026-11-10T04:41:07.123Z`), which sorts correctly under "C"; the database never parses
//   them, so no time zone database is involved.
// - Values that are JSON in the event format are stored as their JCS text (TEXT), never as JSONB,
//   so bytes, key order and decimal strings survive unchanged on both backends.
// - Columns holding user content (or values computed from it) are marked "content" in comments:
//   physical deletion must clear them.

/**
 * The storage format. 2: the version table's `no_value` column (a state entity without a value on a
 * stretch, told apart from an empty field). 3: `base_sources` holds every kind of source an item has,
 * for a deletion's replay: an interval's sources (`interval`) and the operation's sources beside
 * value sources. 4: `schema_versions.switched_seq` (where a version took effect, for reading as of a
 * moment) and its state `failed` (a migration that failed). 5: `base_sources.given_seq` and
 * `given_path` (where an item's latest judgement and content are, once a deletion restated it) and
 * `pending_blocks` (the blocks a pending deletion lists). 6: the kernel's indexes on base and version
 * tables from the compiled definition (../apply/indexes.ts), timeless tables' `last_ver`, the entity
 * key index `entity_keys`, and the log's tables `log_events` and `log_content` in place of `events` and `content`, hashes and
 * checksums stored as bytes (../upgrade/log-tables.ts). 7: `read_log.origin`, the read origin the
 * service gives a read made for an Artifact (../upgrade/format-7.ts). 8: what `activity` reads
 * (../upgrade/format-8.ts). 9: `base_sources` without the column `corroboration_ends`, the index of
 * `external_keys` by `yielded_row`, and `affected_marks`, the impact query's marks, in place of
 * `possibly_affected`; it also keeps out the releases that do not know a `page_action`
 * (../upgrade/format-9.ts). A store of format 5 or later is upgraded in place (../upgrade); an
 * older one is refused, not migrated.
 */
export const STORAGE_FORMAT_VERSION = 9;

/** Where a table's state comes from (§3 «The log is the only source of truth»). */
export type StateClass = "fact" | "materialized" | "local";

export interface KernelTable {
  readonly name: string;
  readonly class: StateClass;
  /** Materialized tables only: compared by `log.reconcile` (§8 "Replay comparison" column). */
  readonly reconciled?: boolean | "structure";
  readonly ddl: string;
}

const T = 'TEXT COLLATE "C"';

/**
 * Fixed session settings (§8 «Fixed session settings»). Applied on every connection by the backend.
 * The database encoding must be UTF8 (checked at open; it cannot be set per session).
 */
export const SESSION_SETTINGS = [
  "SET client_encoding = 'UTF8'",
  "SET TIME ZONE 'UTC'",
  "SET datestyle = 'ISO, YMD'",
  "SET intervalstyle = 'iso_8601'",
  "SET extra_float_digits = 3",
  // String literals printed into restricted SQL keep backslashes as they are (11 «Processing steps» 8).
  "SET standard_conforming_strings = on",
] as const;

/** The key index by the row that yielded a key: few entries have one. Also what format 9 adds. */
export const EXTERNAL_KEYS_YIELDED_DDL =
  "CREATE INDEX external_keys_yielded ON external_keys (yielded_row) WHERE yielded_row IS NOT NULL;";

/** `erased_stretches`: the same statement where the tables are made and where format 6 adds it. */
/**
 * The latest operation on each table (§8 «The current state», from format 8): read by the `tables`
 * mode of `activity`. One row per table some operation has touched; a linked table has none.
 */
export const TABLE_ACTIVITY_DDL = `CREATE TABLE table_activity (
  table_id ${T} PRIMARY KEY,
  slot_id ${T} NOT NULL,
  last_op BIGINT NOT NULL,          -- operation number of the latest operation that touched it
  at ${T} NOT NULL,                 -- that operation's recorded instant
  actor ${T} NOT NULL               -- and its principal
);
CREATE INDEX table_activity_slot ON table_activity (slot_id, last_op);`;

/**
 * The impact query's marks (03-data-model/02-integrity-and-records.md «Querying the reads a
 * correction affects»; ../write/affected-reads.ts): one per earlier read and target it reached, per
 * stretch of business time on a state table (one write may give a target several). `read_id` is
 * the read's `read_log.read_id`; `since_op` the operation that set it. `lifted_by` is the privacy
 * deletion that set it aside (its value held again on that deletion's confirmation): a mark set
 * aside is in no read result and no count. A table-level mark (past the cap on one write's marks)
 * is one per (connection instance, table): no read, target or stretch, with the connection
 * instance in `actor` and the time of the latest read it stands for in `read_at`. IDs, operation
 * numbers and times only: no entity key, no value. The step from format 8 adds it
 * (../upgrade/format-9.ts).
 */
export const AFFECTED_MARKS_DDL = `CREATE TABLE affected_marks (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  read_id ${T},                     -- NULL for a table-level mark
  table_id ${T} NOT NULL,
  target ${T},                      -- row / entity ID; NULL for a table-level mark
  reason ${T} NOT NULL CHECK (reason IN ('revoke', 'correct', 'retroactive', 'plan_changed')),
  since_op BIGINT NOT NULL,
  valid_from ${T},                  -- a state table's stretch [valid_from, valid_to); NULL: none
  valid_to ${T},                    -- NULL: open to the end (or no stretch)
  lifted_by ${T},                   -- the deletion that set it aside; NULL: in effect
  actor ${T},                       -- a table-level mark's connection instance
  read_at ${T},                     -- and the time of the latest read it stands for
  CHECK ((read_id IS NULL) = (target IS NULL)),
  CHECK ((read_id IS NULL) = (actor IS NOT NULL AND read_at IS NOT NULL)),
  CHECK (read_id IS NOT NULL OR lifted_by IS NULL)
);
CREATE INDEX affected_marks_read ON affected_marks (read_id);
CREATE INDEX affected_marks_target ON affected_marks (table_id, target);
CREATE INDEX affected_marks_actor ON affected_marks (actor, table_id) WHERE actor IS NOT NULL;
CREATE INDEX affected_marks_lifted ON affected_marks (lifted_by) WHERE lifted_by IS NOT NULL;`;

/** The moment each principal last called `activity` (§8, from format 8): not a read record. */
export const ACTIVITY_LAST_SEEN_DDL = `CREATE TABLE activity_last_seen (
  actor ${T} PRIMARY KEY,
  at ${T} NOT NULL
);`;

/**
 * The head events' partial indexes of `log_events` (§8 «The index columns of `log_events`», from
 * format 8): those with a slot, those with none, and the deletions', each by `seq` within; and
 * every head by its actor, for a principal's last operation (`Connection.last_used_at`: an
 * operation's member events have its head's actor and recorded instant).
 */
export const LOG_EVENTS_HEAD_INDEXES: readonly string[] = [
  "CREATE INDEX log_events_head_slot ON log_events (slot, seq) WHERE seq = op AND slot IS NOT NULL;",
  "CREATE INDEX log_events_head_unslotted ON log_events (seq) WHERE seq = op AND slot IS NULL;",
  "CREATE INDEX log_events_head_deletion ON log_events (slot, seq) WHERE seq = op AND type IN ('deletion.confirmed', 'deletion.cancelled', 'deletion.executed');",
  "CREATE INDEX log_events_head_actor ON log_events (actor, seq) WHERE seq = op;",
];

export const ERASED_STRETCHES_DDL = `CREATE TABLE erased_stretches (
  table_id ${T} NOT NULL,           -- the base table's ID
  row_id ${T} NOT NULL,             -- row or entity ID
  rec_from BIGINT NOT NULL,         -- o: the stretch's first operation
  rec_to BIGINT NOT NULL,           -- c: the deletion's confirmation, the stretch's end (excluded)
  PRIMARY KEY (table_id, row_id, rec_to)
);`;

/**
 * A row's or entity's versions given by a deletion confirmation or a cancellation that changed it by
 * its metadata (01-objects «The version mark ver»: its `results/<k>/target` lists the row with an outcome
 * other than `sources_changed`), whether or not it opened or closed a cell of it: such an operation
 * is one of the row's versions (./version-ops.ts). By table ID, not physical table; IDs and
 * operation numbers only.
 */
export const DELETION_VERSIONS_DDL = `CREATE TABLE deletion_versions (
  table_id ${T} NOT NULL,           -- the base table's ID
  row_id ${T} NOT NULL,             -- row or entity ID
  op BIGINT NOT NULL,               -- the deletion.confirmed / deletion.cancelled seq
  PRIMARY KEY (table_id, row_id, op)
);`;

/** Whether a cell closed at o is at a stretch's start, by table and row (./version-ops.ts). One statement. */
export const ERASED_STRETCHES_INDEX =
  "CREATE INDEX erased_stretches_start ON erased_stretches (table_id, row_id, rec_from);";

/**
 * The entity key index (format 6 on), one statement an item: the upgrade to format 6 sends them one
 * by one. Locating by key goes by the SHA-256 of `key_token` (a key may hold several texts of up to
 * 8 KB, past what a B-tree entry holds), compared with the token itself; the latest written by
 * `last_ver DESC, entity_id`.
 */
export const ENTITY_KEYS_DDL: readonly string[] = [
  `CREATE TABLE entity_keys (
  entity_id ${T} PRIMARY KEY,
  table_id ${T} NOT NULL,
  key_token ${T},                   -- JCS array of the key values; NULL once a key block is cleared; content
  key_values ${T} NOT NULL,         -- JCS object of the stored key values by field ID; content
  origin_seq BIGINT NOT NULL,       -- row_origins.origin_seq: the write.base giving the key
  last_ver BIGINT NOT NULL     -- the operation of its ver in the current version table; 0: none
);`,
  "CREATE INDEX entity_keys_token ON entity_keys (table_id, saveslot_text_sha256(key_token));",
  "CREATE INDEX entity_keys_recent ON entity_keys (table_id, last_ver DESC, entity_id);",
];

export const KERNEL_TABLES: readonly KernelTable[] = [
  // ---- (a) facts ----
  // The log's own tables (§8 «Storage format v1»: `log_events`, `log_content`). An event header hash and a
  // block checksum are stored as 32 bytes when they are 64 lowercase hex characters (all the kernel
  // writes), else as their text in the nullable column beside (corruption, an old defect): read
  // back, both give the same text (log-columns.ts), so what export writes and what verify reports
  // do not depend on the column (§8 «Storage format v1», «How hashes and checksums are stored»). The step from format 5 has
  // its own copy of this DDL (../upgrade/log-tables.ts).
  {
    name: "log_events",
    class: "fact",
    ddl: `CREATE TABLE log_events (
  seq BIGINT PRIMARY KEY CHECK (seq >= 1),
  header ${T} NOT NULL,             -- JCS text of the event header; authoritative
  header_hash BYTEA                 -- SHA-256 of the header bytes, when stored as 64 lowercase hex
    CHECK (octet_length(header_hash) = 32),
  header_hash_text ${T}             -- the stored hash text when it is not that
    CHECK (header_hash_text !~ '^[0-9a-f]{64}$'),
  -- Index columns, derived from the header; verify checks them against it.
  type ${T} NOT NULL,
  actor ${T} NOT NULL,
  at ${T} NOT NULL,
  op BIGINT NOT NULL,               -- operation number; equals seq for a head event
  slot ${T},
  -- Index columns derived from the metadata block "target".
  target_table ${T},
  target_row ${T},                  -- row or entity ID
  target_event BIGINT,              -- referenced event seq (origin_event, by_event)
  CHECK ((header_hash IS NULL) <> (header_hash_text IS NULL))
);
CREATE INDEX log_events_op ON log_events (op);
CREATE INDEX log_events_type ON log_events (type);
CREATE INDEX log_events_slot ON log_events (slot, seq);
CREATE INDEX log_events_target_row ON log_events (target_table, target_row, seq);
CREATE INDEX log_events_target_event ON log_events (target_event);
${LOG_EVENTS_HEAD_INDEXES.join("\n")}`,
  },
  {
    name: "log_content",
    class: "fact",
    ddl: `CREATE TABLE log_content (
  seq BIGINT NOT NULL,
  path ${T} NOT NULL,
  body ${T},                        -- JCS text of the block; content for data blocks
  checksum BYTEA                    -- SHA-256 of the body bytes, when stored as 64 lowercase hex;
    CHECK (octet_length(checksum) = 32), -- content (computed from it)
  checksum_text ${T}                -- the stored checksum text when it is not that; content
    CHECK (checksum_text !~ '^[0-9a-f]{64}$'),
  removed_by BIGINT,                -- seq of the tombstone that cleared the block
  key_id ${T},                      -- reserved for encryption
  placeholder_of BIGINT,            -- staging storage of an import only: pending-deletion placeholder
  PRIMARY KEY (seq, path),
  CHECK (checksum IS NULL OR checksum_text IS NULL),
  CHECK ((body IS NULL) = (checksum IS NULL AND checksum_text IS NULL)),
  CHECK (removed_by IS NULL OR body IS NULL),
  CHECK (placeholder_of IS NULL OR (body IS NULL AND removed_by IS NULL))
);`,
  },

  // ---- (b) materialized state, maintained only by apply ----
  {
    name: "principals",
    class: "materialized",
    reconciled: true,
    ddl: `CREATE TABLE principals (
  id ${T} PRIMARY KEY,
  kind ${T} NOT NULL CHECK (kind IN ('user', 'connection', 'member', 'system')),
  name ${T},                        -- user-given name of a connection; a member's label
  scopes ${T},                      -- JCS array of scopes
  slots ${T},                       -- JCS array of slot IDs; NULL = all slots
  via ${T},
  client ${T},
  state ${T} NOT NULL CHECK (state IN ('active', 'revoked', 'disabled')),
  registered_seq BIGINT NOT NULL,
  scope_seq BIGINT,                 -- seq of its latest principal.scope_changed (activity)
  issuer ${T}                       -- a connection's: the user or member that registered it
);`,
  },
  {
    name: "slots",
    class: "materialized",
    reconciled: true,
    ddl: `CREATE TABLE slots (
  id ${T} PRIMARY KEY,
  name ${T} NOT NULL,
  timezone ${T} NOT NULL,
  current_sv INTEGER,
  policy_seq BIGINT,
  policy_version INTEGER,
  -- The whole-slot deletion that froze it, while that deletion is pending (09 §5.9 «Deleting a whole slot»)
  frozen_by ${T}
);`,
  },
  {
    name: "schema_versions",
    class: "materialized",
    reconciled: true,
    ddl: `CREATE TABLE schema_versions (
  slot_id ${T} NOT NULL,
  sv INTEGER NOT NULL,
  compiled_seq BIGINT NOT NULL,     -- seq of the schema.compiled event holding the definition
  draft_id ${T} NOT NULL,           -- the draft compiled into it
  switched_seq BIGINT,              -- seq of the schema.switched that made it current; NULL: never
  -- A number is the draft's from its schema.compiled on and is never used again: pending until
  -- switched to or given up, rejected and superseded rows stay (09 §5.5 target_version). failed:
  -- its migration failed (schema.migration_failed), not a decision, so not rejected.
  state ${T} NOT NULL
    CHECK (state IN ('pending', 'current', 'retired', 'rejected', 'superseded', 'failed')),
  PRIMARY KEY (slot_id, sv)
);`,
  },
  {
    name: "migrations",
    class: "materialized",
    reconciled: true,
    ddl: `CREATE TABLE migrations (
  id ${T} PRIMARY KEY,
  slot_id ${T} NOT NULL,
  draft_id ${T} NOT NULL,
  from_sv INTEGER NOT NULL,
  target_sv INTEGER NOT NULL,
  state ${T} NOT NULL
);`,
  },
  {
    name: "catalog",
    class: "materialized",
    reconciled: "structure",
    ddl: `CREATE TABLE catalog (
  table_id ${T} NOT NULL,
  sv INTEGER NOT NULL,
  slot_id ${T} NOT NULL,
  structure ${T} NOT NULL,          -- JCS: names, types, units, descriptions of the table and fields
  profile ${T},                     -- JCS; not reconciled
  samples ${T},                     -- JCS; value samples, content; not reconciled
  PRIMARY KEY (table_id, sv)
);`,
  },
  {
    name: "base_sources",
    class: "materialized",
    reconciled: true,
    ddl: `CREATE TABLE base_sources (
  event_seq BIGINT NOT NULL,        -- the item's write.base, or the schema.switched of a constant
  row_id ${T} NOT NULL,             -- row or entity ID
  field_id ${T} NOT NULL,           -- field ID, or 'existence'
  k INTEGER NOT NULL,               -- item index
  n INTEGER NOT NULL,               -- position in the item's source list
  source_kind ${T} NOT NULL CHECK (source_kind IN ('value', 'operation', 'schema_const', 'interval')),
  source_seq BIGINT,                -- source.recorded seq
  carried_event BIGINT,             -- carried contribution: write.base seq, field, item
  carried_field ${T},
  carried_k INTEGER,
  schema_const_sv INTEGER,
  status ${T} NOT NULL,             -- current status of the item (latest event that gave it)
  valid_from ${T},                  -- state tables: resolved interval; content
  valid_to ${T},
  corroborated BOOLEAN NOT NULL DEFAULT FALSE,
  reverted ${T},                    -- JCS: [{op, intervals}] registered by undo / take_previous
  given_seq BIGINT,                 -- the deletion event whose restated/<k> last gave the item's
  given_path ${T},                  -- content (a value, no_value, uncovered); NULL: its own block
  PRIMARY KEY (event_seq, row_id, field_id, k, n)
);
CREATE INDEX base_sources_row ON base_sources (row_id, field_id);
CREATE INDEX base_sources_source ON base_sources (source_seq);
CREATE INDEX base_sources_carried ON base_sources (carried_event, carried_field, carried_k);`,
  },
  {
    name: "block_deps",
    class: "materialized",
    reconciled: true,
    ddl: `CREATE TABLE block_deps (
  seq BIGINT NOT NULL,
  path ${T} NOT NULL,
  n INTEGER NOT NULL,
  dep_event BIGINT NOT NULL,
  dep_field ${T} NOT NULL,          -- field ID, or 'existence'
  dep_k INTEGER NOT NULL,
  dep_kind ${T} NOT NULL CHECK (dep_kind IN ('deps', 'carried')),
  PRIMARY KEY (seq, path, n)
);
CREATE INDEX block_deps_dep ON block_deps (dep_event, dep_field, dep_k);`,
  },
  {
    // The blocks a pending deletion lists (09 §5.9 `positions`): read no more from its confirmation
    // on (09 §3.3 «Pending deletion»), cleared by its tombstone, readable again when it is cancelled and no
    // other pending deletion lists them. One row a deletion and block.
    name: "pending_blocks",
    class: "materialized",
    reconciled: true,
    ddl: `CREATE TABLE pending_blocks (
  seq BIGINT NOT NULL,
  path ${T} NOT NULL,
  deletion_seq BIGINT NOT NULL,     -- the deletion.confirmed listing the block
  PRIMARY KEY (seq, path, deletion_seq)
);
CREATE INDEX pending_blocks_deletion ON pending_blocks (deletion_seq);`,
  },
  {
    name: "row_origins",
    class: "materialized",
    reconciled: true,
    ddl: `CREATE TABLE row_origins (
  row_id ${T} PRIMARY KEY,
  table_id ${T} NOT NULL,
  origin_seq BIGINT NOT NULL        -- write.base that first created it (latest given wins)
);`,
  },
  {
    name: "sources",
    class: "materialized",
    reconciled: true,
    ddl: `CREATE TABLE sources (
  seq BIGINT PRIMARY KEY,           -- source.recorded seq
  source_id ${T} NOT NULL UNIQUE,   -- external s_… ID
  kind ${T} NOT NULL,
  level ${T},
  slot_id ${T} NOT NULL,
  deletion_state ${T} NOT NULL CHECK (deletion_state IN ('present', 'pending_deletion', 'removed'))
);`,
  },
  {
    name: "partitions",
    class: "materialized",
    reconciled: true,
    ddl: `CREATE TABLE partitions (
  derived_table_id ${T} NOT NULL,
  partition_id ${T} NOT NULL,
  group_key ${T},                   -- JCS of the grouping key values; content, cleared on deletion
  PRIMARY KEY (derived_table_id, partition_id)
);`,
  },
  {
    name: "derived_reads",
    class: "materialized",
    reconciled: true,
    ddl: `CREATE TABLE derived_reads (
  derived_seq BIGINT NOT NULL,      -- write.derived seq
  base_table_id ${T} NOT NULL,
  partition_id ${T} NOT NULL,
  rule_version INTEGER NOT NULL,
  read_pos BIGINT NOT NULL,
  PRIMARY KEY (derived_seq, base_table_id, partition_id)
);`,
  },
  {
    name: "counts",
    class: "materialized",
    reconciled: true,
    ddl: `CREATE TABLE counts (
  table_id ${T} NOT NULL,
  partition_key ${T} NOT NULL,      -- '' for the whole table
  row_count BIGINT NOT NULL,
  PRIMARY KEY (table_id, partition_key)
);`,
  },
  {
    name: "table_activity",
    class: "materialized",
    reconciled: true,
    ddl: TABLE_ACTIVITY_DDL,
  },
  {
    name: "pending_items",
    class: "materialized",
    reconciled: true,
    ddl: `CREATE TABLE pending_items (
  id ${T} PRIMARY KEY,              -- pi_…
  type ${T} NOT NULL,
  slot_id ${T},
  target_table ${T},
  target_row ${T},
  state ${T} NOT NULL,
  decision ${T},                    -- how a resolved item was resolved
  version_op BIGINT NOT NULL,       -- operation number of the latest content change
  -- Rebuilt from \`target.other_writer\` of the item's \`item.refreshed\` (written only by a write
  -- or a resolution request, the first time only the user session may confirm the item while its
  -- cause is not \`other_writer\`): set then, never cleared, kept when the item is superseded and
  -- restored. An item created with cause \`other_writer\` keeps it false; the cause carries the
  -- fact. The table's last column, with a constant default: the step from 5 to 6 adds it to an
  -- existing table, where it lands last, and old rows read false.
  other_writer BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX pending_items_target ON pending_items (target_table, target_row);`,
  },
  {
    name: "pending_entries",
    class: "materialized",
    reconciled: true,
    ddl: `CREATE TABLE pending_entries (
  item_id ${T} NOT NULL,
  n INTEGER NOT NULL,
  content_seq BIGINT NOT NULL,      -- where the entry block is
  content_path ${T} NOT NULL,
  PRIMARY KEY (item_id, n)
);`,
  },
  {
    name: "flags",
    class: "materialized",
    reconciled: true,
    ddl: `CREATE TABLE flags (
  table_id ${T} NOT NULL,
  row_id ${T} NOT NULL,
  flag ${T} NOT NULL,
  item_id ${T} NOT NULL,
  fields ${T},                      -- JCS array of field IDs
  spans ${T},                       -- JCS array of the item's spans (state tables)
  PRIMARY KEY (table_id, row_id, flag, item_id)
);`,
  },
  {
    name: "request_keys",
    class: "materialized",
    reconciled: true,
    ddl: `CREATE TABLE request_keys (
  key ${T} NOT NULL,                -- request key or explicit idempotency key; content
  op BIGINT NOT NULL,
  at ${T} NOT NULL,
  fingerprint ${T},                 -- explicit idempotency keys: request content fingerprint
  -- A key used again past its window: a row for each operation, the latest the one in force
  PRIMARY KEY (key, op)
);
CREATE INDEX request_keys_at ON request_keys (at);`,
  },
  {
    name: "deletions",
    class: "materialized",
    reconciled: true,
    ddl: `CREATE TABLE deletions (
  id ${T} PRIMARY KEY,
  kind ${T} NOT NULL,
  state ${T} NOT NULL CHECK (state IN ('pending', 'cancelled', 'executed')),
  due_at ${T} NOT NULL,
  confirmed_seq BIGINT NOT NULL,
  -- A whole-slot deletion's slot, and on each deletion its tombstone lists, that slot and the
  -- whole-slot deletion that closed it (09 §5.9 «Deleting a whole slot», §5.12)
  slot_id ${T},
  closed_by ${T}
);
CREATE INDEX deletions_due ON deletions (state, due_at);`,
  },
  {
    // Wholly deleted slots: their IDs are not used again, and no table or rule number at or below
    // the highest they used is given again (the numbering floor; 09 §1.4, §5.9, §5.12).
    name: "deleted_slot_ids",
    class: "materialized",
    reconciled: true,
    ddl: `CREATE TABLE deleted_slot_ids (
  slot_id ${T} PRIMARY KEY,
  max_table ${T},
  max_rule ${T}
);`,
  },
  {
    name: "external_keys",
    class: "materialized",
    reconciled: true,
    ddl: `CREATE TABLE external_keys (
  table_id ${T} NOT NULL,
  key_values ${T} NOT NULL,         -- JCS array of the key values; content
  holder_row ${T} NOT NULL,
  yielded_row ${T},                 -- key_from: the revoked row that gave the key up
  state ${T} NOT NULL CHECK (state IN ('present', 'frozen')),
  frozen_by ${T},                   -- JCS array of deletion IDs; unfrozen when empty
  PRIMARY KEY (table_id, key_values)
);
CREATE INDEX external_keys_holder ON external_keys (holder_row);
${EXTERNAL_KEYS_YIELDED_DDL}`,
  },
  {
    // decisions/table-indexes-format-6.md §3: one row an entity of a state table with
    // `entity_key`, by `row_origins`; built from the stored blocks of its creating event.
    name: "entity_keys",
    class: "materialized",
    reconciled: true,
    ddl: ENTITY_KEYS_DDL.join("\n"),
  },
  {
    name: "premise_decls",
    class: "materialized",
    reconciled: true,
    ddl: `CREATE TABLE premise_decls (
  op BIGINT NOT NULL,
  op_index INTEGER NOT NULL,
  decl_index INTEGER NOT NULL,
  dep_table ${T} NOT NULL,
  dep_row ${T} NOT NULL,
  target_table ${T} NOT NULL,
  target_row ${T} NOT NULL,
  fields ${T},                      -- JCS array of field IDs; NULL = whole row
  range_kind ${T} NOT NULL CHECK (range_kind IN ('whole', 'from_now', 'row_time', 'given')),
  valid ${T},                       -- JCS of the business time; content, cleared by tombstones
  seen_op BIGINT NOT NULL,          -- the ver as given (its op and restore count), not where it
  seen_restore_count INTEGER NOT NULL, -- reads: that goes by 04-contract §15, see seenOfVer
  state ${T} NOT NULL CHECK (state IN ('current', 'changed')),
  reason ${T},
  since BIGINT,
  declarer ${T} NOT NULL,
  PRIMARY KEY (op, op_index, decl_index)
);
CREATE INDEX premise_decls_target ON premise_decls (target_row);`,
  },
  {
    name: "premise_edges",
    class: "materialized",
    reconciled: true,
    ddl: `CREATE TABLE premise_edges (
  item_event BIGINT NOT NULL,       -- event holding the item
  field_id ${T} NOT NULL,           -- field ID, or 'existence'
  k INTEGER NOT NULL,
  target ${T} NOT NULL,             -- premise target row or entity ID; '*' for a clearing entry
  decl_op BIGINT NOT NULL,
  decl_op_index INTEGER NOT NULL,
  decl_index INTEGER,               -- NULL for a clearing entry (points at the clearing op)
  PRIMARY KEY (item_event, field_id, k, target)
);
CREATE INDEX premise_edges_target ON premise_edges (target);`,
  },
  {
    // A row's or entity's stretch of record time a tombstone erased from its version cells (the
    // decision record version-table-after-erasure.md §3, §4): [rec_from, rec_to) is [o, c), c the
    // deletion's confirmation, o the earliest write of the row whose contribution blocks it lists.
    // No field, no business time, no value; by table ID, not physical table.
    name: "erased_stretches",
    class: "materialized",
    reconciled: true,
    ddl: `${ERASED_STRETCHES_DDL}\n${ERASED_STRETCHES_INDEX}`,
  },
  {
    // A row's versions given by a deletion that changed it, cell or not (`DELETION_VERSIONS_DDL`).
    name: "deletion_versions",
    class: "materialized",
    reconciled: true,
    ddl: DELETION_VERSIONS_DDL,
  },
  // fts (full-text index) is listed in §8 but not built in v1.

  // ---- (c) local runtime state: not exported, not replayed ----
  {
    name: "meta",
    class: "local",
    ddl: `CREATE TABLE meta (
  key ${T} PRIMARY KEY,
  value ${T} NOT NULL
);`,
  },
  {
    name: "read_log",
    class: "local",
    // One row per read (03-data-model/02-integrity-and-records.md «Read record»): what it read, the
    // shape of its query, and its business time condition. No values; the condition is the only
    // caller-given value kept (impact queries need it).
    ddl: `CREATE TABLE read_log (
  read_id ${T} PRIMARY KEY,         -- rd_…
  n BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,  -- order of recording
  actor ${T} NOT NULL,
  task ${T},
  at ${T} NOT NULL,                 -- the entry's "now"
  pos BIGINT NOT NULL,              -- the position of the state read (an operation number)
  operation ${T} NOT NULL CHECK (operation IN
    ('query', 'sql', 'history', 'sources', 'catalog', 'pending', 'deletion_preview')),
  selfcheck BOOLEAN NOT NULL DEFAULT FALSE,
  historical BOOLEAN NOT NULL DEFAULT FALSE,  -- read as of a record time: not a read of versions in effect
  slot_id ${T},
  sv INTEGER,
  table_id ${T},
  shape ${T},                       -- structural fingerprint of the query; no user values
  valid ${T},                       -- business time condition (JCS)
  source_id ${T},                   -- a source read in full
  -- A derived table computed when read (02-integrity «Querying the reads a correction affects»): the version of its rule and the
  -- evaluation time (at, which may differ from the entry's "now"). NULL on any other read.
  rule_version INTEGER,
  evaluated_at ${T},
  -- A linked table read (04-contract «Reading linked tables»): the rows its provider gave. NULL on any other
  -- read. As the step from format 5 adds it (../upgrade/format-6.ts).
  fetched_rows BIGINT,
  -- The read origin (12-artifacts/03-evaluation «Read records and read origin»): an object the
  -- service gives, kept as it is; NULL on a read made for no Artifact. Last, as the step from
  -- format 6 adds it (../upgrade/format-7.ts).
  origin JSONB
);
CREATE INDEX read_log_at ON read_log (at);
CREATE INDEX read_log_actor ON read_log (actor, n);`,
  },
  {
    name: "read_log_rows",
    class: "local",
    // What a read got: a row, entity or partition with the version read, one per entity on state
    // tables; or a table-level record (target NULL: the table as of the read's position).
    ddl: `CREATE TABLE read_log_rows (
  read_id ${T} NOT NULL,
  k INTEGER NOT NULL,               -- order within the read
  table_id ${T} NOT NULL,
  target ${T},                      -- row / entity / partition ID; NULL for a table-level record
  ver_op BIGINT,
  ver_restore_count INTEGER,
  PRIMARY KEY (read_id, k)
);
CREATE INDEX read_log_rows_target ON read_log_rows (table_id, target);`,
  },
  {
    name: "last_read",
    class: "local",
    // The version each actor (and task) last read, for the fallback (04-contract §2). For `sv` the
    // target is the slot ID and `op` is the schema version.
    ddl: `CREATE TABLE last_read (
  actor ${T} NOT NULL,
  task ${T} NOT NULL DEFAULT '',
  target ${T} NOT NULL,             -- row / entity ID, slot ID (sv) or pending item ID
  kind ${T} NOT NULL CHECK (kind IN ('ver', 'sv', 'item')),
  op BIGINT NOT NULL,
  restore_count INTEGER NOT NULL,
  read_id ${T} NOT NULL,            -- the read it came from
  PRIMARY KEY (actor, task, target, kind)
);`,
  },
  {
    name: "activity_last_seen",
    class: "local",
    ddl: ACTIVITY_LAST_SEEN_DDL,
  },
  {
    name: "affected_marks",
    class: "local",
    ddl: AFFECTED_MARKS_DDL,
  },
  {
    name: "field_name_usage",
    class: "local",
    ddl: `CREATE TABLE field_name_usage (
  actor ${T} NOT NULL,
  table_id ${T} NOT NULL,
  field_id ${T} NOT NULL,
  last_at ${T} NOT NULL,
  uses BIGINT NOT NULL,
  PRIMARY KEY (actor, table_id, field_id)
);`,
  },
  {
    name: "task_cursors",
    class: "local",
    ddl: `CREATE TABLE task_cursors (
  task ${T} PRIMARY KEY,
  cursor ${T} NOT NULL
);`,
  },
  {
    name: "residue_progress",
    class: "local",
    ddl: `CREATE TABLE residue_progress (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  tombstone_seq BIGINT NOT NULL     -- residue purged up to this tombstone
);`,
  },
];

/** Keys of the `meta` table. */
export const META_KEYS = {
  storageFormat: "storage_format",
  tenantId: "tenant_id",
  /**
   * The local mode's (PGlite) ownership epoch. The server mode (PostgreSQL) keeps the row a store
   * was created with and neither reads nor writes it (02-architecture §7).
   */
  ownershipEpoch: "ownership_epoch",
  /** The server mode: the tenant sealed by an import in progress, its writes refused (§8). */
  sealed: "sealed",
  /**
   * The server mode: the whole tenant's deletion the tenant is frozen for, by its number: written
   * when the deletion starts, cleared when it is withdrawn (02-architecture §9 «Deleting a whole tenant (server mode)»,
   * «Two records of the freeze»). Read by the deletion only; the tenant's reads and writes do not look at it.
   */
  deletionFreeze: "deletion_freeze",
  sessionSettings: "session_settings",
  tzdbVersion: "tzdb_version",
} as const;

/**
 * The kernel's own functions in a tenant's storage (format 6 on). `saveslot_text_sha256`: the
 * SHA-256 of a text's UTF-8 bytes, for the indexes on text values (../apply/indexes.ts). An index's
 * expression may call immutable functions only, and `convert_to` is stable (it depends on the
 * database's encoding in general); here the database's encoding is UTF-8 and so is the target, so
 * the result depends on the text alone (both backends refuse a database of another encoding when
 * they open it). Its body names `pg_catalog` and its own `search_path` is `pg_catalog`, so no
 * function of the same name made elsewhere in the database stands in for those it calls. (The
 * `SET` keeps it from being inlined; an index stores the function itself, and a lookup calls it by
 * the same name, so an index still serves the lookup.)
 */
export const KERNEL_FUNCTIONS_DDL = `CREATE FUNCTION saveslot_text_sha256(t TEXT) RETURNS BYTEA
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  SET search_path = pg_catalog
  AS $$ SELECT pg_catalog.sha256(pg_catalog.convert_to(t, 'UTF8')) $$;`;

/** The whole DDL script for a new tenant storage at format v1. */
export function formatV1Ddl(): string {
  return [KERNEL_FUNCTIONS_DDL, ...KERNEL_TABLES.map((t) => t.ddl)].join("\n\n");
}
