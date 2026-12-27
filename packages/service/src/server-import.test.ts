// Import into an empty tenant, server mode, on either backend (02-architecture §8 «Format versions, export, import and restore»
// steps ①–⑥ and «Re-entry», §5 «The tenant directory», §11 "an import killed by force after each step and then opened
// again"; 04-contract §17 `import`).
// The control plane is the real one on a test storage; a database of a cell is a storage of the
// test backend (on PostgreSQL, a database of its own), and dropping one drops that storage (on
// PostgreSQL, `DROP DATABASE`) and gives the next opening of that name a new, empty storage.
//
// A crash is a control plane that, from a chosen call on, fails every call (the process is gone):
// nothing the import would do afterwards is done. A new pool on the real control plane is the
// process started again; its first use opens the tenant and takes the import up.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  appendOperation,
  ImportRejected,
  importEventInLog,
  newImportId,
  OpsError,
  readTail,
  type StorageBackend,
  type TenantRef,
  type TenantStore,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  checkDiscard,
  dropTestStorage,
  TEST_BACKEND,
  testBackend,
  testStorageExists,
} from "../../test-backend/src/index.fixture.ts";
import { secondConnection } from "../../test-backend/src/second-connection.fixture.ts";
import type { ServerControl, TenantId, UserId } from "./control-plane.ts";
import { controlImportHolders, holderLockKey } from "./import-holders.ts";
import type { OAuthClient } from "./oauth-client.ts";
import { ClientFetchLimits } from "./oauth-client-limits.ts";
import { connectionNameTaken, issueCode, type OAuthDeps, redeemCode } from "./oauth-server.ts";
import { initOAuthTables, openOAuthStore } from "./oauth-store.ts";
import { poolContractError } from "./server-callers.ts";
import {
  initControlPlane,
  openControlPlane,
  type ServerControlPlane,
} from "./server-control-plane.ts";
import {
  type DiscardDatabase,
  importServerTenant,
  stagingDatabaseOf,
  stagingDiscarder,
} from "./server-import.ts";
import { createServerTenant, databaseOf } from "./server-tenant.ts";
import { TenantPool, TenantPoolError, type TenantPoolOptions } from "./tenant-pool.ts";

const T = 120_000;
/**
 * For the cases whose subject is the drop itself: on PostgreSQL each `DROP DATABASE` requests a
 * checkpoint and waits for it, behind every other database's writes on a busy server (seconds
 * alone, minutes in a full run). Those cases get the time a group of drops is given at the run's
 * end (vitest.config `teardownTimeout`), as store-postgres's discard.test does.
 */
const DROP_T = 300_000;
const NOW = "2026-11-21T10:00:00.000Z";
const CELL = "cell_a";
const root = mkdtempSync(join(tmpdir(), "saveslot-server-import-"));
afterAll(() => rmSync(root, { recursive: true, force: true }), T);

/**
 * A database of a cell is a directory of the test backend. Dropping a database drops its storage
 * and gives the name a new generation: the next opening, with `create`, gets a new empty storage;
 * without, there is none.
 */
const generation = new Map<string, number>();
const dropped = new Set<string>();
const key = (cell: string, database: string) => `${cell}/${database}`;
const dirOf = (cell: string, database: string) =>
  join(root, cell, `${database}.${generation.get(key(cell, database)) ?? 0}`);
const backend: StorageBackend = {
  open: (ref: TenantRef, opts) => {
    if (ref.kind !== "postgres") throw new Error("a server tenant's storage is a database");
    const k = key(ref.cell, ref.database);
    if (dropped.has(k)) {
      if (opts.create !== true) throw new Error(`no database ${ref.database}`);
      dropped.delete(k);
    }
    return testBackend().open({ kind: "pglite", dir: dirOf(ref.cell, ref.database) }, opts);
  },
};

/**
 * What was dropped, in order. The guard is the daemon's own (store-postgres's `checkDiscard`), on
 * the names the import gives it. The drop is the test backend's for that name (on PostgreSQL a
 * real `DROP DATABASE`) only for the tenants in `realDrops`, the cases whose subject is the drop;
 * elsewhere the name only gets a new generation, its storage left for the run's end to drop.
 */
const discards: string[] = [];
const realDrops = new Set<TenantId>();
const discardDatabase: DiscardDatabase = async (o) => {
  checkDiscard(o);
  // As the PostgreSQL backend: asked just before the drop, nothing dropped when it says no.
  if (o.recheck !== undefined && !(await o.recheck())) {
    throw Object.assign(new Error("the drop could no longer be vouched for"), {
      code: "discard_deferred",
    });
  }
  const tenant = [...realDrops].find((t) => o.tenantDatabase === databaseOf(t));
  if (tenant !== undefined) await dropTestStorage(dirOf(o.cell, o.database));
  const k = key(o.cell, o.database);
  generation.set(k, (generation.get(k) ?? 0) + 1);
  dropped.add(k);
  discards.push(o.database);
};

let controlStore: TenantStore;
let cp: ServerControlPlane;
beforeAll(async () => {
  controlStore = await testBackend().open(
    { kind: "pglite", dir: join(root, "control") },
    { create: true },
  );
  cp = await initControlPlane(controlStore);
}, T);

const pools: TenantPool[] = [];
afterAll(async () => {
  for (const p of pools) await p.closeAll().catch(() => {});
  await controlStore?.close();
}, T);

const poolOf = (control: ServerControl, discard: DiscardDatabase = discardDatabase) => {
  const p = new TenantPool({
    control,
    backend,
    idleMs: 60_000,
    now: () => NOW,
    // As the server's pool: an opening leaves a staging database to a drop of it under way.
    discardStaging: stagingDiscarder({ control, discardDatabase: discard, inFlight: "leave" }),
    discardScratch: async () => {},
  });
  pools.push(p);
  return p;
};

let users = 0;
const newOwner = () => `u_${String(++users).padStart(26, "0")}` as UserId;
async function newTenant(): Promise<{ tenant: TenantId; owner: UserId }> {
  const owner = newOwner();
  const e = await createServerTenant({
    control: cp,
    backend,
    owner,
    cell: CELL,
    cells: new Set([CELL]),
    now: NOW,
  });
  return { tenant: e.id, owner };
}

/** An export file: a source tenant's log (genesis, a connection's registration), as NDJSON. */
let file: string[];
let sourceEnd: number;
let sourceTenant: TenantId;
beforeAll(async () => {
  const { tenant } = await newTenant();
  sourceTenant = tenant;
  const pool = poolOf(cp);
  file = await pool.use(tenant, async (t) => {
    await t.store.write((tx) =>
      appendOperation(tx, {
        actor: t.owner,
        now: "2026-11-21T09:00:00.000Z" as never,
        events: [
          {
            type: "principal.registered",
            blocks: {
              ctx: { now: "2026-11-21T09:00:00.000Z", ruleset_version: 1 },
              principal: {
                principal: `ci_${"2".repeat(26)}`,
                kind: "connection",
                scopes: ["saveslot.read"],
                via: "token",
              },
              name: { name: "desk" },
            },
          } as never,
        ],
      }),
    );
    // The kernel's own export: each line JCS, the manifest naming its last header (09 §8).
    return t.store.read(async (tx) => {
      const lines: string[] = [];
      const s = await writeExport(
        tx,
        { exportedAt: "2026-11-21T09:30:00.000Z" as never },
        async (l) => {
          lines.push(l.slice(0, -1));
        },
      );
      sourceEnd = s.upto;
      return lines;
    });
  });
  await pool.closeAll();
}, T);

/** The file as a request body gives it: bytes, a line a chunk; `hold` stops it after the first. */
async function* bodyOf(lines: readonly string[], hold?: Promise<void>): AsyncGenerator<Uint8Array> {
  for (const [i, l] of lines.entries()) {
    yield new TextEncoder().encode(`${l}\n`);
    if (i === 0 && hold !== undefined) await hold;
  }
}

/** An import and the drops it runs after its answer, both done, whether it stands or fails. */
const imported = async (
  control: ServerControl,
  pool: TenantPool,
  tenant: TenantId,
  user: UserId,
  body = bodyOf(file),
) => {
  let afterFailure: Promise<void> | undefined;
  try {
    const r = await importServerTenant({
      control,
      backend,
      pool,
      discardDatabase,
      tenant,
      user,
      body,
      now: "2026-11-21T10:30:00.000Z" as never,
      onFailureDrops: (p) => {
        afterFailure = p;
      },
    });
    await r.dropped;
    return r;
  } catch (e) {
    await afterFailure;
    throw e;
  }
};

/**
 * The tenant as a new process sees it: empty, or the import complete with the anchor agreeing. A
 * control plane of its own, as a new process has: it knows of no drop under way in this one.
 */
async function outcome(tenant: TenantId): Promise<"empty" | "complete"> {
  const fresh = new Proxy(cp, {
    get(t, k) {
      const v = Reflect.get(t, k);
      return typeof v === "function" ? v.bind(t) : v;
    },
  }) as ServerControl;
  const pool = poolOf(fresh);
  try {
    return await pool.use(tenant, async (t) => {
      const tail = await t.store.read(readTail);
      const a = await t.anchor.read(tenant);
      const entry = await cp.tenant(tenant);
      expect(entry?.staging).toBeUndefined();
      // No seal left (the server mode's ④): the tenant takes a write.
      await t.store.write(async () => {});
      expect(a.importInProgress).toBeUndefined();
      if (tail?.seq === 1) {
        expect(a.restoreCount).toBe(0);
        return "empty";
      }
      expect(await t.store.read(importEventInLog)).toBe(true);
      expect({ end: tail?.seq, highWater: a.highWater, restoreCount: a.restoreCount }).toEqual({
        end: sourceEnd + 1,
        highWater: sourceEnd + 1,
        restoreCount: 1,
      });
      return "complete";
    });
  } finally {
    await pool.closeAll();
  }
}

/**
 * The control plane as a process that dies at `at` (the anchor store's or the control plane's
 * method of that name): that call and every later one fail.
 */
function dying(at: string): {
  control: ServerControl;
  discard: DiscardDatabase;
  dead: () => boolean;
} {
  let dead = false;
  const die = () => {
    dead = true;
    throw new Error(`PROBE killed at ${at}`);
  };
  const wrap = <O extends object>(target: O): O =>
    new Proxy(target, {
      get(t, k) {
        const v = Reflect.get(t, k);
        if (typeof v !== "function") return v;
        return (...args: unknown[]) => {
          if (dead || k === at) die();
          return (v as (...a: unknown[]) => unknown).apply(t, args);
        };
      },
    });
  const anchors = wrap(cp.anchors as AnchorStore);
  const control = new Proxy(cp, {
    get(t, k) {
      if (k === "anchors") return anchors;
      const v = Reflect.get(t, k);
      if (typeof v !== "function") return v;
      return (...args: unknown[]) => {
        if (dead || k === at) die();
        return (v as (...a: unknown[]) => unknown).apply(t, args);
      };
    },
  }) as unknown as ServerControl;
  const discard: DiscardDatabase = async (o) => {
    if (dead) die();
    return discardDatabase(o);
  };
  return { control, discard, dead: () => dead };
}

/** An import killed at `at`; the error it gave. */
async function killedAt(at: string, tenant: TenantId, user: UserId) {
  const d = dying(at);
  const pool = poolOf(d.control, d.discard);
  const e = await importServerTenant({
    control: d.control,
    backend,
    pool,
    discardDatabase: d.discard,
    tenant,
    user,
    body: bodyOf(file),
    now: "2026-11-21T10:30:00.000Z" as never,
  }).then(
    () => undefined,
    (x: unknown) => x,
  );
  expect(d.dead()).toBe(true);
  expect(String(e)).toContain("PROBE killed");
  await pool.closeAll().catch(() => {});
}

describe("a clean-up drop's record and report", () => {
  it(
    "a staging record written while a drop runs is kept: the drop forgets only the database it dropped",
    async () => {
      const { tenant } = await newTenant();
      const left = stagingDatabaseOf(tenant, "im_0123456789abcdef");
      const meanwhile = stagingDatabaseOf(tenant, "im_fedcba9876543210");
      await cp.setStaging(tenant, left);
      const discard = stagingDiscarder({
        control: cp,
        inFlight: "wait",
        discardDatabase: async (o) => {
          await discardDatabase(o);
          // Between the drop's reading the entry and its forgetting the record: another recorded.
          await cp.setStaging(tenant, meanwhile);
        },
      });
      await discard(tenant, left);
      expect((await cp.tenant(tenant))?.staging).toBe(meanwhile);
      await cp.setStaging(tenant, null);
    },
    T,
  );

  it(
    "with no reporter given, a failed drop after the answer is one line on standard error",
    async () => {
      const { tenant, owner } = await newTenant();
      const pool = poolOf(cp);
      const lines: string[] = [];
      const spy = vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => {
        lines.push(a.map(String).join(" "));
      });
      try {
        const r = await importServerTenant({
          control: cp,
          backend,
          pool,
          discardDatabase: async (o) => {
            if (o.database === databaseOf(tenant)) {
              throw Object.assign(new Error("PROBE drop failed"), { code: "discard_refused" });
            }
            return discardDatabase(o);
          },
          tenant,
          user: owner,
          body: bodyOf(file),
          now: "2026-11-21T10:30:00.000Z" as never,
        });
        await r.dropped;
      } finally {
        spy.mockRestore();
      }
      expect(lines).toEqual([
        `saveslot server import: ${databaseOf(tenant)} of ${tenant} not dropped: discard_refused`,
      ]);
      await pool.closeAll();
      expect(await outcome(tenant)).toBe("complete");
    },
    T,
  );
});

