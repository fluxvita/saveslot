// Members: people other than the owner who can enter this tenant (03-data-model/01-objects.md,
// "Members"; 09-event-format.md §5.3). Registering one, changing its label, its scopes and slot
// range, and revoking it with the connections it issued.
//
// Which user a member stands for is the control plane's alone: nothing here knows it, and the
// member's ID is allocated there. Registering, changing and revoking a member are the user's; a
// member revokes itself (it leaves), and `system` revokes one whose account is deleted
// (`revokeOnAccountDeletion`). A connection a member issues is registered by `issueConnection`.

import {
  isId,
  type MemberId,
  type MemberScopes,
  type PrincipalId,
  type Seq,
  type SlotId,
} from "@fluxvita/saveslot-contract-core";
import { type NewEvent, noteEffect } from "../log/index.ts";
import type { AnchorStore, TenantId } from "../store/anchor.ts";
import type { ReadTx, TenantStore } from "../store/ports.ts";
import type { OpsContext } from "./context.ts";
import { OpsError } from "./errors.ts";
import { type AfterCommit, advanceTo } from "./high-water.ts";
import { begin, sameTenant } from "./management.ts";
import {
  appended,
  commit,
  ctxBlock,
  duplicateName,
  nameTaken,
  notRemoved,
  PRINCIPALS,
  principal,
  type Row,
  slotsOf,
} from "./principal-rows.ts";
import { revokeActive, stateEntry } from "./principals.ts";

/** A member as `principals` holds it. */
export interface MemberRecord {
  readonly id: MemberId;
  readonly label: string;
  readonly scopes: MemberScopes;
  /** Absent: all slots. */
  readonly slots?: readonly SlotId[];
  readonly state: "active" | "revoked" | "disabled";
  readonly registered_seq: Seq;
  readonly registered_at: string;
  readonly revoked_at?: string;
}

function record(r: Row): MemberRecord {
  if (r.name === null) throw new OpsError("internal", "a member without a label");
  return {
    id: r.id as MemberId,
    label: r.name,
    scopes: JSON.parse(r.scopes ?? "[]") as MemberScopes,
    ...(r.slots === null ? {} : { slots: JSON.parse(r.slots) as SlotId[] }),
    state: r.state,
    registered_seq: Number(r.registered_seq),
    registered_at: r.created_at,
    ...(r.state === "revoked" && r.revoked_at !== null ? { revoked_at: r.revoked_at } : {}),
  };
}

const scopesOf = (connect: boolean): MemberScopes =>
  connect ? ["saveslot.read", "saveslot.connect"] : ["saveslot.read"];

const inactive = (row: Row): OpsError =>
  new OpsError("invalid_argument", `member ${row.id} is ${row.state}`, {
    reason: "member_inactive",
    param: "id",
  });

async function member(tx: ReadTx, id: string): Promise<Row> {
  const row = await principal(tx, id);
  if (row?.kind !== "member") {
    throw new OpsError("not_found", `no member ${id}`, { reason: "member", param: "id" });
  }
  return row;
}

export interface RegisterMemberParams {
  /** The ID the control plane allocated. */
  readonly id: MemberId;
  readonly label: string;
  /** Whether it may issue connections of its own (`saveslot.connect`). */
  readonly connect: boolean;
  /** Slot IDs. Absent: all slots, including later ones. */
  readonly slots?: readonly SlotId[];
}

/**
 * Registers a member (02-architecture §4 `registerMember`), for the user's session. Not a contract
 * operation: the service layer calls it when the owner confirms an invitation. An ID registered
 * already and still valid appends nothing and is returned as it is now, whatever was given: an
 * earlier try stopped after the registration and before the control plane recorded it. One revoked
 * or disabled is refused: an ID is never used again.
 */
export async function registerMember(
  store: TenantStore,
  ctx: OpsContext,
  params: RegisterMemberParams,
): Promise<MemberRecord> {
  if (!isId("member", params.id)) {
    throw new OpsError("internal", "the member ID given is not a member ID");
  }
  return store.write(async (tx) => {
    const actor = await begin(tx, ctx);
    const there = await principal(tx, params.id);
    if (there !== undefined) {
      if (there.state !== "active") throw inactive(there);
      return noteEffect(record(there), { effect: "none" });
    }
    const slots = await slotsOf(tx, ctx, params.slots);
    if (await nameTaken(tx, params.label)) throw duplicateName();
    const seq = await commit(tx, ctx, actor, {
      type: "principal.registered",
      blocks: {
        ctx: ctxBlock(ctx),
        principal: {
          principal: params.id,
          kind: "member",
          scopes: [...scopesOf(params.connect)],
          ...(slots === undefined ? {} : { slots }),
        },
        name: { name: params.label },
      },
    });
    return appended(store, tx, record((await principal(tx, params.id)) as Row), seq);
  });
}

/** Changes a member's label, a revoked or disabled one's included. The same label appends nothing. */
export async function renameMember(
  store: TenantStore,
  ctx: OpsContext,
  params: { readonly id: MemberId; readonly label: string },
): Promise<MemberRecord> {
  return store.write(async (tx) => {
    const actor = await begin(tx, ctx);
    const row = await member(tx, params.id);
    if (row.name === params.label) return noteEffect(record(row), { effect: "none" });
    if (await nameTaken(tx, params.label, params.id)) throw duplicateName();
    const seq = await commit(tx, ctx, actor, {
      type: "principal.renamed",
      blocks: {
        ctx: ctxBlock(ctx),
        principal: { principal: params.id },
        name: { name: params.label },
      },
    });
    return appended(store, tx, record((await principal(tx, params.id)) as Row), seq);
  });
}

