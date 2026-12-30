// A surface's call, made into a kernel call (docs/zh-CN/spec/02-architecture.md §5 «Permissions», «Handles»;
// 04-contract.md §12–§15; 05-surfaces.md §13): the authenticated principal, the operation, the
// request body and the surface's own fields (HTTP: `X-Task-Id`, `Idempotency-Key`).
//
// - Permission: the operation's scope, or a user session for the management operations
//   (`insufficient_scope`, with `required_scope`); checked before anything reaches the kernel.
// - `task` and `idempotency_key` come from the surface, not the body: a body holding either is
//   refused. They are put into the parameters, where the kernel's normalizing checks them. The
//   management operations take neither; only the write operations take an idempotency key.
// - Paging: the body's `cursor` is verified and given to the kernel as its `position`; a result's
//   `next_position` goes back as a signed `next_cursor`. A body naming `position` is refused.

import type { ErrorReason } from "@fluxvita/saveslot-contract";
import { createOpsContext, type OpsContext } from "@fluxvita/saveslot-kernel";
import type { Principal, PrincipalScope } from "./auth.ts";
import type { ServedTenant } from "./callers.ts";
import { ContractError } from "./contract-error.ts";
import type { CursorKeys } from "./cursor.ts";

interface OperationRule {
  /**
   * The scope it needs; `user_session`: the management operations. With `anyOf`, any one of those
   * lets the call in, and `scope` is the one named when none does.
   */
  readonly scope: PrincipalScope | "user_session";
  readonly anyOf?: readonly PrincipalScope[];
  /** A write operation: takes an idempotency key. */
  readonly write?: true;
  /** Pages by `cursor`. */
  readonly paged?: true;
  /**
   * Pages by `cursor` in the contract, not in this version: the cursor is left to the operation,
   * which refuses it as `not_in_this_version`.
   */
  readonly pagedLater?: true;
  /**
   * A parameter that asks for an answer not paged: given with `cursor`, the call is refused as
   * `mutually_exclusive` before the cursor is checked, so a forged or expired one does not hide it.
   */
  readonly unpagedBy?: string;
  /**
   * A management operation that a connection may call (04-contract: management operations take no
   * task), as `user_session` ones do not take one either.
   */
  readonly management?: true;
  /** Of the user's sessions, only one of the web viewer (12-artifacts/06-sharing). */
  readonly webOnly?: true;
}

/** Whether `operation` is refused to a user session that is not the web viewer's. */
export const webOnly = (operation: Operation): boolean =>
  (OPERATIONS[operation] as OperationRule).webOnly === true;

