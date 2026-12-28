// TenantPool on either backend (02-architecture §5, §7, §8): a tenant lent to uses at the same time
// through one opening, never closed while used, closed when idle after its reads are written and its
// high water moved up; `exclusive` waiting for uses and holding new ones back, the next use opening
// what the directory names then; only an active tenant opened. Fictional IDs.

import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appendImportEvent,
  confirmDeletion,
  confirmSlotDeletion,
  createOpsContext,
  createTenant,
  currentRole,
  importIntoStaging,
  issueConnection,
  previewDeletion,
  previewSlotDeletion,
  type ReadEntry,
  type ReadTx,
  readBufferOf,
  readTail,
  revokeConnection,
  runImport,
  type StorageBackend,
  schemaDraft,
  sessionRoleOf,
  type TenantRef,
  type TenantStore,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { startMigrationForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  TEST_BACKEND,
  TEST_READ_CONNECTIONS,
  testBackend,
} from "../../test-backend/src/index.fixture.ts";
import { TenantAdmission } from "./admission.ts";
import {
  APP_FORMAT,
  APP_SCHEMA,
  AppStorageUnavailable,
  DEFAULT_APP_ROLE,
  withAppStorage,
} from "./app-storage.ts";
import type { TenantEntry, TenantId } from "./control-plane.ts";
import type { ImportHolders } from "./import-holders.ts";
import { leaveRevoke, revokesLeft } from "./leftover-revoke.fixture.ts";
import { leaveValue, valuesLeft } from "./retired-leftover.fixture.ts";
import { initControlPlane, type ServerControlPlane } from "./server-control-plane.ts";
import { createServerTenant, databaseOf } from "./server-tenant.ts";
import { type OpenTenant, TenantPool, type TenantPoolOptions } from "./tenant-pool.ts";

const T = 120_000;
const NOW = "2026-11-20T10:00:00.000Z";
const CELL = "cell_a";
const root = mkdtempSync(join(tmpdir(), "saveslot-tenant-pool-"));
afterAll(() => rmSync(root, { recursive: true, force: true }), T);

/** A database of a cell is a directory of the test backend; how often each was opened is counted. */
const opened = new Map<string, number>();
const backend: StorageBackend = {
  open: (ref: TenantRef, opts) => {
    if (ref.kind !== "postgres") throw new Error("a server tenant's storage is a database");
    opened.set(ref.database, (opened.get(ref.database) ?? 0) + 1);
    return testBackend().open({ kind: "pglite", dir: join(root, ref.cell, ref.database) }, opts);
  },
};

let control: TenantStore;
let cp: ServerControlPlane;
beforeAll(async () => {
  control = await testBackend().open(
    { kind: "pglite", dir: join(root, "control") },
    { create: true },
  );
  cp = await initControlPlane(control);
}, T);
afterAll(async () => {
  await control?.close();
}, T);

let users = 0;
const owner = () => `u_${String(++users).padStart(26, "0")}` as const;
const tenantOf = (u: `u_${string}`) =>
  createServerTenant({
    control: cp,
    backend,
    owner: u,
    cell: CELL,
    cells: new Set([CELL]),
    now: NOW,
  });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * A backend whose stores' close can be held back (`hold`) or made to fail (`fails` times, without
 * closing the storage: it stays open, as a close that failed may leave it), for the pool's close
 * paths. Counts the closes asked for and the ones done.
 */
function controlled() {
  const c = { hold: undefined as Promise<void> | undefined, fails: 0, asked: 0, closed: 0 };
  const b: StorageBackend = {
    open: async (ref, opts) => {
      const s = await backend.open(ref, opts);
      return new Proxy(s, {
        get(target, k) {
          if (k === "close") {
            return async () => {
              c.asked++;
              if (c.hold !== undefined) await c.hold;
              if (c.fails > 0) {
                c.fails--;
                throw new Error("PROBE close failed");
              }
              await target.close();
              c.closed++;
            };
          }
          const v = Reflect.get(target, k);
          return typeof v === "function" ? v.bind(target) : v;
        },
      });
    },
  };
  let release = () => {};
  const hold = () => {
    c.hold = new Promise<void>((r) => {
      release = () => {
        c.hold = undefined;
        r();
      };
    });
  };
  return { backend: b, c, hold, release: () => release() };
}

/** Waits until `ok` holds, polling; fails after 30 s. */
async function until(ok: () => boolean): Promise<void> {
  for (let i = 0; i < 600 && !ok(); i++) await sleep(50);
  expect(ok()).toBe(true);
}

/** A pool that closes a tenant `idleMs` after its last use. */
function pool(idleMs = 60_000, more: Partial<TenantPoolOptions> = {}): TenantPool {
  return new TenantPool({
    control: cp,
    backend,
    idleMs,
    now: () => NOW,
    discardStaging: async (tenant, staging) => {
      discarded.push(`${tenant} ${staging}`);
    },
    discardScratch: async () => {},
    ...more,
  });
}

/** The staging databases the pools discarded, as `tenant staging`. */
const discarded: string[] = [];

