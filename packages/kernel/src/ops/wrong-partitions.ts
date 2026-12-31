// The derived partitions whose stored rows are not what their rule gives on the current base data
// (04-contract §17 `log.verify`, `values`): a value that differs, a row too many, a row missing.
// Releases before 0.6.2 left some when a log holding carried-out deletions was imported (#1635).
//
// Every stored derived table is evaluated whole, once, and compared partition by partition: the
// refresh of a write that names no group (derive/refresh.ts), of which nothing is appended. A
// derived table computed when read holds no rows and is not looked at; nor is a frozen slot.
// Reads only. A table whose rule fails on the data is named and the others checked: a wrong base row
// can be what makes it fail, and is put right without it.

import type {
  CompiledDerivedTable,
  CompiledSchema,
  PartitionId,
  Seq,
} from "@fluxvita/saveslot-contract-core";
import { type DerivedWrite, derivedWrites } from "../derive/index.ts";
import { RuleEvaluationError } from "../rules/index.ts";
import { derivedLayout } from "../rules/rsql/index.ts";
import type { ReadTx } from "../store/ports.ts";
import { orFailed } from "./or-failed.ts";

export interface WrongPartition {
  readonly table: string;
  /** Absent: a group never registered, so it has no ID. */
  readonly partition?: PartitionId;
  readonly groupKey: DerivedWrite["groupKey"];
  /** The fields that differ, with the value stored and the one the rule gives. */
  readonly changes: DerivedWrite["changes"];
  /** `extra`: the rule gives no such row; `missing`: the table has none. */
  readonly kind: "value" | "extra" | "missing";
}

export interface CheckedPartitions {
  /** By table, then partition. */
  readonly wrong: readonly WrongPartition[];
  /** The derived tables that could not be checked, by ID. */
  readonly unchecked: readonly string[];
}

/** The rule of a derived table failing on the data; any other error is a defect, and is thrown. */
export const ruleFailed = (e: unknown): boolean => e instanceof RuleEvaluationError;

/**
 * The wrong partitions of the slot whose current definition is `schema`. A table whose check fails
 * with an error `setAside` holds for is named and the others checked.
 */
export async function wrongPartitions(
  tx: ReadTx,
  schema: CompiledSchema,
  setAside: (e: unknown) => boolean = ruleFailed,
): Promise<CheckedPartitions> {
  const wrong: WrongPartition[] = [];
  const unchecked: string[] = [];
  for (const t of schema.tables) {
    if (t.kind !== "derived") continue;
    const r = await orFailed(tx, (part) => wrongIn(part, schema, t), setAside);
    if ("failed" in r) unchecked.push(t.id);
    else wrong.push(...r);
  }
  return { wrong, unchecked };
}

/** Those of one derived table; none of one computed when read. */
export async function wrongIn(
  tx: ReadTx,
  schema: CompiledSchema,
  t: CompiledDerivedTable,
): Promise<WrongPartition[]> {
  let n = 0;
  const writes = await derivedWrites({
    query: (sql, params) => tx.query<Record<string, unknown>>(sql, params as never),
    schema,
    // Every base table as changed, no group named: the derived table is recomputed whole.
    tables: new Set([t.id]),
    changes: schema.tables.flatMap((b) =>
      b.kind === "base" ? [{ table: b.id, row: "", fields: [] }] : [],
    ),
    // Nothing is appended: an ID no registered group has.
    newPartitionId: () => `p_unregistered_${n++}` as PartitionId,
    readPos: 0 as Seq,
  });
  return asStored(tx, t, writes);
}

/**
 * `writes` of `t`, not applied yet, as what they change of its stored rows. Whether a row is stored
 * is asked, not read off the changes: a stored row may hold nothing but nulls outside its key.
 */
export async function asStored(
  tx: ReadTx,
  t: CompiledDerivedTable,
  writes: readonly DerivedWrite[],
): Promise<WrongPartition[]> {
  if (writes.length === 0) return [];
  const l = derivedLayout(t);
  const ids = [writes.map((w) => w.target.partition)] as never;
  const among = async (sql: string) =>
    new Set((await tx.query<{ id: string }>(sql, ids)).rows.map((x) => x.id));
  const stored = await among(
    `SELECT ${l.partition} AS id FROM "${l.table}" WHERE ${l.partition} = ANY($1)`,
  );
  const registered = await among(
    "SELECT partition_id AS id FROM partitions WHERE partition_id = ANY($1)",
  );
  return writes.map((w) => {
    const { table, partition, emptied } = w.target;
    return {
      table,
      ...(registered.has(partition) ? { partition } : {}),
      groupKey: w.groupKey,
      changes: w.changes,
      kind: emptied ? "extra" : stored.has(partition) ? "value" : "missing",
    };
  });
}
