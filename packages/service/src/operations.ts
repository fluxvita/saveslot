// Running a kernel call on the local tenant (docs/zh-CN/spec/04-contract-types.md §4–§8): the
// operation's kernel entry, the result in the contract's shape, any failure as a ContractError.
// The connection operations take and give slots by name, as the contract does; the kernel's are
// by ID.

import type { SlotId, TenantsListResult, TenantsRenameResult } from "@fluxvita/saveslot-contract";
import {
  type AfterCommit,
  activity,
  byPrincipalKind,
  type CallEffect,
  type ConnectionRecord,
  catalog,
  changeConnectionSlots,
  committedNothing,
  confirmDeletion,
  confirmSlotDeletion,
  createOpsContext,
  type DeletionBinding,
  type DeletionPreview,
  deletionOverdueNotices,
  effectOf,
  exportLog,
  type Fit,
  GRACE_MS,
  history,
  inCommitCount,
  isSlotBinding,
  listConnections,
  logEnd,
  logVerify,
  lookup,
  NothingKept,
  type NoticeRefs,
  noteOutsideWrite,
  type OpsContext,
  overdueDeletions,
  pending,
  pendingItemNow,
  pendingItemsNotices,
  pendingItemType,
  policyGet,
  policySet,
  previewDeletion,
  previewSlotDeletion,
  principalKind,
  query,
  type RegistryMismatch,
  type RegistryRefusal,
  readsList,
  removeSlot,
  renameConnection,
  repairValues,
  repreviewDeletion,
  repreviewSlotDeletion,
  resolve,
  type SlotDeletionBinding,
  type SlotDeletionPreview,
  schemaDraft,
  schemaUpdatedNotices,
  sources,
  sql,
  sqlStateOf,
  type TenantStore,
  type Visibility,
  type WritePlace,
  write,
  writePlace,
} from "@fluxvita/saveslot-kernel";
import {
  deletionArtifacts,
  draftAffectedArtifacts,
  slotDeletedArtifacts,
  slotRemovedArtifacts,
} from "./artifacts/affected.ts";
import {
  artifactCatalog,
  artifactEvaluate,
  artifactGet,
  artifactHealth,
  artifactList,
} from "./artifacts/reads.ts";
import {
  artifactCreate,
  artifactDelete,
  artifactRestore,
  artifactUpdate,
  type WriteExtras,
} from "./artifacts/writes.ts";
import type { Principal, PrincipalScope, Scope } from "./auth.ts";
import type { ServedTenant } from "./callers.ts";
import { contractResult, type KernelCall, type Operation, outsideWebSet } from "./calls.ts";
import { channelsList, channelsTables } from "./channels.ts";
import { WEB_ISSUER } from "./confirmations.ts";
import {
  ContractError,
  contractError,
  deadlocked,
  internalError,
  lostConnectionOf,
  RetryOnLostConnection,
  slotTableGone,
} from "./contract-error.ts";
import type { ConnectionId, TenantNaming, UserId } from "./control-plane.ts";
import type { CursorKeys } from "./cursor.ts";
import { deletionDeferredLines } from "./deletion-deferred.ts";
import { label } from "./label.ts";
import type { PendingKind, PendingParams } from "./pending-operations.ts";
import { type RecordedParams, recordedIds } from "./recorded-operations.ts";
import { mismatchesOf } from "./registry-mismatch.ts";
import { skills } from "./skills.ts";
import { SLOT_DELETION_KERNEL, type SlotDeletionKernel } from "./slot-deletions.ts";
import { namesOut, renameParams } from "./tenant-names.ts";

type Obj = Readonly<Record<string, unknown>>;

/** The slots' names by ID, and IDs by name. */
export async function slotNames(
  t: Pick<ServedTenant, "store">,
): Promise<{ name: Map<string, string>; id: Map<string, string> }> {
  const r = await t.store.read((tx) =>
    // A slot frozen by a whole slot's deletion is no slot to any caller (09 §5.9).
    tx.query<{ id: string; name: string }>("SELECT id, name FROM slots WHERE frozen_by IS NULL"),
  );
  return {
    name: new Map(r.rows.map((x) => [x.id, x.name])),
    id: new Map(r.rows.map((x) => [x.name, x.id])),
  };
}

/** ASCII case folding: names are unique without ASCII case (03-data-model/10 «Names»). */
const foldAscii = (s: string): string => s.replace(/[A-Z]/g, (c) => c.toLowerCase());

const strs = (xs: unknown): string[] =>
  Array.isArray(xs) ? xs.filter((x): x is string => typeof x === "string") : [];
const field = (o: unknown, k: string): unknown =>
  o !== null && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined;

/**
 * What a call involves, for its notices (04-contract §13: the slots the call is about): the
 * catalog's slots, the table read or written, the item decided on. None for `pending` (it lists
 * the items itself) and for the management operations (no notices).
 */
function noticeRefs(operation: Operation, params: Obj, result: unknown): NoticeRefs | undefined {
  switch (operation) {
    case "catalog": {
      const level = field(result, "level");
      if (level === "list")
        return { slots: strs(arr(field(result, "slots")).map((x) => field(x, "slot"))) };
      if (level === "table")
        return { slots: strs(arr(field(result, "tables")).map((x) => field(x, "slot"))) };
      return { slots: strs([field(result, "slot")]) };
    }
    case "query":
    case "history":
      return { tables: strs([params["table"]]) };
    // The slots it read, by name: the result's `sv` has each (a lookup that answered).
    case "sql":
    case "lookup": {
      const sv = field(result, "sv");
      return { slots: sv !== null && typeof sv === "object" ? Object.keys(sv) : [] };
    }
    // By the operation it logged: its slot, whatever version's names the request used. Tables by
    // name only for a write that logged none.
    case "write": {
      const seq = field(result, "seq");
      return typeof seq === "number"
        ? { operations: [seq] }
        : {
            tables: strs(arr(field(result, "ops")).map((x) => field(field(x, "target"), "table"))),
          };
    }
    case "resolve":
      return { items: strs([params["id"]]) };
    case "schema_draft":
      return { slots: strs([field(result, "slot")]) };
    // The slots of the sources given (one for `get`).
    case "sources":
      return field(result, "mode") === "get"
        ? { slots: strs([field(result, "slot")]) }
        : { slots: [...new Set(strs(arr(field(result, "sources")).map((x) => field(x, "slot"))))] };
    default:
      return undefined;
  }
}

const arr = (xs: unknown): unknown[] => (Array.isArray(xs) ? xs : []);

/**
 * The order notices come in, and are cut to three by (04-contract §13): what is overdue first, then
 * a migration under way, a schema changed since the caller read it, items waiting.
 */
const NOTICE_ORDER: readonly string[] = [
  "deletion_overdue",
  "migration_progress",
  "schema_updated",
  "pending_items",
];
const noticeRank = (n: unknown) => {
  const i = NOTICE_ORDER.indexOf(String(field(n, "code")));
  return i < 0 ? NOTICE_ORDER.length : i;
};

/** Notices in `NOTICE_ORDER`, each kind's own order kept, cut to three. */
export function orderedNotices(notices: readonly unknown[]): unknown[] {
  return notices
    .map((n, i) => ({ n, i }))
    .sort((a, b) => noticeRank(a.n) - noticeRank(b.n) || a.i - b.i)
    .map((x) => x.n)
    .slice(0, 3);
}

/**
 * A result with its `deletion_overdue`, `schema_updated` and `pending_items` notices
 * (04-contract-types §7), computed
 * now: a replayed receipt's too. None when there are none; at most three with any the result has,
 * in the order of `NOTICE_ORDER` (each kind's own order kept).
 */
async function withNotices(
  t: Pick<ServedTenant, "store">,
  ctx: KernelCall["ctx"],
  operation: Operation,
  params: Obj,
  result: unknown,
): Promise<unknown> {
  const refs = noticeRefs(operation, params, result);
  if (refs === undefined || result === null || typeof result !== "object") return result;
  const found = [
    // The task as the call's `sv` fallback takes it: the surface's, in the parameters (calls.ts).
    ...(await schemaUpdatedNotices(
      t.store,
      ctx.visibility,
      {
        actor: ctx.actor,
        task: typeof params["task"] === "string" ? params["task"] : ctx.task,
        ...(ctx.reads_unrecorded === true ? { readsUnrecorded: true as const } : {}),
      },
      refs,
    )),
    ...(await pendingItemsNotices(t.store, ctx.visibility, refs)),
    ...(await deletionOverdueNotices(t.store, ctx.visibility, refs, ctx.now)),
  ];
  if (found.length === 0) return result;
  return {
    ...(result as Record<string, unknown>),
    notices: orderedNotices([...arr(field(result, "notices")), ...found]),
  };
}

/** The moment each principal last called `activity` (02-architecture §8 `activity_last_seen`). */
async function activitySeenOf(store: TenantStore): Promise<Map<string, string>> {
  const r = await store.read((tx) =>
    tx.query<{ actor: string; at: string }>("SELECT actor, at FROM activity_last_seen"),
  );
  return new Map(r.rows.map((x) => [x.actor, x.at]));
}

