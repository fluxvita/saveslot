// The version of a slot in effect at a record time, and its tables as that version had them: a
// switch can rebuild a table, and the rebuilt one has no cell of a field dropped with it.

import type { CompiledSchema, CompiledTable } from "@fluxvita/saveslot-contract-core";
import type { ReadTx } from "../store/ports.ts";

/** A base table's physical name, as `baseTableDdl` makes it: checked before it goes into SQL. */
export const PHYSICAL_NAME = /^t_t[1-9][0-9]{0,8}_v[1-9][0-9]{0,8}$/;

/** The schema version of the slot after operation `s`. */
export async function svAsOf(
  tx: ReadTx,
  slot: string,
  s: number,
  current: number,
): Promise<number> {
  // The version in effect after operation `s`: the last one switched to in an operation up to it
  // (08 «State machine»: a version takes effect at its switch, not at its compilation; a confirmed draft
  // is compiled in one operation and switched in a later one).
  // Before the slot's first version took effect: its first version (04-contract `history` as_of: the
  // answer says the sv of the time; there was none, and the rows are none either).
  const r = await tx.query<{ sv: unknown }>(
    `SELECT COALESCE(
       (SELECT max(v.sv) FROM schema_versions v JOIN log_events e ON e.seq = v.switched_seq
        WHERE v.slot_id = $1 AND e.op <= $2 AND v.state IN ('current', 'retired')),
       (SELECT min(v.sv) FROM schema_versions v
        WHERE v.slot_id = $1 AND v.switched_seq IS NOT NULL AND v.state IN ('current', 'retired'))
     ) AS sv`,
    [slot, s],
  );
  const sv = r.rows[0]?.sv;
  return sv === null || sv === undefined ? current : Number(sv);
}

/** Version `sv` of the slot as it was compiled, from the log's content. */
export async function compiledAt(
  tx: ReadTx,
  slot: string,
  sv: number,
): Promise<CompiledSchema | undefined> {
  const r = await tx.query<{ body: string | null }>(
    `SELECT c.body FROM schema_versions v JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
     WHERE v.slot_id = $1 AND v.sv = $2`,
    [slot, sv],
  );
  const body = r.rows[0]?.body;
  return body == null ? undefined : (JSON.parse(body) as CompiledSchema);
}

/** `tables` as version `then` had them; one it has not stays as given. */
export function asThen(
  tables: readonly CompiledTable[],
  then: CompiledSchema | undefined,
): readonly CompiledTable[] {
  return tables.map((x) => {
    const was = then?.tables.find((y) => y.id === x.id);
    return was?.kind === "base" && PHYSICAL_NAME.test(was.physical.table) ? was : x;
  });
}

/** The same, with the version in effect at `asOf`: `tables` itself when that is the current one. */
export async function tablesAsOf(
  tx: ReadTx,
  slot: { readonly slot: string; readonly sv: number },
  tables: readonly CompiledTable[],
  asOf: number | undefined,
): Promise<readonly CompiledTable[]> {
  if (asOf === undefined) return tables;
  const sv = await svAsOf(tx, slot.slot, asOf, slot.sv);
  return sv === slot.sv ? tables : asThen(tables, await compiledAt(tx, slot.slot, sv));
}
