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
// What a derived row comes to depends on the rows its rule reads, which may be put right with it. So
// where a derived table reads such a row, the list is had by doing the whole repair in a write
// transaction and undoing it: its values are the ones written, and a rule that fails with the rows
// right is found before anything is confirmed. The confirmation is compared after the same steps.
// Other writes wait meanwhile, so it has a time limit; past it the list has the rows alone, with
// those derived tables named as not worked out, and is confirmed as such.
//
// The derived rows worked out from a listed base row change with it and are not in the list: while
// the row is wrong they agree with it (./wrong-values.ts). A derived table whose rule a wrong row
// makes fail is worked out whole once the row is right, and what changes of it is in the list; one
// that fails whatever the rows is `unchecked`. A rule that fails with the rows right holds back the
// rows of the tables it reads, as its derived rows could not follow them; the rest is put right.
//
// The blocks carried-out deletions of earlier versions left (../delete/left-blocks.ts) are, for a
// caller that asks for them (`left`: one that does not know them would have them cleared without
// showing them), in the same list, by position only, bound by the same `confirm` and cleared in the same transaction
// (./clear-left.ts): after the values, since a derived row that should not be there is found by the
// mapping of its group, which clearing its key takes away.

import { createHash } from "node:crypto";
import {
  type CompiledBaseTable,
  type CompiledDerivedTable,
  type CompiledSchema,
  canonicalize,
  type EntityId,
  type FieldValue,
  type JsonValue,
  type PartitionId,
  type RowId,
  type Seq,
  type TableId,
  type TenantId,
} from "@fluxvita/saveslot-contract-core";
import { applyEvents, eventsOf } from "../apply/index.ts";
import type { SettleItem } from "../apply/settle.ts";
import { blocksLeftBehind, type LeftBlock } from "../delete/left-blocks.ts";
import { type BaseChange, type DerivedWrite, derivedWrites, memberKeys } from "../derive/index.ts";
import {
  appendOperation,
  continueOperation,
  type NewEvent,
  noteEffect,
  type PreparedOperation,
  restoresOf,
} from "../log/index.ts";
import { SQL_TIMEOUT_MS } from "../read/sql.ts";
import { computedAtRead, type RecomputedPartition, RuleEvaluationError } from "../rules/index.ts";
import type { AnchorStore } from "../store/anchor.ts";
import type { ReadTx, TenantStore, Tx } from "../store/ports.ts";
import { READABLE_CONTENT } from "../store/readable-content.ts";
import { restoreHistory } from "../store/restore-point.ts";
import { compareMarks, impactOf, recordMarks } from "../write/affected-reads.ts";
import { detectPremises } from "../write/detect-premises.ts";
import { WriteError } from "../write/errors.ts";
import { loadRow, type RowWork, refreshReferenced, settleItems } from "../write/pipeline.ts";
import { tableShape, todayIn } from "../write/plan.ts";
import { readSlots } from "../write/reads.ts";
import { type ClearedFor, clearLeft, registerCleared } from "./clear-left.ts";
import type { OpsContext } from "./context.ts";
import { randomCrockford } from "./ids.ts";
import { begin } from "./management.ts";
import { orFailed } from "./or-failed.ts";
import { within } from "./within.ts";
import { asStored, ruleFailed, type WrongPartition } from "./wrong-partitions.ts";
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
  /** `rule_failed`: with it put right, the rule of the derived table `rule_of` fails on the data. */
  readonly blocked?: "pending_deletion" | "not_convertible" | "rule_failed";
  readonly rule_of?: string;
}

/** A block a carried-out deletion of an earlier version left: where it is, never what it holds. */
export interface LeftEntryShown {
  readonly slot: string;
  readonly seq: Seq;
  readonly path: string;
  readonly kind: LeftBlock["kind"];
  readonly deletion: string;
}

export interface ValuesRepairResult {
  readonly wrong: readonly RepairEntry[];
  /** The blocks deletions of earlier versions left; not given when there are none. */
  readonly left?: readonly LeftEntryShown[];
  /** The derived tables whose own values could not be checked. */
  readonly unchecked?: readonly UncheckedTable[];
  /** Given with something to put right and nothing written: what to send to have it done. */
  readonly confirm?: string;
  /** Given once done: the operations that did it, one for each slot. */
  readonly repaired?: readonly { readonly slot: string; readonly op: Seq }[];
  /** Given once done, when blocks left were cleared: for which deletions, and the operations. */
  readonly cleared?: readonly ClearedFor[];
}

