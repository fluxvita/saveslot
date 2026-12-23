// A whole slot's deletion, previewed and confirmed: the kernel's part of `deletion_preview` and
// `delete` with `kind: "slot"` (docs/spec/04-contract.md «deletion_preview», «delete»;
// 04-contract-types §4.7 `SlotDeletionPreviewResult`, §5.4 `SlotDeleteResult`; 03-data-model/
// 03-deletion.md «Deleting a whole slot», «The deletion register: restoring a backup does not bring
// deletions back»; 09-event-format «Deleting a whole slot»).
//
// The preview is by `slot_id` and needs the slot seen whole; one that is not there, not seen
// whole, or frozen by another whole slot's deletion is `not_found` (`slot`). It binds, for the
// service to sign as `dc_…`: the deletion's ID, allocated now, the slot, the hash of what it states
// and the slot's last event, so that any new event in the slot outdates it (03-deletion «When the
// preview goes stale»), and the restore count. The confirmation checks, in this order: the caller
// sees the bound slot whole (else the answer for a handle never given); a handle confirmed already
// is replayed to the user, and answered as never given to any other caller; expired or restored since is `handle_expired`; the slot's last event or what the
// preview states changed is `preview_outdated`, with the preview now and its binding; then only a
// user session confirms (`insufficient_scope`, `user_session`); a migration in progress in the slot
// refuses it (`migration_in_progress`). With `immediate`, due execution follows the commit at once
// (./slot-deletion-execute.ts).
//
// Then, under the tenant's serial write lock: the registry entry as `intent`, of kind `slot` with
// its slot and the list of the slot's other deletions (03-deletion «An entry for a whole-slot
// deletion»), before the tenant's transaction commits (the register is written first, the table of
// actions there); `deletion.confirmed` at v = 2 with `target.kind` `slot`, `upto` and the list, and
// one `item.superseded` (`deleted`) for each open item of the slot, appended and applied: the slot is
// frozen. After the commit the entry becomes `pending`; a failure there, or a transaction rolled
// back after the `intent`, is left to normal opening's reconciliation, as for a privacy deletion
// (./deletion.ts).
//
// Its events and its registry entry are written for a tenant whose storage is at format 8 only
// (02-architecture «Whole-slot deletion and the storage format»): this release opens no store at
// another format, and the confirmation checks it again inside its transaction.
//
// Not reachable from any surface in this version (07-scope-v1 §7): the service answers
// `not_in_this_version` for `kind: "slot"` and `immediate`.

import { createHash } from "node:crypto";
import {
  type CompiledTable,
  canonicalize,
  deletionEventVersion,
  isId,
  type JsonValue,
  type Seq,
  type SlotId,
  type TenantId,
} from "@fluxvita/saveslot-contract-core";
import { applyEvents, eventsOf } from "../apply/index.ts";
import type { NewEvent } from "../log/build.ts";
import { type CallEffect, noteEffect } from "../log/effect.ts";
import { appendOperation, readMetaBlocks, readTail } from "../log/log.ts";
import { profileOf } from "../read/profile.ts";
import type { Visibility } from "../read/slots.ts";
import { seesWhole } from "../read/sources.ts";
import type { AnchorStore, DeletionEntry, ListedDeletionRef } from "../store/anchor.ts";
import { slotDeletionEntriesAccepted } from "../store/anchor-slot-entries.ts";
import { META_KEYS, STORAGE_FORMAT_VERSION } from "../store/format-v1.ts";
import type { ReadTx, TenantStore, Tx } from "../store/ports.ts";
import { restoreCount } from "../store/restore-point.ts";
import { compiledVersions } from "../write/deletion-row.ts";
import { WriteError } from "../write/errors.ts";
import { findRequest, type RequestKey, requestKeyOf } from "../write/request-key.ts";
import type { OpsContext } from "./context.ts";
import { CONFIRM_NOT_GIVEN } from "./deletion.ts";
import { registerIntent } from "./deletion-registry.ts";
import { deletionStatesOf, type PlaceState } from "./deletion-states.ts";
import { randomCrockford } from "./ids.ts";
import { residueStatus } from "./purge-residue.ts";
import { executeSlotDeletion, type SlotExecutionDeferral } from "./slot-deletion-execute.ts";

/** The grace period of a whole slot's deletion (03-deletion «Deleting a whole slot»: 7 days). */
export const SLOT_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

/** The longest `items_closed` (04-contract-types §4.7: at most 50, with the total). */
const LIST_LIMIT = 50;

/** What a whole slot's deletion keeps (04-contract-types §5.4 `retained_metadata`). */
const RETAINED_METADATA = ["event_headers", "row_existence", "actors_and_intents"] as const;

/** What a whole slot's confirmation handle binds (04-contract §15), besides the tenant. */
export interface SlotDeletionBinding {
  /** The deletion's ID, allocated at the preview: a confirmed handle is known by it. */
  readonly deletion: string;
  readonly kind: "slot";
  readonly slot: string;
  /** The hash of what the preview states (`SlotPreviewSummary`), its event's `summary`. */
  readonly hash: string;
  /** The slot's last event when previewed: a later one outdates the handle. */
  readonly seq: Seq;
  readonly restoreCount: number;
}

/** Whether a handle's binding is a whole slot's (the service's dispatch on `delete`). */
export const isSlotBinding = (b: Readonly<Record<string, unknown>>): boolean =>
  b["kind"] === "slot";