/**
 * Who the caller is, at `catalog`'s list level (04-contract section 10 `catalog`, types
 * `CatalogList.caller`): its principal ID and kind, a connection's name, its scopes, and its range
 * (all, or the IDs of the slots in it that exist and are not frozen).
 */
async function catalogCaller(
  store: TenantStore,
  ctx: { readonly actor: string; readonly visibility: Visibility },
  scopes: readonly string[],
) {
  const { kind, named } = byPrincipalKind(ctx.actor, {
    user: { kind: "user", named: false },
    connection: { kind: "connection", named: true },
    member: { kind: "member", named: true },
    // Never a caller; shown as it was before the kinds were told apart here.
    system: { kind: "connection", named: true },
  } as const);
  const { name, live } = await store.read(async (tx) => ({
    name: named
      ? (
          await tx.query<{ name: string | null }>("SELECT name FROM principals WHERE id = $1", [
            ctx.actor,
          ])
        ).rows[0]?.name
      : undefined,
    live: (
      await tx.query<{ id: string }>("SELECT id FROM slots WHERE frozen_by IS NULL ORDER BY id")
    ).rows.map((x) => x.id),
  }));
  const listed =
    ctx.visibility.kind === "scoped"
      ? new Set(ctx.visibility.slots.map((x) => x.slot as string))
      : undefined;
  return {
    actor: ctx.actor,
    kind,
    ...(typeof name === "string" ? { name } : {}),
    scopes: [...scopes],
    slots: listed === undefined ? ("all" as const) : live.filter((id) => listed.has(id)),
  };
}

/** `last_activity_at` of connection `id`, when it has called activity. */
const seenAt = (
  lastSeen: ReadonlyMap<string, string> | undefined,
  id: string,
): { last_activity_at: string } | Record<string, never> => {
  const at = lastSeen?.get(id);
  return at === undefined ? {} : { last_activity_at: at };
};

/** A connection as the contract gives it (04-contract-types §8.1 `Connection`). */
export function connectionOut(
  c: ConnectionRecord,
  names: Map<string, string>,
  lastSeen?: ReadonlyMap<string, string>,
  recentLogin?: ReadonlySet<string>,
) {
  return {
    id: c.id,
    name: c.name,
    scopes: c.scopes,
    // The range as it is now: a removed slot is left out (process/decisions/remove-empty-slot.md
    // §5), so a range of only removed slots lists none; that is still a range, never "all".
    ...(c.slots !== undefined
      ? {
          slots: c.slots.flatMap((id) => {
            const name = names.get(id);
            return name === undefined ? [] : [{ slot: name, slot_id: id }];
          }),
        }
      : {}),
    via: c.via,
    ...(c.client !== undefined ? { client: c.client } : {}),
    ...(c.member !== undefined ? { member: c.member } : {}),
    // Issued without a confirmation (13-web-viewer/08-reverification); told by `connections.list`.
    ...(recentLogin?.has(c.id) ? { issued_via: "recent_login" as const } : {}),
    created_at: c.created_at,
    ...(c.state !== "active" ? { state: c.state } : {}),
    // Its last use, worked out by `connections.list` only; not given when it has none (04-contract §17).
    ...(c.last_used_at !== undefined ? { last_used_at: c.last_used_at } : {}),
    // The moment it last called activity; not given when it never has (04-contract §17).
    ...seenAt(lastSeen, c.id),
    ...(c.revoked_at !== undefined ? { revoked_at: c.revoked_at } : {}),
  };
}

/** Refuses a parameter that is not among `keys`. */
export const keysOnly = (p: Obj, keys: readonly string[]) => {
  for (const k of Object.keys(p)) {
    if (!keys.includes(k)) {
      throw new ContractError("invalid_argument", `unknown parameter ${k}`, {
        reason: "malformed",
        param: k,
      });
    }
  }
};

/**
 * The parameters each Artifact operation takes (04-contract-types §10.2, §10.3): any other is
 * refused (`malformed`), as every operation refuses one it does not take (04-contract §16). A
 * page's `cursor` is here as `position`, the form the call unwraps it to.
 */
const ARTIFACT_KEYS: Readonly<Record<string, readonly string[]>> = {
  "artifact.catalog": ["block_type", "task"],
  "artifact.list": ["slot", "limit", "position", "task"],
  "artifact.get": ["artifact", "rev", "evaluate", "params", "check", "limit", "position", "task"],
  "artifact.evaluate": ["artifact", "params", "if_none_match", "task"],
  "artifact.health": ["artifact", "task"],
  "artifact.create": ["slot", "spec", "note", "task", "idempotency_key"],
  "artifact.update": ["artifact", "base_rev", "spec", "patch", "note", "task", "idempotency_key"],
  "artifact.restore": ["artifact", "base_rev", "to_rev", "task", "idempotency_key"],
  "artifact.delete": ["artifact", "base_rev", "task", "idempotency_key"],
};

/** A required, non-empty string parameter. */
const text = (p: Obj, k: string): string => {
  const v = p[k];
  if (typeof v !== "string" || v === "") {
    throw new ContractError("invalid_argument", `${k} is required`, {
      reason: typeof v === "undefined" ? "missing" : "malformed",
      param: k,
    });
  }
  return v;
};

/**
 * The scope each item type's decisions need (04-contract §6 «Pending item»): the kernel knows only the
 * visible range, the scope is the service's (02-architecture §5).
 */
const DECISION_SCOPE: ReadonlyMap<string, Scope> = new Map([
  ["conflict", "saveslot.write"],
  ["awaiting_confirmation", "saveslot.write"],
  ["flagged", "saveslot.write"],
  ["schema_change", "saveslot.schema"],
  ["deletion", "saveslot.delete"],
]);

/**
 * An item's detail with only the decisions the credential may take (04-contract §6: «只列出当前
 * 凭证可用的处理方式»): the kernel lists every decision of the item's type. Every result that gives
 * decisions goes through here, and only an item's detail (04-contract-types `ItemBase.decisions`)
 * does: `pending`'s detail, and the `current` of `confirmation_mismatch` (which is that detail). A
 * write's `pending[]` and `resolve`'s receipt give none. Anything else is returned as it is.
 * The decisions a receipt's text names (MCP's write receipt for a conflict, an awaiting write)
 * are not filtered here: a write receipt is only ever given to a credential with saveslot.write,
 * which may take those decisions.
 */
export function decisionsFor(scopes: readonly PrincipalScope[], x: unknown): unknown {
  if (x === null || typeof x !== "object" || Array.isArray(x)) return x;
  const o = x as Record<string, unknown>;
  if (!Array.isArray(o["decisions"]) || typeof o["type"] !== "string") return x;
  const need = DECISION_SCOPE.get(o["type"]);
  return need !== undefined && scopes.includes(need) ? x : { ...o, decisions: [] };
}

/**
 * An item's details as the web viewer's session is given them: without the decisions of its
 * `user_session_only` among its `decisions`, as `resolve` refuses those to it
 * (13-web-viewer/02-sessions §3); the person takes them at the item's `confirm_url` or on the
 * command line.
 */
function webDecisions(x: unknown): unknown {
  if (x === null || typeof x !== "object" || Array.isArray(x)) return x;
  const o = x as Record<string, unknown>;
  const only = o["user_session_only"];
  if (!Array.isArray(o["decisions"]) || !Array.isArray(only) || only.length === 0) return x;
  return { ...o, decisions: (o["decisions"] as unknown[]).filter((d) => !only.includes(d)) };
}

/**
 * The binding of a deletion handle this service signed, expired or not; undefined for any other
 * value, which the operation refuses in its own order. Only to tell a whole slot's handle first.
 */
function signedBinding(
  o: { readonly cursors: CursorKeys; readonly tenant: ServedTenant },
  ctx: OpsContext,
  handle: unknown,
): Readonly<Record<string, unknown>> | undefined {
  if (handle === undefined) return undefined;
  try {
    return o.cursors.verifyConfirm(handle, o.tenant.tenant, ctx.now).binding;
  } catch {
    return undefined;
  }
}

/**
 * Whether the request is a whole slot's deletion: `deletion_preview` with `kind: "slot"`, `delete`
 * with `immediate` (a whole slot's alone), or either with a handle of a whole slot's preview. The
 * web viewer's session is refused it as an operation outside its set, before anything else of the
 * request is checked (13-web-viewer/02-sessions §3): the viewer could not cancel it.
 */
function wholeSlotAsked(
  o: { readonly cursors: CursorKeys; readonly tenant: ServedTenant },
  ctx: OpsContext,
  operation: "deletion_preview" | "delete",
  params: Obj,
): boolean {
  if (
    operation === "deletion_preview" ? params["kind"] === "slot" : params["immediate"] !== undefined
  )
    return true;
  const b = signedBinding(o, ctx, params["confirm"]);
  return b !== undefined && isSlotBinding(b);
}

/**
 * `resolve`'s scope, by the item's type (04-contract §6): checked before the kernel decides, on the
 * item as the caller sees it. An item it does not see is not checked: the kernel refuses it as not
 * there, so a scope error never tells that it exists. An item's type never changes.
 */
