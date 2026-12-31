// authenticateServer on either backend (02-architecture §5; 04-contract §12, §16): the token's hash
// found in the control plane, an expired credential refused before any tenant opens, the principal
// read from the tenant's log — a connection revoked there refused though its hash is still in the
// control plane — and every credential of a tenant refused while its owner's account is disabled.
// Fictional IDs.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createOpsContext,
  issueConnection,
  newConnectionId,
  revokeConnection,
  type StorageBackend,
  type TenantRef,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import { PRINCIPAL_SCOPES } from "./auth.ts";
import type { TenantEntry, UserId } from "./control-plane.ts";
import type { ImportHold, ImportHolders } from "./import-holders.ts";
import {
  disableLocalUser,
  enableLocalUser,
  initLocalAccounts,
  type LocalAccounts,
  listLocalUsers,
} from "./local-accounts.ts";
import { initOAuthTables } from "./oauth-store.ts";
import { authenticateServer, authenticateWebSession } from "./server-auth.ts";
import { initControlPlane, type ServerControlPlane } from "./server-control-plane.ts";
import { createServerTenant } from "./server-tenant.ts";
import { TenantPool } from "./tenant-pool.ts";
import { newToken, tokenHash } from "./tokens.ts";
import { initWebTables, openWebSessions, type WebSessions } from "./web-sessions.ts";

const T = 120_000;
const NOW = "2026-11-20T10:00:00.000Z";
const CELL = "cell_a";
const root = mkdtempSync(join(tmpdir(), "saveslot-server-auth-"));
afterAll(() => rmSync(root, { recursive: true, force: true }), T);

let opens = 0;
const backend: StorageBackend = {
  open: (ref: TenantRef, opts) => {
    if (ref.kind !== "postgres") throw new Error("a server tenant's storage is a database");
    opens++;
    return testBackend().open({ kind: "pglite", dir: join(root, ref.cell, ref.database) }, opts);
  },
};

let control: TenantStore;
let cp: ServerControlPlane;
let pool: TenantPool;
let tenant: TenantEntry;
let accounts: LocalAccounts;
/** The owner's account state as the local accounts keep it; a user without an account is unknown. */
const identity = {
  userState: async (user: UserId) =>
    (await listLocalUsers(accounts)).find((u) => u.user === user)?.state ?? ("unknown" as const),
};
const OWNER_NAME = "owner";
beforeAll(async () => {
  control = await testBackend().open(
    { kind: "pglite", dir: join(root, "control") },
    { create: true },
  );
  cp = await initControlPlane(control);
  pool = new TenantPool({
    control: cp,
    backend,
    idleMs: 60_000,
    now: () => NOW,
    discardStaging: async () => {},
    discardScratch: async () => {},
  });
  tenant = await createServerTenant({
    control: cp,
    backend,
    owner: `u_${"1".repeat(26)}`,
    cell: CELL,
    cells: new Set([CELL]),
    now: NOW,
  });
  await initOAuthTables(control);
  accounts = await initLocalAccounts(control);
  await control.write((tx) =>
    tx.query(
      "INSERT INTO accounts (id, name, password_hash, state) VALUES ($1, $2, 'x', 'active')",
      [tenant.owner, OWNER_NAME],
    ),
  );
}, T);
afterAll(async () => {
  await pool?.closeAll();
  await control?.close();
}, T);

const ctx = () =>
  createOpsContext({
    tenant: tenant.id,
    actor: tenant.owner,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: NOW,
    confirmation: null,
  });

const auth = (authorization: string | undefined, now = NOW) =>
  authenticateServer({ control: cp, pool, authorization, now, identity });

/** A connection registered in the tenant's log, its token's hash in the control plane. */
async function connection(
  scopes = ["saveslot.read"] as const,
): Promise<{ id: `ci_${string}`; token: string }> {
  const token = newToken("connection");
  const id = newConnectionId();
  await cp.putCredential({
    hash: tokenHash(token),
    kind: "connection",
    principal: id,
    tenant: tenant.id,
  });
  await pool.use(tenant.id, (t) =>
    issueConnection(t.store, ctx(), { name: `c-${id.slice(-6)}`, scopes, via: "token", id }),
  );
  return { id, token };
}