describe("TenantPool", () => {
  it(
    "a tenant whose application-layer storage cannot be opened serves the kernel all the same, and says why (02-architecture §8)",
    async () => {
      const e = await tenantOf(owner());
      const first = pool();
      await first.use(e.id, (t) =>
        t.store.write((tx) =>
          tx.query(`UPDATE ${APP_SCHEMA}.app_meta SET value = $1 WHERE key = 'format'`, [
            String(APP_FORMAT + 1),
          ]),
        ),
      );
      await first.closeAll();
      const told: [string, string][] = [];
      const p = pool(60_000, { onAppStorageUnavailable: (t, why) => told.push([t, why.reason]) });
      const got = await p.use(e.id, async (t) => ({
        tail: await t.store.read((tx) => readTail(tx)),
        app: t.app,
      }));
      expect(got.tail).toBeDefined();
      expect(got.app).toBeInstanceOf(AppStorageUnavailable);
      // The role its statements run as, noted at the opening for restricted SQL to keep to.
      const noted = await p.use(e.id, async (t) => ({
        noted: sessionRoleOf(t.store),
        now: await t.store.read((tx) => currentRole(tx)),
      }));
      expect(noted.noted).toBe(noted.now);
      expect(told).toEqual([[e.id, "outdated"]]);
      await p.closeAll();
    },
    T,
  );

  it(
    "a tenant's uses in flight past `admission`'s bound: refused at once, requests_max; an internal use not counted; let go when done",
    async () => {
      const e = await tenantOf(owner());
      const p = pool(60_000, { admission: new TenantAdmission(2, { now: () => 0 }) });
      let release = () => {};
      const held = new Promise<void>((r) => {
        release = r;
      });
      const waiting = [1, 2].map(() => p.use(e.id, async () => held));
      await expect(p.use(e.id, async () => "third")).rejects.toMatchObject({
        code: "requests_max",
      });
      // The service's own use, said so, goes in all the same.
      expect(await p.use(e.id, async () => "internal", { internal: true })).toBe("internal");
      release();
      await Promise.all(waiting);
      expect(await p.use(e.id, async () => "again")).toBe("again");
      await p.closeAll();
    },
    T,
  );

  it(
    "a use whose function throws leaves the count: the bound's uses get in again after it",
    async () => {
      const e = await tenantOf(owner());
      const admission = new TenantAdmission(1, { now: () => 0 });
      const p = pool(60_000, { admission });
      await expect(
        p.use(e.id, async () => {
          throw new Error("the handler failed");
        }),
      ).rejects.toThrow("the handler failed");
      expect(admission.inFlight(e.id)).toBe(0);
      expect(await p.use(e.id, async () => "in again")).toBe("in again");
      await p.closeAll();
    },
    T,
  );

  it(
    "the due-deletion run is the service's own: it runs while the tenant has its bound of uses in flight",
    async () => {
      const e = await tenantOf(owner());
      const deferred: string[] = [];
      const p = pool(60_000, {
        admission: new TenantAdmission(1, { now: () => 0 }),
        onDeletionDeferred: (_tenant, deletion, reason) => deferred.push(`${deletion} ${reason}`),
      });
      let release = () => {};
      const held = new Promise<void>((r) => {
        release = r;
      });
      const busy = p.use(e.id, async () => held);
      await p.runDue([e.id], NOW);
      // Not refused for the bound: no deferral reported (requests_max would be one).
      expect(deferred).toEqual([]);
      release();
      await busy;
      await p.closeAll();
    },
    T,
  );

  it(
    "lends one opening to uses at the same time",
    async () => {
      const e = await tenantOf(owner());
      const p = pool();
      const before = opened.get(databaseOf(e.id)) ?? 0;
      const tails = await Promise.all(
        [1, 2, 3].map(() => p.use(e.id, (t) => t.store.read((tx) => readTail(tx)))),
      );
      expect(tails.every((x) => x?.seq === tails[0]?.seq)).toBe(true);
      expect((opened.get(databaseOf(e.id)) ?? 0) - before).toBe(1);
      await p.closeAll();
    },
    T,
  );

  it(
    "a tenant whose store was severed, in use or idle, is opened again at its next use (02-architecture §7 «Break of the control database»)",
    async () => {
      const severed: string[] = [];
      // Every store opened, to be severed as a server severs them all at a break.
      const stores: { sever?: () => void }[] = [];
      const cutting: StorageBackend = {
        open: async (ref, opts) => {
          const s = await backend.open(ref, opts);
          let cut = false;
          const lent = new Proxy(s, {
            get(target, k) {
              if (k === "sever") {
                return () => {
                  cut = true;
                  severed.push(ref.kind === "postgres" ? ref.database : "");
                };
              }
              if (k === "usable") return !cut && target.usable !== false;
              const v = Reflect.get(target, k);
              return typeof v === "function" ? v.bind(target) : v;
            },
          });
          stores.push(lent);
          return lent;
        },
      };
      const reopened: string[] = [];
      const p = pool(60_000, {
        backend: cutting,
        onReopen: (tenant, why) => reopened.push(`${tenant} ${why}`),
      });
      const idle = await tenantOf(owner());
      const busy = await tenantOf(owner());
      await p.use(idle.id, (t) => t.store.read((tx) => tx.query("SELECT 1")));
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let inUse!: () => void;
      const using = new Promise<void>((resolve) => {
        inUse = resolve;
      });
      const busyUse = p.use(busy.id, async () => {
        inUse();
        await held;
      });
      await using;
      for (const s of stores) s.sever?.();
      expect(severed.sort()).toEqual([databaseOf(idle.id), databaseOf(busy.id)].sort());
      release();
      await busyUse;
      const before = opened.get(databaseOf(idle.id)) ?? 0;
      await p.use(idle.id, (t) => t.store.read((tx) => tx.query("SELECT 1")));
      expect((opened.get(databaseOf(idle.id)) ?? 0) - before).toBe(1);
      expect(reopened).toContain(`${idle.id} connection`);
      await p.closeAll();
    },
    T,
  );

  it(
    "does not close a tenant while a use runs, though its idle time passes",
    async () => {
      const e = await tenantOf(owner());
      const p = pool(20);
      const r = await p.use(e.id, async (t) => {
        await sleep(200);
        return t.store.read((tx) => tx.query<{ one: number }>("SELECT 1 AS one"));
      });
      expect(Number(r.rows[0]?.one)).toBe(1);
      await p.closeAll();
    },
    T,
  );

  it(
    "closes an idle tenant after writing its reads and moving its high water to the log's end",
    async () => {
      const e = await tenantOf(owner());
      const p = pool(20);
      const read = {
        read: `rd_${"5".repeat(16)}`,
        actor: e.owner,
        task: null,
        at: NOW,
        pos: 1,
        operation: "query",
        rows: [],
        coarse: [],
        lastRead: [],
      } as unknown as ReadEntry;
      const end = await p.use(e.id, async (t) => {
        readBufferOf(t.store).record(read);
        return (await t.store.read((tx) => readTail(tx)))?.seq;
      });
      expect((await cp.anchors.read(e.id)).highWater).toBe(0);
      const before = opened.get(databaseOf(e.id)) ?? 0;
      // Closing takes its time: waited for until the high water moves, not slept on.
      for (let i = 0; i < 600 && (await cp.anchors.read(e.id)).highWater !== end; i++) {
        await sleep(50);
      }
      expect((await cp.anchors.read(e.id)).highWater).toBe(end);
      const reads = await p.use(e.id, (t) =>
        t.store.read((tx) => tx.query<{ n: number }>("SELECT count(*)::int AS n FROM read_log")),
      );
      expect(Number(reads.rows[0]?.n)).toBe(1);
      // Closed: the use after it opened the tenant again.
      expect((opened.get(databaseOf(e.id)) ?? 0) - before).toBe(1);
      await p.closeAll();
    },
    T,
  );

  it(
    "refuses a tenant still being created, and does not keep the refusal",
    async () => {
      const u = owner();
      const id = `tn_${String(users).padStart(26, "0")}` as TenantId;
      await cp.registerTenant({
        id,
        owner: u,
        ref: { kind: "postgres", cell: CELL, database: databaseOf(id) },
      });
      const p = pool();
      await expect(p.use(id, async () => "lent")).rejects.toMatchObject({
        name: "TenantPoolError",
        code: "tenant_creating",
      });
      await tenantOf(u);
      expect(await p.use(id, async () => "lent")).toBe("lent");
      await p.closeAll();
    },
    T,
  );

  it(
    "exclusive waits for the uses in progress and holds new ones back until it ends",
    async () => {
      const e = await tenantOf(owner());
      const p = pool();
      const order: string[] = [];
      let finishUse = () => {};
      let started = () => {};
      const isStarted = new Promise<void>((r) => {
        started = r;
      });
      const first = p.use(e.id, async () => {
        order.push("use 1 starts");
        started();
        await new Promise<void>((r) => {
          finishUse = r;
        });
        order.push("use 1 ends");
      });
      // Opening the tenant takes its time: waited for, not slept on.
      await isStarted;
      const excl = p.exclusive(e.id, async () => {
        order.push("exclusive runs");
        await sleep(50);
        order.push("exclusive ends");
      });
      await sleep(20);
      const second = p.use(e.id, async () => {
        order.push("use 2 runs");
      });
      await sleep(20);
      expect(order).toEqual(["use 1 starts"]);
      finishUse();
      await Promise.all([first, excl, second]);
      expect(order).toEqual([
        "use 1 starts",
        "use 1 ends",
        "exclusive runs",
        "exclusive ends",
        "use 2 runs",
      ]);
      await p.closeAll();
    },
    T,
  );

  it(
    "after an exclusive that swapped the staging database in, the next use opens that database",
    async () => {
      const e: TenantEntry = await tenantOf(owner());
      const p = pool();
      const at = await p.use(e.id, async (t) => (await t.store.read((tx) => readTail(tx)))?.at);
      // The staging database: the same tenant, its genesis written at another time.
      const staging = `${databaseOf(e.id)}_staging`;
      const s = await backend.open(
        { kind: "postgres", cell: CELL, database: staging },
        { create: true },
      );
      const later = "2026-11-20T11:00:00.000Z";
      try {
        await createTenant(
          s,
          createOpsContext({
            tenant: e.id,
            actor: e.owner,
            trigger: null,
            task: null,
            visibility: { kind: "all" },
            idempotency_key_window: 0,
            idempotency_window: 0,
            now: later,
            confirmation: null,
          }),
        );
      } finally {
        await s.close();
      }
      await cp.setStaging(e.id, staging);
      await p.exclusive(e.id, () => cp.swapInStaging(e.id));
      const after = await p.use(e.id, async (t) => (await t.store.read((tx) => readTail(tx)))?.at);
      expect(after).not.toBe(at);
      expect(after).toBe(later);
      await p.closeAll();
    },
    T,
  );

  /**
   * The tenant's database replaced while a read is in progress on one of its read-only connections
   * (02-architecture §7 «Connection»): by an exclusive in this process, as an import swaps its
   * staging database in, or under this process by another, as a restore swaps its candidate in.
   * The read in progress ends on the database it began on; afterwards that connection is gone from
   * the server, the store it belonged to answers no read and writes no read record, and the next
   * use reads the new database.
   */
  describe.skipIf(TEST_BACKEND !== "postgres" || TEST_READ_CONNECTIONS === 0)(
    "the database replaced while a read-only connection is lent",
    () => {
      const pidOf = async (tx: ReadTx) =>
        Number((await tx.query<{ p: number }>("SELECT pg_backend_pid() AS p")).rows[0]?.p);
      const alive = async (pid: number) =>
        Number(
          (
            await control.read((tx) =>
              tx.query<{ n: number }>(
                "SELECT count(*)::int AS n FROM pg_stat_activity WHERE pid = $1",
                [pid],
              ),
            )
          ).rows[0]?.n,
        ) === 1;

      /** A staging database of tenant `e` whose genesis is written at `at`; its name. */
      async function stagingAt(e: TenantEntry, at: string): Promise<string> {
        const staging = `${databaseOf(e.id)}_staging`;
        const s = await backend.open(
          { kind: "postgres", cell: CELL, database: staging },
          { create: true },
        );
        try {
          await createTenant(
            s,
            createOpsContext({
              tenant: e.id,
              actor: e.owner,
              trigger: null,
              task: null,
              visibility: { kind: "all" },
              idempotency_key_window: 0,
              idempotency_window: 0,
              now: at,
              confirmation: null,
            }),
          );
        } finally {
          await s.close();
        }
        return staging;
      }

      /**
       * A use with a read held on a read-only connection (a write holding the store's own while
       * the read starts): the store lent, the read's server process, its release, and the use.
       */
      async function lentRead(p: TenantPool, e: TenantEntry) {
        let release = () => {};
        const held = new Promise<void>((r) => {
          release = r;
        });
        let lent: { store: TenantStore; pid: number; own: number } | undefined;
        const use = p.use(e.id, async (t) => {
          let writeDone = () => {};
          const writing = new Promise<void>((r) => {
            writeDone = r;
          });
          let own = 0;
          const write = t.store.write(async (tx) => {
            own = Number(
              (await tx.query<{ p: number }>("SELECT pg_backend_pid() AS p")).rows[0]?.p,
            );
            await writing;
          });
          const read = t.store.read(async (tx) => {
            lent = { store: t.store, pid: await pidOf(tx), own };
            await held;
            return (await readTail(tx))?.at;
          });
          await until(() => lent !== undefined);
          writeDone();
          await write;
          return read;
        });
        await until(() => lent !== undefined);
        const got = lent as NonNullable<typeof lent>;
        expect(got.pid).not.toBe(got.own);
        return { ...got, release, use };
      }

      async function afterwards(
        p: TenantPool,
        e: TenantEntry,
        lent: Awaited<ReturnType<typeof lentRead>>,
        later: string,
      ) {
        // The next use reads the new database; the store lent before is closed by then.
        expect(await p.use(e.id, async (t) => (await t.store.read((tx) => readTail(tx)))?.at)).toBe(
          later,
        );
        const end = performance.now() + 5_000;
        while ((await alive(lent.pid)) && performance.now() < end) await sleep(20);
        expect(await alive(lent.pid)).toBe(false);
        await expect(lent.store.read((tx) => readTail(tx))).rejects.toBeDefined();
        const record = lent.store.recordReads;
        expect(record).toBeDefined();
        await expect(record?.call(lent.store, async () => {})).rejects.toBeDefined();
      }

      it(
        "by an exclusive, as an import's swap",
        async () => {
          const e: TenantEntry = await tenantOf(owner());
          const p = pool();
          const at = await p.use(e.id, async (t) => (await t.store.read((tx) => readTail(tx)))?.at);
          const later = "2026-11-20T11:00:00.000Z";
          await cp.setStaging(e.id, await stagingAt(e, later));
          const lent = await lentRead(p, e);
          // The exclusive waits for the use, and so for the read.
          const swapped = p.exclusive(e.id, () => cp.swapInStaging(e.id));
          await sleep(50);
          lent.release();
          expect(await lent.use).toBe(at);
          await swapped;
          await afterwards(p, e, lent, later);
          await p.closeAll();
        },
        T,
      );

      it(
        "under this process by another, as a restore's swap",
        async () => {
          const e: TenantEntry = await tenantOf(owner());
          const p = pool();
          const at = await p.use(e.id, async (t) => (await t.store.read((tx) => readTail(tx)))?.at);
          const later = "2026-11-20T12:00:00.000Z";
          await cp.setStaging(e.id, await stagingAt(e, later));
          const lent = await lentRead(p, e);
          // Another process swaps it in, not waiting for this one's use.
          await cp.swapInStaging(e.id);
          lent.release();
          // Begun on the database it was lent on, the read ends there.
          expect(await lent.use).toBe(at);
          await afterwards(p, e, lent, later);
          await p.closeAll();
        },
        T,
      );
    },
  );

  it(
    "keeps a tenant open through a use longer than the idle time, though the use before set its timer",
    async () => {
      const e = await tenantOf(owner());
      const { backend: b, c } = controlled();
      const p = pool(30, { backend: b });
      await p.use(e.id, async () => {});
      const r = await p.use(e.id, async (t) => {
        await sleep(200);
        return t.store.read((tx) => tx.query<{ one: number }>("SELECT 1 AS one"));
      });
      expect(Number(r.rows[0]?.one)).toBe(1);
      expect(c.asked).toBe(0);
      await p.closeAll();
    },
    T,
  );

  it(
    "runs two exclusives of one tenant one after the other",
    async () => {
      const e = await tenantOf(owner());
      const p = pool();
      const order: string[] = [];
      await Promise.all([
        p.exclusive(e.id, async () => {
          order.push("first starts");
          await sleep(50);
          order.push("first ends");
        }),
        p.exclusive(e.id, async () => {
          order.push("second starts");
          order.push("second ends");
        }),
      ]);
      expect(order).toEqual(["first starts", "first ends", "second starts", "second ends"]);
      await p.closeAll();
    },
    T,
  );

  it(
    "an exclusive arriving during an idle close waits for it, and a use after it for the exclusive",
    async () => {
      const e = await tenantOf(owner());
      const { backend: b, c, hold, release } = controlled();
      const p = pool(10, { backend: b });
      hold();
      await p.use(e.id, async () => {});
      await until(() => c.asked === 1);
      const order: string[] = [];
      const excl = p.exclusive(e.id, async () => {
        order.push(`exclusive starts, closed: ${c.closed}`);
        await sleep(30);
        order.push("exclusive ends");
      });
      const use = p.use(e.id, async () => {
        order.push("use runs");
      });
      await sleep(50);
      expect(order).toEqual([]);
      release();
      await Promise.all([excl, use]);
      expect(order).toEqual(["exclusive starts, closed: 1", "exclusive ends", "use runs"]);
      await p.closeAll();
    },
    T,
  );

  it(
    "a close that fails is reported, not thrown at a use; the storage is closed again before the tenant opens anew",
    async () => {
      const e = await tenantOf(owner());
      const { backend: b, c, hold, release } = controlled();
      const failures: string[] = [];
      const unhandled: string[] = [];
      const onUnhandled = (r: unknown) => unhandled.push(String(r));
      process.on("unhandledRejection", onUnhandled);
      try {
        const p = pool(10, {
          backend: b,
          onCloseFailure: (tenant, what, error) =>
            failures.push(`${tenant} ${what} ${String(error)}`),
        });
        hold();
        c.fails = 2;
        await p.use(e.id, async () => {});
        await until(() => c.asked === 1);
        // Waits for the idle close, which fails; closing the kept storage again fails too: this use
        // is refused for the tenant, not given the idle close's error.
        const waiting = p.use(e.id, async () => "lent");
        release();
        await expect(waiting).rejects.toMatchObject({
          name: "TenantPoolError",
          code: "close_failed",
        });
        // The third close of the kept storage succeeds: the tenant opens anew.
        expect(await p.use(e.id, (t) => t.store.read((tx) => readTail(tx)))).toBeDefined();
        expect(c.closed).toBe(1);
        expect(failures).toEqual([
          `${e.id} close_failed Error: PROBE close failed`,
          `${e.id} close_failed Error: PROBE close failed`,
        ]);
        await sleep(20);
        expect(unhandled).toEqual([]);
        await p.closeAll();
      } finally {
        process.off("unhandledRejection", onUnhandled);
      }
    },
    T,
  );

  it(
    "closeAll waits for the uses in progress and for a close under way, and refuses uses after it",
    async () => {
      const e = await tenantOf(owner());
      const { backend: b, c, hold, release } = controlled();
      const p = pool(60_000, { backend: b });
      const order: string[] = [];
      let finish = () => {};
      const finished = new Promise<void>((r) => {
        finish = r;
      });
      let started = () => {};
      const isStarted = new Promise<void>((r) => {
        started = r;
      });
      const inUse = p.use(e.id, async (t) => {
        order.push("use starts");
        started();
        await finished;
        await t.store.read((tx) => readTail(tx));
        order.push("use ends");
      });
      await isStarted;
      const all = p.closeAll().then(() => order.push("closeAll returns"));
      await sleep(30);
      expect(order).toEqual(["use starts"]);
      await expect(p.use(e.id, async () => "lent")).rejects.toMatchObject({ code: "pool_closed" });
      finish();
      await Promise.all([inUse, all]);
      expect(order).toEqual(["use starts", "use ends", "closeAll returns"]);
      expect(c.closed).toBe(1);

      // A close under way: closeAll returns once it is done.
      const q = pool(10, { backend: b });
      hold();
      await q.use(e.id, async () => {});
      await until(() => c.asked === 2);
      let returned = false;
      const all2 = q.closeAll().then(() => {
        returned = true;
      });
      await sleep(30);
      expect(returned).toBe(false);
      release();
      await all2;
      expect(c.closed).toBe(2);
    },
    T,
  );

  it(
    "an exclusive that refuses refuses uses at once and other exclusives as busy, from taking the gate to its end",
    async () => {
      const e = await tenantOf(owner());
      const p = pool();
      const order: string[] = [];
      let finishUse = () => {};
      let started = () => {};
      const isStarted = new Promise<void>((r) => {
        started = r;
      });
      // A use in progress: the import waits for it, already refusing what comes meanwhile.
      const first = p.use(e.id, async () => {
        started();
        await new Promise<void>((r) => {
          finishUse = r;
        });
        order.push("use in progress ends");
      });
      await isStarted;
      let finishImport = () => {};
      let importStarted = () => {};
      const importRuns = new Promise<void>((r) => {
        importStarted = r;
      });
      const imp = p.exclusive(
        e.id,
        async () => {
          order.push("import runs");
          importStarted();
          await new Promise<void>((r) => {
            finishImport = r;
          });
          order.push("import ends");
        },
        { refuse: "importing" },
      );
      await sleep(20);
      await expect(p.use(e.id, async () => "lent")).rejects.toMatchObject({
        name: "TenantPoolError",
        code: "importing",
      });
      await expect(p.exclusive(e.id, async () => "ran")).rejects.toMatchObject({
        code: "busy",
        holder: "importing",
      });
      await expect(
        p.exclusive(e.id, async () => "ran", { refuse: "restoring" }),
      ).rejects.toMatchObject({ code: "busy", holder: "importing" });
      finishUse();
      await first;
      // Closing the tenant takes its time: the import's start is waited for, not slept on.
      await importRuns;
      await expect(p.use(e.id, async () => "lent")).rejects.toMatchObject({ code: "importing" });
      finishImport();
      await imp;
      expect(await p.use(e.id, async () => "lent")).toBe("lent");
      expect(order).toEqual(["use in progress ends", "import runs", "import ends"]);
      await p.closeAll();
    },
    T,
  );

  it(
    "an exclusive refused while a restore holds the tenant is busy with the restore as its holder",
    async () => {
      const e = await tenantOf(owner());
      const p = pool();
      let finishRestore = () => {};
      let restoreStarted = () => {};
      const restoreRuns = new Promise<void>((r) => {
        restoreStarted = r;
      });
      const restore = p.exclusive(
        e.id,
        async () => {
          restoreStarted();
          await new Promise<void>((r) => {
            finishRestore = r;
          });
        },
        { refuse: "restoring" },
      );
      await restoreRuns;
      await expect(
        p.exclusive(e.id, async () => "ran", { refuse: "importing" }),
      ).rejects.toMatchObject({ code: "busy", holder: "restoring" });
      finishRestore();
      await restore;
      await p.closeAll();
    },
    T,
  );

  it(
    "drops the tenant's log.reconcile scratch storage when it opens; a failed drop is reported, it serves, and the next opening tries again",
    async () => {
      const e = await tenantOf(owner());
      const dropped: TenantId[] = [];
      const openedAtDrop: number[] = [];
      const reported: string[] = [];
      let fails = 1;
      const more: Partial<TenantPoolOptions> = {
        discardScratch: async (t) => {
          dropped.push(t);
          openedAtDrop.push(opened.get(databaseOf(e.id)) ?? 0);
          if (fails-- > 0) throw Object.assign(new Error("PROBE"), { code: "probe_failed" });
        },
        onScratchDiscardFailure: (tenant, error) => {
          reported.push(`${tenant} ${(error as { code?: string }).code}`);
        },
      };
      const before = opened.get(databaseOf(e.id)) ?? 0;
      const failing = pool(60_000, more);
      expect(await failing.use(e.id, async () => "lent")).toBe("lent");
      expect(reported).toEqual([`${e.id} probe_failed`]);
      // Once per opening: not on a use of the tenant already open.
      expect(await failing.use(e.id, async () => "lent")).toBe("lent");
      expect(dropped).toEqual([e.id]);
      await failing.closeAll();
      const p = pool(60_000, more);
      expect(await p.use(e.id, async () => "lent")).toBe("lent");
      expect(dropped).toEqual([e.id, e.id]);
      expect(reported).toEqual([`${e.id} probe_failed`]);
      // Each drop comes before that opening opens the tenant's storage.
      expect(openedAtDrop).toEqual([before, before + 1]);
      await p.closeAll();
    },
    T,
  );

  // 02-architecture §8 «Re-entry», one case for each place an import can stop, each state made by the
  // kernel's own steps on real storages and the anchor read back after.
  describe("opening a tenant an import left", () => {
    const stagingOf = (e: TenantEntry) => `${databaseOf(e.id)}_staging`;
    const dirOf = (database: string) => join(root, CELL, database);
    /** The host's discard: the staging database dropped, then cleared from the directory. */
    const discard = async (tenant: TenantId, staging: string) => {
      rmSync(dirOf(staging), { recursive: true, force: true });
      await cp.setStaging(tenant, null);
    };

    /** The file's last event for each staged tenant, as step ③ returned it. */
    const importedUpto = new Map<TenantId, number>();

    /**
     * Steps ①–③ into `e`'s staging database, registered first: another tenant's log exported and
     * replayed there, then the import's event. Returns the staging log's end, the import event's
     * `seq`.
     */
    const stage = async (e: TenantEntry): Promise<number> => {
      const source = await tenantOf(owner());
      const from = await backend.open(source.ref, {});
      const lines: string[] = [];
      try {
        await from.read((tx) =>
          writeExport(tx, { exportedAt: NOW as never }, async (l) => {
            lines.push(l);
          }),
        );
      } finally {
        await from.close();
      }
      const staging = stagingOf(e);
      await cp.setStaging(e.id, staging);
      const store = await backend.open(
        { kind: "postgres", cell: CELL, database: staging },
        { create: true },
      );
      try {
        const body = (async function* () {
          yield new TextEncoder().encode(lines.join(""));
        })();
        const s = await importIntoStaging({ staging: store, body });
        const ev = await appendImportEvent(store, {
          user: e.owner,
          tenant: e.id,
          manifest: s.manifest,
          now: NOW as never,
        });
        importedUpto.set(e.id, s.importedUpto);
        return ev.seq;
      } finally {
        await store.close();
      }
    };

    /**
     * Steps ④–⑥ by the kernel's `runImport`, killed in the swap: before it took effect (the marker
     * set, ⑤ not done) or after (⑤ done, ⑥ not).
     */
    const killed = async (e: TenantEntry, end: number, at: "before ⑤" | "after ⑤") => {
      const target = await backend.open(e.ref, {});
      const staging = await backend.open(
        { kind: "postgres", cell: CELL, database: stagingOf(e) },
        {},
      );
      try {
        await expect(
          runImport({
            target,
            anchor: cp.anchors,
            tenant: e.id,
            importId: "im_killed",
            staging,
            importSeq: end as never,
            importedUpto: importedUpto.get(e.id) as never,
            swap: async () => {
              if (at === "after ⑤") await cp.swapInStaging(e.id);
              throw new Error("PROBE killed in the swap");
            },
          }),
        ).rejects.toThrow("PROBE killed in the swap");
      } finally {
        await staging.close();
        await target.close();
      }
      expect((await cp.anchors.read(e.id)).importInProgress).toBe("im_killed");
    };

    const tailOf = (p: TenantPool, e: TenantEntry) =>
      p.use(e.id, async (t) => (await t.store.read((tx) => readTail(tx)))?.seq);

    it(
      "stopped before ④: the staging database is discarded, the anchor left as it was, and it serves",
      async () => {
        const e = await tenantOf(owner());
        await stage(e);
        const before = await cp.anchors.read(e.id);
        const p = pool(60_000, { discardStaging: discard });
        expect(await tailOf(p, e)).toBe(1);
        expect((await cp.tenant(e.id))?.staging).toBeUndefined();
        expect(existsSync(dirOf(stagingOf(e)))).toBe(false);
        expect(await cp.anchors.read(e.id)).toEqual(before);
        await p.closeAll();
      },
      T,
    );

    it(
      "stopped between ④ and ⑤: rolled back, the staging database discarded and the marker cleared; it serves empty",
      async () => {
        const e = await tenantOf(owner());
        const end = await stage(e);
        await killed(e, end, "before ⑤");
        const p = pool(60_000, { discardStaging: discard });
        expect(await tailOf(p, e)).toBe(1);
        expect((await cp.tenant(e.id))?.staging).toBeUndefined();
        expect(existsSync(dirOf(stagingOf(e)))).toBe(false);
        const a = await cp.anchors.read(e.id);
        expect(a.importInProgress).toBeUndefined();
        expect(a.restoreCount).toBe(0);
        await p.closeAll();
      },
      T,
    );

    it(
      "stopped between ⑤ and ⑥: finished, the high water at the log's end and the import's restore count; it serves the import",
      async () => {
        const e = await tenantOf(owner());
        const end = await stage(e);
        await killed(e, end, "after ⑤");
        expect((await cp.tenant(e.id))?.ref).toMatchObject({ database: stagingOf(e) });
        const p = pool(60_000, { discardStaging: discard });
        expect(await tailOf(p, e)).toBe(end);
        const a = await cp.anchors.read(e.id);
        expect(a.importInProgress).toBeUndefined();
        expect(a.highWater).toBe(end);
        expect(a.restoreCount).toBe(1);
        await p.closeAll();
      },
      T,
    );

    it(
      "the marker there and the staging database already gone: the marker cleared, and it serves empty",
      async () => {
        const e = await tenantOf(owner());
        const end = await stage(e);
        await killed(e, end, "before ⑤");
        // An earlier rollback discarded the staging database and stopped before clearing the marker.
        await discard(e.id, stagingOf(e));
        const tried: string[] = [];
        const p = pool(60_000, {
          discardStaging: async (tenant, staging) => {
            tried.push(staging);
            await discard(tenant, staging);
          },
        });
        expect(await tailOf(p, e)).toBe(1);
        expect(tried).toEqual([]);
        expect((await cp.anchors.read(e.id)).importInProgress).toBeUndefined();
        await p.closeAll();
      },
      T,
    );

    it(
      "the marker there and the discard failing: this opening is refused and the marker kept; the next one rolls back",
      async () => {
        const e = await tenantOf(owner());
        const end = await stage(e);
        await killed(e, end, "before ⑤");
        const failing = pool(60_000, {
          discardStaging: async () => {
            throw new Error("PROBE discard failed");
          },
        });
        await expect(failing.use(e.id, async () => "lent")).rejects.toMatchObject({
          name: "TenantPoolError",
          code: "staging_not_discarded",
        });
        expect((await cp.anchors.read(e.id)).importInProgress).toBe("im_killed");
        expect((await cp.tenant(e.id))?.staging).toBe(stagingOf(e));
        await failing.closeAll();
        const p = pool(60_000, { discardStaging: discard });
        expect(await tailOf(p, e)).toBe(1);
        expect((await cp.anchors.read(e.id)).importInProgress).toBeUndefined();
        await p.closeAll();
      },
      T,
    );

    it(
      "the marker there and the log empty: the marker is taken up first, then the opening refused as tenant_empty (§4's order)",
      async () => {
        const e = await tenantOf(owner());
        // A new, empty database put in the directory's place: on either backend, a storage with no log.
        const empty = `${databaseOf(e.id)}_empty`;
        await (
          await backend.open({ kind: "postgres", cell: CELL, database: empty }, { create: true })
        ).close();
        await cp.setStaging(e.id, empty);
        await cp.swapInStaging(e.id);
        await cp.anchors.beginImport(e.id, "im_empty");
        const p = pool(60_000, { discardStaging: discard });
        await expect(p.use(e.id, async () => "lent")).rejects.toMatchObject({
          code: "tenant_empty",
        });
        expect((await cp.anchors.read(e.id)).importInProgress).toBeUndefined();
        await p.closeAll();
      },
      T,
    );

    it(
      "no marker and the discard failing: reported in one line, it serves, and the next opening tries again",
      async () => {
        const e = await tenantOf(owner());
        await stage(e);
        const reported: string[] = [];
        const failing = pool(60_000, {
          discardStaging: async () => {
            throw Object.assign(new Error("PROBE discard failed"), { code: "PROBE_DROP" });
          },
          onDiscardFailure: (tenant, error) => {
            reported.push(`${tenant} ${(error as { code?: string }).code}`);
          },
        });
        expect(await tailOf(failing, e)).toBe(1);
        expect(reported).toEqual([`${e.id} PROBE_DROP`]);
        expect((await cp.tenant(e.id))?.staging).toBe(stagingOf(e));
        await failing.closeAll();
        const p = pool(60_000, { discardStaging: discard });
        expect(await tailOf(p, e)).toBe(1);
        expect((await cp.tenant(e.id))?.staging).toBeUndefined();
        await p.closeAll();

        // A tenant with neither: nothing discarded.
        const plain = await tenantOf(owner());
        discarded.length = 0;
        const q = pool();
        expect(await tailOf(q, plain)).toBe(1);
        expect(discarded).toEqual([]);
        await q.closeAll();
      },
      T,
    );
  });
});