/** 04-contract-types §4.7 `SlotDeletionPreviewResult`, but the handle, which the service signs. */
export interface SlotDeletionPreview {
  readonly kind: "slot";
  readonly slot: { readonly slot_id: string; readonly name: string; readonly sv: number };
  readonly totals: { readonly tables: number; readonly rows: number; readonly sources: number };
  readonly items_closed: readonly { readonly item: string; readonly type: string }[];
  readonly items_closed_total: number;
  readonly pending_deletions: readonly { readonly deletion: string; readonly expires_at: string }[];
  /** A user session's only: other principals' IDs and names are not a connection's to see. */
  readonly scoped_connections?: readonly { readonly id: string; readonly name: string }[];
  readonly scoped_connections_total: number;
  readonly grace_until: string;
  readonly not_deleted: readonly {
    readonly kind: "external_file" | "retained_metadata" | "connection_names";
  }[];
  readonly local_deferred?: true;
}

export interface SlotPreviewOutcome {
  readonly preview: SlotDeletionPreview;
  readonly binding: SlotDeletionBinding;
}

/** 04-contract-types §5.4 `SlotDeleteResult`, but the Artifacts, which the service lists. */
/**
 * What a replayed whole slot's receipt leaves out and lists in `omitted` (04-contract §14 «What a
 * replay returns»): worked out on the state at the confirmation, which the log does not record, and
 * never worked out again on the state at the replay. `affected_artifacts` is the service's.
 */
export const SLOT_REPLAY_OMITTED = [
  "totals",
  "pending_deletions",
  "scoped_connections",
  "affected_artifacts",
  "not_deleted",
] as const;

/** The preview's parts a replayed receipt leaves out. */
type NotReplayed =
  | "totals"
  | "pending_deletions"
  | "scoped_connections"
  | "scoped_connections_total"
  | "not_deleted";

export interface SlotDeletionReceipt
  extends Omit<SlotDeletionPreview, "kind" | "slot" | "grace_until" | NotReplayed>,
    Partial<Pick<SlotDeletionPreview, NotReplayed>> {
  readonly deletion: {
    readonly id: string;
    readonly expires_at: string;
    readonly cancel_with?: { readonly op: "slots.cancel_deletion"; readonly deletion: string };
  };
  readonly seq: Seq;
  readonly kind: "slot";
  /**
   * `name` is given while the slot is there: not once it is carried out (cleared with it), as on an
   * immediate receipt whose execution completed and on a receipt replayed after the execution. An
   * immediate receipt whose execution was deferred gives it: the slot is not carried out yet, and
   * the caller is the user who confirmed it.
   */
  readonly slot: { readonly slot_id: string; readonly name?: string };
  /**
   * With `immediate` only (04-contract-types §5.4 `SlotDeleteResult.execution`): `executed`, the
   * execution has completed; `deferred`, confirmed, and due execution completes it later. A replayed
   * receipt gives the execution's state now, not the one its first receipt gave.
   */
  readonly execution?: "executed" | "deferred";
  readonly states: readonly PlaceState[];
  readonly retained_metadata: typeof RETAINED_METADATA;
  readonly replayed?: true;
  /** A replayed receipt's only: the parts it leaves out. */
  readonly omitted?: readonly (typeof SLOT_REPLAY_OMITTED)[number][];
}

/** The slot as a whole slot's deletion reads it: frozen or not, with its current definition. */
interface SlotNow {
  readonly slot: string;
  readonly name: string;
  readonly sv: number;
  readonly policyVersion: number;
  readonly frozen: boolean;
  readonly tables: readonly CompiledTable[];
}

/**
 * The slot `slot` with its current definition, read as stored (../write/deletion-row.ts
 * `compiledVersions`: also while the slot is frozen, for a replayed receipt; its tables are counted,
 * never given); undefined when it has no row (removed, never there) or no current version.
 */
async function slotNow(tx: ReadTx, slot: string): Promise<SlotNow | undefined> {
  const r = await tx.query<{
    name: string;
    current_sv: unknown;
    policy_version: unknown;
    frozen_by: string | null;
  }>(
    "SELECT name, current_sv, policy_version, frozen_by FROM slots WHERE id = $1 AND current_sv IS NOT NULL",
    [slot],
  );
  const row = r.rows[0];
  if (row === undefined) return undefined;
  const sv = Number(row.current_sv);
  const compiled = (await compiledVersions(tx, slot)).find((c) => c.sv === sv);
  if (compiled === undefined) return undefined;
  return {
    slot,
    name: row.name,
    sv,
    policyVersion: Number(row.policy_version ?? 1),
    frozen: row.frozen_by !== null,
    tables: compiled.tables,
  };
}

/** The slot's last event: any later one outdates a preview of its deletion. */
async function lastEventOf(tx: ReadTx, slot: string): Promise<Seq> {
  const r = await tx.query<{ m: unknown }>("SELECT max(seq) AS m FROM log_events WHERE slot = $1", [
    slot,
  ]);
  return Number(r.rows[0]?.m ?? 0) as Seq;
}

/** Whether `actor` is the tenant's user (a user session), not a connection instance. */
export async function isUser(tx: ReadTx, actor: string): Promise<boolean> {
  const r = await tx.query<{ kind: string }>("SELECT kind FROM principals WHERE id = $1", [actor]);
  return r.rows[0]?.kind === "user";
}

/** The open items of the slot, by ID: all closed at the confirmation. */
async function openItemsOf(tx: ReadTx, slot: string): Promise<{ item: string; type: string }[]> {
  // A privacy deletion's `deletion` item is not one of these: it is derived from the deletions
  // table, and stays open (03-deletion «Deleting a whole slot», "What is going on in the slot").
  const r = await tx.query<{ id: string; type: string }>(
    `SELECT id, type FROM pending_items
     WHERE slot_id = $1 AND state = 'open' AND type <> 'deletion' ORDER BY id`,
    [slot],
  );
  return r.rows.map((x) => ({ item: x.id, type: x.type }));
}