describe("authenticateServer", () => {
  it(
    "refuses a missing header as missing, and a malformed one or an unknown token as invalid",
    async () => {
      expect(await auth(undefined)).toEqual({ code: "unauthenticated", reason: "missing" });
      expect(await auth("Basic x")).toEqual({ code: "unauthenticated", reason: "invalid" });
      expect(await auth(`Bearer ${newToken("connection")}`)).toEqual({
        code: "unauthenticated",
        reason: "invalid",
      });
    },
    T,
  );

  it(
    "gives a user session's caller: the tenant, the user with every scope and every slot",
    async () => {
      const token = newToken("session");
      await cp.putCredential({
        hash: tokenHash(token),
        kind: "session",
        principal: tenant.owner,
        tenant: tenant.id,
        expiresAt: "2026-11-21T10:00:00.000Z",
      });
      expect(await auth(`Bearer ${token}`)).toEqual({
        tenant: tenant.id,
        // The directory's row read at authentication, passed on so the operation reads it no more.
        entry: tenant,
        // A user session's credential: its call records say so.
        source: { via: "session" },
        principal: {
          kind: "user",
          actor: tenant.owner,
          scopes: PRINCIPAL_SCOPES,
          visibility: { kind: "all" },
        },
        release: expect.any(Function),
      });
    },
    T,
  );

  it(
    "gives a connection's caller with the scopes the tenant's log registered",
    async () => {
      const c = await connection();
      const holds = () => pool.stateForTests().slots.find((x) => x.tenant === tenant.id)?.holds;
      const before = holds() ?? 0;
      const caller = await auth(`Bearer ${c.token}`);
      expect(caller).toEqual({
        tenant: tenant.id,
        entry: tenant,
        // An issued connection token: its call records say so.
        source: { via: "token" },
        principal: {
          kind: "connection",
          actor: c.id,
          scopes: ["saveslot.read"],
          visibility: { kind: "all" },
        },
        release: expect.any(Function),
      });
      // Its tenant held from the authentication until the request lets it go (02 §7 «Connection»).
      expect(holds()).toBe(before + 1);
      if ("release" in caller) caller.release();
      expect(holds()).toBe(before);
    },
    T,
  );

  it(
    "refuses a connection revoked in the log as revoked, its hash still in the control plane",
    async () => {
      const c = await connection();
      await pool.use(tenant.id, (t) => revokeConnection(t.store, t.anchor, ctx(), { id: c.id }));
      expect((await cp.credential(tokenHash(c.token)))?.principal).toBe(c.id);
      expect(await auth(`Bearer ${c.token}`)).toEqual({
        code: "unauthenticated",
        reason: "revoked",
      });
    },
    T,
  );

  it(
    "refuses an expired credential as expired, without opening the tenant",
    async () => {
      const token = newToken("session");
      await cp.putCredential({
        hash: tokenHash(token),
        kind: "session",
        principal: tenant.owner,
        tenant: tenant.id,
        expiresAt: NOW,
      });
      const refusing = new TenantPool({
        control: cp,
        backend: { open: () => Promise.reject(new Error("no tenant may be opened")) },
        idleMs: 60_000,
        discardStaging: async () => {},
        discardScratch: async () => {},
      });
      const before = opens;
      expect(
        await authenticateServer({
          control: cp,
          pool: refusing,
          authorization: `Bearer ${token}`,
          now: NOW,
          identity,
        }),
      ).toEqual({ code: "unauthenticated", reason: "expired" });
      expect(opens).toBe(before);
    },
    T,
  );

  it(
    "refuses a credential the further check finds invalid, as invalid, without opening the tenant",
    async () => {
      const token = newToken("session");
      await cp.putCredential({
        hash: tokenHash(token),
        kind: "session",
        principal: tenant.owner,
        tenant: tenant.id,
        expiresAt: "2026-11-21T10:00:00.000Z",
      });
      const uses: string[] = [];
      const recording = {
        use: async (t: string) => {
          uses.push(t);
          throw new Error("the tenant must not be opened");
        },
      } as unknown as TenantPool;
      const seen: string[] = [];
      expect(
        await authenticateServer({
          control: cp,
          pool: recording,
          authorization: `Bearer ${token}`,
          now: NOW,
          identity,
          checkCredential: async (c) => {
            seen.push(c.hash);
            return "invalid";
          },
        }),
      ).toEqual({ code: "unauthenticated", reason: "invalid" });
      expect(seen).toEqual([tokenHash(token)]);
      expect(uses).toEqual([]);
      // Passing the check, the same credential authenticates.
      expect(
        await authenticateServer({
          control: cp,
          pool,
          authorization: `Bearer ${token}`,
          now: NOW,
          identity,
          checkCredential: async () => "ok",
        }),
      ).toMatchObject({ tenant: tenant.id, principal: { kind: "user" } });
    },
    T,
  );

  it(
    "refuses a token whose hash is recorded as the other kind, its principal active in the log",
    async () => {
      const { id } = await connection();
      const token = newToken("session");
      await cp.putCredential({
        hash: tokenHash(token),
        kind: "connection",
        principal: id,
        tenant: tenant.id,
      });
      expect(await auth(`Bearer ${token}`)).toEqual({ code: "unauthenticated", reason: "invalid" });
    },
    T,
  );

  it(
    "takes the request's time only as toISOString writes it",
    async () => {
      const { token } = await connection();
      // Three hours after an expiry of 13:00Z, written with an offset: as a string, before it.
      for (const now of ["2026-11-20T05:00:00-08:00", "2026-11-20T13:00:00Z", "yesterday"]) {
        await expect(auth(`Bearer ${token}`, now), now).rejects.toThrow(
          "the request's time is an instant as toISOString writes it",
        );
      }
    },
    T,
  );

  it(
    "refuses a tenant frozen by a whole tenant's deletion as a disabled account; one unconfirmed authenticates",
    async () => {
      const c = await connection();
      const mark = (state: string) =>
        control.write((tx) =>
          tx.query(
            `UPDATE tenants SET state = $2, deletion = 'td_00000000000000000000000001',
               deletion_started_at = $3, deletion_due_at = $3, deletion_prior = 'active',
               deletion_no_meta = false,
               deletion_unconfirmed = CASE WHEN $2 = 'unconfirmed' THEN 'freeze_missing' END
             WHERE id = $1`,
            [tenant.id, state, NOW],
          ),
        );
      try {
        for (const state of ["deleting", "purging"]) {
          await mark(state);
          expect(await auth(`Bearer ${c.token}`), state).toEqual({
            code: "unauthenticated",
            reason: "account_disabled",
          });
        }
        await mark("unconfirmed");
        expect(await auth(`Bearer ${c.token}`)).toMatchObject({ tenant: tenant.id });
      } finally {
        await control.write((tx) =>
          tx.query(
            `UPDATE tenants SET state = 'active', deletion = NULL, deletion_started_at = NULL,
               deletion_due_at = NULL, deletion_prior = NULL, deletion_no_meta = NULL,
               deletion_unconfirmed = NULL
             WHERE id = $1`,
            [tenant.id],
          ),
        );
      }
      expect(await auth(`Bearer ${c.token}`)).toMatchObject({ tenant: tenant.id });
    },
    T,
  );

  it(
    "refuses every credential of a disabled account's tenant, without opening it; enabled, its connections authenticate, its sessions ended",
    async () => {
      const c = await connection();
      const session = newToken("session");
      await cp.putCredential({
        hash: tokenHash(session),
        kind: "session",
        principal: tenant.owner,
        tenant: tenant.id,
        expiresAt: "2026-11-21T10:00:00.000Z",
      });
      expect(await auth(`Bearer ${c.token}`)).toMatchObject({ tenant: tenant.id });
      await disableLocalUser(accounts, { name: OWNER_NAME });
      try {
        const before = opens;
        const refusing = new TenantPool({
          control: cp,
          backend: { open: () => Promise.reject(new Error("no tenant may be opened")) },
          idleMs: 60_000,
          discardStaging: async () => {},
          discardScratch: async () => {},
        });
        for (const [token, reason] of [
          [c.token, "account_disabled"],
          [session, "invalid"],
        ] as const) {
          expect(
            await authenticateServer({
              control: cp,
              pool: refusing,
              authorization: `Bearer ${token}`,
              now: NOW,
              identity,
            }),
          ).toEqual({ code: "unauthenticated", reason });
        }
        expect(opens).toBe(before);
        // The connection was not forgotten in the control plane.
        expect(await cp.credential(tokenHash(c.token))).toBeDefined();
      } finally {
        await enableLocalUser(accounts, { name: OWNER_NAME });
      }
      expect(await auth(`Bearer ${c.token}`)).toMatchObject({
        tenant: tenant.id,
        principal: { kind: "connection", actor: c.id },
      });
      expect(await auth(`Bearer ${session}`)).toEqual({
        code: "unauthenticated",
        reason: "invalid",
      });
    },
    T,
  );

  it(
    "refuses a credential whose tenant's owner the identity provider does not know, as invalid",
    async () => {
      const c = await connection();
      expect(
        await authenticateServer({
          control: cp,
          pool,
          authorization: `Bearer ${c.token}`,
          now: NOW,
          identity: { userState: async () => "unknown" },
        }),
      ).toEqual({ code: "unauthenticated", reason: "invalid" });
    },
    T,
  );
});

