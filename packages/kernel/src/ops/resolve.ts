// The `resolve` operation (docs/zh-CN/spec/04-contract-types.md §5.2): the call context and the
// request into the resolve pipeline, in one transaction of the tenant store. A `schema_change` item
// goes to ./schema-resolve.ts; every other type to the write path (../write/resolve.ts). Which one
// is told by the item the request names, before anything else is checked: a request that does not
// name one well, or names none, goes to the write path, which refuses it.
//
// `confirmation_mismatch` carries the item as it is now (`current`, 04-contract-types §9): the
// pending detail of the item, made by the pending read itself, in the same transaction (the
// mismatch is found before anything is appended, so the transaction still reads the snapshot it was
// found in). It counts as reading the item (04-contract §2 «什么算读到 item_ver»): the read is
// recorded after the transaction rolled back, as any read is (`keepRead`), before the error goes up.

import type { MigrationFailureCause } from "@fluxvita/saveslot-contract-core";
import { type ReadEntry, readBufferOf } from "../audit/index.ts";
import { type EffectSlot, noteEffect } from "../log/index.ts";
import { pendingInTx } from "../read/index.ts";
import { seesWhole } from "../read/sources.ts";
import type { AnchorStore } from "../store/anchor.ts";
import type { ReadTx, TenantStore } from "../store/ports.ts";
import {
  itemRow,
  normalizeResolve,
  type ResolveReceipt,
  resolveInTx,
  WriteError,
} from "../write/index.ts";
import type { OpsContext } from "./context.ts";
import { createOpsContext } from "./context.ts";
import { cancelDeletion } from "./deletion-cancel.ts";
import { flushReads, keepRead } from "./flush-reads.ts";
import { newReadId, randomCrockford } from "./ids.ts";
import {
  migrationErrorClass,
  migrationOfItem,
  migrationStanding,
  migrationStep,
  runMigration,
} from "./migration-build.ts";
import type { MarkOwner } from "./migration-build-state.ts";
import { resolveSchemaChangeInTx } from "./schema-resolve.ts";

const PREFIX = { row: "r_", entity: "e_", source: "s_", item: "pi_", partition: "p_" } as const;
const LENGTH = { row: 26, entity: 26, source: 16, item: 16, partition: 16 } as const;

/**
 * What the host is told of a confirmation's migration, for its log (08-schema-migration «失败与崩溃»:
 * the detail is in the service log).
 */
export interface ResolveHooks {
  /** The build's first step after the confirmation failed it: what failed, IDs and the kind, no value. */
  readonly onMigrationFailed?: (
    migration: string,
    failed: { readonly reason: string; readonly cause?: string; readonly detail?: string },
  ) => void;
  /**
   * The tenant's anchor store: a `deletion` item's `cancel` updates the deletion registry
   * (./deletion-cancel.ts). Without it, resolving a `deletion` item is `internal`.
   */
  readonly anchor?: AnchorStore;
  /**
   * @internal Tests only: the migration built to its end in the call (`runMigration`), not one step
   * for the host's scheduler to go on with, and an error that is to be retried propagates.
   */
  readonly toEnd?: true;
  /** A confirmation about to start a migration, in its transaction (`WriteInput.onMigrationStarting`). */
  readonly onMigrationStarting?: (migration: string) => Promise<void>;
  /**
   * The confirmation's migration switched or failed, committed (02-architecture §5 `tenants` «清»):
   * the server mode takes it off the tenant directory. Not told for a step that left it building.
   */
  readonly onMigrationEnded?: (migration: string) => Promise<void>;
  /** Who begins the first step's mark (08 «重试的上限计的是没有进展的次数»): the scheduler's owner in server mode. */
  readonly owner?: MarkOwner;
}

