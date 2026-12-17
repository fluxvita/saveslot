// Derived tables in the reference evaluator, for privacy deletion (03-data-model/03-deletion
// «Content derived from source data», the row on group keys: "参考求值器照这一行实现"; 09-event-format §5.7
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
//   partition with no rows after it (emptied by it or empty before it), when it takes away a
//   contribution on a table the holder reads and the holder's read set holds one taken away, unless
//   a deletion not withdrawn lists it already; and, for each derived write whose read set holds a
//   contribution it takes away (on a table it reads, at or before its `read_pos`), its `checksum`,
//   and its `key` unless that holds the partition's mapping;
// - `keysListedNow`: the `key` blocks deletions not withdrawn list, at the end of the entries.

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
  /** Its operation: the derived writes of that operation follow it. */
  readonly op: number;
  readonly switched: readonly string[];
}

/** A `deletion.confirmed`, with the `key` blocks it lists (their writes' seq). */
export interface DeletionEntry {
  readonly seq: number;
  readonly keysListed: ReadonlySet<number>;
}

/**
 * A `deletion.cancelled`, with the `key` blocks the deletion it cancels listed (their writes' seq):
 * those are pending no more, unless another pending deletion lists them too.
 */
export interface CancellationEntry {
  readonly seq: number;
  readonly keysReleased: ReadonlySet<number>;
}

/** An entry of the log as the derived reference reads it. */
export type DerivedLogEntry = DerivedEntry | SwitchEntry | DeletionEntry | CancellationEntry;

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
  entries: readonly DerivedLogEntry[],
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
    if ("keysListed" in e || "keysReleased" in e) continue;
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
 * The derived blocks a deletion lists, as `<seq> <path>`, read off 09 §5.7 and 03-deletion
 * «Content derived from source data» sentence by sentence:
 *
 * - `checksum`: "读集里有贡献被删除时列入" (§5.7 `checksum`): the write read, on a table in `reads`
 *   at or before `read_pos`, a contribution taken away;
 * - a `key` not holding its partition's mapping: "与同一条 `write.derived` 的 `checksum` 同时列入";
 * - the `key` holding it: "由同时满足下面三条的第一次删除列入；已被一次未撤回的删除列入的，不再
 *   列入" (`keysListed`) — the 03-deletion row's "持有它的那一次的来源被删除、且分组已没有行时清除：
 *   分组是这次删除拿空的，或者之前已因撤销、改写或更早的删除空了，都算":
 *   1. "这次删除之后分组没有行" (`empty`: emptied by it, or empty before it);
 *   2. "这次删除拿走了 `reads` 里某张表上的一份贡献，不论在 `read_pos` 之前还是之后";
 *   3. "它自己的读集（`reads` 里的表上、`read_pos` 及之前）里有贡献被删除：可以是这次删除的，也
 *      可以是更早一次未撤回的删除的" (`takenEarlier`);
 *   conditions 2 and 3 judged by table and `read_pos`, not by group ("按表一级判断，可能多列"): a
 *   contribution in another group still lists it;
 * - a dropped derived table's `key`, holding or not: "与 `checksum` 同时列入" (nothing registers its
 *   partitions again).
 *
 * `takenAway`: the base write events whose contributions the deletion takes away, with their table;
 * `takenEarlier`: those earlier deletions not withdrawn took away;
 * `holders`: each partition's holding `key` block (`mappingsOf` before the deletion); `empty`: the
 * partitions with no rows after it; `keysListed`: the `key` blocks deletions not withdrawn list
 * before it (`keysListedNow`); `current`: the derived tables the current version stores.
 */
export function derivedBlocksListed(input: {
  readonly writes: readonly DerivedWritten[];
  readonly takenAway: readonly { readonly table: string; readonly seq: number }[];
  readonly takenEarlier?: readonly { readonly table: string; readonly seq: number }[];
  readonly holders: ReadonlyMap<string, number>;
  readonly empty: readonly string[];
  readonly keysListed?: ReadonlySet<number>;
  readonly current: ReadonlySet<string>;
}): Set<string> {
  const reads =
    (taken: readonly { readonly table: string; readonly seq: number }[]) => (w: DerivedWritten) =>
      taken.some((c) => w.reads.includes(c.table) && c.seq <= w.readPos);
  const readsTakenAway = reads(input.takenAway);
  const readsTakenEarlier = reads(input.takenEarlier ?? []);
  const takesFromReads = (w: DerivedWritten) =>
    input.takenAway.some((c) => w.reads.includes(c.table));
  const holds = (w: DerivedWritten) => input.holders.get(w.partition) === w.seq;
  const empty = new Set(input.empty);
  const out = new Set<string>();
  for (const w of input.writes) {
    const reached = readsTakenAway(w);
    if (w.hasChecksum && reached) out.add(`${w.seq} checksum`);
    if (!w.hasKey) continue;
    const dropped = !input.current.has(w.table);
    if (holds(w) && !dropped) {
      if (
        empty.has(w.partition) &&
        takesFromReads(w) &&
        (reached || readsTakenEarlier(w)) &&
        !(input.keysListed?.has(w.seq) ?? false)
      )
        out.add(`${w.seq} key`);
    } else if (reached) out.add(`${w.seq} key`);
  }
  return out;
}

/**
 * The `key` blocks deletions not withdrawn list after `entries` (by their write's seq): each
 * deletion's `keysListed`, less what a cancellation released.
 */
export function keysListedNow(entries: readonly DerivedLogEntry[]): Set<number> {
  const listedBy = new Map<number, number>();
  for (const e of [...entries].sort((a, b) => a.seq - b.seq)) {
    if ("keysListed" in e)
      for (const k of e.keysListed) listedBy.set(k, (listedBy.get(k) ?? 0) + 1);
    if ("keysReleased" in e)
      for (const k of e.keysReleased) listedBy.set(k, (listedBy.get(k) ?? 0) - 1);
  }
  return new Set([...listedBy].filter(([, n]) => n > 0).map(([k]) => k));
}

/**
 * Whether each derived write is due a `key` block (09 §5.7 "key 只在三种情况下有"): its partition
 * appears for the first time; the `key` block holding its partition's mapping is listed by a
 * deletion still pending (not cancelled) and the group has rows again; its operation holds a
 * `schema.switched`. A write that empties its partition has no `key`. By write seq.
 */
export function keysDue(entries: readonly DerivedLogEntry[]): Map<number, boolean> {
  const out = new Map<number, boolean>();
  const seen = new Set<string>();
  const holder = new Map<string, number>();
  /** How many pending deletions list each `key` block (by its write's seq). */
  const listedBy = new Map<number, number>();
  const listed = { has: (k: number) => (listedBy.get(k) ?? 0) > 0 };
  const switchOps = new Set<number>();
  for (const e of [...entries].sort((a, b) => a.seq - b.seq)) {
    if ("keysListed" in e) {
      for (const k of e.keysListed) listedBy.set(k, (listedBy.get(k) ?? 0) + 1);
      continue;
    }
    if ("keysReleased" in e) {
      for (const k of e.keysReleased) listedBy.set(k, (listedBy.get(k) ?? 0) - 1);
      continue;
    }
    if ("switched" in e) {
      switchOps.add(e.op);
      continue;
    }
    const due =
      !e.emptied &&
      (!seen.has(e.partition) ||
        switchOps.has(e.op) ||
        (holder.has(e.partition) && listed.has(holder.get(e.partition) as number)));
    out.set(e.seq, due);
    seen.add(e.partition);
    if (e.key !== undefined) holder.set(e.partition, e.seq);
  }
  return out;
}
