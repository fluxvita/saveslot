// A row of a base table held to the log (03-deletion «The version table when a deletion is executed»):
// every version cell the log gives it, open and closed, against those stored, and its rows of the
// business table, in the table in use and in each a switch retired; and what the store keeps of it
// beside them (its items, its first creation, its erased stretches, its key). Changes nothing for
// good: working out what a row was at an earlier moment sets what the deletions stood at back for the
// reading, so it takes a write transaction, and the one way in (../ops/compare-with-log.ts) always
// rolls it back.
//
// The row is worked out by the code a cancellation puts a damaged row back with (./from-log.ts), not
// by one of its own: two would come to differ.

import { canonicalize, type JsonValue, type Seq } from "@fluxvita/saveslot-contract-core";
import { erasedStretches, type TouchedRow, touchedByDeletion } from "../store/erased.ts";
import { selectOf } from "../store/layout.ts";
import type { Tx } from "../store/ports.ts";
import { physicalTablesOf, write } from "./apply.ts";
import { cellsFromLog, type DeletionRow, planRowFromLog } from "./deletion.ts";
import {
  asLeft,
  asOf,
  originOf,
  type RowFromLog,
  type RowOf,
  readRows,
  rowsFromLog,
  type Settler,
  saysNothing,
} from "./from-log.ts";
import { keyedTable } from "./key-fields.ts";
import { ApplyError, type Change, type PhysicalTable } from "./model.ts";
import { asText, decodeStored } from "./rebuild.ts";
import { slotVersions } from "./shapes.ts";
import { cellKey } from "./write-base.ts";

/** A row held to the log. No value is given, only which table and fields. */
export type RowCompared = RowOf &
  (
    | { readonly verdict: "same" }
    | {
        readonly verdict: "differs";
        /** Each table that does not have what the log gives; of a version table, in which fields. */
        readonly where: readonly { readonly table: string; readonly fields?: readonly string[] }[];
      }
    /** The log does not give it: nothing may be concluded, or put back, from its tables. */
    | { readonly verdict: "unreadable"; readonly why: string }
  );

/** A version cell, as compared: what it is of, when it was in effect, and its value. */
interface Cell {
  readonly key: string;
  readonly from: number;
  readonly to: number | null;
  readonly value: string;
}

const fieldOf = (key: string) => (JSON.parse(key) as [string])[0];
const same = (c: Cell) => `${c.key} ${c.from} ${c.to} ${c.value}`;

/** Rows compared at once: what they were at a moment is read for all of them together. */
const TOGETHER = 5;

/** What the moments of a row read so far gave, kept between transactions while the row stays as it was. */
export interface Progress {
  /** By physical table and event: the row's open cells after it, undefined where it cannot be read. */
  readonly after: Map<string, Map<number, ReadonlyMap<string, string> | undefined>>;
}
export const noProgress = (): Progress => ({ after: new Map() });

/** `over`: whether to stop where the comparison is, asked between two readings. */
export type Over = () => boolean;

/**
 * Holds the first of `rows`, as many as are compared at once, to the log, in a transaction the caller
 * rolls back: what is set for the reading stays until then. Undefined when `over` said so before they
 * were done: what was read is in `progress`, at least one moment more than before.
 */