describe("an import", () => {
  it(
    "into an empty tenant: the directory names the staging database, the replaced one is dropped",
    async () => {
      const { tenant, owner } = await newTenant();
      realDrops.add(tenant);
      const pool = poolOf(cp);
      const r = await imported(cp, pool, tenant, owner);
      expect(r).toMatchObject({
        importedUpto: sourceEnd,
        events: sourceEnd,
        highWater: sourceEnd + 1,
      });
      // The contract's result, as the local mode gives it: the same keys in the same order.
      expect(r.contract).toEqual({
        tenant_id: tenant,
        previous_tenant_id: sourceTenant,
        events: sourceEnd,
        seq: sourceEnd + 1,
        restore_count: 1,
        // The source's user and its connection: active before the import, disabled by it.
        principals_disabled: 2,
        slots: 0,
        removed: 0,
        pending_deletions: { executed: 0, carried: 0 },
        exported_at: "2026-11-21T09:30:00.000Z",
        not_imported: ["read_log", "credentials", "external_files"],
      });
      expect(Object.keys(r.contract)).toEqual([
        "tenant_id",
        "previous_tenant_id",
        "events",
        "seq",
        "principals_disabled",
        "slots",
        "removed",
        "pending_deletions",
        "exported_at",
        "not_imported",
        "restore_count",
      ]);
      const entry = await cp.tenant(tenant);
      // The staging database's name as 02 §5 gives it, spelled out rather than taken from the code.
      expect(entry?.ref).toMatchObject({
        database: `${databaseOf(tenant)}_${r.importId.toLowerCase()}`,
      });
      expect(entry?.ref).toMatchObject({
        database: expect.stringMatching(
          new RegExp(`^${databaseOf(tenant)}_im_[0-9a-hjkmnp-tv-z]{16}$`),
        ),
      });
      expect(entry?.staging).toBeUndefined();
      expect(discards).toContain(databaseOf(tenant));
      // Dropped for real: on PostgreSQL the server no longer has the database.
      expect(await testStorageExists(join(root, CELL, `${databaseOf(tenant)}.0`))).toBe(false);
      expect(await testStorageExists(dirOf(CELL, stagingDatabaseOf(tenant, r.importId)))).toBe(
        true,
      );
      await pool.closeAll();
      expect(await outcome(tenant)).toBe("complete");
    },
    DROP_T,
  );

  it(
    "holds the tenant from its first step: a use meanwhile is refused (importing), another import too (busy)",
    async () => {
      const { tenant, owner } = await newTenant();
      const pool = poolOf(cp);
      let release = () => {};
      const hold = new Promise<void>((r) => {
        release = r;
      });
      const running = imported(cp, pool, tenant, owner, bodyOf(file, hold));
      try {
        // Wait until the replay has started: the staging database is recorded (step ①).
        for (let i = 0; i < 200 && (await cp.tenant(tenant))?.staging === undefined; i++) {
          await new Promise((r) => setTimeout(r, 25));
        }
        expect((await cp.tenant(tenant))?.staging).toBeDefined();
        const code = (e: unknown) => (e instanceof TenantPoolError ? e.code : e);
        // Refused at once, not queued behind the import: a queued use would still be waiting.
        const waited = new Promise((r) => setTimeout(() => r("queued"), 2_000));
        expect(await Promise.race([pool.use(tenant, async () => "used").catch(code), waited])).toBe(
          "importing",
        );
        expect(await imported(cp, pool, tenant, owner).catch(code)).toBe("busy");
      } finally {
        // A failed check above must not leave the import held for the hooks after.
        release();
        await running;
      }
      expect(await pool.use(tenant, async () => "used")).toBe("used");
      await pool.closeAll();
    },
    T,
  );

  it(
    "holds the tenant through ⑥: a use between ③ and ④ is refused (importing), the staging database kept",
    async () => {
      const { tenant, owner } = await newTenant();
      const pool = poolOf(cp);
      // The import stopped as it takes the marker (④), ①–③ done.
      let atFour = () => {};
      const reached = new Promise<void>((r) => {
        atFour = r;
      });
      let release = () => {};
      const held = new Promise<void>((r) => {
        release = r;
      });
      const anchors = new Proxy(cp.anchors as AnchorStore, {
        get(t, k) {
          const v = Reflect.get(t, k);
          if (typeof v !== "function") return v;
          if (k !== "beginImport") return v.bind(t);
          return async (...args: unknown[]) => {
            atFour();
            await held;
            return (v as (...a: unknown[]) => unknown).apply(t, args);
          };
        },
      });
      const control = new Proxy(cp, {
        get(t, k) {
          if (k === "anchors") return anchors;
          const v = Reflect.get(t, k);
          return typeof v === "function" ? v.bind(t) : v;
        },
      }) as unknown as ServerControl;
      const running = importServerTenant({
        control,
        backend,
        pool,
        discardDatabase,
        tenant,
        user: owner,
        body: bodyOf(file),
        now: "2026-11-21T10:30:00.000Z" as never,
      });
      try {
        await reached;
        const staging = (await cp.tenant(tenant))?.staging;
        expect(staging).toBeDefined();
        const code = (e: unknown) => (e instanceof TenantPoolError ? e.code : e);
        expect(await pool.use(tenant, async () => "used").catch(code)).toBe("importing");
        expect((await cp.tenant(tenant))?.staging).toBe(staging);
        expect(discards).not.toContain(staging);
      } finally {
        release();
      }
      expect((await running).highWater).toBe(sourceEnd + 1);
      await pool.closeAll();
      expect(await outcome(tenant)).toBe("complete");
    },
    T,
  );

  it(
    "while a restore holds the tenant: busy, with the restore as its holder; the tenant still empty",
    async () => {
      const { tenant, owner } = await newTenant();
      const pool = poolOf(cp);
      let finish = () => {};
      let started = () => {};
      const isStarted = new Promise<void>((r) => {
        started = r;
      });
      const restore = pool.exclusive(
        tenant,
        async () => {
          started();
          await new Promise<void>((r) => {
            finish = r;
          });
        },
        { refuse: "restoring" },
      );
      await isStarted;
      const e = await imported(cp, pool, tenant, owner).catch((x: unknown) => x);
      expect(e).toMatchObject({ name: "TenantPoolError", code: "busy", holder: "restoring" });
      finish();
      await restore;
      await pool.closeAll();
      expect(await outcome(tenant)).toBe("empty");
    },
    T,
  );

  it(
    "of a file refused, the staging database's drop failing: still import_rejected, the drop told",
    async () => {
      const { tenant, owner } = await newTenant();
      const pool = poolOf(cp);
      const broken = [...file];
      broken[2] = (broken[2] as string).replace('"desk"', '"DESK"');
      const failures: string[] = [];
      let after: Promise<void> | undefined;
      const e = await importServerTenant({
        control: cp,
        backend,
        pool,
        discardDatabase: async (o) => {
          if (o.database !== o.tenantDatabase) throw new Error("PROBE drop failed");
          return discardDatabase(o);
        },
        onDiscardFailure: (_, database) => failures.push(database),
        onFailureDrops: (p) => {
          after = p;
        },
        tenant,
        user: owner,
        body: bodyOf(broken),
        now: "2026-11-21T10:30:00.000Z" as never,
      }).catch((x: unknown) => x);
      expect(e instanceof ImportRejected ? e.reason : e).toBe("checksum_mismatch");
      // The drop runs after the answer: it failed, that was told, and its promise resolved.
      await expect(after).resolves.toBeUndefined();
      expect(failures).toHaveLength(1);
      // Still recorded until a drop finishes.
      expect((await cp.tenant(tenant))?.staging).toBe(failures[0]);
      expect(failures[0]?.startsWith(`${databaseOf(tenant)}_im_`)).toBe(true);
      await pool.closeAll();
      // Still recorded, so the next opening drops it.
      expect(await outcome(tenant)).toBe("empty");
      expect(discards).toContain(failures[0]);
    },
    T,
  );

  it(
    "endImport committed but its answer lost: the staging database, the tenant's now, is not dropped",
    async () => {
      const { tenant, owner } = await newTenant();
      const anchors = new Proxy(cp.anchors as AnchorStore, {
        get(t, k) {
          const v = Reflect.get(t, k);
          if (typeof v !== "function") return v;
          if (k !== "endImport") return v.bind(t);
          return async (...args: unknown[]) => {
            await (v as (...a: unknown[]) => Promise<unknown>).apply(t, args);
            throw new Error("PROBE the answer was lost");
          };
        },
      });
      const control = new Proxy(cp, {
        get(t, k) {
          if (k === "anchors") return anchors;
          const v = Reflect.get(t, k);
          return typeof v === "function" ? v.bind(t) : v;
        },
      }) as unknown as ServerControl;
      const pool = poolOf(control);
      const failures: string[] = [];
      const e = await importServerTenant({
        control,
        backend,
        pool,
        discardDatabase,
        onDiscardFailure: (_, database) => failures.push(database),
        tenant,
        user: owner,
        body: bodyOf(file),
        now: "2026-11-21T10:30:00.000Z" as never,
      }).catch((x: unknown) => x);
      expect(String(e)).toContain("PROBE the answer was lost");
      const current = (await cp.tenant(tenant))?.ref;
      expect(current).not.toMatchObject({ database: databaseOf(tenant) });
      // No drop of it was even asked: the guard would have refused it and the refusal been told.
      expect(failures).toEqual([]);
      expect(discards).not.toContain((current as { database: string }).database);
      await pool.closeAll();
      expect(await outcome(tenant)).toBe("complete");
    },
    T,
  );

  it(
    "a reporter that throws does not replace the import's outcome: after ⑥ it stands, a refused file stays import_rejected",
    async () => {
      const throwing = () => {
        throw new Error("PROBE reporter threw");
      };
      const failingDrop: DiscardDatabase = async () => {
        throw new Error("PROBE drop failed");
      };
      // After ⑥: the replaced database's drop fails, its report throws; the import stands.
      const a = await newTenant();
      const pool = poolOf(cp);
      const r = await importServerTenant({
        control: cp,
        backend,
        pool,
        discardDatabase: failingDrop,
        onDiscardFailure: throwing,
        tenant: a.tenant,
        user: a.owner,
        body: bodyOf(file),
        now: "2026-11-21T10:30:00.000Z" as never,
      }).catch((x: unknown) => x);
      expect(r).toMatchObject({ highWater: sourceEnd + 1, restoreCount: 1 });
      await (r as { dropped: Promise<void> }).dropped;
      // A refused file: the staging database's drop fails, its report throws; still import_rejected.
      const b = await newTenant();
      const broken = [...file];
      broken[2] = (broken[2] as string).replace('"desk"', '"DESK"');
      let after: Promise<void> | undefined;
      const e = await importServerTenant({
        control: cp,
        backend,
        pool,
        discardDatabase: failingDrop,
        onDiscardFailure: throwing,
        onFailureDrops: (p) => {
          after = p;
        },
        tenant: b.tenant,
        user: b.owner,
        body: bodyOf(broken),
        now: "2026-11-21T10:30:00.000Z" as never,
      }).catch((x: unknown) => x);
      expect(e instanceof ImportRejected ? e.reason : e).toBe("checksum_mismatch");
      await expect(after).resolves.toBeUndefined();
      await pool.closeAll();
      expect(await outcome(a.tenant)).toBe("complete");
      expect(await outcome(b.tenant)).toBe("empty");
    },
    T,
  );

  it(
    "into a tenant not empty with a staging database still recorded: tenant_not_empty, the recorded one dropped and forgotten",
    async () => {
      const { tenant, owner } = await newTenant();
      const pool = poolOf(cp);
      await imported(cp, pool, tenant, owner);
      // A staging database left recorded (as a failed drop leaves the one a swap replaced).
      const left = `${databaseOf(tenant)}_im_0123456789abcdef`;
      await (
        await backend.open({ kind: "postgres", cell: CELL, database: left }, { create: true })
      ).close();
      await cp.setStaging(tenant, left);
      const e = await imported(cp, pool, tenant, owner).catch((x: unknown) => x);
      expect(e instanceof OpsError ? e.detail.reason : e).toBe("tenant_not_empty");
      expect(discards).toContain(left);
      expect((await cp.tenant(tenant))?.staging).toBeUndefined();
      await pool.closeAll();
      expect(await outcome(tenant)).toBe("complete");
    },
    T,
  );

  it(
    "into a tenant not empty: tenant_not_empty, no staging database made",
    async () => {
      const { tenant, owner } = await newTenant();
      const pool = poolOf(cp);
      await imported(cp, pool, tenant, owner);
      const before = await cp.tenant(tenant);
      const dropped = discards.length;
      const e = await imported(cp, pool, tenant, owner).catch((x: unknown) => x);
      expect(e instanceof OpsError ? e.detail.reason : e).toBe("tenant_not_empty");
      expect(await cp.tenant(tenant)).toEqual(before);
      // Refused before any staging database: none was made, so none was dropped.
      expect(discards.length).toBe(dropped);
      await pool.closeAll();
    },
    T,
  );

  it(
    "of a file refused: the staging database dropped and forgotten, the tenant still empty",
    async () => {
      const { tenant, owner } = await newTenant();
      const pool = poolOf(cp);
      const broken = [...file];
      broken[2] = (broken[2] as string).replace('"desk"', '"DESK"');
      const e = await imported(cp, pool, tenant, owner, bodyOf(broken)).catch((x: unknown) => x);
      expect(e instanceof ImportRejected ? e.reason : e).toBe("checksum_mismatch");
      expect(discards.filter((d) => d.startsWith(`${databaseOf(tenant)}_im_`))).toHaveLength(1);
      await pool.closeAll();
      expect(await outcome(tenant)).toBe("empty");
    },
    T,
  );
});

