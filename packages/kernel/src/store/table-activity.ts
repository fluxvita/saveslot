// The latest operation on each table, `table_activity` (02-architecture §8 «The current state»,
// from storage format 8): what one event sets or removes there. Read by `apply` for each event it
// applies, and by the step from format 7 for each event of the log, in order: so the two give the
// same table, and so does replay (it is compared by `log.reconcile`).
//
// An operation sets the row of each table it touches to its own operation number, recorded instant
// and principal (09 §4.1: an operation's events carry its head's `op`, `at` and `actor`):
// - the target table of each of its `write.base` and `write.derived` events;
// - an `item.resolved`'s item's table (its `item.created`'s target; an item kind with no table
//   sets no row);
// - a `schema.switched`'s tables: those added or dropped between its two versions' compiled
//   definitions, or whose definitions there are not the same (compared by JCS), those in
//   `rebuilt_tables`, and those of its `backfill_rows/*` and `backfill/*` blocks; a table it drops
//   loses its row;
// - the target tables of a privacy deletion's confirmation or cancellation (`results/*/target`);
// - every table of the slot, but linked ones, for the cancellation of a whole slot's deletion (the
//   kind taken from the deletion it cancels; a slot no longer in the materialized state sets none).
// A linked table never gets a row. Removing a slot, and a whole slot's tombstone, remove the slot's
// rows. Nothing else changes it: carrying out a privacy deletion does not.

import {
  type CompiledSchema,
  type CompiledTable,
  canonicalize,
  hasPhysicalTable,
  type JsonValue,
  type Seq,
  wholeSlotTarget,
} from "@fluxvita/saveslot-contract-core";
import type { ReadTx } from "./ports.ts";

type Obj = Readonly<Record<string, JsonValue>>;

/** One event as this reads it: its type, its header's fields that matter, its present blocks. */
export interface ActivityEvent {
  readonly type: string;
  readonly seq: Seq;
  readonly op: Seq;
  readonly at: string;
  readonly actor: string;
  readonly slot: string | undefined;
  readonly present: Obj;
}

/** What one event does to `table_activity`. */
export interface TableActivityChange {
  /** The tables whose row becomes this operation's. */
  readonly touch: readonly string[];
  /** The tables whose row goes. */
  readonly drop: readonly string[];
  /** The slot whose rows all go (its removal, its tombstone). */
  readonly dropSlot?: string;
}

const NONE: TableActivityChange = { touch: [], drop: [] };

/** A slot's compiled definition of version `sv`, from the log the schema version table points to. */
async function compiledOf(
  tx: ReadTx,
  slot: string,
  sv: number,
): Promise<CompiledSchema | undefined> {
  const r = await tx.query<{ body: string }>(
    `SELECT c.body FROM schema_versions v JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
     WHERE v.slot_id = $1 AND v.sv = $2`,
    [slot, sv],
  );
  const body = r.rows[0]?.body;
  return body === undefined ? undefined : (JSON.parse(body) as CompiledSchema);
}

/** A switch's tables (§ head of this file): those it touches, and those it drops. */
async function switchTables(tx: ReadTx, ev: ActivityEvent): Promise<TableActivityChange> {
  const t = ev.present["target"] as Obj;
  if (ev.slot === undefined) return NONE;
  const to = await compiledOf(tx, ev.slot, t["to_version"] as number);
  const from =
    typeof t["from_version"] === "number"
      ? await compiledOf(tx, ev.slot, t["from_version"])
      : undefined;
  // A table's definition as compared: a version that leaves out `physical.since` means its own
  // number there (a slot's first version writes none), so a table kept as it was compares equal.
  const physical = (c: CompiledSchema | undefined, sv: number) =>
    new Map(
      (c?.tables ?? []).filter(hasPhysicalTable).map((x): [string, CompiledTable] => {
        const p = (x as unknown as { physical?: Record<string, JsonValue> }).physical;
        return [
          x.id,
          p !== undefined && p["since"] === undefined
            ? ({ ...x, physical: { ...p, since: sv } } as unknown as CompiledTable)
            : x,
        ];
      }),
    );
  const now = physical(to, t["to_version"] as number);
  const was = physical(from, (t["from_version"] as number | undefined) ?? 0);
  const touch = new Set<string>();
  const drop: string[] = [];
  for (const [id, x] of now) {
    const y = was.get(id);
    if (
      y === undefined ||
      canonicalize(x as unknown as JsonValue) !== canonicalize(y as unknown as JsonValue)
    )
      touch.add(id);
  }
  for (const id of was.keys()) if (!now.has(id)) drop.push(id);
  for (const id of (t["rebuilt_tables"] as readonly string[] | undefined) ?? [])
    if (now.has(id)) touch.add(id);
  for (const path of Object.keys(ev.present)) {
    const m = /^backfill(?:_rows)?\/([^/]+)\//.exec(path);
    if (m !== null && now.has(m[1] as string)) touch.add(m[1] as string);
  }
  return { touch: [...touch].sort(), drop: drop.sort() };
}

/** The target tables of a deletion's results (`results/<k>/target`). */
function resultTables(present: Obj, listed = /^results\/\d+\/target$/): string[] {
  const out = new Set<string>();
  for (const [path, v] of Object.entries(present)) {
    if (!listed.test(path)) continue;
    const table = (v as Obj)["table"];
    if (typeof table === "string") out.add(table);
  }
  return [...out].sort();
}

/**
 * Every table with a physical table of the slot's version current at `seq` (the latest switch at
 * or before it), from the schema version table; with `live`, none for a slot no longer in the
 * materialized state (what `apply` sets); without, a removed slot's too (an entry of `activity`).
 */
