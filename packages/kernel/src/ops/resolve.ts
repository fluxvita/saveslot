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

import { type ReadEntry, readBufferOf } from "../audit/index.ts";
import { type EffectSlot, noteEffect } from "../log/index.ts";
import { pendingInTx } from "../read/index.ts";
import type { TenantStore } from "../store/ports.ts";
import {
  itemRow,
  normalizeResolve,
  type ResolveReceipt,
  resolveInTx,
  WriteError,
} from "../write/index.ts";
import type { OpsContext } from "./context.ts";
import { createOpsContext } from "./context.ts";
import { flushReads, keepRead } from "./flush-reads.ts";
import { newReadId, randomCrockford } from "./ids.ts";
import { migrationOfItem, migrationStanding, migrationStep } from "./migration-build.ts";
import { resolveSchemaChangeInTx } from "./schema-resolve.ts";

const PREFIX = { row: "r_", entity: "e_", source: "s_", item: "pi_", partition: "p_" } as const;
const LENGTH = { row: 26, entity: 26, source: 16, item: 16, partition: 16 } as const;

/**
 * What the host is told of a confirmation's migration, for its log (08-schema-migration «失败与崩溃»:
 * the detail is in the service log).
 */
export interface ResolveHooks {
  /** The build right after the confirmation failed: what failed, IDs and the kind, no value. */
  readonly onMigrationFailed?: (migration: string, detail: string) => void;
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

/**
 * A confirmation whose migration builds (it started one, or a step after it did not finish): its
 * build and switch, in write transactions of their own right after (08-schema-migration «构建与切换
 * （一个写事务）», «失败与崩溃»), the same request sent again included; and the receipt as the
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
  if (step.outcome === "switched") return { ...result, schema: { switched: true, sv: step.to } };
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
