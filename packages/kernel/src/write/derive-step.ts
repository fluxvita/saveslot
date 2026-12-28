// Appending an operation and refreshing derived tables in its transaction (docs/zh-CN/spec/
// 09-event-format.md §4.2 step 6; 06-derived.md «Refresh scope and admission of writes»; K5): the step `write`,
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
import { FreshRows, type SlotVersions } from "../apply/fresh-rows.ts";
import { applyEvents, eventsOf } from "../apply/index.ts";
import { type BaseChange, type DerivedWrite, derivedWrites, memberKeys } from "../derive/index.ts";
import {
  appendOperation,
  continueOperation,
  type EndOfLog,
  type NewEvent,
  type PreparedEvent,
  type PreparedOperation,
} from "../log/index.ts";
import { type RecomputedPartition, RuleEvaluationError } from "../rules/index.ts";
import type { Tx } from "../store/ports.ts";
import type { RestorePoint } from "../store/restore-point.ts";
import { type Impact, impactOf, recordMarks, restoreMarks } from "./affected-reads.ts";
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
  /**
   * The rows and entities whose IDs this write allocated: their first events are applied without
   * reading them (`FreshRows`). Only the write pipeline gives it.
   */
  readonly fresh?: ReadonlySet<string>;
  /**
   * What the write pipeline read in this transaction before the operation, not read again: the
   * log's end (nothing appended since), its restores and imports (`restoreHistory`), the written
   * slot's versions. Only the write pipeline gives it. The versions are the slot's current ones
   * (with the retired), as `slots.current_sv` and `schema_versions` say them together, never the
   * request's `sv`: apply's consistency checks rest on them in place of a read of their own.
   */
  readonly known?: {
    readonly end: EndOfLog;
    readonly restores: readonly RestorePoint[];
    readonly versions: ReadonlyMap<string, SlotVersions>;
  };
}

export interface DeriveStepOutput {
  /** The operation as first appended (its head, base and item events). */
  readonly prepared: PreparedOperation;
  /** The derived writes appended after them, in order; none when nothing changed. */
  readonly derived: readonly DerivedWrite[];
  /**
   * Every event this step appended to the operation, in order: its first events, then a
   * `premise.changed` and the `write.derived` events, if any. The operation's whole log as the
   * transaction leaves it, so that its first receipt need not read it back.
   */
  readonly events: readonly PreparedEvent[];
  /** The earlier reads the operation reached (./affected-reads.ts); none when it triggers no impact query. */
  readonly impact?: Impact;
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

/**
 * The targets a write's marks may hold again on: each its base events name, but a row an `insert`
 * creates on an event or timeless table (no read has seen it).
 */
function markedTargets(
  events: readonly NewEvent[],
  baseOf: (id: TableId) => CompiledBaseTable | undefined,
): { table: CompiledBaseTable; id: string }[] {
  const out = new Map<string, { table: CompiledBaseTable; id: string }>();
  for (const e of events) {
    if (e.type !== "write.base") continue;
    const t = e.blocks["target"] as {
      table: TableId;
      row?: string;
      entity?: string;
      intent: string;
    };
    const table = baseOf(t.table);
    const id = t.row ?? t.entity;
    if (table === undefined || id === undefined) continue;
    if (t.intent === "insert" && table.time.type !== "state") continue;
    out.set(id, { table, id });
  }
  return [...out.values()];
}

export async function appendWithDerived(tx: Tx, input: DeriveStepInput): Promise<DeriveStepOutput> {
  const known = input.known;
  const prepared = await appendOperation(
    tx,
    { actor: input.actor, now: input.now as never, events: [...input.events] },
    known?.end,
  );
  const changes = baseChanges(input.events);
  const query = async (sql: string, params: readonly unknown[]) =>
    tx.query<Record<string, unknown>>(sql, params as never);
  // The groups the changed rows are in before the operation (06 «Refresh scope and admission of writes»): read before
  // its base events are applied; derivedWrites reads the groups after.
  const before =
    changes.length === 0
      ? undefined
      : await asWriteError(() => memberKeys({ query, schema: input.schema, changes }));
  await applyEvents(
    tx,
    eventsOf(prepared),
    input.fresh !== undefined ? { fresh: new FreshRows(input.fresh, known?.versions) } : {},
  );
  // After every base and item event, before the derived writes (09 §4.2): at most one.
  const baseOf = (id: TableId) =>
    input.schema.tables.find((t) => t.id === id && t.kind === "base") as
      | CompiledBaseTable
      | undefined;
  const premises = await detectPremises(tx, prepared.op, baseOf, known?.restores);
  // The reads it reached, on the base state it left (derived writes change no base table): the
  // marks whose value holds again taken off its targets first, then its own stored.
  const impact = await impactOf(tx, prepared.op, input.actor, input.events, baseOf);
  await restoreMarks(tx, prepared.op, markedTargets(input.events, baseOf));
  if (impact !== undefined) await recordMarks(tx, prepared.op, impact);
  const withImpact = impact !== undefined ? { impact } : {};
  let lastOf = prepared;
  const events: PreparedEvent[] = [...prepared.events];
  if (premises !== undefined) {
    lastOf = await continueOperation(tx, prepared, [premises]);
    events.push(...lastOf.events);
    await applyEvents(tx, eventsOf(lastOf));
  }
  if (changes.length === 0) return { prepared, derived: [], events, ...withImpact };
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
  if (derived.length === 0) return { prepared, derived, events, ...withImpact };
  const more = await continueOperation(
    tx,
    lastOf,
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
  events.push(...more.events);
  await applyEvents(tx, eventsOf(more), { recomputed });
  return { prepared, derived, events, ...withImpact };
}