// Opening takes up a migration a crash left started (08-schema-migration «Failure and crash»), before the
// tenant serves; a lock of its own is not taken: the build's write transaction holds the tenant's.
describe("TenantPool and a migration left started", () => {
  /** A tenant whose storage holds a migration confirmed and left before its build. */
  async function leftStarted(p: TenantPool) {
    const u = owner();
    const e = await tenantOf(u);
    const ctx = () =>
      createOpsContext({
        tenant: e.id,
        actor: u,
        trigger: null,
        task: null,
        visibility: { kind: "all" },
        idempotency_window: 600_000,
        idempotency_key_window: 86_400_000,
        now: NOW,
        confirmation: null,
      });
    const runs = (unit: string) => ({
      name: "runs",
      kind: "base",
      description: "one row per run",
      time: { type: "none" },
      fields: [
        {
          name: "distance",
          type: "quantity",
          required: true,
          description: "how far",
          unit,
          scale: 3,
        },
      ],
    });
    await p.use(e.id, async (t) => {
      await schemaDraft(t.store, ctx(), {
        document: { slot: "home", base_version: null, timezone: "UTC", tables: [runs("km")] },
      });
      await write(t.store, ctx(), {
        sv: 1,
        ops: [{ table: "runs", intent: "insert", set: { distance: { value: "2", unit: "km" } } }],
      });
      await schemaDraft(t.store, ctx(), {
        document: { slot: "home", base_version: 1, timezone: "UTC", tables: [runs("m")] },
      });
      const slot = await t.store.read(
        async (tx) =>
          (await tx.query<{ slot_id: string }>("SELECT slot_id FROM schema_versions WHERE sv = 2"))
            .rows[0]?.slot_id as string,
      );
      // The confirmation, then the process gone before the build.
      await t.store.write((tx) =>
        startMigrationForTests(tx, {
          slot,
          from: 1,
          to: 2,
          id: `m_${"4".repeat(16)}`,
          actor: u,
          now: NOW,
        }),
      );
    });
    return e;
  }
  const migrations = (t: OpenTenant) =>
    t.store.read(
      async (tx) => (await tx.query<{ state: string }>("SELECT state FROM migrations")).rows,
    );

  it(
    "the next opening builds and switches it before the tenant is lent",
    async () => {
      const p = pool();
      const e = await leftStarted(p);
      await p.closeAll();
      const q = pool();
      expect(await q.use(e.id, migrations)).toEqual([{ state: "switched" }]);
      await q.closeAll();
    },
    T,
  );

  it(
    "a frozen tenant's opening (a revocation's use) neither builds it nor deletes the expired idempotency records; withdrawn, the next use opens it again and does both",
    async () => {
      const EXPIRED = "2026-11-20T09:30:00.000Z";
      const requests = (t: OpenTenant) =>
        t.store.read((tx) =>
          withAppStorage(tx, DEFAULT_APP_ROLE, async (a) =>
            (
              await a.query<{ request_key: string }>(
                `SELECT request_key FROM ${APP_SCHEMA}.artifact_requests`,
              )
            ).rows.map((r) => r.request_key),
          ),
        );
      // Closed before the record expires: the close deletes none (it deletes what expired by then).
      const p = pool(60_000, { now: () => "2026-11-20T09:00:00.000Z" });
      const e = await leftStarted(p);
      const left = await p.use(e.id, async (t) => {
        await t.store.write((tx) =>
          withAppStorage(tx, DEFAULT_APP_ROLE, (a) =>
            a.query(
              `INSERT INTO ${APP_SCHEMA}.artifact_requests VALUES ($1, $2, 'h', $3, $4, 1, '1.0', NULL)`,
              [`u_${"1".repeat(26)}`, "r:k0", EXPIRED, `ar_${"A".repeat(16)}`],
            ),
          ),
        );
        return migrations(t);
      });
      expect(left).not.toEqual([{ state: "switched" }]);
      await p.closeAll();
      const freeze = (on: boolean) =>
        control.write((tx) =>
          tx.query(
            on
              ? `UPDATE tenants SET state = 'deleting', deletion = 'td_${"M".repeat(26)}',
                   deletion_started_at = $2, deletion_due_at = $2, deletion_prior = 'active'
                 WHERE id = $1`
              : `UPDATE tenants SET state = 'active', deletion = NULL, deletion_started_at = NULL,
                   deletion_due_at = NULL, deletion_prior = NULL WHERE id = $1`,
            on ? [e.id, NOW] : [e.id],
          ),
        );
      await freeze(true);
      const reopened: string[] = [];
      const q = pool(60_000, { onReopen: (t, why) => reopened.push(`${t} ${why}`) });
      expect(await q.use(e.id, migrations)).toEqual(left);
      expect(await q.use(e.id, requests)).toEqual(["r:k0"]);
      await freeze(false);
      expect(await q.use(e.id, migrations)).toEqual([{ state: "switched" }]);
      expect(await q.use(e.id, requests)).toEqual([]);
      expect(reopened).toEqual([`${e.id} withdrawn`]);
      await q.closeAll();
      // Opened before the freeze and closed in it, once the record has expired: kept there too.
      let at = "2026-11-20T09:00:00.000Z";
      const r = pool(60_000, { now: () => at });
      await r.use(e.id, (t) =>
        t.store.write((tx) =>
          withAppStorage(tx, DEFAULT_APP_ROLE, (a) =>
            a.query(
              `INSERT INTO ${APP_SCHEMA}.artifact_requests VALUES ($1, $2, 'h', $3, $4, 1, '1.0', NULL)`,
              [`u_${"1".repeat(26)}`, "r:k1", EXPIRED, `ar_${"B".repeat(16)}`],
            ),
          ),
        ),
      );
      await freeze(true);
      at = NOW;
      await r.closeAll();
      const s = pool();
      expect(await s.use(e.id, requests)).toEqual(["r:k1"]);
      await s.closeAll();
      await freeze(false);
    },
    T,
  );
});

