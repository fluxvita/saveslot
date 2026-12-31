// Rows of the business tables put back to what the log gives, with no event (03-deletion
// «Cancelling a deletion and the grace period»): for a cancellation that stopped where a row's open
// version cells are not what the log gives, lost or changed by something other than an operation.
//
// A row is read as a cancellation of no deletion reads it: every item's judgement and content from
// its events' blocks and the restatements in force, those a pending deletion lists left out. The
// source table and the version table are what may be damaged, and say nothing here. What the row
// settles to is what a replay of the log holds: it is settled by the definition in effect when an
// event settled it last, not by the one of now, and a field made optional since is left for the next
// event to settle, as in a replay (./loosened.ts). A cell put back is that of the operation that
// opened it, found by reading the row as of the events that settled it before: the row's `ver` goes
// by it (../store/version-ops.ts).
//
// Which rows are damaged is told by the open cells alone. One whose cells are what the log gives is
// left as it is: then something else stopped the cancellation, a result not listed by a defect of
// this kernel, say, which must not be passed over, as a replay of the log would stop there too.

import type { CompiledBaseTable, Seq } from "@fluxvita/saveslot-contract-core";
import { readTail } from "../log/log.ts";
import { CONTRIBUTION, erasedStretches } from "../store/erased.ts";
import { physical } from "../store/layout.ts";
import type { ReadTx, Tx } from "../store/ports.ts";
import { rawContentOf } from "../store/readable-content.ts";
import { readDeletion, write } from "./apply.ts";
import { cellsFromLog, type DeletionRow, planRowFromLog } from "./deletion.ts";
import { keyedTable } from "./key-fields.ts";
import type { Change } from "./model.ts";
import { type SlotVersion, slotVersions, versionAt } from "./shapes.ts";
import { cellKey } from "./write-base.ts";

/** A row or entity of a base table. */
export interface RowOf {
  readonly table: string;
  readonly id: string;
}

/** An event that settled a row whole. */
interface Settler {
  readonly seq: Seq;
  /** The operation it is of: what the cells it opened are recorded at, and their intent. */
  readonly op: Seq;
  readonly intent: string;
  /** The definition in effect then. */
  readonly by: CompiledBaseTable;
  /** A `values.resettled`: the fields it lists, whose cells it all opens anew (09 §5.14). */
  readonly fields?: readonly string[];
  /** A deletion or cancellation at `v` = 1: it put values back as the blocks have them (09 §5.9). */
  readonly asInBlocks?: true;
}

/** A row as the log gives it, and what makes its tables that. */
export interface RowFromLog extends RowOf {
  /** Its open cells are not what the log gives. */
  readonly damaged: boolean;
  readonly seq: Seq;
  readonly row: DeletionRow;
  readonly listed: ReadonlySet<string>;
  /** The events that settled it, the last one last: never empty. */
  readonly settlers: readonly Settler[];
}

const lastOf = (d: Pick<RowFromLog, "settlers">) => d.settlers.at(-1) as Settler;

/**
 * `row` with its values as the last of `settlers` left them. One of an earlier version that put them
 * back as the blocks have them, whichever version each was given in, is replayed as it was written:
 * from there on they are values of the version in effect then, which a later rebuild converts.
 */
function asLeft(row: DeletionRow, settlers: readonly Settler[]): DeletionRow {
  const last = settlers.filter((s) => s.intent !== SWITCH).at(-1);
  const { inShape } = row;
  return last?.asInBlocks === true && inShape !== undefined
    ? { ...row, inShape: (target, content) => inShape(target, content, last.seq) }
    : row;
}

/** `rows` as the log before event `seq` gives them. */
async function readRows(tx: ReadTx, slot: string, rows: readonly RowOf[], seq: Seq) {
  const present = Object.fromEntries(
    rows.map((r, i) => [`results/${i}/target`, { table: r.table, row: r.id }]),
  );
  const read = await readDeletion(
    tx,
    { seq, header: { slot }, blocks: new Map() },
    { type: "deletion.cancelled", present, paths: [] },
    { seq: 0 as Seq, positions: [], fromLog: true },
  );
  return {
    rows: read.rows.filter((r) => r.events.length > 0),
    listed: read.listed ?? new Set<string>(),
  };
}

