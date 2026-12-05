// The step from storage format 5 to 6 (02-architecture §8 «格式版本、导出、导入与恢复»;
// docs/zh-CN/process/decisions/table-indexes-format-6.md §5; log-tables-in-an-upgrade.md §5). Its
// parts come in a fixed order, each part of the one step, in one transaction:
//
// L. the log's own tables: `log_events` and `log_content` made from `events` and `content`, and
//    the proof that the log says what it said (./log-tables.ts), first: the parts after it read
//    the new tables, and nothing after it reads the old ones;
// 0. the kernel's functions (`saveslot_text_sha256`);
// 1. every physical base table's definition;
// 2. `last_ver` on timeless tables;
// 3. the kernel's indexes on every base table and its version table;
// D. the old `events` and `content` dropped, last, before the commit, in both modes (0.4.0 stops
//    every process for its upgrade: no reader of them is left, 02-architecture §8 «升级机制»).
//
// Retired tables are among them: a table is built by the version that built it and aligned at each
// switch that keeps it, so its definition is that of the latest version made current whose compiled
// definition has it, as replay gives. What the step adds is materialized state replay gives as
// well (an exception to K3, 02-architecture §2): `log.reconcile` compares it.

import type { CompiledBaseTable, CompiledSchema } from "@fluxvita/saveslot-contract-core";
import { indexSet } from "../apply/indexes.ts";
import { KERNEL_FUNCTIONS_DDL } from "../store/format-v1.ts";
import type { UpgradeStep, UpgradeTx } from "../store/upgrade.ts";
import { lastVerSql } from "../store/version-ops.ts";
import { dropOldLogTables, type LogTablesFault, swapLogTables } from "./log-tables.ts";

/**
 * Part 1: each physical base table still in the store, with the definition of the latest version
 * made current (`switched_seq` set) whose compiled definition has it. A version confirmed and never
 * switched to has built nothing; a removed slot's tables are dropped, its versions' rows kept.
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

/** The step, with a fault in its log tables' part when a test asks for one (`LogTablesFault`). */
export function step5To6(fault?: LogTablesFault): UpgradeStep {
  return { from: 5, run: (tx) => run(tx, fault) };
}

async function run(tx: UpgradeTx, fault: LogTablesFault | undefined): Promise<void> {
  await swapLogTables(tx, fault);
  // The kernel's functions, before any index calls them.
  await tx.query(KERNEL_FUNCTIONS_DDL);
  const defs = await physicalDefinitions(tx);
  // Part 2: the column added last and nullable, as a table built in format 6 has it; its value as
  // `apply` keeps it.
  for (const [name, t] of defs) {
    if (t.time.type !== "none") continue;
    await tx.query(`ALTER TABLE "${name}" ADD COLUMN last_ver BIGINT`);
    await tx.query(lastVerSql(name, true));
  }
  // Part 3.
  for (const t of defs.values()) for (const s of indexSet(t).values()) await tx.query(s);
  await dropOldLogTables(tx);
}

export const STEP_5_TO_6: UpgradeStep = step5To6();