// At most `maxOpen` tenants hold a connection (02-architecture §7 «Connection»): the idle tenant unused for
// longest is closed for a use that needs a place; with none idle, the use waits in line, first come
// first served, and is refused with `pool_full` past its wait. Each case is built step by step:
// uses held open by promises, closes held back or made to fail, never load.
describe("TenantPool: at most maxOpen tenants open", () => {
  /**
   * A backend that keeps the databases open now (`live`), in the order they were opened (`order`);
   * a close can be held back or made to fail as `controlled()` does; `refuse` makes the next open
   * meet a database with no connection left (the backend's error: code and SQLSTATE).
   */
  function counted() {
    const ctl = controlled();
    const live = new Set<string>();
    const order: string[] = [];
    const state = { refuse: false };
    const b: StorageBackend = {
      open: async (ref, opts) => {
        if (ref.kind !== "postgres") throw new Error("a server tenant's storage is a database");
        if (state.refuse) {
          state.refuse = false;
          throw Object.assign(new Error("PROBE too many clients"), {
            code: "connection_failed",
            sqlState: "53300",
          });
        }
        const s = await ctl.backend.open(ref, opts);
        live.add(ref.database);
        order.push(ref.database);
        return new Proxy(s, {
          get(target, k) {
            if (k === "close") {
              return async () => {
                await target.close();
                live.delete(ref.database);
              };
            }
            return Reflect.get(target, k);
          },
        });
      },
    };
    return { ...ctl, backend: b, live, order, state };
  }

  /** A use of `tenant` that lasts until released; `started` once its function runs. */
  function held(p: TenantPool, tenant: TenantId) {
    let release = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let started = false;
    const done = p.use(tenant, async () => {
      started = true;
      await gate;
    });
    // Handled here, whatever the case asserts of it: a use refused is never an unhandled rejection.
    void done.catch(() => {});
    return { done, release, started: () => started };
  }

  const db = (e: TenantEntry) => databaseOf(e.id);
  const full: string[] = [];
  const capped = (b: StorageBackend, more: Partial<TenantPoolOptions> = {}) =>
    pool(60_000, {
      maxOpen: 2,
      openWaitMs: 10_000,
      onFull: (tenant, why) => full.push(`${tenant} ${why}`),
      ...more,
      backend: b,
    });

  it(
    "a use that needs a place closes the idle tenant unused for longest, its reads written as an idle close writes them",
    async () => {
      const [a, b, c] = [await tenantOf(owner()), await tenantOf(owner()), await tenantOf(owner())];
      const k = counted();
      const p = capped(k.backend);
      await p.use(a.id, async () => {});
      await p.use(b.id, async () => {});
      expect([...k.live].sort()).toEqual([db(a), db(b)].sort());
      await p.use(c.id, async () => {});
      expect([...k.live].sort()).toEqual([db(b), db(c)].sort());
      // b, used after a, is now the one unused for longest.
      await p.use(a.id, async () => {});
      expect([...k.live].sort()).toEqual([db(a), db(c)].sort());
      await p.closeAll();
    },
    T,
  );

  it(
    "a use that waited for a place is told, with how long, the places held and the limit; one that got none too (02-architecture §9 «The service log»)",
    async () => {
      const [a, b, c, d] = [
        await tenantOf(owner()),
        await tenantOf(owner()),
        await tenantOf(owner()),
        await tenantOf(owner()),
      ];
      const k = counted();
      const waited: { tenant: string; got: boolean; ms: number; open: number; limit: number }[] =
        [];
      const told = {
        onWaited: (tenant: string, o: Omit<(typeof waited)[number], "tenant">) =>
          waited.push({ tenant, ...o }),
      };
      // A wait far longer than the test takes to give a place back: a stalled runner does not
      // make it run out first.
      const p = capped(k.backend, { openWaitMs: 30_000, ...told });
      // No wait while a place is free: nothing told.
      const ua = held(p, (a as TenantEntry).id);
      const ub = held(p, (b as TenantEntry).id);
      await until(() => ua.started() && ub.started());
      expect(waited).toEqual([]);
      // Waits at least the 100 ms the test sleeps, then gets the place b gives back.
      const uc = held(p, (c as TenantEntry).id);
      await until(() => p.stateForTests().line === 1);
      await sleep(100);
      ub.release();
      await until(() => uc.started());
      expect(waited).toEqual([
        { tenant: (c as TenantEntry).id, got: true, ms: expect.any(Number), open: 2, limit: 2 },
      ]);
      expect(waited[0]?.ms).toBeGreaterThanOrEqual(90);
      ua.release();
      uc.release();
      await Promise.all([ua.done, ub.done, uc.done]);
      await p.closeAll();
      // Waits out its 300 ms on a full pool: refused, and told so. Nothing gives a place back
      // here, so the wait is the pool's own, however slow the runner.
      const q = capped(k.backend, { openWaitMs: 300, ...told });
      const qa = held(q, (a as TenantEntry).id);
      const qb = held(q, (b as TenantEntry).id);
      await until(() => qa.started() && qb.started());
      await expect(q.use((d as TenantEntry).id, async () => {})).rejects.toMatchObject({
        code: "pool_full",
      });
      expect(waited[1]).toEqual({
        tenant: (d as TenantEntry).id,
        got: false,
        ms: expect.any(Number),
        open: 2,
        limit: 2,
      });
      expect(waited[1]?.ms).toBeGreaterThanOrEqual(290);
      qa.release();
      qb.release();
      await q.closeAll();
    },
    T,
  );

  it(
    "an opening that fails is told, with the error its use is refused with",
    async () => {
      const a = (await tenantOf(owner())) as TenantEntry;
      const k = counted();
      const failed: [string, unknown][] = [];
      const p = capped(k.backend, { onOpenFailed: (tenant, e) => failed.push([tenant, e]) });
      k.state.refuse = true;
      // The error the use is refused with is the one told (here the pool's own for the database
      // refusing a connection).
      const refused = await p
        .use(a.id, async () => {})
        .then(
          () => undefined,
          (e: unknown) => e,
        );
      expect(refused).toMatchObject({ code: "pool_full" });
      expect(failed).toEqual([[a.id, refused]]);
      expect(failed[0]?.[1]).toBe(refused);
      await p.use(a.id, async () => {});
      expect(failed).toHaveLength(1);
      await p.closeAll();
    },
    T,
  );

  it(
    "with every tenant in use, uses wait in line and get places in the order they came",
    async () => {
      // One after another: a process creates one tenant at a time, and under load four at once
      // wait past the creation's wait.
      const [a, b, c, d] = [
        await tenantOf(owner()),
        await tenantOf(owner()),
        await tenantOf(owner()),
        await tenantOf(owner()),
      ];
      const k = counted();
      const p = capped(k.backend);
      const ua = held(p, (a as TenantEntry).id);
      const ub = held(p, (b as TenantEntry).id);
      await until(() => ua.started() && ub.started());
      const uc = held(p, (c as TenantEntry).id);
      // In line before the next comes (each reads the directory first).
      await until(() => p.stateForTests().line === 1);
      const ud = held(p, (d as TenantEntry).id);
      await until(() => p.stateForTests().line === 2);
      await sleep(100);
      expect(uc.started() || ud.started()).toBe(false);
      ub.release();
      await until(() => uc.started());
      expect(ud.started()).toBe(false);
      ua.release();
      await until(() => ud.started());
      expect(k.order.slice(-2)).toEqual([db(c as TenantEntry), db(d as TenantEntry)]);
      uc.release();
      ud.release();
      await Promise.all([ua.done, ub.done, uc.done, ud.done]);
      await p.closeAll();
    },
    T,
  );

  it(
    "a use that waits past its time is refused with pool_full, told as a wait; the uses holding places go on",
    async () => {
      const [a, b, c] = [await tenantOf(owner()), await tenantOf(owner()), await tenantOf(owner())];
      const k = counted();
      const p = capped(k.backend, { openWaitMs: 200 });
      const ua = held(p, a.id);
      const ub = held(p, b.id);
      await until(() => ua.started() && ub.started());
      const t0 = performance.now();
      await expect(p.use(c.id, async () => {})).rejects.toMatchObject({ code: "pool_full" });
      expect(performance.now() - t0).toBeGreaterThanOrEqual(150);
      expect(full).toContain(`${c.id} wait`);
      expect(k.live.has(db(c))).toBe(false);
      ua.release();
      ub.release();
      await Promise.all([ua.done, ub.done]);
      // Its places back, c opens. The place made free by the case first (a closed by an exclusive),
      // not by an idle tenant's close within the 200 ms wait, which a slow machine can outrun; the
      // use waiting for an idle tenant's close is another case's.
      await p.exclusive(a.id, async () => {});
      expect(k.live.has(db(a))).toBe(false);
      await p.use(c.id, async () => {});
      expect(k.live.has(db(c))).toBe(true);
      await p.closeAll();
    },
    T,
  );

  it(
    "a tenant being closed still holds its place: the use waits for the close to end",
    async () => {
      const [a, b, c] = [await tenantOf(owner()), await tenantOf(owner()), await tenantOf(owner())];
      const k = counted();
      const p = capped(k.backend);
      await p.use(a.id, async () => {});
      const ub = held(p, b.id);
      await until(() => ub.started());
      k.hold();
      const uc = held(p, c.id);
      // a is closed for c, and the close is held back.
      await until(() => k.c.asked === 1);
      await sleep(100);
      expect(uc.started()).toBe(false);
      expect(k.live.has(db(c))).toBe(false);
      k.release();
      await until(() => uc.started());
      expect(k.live.has(db(a))).toBe(false);
      ub.release();
      uc.release();
      await Promise.all([ub.done, uc.done]);
      await p.closeAll();
    },
    T,
  );

  it(
    "a tenant whose close failed keeps its place: the next idle one is closed instead",
    async () => {
      const [a, b, c] = [await tenantOf(owner()), await tenantOf(owner()), await tenantOf(owner())];
      const k = counted();
      const p = capped(k.backend, { onCloseFailure: () => {} });
      await p.use(a.id, async () => {});
      await p.use(b.id, async () => {});
      k.c.fails = 1;
      await p.use(c.id, async () => {});
      // a's close failed: it stays open, its place held; b was closed for c.
      expect([...k.live].sort()).toEqual([db(a), db(c)].sort());
      expect(k.c.asked).toBe(2);
      await p.closeAll();
    },
    T,
  );

  it(
    "an exclusive closes its tenant first: its place goes to a use in line while the exclusive runs",
    async () => {
      const [a, b] = [await tenantOf(owner()), await tenantOf(owner())];
      const k = counted();
      const p = capped(k.backend, { maxOpen: 1 });
      await p.use(a.id, async () => {});
      let inside!: () => void;
      const entered = new Promise<void>((r) => {
        inside = r;
      });
      let finish!: () => void;
      const finished = new Promise<void>((r) => {
        finish = r;
      });
      const ex = p.exclusive(a.id, async () => {
        inside();
        await finished;
      });
      await entered;
      expect(k.live.has(db(a))).toBe(false);
      await p.use(b.id, async () => {});
      expect(k.live.has(db(b))).toBe(true);
      finish();
      await ex;
      // a opens again: b, idle, is closed for it.
      await p.use(a.id, async () => {});
      expect([...k.live]).toEqual([db(a)]);
      await p.closeAll();
    },
    T,
  );

  it(
    "an opening that fails gives its place back",
    async () => {
      const a = await tenantOf(owner());
      const k = counted();
      const p = capped(k.backend, { maxOpen: 1 });
      await expect(
        p.use("tn_00000000000000000000000000" as TenantId, async () => {}),
      ).rejects.toMatchObject({ code: "unknown_tenant" });
      await p.use(a.id, async () => {});
      expect([...k.live]).toEqual([db(a)]);
      await p.closeAll();
    },
    T,
  );

  it(
    "closeAll refuses the uses in line with pool_closed, none left waiting",
    async () => {
      const [a, b] = [await tenantOf(owner()), await tenantOf(owner())];
      const k = counted();
      const p = capped(k.backend, { maxOpen: 1 });
      const ua = held(p, a.id);
      await until(() => ua.started());
      const waiting = p.use(b.id, async () => {});
      await sleep(50);
      const closing = p.closeAll();
      await expect(waiting).rejects.toMatchObject({ code: "pool_closed" });
      ua.release();
      await ua.done;
      await closing;
      expect(k.live.size).toBe(0);
    },
    T,
  );

  it(
    "uses of a tenant already open take no place: two at once with one place, one opening",
    async () => {
      const a = await tenantOf(owner());
      const k = counted();
      const p = capped(k.backend, { maxOpen: 1 });
      const u1 = held(p, a.id);
      const u2 = held(p, a.id);
      await until(() => u1.started() && u2.started());
      expect(k.order.filter((x) => x === db(a))).toHaveLength(1);
      u1.release();
      u2.release();
      await Promise.all([u1.done, u2.done]);
      await p.closeAll();
    },
    T,
  );

  it(
    "a database with no connection left (SQLSTATE 53300) is pool_full, told as the database's; the place comes back",
    async () => {
      const [a, b] = [await tenantOf(owner()), await tenantOf(owner())];
      const k = counted();
      const p = capped(k.backend, { maxOpen: 1 });
      k.state.refuse = true;
      await expect(p.use(a.id, async () => {})).rejects.toMatchObject({ code: "pool_full" });
      expect(full).toContain(`${a.id} database`);
      await p.use(b.id, async () => {});
      expect([...k.live]).toEqual([db(b)]);
      await p.closeAll();
    },
    T,
  );
});