export async function compareSome(
  tx: Tx,
  slot: string,
  rows: readonly RowOf[],
  progress: (row: RowOf) => Progress,
  erased: readonly Stretch[],
  over: Over,
): Promise<readonly RowCompared[] | undefined> {
  const table = rows[0]?.table;
  if (table === undefined) return [];
  // The first rows of one table, in the order given: the caller goes on after them.
  const other = rows.findIndex((r) => r.table !== table);
  const some = rows
    .slice(0, Math.min(TOGETHER, other < 0 ? rows.length : other))
    .map(({ id }) => ({ table, id }));
  const tables = (await physicalTablesOf(tx, new Set([table]))).get(table) ?? [];
  const found = new Map<string, Found>();
  for (const row of some) {
    const logged = erased.filter((x) => x.table === table && x.row === row.id);
    const where: Where[] = (await putStretches(tx, row, logged))
      ? [{ table: "erased_stretches" }]
      : [];
    found.set(row.id, { logged, where });
  }
  for (const p of tables) {
    await tx.query("SAVEPOINT table_compared");
    if (p.retired !== undefined) await setRetired(tx, slot, p);
    const given = new Map<string, RowFromLog | undefined>();
    for (const row of some) {
      const f = found.get(row.id) as Found;
      if (f.why !== undefined) continue;
      await orWhy(f, async () => given.set(row.id, await rowIn(tx, slot, row, p)));
    }
    const all = [...given.values()].filter((d) => d !== undefined);
    if (!(await readMoments(tx, slot, p, all, found, progress, over))) return undefined;
    for (const [id, d] of given) {
      const f = found.get(id) as Found;
      await orWhy(f, () => compareRow(tx, slot, { table, id }, p, d, f, progress({ table, id })));
    }
    await tx.query("ROLLBACK TO SAVEPOINT table_compared");
    await tx.query("RELEASE SAVEPOINT table_compared");
  }
  return some.map((row): RowCompared => {
    const { why, where } = found.get(row.id) as Found;
    if (why !== undefined) return { ...row, verdict: "unreadable", why };
    return where.length === 0 ? { ...row, verdict: "same" } : { ...row, verdict: "differs", where };
  });
}

/** Holds each of `rows` of `slot` to the log in a transaction the caller rolls back, however long it takes. */
export async function compareRowsIn(
  tx: Tx,
  slot: string,
  rows: readonly RowOf[],
): Promise<RowCompared[]> {
  const erased = await stretchesInLog(tx, slot);
  const out: RowCompared[] = [];
  while (out.length < rows.length) {
    const kept = new Map<string, Progress>();
    const progress = (r: RowOf) => {
      const had = kept.get(r.id) ?? noProgress();
      kept.set(r.id, had);
      return had;
    };
    const some = await compareSome(tx, slot, rows.slice(out.length), progress, erased, () => false);
    out.push(...(some as readonly RowCompared[]));
  }
  return out;
}

/** What is known of a row while it is compared. */
interface Found {
  readonly logged: readonly Stretch[];
  readonly where: Where[];
  /** Why the log does not give it. */
  why?: string;
}

/** `f`, a row the log does not give told as such; the transaction goes on. */
async function orWhy(found: Found, f: () => Promise<unknown>): Promise<void> {
  try {
    await f();
  } catch (e) {
    if (!(e instanceof ApplyError)) throw e;
    found.why = e.message;
  }
}

/**
 * Reads what the rows `all` were after each event that settled them and is not read yet, in `p`.
 * What the deletions stood at changes at their own events only: it is set back once for all the
 * moments between two of them. False when `over` said to stop first.
 */