/** Every deletion confirmed in the slot, both kinds, by its confirmation: state and expiry. */
export async function deletionsOf(
  tx: ReadTx,
  slot: string,
): Promise<{ id: string; kind: string; state: string; dueAt: string }[]> {
  const r = await tx.query<{ id: string; kind: string; state: string; due_at: string }>(
    `SELECT d.id, d.kind, d.state, d.due_at FROM deletions d
     JOIN log_events e ON e.seq = d.confirmed_seq
     WHERE e.slot = $1 ORDER BY d.confirmed_seq, d.id`,
    [slot],
  );
  return r.rows.map((x) => ({ id: x.id, kind: x.kind, state: x.state, dueAt: x.due_at }));
}

/**
 * The connection instances whose range holds this slot only of the slots there now (its slots
 * removed or frozen since left out), not revoked: they can do nothing once it is deleted.
 */
async function scopedConnectionsOf(
  tx: ReadTx,
  slot: string,
): Promise<{ id: string; name: string }[]> {
  const live = new Set(
    (
      await tx.query<{ id: string }>("SELECT id FROM slots WHERE frozen_by IS NULL OR id = $1", [
        slot,
      ])
    ).rows.map((x) => x.id),
  );
  const r = await tx.query<{ id: string; name: string | null; slots: string }>(
    `SELECT id, name, slots FROM principals
     WHERE kind = 'connection' AND state <> 'revoked' AND slots IS NOT NULL ORDER BY id`,
  );
  return r.rows.flatMap((x) => {
    const range = (JSON.parse(x.slots) as string[]).filter((s) => live.has(s));
    return range.length === 1 && range[0] === slot ? [{ id: x.id, name: x.name ?? "" }] : [];
  });
}

/**
 * The highest table and rule IDs any version of the slot holds, given-up ones included (09 §5.9
 * `max_ids`, §1.4), by their numeric part; `null` for none.
 */
async function maxIdsOf(
  tx: ReadTx,
  slot: string,
): Promise<{ table: string | null; rule: string | null }> {
  let table = 0;
  let rule = 0;
  for (const c of await compiledVersions(tx, slot)) {
    for (const t of c.tables) {
      table = Math.max(table, Number(t.id.slice(1)));
      if (t.kind === "derived") rule = Math.max(rule, Number(t.rule.id.slice(1)));
    }
  }
  return { table: table > 0 ? `t${table}` : null, rule: rule > 0 ? `r${rule}` : null };
}

/** What the preview states of the slot, its `deletion_preview` result but the handle. */
async function previewIn(
  tx: ReadTx,
  s: SlotNow,
  o: { readonly now: string; readonly user: boolean; readonly local?: boolean },
): Promise<{ preview: SlotDeletionPreview; items: { item: string; type: string }[] }> {
  // The rows: the live rows of its base tables, as `catalog`'s profile counts them.
  let rows = 0;
  for (const t of s.tables) {
    if (t.kind !== "base") continue;
    rows += (await profileOf(tx, t))?.rows ?? 0;
  }
  const sources = await tx.query<{ n: unknown; files: unknown }>(
    `SELECT count(*) AS n, count(*) FILTER (WHERE kind = 'file_ref') AS files FROM sources
     WHERE slot_id = $1 AND deletion_state <> 'removed'`,
    [s.slot],
  );
  const items = await openItemsOf(tx, s.slot);
  const pending = (await deletionsOf(tx, s.slot)).filter(
    (d) => d.kind === "privacy" && d.state === "pending",
  );
  const connections = await scopedConnectionsOf(tx, s.slot);
  const files = Number(sources.rows[0]?.files ?? 0);
  return {
    preview: {
      kind: "slot",
      slot: { slot_id: s.slot, name: s.name, sv: s.sv },
      totals: { tables: s.tables.length, rows, sources: Number(sources.rows[0]?.n ?? 0) },
      items_closed: items.slice(0, LIST_LIMIT),
      items_closed_total: items.length,
      pending_deletions: pending.map((d) => ({ deletion: d.id, expires_at: d.dueAt })),
      ...(o.user ? { scoped_connections: connections } : {}),
      scoped_connections_total: connections.length,
      grace_until: new Date(Date.parse(o.now) + SLOT_GRACE_MS).toISOString(),
      not_deleted: [
        ...(files > 0 ? [{ kind: "external_file" as const }] : []),
        { kind: "retained_metadata" as const },
        { kind: "connection_names" as const },
      ],
      ...(o.local === true ? { local_deferred: true as const } : {}),
    },
    items,
  };
}

/**
 * The hash of what the preview states of the slot itself: what only an event in the slot changes
 * (not the instants, nor the connections, whose changes are no event of the slot).
 */
function summaryHash(slot: string, last: Seq, p: SlotDeletionPreview, items: readonly unknown[]) {
  const summary = {
    slot,
    last,
    name: p.slot.name,
    sv: p.slot.sv,
    totals: p.totals,
    items,
    pending: p.pending_deletions,
  };
  return createHash("sha256")
    .update(canonicalize(summary as unknown as JsonValue), "utf8")
    .digest("hex");
}

const notFound = () => new WriteError("not_found", "no such slot", { reason: "slot" });

/**
 * The preview and its binding on the state now, or `not_found` (`slot`): not there, frozen, or not
 * seen whole by the caller (a range of some of its tables only).
 */
async function outcomeIn(
  tx: ReadTx,
  slot: string,
  o: {
    readonly now: string;
    readonly actor: string;
    readonly visibility: Visibility;
    readonly local?: boolean;
    readonly deletion?: string;
  },
): Promise<SlotPreviewOutcome> {
  if (!seesWhole(o.visibility, slot)) throw notFound();
  const s = await slotNow(tx, slot);
  if (s === undefined || s.frozen) throw notFound();
  const { preview, items } = await previewIn(tx, s, {
    now: o.now,
    user: await isUser(tx, o.actor),
    ...(o.local !== undefined ? { local: o.local } : {}),
  });
  const last = await lastEventOf(tx, slot);
  return {
    preview,
    binding: {
      deletion: o.deletion ?? `pi_${randomCrockford(16)}`,
      kind: "slot",
      slot,
      hash: summaryHash(slot, last, preview, items),
      seq: last,
      restoreCount: await restoreCount(tx),
    },
  };
}