function entriesOf(found: readonly WrongInSlot[], held: HeldBack = new Map()): RepairEntry[] {
  return found.flatMap(({ slot, rows, partitions }) => {
    const tableOf = (id: string) => {
      const t = slot.compiled.tables.find((x) => x.id === id);
      if (t === undefined) throw new Error(`no table ${id} in the slot's current definition`);
      return t;
    };
    const nameIn = (table: string, field: string) =>
      tableOf(table).fields.find((f) => f.id === field)?.name ?? field;
    // Left as it was, and which derived table's rule is why.
    const left = (table: string): Partial<RepairEntry> => {
      const failing = held.get(slot.slot)?.get(table);
      return failing === undefined ? {} : { values: [], blocked: "rule_failed", rule_of: failing };
    };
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
        ...(r.blocked !== undefined ? { blocked: r.blocked } : left(r.table)),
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
        ...left(p.table),
      };
    };
    return [...rows.map(row), ...partitions.map(partition)];
  });
}

/**
 * What a confirmation is bound to: every entry with its values, by ID, what the event would list
 * and restate, what is left since a rule fails, the version each slot is at, and the blocks deletions
 * of earlier versions left. A name changed since does not matter.
 */
const boundTo = (
  tenant: string,
  shown: readonly WrongInSlot[],
  held: HeldBack,
  left: readonly LeftBlock[],
): string => {
  const list = canonicalize({
    tenant,
    left: left.map(({ seq, path }) => ({ seq, path })),
    slots: shown.map(({ slot, rows, partitions, unchecked, late = [] }) => ({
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
      late,
      held: [...(held.get(slot.slot)?.keys() ?? [])].sort(),
    })),
  } as unknown as JsonValue);
  return `vr_${createHash("sha256").update(list).digest("hex")}`;
};

const toRepair = (x: WrongInSlot): WrongRow[] => x.rows.filter((r) => r.blocked === undefined);
const anyToRepair = (x: WrongInSlot): boolean => toRepair(x).length > 0 || x.partitions.length > 0;

const readsOneOf = (t: CompiledDerivedTable, tables: ReadonlySet<string>): boolean =>
  t.rule.depends_on.some((d) => tables.has(d.table));

/** Whether a derived table reads a row to put right: what it comes to is known only once it is. */
const derivedFollow = (x: WrongInSlot): boolean => {
  const tables = new Set(toRepair(x).map((r) => r.table));
  return x.slot.compiled.tables.some(
    (t) => t.kind === "derived" && !computedAtRead(t) && readsOneOf(t, tables),
  );
};

/**
 * `x`, read only, with the derived tables that follow its rows as not worked out: the list given
 * where trying the repair takes too long.
 */
function notWorkedOut(x: WrongInSlot): WrongInSlot {
  const tables = new Set(toRepair(x).map((r) => r.table));
  const late = x.slot.compiled.tables.flatMap((t) =>
    t.kind === "derived" && !computedAtRead(t) && readsOneOf(t, tables) ? [t.id as string] : [],
  );
  return {
    ...x,
    partitions: x.partitions.filter((p) => !late.includes(p.table)),
    unchecked: x.unchecked.filter((id) => !late.includes(id)),
    late,
  };
}

/** What a repair found and did: the list as shown, and the operation of each slot. */
interface Attempt {
  /** What was wrong, as read before anything was put right. */
  readonly found: readonly WrongInSlot[];
  readonly shown: readonly WrongInSlot[];
  readonly repaired: readonly { readonly slot: string; readonly op: Seq }[];
  /** The blocks left, as read before anything was done, and what was cleared of them. */
  readonly left: readonly LeftBlock[];
  readonly cleared: readonly ClearedFor[];
  readonly names: ReadonlyMap<string, string>;
}

