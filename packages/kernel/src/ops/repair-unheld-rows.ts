// Putting right, on opening a tenant, the rows a schema switch by 0.7.4 or earlier left with no open
// cell on any field in the version table: every field they had one on was dropped in it
// (03-data-model/08-schema-migration.md «The physical approach»). Such a row is in the business
// table, all fields empty, and no read could tell its `ver`: the whole table could not be read. A
// switch opens the row's empty cells now (../apply/rebuild.ts); this opens the same ones, where a
// replay of the log does. No value changes and no event is written.
//
// The cells of a row nothing has touched since start at the switch and are its rows in the business
// table: they are written by table, in one statement, as there may be as many as the table has. A
// row a deletion or a cancellation has touched since is settled from the log (../apply/from-log.ts),
// which tells the operation its cells start at; left as it is where that gave other values. All in
// one transaction. A row a later switch left out of the table altogether is not in the business
// table: it is not put back here.

import type { CompiledBaseTable, Seq } from "@fluxvita/saveslot-contract-core";
import { setEntityLastVer } from "../apply/entity-keys.ts";
import { addClosedBlanks, settleFromLog } from "../apply/from-log.ts";
import { slotVersions } from "../apply/shapes.ts";
import { physical } from "../store/layout.ts";
import type { ReadTx, TenantStore } from "../store/ports.ts";
import { lastVerSql } from "../store/version-ops.ts";
import type { SourcesRepaired } from "./repair-sources.ts";

interface Unheld {
  readonly slot: string;
  readonly table: CompiledBaseTable;
  /** The operation of the switch that built the table. */
  readonly op: Seq;
  readonly rows: readonly { readonly id: string; readonly touched: boolean }[];
}

/** By table in use that the switch which built it dropped a field of: its rows with no open cell. */
async function unheldRows(tx: ReadTx): Promise<Unheld[]> {
  const slots = await tx.query<{ slot_id: string }>(
    "SELECT DISTINCT slot_id FROM schema_versions WHERE state = 'retired' ORDER BY slot_id",
  );
  const out: Unheld[] = [];
  for (const { slot_id: slot } of slots.rows) {
    const versions = await slotVersions(tx, slot);
    const current = versions.at(-1);
    if (current === undefined) continue;
    for (const table of current.compiled.tables) {
      if (table.kind !== "base") continue;
      const since = table.physical.since ?? current.sv;
      const before = versions
        .filter((v) => v.sv < since)
        .at(-1)
        ?.compiled.tables.find((t) => t.id === table.id);
      if (before?.kind !== "base") continue;
      if (before.fields.every((f) => table.fields.some((g) => g.id === f.id))) continue;
      const built = versions.find((v) => v.sv === since)?.switchedSeq;
      const op = Number(
        (await tx.query<{ op: unknown }>("SELECT op FROM log_events WHERE seq = $1", [built ?? 0]))
          .rows[0]?.op,
      ) as Seq;
      const { business, versions: cells } = physical(table);
      const id = idOf(table);
      const r = await tx.query<{ id: string; touched: boolean }>(
        `SELECT DISTINCT b.${id} AS id,
           EXISTS (SELECT 1 FROM ${cells} c WHERE c.row_id = b.${id} AND c.field_id <> 'existence')
           OR EXISTS (SELECT 1 FROM deletion_versions d
             WHERE d.table_id = $1 AND d.row_id = b.${id} AND d.op > $2) AS touched
         FROM ${business} b WHERE NOT EXISTS (
           SELECT 1 FROM ${cells} v
           WHERE v.row_id = b.${id} AND v.field_id <> 'existence' AND v.rec_to IS NULL)
         ORDER BY 1`,
        [table.id, op],
      );
      if (r.rows.length > 0) out.push({ slot, table, op, rows: r.rows });
    }
  }
  return out;
}

const idOf = (t: CompiledBaseTable) => (t.time.type === "state" ? "entity_id" : "row_id");

/** `openTenant`, with the other repairs (./repair-leftovers.ts). */
export async function repairUnheldRows(store: TenantStore): Promise<SourcesRepaired> {
  const found = await store.read(unheldRows);
  if (found.length === 0) return { repaired: [], failed: [] };
  const idsOf = (xs: readonly Unheld[]) => xs.flatMap((x) => x.rows.map((r) => r.id));
  try {
    return await store.write(async (tx) => {
      const todo = await unheldRows(tx);
      for (const { slot, table, op, rows } of todo) {
        const { business, versions } = physical(table);
        const id = idOf(table);
        const state = table.time.type === "state";
        const whole = rows.filter((r) => !r.touched).map((r) => r.id);
        if (whole.length > 0) {
          const over = state ? ", valid_from, valid_to" : "";
          await tx.query(
            `INSERT INTO ${versions} (row_id, field_id, rec_from, intent${over})
             SELECT b.${id}, f.id, $2, 'schema_switch'${state ? ", b.valid_from, b.valid_to" : ""}
             FROM ${business} b CROSS JOIN unnest(CAST($3 AS text[])) AS f(id)
             WHERE b.${id} = ANY(CAST($1 AS text[]))`,
            [whole, op, table.fields.map((f) => f.id)] as never,
          );
          if (table.time.type === "none") await tx.query(lastVerSql(table.physical.table, true));
          else if (state) await setEntityLastVer(tx, table.id, table.physical.table);
        }
        for (const r of rows.filter((x) => x.touched)) {
          const held = async () =>
            JSON.stringify(
              (
                await tx.query<{ r: unknown }>(
                  `SELECT to_jsonb(x)${table.time.type === "none" ? " - 'last_ver'" : ""} AS r
                   FROM ${business} x WHERE x.${id} = $1 ORDER BY to_jsonb(x)::text`,
                  [r.id],
                )
              ).rows,
            );
          const was = await held();
          await tx.query("SAVEPOINT unheld_row");
          const row = { table: table.id, id: r.id };
          const { failed } = await settleFromLog(tx, slot, [row], "all");
          if (failed === undefined) await addClosedBlanks(tx, slot, row);
          if (failed !== undefined || (await held()) !== was)
            await tx.query("ROLLBACK TO SAVEPOINT unheld_row");
          await tx.query("RELEASE SAVEPOINT unheld_row");
        }
      }
      const still = new Set(idsOf(await unheldRows(tx)));
      return {
        repaired: idsOf(todo).filter((x) => !still.has(x)),
        failed: [...still].map((x) => ({ id: x })),
      };
    });
  } catch (error) {
    return { repaired: [], failed: idsOf(found).map((id) => ({ id, error })) };
  }
}