/** `slot_id` of a whole slot's preview: an ID only, never a name (names can be reused). */
function slotIdOf(v: unknown): string {
  if (v === undefined)
    throw new WriteError("invalid_argument", "slot_id is required", {
      reason: "missing",
      param: "slot_id",
    });
  if (typeof v !== "string" || !isId("slot", v))
    throw new WriteError(
      "invalid_argument",
      "a whole slot is deleted by its ID (sl_…), not by its name: resolve the name to its slot_id first, as a name can be reused",
      { reason: "malformed", param: "slot_id" },
    );
  return v;
}

/** Previews deleting the whole slot `params.slot_id` (04-contract «deletion_preview»). */
export async function previewSlotDeletion(
  store: TenantStore,
  ctx: OpsContext,
  params: { readonly slot_id: unknown },
  o: { readonly local?: boolean } = {},
): Promise<SlotPreviewOutcome> {
  const slot = slotIdOf(params.slot_id);
  return store.read((tx) =>
    outcomeIn(tx, slot, {
      now: ctx.now,
      actor: ctx.actor,
      visibility: ctx.visibility,
      ...(o.local !== undefined ? { local: o.local } : {}),
    }),
  );
}

/** The answer for a handle the service never gave (./deletion.ts `seenOrNotGiven`), byte for byte. */
const notGiven = () =>
  new WriteError("invalid_argument", CONFIRM_NOT_GIVEN, { reason: "malformed", param: "confirm" });

/** A handle whose slot the caller does not see whole: as one the service never gave. */
function seenOrNotGiven(visibility: Visibility, binding: SlotDeletionBinding): void {
  if (!seesWhole(visibility, binding.slot)) throw notGiven();
}

/** The deletion confirmed with this ID, if any: its confirmation and expiry. */
async function confirmedAs(
  tx: ReadTx,
  id: string,
): Promise<{ seq: Seq; dueAt: string; state: string } | undefined> {
  const r = await tx.query<{ confirmed_seq: unknown; due_at: string; state: string }>(
    "SELECT confirmed_seq, due_at, state FROM deletions WHERE id = $1",
    [id],
  );
  const x = r.rows[0];
  return x === undefined
    ? undefined
    : { seq: Number(x.confirmed_seq) as Seq, dueAt: x.due_at, state: x.state };
}

/**
 * The handle's checks before the state is worked out again, in the contract's order, after the
 * range's: `handle_expired` for an expired one, or one of another restore count.
 */
function expiredOrRestored(binding: SlotDeletionBinding, expired: boolean, rc: number): void {
  if (expired) {
    throw new WriteError("handle_expired", "the confirmation has expired; preview again", {
      reason: "expired",
    });
  }
  if (binding.restoreCount !== rc) {
    throw new WriteError("handle_expired", "the tenant was restored since the preview", {
      reason: "restored",
    });
  }
}

/**
 * The preview on the state now, under the handle's deletion ID; `preview_outdated` when the slot
 * had an event since the preview (with the preview now and its binding), or is gone (frozen by
 * another deletion, removed, out of range: with the refusal).
 */
async function sameAsPreviewed(
  tx: ReadTx,
  binding: SlotDeletionBinding,
  o: {
    readonly now: string;
    readonly actor: string;
    readonly visibility: Visibility;
    readonly local?: boolean;
  },
): Promise<SlotPreviewOutcome> {
  let now: SlotPreviewOutcome;
  try {
    now = await outcomeIn(tx, binding.slot, { ...o, deletion: binding.deletion });
  } catch (e) {
    if (!(e instanceof WriteError)) throw e;
    throw new WriteError("preview_outdated", "what the preview lists has changed", {
      preview_refused: { code: e.code, ...(e.detail as Record<string, unknown>) },
    } as never);
  }
  if (now.binding.seq !== binding.seq || now.binding.hash !== binding.hash) {
    const fresh = { ...now.binding, deletion: `pi_${randomCrockford(16)}` };
    throw new WriteError("preview_outdated", "what the preview lists has changed", {
      preview: now.preview as unknown as JsonValue,
      binding: fresh as unknown as JsonValue,
    } as never);
  }
  return now;
}

/**
 * A whole slot's preview given again by its handle (04-contract «deletion_preview», `{confirm}`):
 * the same preview and binding, or why not, in the contract's order.
 */
export async function repreviewSlotDeletion(
  store: TenantStore,
  ctx: OpsContext,
  input: {
    readonly binding: SlotDeletionBinding;
    readonly expired?: boolean;
    readonly local?: boolean;
  },
): Promise<SlotPreviewOutcome> {
  return store.read(async (tx) => {
    seenOrNotGiven(ctx.visibility, input.binding);
    if ((await confirmedAs(tx, input.binding.deletion)) !== undefined) {
      // From the confirmation on the slot is no slot to any caller: only the user, who can see
      // this deletion, is told it was confirmed, with its ID; any other caller as for a handle never
      // given, as on `delete`.
      if (!(await isUser(tx, ctx.actor))) throw notGiven();
      throw new WriteError("handle_expired", "this deletion was confirmed already", {
        reason: "executed",
        deletion: input.binding.deletion,
      });
    }
    expiredOrRestored(input.binding, input.expired === true, await restoreCount(tx));
    const now = await sameAsPreviewed(tx, input.binding, {
      now: ctx.now,
      actor: ctx.actor,
      visibility: ctx.visibility,
      ...(input.local !== undefined ? { local: input.local } : {}),
    });
    return { preview: now.preview, binding: input.binding };
  });
}

