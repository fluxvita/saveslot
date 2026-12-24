// A whole slot's deletion cancelled, queried and listed: the kernel's part of
// `slots.cancel_deletion`, `slots.deletion_status` and `slots.list_deletions` (04-contract
// «slots.cancel_deletion», «slots.deletion_status», «slots.list_deletions»; 04-contract-types §8.8
// to §8.10; 03-data-model/03-deletion.md «Deleting a whole slot», «The deletion register: restoring
// a backup does not bring deletions back»).
//
// The three are given to user sessions only, and the session is judged before the deletion ID is
// looked up, so that whether an ID exists makes no difference to a connection's answer. The service
// judges it before calling; each entry here judges it again first, so that a caller that reaches the
// kernel otherwise gets the same answer.
//
// The cancellation checks, in this order: a user session (`insufficient_scope`); a whole slot's
// deletion by that ID (`not_found` (`deletion`), with `use: "resolve_cancel"` for a privacy
// deletion's ID); cancelled already: its first result again, whatever the time, rebuilt from its
// event (no event recorded, no `replayed`); executed, or pending past its expiry: `item_closed`
// (`expired`, with `expires_at` only). Then, in the tenant's write transaction, `deletion.cancelled`
// with `restored_items` (the items the confirmation closed, by its `superseded_items`), appended and
// applied: the slot is no longer frozen, the items open again. After the commit the register entry
// becomes `cancelled`; a failure there is left to normal opening's reconciliation, as for a privacy
// deletion (./deletion-cancel.ts).

import type { Instant, JsonValue, Seq, SlotId } from "@fluxvita/saveslot-contract-core";
import { applyEvents, eventsOf } from "../apply/index.ts";
import type { NewEvent } from "../log/build.ts";
import { noteEffect } from "../log/effect.ts";
import { appendOperation, readMetaBlocks, readTail } from "../log/log.ts";
import { digest, limitOf, logPosition, pageAfter, positionOf, rangeOf } from "../read/index.ts";
import type { KeySpec } from "../read/order-sql.ts";
import { cmpKeys } from "../read/rows.ts";
import type { AnchorStore, DeletionId, TenantId } from "../store/anchor.ts";
import type { ReadTx, TenantStore, Tx } from "../store/ports.ts";
import { restoreCount } from "../store/restore-point.ts";
import { WriteError } from "../write/errors.ts";
import { requestKeyOf } from "../write/request-key.ts";
import type { OpsContext } from "./context.ts";
import { deletionStatesOf, type PlaceState } from "./deletion-states.ts";
import { type AfterCommit, advanceToEnd } from "./high-water.ts";
import { residueStatus } from "./purge-residue.ts";
import { isUser, itemTypes } from "./slot-deletion.ts";

/** The states of a whole slot's deletion (04-contract-types §8.9, §8.10). */
export type SlotDeletionStateName = "pending" | "cancelled" | "executed";

/** 04-contract-types §8.8 `SlotsCancelDeletionResult`. */
export interface SlotDeletionCancelReceipt {
  readonly deletion: string;
  /** The cancellation event's `seq`. */
  readonly seq: Seq;
  /**
   * `name`: the slot's current name, also in a repeated cancellation's (renamed since: the new
   * one); not given once the slot has later been executed (confirmed again and executed).
   */
  readonly slot: { readonly slot_id: string; readonly name?: string };
  /** The items closed at the confirmation and restored to open: at most 50, with the total. */
  readonly items_restored: readonly { readonly item: string; readonly type: string }[];
  readonly items_restored_total: number;
  readonly cancelled_at: Instant;
}