describe("TenantPool: opening reconciles the deletion registry with the log", () => {
  it(
    "an entry left at intent in the control plane, the deletion confirmed in the log: pending",
    async () => {
      const u = owner();
      const e = await tenantOf(u);
      const p = pool();
      const ctx = () =>
        createOpsContext({
          tenant: e.id,
          actor: u,
          trigger: null,
          task: null,
          visibility: { kind: "all" },
          idempotency_window: 600_000,
          idempotency_key_window: 86_400_000,
          now: NOW,
          confirmation: null,
        });
      await p.use(e.id, async (t) => {
        await schemaDraft(t.store, ctx(), {
          document: {
            slot: "home",
            base_version: null,
            timezone: "UTC",
            tables: [
              {
                name: "lunches",
                kind: "base",
                description: "one row per lunch",
                time: { type: "none" },
                fields: [
                  { name: "amount", type: "text", required: true, description: "what it cost" },
                ],
              },
            ],
          },
        });
        await write(t.store, ctx(), {
          sv: 1,
          evidence: [{ kind: "user_message", text: "lunch was 45" }],
          ops: [{ table: "lunches", intent: "insert", set: { amount: "45" } }],
        });
        const source = await t.store.read(
          async (tx) =>
            (await tx.query<{ source_id: string }>("SELECT source_id FROM sources")).rows[0]
              ?.source_id as string,
        );
        const { binding } = await previewDeletion(t.store, { sources: [source] });
        await confirmDeletion(t.store, t.anchor, ctx(), { binding, handle: "dc_test" });
      });
      await p.closeAll();
      const [entry] = (await cp.anchors.read(e.id)).deletions;
      if (entry === undefined) throw new Error("the confirmation registered nothing");
      // As a crash after the tenant's transaction and before the registry's update leaves it.
      await cp.anchors.putDeletion(e.id, { ...entry, state: "intent" });
      const again = pool();
      await again.use(e.id, async () => {});
      expect((await cp.anchors.read(e.id)).deletions).toEqual([{ ...entry, state: "pending" }]);
      await again.closeAll();
    },
    T,
  );

  it(
    "reconciling failing of itself: reported, and the tenant serves; the next opening corrects it",
    async () => {
      const e = await tenantOf(owner());
      // A deletion the log has, the registry lacks: the correction (add) fails here.
      await cp.anchors.putDeletion(e.id, {
        deletion: `pi_${"X".repeat(16)}` as never,
        kind: "privacy",
        state: "intent",
        dueAt: NOW as never,
        confirmedSeq: 9,
        sources: [],
        positions: [],
      });
      const failing = new Proxy(cp, {
        get: (target, key) => {
          if (key !== "anchors") {
            const v = Reflect.get(target, key, target);
            return typeof v === "function" ? v.bind(target) : v;
          }
          return new Proxy(target.anchors, {
            get: (a, k) =>
              k === "removeDeletion"
                ? async () => {
                    throw Object.assign(new Error("the anchor store is down"), {
                      code: "anchor_down",
                    });
                  }
                : (() => {
                    const v = Reflect.get(a, k, a);
                    return typeof v === "function" ? v.bind(a) : v;
                  })(),
          });
        },
      }) as typeof cp;
      const told: string[] = [];
      const p = pool(60_000, {
        control: failing,
        onRegistryDeferred: (tenant, err) =>
          told.push(`${tenant} ${(err as { code?: string }).code}`),
      });
      // An intent entry with no deletion in the log is removed: here the removal fails.
      const tail = await p.use(e.id, (t) => t.store.read((tx) => readTail(tx)));
      expect(tail?.seq).toEqual(expect.any(Number));
      expect(told).toEqual([`${e.id} anchor_down`]);
      expect((await cp.anchors.read(e.id)).deletions).toHaveLength(1);
      await p.closeAll();
      const again = pool();
      await again.use(e.id, async () => {});
      expect((await cp.anchors.read(e.id)).deletions).toEqual([]);
      await again.closeAll();
    },
    T,
  );

  it(
    "an entry the log cannot have reached: the tenant does not serve, the deletion and both states named",
    async () => {
      const e = await tenantOf(owner());
      const lost = `pi_${"Y".repeat(16)}` as never;
      await cp.anchors.putDeletion(e.id, {
        deletion: lost,
        kind: "privacy",
        state: "pending",
        dueAt: NOW as never,
        confirmedSeq: 9,
        sources: [],
        positions: [],
      });
      const p = pool();
      const err = await p
        .use(e.id, async () => {})
        .then(
          () => undefined,
          (x: unknown) => x as { code?: string; message?: string },
        );
      expect(err?.code).toBe("log_behind_deletion_registry");
      expect(err?.message).toContain(`${lost} (registry pending, log none)`);
      // Nothing corrected: the entry is as it was.
      expect((await cp.anchors.read(e.id)).deletions.map((d) => d.state)).toEqual(["pending"]);
      await p.closeAll();
    },
    T,
  );
});

