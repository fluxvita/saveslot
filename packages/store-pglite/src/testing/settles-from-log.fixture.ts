// What a row is put back to where its tables are damaged (the kernel's `settleFromLog`) is what they
// hold where they are not: on a sound store none of its rows is told as damaged, writing each anew
// from the log changes nothing, and one that lost all its tables hold of it comes back the same. And
// every cell of it, the closed ones and those of retired tables too, is the one the log gives.

import { compareRowsIn, rowsFromLog, settleFromLog } from "@fluxvita/saveslot-kernel/testing";
import { expect } from "vitest";
import type { PgliteTenantStore } from "../backend.ts";

type Tx = Parameters<Parameters<PgliteTenantStore["write"]>[0]>[0];

/** An empty cell no item gives says nothing: whether there is one is not looked at. */
const SPEAKS = "(src_event IS NOT NULL OR no_value IS TRUE OR revoked IS TRUE)";

async function held(tx: Tx, tables: readonly string[]) {
  const out: Record<string, string[]> = {};
  const read = async (name: string, sql: string) => {
    out[name] = (await tx.query<{ r: unknown }>(sql)).rows.map((x) => JSON.stringify(x.r)).sort();
  };
  for (const t of tables) {
    await read(t, `SELECT to_jsonb(x) AS r FROM "${t}" x`);
    await read(
      `${t}__ver`,
      `SELECT to_jsonb(x) AS r FROM "${t}__ver" x WHERE rec_to IS NULL AND ${SPEAKS}`,
    );
  }
  await read("base_sources", "SELECT to_jsonb(x) AS r FROM base_sources x");
  await read("row_origins", "SELECT to_jsonb(x) AS r FROM row_origins x");
  await read("entity_keys", "SELECT to_jsonb(x) AS r FROM entity_keys x");
  return out;
}

/** The rows written to of each slot there is. */
async function rowsWritten(tx: Tx) {
  const written = await tx.query<{ slot: string; t: string; r: string }>(
    `SELECT DISTINCT e.slot, e.target_table AS t, e.target_row AS r FROM log_events e
     JOIN slots s ON s.id = e.slot WHERE e.type = 'write.base' ORDER BY 1, 2, 3`,
  );
  const slots = new Map<string, { table: string; id: string }[]>();
  for (const x of written.rows)
    slots.set(x.slot, [...(slots.get(x.slot) ?? []), { table: x.t, id: x.r }]);
  return slots;
}

/** Every row of `store` is what the log gives, whole (the kernel's `compareRowsIn`). */
export async function sameAsLogged(store: PgliteTenantStore): Promise<void> {
  await store.write(async (tx) => {
    for (const [slot, rows] of await rowsWritten(tx)) {
      await tx.query("SAVEPOINT as_logged");
      const found = await compareRowsIn(tx, slot, rows);
      await tx.query("ROLLBACK TO SAVEPOINT as_logged");
      await tx.query("RELEASE SAVEPOINT as_logged");
      expect(found.filter((x) => x.verdict !== "same")).toEqual([]);
    }
  });
}

export async function settlesFromLog(live: PgliteTenantStore): Promise<void> {
  await live.write(async (tx) => {
    for (const [slot, rows] of await rowsWritten(tx)) {
      const found = await rowsFromLog(tx, slot, rows);
      expect(found.filter((x) => x.damaged).map((x) => `${x.table}/${x.id}`)).toEqual([]);
      const tables = [...new Set(found.map((x) => x.row.table.physical.table))].sort();
      const trial = async (name: string, lose: boolean) => {
        const before = await held(tx, tables);
        await tx.query("SAVEPOINT from_log");
        if (lose)
          for (const { row } of found) {
            const t = row.table.physical.table;
            const id = row.table.time.type === "state" ? "entity_id" : "row_id";
            await tx.query(`DELETE FROM "${t}" WHERE ${id} = $1`, [row.rowId]);
            await tx.query(`DELETE FROM "${t}__ver" WHERE row_id = $1 AND rec_to IS NULL`, [
              row.rowId,
            ]);
            for (const x of ["base_sources", "row_origins"])
              await tx.query(`DELETE FROM ${x} WHERE row_id = $1`, [row.rowId]);
            await tx.query("DELETE FROM entity_keys WHERE entity_id = $1", [row.rowId]);
          }
        expect((await settleFromLog(tx, slot, rows, "all")).failed).toBeUndefined();
        const after = await held(tx, tables);
        await tx.query("ROLLBACK TO SAVEPOINT from_log");
        await tx.query("RELEASE SAVEPOINT from_log");
        expect({ [name]: after }).toEqual({ [name]: before });
      };
      await trial("settled anew from the log", false);
      await trial("all lost, and settled from the log", true);
    }
  });
}