/** 04-contract-types §8.9 `SlotsDeletionStatusResult`. */
export interface SlotDeletionStatus {
  readonly kind: "slot";
  readonly deletion: string;
  readonly slot_id: string;
  /** Before execution only: the slot's name is cleared with the deletion. */
  readonly name?: string;
  readonly state: SlotDeletionStateName;
  /** Not given when the log does not have the confirmation (`SlotDeletionRow`). */
  readonly confirmed_at?: Instant;
  /** For an immediate deletion, the instant of confirmation. */
  readonly expires_at: Instant;
  readonly cancelled_at?: Instant;
  /** The recording instant of the tombstone. */
  readonly executed_at?: Instant;
  /** Past its expiry and not yet executed. */
  readonly overdue?: true;
  /** Each place's state, as the `delete` receipt gives it (./deletion-states.ts). */
  readonly states: readonly PlaceState[];
}

/** One entry of `slots.list_deletions` (04-contract-types §8.10 `SlotsListDeletionsResult`). */
export interface ListedSlotDeletion {
  readonly deletion: string;
  readonly slot_id: string;
  /** While the slot still exists (pending, or cancelled and not executed since). */
  readonly name?: string;
  readonly state: SlotDeletionStateName;
  /** Not given when the log does not have the confirmation (`SlotDeletionRow`). */
  readonly confirmed_at?: Instant;
  readonly expires_at: Instant;
  readonly cancelled_at?: Instant;
  readonly executed_at?: Instant;
  readonly overdue?: true;
}

/**
 * `slots.list_deletions` parameters (04-contract-types §8.10), but `kind`, which the service checks
 * (`slot` only); `position` is the service's unsigned page, as in `connections.list`.
 */
export interface ListSlotDeletionsParams {
  /** Not given: all. */
  readonly state?: SlotDeletionStateName;
  readonly limit?: number;
  readonly position?: string;
}

/** `slots.list_deletions`'s result, the page's position unsigned (the service wraps it as `next_cursor`). */
export interface ListSlotDeletionsResult {
  readonly total: number;
  /** Newest confirmation first. */
  readonly deletions: readonly ListedSlotDeletion[];
  readonly next_position?: string;
}

/** The longest `items_restored` (04-contract-types §8.8: at most 50, with the total). */
const LIST_LIMIT = 50;

const userSessionOnly = (operation: string) =>
  new WriteError("insufficient_scope", `${operation} is for user sessions`, {
    required_scope: "user_session",
  });

/** No whole slot's deletion by this ID (04-contract-types §9 `not_found`, `deletion`). */
const noSuchDeletion = (extra: { readonly use?: "resolve_cancel" } = {}) =>
  new WriteError("not_found", "no such whole-slot deletion", {
    reason: "deletion",
    param: "deletion",
    ...extra,
  });

/**
 * A whole slot's deletion as the deletions table and its confirmation event say. One a later
 * deletion's tombstone lists (`listed`) may have come to the log by that tombstone alone, made up at
 * a restore of an older backup (03-deletion «An entry for a whole-slot deletion»): it is
 * `cancelled`, and the log may lack its cancellation, and its confirmation too.
 */
interface SlotDeletionRow {
  readonly id: string;
  readonly slot: string;
  readonly state: SlotDeletionStateName;
  readonly dueAt: Instant;
  readonly listed: boolean;
  /** Its confirmation event in this log; none when the log does not have it. */
  readonly confirmed?: { readonly seq: Seq; readonly at: Instant };
}

const ROW_SQL = `SELECT d.id, COALESCE(d.slot_id, e.slot) AS slot, d.state, d.due_at, d.confirmed_seq,
         d.closed_by, e.at, e.type
  FROM deletions d LEFT JOIN log_events e ON e.seq = d.confirmed_seq
  WHERE d.kind = 'slot' AND (e.seq IS NOT NULL OR d.closed_by IS NOT NULL)`;

type RawRow = {
  id: string;
  slot: string;
  state: string;
  due_at: string;
  confirmed_seq: unknown;
  closed_by: string | null;
  at: string | null;
  type: string | null;
};