/** The operations the local surfaces call in this version, and what each needs. */
export const OPERATIONS = {
  catalog: { scope: "saveslot.read", paged: true },
  query: { scope: "saveslot.read", paged: true },
  history: { scope: "saveslot.read", paged: true },
  sql: { scope: "saveslot.read", paged: true },
  lookup: { scope: "saveslot.read" },
  pending: { scope: "saveslot.read", paged: true },
  // A management operation that any credential with saveslot.read may call (04-contract «policy.get»).
  "policy.get": { scope: "saveslot.read", management: true },
  // The channels of linked tables (linked-tables decision §4): manage, read no data; a connection
  // with a limited range is refused in the operation (channels.ts).
  "channels.list": { scope: "saveslot.read", management: true },
  "channels.tables": { scope: "saveslot.read", management: true },
  sources: { scope: "saveslot.read", paged: true },
  // The official skills (04-contract «skills»): saveslot's own text, no data of the tenant.
  skills: { scope: "saveslot.read" },
  // A preview deletes nothing and is a read (04-contract «deletion_preview»): any credential that
  // reads; its handle confirms only with saveslot.delete.
  deletion_preview: { scope: "saveslot.read", pagedLater: true },
  write: { scope: "saveslot.write", write: true },
  // A decision's scope goes by the item's type (04-contract §6): any of the three lets the call
  // in; the one the item needs is checked by its type before the kernel decides (operations.ts).
  resolve: {
    scope: "saveslot.write",
    anyOf: ["saveslot.write", "saveslot.schema", "saveslot.delete"],
    write: true,
  },
  schema_draft: { scope: "saveslot.schema", write: true },
  delete: { scope: "saveslot.delete", write: true },
  "connections.issue": { scope: "user_session" },
  "connections.list": { scope: "user_session", paged: true },
  "connections.update": { scope: "user_session" },
  "connections.revoke": { scope: "user_session" },
  "slots.remove": { scope: "user_session" },
  // A whole slot's deletion, cancelled and listed by the user (04-contract section 17); its status
  // goes with `pending` on GET /v1/deletions/{id}, by the kind of the ID (operations.ts).
  "slots.cancel_deletion": { scope: "user_session" },
  "slots.list_deletions": { scope: "user_session", paged: true },
  // The deletions overdue for physical erasure, either kind, for `saveslot status` and `saveslot
  // doctor` (02-architecture §7): the user's own tenant, read without a read record.
  "deletions.overdue": { scope: "user_session" },
  // Changes which schema changes take effect without a confirmation: the user's (06-cli §8.3).
  "policy.set": { scope: "user_session" },
  // `per_connection`: each reader's latest reads, not paged (04-contract `reads.list`).
  "reads.list": { scope: "user_session", paged: true, unpagedBy: "per_connection" },
  // The operation feed and the tables changed after a position (04-contract section 10): its
  // positions are its own, unsigned, not a cursor; no read record is written for it (K10).
  activity: { scope: "saveslot.read" },
  // The tenant and the names its user filled in, from the control database (04-contract section 17).
  "tenants.list": { scope: "user_session" },
  "tenants.rename": { scope: "user_session" },
  "log.verify": { scope: "user_session" },
  "log.end": { scope: "user_session" },
  // Values that are not what the log gives, shown and, confirmed, put right (04-contract §17).
  "values.repair": { scope: "user_session" },
  // Streams NDJSON, not a JSON result: `runExport`, not `runOperation`.
  export: { scope: "user_session" },
  // Artifacts (04-contract §18): reading, evaluating and checking need saveslot.read only; the
  // writes of the summary's health they make are not changes.
  "artifact.catalog": { scope: "saveslot.read" },
  "artifact.list": { scope: "saveslot.read", paged: true },
  "artifact.get": { scope: "saveslot.read", paged: true },
  "artifact.evaluate": { scope: "saveslot.read" },
  "artifact.health": { scope: "saveslot.read" },
  // Changing Artifacts needs saveslot.artifact (04-contract §18 «Writes»): a user session has it.
  "artifact.create": { scope: "saveslot.artifact", write: true },
  "artifact.update": { scope: "saveslot.artifact", write: true },
  "artifact.restore": { scope: "saveslot.artifact", write: true },
  "artifact.delete": { scope: "saveslot.artifact", write: true },
  // Sharing (12-artifacts/06-sharing «9. Endpoints»): the user's own sessions only. They take the
  // tenants they need themselves: `SharingOperations`, not `runOperation`.
  "artifact.shares": { scope: "user_session" },
  "artifact.share": { scope: "user_session", webOnly: true },
  "artifact.share_preview": { scope: "user_session", webOnly: true },
  "artifact.unshare": { scope: "user_session" },
  // The link and making it public (12-artifacts/07-public-links «7. In effect at once, and the deletion preview»).
  "artifact.link": { scope: "user_session", webOnly: true },
  "artifact.reset_link": { scope: "user_session", webOnly: true },
  "artifact.publish": { scope: "user_session", webOnly: true },
  "artifact.unpublish": { scope: "user_session" },
  "shared.list": { scope: "user_session", paged: true },
  "shared.evaluate": { scope: "user_session" },
  "shared.open": { scope: "user_session", webOnly: true },
} as const satisfies Readonly<Record<string, OperationRule>>;
export type Operation = keyof typeof OPERATIONS;

/** A kernel call: its context and its parameters. */
export interface KernelCall {
  readonly ctx: OpsContext;
  readonly params: Readonly<Record<string, unknown>>;
  /** The credential's scopes: what goes by the item's type is checked with them (operations.ts). */
  readonly scopes: readonly PrincipalScope[];
}

const invalid = (param: string, reason: ErrorReason<"invalid_argument"> = "malformed") =>
  new ContractError("invalid_argument", `${param} is not accepted here`, { reason, param });

/**
 * The operations a web session may call (13-web-viewer/README.md, the table "What it does"): the
 * user principal narrowed. The Artifacts, `activity` (read only, its long poll included), browsing
 * (the reads of the slots, their data, the pending items, the read audit and the connections) and
 * the steps that need a person (`resolve`, and a deletion by source data: `deletion_preview`,
 * `delete`), and management (a connection revoked, renamed or narrowed, an empty slot removed),
 * and the name the user goes by with those they share with (`tenants.list`, `tenants.rename`). What
 * it may only ask for, to be confirmed by a person elsewhere, is not here but in `PENDING_KINDS`
 * (pending-operations.ts); a connection's wider slot range is asked for too. Checked before the
 * idempotency record is looked up (13-web-viewer/02-sessions §3); one outside both is
 * `outsideWebSet()`. Of those in it, two calls are refused as one outside it, by what they carry: a
 * decision in the item's `user_session_only`; and a whole slot's deletion: its preview, its
 * confirmation, and its status by its ID (operations.ts).
 */
export const WEB_OPERATIONS: ReadonlySet<Operation> = new Set<Operation>([
  "activity",
  "artifact.list",
  "artifact.get",
  "artifact.evaluate",
  "artifact.update",
  "artifact.restore",
  "artifact.delete",
  "artifact.health",
  "artifact.shares",
  "artifact.share",
  "artifact.share_preview",
  "artifact.unshare",
  "artifact.link",
  "artifact.reset_link",
  "artifact.publish",
  "artifact.unpublish",
  "shared.list",
  "shared.open",
  "catalog",
  "query",
  "history",
  "sources",
  "pending",
  "reads.list",
  "connections.list",
  "connections.update",
  "connections.revoke",
  "slots.remove",
  "tenants.list",
  "tenants.rename",
  "resolve",
  "deletion_preview",
  "delete",
]);

