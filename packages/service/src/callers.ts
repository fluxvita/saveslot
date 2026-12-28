// Who a request comes from, and the tenant it is served on (docs/zh-CN/spec/02-architecture.md §5
// «Identity», "How a request is resolved"): the one port both surfaces go through, whatever the mode. The
// local mode has one tenant and its credentials file; the server mode finds the tenant from the
// control plane and borrows it from its pool. A surface resolves the caller once per request and
// runs the request inside `use`: the tenant is lent for that, never kept past it.

import type {
  AfterCommit,
  AnchorStore,
  ConnectionRecord,
  IssueConnectionParams,
  LinkedProviders,
  OpsContext,
  TenantStore,
} from "@fluxvita/saveslot-kernel";
import { DEFAULT_APP_ROLE } from "./app-storage.ts";
import { PROCESS_INTERVALS } from "./artifacts/interval.ts";
import type { ArtifactSetting } from "./artifacts/setting.ts";
import {
  type AuthFailure,
  authenticate,
  type Principal,
  principalFromRow,
  principalRow,
} from "./auth.ts";
import type { CallerSource } from "./caller-source.ts";
import type { TenantNaming } from "./control-plane.ts";
import type { Credentials } from "./credentials.ts";
import { issueLocalConnection, revokeLocalConnection } from "./local-connections.ts";
import { importingError, type LocalTenantGate } from "./local-import.ts";
import type { LocalTenant } from "./local-tenant.ts";
import type { LocalWebSessions } from "./local-web-sessions.ts";
import type { WebSessionRow } from "./web-sessions.ts";

/** What the operations need of a tenant, in either mode: lent for one request. */
export interface ServedTenant {
  readonly tenant: LocalTenant["tenant"];
  readonly store: TenantStore;
  /** The deletion registry (02-architecture §8): a deletion is registered before it is confirmed. */
  readonly anchor: AnchorStore;
  /** `connections.issue` and `connections.revoke`, as the mode keeps the tokens' hashes. */
  readonly connections: ConnectionIssuer;
  /** The names its user filled in, server mode; absent: `tenants.list` and `tenants.rename` are not served. */
  readonly names?: TenantNaming;
  /**
   * The server mode's first lending of a request's tenant: a read-only operation that meets the
   * connection gone throws `RetryOnLostConnection`, and the use lends it once more (opened again).
   */
  readonly retryOnLost?: boolean;
  /** The official skills the deployment hides, by id (04-contract «skills»); absent: none. */
  readonly hiddenSkills?: ReadonlySet<string>;
  /** The providers of linked tables the deployment configures; absent: none. */
  readonly linked?: LinkedProviders;
  /** What its Artifacts need of the deployment; absent: Artifacts are not served. */
  readonly artifacts?: ArtifactSetting;
  /**
   * Server mode: a receipt's `link` from a page's address of 13-web-viewer/05-browsing §8
   * (13-web-viewer/01-origins §2), the configured base before it; absent: no `link`. Local mode
   * gives the address alone as `path` instead.
   */
  readonly viewer?: (path: string) => string;
  /**
   * The local mode: a deletion's erasure falls to the next start when the service is not running
   * at its expiry (02-architecture §7 «Physical erasure on time»), which its preview and receipt say.
   */
  readonly local?: true;
  /**
   * Told when a call put tombstones (an immediate whole slot's deletion carried out at once): the
   * host's residue clean-up, as after a due run (02-architecture §7 «Physical erasure on time»).
   * Absent: none is run for it until the next due run or opening.
   */
  readonly afterTombstones?: (due: {
    readonly executed: readonly { readonly id: string; readonly seq: number }[];
  }) => void;
}

export interface ConnectionIssuer {
  /** The connection and its token, shown this once. */
  issue(
    ctx: OpsContext,
    params: Omit<IssueConnectionParams, "via" | "client">,
  ): Promise<{ readonly connection: ConnectionRecord; readonly token: string }>;
  /** The server mode: those issued after a recent sign-in (`Connection.issued_via`). */
  recentLoginIssues?(): Promise<ReadonlySet<string>>;
  revoke(ctx: OpsContext, id: `ci_${string}`, o?: AfterCommit): Promise<ConnectionRecord>;
}

/** A request's caller: who it is, and its tenant, lent while `fn` runs. */
export interface ResolvedCaller {
  readonly principal: Principal;
  /** Its tenant's ID, known before the tenant is lent (what a per-tenant limit counts by). */
  readonly tenant: ServedTenant["tenant"];
  use<T>(fn: (t: ServedTenant) => Promise<T>): Promise<T>;
  /**
   * The server mode: lets its tenant count as idle again (02-architecture §7 «Connection»). Its
   * authentication holds the tenant from then until the request's response ends; the surfaces
   * call this once it has (a second call does nothing).
   */
  readonly release?: () => void;
  /** The server mode: how its credential came to be, for its call records. */
  readonly source?: CallerSource;
  /** The server mode: the authorization its credential came from (`consoleSession`). */
  readonly grant?: string;
}

/**
 * Releases the caller's hold on its tenant when this request's response ends (its `close`, which
 * is the response's, a keep-alive connection's later requests aside), or at once when it ended
 * already (the client gone before the caller was found).
 */
export function releaseWithResponse(
  caller: Pick<ResolvedCaller, "release">,
  res: { readonly closed: boolean; once(event: "close", fn: () => void): unknown },
): void {
  const release = caller.release;
  if (release === undefined) return;
  if (res.closed) release();
  else res.once("close", release);
}