/** Resolves the pending item `params` names (a `ResolveParams` as the caller sent it). */
export async function resolve(
  store: TenantStore,
  ctx: OpsContext,
  params: unknown,
  hooks: ResolveHooks = {},
): Promise<ResolveReceipt> {
  // The reads so far are written first, in a transaction of their own (as for `write`).
  await flushReads(store, createOpsContext({ ...ctx, actor: "system", trigger: "flushReads" }));
  // A `deletion` item (its ID the deletion's): ./deletion-cancel.ts.
  const named = normalizeResolve(params);
  if (named.ok && (await store.read((tx) => isDeletion(tx, named.request.id)))) {
    return resolveDeletion(store, ctx, named.request, hooks.anchor);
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
          ...(hooks.onMigrationStarting !== undefined
            ? { onMigrationStarting: hooks.onMigrationStarting }
            : {}),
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
        mismatchRead = entry;
        throw new WriteError(e.code, e.message, { ...e.detail, current: result });
      }
    });
    const done = await afterConfirmation(store, ctx, result, hooks);
    return slot.effect !== undefined ? noteEffect(done, slot.effect) : done;
  } catch (e) {
    if (mismatchRead !== undefined) await keepRead(store, mismatchRead);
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
 * cancellation records no source, 03-deletion «预览与回执要写明的内容» `not_deleted`); `item_ver`
 * is not checked. Visibility is the cancellation's to check, before anything else.
 */
async function resolveDeletion(
  store: TenantStore,
  ctx: OpsContext,
  req: NormalizedResolve,
  anchor: AnchorStore | undefined,
): Promise<ResolveReceipt> {
  // Not visible: not_found before anything else (04-contract `resolve` step 1), so that what the
  // request carries tells nothing of a deletion the caller does not see.
  const seen = await store.read(async (tx) => {
    const r = await tx.query<{ slot: string }>(
      "SELECT e.slot FROM deletions d JOIN events e ON e.seq = d.confirmed_seq WHERE d.id = $1",
      [req.id],
    );
    const slot = r.rows[0]?.slot;
    return slot !== undefined && seesWhole(ctx.visibility, slot);
  });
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
  return cancelDeletion(store, anchor, { ...ctx, task }, { id: req.id, request: req.requestKey });
}

/**
 * What the host is told of a migration a call starts (a confirmation, or a draft applied by the
 * policy), and how its first step runs.
 */
export type MigrationHooks = Pick<
  ResolveHooks,
  "onMigrationFailed" | "toEnd" | "onMigrationStarting" | "onMigrationEnded" | "owner"
>;

/**
 * The first step of a migration a call started, in write transactions of its own after the call
 * committed (08-schema-migration «分批构建»); the host's scheduler goes on with the rest
 * (02-architecture §7 «推进迁移»). How it stands then: switched to its version, failed (with its
 * cause), or still building; an error of that step that is to be retried leaves it building, for
 * the scheduler to take up.
 */
export async function firstMigrationStep(
  store: TenantStore,
  ctx: Pick<OpsContext, "now">,
  id: string,
  hooks: MigrationHooks,
): Promise<
  | { readonly outcome: "switched"; readonly to: number }
  | { readonly outcome: "failed"; readonly to: number; readonly cause?: MigrationFailureCause }
  | { readonly outcome: "building" }
> {
  try {
    const built = await (hooks.toEnd === true ? runMigration : migrationStep)(store, {
      id,
      now: ctx.now,
      ...(hooks.owner !== undefined ? { owner: hooks.owner } : {}),
    });
    if (built.outcome === "failed")
      hooks.onMigrationFailed?.(id, {
        reason: built.reason,
        ...(built.cause !== undefined ? { cause: built.cause } : {}),
        ...(built.detail !== undefined ? { detail: built.detail } : {}),
      });
  } catch (e) {
    if (hooks.toEnd === true || migrationErrorClass(e) !== "retry") throw e;
    return { outcome: "building" };
  }
  const step = await migrationStanding(store, id);
  if (step.outcome === "switched" || step.outcome === "failed") await hooks.onMigrationEnded?.(id);
  if (step.outcome === "switched") return { outcome: "switched", to: step.to };
  if (step.outcome === "failed")
    return {
      outcome: "failed",
      to: step.to,
      ...(step.cause !== undefined ? { cause: step.cause } : {}),
    };
  return { outcome: "building" };
}

/**
 * A confirmation whose migration builds (it started one, the same request sent again included): its
 * first step (`firstMigrationStep`). The receipt as the migration stands then (04-contract-types
 * `ResolveReceipt.schema`: still building, switched to the version, or the migration failed). Any
 * other result is returned as it is.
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
  const step = await firstMigrationStep(store, ctx, id, hooks);
  if (step.outcome === "switched") return { ...result, schema: { switched: true, sv: step.to } };
  if (step.outcome === "failed")
    return {
      ...result,
      schema: {
        switched: false,
        migration: {
          target_sv: step.to,
          state: "failed",
          item: result.id,
          ...(step.cause !== undefined ? { cause: step.cause } : {}),
        },
      },
    };
  return result;
}