describe("authenticateServer: a tenant an import's holder left", () => {
  it(
    "the row read before the import was finished is not given on: the request finishes it once",
    async () => {
      // A holder's mark on the row, its lock free: an import whose process ended. The holders here
      // stand in for the control database's: every lock is free, a hold clears the mark.
      await control.write((tx) =>
        tx.query("UPDATE tenants SET import_holder = 'im_LEFTBEHIND0000000' WHERE id = $1", [
          tenant.id,
        ]),
      );
      let takes = 0;
      const holders: ImportHolders = {
        held: async () => false,
        take: async () => {
          takes++;
          return {
            clear: async (importId: string) => {
              await control.write((tx) =>
                tx.query(
                  "UPDATE tenants SET import_holder = NULL WHERE id = $1 AND import_holder = $2",
                  [tenant.id, importId],
                ),
              );
            },
            release: async () => {},
            confirm: async () => {},
            anchors: cp.anchors,
          } as unknown as ImportHold;
        },
      };
      const finishing = new TenantPool({
        control: cp,
        backend,
        idleMs: 60_000,
        now: () => NOW,
        discardStaging: async () => {},
        discardScratch: async () => {},
        holders,
      });
      const { token } = await connection();
      // The suite's pool closes the tenant meanwhile: the store opens once at a time.
      try {
        await pool.exclusive(tenant.id, async () => {
          const caller = await authenticateServer({
            control: cp,
            pool: finishing,
            authorization: `Bearer ${token}`,
            now: NOW,
            identity,
          });
          if (!("principal" in caller)) throw new Error(`refused: ${caller.reason}`);
          expect(takes).toBe(1);
          // The operation's use, as the request's caller makes it: with the row authentication gave.
          await finishing.use(
            tenant.id,
            async () => {},
            caller.entry ? { entry: caller.entry } : {},
          );
          caller.release();
          expect(takes).toBe(1);
          expect((await cp.tenant(tenant.id))?.importHolder).toBeUndefined();
          await finishing.closeAll();
        });
      } finally {
        await finishing.closeAll();
      }
    },
    T,
  );
});