/** Each of `rows` that was written to. Reads only. */
export async function rowsFromLog(
  tx: ReadTx,
  slot: string,
  rows: readonly RowOf[],
): Promise<RowFromLog[]> {
  const seq = (((await readTail(tx))?.seq ?? 0) + 1) as Seq;
  const read = await readRows(tx, slot, rows, seq);
  const versions = await slotVersions(tx, slot);
  const out: RowFromLog[] = [];
  for (const given of read.rows) {
    const settlers = await settlersOf(tx, slot, versions, given, seq);
    const row = asLeft(given, settlers);
    const { damaged } = planRowFromLog(seq, row, read.listed, lastOf({ settlers }));
    out.push({
      table: row.table.id,
      id: row.rowId,
      damaged,
      seq,
      row,
      listed: read.listed,
      settlers,
    });
  }
  return out;
}

/**
 * The events that settled a row, in order: its writes, the deletions and the cancellations that
 * touched it or list it, each `values.resettled` that lists it, and the switches that rebuilt its table.
 */
async function settlersOf(
  tx: ReadTx,
  slot: string,
  versions: readonly SlotVersion[],
  row: DeletionRow,
  before: Seq,
): Promise<Settler[]> {
  const of = (v: SlotVersion | undefined) => {
    const t = v?.compiled.tables.find((x) => x.id === row.table.id);
    return t?.kind === "base" ? t : undefined;
  };
  const own = row.events.map((e) => e.seq);
  const rebuilt = versions.flatMap((v, i) => {
    const t = of(v);
    return t !== undefined &&
      v.switchedSeq !== null &&
      t.physical.table !== of(versions[i - 1])?.physical.table
      ? [v.switchedSeq]
      : [];
  });
  const r = await tx.query<{
    seq: unknown;
    type: string;
    op: unknown;
    fields: string | null;
    v: unknown;
  }>(
    `SELECT e.seq, e.type, e.op, e.header::jsonb ->> 'v' AS v, (
       SELECT c.body::jsonb ->> 'fields' FROM log_content c
       WHERE e.type = 'values.resettled' AND c.seq = e.seq AND c.path LIKE 'rows/%'
         AND COALESCE(c.body::jsonb ->> 'row', c.body::jsonb ->> 'entity') = $4) AS fields
     FROM log_events e
     WHERE e.slot = $1 AND e.seq < $5 AND (e.seq = ANY($2) OR e.seq = ANY($6)
       OR (e.type IN ('deletion.confirmed', 'deletion.cancelled') AND EXISTS (
         SELECT 1 FROM log_content q, jsonb_array_elements(q.body::jsonb) AS pos
         WHERE q.path = 'positions' AND q.body IS NOT NULL
           AND q.seq = CASE WHEN e.type = 'deletion.confirmed' THEN e.seq ELSE
             (SELECT d.confirmed_seq FROM log_content t JOIN deletions d
                ON d.id = (t.body::jsonb ->> 'deletion')
              WHERE t.seq = e.seq AND t.path = 'target') END
           AND (pos ->> 'seq')::bigint = ANY($2) AND (pos ->> 'path') ~ $3))
       OR (e.type IN ('deletion.confirmed', 'deletion.cancelled', 'values.resettled') AND EXISTS (
         SELECT 1 FROM log_content c WHERE c.seq = e.seq AND c.body IS NOT NULL
           AND c.path LIKE CASE e.type WHEN 'values.resettled' THEN 'rows/%' ELSE 'results/%/target' END
           AND COALESCE(c.body::jsonb ->> 'row', c.body::jsonb ->> 'entity') = $4)))
     ORDER BY e.seq`,
    [slot, own, CONTRIBUTION.source, row.rowId, before, rebuilt] as never,
  );
  return r.rows.flatMap((e) => {
    const seq = Number(e.seq) as Seq;
    // A switch that rebuilt the table before the row was: nothing of it was settled.
    if (seq < (own[0] as Seq)) return [];
    const target = row.events.find((x) => x.seq === seq)?.blocks["target"] as
      | { readonly intent?: string }
      | undefined;
    return [
      {
        seq,
        op: Number(e.op ?? e.seq) as Seq,
        intent: target?.intent ?? INTENT[e.type] ?? SWITCH,
        by: of(versions.find((v) => v.sv === versionAt(versions, seq))) ?? row.table,
        ...(e.fields === null ? {} : { fields: JSON.parse(e.fields) as string[] }),
        ...(e.type.startsWith("deletion.") && Number(e.v) === 1
          ? { asInBlocks: true as const }
          : {}),
      },
    ];
  });
}

