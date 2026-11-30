// Appending an operation and refreshing derived tables in its transaction (docs/zh-CN/spec/
// 09-event-format.md §4.2 step 6; 06-derived.md «刷新范围与写入准入»; K5): the step `write`,
// the writes `resolve` triggers and `undo` share.
//
// The operation's events are appended and applied; derive computes the derived writes of its base
// changes on the state they left; when there are any, they are appended to the same operation
// (log continuation: same `op`, same `at`) and only they are applied in turn. No derived write: no
// continuation, nothing applied twice. Apply of those derived writes takes each partition as
// derive recomputed it: nothing between the two changes what a rule reads (only base tables; the
// continuation appends to the log, and a derived write changes derived tables and their
// registrations), so recomputing it again would read the same rows.
//
// A rule evaluation that fails on the data (a result out of range, a database data error such as
// a 64-bit overflow) fails the whole write: `validation_failed` with `rule_eval_failed`, nothing
// kept (the caller's transaction rolls back).

import type {
  CompiledBaseTable,
  CompiledSchema,
  FieldId,
  PartitionId,
  PrincipalId,
  Seq,
  TableId,
} from "@fluxvita/saveslot-contract-core";
import { applyEvents, eventsOf } from "../apply/index.ts";
import {
  type BaseChange,
  type DerivedWrite,
  derivedWrites,
  fillWrites,
  memberKeys,
} from "../derive/index.ts";
import {
  appendOperation,
  continueOperation,
  type NewEvent,
  type PreparedOperation,
} from "../log/index.ts";
import { type RecomputedPartition, RuleEvaluationError } from "../rules/index.ts";
import type { Tx } from "../store/ports.ts";
import { detectPremises } from "./detect-premises.ts";
import { WriteError } from "./errors.ts";

/** The base changes of an operation's events: each `write.base`'s table, row and fields written. */
export function baseChanges(events: readonly NewEvent[]): BaseChange[] {
  const out: BaseChange[] = [];
  for (const e of events) {
    if (e.type !== "write.base") continue;
    const t = e.blocks["target"] as { table: TableId; row?: string; entity?: string };
    const fields = new Set<FieldId>();
    for (const path of Object.keys(e.blocks)) {
      const m = /^fields\/(f[1-9][0-9]*)\//.exec(path);
      if (m !== null) fields.add(m[1] as FieldId);
    }
    // A change of the row's existence alone (a revoke, its undoing) has no field: still a change.
    out.push({ table: t.table, row: (t.row ?? t.entity) as string, fields: [...fields] });
  }
  return out;
}

export interface DeriveStepInput {
  readonly actor: PrincipalId;
  readonly now: string;
  readonly events: readonly NewEvent[];
  /** The compiled definition of the slot the operation writes. */
  readonly schema: CompiledSchema;
  readonly newPartitionId: () => PartitionId;
}

export interface DeriveStepOutput {
  /** The operation as first appended (its head, base and item events). */
  readonly prepared: PreparedOperation;
  /** The derived writes appended after them, in order; none when nothing changed. */
  readonly derived: readonly DerivedWrite[];
}

/**
 * Appends the operation, applies it, puts into it the premises it changed (`premise.changed`, read
 * from the version table once its base events are applied: ./detect-premises.ts), then refreshes the
 * derived tables its base changes reach, all in the caller's transaction. Throws
 * ApplyError when an event does not fit the state (the caller's to report), WriteError
 * `validation_failed` (`rule_eval_failed`) when a rule fails on the data.
 */
/**
 * A rule that fails on the data, wherever derive evaluates it (the members before and after, the
 * recomputation), fails the write the same way: `validation_failed`, `rule_eval_failed`.
 */
async function asWriteError<T>(step: () => Promise<T>): Promise<T> {
  try {
    return await step();
  } catch (e) {
    if (e instanceof RuleEvaluationError) {
      throw new WriteError("validation_failed", "a derived rule failed on the data", {
        reason: "write",
        details: [{ code: "rule_eval_failed", sql_reason: "runtime" }],
      });
    }
    throw e;
  }
}

