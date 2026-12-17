// The step from storage format 5 to 6 (02-architecture §8 «Format versions, export, import and restore»;
// docs/zh-CN/process/decisions/table-indexes-format-6.md §5; log-tables-in-an-upgrade.md §5). Its
// parts come in a fixed order, each part of the one step, in one transaction; other changes add
// parts of their own between and after these, so they are named here by what they do and where
// they stand:
//
// - the log's own tables: `log_events` and `log_content` made from `events` and `content`, and the
//   proof that the log says what it said (./log-tables.ts), first: the parts after it read the new
//   tables, and nothing after it reads the old ones;
// - the kernel's functions (`saveslot_text_sha256`);
// - `erased_stretches` (the decision record version-table-after-erasure.md §4): empty, as no
//   tombstone was applied before format 6; before `last_ver`, whose definition reads it;
// - `deletion_versions` (01-objects «The version mark ver»: a deletion that changed a row by its metadata is
//   one of its versions, cell or not), filled from the log's deletion confirmations and
//   cancellations; before `last_ver`, whose definition reads it;
// - every physical base table's definition, then `last_ver` on timeless tables, then the kernel's
//   indexes on every base table and its version table;
// - the entity key index `entity_keys`, its rows for every state table with `entity_key`: after
//   `deletion_versions`, as its `last_ver` reads it;
// - `pending_items.other_writer` (whether `apply` has recorded, from an `item.refreshed` a write or
//   a resolution request wrote, that only the user session may confirm the item): after the
//   kernel's indexes and the entity key index, before the two tables of the online rebuild and the
//   whole-slot deletion. `ADD COLUMN … DEFAULT FALSE` does not depend on the rows, so a later part
//   that inserts or deletes `pending_items` rows does not depend on it as long as it names its
//   columns; one that recreates the table, or inserts by position, does;
// - a whole slot's deletion (09-event-format «Deleting a whole slot»): `slots.frozen_by`,
//   `deletions.slot_id` and `closed_by`, the table `deleted_slot_ids`, and `request_keys` keyed by
//   key and operation; after the indexes;
// - the source table rows of the items a deletion restated as having no value, written as `apply`
//   now writes them: after the indexes and the part for removing a whole slot;
// - `read_log.fetched_rows`, the rows a linked table's read was given: nullable, no backfill (a
//   read before it read no linked table); after the parts above;
// - the old `events` and `content` dropped, last, before the commit, in both modes (0.4.0 stops
//   every process for its upgrade: no reader of them is left, 02-architecture §8 «The upgrade mechanism»).
//
// Retired tables are among them: a table is built by the version that built it and aligned at each
// switch that keeps it, so its definition is that of the latest version made current whose compiled
// definition has it, as replay gives. What the step adds is materialized state replay gives as
// well (an exception to K3, 02-architecture §2): `log.reconcile` compares it.

import type { CompiledBaseTable, CompiledSchema } from "@fluxvita/saveslot-contract-core";
import { keyVersionsOf, setEntityKeys } from "../apply/entity-keys.ts";
import { indexSet } from "../apply/indexes.ts";
import { keyedTable } from "../apply/key-fields.ts";
import { BASE_SOURCE_COLUMNS } from "../apply/write-base.ts";
import {
  DELETION_VERSIONS_DDL,
  ENTITY_KEYS_DDL,
  ERASED_STRETCHES_DDL,
  ERASED_STRETCHES_INDEX,
  KERNEL_FUNCTIONS_DDL,
  KERNEL_TABLES,
} from "../store/format-v1.ts";
import type { SqlValue } from "../store/ports.ts";
import type { UpgradeStep, UpgradeTx } from "../store/upgrade.ts";
import { lastVerSql } from "../store/version-ops.ts";
import { dropOldLogTables, type LogTablesFault, swapLogTables } from "./log-tables.ts";

/**
 * Each physical base table still in the store (for the definitions, `last_ver` and the indexes),
 * with the definition of the latest version made current (`switched_seq` set) whose compiled
 * definition has it. A version confirmed and never switched to has built nothing; a removed slot's
 * tables are dropped, its versions' rows kept.
 */
export async function physicalDefinitions(
  tx: UpgradeTx,
): Promise<ReadonlyMap<string, CompiledBaseTable>> {
  const present = new Set(
    (
      await tx.query<{ t: string }>(
        "SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public'",
      )
    ).rows.map((r) => r.t),
  );
  // The compiled definition is read as stored, from the new table the step's first part made: a
  // format 5 store has no removed block (no tombstone was ever applied before format 6), and one
  // would be a fault, not a definition.
  const r = await tx.query<{ slot_id: string; sv: number; body: string | null }>(
    `SELECT v.slot_id, v.sv, c.body FROM schema_versions v
       LEFT JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
      WHERE v.switched_seq IS NOT NULL ORDER BY v.slot_id, v.sv`,
  );
  const defs = new Map<string, CompiledBaseTable>();
  for (const v of r.rows) {
    if (v.body === null)
      throw new Error(`no compiled definition of version ${v.sv} of slot ${v.slot_id}`);
    const compiled = JSON.parse(v.body) as CompiledSchema;
    for (const t of compiled.tables)
      if (t.kind === "base" && present.has(t.physical.table)) defs.set(t.physical.table, t);
  }
  return defs;
}