export interface CallerResolver {
  /** The caller of a request with this `Authorization` header, or why it is not one. */
  resolve(authorization: string | undefined): Promise<ResolvedCaller | AuthFailure>;
  /**
   * The server mode with the web viewer on: the caller of a `/web` request with this web session's
   * token (13-web-viewer/02-sessions §1), with the session's row, or why it is not one.
   */
  resolveWeb?(
    token: string | undefined,
  ): Promise<(ResolvedCaller & { readonly session: WebSessionRow }) | AuthFailure>;
}

/** The local mode's tenant as the operations are served it. */
export function localServedTenant(
  tenant: LocalTenant,
  credentials: Credentials,
  linked?: LinkedProviders,
  afterTombstones?: ServedTenant["afterTombstones"],
): ServedTenant {
  return {
    tenant: tenant.tenant,
    store: tenant.store,
    anchor: tenant.anchor,
    // Local mode: the first layer only, no viewer link (04-contract-types §10.1 `link`).
    artifacts: {
      mode: "local",
      role: DEFAULT_APP_ROLE,
      intervals: PROCESS_INTERVALS,
      ...(tenant.appUnavailable !== undefined ? { unavailable: tenant.appUnavailable } : {}),
      ...(tenant.artifactRegister !== undefined ? { register: tenant.artifactRegister } : {}),
    },
    local: true,
    connections: {
      issue: (ctx, params) => issueLocalConnection({ tenant, credentials, ctx, params }),
      revoke: (ctx, id, after) => revokeLocalConnection({ tenant, ctx, id, ...(after ?? {}) }),
    },
    ...(linked !== undefined ? { linked } : {}),
    ...(afterTombstones !== undefined ? { afterTombstones } : {}),
  };
}

/**
 * The local mode's callers: the tenant is taken afresh for each request and each `use` (an import
 * swaps the tenant's directory in and opens its store again: one taken earlier is stale by then).
 * With a gate, authenticating and each use run as uses of the tenant: refused with `unavailable`
 * (`importing`) while an import holds it, and waited for by an import that begins. A request
 * authenticated before an import or a restore and served after it is refused the same way (02-
 * architecture §8): its caller was found on a tenant that is not the one it would run on.
 */
export function localCallers(o: {
  readonly tenant: () => LocalTenant;
  readonly credentials: Credentials;
  readonly gate?: LocalTenantGate;
  /**
   * The web viewer's local access, once `saveslot open` turned it on: `resolveWeb` takes its
   * short-lived tokens (13-web-viewer/03-local-access §2), `now` their time, `name` the name the
   * viewer shows for the user.
   */
  readonly web?: {
    readonly sessions: LocalWebSessions;
    readonly now: () => string;
    readonly name: (user: LocalTenant["user"]) => string;
  };
  /**
   * The providers of linked tables: in local mode only an evaluation run's, given with the test
   * clock (`saveslot start --eval-linked-provider`, 02-architecture §11); absent: none.
   */
  readonly linked?: LinkedProviders;
  /** The residue clean-up after a call's tombstones (`ServedTenant.afterTombstones`), by tenant. */
  readonly afterTombstones?: (
    tenant: string,
    due: { readonly executed: readonly { readonly id: string; readonly seq: number }[] },
  ) => void;
}): CallerResolver {
  const asUse = <T>(fn: () => Promise<T>): Promise<T> =>
    o.gate !== undefined ? o.gate.use(fn) : fn();
  /** The caller acting as `who`, the tenant as it is now, used as long as it is not replaced. */
  const lent = (at: LocalTenant, who: Principal): ResolvedCaller => {
    const point = at.restorePoint;
    return {
      principal: who,
      tenant: at.tenant,
      use: (fn) =>
        asUse(async () => {
          const now = o.tenant();
          if (
            now.restorePoint.restoreCount !== point.restoreCount ||
            now.restorePoint.point !== point.point
          ) {
            throw importingError();
          }
          const after = o.afterTombstones;
          return fn(
            localServedTenant(
              now,
              o.credentials,
              o.linked,
              after !== undefined ? (due) => after(now.tenant, due) : undefined,
            ),
          );
        }),
    };
  };
  const web = o.web;
  return {
    resolve: (authorization) =>
      asUse(async () => {
        const at = o.tenant();
        const who = await authenticate({ credentials: o.credentials, tenant: at, authorization });
        if (!("kind" in who)) return who;
        return lent(at, who);
      }),
    ...(web !== undefined
      ? {
          // A short-lived token is the user principal's, as the user session is (02-sessions §1).
          resolveWeb: (token: string | undefined) =>
            asUse(async () => {
              if (token === undefined || token === "")
                return { code: "unauthenticated", reason: "missing" } as AuthFailure;
              const now = web.now();
              const t = web.sessions.tokenState(token, now);
              if (t === undefined)
                return { code: "unauthenticated", reason: "invalid" } as AuthFailure;
              if (t === "expired")
                return { code: "unauthenticated", reason: "expired" } as AuthFailure;
              // No longer than the user session it came from (03-local-access §3): one replaced
              // since (`saveslot init --rotate-session`) ends it.
              if (t.session !== o.credentials.sessionHash)
                return { code: "unauthenticated", reason: "invalid" } as AuthFailure;
              const at = o.tenant();
              // The user as the user session authenticates: refused once disabled (02-sessions).
              const who = principalFromRow(
                "session",
                at.user,
                await principalRow(at.store, at.user),
              );
              if (!("kind" in who)) return who;
              const session: WebSessionRow = {
                user: at.user,
                login: "local",
                sid: undefined,
                name: web.name(at.user),
                establishedAt: now,
                expiresAt: t.expiresAt,
              };
              return { ...lent(at, who), session };
            }),
        }
      : {}),
  };
}