describe("the replaced database dropped after the answer, outside the exclusive", () => {
  /**
   * A drop of the database `tenant`'s import replaced held until `release` (the first one only),
   * then done as `then` says; other drops as usual.
   */
  function heldDrop(tenant: TenantId, then: "drop" | "fail" = "drop") {
    let release = () => {};
    const held = new Promise<void>((r) => {
      release = r;
    });
    let reached = () => {};
    const atDrop = new Promise<void>((r) => {
      reached = r;
    });
    let first = true;
    const drop: DiscardDatabase = async (o) => {
      if (o.database === databaseOf(tenant) && first) {
        first = false;
        reached();
        await held;
        if (then === "fail") throw new Error("PROBE the server went away mid-drop");
      }
      return discardDatabase(o);
    };
    return { drop, release, atDrop };
  }
  /** What `p` gives, or "still waiting" after 30 s. */
  const within = <V>(p: Promise<V>) =>
    Promise.race([p, new Promise<string>((r) => setTimeout(() => r("still waiting"), 30_000))]);

  it(
    "the import answers while the drop is still running, and the tenant serves meanwhile",
    async () => {
      const { tenant, owner } = await newTenant();
      const pool = poolOf(cp);
      const h = heldDrop(tenant);
      const r = await within(
        importServerTenant({
          control: cp,
          backend,
          pool,
          discardDatabase: h.drop,
          tenant,
          user: owner,
          body: bodyOf(file),
          now: "2026-11-21T10:30:00.000Z" as never,
        }),
      );
      // Answered with the drop held: the answer did not wait for it.
      expect(r).toMatchObject({ highWater: sourceEnd + 1, restoreCount: 1 });
      await h.atDrop;
      expect((await cp.tenant(tenant))?.staging).toBe(databaseOf(tenant));
      // The exclusive is released: a use is lent while the drop runs.
      expect(await pool.use(tenant, async () => "used")).toBe("used");
      h.release();
      await (r as { dropped: Promise<void> }).dropped;
      expect((await cp.tenant(tenant))?.staging).toBeUndefined();
      expect(discards).toContain(databaseOf(tenant));
      await pool.closeAll();
      expect(await outcome(tenant)).toBe("complete");
    },
    T,
  );

  it(
    "an opening dropping the same record meanwhile: both end, nothing told, the record forgotten",
    async () => {
      const { tenant, owner } = await newTenant();
      const pool = poolOf(cp);
      const h = heldDrop(tenant);
      const failures: string[] = [];
      const r = await importServerTenant({
        control: cp,
        backend,
        pool,
        discardDatabase: h.drop,
        onDiscardFailure: (_, database) => failures.push(database),
        tenant,
        user: owner,
        body: bodyOf(file),
        now: "2026-11-21T10:30:00.000Z" as never,
      });
      await h.atDrop;
      await pool.closeAll();
      // A new process's opening: no marker, the record there, dropped by the opening itself.
      expect(await outcome(tenant)).toBe("complete");
      h.release();
      await r.dropped;
      expect(failures).toEqual([]);
      expect((await cp.tenant(tenant))?.staging).toBeUndefined();
    },
    T,
  );

  it(
    "the service stopping while the drop runs: not waited for; the drop failing is told, the record kept, the next opening drops it",
    async () => {
      const { tenant, owner } = await newTenant();
      const pool = poolOf(cp);
      const h = heldDrop(tenant, "fail");
      const failures: string[] = [];
      const r = await importServerTenant({
        control: cp,
        backend,
        pool,
        discardDatabase: h.drop,
        onDiscardFailure: (_, database) => failures.push(database),
        tenant,
        user: owner,
        body: bodyOf(file),
        now: "2026-11-21T10:30:00.000Z" as never,
      });
      await h.atDrop;
      // The pool closes (the server stopping) with the drop in flight: it does not wait for it.
      expect(await within(pool.closeAll().then(() => "closed"))).toBe("closed");
      h.release();
      // The drop fails; that is told, and its promise still resolves (no unhandled rejection).
      await expect(r.dropped).resolves.toBeUndefined();
      expect(failures).toEqual([databaseOf(tenant)]);
      expect((await cp.tenant(tenant))?.staging).toBe(databaseOf(tenant));
      expect(await outcome(tenant)).toBe("complete");
      expect(discards).toContain(databaseOf(tenant));
    },
    T,
  );

  // Between the drop's read of the directory and the drop itself, the control database's connection
  // breaks and a restore, the lock had alone meanwhile, points the directory back at a database of
  // the replaced one's name (02-architecture §8 «Format versions, export, import and restore»). The drop is decided
  // again just before it, and not done.
  for (const how of ["the directory names it again", "the connection was replaced"] as const) {
    it(
      `${how} between the read and the drop: not dropped, told, the record kept`,
      async () => {
        const { tenant, owner } = await newTenant();
        let connection = 1;
        // The control plane as the server's: its connection can be replaced.
        const control = new Proxy(cp, {
          get(target, k) {
            if (k === "connection") return () => connection;
            const v = Reflect.get(target, k);
            return typeof v === "function" ? v.bind(target) : v;
          },
        }) as ServerControl;
        const pool = poolOf(control);
        const failures: string[] = [];
        let restored = false;
        const drop: DiscardDatabase = async (o) => {
          if (o.database === databaseOf(tenant) && !restored) {
            restored = true;
            // What a restore during a break leaves: the directory names the tenant's database
            // again (the swap undone), or at least the connection the read was on is gone.
            if (how === "the directory names it again") await cp.swapInStaging(tenant);
            else connection++;
          }
          return discardDatabase(o);
        };
        const r = await importServerTenant({
          control,
          backend,
          pool,
          discardDatabase: drop,
          onDiscardFailure: (_, database) => failures.push(database),
          tenant,
          user: owner,
          body: bodyOf(file),
          now: "2026-11-21T10:30:00.000Z" as never,
        });
        await expect(r.dropped).resolves.toBeUndefined();
        expect(restored).toBe(true);
        expect(failures).toEqual([databaseOf(tenant)]);
        expect(discards).not.toContain(databaseOf(tenant));
        const entry = await cp.tenant(tenant);
        if (how === "the directory names it again") {
          // The database the directory names is there, and is not dropped by anything.
          expect(entry?.ref).toMatchObject({ database: databaseOf(tenant) });
        } else {
          // Left for the next round, decided again on the connection that is current then.
          expect(entry?.staging).toBe(databaseOf(tenant));
        }
        await pool.closeAll();
      },
      T,
    );
  }
});

describe("a failed import's staging database dropped after the answer, outside the exclusive", () => {
  /**
   * Drops as usual, except the first drop `which` matches: held until its `release`, then done.
   * `reached` resolves when that drop has been asked for.
   */
  function holding(...which: ((database: string, tenantDatabase: string) => boolean)[]) {
    const held = which.map((match) => {
      let release = () => {};
      const gate = new Promise<void>((r) => {
        release = r;
      });
      let reach = () => {};
      const reached = new Promise<void>((r) => {
        reach = r;
      });
      return { match, gate, release, reach, reached, used: false };
    });
    /** Every drop asked, in order. */
    const asked: string[] = [];
    const drop: DiscardDatabase = async (o) => {
      asked.push(o.database);
      const h = held.find((x) => !x.used && x.match(o.database, o.tenantDatabase));
      if (h !== undefined) {
        h.used = true;
        h.reach();
        await h.gate;
      }
      return discardDatabase(o);
    };
    return { drop, held, asked };
  }
  const isStaging = (database: string, tenantDatabase: string) =>
    database.startsWith(`${tenantDatabase}_im_`);
  /** What `p` gives, or "still waiting" after 30 s. */
  const within = <V>(p: Promise<V>) =>
    Promise.race([p, new Promise<string>((r) => setTimeout(() => r("still waiting"), 30_000))]);
  /**
   * Resolves once the import reads the tenant's entry a second time with `left` recorded: the read
   * right before it drops a recorded left-over (`importHeld`), which it then asks for at once. A spy
   * on the control plane itself, so the drops under way it keeps are the same ones.
   */
  const readsLeft = (tenant: TenantId, left: string) => {
    let seen = () => {};
    const reached = new Promise<void>((r) => {
      seen = r;
    });
    const read = cp.tenant.bind(cp);
    let reads = 0;
    const spy = vi.spyOn(cp, "tenant").mockImplementation(async (id) => {
      const entry = await read(id);
      if (id === tenant && entry?.staging === left && ++reads === 2) seen();
      return entry;
    });
    return { reached, restore: () => spy.mockRestore() };
  };
  const reasonOf = (e: unknown) =>
    e instanceof ImportRejected ? e.reason : e instanceof OpsError ? e.detail.reason : e;
  const brokenFile = () => {
    const broken = [...file];
    broken[2] = (broken[2] as string).replace('"desk"', '"DESK"');
    return broken;
  };
  /** An import with `drop`; its error (or result), and the promise of the drops after a failure. */
  const tried = (
    control: ServerControl,
    pool: TenantPool,
    tenant: TenantId,
    user: UserId,
    drop: DiscardDatabase,
    body: AsyncIterable<Uint8Array>,
  ) => {
    let after: Promise<void> = Promise.resolve();
    const outcome = importServerTenant({
      control,
      backend,
      pool,
      discardDatabase: drop,
      onFailureDrops: (p) => {
        after = p;
      },
      tenant,
      user,
      body,
      now: "2026-11-21T10:30:00.000Z" as never,
    }).catch((x: unknown) => x);
    return { outcome, after: () => after };
  };

  it(
    "a file refused: refused while its staging database's drop is held, the record kept until the drop has finished",
    async () => {
      const { tenant, owner } = await newTenant();
      const pool = poolOf(cp);
      const h = holding(isStaging);
      const t = tried(cp, pool, tenant, owner, h.drop, bodyOf(brokenFile()));
      // Answered with the drop held: the refusal did not wait for it.
      expect(reasonOf(await within(t.outcome))).toBe("checksum_mismatch");
      await h.held[0]?.reached;
      const staging = (await cp.tenant(tenant))?.staging;
      expect(staging?.startsWith(`${databaseOf(tenant)}_im_`)).toBe(true);
      expect(discards).not.toContain(staging);
      h.held[0]?.release();
      await t.after();
      expect(discards).toContain(staging);
      expect((await cp.tenant(tenant))?.staging).toBeUndefined();
      await pool.closeAll();
      expect(await outcome(tenant)).toBe("empty");
    },
    T,
  );

  it(
    "a new import right after a refusal, its drop still held: the new one waits for that drop, then stands",
    async () => {
      const { tenant, owner } = await newTenant();
      const pool = poolOf(cp);
      // Held: the refused import's staging drop, and the new import's drop of the database it replaced.
      const h = holding(isStaging, (database, tenantDatabase) => database === tenantDatabase);
      const refused = tried(cp, pool, tenant, owner, h.drop, bodyOf(brokenFile()));
      expect(reasonOf(await within(refused.outcome))).toBe("checksum_mismatch");
      await h.held[0]?.reached;
      const old = (await cp.tenant(tenant))?.staging as string;
      // The new import meets the old record with its drop under way: it waits for that drop.
      const reading = readsLeft(tenant, old);
      const r = importServerTenant({
        control: cp,
        backend,
        pool,
        discardDatabase: h.drop,
        tenant,
        user: owner,
        body: bodyOf(file),
        now: "2026-11-21T10:30:00.000Z" as never,
      });
      let settled = false;
      void r.then(
        () => {
          settled = true;
        },
        () => {
          settled = true;
        },
      );
      await reading.reached;
      reading.restore();
      await new Promise((go) => setImmediate(go));
      // The held drop asked once (the refused import's), and the new import not answered.
      expect(h.asked.filter((d) => d === old)).toHaveLength(1);
      expect(settled).toBe(false);
      expect((await cp.tenant(tenant))?.staging).toBe(old);
      h.held[0]?.release();
      await refused.after();
      const done = await within(r);
      // The new import asked it again once that drop had ended: it waited for it, and did not leave it.
      expect(h.asked.filter((d) => d === old)).toHaveLength(2);
      expect(done).toMatchObject({ highWater: sourceEnd + 1, restoreCount: 1 });
      await h.held[1]?.reached;
      // The record names the database the swap replaced, its drop held.
      expect((await cp.tenant(tenant))?.staging).toBe(databaseOf(tenant));
      h.held[1]?.release();
      await (done as { dropped: Promise<void> }).dropped;
      expect((await cp.tenant(tenant))?.staging).toBeUndefined();
      expect(discards).toContain(old);
      await pool.closeAll();
      expect(await outcome(tenant)).toBe("complete");
    },
    T,
  );

  it(
    "a new import right after a refusal whose drop then fails: the new one drops that database itself; none is left unrecorded",
    async () => {
      const { tenant, owner } = await newTenant();
      const pool = poolOf(cp);
      let release = () => {};
      const gate = new Promise<void>((r) => {
        release = r;
      });
      let reach = () => {};
      const reached = new Promise<void>((r) => {
        reach = r;
      });
      let first = true;
      const asked: string[] = [];
      // The refused import's staging drop: held, then failing, as a server going away mid-drop.
      const drop: DiscardDatabase = async (o) => {
        if (first && isStaging(o.database, o.tenantDatabase)) {
          first = false;
          reach();
          await gate;
          throw new Error("PROBE the drop failed");
        }
        asked.push(o.database);
        return discardDatabase(o);
      };
      const failures: string[] = [];
      let after: Promise<void> = Promise.resolve();
      const e = await within(
        importServerTenant({
          control: cp,
          backend,
          pool,
          discardDatabase: drop,
          onDiscardFailure: (_, database) => failures.push(database),
          onFailureDrops: (p) => {
            after = p;
          },
          tenant,
          user: owner,
          body: bodyOf(brokenFile()),
          now: "2026-11-21T10:30:00.000Z" as never,
        }).catch((x: unknown) => x),
      );
      expect(reasonOf(e)).toBe("checksum_mismatch");
      await reached;
      const old = (await cp.tenant(tenant))?.staging as string;
      const reading = readsLeft(tenant, old);
      const r = importServerTenant({
        control: cp,
        backend,
        pool,
        discardDatabase: drop,
        tenant,
        user: owner,
        body: bodyOf(file),
        now: "2026-11-21T10:30:00.000Z" as never,
      });
      // It waits for the drop under way before its own: not answered, and no drop of it asked.
      let settled = false;
      void r.then(
        () => {
          settled = true;
        },
        () => {
          settled = true;
        },
      );
      await reading.reached;
      reading.restore();
      await new Promise((go) => setImmediate(go));
      expect(settled).toBe(false);
      expect(asked).not.toContain(old);
      release();
      await after;
      expect(failures).toEqual([old]);
      const done = await within(r);
      expect(done).toMatchObject({ highWater: sourceEnd + 1, restoreCount: 1 });
      await (done as { dropped: Promise<void> }).dropped;
      // The old staging database was dropped by the new import, not recorded over and lost.
      expect(asked).toContain(old);
      expect((await cp.tenant(tenant))?.staging).toBeUndefined();
      await pool.closeAll();
      expect(await outcome(tenant)).toBe("complete");
    },
    T,
  );

  it(
    "a tenant not empty, a staging database still recorded: refused while that database's drop is held",
    async () => {
      const { tenant, owner } = await newTenant();
      const pool = poolOf(cp);
      await imported(cp, pool, tenant, owner);
      const left = `${databaseOf(tenant)}_im_0123456789abcdef`;
      await (
        await backend.open({ kind: "postgres", cell: CELL, database: left }, { create: true })
      ).close();
      await cp.setStaging(tenant, left);
      const h = holding((database) => database === left);
      const t = tried(cp, pool, tenant, owner, h.drop, bodyOf(file));
      expect(reasonOf(await within(t.outcome))).toBe("tenant_not_empty");
      await h.held[0]?.reached;
      expect((await cp.tenant(tenant))?.staging).toBe(left);
      h.held[0]?.release();
      await t.after();
      expect((await cp.tenant(tenant))?.staging).toBeUndefined();
      expect(discards).toContain(left);
      await pool.closeAll();
      expect(await outcome(tenant)).toBe("complete");
    },
    T,
  );

  it(
    "④ refusing the marker: refused while the staging database's drop is held, the tenant still empty",
    async () => {
      const { tenant, owner } = await newTenant();
      // ④ refuses as it does when the tenant is no longer empty: no marker set.
      const anchors = new Proxy(cp.anchors as AnchorStore, {
        get(t, k) {
          const v = Reflect.get(t, k);
          if (typeof v !== "function") return v;
          if (k !== "beginImport") return v.bind(t);
          return async () => {
            throw new OpsError("invalid_argument", "the tenant is not empty", {
              reason: "tenant_not_empty",
            });
          };
        },
      });
      const control = new Proxy(cp, {
        get(t, k) {
          if (k === "anchors") return anchors;
          const v = Reflect.get(t, k);
          return typeof v === "function" ? v.bind(t) : v;
        },
      }) as unknown as ServerControl;
      const pool = poolOf(control);
      const h = holding(isStaging);
      const t = tried(control, pool, tenant, owner, h.drop, bodyOf(file));
      expect(reasonOf(await within(t.outcome))).toBe("tenant_not_empty");
      await h.held[0]?.reached;
      const staging = (await cp.tenant(tenant))?.staging;
      expect(staging?.startsWith(`${databaseOf(tenant)}_im_`)).toBe(true);
      h.held[0]?.release();
      await t.after();
      expect((await cp.tenant(tenant))?.staging).toBeUndefined();
      expect(discards).toContain(staging);
      await pool.closeAll();
      expect(await outcome(tenant)).toBe("empty");
    },
    T,
  );
});

