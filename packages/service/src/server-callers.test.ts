// The server mode's callers (02-architecture §5 "How a request is resolved"): the token goes to
// authenticateServer with the identity provider and the credential check passed on as they are
// given, and the request's time; a failure comes back as it is; a caller's tenant is borrowed from
// the pool for each use, under the caller's tenant, and returned when the use ends; a tenant that
// does not serve now, or that the pool cannot lend now, is unavailable by its reason. Stand-ins for
// authenticateServer and the pool; fictional IDs.

import type { OpsContext } from "@fluxvita/saveslot-kernel";
import { actorsNow, type ReadTx } from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";
import type { Principal } from "./auth.ts";
import { ContractError } from "./contract-error.ts";
import type { ControlPlane } from "./control-plane.ts";
import type { CheckCredential } from "./server-auth.ts";
import {
  type AccountStates,
  type AuthenticateServer,
  poolContractError,
  serverCallers,
  serverUserCaller,
} from "./server-callers.ts";
import { ControlPlaneError } from "./server-control-plane.ts";
import { type OpenTenant, type TenantPool, TenantPoolError } from "./tenant-pool.ts";

const TENANT = `tn_${"8".repeat(26)}` as const;
const OTHER = `tn_${"7".repeat(26)}` as const;
const principal: Principal = {
  kind: "connection",
  actor: `ci_${"2".repeat(26)}`,
  scopes: ["saveslot.read"],
  visibility: { kind: "all" },
};
const control = {} as ControlPlane;
const identity: AccountStates = { userState: async () => "active" };
const checkCredential: CheckCredential = async () => "ok";
/** The application-layer role a deployment configures (06-cli §4.1 `SAVESLOT_APP_ROLE`). */
const ROLE = "saveslot_app_staging";

/** A pool that lends a stand-in tenant and counts the uses in progress. */
function pool() {
  const lent: string[] = [];
  let open = 0;
  const p = {
    use: async <T>(tenant: string, fn: (t: OpenTenant) => Promise<T>): Promise<T> => {
      lent.push(tenant);
      open++;
      try {
        return await fn({ tenant, store: { tenant } } as unknown as OpenTenant);
      } finally {
        open--;
      }
    },
  };
  return { p: p as unknown as TenantPool, lent, open: () => open };
}