/**
 * The storage format a tenant must be at for a whole slot's deletion to be written (02-architecture
 * §8 «Whole-slot deletion and the storage format»). It keeps older processes out only if whole-slot
 * deletion opens in the release that first writes this format: the release that opens it to the
 * surfaces checks that it still does, and raises the format and this number if not.
 */
export const SLOT_DELETION_FORMAT = 8;

/** The tenant's storage format, as its `meta` has it. */
async function storageFormat(tx: ReadTx): Promise<number> {
  const r = await tx.query<{ value: string }>("SELECT value FROM meta WHERE key = $1", [
    META_KEYS.storageFormat,
  ]);
  return Number(r.rows[0]?.value);
}

/** The deletion's receipt, from what the preview states now. */
function receiptOf(
  preview: SlotDeletionPreview,
  d: {
    readonly id: string;
    readonly seq: Seq;
    readonly dueAt: string;
    readonly items: readonly { item: string; type: string }[];
  },
  states: readonly PlaceState[],
  replayed: boolean,
  immediate = false,
): SlotDeletionReceipt {
  const { kind: _kind, slot, grace_until: _grace, items_closed: _i, ...rest } = preview;
  return {
    deletion: {
      id: d.id,
      expires_at: d.dueAt,
      // No grace period with `immediate`: nothing to cancel it with.
      ...(immediate
        ? {}
        : { cancel_with: { op: "slots.cancel_deletion" as const, deletion: d.id } }),
    },
    seq: d.seq,
    kind: "slot",
    slot: { slot_id: slot.slot_id, name: slot.name },
    ...rest,
    items_closed: d.items.slice(0, LIST_LIMIT),
    items_closed_total: d.items.length,
    states,
    retained_metadata: RETAINED_METADATA,
    ...(replayed ? { replayed: true as const } : {}),
  };
}

/**
 * Confirms the whole slot's deletion a verified handle binds (04-contract «delete»). `handle`: the
 * handle as the caller sent it, the request's content for its request key (09 §5.1).
 *
 * `immediate` (03-deletion «Deleting a whole slot», "Immediately"), after the same checks: the
 * confirmation as without it, but for its due time, the instant of confirmation (`expires_at` that
 * instant); committed first, the register entry `pending` after the commit as usual; then due
 * execution at once on the due-time scan's path (`executeSlotDeletion`, ./slot-deletion-execute.ts,
 * with `ifDueBy` the same instant). The receipt: no `cancel_with`; `execution: "executed"` when the
 * tombstone committed, its `states` read after it (physically deleted), and no slot `name`
 * (cleared with the deletion); `deferred` when it did not (its tables not dropped within their
 * wait, or any error): the confirmation stands, the deletion is pending and overdue, the next
 * due-time scan carries it out, and the call is answered with the receipt, not an error; the slot's
 * `name` is given (the caller is the user who confirmed it, and the slot is not carried out yet). A
 * deferral is told to `onDeferred`, for the host to log it (`tenant_drop_waited` for
 * `drop_waited`, `deletion_overdue` with the reason); after `executed` the host runs the residue
 * clean-up, as after a due run. A replayed receipt is rebuilt from the log (04-contract «delete»):
 * after the execution it carries no slot `name`, and its `execution` is the state now.
 */
