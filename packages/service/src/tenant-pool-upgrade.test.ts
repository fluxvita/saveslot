// A storage format upgrade that fails on opening, in the server mode's pool (02-architecture §8
// «The upgrade mechanism», its failures): remembered by tenant; until its back-off has passed, a use is refused
// with the same error, without opening the storage or taking a place, and the first refused in each
// wait is told; then the next use opens it again; the back-off doubles while it keeps failing and is
// forgotten once the tenant opens, or once the directory names another storage for the tenant. A clock
// set back before the failure ends the wait. Any other failure of an opening is not remembered. The backend's
// upgrade is stood in for: the step itself is the backends' own tests'. Fictional IDs.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createOpsContext,
  createTenant,
  readTail,
  type StorageBackend,
  type TenantRef,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import type { TenantId } from "./control-plane.ts";
import { initControlPlane, type ServerControlPlane } from "./server-control-plane.ts";
import { createServerTenant, databaseOf } from "./server-tenant.ts";
import { TenantPool, type TenantPoolOptions } from "./tenant-pool.ts";

const T = 120_000;
const NOW = "2026-12-07T10:00:00.000Z";
const CELL = "cell_a";
const root = mkdtempSync(join(tmpdir(), "saveslot-tenant-pool-upgrade-"));
afterAll(() => rmSync(root, { recursive: true, force: true }), T);