describe("a drop of a staging database already under way", () => {
  /** A drop of `database` held until `release`, then done or failed; others as usual. */
  function heldOnce(database: () => string, then: "drop" | "fail" = "drop") {
    let release = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let reach = () => {};
    const reached = new Promise<void>((r) => {
      reach = r;
    });
    let first = true;
    const calls: string[] = [];
    const drop: DiscardDatabase = async (o) => {
      calls.push(o.database);
      if (first && o.database === database()) {
        first = false;
        reach();
        await gate;
        if (then === "fail") throw new Error("PROBE the drop failed");
      }
      return discardDatabase(o);
    };
    return { drop, release, reached, calls };
  }
  /** What `p` gives, or "still waiting" after 10 s. */
  const within = <V>(p: Promise<V>) =>
    Promise.race([p, new Promise<string>((r) => setTimeout(() => r("still waiting"), 10_000))]);
  /** A tenant with a staging database recorded, as an import's failure leaves it. */
  async function recorded() {
    const { tenant } = await newTenant();
    const staging = `${databaseOf(tenant)}_im_0123456789abcdef`;
    await (
      await backend.open({ kind: "postgres", cell: CELL, database: staging }, { create: true })
    ).close();
    await cp.setStaging(tenant, staging);
    return { tenant, staging };
  }

  it(
    "an opening's discard with inFlight leave: returns at once, asks no drop; the drop under way forgets the record",
    async () => {
      const { tenant, staging } = await recorded();
      const h = heldOnce(() => staging);
      const running = stagingDiscarder({ control: cp, discardDatabase: h.drop, inFlight: "wait" })(
        tenant,
        staging,
      );
      await h.reached;
      const leave = stagingDiscarder({ control: cp, discardDatabase: h.drop, inFlight: "leave" });
      expect(await within(leave(tenant, staging).then(() => "returned"))).toBe("returned");
      expect(h.calls).toEqual([staging]);
      expect((await cp.tenant(tenant))?.staging).toBe(staging);
      h.release();
      await running;
      expect((await cp.tenant(tenant))?.staging).toBeUndefined();
    },
    T,
  );

  it(
    "with inFlight wait, it waits for the drop under way, then drops again: that drop failing still leaves the database dropped and forgotten",
    async () => {
      const { tenant, staging } = await recorded();
      const h = heldOnce(() => staging, "fail");
      const running = stagingDiscarder({ control: cp, discardDatabase: h.drop, inFlight: "wait" })(
        tenant,
        staging,
      );
      await h.reached;
      let done = false;
      const waiting = stagingDiscarder({ control: cp, discardDatabase: h.drop, inFlight: "wait" })(
        tenant,
        staging,
      ).then(() => {
        done = true;
      });
      await new Promise((r) => setTimeout(r, 200));
      // Not before the drop under way has ended.
      expect(done).toBe(false);
      expect(h.calls).toEqual([staging]);
      h.release();
      await expect(running).rejects.toThrow("PROBE the drop failed");
      await waiting;
      expect(h.calls).toEqual([staging, staging]);
      expect((await cp.tenant(tenant))?.staging).toBeUndefined();
    },
    T,
  );

  it(
    "an after-answer drop meeting a drop of the same database under way: settles only once that drop has ended, and a failure is told to this import",
    async () => {
      const { tenant, owner } = await newTenant();
      const pool = poolOf(cp);
      await imported(cp, pool, tenant, owner);
      // A left-over recorded, its drop under way (an opening's, held) when the import is refused.
      const left = `${databaseOf(tenant)}_im_0123456789abcdef`;
      await (
        await backend.open({ kind: "postgres", cell: CELL, database: left }, { create: true })
      ).close();
      await cp.setStaging(tenant, left);
      let release = () => {};
      const gate = new Promise<void>((r) => {
        release = r;
      });
      let reach = () => {};
      const reached = new Promise<void>((r) => {
        reach = r;
      });
      const asked: string[] = [];
      // Every drop of it fails (the server went away); the first is held.
      const drop: DiscardDatabase = async (o) => {
        asked.push(o.database);
        if (o.database !== left) return discardDatabase(o);
        if (asked.filter((d) => d === left).length === 1) {
          reach();
          await gate;
        }
        throw new Error("PROBE the drop failed");
      };
      const under = stagingDiscarder({ control: cp, discardDatabase: drop, inFlight: "leave" })(
        tenant,
        left,
      ).catch(() => {});
      await reached;
      const failures: string[] = [];
      let after: Promise<void> = Promise.resolve();
      const e = await within(
        importServerTenant({
          control: cp,
          backend,
          pool,
          discardDatabase: drop,
          onDiscardFailure: (_, database) => failures.push(database),
          onFailureDrops: (p) => {
            after = p;
          },
          tenant,
          user: owner,
          body: bodyOf(file),
          now: "2026-11-21T10:30:00.000Z" as never,
        }).catch((x: unknown) => x),
      );
      expect(e instanceof OpsError ? e.detail.reason : e).toBe("tenant_not_empty");
      let settled = false;
      void after.then(() => {
        settled = true;
      });
      await new Promise((go) => setImmediate(go));
      // The drop under way is held: the import's own is not done yet.
      expect(settled).toBe(false);
      expect(asked.filter((d) => d === left)).toHaveLength(1);
      release();
      await under;
      await after;
      // It dropped once more itself, failed, and this import was told; the record stays.
      expect(asked.filter((d) => d === left)).toHaveLength(2);
      expect(failures).toEqual([left]);
      expect((await cp.tenant(tenant))?.staging).toBe(left);
      await pool.closeAll();
    },
    T,
  );

  it(
    "a host's onFailureDrops that throws: the import's own refusal is what is thrown",
    async () => {
      const { tenant, owner } = await newTenant();
      const pool = poolOf(cp);
      const broken = [...file];
      broken[2] = (broken[2] as string).replace('"desk"', '"DESK"');
      let after: Promise<void> | undefined;
      const e = await importServerTenant({
        control: cp,
        backend,
        pool,
        discardDatabase,
        onFailureDrops: (p) => {
          after = p;
          throw new Error("PROBE the host's callback threw");
        },
        tenant,
        user: owner,
        body: bodyOf(broken),
        now: "2026-11-21T10:30:00.000Z" as never,
      }).catch((x: unknown) => x);
      expect(e instanceof ImportRejected ? e.reason : e).toBe("checksum_mismatch");
      await after;
      expect((await cp.tenant(tenant))?.staging).toBeUndefined();
      await pool.closeAll();
    },
    T,
  );
});

describe("killed after each step, the tenant opened again (§11)", () => {
  const again = async (tenant: TenantId, owner: UserId) => {
    const pool = poolOf(cp);
    await imported(cp, pool, tenant, owner);
    await pool.closeAll();
    expect(await outcome(tenant)).toBe("complete");
  };

  it(
    "after ③ (killed taking the marker): the staging database is dropped on opening; empty; imports again",
    async () => {
      const { tenant, owner } = await newTenant();
      await killedAt("beginImport", tenant, owner);
      expect((await cp.tenant(tenant))?.staging).toBeDefined();
      expect((await cp.anchors.read(tenant)).importInProgress).toBeUndefined();
      expect(await outcome(tenant)).toBe("empty");
      await again(tenant, owner);
    },
    T,
  );

  it(
    "after ③, imported again without opening first: the next import drops the staging database left",
    async () => {
      const { tenant, owner } = await newTenant();
      realDrops.add(tenant);
      await killedAt("beginImport", tenant, owner);
      const left = (await cp.tenant(tenant))?.staging;
      expect(left).toBeDefined();
      // An exclusive does not open the tenant: only the import itself sees what was left.
      const pool = poolOf(cp);
      await imported(cp, pool, tenant, owner);
      await pool.closeAll();
      expect(discards).toContain(left);
      // Dropped for real: on PostgreSQL the server no longer has the database.
      expect(await testStorageExists(join(root, CELL, `${left}.0`))).toBe(false);
      expect(await outcome(tenant)).toBe("complete");
    },
    DROP_T,
  );

  it(
    "a failure after ④ with the control plane up (the swap refused): the staging database kept for the re-entry",
    async () => {
      const { tenant, owner } = await newTenant();
      // Only the swap fails, once; the directory and the anchors still answer.
      const control = new Proxy(cp, {
        get(t, k) {
          const v = Reflect.get(t, k);
          if (typeof v !== "function") return v;
          if (k !== "swapInStaging") return v.bind(t);
          return async () => {
            throw new Error("PROBE swap refused");
          };
        },
      }) as unknown as ServerControl;
      const pool = poolOf(control);
      const e = await importServerTenant({
        control,
        backend,
        pool,
        discardDatabase,
        tenant,
        user: owner,
        body: bodyOf(file),
        now: "2026-11-21T10:30:00.000Z" as never,
      }).catch((x: unknown) => x);
      expect(String(e)).toContain("PROBE swap refused");
      await pool.closeAll();
      expect((await cp.anchors.read(tenant)).importInProgress).toBeDefined();
      const staging = (await cp.tenant(tenant))?.staging;
      expect(staging).toBeDefined();
      expect(discards).not.toContain(staging);
      // Opening rolls it back: the staging database dropped then, the tenant empty.
      expect(await outcome(tenant)).toBe("empty");
      expect(discards).toContain(staging);
    },
    T,
  );

  it(
    "after ④ (killed swapping): rolled back on opening; empty; imports again",
    async () => {
      const { tenant, owner } = await newTenant();
      await killedAt("swapInStaging", tenant, owner);
      expect((await cp.anchors.read(tenant)).importInProgress).toBeDefined();
      // From ④ on the staging database is the re-entry's: kept until the tenant opens again.
      const staging = (await cp.tenant(tenant))?.staging;
      expect(staging).toBeDefined();
      expect(discards).not.toContain(staging);
      expect(await outcome(tenant)).toBe("empty");
      await again(tenant, owner);
    },
    T,
  );

  it(
    "after ⑤ (killed rebuilding the anchor): finished on opening; complete",
    async () => {
      const { tenant, owner } = await newTenant();
      await killedAt("endImport", tenant, owner);
      const a = await cp.anchors.read(tenant);
      expect(a.importInProgress).toBeDefined();
      expect((await cp.tenant(tenant))?.ref).not.toMatchObject({ database: databaseOf(tenant) });
      // The swap recorded the database it replaced; the opening that finishes the import drops it.
      expect((await cp.tenant(tenant))?.staging).toBe(databaseOf(tenant));
      expect(discards).not.toContain(databaseOf(tenant));
      expect(await outcome(tenant)).toBe("complete");
      expect(discards).toContain(databaseOf(tenant));
    },
    T,
  );

  it(
    "after ⑥, the replaced database not dropped: reported; the import stands",
    async () => {
      const { tenant, owner } = await newTenant();
      const pool = poolOf(cp);
      const failures: string[] = [];
      const r = await importServerTenant({
        control: cp,
        backend,
        pool,
        discardDatabase: async (o) => {
          if (o.database === databaseOf(tenant)) throw new Error("PROBE drop failed");
          return discardDatabase(o);
        },
        onDiscardFailure: (_, database) => failures.push(database),
        tenant,
        user: owner,
        body: bodyOf(file),
        now: "2026-11-21T10:30:00.000Z" as never,
      });
      await r.dropped;
      expect(failures).toEqual([databaseOf(tenant)]);
      await pool.closeAll();
      // Still recorded, so not lost: the next opening drops it (no marker) and forgets it.
      expect((await cp.tenant(tenant))?.staging).toBe(databaseOf(tenant));
      expect(discards).not.toContain(databaseOf(tenant));
      expect(await outcome(tenant)).toBe("complete");
      expect(discards).toContain(databaseOf(tenant));
    },
    T,
  );

  it(
    "a failure after ④ (the swap refused), retried with no opening between: rolled back, then imported",
    async () => {
      const { tenant, owner } = await newTenant();
      const control = new Proxy(cp, {
        get(t, k) {
          const v = Reflect.get(t, k);
          if (typeof v !== "function") return v;
          if (k !== "swapInStaging") return v.bind(t);
          return async () => {
            throw new Error("PROBE swap refused");
          };
        },
      }) as unknown as ServerControl;
      const first = poolOf(control);
      const e = await importServerTenant({
        control,
        backend,
        pool: first,
        discardDatabase,
        tenant,
        user: owner,
        body: bodyOf(file),
        now: "2026-11-21T10:30:00.000Z" as never,
      }).catch((x: unknown) => x);
      expect(String(e)).toContain("PROBE swap refused");
      await first.closeAll();
      const staging = (await cp.tenant(tenant))?.staging;
      expect((await cp.anchors.read(tenant)).importInProgress).toBeDefined();
      // The client retries: nothing opened the tenant meanwhile.
      const pool = poolOf(cp);
      const r = await imported(cp, pool, tenant, owner);
      expect(r.highWater).toBe(sourceEnd + 1);
      expect(discards).toContain(staging);
      await pool.closeAll();
      expect(await outcome(tenant)).toBe("complete");
    },
    T,
  );

  it(
    "killed after ⑤, retried with no opening between: the import finished by the retry, which is tenant_not_empty",
    async () => {
      const { tenant, owner } = await newTenant();
      await killedAt("endImport", tenant, owner);
      expect((await cp.anchors.read(tenant)).importInProgress).toBeDefined();
      const pool = poolOf(cp);
      const e = await imported(cp, pool, tenant, owner).catch((x: unknown) => x);
      expect(e instanceof OpsError ? e.detail.reason : e).toBe("tenant_not_empty");
      // Finished, not merely refused: the marker cleared and the anchor rebuilt from the log.
      const a = await cp.anchors.read(tenant);
      expect({
        marker: a.importInProgress,
        highWater: a.highWater,
        restoreCount: a.restoreCount,
      }).toEqual({ marker: undefined, highWater: sourceEnd + 1, restoreCount: 1 });
      expect(discards).toContain(databaseOf(tenant));
      await pool.closeAll();
      expect(await outcome(tenant)).toBe("complete");
    },
    T,
  );

  it(
    "a roll back killed after dropping the staging database, before clearing the marker: it runs again",
    async () => {
      const { tenant, owner } = await newTenant();
      await killedAt("swapInStaging", tenant, owner);
      // The first opening dies after dropping the staging database (taking the marker off fails).
      const d = dying("abortImport");
      const pool = poolOf(d.control, discardDatabase);
      await pool.use(tenant, async () => "used").catch(() => {});
      await pool.closeAll().catch(() => {});
      expect((await cp.anchors.read(tenant)).importInProgress).toBeDefined();
      expect(await outcome(tenant)).toBe("empty");
      await again(tenant, owner);
    },
    T,
  );
});

