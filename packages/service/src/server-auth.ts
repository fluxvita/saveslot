// Who a request of the server mode comes from (docs/zh-CN/spec/02-architecture.md §5 «Identity»,
// «Permissions»; 04-contract.md §12, §16 `unauthenticated`): the `Authorization` header's token → its hash →
// the control plane's credential (routing only) → expired is refused there, before any tenant is
// opened → the tenant owner's account state from the identity provider (disabled refused as
// `account_disabled`, unknown as `invalid`, the tenant still not opened) → the tenant, lent by the pool → the principal's state, scopes and slot range from the
// tenant log (`principals`), as in the local mode: a principal revoked in the log is refused though
// its hash is still in the control plane.
//
// Every request asks the control database for the credential and the tenant's owner, and the
// identity provider for the owner's state: no cache. The control database has
// one connection, so authentications queue with the anchor store's writes; a cache from hash to
// (tenant, principal) is safe, authorization being the log's, but forgetting a credential would
// then have to reach it in every process.

import type { UserName } from "@fluxvita/saveslot-kernel";
import { type AuthFailure, type Principal, principalFromRow, principalRow } from "./auth.ts";
import { type CallerSource, connectionSource, SESSION_SOURCE } from "./caller-source.ts";
import { LostConnectionOf, lostConnectionOf } from "./contract-error.ts";
import {
  type ControlPlane,
  type CredentialEntry,
  isFrozen,
  type TenantEntry,
  type TenantId,
} from "./control-plane.ts";
import type { IdentityProvider } from "./identity.ts";
import { isInstant } from "./server-control-plane.ts";
import type { TenantPool } from "./tenant-pool.ts";
import { bearerToken, tokenHash } from "./tokens.ts";
import type { WebSessionRow, WebSessions } from "./web-sessions.ts";

/**
 * A further check of a credential found and not expired, before its tenant is opened: an OAuth
 * access token's audience (RFC 8707), for one. `invalid` refuses the request as `invalid`.
 */
export type CheckCredential = (c: CredentialEntry) => Promise<"ok" | "invalid">;

/** A request's caller: its tenant, and the principal it acts as with what it may do and see. */
export interface Caller {
  readonly tenant: TenantId;
  readonly principal: Principal;
  /**
   * Lets the tenant count as idle again: it is held from the authentication on, so that it is not
   * closed for another before the request's operation uses it (TenantPool `hold`).
   */
  readonly release: () => void;
  /**
   * The tenant's row of the directory as the authentication read it: its operation's use compares
   * it with what is open (TenantPool `use`), so that the request reads it once.
   */
  readonly entry?: TenantEntry;
  /** The tenant's user and the name they filled in, when there is one (04-contract-types §1.6). */
  readonly user?: UserName;
  /** How its credential came to be, for its call records. */
  readonly source?: CallerSource;
  /** The authorization its credential came from, when it came from one. */
  readonly grant?: string;
}

/**
 * Finds the caller of a request by its bearer token (02-architecture §5; 04-contract §12, §16). A
 * refusal is an `AuthFailure`; a valid credential whose tenant does not serve now (still being
 * created, an import or a restore in progress) throws the pool's `TenantPoolError`, which the
 * surfaces answer as `unavailable` (04-contract §16).
 */
export async function authenticateServer(o: {
  readonly control: ControlPlane;
  readonly pool: TenantPool;
  readonly authorization: string | undefined;
  /**
   * The request's time, compared with a credential's expiry: an instant as `toISOString` writes it
   * (the two compare as strings), anything else refused.
   */
  readonly now: string;
  readonly checkCredential?: CheckCredential;
  /** The account states: every credential of a disabled account's tenant is refused. */
  readonly identity: Pick<IdentityProvider, "userState">;
}): Promise<Caller | AuthFailure> {
  if (!isInstant(o.now)) {
    throw new Error("the request's time is an instant as toISOString writes it");
  }
  if (o.authorization === undefined || o.authorization === "") {
    return { code: "unauthenticated", reason: "missing" };
  }
  const bearer = bearerToken(o.authorization);
  if (bearer === undefined) return { code: "unauthenticated", reason: "invalid" };
  const entry = await o.control.credential(tokenHash(bearer.token));
  // A token of one kind recorded as the other is not a token of this credential.
  if (entry === undefined || entry.kind !== bearer.kind) {
    return { code: "unauthenticated", reason: "invalid" };
  }
  if (entry.expiresAt !== undefined && entry.expiresAt <= o.now) {
    return { code: "unauthenticated", reason: "expired" };
  }
  if (o.checkCredential !== undefined && (await o.checkCredential(entry)) !== "ok") {
    return { code: "unauthenticated", reason: "invalid" };
  }
  const c = await callerOf(o, entry);
  return "code" in c || entry.grant === undefined ? c : { ...c, grant: entry.grant };
}