async function readMoments(
  tx: Tx,
  slot: string,
  p: PhysicalTable,
  all: readonly RowFromLog[],
  found: ReadonlyMap<string, Found>,
  progress: (row: RowOf) => Progress,
  over: Over,
): Promise<boolean> {
  const need = new Map<Seq, RowFromLog[]>();
  const keptOf = (d: RowFromLog) => {
    const { after } = progress({ table: d.table, id: d.id });
    const own = after.get(p.name) ?? new Map<number, ReadonlyMap<string, string> | undefined>();
    after.set(p.name, own);
    return own;
  };
  for (const d of all)
    for (const s of settledBy(d, found.get(d.id)?.logged ?? []))
      if (s !== d.settlers.at(-1) && !keptOf(d).has(s.seq))
        need.set(s.seq, [...(need.get(s.seq) ?? []), d]);
  if (need.size === 0) return true;
  const turns = await tx.query<{ seq: unknown }>(
    "SELECT seq FROM log_events WHERE type IN ('deletion.confirmed', 'deletion.cancelled') ORDER BY seq",
  );
  const between = new Map<number, Seq[]>();
  for (const seq of [...need.keys()].sort((a, b) => a - b)) {
    const n = turns.rows.filter((x) => Number(x.seq) <= seq).length;
    between.set(n, [...(between.get(n) ?? []), seq]);
  }
  let left = need.size;
  for (const seqs of between.values()) {
    const done = await asOf(tx, (Math.max(...seqs) + 1) as Seq, async () => {
      for (const seq of seqs) {
        const them = need.get(seq) ?? [];
        for (const [id, cells] of await cellsAfter(tx, slot, them, seq))
          keptOf(them.find((d) => d.id === id) as RowFromLog).set(seq, cells);
        left--;
        if (left > 0 && over()) return false;
      }
      return true;
    });
    if (!done) return false;
  }
  return true;
}

/** The open cells of each of `them` after event `seq`; undefined for one that cannot be read as of then. */
async function cellsAfter(
  tx: Tx,
  slot: string,
  them: readonly RowFromLog[],
  seq: Seq,
): Promise<Map<string, ReadonlyMap<string, string> | undefined>> {
  const next = (seq + 1) as Seq;
  const out = new Map<string, ReadonlyMap<string, string> | undefined>();
  try {
    const { rows, listed } = await readRows(tx, slot, them, next);
    for (const d of them) {
      const row = rows.find((x) => x.rowId === d.id);
      const until = d.settlers.filter((x) => x.seq <= seq);
      const { by } = until.at(-1) as Settler;
      out.set(
        d.id,
        row === undefined ? new Map() : cellsFromLog(next, asLeft(row, until), listed, by),
      );
    }
    return out;
  } catch (e) {
    if (!(e instanceof ApplyError)) throw e;
  }
  // One of them cannot be read: each on its own, so that the others are.
  const [only] = them;
  if (them.length === 1 && only !== undefined) return new Map([[only.id, undefined]]);
  for (const d of them) for (const [id, x] of await cellsAfter(tx, slot, [d], seq)) out.set(id, x);
  return out;
}

/**
 * The events that settled row `d`, those its cells are read after: one operation may settle it more
 * than once, and its cells are those the last of its events left; one in an erased stretch left none.
 */
const settledBy = (d: RowFromLog, logged: readonly Stretch[]): readonly Settler[] =>
  d.settlers.filter(
    (s, i) => d.settlers[i + 1]?.op !== s.op && !logged.some((x) => x.o <= s.op && s.op < x.c),
  );

type Where = Extract<RowCompared, { verdict: "differs" }>["where"][number];
export type Stretch = TouchedRow & { readonly c: Seq };

/** The stretches the deletions carried out on `slot` erased, by the log: as the tombstone had them. */
export async function stretchesInLog(tx: Tx, slot: string): Promise<Stretch[]> {
  const done = await tx.query<{ c: unknown }>(
    `SELECT DISTINCT d.confirmed_seq AS c FROM deletions d
     JOIN log_events e ON e.seq = d.confirmed_seq AND e.slot = $1
     WHERE d.state = 'executed' ORDER BY 1`,
    [slot],
  );
  const out: Stretch[] = [];
  for (const x of done.rows) {
    const { c, rows } = await touchedByDeletion(tx, Number(x.c) as Seq);
    out.push(...rows.map((r) => ({ ...r, c })));
  }
  return out;
}

