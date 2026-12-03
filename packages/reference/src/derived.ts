// Derived tables in the reference evaluator, for privacy deletion (03-data-model/03-deletion
// «由源数据派生出的内容», the row on group keys: "参考求值器照这一行实现"; 09-event-format §5.7
// `write.derived`). Three pure functions, each written from the specification's text, not from the
// kernel's code:
//
// - `groupsOf`: a rule of the simple form the comparison generates (rows of one base table grouped
//   by one field, a sum or a count of another), over the rows a base table holds;
// - `mappingsOf`: the mappings "group key → partition" the log's derived writes leave, and which
//   `key` block holds each: registered by a `key` block, held by the latest one; all of a table's
//   given up by a switch changing its rule, whose derived writes register again those with rows;
//   cleared when the
//   holding block is removed, kept while it is only pending (the grace period);
// - `derivedBlocksListed`: the derived blocks a deletion lists: the holding `key` block of each
//   partition it empties; and, for each derived write whose read set holds a contribution it takes
//   away (on a table it reads, at or before its `read_pos`), its `checksum`, and its `key` unless
//   that holds the partition's mapping.

import { canonicalize, type FieldValue, type JcsValue } from "@fluxvita/saveslot-contract-core";

/**
 * The simple rule: `SELECT <by>, sum(<of>) | count(<of>) FROM <table> [WHERE <field> > <above>]
 * GROUP BY <by>`.
 */
export interface SimpleRule {
  readonly by: string;
  readonly agg: "sum" | "count";
  readonly of: string;
  readonly where?: { readonly field: string; readonly above: number };
}

/** A group key's text: the JCS of its values, in key order (09 §5.7 `key`). */
export const keyText = (values: readonly FieldValue[]): string =>
  canonicalize(values as unknown as JcsValue);

/**
 * The rule's result over `rows` (each row's values by field, a row there and not revoked): group
 * key text → the aggregate as decimal text. A row without a value in `by` is in no group (SQL's
 * GROUP BY puts NULLs in one group; the generator never leaves it empty). A sum over integers.
 */
export function groupsOf(
  rule: SimpleRule,
  rows: Iterable<Readonly<Record<string, FieldValue | null | undefined>>>,
): Map<string, string> {
  const totals = new Map<string, bigint>();
  for (const r of rows) {
    const by = r[rule.by];
    if (by === null || by === undefined) continue;
    if (rule.where !== undefined) {
      const w = r[rule.where.field];
      // SQL: a comparison with NULL is not true, so the row is not kept.
      if (w === null || w === undefined || !(Number(w) > rule.where.above)) continue;
    }
    const k = keyText([by]);
    const v = r[rule.of];
    const add =
      rule.agg === "count"
        ? v === null || v === undefined
          ? 0n
          : 1n
        : v === null || v === undefined
          ? 0n
          : BigInt(String(v));
    totals.set(k, (totals.get(k) ?? 0n) + add);
  }
  return new Map([...totals].map(([k, v]) => [k, v.toString()]));
}

/** A `write.derived` as the log holds it. */
export interface DerivedEntry {
  readonly seq: number;
  /** Its operation (the head event's seq). */
  readonly op: number;
  readonly table: string;
  readonly partition: string;
  /** The key block's values as JCS, when the write has a `key` block. */
  readonly key?: string;
  readonly emptied: boolean;
}

/**
 * A `schema.switched` that changed the rule of `tables` (derived tables): every mapping they held is
 * given up (§5.7: "原有的映射全部不再被持有"), whether or not the switch has a derived write there.
 */
export interface SwitchEntry {
  readonly seq: number;
  readonly switched: readonly string[];
}

/** A partition's mapping: its key, and the `write.derived` whose `key` block holds it. */
export interface Mapping {
  readonly key: string;
  readonly holder: number;
}

/**
 * The mappings the log's derived writes leave (`entries`, in log order), by table then partition.
 * `removed`: the `key` blocks removed (`<seq>` of their write): a mapping whose holder is removed is
 * cleared. A block only pending is not removed: the mapping stays, and a write with rows again
 * registers it anew (its own `key`).
 */
export function mappingsOf(
  entries: readonly (DerivedEntry | SwitchEntry)[],
  removed: ReadonlySet<number> = new Set(),
): Map<string, Map<string, Mapping>> {
  const out = new Map<string, Map<string, Mapping>>();
  const tableOf = (id: string) => {
    let t = out.get(id);
    if (t === undefined) {
      t = new Map();
      out.set(id, t);
    }
    return t;
  };
  for (const e of [...entries].sort((a, b) => a.seq - b.seq)) {
    // A switch gives up every mapping of the tables whose rule it changes; the derived writes after
    // it in its operation register again those with rows.
    if ("switched" in e) {
      for (const id of e.switched) tableOf(id).clear();
      continue;
    }
    if (e.key !== undefined) tableOf(e.table).set(e.partition, { key: e.key, holder: e.seq });
  }
  for (const t of out.values()) {
    for (const [p, m] of t) if (removed.has(m.holder)) t.delete(p);
  }
  return out;
}

/** A derived write as a deletion considers it: what it read, and which blocks it still has. */
export interface DerivedWritten {
  readonly seq: number;
  readonly table: string;
  readonly partition: string;
  readonly readPos: number;
  /** The base tables it read (`target.reads`). */
  readonly reads: readonly string[];
  /** Whether its `key` / `checksum` block is there (present or pending, not removed). */
  readonly hasKey: boolean;
  readonly hasChecksum: boolean;
}

/**
 * The derived blocks a deletion lists, as `<seq> <path>`. `takenAway`: the base write events whose
 * contributions it takes away, with their table; `holders`: each partition's holding `key` block
 * (`mappingsOf` before the deletion); `emptied`: the partitions it empties.
 */
export function derivedBlocksListed(input: {
  readonly writes: readonly DerivedWritten[];
  readonly takenAway: readonly { readonly table: string; readonly seq: number }[];
  readonly holders: ReadonlyMap<string, number>;
  readonly emptied: readonly string[];
}): Set<string> {
  const out = new Set<string>();
  const bySeq = new Map(input.writes.map((w) => [w.seq, w]));
  for (const p of input.emptied) {
    const h = input.holders.get(p);
    if (h !== undefined && bySeq.get(h)?.hasKey === true) out.add(`${h} key`);
  }
  for (const w of input.writes) {
    const reached = input.takenAway.some((c) => w.reads.includes(c.table) && c.seq <= w.readPos);
    if (!reached) continue;
    if (w.hasChecksum) out.add(`${w.seq} checksum`);
    if (w.hasKey && input.holders.get(w.partition) !== w.seq) out.add(`${w.seq} key`);
  }
  return out;
}
