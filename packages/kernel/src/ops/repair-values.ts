// `values.repair` (docs/zh-CN/spec/04-contract.md §17; decision record put-wrong-values-right.md):
// the values `log.verify` finds other than what the log gives (./wrong-values.ts), shown with what
// each is and would be, and put right once the user has confirmed that list.
//
// Without `confirm` nothing is written: the list, and a `confirm` bound to it. With it the list is
// worked out again under the write lock and, when it is still the one confirmed, put right whole,
// in one transaction: one operation for each slot (09-event-format §4.7), a `values.resettled`, the
// open items of its rows refreshed, at most one `premise.changed`, and the derived writes. What is
// `blocked` is shown and left as it is.
//
// The derived rows worked out from a listed base row change with it and are not in the list: while
// the row is wrong they agree with it (./wrong-values.ts). A derived table that could not be checked
// (`unchecked`: a wrong row can make its rule fail) does not hold back the rows: it is worked out once
// they are right, and what of it is still wrong by itself is for the next run to find.

import { createHash } from "node:crypto";
import {
  type CompiledBaseTable,
  type CompiledSchema,
  canonicalize,
  type EntityId,
  type FieldValue,
  type JsonValue,
  type PartitionId,
  type RowId,
  type Seq,
  type TableId,
} from "@fluxvita/saveslot-contract-core";
import { applyEvents, eventsOf } from "../apply/index.ts";
import type { SettleItem } from "../apply/settle.ts";
import { type BaseChange, type DerivedWrite, derivedWrites, memberKeys } from "../derive/index.ts";
import {
  appendOperation,
  continueOperation,
  type NewEvent,
  noteEffect,
  type PreparedOperation,
  restoresOf,
} from "../log/index.ts";
import { type RecomputedPartition, RuleEvaluationError } from "../rules/index.ts";
import type { ReadTx, TenantStore, Tx } from "../store/ports.ts";
import { READABLE_CONTENT } from "../store/readable-content.ts";
import { restoreHistory } from "../store/restore-point.ts";
import { compareMarks, impactOf, recordMarks } from "../write/affected-reads.ts";
import { detectPremises } from "../write/detect-premises.ts";
import { WriteError } from "../write/errors.ts";
import { loadRow, type RowWork, refreshReferenced, settleItems } from "../write/pipeline.ts";
import { tableShape, todayIn } from "../write/plan.ts";
import { readSlots } from "../write/reads.ts";
import type { OpsContext } from "./context.ts";
import { randomCrockford } from "./ids.ts";
import { begin } from "./management.ts";
import { orFailed } from "./or-failed.ts";
import type { WrongPartition } from "./wrong-partitions.ts";
import type { WrongRow } from "./wrong-rows.ts";
import { type UncheckedTable, uncheckedOf, type WrongInSlot, wrongValues } from "./wrong-values.ts";

/** A value of a row as it reads and as it is put right; on a state table, of a stretch of it. */
export interface RepairedValue {
  readonly field: string;
  readonly valid?: { readonly from: string | null; readonly to: string | null };
  readonly before: FieldValue;
  readonly after: FieldValue;
}

export interface RepairEntry {
  readonly slot: string;
  readonly table: string;
  readonly row?: string;
  readonly entity?: string;
  readonly partition?: string;
  /** A derived row: the group it is of, by field name. */
  readonly group?: Readonly<Record<string, FieldValue>>;
  /** A derived row there that should not be, or not there. */
  readonly whole?: "extra" | "missing";
  /** The fields put right; those with no entry in `values` read right now and wrong as of earlier. */
  readonly fields?: readonly string[];
  readonly values: readonly RepairedValue[];
  readonly blocked?: "pending_deletion" | "not_convertible";
}

export interface ValuesRepairResult {
  readonly wrong: readonly RepairEntry[];
  /** The derived tables whose own values could not be checked. */
  readonly unchecked?: readonly UncheckedTable[];
  /** Given with something to put right and nothing written: what to send to have it done. */
  readonly confirm?: string;
  /** Given once done: the operations that did it, one for each slot. */
  readonly repaired?: readonly { readonly slot: string; readonly op: Seq }[];
}

