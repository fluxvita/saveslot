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

/** The wrong partitions of the slot whose current definition is `schema`. */
export async function wrongPartitions(
  tx: ReadTx,
  schema: CompiledSchema,
): Promise<CheckedPartitions> {
  const wrong: WrongPartition[] = [];
  const unchecked: string[] = [];
  for (const t of schema.tables) {
    if (t.kind !== "derived") continue;
    const r = await orFailed(tx, (part) => wrongIn(part, schema, t));
    if ("failed" in r) unchecked.push(t.id);
    else wrong.push(...r);
  }
  return { wrong, unchecked };
}

/** Those of one derived table; none of one computed when read. */
async function wrongIn(
  tx: ReadTx,
  schema: CompiledSchema,
  t: CompiledDerivedTable,
): Promise<WrongPartition[]> {
  const unregistered = new Set<PartitionId>();
  const writes = await derivedWrites({
    query: (sql, params) => tx.query<Record<string, unknown>>(sql, params as never),
    schema,
    // Every base table as changed, no group named: the derived table is recomputed whole.
    tables: new Set([t.id]),
    changes: schema.tables.flatMap((b) =>
      b.kind === "base" ? [{ table: b.id, row: "", fields: [] }] : [],
    ),
    // Nothing is appended: an ID that only tells a group not registered from the others.
    newPartitionId: () => {
      const id = `p_unregistered_${unregistered.size}` as PartitionId;
      unregistered.add(id);
      return id;
    },
    readPos: 0 as Seq,
  });
  // Whether a row is stored is asked, not read off the changes: a stored row may hold nothing but
  // nulls outside its key.
  if (writes.length === 0) return [];
  const l = derivedLayout(t);
  const r = await tx.query<{ id: string }>(
    `SELECT ${l.partition} AS id FROM "${l.table}" WHERE ${l.partition} = ANY($1)`,
    [writes.map((w) => w.target.partition)] as never,
  );
  const stored = new Set(r.rows.map((x) => x.id));
  return writes.map((w) => {
    const { table, partition, emptied } = w.target;
    return {
      table,
      ...(unregistered.has(partition) ? {} : { partition }),
      groupKey: w.groupKey,
      changes: w.changes,
      kind: emptied ? "extra" : stored.has(partition) ? "value" : "missing",
    };
  });
}
