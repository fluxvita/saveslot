// `policy.set` (04-contract §17): changes which kinds of schema change a slot applies without a
// confirmation, its policy's `auto_apply`, and whether a connection's undo or revoke of what
// another principal wrote waits for the user, `undo_revoke_others`, after the slot is created.
// Decision records change-slot-policy.md and undo-of-another-writer-by-policy.md §5: each key
// optional, at least one; a key left out is copied from the current policy; nothing earlier is
// judged again (an open `schema_change` item stays pending, drafts submitted after it are judged by
// the new policy); only a user session calls it (the service's scope table). The change is a head
// event `slot.policy_set` carrying the whole new policy, its version the current one plus 1, at
// v = 3 when it holds `undo_revoke_others` (only ever as `user_confirms`: a policy without the key is
// `apply`) and at v = 2 otherwise (09 §5.4); a policy the same as now appends nothing and gives the
// policy as it is.

import {
  AUTO_APPLY_CLASSES,
  type AutoApplyClass,
  UNDO_REVOKE_OTHERS,
  type UndoRevokeOthers,
} from "@fluxvita/saveslot-contract-core";
import { applyEvents, eventsOf, fold } from "../apply/index.ts";
import { appendOperation, noteEffect, restoresOf } from "../log/index.ts";
import { policyGetInTx, type SlotPolicy } from "../read/index.ts";
import { visibleSlots } from "../read/slots.ts";
import { RULESET_VERSION } from "../rules/version.ts";
import type { ReadTx, TenantStore } from "../store/ports.ts";
import { WriteError } from "../write/errors.ts";
import type { OpsContext } from "./context.ts";
import { OpsError } from "./errors.ts";
import { begin } from "./management.ts";

/** The policy's keys this version does not let change (decision record §2). */
const NOT_CHANGED = ["effective_value_rule", "rank", "high_impact", "user_session_only"];
/** The parameters `policy.set` takes. */
const PARAMS = ["slot", "auto_apply", "undo_revoke_others"];

/**
 * `policy.set`: `{ slot, auto_apply?, undo_revoke_others? }`, `slot` a slot name, at least one of
 * the others. The policy in effect after it.
 */
export async function policySet(
  store: TenantStore,
  ctx: OpsContext,
  params: unknown,
): Promise<SlotPolicy> {
  const p = params as Readonly<Record<string, unknown>>;
  const bad = (reason: "malformed" | "missing", param: string, msg: string) =>
    new OpsError("invalid_argument", msg, { reason, param });
  if (typeof p !== "object" || p === null || Array.isArray(p)) throw bad("malformed", "", "params");
  for (const k of Object.keys(p)) {
    if (NOT_CHANGED.includes(k)) {
      throw new WriteError("not_in_this_version", `${k} cannot be changed in this version`, {
        param: k,
      });
    }
    if (!PARAMS.includes(k)) throw bad("malformed", k, `unknown parameter ${k}`);
  }
  if (p["slot"] === undefined) throw bad("missing", "slot", "slot is required");
  if (p["auto_apply"] === undefined && p["undo_revoke_others"] === undefined)
    throw bad("missing", "auto_apply", "give auto_apply, undo_revoke_others or both");
  const wanted = p["auto_apply"] === undefined ? undefined : autoApplyOf(p["auto_apply"]);
  const undo = p["undo_revoke_others"] === undefined ? undefined : undoOf(p["undo_revoke_others"]);
  return store.write(async (tx) => {
    const actor = await begin(tx, ctx);
    const slot = await slotOf(tx, ctx, p["slot"]);
    const current = await policyBlock(tx, slot.id);
    const autoApply = wanted ?? (current["auto_apply"] as AutoApplyClass[]);
    const nowUndo = (current["undo_revoke_others"] as UndoRevokeOthers | undefined) ?? "apply";
    const nextUndo = undo ?? nowUndo;
    if (sameSet(current["auto_apply"] as readonly string[], autoApply) && nextUndo === nowUndo) {
      // Nothing recorded: the policy as it is, and the call told it appended nothing.
      return noteEffect(
        await policyGetInTx(tx, { visibility: ctx.visibility, params: { slot: slot.name } }),
        { effect: "none" },
      );
    }
    // The key is written only away from the default: one policy, one set of bytes (09 §5.4).
    const { undo_revoke_others: _, ...rest } = current;
    const policy = {
      ...rest,
      policy_version: (current["policy_version"] as number) + 1,
      auto_apply: autoApply,
      ...(nextUndo === "user_confirms" ? { undo_revoke_others: nextUndo } : {}),
    };
    const op = await appendOperation(tx, {
      actor,
      now: ctx.now as never,
      events: [
        {
          type: "slot.policy_set",
          v: nextUndo === "user_confirms" ? 3 : 2,
          slot: slot.id as never,
          blocks: {
            ctx: { now: ctx.now, ruleset_version: RULESET_VERSION },
            policy: policy as never,
          },
        },
      ],
    });
    await applyEvents(tx, eventsOf(op));
    const result = await policyGetInTx(tx, {
      visibility: ctx.visibility,
      params: { slot: slot.name },
    });
    return noteEffect(result, {
      effect: "appended",
      seq: op.op,
      restores: await restoresOf(store, tx),
    });
  });
}

