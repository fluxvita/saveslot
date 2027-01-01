// The derived writes of a deletion's confirmation, and of its cancellation (03-data-model/
// 03-deletion «How the result lands in the log»; 09-event-format §4.4, §5.7): appended in the same operation after
// its other events, one for every derived partition an affected row falls in before or after, its
// result changed or not. They are what brings a replay from nothing, once the tombstones are
// applied, back to the derived tables as they are live.
//
// `refreshDerivedAround` is the one entry both use: it reads the groups the affected rows are in
// before, lets the caller append and apply its own events, then refreshes the derived tables those
// rows reach on the state they left and appends the derived writes to that operation. One that reads
// a field a schema switch filled is computed whole: before 0.7.3 the switch left it as it was, with
// what it holds under groups the rows are no longer in. A rule that fails on the data refuses a
// deletion asked for; a cancellation, and a deletion a restore makes up, are never stopped by it:
// the table is then computed group by group, and a group the rule fails on emptied.

import type {
  CompiledDerivedTable,
  CompiledSchema,
  FieldValue,
  PartitionId,
  PrincipalId,
  Seq,
  TableId,
} from "@fluxvita/saveslot-contract-core";
import { applyEvents, eventsOf } from "../apply/index.ts";
import { slotVersions } from "../apply/shapes.ts";
import {
  type Attempt,
  type BaseChange,
  type DerivedWrite,
  derivedWrites,
  memberKeys,
} from "../derive/index.ts";
import type { BlockAddress } from "../judge/index.ts";
import { contributionKey } from "../judge/model.ts";
import type { BaseCitations } from "../judge/taken.ts";
import { continueOperation, type NewEvent, type PreparedOperation } from "../log/index.ts";
import type { RecomputedPartition } from "../rules/index.ts";
import { derivedLayout } from "../rules/rsql/index.ts";
import type { ReadTx, Tx } from "../store/ports.ts";
import { WriteError } from "../write/errors.ts";
import { readsFilled } from "./filled-rows.ts";
import { orFailed } from "./or-failed.ts";
import { ruleFailed } from "./wrong-partitions.ts";

/** A row a deletion (or its cancellation) affects, by its table's ID. */
export interface AffectedRow {
  readonly table: TableId;
  readonly row: string;
}

export interface DerivedAround {
  /** The last of the operation's events: the caller's, or the derived writes after them. */
  readonly last: PreparedOperation;
  /** The derived writes appended, in order; none when no derived table reads an affected row. */
  readonly derived: readonly DerivedWrite[];
  /**
   * The derived tables, by ID, whose rule failed on the data and that were brought as near as they
   * could be (`failWhole` false): `values.repair` puts them right once the rule no longer fails.
   */
  readonly behind: readonly TableId[];
}

/** Told of the derived tables a deletion or a cancellation went on without computing in full. */
export type DerivedBehindListener = (x: {
  readonly slot: string;
  readonly tables: readonly string[];
}) => void;

/** Whether a stored derived table of `schema` reads one of `tables`. */
export function derivedReads(schema: CompiledSchema, tables: Iterable<string>): boolean {
  const read = new Set(tables);
  return schema.tables.some(
    (t) => t.kind === "derived" && t.rule.depends_on.some((d) => read.has(d.table)),
  );
}

/** A rule failing on the data refuses the deletion (`rule_eval_failed`), saying of which table. */
function refusedByRule(t: CompiledDerivedTable): WriteError {
  return new WriteError(
    "validation_failed",
    `the rule of derived table ${t.name} fails on the data, so what is deleted could stay in it: correct the values it fails on, those of one group in one write, or change the rule, then delete`,
    {
      reason: "write",
      details: [{ table: t.name, code: "rule_eval_failed", sql_reason: "runtime" }],
    },
  );
}

/**
 * Appends the caller's events (`append`, which appends and applies them, the operation's first
 * part, and returns it), then the derived writes for the partitions `rows` fall in before and after,
 * every one of them (09 §5.7 "删除确认与撤回删除里……结果没变也有"), in the same operation, applied.
 * `schema`: the slot's current definition. No derived table reading an affected row's table: only
 * the caller's events.
 */
