// The periods of state tables where a deletion let a choice made in a conflict (`take_candidate`,
// `take_previous`) stand over another write (04-contract-types §8.4 `CoveredPeriod`), as they read
// now, also once the deletion was carried out. The deletion listed them in its preview
// (`now_overridden`). None is wrong by itself: which value is right, a person says. Reads only.
//
// From the tables and the log, with no replay. On each stretch a choice gives now, whose item a
// deletion not cancelled gave again: the latest write of the field that is still in effect there, was made
// after what the choice took and before the choice, and says another value.
//
// `certain`: the version table still has what read there before the deletion, and the choice did not
// give it. Where the choice gave it already, nothing was covered and nothing is listed. Carrying a
// deletion out clears that history, and with it the days the choice was made for: what the choice
// covered from the start cannot be told then, and is listed too, not certain. More is listed, never
// less, but for a write whose own content was deleted since: nothing of it is left to give.

import {
  type CompiledBaseTable,
  canonicalize,
  type JsonValue,
} from "@fluxvita/saveslot-contract-core";
import { convertingSwitches } from "../delete/left-in-entries.ts";
import type { CoveredPeriodEntry } from "../log/verify.ts";
import { visibleSlots } from "../read/slots.ts";
import type { ReadTx } from "../store/ports.ts";
import { READABLE_CONTENT } from "../store/readable-content.ts";
import { restoreCount } from "../store/restore-point.ts";
import { verOf, versionsAt } from "./deletion.ts";

/** The most entries `log.verify` lists; `total` counts them all. */
const LISTED_MAX = 100;

type Until = string | null;
interface Stretch {
  readonly from: string;
  readonly to: Until;
}

/** One pair of a stretch a choice gives now and a write below it. */
interface Pair extends Stretch {
  row_id: string;
  field_id: string;
  choice: unknown;
  choice_op: unknown;
  now: string | null;
  write: unknown;
  op: unknown;
  at: string;
  value: string | null;
  write_from: string | null;
  write_to: string | null;
  reverted: string | null;
}

/** What read on a stretch right before a deletion. */
interface Before extends Stretch {
  row_id: string;
  field_id: string;
  confirmed: unknown;
  src_event: unknown;
}

interface Deletion {
  readonly id: string;
  readonly confirmed: number;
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
  const r = await tx.query<Pair>(
    `SELECT v.row_id, v.field_id, ${cell("v.valid_from")} AS "from", ${cell("v.valid_to")} AS "to",
       v.src_event AS choice, ce.op AS choice_op, ${block("ci")} AS now,
       b.event_seq AS write, we.op, we.at, ${block("b")} AS value,
       ${stored("b.valid_from")} AS write_from, ${stored("b.valid_to")} AS write_to, b.reverted
     FROM "${table.physical.table}__ver" v
     JOIN ${READABLE_CONTENT} t ON t.seq = v.src_event AND t.path = 'take' AND t.body IS NOT NULL
     JOIN log_events ce ON ce.seq = v.src_event
     JOIN base_sources ci ON ci.event_seq = v.src_event AND ci.row_id = v.row_id
       AND ci.field_id = v.src_field AND ci.k = v.src_k AND ci.n = 0
     JOIN base_sources b ON b.row_id = v.row_id AND b.field_id = v.field_id AND b.n = 0
       AND b.status IN ('applied', 'corroborated') AND b.event_seq < v.src_event
       AND b.event_seq > COALESCE(ci.carried_event, (t.body::jsonb ->> 'merge_base_op')::bigint)
     JOIN log_events we ON we.seq = b.event_seq AND we.type = 'write.base'
     WHERE v.rec_to IS NULL AND v.field_id <> 'existence'
     ORDER BY v.row_id, v.field_id, v.valid_from, b.event_seq DESC, b.k`,
  );
  return r.rows;
}

/**
 * The deletions not cancelled that gave a choice's item again, by `<row>/<field>/<choice>`, in the
 * order of the log. One whose block was cleared since does not say which item it was: it counts for
 * every choice on the rows it lists.
 */
async function givenAgain(tx: ReadTx, table: string): Promise<(p: Pair) => Deletion[]> {
  const r = await tx.query<{ id: string; confirmed: unknown; row_id: string; body: string | null }>(
    `SELECT d.id, d.confirmed_seq AS confirmed, t.body::jsonb ->> 'entity' AS row_id, x.body
     FROM deletions d
     JOIN ${READABLE_CONTENT} t ON t.seq = d.confirmed_seq AND t.path LIKE 'results/%/target'
       AND t.body::jsonb ->> 'table' = $1
     JOIN ${READABLE_CONTENT} x ON x.seq = d.confirmed_seq AND x.path LIKE 'restated/%'
     WHERE d.kind <> 'slot' AND d.state <> 'cancelled' ORDER BY d.confirmed_seq`,
    [table],
  );
  const by = new Map<string, Deletion[]>();
  for (const x of r.rows) {
    const item =
      x.body === null ? undefined : (JSON.parse(x.body) as { event: number; field?: string });
    const key = `${x.row_id}/${item === undefined ? "" : `${item.field}/${item.event}`}`;
    const ds = by.get(key) ?? [];
    if (ds.at(-1)?.id !== x.id) ds.push({ id: x.id, confirmed: Number(x.confirmed) });
    by.set(key, ds);
  }
  return (p) =>
    [
      ...(by.get(`${p.row_id}/${p.field_id}/${Number(p.choice)}`) ?? []),
      ...(by.get(`${p.row_id}/`) ?? []),
    ].sort((a, b) => a.confirmed - b.confirmed);
}

