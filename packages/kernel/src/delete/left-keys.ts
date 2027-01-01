// Group keys of derived tables that carried-out deletions left behind (#2137): a `key` block a
// deletion had to list by 09-event-format §5.7 «When a key block is listed in the position list»,
// and did not, since its version listed a key once only, by the first of overlapping deletions, and
// one that no longer held its mapping by its own read set alone.
//
// Each deletion carried out is judged again by that rule as of its confirmation, from what the log
// says: what it took away by the `fields/…` blocks of base writes its position list has; the
// deletions carried out and confirmed no later for condition 3; whether the block held its mapping
// then, by the later registrations and the version then in effect; whether the group had rows, by
// its last derived write up to the end of that operation. So whether a value still has a source is
// not asked (a key can be computed by the rule): a key found may have one, on a table judged as a
// whole. Then clearing it costs the mapping of a group with no rows, never a value. This version's
// own deletions list all of these, and nothing is found of them.
//
// Taken for granted: the confirmation's own derived writes said rightly whether the group had rows.
// One that left a row by mistake, emptied only later by values.repair, would hide its key. No way to
// such a log of an earlier version is known.
//
// Left out: a block a pending deletion lists, which that one clears; and the block that holds the
// mapping of a group that has rows now.
//
// Reads block addresses, and the bodies of `positions` and of derived writes' `target` only, never
// a key. Cost: one indexed probe when no deletion was carried out; otherwise the tombstoned
// deletions' lists, and the derived writes that have a `key` block there, with their partitions'.

import type { Seq } from "@fluxvita/saveslot-contract-core";
import { type SlotVersion, slotVersions } from "../apply/shapes.ts";
import type { ReadTx } from "../store/ports.ts";

export interface LeftKey {
  readonly seq: Seq;
  readonly path: "key";
  readonly slot: string;
  /** The first deletion carried out that had to list it, and its confirmation. */
  readonly deletion: string;
  readonly confirmed: Seq;
}

interface CarriedOut {
  readonly id: string;
  readonly slot: string;
  readonly confirmed: number;
  /** The first base write it took a contribution of, by table. */
  readonly taken: ReadonlyMap<string, number>;
}

/** The deletions by source carried out, in the order confirmed, with what each took away. */
async function carriedOut(tx: ReadTx): Promise<CarriedOut[]> {
  const r = await tx.query<{
    id: string;
    slot: string;
    confirmed_seq: unknown;
    table: string;
    first: unknown;
  }>(
    `SELECT d.id, c.slot, d.confirmed_seq, e.target_table AS "table", min(e.seq) AS first
     FROM deletions d
       JOIN log_events c ON c.seq = d.confirmed_seq
       JOIN log_content p ON p.seq = d.confirmed_seq AND p.path = 'positions' AND p.body IS NOT NULL
       CROSS JOIN LATERAL jsonb_array_elements(p.body::jsonb) x
       JOIN log_events e ON e.seq = (x ->> 'seq')::bigint AND e.type = 'write.base'
     WHERE d.state = 'executed' AND d.kind <> 'slot' AND x ->> 'path' LIKE 'fields/%'
     GROUP BY d.id, c.slot, d.confirmed_seq, e.target_table ORDER BY d.confirmed_seq`,
  );
  const out = new Map<string, CarriedOut & { taken: Map<string, number> }>();
  for (const x of r.rows) {
    const d = out.get(x.id) ?? {
      id: x.id,
      slot: x.slot,
      confirmed: Number(x.confirmed_seq),
      taken: new Map<string, number>(),
    };
    d.taken.set(x.table, Number(x.first));
    out.set(x.id, d);
  }
  return [...out.values()];
}

interface Registered {
  readonly seq: number;
  readonly slot: string;
  readonly table: string;
  readonly partition: string;
  readonly ruleVersion: number;
  /** `read_pos` by base table read. */
  readonly reads: ReadonlyMap<string, number>;
  /** Its `key` block is there and no pending deletion lists it. */
  readonly there: boolean;
  /** Its partition still has a mapping. */
  readonly mapped: boolean;
}