function entriesOf(found: readonly WrongInSlot[]): RepairEntry[] {
  return found.flatMap(({ slot, rows, partitions }) => {
    const tableOf = (id: string) => {
      const t = slot.compiled.tables.find((x) => x.id === id);
      if (t === undefined) throw new Error(`no table ${id} in the slot's current definition`);
      return t;
    };
    const nameIn = (table: string, field: string) =>
      tableOf(table).fields.find((f) => f.id === field)?.name ?? field;
    const row = (r: WrongRow): RepairEntry => {
      const t = tableOf(r.table);
      const state = t.kind === "base" && t.time.type === "state";
      return {
        slot: slot.name,
        table: t.name,
        ...(state ? { entity: r.id } : { row: r.id }),
        fields: r.fields.map((f) => nameIn(r.table, f)),
        values: r.values.map((v) => ({
          field: nameIn(r.table, v.field),
          ...(state ? { valid: { from: v.from, to: v.to } } : {}),
          before: v.before,
          after: v.after,
        })),
        ...(r.blocked !== undefined ? { blocked: r.blocked } : {}),
      };
    };
    const partition = (p: WrongPartition): RepairEntry => {
      const t = tableOf(p.table);
      const by = t.kind === "derived" && t.rule.scope.kind === "group" ? t.rule.scope.key : [];
      return {
        slot: slot.name,
        table: t.name,
        ...(p.partition !== undefined ? { partition: p.partition } : {}),
        group: Object.fromEntries(
          by.map((f, i) => [nameIn(p.table, f), (p.groupKey[i] ?? null) as FieldValue]),
        ),
        ...(p.kind === "value" ? {} : { whole: p.kind }),
        values: p.changes.map((c) => ({
          field: nameIn(p.table, c.field),
          before: c.before,
          after: c.after,
        })),
      };
    };
    return [...rows.map(row), ...partitions.map(partition)];
  });
}

/**
 * What a confirmation is bound to: every entry with its values, by ID, what the event would list
 * and restate, and the version each slot is at. A name changed since does not matter.
 */
const boundTo = (tenant: string, found: readonly WrongInSlot[]): string => {
  const list = canonicalize({
    tenant,
    slots: found.map(({ slot, rows, partitions, unchecked }) => ({
      slot: slot.slot,
      sv: slot.sv,
      rows,
      partitions: partitions.map(({ groupKey, changes, kind, table }) => ({
        table,
        groupKey,
        changes,
        kind,
      })),
      unchecked,
    })),
  } as unknown as JsonValue);
  return `vr_${createHash("sha256").update(list).digest("hex")}`;
};

const toRepair = (x: WrongInSlot): WrongRow[] => x.rows.filter((r) => r.blocked === undefined);

/** `values.repair` for a user session. */
export async function repairValues(
  store: TenantStore,
  ctx: OpsContext,
  input: { readonly confirm?: string } = {},
): Promise<ValuesRepairResult> {
  const { confirm } = input;
  if (confirm === undefined)
    return store.read(async (tx) => {
      await begin(tx, ctx);
      const found = await wrongValues(tx);
      const any = found.some((x) => toRepair(x).length > 0 || x.partitions.length > 0);
      return noteEffect(
        {
          wrong: entriesOf(found),
          ...uncheckedOf(found),
          ...(any ? { confirm: boundTo(ctx.tenant, found) } : {}),
        },
        { effect: "none" },
      );
    });
  return store.write(async (tx) => {
    await begin(tx, ctx);
    const found = await wrongValues(tx);
    if (boundTo(ctx.tenant, found) !== confirm)
      throw new WriteError(
        "confirmation_mismatch",
        "the values to put right are not those confirmed: look at them again",
        { reason: "changed" },
      );
    const repaired: { slot: string; op: Seq }[] = [];
    for (const x of found) {
      if (toRepair(x).length === 0 && x.partitions.length === 0) continue;
      repaired.push({ slot: x.slot.name, op: await repairSlot(tx, ctx, x) });
    }
    // The call's own record names one operation: the last, when several slots had one each.
    const seq = repaired.at(-1)?.op;
    return noteEffect(
      { wrong: entriesOf(found), ...uncheckedOf(found), repaired },
      seq === undefined
        ? { effect: "none" }
        : { effect: "appended", seq, restores: await restoresOf(store, tx) },
    );
  });
}

