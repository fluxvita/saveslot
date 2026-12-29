// The values that read as something other than what the log gives (04-contract §17 `log.verify`,
// `values`; decision record put-wrong-values-right.md): base rows an old cancellation left in the
// shape of before a switch (./wrong-rows.ts), and derived partitions an old import left
// (./wrong-partitions.ts). Slots a whole-slot deletion froze are not looked at. Reads only.
//
// While a base row is wrong, the derived rows worked out from it agree with it and are not found:
// putting the row right recomputes them. Where it makes a rule fail, that derived table is named as not
// checked, and does not stand in the way of the row.

import type { CompiledSchema } from "@fluxvita/saveslot-contract-core";
import type { WrongValueEntry } from "../log/verify.ts";
import { type VisibleSlot, visibleSlots } from "../read/slots.ts";
import type { ReadTx } from "../store/ports.ts";
import { type WrongPartition, wrongPartitions } from "./wrong-partitions.ts";
import { type WrongRow, wrongRows } from "./wrong-rows.ts";

/** The most entries `log.verify` lists; `wrong_total` counts them all. */
const LISTED_MAX = 100;

export interface WrongInSlot {
  readonly slot: VisibleSlot;
  readonly rows: readonly WrongRow[];
  readonly partitions: readonly WrongPartition[];
  /** The derived tables that could not be checked, by ID. */
  readonly unchecked: readonly string[];
  /** Of `values.repair`: those not worked out in time with the rows right, by ID. */
  readonly late?: readonly string[];
}

export interface UncheckedTable {
  readonly slot: string;
  readonly table: string;
  /** Working it out took too long; not given: its rule fails on the data. */
  readonly reason?: "took_too_long";
}

/** What is wrong, by slot; a slot with nothing wrong and every table checked is left out. */
export async function wrongValues(tx: ReadTx): Promise<WrongInSlot[]> {
  const out: WrongInSlot[] = [];
  for (const slot of await visibleSlots(tx, { kind: "all" })) {
    const rows = await wrongRows(tx, slot.slot);
    const { wrong: partitions, unchecked } = await wrongPartitions(tx, slot.compiled);
    if (rows.length > 0 || partitions.length > 0 || unchecked.length > 0)
      out.push({ slot, rows, partitions, unchecked });
  }
  return out;
}

const nameIn = (c: CompiledSchema, table: string) => {
  const t = c.tables.find((x) => x.id === table);
  if (t === undefined) throw new Error(`no table ${table} in the slot's current definition`);
  return t;
};

/** The derived tables not checked, by name; nothing given when every one was. */
export function uncheckedOf(found: readonly WrongInSlot[]): {
  readonly unchecked?: readonly UncheckedTable[];
} {
  const unchecked = found.flatMap(({ slot, unchecked: ids, late = [] }): UncheckedTable[] => {
    const at = (id: string) => ({ slot: slot.name, table: nameIn(slot.compiled, id).name });
    return [...ids.map(at), ...late.map((id) => ({ ...at(id), reason: "took_too_long" as const }))];
  });
  return unchecked.length > 0 ? { unchecked } : {};
}

/** `log.verify`'s `values`: names and IDs, never a value. */
export function wrongEntries(found: readonly WrongInSlot[]): {
  wrong: WrongValueEntry[];
  wrong_total: number;
  unchecked?: readonly UncheckedTable[];
} {
  const all = found.flatMap(({ slot, rows, partitions }): WrongValueEntry[] => {
    const named = (table: string, ids: readonly string[]) =>
      nameIn(slot.compiled, table).fields.flatMap((f) => (ids.includes(f.id) ? [f.name] : []));
    return [
      ...rows.map((r): WrongValueEntry => {
        const t = nameIn(slot.compiled, r.table);
        const state = t.kind === "base" && t.time.type === "state";
        return {
          slot: slot.name,
          table: t.name,
          ...(state ? { entity: r.id } : { row: r.id }),
          fields: named(r.table, r.fields),
          ...(r.blocked !== undefined ? { blocked: r.blocked } : {}),
        };
      }),
      ...partitions.map(
        (p): WrongValueEntry => ({
          slot: slot.name,
          table: nameIn(slot.compiled, p.table).name,
          ...(p.partition !== undefined ? { partition: p.partition } : {}),
          ...(p.kind === "value"
            ? {
                fields: named(
                  p.table,
                  p.changes.map((c) => c.field),
                ),
              }
            : {}),
        }),
      ),
    ];
  });
  return { wrong: all.slice(0, LISTED_MAX), wrong_total: all.length, ...uncheckedOf(found) };
}
