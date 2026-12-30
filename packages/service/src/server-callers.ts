// The server mode's callers (docs/zh-CN/spec/02-architecture.md §5 "How a request is resolved"): a
// request's token is authenticated against the control plane and its tenant's log
// (`authenticateServer`), and the tenant is borrowed from the pool for the request, never kept past
// it. Connections are issued and revoked with their hashes in the control plane. Behind the same
// port as the local mode's (callers.ts).

import { type LinkedProviders, withUserName } from "@fluxvita/saveslot-kernel";
import { AppStorageUnavailable } from "./app-storage.ts";
import { PROCESS_INTERVALS } from "./artifacts/interval.ts";
import { type AuthFailure, type Principal, principalFromRow, principalRow } from "./auth.ts";
import type { CallerResolver, ResolvedCaller, ServedTenant } from "./callers.ts";
import {
  ContractError,
  LostConnectionOf,
  lostConnectionOf,
  RetryOnLostConnection,
} from "./contract-error.ts";
import type { ControlPlane, TenantId, UserId } from "./control-plane.ts";
import {
  authenticateServer,
  authenticateWebSession,
  type Caller,
  type CheckCredential,
} from "./server-auth.ts";
import {
  issueServerConnection,
  type RevokedOAuth,
  revokeServerConnection,
} from "./server-connections.ts";
import { ControlPlaneError } from "./server-control-plane.ts";
import { errorKind } from "./tenant-deletion.ts";
import { type OpenTenant, type TenantPool, TenantPoolError } from "./tenant-pool.ts";
import type { WebSessions } from "./web-sessions.ts";

/** What the callers need of the identity provider: an account's state. */
export interface AccountStates {
  userState(user: UserId): Promise<"active" | "disabled" | "unknown">;
}

/** How a token is authenticated: `authenticateServer`, or a stand-in in tests. */
export type AuthenticateServer = (o: {
  readonly control: ControlPlane;
  readonly pool: TenantPool;
  readonly authorization: string | undefined;
  readonly now: string;
  readonly identity: AccountStates;
  readonly checkCredential?: CheckCredential;
}) => Promise<Caller | AuthFailure>;

/**
 * Seconds to wait for a tenant whose storage did not close (`busy`): it clears once that storage is
 * released, the same order as the limiter's least wait.
 */
const BUSY_RETRY_AFTER = 1;
/** How long a revision just saved waits for what is public of it to be counted (`revised`). */
const REVISED_WAIT_MS = 1_000;
/**
 * Seconds to wait for a server stopping (`stopping`): the process drains and its manager starts it
 * again within seconds; once it is up and catching up, the answer is `starting`.
 */
const STOPPING_RETRY_AFTER = 5;

/**
 * A tenant that does not serve now, as the contract says it (04-contract §16, §17): `unavailable`
 * for an import or a restore holding it, by this process's gate (`importing`, `restoring`) or by the
 * anchor's marker (`import_in_progress`, `restore_in_progress`), and for an import's staging
 * database not discarded with the marker there (`importing`: the import is not rolled back yet);
 * for a storage that did not close and cannot be opened again yet (`busy`); for a server stopping.
 * The pool's `busy` (an exclusive refused while another that refuses holds the tenant) follows its
 * holder: during a restore anything is `unavailable` (`restoring`); while an import holds it,
 * `rate_limited` (`busy`), as for another import or a reconcile in progress.
 * Anything else the pool refuses is not the caller's to wait out (a tenant not yet created or empty
 * behind a valid credential, a log behind its high water) and goes on as it is, to be answered
 * `internal`.
 */
async function serving<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    throw poolContractError(e);
  }
}

