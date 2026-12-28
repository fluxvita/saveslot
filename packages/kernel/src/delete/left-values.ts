// Copies of a value carried-out deletions left behind (04-contract-types §8.4 `left_values`): a
// block holding a value of a field of a row, on whose field a deletion carried out cleared a write,
// where no write still there states the value.
//
// The copies, by what holds them:
// - carried: a write's item that took the value over from another item (09 §5.7 `carried`);
// - results, restated: those blocks of a deletion's or a cancellation's event, and the restated ones
//   of a `values.resettled` (09 §5.14), which copies what an earlier event gave, a copy left behind too;
// - entries: an entry of an item that event's operation gave again.
//
// What still states a value: a write's item on the field that did not take it over, whatever its
// status, and a constant a schema switch filled the field with (09 §5.5: the schema's, not cleared by
// a deletion). A switch that converts the field (its type, dimension, unit or precision) writes no
// item again, so values from the two sides of one are not compared: with such a statement on the
// other side the copy is `untold`, not `left`.
//
// Blocks a pending deletion lists are left out: that deletion clears them. Reads `log_content`,
// `block_deps`, `log_events` and `pending_blocks` only: no replay, no row state. Gives positions,
// never content.
//
// Cost: one indexed probe when no deletion was carried out. Otherwise it starts from the tombstones'
// positions, and reads the blocks of the rows those cleared a write of, and the blocks of the
// operations that give an item again; never a scan of the whole content table.

import { canonicalize, type JsonValue, type Seq } from "@fluxvita/saveslot-contract-core";
import type { LeftValue } from "../log/verify.ts";
import type { ReadTx } from "../store/ports.ts";
import { givesItemsAgain } from "../store/restating.ts";
import { convertingSwitches } from "./left-in-entries.ts";

export interface LeftValues {
  /** No write still there states the value. */
  readonly left: readonly LeftValue[];
  /** The same, but a write still there is on the other side of a conversion of the field. */
  readonly untold: readonly LeftValue[];
}

const canon = (v: unknown) => canonicalize((v ?? null) as JsonValue);