export async function refreshDerivedAround(
  tx: Tx,
  input: {
    readonly schema: CompiledSchema;
    readonly rows: readonly AffectedRow[];
    readonly actor: PrincipalId;
    readonly newPartitionId: () => PartitionId;
    /**
     * Where a rule fails on the data: fail, so that nothing deleted stays in a group not computed;
     * otherwise (a cancellation, a deletion a restore makes up, neither of which may be stopped by
     * it) compute group by group, and empty each group the rule fails on.
     */
    readonly failWhole: boolean;
  },
  append: () => Promise<PreparedOperation>,
): Promise<DerivedAround> {
  const changes: BaseChange[] = input.rows.map((r) => ({ table: r.table, row: r.row, fields: [] }));
  if (
    changes.length === 0 ||
    !derivedReads(
      input.schema,
      input.rows.map((r) => r.table),
    )
  ) {
    return { last: await append(), derived: [], behind: [] };
  }
  const query = async (sql: string, params: readonly unknown[]) =>
    tx.query<Record<string, unknown>>(sql, params as never);
  // `part`, a derived table's; undefined where its rule fails on the data and it may not stop this.
  const attempt = async <R>(t: CompiledDerivedTable, part: () => Promise<R>) => {
    if (!input.failWhole) {
      const r = await orFailed(tx, async () => ({ is: await part() }), ruleFailed);
      return "failed" in r ? undefined : r.is;
    }
    try {
      return await part();
    } catch (e) {
      if (ruleFailed(e)) throw refusedByRule(t);
      throw e;
    }
  };
  const tables = input.schema.tables.filter((t) => t.kind === "derived");
  // The groups the rows are in before: read before the caller's events are applied. A table without
  // them is computed whole.
  const before = new Map<TableId, ReadonlyMap<string, readonly FieldValue[]>>();
  for (const t of tables) {
    const keys = await attempt(t, () =>
      memberKeys({ query, schema: input.schema, changes, tables: new Set([t.id]) }),
    );
    for (const [id, x] of keys ?? []) before.set(id, x);
  }
  const appended = await append();
  const whole = readsFilled(
    input.schema,
    await slotVersions(tx, input.schema.slot),
    new Set(input.rows.map((r) => r.table)),
  );
  const recomputed = new Map<PartitionId, RecomputedPartition>();
  const derived: DerivedWrite[] = [];
  const behind: TableId[] = [];
  for (const t of tables) {
    const compute = async (alone?: Attempt) => {
      const of = new Map<PartitionId, RecomputedPartition>();
      const writes = await derivedWrites({
        query,
        schema: input.schema,
        changes,
        before,
        newPartitionId: input.newPartitionId,
        readPos: appended.events.at(-1)?.seq as Seq,
        recomputed: of,
        everyPartition: true,
        whole,
        tables: new Set([t.id]),
        ...(alone !== undefined ? { alone } : {}),
      });
      return { writes, of };
    };
    let r = await attempt(t, () => compute());
    if (r === undefined) {
      behind.push(t.id);
      r = await compute((part) => attempt(t, part));
    }
    derived.push(...r.writes);
    for (const [id, x] of r.of) recomputed.set(id, x);
  }
  if (derived.length === 0) return { last: appended, derived, behind };
  const more = await continueOperation(
    tx,
    appended,
    derived.map(
      (w): NewEvent => ({
        type: "write.derived",
        slot: input.schema.slot,
        blocks: {
          target: w.target as never,
          ...(w.key !== undefined ? { key: w.key as never } : {}),
          ...(w.checksum !== undefined ? { checksum: w.checksum as never } : {}),
        },
      }),
    ),
  );
  await applyEvents(tx, eventsOf(more), { recomputed });
  return { last: more, derived, behind };
}

/** What a deletion lists of the derived writes, and the groups whose key it clears. */
export interface DerivedListed {
  readonly positions: readonly BlockAddress[];
  /**
   * The partitions whose holding `key` block it lists (the mapping cleared with the deletion), by
   * their derived table: the preview's `group_keys_cleared`.
   */
  readonly cleared: readonly { readonly table: string; readonly partition: PartitionId }[];
}