async function checkDecisionScope(o: {
  readonly store: ServedTenant["store"];
  readonly call: KernelCall;
}): Promise<void> {
  const id = o.call.params["id"];
  if (typeof id !== "string") return;
  const type = await pendingItemType(o.store, o.call.ctx, id);
  if (type === undefined) return;
  const need = DECISION_SCOPE.get(type);
  if (need === undefined || !o.call.scopes.includes(need))
    throw new ContractError("insufficient_scope", "the credential may not decide on this item", {
      required_scope: need ?? "saveslot.write",
    });
}

/**
 * The scope named when `principal` may make no `resolve` at all (none of the decision scopes): the
 * one the item's type needs (04-contract §6), so that the caller is told the scope the decision is
 * checked against. Only for an item a reading credential sees; any other (no `id`, no such item,
 * out of range, a credential that may not read): `saveslot.write`, as before, which tells nothing
 * of the item.
 */
export async function resolveScopeNeeded(o: {
  readonly tenant: Pick<ServedTenant, "tenant" | "store">;
  readonly principal: Principal;
  readonly id: unknown;
  readonly now: string;
}): Promise<Scope> {
  if (typeof o.id !== "string" || !o.principal.scopes.includes("saveslot.read")) {
    return "saveslot.write";
  }
  const ctx = createOpsContext({
    tenant: o.tenant.tenant,
    actor: o.principal.actor,
    trigger: null,
    task: null,
    visibility: o.principal.visibility,
    idempotency_window: 0,
    idempotency_key_window: 0,
    now: o.now,
    confirmation: null,
  });
  const type = await pendingItemType(o.tenant.store, ctx, o.id);
  return (type !== undefined ? DECISION_SCOPE.get(type) : undefined) ?? "saveslot.write";
}

/**
 * The address of the confirmation page for an item only the user in person may confirm (server
 * mode; 05-surfaces «Confirmation page for the user in person»): the same while its token is live.
 */
export type ConfirmUrlOf = (o: {
  readonly tenant: ServedTenant["tenant"];
  readonly item: string;
  readonly itemVer: string;
  /** The principal shown it, or `WEB_ISSUER` for the web viewer's session. */
  readonly issuer: string;
  readonly now: string;
}) => Promise<string>;

/** `o` with `confirm_url` right after `user_session_only`. */
function withConfirmUrl(o: Record<string, unknown>, url: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (k === "confirm_url") continue;
    out[k] = v;
    if (k === "user_session_only") out["confirm_url"] = url;
  }
  if (!("confirm_url" in out)) out["confirm_url"] = url;
  return out;
}

/**
 * A result with the confirmation page's address where the contract gives it (04-contract-types
 * `confirm_url`): an open item's detail whose `user_session_only` is not empty, and a write
 * receipt's new items of cause `other_writer` (every one of them is only the user's to confirm,
 * 05-surfaces "Items only the user in person can confirm"), for which the receipt gives `item_ver`.
 * A merged or refreshed item carries no `item_ver`; its detail gives the address.
 */
async function confirmUrls(
  operation: Operation,
  result: unknown,
  of: (item: string, itemVer: string) => Promise<string | undefined>,
): Promise<unknown> {
  if (result === null || typeof result !== "object" || Array.isArray(result)) return result;
  const r = result as Record<string, unknown>;
  if (operation === "pending") {
    const only = r["user_session_only"];
    if (
      r["status"] !== "open" ||
      !Array.isArray(only) ||
      only.length === 0 ||
      typeof r["id"] !== "string" ||
      typeof r["item_ver"] !== "string"
    ) {
      return result;
    }
    const url = await of(r["id"], r["item_ver"]);
    return url === undefined ? result : withConfirmUrl(r, url);
  }
  // A schema draft awaiting confirmation that only a user session confirms (decision record
  // schema-change-confirm-by-user-session.md §3): its item, as the detail's.
  if (operation === "schema_draft" && r["outcome"] === "pending" && r["replayed"] !== true) {
    const item = r["item"] as Record<string, unknown> | undefined;
    const only = item?.["user_session_only"];
    if (
      item === undefined ||
      !Array.isArray(only) ||
      only.length === 0 ||
      typeof item["id"] !== "string" ||
      typeof item["item_ver"] !== "string"
    )
      return result;
    const url = await of(item["id"], item["item_ver"]);
    return url === undefined ? result : { ...r, item: withConfirmUrl(item, url) };
  }
  if (operation === "write" && Array.isArray(r["pending"]) && r["replayed"] !== true) {
    const refs: unknown[] = [];
    for (const p of r["pending"] as unknown[]) {
      const x = p as Record<string, unknown> | null;
      const url =
        x !== null &&
        typeof x === "object" &&
        x["reason"] === "other_writer" &&
        typeof x["id"] === "string" &&
        typeof x["item_ver"] === "string"
          ? await of(x["id"], x["item_ver"])
          : undefined;
      refs.push(url === undefined ? p : { ...(x as Record<string, unknown>), confirm_url: url });
    }
    return { ...r, pending: refs };
  }
  return result;
}

/**
 * A pending item as `principal` sees it now, without reading it (nothing is recorded as the
 * caller's read): its type, state and `item_ver`; undefined when it does not see it. For the
 * surfaces' own texts, such as a decision refused because only the user may take it.
 */
export async function itemNow(o: {
  readonly tenant: Pick<ServedTenant, "tenant" | "store">;
  readonly principal: Principal;
  readonly id: string;
  readonly now: string;
}): Promise<{ type: string; status: string; item_ver: string } | undefined> {
  const ctx = createOpsContext({
    tenant: o.tenant.tenant,
    actor: o.principal.actor,
    trigger: null,
    task: null,
    visibility: o.principal.visibility,
    idempotency_window: 0,
    idempotency_key_window: 0,
    now: o.now,
    confirmation: null,
  });
  return pendingItemNow(o.tenant.store, ctx, o.id);
}

/** Runs `call` as `operation`; resolves with the contract result, rejects with a ContractError. */
/** The operations that append to the log: each says what it did (log/effect.ts) when it succeeds. */
export const APPENDING_OPERATIONS: ReadonlySet<Operation> = new Set<Operation>([
  "write",
  "resolve",
  "schema_draft",
  "connections.issue",
  "connections.update",
  "connections.revoke",
  "slots.remove",
  "slots.cancel_deletion",
  "policy.set",
  "delete",
  "values.repair",
]);

/**
 * `deletion_preview` (04-contract «deletion_preview»): by its sources, or given again by a handle
 * this service signed (the same handle back, its expiry as it was). The result is the kernel's
 * preview with the handle that confirms it.
 */
async function deletionPreview(
  o: {
    readonly tenant: ServedTenant;
    readonly cursors: CursorKeys;
    readonly warn: (event: string, fields: Readonly<Record<string, string>>) => void;
    readonly call: KernelCall;
    readonly web?: true;
  },
  ctx: OpsContext,
  params: Obj,
): Promise<unknown> {
  const store = o.tenant.store;
  if (o.web === true && wholeSlotAsked(o, ctx, "deletion_preview", params)) throw outsideWebSet();
  if (params["kind"] === "slot") return slotDeletionPreview(o, ctx, params);
  // With the Artifacts that reference the deletion's slot (12-artifacts/04-lifecycle §4).
  const shown = async (
    p: DeletionPreview,
    binding: DeletionBinding,
    handle: string,
    expiresAt: string,
  ) => {
    const { slot, ...rest } = p;
    const affected = await deletionArtifacts(o.tenant, binding.slot, "deletion_preview", o.warn);
    return {
      confirm: handle,
      confirm_expires_at: expiresAt,
      grace_until: graceUntil(ctx.now),
      slot,
      ...rest,
      ...(affected.length > 0 ? { affected_artifacts: affected } : {}),
    };
  };
  // Paging the rows is not in this version: the preview gives them all, by its sources or by its
  // handle (07-scope-v1 §7). Checked before the request's shape.
  for (const k of ["limit", "cursor"]) {
    if (params[k] !== undefined) {
      throw new ContractError("not_in_this_version", "paging a deletion preview's rows", {
        reason: "parameter",
        param: k,
      });
    }
  }
  // A task is taken as every operation's is (04-contract «task»); a preview appends nothing.
  label(params, "task");
  if (params["confirm"] !== undefined) {
    keysOnly(params, ["confirm", "task"]);
    const v = o.cursors.verifyConfirm(params["confirm"], o.tenant.tenant, ctx.now);
    if (isSlotBinding(v.binding)) {
      needsDeleteScope(o.call);
      const again = await outdatedSigned(o, ctx, "deletion_preview", () =>
        repreviewSlotDeletion(store, ctx, {
          binding: v.binding as unknown as SlotDeletionBinding,
          ...(v.expired ? { expired: true } : {}),
          ...(o.tenant.local === true ? { local: true } : {}),
        }),
      );
      return slotPreviewShown(
        o,
        again.preview,
        v.binding as unknown as SlotDeletionBinding,
        params["confirm"] as string,
        v.expiresAt,
      );
    }
    const again = await outdatedSigned(o, ctx, "deletion_preview", () =>
      repreviewDeletion(store, {
        binding: v.binding as unknown as DeletionBinding,
        ...(v.expired ? { expired: true } : {}),
        visibility: ctx.visibility,
        now: ctx.now,
        ...(o.tenant.local === true ? { local: true } : {}),
      }),
    );
    return shown(
      again.preview,
      v.binding as unknown as DeletionBinding,
      params["confirm"] as string,
      v.expiresAt,
    );
  }
  keysOnly(params, ["kind", "sources", "task"]);
  if (params["kind"] !== "privacy") {
    throw new ContractError(
      params["kind"] === "evidence" ? "not_in_this_version" : "invalid_argument",
      "kind: privacy is the deletion this version does",
      params["kind"] === "evidence"
        ? { reason: "value", param: "kind", value: "evidence" }
        : { reason: params["kind"] === undefined ? "missing" : "malformed", param: "kind" },
    );
  }
  const ids = params["sources"];
  if (!Array.isArray(ids) || ids.some((x) => typeof x !== "string")) {
    throw new ContractError("invalid_argument", "sources: a list of source IDs", {
      reason: ids === undefined ? "missing" : "malformed",
      param: "sources",
    });
  }
  const out = await previewDeletion(
    store,
    { sources: ids as string[] },
    {
      visibility: ctx.visibility,
      now: ctx.now,
      ...(o.tenant.local === true ? { local: true } : {}),
    },
  );
  const signed = o.cursors.signConfirm(
    out.binding as unknown as Record<string, unknown>,
    o.tenant.tenant,
    ctx.now,
  );
  return shown(out.preview, out.binding, signed.handle, signed.expiresAt);
}

