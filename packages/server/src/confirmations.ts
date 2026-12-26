// The operations a web session asks for and a person confirms elsewhere, over HTTP (docs/spec/
// 13-web-viewer/08-reverification.md «Endpoints»): recording one, listing and rejecting them, and
// running one that is approved. Its result goes to whoever approves it, never to the web session.

import {
  askedOperation,
  ContractError,
  canonicalHash,
  type KernelCall,
  type Operation,
  PENDING_ID,
  PENDING_KINDS,
  type PendingKind,
  type PendingOperation,
  type PendingOperations,
  PendingRefused,
  type ServedTenant,
  tokenHash,
  type UserId,
} from "@fluxvita/saveslot-service";

type Warn = (event: string, fields: Readonly<Record<string, string>>) => void;

export const isPendingKind = (o: Operation): o is PendingKind =>
  (PENDING_KINDS as readonly string[]).includes(o);

/** The web session a recording is made for has ended meanwhile: answered as any ended session. */
export class SessionEnded extends Error {
  override readonly name = "SessionEnded";
}

/**
 * A web session's call of one of `PENDING_KINDS`: returns when it may be run now; otherwise it is
 * recorded and refused, `reverification_required`.
 */
export async function askInWeb(o: {
  readonly pending: PendingOperations;
  readonly tenant: ServedTenant;
  readonly operation: PendingKind;
  readonly call: KernelCall;
  readonly user: UserId;
  /** The web session's token. */
  readonly token: string;
  readonly key: string | undefined;
}): Promise<void> {
  const asked = await askedOperation(o.tenant, o.operation, o.call);
  if (asked.run) return;
  const p = await o.pending
    .begin({
      user: o.user,
      tenant: o.tenant.tenant,
      session: tokenHash(o.token),
      kind: o.operation,
      params: asked.params,
      ...(o.key !== undefined
        ? {
            key: {
              key: o.key,
              fingerprint: canonicalHash({ operation: o.operation, params: o.call.params }),
            },
          }
        : {}),
    })
    .catch((e: unknown): never => {
      if (!(e instanceof PendingRefused)) throw e;
      if (e.why === "session_ended") throw new SessionEnded();
      if (e.why === "key_reuse") {
        throw new ContractError("invalid_argument", "the key was used for another request", {
          reason: "idempotency_key_reuse",
          param: "idempotency_key",
        });
      }
      throw new ContractError("rate_limited", "too many operations wait to be confirmed", {
        reason: "quota",
        retry_after: e.retryAfter ?? 1,
      });
    });
  throw new ContractError(
    "reverification_required",
    "this operation needs confirmation outside this page",
    { pending: p.id, expires_at: p.expiresAt },
  );
}

const noSuch = () =>
  new ContractError("not_found", "no such operation waiting for confirmation", {
    reason: "item",
    param: "id",
  });

/** This user's operation of that ID, whatever its status: `not_found` otherwise. */
export async function confirmationOf(
  pending: PendingOperations,
  user: UserId,
  id: string,
): Promise<PendingOperation> {
  const p = PENDING_ID.test(id) ? await pending.get(user, id) : undefined;
  if (p === undefined) throw noSuch();
  return p;
}

/** What is told of one to whoever waits for it: neither its parameters nor its result. */
export const statusOut = (p: PendingOperation) => ({
  id: p.id,
  kind: p.kind,
  status: p.status,
  expires_at: p.expiresAt,
});

/** One in the list, for the person to judge it by. */
export const waitingOut = (p: PendingOperation) => {
  const { v: _, ...params } = p.params;
  return { ...statusOut(p), created_at: p.createdAt, params };
};

/** One no longer waiting, told as a closed item is (04-contract-types «Errors»). */
async function closed(
  pending: PendingOperations,
  user: UserId,
  id: string,
): Promise<ContractError> {
  const { status } = await confirmationOf(pending, user, id);
  return new ContractError("item_closed", "the operation is no longer waiting for confirmation", {
    reason: status === "expired" || status === "voided" ? "expired" : "resolved",
  });
}

/** How one ended, for the service log: what traces it once its record is deleted. No parameters. */
function resolved(warn: Warn, p: PendingOperation, result: "executed" | "failed" | "rejected") {
  warn("confirmation_resolved", {
    confirmation: p.id,
    operation: p.kind,
    tenant: p.tenant,
    from: "viewer",
    session: p.session,
    by: "command_line",
    result,
  });
}

export async function rejectOne(
  o: { readonly pending: PendingOperations; readonly warn: Warn; readonly user: UserId },
  id: string,
) {
  const p = PENDING_ID.test(id) ? await o.pending.reject(o.user, id) : undefined;
  if (p === undefined) throw await closed(o.pending, o.user, id);
  resolved(o.warn, p, "rejected");
  return statusOut(p);
}

export async function rejectAll(o: {
  readonly pending: PendingOperations;
  readonly warn: Warn;
  readonly user: UserId;
}) {
  const all = await o.pending.rejectAll(o.user);
  for (const p of all) resolved(o.warn, p, "rejected");
  return { rejected: all.length };
}

/**
 * Runs an approved one: `run` is given it with the tenant lent, and says when it is done if that is
 * before it returns (an export, once its answer has begun). A tenant not to be had leaves it
 * waiting, to be approved again; any other failure ends it.
 */
export async function approve<T>(
  o: {
    readonly pending: PendingOperations;
    readonly warn: Warn;
    readonly user: UserId;
    readonly tenant: ServedTenant["tenant"];
    readonly use: <R>(fn: (t: ServedTenant) => Promise<R>) => Promise<R>;
  },
  id: string,
  run: (p: PendingOperation, t: ServedTenant, done: () => Promise<void>) => Promise<T>,
): Promise<T> {
  // It is of the tenant it was recorded for, whichever this request reaches: refused before it is
  // claimed, so that it still waits.
  if ((await confirmationOf(o.pending, o.user, id)).tenant !== o.tenant) throw noSuch();
  const p = await o.pending.claim(o.user, id);
  if (p === undefined) throw await closed(o.pending, o.user, id);
  let lent = false;
  let ended = false;
  const end = async (to: "executed" | "failed") => {
    if (ended) return;
    ended = true;
    resolved(o.warn, p, to);
    // What was done is done: a status not stored turns to `failed` with time, which says no more
    // than that it is not known to have succeeded.
    await o.pending.settle(p.id, to).catch((e: unknown) => {
      o.warn("confirmation_not_settled", { error: e instanceof Error ? e.name : "unknown" });
    });
  };
  try {
    const r = await o.use(async (t) => {
      lent = true;
      return run(p, t, () => end("executed"));
    });
    await end("executed");
    return r;
  } catch (e) {
    if (lent) await end("failed");
    else await o.pending.release(p.id);
    throw e;
  }
}
