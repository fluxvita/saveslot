// The `resolve` operation (docs/zh-CN/spec/04-contract-types.md §5.2): the call context and the
// request into the resolve pipeline, in one transaction of the tenant store. A `schema_change` item
// goes to ./schema-resolve.ts; every other type to the write path (../write/resolve.ts). Which one
// is told by the item the request names, before anything else is checked: a request that does not
// name one well, or names none, goes to the write path, which refuses it.
//
// `confirmation_mismatch` carries the item as it is now (`current`, 04-contract-types §9): the
// pending detail of the item, made by the pending read itself, in the same transaction (the
// mismatch is found before anything is appended, so the transaction still reads the snapshot it was
// found in). The read is recorded after the transaction rolled back, as any read is (`keepRead`),
// before the error goes up; but it is not a read of the item's version (04-contract §2, "What
// counts as having read item_ver"): it keeps no last read, so it is no fallback for a resend
// without item_ver, and the caller has not read the item when a write of its reaches the item's
// target. The refused decision was made on the old content, and the refusal may never have
// reached the caller.

import { type ReadEntry, readBufferOf } from "../audit/index.ts";
import { type EffectSlot, noteEffect } from "../log/index.ts";
import { pendingInTx, pendingItemTypeInTx } from "../read/index.ts";
import { privacyDeletionSeen } from "../read/sources.ts";
import { lostAtSwitch } from "../schema/index.ts";
import type { AnchorStore } from "../store/anchor.ts";
import type { ReadTx, TenantStore, Tx } from "../store/ports.ts";
import {
  itemRow,
  normalizeResolve,
  type ResolveReceipt,
  resolvedMayBeUsersOnly,
  resolveInTx,
  usersOnlyDecisions,
  WriteError,
} from "../write/index.ts";
import type { OpsContext } from "./context.ts";
import { cancelDeletion, type SettledAgainListener } from "./deletion-cancel.ts";
import type { DerivedBehindListener } from "./deletion-derived.ts";
import type { RegistryRefusal } from "./deletion-registry.ts";
import { keepRead } from "./flush-reads.ts";
import { newReadId, randomCrockford } from "./ids.ts";
import { migrationOfItem, migrationStanding, migrationStep } from "./migration-build.ts";
import { resolveSchemaChangeInTx } from "./schema-resolve.ts";

const PREFIX = { row: "r_", entity: "e_", source: "s_", item: "pi_", partition: "p_" } as const;
const LENGTH = { row: 26, entity: 26, source: 16, item: 16, partition: 16 } as const;

/**
 * What the host is told of a confirmation's migration, for its log (08-schema-migration «Failure and crash»:
 * the detail is in the service log).
 */
export interface ResolveHooks extends RegistryRefusal {
  /** The build right after the confirmation failed: what failed, IDs and the kind, no value. */
  readonly onMigrationFailed?: (migration: string, detail: string) => void;
  /**
   * The tenant's anchor store: a `deletion` item's `cancel` updates the deletion registry
   * (./deletion-cancel.ts). Without it, resolving a `deletion` item is `internal`.
   */
  readonly anchor?: AnchorStore;
  /** A cancellation's: told when the high water mark could not be advanced after it (`AfterCommit`). */
  readonly onHighWaterError?: (error: unknown) => void;
  readonly onRowsSettledAgain?: SettledAgainListener;
  readonly onDerivedBehind?: DerivedBehindListener;
  /**
   * The caller takes no decision in the item's `user_session_only` (the web viewer's session,
   * 13-web-viewer/02-sessions §3): one is refused with the error this gives. Judged in the
   * resolution's transaction, on the state then, before anything else, the request key and the
   * idempotency record included, so that the same principal's earlier result is never replayed to
   * it. An item the caller does not see is left to the resolution, which refuses it as not there.
   */
  readonly usersOnlyRefused?: () => Error;
}

