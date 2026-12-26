// The slots and tables a read can see, and the table a read names (04-contract §1; 03-data-model/
// 04-write-and-read.md «Visible scope»): names only within the visible range, without ASCII case,
// qualified `slot.table` or bare when one visible slot has it; unknown names with the nearest
// visible ones (aliases first, 04-contract-types §9). A name a table had in the last 10 schema
// versions still names it when no visible table has it now (03-data-model/07-schema-evolution.md
// «How long an old name is still recognized»): the read says so with `renamed`.

import type { CompiledSchema, CompiledTable, SlotId } from "@fluxvita/saveslot-contract-core";
import { kindOfId } from "../pending/actors.ts";
import {
  FieldVisibilityNotImplemented,
  fold,
  nearest,
  splitTableName,
  type Visibility,
  visibleTables,
} from "../request/index.ts";
import type { ReadTx } from "../store/ports.ts";
import { formerVersions } from "./former.ts";
import { invalid, ReadError, type ReadWarning } from "./types.ts";

export type { Visibility };

export interface VisibleSlot {
  readonly slot: SlotId;
  readonly name: string;
  readonly timezone: string;
  readonly sv: number;
  readonly compiled: CompiledSchema;
  /** The tables visible in it. */
  readonly tables: readonly CompiledTable[];
  /**
   * The table IDs the caller's range names in this slot, any version's; absent: the whole slot, as
   * it is at any version. For what is no longer a table now (a table a schema switch dropped).
   */
  readonly rangeTables?: ReadonlySet<string>;
}

/**
 * Whether every table of the slot is in the visible range. A slot's schema as a whole (its
 * `schema_change` items, its drafts) is seen only so; otherwise it is as not there.
 */
export const wholeSlot = (s: VisibleSlot): boolean => s.tables.length === s.compiled.tables.length;

/** A slot by ID as it is now, whatever the caller's range: for the service's Artifacts. */
export interface SlotState {
  readonly slot: SlotId;
  readonly name: string;
  readonly timezone: string;
  readonly sv: number;
  /** A deletion of the whole slot holds it: its tables are not read meanwhile. */
  readonly frozen: boolean;
  /**
   * The confirmation (`seq`) of the latest deletion of the whole slot, cancelled or not; undefined
   * when none was ever confirmed. The same at two reads that both find the slot not frozen: it was
   * not frozen in between.
   */
  readonly lastFreeze: number | undefined;
}

/**
 * The slot `id` as it is now, or undefined when it is not there: a `slot.removed` deletes its row
 * (12-artifacts/04-lifecycle §3: an Artifact whose slot is removed is `source_removed`).
 */
export async function slotState(tx: ReadTx, id: string): Promise<SlotState | undefined> {
  const r = await tx.query<{
    name: string;
    timezone: string;
    current_sv: unknown;
    frozen: boolean;
    last_freeze: unknown;
  }>(
    `SELECT name, timezone, current_sv, frozen_by IS NOT NULL AS frozen,
            (SELECT max(d.confirmed_seq) FROM deletions d
              WHERE d.kind = 'slot' AND d.slot_id = slots.id) AS last_freeze
       FROM slots WHERE id = $1`,
    [id],
  );
  const row = r.rows[0];
  return row === undefined
    ? undefined
    : {
        slot: id as SlotId,
        name: row.name,
        timezone: row.timezone,
        sv: Number(row.current_sv),
        frozen: row.frozen,
        lastFreeze: row.last_freeze === null ? undefined : Number(row.last_freeze),
      };
}

/** The slots with a current definition that the caller can see, with their visible tables. */
export async function visibleSlots(tx: ReadTx, visibility: Visibility): Promise<VisibleSlot[]> {
  const ids = visibility.kind === "scoped" ? visibility.slots.map((s) => s.slot) : undefined;
  if (ids?.length === 0) return [];
  const r = await tx.query<{
    id: string;
    name: string;
    timezone: string;
    current_sv: unknown;
    body: string | null;
  }>(
    `SELECT s.id, s.name, s.timezone, s.current_sv, c.body
     FROM slots s JOIN schema_versions v ON v.slot_id = s.id AND v.state = 'current'
     JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
     WHERE s.frozen_by IS NULL${ids ? " AND s.id = ANY($1)" : ""}
     ORDER BY s.id`,
    ids ? ([ids] as never) : [],
  );
  const out: VisibleSlot[] = [];
  for (const x of r.rows) {
    if (x.body === null) continue;
    const compiled = JSON.parse(x.body) as CompiledSchema;
    let tables: readonly CompiledTable[] | undefined;
    try {
      tables = visibleTables(visibility, x.id as SlotId, compiled.tables);
    } catch (e) {
      if (e instanceof FieldVisibilityNotImplemented) throw new ReadError("internal", e.message);
      throw e;
    }
    if (tables === undefined) continue;
    const scope =
      visibility.kind === "scoped" ? visibility.slots.find((s) => s.slot === x.id) : undefined;
    out.push({
      slot: x.id as SlotId,
      name: x.name,
      timezone: x.timezone,
      sv: Number(x.current_sv),
      compiled,
      tables,
      ...(scope?.tables !== undefined
        ? { rangeTables: new Set(scope.tables.map((t) => t.table as string)) }
        : {}),
    });
  }
  return out;
}

/**
 * Who created each slot, by the kind of principal behind its first event (the draft that created
 * it): `user`, `connection` or `system`; a slot not found is left out. The first event of a slot
 * is its creation and never changes, whatever is done to the slot later.
 */