/** The whole slot deletions `where` picks, with `params`. */
async function slotDeletionRows(
  tx: ReadTx,
  where: string,
  params: readonly string[],
): Promise<SlotDeletionRow[]> {
  const { rows } = await tx.query<RawRow>(`${ROW_SQL} ${where}`, params as never);
  // The `seq` a tombstone lists may be of the log the restored one replaced: it is this deletion's
  // confirmation only when the event there says so.
  const listed = rows.filter((x) => x.closed_by !== null && x.type === "deletion.confirmed");
  const meta =
    listed.length === 0
      ? new Map<Seq, Map<string, JsonValue>>()
      : await readMetaBlocks(
          tx,
          listed.map((x) => Number(x.confirmed_seq) as Seq),
        );
  return rows.map((x) => {
    const seq = Number(x.confirmed_seq) as Seq;
    const own =
      x.closed_by === null ||
      (meta.get(seq)?.get("target") as { deletion?: unknown } | undefined)?.deletion === x.id;
    return {
      id: x.id,
      slot: x.slot,
      state: x.state as SlotDeletionStateName,
      dueAt: x.due_at as Instant,
      listed: x.closed_by !== null,
      ...(own ? { confirmed: { seq, at: x.at as Instant } } : {}),
    };
  });
}

/** Whole slot deletion `id`, if there is one. */
async function slotDeletionRow(tx: ReadTx, id: string): Promise<SlotDeletionRow | undefined> {
  return (await slotDeletionRows(tx, "AND d.id = $1", [id]))[0];
}

/** The slot's name while it exists (pending, or cancelled and not executed since). */
async function nameOf(tx: ReadTx, slot: string): Promise<string | undefined> {
  const r = await tx.query<{ name: string }>("SELECT name FROM slots WHERE id = $1", [slot]);
  return r.rows[0]?.name;
}

/**
 * The first event of `type` after the confirmation of `d` whose `target` names it, by its metadata
 * (kept by a later tombstone of the slot, 09-event-format «Deleting a whole slot»): its `seq`,
 * instant and metadata blocks. None without the confirmation: a log is cut at one place.
 */
async function eventNaming(
  tx: ReadTx,
  type: "deletion.cancelled" | "deletion.executed",
  d: SlotDeletionRow,
): Promise<{ seq: Seq; at: Instant; meta: Map<string, JsonValue> } | undefined> {
  if (d.confirmed === undefined) return undefined;
  const r = await tx.query<{ seq: unknown; at: string }>(
    "SELECT seq, at FROM log_events WHERE type = $1 AND slot = $2 AND seq > $3 ORDER BY seq",
    [type, d.slot, d.confirmed.seq],
  );
  if (r.rows.length === 0) return undefined;
  const meta = await readMetaBlocks(
    tx,
    r.rows.map((x) => Number(x.seq) as Seq),
  );
  for (const x of r.rows) {
    const seq = Number(x.seq) as Seq;
    const m = meta.get(seq);
    if ((m?.get("target") as { deletion?: unknown } | undefined)?.deletion === d.id)
      return { seq, at: x.at as Instant, meta: m as Map<string, JsonValue> };
  }
  return undefined;
}

/**
 * A cancelled deletion's receipt, from its cancellation event: the same function for the first
 * result and for every one after, so a cancellation sent again gets the first result (04-contract
 * «slots.cancel_deletion»), but the slot's `name` once the slot is gone. With no such event in the
 * log (`SlotDeletionRow`), there is no first result to give: `item_closed` (`cancelled`).
 */
async function cancelledReceipt(
  tx: ReadTx,
  d: SlotDeletionRow,
): Promise<SlotDeletionCancelReceipt> {
  const ev = await eventNaming(tx, "deletion.cancelled", d);
  if (ev === undefined && d.listed)
    throw new WriteError("item_closed", "the deletion is already cancelled", {
      reason: "cancelled",
    });
  if (ev === undefined)
    throw new WriteError("internal", "a cancelled deletion with no cancellation in the log", {
      reason: "inconsistent",
    });
  const items = await itemTypes(
    tx,
    d.slot,
    (ev.meta.get("restored_items") ?? []) as string[],
    "an item a cancellation restored",
  );
  const name = await nameOf(tx, d.slot);
  return {
    deletion: d.id,
    seq: ev.seq,
    slot: { slot_id: d.slot, ...(name !== undefined ? { name } : {}) },
    items_restored: items.slice(0, LIST_LIMIT),
    items_restored_total: items.length,
    cancelled_at: ev.at,
  };
}

