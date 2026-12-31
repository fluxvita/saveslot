// The periods of state tables where a deletion let a choice made in a conflict (`take_candidate`,
// `take_previous`) stand over another write (04-contract-types §8.4 `CoveredPeriod`), as they read
// now, also once the deletion was carried out. The deletion listed them in its preview
// (`now_overridden`). None is wrong by itself: which value is right, a person says. Reads only.
//
// From the tables and the log, with no replay. On each stretch a choice gives now, whose item a
// deletion not cancelled gave again: a write of the field that is still in effect there and says
// another value, and no write since the choice says anything there. A revoke covered is not listed.
//
// `certain`: on the whole of the period, what read right before the deletion was that write, and
// right after it the choice, by the version table. Not certain wherever that cannot be shown: the deletion was carried out, which
// clears the history; the store no longer has the content of a block the deletion lists, as after an
// import; it holds for a part only. More is listed, never less, but for a write whose own content
// was deleted since: nothing of it is left to give.
//
// A period is cut only at days a write that is still there states: the ends of the items there now,
// and those the writes recorded. A recorded interval that rests on what a deletion takes is a block
// it lists, not read here. Those of the version table may be days that only what was deleted stated,
// and are never given.

import {
  type CompiledBaseTable,
  canonicalize,
  type JsonValue,
} from "@fluxvita/saveslot-contract-core";
import { convertingSwitches } from "../delete/left-in-entries.ts";
import type { CoveredPeriodEntry } from "../log/verify.ts";
import { cellValue, rowCellsAsOf } from "../read/item-state.ts";
import { visibleSlots } from "../read/slots.ts";
import type { ReadTx } from "../store/ports.ts";
import { READABLE_CONTENT, readableContentOf } from "../store/readable-content.ts";
import { restoreCount } from "../store/restore-point.ts";
import { valueOut } from "../time/index.ts";
import { verOf, versionsAt } from "./deletion.ts";

/** The most entries `log.verify` lists; `total` counts them all. */
const LISTED_MAX = 100;
/** Every operation so far. */
const NOW = Number.MAX_SAFE_INTEGER;

type Until = string | null;
interface Stretch {
  readonly from: string;
  readonly to: Until;
}

/** A stretch a choice gives now, with an item of the field on the entity. */
interface Pair extends Stretch {
  row_id: string;
  field_id: string;
  choice: unknown;
  choice_op: unknown;
  now: string | null;
  write: unknown;
  op: unknown;
  at: string;
  status: string;
  value: string | null;
  write_from: string | null;
  write_to: string | null;
  reverted: string | null;
  /** Made after what the choice took: what the choice covers though it was said later. */
  since: boolean;
}

/** What read on a stretch right before a deletion, right after it, or both. */
interface Around extends Stretch {
  row_id: string;
  field_id: string;
  confirmed: unknown;
  src_event: unknown;
  before: boolean;
  after: boolean;
}

interface Deletion {
  readonly id: string;
  readonly confirmed: number;
  readonly state: string;
}

const body = (s: string | null): JsonValue | undefined =>
  s === null ? undefined : (JSON.parse(s) as { value?: JsonValue }).value;
const same = (a: JsonValue, b: JsonValue) => canonicalize(a) === canonicalize(b);
/** A stored instant in the form `bounds` gives, six digits of a second; a day as it is. */
const padded = (x: string | undefined): string | null =>
  x === undefined
    ? null
    : x.replace(
        /(T\d\d:\d\d:\d\d)(?:\.(\d+))?Z$/,
        (_, t: string, f = "") => `${t}.${f.padEnd(6, "0")}Z`,
      );
/** As the contract gives one: milliseconds, unless there is more. */
const shown = <T extends Until>(x: T): T => (x === null ? x : (x.replace(/000Z$/, "Z") as T));
const within = (p: Stretch, a: string | null, b: Until) =>
  (a === null || a <= p.from) && (b === null || (p.to !== null && p.to <= b));

