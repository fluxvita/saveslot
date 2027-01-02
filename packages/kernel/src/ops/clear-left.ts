// Clears the blocks carried-out deletions of earlier versions left (03-deletion «Clearing what
// earlier versions left»; decision record clear-what-earlier-deletions-left.md): each deletion that
// left some is made up for with a `deletion.confirmed` of the same sources (`restored_executed`)
// that lists them, and its tombstone (`restore_backfill`), which earlier versions replay too. A
// restore from a backup of before does the same again from the register (./restore-deletions.ts
// `planAgain`).

import type { Seq, TenantId } from "@fluxvita/saveslot-contract-core";
import { blocksLeftBehind, type LeftBlock } from "../delete/left-blocks.ts";
import type { AnchorStore } from "../store/anchor.ts";
import type { TenantStore, Tx } from "../store/ports.ts";
import { WriteError } from "../write/errors.ts";
import type { OpsContext } from "./context.ts";
import { appendDeletion } from "./deletion.ts";
import { appendTombstone } from "./deletion-execute.ts";
import { type DeletionPlan, planDeletionOf } from "./deletion-plan.ts";
import { reconcileRegistryIn } from "./deletion-registry.ts";
import { advanceToEnd } from "./high-water.ts";
import { randomCrockford } from "./ids.ts";
import { within } from "./within.ts";

/** What was cleared for one deletion: its slot, and the operation that carried it out. */
export interface ClearedFor {
  readonly slot: string;
  readonly deletion: string;
  readonly op: Seq;
}

const at = (b: { readonly seq: number; readonly path: string }) => `${b.seq} ${b.path}`;

/** `plan` listing `blocks` too. */
export function withPositions(
  plan: DeletionPlan,
  blocks: readonly { readonly seq: Seq; readonly path: string }[],
): DeletionPlan {
  const has = new Set(plan.positions.map(at));
  const positions = [
    ...plan.positions,
    ...blocks.filter((b) => !has.has(at(b))).map(({ seq, path }) => ({ seq, path })),
  ].sort((a, b) => a.seq - b.seq || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { ...plan, positions };
}

/**
 * Clears those of `listed` that are still left, in `tx`. The registry is the caller's: an entry it
 * lacks is added from the log (./deletion-registry.ts `reconcileRegistryIn`).
 */
export async function clearLeft(
  tx: Tx,
  now: OpsContext["now"],
  listed: readonly LeftBlock[],
): Promise<ClearedFor[]> {
  if (listed.length === 0) return [];
  const still = new Set((await blocksLeftBehind(tx)).map(at));
  const todo = listed.filter((b) => still.has(at(b)));
  const cleared: ClearedFor[] = [];
  for (const deletion of new Set(todo.map((b) => b.deletion))) {
    const blocks = todo.filter((b) => b.deletion === deletion);
    const first = blocks[0];
    if (first === undefined) continue;
    const t = await tx.query<{ body: string }>(
      `SELECT c.body FROM deletions d JOIN log_content c ON c.seq = d.confirmed_seq AND c.path = 'target'
       WHERE d.id = $1`,
      [deletion],
    );
    const { sources } = JSON.parse(t.rows[0]?.body ?? "{}") as { sources: Seq[] };
    // Its sources are gone: no row is touched, and what it lists by itself is its own `summary`.
    const plan = await planDeletionOf(tx, { slot: first.slot, sources });
    if (plan.rows.length > 0)
      throw new WriteError("internal", `deletion ${deletion} was carried out and still has rows`, {
        reason: "inconsistent",
      });
    const made = withPositions(plan, blocks);
    const id = `pi_${randomCrockford(16)}`;
    await appendDeletion(tx, made, {
      id,
      dueAt: now,
      actor: "system" as OpsContext["actor"],
      now,
      origin: "restored_executed",
      newId: () => `pi_${randomCrockford(16)}`,
    });
    const op = await appendTombstone(tx, {
      id,
      now,
      why: { reason: "restore_backfill", trigger: "restore_backfill" },
    });
    cleared.push({ slot: first.slot, deletion, op });
  }
  return cleared;
}

/**
 * Enters the deletions made up for in the registry, once they are committed. A failure here is left
 * to the reconciliation when the tenant is next opened, which adds them from the log just so.
 */
export async function registerCleared(
  store: TenantStore,
  anchor: AnchorStore,
  tenant: TenantId,
): Promise<void> {
  try {
    await store.write((tx) => reconcileRegistryIn(tx, anchor, tenant));
  } catch {
    return;
  }
  await advanceToEnd(store, anchor, tenant, {});
}

/** The blocks left in a tenant, for the operator's commands and a restore's result. */
export const leftInTenant = (store: TenantStore): Promise<readonly LeftBlock[]> =>
  store.read((tx) => blocksLeftBehind(tx));

/** Whether any are, reading only, for at most `limitMs` where the store enforces it. */
export async function checkLeft(
  store: TenantStore,
  o: { readonly limitMs: number },
): Promise<"none" | "some" | "timed_out"> {
  const late = new Error("the check of what deletions left took too long");
  try {
    // Reads alone go through it: what it has of a write transaction is not called.
    return await store.read(async (tx) =>
      (await blocksLeftBehind(within(tx as Tx, o.limitMs, late))).length > 0 ? "some" : "none",
    );
  } catch (e) {
    if (e === late) return "timed_out";
    throw e;
  }
}

/**
 * Clears the blocks left in a tenant, when they are still those `listed` shows
 * (`saveslot server tenant clear-left`); undefined, and nothing written, when they are not.
 */
export async function clearLeftInTenant(
  store: TenantStore,
  anchor: AnchorStore,
  o: {
    readonly tenant: TenantId;
    readonly now: OpsContext["now"];
    readonly listed: readonly LeftBlock[];
  },
): Promise<readonly ClearedFor[] | undefined> {
  const cleared = await store.write(async (tx) => {
    const now = (await blocksLeftBehind(tx)).map(at).join();
    return now === o.listed.map(at).join() ? clearLeft(tx, o.now, o.listed) : undefined;
  });
  if (cleared !== undefined) await registerCleared(store, anchor, o.tenant);
  return cleared;
}