/**
 * The derived blocks a deletion lists (09 §5.7 «When a key block is listed in the position list», `checksum`):
 * - the `checksum` of each `write.derived` whose read set holds a contribution taken away (a deleted
 *   contribution on a table it reads, at or before its `read_pos`);
 * - each `key` block there of a write (2) that reads a table the deletion takes away a contribution
 *   on, at any position, and (3) whose own read set holds a contribution taken away, by it or by an
 *   earlier deletion not withdrawn. Of the block holding its partition's mapping, of a derived table
 *   still stored, also (1) that the group has no rows after the deletion, emptied by it or empty
 *   before it. Of any other (a later registration or a switch superseded it, or its table is
 *   dropped) the group is not asked about: those that registered it may have gone while it still
 *   held the mapping of a group with rows, and the last source of its value come after its `read_pos`.
 * Each deletion judges this on its own: a block another pending deletion lists is listed (§3.5 rule
 * 1), so that either may be cancelled. A block removed already is not. Read before the deletion is
 * appended (its trial rolled back): none of its own derived writes are here. `refreshed`: the partitions its
 * derived writes are for, and whether each is emptied by it.
 */
export async function derivedPositions(
  tx: ReadTx,
  input: {
    readonly bases: readonly BaseCitations[];
    readonly deleted: ReadonlySet<string>;
    readonly refreshed: readonly { readonly partition: PartitionId; readonly emptied: boolean }[];
    /** The derived tables the slot's current version stores (not computed at read time). */
    readonly current: readonly CompiledDerivedTable[];
  },
): Promise<DerivedListed> {
  // The earliest contribution taken away on each base table.
  const earliest = new Map<string, number>();
  for (const b of input.bases) {
    if (!b.targets.some((t) => input.deleted.has(contributionKey(b.event, t)))) continue;
    const was = earliest.get(b.table);
    if (was === undefined || b.event < was) earliest.set(b.table, b.event);
  }
  const reached = new Map<number, PartitionId>();
  for (const [table, seq] of earliest) {
    const r = await tx.query<{ derived_seq: unknown; partition_id: string }>(
      "SELECT DISTINCT derived_seq, partition_id FROM derived_reads WHERE base_table_id = $1 AND read_pos >= $2",
      [table, seq],
    );
    for (const x of r.rows) reached.set(Number(x.derived_seq), x.partition_id as PartitionId);
  }
  // The groups with no rows after the deletion (condition 1): those it empties, and those of a
  // current derived table reading a table it takes from that have a mapping and no row now, unless
  // its derived writes give them one.
  const refreshed = new Map(input.refreshed.map((w) => [w.partition, w.emptied]));
  const empty = new Set(input.refreshed.flatMap((w) => (w.emptied ? [w.partition] : [])));
  for (const t of input.current) {
    if (!t.rule.depends_on.some((d) => earliest.has(d.table))) continue;
    const l = derivedLayout(t);
    const r = await tx.query<{ partition_id: string }>(
      `SELECT pt.partition_id FROM partitions pt
       WHERE pt.derived_table_id = $1 AND pt.group_key IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM "${l.table}" d WHERE d.${l.partition} = pt.partition_id)`,
      [t.id],
    );
    for (const x of r.rows) {
      const p = x.partition_id as PartitionId;
      if (refreshed.get(p) !== false) empty.add(p);
    }
  }
  const keys = await keysReading(tx, [...earliest.keys()]);
  const partitions = [...new Set(keys.map((k) => k.partition))];
  // Each partition's holder: its latest `write.derived` with a `key` block, while the partition has
  // a mapping (a switch gives up those of a group its new rule has no rows for: §5.7 "新规则下没有
  // 行的分区不再有映射"; a mapping cleared at expiry has none).
  const holders = new Map<PartitionId, number>();
  const tableOf = new Map<PartitionId, string>();
  // The partitions whose derived table the current version no longer stores (the draft dropped
  // it): their mappings stay in `partitions` until their blocks are removed, and no write of the
  // current version registers them again.
  const stored = new Set(input.current.map((t) => t.id as string));
  const gone = new Set<PartitionId>();
  if (partitions.length > 0) {
    const h = await tx.query<{ partition_id: string; derived_seq: unknown; table_id: string }>(
      `SELECT DISTINCT ON (d.partition_id) d.partition_id, d.derived_seq, pt.derived_table_id AS table_id
       FROM derived_reads d JOIN log_content c ON c.seq = d.derived_seq AND c.path = 'key'
       JOIN partitions pt ON pt.partition_id = d.partition_id AND pt.group_key IS NOT NULL
       WHERE d.partition_id = ANY($1)
       ORDER BY d.partition_id, d.derived_seq DESC`,
      [partitions] as never,
    );
    for (const x of h.rows) {
      holders.set(x.partition_id as PartitionId, Number(x.derived_seq));
      tableOf.set(x.partition_id as PartitionId, x.table_id);
      if (!stored.has(x.table_id)) gone.add(x.partition_id as PartitionId);
    }
  }
  const candidates = new Map<string, BlockAddress>();
  const add = (seq: number, path: string) =>
    candidates.set(`${seq} ${path}`, { seq: seq as Seq, path } as BlockAddress);
  for (const seq of reached.keys()) add(seq, "checksum");
  // The `key` blocks there of the writes that read a table it takes away from (condition 2, at any
  // position), and of those the ones whose own read set holds a contribution taken away (condition
  // 3), by it (`reached`) or by an earlier deletion not withdrawn (`readsTakenEarlier`, read off the
  // write's read set itself, not off its `checksum`: one written after that deletion was never
  // reached by it). One registered from rows no deletion takes away is not listed.
  const asked = keys.filter(
    (k) => holders.get(k.partition) !== k.seq || gone.has(k.partition) || empty.has(k.partition),
  );
  const takenEarlier = await readsTakenEarlier(
    tx,
    asked.flatMap((k) => (reached.has(k.seq) ? [] : [k.seq])),
  );
  const clears = new Map<number, PartitionId>();
  for (const { seq, partition } of asked) {
    if (!reached.has(seq) && !takenEarlier.has(seq)) continue;
    add(seq, "key");
    if (holders.get(partition) === seq && !gone.has(partition)) clears.set(seq, partition);
  }
  if (candidates.size === 0) return { positions: [], cleared: [] };
  // Only the blocks there and not removed, one event at a time (few: the derived writes reached).
  const present = new Set<string>();
  for (const seq of new Set([...candidates.values()].map((c) => c.seq))) {
    const there = await tx.query<{ path: string }>(
      `SELECT path FROM log_content WHERE seq = $1 AND path IN ('key', 'checksum')
         AND removed_by IS NULL AND placeholder_of IS NULL`,
      [seq],
    );
    for (const x of there.rows) present.add(`${seq} ${x.path}`);
  }
  return {
    positions: [...candidates.entries()].filter(([k]) => present.has(k)).map(([, v]) => v),
    cleared: [...clears]
      .filter(([holder]) => present.has(`${holder} key`))
      .map(([, partition]) => ({ table: tableOf.get(partition) as string, partition })),
  };
}