/** Sets the stretches of `row` to those of the log, which the row is worked out with; whether others were stored. */
async function putStretches(tx: Tx, row: RowOf, logged: readonly Stretch[]): Promise<boolean> {
  const say = (x: { from: number; to: number }) => `${x.from} ${x.to}`;
  const stored = (await erasedStretches(tx, row.table, [row.id])).get(row.id) ?? [];
  const gives = logged.map((x) => say({ from: x.o, to: x.c })).sort();
  if (stored.map(say).sort().join() === gives.join()) return false;
  await tx.query("DELETE FROM erased_stretches WHERE table_id = $1 AND row_id = $2", [
    row.table,
    row.id,
  ]);
  for (const x of logged)
    await tx.query(
      "INSERT INTO erased_stretches (table_id, row_id, rec_from, rec_to) VALUES ($1, $2, $3, $4)",
      [row.table, row.id, x.o, x.c],
    );
  return true;
}

/** Adds to `f.where` the tables of `p`, and those beside them, that do not have of `row` what the log gives, `d`. */
async function compareRow(
  tx: Tx,
  slot: string,
  row: RowOf,
  p: PhysicalTable,
  d: RowFromLog | undefined,
  f: Found,
  progress: Progress,
): Promise<void> {
  // Carried out since the table was retired: none of the row lives past its start there, nor is it
  // in the business table (03-deletion «The version table when a deletion is executed»).
  const since = f.logged
    .filter((x) => p.retired !== undefined && p.retired < x.c)
    .map((x) => x.o as number);
  const whole = d === undefined ? [] : cellsGiven(d, f.logged, progress.after.get(p.name));
  const given = whole.flatMap((c) => {
    const end = Math.min(c.to ?? Number.POSITIVE_INFINITY, ...since);
    return since.some((o) => c.from >= o)
      ? []
      : [{ ...c, to: end === Number.POSITIVE_INFINITY ? null : end }];
  });
  const stored = await cellsStored(tx, p, row.id, d);
  if (given.length === 0 && stored.length > 0 && d !== undefined && since.length === 0) {
    f.why = "the log gives no cell of a row written to";
    return;
  }
  const has = new Set(stored.map(same));
  const gives = new Set(given.map(same));
  const fields = [
    ...given.filter((c) => !has.has(same(c))),
    ...stored.filter((c) => !gives.has(same(c))),
  ].map((c) => fieldOf(c.key));
  if (fields.length > 0 || given.length !== stored.length)
    f.where.push({ table: `${p.name}__ver`, fields: [...new Set(fields)].sort() });
  f.where.push(...(await besides(tx, slot, row, p, since.length > 0 ? undefined : d)));
}

/**
 * The tables beside `p`'s version table that do not have of `row` what the log gives: taken out,
 * written anew as a cancellation would (./from-log.ts), and read again. Those not by physical table
 * are looked at with the table in use.
 */
async function besides(
  tx: Tx,
  slot: string,
  row: RowOf,
  p: PhysicalTable,
  d: RowFromLog | undefined,
): Promise<Where[]> {
  const by = (table: string, column: string) => ({ table, column });
  const own = [
    by(p.name, p.state ? "entity_id" : "row_id"),
    ...(p.retired === undefined
      ? [by("base_sources", "row_id"), by("row_origins", "row_id"), by("entity_keys", "entity_id")]
      : []),
  ];
  // A retired table's `last_ver` counts a later deletion of the row or not, as the row was settled
  // again since or not, and nothing reads it: the rows of the table in use are ordered by theirs.
  const shown = p.retired === undefined ? "to_jsonb(x)" : "(to_jsonb(x) - 'last_ver')";
  const held = async () => {
    const out: string[] = [];
    for (const { table, column } of own) {
      const r = await tx.query<{ r: string }>(
        `SELECT ${shown}::text AS r FROM "${table}" x WHERE ${column} = $1`,
        [row.id],
      );
      out.push(
        r.rows
          .map((x) => x.r)
          .sort()
          .join("\n"),
      );
    }
    return out;
  };
  const was = await held();
  for (const { table, column } of own)
    await tx.query(`DELETE FROM "${table}" WHERE ${column} = $1`, [row.id]);
  if (d !== undefined) {
    const last = d.settlers.at(-1) as Settler;
    const origin = p.retired === undefined ? await originOf(tx, slot, d.row) : undefined;
    const keyed = p.retired === undefined && keyedTable(d.row.table);
    const changes: Change[] = [
      ...planRowFromLog(d.seq, { ...d.row, openCells: [] }, d.listed, last).changes.filter(
        (c) =>
          c.kind === "rows_replace" || (c.kind === "base_sources_row" && p.retired === undefined),
      ),
      // `last_ver` goes by the version table.
      ...(p.timeless && p.retired === undefined
        ? [{ kind: "last_ver", table: p.name, row_id: row.id } as const]
        : []),
      ...(origin === undefined
        ? []
        : [{ kind: "row_origin", row_id: row.id, table_id: row.table, seq: origin } as const]),
      ...(keyed ? [{ kind: "entity_key", table: d.row.table, entity: row.id } as const] : []),
    ];
    for (const c of changes) await write(tx, d.seq, c);
  }
  const is = await held();
  const out: Where[] = own.filter((_, i) => was[i] !== is[i]).map(({ table }) => ({ table }));
  if (p.retired === undefined && !(await hasItsKey(tx, slot, row, d)))
    out.push({ table: "external_keys" });
  return out;
}