/** The OAuth client and PKCE pair of the cross-process redemption (RFC 7636's example pair). */
const EXT = "https://saveslot.example";
const OAUTH_CLIENT: OAuthClient = {
  id: "https://client.example/oauth/client.json",
  name: "Example Agent",
  host: "client.example",
  redirectUris: ["https://client.example/callback"],
  builtIn: false,
};
const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

// Across processes (02-architecture §8 «Format versions, export, import and restore», the import's hold): each process
// a pool of its own over a connection of its own to the control database, with its import holders
// (./import-holders.ts). On PostgreSQL only: PGlite has one connection to a database, one session.
describe.runIf(TEST_BACKEND === "postgres")("an import across processes", () => {
  const controlDir = join(root, "control");
  const open: { close(): Promise<void> }[] = [];
  const mine: TenantPool[] = [];
  /** A case's pause points still shut: opened before its processes close, so that none waits on. */
  const pausedAt: (() => void)[] = [];
  // Each case's processes closed when it ends, the pools first, while their control connections
  // are there to take their high water: a case holds its connections only while it runs, so that
  // the block does not add up to the PostgreSQL's connection limit beside the other test files.
  afterEach(async () => {
    for (const go of pausedAt.splice(0)) go();
    for (const p of mine.splice(0)) await p.closeAll().catch(() => {});
    for (const c of open.splice(0)) await c.close().catch(() => {});
  }, T);

  /** A process: its control connection, control plane, holders and pool. */
  async function processOf(
    onCloseFailure: TenantPoolOptions["onCloseFailure"] = () => {},
    /** The process's control plane as it is given, for a case to stop it or fail it at a step. */
    wrap: (c: ServerControlPlane) => ServerControlPlane = (c) => c,
    /** Run after each write on a holder connection of the process commits, for a case to stop there. */
    afterHolderWrite?: () => Promise<void>,
    /** Run before each write on a holder connection of the process, for a case to stop there. */
    beforeHolderWrite?: () => Promise<void>,
  ) {
    const conn = await secondConnection(controlDir);
    open.push(conn);
    const control = wrap(await openControlPlane(conn));
    /** The process's holder connections: open now, and the most open at once. */
    const live = { now: 0, peak: 0 };
    const holders = controlImportHolders({
      db: conn,
      open: async () => {
        const c = await secondConnection(controlDir);
        open.push(c);
        live.now++;
        live.peak = Math.max(live.peak, live.now);
        let closed = false;
        return {
          read: (fn) => c.read(fn),
          write: async (fn) => {
            await beforeHolderWrite?.();
            const r = await c.write(fn);
            await afterHolderWrite?.();
            return r;
          },
          close: async () => {
            if (!closed) {
              closed = true;
              live.now--;
            }
            await c.close();
          },
          onLost: (l) => c.onLost(l),
        };
      },
    });
    const pool = new TenantPool({
      control,
      backend,
      idleMs: 60_000,
      now: () => NOW,
      discardStaging: stagingDiscarder({ control, discardDatabase, inFlight: "leave" }),
      discardScratch: async () => {},
      holders,
      onCloseFailure,
    });
    mine.push(pool);
    return { control, holders, pool, live };
  }

  /** The control plane with its own and its anchors' methods named in `own`, `anchors` wrapped. */
  function proxied(
    c: ServerControlPlane,
    own: Record<string, (real: (...a: unknown[]) => Promise<unknown>) => unknown>,
    anchors: Record<string, (real: (...a: unknown[]) => Promise<unknown>) => unknown> = {},
  ): ServerControlPlane {
    const bound = (t: object, k: string | symbol) => {
      const v = Reflect.get(t, k);
      return typeof v === "function" ? v.bind(t) : v;
    };
    const a = new Proxy(c.anchors, {
      get: (t, k) => (typeof k === "string" && anchors[k] ? anchors[k](bound(t, k)) : bound(t, k)),
    });
    return new Proxy(c, {
      get: (t, k) =>
        k === "anchors" ? a : typeof k === "string" && own[k] ? own[k](bound(t, k)) : bound(t, k),
    });
  }

  /**
   * Ends the session holding the tenant's holder lock, and only it: the holder's connection gone
   * while its process lives on (a network break, `idle_session_timeout`, a termination).
   */
  async function killHolder(tenant: TenantId): Promise<void> {
    const k = BigInt.asUintN(64, holderLockKey(tenant));
    const parts = [(k >> 32n).toString(), (k & 0xffff_ffffn).toString()];
    const admin = await secondConnection(controlDir);
    try {
      const r = await admin.write((tx) =>
        tx.query<{ n: number }>(
          `SELECT count(pg_terminate_backend(pid))::int4 AS n FROM pg_locks
           WHERE locktype = 'advisory' AND granted AND classid = $1::oid AND objid = $2::oid
             AND objsubid = 1`,
          parts,
        ),
      );
      expect(r.rows[0]?.n).toBe(1);
      for (let i = 0; i < 500; i++) {
        const s = await admin.read((tx) =>
          tx.query<{ n: number }>(
            `SELECT count(*)::int4 AS n FROM pg_locks
             WHERE locktype = 'advisory' AND classid = $1::oid AND objid = $2::oid AND objsubid = 1`,
            parts,
          ),
        );
        if (s.rows[0]?.n === 0) return;
        await new Promise((res) => setTimeout(res, 10));
      }
      throw new Error("the holder's lock never went");
    } finally {
      await admin.close();
    }
  }

  /** Whether the tenant's current database takes a write, written directly (no pool). */
  async function writable(tenant: TenantId): Promise<boolean | string> {
    const e = await entryOf(tenant);
    const s = await backend.open((e as NonNullable<typeof e>).ref, {});
    try {
      await s.write(async () => {});
      return true;
    } catch (x) {
      return String((x as { code?: unknown }).code ?? x);
    } finally {
      await s.close();
    }
  }

  const importing = { name: "TenantPoolError", code: "importing" };
  const entryOf = (tenant: TenantId) => cp.tenant(tenant);
  const tailOf = (pool: TenantPool, tenant: TenantId) =>
    pool.use(tenant, (t) => t.store.read((tx) => readTail(tx)));
  /** A write of the tenant through a pool: a connection's registration, as any write. */
  const writeThrough = (pool: TenantPool, tenant: TenantId, n: number) =>
    pool.use(tenant, (t) =>
      t.store.write((tx) =>
        appendOperation(tx, {
          actor: t.owner,
          now: NOW as never,
          events: [
            {
              type: "principal.registered",
              blocks: {
                ctx: { now: NOW, ruleset_version: 1 },
                principal: {
                  principal: `ci_${String(n).padStart(26, "7")}`,
                  kind: "connection",
                  scopes: ["saveslot.read"],
                  via: "token",
                },
                name: { name: `w${n}` },
              },
            } as never,
          ],
        }),
      ),
    );

  it(
    "into a tenant frozen by a whole tenant's deletion: refused (tenant_deleting), no mark left, nothing imported",
    async () => {
      const b = await processOf();
      const { tenant, owner } = await newTenant();
      const tail = (await tailOf(b.pool, tenant))?.seq;
      await controlStore.write((tx) =>
        tx.query(
          `UPDATE tenants SET state = 'deleting', deletion = 'td_${"F".repeat(26)}',
             deletion_started_at = $2, deletion_due_at = $2, deletion_prior = 'active' WHERE id = $1`,
          [tenant, NOW],
        ),
      );
      try {
        await expect(
          importServerTenant({
            control: b.control,
            backend,
            pool: b.pool,
            discardDatabase,
            tenant,
            user: owner,
            body: bodyOf(file),
            now: "2026-11-21T10:30:00.000Z" as never,
            holders: b.holders,
          }),
        ).rejects.toMatchObject({ code: "tenant_deleting" });
        expect((await entryOf(tenant))?.importHolder).toBeUndefined();
      } finally {
        await controlStore.write((tx) =>
          tx.query(
            `UPDATE tenants SET state = 'active', deletion = NULL, deletion_started_at = NULL,
               deletion_due_at = NULL, deletion_prior = NULL WHERE id = $1`,
            [tenant],
          ),
        );
      }
      expect((await tailOf(b.pool, tenant))?.seq).toBe(tail);
    },
    T,
  );

  it(
    "while one process imports, another's use is refused (importing) and its import is busy; then it reads what was imported",
    async () => {
      const a = await processOf();
      const b = await processOf();
      const { tenant, owner } = await newTenant();
      let go!: () => void;
      const hold = new Promise<void>((r) => {
        go = r;
      });
      const running = importServerTenant({
        control: a.control,
        backend,
        pool: a.pool,
        discardDatabase,
        tenant,
        user: owner,
        body: bodyOf(file, hold),
        now: "2026-11-21T10:30:00.000Z" as never,
        holders: a.holders,
      });
      try {
        for (let i = 0; (await entryOf(tenant))?.importHolder === undefined; i++) {
          if (i > 500) throw new Error("the import never wrote its mark");
          await new Promise((r) => setTimeout(r, 10));
        }
        await expect(tailOf(b.pool, tenant)).rejects.toMatchObject(importing);
        await expect(
          importServerTenant({
            control: b.control,
            backend,
            pool: b.pool,
            discardDatabase,
            tenant,
            user: owner,
            body: bodyOf(file),
            now: "2026-11-21T10:31:00.000Z" as never,
            holders: b.holders,
          }),
        ).rejects.toMatchObject({ code: "busy", holder: "importing" });
      } finally {
        go();
      }
      await (await running).dropped;
      expect((await entryOf(tenant))?.importHolder).toBeUndefined();
      expect((await tailOf(b.pool, tenant))?.seq).toBe(sourceEnd + 1);
    },
    T,
  );

  it(
    "OAuth's code redemption in another process while one imports: refused (importing), nothing written to the old database or the staging one; after it, a redemption issues",
    async () => {
      await initOAuthTables(controlStore);
      const a = await processOf();
      const b = await processOf();
      const { tenant, owner } = await newTenant();
      const conn = await secondConnection(controlDir);
      open.push(conn);
      const deps: OAuthDeps = {
        store: await openOAuthStore(conn),
        control: b.control,
        identity: {
          issueUserSession: async () => {
            throw new Error("no user session here");
          },
          userState: async () => "active",
        },
        pool: { use: (t, fn) => b.pool.use(t, fn) },
        fetchClient: async () => {
          throw new Error("no client document fetched here");
        },
        external: EXT,
        windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
        clientFetches: new ClientFetchLimits(),
      };
      const NAME = "Laptop · Example Agent";
      const code = () =>
        issueCode(deps, {
          client: OAUTH_CLIENT,
          redirectUri: OAUTH_CLIENT.redirectUris[0] as string,
          codeChallenge: CHALLENGE,
          resource: EXT,
          user: owner,
          login: "login-1",
          tenant,
          scopes: ["saveslot.read"],
          name: NAME,
          range: "all",
          now: NOW,
        });
      const redeem = async (c: string) =>
        redeemCode(
          deps,
          new URLSearchParams({
            grant_type: "authorization_code",
            code: c,
            code_verifier: VERIFIER,
            client_id: OAUTH_CLIENT.id,
            redirect_uri: OAUTH_CLIENT.redirectUris[0] as string,
          }),
          NOW,
        );
      const old = await entryOf(tenant);
      let go!: () => void;
      const hold = new Promise<void>((r) => {
        go = r;
      });
      const running = importServerTenant({
        control: a.control,
        backend,
        pool: a.pool,
        discardDatabase,
        tenant,
        user: owner,
        body: bodyOf(file, hold),
        now: "2026-11-21T10:30:00.000Z" as never,
        holders: a.holders,
      });
      let staging: string | undefined;
      try {
        for (let i = 0; (await entryOf(tenant))?.staging === undefined; i++) {
          if (i > 500) throw new Error("the import never made its staging database");
          await new Promise((r) => setTimeout(r, 10));
        }
        staging = (await entryOf(tenant))?.staging;
        await expect(redeem(await code())).rejects.toMatchObject(importing);
        // Nothing of it in either database: the old one holds its genesis only, the staging one
        // no connection of that name.
        const oldStore = await backend.open((old as NonNullable<typeof old>).ref, {});
        // Named in the directory before it is made: opened once it is there.
        let stagingStore: TenantStore | undefined;
        for (let i = 0; stagingStore === undefined; i++) {
          stagingStore = await backend
            .open({ kind: "postgres", cell: CELL, database: staging as string }, {})
            .catch((e: unknown) => {
              if (i > 500) throw e;
              return new Promise<undefined>((r) => setTimeout(() => r(undefined), 10));
            });
        }
        try {
          expect((await oldStore.read((tx) => readTail(tx)))?.seq).toBe(1);
          expect(await connectionNameTaken(oldStore, NAME)).toBe(false);
          expect(await connectionNameTaken(stagingStore, NAME)).toBe(false);
        } finally {
          await oldStore.close();
          await stagingStore.close();
        }
      } finally {
        go();
      }
      await (await running).dropped;
      const issued = await redeem(await code());
      expect(issued.access_token).toMatch(/^slt_/);
      expect(await b.pool.use(tenant, (t) => connectionNameTaken(t.store, NAME))).toBe(true);
    },
    T,
  );

  it(
    "an import whose process ended before ④: the next use in another process drops its staging database, clears the mark, and serves",
    async () => {
      const a = await processOf();
      const b = await processOf();
      const { tenant } = await newTenant();
      const hold = await a.holders.take(tenant);
      if (hold === undefined) throw new Error("no hold");
      const ended = newImportId();
      await hold.mark(ended);
      const staging = stagingDatabaseOf(tenant, ended);
      await a.control.setStaging(tenant, staging);
      await (
        await backend.open({ kind: "postgres", cell: CELL, database: staging }, { create: true })
      ).close();
      // The process ends: its connection, and the lock with it, gone; the mark stays.
      await hold.release();
      expect((await entryOf(tenant))?.importHolder).toBe(ended);
      await writeThrough(b.pool, tenant, 1);
      const after = await entryOf(tenant);
      expect(after?.importHolder).toBeUndefined();
      expect(after?.staging).toBeUndefined();
      expect(discards).toContain(staging);
    },
    T,
  );

  it(
    "one that ended after ④, sealed and marked, before ⑤: the finder lifts the seal, clears the anchor's marker and then the mark; writes go on",
    async () => {
      const a = await processOf();
      const b = await processOf();
      const { tenant } = await newTenant();
      const importId = newImportId();
      const hold = await a.holders.take(tenant);
      if (hold === undefined) throw new Error("no hold");
      await hold.mark(importId);
      const entry = await entryOf(tenant);
      const staging = stagingDatabaseOf(tenant, importId);
      await a.control.setStaging(tenant, staging);
      await (
        await backend.open({ kind: "postgres", cell: CELL, database: staging }, { create: true })
      ).close();
      await a.control.anchors.beginImport(tenant, importId);
      const target = await backend.open((entry as NonNullable<typeof entry>).ref, {});
      try {
        expect(await target.seal?.(importId)).toBe("sealed");
        // Sealed: a write of any process is refused.
        await expect(writeThrough(b.pool, tenant, 2)).rejects.toBeDefined();
      } finally {
        await target.close();
      }
      await hold.release();
      await writeThrough(b.pool, tenant, 3);
      const after = await entryOf(tenant);
      expect(after?.importHolder).toBeUndefined();
      expect(after?.staging).toBeUndefined();
      expect((await cp.anchors.read(tenant)).importInProgress).toBeUndefined();
    },
    T,
  );

  it(
    "a process that had the tenant open before another's import closes the replaced database without pushing the high water from it",
    async () => {
      // Defensive only, and said so: the replaced database is sealed with its genesis alone, and
      // the anchor's high water only rises, so pushing it from that database's end could not move
      // it either. What this case holds is that closing it fails nothing and leaves the anchor as
      // the import did.
      const a = await processOf();
      const failures: string[] = [];
      const b = await processOf((_t, what) => failures.push(what));
      const { tenant, owner } = await newTenant();
      expect((await tailOf(b.pool, tenant))?.seq).toBe(1);
      const r = await importServerTenant({
        control: a.control,
        backend,
        pool: a.pool,
        discardDatabase,
        tenant,
        user: owner,
        body: bodyOf(file),
        now: "2026-11-21T10:30:00.000Z" as never,
        holders: a.holders,
      });
      await r.dropped;
      const before = await cp.anchors.read(tenant);
      // B's storage is the replaced database's: closed, and told nothing went wrong.
      await b.pool.closeAll();
      expect(failures).toEqual([]);
      expect(await cp.anchors.read(tenant)).toEqual(before);
    },
    T,
  );

  it(
    "the holder's connection gone while its process lives, after ④'s marker: another process rolls the import back; the import then stops, sealing nothing; the tenant takes writes",
    async () => {
      let begun!: () => void;
      const atMarker = new Promise<void>((r) => {
        begun = r;
      });
      let go!: () => void;
      const gate = new Promise<void>((r) => {
        go = r;
      });
      let tenantOf: TenantId | undefined;
      let paused = false;
      // Paused once ④'s marker is written on the hold's connection, before the hold is confirmed
      // for the seal.
      const a = await processOf(undefined, undefined, async () => {
        if (paused || tenantOf === undefined) return;
        if ((await cp.anchors.read(tenantOf)).importInProgress === undefined) return;
        paused = true;
        begun();
        await gate;
      });
      const b = await processOf();
      const { tenant, owner } = await newTenant();
      tenantOf = tenant;
      const running = importBy(a, tenant, owner).catch((e: unknown) => e);
      await reached(atMarker, running);
      await killHolder(tenant);
      // The lock is free: B takes the import for one whose process ended, and rolls it back.
      expect((await tailOf(b.pool, tenant))?.seq).toBe(1);
      expect((await entryOf(tenant))?.importHolder).toBeUndefined();
      go();
      // A goes on: its hold is not confirmed, so ④ seals nothing and ⑤ swaps nothing.
      expect(await running).toMatchObject({ name: "ImportHoldLost" });
      expect(await writable(tenant)).toBe(true);
      expect((await cp.anchors.read(tenant)).importInProgress).toBeUndefined();
      await writeThrough(b.pool, tenant, 11);
      expect((await tailOf(b.pool, tenant))?.seq).toBe(2);
    },
    T,
  );

  it(
    "the holder's connection gone after ⑤, before ⑥: another process finishes ⑥; the import stands",
    async () => {
      // The process stops right after ⑤ committed (the directory names the new database), before ⑥:
      // its holder connection ends with it.
      let tenantOf: TenantId | undefined;
      let stopped = false;
      const a = await processOf(undefined, undefined, async () => {
        if (stopped || tenantOf === undefined) return;
        const ref = (await entryOf(tenantOf))?.ref;
        if (ref?.kind !== "postgres" || ref.database === databaseOf(tenantOf)) return;
        stopped = true;
        await killHolder(tenantOf);
        throw new Error("the process stopped after the swap");
      });
      const b = await processOf();
      const { tenant, owner } = await newTenant();
      tenantOf = tenant;
      await expect(
        importServerTenant({
          control: a.control,
          backend,
          pool: a.pool,
          discardDatabase,
          tenant,
          user: owner,
          body: bodyOf(file),
          now: "2026-11-21T10:30:00.000Z" as never,
          holders: a.holders,
        }),
      ).rejects.toThrow();
      expect(stopped).toBe(true);
      expect((await tailOf(b.pool, tenant))?.seq).toBe(sourceEnd + 1);
      const after = await entryOf(tenant);
      expect(after?.importHolder).toBeUndefined();
      expect(after?.staging).toBeUndefined();
      const anchor = await cp.anchors.read(tenant);
      expect(anchor.importInProgress).toBeUndefined();
      expect(anchor.highWater).toBe(sourceEnd + 1);
      expect(await writable(tenant)).toBe(true);
    },
    T,
  );

  it(
    "a finisher whose process ends after it lifted the seal and before it cleared the marks: a third process finishes; nothing sealed is left",
    async () => {
      // The holder's mark is cleared last (02-architecture §8 «The hold across processes»). No case can single
      // that order out: a finisher that cleared it first and stopped would leave the anchor's
      // marker, which the next opening takes up, and a seal with neither, which it lifts. The
      // order is one more guard, not the only one.
      const a = await processOf();
      // B stops before its next write on its holder connection once the seal is lifted and the
      // anchor's marker is still there: before it clears the marker.
      let tenantOf: TenantId | undefined;
      let stopped = false;
      const b = await processOf(undefined, undefined, undefined, async () => {
        if (stopped || tenantOf === undefined) return;
        if ((await cp.anchors.read(tenantOf)).importInProgress === undefined) return;
        if ((await writable(tenantOf)) !== true) return;
        stopped = true;
        await killHolder(tenantOf);
        throw new Error("the finisher stopped");
      });
      const c = await processOf();
      const { tenant } = await newTenant();
      tenantOf = tenant;
      // An import that ended after ④: marked, staged, the anchor's marker set, sealed.
      const importId = newImportId();
      const hold = await a.holders.take(tenant);
      if (hold === undefined) throw new Error("no hold");
      await hold.mark(importId);
      const staging = stagingDatabaseOf(tenant, importId);
      await a.control.setStaging(tenant, staging);
      await (
        await backend.open({ kind: "postgres", cell: CELL, database: staging }, { create: true })
      ).close();
      await a.control.anchors.beginImport(tenant, importId);
      const entry = await entryOf(tenant);
      const target = await backend.open((entry as NonNullable<typeof entry>).ref, {});
      expect(await target.seal?.(importId)).toBe("sealed");
      await target.close();
      await hold.release();
      // B finishes as far as lifting the seal, and stops before the anchor's marker is cleared.
      await expect(writeThrough(b.pool, tenant, 12)).rejects.toThrow();
      expect(stopped).toBe(true);
      expect((await entryOf(tenant))?.importHolder).toBe(importId);
      // C finds the mark with no holder again, and finishes.
      await writeThrough(c.pool, tenant, 13);
      expect((await entryOf(tenant))?.importHolder).toBeUndefined();
      expect((await cp.anchors.read(tenant)).importInProgress).toBeUndefined();
      expect(await writable(tenant)).toBe(true);
    },
    T,
  );

  it(
    "a seal no import accounts for (no holder's mark, no anchor marker) is lifted on opening",
    async () => {
      const lifted: TenantId[] = [];
      const b = await processOf();
      const { tenant } = await newTenant();
      // What a hold lost between its confirmation and its seal leaves, once rolled back elsewhere.
      const entry = await entryOf(tenant);
      const target = await backend.open((entry as NonNullable<typeof entry>).ref, {});
      expect(await target.seal?.(newImportId())).toBe("sealed");
      await target.close();
      expect(await writable(tenant)).toBe("tenant_sealed");
      const healing = new TenantPool({
        control: b.control,
        backend,
        idleMs: 60_000,
        now: () => NOW,
        discardStaging: stagingDiscarder({
          control: b.control,
          discardDatabase,
          inFlight: "leave",
        }),
        discardScratch: async () => {},
        holders: b.holders,
        onSealLifted: (t) => lifted.push(t),
      });
      mine.push(healing);
      await writeThrough(healing, tenant, 14);
      expect(lifted).toEqual([tenant]);
      expect(await writable(tenant)).toBe(true);
    },
    T,
  );

  it(
    "a hold is confirmed only while its connection is there and the mark is its own",
    async () => {
      const a = await processOf();
      const { tenant } = await newTenant();
      const lost = await a.holders.take(tenant);
      if (lost === undefined) throw new Error("no hold");
      await lost.mark(newImportId());
      await lost.confirm();
      await killHolder(tenant);
      await expect(lost.confirm()).rejects.toMatchObject({ name: "ImportHoldLost" });
      await expect(lost.confirmed(async () => "swapped")).rejects.toMatchObject({
        name: "ImportHoldLost",
      });
      await lost.release();
      // The mark someone else's (written over by a finisher, then another import).
      const taken = await a.holders.take(tenant);
      if (taken === undefined) throw new Error("no hold");
      await taken.mark(newImportId());
      await controlStore.write((tx) =>
        tx.query("UPDATE tenants SET import_holder = $2 WHERE id = $1", [tenant, "im_other"]),
      );
      await expect(taken.confirm()).rejects.toMatchObject({ name: "ImportHoldLost" });
      await taken.clear("im_other");
      await taken.release();
    },
    T,
  );

  it(
    "two processes finding it at once: one finishes it; the other is refused (importing) or served after",
    async () => {
      const a = await processOf();
      const b = await processOf();
      const c = await processOf();
      const { tenant } = await newTenant();
      const hold = await a.holders.take(tenant);
      if (hold === undefined) throw new Error("no hold");
      await hold.mark(newImportId());
      await hold.release();
      const results = await Promise.allSettled([tailOf(b.pool, tenant), tailOf(c.pool, tenant)]);
      for (const r of results) {
        if (r.status === "rejected") expect(r.reason).toMatchObject(importing);
      }
      expect(results.some((r) => r.status === "fulfilled")).toBe(true);
      expect((await entryOf(tenant))?.importHolder).toBeUndefined();
    },
    T,
  );

  it(
    "a write already waiting for the tenant's lock when ④ seals it is refused once it gets the lock (tenant_sealed), nothing written",
    async () => {
      const { tenant } = await newTenant();
      const entry = await entryOf(tenant);
      const ref = (entry as NonNullable<typeof entry>).ref;
      const holder = await backend.open(ref, {});
      const sealer = await backend.open(ref, {});
      const writer = await backend.open(ref, {});
      const watcher = await backend.open(ref, {});
      const waiting = async (n: number) => {
        for (let i = 0; i < 500; i++) {
          const r = await watcher.read((tx) =>
            tx.query<{ n: number }>(
              `SELECT count(*)::int4 AS n FROM pg_locks
               WHERE locktype = 'advisory' AND NOT granted
                 AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`,
            ),
          );
          if (r.rows[0]?.n === n) return;
          await new Promise((res) => setTimeout(res, 10));
        }
        throw new Error(`never ${n} waiting for the lock`);
      };
      try {
        let release!: () => void;
        let holding!: () => void;
        const inside = new Promise<void>((r) => {
          holding = r;
        });
        // Inside its transaction, the lock taken: only then are the others queued behind it.
        const held = holder.write(
          () =>
            new Promise<void>((r) => {
              release = r;
              holding();
            }),
        );
        await inside;
        // ④ first in the lock's queue, then the write: it passed its checks before the seal.
        const sealed = sealer.seal?.(newImportId());
        await waiting(1);
        const wrote = writer.write((tx) => tx.query("SELECT 1"));
        await waiting(2);
        release();
        await held;
        expect(await sealed).toBe("sealed");
        await expect(wrote).rejects.toMatchObject({ code: "tenant_sealed" });
      } finally {
        for (const s of [holder, sealer, writer, watcher]) await s.close().catch(() => {});
      }
    },
    T,
  );

  /**
   * Waits for a case's pause point `gate`; when what was to stop there (`running`, its outcome
   * caught) ends first, fails at once with that outcome rather than waiting out the case's time.
   */
  async function reached(gate: Promise<void>, running: Promise<unknown>): Promise<void> {
    const first = await Promise.race([
      gate.then(() => ({ paused: true as const })),
      running.then((v) => ({ paused: false as const, v })),
    ]);
    if (!first.paused) throw new Error(`ended before its pause point: ${String(first.v)}`);
  }

  /** A gate a case opens: `wait` resolves once `open` is called. */
  function gateOf(): { wait: Promise<void>; open: () => void } {
    let open!: () => void;
    const wait = new Promise<void>((r) => {
      open = r;
    });
    pausedAt.push(open);
    return { wait, open };
  }

  /**
   * The test backend with a hook on what its stores do: `opened` after an opening (a pool's opening
   * paused there), `sealed` after a seal committed (an import paused, or failed, past ④).
   */
  function hooked(h: {
    readonly opened?: () => Promise<void>;
    readonly sealed?: () => Promise<void>;
  }): StorageBackend {
    return {
      open: async (ref, opts) => {
        const s = await backend.open(ref, opts);
        await h.opened?.();
        const seal = s.seal;
        if (seal === undefined || h.sealed === undefined) return s;
        const after = h.sealed;
        return new Proxy(s, {
          get(t, k) {
            if (k === "seal") {
              return async (id: string) => {
                const r = await seal.call(t, id);
                await after();
                return r;
              };
            }
            const v = Reflect.get(t, k, t);
            return typeof v === "function" ? v.bind(t) : v;
          },
        });
      },
    };
  }

  /** A process's pool over `b` instead of the test backend, as `processOf` makes one. */
  function poolOver(p: Awaited<ReturnType<typeof processOf>>, b: StorageBackend): TenantPool {
    const pool = new TenantPool({
      control: p.control,
      backend: b,
      idleMs: 60_000,
      now: () => NOW,
      discardStaging: stagingDiscarder({ control: p.control, discardDatabase, inFlight: "leave" }),
      discardScratch: async () => {},
      holders: p.holders,
    });
    mine.push(pool);
    return pool;
  }

  const importBy = (
    p: Awaited<ReturnType<typeof processOf>>,
    tenant: TenantId,
    owner: UserId,
    o: {
      readonly backend?: StorageBackend;
      readonly onFailureDrops?: (d: Promise<void>) => void;
      readonly discardDatabase?: DiscardDatabase;
    } = {},
  ) =>
    importServerTenant({
      control: p.control,
      backend: o.backend ?? backend,
      pool: p.pool,
      discardDatabase: o.discardDatabase ?? discardDatabase,
      tenant,
      user: owner,
      body: bodyOf(file),
      now: "2026-11-21T10:30:00.000Z" as never,
      holders: p.holders,
      ...(o.onFailureDrops === undefined ? {} : { onFailureDrops: o.onFailureDrops }),
    });

  /** What a finished import leaves: the imported log, the anchor rebuilt, no marks, writable. */
  async function importedWhole(tenant: TenantId): Promise<void> {
    const c = await processOf();
    expect((await tailOf(c.pool, tenant))?.seq).toBe(sourceEnd + 1);
    const entry = await entryOf(tenant);
    expect(entry?.importHolder).toBeUndefined();
    const anchor = await cp.anchors.read(tenant);
    expect(anchor.importInProgress).toBeUndefined();
    expect(anchor.highWater).toBe(sourceEnd + 1);
    expect(await writable(tenant)).toBe(true);
  }

  it.each([
    ["after ④'s seal, before ⑤", "sealed"],
    ["after ⑤, before ⑥", "swapped"],
  ] as const)(
    "an opening in another process that read the directory before an import began does not take up the import while it lives: %s",
    async (_, at) => {
      const opened = gateOf();
      const resume = gateOf();
      let pauseOpening = false;
      const b = await processOf();
      const bPool = poolOver(
        b,
        hooked({
          opened: async () => {
            if (!pauseOpening) return;
            pauseOpening = false;
            opened.open();
            await resume.wait;
          },
        }),
      );
      const paused = gateOf();
      const go = gateOf();
      // "swapped": paused right after ⑤ committed (the directory names the new database), before ⑥.
      let swappedOf: TenantId | undefined;
      let pausedOnce = false;
      const a = await processOf(undefined, undefined, async () => {
        if (at !== "swapped" || pausedOnce || swappedOf === undefined) return;
        const ref = (await entryOf(swappedOf))?.ref;
        if (ref?.kind !== "postgres" || ref.database === databaseOf(swappedOf)) return;
        pausedOnce = true;
        paused.open();
        await go.wait;
      });
      const { tenant, owner } = await newTenant();
      swappedOf = tenant;
      // B's use reads the row (no mark) and opens the old database; it stops there.
      pauseOpening = true;
      const using = tailOf(bPool, tenant).catch((e: unknown) => e);
      await reached(opened.wait, using);
      // A imports up to the point, holding the tenant all along.
      const running = importBy(a, tenant, owner, {
        backend:
          at === "sealed"
            ? hooked({
                sealed: async () => {
                  paused.open();
                  await go.wait;
                },
              })
            : backend,
      }).catch((e: unknown) => e);
      await reached(paused.wait, running);
      // B goes on: what it would take up or lift is A's, which lives.
      resume.open();
      await using;
      if (at === "sealed") expect(await writable(tenant)).toBe("tenant_sealed");
      expect((await cp.anchors.read(tenant)).importInProgress).toBeDefined();
      go.open();
      expect(await running).toMatchObject({ importedUpto: sourceEnd });
      await importedWhole(tenant);
    },
    T,
  );

  it(
    "an opening that decided to serve before an import's seal does not lift that seal when it lands",
    async () => {
      const b = await processOf();
      const discarding = gateOf();
      const resume = gateOf();
      const { tenant, owner } = await newTenant();
      // A staging database left recorded: B's opening drops it after taking up nothing, and
      // stops there, between its decision and its look at the seal.
      await cp.setStaging(tenant, stagingDatabaseOf(tenant, newImportId()));
      const bPool = new TenantPool({
        control: b.control,
        backend,
        idleMs: 60_000,
        now: () => NOW,
        discardStaging: async (t, s) => {
          discarding.open();
          await resume.wait;
          await stagingDiscarder({ control: b.control, discardDatabase, inFlight: "leave" })(t, s);
        },
        discardScratch: async () => {},
        holders: b.holders,
      });
      mine.push(bPool);
      const a = await processOf();
      const using = tailOf(bPool, tenant).catch((e: unknown) => e);
      await reached(discarding.wait, using);
      const paused = gateOf();
      const go = gateOf();
      const running = importBy(a, tenant, owner, {
        backend: hooked({
          sealed: async () => {
            paused.open();
            await go.wait;
          },
        }),
      }).catch((e: unknown) => e);
      await reached(paused.wait, running);
      resume.open();
      await using;
      // A's seal stands while A lives.
      expect(await writable(tenant)).toBe("tenant_sealed");
      go.open();
      expect(await running).toMatchObject({ importedUpto: sourceEnd });
      await importedWhole(tenant);
    },
    T,
  );

  it(
    "an import whose holder connection went away before ① records no staging database: the next import swaps in its own",
    async () => {
      const atStaging = gateOf();
      const go = gateOf();
      // Paused at the import's second look at the anchor, its check that the tenant is empty: the
      // last step before ① (the first look is the re-entry's, before it).
      let reads = 0;
      const a = await processOf(undefined, (c) =>
        proxied(
          c,
          {},
          {
            read:
              (real) =>
              async (...args: unknown[]) => {
                const r = await real(...args);
                if (++reads === 2) {
                  atStaging.open();
                  await go.wait;
                }
                return r;
              },
          },
        ),
      );
      const b = await processOf();
      const { tenant, owner } = await newTenant();
      let aDrops: Promise<void> = Promise.resolve();
      const aRunning = importBy(a, tenant, owner, {
        onFailureDrops: (d) => {
          aDrops = d;
        },
      }).catch((e: unknown) => e);
      await reached(atStaging.wait, aRunning);
      await killHolder(tenant);
      // B finds A's mark with no holder and rolls it back; C then imports, held at its marker.
      expect((await tailOf(b.pool, tenant))?.seq).toBe(1);
      const cAtMarker = gateOf();
      const cGo = gateOf();
      // C paused once its ④'s marker is written, on its hold's connection.
      let cPaused = false;
      const c2 = await processOf(undefined, undefined, async () => {
        if (cPaused || (await cp.anchors.read(tenant)).importInProgress === undefined) return;
        cPaused = true;
        cAtMarker.open();
        await cGo.wait;
      });
      const cRunning = importBy(c2, tenant, owner).catch((e: unknown) => e);
      await reached(cAtMarker.wait, cRunning);
      // A's process goes on: its record of a staging database must not replace C's.
      go.open();
      expect(await aRunning).toMatchObject({ name: "ImportHoldLost" });
      await aDrops;
      cGo.open();
      expect(await cRunning).toMatchObject({ importedUpto: sourceEnd });
      await importedWhole(tenant);
    },
    T,
  );

  it(
    "an import that drops a staging database left over, its hold lost after confirming, forgets only that name: the next import's record stays",
    async () => {
      const a = await processOf();
      const b = await processOf();
      const { tenant, owner } = await newTenant();
      const leftover = stagingDatabaseOf(tenant, newImportId());
      await cp.setStaging(tenant, leftover);
      // A confirms its hold after reading the leftover, and stops at its drop.
      const atDrop = gateOf();
      const go = gateOf();
      let first = true;
      const aRunning = importBy(a, tenant, owner, {
        discardDatabase: async (d) => {
          if (first && d.database === leftover) {
            first = false;
            atDrop.open();
            await go.wait;
          }
          await discardDatabase(d);
        },
      }).catch((e: unknown) => e);
      await reached(atDrop.wait, aRunning);
      await killHolder(tenant);
      // B rolls A back; C then imports and records its own staging database, held at its marker.
      expect((await tailOf(b.pool, tenant))?.seq).toBe(1);
      const cAtMarker = gateOf();
      const cGo = gateOf();
      let cPaused = false;
      const c = await processOf(undefined, undefined, async () => {
        if (cPaused || (await cp.anchors.read(tenant)).importInProgress === undefined) return;
        cPaused = true;
        cAtMarker.open();
        await cGo.wait;
      });
      const cRunning = importBy(c, tenant, owner).catch((e: unknown) => e);
      await reached(cAtMarker.wait, cRunning);
      const cStaging = (await entryOf(tenant))?.staging;
      expect(cStaging).toBeDefined();
      expect(cStaging).not.toBe(leftover);
      // A drops the leftover, and forgets it only while the directory still names it.
      go.open();
      expect(await aRunning).toMatchObject({ name: "ImportHoldLost" });
      expect((await entryOf(tenant))?.staging).toBe(cStaging);
      cGo.open();
      expect(await cRunning).toMatchObject({ importedUpto: sourceEnd });
      await importedWhole(tenant);
    },
    T,
  );

  it(
    "an import whose holder connection went away before ④'s marker leaves no anchor marker",
    async () => {
      const atMarker = gateOf();
      const go = gateOf();
      // Paused at ④'s look at the anchor, right before its marker: the read made once the
      // directory records the staging database (the earlier reads come before ①).
      let pausedOnce = false;
      const a = await processOf(undefined, (c) =>
        proxied(
          c,
          {},
          {
            read:
              (real) =>
              async (...args: unknown[]) => {
                const r = await real(...args);
                const t = args[0] as TenantId;
                if (!pausedOnce && (await c.tenant(t))?.staging !== undefined) {
                  pausedOnce = true;
                  atMarker.open();
                  await go.wait;
                }
                return r;
              },
          },
        ),
      );
      const b = await processOf();
      const { tenant, owner } = await newTenant();
      const running = importBy(a, tenant, owner).catch((e: unknown) => e);
      await reached(atMarker.wait, running);
      await killHolder(tenant);
      expect((await tailOf(b.pool, tenant))?.seq).toBe(1);
      expect((await entryOf(tenant))?.importHolder).toBeUndefined();
      go.open();
      expect(await running).toMatchObject({ name: "ImportHoldLost" });
      expect((await cp.anchors.read(tenant)).importInProgress).toBeUndefined();
      expect(await writable(tenant)).toBe(true);
    },
    T,
  );

  it(
    "⑤ swaps in only the import's own staging database: another recorded in its place, the import stops (ImportHoldLost)",
    async () => {
      const paused = gateOf();
      const go = gateOf();
      const a = await processOf();
      const { tenant, owner } = await newTenant();
      const before = await entryOf(tenant);
      const running = importBy(a, tenant, owner, {
        backend: hooked({
          sealed: async () => {
            paused.open();
            await go.wait;
          },
        }),
      }).catch((e: unknown) => e);
      await reached(paused.wait, running);
      const other = stagingDatabaseOf(tenant, newImportId());
      await cp.setStaging(tenant, other);
      go.open();
      expect(await running).toMatchObject({ name: "ImportHoldLost" });
      expect((await entryOf(tenant))?.ref).toEqual(before?.ref);
    },
    T,
  );

  it(
    "an import that fails past ④ while its holder connection lives leaves its mark: a process that had the tenant open finishes it on its next use",
    async () => {
      const b = await processOf();
      const a = await processOf();
      const { tenant, owner } = await newTenant();
      // B has the old database open before the import.
      expect((await tailOf(b.pool, tenant))?.seq).toBe(1);
      const running = importBy(a, tenant, owner, {
        backend: hooked({
          sealed: async () => {
            throw new Error("the seal's answer was lost");
          },
        }),
      }).catch((e: unknown) => e);
      expect(await running).toMatchObject({ message: "the seal's answer was lost" });
      // Not clean: the anchor's marker and the seal are there, so the mark stays, its lock free.
      const entry = await entryOf(tenant);
      expect(entry?.importHolder).toBeDefined();
      expect(await a.holders.held(tenant)).toBe(false);
      // B's next use finds the mark with no holder, and finishes the import (rolled back here).
      await writeThrough(b.pool, tenant, 15);
      expect((await entryOf(tenant))?.importHolder).toBeUndefined();
      expect((await cp.anchors.read(tenant)).importInProgress).toBeUndefined();
      expect(await writable(tenant)).toBe(true);
    },
    T,
  );

  it(
    "a hold clears only its own mark: one another import wrote since is left",
    async () => {
      const a = await processOf();
      const { tenant } = await newTenant();
      const hold = await a.holders.take(tenant);
      if (hold === undefined) throw new Error("no hold");
      const mine = newImportId();
      await hold.mark(mine);
      const next = newImportId();
      const admin = await secondConnection(controlDir);
      try {
        await admin.write((tx) =>
          tx.query("UPDATE tenants SET import_holder = $2 WHERE id = $1", [tenant, next]),
        );
      } finally {
        await admin.close();
      }
      await hold.clear(mine);
      await hold.release();
      expect((await entryOf(tenant))?.importHolder).toBe(next);
      const fix = await secondConnection(controlDir);
      try {
        await fix.write((tx) =>
          tx.query("UPDATE tenants SET import_holder = NULL WHERE id = $1", [tenant]),
        );
      } finally {
        await fix.close();
      }
    },
    T,
  );

  it(
    "a tenant already open when a seal no import accounts for lands: a write refused (tenant_sealed), the next use lifts it",
    async () => {
      const b = await processOf();
      const { tenant } = await newTenant();
      expect((await tailOf(b.pool, tenant))?.seq).toBe(1);
      const entry = await entryOf(tenant);
      const target = await backend.open((entry as NonNullable<typeof entry>).ref, {});
      expect(await target.seal?.(newImportId())).toBe("sealed");
      await target.close();
      await expect(writeThrough(b.pool, tenant, 16)).rejects.toMatchObject({
        code: "tenant_sealed",
      });
      await writeThrough(b.pool, tenant, 17);
      expect(await writable(tenant)).toBe(true);
    },
    T,
  );

  /**
   * The tenant left as an import whose process ended leaves it before ①: its holder's mark, the
   * lock free, and (given) a staging database recorded. Made through `by`, a process of its own.
   */
  async function abandoned(
    by: Awaited<ReturnType<typeof processOf>>,
    tenant: TenantId,
    staging?: string,
  ): Promise<void> {
    const hold = await by.holders.take(tenant);
    if (hold === undefined) throw new Error("no hold");
    await hold.mark(newImportId());
    if (staging !== undefined) await by.control.setStaging(tenant, staging);
    await hold.release();
  }

  /** A pool of process `p` whose `discardStaging` runs `before` first. */
  function poolDiscarding(
    p: Awaited<ReturnType<typeof processOf>>,
    before: (tenant: TenantId) => Promise<void>,
  ): TenantPool {
    const discard = stagingDiscarder({ control: p.control, discardDatabase, inFlight: "leave" });
    const pool = new TenantPool({
      control: p.control,
      backend,
      idleMs: 60_000,
      now: () => NOW,
      discardStaging: async (t, s) => {
        await before(t);
        await discard(t, s);
      },
      discardScratch: async () => {},
      holders: p.holders,
    });
    mine.push(pool);
    return pool;
  }

  it(
    "a process finishes one tenant's import at a time: another meanwhile is refused (importing), and no more than one holder connection of its own is open",
    async () => {
      const setup = await processOf();
      const p = await processOf();
      const first = await newTenant();
      const second = await newTenant();
      await abandoned(setup, first.tenant, stagingDatabaseOf(first.tenant, newImportId()));
      await abandoned(setup, second.tenant);
      const atDiscard = gateOf();
      const go = gateOf();
      const pool = poolDiscarding(p, async (t) => {
        if (t !== first.tenant) return;
        atDiscard.open();
        await go.wait;
      });
      // The first is being finished, held at its staging database's drop.
      const finishing = tailOf(pool, first.tenant).catch((e: unknown) => e);
      await reached(atDiscard.wait, finishing);
      await expect(tailOf(pool, second.tenant)).rejects.toMatchObject(importing);
      expect(p.live.peak).toBe(1);
      go.open();
      expect(await finishing).toMatchObject({ seq: 1 });
      // Then the second is finished as usual.
      expect((await tailOf(pool, second.tenant))?.seq).toBe(1);
      expect((await entryOf(second.tenant))?.importHolder).toBeUndefined();
      expect(p.live.peak).toBe(1);
      expect(p.live.now).toBe(0);
    },
    T,
  );

  it(
    "a finisher whose holder connection goes as it clears the mark answers importing; the mark it leaves is finished by the next use",
    async () => {
      const setup = await processOf();
      const { tenant } = await newTenant();
      await abandoned(setup, tenant, stagingDatabaseOf(tenant, newImportId()));
      // Once the finisher has dropped the staging database, its next write on its holder
      // connection is the mark's clearing: the connection is ended right before it.
      let armed = false;
      let cut = false;
      const p = await processOf(undefined, undefined, undefined, async () => {
        if (!armed || cut) return;
        cut = true;
        await killHolder(tenant);
      });
      const pool = poolDiscarding(p, async (t) => {
        if (t === tenant) armed = true;
      });
      await expect(tailOf(pool, tenant)).rejects.toMatchObject({ code: "importing" });
      expect(cut).toBe(true);
      expect((await entryOf(tenant))?.importHolder).toBeDefined();
      const next = await processOf();
      expect((await tailOf(next.pool, tenant))?.seq).toBe(1);
      expect((await entryOf(tenant))?.importHolder).toBeUndefined();
    },
    T,
  );

  it(
    "a finishing that fails lets the next one through: the process's gate is released however it ends",
    async () => {
      const setup = await processOf();
      const p = await processOf();
      const first = await newTenant();
      const second = await newTenant();
      await abandoned(setup, first.tenant, stagingDatabaseOf(first.tenant, newImportId()));
      await abandoned(setup, second.tenant);
      const pool = poolDiscarding(p, async (t) => {
        if (t === first.tenant) throw new Error("the drop failed");
      });
      await expect(tailOf(pool, first.tenant)).rejects.toThrow("the drop failed");
      expect((await tailOf(pool, second.tenant))?.seq).toBe(1);
      expect((await entryOf(second.tenant))?.importHolder).toBeUndefined();
      expect(p.live.now).toBe(0);
    },
    T,
  );

  it(
    "a tenant already open when a seal no import accounts for lands, its refusal caught and answered by the use itself (as MCP answers a tool call): the next use lifts it",
    async () => {
      const b = await processOf();
      const { tenant } = await newTenant();
      expect((await tailOf(b.pool, tenant))?.seq).toBe(1);
      const entry = await entryOf(tenant);
      const target = await backend.open((entry as NonNullable<typeof entry>).ref, {});
      expect(await target.seal?.(newImportId())).toBe("sealed");
      await target.close();
      // The caller turns the refusal into its own answer inside the use: nothing is thrown out of it.
      const caught = await b.pool.use(tenant, (t) =>
        t.store
          .write(async () => {})
          .then(
            () => "written",
            (e: unknown) => String((e as { code?: unknown }).code),
          ),
      );
      expect(caught).toBe("tenant_sealed");
      await writeThrough(b.pool, tenant, 19);
      expect(await writable(tenant)).toBe(true);
    },
    T,
  );

  /**
   * The tenant as an import whose process ended after ④ leaves it: its holder's mark (the lock
   * free), its staging database made and recorded, the anchor's marker, the seal. Made through `by`.
   */
  async function abandonedAfterSeal(
    by: Awaited<ReturnType<typeof processOf>>,
    tenant: TenantId,
  ): Promise<string> {
    const importId = newImportId();
    const hold = await by.holders.take(tenant);
    if (hold === undefined) throw new Error("no hold");
    await hold.mark(importId);
    const staging = stagingDatabaseOf(tenant, importId);
    await by.control.setStaging(tenant, staging);
    await (
      await backend.open({ kind: "postgres", cell: CELL, database: staging }, { create: true })
    ).close();
    await by.control.anchors.beginImport(tenant, importId);
    const entry = await entryOf(tenant);
    const target = await backend.open((entry as NonNullable<typeof entry>).ref, {});
    expect(await target.seal?.(importId)).toBe("sealed");
    await target.close();
    await hold.release();
    return importId;
  }

  /** Another import, C, run by a process of its own until ④'s seal has landed, and held there. */
  async function importHeldAtSeal(tenant: TenantId, owner: UserId) {
    const c = await processOf();
    const sealedGate = gateOf();
    const go = gateOf();
    const running = importBy(c, tenant, owner, {
      backend: hooked({
        sealed: async () => {
          sealedGate.open();
          await go.wait;
        },
      }),
    }).catch((e: unknown) => e);
    await reached(sealedGate.wait, running);
    return { running, go: go.open };
  }

  it(
    "a finisher whose holder connection ended while it waited for a drop lifts no seal of a later import: that import's seal stands, and its data is whole",
    async () => {
      const setup = await processOf();
      const { tenant, owner } = await newTenant();
      await abandonedAfterSeal(setup, tenant);
      // P2 finishes it, held at its drop of the staging database.
      const p2 = await processOf();
      const atDrop = gateOf();
      const go = gateOf();
      let first = true;
      const finisher = poolDiscarding(p2, async (t) => {
        if (!first || t !== tenant) return;
        first = false;
        atDrop.open();
        await go.wait;
      });
      const finishing = tailOf(finisher, tenant).catch((e: unknown) => e);
      await reached(atDrop.wait, finishing);
      // Its holder connection ends (idle_session_timeout, say); C imports, as far as ④'s seal.
      await killHolder(tenant);
      const c = await importHeldAtSeal(tenant, owner);
      go.open();
      // The finisher stops where its lock went, and its use is answered as meeting an import.
      const answered = await finishing;
      expect(answered).toMatchObject({ name: "TenantPoolError", code: "importing" });
      expect(poolContractError(answered)).toMatchObject({
        code: "unavailable",
        detail: { reason: "importing" },
      });
      // C's seal and marker stand while C lives.
      expect(await writable(tenant)).toBe("tenant_sealed");
      expect((await cp.anchors.read(tenant)).importInProgress).toBeDefined();
      c.go();
      expect(await c.running).toMatchObject({ importedUpto: sourceEnd });
      await importedWhole(tenant);
    },
    T,
  );

  it(
    "a finisher whose holder connection ended before it read the anchor does not take a later import's marker for the one it finishes",
    async () => {
      const setup = await processOf();
      const { tenant, owner } = await newTenant();
      await abandonedAfterSeal(setup, tenant);
      // P2 finishes it, held right after it opened the tenant's database, before it reads the anchor.
      const p2 = await processOf();
      const atOpen = gateOf();
      const go = gateOf();
      let first = true;
      const finisher = poolOver(
        p2,
        hooked({
          opened: async () => {
            if (!first) return;
            first = false;
            atOpen.open();
            await go.wait;
          },
        }),
      );
      const finishing = tailOf(finisher, tenant).catch((e: unknown) => e);
      await reached(atOpen.wait, finishing);
      await killHolder(tenant);
      const c = await importHeldAtSeal(tenant, owner);
      go.open();
      expect(await finishing).toMatchObject({ code: "importing" });
      expect(await writable(tenant)).toBe("tenant_sealed");
      expect((await cp.anchors.read(tenant)).importInProgress).toBeDefined();
      c.go();
      expect(await c.running).toMatchObject({ importedUpto: sourceEnd });
      await importedWhole(tenant);
    },
    T,
  );

  it(
    "an import whose hold was lost before it took up the import left before it does not roll back a later import",
    async () => {
      const setup = await processOf();
      const { tenant, owner } = await newTenant();
      await abandonedAfterSeal(setup, tenant);
      // C2 holds the tenant and stops right after opening its database, before its take-up.
      const c2 = await processOf();
      const atOpen = gateOf();
      const go = gateOf();
      let first = true;
      const c2Running = importBy(c2, tenant, owner, {
        backend: hooked({
          opened: async () => {
            if (!first) return;
            first = false;
            atOpen.open();
            await go.wait;
          },
        }),
      }).catch((e: unknown) => e);
      await reached(atOpen.wait, c2Running);
      await killHolder(tenant);
      // Another process finishes the import left; E then imports as far as ④'s seal.
      const p4 = await processOf();
      expect((await tailOf(p4.pool, tenant))?.seq).toBe(1);
      const e = await importHeldAtSeal(tenant, owner);
      go.open();
      expect(await c2Running).toMatchObject({ name: "ImportHoldLost" });
      expect(await writable(tenant)).toBe("tenant_sealed");
      expect((await cp.anchors.read(tenant)).importInProgress).toBeDefined();
      e.go();
      expect(await e.running).toMatchObject({ importedUpto: sourceEnd });
      await importedWhole(tenant);
    },
    T,
  );

  it(
    "a seal is lifted only by the import that wrote it: one written over an orphan seal stays when the orphan's is lifted",
    async () => {
      const { tenant } = await newTenant();
      const entry = await entryOf(tenant);
      const target = await backend.open((entry as NonNullable<typeof entry>).ref, {});
      try {
        const orphan = newImportId();
        const later = newImportId();
        expect(await target.seal?.(orphan)).toBe("sealed");
        expect(await target.seal?.(later)).toBe("sealed");
        await (target.unseal as ((id: string) => Promise<void>) | undefined)?.(orphan);
        expect(await writable(tenant)).toBe("tenant_sealed");
        await (target.unseal as ((id: string) => Promise<void>) | undefined)?.(later);
        expect(await writable(tenant)).toBe(true);
      } finally {
        await target.close();
      }
    },
    T,
  );

  it(
    "one opening lends one storage object to every use of it",
    async () => {
      const b = await processOf();
      const { tenant } = await newTenant();
      const first = await b.pool.use(tenant, async (t) => t.store);
      const second = await b.pool.use(tenant, async (t) => t.store);
      expect(second).toBe(first);
    },
    T,
  );

  it(
    "④ refuses a log that holds more than the genesis event: nothing sealed",
    async () => {
      const entry = await entryOf(sourceTenant);
      const target = await backend.open((entry as NonNullable<typeof entry>).ref, {});
      try {
        expect(await target.seal?.(newImportId())).toBe("not_empty");
        await target.write(async () => {});
      } finally {
        await target.close();
      }
    },
    T,
  );
});