// The server's scan carries out the deletions due by `runDue` (02-architecture «Background tasks», «Physical erasure on time»;
// 03-deletion «Cancelling a deletion and the grace period»): each tenant is opened as a use does, a deletion not carried out is told, a tenant
// that does not open is told with no deletion, and none of it throws.
describe("TenantPool.runDue: the deletions that fell due", () => {
  /** Due 24 hours after the confirmation at NOW. */
  const BEFORE_DUE = "2026-11-21T09:59:59.000Z";
  const DUE = "2026-11-21T10:00:00.000Z";
  const switches = { failWrites: false };
  const failing: StorageBackend = {
    open: async (ref, opts) => {
      const s = await backend.open(ref, opts);
      return new Proxy(s, {
        get(target, k) {
          const v = Reflect.get(target, k);
          if (k === "write")
            return (fn: never) =>
              switches.failWrites
                ? Promise.reject(new Error("PROBE write failed"))
                : (v as (f: never) => Promise<unknown>).call(target, fn);
          return typeof v === "function" ? v.bind(target) : v;
        },
      });
    },
  };

  /** A tenant with one lunch said and its words deleted (confirmed at NOW); the deletion's ID. */
  async function tenantWithDeletion(p: TenantPool): Promise<{ id: TenantId; deletion: string }> {
    const u = owner();
    const e = await tenantOf(u);
    const ctx = () =>
      createOpsContext({
        tenant: e.id,
        actor: u,
        trigger: null,
        task: null,
        visibility: { kind: "all" },
        idempotency_window: 600_000,
        idempotency_key_window: 86_400_000,
        now: NOW,
        confirmation: null,
      });
    const deletion = await p.use(e.id, async (t) => {
      await schemaDraft(t.store, ctx(), {
        document: {
          slot: "home",
          base_version: null,
          timezone: "UTC",
          tables: [
            {
              name: "lunches",
              kind: "base",
              description: "one row per lunch",
              time: { type: "none" },
              fields: [
                { name: "amount", type: "text", required: true, description: "what it cost" },
              ],
            },
          ],
        },
      });
      await write(t.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "lunch was 45" }],
        ops: [{ table: "lunches", intent: "insert", set: { amount: "45" } }],
      });
      const source = await t.store.read(
        async (tx) =>
          (await tx.query<{ source_id: string }>("SELECT source_id FROM sources")).rows[0]
            ?.source_id as string,
      );
      const { binding } = await previewDeletion(t.store, { sources: [source] });
      const r = await confirmDeletion(t.store, t.anchor, ctx(), { binding, handle: "dc_due" });
      return r.deletion.id;
    });
    return { id: e.id, deletion };
  }
  const stateOf = (p: TenantPool, tenant: TenantId, deletion: string) =>
    p.use(
      tenant,
      async (t) =>
        (
          await t.store.read((tx) =>
            tx.query<{ state: string }>("SELECT state FROM deletions WHERE id = $1", [deletion]),
          )
        ).rows[0]?.state,
    );
  const tombstones = (p: TenantPool, tenant: TenantId) =>
    p.use(
      tenant,
      async (t) =>
        (
          await t.store.read((tx) =>
            tx.query<{ n: number }>(
              "SELECT count(*)::int AS n FROM log_events WHERE type = 'deletion.executed'",
            ),
          )
        ).rows[0]?.n,
    );

  it(
    "carries out a due deletion of each tenant given, none before its time, and tells nothing",
    async () => {
      const told: string[] = [];
      const p = pool(60_000, { onDeletionDeferred: (t, d, r) => told.push(`${t} ${d} ${r}`) });
      const a = await tenantWithDeletion(p);
      const b = await tenantWithDeletion(p);
      await p.runDue([a.id, b.id], BEFORE_DUE);
      expect(await stateOf(p, a.id, a.deletion)).toBe("pending");
      expect(await tombstones(p, a.id)).toBe(0);
      await p.runDue([a.id, b.id], DUE);
      expect(await stateOf(p, a.id, a.deletion)).toBe("executed");
      expect(await stateOf(p, b.id, b.deletion)).toBe("executed");
      expect(await tombstones(p, a.id)).toBe(1);
      expect((await cp.anchors.read(a.id)).deletions.map((d) => d.state)).toEqual(["executed"]);
      expect(told).toEqual([]);
      await p.closeAll();
    },
    T,
  );

  it(
    "a request's use that saw the tenant frozen (deleting) and finds it purging as it opens: refused, its storage not opened",
    async () => {
      const u = owner();
      const e = await tenantOf(u);
      const opens = () => opened.get(e.ref.kind === "postgres" ? e.ref.database : "") ?? 0;
      const before = opens();
      const set = (state: "deleting" | "purging") =>
        control.write((tx) =>
          tx.query(
            `UPDATE tenants SET state = $3, deletion = 'td_${"Q".repeat(26)}',
               deletion_started_at = $2, deletion_due_at = $2, deletion_prior = 'active' WHERE id = $1`,
            [e.id, NOW, state],
          ),
        );
      await set("deleting");
      // The entry as the request's authentication read it, before the deletion passed its point
      // of no return.
      const seen = await cp.tenant(e.id);
      expect(seen?.deletion?.state).toBe("deleting");
      await set("purging");
      const p = pool(60_000);
      await expect(
        p.use(e.id, async () => "x", { entry: seen as TenantEntry }),
      ).rejects.toMatchObject({ code: "tenant_deleting" });
      expect(opens()).toBe(before);
      await p.closeAll();
    },
    T,
  );

  it(
    "a tenant past its point of no return (purging): any use refused, an open one closed and not opened again",
    async () => {
      const u = owner();
      const e = await tenantOf(u);
      const reopenedOrOpened = () =>
        opened.get(e.ref.kind === "postgres" ? e.ref.database : "") ?? 0;
      const p = pool(60_000);
      await p.use(e.id, async () => {});
      const before = reopenedOrOpened();
      await control.write((tx) =>
        tx.query(
          `UPDATE tenants SET state = 'purging', deletion = 'td_${"P".repeat(26)}',
             deletion_started_at = $2, deletion_due_at = $2, deletion_prior = 'active' WHERE id = $1`,
          [e.id, NOW],
        ),
      );
      for (const o of [{}, { internal: true as const }, { background: true as const }]) {
        await expect(p.use(e.id, async () => "x", o)).rejects.toMatchObject({
          code: "tenant_deleting",
        });
      }
      expect(reopenedOrOpened()).toBe(before);
      await p.closeAll();
    },
    T,
  );

  it(
    "a revoke a cancellation of an earlier release left: put right on opening, not while the tenant is frozen",
    async () => {
      const u = owner();
      const e = await tenantOf(u);
      const ctx = (now: string) => () =>
        createOpsContext({
          tenant: e.id,
          actor: u,
          trigger: null,
          task: null,
          visibility: { kind: "all" },
          idempotency_window: 600_000,
          idempotency_key_window: 86_400_000,
          now,
          confirmation: null,
        });
      const first = pool(60_000);
      const { pending } = await first.use(e.id, (t) => leaveRevoke(t, ctx(NOW)));
      await first.closeAll();
      await control.write((tx) =>
        tx.query(
          `UPDATE tenants SET state = 'deleting', deletion = 'td_${"G".repeat(26)}',
             deletion_started_at = $2, deletion_due_at = $2, deletion_prior = 'active' WHERE id = $1`,
          [e.id, NOW],
        ),
      );
      const told: string[] = [];
      const p = pool(60_000, {
        now: () => DUE,
        onRowNotRepaired: (t, row, code) => told.push(`${t} ${row} ${code}`),
      });
      expect(await p.use(e.id, (t) => revokesLeft(t.store))).toBeGreaterThan(0);
      await control.write((tx) =>
        tx.query(
          `UPDATE tenants SET state = 'active', deletion = NULL, deletion_started_at = NULL,
             deletion_due_at = NULL, deletion_prior = NULL WHERE id = $1`,
          [e.id],
        ),
      );
      expect(await p.use(e.id, (t) => revokesLeft(t.store))).toBe(0);
      for (const d of pending) expect(await stateOf(p, e.id, d)).toBe("executed");
      expect(told).toEqual([]);
      await p.closeAll();
    },
    T,
  );

  it(
    "a deleted value an earlier release left in a retired version's tables: removed on opening, not while the tenant is frozen",
    async () => {
      const u = owner();
      const e = await tenantOf(u);
      const ctx = (now: string) => () =>
        createOpsContext({
          tenant: e.id,
          actor: u,
          trigger: null,
          task: null,
          visibility: { kind: "all" },
          idempotency_window: 600_000,
          idempotency_key_window: 86_400_000,
          now,
          confirmation: null,
        });
      const first = pool(60_000);
      await first.use(e.id, (t) => leaveValue({ ...t, tenant: e.id }, ctx(NOW)));
      await first.closeAll();
      await control.write((tx) =>
        tx.query(
          `UPDATE tenants SET state = 'deleting', deletion = 'td_${"H".repeat(26)}',
             deletion_started_at = $2, deletion_due_at = $2, deletion_prior = 'active' WHERE id = $1`,
          [e.id, NOW],
        ),
      );
      const told: string[] = [];
      const p = pool(60_000, {
        now: () => DUE,
        onRowNotRepaired: (t, row, code) => told.push(`${t} ${row} ${code}`),
      });
      expect(await p.use(e.id, (t) => valuesLeft(t.store))).toBeGreaterThan(0);
      await control.write((tx) =>
        tx.query(
          `UPDATE tenants SET state = 'active', deletion = NULL, deletion_started_at = NULL,
             deletion_due_at = NULL, deletion_prior = NULL WHERE id = $1`,
          [e.id],
        ),
      );
      expect(await p.use(e.id, (t) => valuesLeft(t.store))).toBe(0);
      expect(told).toEqual([]);
      await p.closeAll();
    },
    T,
  );

  it(
    "a tenant frozen by a whole tenant's deletion: no due deletion carried out, no internal or background use; a request's opening (a revocation) carries out nothing; withdrawn, the next use opens it again and does",
    async () => {
      const freeze = (t: TenantId, state: "deleting" | "active") =>
        control.write((tx) =>
          tx.query(
            state === "deleting"
              ? `UPDATE tenants SET state = 'deleting', deletion = 'td_${"F".repeat(26)}',
                   deletion_started_at = $2, deletion_due_at = $2, deletion_prior = 'active'
                 WHERE id = $1`
              : `UPDATE tenants SET state = 'active', deletion = NULL, deletion_started_at = NULL,
                   deletion_due_at = NULL, deletion_prior = NULL WHERE id = $1`,
            state === "deleting" ? [t, NOW] : [t],
          ),
        );
      const told: string[] = [];
      const residue = {
        afterDue: async (t: string) => {
          told.push(`afterDue ${t}`);
          return undefined;
        },
        opened: async (t: string) => {
          told.push(`opened ${t}`);
          return undefined;
        },
      };
      const reopened: string[] = [];
      const first = pool(60_000);
      const a = await tenantWithDeletion(first);
      await first.closeAll();
      // Open when the freeze comes: the scan's use and the upkeep's are refused.
      const deferred: string[] = [];
      const p0 = pool(60_000, {
        residue,
        now: () => NOW,
        onDeletionDeferred: (t, _d, r) => deferred.push(`${t} ${r}`),
      });
      await p0.use(a.id, async () => {});
      await freeze(a.id, "deleting");
      await p0.runDue([a.id], DUE);
      expect(deferred).toEqual([`${a.id} tenant_deleting`]);
      await expect(p0.use(a.id, async () => "x", { internal: true })).rejects.toMatchObject({
        code: "tenant_deleting",
      });
      await p0.cleanUpArtifactRequests(DUE);
      await p0.closeAll();

      // Closed when the freeze comes: a request's use (what a revocation makes) opens it with no
      // due deletion carried out and no residue clean-up told.
      told.length = 0;
      const p = pool(60_000, {
        residue,
        now: () => DUE,
        onReopen: (t, why) => reopened.push(`${t} ${why}`),
      });
      expect(await stateOf(p, a.id, a.deletion)).toBe("pending");
      expect(await tombstones(p, a.id)).toBe(0);
      expect(told).toEqual([]);
      // Withdrawn: the next use opens it again, and that opening carries it out.
      await freeze(a.id, "active");
      expect(await stateOf(p, a.id, a.deletion)).toBe("executed");
      expect(reopened).toEqual([`${a.id} withdrawn`]);
      expect(told).toEqual([`opened ${a.id}`]);
      await p.closeAll();
    },
    T,
  );

  it(
    "a whole slot's deletion due while the tenant is frozen: not carried out by the scan or by a request's opening; withdrawn, the opening after carries it out",
    async () => {
      const u = owner();
      const e = await tenantOf(u);
      const ctx = () =>
        createOpsContext({
          tenant: e.id,
          actor: u,
          trigger: null,
          task: null,
          visibility: { kind: "all" },
          idempotency_window: 600_000,
          idempotency_key_window: 86_400_000,
          now: NOW,
          confirmation: null,
        });
      const first = pool(60_000);
      const { deletion, due } = await first.use(e.id, async (t) => {
        await schemaDraft(t.store, ctx(), {
          document: {
            slot: "home",
            base_version: null,
            timezone: "UTC",
            tables: [
              {
                name: "lunches",
                kind: "base",
                description: "one row per lunch",
                time: { type: "none" },
                fields: [
                  { name: "amount", type: "text", required: true, description: "what it cost" },
                ],
              },
            ],
          },
        });
        const slot = await t.store.read(
          async (tx) =>
            (await tx.query<{ id: string }>("SELECT id FROM slots")).rows[0]?.id as string,
        );
        const { binding } = await previewSlotDeletion(t.store, ctx(), { slot_id: slot });
        const r = await confirmSlotDeletion(t.store, t.anchor, ctx(), {
          binding,
          handle: "dc_slot",
        });
        return { deletion: r.deletion.id, due: r.deletion.expires_at };
      });
      await first.closeAll();
      const freeze = (on: boolean) =>
        control.write((tx) =>
          tx.query(
            on
              ? `UPDATE tenants SET state = 'deleting', deletion = 'td_${"S".repeat(26)}',
                   deletion_started_at = $2, deletion_due_at = $2, deletion_prior = 'active'
                 WHERE id = $1`
              : `UPDATE tenants SET state = 'active', deletion = NULL, deletion_started_at = NULL,
                   deletion_due_at = NULL, deletion_prior = NULL WHERE id = $1`,
            on ? [e.id, NOW] : [e.id],
          ),
        );
      await freeze(true);
      const deferred: string[] = [];
      const reopened: string[] = [];
      const p = pool(60_000, {
        now: () => due,
        onDeletionDeferred: (t, _d, r) => deferred.push(`${t} ${r}`),
        onReopen: (t, why) => reopened.push(`${t} ${why}`),
      });
      await p.runDue([e.id], due);
      expect(deferred).toEqual([`${e.id} tenant_deleting`]);
      expect(await stateOf(p, e.id, deletion)).toBe("pending");
      expect(await tombstones(p, e.id)).toBe(0);
      await freeze(false);
      expect(await stateOf(p, e.id, deletion)).toBe("executed");
      expect(reopened).toEqual([`${e.id} withdrawn`]);
      await p.closeAll();
    },
    T,
  );

  it(
    "the residue clean-up is told after a scan that carried out deletions, and after every opening with what it carried out",
    async () => {
      const told: string[] = [];
      const residue = {
        afterDue: async (t: string, d: { executed: readonly { id: string }[] }) => {
          told.push(`afterDue ${t} ${d.executed.map((x) => x.id).join(",")}`);
          return undefined;
        },
        opened: async (t: string, d: { executed: readonly { id: string }[] }) => {
          told.push(`opened ${t} ${d.executed.length}`);
          return undefined;
        },
      };
      const p = pool(60_000, { residue });
      const a = await tenantWithDeletion(p);
      // Its opening: nothing due yet, told all the same (one not done before is tried again).
      expect(told).toEqual([`opened ${a.id} 0`]);
      await p.runDue([a.id], BEFORE_DUE);
      expect(told).toHaveLength(1);
      await p.runDue([a.id], DUE);
      expect(told).toEqual([`opened ${a.id} 0`, `afterDue ${a.id} ${a.deletion}`]);
      await p.closeAll();

      // An opening that carries out the deletion due: told with it, and no scan needed.
      const first = pool(60_000);
      const b = await tenantWithDeletion(first);
      await first.closeAll();
      told.length = 0;
      const later = pool(60_000, { residue, now: () => DUE });
      expect(await stateOf(later, b.id, b.deletion)).toBe("executed");
      expect(told).toEqual([`opened ${b.id} 1`]);
      await later.closeAll();
    },
    T,
  );

  it(
    "a lent tenant tells the residue clean-up of the tombstones a use put (an immediate whole slot's deletion), with its tenant; none without a clean-up",
    async () => {
      const told: string[] = [];
      const residue = {
        afterDue: async (t: string, d: { executed: readonly { id: string; seq: number }[] }) => {
          told.push(`afterDue ${t} ${d.executed.map((x) => `${x.id}@${x.seq}`).join(",")}`);
          return undefined;
        },
        opened: async () => undefined,
      };
      const p = pool(60_000, { residue });
      const a = await tenantWithDeletion(p);
      await p.use(a.id, async (t) => t.afterTombstones?.({ executed: [{ id: "pi_X", seq: 9 }] }));
      expect(told).toEqual([`afterDue ${a.id} pi_X@9`]);
      await p.closeAll();
      const bare = pool(60_000);
      const b = await tenantWithDeletion(bare);
      expect(await bare.use(b.id, async (t) => t.afterTombstones)).toBeUndefined();
      await bare.closeAll();
    },
    T,
  );

  it(
    "a deletion not carried out is told with its tenant, ID and reason, stays pending, and the next run carries it out",
    async () => {
      const told: string[] = [];
      const p = pool(60_000, {
        backend: failing,
        onDeletionDeferred: (t, d, r) => told.push(`${t} ${d} ${r}`),
      });
      const a = await tenantWithDeletion(p);
      switches.failWrites = true;
      try {
        await expect(p.runDue([a.id], DUE)).resolves.toBeUndefined();
      } finally {
        switches.failWrites = false;
      }
      expect(told).toEqual([`${a.id} ${a.deletion} error`]);
      expect(await stateOf(p, a.id, a.deletion)).toBe("pending");
      await p.runDue([a.id], DUE);
      expect(await stateOf(p, a.id, a.deletion)).toBe("executed");
      expect(told).toHaveLength(1);
      await p.closeAll();
    },
    T,
  );

  it(
    "a tenant that does not open (unknown, or refused) is told with no deletion, the others still run, nothing thrown",
    async () => {
      const told: string[] = [];
      const p = pool(60_000, { onDeletionDeferred: (t, d, r) => told.push(`${t} [${d}] ${r}`) });
      const unknown = "tn_00000000000000000000000000" as TenantId;
      const refused = await tenantOf(owner());
      // An entry the log cannot have reached: the tenant does not serve.
      await cp.anchors.putDeletion(refused.id, {
        deletion: `pi_${"Z".repeat(16)}` as never,
        kind: "privacy",
        state: "pending",
        dueAt: NOW as never,
        confirmedSeq: 9,
        sources: [],
        positions: [],
      });
      const good = await tenantWithDeletion(p);
      await expect(p.runDue([unknown, refused.id, good.id], DUE)).resolves.toBeUndefined();
      expect(told).toEqual([
        `${unknown} [] unknown_tenant`,
        `${refused.id} [] log_behind_deletion_registry`,
      ]);
      expect(await stateOf(p, good.id, good.deletion)).toBe("executed");
      await p.closeAll();
    },
    T,
  );

  it(
    "a report that throws is not the pool's failure",
    async () => {
      const p = pool(60_000, {
        onDeletionDeferred: () => {
          throw new Error("PROBE the report failed");
        },
      });
      const unknown = "tn_00000000000000000000000000" as TenantId;
      const good = await tenantWithDeletion(p);
      await expect(p.runDue([unknown, good.id], DUE)).resolves.toBeUndefined();
      expect(await stateOf(p, good.id, good.deletion)).toBe("executed");
      await p.closeAll();
    },
    T,
  );

  // Another process commits a revocation between the opening's read of the log's end and its read
  // of the anchor, and advances the high water as it commits (03-deletion «Connection state»): an end read
  // before that mark is not a log that went back. One process here: the revocation runs on the
  // storage being opened, from the anchor's first read by the opening.
  it.each([
    ["with one process", undefined],
    ["with holders across processes", { held: async () => false, take: async () => undefined }],
  ] as const)(
    "an opening %s is not refused for a revocation another process committed meanwhile",
    async (_, holders) => {
      const e = await tenantOf(owner());
      const ctx = () =>
        createOpsContext({
          tenant: e.id,
          actor: e.owner,
          trigger: null,
          task: null,
          visibility: { kind: "all" },
          idempotency_key_window: 0,
          idempotency_window: 0,
          now: NOW,
          confirmation: null,
        });
      const first = pool();
      const phone = await first.use(
        e.id,
        async (t) => (await issueConnection(t.store, ctx(), { name: "phone", via: "token" })).id,
      );
      await first.closeAll();

      let opening: TenantStore | undefined;
      let armed = true;
      const anchors = new Proxy(cp.anchors, {
        get(target, k) {
          if (k === "read") {
            return async (tenant: TenantId) => {
              if (armed && opening !== undefined) {
                armed = false;
                await revokeConnection(opening, target, ctx(), { id: phone });
              }
              return target.read(tenant);
            };
          }
          const v = Reflect.get(target, k);
          return typeof v === "function" ? v.bind(target) : v;
        },
      });
      const control = new Proxy(cp, {
        get(target, k) {
          if (k === "anchors") return anchors;
          const v = Reflect.get(target, k);
          return typeof v === "function" ? v.bind(target) : v;
        },
      });
      const p = pool(60_000, {
        control,
        backend: {
          open: async (ref, opts) => {
            opening = await backend.open(ref, opts);
            return opening;
          },
        },
        ...(holders !== undefined ? { holders: holders as unknown as ImportHolders } : {}),
      });
      const end = await p.use(e.id, (t) => t.store.read((tx) => readTail(tx)));
      expect(armed).toBe(false);
      expect((await cp.anchors.read(e.id)).highWater).toBe(end?.seq);
      await p.closeAll();
    },
    T,
  );
});