/**
 * When a privacy deletion's grace period would end if confirmed at `now` (04-contract-types
 * `DeletionPreviewResult.grace_until`): on the clock a confirmation's expiry is set by. Worked out
 * whenever a preview is given, by its handle too; never part of what the handle binds.
 */
const graceUntil = (now: string): string => new Date(Date.parse(now) + GRACE_MS).toISOString();

/** An item's ID (`pi_` and 16 Crockford base32 characters, 09-event-format §1.4). */
const ITEM_ID = /^pi_[0-9A-HJKMNP-TV-Z]{16}$/;

/** A deletion's ID as a parameter: a string of an item's shape (`pi_…`). */
function deletionParam(params: Obj): string {
  const id = params["deletion"];
  if (id === undefined)
    throw new ContractError("invalid_argument", "deletion is required", {
      reason: "missing",
      param: "deletion",
    });
  if (typeof id !== "string" || !ITEM_ID.test(id))
    throw new ContractError("invalid_argument", "deletion is not a deletion's ID", {
      reason: "malformed",
      param: "deletion",
    });
  return id;
}

/**
 * `slots.cancel_deletion` (04-contract section 17): by the deletion's ID. A privacy deletion's ID
 * is not one: `not_found` (`deletion`) with `use: "resolve_cancel"`, which cancels that one.
 */
async function cancelSlotDeletionCall(
  o: {
    readonly kernel: SlotDeletionKernel;
    readonly after: AfterCommit & RegistryRefusal;
  },
  tenant: ServedTenant,
  ctx: OpsContext,
  params: Obj,
): Promise<unknown> {
  keysOnly(params, ["deletion"]);
  const deletion = deletionParam(params);
  const kind = await o.kernel.kindOf(tenant, ctx, deletion);
  if (kind !== "slot")
    throw new ContractError("not_found", "no such whole-slot deletion", {
      reason: "deletion",
      param: "deletion",
      ...(kind === "privacy" ? { use: "resolve_cancel" as const } : {}),
    });
  return o.kernel.cancel(tenant, ctx, { deletion }, o.after);
}

/** `slots.list_deletions` (04-contract section 17): `kind` is required, `slot` the one taken. */
async function listSlotDeletionsCall(
  o: { readonly kernel: SlotDeletionKernel },
  tenant: ServedTenant,
  ctx: OpsContext,
  params: Obj,
): Promise<unknown> {
  keysOnly(params, ["kind", "state", "limit", "position"]);
  if (params["kind"] === undefined)
    throw new ContractError("invalid_argument", "kind is required", {
      reason: "missing",
      param: "kind",
    });
  // A privacy deletion is an item, listed by `pending` with `type: "deletion"`.
  if (params["kind"] !== "slot")
    throw new ContractError("invalid_argument", "kind takes slot", {
      reason: "malformed",
      param: "kind",
    });
  const state = params["state"];
  if (state !== undefined && state !== "pending" && state !== "cancelled" && state !== "executed")
    throw new ContractError("invalid_argument", "state is pending, cancelled or executed", {
      reason: "malformed",
      param: "state",
    });
  return o.kernel.list(tenant, ctx, params);
}

/**
 * `GET /v1/deletions/{id}` (05-surfaces §14), a whole slot's deletion: `slots.deletion_status`, for
 * user sessions only (the caller sends no other here). Any other caller gets the `not_found`
 * (`item`) of an ID that is no deletion, by the item path.
 */
async function slotDeletionStatusCall(
  o: { readonly kernel: SlotDeletionKernel },
  tenant: ServedTenant,
  ctx: OpsContext,
  id: string,
): Promise<unknown> {
  // Reached for a user session only: any other caller took the item path (`pending` below).
  return o.kernel.status(tenant, ctx, { deletion: id });
}

/** A whole slot's preview, with its handle and the Artifacts that read the slot. */
async function slotPreviewShown(
  o: {
    readonly tenant: ServedTenant;
    readonly warn: (event: string, fields: Readonly<Record<string, string>>) => void;
  },
  p: SlotDeletionPreview,
  binding: SlotDeletionBinding,
  handle: string,
  expiresAt: string,
) {
  const affected = await deletionArtifacts(o.tenant, binding.slot, "deletion_preview", o.warn);
  const { local_deferred, ...rest } = p;
  return {
    confirm: handle,
    confirm_expires_at: expiresAt,
    ...rest,
    ...(affected.length > 0 ? { affected_artifacts: affected } : {}),
    ...(local_deferred === true ? { local_deferred } : {}),
  };
}

/**
 * A whole slot's preview, by its `slot_id` or again by its handle, needs `saveslot.delete`
 * (04-contract «Callers: credentials and scope»); a handle alone does not stand for the scope.
 */
function needsDeleteScope(call: KernelCall): void {
  if (!call.scopes.includes("saveslot.delete")) {
    throw new ContractError("insufficient_scope", "deleting a slot needs saveslot.delete", {
      required_scope: "saveslot.delete",
    });
  }
}

/**
 * `deletion_preview` of a whole slot (04-contract «deletion_preview»): by its `slot_id`, never by
 * name; with `saveslot.delete`, as a user session has it. The kernel judges the slot and its range.
 */
async function slotDeletionPreview(
  o: {
    readonly tenant: ServedTenant;
    readonly cursors: CursorKeys;
    readonly warn: (event: string, fields: Readonly<Record<string, string>>) => void;
    readonly call: KernelCall;
  },
  ctx: OpsContext,
  params: Obj,
): Promise<unknown> {
  label(params, "task");
  // A name, as `slot`, is told to be resolved to its ID first, as a `slot_id` that is no ID is.
  if (params["slot"] !== undefined) {
    throw new ContractError(
      "invalid_argument",
      "a whole slot is deleted by its ID (sl_…), not by its name: resolve the name to its slot_id first, as a name can be reused",
      { reason: "malformed", param: "slot_id" },
    );
  }
  keysOnly(params, ["kind", "slot_id", "task"]);
  needsDeleteScope(o.call);
  const out = await previewSlotDeletion(
    o.tenant.store,
    ctx,
    { slot_id: params["slot_id"] },
    o.tenant.local === true ? { local: true } : {},
  );
  const signed = o.cursors.signConfirm(
    out.binding as unknown as Record<string, unknown>,
    o.tenant.tenant,
    ctx.now,
  );
  return slotPreviewShown(o, out.preview, out.binding, signed.handle, signed.expiresAt);
}

/**
 * A kernel deletion call whose `preview_outdated` carries the preview worked out now and its
 * binding: the binding is given to the caller as a new handle (04-contract
 * «delete»: the new preview and the new `dc_`).
 */
