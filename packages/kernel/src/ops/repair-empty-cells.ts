// Putting right, on opening a tenant, the empty cells of an added field that a cancellation by 0.6.0
// or earlier opened (03-deletion «Cancelling a deletion and the grace period»). A field added to a
// table has no cell on the rows there were; the next write to a row opens one. Those releases opened
// it at the cancellation too, where nobody had written the field. It holds no value and no reader
// sees it, but a replay of the log does not give it.
//
// What a replay gives is the cell from the row's next write on, where it was still open after that
// write, and none otherwise. A table retired since had only the writes before its switch. A
// deletion's or cancellation's own cells are found by the row's `deletion_versions`; looked for at
// every opening by a plain read, and again under the write lock where there is one. No event is
// written. A cell moved to a later write gives the row that write's version, as a replay does.
// Not where the row had no other cell then: one whose every field was dropped has such a cell on
// each field added since (../apply/deletion.ts, `onlyBlanks`), in a replay too.

import type { CompiledSchema, Seq } from "@fluxvita/saveslot-contract-core";
import { physicalTablesOf } from "../apply/apply.ts";
import { setEntityLastVer } from "../apply/entity-keys.ts";
import type { PhysicalTable } from "../apply/model.ts";
import type { ReadTx, TenantStore } from "../store/ports.ts";
import { lastVerSql } from "../store/version-ops.ts";
import type { SourcesRepaired } from "./repair-sources.ts";

interface EmptyCell {
  readonly table: string;
  readonly physical: PhysicalTable;
  readonly row: string;
  readonly field: string;
  readonly from: string | null;
  readonly op: Seq;
  /** The write a replay opens it at; none where a replay has no such cell. */
  readonly write: { readonly op: Seq; readonly intent: string } | null;
}

/** By base table, the fields a switch added to it, with the switch. */
async function addedFields(tx: ReadTx): Promise<Map<string, Map<string, Seq>>> {
  const r = await tx.query<{ body: string | null; at: unknown }>(
    `SELECT c.body, s.switched_seq AS at FROM schema_versions s
     JOIN log_content c ON c.seq = s.compiled_seq AND c.path = 'compiled'
     WHERE s.state IN ('current', 'retired')
       AND s.slot_id IN (SELECT slot_id FROM schema_versions WHERE state = 'retired')
       AND EXISTS (SELECT 1 FROM deletion_versions)
     ORDER BY s.slot_id, s.switched_seq`,
  );
  const known = new Map<string, Set<string>>();
  const added = new Map<string, Map<string, Seq>>();
  for (const x of r.rows) {
    if (x.body === null) continue;
    for (const t of (JSON.parse(x.body) as CompiledSchema).tables) {
      if (t.kind !== "base") continue;
      const had = known.get(t.id);
      for (const f of t.fields)
        if (had !== undefined && !had.has(f.id))
          added.set(t.id, (added.get(t.id) ?? new Map()).set(f.id, Number(x.at) as Seq));
      known.set(t.id, new Set([...(had ?? []), ...t.fields.map((f) => f.id)]));
    }
  }
  return added;
}