/**
 * The items the confirmation closed (its `superseded_items`, each with `item.superseded`, reason
 * `deleted`), to open again: those still superseded. Nothing in the slot changes them in the grace
 * period (03-deletion «Deleting a whole slot»), so this is all of them.
 */
async function itemsToRestore(tx: ReadTx, d: SlotDeletionRow): Promise<string[]> {
  if (d.confirmed === undefined)
    throw new WriteError("internal", "a pending deletion with no confirmation in the log", {
      reason: "inconsistent",
    });
  const head = (await readMetaBlocks(tx, [d.confirmed.seq])).get(d.confirmed.seq);
  const closed = (head?.get("superseded_items") ?? []) as string[];
  if (closed.length === 0) return [];
  const r = await tx.query<{ id: string }>(
    "SELECT id FROM pending_items WHERE id = ANY($1) AND state = 'superseded'",
    [[...closed]] as never,
  );
  const still = new Set(r.rows.map((x) => x.id));
  return closed.filter((x) => still.has(x));
}

/**
 * Appends `deletion.cancelled` of whole slot deletion `d` (09-event-format «Deleting a whole slot»: no
 * `results`, `restated` or `recreated`; the items in `restored_items`) and applies it: its `seq`.
 * The caller holds the write lock.
 */
async function appendSlotCancellation(
  tx: Tx,
  d: SlotDeletionRow,
  by: {
    readonly actor: OpsContext["actor"];
    readonly now: OpsContext["now"];
    /** The caller's request key and task; none for the restore flow's. */
    readonly head: Readonly<Record<string, JsonValue>>;
    /** 09 §5.9 `target.origin`: `restore_cancel` is appended as `system`, `trigger: "restore"`. */
    readonly origin: "request" | "restore_cancel";
  },
  restored: readonly string[],
): Promise<Seq> {
  const policy = await tx.query<{ policy_version: unknown; frozen_by: string | null }>(
    "SELECT policy_version, frozen_by FROM slots WHERE id = $1",
    [d.slot],
  );
  const slot = policy.rows[0];
  if (slot === undefined || slot.frozen_by !== d.id)
    throw new WriteError("internal", "the slot is not frozen by the deletion to cancel", {
      reason: "inconsistent",
    });
  const self = (((await readTail(tx))?.seq ?? 0) + 1) as Seq;
  const op = await appendOperation(tx, {
    actor: by.actor,
    now: by.now,
    events: [
      {
        type: "deletion.cancelled",
        slot: d.slot as SlotId,
        ...(by.actor === "system" ? { trigger: "restore" } : {}),
        blocks: {
          ctx: {
            now: by.now,
            today: by.now.slice(0, 10),
            ruleset_version: 1,
            policy_version: Number(slot.policy_version ?? 1),
          },
          ...by.head,
          target: { deletion: d.id, origin: by.origin },
          ...(restored.length > 0 ? { restored_items: [...restored] } : {}),
        },
      } as NewEvent,
    ],
  });
  const seq = op.events[0]?.seq as Seq;
  if (seq !== self)
    throw new WriteError("internal", "the cancellation did not get the seq worked out for it", {
      reason: "inconsistent",
    });
  await applyEvents(tx, eventsOf(op));
  return seq;
}