async function outdatedSigned<T>(
  o: {
    readonly tenant: ServedTenant;
    readonly cursors: CursorKeys;
    readonly warn: (event: string, fields: Readonly<Record<string, string>>) => void;
  },
  ctx: OpsContext,
  operation: "deletion_preview" | "delete",
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (e) {
    const d = (e as { code?: string; detail?: Record<string, unknown> }).detail;
    if ((e as { code?: string }).code !== "preview_outdated" || d?.["binding"] === undefined) {
      throw e;
    }
    const { binding, ...rest } = d;
    const signed = o.cursors.signConfirm(
      binding as Record<string, unknown>,
      o.tenant.tenant,
      ctx.now,
    );
    // The new preview is a preview: with the Artifacts that reference the slot, as `shown` gives,
    // and a privacy deletion's with when its grace period would end (a whole slot's has its own).
    const preview = rest["preview"];
    const given = preview !== null && typeof preview === "object";
    const affected = given
      ? await deletionArtifacts(o.tenant, (binding as DeletionBinding).slot, operation, o.warn)
      : [];
    const grace =
      given && !isSlotBinding(binding as never) ? { grace_until: graceUntil(ctx.now) } : {};
    throw new ContractError("preview_outdated", (e as Error).message, {
      ...rest,
      ...(given && (affected.length > 0 || "grace_until" in grace)
        ? {
            preview: {
              ...(preview as Record<string, unknown>),
              ...grace,
              ...(affected.length > 0 ? { affected_artifacts: affected } : {}),
            },
          }
        : {}),
      confirm: signed.handle,
      confirm_expires_at: signed.expiresAt,
    } as never);
  }
}

/**
 * The operations that only read: run once more on the tenant opened again when they meet its
 * connection gone with nothing given yet (02-architecture §7 «Connection»). No operation that appends to
 * the log may be here; operations.test.ts holds that.
 */
export const READ_ONLY_OPERATIONS: ReadonlySet<Operation> = new Set<Operation>([
  "catalog",
  "query",
  "history",
  "sql",
  "lookup",
  "pending",
  "policy.get",
  // Not channels.list nor channels.tables: they are mostly a call to the provider of linked
  // tables, which a run once more would repeat; a lost connection there is answered as any.
  "sources",
  // A preview deletes nothing (04-contract «deletion_preview»), by its sources or by its handle.
  "deletion_preview",
  "connections.list",
  "reads.list",
  "slots.list_deletions",
  "deletions.overdue",
  "log.verify",
  "log.end",
  // Its last-seen moment is not the log's, and a run once more only notes it again.
  "activity",
]);

/** Slots given by name or ID, as IDs; `missing` says what one that names no slot becomes. */
async function slotIds(
  tenant: ServedTenant,
  given: unknown,
  o: { readonly expected: string; readonly missing: (given: string) => string },
): Promise<SlotId[]> {
  if (!Array.isArray(given) || given.some((x) => typeof x !== "string")) {
    throw new ContractError("invalid_argument", o.expected, {
      reason: "malformed",
      param: "slots",
    });
  }
  // Each a slot's ID or its name (04-contract «Administrative operations»), names without ASCII
  // case as they are unique.
  const known = await slotNames(tenant);
  const byName = new Map([...known.id].map(([name, id]) => [foldAscii(name), id]));
  return given.map(
    (n: string) => (known.name.has(n) ? n : (byName.get(foldAscii(n)) ?? o.missing(n))) as SlotId,
  );
}

/** The parameters of `connections.issue`, of their form, the slots as IDs. */
export async function issueParams(
  tenant: ServedTenant,
  params: Obj,
): Promise<{ readonly name: string; readonly scopes?: Scope[]; readonly slots?: SlotId[] }> {
  keysOnly(params, ["name", "scopes", "slots"]);
  text(params, "name");
  // A slot given twice is listed once. Whatever names no slot, an ID or a name, gets the one answer.
  const slots =
    params["slots"] === undefined
      ? undefined
      : [
          ...new Set(
            await slotIds(tenant, params["slots"], {
              expected: "slots are slot names",
              missing: () => {
                throw new ContractError("not_found", "no such slot", {
                  reason: "slot",
                  param: "slots",
                });
              },
            }),
          ),
        ];
  return {
    name: params["name"] as string,
    ...(params["scopes"] !== undefined ? { scopes: params["scopes"] as Scope[] } : {}),
    ...(slots !== undefined ? { slots } : {}),
  };
}

/** The parameters of `connections.update`, one change a call: the name, or the range (04-contract §17). */
export async function connectionUpdateParams(
  tenant: ServedTenant,
  params: Obj,
): Promise<{ readonly id: string; readonly slots?: readonly SlotId[] | "all" }> {
  keysOnly(params, ["id", "name", "slots"]);
  text(params, "id");
  const id = params["id"] as string;
  const given = params["slots"];
  if (params["name"] !== undefined && given !== undefined) {
    throw new ContractError("invalid_argument", "give name or slots, not both", {
      reason: "mutually_exclusive",
      param: "slots",
    });
  }
  if (given === undefined) {
    if (params["name"] === undefined) {
      throw new ContractError("invalid_argument", "give name or slots", {
        reason: "missing",
        param: "name",
      });
    }
    text(params, "name");
    return { id };
  }
  if (given === "all") return { id, slots: "all" };
  // A name that names no slot is passed on as it is, for the kernel to answer `not_found` (`slot`)
  // in its order, after the connection and its state are checked.
  const slots = await slotIds(tenant, given, {
    expected: 'slots are slot names, or "all"',
    missing: (n) => n,
  });
  return { id, slots };
}

/** What `runOperation` is given. */
export type RunOperation = {
  /** The caller's tenant, lent for this call. */
  readonly tenant: ServedTenant;
  readonly cursors: CursorKeys;
  readonly operation: Operation;
  readonly call: KernelCall;
  /** Where not-implemented paths and internal errors are reported (no request content). */
  readonly warn: (event: string, fields: Readonly<Record<string, string>>) => void;
  /**
   * For a read: how much of the result, as the contract gives it, the caller keeps (the kernel's
   * `Fit`). What is recorded as read is what is kept; keeping none is `too_large`
   * (`result_budget`), with nothing recorded.
   */
  readonly fit?: (result: unknown) => number | undefined;
  /**
   * Told, when the call is answered, what its operation did to the tenant's log (an operation that
   * appends: appended, replayed or none, with the operation and restore count), for its record.
   */
  readonly onEffect?: (effect: CallEffect) => void;
  /**
   * The caller is the web viewer's session (13-web-viewer/02-sessions §1): the user principal, its
   * Artifact writes kept to the display part (04-contract §18 `queries_need_agent`).
   */
  readonly web?: true;
  /**
   * The caller is another front end in a browser (a console session): as the web viewer's, it only
   * narrows a connection's slot range by itself (13-web-viewer/08-reverification).
   */
  readonly narrowOnly?: true;
  /** `connections.issue`: the new connection's ID, made and marked beforehand (./recent-login.ts). */
  readonly connectionId?: ConnectionId;
  /**
   * What a surface gives an operation besides its parameters, which no caller can set: for
   * `artifact.create` and `artifact.update`, the Spec's text as the request's body held it, stored
   * as it is (01-spec-format §1); for `artifact.get`, the Artifact's parameters of its query string
   * (`WriteExtras`).
   */
  readonly extras?: WriteExtras;
  /** The server mode: the confirmation page's address, given where the contract gives it. */
  readonly confirmUrl?: ConfirmUrlOf;
  /**
   * `pending`'s detail of this type of item only (`GET /v1/deletions/{id}`, 05-surfaces §14): an
   * item of another type is not found, its type looked up without a read, so that it is not
   * recorded as read (its version would answer a later `item_ver` fallback).
   */
  readonly onlyType?: string;
  /** The kernel's whole-slot deletion operations: tests give their own (./slot-deletions.ts). */
  readonly slotDeletions?: SlotDeletionKernel;
  /**
   * An operation recorded and confirmed since (13-web-viewer/08-reverification): run from what was
   * recorded, `call`'s parameters not read.
   */
  readonly recorded?: PendingParams;
};

const recordedOf = <K extends PendingKind>(
  o: Pick<RunOperation, "recorded">,
  _kind: K,
): RecordedParams[K] | undefined => o.recorded as RecordedParams[K] | undefined;

/**
 * The operations whose every durable effect goes through their tenant store's write
 * transactions: the reads, and `write` and `schema_draft`. Of these, a call that committed none
 * (the kernel's `inCommitCount`) and ends in an `internal` error certainly changed nothing (04-contract
 * «Outer errors», `not_applied`). The others also write elsewhere (the anchor, the control database,
 * the local mode's Artifact register), which the count does not see: their `internal` stays without a
 * reason. One of these that does write elsewhere says so (`noteOutsideWrite`: a `pending` detail
 * issuing a confirmation page's address).
 */
export const COUNTED_OPERATIONS: ReadonlySet<Operation> = new Set<Operation>([
  ...READ_ONLY_OPERATIONS,
  "write",
  "schema_draft",
]);

/**
 * A page's address of 13-web-viewer/05-browsing §8, from IDs only (13-web-viewer/01-origins §2):
 * the record, else the table, else the slot.
 */
function pageAddress(p: WritePlace): string {
  const slot = `/slots/${encodeURIComponent(p.slot)}`;
  if (p.table === undefined) return slot;
  const table = `${slot}/tables/${encodeURIComponent(p.table)}`;
  return p.record === undefined ? table : `${table}/rows/${encodeURIComponent(p.record)}`;
}

/**
 * Where a receipt says its page is (13-web-viewer/01-origins §2): in local mode the address alone
 * (`path`); in server mode its URL (`link`) when the deployment has a base for it; else nothing.
 */