describe("the server mode's callers", () => {
  it("pass the identity provider, the credential check and the request's time on as they are given", async () => {
    const seen: Parameters<AuthenticateServer>[0][] = [];
    const { p } = pool();
    const callers = serverCallers({
      control,
      appRole: ROLE,
      pool: p,
      identity,
      checkCredential,
      now: () => "2026-11-21T08:00:00.000Z",
      authenticate: async (o) => {
        seen.push(o);
        return { tenant: TENANT, principal, release: () => {} };
      },
    });
    await callers.resolve("Bearer t");
    expect(seen).toEqual([
      {
        control,
        pool: p,
        authorization: "Bearer t",
        now: "2026-11-21T08:00:00.000Z",
        identity,
        checkCredential,
      },
    ]);
    expect(seen[0]?.identity).toBe(identity);
    expect(seen[0]?.checkCredential).toBe(checkCredential);
  });

  it("an Artifact deleted: its rows of the index of shares go; failing that does not fail the deletion", async () => {
    const dropped: string[][] = [];
    let fails = false;
    const callers = serverCallers({
      control: {
        artifactShares: {
          dropArtifact: async (...of: string[]) => {
            dropped.push(of);
            if (fails) throw new Error("not to be reached");
          },
        },
      } as unknown as ControlPlane,
      appRole: ROLE,
      pool: pool().p,
      identity,
      now: () => "2026-11-21T08:00:00.000Z",
      authenticate: async () => ({ tenant: TENANT, principal, release: () => {} }),
    });
    const caller = await callers.resolve("Bearer t");
    if (!("use" in caller)) throw new Error("refused");
    for (fails of [false, true]) await caller.use(async (t) => t.artifacts?.deleted?.("ar_1"));
    expect(dropped).toEqual([
      [TENANT, "ar_1"],
      [TENANT, "ar_1"],
    ]);
  });

  it("a revision saved: counted for what is public of it; one that fails or hangs is logged, and holds the answer for a second at most", async () => {
    const counted: string[][] = [];
    const warned: unknown[] = [];
    let revised: () => Promise<void> = async () => {};
    const callers = serverCallers({
      control: {
        artifactShares: {
          revised: (...of: string[]) => {
            counted.push(of);
            return revised();
          },
        },
      } as unknown as ControlPlane,
      appRole: ROLE,
      pool: pool().p,
      identity,
      now: () => "2026-11-21T08:00:00.000Z",
      authenticate: async () => ({ tenant: TENANT, principal, release: () => {} }),
      warn: (event, fields) => warned.push([event, fields]),
    });
    const caller = await callers.resolve("Bearer t");
    if (!("use" in caller)) throw new Error("refused");
    const saved = () => caller.use(async (t) => t.artifacts?.revised?.("ar_1"));
    await saved();
    expect([counted, warned]).toEqual([[[TENANT, "ar_1"]], []]);
    revised = () => Promise.reject(new TypeError("not to be told"));
    await saved();
    revised = () => new Promise(() => {});
    const from = performance.now();
    await saved();
    expect(performance.now() - from).toBeLessThan(5_000);
    expect(warned).toEqual([
      ["public_revision_not_counted", { tenant: TENANT, error: expect.any(String) }],
      ["public_revision_not_counted", { tenant: TENANT, error: "timeout" }],
    ]);
    expect(JSON.stringify(warned)).not.toContain("not to be told");
  });

  it.each(["missing", "invalid", "revoked", "expired"] as const)(
    "a credential refused as %s comes back as it is, with no tenant lent",
    async (reason) => {
      const { p, lent } = pool();
      const callers = serverCallers({
        control,
        appRole: ROLE,
        pool: p,
        identity,
        now: () => "2026-11-21T08:00:00.000Z",
        authenticate: async () => ({ code: "unauthenticated", reason }),
      });
      expect(await callers.resolve("Bearer t")).toEqual({ code: "unauthenticated", reason });
      expect(lent).toEqual([]);
    },
  );

  it("a caller's tenant is borrowed for each use, under its tenant, and returned when the use ends", async () => {
    const { p, lent, open } = pool();
    const callers = serverCallers({
      control,
      appRole: ROLE,
      pool: p,
      identity,
      now: () => "2026-11-21T08:00:00.000Z",
      authenticate: async () => ({ tenant: TENANT, principal, release: () => {} }),
    });
    const caller = await callers.resolve("Bearer t");
    if (!("principal" in caller)) throw new Error(caller.reason);
    expect(caller).toMatchObject({ principal, tenant: TENANT });
    expect(lent).toEqual([]);
    const seen = await caller.use(async (t) => {
      expect(open()).toBe(1);
      return { tenant: t.tenant, store: t.store };
    });
    expect(seen).toEqual({ tenant: TENANT, store: { tenant: TENANT } });
    expect(open()).toBe(0);
    await caller.use(async () => undefined);
    expect(lent).toEqual([TENANT, TENANT]);
    expect(lent).not.toContain(OTHER);
  });

  /** What `run` rejects with, as the surfaces see it: a contract error's code and reason, or the error itself. */
  const outcome = async (run: Promise<unknown>) => {
    try {
      await run;
      return "resolved";
    } catch (e) {
      if (e instanceof ContractError) return { code: e.code, reason: e.detail.reason };
      return e;
    }
  };

  // 04-contract §16, §17: an import or a restore holding the tenant, by this process's gate or by
  // the anchor's marker, and a staging database not discarded with the marker there, are
  // `unavailable`; the pool's `busy` follows its holder: an import's is `rate_limited` (`busy`), a
  // restore's `unavailable` (`restoring`), as anything during a restore.
  it.each([
    ["import_in_progress", undefined, "unavailable", "importing"],
    ["importing", undefined, "unavailable", "importing"],
    ["staging_not_discarded", undefined, "unavailable", "importing"],
    ["restore_in_progress", undefined, "unavailable", "restoring"],
    ["restoring", undefined, "unavailable", "restoring"],
    ["busy", "importing", "rate_limited", "busy"],
    ["busy", "restoring", "unavailable", "restoring"],
  ] as const)(
    "a tenant the pool refuses for %s (holder %s) is %s (%s) at authentication",
    async (code, holder, contract, reason) => {
      const { p } = pool();
      const callers = serverCallers({
        control,
        appRole: ROLE,
        pool: p,
        identity,
        now: () => "2026-11-21T08:00:00.000Z",
        authenticate: async () => {
          throw new TenantPoolError(code, "does not serve", holder === undefined ? {} : { holder });
        },
      });
      expect(await outcome(callers.resolve("Bearer t"))).toEqual({ code: contract, reason });
    },
  );

  it.each([
    ["close_failed", "busy", 1],
    ["pool_closed", "stopping", 5],
  ] as const)(
    "a tenant the pool cannot lend now (%s) is unavailable (%s), to be tried again in %i s, at authentication and at the use",
    async (code, reason, retryAfter) => {
      const detail = async (run: Promise<unknown>) => {
        try {
          await run;
          return "resolved";
        } catch (e) {
          if (e instanceof ContractError) return { code: e.code, ...e.detail };
          return e;
        }
      };
      const refused = async () => {
        throw new TenantPoolError(code, "cannot lend");
      };
      const atAuth = serverCallers({
        control,
        appRole: ROLE,
        pool: pool().p,
        identity,
        now: () => "2026-11-21T08:00:00.000Z",
        authenticate: refused,
      });
      expect(await detail(atAuth.resolve("Bearer t"))).toEqual({
        code: "unavailable",
        reason,
        retry_after: retryAfter,
      });
      const atUse = serverCallers({
        control,
        appRole: ROLE,
        pool: { use: refused } as unknown as TenantPool,
        identity,
        now: () => "2026-11-21T08:00:00.000Z",
        authenticate: async () => ({ tenant: TENANT, principal, release: () => {} }),
      });
      const caller = await atUse.resolve("Bearer t");
      if (!("principal" in caller)) throw new Error(caller.reason);
      expect(await detail(caller.use(async () => "ran"))).toEqual({
        code: "unavailable",
        reason,
        retry_after: retryAfter,
      });
    },
  );

  it.each(["tenant_creating", "tenant_empty", "unknown_tenant", "log_behind_high_water"] as const)(
    "a tenant refused for %s goes on as it is, for the surface to answer internal",
    async (code) => {
      const { p } = pool();
      const refused = new TenantPoolError(code, "broken");
      const callers = serverCallers({
        control,
        appRole: ROLE,
        pool: p,
        identity,
        now: () => "2026-11-21T08:00:00.000Z",
        authenticate: async () => {
          throw refused;
        },
      });
      expect(await outcome(callers.resolve("Bearer t"))).toBe(refused);
    },
  );

  it("a connection issued to a tenant a whole tenant's deletion froze since the authentication: refused as a disabled account's", async () => {
    const { p } = pool();
    const callers = serverCallers({
      control: {
        putCredential: async () => {
          throw new ControlPlaneError("tenant_frozen", "x");
        },
        removeCredentials: async () => 0,
      } as unknown as ControlPlane,
      appRole: ROLE,
      pool: p,
      identity,
      now: () => "2026-11-21T08:00:00.000Z",
      authenticate: async () => ({ tenant: TENANT, principal, release: () => {} }),
    });
    const caller = await callers.resolve("Bearer t");
    if (!("principal" in caller)) throw new Error(caller.reason);
    const issued = caller.use((t) => {
      if (t.connections === undefined) throw new Error("no connections");
      return t.connections.issue({} as OpsContext, { name: "too late" });
    });
    expect(await outcome(issued)).toEqual({ code: "unauthenticated", reason: "account_disabled" });
  });

  it("a tenant a whole tenant's deletion refuses at the pool (tenant_deleting): unavailable, busy, retry_after 1", () => {
    expect(poolContractError(new TenantPoolError("tenant_deleting", "x"))).toMatchObject({
      code: "unavailable",
      detail: { reason: "busy", retry_after: 1 },
    });
  });

  it("a tenant that stops serving between authentication and use is unavailable at the use", async () => {
    const p = {
      use: async () => {
        throw new TenantPoolError("import_in_progress", "an import began");
      },
    } as unknown as TenantPool;
    const callers = serverCallers({
      control,
      appRole: ROLE,
      pool: p,
      identity,
      now: () => "2026-11-21T08:00:00.000Z",
      authenticate: async () => ({ tenant: TENANT, principal, release: () => {} }),
    });
    const caller = await callers.resolve("Bearer t");
    if (!("principal" in caller)) throw new Error(caller.reason);
    expect(await outcome(caller.use(async () => "ran"))).toEqual({
      code: "unavailable",
      reason: "importing",
    });
  });

  it("the application-layer role given is the one every use is served, the request's caller's and the confirmation page's user's alike", async () => {
    const USER = `u_${"3".repeat(26)}`;
    // A tenant whose store gives the user's row, active: the user caller checks it first.
    const lending = {
      use: async <T>(tenant: string, fn: (t: OpenTenant) => Promise<T>): Promise<T> =>
        fn({
          tenant,
          store: {
            tenant,
            read: async (f: (tx: unknown) => Promise<unknown>) =>
              f({ query: async () => ({ rows: [{ kind: "user", state: "active" }] }) }),
          },
        } as unknown as OpenTenant),
    } as unknown as TenantPool;
    const callers = serverCallers({
      control,
      appRole: ROLE,
      pool: lending,
      identity,
      now: () => "2026-11-21T08:00:00.000Z",
      authenticate: async () => ({ tenant: TENANT, principal, release: () => {} }),
    });
    const caller = await callers.resolve("Bearer t");
    if (!("principal" in caller)) throw new Error(caller.reason);
    expect(await caller.use(async (t) => t.artifacts?.role)).toBe(ROLE);
    const user = serverUserCaller({
      control,
      appRole: ROLE,
      pool: lending,
      tenant: TENANT,
      user: USER as never,
    });
    expect(await user.use(async (t) => t.artifacts?.role)).toBe(ROLE);
  });

  it("a page's user is lent the tenant with the name they filled in, for what it reads", async () => {
    const USER = `u_${"3".repeat(26)}`;
    const row = { id: USER, kind: "user", name: null, state: "active", scopes: null, slots: null };
    const tx = { query: async () => ({ rows: [row] }) } as unknown as ReadTx;
    const lending = {
      use: async <T>(_: string, fn: (t: OpenTenant) => Promise<T>) =>
        fn({ store: { read: (f: (t: ReadTx) => unknown) => f(tx) } } as unknown as OpenTenant),
    };
    const shown = async (userName?: string) => {
      const names = { of: async () => (userName === undefined ? {} : { userName }) };
      const user = serverUserCaller({
        control: { names } as unknown as ControlPlane,
        appRole: ROLE,
        pool: lending,
        tenant: TENANT,
        user: USER as never,
      });
      const who = await user.use((t) => t.store.read((x) => actorsNow(x, [USER])));
      return who.get(USER)?.name;
    };
    expect(await shown("Robin")).toBe("Robin");
    expect(await shown()).toBe(USER);
  });
});