/** The intent of the cells a switch opens. */
const SWITCH = "schema_switch";

/** The intent of the cells an event other than a write opens. */
const INTENT: Readonly<Record<string, string>> = {
  "deletion.confirmed": "deletion",
  "deletion.cancelled": "deletion_cancelled",
  "values.resettled": "values_repair",
};

/** Puts the damaged rows of `rows` back to what the log gives; how many there were. `all`: tests only. */
export async function settleFromLog(
  tx: Tx,
  slot: string,
  rows: readonly RowOf[],
  all = false,
): Promise<number> {
  const damaged = (await rowsFromLog(tx, slot, rows)).filter((d) => all || d.damaged);
  for (const d of damaged) {
    const last = lastOf(d);
    const { versions } = physical(d.row.table);
    // A cell opened after the operation that settled the row last is none the log gives.
    await tx.query(
      `DELETE FROM ${versions} WHERE row_id = $1 AND rec_to IS NULL AND rec_from > $2`,
      [d.id, last.op],
    );
    const openCells = d.row.openCells.filter((c) => c.rec_from <= last.op);
    const { changes } = planRowFromLog(d.seq, { ...d.row, openCells }, d.listed, last);
    for (const c of changes)
      await write(tx, d.seq, c.kind === "cells" ? await asOpened(tx, slot, d, c) : c);
    if (d.row.origin === null) await putOriginBack(tx, slot, d);
    if (keyedTable(d.row.table))
      await write(tx, d.seq, { kind: "entity_key", table: d.row.table, entity: d.id });
  }
  return damaged.length;
}

/**
 * Row `d` as the log before event `seq` gives it: what the deletions stand at is set back to what it
 * was then, for the reading only.
 */
async function readRowAsOf(tx: Tx, slot: string, d: RowOf, seq: Seq) {
  await tx.query("SAVEPOINT as_of");
  try {
    const since = await tx.query<{ confirmed_seq: unknown }>(
      `UPDATE deletions d SET state = 'pending'
       WHERE d.state = 'cancelled' AND d.confirmed_seq < $1 AND EXISTS (
         SELECT 1 FROM log_events e JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
         WHERE e.type = 'deletion.cancelled' AND e.seq >= $1 AND t.body::jsonb ->> 'deletion' = d.id)
       RETURNING d.confirmed_seq`,
      [seq],
    );
    await tx.query("DELETE FROM pending_blocks WHERE deletion_seq >= $1", [seq]);
    await tx.query(
      `INSERT INTO pending_blocks (seq, path, deletion_seq)
       SELECT DISTINCT (pos ->> 'seq')::bigint, pos ->> 'path', q.seq
       FROM ${rawContentOf("$1", "x.path = 'positions'")} q, jsonb_array_elements(q.body::jsonb) AS pos
       WHERE q.body IS NOT NULL`,
      [since.rows.map((x) => Number(x.confirmed_seq))] as never,
    );
    return await readRows(tx, slot, [d], seq);
  } finally {
    await tx.query("ROLLBACK TO SAVEPOINT as_of");
    await tx.query("RELEASE SAVEPOINT as_of");
  }
}

/** Whether the cell of `cellKey` `key` is one without a value that no item gives. */
function saysNothing(key: string): boolean {
  const [, , , src, noValue, revoked] = JSON.parse(key) as unknown[];
  return src === null && noValue === false && revoked === false;
}

type Cells = Extract<Change, { readonly kind: "cells" }>;

/**
 * `c`, each cell it opens at the operation that opened it: going back over the events that settled
 * the row, the first of those on end after which it was there with this value, but no further than one
 * that opens it anew all the same: a `values.resettled` that lists its field, or a deletion carried
 * out, which leaves no cell before its confirmation (03-deletion «The version table when a deletion is
 * executed»). A cell the version table has at that place, closed or changed by the damage, makes room for it. Where the row as of an
 * earlier event cannot be read, the last one it could be read at.
 */