/**
 * What a web session is answered for an operation outside its set, and for the calls of it refused
 * as one (13-web-viewer/02-sessions §3): one answer, so that they cannot be told apart.
 */
export const outsideWebSet = (): ContractError =>
  new ContractError("insufficient_scope", "a web session may not call this operation", {
    required_scope: "user_session",
  });

/**
 * Whether `principal` may call `operation`: its scope, any of its `anyOf`, or a user session for the
 * management operations. A `resolve` refused here names the scope its item needs
 * (`resolveScopeNeeded`, operations.ts), not `scope`.
 */
export function operationAllowed(principal: Principal, operation: Operation): boolean {
  const rule: OperationRule = OPERATIONS[operation];
  return rule.scope === "user_session"
    ? principal.kind === "user"
    : (rule.anyOf ?? [rule.scope]).some((x) => principal.scopes.includes(x));
}

/** Makes a surface's call into a kernel call; throws a ContractError when it may not be made. */
export function kernelCall(o: {
  readonly principal: Principal;
  /** The tenant the call is on (a `LocalTenant` or a `ServedTenant`: its ID only). */
  readonly tenant: Pick<ServedTenant, "tenant">;
  readonly operation: Operation;
  /** The request body (or query parameters); absent: none. */
  readonly body: unknown;
  /** The surface's task identifier (`X-Task-Id`). */
  readonly task?: string;
  /** The surface's idempotency key (`Idempotency-Key`). */
  readonly idempotencyKey?: string;
  readonly now: string;
  /** Idempotency windows, in milliseconds (service configuration). */
  readonly windows: { readonly requestKey: number; readonly idempotencyKey: number };
  readonly cursors: CursorKeys;
  /**
   * How many characters of a long text value the surface shows, when it shows such values cut
   * (MCP); absent where values are shown whole (HTTP). 04-contract «Replacing a text value the
   * caller was shown only in part».
   */
  readonly shownChars?: number;
}): KernelCall {
  const rule: OperationRule = OPERATIONS[o.operation];
  if (!operationAllowed(o.principal, o.operation)) {
    throw new ContractError("insufficient_scope", "the credential may not call this operation", {
      required_scope: rule.scope,
    });
  }
  const body = o.body ?? {};
  if (body === null || typeof body !== "object" || Array.isArray(body))
    throw invalid("", "malformed");
  const params: Record<string, unknown> = { ...(body as Record<string, unknown>) };
  for (const k of ["task", "idempotency_key", "position"]) {
    if (Object.hasOwn(params, k)) throw invalid(k);
  }
  if (o.task !== undefined) {
    if (rule.scope === "user_session" || rule.management === true) throw invalid("task");
    params["task"] = o.task;
  }
  if (o.idempotencyKey !== undefined) {
    if (rule.write === undefined) throw invalid("idempotency_key");
    params["idempotency_key"] = o.idempotencyKey;
  }
  if (Object.hasOwn(params, "cursor") && rule.pagedLater === undefined) {
    if (rule.paged === undefined) throw invalid("cursor");
    if (rule.unpagedBy !== undefined && Object.hasOwn(params, rule.unpagedBy))
      throw new ContractError("invalid_argument", "cursor: mutually_exclusive", {
        reason: "mutually_exclusive",
        param: "cursor",
      });
    params["position"] = o.cursors.verify(params["cursor"], o.principal.actor, o.now);
    delete params["cursor"];
  }
  const ctx = createOpsContext({
    tenant: o.tenant.tenant,
    actor: o.principal.actor,
    trigger: null,
    task: null,
    visibility: o.principal.visibility,
    idempotency_window: o.windows.requestKey,
    idempotency_key_window: o.windows.idempotencyKey,
    now: o.now,
    confirmation: null,
    ...(o.shownChars !== undefined ? { shown_chars: o.shownChars } : {}),
  });
  return { ctx, params, scopes: o.principal.scopes };
}

/**
 * A kernel result as the contract gives it: a kernel position (a string) signed as `next_cursor`
 * for `principal`. A position the contract gives as it is (`activity`'s `{seq, restore_count}`,
 * 04-contract-types §4.11) stays.
 */
export function contractResult<T>(
  result: T,
  cursors: CursorKeys,
  principal: string,
  now: string,
): T {
  if (result === null || typeof result !== "object" || !("next_position" in result)) return result;
  const { next_position, ...rest } = result as Record<string, unknown>;
  if (typeof next_position === "string")
    return { ...rest, next_cursor: cursors.sign(next_position, principal, now) } as T;
  return (typeof next_position === "object" && next_position !== null ? result : rest) as T;
}
