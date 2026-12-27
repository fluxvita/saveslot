// `policy.set` (04-contract §17): changes which kinds of schema change a slot applies without a
// confirmation, its policy's `auto_apply`; whether a connection's undo or revoke of what another
// principal wrote waits for the user, `undo_revoke_others`; and whether only a user session confirms
// a schema change, `user_session_only` (decision record schema-change-confirm-by-user-session.md).
// Decision records change-slot-policy.md and undo-of-another-writer-by-policy.md §5: each key
// optional, at least one; a key left out is copied from the current policy; nothing earlier is
// judged again (an open `schema_change` item stays pending, drafts submitted after it are judged by
// the new policy); only a user session calls it (the service's scope table). The change is a head
// event `slot.policy_set` carrying the whole new policy, its version the current one plus 1, at
// v = 4 when its `user_session_only` is not empty, else at v = 3 when it holds `undo_revoke_others`
// (only ever as `user_confirms`: a policy without the key is `apply`) and at v = 2 otherwise
// (09 §5.4); a policy the same as now appends nothing and gives the policy as it is.

import {
  AUTO_APPLY_CLASSES,
  type AutoApplyClass,
  SCHEMA_CHANGE_CONFIRM,
  UNDO_REVOKE_OTHERS,
  type UndoRevokeOthers,
} from "@fluxvita/saveslot-contract-core";
import { applyEvents, eventsOf, fold } from "../apply/index.ts";
import { appendOperation, noteEffect, restoresOf } from "../log/index.ts";
import { policyGetInTx, type SlotPolicy } from "../read/index.ts";
import { DECISIONS } from "../read/pending.ts";
import { visibleSlots } from "../read/slots.ts";
import { RULESET_VERSION } from "../rules/version.ts";
import type { ReadTx, TenantStore } from "../store/ports.ts";
import { WriteError } from "../write/errors.ts";
import type { OpsContext } from "./context.ts";
import { OpsError } from "./errors.ts";
import { begin } from "./management.ts";

/** The policy's keys this version does not let change (decision record §2). */
const NOT_CHANGED = ["effective_value_rule", "rank", "high_impact"];
/** The parameters `policy.set` takes. */
const PARAMS = ["slot", "auto_apply", "undo_revoke_others", "user_session_only"];

/** A slot's policy as `policy.set` compares it: what the operation can change. */
export interface PolicyState {
  readonly auto_apply: readonly string[];
  readonly undo_revoke_others: string;
  readonly user_session_only: readonly unknown[];
}

const policyState = (block: Readonly<Record<string, unknown>>): PolicyState => ({
  auto_apply: block["auto_apply"] as readonly string[],
  undo_revoke_others: (block["undo_revoke_others"] as string | undefined) ?? "apply",
  user_session_only: (block["user_session_only"] as readonly unknown[] | undefined) ?? [],
});

const samePolicy = (a: PolicyState, b: PolicyState) =>
  sameSet(a.auto_apply, b.auto_apply) &&
  a.undo_revoke_others === b.undo_revoke_others &&
  // At most the one entry (`userSessionOnlyOf`).
  a.user_session_only.length === b.user_session_only.length;

/**
 * What `policySet` would refuse now of `params`, judged without changing: the slot named and its
 * policy now, for a change recorded to be confirmed later (13-web-viewer/08-reverification
 * «Initiating»). Given back to `policySet` as `confirmed`.
 */
export async function policyStateOf(
  store: TenantStore,
  ctx: OpsContext,
  params: unknown,
): Promise<{
  readonly slot: { readonly id: string; readonly name: string };
  readonly policy: PolicyState;
}> {
  const { slot: named } = policyParams(params);
  return store.read(async (tx) => {
    const slot = await slotOf(tx, ctx, named);
    return { slot, policy: policyState(await policyBlock(tx, slot.id)) };
  });
}

/** The parameters of `policy.set`, of their form, or refused. */
function policyParams(params: unknown) {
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
  if (
    p["auto_apply"] === undefined &&
    p["undo_revoke_others"] === undefined &&
    p["user_session_only"] === undefined
  )
    throw bad(
      "missing",
      "auto_apply",
      "give auto_apply, undo_revoke_others, user_session_only or more than one",
    );
  const wanted = p["auto_apply"] === undefined ? undefined : autoApplyOf(p["auto_apply"]);
  const undo = p["undo_revoke_others"] === undefined ? undefined : undoOf(p["undo_revoke_others"]);
  const only =
    p["user_session_only"] === undefined ? undefined : userSessionOnlyOf(p["user_session_only"]);
  return { slot: p["slot"], wanted, undo, only };
}