export async function appendWithDerived(tx: Tx, input: DeriveStepInput): Promise<DeriveStepOutput> {
  const prepared = await appendOperation(tx, {
    actor: input.actor,
    now: input.now as never,
    events: [...input.events],
  });
  const changes = baseChanges(input.events);
  const query = async (sql: string, params: readonly unknown[]) =>
    tx.query<Record<string, unknown>>(sql, params as never);
  // The groups the changed rows are in before the operation (06 «刷新范围与写入准入»): read before
  // its base events are applied; derivedWrites reads the groups after.
  const before =
    changes.length === 0
      ? undefined
      : await asWriteError(() => memberKeys({ query, schema: input.schema, changes }));
  await applyEvents(tx, eventsOf(prepared));
  // After every base and item event, before the derived writes (09 §4.2): at most one.
  const premises = await detectPremises(
    tx,
    prepared.op,
    (id) =>
      input.schema.tables.find((t) => t.id === id && t.kind === "base") as
        | CompiledBaseTable
        | undefined,
  );
  let lastOf = prepared;
  if (premises !== undefined) {
    lastOf = await continueOperation(tx, prepared, [premises]);
    await applyEvents(tx, eventsOf(lastOf));
  }
  if (changes.length === 0) return { prepared, derived: [] };
  const last = lastOf.events.at(-1)?.seq as Seq;
  const recomputed = new Map<PartitionId, RecomputedPartition>();
  const derived = await asWriteError(() =>
    derivedWrites({
      query,
      schema: input.schema,
      changes,
      ...(before !== undefined ? { before } : {}),
      newPartitionId: input.newPartitionId,
      readPos: last,
      recomputed,
    }),
  );
  if (derived.length === 0) return { prepared, derived };
  const more = await continueOperation(tx, lastOf, derivedEvents(input.schema, derived));
  await applyEvents(tx, eventsOf(more), { recomputed });
  return { prepared, derived };
}

/** A derived table a switch adds whose rule failed on the data while it was filled. */
export class SwitchFillError extends Error {
  override readonly name = "SwitchFillError";
  readonly table: TableId;
  constructor(table: TableId, cause: RuleEvaluationError) {
    super(`derived table ${table}: ${cause.message}`, { cause });
    this.table = table;
  }
}

/** The `write.derived` events of derived writes, in their order. */
function derivedEvents(schema: CompiledSchema, writes: readonly DerivedWrite[]): NewEvent[] {
  return writes.map(
    (w): NewEvent => ({
      type: "write.derived",
      slot: schema.slot,
      blocks: {
        target: w.target as never,
        ...(w.key !== undefined ? { key: w.key as never } : {}),
        ...(w.checksum !== undefined ? { checksum: w.checksum as never } : {}),
      },
    }),
  );
}

/**
 * The derived tables a schema switch adds, filled in its operation (09 §4.5; 06-derived «派生规则与
 * 派生缓存»): `prepared` is the operation appended and applied up to its `schema.switched`, last;
 * each derived table version `to` has and `from` does not, stored, is recomputed whole on the base
 * data as the switch leaves it, one `write.derived` per group with its `key`; then `after` (the
 * switch's `item.superseded` and `premise.changed`, 09 §4.5) is appended, and all of it applied.
 * Nothing changes the base data between the recomputation and apply of these writes (the switch
 * is applied, `after` changes no table a rule reads), so apply takes each partition as recomputed
 * here (`recomputed`, as appendWithDerived passes it).
 *
 * Throws SwitchFillError when a rule fails on the data: the caller's to report, as the decision it
 * is in reports it.
 */
export async function appendSwitchFill(
  tx: Tx,
  input: {
    readonly prepared: PreparedOperation;
    readonly from: CompiledSchema;
    readonly to: CompiledSchema;
    readonly after: readonly NewEvent[];
    readonly newPartitionId: () => PartitionId;
  },
): Promise<{ readonly last: PreparedOperation; readonly derived: readonly DerivedWrite[] }> {
  const last = input.prepared.events.at(-1);
  if (last?.type !== "schema.switched")
    throw new Error("a switch's fill after an operation not ending with its schema.switched");
  const added = input.to.tables
    .filter((t) => t.kind === "derived" && !input.from.tables.some((x) => x.id === t.id))
    .map((t) => t.id);
  const recomputed = new Map<PartitionId, RecomputedPartition>();
  const derived: DerivedWrite[] = [];
  for (const table of added) {
    try {
      derived.push(
        ...(await fillWrites({
          query: async (sql, params) => tx.query<Record<string, unknown>>(sql, params as never),
          schema: input.to,
          tables: [table],
          newPartitionId: input.newPartitionId,
          readPos: last.seq,
          recomputed,
        })),
      );
    } catch (e) {
      if (e instanceof RuleEvaluationError) throw new SwitchFillError(table, e);
      throw e;
    }
  }
  const events = [...derivedEvents(input.to, derived), ...input.after];
  if (events.length === 0) return { last: input.prepared, derived };
  const more = await continueOperation(tx, input.prepared, events);
  await applyEvents(tx, eventsOf(more), { recomputed });
  return { last: more, derived };
}