const realBackend: StorageBackend = {
  open: (ref: TenantRef, opts) => {
    if (ref.kind !== "postgres") throw new Error("a server tenant's storage is a database");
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
const tenant = async (): Promise<TenantId> =>
  (
    await createServerTenant({
      control: cp,
      backend: realBackend,
      owner: `u_${String(++users).padStart(26, "0")}`,
      cell: CELL,
      cells: new Set([CELL]),
      now: NOW,
    })
  ).id;

/** A failed step as the PostgreSQL backend raises it (`PostgresStoreError`): no message relied on. */
const upgradeFailed = (o: { sqlState?: string; mismatch?: { class: string; seq: number } }) =>
  Object.assign(new Error("PROBE the step failed"), {
    code: "upgrade_failed",
    step: "5->6",
    ...(o.sqlState !== undefined ? { sqlState: o.sqlState } : {}),
    ...(o.mismatch !== undefined ? { mismatch: o.mismatch } : {}),
  });

/**
 * A pool over a backend whose openings fail with what `next` gives (undefined: opened), its clock
 * set by the case; the openings asked of the backend and the back-offs told are kept.
 */
function harness(more: Partial<TenantPoolOptions> = {}) {
  const h = {
    clock: NOW,
    next: [] as (Error | undefined)[],
    asked: 0,
    told: [] as { tenant: string; error: unknown; ref: unknown; nextAt: string }[],
  };
  const backend: StorageBackend = {
    open: async (ref, opts) => {
      h.asked++;
      const fail = h.next.shift();
      if (fail !== undefined) throw fail;
      return realBackend.open(ref, opts);
    },
  };
  const pool = new TenantPool({
    control: cp,
    backend,
    idleMs: 60_000,
    now: () => h.clock,
    discardStaging: async () => {},
    discardScratch: async () => {},
    onUpgradeBackoff: (t, o) => h.told.push({ tenant: t, ...o }),
    ...more,
  });
  const use = (t: TenantId) => pool.use(t, (x) => x.store.read((tx) => readTail(tx)));
  return { h, pool, use };
}

const at = (ms: number) => new Date(Date.parse(NOW) + ms).toISOString();

describe("TenantPool: a storage format upgrade that failed", () => {
  it(
    "refused with the same error until its back-off has passed, not opened meanwhile, told once a wait",
    async () => {
      const t = await tenant();
      const { h, pool, use } = harness();
      const failure = upgradeFailed({ sqlState: "XX000" });
      h.next.push(failure);
      await expect(use(t)).rejects.toBe(failure);
      expect(h.asked).toBe(1);
      // Within the minute: refused with that error, the backend not asked, told once.
      h.clock = at(10_000);
      await expect(use(t)).rejects.toBe(failure);
      h.clock = at(59_999);
      await expect(use(t)).rejects.toBe(failure);
      expect(h.asked).toBe(1);
      const ref = (await cp.tenant(t))?.ref;
      expect(h.told).toEqual([{ tenant: t, error: failure, ref, nextAt: at(60_000) }]);
      // The minute passed: opened again, and with it the step.
      h.clock = at(60_000);
      expect(await use(t)).toBeDefined();
      expect(h.asked).toBe(2);
      await pool.closeAll();
    },
    T,
  );

  it(
    "failing again: the back-off doubled, told again for the new wait; opened: forgotten, the next failure a minute again",
    async () => {
      const t = await tenant();
      const { h, pool, use } = harness();
      const proof = upgradeFailed({ mismatch: { class: "checksum", seq: 7 } });
      h.next.push(proof, proof);
      await expect(use(t)).rejects.toBe(proof);
      h.clock = at(60_000);
      await expect(use(t)).rejects.toBe(proof);
      expect(h.asked).toBe(2);
      // Two minutes from the second failure.
      h.clock = at(60_000 + 119_999);
      await expect(use(t)).rejects.toBe(proof);
      expect(h.asked).toBe(2);
      expect(h.told.map((x) => x.nextAt)).toEqual([at(60_000 + 120_000)]);
      h.clock = at(60_000 + 120_000);
      expect(await use(t)).toBeDefined();
      // Opened: forgotten. Closed and failing anew, the wait starts at a minute.
      await pool.exclusive(t, async () => {});
      const later = upgradeFailed({ sqlState: "53100" });
      h.next.push(later);
      await expect(use(t)).rejects.toBe(later);
      h.clock = at(60_000 + 120_000 + 1);
      await expect(use(t)).rejects.toBe(later);
      expect(h.told.at(-1)?.nextAt).toBe(at(60_000 + 120_000 + 60_000));
      await pool.closeAll();
    },
    T,
  );

  it(
    "the directory naming another storage for the tenant during the wait (an import's swap): that one opened, not refused",
    async () => {
      const t = await tenant();
      const { h, pool, use } = harness();
      const failure = upgradeFailed({ sqlState: "55P03" });
      h.next.push(failure);
      await expect(use(t)).rejects.toBe(failure);
      // Another database for the tenant, its genesis written at another time, swapped in.
      const entry = await cp.tenant(t);
      if (entry === undefined) throw new Error("the tenant is in the directory");
      const staging = `${databaseOf(t)}_staging`;
      const s = await realBackend.open(
        { kind: "postgres", cell: CELL, database: staging },
        { create: true },
      );
      const later = "2026-12-07T11:00:00.000Z";
      try {
        await createTenant(
          s,
          createOpsContext({
            tenant: t,
            actor: entry.owner,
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
      await cp.setStaging(t, staging);
      await cp.swapInStaging(t);
      // Within the minute, the new database is opened: its upgrade has not failed.
      h.clock = at(10_000);
      expect((await use(t))?.at).toBe(later);
      expect([h.asked, h.told]).toEqual([2, []]);
      await pool.closeAll();
    },
    T,
  );

  it(
    "a clock set back before the failure: the wait ends, the next use opens again",
    async () => {
      const t = await tenant();
      const { h, pool, use } = harness();
      const failure = upgradeFailed({ sqlState: "53100" });
      h.clock = at(10_000);
      h.next.push(failure);
      await expect(use(t)).rejects.toBe(failure);
      h.clock = at(9_999);
      expect(await use(t)).toBeDefined();
      expect(h.asked).toBe(2);
      await pool.closeAll();
    },
    T,
  );

  it(
    "another failure of an opening: not remembered, the next use opens again",
    async () => {
      const t = await tenant();
      const { h, pool, use } = harness();
      h.next.push(Object.assign(new Error("PROBE busy"), { code: "store_busy" }));
      await expect(use(t)).rejects.toMatchObject({ code: "store_busy" });
      expect(await use(t)).toBeDefined();
      expect([h.asked, h.told]).toEqual([2, []]);
      await pool.closeAll();
    },
    T,
  );

  it(
    "refused before taking a place: not waiting for one while every place is held",
    async () => {
      const failing = await tenant();
      const busy = await tenant();
      const { h, pool, use } = harness({ maxOpen: 1, openWaitMs: 5_000 });
      const failure = upgradeFailed({ sqlState: "XX000" });
      h.next.push(failure);
      await expect(use(failing)).rejects.toBe(failure);
      // The one place held by a use of another tenant, until the case lets it go.
      let letGo = () => {};
      const held = new Promise<void>((r) => {
        letGo = r;
      });
      const holding = pool.use(busy, () => held);
      await expect.poll(() => pool.stateForTests().held).toBe(1);
      const started = performance.now();
      await expect(use(failing)).rejects.toBe(failure);
      // Refused at once, not after waiting for a place (pool_full after openWaitMs).
      expect(performance.now() - started).toBeLessThan(2_000);
      letGo();
      await holding;
      await pool.closeAll();
    },
    T,
  );
});