/** A `restated/<k>`: the block that last gave the item, with the value in the current version. */
async function restatedBlocks(tx: ReadTx, rows: readonly WrongRow[]): Promise<JsonValue[]> {
  const out: { readonly item: SettleItem; readonly block: JsonValue }[] = [];
  for (const r of rows)
    for (const item of r.restate) {
      const g = await tx.query<{ body: string }>(
        `SELECT c.body FROM base_sources b JOIN ${READABLE_CONTENT} c ON c.seq = b.given_seq AND c.path = b.given_path
         WHERE b.row_id = $1 AND b.event_seq = $2 AND b.field_id = $3 AND b.k = $4 AND b.n = 0
           AND c.body IS NOT NULL`,
        [r.id, item.event, item.target, item.k],
      );
      const body = g.rows[0]?.body;
      if (body === undefined || item.content.kind !== "value")
        throw new Error(`no block gave item ${item.event}/${item.target}/${item.k} of ${r.id}`);
      out.push({
        item,
        block: { ...JSON.parse(body), value: item.content.value } as JsonValue,
      });
    }
  return out
    .sort(
      ({ item: a }, { item: b }) =>
        a.event - b.event || (a.target < b.target ? -1 : a.target > b.target ? 1 : a.k - b.k),
    )
    .map((x) => x.block);
}

/**
 * The rule of derived table `table` failing on the data put right fails the repair as it fails a
 * write (`rule_eval_failed`), and says which table: its rows would not be what the rule gives.
 */
async function asWriteError<T>(table: string, step: () => Promise<T>): Promise<T> {
  try {
    return await step();
  } catch (e) {
    if (!(e instanceof RuleEvaluationError)) throw e;
    throw new WriteError(
      "validation_failed",
      `the rule of derived table ${table} fails on the data, with the values put right too: nothing was written`,
      {
        reason: "write",
        details: [{ code: "rule_eval_failed", table, sql_reason: "runtime" }],
      },
    );
  }
}

/** One slot's operation (09 §4.7), appended and applied; its number. */
async function repairSlot(tx: Tx, ctx: OpsContext, found: WrongInSlot): Promise<Seq> {
  const { slot } = found;
  const schema: CompiledSchema = slot.compiled;
  const stored = (await readSlots(tx)).find((s) => s.slot === slot.slot);
  if (stored === undefined) throw new Error(`no slot ${slot.slot}`);
  const rows = toRepair(found);
  const baseTable = (id: string) => schema.tables.find((t) => t.id === id) as CompiledBaseTable;
  const isState = (id: string) => baseTable(id).time.type === "state";
  const restated = await restatedBlocks(tx, rows);
  const query = (sql: string, params: readonly unknown[]) =>
    tx.query<Record<string, unknown>>(sql, params as never);
  const changes: BaseChange[] = rows.map((r) => ({
    table: r.table as TableId,
    row: r.id,
    fields: [],
  }));
  // The groups the rows are in as they are wrong: read before they are put right.
  // Where the rule fails on them as they are, the table is recomputed whole.
  const before = new Map<TableId, ReadonlyMap<string, readonly FieldValue[]>>();
  for (const t of schema.tables) {
    if (t.kind !== "derived") continue;
    const keys = await orFailed(tx, () =>
      memberKeys({ query, schema, changes, tables: new Set([t.id]) }),
    );
    if (keys instanceof Map) for (const [id, k] of keys) before.set(id, k);
  }

  // A partition wrong by itself may be all there is to put right. Its derived write then follows a
  // head that lists no row, which `apply` takes only with it in the log: both applied together.
  const rowless = rows.length === 0;
  const headEvents: NewEvent[] = [
    {
      type: "values.resettled",
      slot: slot.slot,
      blocks: {
        ctx: {
          now: ctx.now,
          today: todayIn(ctx.now, slot.timezone),
          ruleset_version: 1,
          policy_version: stored.policyVersion,
        },
        target: {},
        ...Object.fromEntries(
          rows.map((r, k) => [
            `rows/${k}`,
            {
              table: r.table,
              [isState(r.table) ? "entity" : "row"]: r.id,
              fields: [...r.fields].sort(),
            },
          ]),
        ),
        ...Object.fromEntries(restated.map((b, k) => [`restated/${k}`, b])),
      },
    } as NewEvent,
  ];
  const head = await appendOperation(tx, {
    actor: ctx.actor,
    now: ctx.now,
    events: headEvents,
  });
  let last: PreparedOperation = head;
  if (!rowless) {
    await applyEvents(tx, eventsOf(head));
    const more = async (events: readonly NewEvent[]) => {
      if (events.length === 0) return;
      last = await continueOperation(tx, last, events);
      await applyEvents(tx, eventsOf(last));
    };
    await more(await refreshedItems(tx, ctx, head.op as Seq, schema, rows));
    const baseOf = (id: TableId) => {
      const t = schema.tables.find((x) => x.id === id);
      return t?.kind === "base" ? t : undefined;
    };
    const premises = await detectPremises(
      tx,
      head.op as never,
      baseOf,
      undefined,
      rows.map((r) => ({ table: r.table as TableId, row: r.id, seq: head.op as Seq })),
    );
    // The reads that saw a value put right are marked as by a correction, and the marks on the rows
    // compared as after any change: one whose value reads again as its read saw it goes (02-integrity
    // «Querying the reads a correction affects»).
    const impact = await impactOf(tx, head.op, ctx.actor, headEvents, baseOf);
    await compareMarks(
      tx,
      head.op,
      rows.map((r) => ({ table: baseTable(r.table), id: r.id })),
    );
    if (impact !== undefined) await recordMarks(tx, head.op, impact);
    await more(premises === undefined ? [] : [premises]);
  }

  const recomputed = new Map<PartitionId, RecomputedPartition>();
  const common = {
    query,
    schema,
    newPartitionId: () => `p_${randomCrockford(16)}` as PartitionId,
    readPos: last.events.at(-1)?.seq as Seq,
    recomputed,
  };
  const keyOf = (w: DerivedWrite) => canonicalize([w.target.table, w.groupKey] as JsonValue);
  const derived: DerivedWrite[] = [];
  for (const t of schema.tables) {
    if (t.kind !== "derived") continue;
    const tables = new Set([t.id]);
    // Every partition the rows were in or are in now, its result changed or not; then those listed,
    // still not what the rule gives.
    const around =
      changes.length === 0
        ? []
        : await asWriteError(t.name, () =>
            derivedWrites({ ...common, changes, before, everyPartition: true, tables }),
          );
    const done = new Set(around.map(keyOf));
    const others = found.partitions.every((p) => p.table !== t.id)
      ? []
      : await asWriteError(t.name, () =>
          derivedWrites({
            ...common,
            changes: schema.tables.flatMap((b) =>
              b.kind === "base" ? [{ table: b.id, row: "", fields: [] }] : [],
            ),
            tables,
          }),
        );
    derived.push(...around, ...others.filter((w) => !done.has(keyOf(w))));
  }
  if (rowless && derived.length === 0)
    throw new Error(`nothing to settle again in slot ${slot.slot}, though partitions are wrong`);
  if (derived.length > 0) {
    const writes = await continueOperation(
      tx,
      last,
      derived.map(
        (w): NewEvent => ({
          type: "write.derived",
          slot: slot.slot,
          blocks: {
            target: w.target as never,
            ...(w.key !== undefined ? { key: w.key as never } : {}),
            ...(w.checksum !== undefined ? { checksum: w.checksum as never } : {}),
          },
        }),
      ),
    );
    if (rowless) await applyEvents(tx, eventsOf(head));
    await applyEvents(tx, eventsOf(writes), { recomputed });
  }
  return head.op as Seq;
}