async function slotTables(tx: ReadTx, slot: string, seq: Seq, live: boolean): Promise<string[]> {
  if (live) {
    const there = await tx.query<{ id: string }>("SELECT id FROM slots WHERE id = $1", [slot]);
    if (there.rows.length === 0) return [];
  }
  const r = await tx.query<{ sv: number }>(
    `SELECT sv FROM schema_versions WHERE slot_id = $1 AND switched_seq IS NOT NULL AND switched_seq <= $2
      ORDER BY switched_seq DESC LIMIT 1`,
    [slot, seq],
  );
  const sv = r.rows[0]?.sv;
  if (sv === undefined) return [];
  const c = await compiledOf(tx, slot, Number(sv));
  return (c?.tables ?? [])
    .filter(hasPhysicalTable)
    .map((x) => x.id)
    .sort();
}

/**
 * The blocks of event `seq` that `tableActivityOf` reads: `target`, `results/<k>/target` and
 * `rows/<k>`, metadata, with their bodies; a switch's backfill blocks by their addresses only (their bodies,
 * data a deletion may clear, are not read).
 */
export async function activityBlocksOf(tx: ReadTx, seq: Seq): Promise<Obj> {
  const r = await tx.query<{ path: string; body: string | null }>(
    `SELECT path, CASE WHEN path = 'target' OR path ~ '^(results/[0-9]+/target|rows/[0-9]+)$' THEN body END AS body
       FROM log_content WHERE seq = $1
        AND (path = 'target' OR path ~ '^(results/[0-9]+/target|rows/[0-9]+)$' OR path ~ '^backfill(_rows)?/')`,
    [seq],
  );
  const out: Record<string, JsonValue> = Object.create(null);
  for (const b of r.rows) out[b.path] = b.body === null ? null : (JSON.parse(b.body) as JsonValue);
  return out;
}

/**
 * What `ev` does to `table_activity`, read from the materialized state as it is once `ev` is
 * applied (a slot's first version, for one, is in the schema version table only then).
 */
export async function tableActivityOf(
  tx: ReadTx,
  ev: ActivityEvent,
  o: { readonly entry?: boolean } = {},
): Promise<TableActivityChange> {
  switch (ev.type) {
    case "write.base":
    case "write.derived": {
      const table = (ev.present["target"] as Obj | undefined)?.["table"];
      return typeof table === "string" ? { touch: [table], drop: [] } : NONE;
    }
    case "item.resolved": {
      const item = (ev.present["target"] as Obj | undefined)?.["item"];
      if (typeof item !== "string") return NONE;
      const r = await tx.query<{ target_table: string | null }>(
        "SELECT target_table FROM pending_items WHERE id = $1",
        [item],
      );
      const table = r.rows[0]?.target_table;
      return typeof table === "string" ? { touch: [table], drop: [] } : NONE;
    }
    case "schema.switched":
      return switchTables(tx, ev);
    case "deletion.confirmed":
      return wholeSlotTarget(ev.type, ev.present["target"] as never)
        ? NONE
        : { touch: resultTables(ev.present), drop: [] };
    case "deletion.cancelled": {
      const id = (ev.present["target"] as Obj | undefined)?.["deletion"];
      const d = await tx.query<{ kind: string; slot_id: string | null }>(
        "SELECT kind, slot_id FROM deletions WHERE id = $1",
        [id as string],
      );
      const row = d.rows[0];
      if (row?.kind === "slot")
        return row.slot_id === null
          ? NONE
          : { touch: await slotTables(tx, row.slot_id, ev.seq, o.entry !== true), drop: [] };
      return { touch: resultTables(ev.present), drop: [] };
    }
    case "deletion.executed":
      return wholeSlotTarget(ev.type, ev.present["target"] as never) && ev.slot !== undefined
        ? { touch: [], drop: [], dropSlot: ev.slot }
        : NONE;
    // The tables of the rows it lists; its derived tables are its `write.derived` events'.
    case "values.resettled":
      return { touch: resultTables(ev.present, /^rows\/\d+$/), drop: [] };
    case "slot.removed":
      return ev.slot === undefined ? NONE : { touch: [], drop: [], dropSlot: ev.slot };
    default:
      return NONE;
  }
}

type Query = { query(text: string, params?: readonly unknown[]): Promise<unknown> };

/**
 * The rows an `apply` call sets, kept and written once per table (an operation's many writes to one
 * table set its row once): `add` keeps an event's touches, and writes its removals at once, after
 * what was kept; `flush` writes what is kept. Nothing in `apply` reads `table_activity`.
 */
export class TableActivityWriter {
  readonly #kept = new Map<string, { slot: string; op: Seq; at: string; actor: string }>();
  readonly tx: Query;
  constructor(tx: Query) {
    this.tx = tx;
  }

  async add(ev: ActivityEvent, change: TableActivityChange): Promise<void> {
    if (change.dropSlot !== undefined || change.drop.length > 0) {
      await this.flush();
      if (change.dropSlot !== undefined)
        await this.tx.query("DELETE FROM table_activity WHERE slot_id = $1", [change.dropSlot]);
      if (change.drop.length > 0)
        await this.tx.query("DELETE FROM table_activity WHERE table_id = ANY($1)", [
          [...change.drop],
        ]);
    }
    if (ev.slot === undefined) return;
    for (const table of change.touch)
      this.#kept.set(table, { slot: ev.slot, op: ev.op, at: ev.at, actor: ev.actor });
  }

  async flush(): Promise<void> {
    for (const [table, r] of this.#kept)
      await this.tx.query(
        `INSERT INTO table_activity (table_id, slot_id, last_op, at, actor) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (table_id) DO UPDATE SET slot_id = $2, last_op = $3, at = $4, actor = $5`,
        [table, r.slot, r.op, r.at, r.actor],
      );
    this.#kept.clear();
  }
}