/**
 * Cancels whole slot deletion `params.deletion` within its grace period (04-contract
 * «slots.cancel_deletion»; 03-deletion «Deleting a whole slot», "Cancellation").
 *
 * A user session only, judged before the ID is looked up: a connection gets `insufficient_scope`
 * (`required_scope: "user_session"`) whatever the ID. Then, for a user session, in this order:
 * - an ID that is no deletion: `not_found` (`deletion`); a privacy deletion's ID: the same, with
 *   `use: "resolve_cancel"` and nothing else about it;
 * - cancelled already: the first result again, whatever the time, no event recorded and no
 *   `replayed`, with the slot's current `name`; left out once the slot has since been confirmed
 *   again and executed; `item_closed` (`cancelled`) when the log does not have the cancellation;
 * - executed, or pending past its expiry: `item_closed` (`expired`) with `expires_at` only.
 * No version is checked. It takes no `Idempotency-Key`. Otherwise, in the tenant's write
 * transaction: `deletion.cancelled` with `restored_items` (the items the confirmation closed, open
 * again as they were), the slot no longer frozen with the same `slot_id`, tables and data; then,
 * after the commit, the register entry becomes `cancelled` (03-deletion «The deletion register:
 * restoring a backup does not bring deletions back»). The receipt: the deletion, the cancellation's
 * `seq`, the slot, `items_restored` (at most 50) with its total, `cancelled_at`.
 */
export async function cancelSlotDeletion(
  store: TenantStore,
  anchor: AnchorStore,
  ctx: OpsContext,
  params: { readonly deletion: string },
  o: AfterCommit = {},
): Promise<SlotDeletionCancelReceipt> {
  const { receipt, cancelled, seq, restores } = await store.write(async (tx) => {
    // 1. The session, before the ID is looked up.
    if (!(await isUser(tx, ctx.actor))) throw userSessionOnly("slots.cancel_deletion");
    // 2. A whole slot's deletion by this ID.
    const kind = await deletionKindOf(tx, params.deletion as DeletionId);
    if (kind === undefined) throw noSuchDeletion();
    if (kind === "privacy") throw noSuchDeletion({ use: "resolve_cancel" });
    const d = (await slotDeletionRow(tx, params.deletion)) as SlotDeletionRow;
    const rc = await restoreCount(tx);
    // 3. Cancelled already: the first result, whatever the time and whatever came after.
    if (d.state === "cancelled") {
      const r = await cancelledReceipt(tx, d);
      return { receipt: r, seq: r.seq, restores: rc, cancelled: undefined };
    }
    // 4. Past its grace period: executed, or due and not yet executed.
    if (d.state === "executed" || Date.parse(ctx.now) >= Date.parse(d.dueAt)) {
      throw new WriteError("item_closed", "the deletion's grace period is over", {
        reason: "expired",
        expires_at: d.dueAt,
      } as never);
    }
    const key = requestKeyOf(ctx.actor, ctx.task, {
      content: JSON.stringify({ deletion: d.id }),
    });
    const s = await appendSlotCancellation(
      tx,
      d,
      {
        actor: ctx.actor,
        now: ctx.now,
        head: { ...key.block, ...(ctx.task !== null ? { task: ctx.task } : {}) },
        origin: "request",
      },
      await itemsToRestore(tx, d),
    );
    // Read back as a cancellation sent again reads it.
    const after = (await slotDeletionRow(tx, d.id)) as SlotDeletionRow;
    return { receipt: await cancelledReceipt(tx, after), seq: s, restores: rc, cancelled: d };
  });
  if (cancelled !== undefined) {
    // Committed: the register entry is cancelled. A failure here is left to reconciliation.
    try {
      const a = await anchor.read(ctx.tenant as TenantId);
      const entry = a.deletions.find((x) => x.deletion === cancelled.id);
      if (entry !== undefined) {
        await anchor.putDeletion(ctx.tenant as TenantId, { ...entry, state: "cancelled" });
      }
    } catch {
      // Normal opening's reconciliation moves pending to cancelled (the log has the event).
    }
    await advanceToEnd(store, anchor, ctx.tenant as TenantId, o);
  }
  return noteEffect(receipt, {
    effect: cancelled !== undefined ? "appended" : "replayed",
    seq,
    restores,
  });
}

/**
 * When deletion `d` was cancelled or executed, by its event; for a pending one, neither, nor for one
 * whose cancellation the log does not have (`SlotDeletionRow`).
 */