/** `values.repair` for a user session. */
export async function repairValues(
  store: TenantStore,
  ctx: OpsContext,
  input: { readonly confirm?: string; readonly left?: boolean } = {},
  /** How long a list may hold the write lock, where the store enforces it: that of `sql`. */
  o: {
    readonly limitMs?: number;
    /** The tenant's anchor: the deletions made up for are entered in its registry at once. */
    readonly anchor?: AnchorStore;
  } = {},
): Promise<ValuesRepairResult> {
  const { confirm } = input;
  const withLeft = input.left === true;
  const limitMs =
    store.enforcesStatementTimeout === true ? (o.limitMs ?? SQL_TIMEOUT_MS) : undefined;
  const listed = (
    shown: readonly WrongInSlot[],
    held: HeldBack,
    { left, names }: Pick<Attempt, "left" | "names">,
  ): ValuesRepairResult =>
    noteEffect(
      {
        wrong: entriesOf(shown, held),
        ...uncheckedOf(shown),
        ...leftOf(left, names),
        ...(left.length > 0 || shown.some((x) => anyToRepair(withoutHeld(x, held)))
          ? { confirm: boundTo(ctx.tenant, shown, held, left) }
          : {}),
      },
      { effect: "none" },
    );
  let read: readonly WrongInSlot[] = [];
  let blocks: Pick<Attempt, "left" | "names"> = { left: [], names: new Map() };
  if (confirm === undefined) {
    [read, blocks] = await store.read(async (tx) => {
      await begin(tx, ctx);
      return [await wrongValues(tx), withLeft ? await leftIn(tx) : blocks] as const;
    });
    if (!read.some(derivedFollow)) return listed(read, new Map(), blocks);
  }
  // A rule that still fails with the rows put right holds back the rows of the tables it reads, and
  // nothing else: all is undone and done again without them.
  const held: HeldBack = new Map();
  for (;;) {
    try {
      if (confirm === undefined) {
        const a = await tried(store, ctx, held, withLeft, limitMs);
        // Too long: the rows as read, and the derived tables that follow them as not worked out.
        return a === undefined
          ? listed(read.map(notWorkedOut), new Map(), blocks)
          : listed(a.shown, held, a);
      }
      const done = await store.write(async (tx) => {
        const a = await repairIn(tx, ctx, held, withLeft);
        // Of either list: the one worked out with the rows right, or the one of the rows alone.
        if (
          boundTo(ctx.tenant, a.shown, held, a.left) !== confirm &&
          boundTo(ctx.tenant, a.found.map(notWorkedOut), new Map(), a.left) !== confirm
        )
          throw new WriteError(
            "confirmation_mismatch",
            "the values to put right are not those confirmed: look at them again",
            { reason: "changed" },
          );
        // The call's own record names one operation: the last, when several slots had one each.
        const seq = a.cleared.at(-1)?.op ?? a.repaired.at(-1)?.op;
        return noteEffect(
          {
            wrong: entriesOf(a.shown, held),
            ...uncheckedOf(a.shown),
            ...leftOf(a.left, a.names),
            repaired: a.repaired,
            ...(a.cleared.length > 0
              ? { cleared: a.cleared.map((c) => ({ ...c, slot: a.names.get(c.slot) ?? c.slot })) }
              : {}),
          } as ValuesRepairResult,
          seq === undefined
            ? { effect: "none" }
            : { effect: "appended", seq, restores: await restoresOf(store, tx) },
        );
      });
      if (done.cleared !== undefined && o.anchor !== undefined)
        await registerCleared(store, o.anchor, ctx.tenant as TenantId);
      return done;
    } catch (e) {
      if (!(e instanceof RuleStillFails)) throw e;
      const tables = held.get(e.slot) ?? new Map<string, string>();
      if (tables.has(e.table.id)) throw e;
      for (const id of [e.table.id, ...e.table.rule.depends_on.map((d) => d.table)])
        if (!tables.has(id)) tables.set(id, e.table.name);
      held.set(e.slot, tables);
    }
  }
}

/** The repair done and undone: what it finds, nothing written; undefined past `limitMs`. */
async function tried(
  store: TenantStore,
  ctx: OpsContext,
  held: HeldBack,
  withLeft: boolean,
  limitMs: number | undefined,
): Promise<Attempt | undefined> {
  const late = new Error("a repair tried for too long, and undone");
  const undo = new Error("a repair tried, and undone");
  const out: Attempt[] = [];
  try {
    await store.write(async (tx) => {
      out.push(
        await repairIn(limitMs === undefined ? tx : within(tx, limitMs, late), ctx, held, withLeft),
      );
      throw undo;
    });
  } catch (e) {
    if (e === late) return undefined;
    if (e !== undo) throw e;
  }
  return out.at(-1);
}

async function repairIn(
  tx: Tx,
  ctx: OpsContext,
  held: HeldBack,
  withLeft: boolean,
): Promise<Attempt> {
  await begin(tx, ctx);
  const shown: WrongInSlot[] = [];
  const repaired: { slot: string; op: Seq }[] = [];
  const found = await wrongValues(tx);
  const { left, names } = withLeft ? await leftIn(tx) : { left: [], names: new Map() };
  for (const all of found) {
    const x = withoutHeld(all, held);
    if (!anyToRepair(x)) {
      shown.push(all);
      continue;
    }
    const { op, followed } = await repairSlot(tx, ctx, x);
    repaired.push({ slot: x.slot.name, op });
    shown.push(asPutRight(all, followed));
  }
  // Those the values put right still leave: a group that has rows again keeps its key.
  const cleared = await clearLeft(tx, ctx.now, left);
  return { found, shown, repaired, left, cleared, names };
}

/** The blocks left, and the slots' names by ID. */
async function leftIn(tx: ReadTx): Promise<Pick<Attempt, "left" | "names">> {
  const left = await blocksLeftBehind(tx);
  const slots = left.length === 0 ? [] : await readSlots(tx);
  return { left, names: new Map(slots.map((s) => [s.slot as string, s.name as string])) };
}