// The web viewer's sessions: the same checks as a user session's past the session's own row
// (13-web-viewer/02-sessions §1, §2.3).
describe("authenticateWebSession", () => {
  let web: WebSessions;
  beforeAll(async () => {
    await initWebTables(control);
    web = await openWebSessions(control);
  }, T);
  const LATER = "2026-11-21T10:00:00.000Z";
  /** A web session of the tenant's owner, and a user session, made directly in their tables. */
  async function sessions(): Promise<{ web: string; user: string }> {
    const token = newToken("session");
    await control.write((tx) =>
      tx.query(
        `INSERT INTO web_sessions (token_hash, user_id, login, name, code_hash, established_at, expires_at)
           VALUES ($1, $2, 'wl_login', 'owner', $3, $4, $5)`,
        [tokenHash(token), tenant.owner, `c-${token.slice(-8)}`, NOW, LATER],
      ),
    );
    const user = newToken("session");
    await cp.putCredential({
      hash: tokenHash(user),
      kind: "session",
      principal: tenant.owner,
      tenant: tenant.id,
      expiresAt: LATER,
    });
    return { web: token, user };
  }
  const viaWeb = (token: string | undefined, now = NOW) =>
    authenticateWebSession({ control: cp, pool, identity, web, token, now });
  /** What the user session gets and what the web session gets: the same. */
  const both = async (s: { web: string; user: string }) => {
    const settle = (p: Promise<unknown>) =>
      p.then(
        (r) => ("code" in (r as object) ? r : { ok: true }),
        (e: unknown) => ({ threw: (e as { code?: string }).code }),
      );
    return [await settle(auth(`Bearer ${s.user}`)), await settle(viaWeb(s.web))];
  };
  const usable = async (s: { web: string; user: string }) => {
    const r = await viaWeb(s.web);
    expect(r).toMatchObject({
      tenant: tenant.id,
      principal: { kind: "user", actor: tenant.owner },
      session: { user: tenant.owner, login: "wl_login", expiresAt: LATER },
    });
    if (!("code" in r)) r.release();
  };

  it(
    "no token: missing; an unknown one: invalid; one expired: expired, as a user session's; a current one: the owner's user principal",
    async () => {
      const s = await sessions();
      expect(await viaWeb(undefined)).toEqual({ code: "unauthenticated", reason: "missing" });
      expect(await viaWeb(newToken("session"))).toEqual({
        code: "unauthenticated",
        reason: "invalid",
      });
      expect(await viaWeb(s.web, LATER)).toEqual({ code: "unauthenticated", reason: "expired" });
      await usable(s);
    },
    T,
  );

  it(
    "the account disabled by a version that kept its sessions: account_disabled, as the user session; enabled again, both ended",
    async () => {
      const s = await sessions();
      await control.write((tx) =>
        tx.query("UPDATE accounts SET state = 'disabled' WHERE name = $1", [OWNER_NAME]),
      );
      try {
        expect(await both(s)).toEqual([
          { code: "unauthenticated", reason: "account_disabled" },
          { code: "unauthenticated", reason: "account_disabled" },
        ]);
      } finally {
        await enableLocalUser(accounts, { name: OWNER_NAME });
      }
      const ended = { code: "unauthenticated", reason: "invalid" };
      expect(await both(s)).toEqual([ended, ended]);
    },
    T,
  );

  it(
    "the tenant not active (its creation not finished): refused as the user session is",
    async () => {
      // Another user, whose tenant is registered and not yet active. A tenant once active does not
      // go back, so there is no "active again" here.
      const owner = `u_${"2".repeat(26)}` as UserId;
      const id = `tn_${"2".repeat(26)}` as TenantEntry["id"];
      await cp.registerTenant({
        id,
        owner,
        ref: { kind: "postgres", cell: CELL, database: id.toLowerCase() },
      });
      await control.write((tx) =>
        tx.query(
          "INSERT INTO accounts (id, name, password_hash, state) VALUES ($1, 'second', 'x', 'active')",
          [owner],
        ),
      );
      const token = newToken("session");
      await control.write((tx) =>
        tx.query(
          `INSERT INTO web_sessions (token_hash, user_id, login, name, code_hash, established_at, expires_at)
             VALUES ($1, $2, 'wl_second', 'second', 'c-second', $3, $4)`,
          [tokenHash(token), owner, NOW, LATER],
        ),
      );
      const user = newToken("session");
      await cp.putCredential({
        hash: tokenHash(user),
        kind: "session",
        principal: owner,
        tenant: id,
        expiresAt: LATER,
      });
      const [viaUser, viaWebSession] = await both({ web: token, user });
      expect(viaWebSession).toEqual(viaUser);
      expect(viaWebSession).toEqual({ threw: "tenant_creating" });
    },
    T,
  );

  it(
    "the user principal disabled (as after an import): invalid, as the user session; active again, usable",
    async () => {
      const s = await sessions();
      const state = (v: string) =>
        pool.use(tenant.id, (t) =>
          t.store.write((tx) =>
            tx.query("UPDATE principals SET state = $1 WHERE id = $2", [v, tenant.owner]),
          ),
        );
      await state("disabled");
      try {
        expect(await both(s)).toEqual([
          { code: "unauthenticated", reason: "invalid" },
          { code: "unauthenticated", reason: "invalid" },
        ]);
      } finally {
        await state("active");
      }
      await usable(s);
    },
    T,
  );
});