/**
 * Whether the key index has of `row` the one entry the log gives: its key, which a row is given whole
 * and once, held by it, or by the row it gave it up to (04-write-and-read «How the holder is decided»).
 */
async function hasItsKey(
  tx: Tx,
  slot: string,
  row: RowOf,
  d: RowFromLog | undefined,
): Promise<boolean> {
  const stored = await tx.query<{
    key_values: string;
    holder_row: string;
    yielded_row: string | null;
    state: string;
  }>(
    `SELECT key_values, holder_row, yielded_row, state FROM external_keys
     WHERE table_id = $1 AND (holder_row = $2 OR yielded_row = $2)`,
    [row.table, row.id],
  );
  // A switch that dropped the table cleared its entries.
  const inUse = (await slotVersions(tx, slot))
    .at(-1)
    ?.compiled.tables.some((t) => t.id === row.table);
  const key = d === undefined || inUse !== true ? undefined : keyGiven(d);
  if (d === undefined || key === undefined) return stored.rows.length === 0;
  const [entry, ...more] = stored.rows;
  if (entry === undefined || more.length > 0) return false;
  if (entry.key_values !== key.values || entry.state !== "present") return false;
  if (entry.holder_row === row.id) return entry.yielded_row === (await keyFrom(tx, d.row, key.by));
  const holder = await now(tx, slot, { table: row.table, id: entry.holder_row });
  const its = holder === undefined ? undefined : keyGiven(holder);
  return (
    holder !== undefined &&
    its?.values === key.values &&
    (await keyFrom(tx, holder.row, its.by)) === row.id
  );
}

/** The external key the log gives row `d`, as the key index has it, and the write that gave it. */
function keyGiven(d: RowFromLog): { readonly values: string; readonly by: number } | undefined {
  const t = d.row.table;
  const fields = t.time.type !== "state" ? t.external_key : undefined;
  if (fields === undefined) return undefined;
  const given = new Map<string, { readonly value: JsonValue; readonly by: number | null }>();
  for (const [key, value] of cellsFromLog(
    d.seq,
    d.row,
    d.listed,
    (d.settlers.at(-1) as Settler).by,
  )) {
    const src = (JSON.parse(key) as unknown[])[3] as readonly [number] | null;
    given.set(fieldOf(key), { value: JSON.parse(value) as JsonValue, by: src?.[0] ?? null });
  }
  const own = fields.map((f) => given.get(f));
  const by = own[0]?.by ?? null;
  if (by === null || own.some((x) => x === undefined || x.value === null)) return undefined;
  return { values: canonicalize(own.map((x) => x?.value as JsonValue)), by };
}