/**
 * The caller of a credential found and current, its principal `entry.principal` in the tenant
 * `entry.tenant`: the checks every credential's authentication makes past its own (02-architecture
 * §5): the tenant's owner's account state (disabled refused as `account_disabled`, unknown as
 * `invalid`, the tenant not opened), then the tenant, lent by the pool (one not active throws its
 * `TenantPoolError`), then the principal's state in the tenant's log.
 */
async function callerOf(
  o: {
    readonly control: ControlPlane;
    readonly pool: TenantPool;
    readonly identity: Pick<IdentityProvider, "userState">;
  },
  entry: Pick<CredentialEntry, "tenant" | "principal" | "kind">,
): Promise<Caller | AuthFailure> {
  const tenant = await o.control.tenant(entry.tenant);
  // Frozen by a whole tenant's deletion: refused as a disabled account, nothing revoked
  // (02-architecture §9 «Deleting a whole tenant (server mode)»); a deletion waiting to be confirmed does not.
  if (isFrozen(tenant)) return { code: "unauthenticated", reason: "account_disabled" };
  const state = tenant === undefined ? "unknown" : await o.identity.userState(tenant.owner);
  if (state === "disabled") return { code: "unauthenticated", reason: "account_disabled" };
  if (state !== "active") return { code: "unauthenticated", reason: "invalid" };
  // Held inside this use, so that it is never idle between this use and the operation's.
  let release: (() => void) | undefined;
  let source: CallerSource = SESSION_SOURCE;
  const principal = await o.pool
    .use(
      entry.tenant,
      async (t) => {
        const row = await principalRow(t.store, entry.principal);
        const p = principalFromRow(entry.kind, entry.principal, row);
        if ("kind" in p) release = o.pool.hold(entry.tenant);
        if ("kind" in p && p.kind === "connection") {
          source = connectionSource(row?.via ?? null, row?.client ?? null);
        }
        return p;
      },
      tenant !== undefined ? { entry: tenant } : {},
    )
    .catch((e: unknown) => {
      // Its tenant's connection gone: said with the tenant, for the log (server-callers.ts).
      if (lostConnectionOf(e) === undefined) throw e;
      throw new LostConnectionOf(entry.tenant, e);
    });
  return "kind" in principal && release !== undefined
    ? {
        tenant: entry.tenant,
        principal,
        release,
        source,
        ...(tenant?.ownerName !== undefined
          ? { user: { id: tenant.owner, name: tenant.ownerName } }
          : {}),
        // The row as read before the use: given on only when it named no import's holder. One
        // that did was finished in that use (its mark cleared), and the operation's use reads the
        // row afresh rather than finish it a second time.
        ...(tenant !== undefined && tenant.importHolder === undefined ? { entry: tenant } : {}),
      }
    : (principal as AuthFailure);
}

/**
 * Finds the caller of a request of the web viewer by its web session's token (13-web-viewer/
 * 02-sessions §1, §2.2): the session's row, current, then the same checks as a user session's
 * (`callerOf`): a disabled account, a tenant not active, a disabled user principal (after an
 * import) refuse it as they refuse the user session, with the same reason. A web session is the
 * user principal's: its caller is the user of the user's tenant, never another principal.
 */
export async function authenticateWebSession(o: {
  readonly control: ControlPlane;
  readonly pool: TenantPool;
  readonly identity: Pick<IdentityProvider, "userState">;
  readonly web: Pick<WebSessions, "sessionState">;
  /** The session's token, as the cookie or the header carried it; undefined when none was sent. */
  readonly token: string | undefined;
  readonly now: string;
}): Promise<(Caller & { readonly session: WebSessionRow }) | AuthFailure> {
  if (!isInstant(o.now)) {
    throw new Error("the request's time is an instant as toISOString writes it");
  }
  if (o.token === undefined || o.token === "")
    return { code: "unauthenticated", reason: "missing" };
  const session = await o.web.sessionState(o.token, o.now);
  if (session === undefined) return { code: "unauthenticated", reason: "invalid" };
  if (session === "expired") return { code: "unauthenticated", reason: "expired" };
  const tenant = await o.control.tenantOf(session.user);
  if (tenant === undefined) return { code: "unauthenticated", reason: "invalid" };
  const c = await callerOf(o, { tenant: tenant.id, principal: session.user, kind: "session" });
  return "code" in c ? c : { ...c, session };
}