export async function confirmSlotDeletion(
  store: TenantStore,
  anchor: AnchorStore,
  ctx: OpsContext,
  input: {
    readonly binding: SlotDeletionBinding;
    readonly handle: string;
    readonly expired?: boolean;
    readonly idempotencyKey?: string;
    /** No grace period: due execution follows the confirmation at once (above). */
    readonly immediate?: boolean;
    /**
     * Told when the execution `immediate` asks for was deferred: why (`drop_waited`, or `error`
     * with the error).
     */
    readonly onDeferred?: (why: SlotExecutionDeferral | "error", error?: unknown) => void;
    /**
     * Told when the execution `immediate` asks for put its tombstone: its `seq` and the privacy
     * deletions carried out with it, for the host to run the residue clean-up, as after a due run.
     * Not told when another process carried it out first (its own run cleans up after it).
     */
    readonly onExecuted?: (r: {
      readonly seq: Seq;
      readonly alsoExecuted: readonly string[];
    }) => void;
    readonly local?: boolean;
  },
): Promise<SlotDeletionReceipt> {
  // While the anchor stores refuse a whole slot's entries (../store/anchor-slot-entries.ts), no
  // slot is frozen: this release could neither cancel nor carry out its deletion. Checked before
  // anything, as the import checks it, whatever anchor store the host gives.
  if (!slotDeletionEntriesAccepted()) {
    throw new WriteError("not_in_this_version", "deleting a whole slot is not in this version", {
      reason: "value",
      param: "kind",
      value: "slot",
    });
  }
  const b = input.binding;
  const immediate = input.immediate === true;
  const statesInput = {
    id: b.deletion,
    now: ctx.now,
    ...(input.local !== undefined ? { local: input.local } : {}),
    ...(store.residueMode !== undefined ? { residueMode: store.residueMode } : {}),
    notDone: residueStatus(store),
  };
  const content = JSON.stringify({ confirm: input.handle });
  const key: RequestKey = requestKeyOf(ctx.actor, ctx.task, {
    content,
    ...(input.idempotencyKey !== undefined
      ? {
          idempotencyKey: input.idempotencyKey,
          fingerprint: createHash("sha256").update(content, "utf8").digest("hex"),
        }
      : {}),
  });
  const look = {
    now: ctx.now,
    actor: ctx.actor,
    visibility: ctx.visibility,
    ...(input.local !== undefined ? { local: input.local } : {}),
  };
  const { receipt, registered, effect } = await store.write(
    async (
      tx,
    ): Promise<{
      receipt: SlotDeletionReceipt;
      effect: CallEffect;
      registered?: DeletionEntry;
    }> => {
      seenOrNotGiven(ctx.visibility, b);
      await findRequest(tx, key, ctx.now, {
        requestKey: ctx.idempotency_window,
        idempotencyKey: ctx.idempotency_key_window,
      });
      const rc = await restoreCount(tx);
      // 1. Confirmed already: its receipt again, the items it closed from its event, the rest as
      // the slot is now (frozen, nothing in it changes but its privacy deletions carried out; or
      // carried out itself).
      // Known by the deletion's row, not by the request key: once the deletion is carried out its
      // tombstone has taken the request key of its confirmation away with the slot (09 §5.9: the
      // rows of `request_keys` for the slot's operations), and the row stays (03-deletion «Deleting
      // a whole slot», "What is deleted, what is kept").
      const was = await confirmedAs(tx, b.deletion);
      if (was !== undefined) {
        // The receipt again for the user only: to any other caller the slot is no slot from the
        // confirmation on, and the handle is answered as one never given (no receipt, deletion ID,
        // slot name or totals).
        if (!(await isUser(tx, ctx.actor))) throw notGiven();
        return {
          receipt: await replayedReceipt(tx, b, was, look, statesInput),
          effect: { effect: "replayed", seq: was.seq, restores: rc },
        };
      }
      // 2. Expired, or restored since the preview; 3. the slot changed since the preview.
      expiredOrRestored(b, input.expired === true, rc);
      const now = await sameAsPreviewed(tx, b, look);
      // A user session only, judged after the handle's checks (04-contract «delete»).
      if (!(await isUser(tx, ctx.actor))) {
        throw new WriteError(
          "insufficient_scope",
          "only the user confirms deleting a whole slot, in a user session",
          { required_scope: "user_session" },
        );
      }
      const migrating = await tx.query(
        "SELECT 1 FROM migrations WHERE slot_id = $1 AND state NOT IN ('switched', 'failed')",
        [b.slot],
      );
      if (migrating.rows.length > 0) {
        throw new WriteError(
          "invalid_argument",
          "a migration is in progress in the slot: confirm again once it finishes or fails",
          { reason: "migration_in_progress" },
        );
      }
      const format = await storageFormat(tx);
      if (format !== STORAGE_FORMAT_VERSION || format < SLOT_DELETION_FORMAT) {
        throw new WriteError(
          "internal",
          `a whole slot's deletion needs storage format ${SLOT_DELETION_FORMAT}`,
          {
            reason: "inconsistent",
          },
        );
      }
      const slot = (await slotNow(tx, b.slot)) as SlotNow;
      const items = await openItemsOf(tx, b.slot);
      const list: ListedDeletionRef[] = (await deletionsOf(tx, b.slot)).map((d) => ({
        deletion: d.id,
        kind: d.kind as ListedDeletionRef["kind"],
      }));
      // With `immediate`, due at the instant of confirmation.
      const dueAt = new Date(Date.parse(ctx.now) + (immediate ? 0 : SLOT_GRACE_MS)).toISOString();
      const self = (((await readTail(tx))?.seq ?? 0) + 1) as Seq;
      const entry: DeletionEntry = {
        deletion: b.deletion,
        kind: "slot",
        state: "intent",
        dueAt,
        confirmedSeq: self,
        sources: [],
        positions: [],
        slotId: b.slot,
        deletions: list,
      };
      // The registry entry first (the register's table of actions), the registry reconciled before
      // it, with the seq the event will get: under this lock it is the tail's next.
      await registerIntent(tx, anchor, ctx.tenant as TenantId, entry);
      const seq = await appendSlotDeletion(tx, {
        id: b.deletion,
        slot: b.slot,
        self,
        dueAt,
        hash: b.hash,
        policyVersion: slot.policyVersion,
        items: items.map((x) => x.item),
        list,
        maxIds: await maxIdsOf(tx, b.slot),
        actor: ctx.actor,
        now: ctx.now,
        head: { ...key.block, ...(ctx.task !== null ? { task: ctx.task } : {}) },
      });
      return {
        receipt: receiptOf(
          now.preview,
          { id: b.deletion, seq, dueAt, items },
          await deletionStatesOf(tx, statesInput),
          false,
          immediate,
        ),
        registered: entry,
        effect: { effect: "appended", seq, restores: rc },
      };
    },
  );
  if (registered !== undefined) {
    // Committed: the registry entry is pending. A failure here is left to reconciliation (intent
    // with the log pending).
    try {
      await anchor.putDeletion(ctx.tenant as TenantId, { ...registered, state: "pending" });
    } catch {
      // The next reconciliation moves intent to pending.
    }
    if (immediate) {
      return noteEffect(
        await executeNow(store, anchor, ctx, {
          receipt,
          statesInput,
          onDeferred: input.onDeferred,
          onExecuted: input.onExecuted,
        }),
        effect,
      );
    }
  }
  return noteEffect(receipt, effect);
}

/**
 * The due execution an immediate confirmation is followed by, once it committed: the receipt with
 * its outcome (`executeSlotDeletion`; above, `confirmSlotDeletion`).
 */