/**
 * The part after the indexes and the removal of a whole slot: the source table rows of each item
 * whose content a deletion confirmation or cancellation gives as `no_value` or `uncovered` (its
 * `given_seq`/`given_path` name a block with one of them and no `value`), as `apply` writes them
 * now (03-deletion «The version table when a deletion is executed», "replay"; 09 §5.9): such an item has no value sources, and
 * the `sources` block it was written with is not read for it. A store of format 5 wrote them from
 * that block (0.3.0 confirms deletions and restates items so, and carries out none, so every block
 * is still there): the value sources (`value`, `schema_const`) go, the operation's sources come
 * first (or one operation row with no source where it has none, as `sourceRows` writes an item
 * with no value), then the interval's, numbered again from 0; every other column as it is, the
 * same on every row of the item. Any other item, an existence item among them, is not touched; an
 * item already so written is written the same again.
 *
 * Reads the blocks from `log_content`, which the step's first part made. Writes `base_sources` in
 * its present encoding (`BASE_SOURCE_COLUMNS`).
 */
export async function noValueSources(tx: UpgradeTx): Promise<void> {
  const items = await tx.query<{ event_seq: unknown; row_id: string; field_id: string; k: number }>(
    `SELECT DISTINCT b.event_seq, b.row_id, b.field_id, b.k
       FROM base_sources b JOIN log_content c ON c.seq = b.given_seq AND c.path = b.given_path
      WHERE b.field_id <> 'existence' AND c.body IS NOT NULL
        AND (c.body::jsonb ? 'no_value' OR c.body::jsonb ? 'uncovered')
        AND NOT (c.body::jsonb ? 'value')
      ORDER BY 1, 2, 3, 4`,
  );
  const cols = BASE_SOURCE_COLUMNS.join(", ");
  const n = BASE_SOURCE_COLUMNS.indexOf("n");
  const kind = BASE_SOURCE_COLUMNS.indexOf("source_kind");
  const source = BASE_SOURCE_COLUMNS.indexOf("source_seq");
  /** Columns a value source fills and an operation row leaves empty. */
  const valueOnly = new Set(["carried_event", "carried_field", "carried_k", "schema_const_sv"]);
  const marks = BASE_SOURCE_COLUMNS.map((_, i) => `$${i + 1}`).join(", ");
  for (const it of items.rows) {
    const key = [it.event_seq, it.row_id, it.field_id, it.k] as SqlValue[];
    const r = await tx.query<Record<string, SqlValue>>(
      `SELECT ${cols} FROM base_sources
        WHERE event_seq = $1 AND row_id = $2 AND field_id = $3 AND k = $4 ORDER BY n`,
      key,
    );
    const old = r.rows.map((x) => BASE_SOURCE_COLUMNS.map((c) => x[c] ?? null));
    const first = old[0];
    if (first === undefined) continue;
    const ops = old.filter((x) => x[kind] === "operation");
    const intervals = old.filter((x) => x[kind] === "interval");
    const noSource = first.map((v, i) =>
      i === kind
        ? "operation"
        : i === source || valueOnly.has(BASE_SOURCE_COLUMNS[i] as string)
          ? null
          : v,
    );
    const rows = [...(ops.length > 0 ? ops : [noSource]), ...intervals].map((x, i) =>
      x.map((v, j) => (j === n ? i : v)),
    );
    await tx.query(
      "DELETE FROM base_sources WHERE event_seq = $1 AND row_id = $2 AND field_id = $3 AND k = $4",
      key,
    );
    for (const x of rows) await tx.query(`INSERT INTO base_sources (${cols}) VALUES (${marks})`, x);
  }
}

/** The step, with a fault in its log tables' part when a test asks for one (`LogTablesFault`). */
export function step5To6(fault?: LogTablesFault): UpgradeStep {
  return { from: 5, run: (tx) => run(tx, fault) };
}

