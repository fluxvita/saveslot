// The operations a front end in a browser (a web session, or the deployer's front end with a console
// session) asks for and a person confirms elsewhere, over HTTP (docs/spec/13-web-viewer/
// 08-reverification.md «Endpoints»): recording one, listing and rejecting them, and running one that
// is approved. Its result goes to whoever approves it, never to the session that asked.

import {
  type AskedOperation,
  type Asker,
  type ConnectionId,
  ContractError,
  canonicalHash,
  isSharing,
  type KernelCall,
  type Operation,
  PENDING_ID,
  PENDING_KINDS,
  type PendingKind,
  type PendingOperation,
  type PendingOperations,
  PendingRefused,
  type ServedTenant,
  type UserId,
  withinRecentLogin,
} from "@fluxvita/saveslot-service";

type Warn = (event: string, fields: Readonly<Record<string, string>>) => void;

export const isPendingKind = (o: Operation): o is PendingKind =>
  (PENDING_KINDS as readonly string[]).includes(o);

/** The session a recording is made for has ended meanwhile: answered as any ended session. */
export class SessionEnded extends Error {
  override readonly name = "SessionEnded";
}

/** The ID a console session may issue a connection by directly; undefined: it is to be confirmed. */
export type RecentLogin = (o: {
  readonly user: UserId;
  readonly tenant: ServedTenant["tenant"];
  readonly asker: Asker & { readonly from: "console" };
}) => Promise<ConnectionId | undefined>;

/** As a session that ended is answered; anything else as it is. */
const ended = (e: unknown): unknown =>
  e instanceof PendingRefused && e.why === "session_ended" ? new SessionEnded() : e;

/**
 * A web or console session's call of one of `PENDING_KINDS`: returns when it may be run now, with
 * the ID a connection is to be issued by after a recent sign-in; otherwise it is recorded and
 * refused, `reverification_required`.
 */
export async function askElsewhere(o: {
  readonly pending: PendingOperations;
  readonly tenant: Pick<ServedTenant, "tenant">;
  readonly operation: PendingKind;
  readonly call: KernelCall;
  /** Judges it as it would be if run now: what to record, or that it may be run. */
  readonly judge: () => Promise<AskedOperation>;
  readonly user: UserId;
  readonly asker: Asker;
  readonly key: string | undefined;
  /** The address of its confirmation page (server mode); one not to be had is told by `warn`. */
  readonly pageOf?: (p: PendingOperation) => Promise<string>;
  readonly recentLogin?: RecentLogin;
  readonly warn: Warn;
}): Promise<{ readonly connectionId?: ConnectionId }> {
  const asked = await o.judge();
  if (asked.run) return {};
  if (
    o.operation === "connections.issue" &&
    o.asker.from === "console" &&
    o.recentLogin !== undefined &&
    withinRecentLogin(asked.params)
  ) {
    const connectionId = await o
      .recentLogin({ user: o.user, tenant: o.tenant.tenant, asker: o.asker })
      .catch((e: unknown): never => {
        throw ended(e);
      });
    if (connectionId !== undefined) return { connectionId };
  }
  const p = await o.pending
    .begin({
      user: o.user,
      tenant: o.tenant.tenant,
      asker: o.asker,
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
      if (!(e instanceof PendingRefused) || e.why === "session_ended") throw ended(e);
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
  // Recorded whether or not its page can be given: the command line confirms it as well.
  const url = await o.pageOf?.(p).catch((e: unknown) => {
    o.warn("confirm_url_failed", { error: e instanceof Error ? e.name : "unknown" });
    return undefined;
  });
  throw new ContractError(
    "reverification_required",
    "this operation needs confirmation outside this page",
    { pending: p.id, expires_at: p.expiresAt, ...(url !== undefined ? { confirm_url: url } : {}) },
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
  return { ...statusOut(p), created_at: p.createdAt, from: p.asker.from, params };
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

/** Where the person confirmed or refused it. */
export type ResolvedBy = "command_line" | "page" | "console";

/** How one ended, for the service log: what traces it once its record is deleted. No parameters. */
function resolved(
  warn: Warn,
  by: ResolvedBy,
  p: PendingOperation,
  result: "executed" | "failed" | "rejected",
) {
  warn("confirmation_resolved", {
    confirmation: p.id,
    operation: p.kind,
    tenant: p.tenant,
    from: p.asker.from,
    session: p.asker.from === "viewer" ? p.asker.session : p.asker.grant,
    by,
    result,
  });
}

export async function rejectOne(
  o: {
    readonly pending: PendingOperations;
    readonly warn: Warn;
    readonly user: UserId;
    readonly by: ResolvedBy;
  },
  id: string,
) {
  const p = PENDING_ID.test(id) ? await o.pending.reject(o.user, id) : undefined;
  if (p === undefined) throw await closed(o.pending, o.user, id);
  resolved(o.warn, o.by, p, "rejected");
  return statusOut(p);
}

export async function rejectAll(o: {
  readonly pending: PendingOperations;
  readonly warn: Warn;
  readonly by: ResolvedBy;
  readonly user: UserId;
}) {
  const all = await o.pending.rejectAll(o.user);
  for (const p of all) resolved(o.warn, o.by, p, "rejected");
  return { rejected: all.length };
}

/** Runs an approved one on the command line: claimed, then carried out (`carryOut`). */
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
  return carryOut(
    { ...o, by: "command_line", use: (fn) => o.use((t) => fn(t, undefined)) },
    p,
    (claimed, t, _, done) => run(claimed, t, done),
  );
}

/**
 * Carries out one claimed: `run` is given it with the tenant lent (and what `use` gives with it),
 * and says when it is done if that is before it returns (an export, once its answer has begun). A
 * tenant not to be had leaves it waiting, to be confirmed again; any other failure ends it.
 */
export async function carryOut<T, P>(
  o: {
    readonly pending: PendingOperations;
    readonly warn: Warn;
    readonly by: ResolvedBy;
    readonly use: <R>(fn: (t: ServedTenant, principal: P) => Promise<R>) => Promise<R>;
  },
  p: PendingOperation,
  run: (
    p: PendingOperation,
    t: ServedTenant,
    principal: P,
    done: () => Promise<void>,
  ) => Promise<T>,
): Promise<T> {
  // One of these takes the tenants it needs itself, which may not be within a use: the user and the
  // tenant are found good first, as for the others, and given back.
  const apart = isSharing(p.kind);
  let lent = false;
  let ended = false;
  const end = async (to: "executed" | "failed") => {
    if (ended) return;
    ended = true;
    resolved(o.warn, o.by, p, to);
    // What was done is done: a status not stored turns to `failed` with time, which says no more
    // than that it is not known to have succeeded.
    await o.pending.settle(p.id, to).catch((e: unknown) => {
      o.warn("confirmation_not_settled", { error: e instanceof Error ? e.name : "unknown" });
    });
  };
  try {
    const go = (t: ServedTenant, principal: P) => {
      lent = true;
      return run(p, t, principal, () => end("executed"));
    };
    const r = apart
      ? await go(
          ...(await o.use(async (t, principal): Promise<[ServedTenant, P]> => [t, principal])),
        )
      : await o.use(go);
    await end("executed");
    return r;
  } catch (e) {
    if (lent) await end("failed");
    else await o.pending.release(p.id);
    throw e;
  }
}