const leftOf = (
  left: readonly LeftBlock[],
  names: ReadonlyMap<string, string>,
): Pick<ValuesRepairResult, "left"> =>
  left.length === 0
    ? {}
    : {
        left: left.map(({ slot, seq, path, kind, deletion }) => ({
          slot: names.get(slot) ?? slot,
          seq,
          path,
          kind,
          deletion,
        })),
      };

/**
 * `x` with the partitions of the derived tables in `followed` as they were written: of a table
 * checked before, those listed that still differ; of one that could not be, all that differ.
 */
function asPutRight(
  x: WrongInSlot,
  followed: ReadonlyMap<string, readonly WrongPartition[]>,
): WrongInSlot {
  const keyOf = (p: WrongPartition) => canonicalize([p.table, p.groupKey] as JsonValue);
  const listed = new Set(x.partitions.map(keyOf));
  return {
    ...x,
    partitions: x.slot.compiled.tables.flatMap((t) => {
      const written = followed.get(t.id);
      if (written === undefined) return x.partitions.filter((p) => p.table === t.id);
      return x.unchecked.includes(t.id) ? written : written.filter((p) => listed.has(keyOf(p)));
    }),
    unchecked: x.unchecked.filter((id) => !followed.has(id)),
  };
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

/** The rule of a stored derived table failing on the data put right. */
class RuleStillFails extends Error {
  readonly slot: string;
  readonly table: CompiledDerivedTable;
  constructor(slot: string, table: CompiledDerivedTable, cause: RuleEvaluationError) {
    super(`the rule of ${table.name} fails on the data`, { cause });
    this.slot = slot;
    this.table = table;
  }
}

async function namingRule<T>(
  slot: string,
  table: CompiledDerivedTable,
  step: () => Promise<T>,
): Promise<T> {
  try {
    return await step();
  } catch (e) {
    throw e instanceof RuleEvaluationError ? new RuleStillFails(slot, table, e) : e;
  }
}

/**
 * What is left as it is since the rule of a derived table fails with it put right, by slot: the
 * base tables that rule reads, and the derived table, each with the derived table's name.
 */
type HeldBack = Map<string, Map<string, string>>;

/** `x` without what is held back. */
function withoutHeld(x: WrongInSlot, held: HeldBack): WrongInSlot {
  const tables = held.get(x.slot.slot);
  if (tables === undefined) return x;
  return {
    ...x,
    rows: x.rows.filter((r) => !tables.has(r.table)),
    partitions: x.partitions.filter((p) => !tables.has(p.table)),
  };
}

/**
 * One slot's operation (09 §4.7), appended and applied: its number, and for each derived table that
 * reads a row put right, the partitions whose stored row it changes, by key.
 */
async function repairSlot(
  tx: Tx,
  ctx: OpsContext,
  found: WrongInSlot,
): Promise<{ op: Seq; followed: ReadonlyMap<string, readonly WrongPartition[]> }> {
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
    const keys = await orFailed(
      tx,
      () => memberKeys({ query, schema, changes, tables: new Set([t.id]) }),
      ruleFailed,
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
              fields: [...r.settles].sort(),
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
  const followed = new Map<string, readonly WrongPartition[]>();
  const changed = new Set<string>(changes.map((c) => c.table));
  for (const t of schema.tables) {
    if (t.kind !== "derived") continue;
    const tables = new Set([t.id]);
    // Every partition the rows were in or are in now, its result changed or not; then those listed,
    // still not what the rule gives.
    const around =
      changes.length === 0
        ? []
        : await namingRule(slot.slot, t, () =>
            derivedWrites({ ...common, changes, before, everyPartition: true, tables }),
          );
    const done = new Set(around.map(keyOf));
    const others = found.partitions.every((p) => p.table !== t.id)
      ? []
      : await namingRule(slot.slot, t, () =>
          derivedWrites({
            ...common,
            changes: schema.tables.flatMap((b) =>
              b.kind === "base" ? [{ table: b.id, row: "", fields: [] }] : [],
            ),
            tables,
          }),
        );
    const writes = [...around, ...others.filter((w) => !done.has(keyOf(w)))];
    if (readsOneOf(t, changed)) {
      const byKey = new Map(writes.map((w) => [keyOf(w), w]));
      const sorted = [...byKey].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, w]) => w);
      followed.set(
        t.id,
        (await asStored(tx, t, sorted)).filter((p) => p.kind !== "value" || p.changes.length > 0),
      );
    }
    derived.push(...writes);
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
  return { op: head.op as Seq, followed };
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