describe("the clean-up of expired Artifact idempotency records (02-architecture §8 «Application-layer storage»)", () => {
  const EARLY = "2026-11-20T09:00:00.000Z";
  const PAST = "2026-11-20T09:30:00.000Z";
  const LATER = "2026-11-20T11:00:00.000Z";
  /** Records expiring at each instant given, keys `k0`, `k1`, …, in the tenant's storage. */
  const put = (store: OpenTenant["store"], expires: readonly string[]) =>
    store.write((tx) =>
      withAppStorage(tx, DEFAULT_APP_ROLE, async (a) => {
        for (const [i, at] of expires.entries())
          await a.query(
            `INSERT INTO ${APP_SCHEMA}.artifact_requests VALUES ($1, $2, 'h', $3, $4, 1, '1.0', NULL)`,
            [`u_${"1".repeat(26)}`, `r:k${i}`, at, `ar_${"A".repeat(16)}`],
          );
      }),
    );
  const openCount = (p: TenantPool) => p.stateForTests().slots.filter((x) => x.open).length;
  const left = (store: OpenTenant["store"]) =>
    store.read((tx) =>
      withAppStorage(tx, DEFAULT_APP_ROLE, async (a) =>
        (
          await a.query<{ request_key: string }>(
            `SELECT request_key FROM ${APP_SCHEMA}.artifact_requests ORDER BY request_key`,
          )
        ).rows.map((r) => r.request_key),
      ),
    );

  it(
    "when a tenant is opened, and before it is closed",
    async () => {
      const e = await tenantOf(owner());
      let clock = EARLY;
      const p = pool(60_000, { now: () => clock });
      await p.use(e.id, (t) => put(t.store, [PAST, LATER]));
      // Closed at NOW: what expired by then goes first.
      clock = NOW;
      await p.closeAll();
      clock = EARLY;
      const q = pool(60_000, { now: () => clock });
      expect(await q.use(e.id, (t) => left(t.store))).toEqual(["r:k1"]);
      await q.closeAll();
      // Opened at LATER, after a close at EARLY that deleted nothing: on opening.
      const r = pool(60_000, { now: () => EARLY });
      await r.use(e.id, (t) => put(t.store, [PAST]));
      await r.closeAll();
      const later = pool(60_000, { now: () => LATER });
      expect(await later.use(e.id, (t) => left(t.store))).toEqual([]);
      await later.closeAll();
    },
    T,
  );

  it(
    "the service's own use: it runs while the tenant has its bound of uses in flight",
    async () => {
      const e = await tenantOf(owner());
      const failed: unknown[] = [];
      const p = pool(60_000, {
        now: () => EARLY,
        admission: new TenantAdmission(1, { now: () => 0 }),
        onRequestsCleanupFailed: (_t, err) => failed.push(err),
      });
      await p.use(e.id, (t) => put(t.store, [PAST]));
      let release = () => {};
      const held = new Promise<void>((r) => {
        release = r;
      });
      const busy = p.use(e.id, async () => held);
      await p.cleanUpArtifactRequests(NOW);
      release();
      await busy;
      // Not refused for the bound (requests_max would be reported): the expired record is gone.
      expect(failed).toEqual([]);
      expect(await p.use(e.id, (t) => left(t.store))).toEqual([]);
      await p.closeAll();
    },
    T,
  );

  it(
    "the share index's rows left behind go on opening and every hour; another tenant's stay",
    async () => {
      const [e, other] = [await tenantOf(owner()), await tenantOf(owner())];
      const failed: unknown[] = [];
      const p = pool(60_000, { onRequestsCleanupFailed: (_t, err) => failed.push(err) });
      const row = (share: string, tenant: string, restores: number) =>
        control.write((tx) =>
          tx.query("INSERT INTO artifact_share_index VALUES ($1, $1, 'A', $2, $1, 'vw', $3, $4)", [
            share,
            tenant,
            restores,
            NOW,
          ]),
        );
      const rows = async () =>
        (
          await control.read((tx) =>
            tx.query<{ share: string }>(
              "SELECT share FROM artifact_share_index WHERE tenant IN ($1, $2) ORDER BY share",
              [e.id, other.id],
            ),
          )
        ).rows.map((r) => r.share);
      const of = (name: string) => `${name}-${e.id}`;
      await row(of("a-left"), e.id, 0);
      // From before a restore, its Artifact not there after it.
      await row(of("b-restored"), e.id, -1);
      await row(of("c-other"), other.id, 0);
      await p.use(e.id, async () => {});
      expect(await rows()).toEqual([of("c-other")]);
      await row(of("a-left"), e.id, 0);
      await p.cleanUpArtifactRequests(NOW);
      expect(await rows()).toEqual([of("c-other")]);
      expect(failed).toEqual([]);
      await p.closeAll();
    },
    T,
  );

  it(
    "every hour in the tenants open, without opening a closed one or holding an idle one open",
    async () => {
      const open = await tenantOf(owner());
      const closed = await tenantOf(owner());
      // Idle 2 s: `closed` used 1.2 s before `open`, so it closes 0.8 s after `open`'s use ends,
      // while `open` waits until 2 s after it. A clean-up that counted as a use would hold `open`
      // until 2 s after the clean-up, at least 2.8 s after its use.
      const p = pool(2_000, { now: () => EARLY });
      await p.use(closed.id, (t) => put(t.store, [PAST]));
      await sleep(1_200);
      await p.use(open.id, (t) => put(t.store, [PAST, LATER]));
      const usedAt = performance.now();
      await until(() => openCount(p) === 1);
      const closedOpenings = opened.get(databaseOf(closed.id)) ?? 0;
      const openOpenings = opened.get(databaseOf(open.id)) ?? 0;
      await p.cleanUpArtifactRequests(NOW);
      expect(opened.get(databaseOf(closed.id)) ?? 0).toBe(closedOpenings);
      // Its idle time runs from its last use, not from the clean-up: closed 2.4 s after it.
      await sleep(Math.max(0, 2_400 - (performance.now() - usedAt)));
      expect(openCount(p)).toBe(0);
      expect(await p.use(open.id, (t) => left(t.store))).toEqual(["r:k1"]);
      expect(opened.get(databaseOf(open.id)) ?? 0).toBe(openOpenings + 1);
      expect(await p.use(closed.id, (t) => left(t.store))).toEqual(["r:k0"]);
      await p.closeAll();
    },
    T,
  );

  it(
    "a tenant closed while the hourly run waits for it is left closed: nothing opened, nothing run",
    async () => {
      const e = await tenantOf(owner());
      const p = pool(60_000, { now: () => EARLY });
      await p.use(e.id, (t) => put(t.store, [PAST]));
      const openings = opened.get(databaseOf(e.id)) ?? 0;
      // The run takes the tenant as open, then waits (reading the directory) while an exclusive
      // closes it and holds it.
      let release: (() => void) | undefined;
      const run = p.cleanUpArtifactRequests(NOW);
      const held = p.exclusive(e.id, () => new Promise<void>((r) => (release = r)));
      await until(() => release !== undefined);
      release?.();
      await held;
      await run;
      expect(openCount(p)).toBe(0);
      expect(opened.get(databaseOf(e.id)) ?? 0).toBe(openings);
      // Not cleaned up then: the next opening does it (at EARLY nothing has expired yet).
      expect(await p.use(e.id, (t) => left(t.store))).toEqual(["r:k0"]);
      await p.closeAll();
    },
    T,
  );

  it(
    "an import or a restore holding the tenant: skipped, not told as a failure",
    async () => {
      const e = await tenantOf(owner());
      const told: unknown[] = [];
      const p = pool(60_000, {
        now: () => EARLY,
        onRequestsCleanupFailed: (_t, err) => told.push(err),
      });
      await p.use(e.id, (t) => put(t.store, [PAST]));
      let release: (() => void) | undefined;
      const run = p.cleanUpArtifactRequests(NOW);
      const held = p.exclusive(e.id, () => new Promise<void>((r) => (release = r)), {
        refuse: "importing",
      });
      await run;
      await until(() => release !== undefined);
      release?.();
      await held;
      expect(told).toEqual([]);
      await p.closeAll();
    },
    T,
  );
});