/** The derived writes that read one of `tables` (any `read_pos`) and whose `key` block is there. */
async function keysReading(
  tx: ReadTx,
  tables: readonly string[],
): Promise<{ readonly seq: number; readonly partition: PartitionId }[]> {
  if (tables.length === 0) return [];
  const r = await tx.query<{ seq: unknown; partition_id: string }>(
    `SELECT DISTINCT d.derived_seq AS seq, d.partition_id FROM derived_reads d
     JOIN log_content c ON c.seq = d.derived_seq AND c.path = 'key'
       AND c.removed_by IS NULL AND c.placeholder_of IS NULL
     WHERE d.base_table_id = ANY($1) ORDER BY 1`,
    [tables] as never,
  );
  return r.rows.map((x) => ({
    seq: Number(x.seq),
    partition: x.partition_id as PartitionId,
  }));
}

/**
 * Of the derived writes `seqs`, those whose read set holds a contribution a deletion not withdrawn
 * took away: on a base table the write reads (`derived_reads`), a `write.base` at or before its
 * `read_pos` with a contribution block listed by a deletion still pending or removed: a field
 * item's (`fields/…`), or an interval's (`span/…`), an existence interval's included (a deletion
 * that takes only an interval revoke's interval source lists its `span/existence/<k>` and no
 * `fields/…` block) (09 §5.7: "它自己的读集里有贡献被删除", the deletion this one or an earlier one;
 * judged by table and position, not by group). A `span/…` block a deletion lists only to restate
 * it counts too: it lists more, never less.
 *
 * Driven by the blocks taken, not by the base writes: the pending ones from `pending_blocks`, the
 * removed ones from the `positions` of the tombstones (`deletion.executed`, by `log_events`' type index;
 * every removed block is listed by the tombstone that removed it, 09 §3.2), each joined to its
 * event by key; per base table the earliest `write.base` with one, compared with each read's
 * `read_pos`. One query for all of them; it reads block addresses only, never a body but the
 * tombstones' `positions`. Its cost grows with the blocks pending and the positions the tombstones
 * list, not with the content of the store.
 */