async function emptyCells(tx: ReadTx): Promise<EmptyCell[]> {
  const added = await addedFields(tx);
  const tables = await physicalTablesOf(tx, new Set(added.keys()));
  const out: EmptyCell[] = [];
  for (const [table, physical] of tables) {
    const fields = [...(added.get(table) as Map<string, Seq>)];
    for (const t of physical) {
      const from = t.state ? "v.valid_from::text" : "NULL::text";
      const r = await tx.query<{
        row: string;
        field: string;
        from: string | null;
        op: unknown;
        until: unknown;
        write: unknown;
        intent: string;
      }>(
        `SELECT v.row_id AS row, v.field_id AS field, ${from} AS "from", v.rec_from AS op,
           v.rec_to AS until, w.op AS write, w.intent
         FROM deletion_versions d
         JOIN "${t.name}__ver" v ON v.row_id = d.row_id AND v.rec_from = d.op
         JOIN unnest($2::text[], $3::bigint[]) AS a (field, at) ON a.field = v.field_id
         LEFT JOIN LATERAL (SELECT e.op, c.body::jsonb ->> 'intent' AS intent FROM log_events e
           JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
           WHERE e.target_table = $1 AND e.target_row = v.row_id AND e.type = 'write.base'
             AND e.op > v.rec_from AND ($4::bigint IS NULL OR e.seq < $4)
           ORDER BY e.seq LIMIT 1) w ON true
         WHERE d.table_id = $1 AND v.src_event IS NULL AND v.no_value IS NOT TRUE
           AND v.revoked IS NOT TRUE
           AND NOT EXISTS (SELECT 1 FROM log_events e WHERE e.target_table = $1
             AND e.target_row = v.row_id AND e.type = 'write.base'
             AND e.seq > a.at AND e.op < v.rec_from)
           AND EXISTS (SELECT 1 FROM "${t.name}__ver" o
             WHERE o.row_id = v.row_id AND o.field_id <> 'existence' AND o.rec_from <= v.rec_from
               AND (o.rec_to IS NULL OR o.rec_to > v.rec_from)
               AND (o.src_event IS NOT NULL OR o.no_value IS TRUE OR o.revoked IS TRUE
                 OR NOT EXISTS (SELECT 1 FROM unnest($2::text[], $3::bigint[]) AS b (field, at)
                   WHERE b.field = o.field_id AND NOT EXISTS (SELECT 1 FROM log_events e
                     WHERE e.target_table = $1 AND e.target_row = v.row_id
                       AND e.type = 'write.base' AND e.seq > b.at AND e.op < v.rec_from))))
         ORDER BY v.row_id, v.field_id, v.rec_from`,
        [table, fields.map(([f]) => f), fields.map(([, at]) => at), t.retired ?? null] as never,
      );
      for (const x of r.rows) {
        const write = x.write === null ? null : { op: Number(x.write) as Seq, intent: x.intent };
        const gone = write === null || (x.until !== null && Number(x.until) <= write.op);
        out.push({
          table,
          physical: t,
          row: x.row,
          field: x.field,
          from: x.from,
          op: Number(x.op) as Seq,
          write: gone ? null : write,
        });
      }
    }
  }
  return out;
}

/** `openTenant`, with the other repairs (./repair-leftovers.ts). */
export async function repairEmptyCells(store: TenantStore): Promise<SourcesRepaired> {
  const found = await store.read(emptyCells);
  if (found.length === 0) return { repaired: [], failed: [] };
  const rowsOf = (xs: readonly EmptyCell[]) => [...new Set(xs.map((x) => x.row))];
  try {
    return await store.write(async (tx) => {
      const cells = await emptyCells(tx);
      for (const c of cells) {
        const ver = `"${c.physical.name}__ver"`;
        const at = `row_id = $1 AND field_id = $2 AND rec_from = $3 AND src_event IS NULL AND ${
          c.physical.state ? "valid_from::text IS NOT DISTINCT FROM $4" : "$4::text IS NULL"
        }`;
        const p = [c.row, c.field, c.op, c.from];
        if (c.write === null) await tx.query(`DELETE FROM ${ver} WHERE ${at}`, p);
        else
          await tx.query(`UPDATE ${ver} SET rec_from = $5, intent = $6 WHERE ${at}`, [
            ...p,
            c.write.op,
            c.write.intent,
          ]);
        if (c.physical.timeless) await tx.query(lastVerSql(c.physical.name), [c.row]);
        else if (c.physical.retired === undefined)
          await setEntityLastVer(tx, c.table, c.physical.name, c.row);
      }
      const still = new Set(rowsOf(await emptyCells(tx)));
      return {
        repaired: rowsOf(cells).filter((id) => !still.has(id)),
        failed: [...still].map((id) => ({ id })),
      };
    });
  } catch (error) {
    return { repaired: [], failed: rowsOf(found).map((id) => ({ id, error })) };
  }
}