/** The copies carried-out deletions left behind, over the whole log, as of now. */
export async function valuesLeftBehind(tx: ReadTx): Promise<LeftValues> {
  const left: LeftValue[] = [];
  const untold: LeftValue[] = [];
  const tombstones = (
    await tx.query<{ body: string | null }>(
      `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'positions'
       WHERE e.type = 'deletion.executed'`,
    )
  ).rows;
  // The value blocks of writes they cleared, by event; then the fields of the rows those are of.
  const cleared = new Map<number, Set<string>>();
  for (const t of tombstones)
    for (const x of JSON.parse(t.body ?? "[]") as { seq: number; path: string }[]) {
      const f = /^fields\/([^/]+)\/\d+$/.exec(x.path)?.[1];
      if (f === undefined) continue;
      const fields = cleared.get(x.seq) ?? new Set<string>();
      cleared.set(x.seq, fields.add(f));
    }
  if (cleared.size === 0) return { left, untold };
  const at = (table: string, row: string, field: string) => `${table}/${row}/${field}`;
  const lost = new Set<string>();
  const rows = new Set<string>();
  for (const e of (
    await tx.query<{ seq: unknown; tbl: string; row: string }>(
      `SELECT seq, target_table AS tbl, target_row AS row FROM log_events
       WHERE seq = ANY($1) AND type = 'write.base'`,
      [[...cleared.keys()]] as never,
    )
  ).rows) {
    rows.add(e.row);
    for (const f of cleared.get(Number(e.seq)) ?? []) lost.add(at(e.tbl, e.row, f));
  }
  if (rows.size === 0) return { left, untold };

  const switches = await convertingSwitches(tx);
  /** How many conversions of the field came before `seq`: values compare within one count. */
  const side = (slot: string | null, table: string, field: string, seq: number) =>
    (switches.get(slot ?? "") ?? []).filter(
      (x) => x.seq <= seq && x.fields.has(`${table}/${field}`),
    ).length;

  interface Copy extends LeftValue {
    readonly key: string;
    readonly value: string;
    readonly side: number;
  }
  const copies: Copy[] = [];
  /** By field of a row: the values stated by what is still there, `<side> <value>`, and the sides. */
  const stated = new Map<string, { values: Set<string>; sides: Set<number> }>();
  const state = (key: string, s: number, value: string) => {
    const x = stated.get(key) ?? { values: new Set(), sides: new Set() };
    x.values.add(`${s} ${value}`);
    x.sides.add(s);
    stated.set(key, x);
  };
  // The writes' items on those rows.
  for (const b of (
    await tx.query<{
      seq: unknown;
      path: string;
      body: string;
      slot: string | null;
      tbl: string;
      row: string;
      carried: boolean;
      pending: boolean;
    }>(
      `SELECT c.seq, c.path, c.body, e.slot, e.target_table AS tbl, e.target_row AS row,
         EXISTS (SELECT 1 FROM block_deps d WHERE d.seq = c.seq AND d.dep_kind = 'carried'
                 AND d.path = 'sources/' || substr(c.path, 8)) AS carried,
         EXISTS (SELECT 1 FROM pending_blocks p WHERE p.seq = c.seq AND p.path = c.path) AS pending
       FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path LIKE 'fields/%'
       WHERE e.type = 'write.base' AND e.target_table = ANY($1) AND e.target_row = ANY($2)
         AND c.body IS NOT NULL
       ORDER BY c.seq, c.path`,
      [[...new Set([...lost].map((k) => k.split("/")[0] as string))], [...rows]] as never,
    )
  ).rows) {
    const field = b.path.split("/")[1] as string;
    const key = at(b.tbl, b.row, field);
    if (!lost.has(key)) continue;
    const { value } = JSON.parse(b.body) as { value?: unknown };
    if (value === undefined || value === null) continue;
    const seq = Number(b.seq) as Seq;
    const s = side(b.slot, b.tbl, field, seq);
    if (!b.carried) state(key, s, canon(value));
    else if (!b.pending)
      copies.push({ seq, path: b.path, copy: "carried", key, value: canon(value), side: s });
  }
  // The blocks the events that give an item again gave, themselves or in the item events of their
  // operation, by the rows of the writes they name. A deletion's event holds a block for each item
  // it gave, and `rows` a row for each it cleared a write of, so the write and the block are looked
  // up by their whole keys, once a dependency: by `seq` alone, or by all the rows, the time grows
  // with the square of what one deletion gave. `OFFSET 0` keeps the planner from other ways.
  for (const b of (
    await tx.query<{
      seq: unknown;
      path: string;
      body: string;
      slot: string | null;
      tbl: string;
      row: string;
    }>(
      `SELECT DISTINCT c.seq, c.path, c.body, e.slot, w.target_table AS tbl, w.target_row AS row
       FROM log_events o JOIN log_events e ON e.op = o.seq
         JOIN block_deps d ON d.seq = e.seq
         JOIN LATERAL (SELECT x.type, x.target_table, x.target_row FROM log_events x
                       WHERE x.seq = d.dep_event OFFSET 0) w ON w.type = 'write.base'
         JOIN LATERAL (SELECT x.seq, x.path, x.body FROM log_content x
                       WHERE x.seq = d.seq AND x.path = d.path OFFSET 0) c ON true
       WHERE ${givesItemsAgain("o")} AND c.body IS NOT NULL
         AND (c.path ~ '^results/[0-9]+/fields/' OR
              c.path ~ '^(restated|current|previous|impact|candidates|proposed)/[0-9]+$')
         AND w.target_row = ANY($1)
         AND NOT EXISTS (SELECT 1 FROM pending_blocks p WHERE p.seq = c.seq AND p.path = c.path)
       ORDER BY c.seq, c.path`,
      [[...rows]] as never,
    )
  ).rows) {
    const body = JSON.parse(b.body) as { field?: string; value?: unknown };
    const head = b.path.split("/")[0] as string;
    const field = head === "results" ? (b.path.split("/")[3] as string) : body.field;
    if (field === undefined || body.value === undefined || body.value === null) continue;
    const key = at(b.tbl, b.row, field);
    if (!lost.has(key)) continue;
    const seq = Number(b.seq) as Seq;
    copies.push({
      seq,
      path: b.path,
      copy: head === "results" || head === "restated" ? head : "entries",
      key,
      value: canon(body.value),
      side: side(b.slot, b.tbl, field, seq),
    });
  }
  if (copies.length === 0) return { left, untold };

  // The constants schema switches filled in: stated on each row of the table.
  const constants = new Map<string, { side: number; value: string }[]>();
  for (const x of (
    await tx.query<{ seq: unknown; slot: string | null; compiled: string }>(
      `SELECT e.seq, e.slot, c.body AS compiled
       FROM log_events e JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
         JOIN schema_versions v ON v.slot_id = e.slot
           AND v.sv = (t.body::jsonb ->> 'to_version')::bigint
         JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
       WHERE e.type = 'schema.switched' AND c.body LIKE '%"backfill"%' ORDER BY e.seq`,
    )
  ).rows)
    for (const t of (
      JSON.parse(x.compiled) as {
        tables: { id: string; fields?: { id: string; backfill?: { const?: unknown } }[] }[];
      }
    ).tables)
      for (const f of t.fields ?? [])
        if (f.backfill !== undefined && "const" in f.backfill) {
          const key = `${t.id}/${f.id}`;
          const at = side(x.slot, t.id, f.id, Number(x.seq));
          constants.set(key, [
            ...(constants.get(key) ?? []),
            { side: at, value: canon(f.backfill.const) },
          ]);
        }
  for (const { key, value, side: s, ...copy } of copies) {
    const by = stated.get(key);
    const [table, , field] = key.split("/");
    const filled = constants.get(`${table}/${field}`) ?? [];
    if (filled.some((c) => c.side === s && c.value === value)) continue;
    if (by?.values.has(`${s} ${value}`)) continue;
    const across = [...(by?.sides ?? []), ...filled.map((c) => c.side)].some((x) => x !== s);
    (across ? untold : left).push(copy);
  }
  return { left, untold };
}