/** The row that write `event` of `row` took its key from, by the request's head; null where from none. */
async function keyFrom(tx: Tx, row: DeletionRow, event: number): Promise<string | null> {
  const e = row.events.find((x) => x.seq === event);
  const target = e?.blocks["target"] as
    | { readonly op_index?: unknown; readonly created?: boolean }
    | undefined;
  if (e === undefined || typeof target?.op_index !== "number" || target.created === true)
    return null;
  if (e.blocks["revert"] !== undefined) return null;
  const r = await tx.query<{ from: string | null }>(
    `SELECT body::jsonb ->> 'key_from' AS "from" FROM log_content WHERE seq = $1 AND path = $2`,
    [e.op, `ops/${target.op_index}/target`],
  );
  return r.rows[0]?.from ?? null;
}

const now = async (tx: Tx, slot: string, row: RowOf): Promise<RowFromLog | undefined> =>
  (await rowsFromLog(tx, slot, [row]))[0];

/**
 * The slot taken back to before the switch that retired `p`, for the reading: a row in it is as the
 * definition in use until then and the log up to that switch give it (`rowIn`). Both have to stop
 * there: with the definition alone, what was written since is counted in; with the log alone, the
 * values are converted to a later unit.
 */
async function setRetired(tx: Tx, slot: string, p: PhysicalTable): Promise<void> {
  const at = p.retired as Seq;
  await tx.query(
    `UPDATE schema_versions SET state = 'superseded'
     WHERE slot_id = $1 AND switched_seq >= $2 AND state IN ('current', 'retired')`,
    [slot, at],
  );
  await tx.query(
    `UPDATE schema_versions SET state = 'current' WHERE slot_id = $1 AND switched_seq = (
       SELECT max(switched_seq) FROM schema_versions
       WHERE slot_id = $1 AND switched_seq < $2 AND state = 'retired')`,
    [slot, at],
  );
}

/** Row `row` as the log gives it in `p`, `setRetired` where it is retired; undefined where it was never in it. */
async function rowIn(
  tx: Tx,
  slot: string,
  row: RowOf,
  p: PhysicalTable,
): Promise<RowFromLog | undefined> {
  const d = await now(tx, slot, row);
  if (p.retired === undefined || d === undefined) return d;
  const at = p.retired;
  const settlers = d.settlers.filter((s) => s.seq < at);
  if (settlers.length === 0) return undefined;
  const then = await asOf(tx, at, () => readRows(tx, slot, [row], at));
  const first = then.rows[0];
  if (first === undefined) return undefined;
  return { ...d, seq: at, row: asLeft(first, settlers), listed: then.listed, settlers };
}

/**
 * Every cell the log gives row `d`, closed ones too; `after`: what the row was at each moment but the
 * last. Throws `ApplyError` where one could not be read.
 */
function cellsGiven(
  d: RowFromLog,
  erased: readonly Stretch[],
  after: ReadonlyMap<number, ReadonlyMap<string, string> | undefined> | undefined,
): Cell[] {
  const writes = new Set<number>(d.row.events.map((e) => e.seq));
  const inUse = new Set<string>(d.row.table.fields.map((f) => f.id));
  const open = new Map<string, { readonly from: number; readonly value: string }>();
  const out: Cell[] = [];
  const close = (key: string, to: number | null) => {
    const o = open.get(key);
    if (o !== undefined) out.push({ key, from: o.from, to, value: bare(o.value) });
  };
  const last = d.settlers.at(-1) as Settler;
  const read = new Set(settledBy(d, erased));
  for (const s of d.settlers) {
    // A deletion carried out leaves no cell of before its confirmation.
    const gone = erased.find((x) => x.o <= s.op && s.op < x.c);
    if (gone !== undefined) {
      for (const key of open.keys()) close(key, gone.o);
      open.clear();
    }
    if (!read.has(s)) continue;
    const is = s === last ? cellsFromLog(d.seq, d.row, d.listed, s.by) : after?.get(s.seq);
    if (is === undefined)
      throw new ApplyError("inconsistent", s.seq, `row ${d.id} cannot be read as of then`);
    // A write leaves a cell it does not change as it is: one a cancellation of an earlier release
    // put back in an earlier unit stays so until something settles the row whole.
    const next = new Map(
      [...is].map(([k, v]) => [k, writes.has(s.seq) ? (open.get(k)?.value ?? v) : v]),
    );
    for (const [key, o] of [...open])
      if (next.get(key) !== o.value || opensAnew(s, key, erased)) {
        close(key, s.op);
        open.delete(key);
      }
    for (const [key, value] of next) if (!open.has(key)) open.set(key, { from: s.op, value });
  }
  for (const key of open.keys()) close(key, null);
  return out.filter((c) => compared(c.key, inUse));
}