async function readsTakenEarlier(tx: ReadTx, seqs: readonly number[]): Promise<Set<number>> {
  if (seqs.length === 0) return new Set();
  const r = await tx.query<{ derived_seq: unknown }>(
    `WITH reads AS (
       SELECT derived_seq, base_table_id, read_pos FROM derived_reads WHERE derived_seq = ANY($1)
     ), taken AS (
       SELECT p.seq FROM pending_blocks p
       WHERE p.path LIKE 'fields/%' OR p.path LIKE 'span/%'
       UNION
       SELECT (x ->> 'seq')::bigint FROM log_events t
         JOIN log_content tc ON tc.seq = t.seq AND tc.path = 'positions' AND tc.body IS NOT NULL
         CROSS JOIN LATERAL jsonb_array_elements(tc.body::jsonb) x
       WHERE t.type = 'deletion.executed'
         AND (x ->> 'path' LIKE 'fields/%' OR x ->> 'path' LIKE 'span/%')
     ), earliest AS (
       SELECT e.target_table, min(e.seq) AS seq FROM taken
         JOIN log_events e ON e.seq = taken.seq AND e.type = 'write.base'
       WHERE e.target_table IN (SELECT base_table_id FROM reads)
       GROUP BY e.target_table
     )
     SELECT DISTINCT d.derived_seq FROM reads d
       JOIN earliest m ON m.target_table = d.base_table_id AND m.seq <= d.read_pos`,
    [seqs] as never,
  );
  return new Set(r.rows.map((x) => Number(x.derived_seq)));
}

/**
 * Of the derived writes `seqs`, whose `key` block is there, those whose key the deletions this log
 * has had to clear, as `derivedPositions` judges it for a deletion made now (09 §5.7): the write's
 * own read set holds a contribution taken away, and, for the block holding the mapping of a
 * partition of a derived table still stored, the group has no rows. The key of a group with rows,
 * or of one no deletion took a contribution from, is the log's as it should be.
 */
export async function keysDue(tx: ReadTx, seqs: readonly number[]): Promise<Set<number>> {
  const taken = [...(await readsTakenEarlier(tx, seqs))];
  const due = new Set(taken);
  if (taken.length === 0) return due;
  const held = await tx.query<{
    seq: unknown;
    partition_id: string;
    table_id: string;
    slot: string;
  }>(
    `SELECT DISTINCT d.derived_seq AS seq, d.partition_id, pt.derived_table_id AS table_id, e.slot
     FROM derived_reads d JOIN log_events e ON e.seq = d.derived_seq
     JOIN partitions pt ON pt.partition_id = d.partition_id AND pt.group_key IS NOT NULL
     WHERE d.derived_seq = ANY($1) AND NOT EXISTS (
       SELECT 1 FROM derived_reads l JOIN log_content c ON c.seq = l.derived_seq AND c.path = 'key'
       WHERE l.partition_id = d.partition_id AND l.derived_seq > d.derived_seq)`,
    [taken] as never,
  );
  for (const h of held.rows) {
    const t = (await slotVersions(tx, h.slot))
      .at(-1)
      ?.compiled.tables.find((x) => x.kind === "derived" && x.id === h.table_id);
    if (t === undefined) continue;
    const l = derivedLayout(t as CompiledDerivedTable);
    const r = await tx.query(`SELECT 1 FROM "${l.table}" WHERE ${l.partition} = $1 LIMIT 1`, [
      h.partition_id,
    ]);
    if (r.rows.length > 0) due.delete(Number(h.seq));
  }
  return due;
}