/** What read on each row right before each of the deletions that gave a choice there again. */
async function readBefore(
  tx: ReadTx,
  table: CompiledBaseTable,
  at: readonly { readonly row: string; readonly confirmed: number }[],
): Promise<readonly Before[]> {
  const { cell } = bounds(table);
  const r = await tx.query<Before>(
    `SELECT v.row_id, v.field_id, x.confirmed, v.src_event,
       ${cell("v.valid_from")} AS "from", ${cell("v.valid_to")} AS "to"
     FROM "${table.physical.table}__ver" v
     JOIN unnest($1::text[], $2::bigint[]) AS x(row_id, confirmed) ON v.row_id = x.row_id
       AND v.rec_from < x.confirmed AND (v.rec_to IS NULL OR v.rec_to >= x.confirmed)
     WHERE v.field_id <> 'existence'`,
    [at.map((x) => x.row), at.map((x) => x.confirmed)] as never,
  );
  return r.rows;
}

/** The parts of a stretch between the given ends. */
function cut(p: Stretch, ends: readonly Until[]): Stretch[] {
  const inside = [...new Set(ends)]
    .filter((x): x is string => x !== null && x > p.from && (p.to === null || x < p.to))
    .sort();
  const at: Until[] = [p.from, ...inside, p.to];
  return at.slice(0, -1).map((from, i) => ({ from: from as string, to: at[i + 1] as Until }));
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
};

async function inTable(
  tx: ReadTx,
  table: CompiledBaseTable,
  convertedAfter: (field: string, seq: number) => boolean,
): Promise<Covered[]> {
  const found = await pairsOf(tx, table);
  if (found.length === 0) return [];
  const deletionsOf = await givenAgain(tx, table.id);
  const pairs = found.filter((p) => deletionsOf(p).length > 0);
  if (pairs.length === 0) return [];
  const asked = new Map(
    pairs.flatMap((p) =>
      deletionsOf(p).map(
        ({ confirmed }) => [`${p.row_id}/${confirmed}`, { row: p.row_id, confirmed }] as const,
      ),
    ),
  );
  const before = Map.groupBy(
    await readBefore(tx, table, [...asked.values()]),
    (x) => `${x.row_id}/${x.field_id}`,
  );
  const byCell = new Map<string, Pair[]>();
  for (const p of pairs) {
    const key = `${p.row_id}/${p.field_id}/${p.from}`;
    byCell.set(key, [...(byCell.get(key) ?? []), p]);
  }
  const out: Covered[] = [];
  for (const writes of byCell.values()) {
    const [first] = writes as [Pair, ...Pair[]];
    const deletions = deletionsOf(first);
    const now = body(first.now);
    if (now === undefined) continue;
    const was = before.get(`${first.row_id}/${first.field_id}`) ?? [];
    const reverts = writes.flatMap((w) =>
      (JSON.parse(w.reverted ?? "[]") as { valid: { from?: string; to?: string }[] }[]).flatMap(
        (x) => x.valid.flatMap((v) => [padded(v.from), padded(v.to)]),
      ),
    );
    const ends = [
      ...writes.flatMap((w) => [w.write_from, w.write_to]),
      ...was.flatMap((x) => [x.from, x.to]),
      ...reverts,
    ];
    for (const part of cut(first, ends)) {
      const w = writes.find((x) => within(part, x.write_from, x.write_to) && !takenBack(x, part));
      const value = w === undefined ? undefined : body(w.value);
      if (w === undefined || value === undefined) continue;
      const converted = convertedAfter(first.field_id, Number(w.write));
      if (!converted && same(value, now)) continue;
      // By each deletion: whether the choice gave the part before it already; not known: undefined.
      const read = deletions.map((d) => {
        const x = was.find(
          (y) => Number(y.confirmed) === d.confirmed && within(part, y.from, y.to),
        );
        return { d, covered: x && Number(x.src_event) !== Number(first.choice) };
      });
      const by = read.find((x) => x.covered === true) ?? read.find((x) => x.covered === undefined);
      if (by === undefined) continue;
      const certain = by.covered === true;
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
        now,
        covered: { seq: Number(w.op), at: w.at, value },
        certain,
        ...(converted ? { converted_since: true as const } : {}),
      });
    }
  }
  return out;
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
  const all: CoveredPeriodEntry[] = [];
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
        Number.MAX_SAFE_INTEGER as never,
      );
      const name = new Map<string, string>(table.fields.map((f) => [f.id, f.name]));
      for (const { field, ...x } of found) {
        const named = name.get(field);
        const ver = vers.get(x.entity);
        // A field removed since reads nowhere.
        if (named === undefined || ver === undefined) continue;
        all.push({
          slot: slot.name,
          table: table.name,
          field: named,
          sv: slot.sv,
          ver: verOf(ver as never, count),
          ...x,
          valid: { from: shown(x.valid.from), to: shown(x.valid.to) },
        });
      }
    }
  }
  all.sort((a, b) => Number(b.certain) - Number(a.certain));
  const certain = all.filter((x) => x.certain).length;
  return { periods: all.slice(0, LISTED_MAX), certain, total: all.length };
}