async function closedAt(
  tx: ReadTx,
  d: SlotDeletionRow,
): Promise<{ cancelled_at?: Instant; executed_at?: Instant }> {
  if (d.state === "pending") return {};
  const type = d.state === "cancelled" ? "deletion.cancelled" : "deletion.executed";
  const ev = await eventNaming(tx, type, d);
  if (ev === undefined && d.listed) return {};
  if (ev === undefined)
    throw new WriteError("internal", `a ${d.state} deletion with no event closing it`, {
      reason: "inconsistent",
    });
  return d.state === "cancelled" ? { cancelled_at: ev.at } : { executed_at: ev.at };
}

/** One deletion as the list and the status give it, but `states`. */
async function listedOf(tx: ReadTx, d: SlotDeletionRow, now: string): Promise<ListedSlotDeletion> {
  // The slot's row is there until the tombstone: its name only then (cleared with the deletion).
  const name = d.state === "executed" ? undefined : await nameOf(tx, d.slot);
  return {
    deletion: d.id,
    slot_id: d.slot,
    ...(name !== undefined ? { name } : {}),
    state: d.state,
    ...(d.confirmed !== undefined ? { confirmed_at: d.confirmed.at } : {}),
    expires_at: d.dueAt,
    ...(await closedAt(tx, d)),
    ...(d.state === "pending" && Date.parse(now) >= Date.parse(d.dueAt)
      ? { overdue: true as const }
      : {}),
  };
}

/**
 * Whole slot deletion `params.deletion` as it stands (04-contract «slots.deletion_status»), in any
 * state: pending, cancelled or executed. Read-only.
 *
 * A user session only, judged before the ID is looked up: a connection gets `not_found` (`item`),
 * as for an ID that does not exist, whatever the ID. For a user session, an ID that is not a whole
 * slot's deletion is `not_found` (`deletion`). The result: `kind: "slot"`, the deletion, its
 * `slot_id`, the slot's `name` before execution only, the state, the instants of confirmation,
 * expiry and cancellation or execution (those the log has), `overdue` once past its expiry and not
 * executed, and each place's state (`states`, as in the `delete` receipt; `local` as there).
 */
export async function slotDeletionStatus(
  store: TenantStore,
  ctx: OpsContext,
  params: { readonly deletion: string; readonly local?: boolean },
): Promise<SlotDeletionStatus> {
  return store.read(async (tx) => {
    if (!(await isUser(tx, ctx.actor)))
      throw new WriteError("not_found", "no such item", { reason: "item", param: "id" });
    const d = await slotDeletionRow(tx, params.deletion);
    if (d === undefined) throw noSuchDeletion();
    const { deletion: _d, slot_id, ...rest } = await listedOf(tx, d, ctx.now);
    return {
      kind: "slot",
      deletion: d.id,
      slot_id,
      ...rest,
      states: await deletionStatesOf(tx, {
        id: d.id,
        now: ctx.now,
        ...(params.local !== undefined ? { local: params.local } : {}),
        ...(store.residueMode !== undefined ? { residueMode: store.residueMode } : {}),
        notDone: residueStatus(store),
      }),
    };
  });
}

/** The list's order: the confirmation's `seq`, newest first, 0 without one; then the ID. */
const LIST_KEYS: readonly KeySpec[] = [
  { type: "count", dir: "desc" },
  { type: "text", dir: "asc" },
];

const STATES: readonly SlotDeletionStateName[] = ["pending", "cancelled", "executed"];

/**
 * The tenant's whole slot deletions (04-contract «slots.list_deletions»), newest confirmation
 * first and those whose confirmation the log does not have last, by ID, filtered by `state`, paged
 * as `connections.list`; those the user holds no receipt for included (confirmed elsewhere,
 * regenerated by a restore, imported). Read-only.
 *
 * A user session only: a connection gets `insufficient_scope` (`required_scope: "user_session"`).
 * A page position no longer valid is `handle_expired`, as on other lists. Each entry: the deletion,
 * its `slot_id`, the slot's `name` while the slot exists, the state, the instants, `overdue`.
 */
