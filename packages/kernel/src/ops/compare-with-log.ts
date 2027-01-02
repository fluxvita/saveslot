// Rows held to the log (../apply/compare.ts) in short write transactions, each rolled back: others'
// reads and writes go in between. Each transaction has a snapshot of its own, so what is found of a
// row holds only as long as the row stays as it was then: with it comes the row's mark, which a later
// transaction that builds on it reads again (`changedSince`).

import type { Seq } from "@fluxvita/saveslot-contract-core";
import { physicalTablesOf } from "../apply/apply.ts";
import {
  compareSome,
  noProgress,
  type Progress,
  type RowCompared,
  type Stretch,
  stretchesInLog,
} from "../apply/compare.ts";
import type { RowOf } from "../apply/from-log.ts";
import type { ReadTx, TenantStore, Tx } from "../store/ports.ts";

/** What the log and the tables had of a row when it was compared. */
export interface RowMark {
  /** The last of its own writes. */
  readonly written: number;
  /**
   * The last event of the slot, or of the whole store, that names no row and may change what the log
   * gives of any: a deletion confirmed, cancelled or carried out, values settled again, a switch, an
   * import, a restore.
   */
  readonly slot: number;
  /** A hash of all its tables have of it, its items' state included: what changed them from outside shows. */
  readonly tables: string;
}

export type RowFound = RowCompared & { readonly mark: RowMark };

const ANY_ROW = [
  "deletion.confirmed",
  "deletion.cancelled",
  "deletion.executed",
  "values.resettled",
  "schema.switched",
  "tenant.imported",
  "tenant.restored",
];

/** The mark of each of `rows` now, by table and ID (`keyOf`). */
async function marksOf(
  tx: ReadTx,
  slot: string,
  rows: readonly RowOf[],
): Promise<Map<string, RowMark>> {
  const any = await tx.query<{ seq: unknown }>(
    "SELECT max(seq) AS seq FROM log_events WHERE type = ANY($1) AND (slot = $2 OR slot IS NULL)",
    [ANY_ROW, slot] as never,
  );
  const out = new Map<string, RowMark>();
  const physical = await physicalTablesOf(tx, new Set(rows.map((r) => r.table)));
  for (const table of new Set(rows.map((r) => r.table))) {
    const ids = rows.filter((r) => r.table === table).map((r) => r.id);
    const of: readonly (readonly [table: string, row: string])[] = [
      ...(physical.get(table) ?? []).flatMap((p) => [
        [`${p.name}__ver`, "row_id"] as const,
        [p.name, p.state ? "entity_id" : "row_id"] as const,
      ]),
      ["base_sources", "row_id"],
      ["row_origins", "row_id"],
      ["erased_stretches", "row_id"],
      ["entity_keys", "entity_id"],
      ["external_keys", "holder_row"],
      ["external_keys", "yielded_row"],
      ["pending_items", "target_row"],
    ];
    const hashes = new Map<string, string[]>();
    for (const [name, column] of of) {
      const r = await tx.query<{ id: string; h: string }>(
        `SELECT ${column} AS id, md5(string_agg(h, '' ORDER BY h)) AS h FROM (
           SELECT x.${column}, md5(to_jsonb(x)::text) AS h FROM "${name}" x
           WHERE x.${column} = ANY($1)) y GROUP BY ${column}`,
        [ids] as never,
      );
      for (const x of r.rows)
        hashes.set(x.id, [...(hashes.get(x.id) ?? []), `${name}.${column} ${x.h}`]);
    }
    const written = await tx.query<{ id: string; seq: unknown }>(
      `SELECT target_row AS id, max(seq) AS seq FROM log_events
       WHERE type = 'write.base' AND target_table = $1 AND target_row = ANY($2) GROUP BY target_row`,
      [table, ids] as never,
    );
    const last = new Map(written.rows.map((x) => [x.id, Number(x.seq)]));
    for (const id of ids)
      out.set(keyOf({ table, id }), {
        written: last.get(id) ?? 0,
        slot: Number(any.rows[0]?.seq ?? 0),
        tables: (hashes.get(id) ?? []).join(" "),
      });
  }
  return out;
}