async function executeNow(
  store: TenantStore,
  anchor: AnchorStore,
  ctx: OpsContext,
  o: {
    readonly receipt: SlotDeletionReceipt;
    readonly statesInput: Parameters<typeof deletionStatesOf>[1];
    readonly onDeferred:
      | ((why: SlotExecutionDeferral | "error", error?: unknown) => void)
      | undefined;
    readonly onExecuted:
      | ((r: { readonly seq: Seq; readonly alsoExecuted: readonly string[] }) => void)
      | undefined;
  },
): Promise<SlotDeletionReceipt> {
  const id = o.receipt.deletion.id;
  let deferred: SlotExecutionDeferral | "error" | undefined;
  let error: unknown;
  try {
    const r = await executeSlotDeletion(store, anchor, {
      tenant: ctx.tenant as TenantId,
      id,
      now: ctx.now,
      ifDueBy: ctx.now,
    });
    if (r?.execution === "deferred") deferred = r.why;
    if (r?.execution === "executed") {
      try {
        o.onExecuted?.({ seq: r.seq, alsoExecuted: r.alsoExecuted });
      } catch {
        // The host's clean-up: the receipt stands whatever it does.
      }
    }
  } catch (e) {
    deferred = "error";
    error = e;
  }
  // Read after it: carried out by it, or by another process's due-time scan in between (then
  // `executeSlotDeletion` left it alone, as no longer pending).
  const after = await store.read(async (tx) => {
    const state = (await confirmedAs(tx, id))?.state;
    return state === "executed" ? await deletionStatesOf(tx, o.statesInput) : undefined;
  });
  // `execution` right after `slot`, where a replayed receipt has it (`replayedReceipt`).
  const { deletion, seq, kind, slot, ...rest } = o.receipt;
  if (after !== undefined) {
    return {
      deletion,
      seq,
      kind,
      slot: { slot_id: slot.slot_id },
      execution: "executed",
      ...rest,
      states: after,
    };
  }
  if (deferred !== undefined) {
    try {
      o.onDeferred?.(deferred, ...(deferred === "error" ? [error] : []));
    } catch {
      // The host's logging: the receipt stands whatever it does.
    }
  }
  return { deletion, seq, kind, slot, execution: "deferred", ...rest };
}

/** A confirmed handle's receipt again (04-contract «delete», `replayed: true`). */
async function replayedReceipt(
  tx: ReadTx,
  b: SlotDeletionBinding,
  was: { readonly seq: Seq; readonly dueAt: string; readonly state: string },
  look: { readonly now: string; readonly actor: string; readonly local?: boolean },
  statesInput: Parameters<typeof deletionStatesOf>[1],
): Promise<SlotDeletionReceipt> {
  const head = (await readMetaBlocks(tx, [was.seq])).get(was.seq);
  const ids = (head?.get("superseded_items") ?? []) as string[];
  const executed = was.state === "executed";
  const items = await itemTypes(tx, b.slot, ids, "an item the deletion closed");
  const states = await deletionStatesOf(tx, statesInput);
  const s = executed ? undefined : await slotNow(tx, b.slot);
  if (!executed && s === undefined) {
    throw new WriteError("internal", "the slot of a deletion not carried out is not there", {
      reason: "inconsistent",
    });
  }
  // Immediate: no grace period, as the confirmation records it itself, not as the time of the
  // replay finds it: its own `target.due_at` is not later than its own `ctx.now` (09 §5.1, §5.9).
  // A live immediate deletion has the two equal (03-deletion «Deleting a whole slot»,
  // "Immediately"); one the restore made up from the register is due at once when carried out
  // again (`restored_executed`, due at its own time) or when its due time had passed by the restore
  // (`restored_pending`); a new grace period (`restored_unconfirmed`), or a due time still ahead,
  // is not. Not the event header's `at`: that is the later of the confirmation's now and the event
  // before's `at` (09 §2.1), so a clock behind the last event's makes them differ.
  const ctxNow = (head?.get("ctx") as { now?: unknown } | undefined)?.now;
  const dueAt = (head?.get("target") as { due_at?: unknown } | undefined)?.due_at;
  const immediate =
    typeof ctxNow === "string" &&
    typeof dueAt === "string" &&
    Date.parse(dueAt) <= Date.parse(ctxNow);
  // Rebuilt from the log only (04-contract §14 «What a replay returns»): the confirmation records
  // the deletion, its expiry and the items it closed; what the preview worked out on the state at
  // the confirmation is not recorded, and is left out rather than worked out again now. The
  // deletion's states are its current ones, as an item's are, and so is an immediate one's
  // `execution` (04-contract «delete»): `executed` once carried out, whatever the first receipt
  // said. Once carried out the slot's name is cleared with it and not given.
  return {
    deletion: {
      id: b.deletion,
      expires_at: was.dueAt,
      ...(immediate
        ? {}
        : { cancel_with: { op: "slots.cancel_deletion" as const, deletion: b.deletion } }),
    },
    seq: was.seq,
    kind: "slot",
    slot: s === undefined ? { slot_id: b.slot } : { slot_id: s.slot, name: s.name },
    ...(immediate ? { execution: executed ? ("executed" as const) : ("deferred" as const) } : {}),
    // In the first receipt's order (`receiptOf`): the parts both give are the same byte for byte.
    items_closed_total: items.length,
    ...(look.local === true ? { local_deferred: true as const } : {}),
    items_closed: items.slice(0, LIST_LIMIT),
    states,
    retained_metadata: RETAINED_METADATA,
    replayed: true,
    omitted: SLOT_REPLAY_OMITTED,
  };
}

/**
 * The items `items` of the slot with their types, in the order given, from the `target` of each
 * one's `item.created` (09 §5.8): metadata, kept by the tombstone, so it reads the same while the
 * slot is frozen, after a cancellation and once it is carried out (its items' rows gone with it).
 * An item never created there is refused (`inconsistent`, `what` saying whose).
 */