/** The pool's refusal as the contract gives it (see {@link serving}); anything else as it is. */
export function poolContractError(e: unknown): unknown {
  if (e instanceof TenantPoolError) {
    if (
      e.code === "importing" ||
      e.code === "import_in_progress" ||
      e.code === "staging_not_discarded"
    ) {
      return new ContractError("unavailable", "the tenant is being imported", {
        reason: "importing",
      });
    }
    if (e.code === "restoring" || e.code === "restore_in_progress") {
      return new ContractError("unavailable", "the tenant is being restored", {
        reason: "restoring",
      });
    }
    if (e.code === "busy" && e.holder === "restoring") {
      return new ContractError("unavailable", "the tenant is being restored", {
        reason: "restoring",
      });
    }
    if (e.code === "busy") {
      return new ContractError("rate_limited", "an import holds the tenant", {
        reason: "busy",
      });
    }
    // The tenant's own uses in flight at their bound in this process (02-architecture §5): this
    // tenant's load, not the server's, so `rate_limited` and not `unavailable`.
    if (e.code === "requests_max") {
      return new ContractError("rate_limited", "too many requests of this tenant under way", {
        reason: "busy",
        retry_after: BUSY_RETRY_AFTER,
      });
    }
    if (e.code === "pool_full" || e.code === "open_failed" || e.code === "tenant_deleting") {
      return new ContractError("unavailable", "no connection for the tenant is free yet", {
        reason: "busy",
        retry_after: BUSY_RETRY_AFTER,
      });
    }
    if (e.code === "close_failed") {
      return new ContractError("unavailable", "the tenant cannot be opened yet", {
        reason: "busy",
        retry_after: BUSY_RETRY_AFTER,
      });
    }
    if (e.code === "pool_closed") {
      return new ContractError("unavailable", "the server is stopping", {
        reason: "stopping",
        retry_after: STOPPING_RETRY_AFTER,
      });
    }
  }
  return e;
}

/** A tenant the pool lent, as the operations are served it (`ResolvedCaller.use`). */
function servedTenant(
  o: {
    readonly control: ControlPlane;
    readonly oauth: RevokedOAuth;
    readonly linked?: LinkedProviders;
    readonly appRole: string;
    readonly artifactLink?: (id: string) => string;
    readonly viewerLink?: (path: string) => string;
    readonly hiddenSkills?: ReadonlySet<string>;
    readonly warn?: (event: string, fields: Readonly<Record<string, string>>) => void;
  },
  tenant: TenantId,
  t: OpenTenant,
  retryOnLost: boolean,
): ServedTenant {
  return {
    tenant,
    store: t.store,
    anchor: o.control.anchors,
    retryOnLost,
    ...(o.control.names !== undefined ? { names: o.control.names } : {}),
    ...(t.afterTombstones !== undefined ? { afterTombstones: t.afterTombstones } : {}),
    ...(o.linked !== undefined ? { linked: o.linked } : {}),
    artifacts: {
      mode: "server",
      role: o.appRole,
      intervals: PROCESS_INTERVALS,
      ...(t.app instanceof AppStorageUnavailable ? { unavailable: t.app.reason } : {}),
      ...(o.control.artifactRegister !== undefined ? { register: o.control.artifactRegister } : {}),
      deleted: async (artifact) => {
        await o.control.artifactShares?.dropArtifact(tenant, artifact).catch(() => {});
      },
      revised: async (artifact) => {
        // The revision is saved: neither a control database that fails nor a slow one is its matter.
        const failed = (error: string) =>
          o.warn?.("public_revision_not_counted", { tenant, error });
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<void>((done) => {
          timer = setTimeout(() => {
            failed("timeout");
            done();
          }, REVISED_WAIT_MS);
          timer.unref();
        });
        const counted = o.control.artifactShares
          ?.revised(tenant, artifact)
          .catch((e: unknown) => failed(errorKind(e)));
        await Promise.race([counted, late]);
        clearTimeout(timer);
      },
      publicNamed: async () => (await o.control.artifactShares?.publicNamed(tenant)) ?? [],
      ...(o.artifactLink !== undefined ? { link: o.artifactLink } : {}),
    },
    ...(o.viewerLink !== undefined ? { viewer: o.viewerLink } : {}),
    ...(o.hiddenSkills !== undefined ? { hiddenSkills: o.hiddenSkills } : {}),
    connections: {
      ...(o.oauth.recentLoginIssues !== undefined
        ? {
            recentLoginIssues: async () => (await o.oauth.recentLoginIssues?.(tenant)) ?? new Set(),
          }
        : {}),
      issue: (ctx, { id, ...params }) =>
        issueServerConnection({
          ...(id !== undefined ? { id } : {}),
          control: o.control,
          tenant,
          store: t.store,
          ctx,
          params,
          via: "token",
        }).catch((e: unknown) => {
          // Frozen by a whole tenant's deletion since the request was authenticated: as there.
          if (e instanceof ControlPlaneError && e.code === "tenant_frozen") {
            throw new ContractError("unauthenticated", "the account is disabled", {
              reason: "account_disabled",
            });
          }
          throw e;
        }),
      revoke: (ctx, id, after) =>
        revokeServerConnection({
          control: o.control,
          oauth: o.oauth,
          tenant,
          store: t.store,
          ctx,
          id,
          ...(after ?? {}),
        }),
    },
  };
}