function pageOf(
  t: ServedTenant,
): ((p: WritePlace) => { link: string } | { path: string }) | undefined {
  if (t.local === true) return (p) => ({ path: pageAddress(p) });
  const viewer = t.viewer;
  return viewer === undefined ? undefined : (p) => ({ link: viewer(pageAddress(p)) });
}

/**
 * A write's receipt with its page (04-contract-types `WriteResult.link`, `path`): none when the
 * deployment has no address for it, nothing was recorded, or the original write was deleted. Read
 * after the write, as a replay is answered: from the configuration as it is now.
 */
async function withWriteLink<T>(t: ServedTenant, receipt: T): Promise<T> {
  const r = receipt as { readonly seq?: unknown; readonly original_deleted?: unknown };
  const page = pageOf(t);
  if (page === undefined || typeof r.seq !== "number" || r.original_deleted !== undefined)
    return receipt;
  const place = await writePlace(t.store, r.seq);
  return place === undefined ? receipt : { ...receipt, ...page(place) };
}

/** A schema draft's receipt with its slot's page (04-contract-types `SchemaDraftResult.link`, `path`). */
function withDraftLink<T>(t: ServedTenant, receipt: T): T {
  const slot = (receipt as { readonly slot_id?: unknown }).slot_id;
  const page = pageOf(t);
  return page === undefined || typeof slot !== "string"
    ? receipt
    : { ...receipt, ...page({ slot }) };
}

export async function runOperation(given: RunOperation): Promise<unknown> {
  // The web viewer's session: its reads are not in the read record and nothing falls back on them
  // (13-web-viewer/02-sessions §1). The context says so to the kernel, set here only, for this
  // credential only: never from the request, and never for a user session or a connection.
  const o: RunOperation =
    given.web === true
      ? {
          ...given,
          call: {
            ...given.call,
            ctx: createOpsContext({ ...given.call.ctx, reads_unrecorded: true }),
          },
        }
      : given;
  return inCommitCount(async (commits) => {
    try {
      return await operate(o);
    } catch (e) {
      // An internal error of a call that committed nothing, and was in doubt over nothing: it
      // changed nothing, and the caller is told so (05-surfaces: `internal`).
      if (
        e instanceof ContractError &&
        e.code === "internal" &&
        e.detail["reason"] === undefined &&
        COUNTED_OPERATIONS.has(o.operation) &&
        committedNothing(commits)
      ) {
        throw new ContractError("internal", e.message, { ...e.detail, reason: "not_applied" });
      }
      throw e;
    }
  });
}

/** The control plane's names; the local mode has none. */
function naming(t: ServedTenant): TenantNaming {
  if (t.names !== undefined) return t.names;
  throw new ContractError("not_in_this_version", "local mode has one tenant, with no name", {
    reason: "operation",
  });
}