/** The derived writes that registered a partition of which some `key` block is there, in order. */
async function registrations(tx: ReadTx): Promise<Registered[]> {
  const r = await tx.query<{
    seq: unknown;
    slot: string;
    table: string;
    partition: string;
    rule_version: unknown;
    base: string;
    read_pos: unknown;
    there: boolean;
    mapped: boolean;
  }>(
    `WITH regs AS (
       SELECT d.derived_seq, d.partition_id, d.rule_version, d.base_table_id, d.read_pos,
         c.body IS NOT NULL AS body
       FROM derived_reads d JOIN log_content c ON c.seq = d.derived_seq AND c.path = 'key'
     ), live AS (SELECT DISTINCT partition_id FROM regs WHERE body)
     SELECT g.derived_seq AS seq, e.slot, pt.derived_table_id AS "table", g.partition_id AS partition,
       g.rule_version, g.base_table_id AS base, g.read_pos,
       g.body AND NOT EXISTS (SELECT 1 FROM pending_blocks p
                              WHERE p.seq = g.derived_seq AND p.path = 'key') AS there,
       pt.group_key IS NOT NULL AS mapped
     FROM regs g JOIN live USING (partition_id)
       JOIN partitions pt USING (partition_id)
       JOIN log_events e ON e.seq = g.derived_seq
     ORDER BY g.derived_seq`,
  );
  const out = new Map<number, Registered & { reads: Map<string, number> }>();
  for (const x of r.rows) {
    const seq = Number(x.seq);
    const g = out.get(seq) ?? {
      seq,
      slot: x.slot,
      table: x.table,
      partition: x.partition,
      ruleVersion: Number(x.rule_version),
      reads: new Map<string, number>(),
      there: x.there,
      mapped: x.mapped,
    };
    g.reads.set(x.base, Number(x.read_pos));
    out.set(seq, g);
  }
  return [...out.values()];
}

/** Of each of `partitions`, its derived writes in order: the operation, and whether it emptied it. */
async function writesOf(
  tx: ReadTx,
  partitions: readonly string[],
): Promise<Map<string, { readonly op: number; readonly emptied: boolean }[]>> {
  const out = new Map<string, { op: number; emptied: boolean }[]>();
  if (partitions.length === 0) return out;
  const r = await tx.query<{ partition: string; op: unknown; emptied: boolean }>(
    `SELECT DISTINCT e.seq, d.partition_id AS partition, e.op,
       (t.body::jsonb ->> 'emptied')::boolean AS emptied
     FROM derived_reads d JOIN log_events e ON e.seq = d.derived_seq
       JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
     WHERE d.partition_id = ANY($1) ORDER BY e.seq`,
    [partitions] as never,
  );
  for (const x of r.rows) {
    const of = out.get(x.partition) ?? [];
    of.push({ op: Number(x.op), emptied: x.emptied });
    out.set(x.partition, of);
  }
  return out;
}

/** The keys carried-out deletions left behind, over the whole log, as of now. */
export async function keysLeftBehind(tx: ReadTx): Promise<LeftKey[]> {
  const deletions = await carriedOut(tx);
  if (deletions.length === 0) return [];
  const registered = await registrations(tx);
  /** The seqs a partition was registered at, in order. */
  const of = new Map<string, number[]>();
  for (const g of registered) of.set(g.partition, [...(of.get(g.partition) ?? []), g.seq]);
  const versions = new Map<string, SlotVersion[]>();
  const writes = await writesOf(tx, [
    ...new Set(registered.flatMap((g) => (g.there ? [g.partition] : []))),
  ]);
  /** The rule version derived table `table` is stored with before `seq`, if it is. */
  const ruleAt = (slot: string, table: string, seq: number): number | undefined => {
    const v = (versions.get(slot) ?? []).filter((x) => x.switchedSeq < seq).at(-1);
    const t = v?.compiled.tables.find((x) => x.id === table);
    return t?.kind === "derived" ? t.rule.version : undefined;
  };
  const out: LeftKey[] = [];
  for (const g of registered) {
    if (!g.there) continue;
    if (!versions.has(g.slot)) versions.set(g.slot, await slotVersions(tx, g.slot));
    const later = (of.get(g.partition) ?? []).filter((s) => s > g.seq);
    /** Whether it held its partition's mapping, of a derived table stored, before `seq`. */
    const heldAt = (seq: number) =>
      !later.some((s) => s < seq) && ruleAt(g.slot, g.table, seq) === g.ruleVersion;
    const emptyAfter = (op: number) =>
      (writes.get(g.partition) ?? []).filter((w) => w.op <= op).at(-1)?.emptied === true;
    if (g.mapped && heldAt(Number.POSITIVE_INFINITY) && !emptyAfter(Number.POSITIVE_INFINITY))
      continue;
    // Condition 3, as of each deletion in turn: one confirmed by then took of its read set.
    let taken = false;
    for (const d of deletions) {
      if (d.slot !== g.slot) continue;
      for (const [table, readPos] of g.reads)
        if ((d.taken.get(table) ?? Number.POSITIVE_INFINITY) <= readPos) taken = true;
      if (!taken || d.confirmed < g.seq) continue;
      if (![...g.reads.keys()].some((t) => d.taken.has(t))) continue;
      if (heldAt(d.confirmed) && !emptyAfter(d.confirmed)) continue;
      out.push({
        seq: g.seq as Seq,
        path: "key",
        slot: g.slot,
        deletion: d.id,
        confirmed: d.confirmed as Seq,
      });
      break;
    }
  }
  return out;
}
