// What a revert leaves out because a schema switch dropped the field since (04-write-and-read
// «Undoing a write (undo)»): which fields, for the receipt, the item's details and the refusal of
// an undo with nothing else to write back. Read from the log's paths and the slot's versions, so a
// receipt sent again gives the same.

import { slotVersions } from "../apply/shapes.ts";
import type { ReadTx } from "../store/ports.ts";
import { READABLE_CONTENT } from "../store/readable-content.ts";
import type { Span } from "./detail.ts";

/** Fields `ids` of `table` by ID, with the names they had last as of version `sv`. */
export async function droppedFieldNames(
  tx: ReadTx,
  slot: string,
  table: string,
  sv: number,
  ids: Iterable<string>,
): Promise<Map<string, string>> {
  const versions = (await slotVersions(tx, slot)).filter((v) => v.sv <= sv).reverse();
  const names = new Map<string, string>();
  for (const id of new Set(ids)) {
    for (const v of versions) {
      const t = v.compiled.tables.find((x) => x.id === table);
      const f = t?.kind === "base" ? t.fields.find((x) => x.id === id) : undefined;
      if (f === undefined) continue;
      names.set(id, f.name);
      break;
    }
    if (!names.has(id)) throw new Error(`no version of table ${table} up to ${sv} has field ${id}`);
  }
  return names;
}

/**
 * The fields the writes on a row in operations `from` to `to` gave values in effect that version
 * `sv` no longer has, by name. `within`: on a state table, only where they reach these stretches.
 */
export async function droppedFieldsOf(
  tx: ReadTx,
  o: {
    readonly slot: string;
    readonly table: string;
    readonly row: string;
    readonly sv: number;
    readonly from: number;
    readonly to: number;
    readonly within?: readonly Span[];
  },
): Promise<string[]> {
  // One version so far: nothing can have been dropped.
  if (o.sv <= 1) return [];
  const t = (await slotVersions(tx, o.slot))
    .find((v) => v.sv === o.sv)
    ?.compiled.tables.find((x) => x.id === o.table);
  const now = new Set<string>(t?.kind === "base" ? t.fields.map((f) => f.id) : []);
  const r = await tx.query<{ path: string; status: string | null; span: string | null }>(
    `SELECT c.path, c.body::jsonb ->> 'status' AS status, s.body AS span
     FROM log_events e JOIN ${READABLE_CONTENT} c ON c.seq = e.seq AND c.path LIKE 'fields/%'
     LEFT JOIN ${READABLE_CONTENT} s ON s.seq = e.seq AND s.path = 'span/' || substr(c.path, 8)
     WHERE e.type = 'write.base' AND e.target_table = $1 AND e.target_row = $2
       AND e.op BETWEEN $3 AND $4`,
    [o.table, o.row, o.from, o.to],
  );
  const gone = new Set<string>();
  for (const x of r.rows) {
    const id = x.path.split("/")[1] as string;
    if (now.has(id) || gone.has(id)) continue;
    // A block a deletion cleared, or a pending one hides, gives no status: the write had the field
    // all the same.
    if (x.status !== null && x.status !== "applied" && x.status !== "corroborated") continue;
    if (o.within !== undefined && x.span !== null && !reaches(JSON.parse(x.span), o.within))
      continue;
    gone.add(id);
  }
  if (gone.size === 0) return [];
  return [...(await droppedFieldNames(tx, o.slot, o.table, o.sv, gone)).values()].sort();
}

const reaches = (v: { from?: string; to?: string }, within: readonly Span[]): boolean =>
  within.some(
    (s) =>
      (s.to === null || v.from === undefined || v.from < s.to) &&
      (s.from === null || v.to === undefined || s.from < v.to),
  );

/**
 * The operation an awaiting item's proposal undoes (09 §5.8 `origin_event`; §5.6 `ops/<i>/revert`),
 * none when it is not an undo.
 */
export async function undoneByItem(tx: ReadTx, item: string): Promise<number | undefined> {
  const r = await tx.query<{ undo: unknown }>(
    `SELECT v.body::jsonb ->> 'undo_op' AS undo
     FROM log_events i
     JOIN ${READABLE_CONTENT} t ON t.seq = i.seq AND t.path = 'target' AND t.body IS NOT NULL
     JOIN log_events w ON w.seq = (t.body::jsonb ->> 'origin_event')::bigint
     JOIN ${READABLE_CONTENT} o ON o.seq = w.seq AND o.path = 'target' AND o.body IS NOT NULL
     JOIN ${READABLE_CONTENT} v ON v.seq = w.op AND v.body IS NOT NULL
       AND v.path = 'ops/' || coalesce(o.body::jsonb ->> 'op_index', '0') || '/revert'
     WHERE i.type = 'item.created' AND t.body::jsonb ->> 'item' = $1`,
    [item],
  );
  const undo = r.rows[0]?.undo;
  return undo === undefined || undo === null ? undefined : Number(undo);
}