/**
 * `auto_apply`: a set of the §5.4 classes, each once; written in the order §5.4 lists them, so
 * that a set is always the same bytes.
 */
function autoApplyOf(v: unknown): AutoApplyClass[] {
  const bad = () =>
    new OpsError("invalid_argument", "auto_apply is a list of distinct schema change classes", {
      reason: "malformed",
      param: "auto_apply",
    });
  if (!Array.isArray(v)) throw bad();
  const known = AUTO_APPLY_CLASSES as readonly unknown[];
  if (v.some((c) => !known.includes(c)) || new Set(v).size !== v.length) throw bad();
  return AUTO_APPLY_CLASSES.filter((c) => v.includes(c));
}

function undoOf(v: unknown): UndoRevokeOthers {
  if (!(UNDO_REVOKE_OTHERS as readonly unknown[]).includes(v))
    throw new OpsError("invalid_argument", "undo_revoke_others is apply or user_confirms", {
      reason: "malformed",
      param: "undo_revoke_others",
    });
  return v as UndoRevokeOthers;
}

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x) => b.includes(x));

/**
 * The slot given by name, among the slots the caller sees: `not_found` (`slot`) otherwise, as
 * `policy.get` resolves it (04-contract §17). By name only: a name may have the form of a slot ID,
 * so one string is never taken as either. Names compare as the catalog compares them.
 */
async function slotOf(
  tx: ReadTx,
  ctx: OpsContext,
  v: unknown,
): Promise<{ readonly id: string; readonly name: string }> {
  if (typeof v !== "string" || v === "")
    throw new OpsError("invalid_argument", "slot is a slot name", {
      reason: "malformed",
      param: "slot",
    });
  const slots = await visibleSlots(tx, ctx.visibility);
  const s = slots.find((x) => fold(x.name) === fold(v));
  if (s === undefined)
    throw new OpsError("not_found", "no such slot", { reason: "slot", param: "slot" });
  return { id: s.slot, name: s.name };
}

/** The slot's current policy block, as its latest `slot.policy_set` wrote it. */
async function policyBlock(tx: ReadTx, slot: string): Promise<Record<string, unknown>> {
  const r = await tx.query<{ body: string | null }>(
    `SELECT c.body FROM slots s JOIN log_content c ON c.seq = s.policy_seq AND c.path = 'policy'
     WHERE s.id = $1`,
    [slot],
  );
  const body = r.rows[0]?.body;
  if (body === undefined || body === null)
    throw new OpsError("internal", "the slot's policy is missing");
  return JSON.parse(body) as Record<string, unknown>;
}