async function operate(o: RunOperation): Promise<unknown> {
  const { ctx, params } = o.call;
  const store = o.tenant.store;
  const caller = o.fit;
  // The confirmation page's address of an item (server mode). The operation is done when it is
  // asked for (a write recorded): one that cannot be issued leaves the detail or receipt without
  // it, and is told (05-surfaces «Confirmation page for the user in person»: "When the address
  // cannot be issued").
  const confirmUrl = o.confirmUrl;
  const issueUrl =
    confirmUrl === undefined
      ? undefined
      : async (item: string, itemVer: string): Promise<string | undefined> => {
          // Issuing writes to the control database (and may void the earlier addresses), which the
          // call's count does not see: an internal error after it is not `not_applied`.
          noteOutsideWrite();
          try {
            return await confirmUrl({
              tenant: o.tenant.tenant,
              item,
              itemVer,
              // The web viewer as the issuer, with no connection (13-web-viewer/02-sessions §3).
              issuer: o.web === true ? WEB_ISSUER : ctx.actor,
              now: ctx.now,
            });
          } catch (e) {
            o.warn("confirm_url_failed", { error: e instanceof Error ? e.name : "unknown" });
            return undefined;
          }
        };
  // The kernel's result as the contract gives it (its next page as a signed handle), for the
  // caller to measure.
  const fit: Fit | undefined =
    caller === undefined
      ? undefined
      : (r) => caller(contractResult(r, o.cursors, ctx.actor, ctx.now));
  // Whether the operation itself is done (a write committed): what follows only reads for the answer.
  let done = false;
  // What it did to the log (log/effect.ts), told once it is answered: kept from the kernel's
  // result before that is turned into the contract's. The kernel's write has returned, so it is
  // committed: done from here, before anything read for the answer (the Artifacts a deletion
  // affects, a connection's slot names), so that a connection lost on such a read is not answered
  // as if nothing was committed.
  let effect: CallEffect | undefined;
  const noted = <T>(r: T): T => {
    done = true;
    effect = effectOf(r);
    return r;
  };
  // A revocation, a range change or a deletion's step committed, its high water not advanced: reported as the close's
  // failure to advance is; the close advances it.
  const highWaterNotAdvanced = (e: unknown) =>
    o.warn("high_water_not_advanced", {
      tenant: o.tenant.tenant,
      code: String((e as { code?: unknown } | null)?.code ?? "error"),
    });
  // A deletion's confirmation or cancellation refused for the register: the storage went back without
  // the restore procedure, which the answer (`internal`) does not say.
  const registryMismatch = (mismatches: readonly RegistryMismatch[]) =>
    o.warn("deletion_registry_mismatch", {
      tenant: o.tenant.tenant,
      ...mismatchesOf({ mismatches }),
    });
  try {
    const result = await (async (): Promise<unknown> => {
      switch (o.operation) {
        case "catalog": {
          const r = await catalog(store, ctx, params, fit, {
            ...(o.tenant.linked !== undefined ? { linked: o.tenant.linked } : {}),
            // Its linked tables marked unavailable, catalog answered all the same; a provider at
            // fault (its key refused, an answer not of its shape, a throw) is logged as at a read.
            onLinkedProblem: (problem) => o.warn("linked_catalog", { linked_problem: problem }),
          });
          // The list level says who the caller is (04-contract section 10 `catalog`).
          return (r as { level?: unknown }).level === "list"
            ? { ...r, caller: await catalogCaller(store, ctx, o.call.scopes) }
            : r;
        }
        case "query":
          return query(
            store,
            ctx,
            params,
            fit,
            o.tenant.linked !== undefined ? { linked: o.tenant.linked } : {},
          );
        case "history":
          return history(store, ctx, params, fit);
        case "sql":
          return sql(store, ctx, params, {
            ...(fit !== undefined ? { fit } : {}),
            // A statement the database refused: its SQLSTATE in the service's warnings, never the
            // database's text (it can quote the statement's values).
            onDatabaseError: (e) => o.warn("sql_database_error", { code: sqlStateOf(e) ?? "" }),
            ...(o.tenant.linked !== undefined ? { linked: o.tenant.linked } : {}),
          });
        case "lookup":
          return lookup(store, ctx, params, {
            ...(fit !== undefined ? { fit } : {}),
            onDatabaseError: (e) => o.warn("sql_database_error", { code: sqlStateOf(e) ?? "" }),
            ...(o.tenant.linked !== undefined ? { linked: o.tenant.linked } : {}),
          });
        case "pending":
          // A deletion's ID on GET /v1/deletions/{id}: its kind first, then the caller by it
          // (05-surfaces §14); a whole slot's is its status, a privacy deletion's its item.
          // Only a user session's ID is looked up for its kind: any other caller takes the item
          // path, where a whole slot's deletion has no item, so it is answered as an ID that is no
          // deletion, by the same code and the same queries.
          if (
            o.onlyType === "deletion" &&
            typeof params["id"] === "string" &&
            ctx.actor.startsWith("u_")
          ) {
            const kernel = o.slotDeletions ?? SLOT_DELETION_KERNEL;
            if ((await kernel.kindOf(o.tenant, ctx, params["id"])) === "slot") {
              // `slots.deletion_status` is not in the web session's set (13-web-viewer/02-sessions §3).
              if (o.web === true) throw outsideWebSet();
              return slotDeletionStatusCall({ kernel }, o.tenant, ctx, params["id"]);
            }
          }
          if (o.onlyType !== undefined && typeof params["id"] === "string") {
            if ((await pendingItemType(store, ctx, params["id"])) !== o.onlyType)
              throw new ContractError("not_found", `no such ${o.onlyType} item`, {
                reason: "item",
                param: "id",
              });
          }
          {
            const r = decisionsFor(
              o.call.scopes,
              await pending(
                store,
                ctx,
                params,
                fit,
                o.tenant.local === true ? { local: true } : {},
              ),
            );
            return o.web === true ? webDecisions(r) : r;
          }
        case "artifact.catalog":
          keysOnly(params, ARTIFACT_KEYS[o.operation] ?? []);
          // A task is taken as every operation's is; the catalog records nothing.
          label(params, "task");
          return artifactCatalog(params);
        case "artifact.list":
        case "artifact.get":
        case "artifact.evaluate":
        case "artifact.health":
        case "artifact.create":
        case "artifact.update":
        case "artifact.restore":
        case "artifact.delete": {
          keysOnly(params, ARTIFACT_KEYS[o.operation] ?? []);
          // The task, read here as `delete`'s is (04-contract «task»): the reads it records and the
          // request key are the call's, whatever surface it came from.
          const task = label(params, "task");
          const call = {
            tenant: o.tenant,
            ctx: task !== undefined ? { ...ctx, task } : ctx,
            // It decides which Artifacts are seen: whoever is not the user is held to its range. Not
            // judged by `isRestricted`, which does not hold `system`: it is not to see as the user.
            principal:
              principalKind(ctx.actor) === "user" ? ("user" as const) : ("connection" as const),
            cursors: o.cursors,
            params,
            warn: o.warn,
            // A page (the Artifacts, an Artifact's revisions) kept to what the caller keeps.
            ...(fit !== undefined ? { fit } : {}),
            ...(o.web === true ? { web: true as const } : {}),
            ...(o.operation === "artifact.get" && o.extras?.queryParams !== undefined
              ? { queryParams: o.extras.queryParams }
              : {}),
          };
          if (o.operation === "artifact.create") return artifactCreate(call, o.extras);
          if (o.operation === "artifact.update") return artifactUpdate(call, o.extras);
          if (o.operation === "artifact.restore") return artifactRestore(call);
          if (o.operation === "artifact.delete") return artifactDelete(call);
          return o.operation === "artifact.list"
            ? artifactList(call)
            : o.operation === "artifact.get"
              ? artifactGet(call)
              : o.operation === "artifact.evaluate"
                ? artifactEvaluate(call)
                : artifactHealth(call);
        }
        case "policy.get":
          return policyGet(store, ctx, params);
        case "channels.list":
          return channelsList(o.tenant, ctx, params);
        case "channels.tables":
          return channelsTables(o.tenant, ctx, params);
        case "sources":
          return sources(store, ctx, params, fit);
        case "skills":
          return skills(params, o.tenant.hiddenSkills);
        case "deletion_preview":
          return await deletionPreview(o, ctx, params);
        case "delete": {
          // Not the web viewer's session's, by its handle or `immediate`, before the idempotency
          // record is looked up: a user session's earlier confirmation is never replayed to it.
          if (o.web === true && wholeSlotAsked(o, ctx, "delete", params)) throw outsideWebSet();
          keysOnly(params, ["confirm", "task", "idempotency_key", "immediate"]);
          // The task goes into the deletion's context: recorded on its event, and part of the
          // request key (04-contract «Idempotency»).
          const task = label(params, "task");
          const idempotencyKey = label(params, "idempotency_key");
          const immediate = params["immediate"];
          if (immediate !== undefined && immediate !== true) {
            throw new ContractError("invalid_argument", "immediate: true, or not given", {
              reason: "malformed",
              param: "immediate",
            });
          }
          const v = o.cursors.verifyConfirm(params["confirm"], o.tenant.tenant, ctx.now);
          const withTask = task !== undefined ? { ...ctx, task } : ctx;
          if (isSlotBinding(v.binding)) {
            const slotBinding = v.binding as unknown as SlotDeletionBinding;
            const receipt = noted(
              await outdatedSigned(o, withTask, "delete", () =>
                confirmSlotDeletion(store, o.tenant.anchor, withTask, {
                  binding: slotBinding,
                  handle: params["confirm"] as string,
                  ...(v.expired ? { expired: true } : {}),
                  ...(idempotencyKey !== undefined ? { idempotencyKey } : {}),
                  ...(immediate === true ? { immediate: true } : {}),
                  ...(o.tenant.local === true ? { local: true } : {}),
                  onHighWaterError: highWaterNotAdvanced,
                  onRegistryMismatch: registryMismatch,
                  // An immediate deletion whose execution was deferred, logged as a due run's
                  // (02-architecture §11); one carried out at once, cleaned up after as a due
                  // run's tombstones are (§7 «Physical erasure on time»).
                  onDeferred: (why, error) => {
                    // An error is kept as any internal error is, by an incident naming its
                    // name and code, never its text; the overdue line names the incident.
                    const incident =
                      why === "error"
                        ? (internalError(error, o.warn).detail as { incident?: string }).incident
                        : undefined;
                    for (const line of deletionDeferredLines({
                      tenant: o.tenant.tenant,
                      deletion: slotBinding.deletion,
                      reason: why,
                      ...(incident !== undefined ? { incident } : {}),
                    }))
                      o.warn(line.event, line.fields);
                  },
                  onExecuted: (r) =>
                    o.tenant.afterTombstones?.({
                      executed: [{ id: slotBinding.deletion, seq: r.seq }],
                    }),
                }),
              ),
            );
            // Read again at the confirmation; their health is `source_removed` once it is
            // confirmed (12-artifacts/04-lifecycle §2, §3), marked by the confirmation itself only.
            // One sent again does not list them: the log does not record them, and the replayed
            // receipt lists them in `omitted` (04-contract §14 «What a replay returns»).
            const affected =
              effectOf(receipt)?.effect === "appended"
                ? await slotDeletedArtifacts(o.tenant, slotBinding.slot, o.warn)
                : [];
            const { local_deferred, states, retained_metadata, replayed, ...rest } = receipt;
            return {
              ...rest,
              ...(affected.length > 0 ? { affected_artifacts: affected } : {}),
              ...(local_deferred === true ? { local_deferred } : {}),
              states,
              retained_metadata,
              ...(replayed === true ? { replayed } : {}),
            };
          }
          const binding = v.binding as unknown as DeletionBinding;
          const receipt = noted(
            await outdatedSigned(o, withTask, "delete", () =>
              confirmDeletion(store, o.tenant.anchor, withTask, {
                binding,
                handle: params["confirm"] as string,
                ...(v.expired ? { expired: true } : {}),
                ...(idempotencyKey !== undefined ? { idempotencyKey } : {}),
                // A whole slot's deletion's only: refused by the kernel with this handle.
                ...(immediate === true ? { immediate: true } : {}),
                ...(o.tenant.local === true ? { local: true } : {}),
                onHighWaterError: highWaterNotAdvanced,
                onRegistryMismatch: registryMismatch,
              }),
            ),
          );
          // Read again at the confirmation, as the rest of the receipt is (04-contract-types §4.7).
          const affected = await deletionArtifacts(o.tenant, binding.slot, "delete", o.warn);
          return affected.length > 0 ? { ...receipt, affected_artifacts: affected } : receipt;
        }
        case "write":
          return await withWriteLink(o.tenant, noted(await write(store, ctx, params)));
        case "resolve":
          await checkDecisionScope({ store, call: o.call });
          return noted(
            await resolve(store, ctx, params, {
              onMigrationFailed: (migration, detail) =>
                o.warn("migration_failed", { migration, detail }),
              anchor: o.tenant.anchor,
              onHighWaterError: highWaterNotAdvanced,
              onRegistryMismatch: registryMismatch,
              onRowsSettledAgain: (x) =>
                o.warn("rows_settled_again", {
                  tenant: o.tenant.tenant,
                  slot: x.slot,
                  rows: String(x.rows),
                }),
              onDerivedBehind: (x) =>
                o.warn("derived_tables_behind", {
                  tenant: o.tenant.tenant,
                  slot: x.slot,
                  tables: x.tables.join(","),
                }),
              // A decision in the item's user_session_only is refused to the web viewer's session
              // as an operation outside its set (13-web-viewer/02-sessions §3).
              ...(o.web === true ? { usersOnlyRefused: outsideWebSet } : {}),
            }),
          );
        case "schema_draft": {
          const receipt = noted(
            await schemaDraft(
              store,
              ctx,
              params,
              o.tenant.linked !== undefined ? { linked: o.tenant.linked } : {},
            ),
          );
          const affected = await draftAffectedArtifacts(o.tenant, ctx, receipt, o.warn);
          const linked = withDraftLink(o.tenant, receipt);
          return affected.length > 0 ? { ...linked, affected_artifacts: affected } : linked;
        }
        case "reads.list":
          return readsList(store, ctx, params);
        case "activity":
          return activity(store, ctx, params);
        case "tenants.list": {
          keysOnly(params, []);
          const names = await naming(o.tenant).of(o.tenant.tenant, ctx.actor as UserId);
          const own = { tenant: o.tenant.tenant, own: true, ...namesOut(names) };
          return { tenants: [own] } satisfies TenantsListResult;
        }
        case "tenants.rename": {
          const [names, to] = [naming(o.tenant), renameParams(params)];
          const now = await names.rename(o.tenant.tenant, ctx.actor as UserId, to);
          return { tenant: o.tenant.tenant, ...namesOut(now) } satisfies TenantsRenameResult;
        }
        case "log.verify":
          keysOnly(params, ["covered"]);
          return logVerify(store, ctx, params);
        case "log.end":
          keysOnly(params, []);
          return logEnd(store, ctx);
        case "values.repair": {
          keysOnly(params, ["confirm", "left"]);
          const left = params["left"] ?? false;
          if (typeof left !== "boolean")
            throw new ContractError("invalid_argument", "left is true or false", {
              reason: "malformed",
              param: "left",
            });
          const confirm = params["confirm"] === undefined ? undefined : text(params, "confirm");
          return noted(
            await repairValues(
              store,
              ctx,
              { left, ...(confirm !== undefined ? { confirm } : {}) },
              {
                anchor: o.tenant.anchor,
              },
            ),
          );
        }
        case "export":
          // Streamed: the server calls `runExport`.
          throw new Error("export is not a one-answer operation");
        case "connections.list": {
          const r = await listConnections(store, ctx, params as never);
          const names = (await slotNames(o.tenant)).name;
          const lastSeen = await activitySeenOf(store);
          const recent = await o.tenant.connections.recentLoginIssues?.();
          return {
            ...r,
            connections: r.connections.map((c) => connectionOut(c, names, lastSeen, recent)),
          };
        }
        case "connections.issue": {
          const recorded = recordedOf(o, "connections.issue");
          const p =
            recorded === undefined
              ? await issueParams(o.tenant, params)
              : {
                  name: recorded.name,
                  scopes: recorded.scopes as Scope[],
                  ...(recorded.slots !== "all"
                    ? { slots: recordedIds(recorded.slots) as SlotId[] }
                    : {}),
                };
          const r = await o.tenant.connections.issue(ctx, {
            ...p,
            ...(o.connectionId !== undefined ? { id: o.connectionId } : {}),
          });
          noted(r.connection);
          return {
            ...connectionOut(r.connection, (await slotNames(o.tenant)).name),
            token: r.token,
          };
        }
        case "connections.update": {
          const recorded = recordedOf(o, "connections.update");
          const p =
            recorded === undefined
              ? await connectionUpdateParams(o.tenant, params)
              : { id: recorded.id, slots: recordedIds(recorded.slots) };
          if (p.slots === undefined) {
            const c = noted(await renameConnection(store, ctx, params as never));
            return connectionOut(c, (await slotNames(o.tenant)).name);
          }
          const c = noted(
            await changeConnectionSlots(
              store,
              o.tenant.anchor,
              ctx,
              { id: p.id as ConnectionId, slots: p.slots },
              {
                onHighWaterError: highWaterNotAdvanced,
                // A front end in a browser only narrows by itself: the web viewer's session
                // (13-web-viewer/02-sessions §3), and a console session.
                ...(o.web === true || o.narrowOnly === true ? { widerRefused: outsideWebSet } : {}),
                ...(recorded !== undefined ? { from: recordedIds(recorded.from) } : {}),
              },
            ),
          );
          return connectionOut(c, (await slotNames(o.tenant)).name);
        }
        case "slots.cancel_deletion":
          // What it appended, noted for its record (an already cancelled one appends nothing).
          return noted(
            await cancelSlotDeletionCall(
              {
                kernel: o.slotDeletions ?? SLOT_DELETION_KERNEL,
                after: {
                  onHighWaterError: highWaterNotAdvanced,
                  onRegistryMismatch: registryMismatch,
                },
              },
              o.tenant,
              ctx,
              params,
            ),
          );
        case "slots.list_deletions":
          return listSlotDeletionsCall(
            {
              kernel: o.slotDeletions ?? SLOT_DELETION_KERNEL,
            },
            o.tenant,
            ctx,
            params,
          );
        case "deletions.overdue": {
          keysOnly(params, []);
          // Read as the host reads it: no read record, no visibility judged (the user's own
          // tenant), no slot name.
          const overdue = await store.read((tx) => overdueDeletions(tx, ctx.now));
          return {
            deletions: overdue.map((d) => ({ kind: d.kind, deletion: d.id, due_at: d.dueAt })),
          };
        }
        case "slots.remove": {
          keysOnly(params, ["slot_id"]);
          const removed = noted(await removeSlot(store, ctx, params as never));
          const affected = await slotRemovedArtifacts(o.tenant, removed.slot_id, o.warn);
          return affected.length > 0 ? { ...removed, affected_artifacts: affected } : removed;
        }
        // The policy keys this version does not change pass on, for the kernel to answer
        // `not_in_this_version` (04-contract §17); anything else, such as an idempotency key, is
        // refused here as for `slots.remove`.
        case "policy.set": {
          const recorded = recordedOf(o, "policy.set");
          if (recorded !== undefined) {
            const { slot, set, policy } = recorded;
            return noted(
              await policySet(store, ctx, { ...set, slot: slot.name }, { slot: slot.id, policy }),
            );
          }
          keysOnly(params, [
            "slot",
            "auto_apply",
            "undo_revoke_others",
            "effective_value_rule",
            "rank",
            "high_impact",
            "user_session_only",
          ]);
          return noted(await policySet(store, ctx, params));
        }
        case "connections.revoke": {
          keysOnly(params, ["id"]);
          text(params, "id");
          const c = noted(
            await o.tenant.connections.revoke(ctx, params["id"] as never, {
              onHighWaterError: highWaterNotAdvanced,
            }),
          );
          return connectionOut(c, (await slotNames(o.tenant)).name);
        }
      }
    })();
    done = true;
    const shown =
      issueUrl === undefined ? result : await confirmUrls(o.operation, result, issueUrl);
    const answer = contractResult(
      await withNotices(o.tenant, ctx, o.operation, params, shown),
      o.cursors,
      ctx.actor,
      ctx.now,
    );
    if (effect !== undefined) o.onEffect?.(effect);
    // An operation that appends always says what it did (02-architecture §9 «Call record»): a success
    // with no effect is a defect, told so it is seen, not guessed at in the record.
    else if (APPENDING_OPERATIONS.has(o.operation)) {
      o.warn("call_effect_missing", { operation: o.operation });
    }
    return answer;
  } catch (e) {
    if (e instanceof NothingKept) {
      throw new ContractError("too_large", "the result is larger than a result may be", {
        reason: "result_budget",
        narrow_by: [],
      });
    }
    // A call that may have taken effect (its operation done, not a read), its answer not made for
    // the connection gone: not `busy`, which says nothing was recorded. Internal, as a COMMIT
    // unanswered is: the caller reads the state before sending it again.
    const gone = lostConnectionOf(e);
    if (done && !READ_ONLY_OPERATIONS.has(o.operation) && gone !== undefined) {
      o.warn("tenant_connection_lost", { tenant: o.tenant.tenant, code: gone, after: "effect" });
      throw internalError(e, o.warn);
    }
    // Likewise a deadlock met by a read made for the answer: the write before it is committed.
    const ended = deadlocked(e);
    if (done && !READ_ONLY_OPERATIONS.has(o.operation) && ended) {
      o.warn("deadlock", { tenant: o.tenant.tenant, after: "effect" });
      throw internalError(e, o.warn);
    }
    // A read meeting its tenant's connection gone, nothing given yet: once more, opened again.
    // Or meeting a table another process dropped (its snapshot still had the slot): once more, on
    // a new snapshot (02-architecture §7 «A read that meets a table another connection dropped»). Or
    // ended for a deadlock: the same («Dropping a table and a read can deadlock»).
    const cut = lostConnectionOf(e) === "connection_lost";
    const dropped = !cut && slotTableGone(e);
    if (
      o.tenant.retryOnLost === true &&
      READ_ONLY_OPERATIONS.has(o.operation) &&
      (cut || dropped || ended)
    ) {
      // This try given up: logged here, whether or not the next one is answered.
      if (cut)
        o.warn("tenant_connection_lost", { tenant: o.tenant.tenant, code: "connection_lost" });
      else if (ended) o.warn("deadlock", { tenant: o.tenant.tenant });
      else o.warn("tenant_table_gone", { tenant: o.tenant.tenant });
      throw new RetryOnLostConnection();
    }
    const c = contractError(e, o.warn, { tenant: o.tenant.tenant });
    // The item as it is now, with the decisions this credential may take, and its confirmation
    // page's address where the detail gives one.
    if (c.code === "confirmation_mismatch" && c.detail["current"] !== undefined) {
      const scoped = decisionsFor(o.call.scopes, c.detail["current"]);
      const current = o.web === true ? webDecisions(scoped) : scoped;
      throw new ContractError(c.code, c.message, {
        ...c.detail,
        current: issueUrl === undefined ? current : await confirmUrls("pending", current, issueUrl),
      } as never);
    }
    throw c;
  }
}

/**
 * Runs `export` (04-contract §17): the whole log as NDJSON lines through `sink`, first the
 * manifest. Rejects with a ContractError; the lines already given are not taken back, so the
 * caller must tell a rejection before the first line (an error answer) from one after it (the
 * stream is cut off).
 */
export async function runExport(o: {
  /** The caller's tenant, lent for the export. */
  readonly tenant: Pick<ServedTenant, "store">;
  readonly call: KernelCall;
  readonly warn: (event: string, fields: Readonly<Record<string, string>>) => void;
  readonly sink: (line: string) => Promise<void>;
}): Promise<void> {
  try {
    await exportLog(o.tenant.store, o.call.ctx, o.call.params, o.sink);
  } catch (e) {
    throw contractError(e, o.warn);
  }
}

/** How long an export waits for its reader before it gives the export up (the kernel's). */
export { EXPORT_STALL_MS } from "@fluxvita/saveslot-kernel";
