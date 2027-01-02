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

import { canonicalize, type CompiledBaseTable, type JsonValue, type Seq } from "@fluxvita/saveslot-contract-core";
import { readTail } from "../log/log.ts";
import { CONTRIBUTION, erasedStretches } from "../store/erased.ts";
import { outlivingCells } from "../store/given-cells.ts";
import { physical, selectOf } from "../store/layout.ts";
import { decodeStored } from "./rebuild.ts";
import type { ReadTx, Tx } from "../store/ports.ts";
import { rawContentOf } from "../store/readable-content.ts";
import { asText, readDeletion, write } from "./apply.ts";
import { cellsFromLog, type DeletionRow, planRowFromLog } from "./deletion.ts";
import { keyedTable } from "./key-fields.ts";
import { ApplyError, type Change, type PhysicalTable } from "./model.ts";
import { withValues } from "./resettle.ts";
import { type SlotVersion, slotVersions, versionAt } from "./shapes.ts";
import { cellKey, type OpenCell } from "./write-base.ts";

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
  /**
   * Its rows of the business table or its first creation are not: some are lost. An event that
   * settles the row puts the rows back and counts them as new ones, and nothing stops it.
   */
  readonly lost: boolean;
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
  const settling = await settlingOf(tx, slot, versions, read.rows, seq);
  for (const given of read.rows) {
    const settlers = settlersOf(versions, given, settling);
    const row = asLeft(given, settlers);
    const { damaged, short } = planRowFromLog(seq, row, read.listed, lastOf({ settlers }));
    const lost = short || (row.origin === null && (await originOf(tx, slot, row)) !== undefined);
    out.push({
      table: row.table.id,
      id: row.rowId,
      damaged,
      lost,
      seq,
      row,
      listed: read.listed,
      settlers,
    });
  }
  return out;
}

/** What `settlersOf` reads of a set of rows, for all of them at once. */
interface Settling {
  /** The events that may have settled one of them, in order. */
  readonly events: readonly {
    readonly seq: number;
    readonly type: string;
    readonly op: unknown;
    readonly v: unknown;
  }[];
  /** By deletion, cancellation or `values.resettled`: the rows' writes it lists a contribution of. */
  readonly touched: ReadonlyMap<number, ReadonlySet<number>>;
  /** By event and row it names, as `<seq> <id>`: the fields listed, null where none are. */
  readonly named: ReadonlyMap<string, string | null>;
}

const definitionOf = (v: SlotVersion | undefined, table: string) => {
  const t = v?.compiled.tables.find((x) => x.id === table);
  return t?.kind === "base" ? t : undefined;
};

/** The switches that rebuilt `table`. */
const rebuiltAt = (versions: readonly SlotVersion[], table: string): Seq[] =>
  versions.flatMap((v, i) => {
    const t = definitionOf(v, table);
    return t !== undefined &&
      v.switchedSeq !== null &&
      t.physical.table !== definitionOf(versions[i - 1], table)?.physical.table
      ? [v.switchedSeq]
      : [];
  });

/** Once for all the rows: a list of positions is as long as the deletion is large. */
async function settlingOf(
  tx: ReadTx,
  slot: string,
  versions: readonly SlotVersion[],
  rows: readonly DeletionRow[],
  before: Seq,
): Promise<Settling> {
  const own = rows.flatMap((r) => r.events.map((e) => e.seq));
  const rebuilt = [...new Set(rows.map((r) => r.table.id))].flatMap((t) => rebuiltAt(versions, t));
  const events = await tx.query<{ seq: unknown; type: string; op: unknown; v: unknown }>(
    `SELECT e.seq, e.type, e.op, e.header::jsonb ->> 'v' AS v FROM log_events e
     WHERE e.slot = $1 AND e.seq < $2 AND (e.seq = ANY($3)
       OR e.type IN ('deletion.confirmed', 'deletion.cancelled', 'values.resettled'))
     ORDER BY e.seq`,
    [slot, before, [...new Set([...own, ...rebuilt])]] as never,
  );
  const named = await tx.query<{ seq: unknown; id: string; fields: string | null }>(
    `SELECT c.seq, x.id, CASE e.type WHEN 'values.resettled' THEN c.body::jsonb ->> 'fields' END AS fields
     FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.body IS NOT NULL
       AND c.path LIKE CASE e.type WHEN 'values.resettled' THEN 'rows/%' ELSE 'results/%/target' END
     CROSS JOIN LATERAL
       (SELECT COALESCE(c.body::jsonb ->> 'row', c.body::jsonb ->> 'entity') AS id) x
     WHERE e.slot = $1 AND e.seq < $2 AND x.id = ANY($3)
       AND e.type IN ('deletion.confirmed', 'deletion.cancelled', 'values.resettled')`,
    [slot, before, rows.map((r) => r.rowId)] as never,
  );
  const listed = await tx.query<{ seq: unknown; at: unknown }>(
    `SELECT DISTINCT e.seq, (pos ->> 'seq')::bigint AS at
     FROM log_events e JOIN log_content q ON q.path = 'positions' AND q.body IS NOT NULL
       AND q.seq = CASE WHEN e.type = 'deletion.confirmed' THEN e.seq ELSE
         (SELECT d.confirmed_seq FROM log_content t JOIN deletions d
            ON d.id = (t.body::jsonb ->> 'deletion')
          WHERE t.seq = e.seq AND t.path = 'target') END
     CROSS JOIN LATERAL jsonb_array_elements(q.body::jsonb) AS pos
     JOIN unnest($4::bigint[]) AS own(seq) ON own.seq = (pos ->> 'seq')::bigint
     WHERE e.slot = $1 AND e.seq < $2 AND e.type IN ('deletion.confirmed', 'deletion.cancelled')
       AND (pos ->> 'path') ~ $3`,
    [slot, before, CONTRIBUTION.source, [...new Set(own)]] as never,
  );
  const touched = new Map<number, Set<number>>();
  for (const x of listed.rows) {
    const at = Number(x.seq);
    touched.set(at, (touched.get(at) ?? new Set()).add(Number(x.at)));
  }
  return {
    events: events.rows.map((e) => ({ ...e, seq: Number(e.seq) })),
    touched,
    named: new Map(named.rows.map((x) => [`${Number(x.seq)} ${x.id}`, x.fields])),
  };
}