/** An `item.refreshed` for each open item on the rows whose content changed with them. */
async function refreshedItems(
  tx: Tx,
  ctx: OpsContext,
  op: Seq,
  schema: CompiledSchema,
  rows: readonly WrongRow[],
): Promise<NewEvent[]> {
  const open = await tx.query<{ row: string }>(
    `SELECT DISTINCT target_row AS row FROM pending_items WHERE state = 'open' AND target_row = ANY($1)`,
    [rows.map((r) => r.id)] as never,
  );
  const held = new Set(open.rows.map((x) => x.row));
  if (held.size === 0) return [];
  const restores = await restoreHistory(tx);
  const works = new Map<string, RowWork>();
  for (const r of rows) {
    if (!held.has(r.id)) continue;
    const t = schema.tables.find((x) => x.id === r.table) as CompiledBaseTable;
    const work = await loadRow(
      tx,
      {
        table: t.id,
        target: t.time.type === "state" ? { entity: r.id as EntityId } : { row: r.id as RowId },
        shape: tableShape(t),
        granularity: t.time.type === "state" ? t.time.granularity : "date",
        restores,
      },
      "confirm",
    );
    work.lastBase = op;
    works.set(r.id, work);
  }
  await refreshReferenced(tx, works, { tables: schema.tables, restores, op: op as never });
  const events: NewEvent[] = [];
  await settleItems(tx, works.values(), {
    op: op as never,
    slot: schema.slot,
    // Asked only for an item a write reached: here none is.
    writer: { actor: ctx.actor, reads: { has: () => false } as never },
    task: null,
    restore: 0,
    events,
  });
  return events;
}