describe("a drop's recheck, by what the control plane says of its connection", () => {
  const tenant = "tn_recheck" as unknown as TenantId;
  /** A control plane whose directory names `t_new` for the tenant, the connection as `connection` says. */
  const control = (connection?: () => number | undefined) =>
    ({
      ...(connection !== undefined ? { connection } : {}),
      tenant: async () => ({
        id: tenant,
        ref: { kind: "postgres", cell: "c", database: "t_new" },
        state: "active",
      }),
      forgetStaging: async () => {},
    }) as unknown as ServerControl;
  /** What the drop's recheck answers, the drop itself not done. */
  const recheckOf = async (c: ServerControl) => {
    const answers: boolean[] = [];
    await stagingDiscarder({
      control: c,
      discardDatabase: async (d) => {
        answers.push(await (d.recheck as () => Promise<boolean>)());
      },
      inFlight: "wait",
    })(tenant, "t_old");
    return answers;
  };

  it("none held when the drop starts (broken, or retired at shutdown): no, whatever it reads after", async () => {
    expect(await recheckOf(control(() => undefined))).toEqual([false]);
  });

  it("a control plane that cannot say is one whose connection is never replaced: yes", async () => {
    expect(await recheckOf(control())).toEqual([true]);
    expect(await recheckOf(control(() => 3))).toEqual([true]);
  });
});