/** Resolves the pending item `params` names (a `ResolveParams` as the caller sent it). */
export async function resolve(
  store: TenantStore,
  ctx: OpsContext,
  params: unknown,
  hooks: ResolveHooks = {},
): Promise<ResolveReceipt> {
  // The reads so far are written first by the store's write, in a transaction of their own (as
  // for `write`).
  // A `deletion` item (its ID the deletion's): ./deletion-cancel.ts.
  const named = normalizeResolve(params);
  if (named.ok && (await store.read((tx) => isDeletion(tx, named.request.id)))) {
    return resolveDeletion(store, ctx, named.request, hooks);
  }
  const reads = readBufferOf(store);
  // The item's detail a mismatch gives, read in the write's transaction: recorded once that
  // transaction is over (it rolls back), before the error goes up.
  let mismatchRead: ReadEntry | undefined;
  // Where the resolution hands its effect back; noted on the result here, as it is returned.
  const slot: EffectSlot = {};
  try {
    const result = await store.write(async (tx) => {
      try {
        const named = normalizeResolve(params);
        if (named.ok && hooks.usersOnlyRefused !== undefined) {
          const id = named.request.id;
          if ((await pendingItemTypeInTx(tx, ctx.visibility, id)) !== undefined) {
            const { only } = await usersOnlyDecisions(tx, id, { caller: ctx.actor, now: ctx.now });
            if (
              (only as readonly string[]).includes(named.request.decision) ||
              // Taken already and answered again: by its key or as a repeat.
              (await resolvedMayBeUsersOnly(tx, id, named.request.decision))
            )
              throw hooks.usersOnlyRefused();
          }
        }
        const type = named.ok ? (await itemRow(tx, named.request.id))?.type : undefined;
        const path = type === "schema_change" ? resolveSchemaChangeInTx : resolveInTx;
        return await path(tx, {
          actor: ctx.actor,
          task: ctx.task,
          now: ctx.now,
          windows: {
            requestKey: ctx.idempotency_window,
            idempotencyKey: ctx.idempotency_key_window,
          },
          visibility: ctx.visibility,
          params,
          newId: (kind) => `${PREFIX[kind]}${randomCrockford(LENGTH[kind])}`,
          reads,
          effect: slot,
          ...(ctx.reads_unrecorded === true ? { readsUnrecorded: true as const } : {}),
        });
      } catch (e) {
        if (!(e instanceof WriteError) || e.code !== "confirmation_mismatch") throw e;
        // The item as it is now, as the pending detail gives it, under the request's task.
        // Not reached failing: a mismatch comes after the decision is checked against the item's
        // type (conflict, awaiting and schema_change items, which the detail reads) and after the item
        // is found visible as the detail finds it (a schema_change item: every table of its slot). Failing anyway is the store at odds with
        // itself: internal, the detail's error its cause, not a stub nor an unrelated error.
        const p = params as { id: string; task?: unknown };
        let read: Awaited<ReturnType<typeof pendingInTx>>;
        try {
          read = await pendingInTx(tx, {
            actor: ctx.actor,
            task: typeof p.task === "string" ? p.task : ctx.task,
            now: ctx.now,
            visibility: ctx.visibility,
            params: { id: p.id },
            read: newReadId(),
            // As the pending detail lists them: what only the user may take is not the caller's
            // when it is a connection, and is listed in `user_session_only`.
            usersOnly: (rtx, item) =>
              usersOnlyDecisions(rtx as Tx, item, { caller: ctx.actor, now: ctx.now }),
          });
        } catch (cause) {
          throw new WriteError(
            "internal",
            "the item's detail could not be read for the mismatch",
            { reason: "inconsistent" },
            { cause },
          );
        }
        const { result, entry } = read;
        mismatchRead = { ...entry, lastRead: [] };
        throw new WriteError(e.code, e.message, { ...e.detail, current: result });
      }
    });
    const done = await afterConfirmation(store, ctx, result, hooks);
    return slot.effect !== undefined ? noteEffect(done, slot.effect) : done;
  } catch (e) {
    if (mismatchRead !== undefined) await keepRead(store, ctx, mismatchRead);
    throw e;
  }
}

/** A resolve request as `normalizeResolve` gives it. */
type NormalizedResolve = Extract<ReturnType<typeof normalizeResolve>, { ok: true }>["request"];