const keyOf = (r: RowOf) => `${r.table}/${r.id}`;
const sameMark = (a: RowMark, b: RowMark) =>
  a.written === b.written && a.slot === b.slot && a.tables === b.tables;

/**
 * Those of `found` that are no longer as they were compared, and so have to be again. `slotWide`: by
 * an event that names no row, which is then so of all of them.
 */
export async function changedSince(
  tx: ReadTx,
  slot: string,
  found: readonly RowFound[],
): Promise<{ readonly rows: readonly RowOf[]; readonly slotWide: boolean }> {
  const now = await marksOf(tx, slot, found);
  const changed = found.filter((f) => !sameMark(f.mark, now.get(keyOf(f)) as RowMark));
  return {
    rows: changed.map(({ table, id }) => ({ table, id })),
    slotWide: changed.some((f) => f.mark.slot !== now.get(keyOf(f))?.slot),
  };
}

/** Thrown to roll a transaction of the comparison back: there is no way for it to commit. */
class Compared extends Error {
  override readonly name = "Compared";
}

/** `f` in a write transaction that is rolled back whatever comes of it. */
async function rolledBack<T>(store: TenantStore, f: (tx: Tx) => Promise<T>): Promise<T> {
  const undo = new Compared();
  let out: { readonly of: T } | undefined;
  try {
    await store.write(async (tx) => {
      out = { of: await f(tx) };
      throw undo;
    });
  } catch (e) {
    if (e !== undo || out === undefined) throw e;
  }
  return (out as { readonly of: T }).of;
}

/**
 * Holds each of `rows` of `slot` to the log, in write transactions of about `sliceMs` each, and has
 * others go between them. A row whose moments do not fit one goes on in the next, unless it changed
 * in between: then from the start.
 */
export async function compareWithLog(
  store: TenantStore,
  slot: string,
  rows: readonly RowOf[],
  sliceMs: number,
): Promise<RowFound[]> {
  const out: RowFound[] = [];
  let erased: { readonly slot: number; readonly stretches: readonly Stretch[] } | undefined;
  let kept = new Map<string, { readonly mark: RowMark; readonly progress: Progress }>();
  while (out.length < rows.length) {
    const found = await rolledBack(store, async (tx) => {
      const until = performance.now() + sliceMs;
      const over = () => performance.now() >= until;
      const done: RowFound[] = [];
      while (out.length + done.length < rows.length) {
        const next = rows.slice(out.length + done.length, out.length + done.length + AHEAD);
        const marks = await marksOf(tx, slot, next);
        const markOf = (r: RowOf) => marks.get(keyOf(r)) as RowMark;
        const at = markOf(next[0] as RowOf).slot;
        if (erased?.slot !== at) erased = { slot: at, stretches: await stretchesInLog(tx, slot) };
        const progress = (r: RowOf) => {
          const had = kept.get(keyOf(r));
          if (had !== undefined && sameMark(had.mark, markOf(r))) return had.progress;
          const fresh = { mark: markOf(r), progress: noProgress() };
          kept.set(keyOf(r), fresh);
          return fresh.progress;
        };
        await tx.query("SAVEPOINT some_compared");
        const some = await compareSome(tx, slot, next, progress, erased.stretches, over);
        if (some === undefined) break;
        await tx.query("ROLLBACK TO SAVEPOINT some_compared");
        await tx.query("RELEASE SAVEPOINT some_compared");
        done.push(...some.map((r) => ({ ...r, mark: markOf(r) })));
        kept = new Map();
        if (over()) break;
      }
      return done;
    });
    out.push(...found);
    // What waits for the store goes first.
    await new Promise<void>((go) => setImmediate(go));
  }
  return out;
}

/** Rows whose mark is read at a time: as many as are compared together at most. */
const AHEAD = 5;
