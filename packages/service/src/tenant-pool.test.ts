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
  createOpsContext,
  createTenant,
  importIntoStaging,
  migrationStep,
  previewDeletion,
  type ReadEntry,
  readBufferOf,
  readTail,
  runImport,
  type StorageBackend,
  schemaDraft,
  type TenantRef,
  type TenantStore,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { startMigrationForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import { type BuildLocks, BuildScheduler, type BuildSchedulerOptions } from "./build-scheduler.ts";
import type { TenantEntry, TenantId } from "./control-plane.ts";
import { initControlPlane, type ServerControlPlane } from "./server-control-plane.ts";
import { createServerTenant, databaseOf } from "./server-tenant.ts";
import { TenantPool, type TenantPoolOptions } from "./tenant-pool.ts";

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
    "a tenant whose store was severed, in use or idle, is opened again at its next use (02-architecture §7 «控制面库断开»)",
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

  // 02-architecture §8 «重入», one case for each place an import can stop, each state made by the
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

// A migration a crash left started (08-schema-migration «失败与崩溃»): opening serves at once, on the
// earlier version, and sets the tenant directory's migrations building by the log (02-architecture
// §4 `openTenant`, §5 `tenants` «对上»); the build scheduler (§7 «推进迁移») finds it there, takes
// its lock, and goes on with it step by step until it switches, then takes it off.
describe("TenantPool and BuildScheduler: a migration left started", () => {
  const M = `m_${"4".repeat(16)}`;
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
  /** A tenant with a run written and migration `id` to metres confirmed, its build never run. */
  async function leftStarted(id = M): Promise<TenantEntry> {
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
    const p = pool();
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
        startMigrationForTests(tx, { slot, from: 1, to: 2, id, actor: u, now: NOW }),
      );
    });
    await p.closeAll();
    return e;
  }
  const states = (t: { store: TenantStore }) =>
    t.store.read(
      async (tx) => (await tx.query<{ state: string }>("SELECT state FROM migrations")).rows,
    );
  /** Locks a test decides on, each take and release noted. */
  function locks(had = (_t: TenantId, _m: string) => true) {
    const told: string[] = [];
    const l: BuildLocks = {
      take: async (t, m) => {
        told.push(`take ${m}`);
        return had(t, m);
      },
      release: async (_t, m) => {
        told.push(`release ${m}`);
      },
    };
    return { l, told };
  }
  const scheduler = (p: TenantPool, l: BuildLocks, more: Partial<BuildSchedulerOptions> = {}) =>
    new BuildScheduler({
      directory: cp,
      locks: l,
      use: (tenant, fn) => p.use(tenant, fn),
      now: () => NOW,
      owner: () => ({ process: "test", connection: 1 }),
      scanMs: 60_000,
      ...more,
    });
  /** The scheduler's turns until it goes on with nothing. */
  async function settle(b: BuildScheduler): Promise<void> {
    for (let i = 0; i < 100; i++) {
      await b.scan();
      await new Promise((r) => setTimeout(r, 20));
      if (b.held.length === 0) return;
    }
    throw new Error("the scheduler did not settle");
  }

  it(
    "opening serves on the earlier version and records it; the scheduler switches it and takes it off",
    async () => {
      const e = await leftStarted();
      // A confirmation that recorded its migration and never committed: not in the log at all.
      await cp.addBuildingMigration(e.id, `m_${"5".repeat(16)}`);
      const p = pool();
      expect(await p.use(e.id, states)).toEqual([{ state: "started" }]);
      expect(await cp.buildingMigrations(e.id)).toEqual([M]);
      const { l, told } = locks();
      const b = scheduler(p, l);
      await settle(b);
      expect(await p.use(e.id, states)).toEqual([{ state: "switched" }]);
      expect(await cp.buildingMigrations(e.id)).toEqual([]);
      expect(told).toEqual([`take ${M}`, `release ${M}`]);
      await b.stop();
      await p.closeAll();
    },
    T,
  );

  it(
    "its lock not had: not gone on with; a tenant the directory records and the log has not: set by the log",
    async () => {
      const e = await leftStarted(`m_${"6".repeat(16)}`);
      const stale = `m_${"7".repeat(16)}`;
      const p = pool();
      await p.use(e.id, async () => {});
      await cp.addBuildingMigration(e.id, stale);
      const { l, told } = locks((_t, m) => m === stale);
      const b = scheduler(p, l);
      await settle(b);
      expect(await p.use(e.id, states)).toEqual([{ state: "started" }]);
      expect(await cp.buildingMigrations(e.id)).toEqual([`m_${"6".repeat(16)}`]);
      expect(told).toEqual([`take m_${"6".repeat(16)}`, `take ${stale}`, `release ${stale}`]);
      await b.stop();
      await p.closeAll();
    },
    T,
  );

  it(
    "made by a newer process: let go at once and not tried again while this one runs",
    async () => {
      const m = `m_${"8".repeat(16)}`;
      const e = await leftStarted(m);
      const p = pool();
      // The build started by a step, then read as made by a newer conversion semantics.
      await p.use(e.id, (t) => migrationStep(t.store, { id: m, now: NOW }));
      await p.use(e.id, (t) =>
        t.store.write((tx) => tx.query("UPDATE migration_builds SET semantics = semantics + 1")),
      );
      const { l, told } = locks();
      const b = scheduler(p, l);
      await settle(b);
      await b.scan();
      await settle(b);
      await b.stop();
      // The directory is shared with the other cases: only this one's lock is looked at.
      expect(told.filter((x) => x.endsWith(m))).toEqual([`take ${m}`, `release ${m}`]);
      expect(await p.use(e.id, states)).toEqual([{ state: "started" }]);
      expect(await cp.buildingMigrations(e.id)).toEqual([m]);
      await p.closeAll();
    },
    T,
  );

  it(
    "made by a newer process, the tenant open: its lock not taken; not open: let go and the tenant opened for it closed",
    async () => {
      const m = `m_${"2".repeat(16)}`;
      const e = await leftStarted(m);
      const made = pool();
      await made.use(e.id, (t) => migrationStep(t.store, { id: m, now: NOW }));
      await made.use(e.id, (t) =>
        t.store.write((tx) => tx.query("UPDATE migration_builds SET semantics = semantics + 1")),
      );
      await made.closeAll();
      const mine = (told: string[]) => told.filter((x) => x.endsWith(m));
      // Open already: the build state looked at, no lock tried, now or at a later turn.
      const p = pool();
      await p.use(e.id, async () => {});
      const open = locks();
      const b = scheduler(p, open.l, {
        isOpen: (t) => p.isOpen(t),
        closeUnused: (t) => p.closeUnused(t),
      });
      await settle(b);
      await b.scan();
      await b.stop();
      expect(mine(open.told)).toEqual([]);
      expect(p.isOpen(e.id)).toBe(true);
      await p.closeAll();
      // Not open: opened for the build, the lock let go at once and the tenant closed.
      const q = pool();
      const shut = locks();
      const c = scheduler(q, shut.l, {
        isOpen: (t) => q.isOpen(t),
        closeUnused: (t) => q.closeUnused(t),
      });
      await settle(c);
      await c.scan();
      await settle(c);
      await c.stop();
      expect(mine(shut.told)).toEqual([`take ${m}`, `release ${m}`]);
      expect(q.isOpen(e.id)).toBe(false);
      expect(await q.use(e.id, states)).toEqual([{ state: "started" }]);
      await q.closeAll();
    },
    T,
  );

  it(
    "the tenant closed: its build let go, and taken up again by a later turn",
    async () => {
      const m = `m_${"9".repeat(16)}`;
      const e = await leftStarted(m);
      const p = pool();
      // Opened: its migration recorded by the log.
      await p.use(e.id, async () => {});
      const { l, told } = locks();
      // This tenant's steps wait until the test lets them go on.
      let go = () => {};
      let gate = new Promise<void>((r) => {
        go = r;
      });
      const b = scheduler(p, l, {
        use: async (tenant, fn) => {
          if (tenant === e.id) await gate;
          return p.use(tenant, fn);
        },
      });
      const mine = () => b.held.filter((x) => x.startsWith(e.id));
      await b.scan();
      expect(mine()).toEqual([`${e.id} ${m}`]);
      b.tenantClosed(e.id);
      expect(mine()).toEqual([]);
      // The directory is shared with the other cases: only this one's lock is looked at.
      expect(told.filter((x) => x.endsWith(m))).toEqual([`take ${m}`, `release ${m}`]);
      // The step under way ends; the next turn takes the lock again and goes on to the switch.
      go();
      gate = Promise.resolve();
      await settle(b);
      await b.stop();
      expect(told.filter((x) => x.endsWith(m))).toEqual([
        `take ${m}`,
        `release ${m}`,
        `take ${m}`,
        `release ${m}`,
      ]);
      expect(await p.use(e.id, states)).toEqual([{ state: "switched" }]);
      expect(await cp.buildingMigrations(e.id)).toEqual([]);
      await p.closeAll();
    },
    T,
  );

  it(
    "the control database's connection broke and came back: the marks this process began under it withdrawn, another's left",
    async () => {
      const m = `m_${"3".repeat(16)}`;
      const e = await leftStarted(m);
      const p = pool();
      // The build started, then a batch mark of this process's first connection, and a switch
      // mark of another process, as their steps were cut.
      await p.use(e.id, (t) => migrationStep(t.store, { id: m, now: NOW }));
      const mark = (process: string) => JSON.stringify({ at: NOW, connection: 1, process });
      await p.use(e.id, (t) =>
        t.store.write((tx) =>
          tx.query("UPDATE migration_builds SET batch_mark = $1, switch_mark = $2", [
            mark("test"),
            mark("other"),
          ]),
        ),
      );
      const marks = () =>
        p.use(e.id, (t) =>
          t.store.read(
            async (tx) =>
              (
                await tx.query<{ batch_mark: string | null; switch_mark: string | null }>(
                  "SELECT batch_mark, switch_mark FROM migration_builds",
                )
              ).rows,
          ),
        );
      const { l } = locks();
      // The step the scheduler lends this tenant for waits until the test lets it go on.
      let go = () => {};
      const gate = new Promise<void>((r) => {
        go = r;
      });
      let lent = 0;
      let connection = 1;
      const b = scheduler(p, l, {
        owner: () => ({ process: "test", connection }),
        use: async (tenant, fn) => {
          if (tenant === e.id && lent++ === 0) await gate;
          return p.use(tenant, fn);
        },
      });
      await b.scan();
      expect(b.held.filter((x) => x.startsWith(e.id))).toEqual([`${e.id} ${m}`]);
      b.connectionLost();
      expect(b.held.filter((x) => x.startsWith(e.id))).toEqual([]);
      // Back on the second connection: the first one's mark withdrawn under the write lock.
      connection = 2;
      await b.reconnected();
      expect(await marks()).toEqual([{ batch_mark: null, switch_mark: mark("other") }]);
      go();
      await b.stop();
      await p.closeAll();
    },
    T,
  );
});

