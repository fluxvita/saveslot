// The versions whose names still resolve (03-data-model/07-schema-evolution.md «How long an old name is still recognized»):
// besides the current version, the last 10 retired ones, by count, not by version number (numbers
// may skip, 04-contract §2). One reading for the restricted SQL's old names and the aliases of a
// draft. And the enum values the fields of a table had in any version, which a `where` takes.

import type { CompiledSchema } from "@fluxvita/saveslot-contract-core";
import type { ReadTx } from "../store/ports.ts";

/** How many retired versions' names still resolve. */
export const FORMER_VERSIONS = 10;

/** Each slot's last retired versions' definitions, the latest first. */
export async function formerVersions(
  tx: ReadTx,
  slots: readonly string[],
): Promise<Map<string, CompiledSchema[]>> {
  const out = new Map<string, CompiledSchema[]>();
  if (slots.length === 0) return out;
  // Retired in switch order: a slot's versions are switched to one at a time, in number order.
  const r = await tx.query<{ slot_id: string; body: string | null }>(
    `SELECT v.slot_id, c.body FROM schema_versions v
     JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
     WHERE v.slot_id = ANY($1) AND v.state = 'retired'
     ORDER BY v.slot_id, v.sv DESC`,
    [slots] as never,
  );
  for (const x of r.rows) {
    if (x.body === null) continue;
    const list = out.get(x.slot_id) ?? [];
    if (list.length < FORMER_VERSIONS) list.push(JSON.parse(x.body) as CompiledSchema);
    out.set(x.slot_id, list);
  }
  return out;
}

/**
 * The values each enum field of a table had, by the field's ID, over every version the slot was
 * ever switched to: rows written under one can hold a value the field has no longer.
 */
export async function enumValuesEver(
  tx: ReadTx,
  slot: string,
  table: string,
): Promise<Map<string, Set<string>>> {
  const r = await tx.query<{ body: string }>(
    `SELECT c.body FROM schema_versions v
     JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
     WHERE v.slot_id = $1 AND v.state IN ('current', 'retired') AND c.body IS NOT NULL`,
    [slot],
  );
  const out = new Map<string, Set<string>>();
  for (const x of r.rows) {
    const t = (JSON.parse(x.body) as CompiledSchema).tables.find((y) => y.id === table);
    if (t?.kind !== "base") continue;
    for (const f of t.fields) {
      if (f.type !== "enum") continue;
      const had = out.get(f.id) ?? new Set<string>();
      for (const v of f.values) had.add(v);
      out.set(f.id, had);
    }
  }
  return out;
}

/**
 * The definition of version `sv` of `slot` when the slot was ever switched to it (current or
 * retired), and the last 10 retired versions before it, the latest first, as `formerVersions`
 * counts them; undefined when the slot has no such version (none of that number, or one never
 * switched to: pending, rejected, superseded, failed).
 */
export async function switchedVersionAt(
  tx: ReadTx,
  slot: string,
  sv: number,
): Promise<{ compiled: CompiledSchema; former: CompiledSchema[] } | undefined> {
  const at = await tx.query<{ body: string | null }>(
    `SELECT c.body FROM schema_versions v
     JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
     WHERE v.slot_id = $1 AND v.sv = $2 AND v.state IN ('current', 'retired') AND c.body IS NOT NULL`,
    [slot, sv],
  );
  const body = at.rows[0]?.body;
  if (body == null) return undefined;
  const r = await tx.query<{ body: string | null }>(
    `SELECT c.body FROM schema_versions v
     JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
     WHERE v.slot_id = $1 AND v.sv < $2 AND v.state = 'retired' AND c.body IS NOT NULL
     ORDER BY v.sv DESC LIMIT ${FORMER_VERSIONS}`,
    [slot, sv],
  );
  return {
    compiled: JSON.parse(body) as CompiledSchema,
    // Bodies are not null here (the query leaves those out before it counts, as formerVersions
    // skips them before it counts).
    former: r.rows.flatMap((x) => (x.body === null ? [] : [JSON.parse(x.body) as CompiledSchema])),
  };
}