/**
 * A tenant's owner as a caller with a user session's rights, for a page the user is signed in to
 * in a browser (05-surfaces «Confirmation page for the user in person»: what the page reads and
 * executes, it does "with that user's session"). The user is checked as a session's is
 * (`principalFromRow`): one not active in the tenant's log is `unauthenticated`. `use` lends the
 * tenant as a request's caller has it, once more when a read met its connection gone.
 */
export function serverUserCaller(o: {
  readonly control: ControlPlane;
  readonly pool: { use<T>(tenant: TenantId, fn: (t: OpenTenant) => Promise<T>): Promise<T> };
  readonly oauth?: RevokedOAuth;
  readonly linked?: LinkedProviders;
  /**
   * The application-layer role (06-cli §4.1 `SAVESLOT_APP_ROLE`), the one the pool and a
   * request's caller are given: required, so that none is served another by omission.
   */
  readonly appRole: string;
  /** An Artifact's viewing address from its ID (13-web-viewer/01-origins §2); absent: no `link`. */
  readonly artifactLink?: (id: string) => string;
  /** A receipt's `link` from a page's address (13-web-viewer/01-origins §2); absent: no `link`. */
  readonly viewerLink?: (path: string) => string;
  /** The official skills the deployment hides, by id (04-contract «skills»); absent: none. */
  readonly hiddenSkills?: ReadonlySet<string>;
  readonly tenant: TenantId;
  readonly user: UserId;
}): { use<T>(fn: (t: ServedTenant, principal: Principal) => Promise<T>): Promise<T> } {
  const oauth: RevokedOAuth = o.oauth ?? { dropRefreshTokens: async () => 0 };
  const lend = <T>(fn: (t: ServedTenant, p: Principal) => Promise<T>, retryOnLost: boolean) =>
    serving(async () => {
      const name = (await o.control.names?.of(o.tenant, o.user))?.userName;
      const named = name === undefined ? undefined : { id: o.user, name };
      return o.pool.use(o.tenant, async (t) => {
        const p = principalFromRow("session", o.user, await principalRow(t.store, o.user));
        if (!("kind" in p))
          throw new ContractError("unauthenticated", "not an active user", { reason: p.reason });
        return withUserName(named, () =>
          fn(servedTenant({ ...o, oauth }, o.tenant, t, retryOnLost), p),
        );
      });
    });
  return {
    async use(fn) {
      try {
        return await lend(fn, true);
      } catch (e) {
        if (!(e instanceof RetryOnLostConnection)) throw e;
        return lend(fn, false);
      }
    },
  };
}