// At most `maxOpen` tenants hold a connection (02-architecture §7 «连接»): the idle tenant unused for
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
    "a use that waited for a place is told, with how long, the places held and the limit; one that got none too (02-architecture §9 «服务日志»)",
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
      const p = capped(k.backend, {
        openWaitMs: 300,
        onWaited: (tenant, o) => waited.push({ tenant, ...o }),
      });
      // No wait while a place is free: nothing told.
      const ua = held(p, (a as TenantEntry).id);
      const ub = held(p, (b as TenantEntry).id);
      await until(() => ua.started() && ub.started());
      expect(waited).toEqual([]);
      // Waits about 100 ms, then gets the place b gives back.
      const uc = held(p, (c as TenantEntry).id);
      await until(() => p.stateForTests().line === 1);
      await sleep(100);
      ub.release();
      await until(() => uc.started());
      expect(waited).toEqual([
        { tenant: (c as TenantEntry).id, got: true, ms: expect.any(Number), open: 2, limit: 2 },
      ]);
      expect(waited[0]?.ms).toBeGreaterThanOrEqual(90);
      // Waits out its 300 ms: refused, and told so.
      await expect(p.use((d as TenantEntry).id, async () => {})).rejects.toMatchObject({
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
      ua.release();
      uc.release();
      await p.closeAll();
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
    "the directory's migrations building refused on opening (a break): told, the tenant serves",
    async () => {
      const e = await tenantOf(owner());
      const failing = new Proxy(cp, {
        get: (target, key) =>
          key === "setBuildingMigrations"
            ? async () => {
                throw Object.assign(new Error("the control database is gone"), {
                  code: "control_unavailable",
                });
              }
            : (() => {
                const v = Reflect.get(target, key, target);
                return typeof v === "function" ? v.bind(target) : v;
              })(),
      }) as typeof cp;
      const told: string[] = [];
      const p = pool(60_000, {
        control: failing,
        onBuildingDeferred: (tenant, err) =>
          told.push(`${tenant} ${(err as { code?: string }).code}`),
      });
      const tail = await p.use(e.id, (t) => t.store.read((tx) => readTail(tx)));
      expect(tail?.seq).toEqual(expect.any(Number));
      expect(told).toEqual([`${e.id} control_unavailable`]);
      await p.closeAll();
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