/** The state table's days or instants as text that sorts, and a stored bound as one of them. */
function bounds(table: CompiledBaseTable) {
  const date = table.time.type === "state" && table.time.granularity === "date";
  const type = date ? "DATE" : "TIMESTAMPTZ";
  const out = (x: string) =>
    date ? `(${x})::text` : `to_char((${x}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
  return { cell: out, stored: (x: string) => out(`${x}::${type}`) };
}

/** An item's value block: its own, or the one the event that gave it again last has. */
const block = (b: string) =>
  `(SELECT c.body FROM ${READABLE_CONTENT} c WHERE c.seq = COALESCE(${b}.given_seq, ${b}.event_seq)
     AND c.path = COALESCE(${b}.given_path, 'fields/' || ${b}.field_id || '/' || ${b}.k))`;

async function pairsOf(tx: ReadTx, table: CompiledBaseTable): Promise<readonly Pair[]> {
  const { cell, stored } = bounds(table);
  const base = (path: string, key: string) =>
    `(t.path = '${path}' AND t.body::jsonb ->> '${key}' IS NOT NULL)`;
  const r = await tx.query<Pair>(
    `SELECT v.row_id, v.field_id, ${cell("v.valid_from")} AS "from", ${cell("v.valid_to")} AS "to",
       v.src_event AS choice, ce.op AS choice_op, ${block("ci")} AS now,
       b.event_seq AS write, we.op, we.at, b.status, ${block("b")} AS value,
       ${stored("b.valid_from")} AS write_from, ${stored("b.valid_to")} AS write_to, b.reverted,
       CASE WHEN t.path = 'take' AND ci.carried_event IS NOT NULL THEN b.event_seq > ci.carried_event
         ELSE we.op > COALESCE(t.body::jsonb ->> 'merge_base_op', t.body::jsonb ->> 'as_of_op')::bigint
       END AS since
     FROM "${table.physical.table}__ver" v
     JOIN ${READABLE_CONTENT} t ON t.seq = v.src_event
       AND (${base("take", "merge_base_op")} OR ${base("revert", "as_of_op")})
     JOIN log_events ce ON ce.seq = v.src_event
     JOIN base_sources ci ON ci.event_seq = v.src_event AND ci.row_id = v.row_id
       AND ci.field_id = v.src_field AND ci.k = v.src_k AND ci.n = 0
     JOIN base_sources b ON b.row_id = v.row_id AND b.field_id = v.field_id AND b.n = 0
       AND b.status IN ('applied', 'corroborated', 'candidate') AND b.event_seq <> v.src_event
     JOIN log_events we ON we.seq = b.event_seq AND we.type = 'write.base'
     WHERE v.rec_to IS NULL AND v.field_id <> 'existence'
     ORDER BY v.row_id, v.field_id, v.valid_from, b.event_seq DESC, b.k`,
  );
  return r.rows;
}

/** The deletions that gave a choice's item again, in the order of the log, the cancelled ones too. */
async function givenAgain(tx: ReadTx, table: string): Promise<(p: Pair) => Deletion[]> {
  const r = await tx.query<{ id: string; confirmed: unknown; state: string; body: string | null }>(
    `SELECT d.id, d.confirmed_seq AS confirmed, d.state, x.body
     FROM deletions d
     JOIN ${READABLE_CONTENT} x ON x.seq = d.confirmed_seq AND x.path LIKE 'restated/%'
     WHERE d.kind <> 'slot' ORDER BY d.confirmed_seq`,
  );
  // An event is of one entity: the item alone says which.
  const byItem = new Map<string, Deletion[]>();
  // A block cleared since does not say which item it was: it counts for every choice on the
  // entities its deletion lists.
  const cleared = new Map<number, Deletion>();
  const add = (at: Map<string, Deletion[]>, key: string, d: Deletion) => {
    const ds = at.get(key) ?? [];
    if (ds.at(-1)?.confirmed !== d.confirmed) at.set(key, [...ds, d]);
  };
  for (const { body: x, ...row } of r.rows) {
    const d = { ...row, confirmed: Number(row.confirmed) };
    if (x === null) cleared.set(d.confirmed, d);
    else {
      const item = JSON.parse(x) as { event: number; field?: string };
      add(byItem, `${item.event}/${item.field}`, d);
    }
  }
  const byRow = new Map<string, Deletion[]>();
  if (cleared.size > 0) {
    const rows = await tx.query<{ seq: unknown; row_id: string }>(
      `SELECT t.seq, t.body::jsonb ->> 'entity' AS row_id FROM ${READABLE_CONTENT} t
       WHERE t.seq = ANY($1) AND t.path LIKE 'results/%/target' AND t.body::jsonb ->> 'table' = $2
       ORDER BY t.seq`,
      [[...cleared.keys()], table] as never,
    );
    for (const x of rows.rows) add(byRow, x.row_id, cleared.get(Number(x.seq)) as Deletion);
  }
  return (p) => {
    const own = byItem.get(`${Number(p.choice)}/${p.field_id}`) ?? [];
    const known = new Set(own.map((d) => d.confirmed));
    return [...own, ...(byRow.get(p.row_id) ?? []).filter((d) => !known.has(d.confirmed))].sort(
      (a, b) => a.confirmed - b.confirmed,
    );
  };
}

/** Of the deletions given by `confirmed`: those that list a block whose content is not in the store. */
async function withoutContent(tx: ReadTx, confirmed: readonly number[]): Promise<Set<number>> {
  const r = await tx.query<{ seq: unknown }>(
    `SELECT DISTINCT p.deletion_seq AS seq FROM pending_blocks p
     LEFT JOIN ${READABLE_CONTENT} c ON c.seq = p.seq AND c.path = p.path
     WHERE p.deletion_seq = ANY($1) AND c.held IS NOT TRUE`,
    [confirmed] as never,
  );
  return new Set(r.rows.map((x) => Number(x.seq)));
}

/** What read on each row right before and right after each deletion that gave a choice there again. */
async function readAround(
  tx: ReadTx,
  table: CompiledBaseTable,
  at: readonly { readonly row: string; readonly confirmed: number }[],
): Promise<readonly Around[]> {
  const { cell } = bounds(table);
  const r = await tx.query<Around>(
    `SELECT v.row_id, v.field_id, x.confirmed, v.src_event,
       v.rec_from < x.confirmed AS before, v.rec_to IS NULL OR v.rec_to > x.confirmed AS after,
       ${cell("v.valid_from")} AS "from", ${cell("v.valid_to")} AS "to"
     FROM "${table.physical.table}__ver" v
     JOIN unnest($1::text[], $2::bigint[]) AS x(row_id, confirmed) ON v.row_id = x.row_id
       AND v.rec_from <= x.confirmed AND (v.rec_to IS NULL OR v.rec_to >= x.confirmed)
     WHERE v.field_id <> 'existence'`,
    [at.map((x) => x.row), at.map((x) => x.confirmed)] as never,
  );
  return r.rows;
}

/** The ends of the intervals the given events recorded, by `<event>/<field>`: those still readable. */
async function recordedEnds(tx: ReadTx, events: readonly number[]): Promise<Map<string, Until[]>> {
  const r = await tx.query<{ seq: unknown; path: string; body: string | null }>(
    `SELECT c.seq, c.path, c.body FROM ${readableContentOf("$1", "x.path LIKE 'span/%'")} c`,
    [events] as never,
  );
  const out = new Map<string, Until[]>();
  for (const x of r.rows) {
    if (x.body === null) continue;
    type Span = { from?: string; to?: string };
    const b = JSON.parse(x.body) as { valid?: Span | Span[]; seen_valid?: Span | Span[] };
    const key = `${Number(x.seq)}/${x.path.split("/")[1]}`;
    const ends = [b.valid ?? [], b.seen_valid ?? []]
      .flat()
      .flatMap((v) => [padded(v.from), padded(v.to)]);
    out.set(key, [...(out.get(key) ?? []), ...ends]);
  }
  return out;
}

/** The parts of a stretch between the given ends. */
function cut(p: Stretch, ends: readonly Until[]): Stretch[] {
  const inside = [...new Set(ends)]
    .filter((x): x is string => x !== null && x > p.from && (p.to === null || x < p.to))
    .sort();
  const at: Until[] = [p.from, ...inside, p.to];
  return at.slice(0, -1).map((from, i) => ({ from: from as string, to: at[i + 1] as Until }));
}

const meets = (p: Stretch, x: Stretch) =>
  (x.to === null || p.from < x.to) && (p.to === null || x.from < p.to);
/** Whether `xs`, which do not overlap, lie on the whole of `p`. */
function fills(p: Stretch, xs: readonly Stretch[]): boolean {
  let at: Until = p.from;
  for (const x of xs.filter((y) => meets(p, y)).sort((a, b) => (a.from < b.from ? -1 : 1))) {
    if (at === null || x.from > at) return false;
    at = x.to;
  }
  return at === null || (p.to !== null && at >= p.to);
}

/** Whether an undo or a later choice took the write back on the part; the choice's own does not count. */
const takenBack = (w: Pair, part: Stretch) =>
  (
    JSON.parse(w.reverted ?? "[]") as { op: number; valid: { from?: string; to?: string }[] }[]
  ).some(
    (x) =>
      x.op !== Number(w.choice_op) &&
      x.valid.some((v) => within(part, padded(v.from), padded(v.to))),
  );

type Covered = Omit<CoveredPeriodEntry, "slot" | "table" | "field" | "sv" | "ver"> & {
  field: string;
  readonly choice: number;
};

async function inTable(
  tx: ReadTx,
  table: CompiledBaseTable,
  convertedAfter: (field: string, seq: number) => boolean,
): Promise<Covered[]> {
  const found = await pairsOf(tx, table);
  if (found.length === 0) return [];
  const deletionsOf = await givenAgain(tx, table.id);
  const standing = (p: Pair) => deletionsOf(p).filter((d) => d.state !== "cancelled");
  const pairs = found.filter((p) => standing(p).length > 0);
  if (pairs.length === 0) return [];
  const asked = new Map(
    pairs.flatMap((p) =>
      standing(p)
        .filter((d) => d.state === "pending")
        .map(
          ({ confirmed }) => [`${p.row_id}/${confirmed}`, { row: p.row_id, confirmed }] as const,
        ),
    ),
  );
  const around = Map.groupBy(
    await readAround(tx, table, [...asked.values()]),
    (x) => `${x.row_id}/${x.field_id}/${Number(x.confirmed)}`,
  );
  const lost = await withoutContent(tx, [...new Set([...asked.values()].map((x) => x.confirmed))]);
  const recorded = await recordedEnds(tx, [...new Set(pairs.map((p) => Number(p.write)))]);
  const byCell = Map.groupBy(pairs, (p) => `${p.row_id}/${p.field_id}/${p.from}`);
  const out: Covered[] = [];
  for (const items of byCell.values()) {
    const [first] = items as [Pair, ...Pair[]];
    if (first.now === null) continue;
    const now = body(first.now) ?? null;
    const all = deletionsOf(first);
    const inEffect = items.filter((x) => x.status !== "candidate");
    const there = (x: Pair, part: Stretch) =>
      within(part, x.write_from, x.write_to) && !takenBack(x, part);
    for (const part of cut(
      first,
      items.flatMap((x) => [
        x.write_from,
        x.write_to,
        ...(recorded.get(`${Number(x.write)}/${x.field_id}`) ?? []),
      ]),
    )) {
      const on = inEffect.filter((x) => there(x, part));
      // Said since: what reads there is no longer the choice's doing alone.
      if (on.some((x) => Number(x.write) > Number(first.choice))) continue;
      const other = on.flatMap((w) => {
        const value = body(w.value);
        const converted = convertedAfter(first.field_id, Number(w.write));
        return value === undefined || (!converted && same(value, now))
          ? []
          : [{ w, value, converted }];
      });
      // By each deletion, the write that read there before it: on the whole of the part, or a piece
      // of it. Not known: the latest made after what the choice took.
      const read = standing(first).flatMap((d) => {
        const latest = other.find((x) => x.w.since);
        const unknown = latest === undefined ? [] : [{ d, x: latest, certain: false }];
        if (d.state !== "pending" || lost.has(d.confirmed)) return unknown;
        const near = around.get(`${first.row_id}/${first.field_id}/${d.confirmed}`) ?? [];
        const was = near.filter((y) => y.before);
        // Not so where the choice was given back since, by a cancellation: it is not this deletion
        // that let it stand there.
        const mine = fills(
          part,
          near.filter((y) => y.after && Number(y.src_event) === Number(first.choice)),
        );
        const of = (x: (typeof other)[number]) =>
          was.filter((y) => Number(y.src_event) === Number(x.w.write));
        const whole = other.find((x) => fills(part, of(x)));
        if (whole !== undefined) return [{ d, x: whole, certain: mine }];
        const piece = other.find((x) => of(x).some((y) => meets(part, y)));
        if (piece !== undefined) return [{ d, x: piece, certain: false }];
        // The choice read there already: by another deletion before this one, or from the start.
        return all.some((y) => y.confirmed < d.confirmed) ? unknown : [];
      });
      const by = read.find((x) => x.certain) ?? read[0];
      if (by === undefined) continue;
      const { certain, x } = by;
      const { w, value, converted } = x;
      const last = out.at(-1);
      if (
        last !== undefined &&
        last.entity === first.row_id &&
        last.field === first.field_id &&
        last.valid.to === part.from &&
        last.deletion === by.d.id &&
        last.covered.seq === Number(w.op) &&
        last.certain === certain
      ) {
        out[out.length - 1] = { ...last, valid: { from: last.valid.from, to: part.to } };
        continue;
      }
      out.push({
        entity: first.row_id,
        field: first.field_id,
        valid: { from: part.from, to: part.to },
        deletion: by.d.id,
        now: null,
        choice: Number(first.choice),
        covered: { seq: Number(w.op), at: w.at, value: valueOut(value as never) as JsonValue },
        certain,
        ...(converted ? { converted_since: true as const } : {}),
      });
    }
  }
  return out;
}

/** The value that reads there now, as a read gives it: after a conversion, the one converted. */
async function valueNow(tx: ReadTx, table: CompiledBaseTable, x: Covered): Promise<JsonValue> {
  const f = table.fields.find((y) => y.id === x.field);
  const cells = await rowCellsAsOf(tx, table, x.entity, NOW);
  const c = cells.find((y) => y.field_id === x.field && Number(y.src_event) === x.choice);
  return c === undefined || f === undefined ? null : (valueOut(cellValue(f, c)) as JsonValue);
}

/** Every such period, those that are certain first. */
export async function coveredPeriods(
  tx: ReadTx,
): Promise<{ periods: CoveredPeriodEntry[]; certain: number; total: number }> {
  const any = await tx.query(
    "SELECT 1 FROM deletions WHERE kind <> 'slot' AND state <> 'cancelled' LIMIT 1",
  );
  if (any.rows.length === 0) return { periods: [], certain: 0, total: 0 };
  const switches = await convertingSwitches(tx);
  const count = await restoreCount(tx);
  const all: { entry: CoveredPeriodEntry; table: CompiledBaseTable; from: Covered }[] = [];
  for (const slot of await visibleSlots(tx, { kind: "all" })) {
    for (const table of slot.compiled.tables) {
      if (table.kind !== "base" || table.time.type !== "state") continue;
      const found = await inTable(tx, table, (field, seq) =>
        (switches.get(slot.slot) ?? []).some(
          (s) => s.seq > seq && s.fields.has(`${table.id}/${field}`),
        ),
      );
      if (found.length === 0) continue;
      const ids = [...new Set(found.map((x) => x.entity))];
      const vers = await versionsAt(
        tx,
        slot.slot,
        ids.map((id) => ({ table: table.id, id })),
        NOW as never,
      );
      const name = new Map<string, string>(table.fields.map((f) => [f.id, f.name]));
      for (const from of found) {
        const { field, choice: _, ...x } = from;
        const named = name.get(field);
        const ver = vers.get(x.entity);
        // A field removed since reads nowhere.
        if (named === undefined || ver === undefined) continue;
        const entry = {
          slot: slot.name,
          table: table.name,
          field: named,
          sv: slot.sv,
          ver: verOf(ver as never, count),
          ...x,
          valid: { from: shown(x.valid.from), to: shown(x.valid.to) },
        };
        all.push({ entry, table, from });
      }
    }
  }
  all.sort((a, b) => Number(b.entry.certain) - Number(a.entry.certain));
  const periods: CoveredPeriodEntry[] = [];
  // Read for those listed only.
  for (const { entry, table, from } of all.slice(0, LISTED_MAX))
    periods.push({ ...entry, now: await valueNow(tx, table, from) });
  const certain = all.filter((x) => x.entry.certain).length;
  return { periods, certain, total: all.length };
}