export function serverCallers(o: {
  readonly control: ControlPlane;
  readonly pool: TenantPool;
  /** A disabled account refuses every credential of its tenant. */
  readonly identity: AccountStates;
  /** A further check of a credential found and not expired (an OAuth token's audience). */
  readonly checkCredential?: CheckCredential;
  /**
   * The OAuth tables, whose refresh tokens of a connection go when it is revoked (`runServer`
   * always gives them); absent, there are none to drop.
   */
  readonly oauth?: RevokedOAuth;
  /** The request's time, as `toISOString` writes it (`authenticateServer` refuses any other). */
  readonly now: () => string;
  readonly authenticate?: AuthenticateServer;
  /** Where a try given up for its tenant's connection gone is told (`tenant_connection_lost`). */
  readonly warn?: (event: string, fields: Readonly<Record<string, string>>) => void;
  /** The providers of linked tables the deployment configures; absent: none. */
  readonly linked?: LinkedProviders;
  /**
   * The application-layer role (06-cli §4.1 `SAVESLOT_APP_ROLE`), the one the pool is given:
   * required, so that none is served another by omission.
   */
  readonly appRole: string;
  /**
   * An Artifact's viewing address from its ID (13-web-viewer/01-origins §2): `SAVESLOT_ARTIFACT_URL`,
   * else the viewer origin's `/artifacts/{id}`; absent: no `link`.
   */
  readonly artifactLink?: (id: string) => string;
  /**
   * A receipt's `link` from a page's address of 13-web-viewer/05-browsing §8 (13-web-viewer/01-origins
   * §2): `SAVESLOT_VIEWER_URL`, else the viewer origin, before it; absent: no `link`.
   */
  readonly viewerLink?: (path: string) => string;
  /** The web viewer's sessions, when it is turned on: `resolveWeb` is given. */
  readonly web?: Pick<WebSessions, "sessionState">;
  /** The official skills the deployment hides, by id (04-contract «skills»); absent: none. */
  readonly hiddenSkills?: ReadonlySet<string>;
}): CallerResolver {
  const authenticate = o.authenticate ?? authenticateServer;
  const oauth: RevokedOAuth = o.oauth ?? { dropRefreshTokens: async () => 0 };
  const served = (tenant: TenantId, t: OpenTenant, retryOnLost: boolean): ServedTenant =>
    servedTenant({ ...o, oauth }, tenant, t, retryOnLost);
  /**
   * Authenticated once, and once more on the tenant opened again when it met the tenant's
   * connection gone: authentication only reads (the principal's row), as a read-only operation.
   */
  const twice = <C>(once: () => Promise<C>): Promise<C> =>
    once().catch((e: unknown) => {
      if (lostConnectionOf(e) !== "connection_lost") throw e;
      // This try given up: logged here, whether or not the next one is answered.
      o.warn?.("tenant_connection_lost", {
        ...(e instanceof LostConnectionOf ? { tenant: e.tenant } : {}),
        code: "connection_lost",
      });
      return once();
    });
  /** The caller found, its tenant lent for each use. */
  const lent = (caller: Caller): ResolvedCaller => ({
    principal: caller.principal,
    tenant: caller.tenant,
    ...(caller.source !== undefined ? { source: caller.source } : {}),
    ...(caller.grant !== undefined ? { grant: caller.grant } : {}),
    use: async (fn) => {
      const lend = (retryOnLost: boolean) =>
        serving(() =>
          o.pool.use(
            caller.tenant,
            (t) => withUserName(caller.user, () => fn(served(caller.tenant, t, retryOnLost))),
            {
              ...(caller.entry !== undefined ? { entry: caller.entry } : {}),
            },
          ),
        );
      try {
        return await lend(true);
      } catch (e) {
        // A read met the tenant's connection gone, nothing given yet: lent once more, the pool
        // opening it again (its store no longer usable), and run once more, no further.
        if (!(e instanceof RetryOnLostConnection)) throw e;
        return lend(false);
      }
    },
    release: caller.release,
  });
  const web = o.web;
  return {
    ...(web !== undefined
      ? {
          async resolveWeb(token: string | undefined) {
            const caller = await twice(() =>
              serving(() =>
                authenticateWebSession({
                  control: o.control,
                  pool: o.pool,
                  identity: o.identity,
                  web,
                  token,
                  now: o.now(),
                }),
              ),
            );
            if (!("principal" in caller)) return caller;
            return { ...lent(caller), session: caller.session };
          },
        }
      : {}),
    async resolve(authorization) {
      const once = () =>
        serving(() =>
          authenticate({
            control: o.control,
            pool: o.pool,
            authorization,
            now: o.now(),
            identity: o.identity,
            ...(o.checkCredential !== undefined ? { checkCredential: o.checkCredential } : {}),
          }),
        );
      const caller = await twice(once);
      if (!("principal" in caller)) return caller;
      return lent(caller);
    },
  };
}
