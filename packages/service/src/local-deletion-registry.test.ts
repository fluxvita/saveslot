// Opening the local tenant reconciles the deletion registry with the log (03-deletion «删除登记：恢复
// 备份不让删除复活», the second table; 02-architecture §4 `openTenant` step 4): the log is the truth,
// the registry is corrected, and a combination normal running cannot reach stops the tenant, naming
// the deletion and both states. Fictional names.

import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import {
  confirmDeletion,
  type DeletionEntry,
  previewDeletion,
  type StorageBackend,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { afterAll, describe, expect, it } from "vitest";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import { leaveRevoke, revokesLeft } from "./leftover-revoke.fixture.ts";
import { type HomeLock, initLocalHome } from "./local-init.ts";
import {
  closeLocalTenant,
  type LocalTenant,
  localUserContext,
  openLocalTenant,
} from "./local-tenant.ts";
import { leaveValue, valuesLeft } from "./retired-leftover.fixture.ts";

const T = 120_000;
const NOW = "2026-11-10T08:00:00.000Z";
const root = mkdtempSync(join(tmpdir(), "saveslot-local-deletion-registry-"));
afterAll(() => rmSync(root, { recursive: true, force: true }), T);
const backend: StorageBackend = testBackend();
// The home's lock is the daemon's; no process here runs on this home.
const noLock: HomeLock = { acquire: async () => ({ release: async () => {} }) };
let homes = 0;

const LUNCHES = {
  name: "lunches",
  kind: "base",
  description: "one row per lunch",
  time: { type: "none" },
  fields: [{ name: "amount", type: "text", required: true, description: "what it cost" }],
};

async function opened(home: string): Promise<LocalTenant> {
  const r = await openLocalTenant({ home, backend, now: () => NOW });
  if (!r.ok) throw new Error(`the tenant does not open: ${r.failure}`);
  return r.tenant;
}

/** A home with one deletion confirmed; the tenant open. */
async function confirmedOnce(): Promise<{ home: string; t: LocalTenant; entry: DeletionEntry }> {
  const home = join(root, `h${++homes}`);
  await initLocalHome({ home, backend, lock: noLock, now: NOW });
  const t = await opened(home);
  const ctx = () => localUserContext(t, { now: NOW });
  await schemaDraft(t.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [LUNCHES] },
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
  const [entry] = (await t.anchor.read(t.tenant)).deletions;
  if (entry === undefined) throw new Error("the confirmation registered nothing");
  return { home, t, entry };
}

describe("opening the local tenant reconciles the deletion registry with the log", () => {
  it(
    "an entry left at intent, the deletion confirmed in the log: pending",
    async () => {
      const { home, t, entry } = await confirmedOnce();
      // As a crash after the tenant's transaction and before the registry's update leaves it.
      await t.anchor.putDeletion(t.tenant, { ...entry, state: "intent" });
      await closeLocalTenant(t);
      const again = await opened(home);
      expect((await again.anchor.read(again.tenant)).deletions).toEqual([
        { ...entry, state: "pending" },
      ]);
      await closeLocalTenant(again);
    },
    T,
  );

  it(
    "an entry the log cannot have reached: the tenant does not open, the deletion and both states named",
    async () => {
      const { home, t, entry } = await confirmedOnce();
      // A cancelled deletion the log has no trace of: the storage went back without the restore
      // flow.
      const lost = `pi_${"Z".repeat(16)}` as DeletionEntry["deletion"];
      await t.anchor.putDeletion(t.tenant, { ...entry, deletion: lost, state: "cancelled" });
      await closeLocalTenant(t);
      const r = await openLocalTenant({ home, backend, now: () => NOW });
      expect(r).toEqual({
        ok: false,
        failure: "log_behind_deletion_registry",
        mismatches: [{ deletion: lost, kind: "privacy", registry: "cancelled", log: "none" }],
      });
    },
    T,
  );

  it(
    "a process killed after the confirmation committed, before the registry said pending: the next opening makes it pending",
    async () => {
      const home = join(root, `h${++homes}`);
      await initLocalHome({ home, backend, lock: noLock, now: NOW });
      const t = await opened(home);
      const ctx = () => localUserContext(t, { now: NOW });
      await schemaDraft(t.store, ctx(), {
        document: { slot: "home", base_version: null, timezone: "UTC", tables: [LUNCHES] },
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
      await closeLocalTenant(t);
      // The confirmation in another process, killed between its two steps.
      const child: ChildProcess = spawn(
        process.execPath,
        [
          // Wasm code GC off, as the test forks have it (vitest.config.ts, nodejs/node#66366).
          "--no-wasm-code-gc",
          "--conditions=source",
          "--no-warnings",
          join(import.meta.dirname, "testing", "confirm-killed.fixture.ts"),
          home,
          source,
        ],
        { stdio: ["ignore", "pipe", "inherit"] },
      );
      const gone = new Promise<void>((r) => child.once("exit", () => r()));
      try {
        await new Promise<void>((resolve, reject) => {
          createInterface({ input: child.stdout as NodeJS.ReadableStream }).once("line", (l) =>
            l === "ready" ? resolve() : reject(new Error(l)),
          );
          child.once("exit", (code) => reject(new Error(`the child exited (${code})`)));
        });
      } finally {
        child.kill("SIGKILL");
        await gone;
      }
      // Killed there: the log has the deletion, the registry says intent.
      const again = await opened(home);
      const [entry] = (await again.anchor.read(again.tenant)).deletions;
      const logged = await again.store.read(
        async (tx) =>
          (await tx.query<{ id: string; state: string }>("SELECT id, state FROM deletions")).rows,
      );
      expect(logged).toEqual([{ id: entry?.deletion, state: "pending" }]);
      expect(entry?.state).toBe("pending");
      await closeLocalTenant(again);
    },
    T,
  );

  it(
    "a process killed after the cancellation committed, before the registry said cancelled: the next opening makes it cancelled",
    async () => {
      const { home, t, entry } = await confirmedOnce();
      await closeLocalTenant(t);
      // The cancellation in another process, killed between its two steps.
      const child: ChildProcess = spawn(
        process.execPath,
        [
          // Wasm code GC off, as the test forks have it (vitest.config.ts, nodejs/node#66366).
          "--no-wasm-code-gc",
          "--conditions=source",
          "--no-warnings",
          join(import.meta.dirname, "testing", "cancel-killed.fixture.ts"),
          home,
          entry.deletion,
        ],
        { stdio: ["ignore", "pipe", "inherit"] },
      );
      const gone = new Promise<void>((r) => child.once("exit", () => r()));
      try {
        await new Promise<void>((resolve, reject) => {
          createInterface({ input: child.stdout as NodeJS.ReadableStream }).once("line", (l) =>
            l === "ready" ? resolve() : reject(new Error(l)),
          );
          child.once("exit", (code) => reject(new Error(`the child exited (${code})`)));
        });
      } finally {
        child.kill("SIGKILL");
        await gone;
      }
      // Killed there: the log has the cancellation, the registry said pending; opening corrects it.
      const again = await opened(home);
      const logged = await again.store.read(
        async (tx) =>
          (await tx.query<{ id: string; state: string }>("SELECT id, state FROM deletions")).rows,
      );
      expect(logged).toEqual([{ id: entry.deletion, state: "cancelled" }]);
      expect((await again.anchor.read(again.tenant)).deletions).toEqual([
        { ...entry, state: "cancelled" },
      ]);
      await closeLocalTenant(again);
    },
    T,
  );

  it(
    "a deletion that fell due while the service was not running: carried out on the next opening",
    async () => {
      const { home, t, entry } = await confirmedOnce();
      await closeLocalTenant(t);
      // 02-architecture «When storage is opened, tasks that are already due are run first»: the grace period of 24 hours is over.
      const later = "2026-11-11T08:00:01.000Z";
      const r = await openLocalTenant({ home, backend, now: () => later });
      if (!r.ok) throw new Error(`the tenant does not open: ${r.failure}`);
      const logged = await r.tenant.store.read(
        async (tx) =>
          (await tx.query<{ id: string; state: string }>("SELECT id, state FROM deletions")).rows,
      );
      expect(logged).toEqual([{ id: entry.deletion, state: "executed" }]);
      expect((await r.tenant.anchor.read(r.tenant.tenant)).deletions).toEqual([
        { ...entry, state: "executed" },
      ]);
      await closeLocalTenant(r.tenant);
    },
    T,
  );

  it(
    "a revoke a cancellation of an earlier release left: put right before the due deletions, and the row written to",
    async () => {
      const home = join(root, `h${++homes}`);
      await initLocalHome({ home, backend, lock: noLock, now: NOW });
      const t = await opened(home);
      const { entity, pending } = await leaveRevoke(t, () => localUserContext(t, { now: NOW }));
      expect(await revokesLeft(t.store)).toBeGreaterThan(0);
      await closeLocalTenant(t);
      const later = "2026-11-11T08:00:01.000Z";
      const told: string[] = [];
      const r = await openLocalTenant({
        home,
        backend,
        now: () => later,
        onRowNotRepaired: (row, code) => told.push(`${row} ${code}`),
      });
      if (!r.ok) throw new Error(`the tenant does not open: ${r.failure}`);
      expect(told).toEqual([]);
      expect(r.executed.map((x) => x.id).sort()).toEqual([...pending].sort());
      expect(await revokesLeft(r.tenant.store)).toBe(0);
      const ctx = () => localUserContext(r.tenant, { now: later });
      await write(r.tenant.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "after" }],
        ops: [
          { table: "plans", entity, intent: "update", valid_from: "2026-01-01", set: { x: "z" } },
        ],
      } as never);
      await closeLocalTenant(r.tenant);
    },
    T,
  );

  it(
    "a deleted value an earlier release left in a retired version's tables: removed on opening",
    async () => {
      const home = join(root, `h${++homes}`);
      await initLocalHome({ home, backend, lock: noLock, now: NOW });
      const t = await opened(home);
      await leaveValue(t, () => localUserContext(t, { now: NOW }));
      expect(await valuesLeft(t.store)).toBeGreaterThan(0);
      await closeLocalTenant(t);
      const told: string[] = [];
      const r = await openLocalTenant({
        home,
        backend,
        now: () => NOW,
        onRowNotRepaired: (row, code) => told.push(`${row} ${code}`),
      });
      if (!r.ok) throw new Error(`the tenant does not open: ${r.failure}`);
      expect(told).toEqual([]);
      expect(await valuesLeft(r.tenant.store)).toBe(0);
      await closeLocalTenant(r.tenant);
    },
    T,
  );

  it(
    "a row that differs otherwise too: reported, and the tenant opens",
    async () => {
      const home = join(root, `h${++homes}`);
      await initLocalHome({ home, backend, lock: noLock, now: NOW });
      const t = await opened(home);
      const { entity } = await leaveRevoke(t, () => localUserContext(t, { now: NOW }));
      await t.store.write((tx) =>
        tx.query("DELETE FROM base_sources WHERE field_id <> 'existence'"),
      );
      await closeLocalTenant(t);
      const told: string[] = [];
      const r = await openLocalTenant({
        home,
        backend,
        now: () => NOW,
        onRowNotRepaired: (row, code) => told.push(`${row} ${code}`),
      });
      if (!r.ok) throw new Error(`the tenant does not open: ${r.failure}`);
      expect(told).toEqual([`${entity} differs`]);
      await closeLocalTenant(r.tenant);
    },
    T,
  );
});