export async function slotCreators(
  tx: ReadTx,
  slots: readonly SlotId[],
): Promise<Map<SlotId, string>> {
  const out = new Map<SlotId, string>();
  if (slots.length === 0) return out;
  // One never registered by the form of its ID (09 §5.3 «The actor was registered»).
  const r = await tx.query<{ slot: string; actor: string; kind: string | null }>(
    `SELECT e.slot, e.actor, p.kind FROM log_events e LEFT JOIN principals p ON p.id = e.actor
     WHERE e.seq IN (SELECT MIN(seq) FROM log_events WHERE slot = ANY($1) GROUP BY slot)`,
    [[...slots]] as never,
  );
  for (const x of r.rows) out.set(x.slot as SlotId, x.kind ?? kindOfId(x.actor));
  return out;
}

export interface NamedTable {
  readonly slot: VisibleSlot;
  readonly table: CompiledTable;
  /** Named by a former name: the name given, and the table's name now in the same form. */
  readonly renamed?: { readonly from: string; readonly to: string };
}

/** The table a read names at `param`: `unknown_table`, `ambiguous_table` as for writes. */
export function resolveTable(
  name: unknown,
  param: string,
  slots: readonly VisibleSlot[],
): NamedTable {
  if (name === undefined) throw invalid("missing", param);
  if (typeof name !== "string" || name === "") throw invalid("malformed", param);
  const [s, t] = splitTableName(name);
  const holders = (s === undefined ? slots : slots.filter((x) => fold(x.name) === fold(s))).flatMap(
    (slot) => {
      const table = slot.tables.find((x) => fold(x.name) === fold(t));
      return table === undefined ? [] : [{ slot, table }];
    },
  );
  const [first, second] = holders;
  if (first === undefined) {
    const candidates =
      s === undefined
        ? (() => {
            // One candidate per name; tables of one name in several slots join their aliases, as
            // the write path does (../request/normalize.ts).
            const byName = new Map<string, string[]>();
            for (const x of slots)
              for (const y of x.tables)
                byName.set(y.name, [...(byName.get(y.name) ?? []), ...(y.aliases ?? [])]);
            return [...byName].map(([n, aliases]) => ({ name: n, aliases }));
          })()
        : slots.flatMap((x) =>
            x.tables.map((y) => ({
              name: `${x.name}.${y.name}`,
              aliases: (y.aliases ?? []).map((a) => `${x.name}.${a}`),
            })),
          );
    throw new ReadError("unknown_table", `unknown table ${JSON.stringify(name)}`, {
      param,
      name,
      nearest: nearest(s === undefined ? t : name, candidates),
    });
  }
  if (second !== undefined) {
    throw invalid("ambiguous_table", param, {
      candidates: holders.map((h) => `${h.slot.name}.${h.table.name}`),
    });
  }
  return first;
}

/**
 * The table a read names at `param`, as `resolveTable`, or else by a name a visible table had in
 * its slot's last 10 retired versions (./former.ts), read only then: the current name comes first.
 * A former name that names more than one table now is `ambiguous_table`, as a current one is.
 * `renamed.to` is the table's name now, bare when the name given was and it is in one visible slot.
 */
export async function resolveTableAt(
  tx: ReadTx,
  name: unknown,
  param: string,
  slots: readonly VisibleSlot[],
): Promise<NamedTable> {
  try {
    return resolveTable(name, param, slots);
  } catch (e) {
    if (!(e instanceof ReadError) || e.code !== "unknown_table" || typeof name !== "string")
      throw e;
    const [s, t] = splitTableName(name);
    const among = s === undefined ? slots : slots.filter((x) => fold(x.name) === fold(s));
    const former = await formerVersions(
      tx,
      among.map((x) => x.slot),
    );
    const holders: { slot: VisibleSlot; table: CompiledTable }[] = [];
    for (const slot of among) {
      for (const old of former.get(slot.slot) ?? []) {
        for (const ot of old.tables) {
          if (fold(ot.name) !== fold(t)) continue;
          const now = slot.tables.find((x) => x.id === ot.id);
          if (now === undefined || holders.some((h) => h.table === now)) continue;
          holders.push({ slot, table: now });
        }
      }
    }
    const [first, second] = holders;
    if (first === undefined) throw e;
    if (second !== undefined) {
      throw invalid("ambiguous_table", param, {
        candidates: holders.map((h) => `${h.slot.name}.${h.table.name}`).sort(),
      });
    }
    // `to` reads as the name given does: bare for a bare name, when the table's name now is bare
    // enough, in one visible slot only; qualified otherwise, so that reading by it resolves.
    const bare =
      s === undefined &&
      slots.filter((x) => x.tables.some((y) => fold(y.name) === fold(first.table.name))).length ===
        1;
    const to = bare ? first.table.name : `${first.slot.name}.${first.table.name}`;
    return { ...first, renamed: { from: name, to } };
  }
}

/** `out` with the `renamed` warning of a table named by a former name first among its warnings. */
export function withRenamed<O extends { readonly result: object }>(out: O, named: NamedTable): O {
  if (named.renamed === undefined) return out;
  const result = out.result as { readonly warnings?: readonly ReadWarning[] };
  const warning: ReadWarning = { code: "renamed", ...named.renamed };
  return { ...out, result: { ...result, warnings: [warning, ...(result.warnings ?? [])] } };
}