/**
 * Changes a member's slot range, whether it may issue connections, or both, as one event
 * (09-event-format §5.3 `principal.scope_changed` at `v` = 4). What is not given stays. The same as
 * now, the stored range taken without the slots removed since, appends nothing.
 */
export async function changeMember(
  store: TenantStore,
  anchor: AnchorStore,
  ctx: OpsContext,
  params: {
    readonly id: MemberId;
    readonly slots?: readonly SlotId[] | "all";
    readonly connect?: boolean;
  },
  o: AfterCommit = {},
): Promise<MemberRecord> {
  let committed: Seq | undefined;
  const out = await store.write(async (tx) => {
    const actor = await begin(tx, ctx);
    const row = await member(tx, params.id);
    if (row.state !== "active") throw inactive(row);
    const now = record(row);
    const kept = now.slots === undefined ? undefined : await notRemoved(tx, now.slots);
    const slots =
      params.slots === undefined
        ? kept
        : params.slots === "all"
          ? undefined
          : await slotsOf(tx, ctx, params.slots);
    const had = now.scopes.length === 2;
    const connect = params.connect ?? had;
    const sameSlots =
      kept === undefined || slots === undefined
        ? kept === slots
        : kept.length === slots.length && kept.every((s, i) => s === slots[i]);
    if (sameSlots && connect === had) return noteEffect(now, { effect: "none" });
    if (slots?.length === 0) {
      // Only `connect` given, and every slot of the range is removed: the event holds the whole
      // state, and an empty range is `system`'s alone.
      throw new OpsError("invalid_argument", "the member's range has no slot left; give slots", {
        reason: "empty_slots",
        param: "slots",
      });
    }
    const scopes = scopesOf(connect);
    await anchor.putPrincipals(ctx.tenant as TenantId, [
      stateEntry(params.id, "active", scopes, slots),
    ]);
    const seq = await commit(tx, ctx, actor, {
      type: "principal.scope_changed",
      blocks: {
        ctx: ctxBlock(ctx),
        principal: {
          principal: params.id,
          scopes: [...scopes],
          ...(slots === undefined ? {} : { slots }),
        },
      },
    });
    committed = seq;
    return appended(store, tx, record((await principal(tx, params.id)) as Row), seq);
  });
  await advanceTo(anchor, ctx.tenant as TenantId, committed, o);
  return out;
}

/** Who revokes a member: the user, the member itself, or `system` for its account deleted. */
async function revoker(tx: ReadTx, ctx: OpsContext, id: MemberId): Promise<PrincipalId> {
  if (ctx.actor === "system") {
    if (ctx.trigger !== "revokeOnAccountDeletion") {
      throw new OpsError("internal", "system revokes a member only for its account deleted");
    }
    await sameTenant(tx, ctx);
    return "system";
  }
  if (ctx.actor === id) {
    await sameTenant(tx, ctx);
    return id;
  }
  return begin(tx, ctx);
}

/**
 * Revokes a member and the connections it issued that are still valid, in one transaction: an
 * operation for each, the connections in the order they were registered and the member last (09
 * §5.3), the state of all of them in the anchor store first. One revoked or disabled already
 * appends nothing and is returned as it is; `undefined` for one `system` finds not in the log.
 */
async function revoke(
  store: TenantStore,
  anchor: AnchorStore,
  ctx: OpsContext,
  id: MemberId,
  o: AfterCommit,
): Promise<MemberRecord | undefined> {
  let committed: Seq | undefined;
  const out = await store.write(async (tx) => {
    const actor = await revoker(tx, ctx, id);
    if (actor === "system" && (await principal(tx, id)) === undefined) return undefined;
    const row = await member(tx, id);
    if (row.state !== "active") return noteEffect(record(row), { effect: "none" });
    const event: Pick<NewEvent, "trigger" | "v"> =
      actor === "system" ? { trigger: "account_deleted", v: 3 } : {};
    const issued = await tx.query<Row>(
      `${PRINCIPALS} WHERE p.issuer = $1 AND p.kind = 'connection' AND p.state = 'active'
        ORDER BY p.registered_seq`,
      [id],
    );
    const seq = await revokeActive(tx, anchor, ctx, actor, [...issued.rows, row], event);
    committed = seq;
    return appended(store, tx, record((await principal(tx, id)) as Row), seq);
  });
  await advanceTo(anchor, ctx.tenant as TenantId, committed, o);
  return out;
}

/** Revokes a member with its connections: by the user, or by the member itself, which leaves. */
export async function revokeMember(
  store: TenantStore,
  anchor: AnchorStore,
  ctx: OpsContext,
  params: { readonly id: MemberId },
  o: AfterCommit = {},
): Promise<MemberRecord> {
  if (ctx.actor === "system") {
    throw new OpsError("internal", "system revokes a member by revokeOnAccountDeletion");
  }
  return (await revoke(store, anchor, ctx, params.id, o)) as MemberRecord;
}

/**
 * The internal operation the service layer calls when a member's account, or its own tenant, is
 * deleted (02-architecture §4): `revokeMember` by `system`. A member the log does not have, or one
 * revoked or disabled already, is done: nothing is appended.
 */
export async function revokeOnAccountDeletion(
  store: TenantStore,
  anchor: AnchorStore,
  ctx: OpsContext,
  params: { readonly id: MemberId },
  o: AfterCommit = {},
): Promise<void> {
  if (ctx.actor !== "system") {
    throw new OpsError("internal", "revokeOnAccountDeletion is an internal operation");
  }
  await revoke(store, anchor, ctx, params.id, o);
}
