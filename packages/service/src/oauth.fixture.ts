// A test bed for the authorization server's HTTP side (the server package does not depend on the
// kernel): real tables, a tenant, the deps over them. Tests only.

import { join } from "node:path";
import {
  createOpsContext,
  createTenant,
  type StorageBackend,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";
import type { TenantId, UserId } from "./control-plane.ts";
import type { DerivedKeys } from "./cursor.ts";
import { type IdentityProvider, UserSessionError, writeUserSession } from "./identity.ts";
import type { ClientFetcher } from "./oauth-client.ts";
import { CLIENT_FETCH_BOUNDS, ClientFetchLimits } from "./oauth-client-limits.ts";
import type { OAuthDeps } from "./oauth-server.ts";
import { initOAuthTables, type OAuthStore, openOAuthStore } from "./oauth-store.ts";
import { initControlPlane, type ServerControlPlane } from "./server-control-plane.ts";

/** Fictional refresh keys (`OAuthDeps.refreshKeys`) for tests. */
export const TEST_REFRESH_KEYS: DerivedKeys = {
  current: "k1",
  byId: new Map([["k1", Buffer.alloc(32, 7)]]),
};

/** What a test of the authorization server's HTTP side needs: real tables, a tenant, deps. */
export interface OAuthTestBed {
  readonly control: TenantStore;
  readonly tenant: TenantStore;
  readonly oauth: OAuthStore;
  readonly cp: ServerControlPlane;
  readonly deps: OAuthDeps;
  /** The logins a user session may be issued from (`sessionsFrom`), by ID: add and remove freely. */
  readonly logins: Map<string, UserId>;
  /** When a user's sessions were last ended (`sessionsFrom`): set it to end them. */
  readonly sessionsEnded: Map<UserId, string>;
  /** Users whose account is there but not active (`sessionsFrom`): add to disable, remove to enable. */
  readonly inactive: Set<UserId>;
  close(): Promise<void>;
}

/**
 * A stand-in for the identity provider's `issueUserSession`, over `control`, writing the session as
 * the provider does: from a login only when it is in `live` (its ID to its user); from a refresh
 * only when the user's sessions were not ended (`ended`, user to when) at or after the grant was
 * made; else `login_ended`. A user in `inactive` gets `account_inactive` from any source, and is
 * `disabled` to `userState` (every other user `active`).
 */
export function sessionsFrom(
  control: TenantStore,
  live: ReadonlyMap<string, UserId>,
  ended: ReadonlyMap<UserId, string> = new Map(),
  inactive: ReadonlySet<UserId> = new Set(),
): Pick<IdentityProvider, "issueUserSession" | "userState"> {
  return {
    userState: async (user) => (inactive.has(user) ? "disabled" : "active"),
    issueUserSession: (user, o) =>
      control.write(async (tx) => {
        if (inactive.has(user)) {
          throw new UserSessionError("account_inactive", "the account is not active");
        }
        const from = o.from;
        const ok =
          "login" in from
            ? live.get(from.login) === user
            : "refresh" in from
              ? !((ended.get(user) ?? "") >= from.refresh.grantedAt)
              : false;
        if (!ok) throw new UserSessionError("login_ended", "the login has ended");
        return writeUserSession(tx, user, {
          expiresAt: o.expiresAt,
          ...(o.grant === undefined ? {} : { grant: o.grant }),
        });
      }),
  };
}

/**
 * A control database with its tables and one active tenant of `user`, its storage with the
 * genesis, and the authorization server's deps over them: a pool that lends that tenant, user
 * sessions issued from `logins` (`sessionsFrom`), and `fetchClient` as given. Under `dir`, on `backend` (the test
 * backend: the caller gives it, as this file is compiled with the package).
 */
export async function oauthTestBed(o: {
  readonly backend: StorageBackend;
  readonly dir: string;
  readonly tenant: TenantId;
  readonly user: UserId;
  readonly now: string;
  readonly external: string;
  readonly fetchClient: ClientFetcher;
}): Promise<OAuthTestBed> {
  const control = await o.backend.open(
    { kind: "pglite", dir: join(o.dir, "control") },
    { create: true },
  );
  const cp = await initControlPlane(control);
  await initOAuthTables(control);
  const oauth = await openOAuthStore(control);
  await control.write((tx) =>
    tx.query(
      "INSERT INTO tenants (id, owner, cell, database, state) VALUES ($1, $2, 'c1', 'd1', 'active')",
      [o.tenant, o.user],
    ),
  );
  const tenant = await o.backend.open(
    { kind: "pglite", dir: join(o.dir, "tenant") },
    { create: true },
  );
  await createTenant(
    tenant,
    createOpsContext({
      tenant: o.tenant,
      actor: o.user,
      trigger: null,
      task: null,
      visibility: { kind: "all" },
      idempotency_window: 600_000,
      idempotency_key_window: 86_400_000,
      now: o.now,
      confirmation: null,
    }),
  );
  const logins = new Map<string, UserId>();
  const sessionsEnded = new Map<UserId, string>();
  const inactive = new Set<UserId>();
  const deps: OAuthDeps = {
    store: oauth,
    control: cp,
    identity: sessionsFrom(control, logins, sessionsEnded, inactive),
    pool: {
      use: (_id, fn) => fn({ tenant: o.tenant, owner: o.user, store: tenant, anchor: cp.anchors }),
    },
    fetchClient: o.fetchClient,
    external: o.external,
    windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
    // A test file's requests all come from one address: not bounded per source here.
    clientFetches: new ClientFetchLimits({ ...CLIENT_FETCH_BOUNDS, perSource: 1_000_000 }),
    refreshKeys: TEST_REFRESH_KEYS,
  };
  return {
    control,
    tenant,
    oauth,
    cp,
    deps,
    logins,
    sessionsEnded,
    inactive,
    close: async () => {
      await tenant.close();
      await control.close();
    },
  };
}