/** Whether `id` is a deletion's (`deletion` items are the deletion table's, not `pending_items`). */
async function isDeletion(tx: ReadTx, id: string): Promise<boolean> {
  const r = await tx.query("SELECT 1 FROM deletions WHERE id = $1", [id]);
  return r.rows.length > 0;
}

/**
 * A `deletion` item's decision: `cancel` alone (04-contract §6), with no evidence or note (a
 * cancellation records no source, 03-deletion «What the preview and the receipt must state» `not_deleted`); `item_ver`
 * is not checked. Visibility is the cancellation's to check, before anything else.
 */
async function resolveDeletion(
  store: TenantStore,
  ctx: OpsContext,
  req: NormalizedResolve,
  {
    anchor,
    onHighWaterError,
    onRegistryMismatch,
    onRowsSettledAgain,
    onDerivedBehind,
  }: ResolveHooks,
): Promise<ResolveReceipt> {
  // Not visible: not_found before anything else (04-contract `resolve` step 1), so that what the
  // request carries tells nothing of a deletion the caller does not see.
  // A whole slot's deletion, or one in a slot frozen or deleted whole, is not seen either
  // (`privacyDeletionSeen`).
  const seen = await store.read((tx) => privacyDeletionSeen(tx, ctx.visibility, req.id));
  if (!seen) throw new WriteError("not_found", "no such item", { reason: "item", param: "id" });
  if (req.decision !== "cancel") {
    throw new WriteError("invalid_argument", "the item does not take this decision", {
      reason: "malformed",
      param: "decision",
      allowed_values: ["cancel"],
    });
  }
  for (const param of ["note", "evidence"] as const) {
    const given = param === "note" ? req.note !== undefined : req.evidence.length > 0;
    if (given)
      throw new WriteError("invalid_argument", `a cancellation takes no ${param}`, {
        reason: "malformed",
        param,
      });
  }
  if (anchor === undefined) {
    throw new WriteError("internal", "a deletion's cancellation without the anchor store", {
      reason: "inconsistent",
    });
  }
  const task = req.task ?? ctx.task;
  return cancelDeletion(
    store,
    anchor,
    { ...ctx, task },
    {
      id: req.id,
      request: req.requestKey,
      onHighWaterError,
      onRegistryMismatch,
      onRowsSettledAgain,
      onDerivedBehind,
    },
  );
}

/**
 * A confirmation whose migration builds (it started one, or a step after it did not finish): its
 * build and switch, in write transactions of their own right after (08-schema-migration «构建与切换
 * （一个写事务）», «Failure and crash»), the same request sent again included; and the receipt as the
 * migration's row has it then (04-contract-types `ResolveReceipt.schema`: switched to the version,
 * or the migration failed). Any other result is returned as it is.
 */
async function afterConfirmation(
  store: TenantStore,
  ctx: OpsContext,
  result: ResolveReceipt,
  hooks: ResolveHooks,
): Promise<ResolveReceipt> {
  if (
    result.type !== "schema_change" ||
    result.decision !== "confirm" ||
    result.schema?.migration?.state !== "building"
  )
    return result;
  const id = await store.read((tx) => migrationOfItem(tx, result.id));
  if (id === undefined) return result;
  const built = await migrationStep(store, { id, now: ctx.now });
  if (built.outcome === "failed" && built.detail !== undefined)
    hooks.onMigrationFailed?.(id, built.detail);
  const step = await migrationStanding(store, id);
  if (step.outcome === "switched") {
    const lost = await store.read(async (tx) => {
      const m = await tx.query<{ slot_id: string }>(
        "SELECT slot_id FROM migrations WHERE id = $1",
        [id],
      );
      return lostAtSwitch(tx, m.rows[0]?.slot_id ?? "", step.to);
    });
    return { ...result, schema: { switched: true, sv: step.to, ...lost } };
  }
  if (step.outcome === "failed")
    return {
      ...result,
      schema: {
        switched: false,
        migration: { target_sv: step.to, state: "failed", item: result.id },
      },
    };
  return result;
}
