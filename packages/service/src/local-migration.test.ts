// A migration a crash left started on the local tenant (02-architecture §4 `openTenant`, §7 «推进迁移»;
// 08-schema-migration «失败与崩溃»): the confirmation logged, the process gone before the build. The
// next opening serves at once, on the earlier version, and the service's turns
// (`advanceLocalMigrations`) build and switch it. Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type MigrationStepTesting,
  query,
  type StorageBackend,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { startMigrationForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, describe, expect, it } from "vitest";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import { type HomeLock, initLocalHome } from "./local-init.ts";
import {
  advanceLocalMigrations,
  closeLocalTenant,
  type LocalTenant,
  localUserContext,
  openLocalTenant,
} from "./local-tenant.ts";

const T = 120_000;
const NOW = "2026-11-10T08:00:00.000Z";
const root = mkdtempSync(join(tmpdir(), "saveslot-local-migration-"));
afterAll(() => rmSync(root, { recursive: true, force: true }), T);
const backend: StorageBackend = testBackend();
// The home's lock is the daemon's; no process here runs on this home.
const noLock: HomeLock = { acquire: async () => ({ release: async () => {} }) };

const RUNS = {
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
      unit: "km",
      scale: 3,
    },
  ],
};
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

async function opened(home: string): Promise<LocalTenant> {
  const r = await openLocalTenant({ home, backend });
  if (!r.ok) throw new Error(`the tenant does not open: ${r.failure}`);
  return r.tenant;
}

const states = (t: LocalTenant) =>
  t.store.read(
    async (tx) => (await tx.query<{ state: string }>("SELECT state FROM migrations")).rows,
  );

describe("the local tenant with a migration left started", () => {
  it(
    "opening serves at once, the migration still started; the service's turns build and switch it",
    async () => {
      const home = join(root, "h");
      await initLocalHome({ home, backend, lock: noLock, now: NOW });
      const t = await opened(home);
      const ctx = () => localUserContext(t, { now: NOW });
      await schemaDraft(t.store, ctx(), {
        document: { slot: "home", base_version: null, timezone: "UTC", tables: [RUNS] },
      });
      await write(t.store, ctx(), {
        sv: 1,
        ops: [
          { table: "runs", intent: "insert", set: { distance: { value: "5.123", unit: "km" } } },
        ],
      });
      await schemaDraft(t.store, ctx(), {
        document: {
          slot: "home",
          base_version: 1,
          timezone: "UTC",
          tables: [{ ...RUNS, fields: [{ ...RUNS.fields[0], unit: "m" }] }],
        },
      });
      // The confirmation, then a crash before the build.
      const slot = await t.store.read(
        async (tx) =>
          (await tx.query<{ slot_id: string }>("SELECT slot_id FROM schema_versions WHERE sv = 2"))
            .rows[0]?.slot_id as string,
      );
      await t.store.write((tx) =>
        startMigrationForTests(tx, {
          slot,
          from: 1,
          to: 2,
          id: `m_${"3".repeat(16)}`,
          actor: t.user,
          now: NOW,
        }),
      );
      await closeLocalTenant(t);

      const again = await opened(home);
      try {
        expect(await states(again)).toEqual([{ state: "started" }]);
        let turns = 0;
        for (;;) {
          const r = await advanceLocalMigrations(again, NOW);
          turns++;
          if (!r.some((x) => x.outcome === "building" && x.waiting !== true)) {
            expect(r).toEqual([{ outcome: "switched", migration: `m_${"3".repeat(16)}`, to: 2 }]);
            break;
          }
        }
        // One step a turn: started, checked, converted, switched at least.
        expect(turns).toBeGreaterThan(1);
        expect(await states(again)).toEqual([{ state: "switched" }]);
        const rows: Any = await query(again.store, localUserContext(again, { now: NOW }), {
          table: "runs",
        } as never);
        expect(rows.rows.map((x: Any) => x.values.distance)).toEqual([
          { value: "5123", unit: "m" },
        ]);
      } finally {
        await closeLocalTenant(again);
      }
    },
    T,
  );
  it(
    "an error that is not the build failing (a statement timeout, every time): the turn defers it with its SQLSTATE, the migration stays started, the tenant serves",
    async () => {
      const home = join(root, "h-deferred");
      await initLocalHome({ home, backend, lock: noLock, now: NOW });
      const t = await opened(home);
      const ctx = () => localUserContext(t, { now: NOW });
      await schemaDraft(t.store, ctx(), {
        document: { slot: "home", base_version: null, timezone: "UTC", tables: [RUNS] },
      });
      await write(t.store, ctx(), {
        sv: 1,
        ops: [
          { table: "runs", intent: "insert", set: { distance: { value: "5.123", unit: "km" } } },
        ],
      });
      await schemaDraft(t.store, ctx(), {
        document: {
          slot: "home",
          base_version: 1,
          timezone: "UTC",
          tables: [{ ...RUNS, fields: [{ ...RUNS.fields[0], unit: "m" }] }],
        },
      });
      const slot = await t.store.read(
        async (tx) =>
          (await tx.query<{ slot_id: string }>("SELECT slot_id FROM schema_versions WHERE sv = 2"))
            .rows[0]?.slot_id as string,
      );
      await t.store.write((tx) =>
        startMigrationForTests(tx, {
          slot,
          from: 1,
          to: 2,
          id: `m_${"8".repeat(16)}`,
          actor: t.user,
          now: NOW,
        }),
      );
      await closeLocalTenant(t);

      const again = await opened(home);
      try {
        const timingOut: MigrationStepTesting = {
          at: (p) =>
            p === "positions"
              ? "DO $$ BEGIN RAISE EXCEPTION 'timed out' USING ERRCODE = '57014'; END $$"
              : undefined,
        };
        let deferred: unknown;
        for (let i = 0; i < 20 && deferred === undefined; i++) {
          const r = await advanceLocalMigrations(again, NOW, timingOut);
          deferred = r.find((x) => x.outcome === "deferred");
        }
        expect(deferred).toEqual({
          outcome: "deferred",
          migration: `m_${"8".repeat(16)}`,
          sqlState: "57014",
        });
        expect(await states(again)).toEqual([{ state: "started" }]);
        // It serves on the earlier version: a read, and a write at version 1.
        const c = localUserContext(again, { now: NOW });
        const w2: Any = await write(again.store, c, {
          sv: 1,
          ops: [{ table: "runs", intent: "insert", set: { distance: { value: "2", unit: "km" } } }],
        });
        expect(w2.ops[0].fields.distance.result).toBe("applied");
        const rows: Any = await query(again.store, c, { table: "runs" } as never);
        expect(rows.rows).toHaveLength(2);
      } finally {
        await closeLocalTenant(again);
      }
    },
    T,
  );
});