export async function listSlotDeletions(
  store: TenantStore,
  ctx: OpsContext,
  params: ListSlotDeletionsParams = {},
): Promise<ListSlotDeletionsResult> {
  return store.read(async (tx) => {
    if (!(await isUser(tx, ctx.actor))) throw userSessionOnly("slots.list_deletions");
    const p = params as unknown as Readonly<Record<string, unknown>>;
    for (const k of Object.keys(p)) {
      if (!["state", "limit", "position"].includes(k))
        throw new WriteError("invalid_argument", `unknown parameter ${k}`, {
          reason: "malformed",
          param: k,
        });
    }
    const state = p["state"];
    if (state !== undefined && !STATES.includes(state as SlotDeletionStateName))
      throw new WriteError("invalid_argument", "state is pending, cancelled or executed", {
        reason: "malformed",
        param: "state",
      });
    const keysOf = (d: SlotDeletionRow) => [d.confirmed?.seq ?? 0, d.id] as const;
    const rows = (
      await slotDeletionRows(
        tx,
        state !== undefined ? "AND d.state = $1" : "",
        state !== undefined ? [state as string] : [],
      )
    ).sort((a, b) => cmpKeys(LIST_KEYS, keysOf(a), keysOf(b)));
    const limit = limitOf(p as never);
    const identity = digest({ op: "slots.list_deletions", state: (state ?? null) as never });
    const restore = await restoreCount(tx);
    const latest = await logPosition(tx);
    const position = await positionOf(tx, p as never, {
      identity,
      specs: LIST_KEYS,
      restoreCount: restore,
      range: rangeOf(ctx.visibility),
      latest,
    });
    const { page, next } = pageAfter(
      rows.map((d) => ({ item: d, keys: keysOf(d) })),
      {
        specs: LIST_KEYS,
        identity,
        position,
        seq: position?.seq ?? latest,
        at: position?.at ?? ctx.now,
        restoreCount: restore,
        range: rangeOf(ctx.visibility),
        limit,
      },
    );
    const deletions: ListedSlotDeletion[] = [];
    for (const d of page) deletions.push(await listedOf(tx, d, ctx.now));
    return {
      total: rows.length,
      deletions,
      ...(next !== undefined ? { next_position: next } : {}),
    };
  });
}

/**
 * The kind of deletion `id` in the deletions table, or `undefined` when there is none: what the
 * service dispatches a deletion ID by (`GET /v1/deletions/{id}`, 05-surfaces §14). It judges no
 * visibility: the caller decides what to answer (a connection asking a whole slot's deletion gets
 * `not_found` (`item`), as for an absent ID).
 */
export async function deletionKindOf(
  tx: ReadTx,
  id: DeletionId,
): Promise<"privacy" | "slot" | undefined> {
  const r = await tx.query<{ kind: string }>("SELECT kind FROM deletions WHERE id = $1", [id]);
  const kind = r.rows[0]?.kind;
  if (kind === undefined || kind === "privacy" || kind === "slot") return kind;
  throw new WriteError("internal", `deletion ${id} is of an unknown kind`, {
    reason: "inconsistent",
  });
}

/**
 * The withdrawal of whole slot deletion `id` the restore flow appends from the register
 * (`restore_cancel`; 03-deletion «An entry for a whole-slot deletion», "Within a slot"), in `tx`, as
 * `system` with `trigger: "restore"`, of the same shape as a caller's (the items the confirmation
 * closed open again, the slot no longer frozen): its `seq`, or undefined when the log has the
 * deletion no longer pending (withdrawn since the restore's rows were read).
 */
export async function appendRestoredSlotCancellation(
  tx: Tx,
  id: string,
  now: OpsContext["now"],
): Promise<Seq | undefined> {
  const d = await slotDeletionRow(tx, id);
  if (d === undefined || d.state !== "pending") return undefined;
  return appendSlotCancellation(
    tx,
    d,
    { actor: "system" as OpsContext["actor"], now, head: {}, origin: "restore_cancel" },
    await itemsToRestore(tx, d),
  );
}