export async function itemTypes(
  tx: ReadTx,
  slot: string,
  items: readonly string[],
  what: string,
): Promise<{ item: string; type: string }[]> {
  if (items.length === 0) return [];
  const created = await tx.query<{ seq: unknown }>(
    "SELECT seq FROM log_events WHERE type = 'item.created' AND slot = $1",
    [slot],
  );
  const meta = await readMetaBlocks(
    tx,
    created.rows.map((x) => Number(x.seq) as Seq),
  );
  const typeOf = new Map(
    [...meta.values()].map((m) => {
      const t = m.get("target") as { item: string; type: string };
      return [t.item, t.type];
    }),
  );
  return items.map((item) => {
    const type = typeOf.get(item);
    if (type === undefined)
      throw new WriteError("internal", `${what} was never created`, { reason: "inconsistent" });
    return { item, type };
  });
}

/**
 * Appends a whole slot's `deletion.confirmed` (v = 2) and one `item.superseded` (`deleted`) for each
 * item it closes, and applies them (09 §4.4 «Deleting a whole slot», §5.9): its `seq`. The caller
 * holds the write lock and has worked out `self`, the tail's next: the position goes up to the
 * operation's last event, `upto`, which covers its own request key, task and summary.
 */
async function appendSlotDeletion(
  tx: Tx,
  d: {
    readonly id: string;
    readonly slot: string;
    readonly self: Seq;
    readonly dueAt: string;
    readonly hash: string;
    readonly policyVersion: number;
    readonly items: readonly string[];
    readonly list: readonly ListedDeletionRef[];
    readonly maxIds: { readonly table: string | null; readonly rule: string | null };
    readonly actor: OpsContext["actor"];
    readonly now: OpsContext["now"];
    readonly head: Readonly<Record<string, JsonValue>>;
    /**
     * Why it is confirmed (09 §5.9 `target.origin`): `request` (the default), or the restore flow's,
     * appended as `system` with `trigger: "restore"`.
     */
    readonly origin?: "request" | "restored_unconfirmed" | "restored_pending" | "restored_executed";
  },
): Promise<Seq> {
  const upto = d.self + d.items.length;
  const target = {
    deletion: d.id,
    kind: "slot",
    due_at: d.dueAt,
    sources: [],
    origin: d.origin ?? "request",
    upto,
  };
  const op = await appendOperation(tx, {
    actor: d.actor,
    now: d.now,
    events: [
      {
        type: "deletion.confirmed",
        v: deletionEventVersion("deletion.confirmed", target),
        slot: d.slot as SlotId,
        ...(d.actor === "system" ? { trigger: "restore" } : {}),
        blocks: {
          ctx: {
            now: d.now,
            today: d.now.slice(0, 10),
            ruleset_version: 1,
            policy_version: d.policyVersion,
          },
          ...d.head,
          target,
          positions: [],
          summary: { hash: d.hash },
          ...(d.items.length > 0 ? { superseded_items: [...d.items] } : {}),
          max_ids: { ...d.maxIds },
          deletions: d.list.map((x) => ({ deletion: x.deletion, kind: x.kind })),
        },
      } as NewEvent,
      ...d.items.map(
        (item): NewEvent => ({
          type: "item.superseded",
          slot: d.slot as SlotId,
          blocks: { target: { item, reason: "deleted", by_event: d.self } },
        }),
      ),
    ],
  });
  const seq = op.events[0]?.seq as Seq;
  if (seq !== d.self || op.events.at(-1)?.seq !== upto) {
    throw new WriteError("internal", "the deletion event did not get the seq worked out for it", {
      reason: "inconsistent",
    });
  }
  await applyEvents(tx, eventsOf(op));
  return seq;
}

/**
 * A whole slot's confirmation the restore flow makes up from the register (03-deletion «An entry for
 * a whole-slot deletion»; ./restore-deletions.ts `reapplySlotDeletion`), appended and applied in
 * `tx` as `system` (`trigger: "restore"`): of the same shape as a live one (`appendSlotDeletion`),
 * worked out on the restored log as a live confirmation works it out there: it closes the slot's
 * open items (`superseded_items`, one `item.superseded` each), its `max_ids` by `maxIdsOf`, its
 * `summary` the hash a preview of the slot would bind now (of the slot's identity alone when the
 * restored log has no current version of it, or no such slot at all); its list (`deletions`) the
 * register's, given; `upto` the operation's last event. Its `seq` and `upto`.
 */
export async function appendRestoredSlotConfirmation(
  tx: Tx,
  d: {
    readonly id: string;
    readonly slot: string;
    readonly dueAt: string;
    readonly origin: "restored_unconfirmed" | "restored_pending" | "restored_executed";
    readonly list: readonly ListedDeletionRef[];
    readonly now: OpsContext["now"];
  },
): Promise<{ readonly seq: Seq; readonly upto: Seq }> {
  const s = await slotNow(tx, d.slot);
  const items = await openItemsOf(tx, d.slot);
  const last = await lastEventOf(tx, d.slot);
  const hash =
    s === undefined
      ? createHash("sha256")
          .update(canonicalize({ slot: d.slot, last } as unknown as JsonValue), "utf8")
          .digest("hex")
      : summaryHash(
          d.slot,
          last,
          (await previewIn(tx, s, { now: d.now, user: true })).preview,
          items,
        );
  const policy = await tx.query<{ policy_version: unknown }>(
    "SELECT policy_version FROM slots WHERE id = $1",
    [d.slot],
  );
  const self = (((await readTail(tx))?.seq ?? 0) + 1) as Seq;
  const seq = await appendSlotDeletion(tx, {
    id: d.id,
    slot: d.slot,
    self,
    dueAt: d.dueAt,
    hash,
    policyVersion: Number(policy.rows[0]?.policy_version ?? 1),
    items: items.map((x) => x.item),
    list: d.list,
    maxIds: await maxIdsOf(tx, d.slot),
    actor: "system" as OpsContext["actor"],
    now: d.now,
    head: {},
    origin: d.origin,
  });
  return { seq, upto: (seq + items.length) as Seq };
}