/** Whether settler `s` opens cell `key` anew though its value stays (./from-log.ts `historyOf`). */
const opensAnew = (s: Settler, key: string, erased: readonly Stretch[]) =>
  s.fields?.includes(fieldOf(key)) === true || erased.some((x) => x.c === s.op);

/**
 * Cells compared: not one of a field the table has no more, which is cleared by the positions a
 * deletion lists; nor one that says nothing and that no item gives, which operations may leave or not.
 */
const compared = (key: string, inUse: ReadonlySet<string>) =>
  inUse.has(fieldOf(key)) && !saysNothing(key);

/** A value as the table has it: the number of a quantity, as no cell stores its unit. */
function bare(value: string): string {
  const v = JSON.parse(value) as JsonValue;
  const own = v !== null && typeof v === "object" && !Array.isArray(v) && "unit" in v;
  return canonicalize((own ? (v as { value: JsonValue }).value : v) as JsonValue);
}

/** The cells stored of row `id` in `p`; `d`: the row as the log gives it, for its fields' layout. */
async function cellsStored(
  tx: Tx,
  p: PhysicalTable,
  id: string,
  d: RowFromLog | undefined,
): Promise<Cell[]> {
  const fields = d?.row.table.fields ?? [];
  const values = fields.flatMap((f) => selectOf(f).map((q, i) => `${q} AS "v_${f.id}_${i}"`));
  const instant =
    p.state && d?.row.table.time.type === "state" && d.row.table.time.granularity !== "date";
  const r = await tx.query<Record<string, unknown>>(
    `SELECT ${["field_id", ...values].join(", ")},
       ${p.state ? asText("valid_from", instant) : "NULL"} AS valid_from,
       ${p.state ? asText("valid_to", instant) : "NULL"} AS valid_to,
       src_event, src_field, src_k, revoked, no_value, rec_from, rec_to
     FROM "${p.name}__ver" WHERE row_id = $1`,
    [id],
  );
  const inUse = new Set<string>(fields.map((f) => f.id));
  return r.rows
    .map((c): Cell => {
      const f = fields.find((x) => x.id === c["field_id"]);
      const v =
        f &&
        decodeStored(
          f,
          selectOf(f).map((_, i) => c[`v_${f.id}_${i}`]),
        );
      return {
        key: cellKey({
          field: c["field_id"] as never,
          valid_from: c["valid_from"] as never,
          valid_to: c["valid_to"] as never,
          src:
            c["src_event"] === null
              ? null
              : ({ event: Number(c["src_event"]), target: c["src_field"], k: c["src_k"] } as never),
          revoked: c["revoked"] === true,
          no_value: c["no_value"] === true,
        }),
        from: Number(c["rec_from"]),
        to: c["rec_to"] === null ? null : Number(c["rec_to"]),
        value: bare(canonicalize((v ?? null) as JsonValue)),
      };
    })
    .filter((c) => d === undefined || compared(c.key, inUse));
}
