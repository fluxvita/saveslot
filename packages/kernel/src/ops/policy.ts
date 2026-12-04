// `policy.set` (04-contract §17): changes which kinds of schema change a slot applies without a
// confirmation, its policy's `auto_apply`, after the slot is created. Decision record
// change-slot-policy.md: only `auto_apply` changes; nothing earlier is judged again (an open
// `schema_change` item stays pending, drafts submitted after it are judged by the new policy);
// only a user session calls it (the service's scope table). The change is a head event
// `slot.policy_set` carrying the whole new policy, its version the current one plus 1; the same set
// as now appends nothing and gives the policy as it is. `undo_revoke_others`
// (undo-of-another-writer-by-policy.md §5) is not taken until the step that judges by it, so no
// release reports a setting it does not enforce; a policy holding it is copied as it is, at v = 3,
// and any other at v = 2 (09 §5.4).

import { AUTO_APPLY_CLASSES, type AutoApplyClass } from "@fluxvita/saveslot-contract-core";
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

/**
 * The policy's keys this version does not let change (decision record §2); `undo_revoke_others`
 * until a connection's undo or revoke is judged by it (undo-of-another-writer-by-policy.md, step 2).
 */
const NOT_CHANGED = [
  "effective_value_rule",
  "rank",
  "high_impact",
  "user_session_only",
  "undo_revoke_others",
];

/** `policy.set`: `{ slot, auto_apply }`, `slot` a slot name. The policy in effect after it. */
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
    if (k !== "slot" && k !== "auto_apply") throw bad("malformed", k, `unknown parameter ${k}`);
  }
  if (p["slot"] === undefined) throw bad("missing", "slot", "slot is required");
  if (p["auto_apply"] === undefined) throw bad("missing", "auto_apply", "auto_apply is required");
  const wanted = autoApplyOf(p["auto_apply"]);
  return store.write(async (tx) => {
    const actor = await begin(tx, ctx);
    const slot = await slotOf(tx, ctx, p["slot"]);
    const current = await policyBlock(tx, slot.id);
    if (sameSet(current["auto_apply"] as readonly string[], wanted)) {
      // Nothing recorded: the policy as it is, and the call told it appended nothing.
      return noteEffect(
        await policyGetInTx(tx, { visibility: ctx.visibility, params: { slot: slot.name } }),
        { effect: "none" },
      );
    }
    const policy = {
      ...current,
      policy_version: (current["policy_version"] as number) + 1,
      auto_apply: wanted,
    };
    const op = await appendOperation(tx, {
      actor,
      now: ctx.now as never,
      events: [
        {
          type: "slot.policy_set",
          v: "undo_revoke_others" in current ? 3 : 2,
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
    `SELECT c.body FROM slots s JOIN content c ON c.seq = s.policy_seq AND c.path = 'policy'
     WHERE s.id = $1`,
    [slot],
  );
  const body = r.rows[0]?.body;
  if (body === undefined || body === null)
    throw new OpsError("internal", "the slot's policy is missing");
  return JSON.parse(body) as Record<string, unknown>;
}