async function asOpened(tx: Tx, slot: string, d: RowFromLog, c: Cells): Promise<Cells> {
  if (c.rows.length === 0) return c;
  const at = (name: string) => c.columns.indexOf(name);
  const cell = (r: Cells["rows"][number]) => {
    const get = (name: string) => (at(name) < 0 ? null : (r[at(name)] ?? null));
    return {
      field: get("field_id") as string,
      valid_from: get("valid_from") as string | null,
      key: cellKey({
        field: get("field_id") as never,
        valid_from: get("valid_from") as never,
        valid_to: get("valid_to") as never,
        src:
          get("src_event") === null
            ? null
            : ({
                event: get("src_event"),
                target: get("src_field"),
                k: get("src_k"),
              } as never),
        no_value: get("no_value") === true,
        revoked: get("revoked") === true,
      }),
    };
  };
  const now = cellsFromLog(d.seq, d.row, d.listed, lastOf(d).by);
  const opened = new Map(c.rows.map((r) => [cell(r).key, lastOf(d)]));
  const looking = new Set(opened.keys());
  // One operation may settle the row more than once: a cell has the intent of the event that opened it.
  const back = d.settlers.toReversed();
  const erased = (await erasedStretches(tx, d.table, [d.id])).get(d.id) ?? [];
  const anew = (s: Settler, key: string) =>
    erased.some((x) => x.to === s.op) ||
    s.fields?.includes((JSON.parse(key) as string[])[0] as string) === true;
  for (const [i, s] of back.slice(1).entries()) {
    for (const k of looking) if (anew(back[i] as Settler, k)) looking.delete(k);
    if (looking.size === 0) break;
    let then: ReadonlyMap<string, string>;
    try {
      const read = await readRowAsOf(tx, slot, d, (s.seq + 1) as Seq);
      const row = read.rows[0];
      if (row === undefined) break;
      const until = d.settlers.filter((x) => x.seq <= s.seq);
      then = cellsFromLog((s.seq + 1) as Seq, asLeft(row, until), read.listed, s.by);
    } catch {
      break;
    }
    for (const k of looking) {
      // A rebuild opens no cell that says nothing: it carries those there are (./rebuild.ts).
      if (s.intent === SWITCH && saysNothing(k)) continue;
      if (then.get(k) !== undefined && then.get(k) === now.get(k)) opened.set(k, s);
      else looking.delete(k);
    }
  }
  const rows = [];
  for (const r of c.rows) {
    const x = cell(r);
    const by = opened.get(x.key) as Settler;
    await tx.query(
      `DELETE FROM "${c.table}" WHERE row_id = $1 AND field_id = $2 AND rec_from = $3${
        c.state ? " AND valid_from IS NOT DISTINCT FROM $4" : ""
      }`,
      [d.id, x.field, by.op, ...(c.state ? [x.valid_from] : [])],
    );
    rows.push(r.map((v, i) => (i === at("rec_from") ? by.op : i === at("intent") ? by.intent : v)));
  }
  return { ...c, rows };
}

/** The register's first creation of a row it has lost, as the log's events left it, in order. */
async function putOriginBack(tx: Tx, slot: string, d: RowFromLog): Promise<void> {
  const own = d.row.events.map((e) => e.seq);
  const again = await tx.query<{ seq: unknown; body: string }>(
    `SELECT e.seq, c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
     WHERE e.slot = $1 AND e.type IN ('deletion.confirmed', 'deletion.cancelled')
       AND c.path LIKE 'recreated/%' AND c.body IS NOT NULL
       AND (c.body::jsonb ->> 'event')::bigint = ANY($2)
     ORDER BY e.seq`,
    [slot, own] as never,
  );
  const said = [
    ...d.row.events.flatMap((e) =>
      (e.blocks["target"] as { created?: boolean } | undefined)?.created === true
        ? [{ at: e.seq as number, event: e.seq, created: true }]
        : [],
    ),
    ...again.rows.map((x) => {
      const b = JSON.parse(x.body) as { event: Seq; created: boolean };
      return { at: Number(x.seq), event: b.event, created: b.created };
    }),
  ].sort((a, b) => a.at - b.at);
  let origin: Seq | undefined;
  // One event may take the mark from one write and give it to another, in either order of blocks.
  for (const at of new Set(said.map((x) => x.at))) {
    const here = said.filter((x) => x.at === at);
    if (here.some((x) => !x.created && x.event === origin)) origin = undefined;
    origin = here.find((x) => x.created)?.event ?? origin;
  }
  if (origin === undefined) return;
  await write(tx, d.seq, {
    kind: "row_origin",
    row_id: d.id,
    table_id: d.table,
    seq: origin,
  });
}