async function run(tx: UpgradeTx, fault: LogTablesFault | undefined): Promise<void> {
  await swapLogTables(tx, fault);
  // The kernel's functions, before any index calls them.
  await tx.query(KERNEL_FUNCTIONS_DDL);
  // `erased_stretches`. A format 5 store has applied no tombstone (`deletion.executed` had no apply
  // before format 6), so the stretches start empty; a tombstone in its log would want step 3 of the
  // decision run on it, which this step does not do: refused rather than left out.
  const tombstones = await tx.query(
    "SELECT 1 FROM log_events WHERE type = 'deletion.executed' LIMIT 1",
  );
  if (tombstones.rows.length > 0)
    throw new Error("a tombstone in a format 5 log: its erased stretches are not worked out here");
  await tx.query(ERASED_STRETCHES_DDL);
  await tx.query(ERASED_STRETCHES_INDEX);
  // `deletion_versions`, as `apply` writes it: every row a deletion confirmation or cancellation's
  // results list with an outcome other than `sources_changed`, by its table and the event. A slot
  // removed since has no rows here (its tables are gone from `catalog`, as `apply` deletes them
  // at the removal). Its result targets are metadata, never removed.
  await tx.query(DELETION_VERSIONS_DDL);
  await tx.query(
    `INSERT INTO deletion_versions (table_id, row_id, op)
     SELECT DISTINCT r.body::jsonb ->> 'table',
            COALESCE(r.body::jsonb ->> 'row', r.body::jsonb ->> 'entity'), e.seq
       FROM log_events e JOIN log_content r ON r.seq = e.seq AND r.path LIKE 'results/%/target'
      WHERE e.type IN ('deletion.confirmed', 'deletion.cancelled') AND r.body IS NOT NULL
        AND r.body::jsonb ->> 'outcome' <> 'sources_changed'
        AND r.body::jsonb ->> 'table' IN (SELECT table_id FROM catalog)`,
  );
  const defs = await physicalDefinitions(tx);
  // `last_ver`: the column added last and nullable, as a table built in format 6 has it; its value
  // as `apply` keeps it.
  for (const [name, t] of defs) {
    if (t.time.type !== "none") continue;
    await tx.query(`ALTER TABLE "${name}" ADD COLUMN last_ver BIGINT`);
    await tx.query(lastVerSql(name, true));
  }
  // The indexes.
  for (const t of defs.values()) for (const s of indexSet(t).values()) await tx.query(s);
  // `entity_keys`: the table, then a row an entity of each keyed table, as `apply` sets it (one function,
  // ../apply/entity-keys.ts): its key from the stored blocks of its creating event, its latest
  // write from the version table of the table's latest physical table (the current one, or the one
  // it was retired with).
  for (const s of ENTITY_KEYS_DDL) await tx.query(s);
  const keyed = new Map<string, CompiledBaseTable>();
  for (const t of defs.values()) {
    if (!keyedTable(t)) continue;
    const had = keyed.get(t.id);
    if (had === undefined || builtIn(t) > builtIn(had)) keyed.set(t.id, t);
  }
  for (const t of keyed.values())
    await setEntityKeys(tx, t, t.physical.table, await keyVersionsOf(tx, t.id));

  // `pending_items.other_writer`: the table's last column, as a store created in format 6 has it, so
  // the two compare equal by column order. No `item.refreshed` before format 6 carries
  // `target.other_writer` (no version before it has the slot policy key `undo_revoke_others`), so
  // filling existing rows from the log leaves every one of them false.
  await tx.query(
    "ALTER TABLE pending_items ADD COLUMN other_writer BOOLEAN NOT NULL DEFAULT FALSE",
  );
  // A whole slot's deletion: the columns added last and nullable, as a store made in format 6 has them; the new
  // table as it is made; `request_keys` keyed by key and operation (its columns as they were). The
  // step is taken with every process stopped (0.4.0 stops every process), so no reader of the old
  // key is running.
  await tx.query(`ALTER TABLE slots ADD COLUMN frozen_by TEXT COLLATE "C"`);
  await tx.query(
    `ALTER TABLE deletions ADD COLUMN slot_id TEXT COLLATE "C", ADD COLUMN closed_by TEXT COLLATE "C"`,
  );
  const deleted = KERNEL_TABLES.find((t) => t.name === "deleted_slot_ids");
  if (deleted === undefined) throw new Error("no deleted_slot_ids in the storage definition");
  await tx.query(deleted.ddl);
  await tx.query("ALTER TABLE request_keys DROP CONSTRAINT request_keys_pkey");
  await tx.query("ALTER TABLE request_keys ADD PRIMARY KEY (key, op)");
  // The source rows of items restated as having no value.
  await noValueSources(tx);
  // The rows a linked table's read was given.
  await tx.query("ALTER TABLE read_log ADD COLUMN fetched_rows BIGINT");
  await dropOldLogTables(tx);
}

/** The version a physical base table was built in: its name's `_v<n>`. */
const builtIn = (t: CompiledBaseTable): number =>
  Number(/_v([1-9][0-9]*)$/.exec(t.physical.table)?.[1] ?? 0);

export const STEP_5_TO_6: UpgradeStep = step5To6();