/**
 * The events that settled a row, in order: its writes, the deletions and the cancellations that
 * touched it or list it, each `values.resettled` that lists it, and the switches that rebuilt its table.
 */
function settlersOf(
  versions: readonly SlotVersion[],
  row: DeletionRow,
  settling: Settling,
): Settler[] {
  const own = row.events.map((e) => e.seq as number);
  const always = new Set<number>([...own, ...rebuiltAt(versions, row.table.id)]);
  const mine = settling.events.filter((e) => {
    const touched = settling.touched.get(e.seq);
    return (
      always.has(e.seq) ||
      settling.named.has(`${e.seq} ${row.rowId}`) ||
      (touched !== undefined && own.some((x) => touched.has(x)))
    );
  });
  return mine.flatMap((e) => {
    const seq = e.seq as Seq;
    const fields = settling.named.get(`${seq} ${row.rowId}`) ?? null;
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
        by:
          definitionOf(
            versions.find((v) => v.sv === versionAt(versions, seq)),
            row.table.id,
          ) ?? row.table,
        ...(fields === null ? {} : { fields: JSON.parse(fields) as string[] }),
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

/**
 * Those of `rows` that may have lost rows of the business table or their first creation, told from
 * the tables alone, so that a store that is whole is not read from its log. Every row of the
 * business table starts where an open cell with a value does (./settle.ts), so a lost one leaves
 * such a cell without a row over its start. A row with no open cell has neither to lose.
 */
export async function maybeLost(
  tx: ReadTx,
  rows: readonly (RowOf & { readonly of: CompiledBaseTable })[],
): Promise<RowOf[]> {
  const byTable = new Map<string, (typeof rows)[number][]>();
  for (const r of rows) byTable.set(r.table, [...(byTable.get(r.table) ?? []), r]);
  const out: RowOf[] = [];
  for (const [table, own] of byTable) {
    const of = (own[0] as (typeof rows)[number]).of;
    const { business, versions } = physical(of);
    const over =
      of.time.type === "state"
        ? `b.entity_id = v.row_id
           AND (b.valid_from IS NULL OR b.valid_from <= v.valid_from)
           AND (b.valid_to IS NULL OR v.valid_from IS NULL OR v.valid_from < b.valid_to)`
        : "b.row_id = v.row_id";
    const found = await tx.query<{ id: string }>(
      `SELECT DISTINCT v.row_id AS id FROM ${versions} v
       WHERE v.row_id = ANY($1) AND v.rec_to IS NULL
         AND (NOT EXISTS (SELECT 1 FROM row_origins o WHERE o.row_id = v.row_id)
           OR (v.no_value IS NOT TRUE AND v.revoked IS NOT TRUE
             AND NOT EXISTS (SELECT 1 FROM ${business} b WHERE ${over})))
       ORDER BY 1`,
      [own.map((r) => r.id)] as never,
    );
    out.push(...found.rows.map((x) => ({ table, id: x.id })));
  }
  return out;
}

/** What came of putting rows back. */
export interface SettledFromLog {
  /** How many were put back. */
  readonly put: number;
  /** Why the first of those that could not be was not: each is left as it was. */
  readonly failed?: ApplyError;
}

/**
 * Puts the rows of `rows` that are `which` (`either`: damaged or lost) back to what the log gives,
 * each on its own: one that cannot be keeps none of the others from it. `all`: tests only.
 */
export async function settleFromLog(
  tx: Tx,
  slot: string,
  rows: readonly RowOf[],
  which: "lost" | "either" | "all",
): Promise<SettledFromLog> {
  let put = 0;
  let failed: ApplyError | undefined;
  const orFailed = async <T>(f: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await f();
    } catch (e) {
      if (!(e instanceof ApplyError)) throw e;
      failed ??= e;
      return undefined;
    }
  };
  // Read together; one by one only where one of them cannot be read.
  let found = await orFailed(() => rowsFromLog(tx, slot, rows));
  if (found === undefined) {
    found = [];
    for (const r of rows) found.push(...((await orFailed(() => rowsFromLog(tx, slot, [r]))) ?? []));
  }
  for (const d of found) {
    if (which !== "all" && !d.lost && !(which === "either" && d.damaged)) continue;
    await tx.query("SAVEPOINT row_from_log");
    const done = await orFailed(async () => {
      await putBack(tx, slot, d);
      return true;
    });
    if (done === undefined) await tx.query("ROLLBACK TO SAVEPOINT row_from_log");
    else put++;
    await tx.query("RELEASE SAVEPOINT row_from_log");
  }
  return failed === undefined ? { put } : { put, failed };
}

/** Puts row `d` back to what the log gives. */
async function putBack(tx: Tx, slot: string, d: RowFromLog): Promise<void> {
  const last = lastOf(d);
  const history = await historyOf(tx, slot, d);
  const open = { openCells: await keepOpen(tx, d, history) };
  const held = await withValues(tx, d.row.table, d.id, open);
  const { changes } = planRowFromLog(d.seq, { ...d.row, ...held }, d.listed, last);
  for (const c of changes)
    await write(tx, d.seq, c.kind === "cells" ? await asOpened(tx, d, history, c) : c);
  const origin = d.row.origin === null ? await originOf(tx, slot, d.row) : undefined;
  if (origin !== undefined)
    await write(tx, d.seq, {
      kind: "row_origin",
      row_id: d.id,
      table_id: d.table,
      seq: origin,
    });
  if (keyedTable(d.row.table))
    await write(tx, d.seq, { kind: "entity_key", table: d.row.table, entity: d.id });
}

/**
 * Ends the version cells of `rows` where the log ended them, for a tombstone about to erase what was
 * recorded before `confirmed` (03-deletion «The version table when a deletion is executed»): those
 * that outlive a deletion pending on the rows (`outlivingCells`), this one or another, whose cells
 * the erasure would move past its own confirmation; and, of the cells in effect past `confirmed`,
 * those that share their place with another. Neither is there where the tables are what the log
 * gives. One the log never gave goes. One whose end the log does not tell is left: the check before
 * the erasure stops at it, or the erasure does. Run after `settleFromLog`, which puts the open cells
 * of the table in use right; a row that cannot be read keeps none of the others from it, as there.
 */
export async function endAsLogged(
  tx: Tx,
  slot: string,
  rows: readonly (RowOf & { readonly physical: readonly PhysicalTable[] })[],
  confirmed: Seq,
): Promise<SettledFromLog> {
  const tables = new Map<string, { readonly p: PhysicalTable; readonly of: Map<string, RowOf> }>();
  for (const r of rows)
    for (const p of r.physical) {
      const t = tables.get(p.name) ?? { p, of: new Map<string, RowOf>() };
      t.of.set(r.id, r);
      tables.set(p.name, t);
    }
  const histories = new Map<string, History | undefined>();
  let put = 0;
  let failed: ApplyError | undefined;
  const historyOfRow = async (r: RowOf): Promise<History | undefined> => {
    try {
      const [d] = await rowsFromLog(tx, slot, [r]);
      return d === undefined ? undefined : await historyOf(tx, slot, d);
    } catch (e) {
      if (!(e instanceof ApplyError)) throw e;
      failed ??= e;
      return undefined;
    }
  };
  for (const { p, of } of tables.values())
    for (const c of await suspectCells(tx, p, [...of.keys()], confirmed)) {
      const r = of.get(c.row) as RowOf;
      if (!c.late && !histories.has(r.id)) histories.set(r.id, await historyOfRow(r));
      const end = c.late ? c.rec_from : await histories.get(r.id)?.closing(cellKey(c), c.rec_from);
      if (typeof end !== "number" || end === c.rec_to) continue;
      if (p.retired !== undefined && end >= p.retired) continue;
      await tx.query(
        end <= c.rec_from
          ? `DELETE FROM "${p.name}__ver" WHERE ctid = $1::tid`
          : `UPDATE "${p.name}__ver" SET rec_to = $2 WHERE ctid = $1::tid`,
        end <= c.rec_from ? [c.at] : [c.at, end],
      );
      put++;
    }
  return failed === undefined ? { put } : { put, failed };
}

/**
 * The cells of rows `ids` `endAsLogged` looks at. `late`: opened at or after the confirmation of the
 * pending deletion that lists what gave it, where the log opens none.
 */
async function suspectCells(
  tx: ReadTx,
  p: PhysicalTable,
  ids: readonly string[],
  confirmed: Seq,
): Promise<
  (OpenCell & {
    readonly at: string;
    readonly row: string;
    readonly rec_to: Seq | null;
    readonly late: boolean;
  })[]
> {
  // Retired before the confirmation: nothing of it is carried past the stretch (./erase.ts).
  const written = (at: Seq) => p.retired === undefined || p.retired > at;
  const outliving = (await outlivingCells(tx, p.name, ids)).filter((c) => written(c.by));
  const late = new Set(outliving.filter((c) => c.recFrom >= c.by).map((c) => c.at));
  const instant =
    p.state &&
    (
      await tx.query<{ t: string }>(
        `SELECT format_type(a.atttypid, NULL) AS t FROM pg_catalog.pg_attribute a
         JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
         JOIN pg_catalog.pg_namespace s ON s.oid = c.relnamespace
         WHERE s.nspname = 'public' AND c.relname = $1 AND a.attname = 'valid_from'`,
        [`${p.name}__ver`],
      )
    ).rows[0]?.t !== "date";
  // The empty cell a switch leaves open under its constant is no damage: the erasure ends it (./erase.ts).
  const empty = (x: string) =>
    `(${x}.src_event IS NULL AND ${x}.no_value IS NOT TRUE AND ${x}.revoked IS NOT TRUE)`;
  const r = await tx.query<Record<string, unknown>>(
    `SELECT x.ctid::text AS at, x.row_id, x.field_id,
       ${p.state ? asText("x.valid_from", instant) : "NULL"} AS valid_from,
       ${p.state ? asText("x.valid_to", instant) : "NULL"} AS valid_to,
       x.src_event, x.src_field, x.src_k, x.revoked, x.no_value, x.rec_from, x.rec_to
     FROM "${p.name}__ver" x WHERE x.row_id = ANY($1) AND (x.ctid = ANY($3::text[]::tid[])
       OR ($4 AND x.rec_from < $2 AND (x.rec_to IS NULL OR x.rec_to > $2)
         AND EXISTS (SELECT 1 FROM "${p.name}__ver" y
           WHERE y.row_id = x.row_id AND y.field_id = x.field_id AND y.rec_from <> x.rec_from
             ${p.state ? "AND y.valid_from = x.valid_from" : ""} AND y.rec_from <= $2
             AND (y.rec_to IS NULL OR y.rec_to > $2) AND (NOT ${empty("x")} OR ${empty("y")}))))
     ORDER BY x.row_id, x.field_id, x.rec_from`,
    [[...ids], confirmed, outliving.map((c) => c.at), written(confirmed)] as never,
  );
  return r.rows.map((c) => ({
    at: c["at"] as string,
    row: c["row_id"] as string,
    late: late.has(c["at"] as string),
    field: c["field_id"] as string,
    valid_from: c["valid_from"] as string | null,
    valid_to: c["valid_to"] as string | null,
    src:
      c["src_event"] === null
        ? null
        : {
            event: Number(c["src_event"]) as Seq,
            target: c["src_field"] as never,
            k: c["src_k"] as number,
          },
    revoked: c["revoked"] === true,
    no_value: c["no_value"] === true,
    rec_from: Number(c["rec_from"]) as Seq,
    rec_to: c["rec_to"] === null ? null : (Number(c["rec_to"]) as Seq),
  }));
}

/**
 * Row `d` as the log before event `seq` gives it: what the deletions stand at is set back to what it
 * was then, for the reading only.
 */
async function readRowAsOf(tx: Tx, slot: string, d: RowOf | readonly RowOf[], seq: Seq) {
  return asOf(tx, seq, () => readRows(tx, slot, Array.isArray(d) ? d : [d as RowOf], seq));
}

/** `read` with what the deletions stand at set back to what it was before event `seq`. */
async function asOf<T>(tx: Tx, seq: Seq, read: () => Promise<T>): Promise<T> {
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
    return await read();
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

/** Which event opened and closed the cells of a row, by what the row was after each that settled it. */
interface History {
  after(i: number): Promise<ReadonlyMap<string, string> | undefined>;
  /**
   * What opened the cell `key` the row has now: going back, the first of the events on end after
   * which it was there with this value, but no further than one that opens it anew all the same: a
   * `values.resettled` that lists its field, or a deletion carried out, which leaves no cell before
   * its confirmation (03-deletion «The version table when a deletion is executed»). Not `sure`: the
   * row as of the event before could not be read.
   */
  opener(key: string): Promise<{ readonly by: Settler; readonly sure: boolean }>;
  /**
   * The operation that closed the cell `key` opened at `from`; "open" where none did, "gone" where
   * no such cell was opened then, its end cannot be told, or a deletion carried out erased it.
   */
  closing(key: string, from: Seq): Promise<Seq | "open" | "gone">;
}

async function historyOf(tx: Tx, slot: string, d: RowFromLog, ready?: ReadonlyMap<number, ReadonlyMap<string, string> | undefined>, erasedOf?: readonly { readonly from: Seq; readonly to: Seq }[]): Promise<History> {
  const { settlers } = d;
  const end = settlers.length - 1;
  const at = (i: number) => settlers[i] as Settler;
  const erased = erasedOf ?? (await erasedStretches(tx, d.table, [d.id])).get(d.id) ?? [];
  const states = new Map<number, ReadonlyMap<string, string> | undefined>([
    [end, cellsFromLog(d.seq, d.row, d.listed, lastOf(d).by)],
  ]);
  /** The cells after settler `i`; undefined where they cannot be read: what they were by is deleted. */
  const after = async (i: number) => {
    if (!states.has(i)) states.set(i, ready?.has(at(i).seq) === true ? ready.get(at(i).seq) : await read(at(i)));
    return states.get(i);
  };
  const read = async (s: Settler) => {
    const seq = (s.seq + 1) as Seq;
    try {
      const { rows, listed } = await readRowAsOf(tx, slot, d, seq);
      const until = settlers.filter((x) => x.seq <= s.seq);
      return rows[0] === undefined
        ? new Map<string, string>()
        : cellsFromLog(seq, asLeft(rows[0], until), listed, s.by);
    } catch (e) {
      if (e instanceof ApplyError) {
        if (process.env["ZZ_WHY"] !== undefined) process.stderr.write(`ZZWHY settler ${s.seq} ${s.intent}: ${e.stack?.split("\n").slice(0, 9).join(" | ")}\n`);
        return undefined;
      }
      throw e;
    }
  };
  const anew = (s: Settler, key: string) =>
    erased.some((x) => x.to === s.op) ||
    s.fields?.includes((JSON.parse(key) as string[])[0] as string) === true;
  const writes = new Set<number>(d.row.events.map((e) => e.seq));
  // A rebuild opens and closes no cell that says nothing: it carries those there are (./rebuild.ts).
  // Nor does a deletion or a cancellation on a field added since the row was last written to
  // (./deletion.ts, `withoutAddedFields`): the next write opens it. A `values.resettled` opens those
  // of the fields it lists (./resettle.ts, `withoutBlanks`).
  const passes = (s: Settler, key: string) => {
    if (!saysNothing(key)) return false;
    if (s.intent === SWITCH) return true;
    const [field] = JSON.parse(key) as [string];
    if (s.fields?.includes(field) === true) return false;
    const wrote = settlers.findLast((x) => x.seq <= s.seq && writes.has(x.seq));
    return !writes.has(s.seq) && wrote?.by.fields.some((f) => f.id === field) === false;
  };
  /**
   * Whether settler `i` is a deletion or a cancellation that left the row's cells alone: it settles
   * one it does not change to the cells it has, and touches none (./deletion.ts, `says`). So the
   * empty cell a switch left open under its constant, which settling anew does without, stays.
   */
  const leaves = async (i: number) => {
    const s = at(i);
    if (i === 0 || s.intent === SWITCH || s.fields !== undefined || writes.has(s.seq)) return false;
    const [was, is] = [await after(i - 1), await after(i)];
    if (was === undefined || is === undefined) return false;
    return (
      [...is].every(([key, value]) => was.get(key) === value || passes(s, key)) &&
      [...was.keys()].every((key) => is.has(key) || saysNothing(key))
    );
  };
  return {
    after,
    async opener(key) {
      const now = (await after(end))?.get(key);
      let by = at(end);
      for (let i = end; i > 0 && !anew(at(i), key); i--) {
        const before = at(i - 1);
        const then = await after(i - 1);
        if (then === undefined) return { by, sure: false };
        if (passes(before, key)) continue;
        if (now === undefined || then.get(key) !== now) break;
        by = before;
      }
      return { by, sure: true };
    },
    async closing(key, from) {
      // One operation may settle the row more than once: what it left is what its last event did.
      let i = settlers.findLastIndex((s) => s.op === from);
      const opened = i < 0 ? undefined : (await after(i))?.get(key);
      if (opened === undefined) return "gone";
      while (++i <= end) {
        const s = at(i);
        if (passes(s, key)) continue;
        const then = await after(i);
        if (then === undefined) return "gone";
        const closes = then.get(key) !== opened && !(saysNothing(key) && (await leaves(i)));
        if (anew(s, key) || closes)
          return erased.some((x) => from < x.to && x.from < s.op) ? "gone" : s.op;
      }
      return "open";
    },
  };
}

/**
 * The open cells of row `d` that are those the log gives, each at the operation that opened it. The
 * others, looked at one by one, as two of them may be alike but for when they were opened, are
 * closed where the log closed them, or taken away where it has no such cell: closed anywhere else,
 * one may give the row a version it never had (../store/version-ops.ts).
 */
async function keepOpen(tx: Tx, d: RowFromLog, history: History): Promise<OpenCell[]> {
  const now = cellsFromLog(d.seq, d.row, d.listed, lastOf(d).by);
  const latest = d.row.openCells.toSorted((a, b) => b.rec_from - a.rec_from);
  const kept = new Map<string, OpenCell>();
  for (const key of new Set(latest.map(cellKey))) {
    if (!now.has(key)) continue;
    const alike = latest.filter((c) => cellKey(c) === key);
    const { by, sure } = await history.opener(key);
    const own = alike.find((c) => c.rec_from === by.op);
    const keep = own ?? (sure && !saysNothing(key) ? undefined : alike[0]);
    if (keep !== undefined) kept.set(key, keep);
  }
  const { versions } = physical(d.row.table);
  const state = d.row.table.time.type === "state";
  const open: OpenCell[] = [];
  for (const c of latest) {
    const key = cellKey(c);
    const closed = kept.get(key) === c ? "open" : await history.closing(key, c.rec_from as Seq);
    if (closed === "open" && (kept.get(key) === c || !now.has(key))) {
      // One that says nothing and that the row settled anew does without is left open, as no
      // operation closed it: among the cells to settle, the last operation would.
      if (now.has(key) || !saysNothing(key)) open.push(c);
      continue;
    }
    const where = `row_id = $1 AND field_id = $2 AND rec_from = $3 AND rec_to IS NULL${
      state ? " AND valid_from IS NOT DISTINCT FROM $4" : ""
    }`;
    const which = [d.id, c.field, c.rec_from, ...(state ? [c.valid_from] : [])];
    await (typeof closed === "number"
      ? tx.query(`UPDATE ${versions} SET rec_to = $${which.length + 1} WHERE ${where}`, [
          ...which,
          closed,
        ])
      : tx.query(`DELETE FROM ${versions} WHERE ${where}`, which));
  }
  return open;
}

type Cells = Extract<Change, { readonly kind: "cells" }>;

/**
 * `c`, each cell it opens at the operation that opened it. A cell the version table has at that
 * place, closed or changed by the damage, makes room for it.
 */
async function asOpened(tx: Tx, d: RowFromLog, history: History, c: Cells): Promise<Cells> {
  const at = (name: string) => c.columns.indexOf(name);
  const rows = [];
  for (const r of c.rows) {
    const get = (name: string) => (at(name) < 0 ? null : (r[at(name)] ?? null));
    const key = cellKey({
      field: get("field_id") as never,
      valid_from: get("valid_from") as never,
      valid_to: get("valid_to") as never,
      src:
        get("src_event") === null
          ? null
          : ({ event: get("src_event"), target: get("src_field"), k: get("src_k") } as never),
      no_value: get("no_value") === true,
      revoked: get("revoked") === true,
    });
    const { by } = await history.opener(key);
    await tx.query(
      `DELETE FROM "${c.table}" WHERE row_id = $1 AND field_id = $2 AND rec_from = $3${
        c.state ? " AND valid_from IS NOT DISTINCT FROM $4" : ""
      }`,
      [d.id, get("field_id"), by.op, ...(c.state ? [get("valid_from")] : [])],
    );
    rows.push(r.map((v, i) => (i === at("rec_from") ? by.op : i === at("intent") ? by.intent : v)));
  }
  return { ...c, rows };
}

/** The register's first creation of `row`, as the log's events left it, in order; none where it has none. */
async function originOf(tx: ReadTx, slot: string, row: DeletionRow): Promise<Seq | undefined> {
  const own = row.events.map((e) => e.seq);
  const again = await tx.query<{ seq: unknown; body: string }>(
    `SELECT e.seq, c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
     WHERE e.slot = $1 AND e.type IN ('deletion.confirmed', 'deletion.cancelled')
       AND c.path LIKE 'recreated/%' AND c.body IS NOT NULL
       AND (c.body::jsonb ->> 'event')::bigint = ANY($2)
     ORDER BY e.seq`,
    [slot, own] as never,
  );
  const said = [
    ...row.events.flatMap((e) =>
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
  return origin;
}

async function everyCell(
  tx: ReadTx,
  p: PhysicalTable,
  ids: readonly string[],
  confirmed: Seq,
): Promise<
  (OpenCell & {
    readonly at: string;
    readonly row: string;
    readonly rec_to: Seq | null;
    readonly late: boolean;
  })[]
> {
  // Retired before the confirmation: nothing of it is carried past the stretch (./erase.ts).
  const written = (at: Seq) => p.retired === undefined || p.retired > at;
  const outliving = (await outlivingCells(tx, p.name, ids)).filter((c) => written(c.by));
  const late = new Set(outliving.filter((c) => c.recFrom >= c.by).map((c) => c.at));
  const instant =
    p.state &&
    (
      await tx.query<{ t: string }>(
        `SELECT format_type(a.atttypid, NULL) AS t FROM pg_catalog.pg_attribute a
         JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
         JOIN pg_catalog.pg_namespace s ON s.oid = c.relnamespace
         WHERE s.nspname = 'public' AND c.relname = $1 AND a.attname = 'valid_from'`,
        [`${p.name}__ver`],
      )
    ).rows[0]?.t !== "date";
  // The empty cell a switch leaves open under its constant is no damage: the erasure ends it (./erase.ts).
  const empty = (x: string) =>
    `(${x}.src_event IS NULL AND ${x}.no_value IS NOT TRUE AND ${x}.revoked IS NOT TRUE)`;
  const r = await tx.query<Record<string, unknown>>(
    `SELECT x.ctid::text AS at, x.row_id, x.field_id,
       ${p.state ? asText("x.valid_from", instant) : "NULL"} AS valid_from,
       ${p.state ? asText("x.valid_to", instant) : "NULL"} AS valid_to,
       x.src_event, x.src_field, x.src_k, x.revoked, x.no_value, x.rec_from, x.rec_to
     FROM "${p.name}__ver" x WHERE x.row_id = ANY($1) AND $2::bigint IS NOT NULL
     ORDER BY x.row_id, x.field_id, x.rec_from`,
    [[...ids], confirmed] as never,
  );
  return r.rows.map((c) => ({
    at: c["at"] as string,
    row: c["row_id"] as string,
    late: late.has(c["at"] as string),
    field: c["field_id"] as string,
    valid_from: c["valid_from"] as string | null,
    valid_to: c["valid_to"] as string | null,
    src:
      c["src_event"] === null
        ? null
        : {
            event: Number(c["src_event"]) as Seq,
            target: c["src_field"] as never,
            k: c["src_k"] as number,
          },
    revoked: c["revoked"] === true,
    no_value: c["no_value"] === true,
    rec_from: Number(c["rec_from"]) as Seq,
    rec_to: c["rec_to"] === null ? null : (Number(c["rec_to"]) as Seq),
  }));
}


/** Trial: every cell the log gives row `r` in the table in use, and those stored; both as `key from to`. */
export async function zzRow(tx: Tx, slot: string, r: RowOf, p: PhysicalTable) {
  const [d] = await rowsFromLog(tx, slot, [r]);
  if (d === undefined) return undefined;
  return zzOf(tx, slot, r, p, d);
}

/** The same for many rows: what each was after an event is read for all the rows it settled at once. */
export async function zzRows(tx: Tx, slot: string, rows: readonly RowOf[], p: PhysicalTable, batch: number) {
  const out = [];
  for (let at = 0; at < rows.length; at += batch) {
    const some = rows.slice(at, at + batch);
    const ds = await rowsFromLog(tx, slot, some);
    const of = new Map<string, readonly { readonly from: Seq; readonly to: Seq }[]>();
    for (const table of new Set(ds.map((d) => d.table)))
      for (const [id, e] of await erasedStretches(tx, table, ds.filter((d) => d.table === table).map((d) => d.id))) of.set(id, e);
    const need = new Map<Seq, { d: RowFromLog; s: Settler }[]>();
    for (const d of ds)
      for (const s of d.settlers.slice(0, -1)) {
        if ((of.get(d.id) ?? []).some((y) => y.from <= s.op && s.op < y.to)) continue;
        need.set(s.seq, [...(need.get(s.seq) ?? []), { d, s }]);
      }
    const ready = new Map<string, Map<number, ReadonlyMap<string, string> | undefined>>(ds.map((d) => [d.id, new Map()]));
    // What the deletions stand at changes at their own events only: set back once for all between two.
    const turns = (await tx.query<{ seq: unknown }>(
      "SELECT seq FROM log_events WHERE type IN ('deletion.confirmed', 'deletion.cancelled') ORDER BY seq")).rows.map((x) => Number(x.seq));
    const groups = new Map<number, Seq[]>();
    for (const seq of need.keys()) {
      const g = turns.filter((x) => x <= seq).length;
      groups.set(g, [...(groups.get(g) ?? []), seq]);
    }
    for (const seqs of groups.values())
      await asOf(tx, (Math.max(...seqs) + 1) as Seq, async () => {
        for (const seq of seqs) {
          const them = need.get(seq) ?? [];
          const next = (seq + 1) as Seq;
          const got = await readRows(tx, slot, them.map((x) => x.d), next);
          for (const { d, s } of them) {
            const row = got.rows.find((x) => x.rowId === d.id);
            let cells: ReadonlyMap<string, string> | undefined;
            try {
              cells = row === undefined ? new Map() : cellsFromLog(next, asLeft(row, d.settlers.filter((x) => x.seq <= seq)), got.listed, s.by);
            } catch (e) {
              if (!(e instanceof ApplyError)) throw e;
            }
            ready.get(d.id)?.set(seq, cells);
          }
        }
      });
    const given = await zzStored(tx, p, ds[0] as RowFromLog, ds.map((d) => d.id));
    for (const d of ds) out.push({ id: d.id, ...(await zzOf(tx, slot, d, p, d, ready.get(d.id), of.get(d.id) ?? [], given.get(d.id) ?? [])) });
  }
  return out;
}

const bare = (v: string | undefined) => {
  const x = v === undefined ? null : JSON.parse(v);
  return canonicalize((x !== null && typeof x === "object" && "unit" in x ? x.value : x) as JsonValue);
};

/** The cells stored of rows `ids`, by row. */
async function zzStored(tx: Tx, p: PhysicalTable, d: RowFromLog, ids: readonly string[]) {
  const t = d.row.table;
  const sel = t.fields.flatMap((f) => selectOf(f).map((q, i) => `${q} AS "v_${f.id}_${i}"`));
  const held = await tx.query<Record<string, unknown>>(
    `SELECT ctid::text AS at, field_id, ${sel.join(", ")} FROM "${p.name}__ver" WHERE row_id = ANY($1)`, [[...ids]] as never);
  const valueAt = new Map(held.rows.map((c) => {
    const f = t.fields.find((y) => y.id === c["field_id"]);
    const v = f === undefined ? null : decodeStored(f, selectOf(f).map((_, i) => c[`v_${f.id}_${i}`]));
    return [c["at"] as string, canonicalize((v ?? null) as JsonValue)];
  }));
  const out = new Map<string, string[]>();
  for (const c of await everyCell(tx, p, ids, 0 as Seq)) out.set(c.row, [...(out.get(c.row) ?? []), `${cellKey(c)} ${c.rec_from} ${c.rec_to} ${bare(valueAt.get(c.at))}`]);
  return out;
}

async function zzOf(tx: Tx, slot: string, r: RowOf, p: PhysicalTable, d: RowFromLog, ready?: ReadonlyMap<number, ReadonlyMap<string, string> | undefined>, erasedIn?: readonly { readonly from: Seq; readonly to: Seq }[], given?: readonly string[]) {
  const t0 = performance.now();
  const h = await historyOf(tx, slot, d, ready, erasedIn);
  const after = (h as unknown as { after(i: number): Promise<ReadonlyMap<string, string> | undefined> }).after;
  const erased = erasedIn ?? (await erasedStretches(tx, d.table, [d.id])).get(d.id) ?? [];
  const open = new Map<string, { from: number; value: string }>();
  const out: string[] = [];
  const blank = (k: string) => saysNothing(k);
  const wrote = new Set<number>(d.row.events.map((e) => e.seq));
  const inUse = new Set<string>(d.row.table.fields.map((f) => f.id));
  let unread = 0;
  for (let i = 0; i < d.settlers.length; i++) {
    const s = d.settlers[i] as Settler;
    if (d.settlers[i + 1]?.op === s.op) continue;
    const x = erased.find((y) => y.from <= s.op && s.op < y.to);
    if (x !== undefined) {
      for (const [k, o] of open) out.push(`${k} ${o.from} ${x.from} ${bare(o.value)}`);
      open.clear();
      continue;
    }
    const given = await after(i);
    if (given === undefined) { unread++; continue; }
    // A write gives no cell it leaves a new value: one put back as the blocks have it stays so.
    const write = wrote.has(s.seq);
    const now = new Map([...given].map(([k, v]) => [k, write ? (open.get(k)?.value ?? v) : v]));
    for (const [k, o] of [...open]) {
      const anew = s.fields?.includes((JSON.parse(k) as string[])[0] as string) === true || erased.some((y) => y.to === s.op);
      if (now.get(k) !== o.value || anew) { out.push(`${k} ${o.from} ${s.op} ${bare(o.value)}`); open.delete(k); }
    }
    for (const [k, value] of now) if (!open.has(k)) open.set(k, { from: s.op, value });
  }
  for (const [k, o] of open) out.push(`${k} ${o.from} null ${bare(o.value)}`);
  const ms = performance.now() - t0;
  const stored = given ?? (await zzStored(tx, p, d, [r.id])).get(r.id) ?? [];
  const key = (x: string) => /^(\[.*?(?:true|false),(?:true|false)\]) /.exec(x)?.[1] as string;
  const say = (l: readonly string[]) => l.filter((x) => !blank(key(x)) && (JSON.parse(key(x)) as string[])[0] !== undefined && (!/^f/.test((JSON.parse(key(x)) as string[])[0] as string) || inUse.has((JSON.parse(key(x)) as string[])[0] as string))).sort();
  return { log: say(out), stored: say(stored), ms, settlers: d.settlers.length, unread, kind: d.row.table.time.type, intents: [...new Set(d.settlers.map((x) => x.intent))].sort(), erased: erased.length, constants: d.row.constants?.length ?? 0, chain: d.settlers.map((x) => `${x.op}:${x.seq}:${x.intent}`) };
}