/**
 * `policy.set`: `{ slot, auto_apply?, undo_revoke_others?, user_session_only? }`, `slot` a slot
 * name, at least one of the others. The policy in effect after it.
 *
 * `confirmed`: the change was recorded and confirmed since (`policyStateOf`). The slot is the one
 * of that ID, whatever `slot` is called now, `not_found` when it is gone; a policy other than the
 * one recorded then is `confirmation_mismatch` (`changed`). Both judged in the write transaction.
 */
export async function policySet(
  store: TenantStore,
  ctx: OpsContext,
  params: unknown,
  confirmed?: { readonly slot: string; readonly policy: PolicyState },
): Promise<SlotPolicy> {
  const { slot: named, wanted, undo, only } = policyParams(params);
  return store.write(async (tx) => {
    const actor = await begin(tx, ctx);
    const slot =
      confirmed === undefined
        ? await slotOf(tx, ctx, named)
        : await slotById(tx, ctx, confirmed.slot);
    const current = await policyBlock(tx, slot.id);
    if (confirmed !== undefined && !samePolicy(policyState(current), confirmed.policy))
      throw new WriteError("confirmation_mismatch", "the policy changed since this was asked for", {
        reason: "changed",
      });
    const autoApply = wanted ?? (current["auto_apply"] as AutoApplyClass[]);
    const nowUndo = (current["undo_revoke_others"] as UndoRevokeOthers | undefined) ?? "apply";
    const nextUndo = undo ?? nowUndo;
    const nowOnly = (current["user_session_only"] as readonly unknown[] | undefined) ?? [];
    const nextOnly = only ?? nowOnly;
    if (
      sameSet(current["auto_apply"] as readonly string[], autoApply) &&
      nextUndo === nowUndo &&
      nextOnly.length === nowOnly.length
    ) {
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
      user_session_only: nextOnly,
      ...(nextUndo === "user_confirms" ? { undo_revoke_others: nextUndo } : {}),
    };
    const op = await appendOperation(tx, {
      actor,
      now: ctx.now as never,
      events: [
        {
          type: "slot.policy_set",
          v: nextOnly.length > 0 ? 4 : nextUndo === "user_confirms" ? 3 : 2,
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

/**
 * `user_session_only`: `[]`, or the one entry this version takes, a `schema_change` item's
 * `confirm` (decision record schema-change-confirm-by-user-session.md §3). Written as the event
 * has it, so that a policy is always the same bytes.
 */
function userSessionOnlyOf(v: unknown): readonly (typeof SCHEMA_CHANGE_CONFIRM)[] {
  const malformed = () =>
    new OpsError(
      "invalid_argument",
      'user_session_only is [] or [{"type": "schema_change", "decision": "confirm"}]',
      { reason: "malformed", param: "user_session_only" },
    );
  if (!Array.isArray(v)) throw malformed();
  const seen = new Set<string>();
  let later = false;
  for (const e of v) {
    if (e === null || typeof e !== "object" || Array.isArray(e) || Object.keys(e).length !== 2)
      throw malformed();
    const { type, decision } = e as Record<string, unknown>;
    // A decision of the type that keeps things as they are is never the user's alone.
    const takes = typeof type === "string" ? OFFERED[type] : undefined;
    if (
      takes === undefined ||
      typeof decision !== "string" ||
      !(takes as readonly string[]).includes(decision) ||
      ANYONES.has(decision) ||
      seen.has(`${type}/${decision}`)
    )
      throw malformed();
    seen.add(`${type}/${decision}`);
    // A pair of the right shape this version does not offer (decision record
    // schema-change-confirm-by-user-session.md §3).
    if (type !== SCHEMA_CHANGE_CONFIRM.type || decision !== SCHEMA_CHANGE_CONFIRM.decision)
      later = true;
  }
  if (later)
    throw new WriteError(
      "not_in_this_version",
      "this version leaves only a schema change's confirm to the user session",
      { param: "user_session_only" },
    );
  return v.length === 0 ? [] : [{ ...SCHEMA_CHANGE_CONFIRM }];
}

/** Each item type's decisions, a deletion's `cancel` among them (04-contract «resolve»). */
const OFFERED: Readonly<Record<string, readonly string[]>> = { ...DECISIONS, deletion: ["cancel"] };

/** The decisions that keep things as they are: open to anyone, never in `user_session_only`. */
const ANYONES: ReadonlySet<string> = new Set(["reject", "keep_effective", "keep"]);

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

/** The slot of an ID, among the slots the caller sees: `not_found` (`slot`) otherwise. */
async function slotById(
  tx: ReadTx,
  ctx: OpsContext,
  id: string,
): Promise<{ readonly id: string; readonly name: string }> {
  const s = (await visibleSlots(tx, ctx.visibility)).find((x) => x.slot === id);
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
