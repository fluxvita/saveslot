// When the residue clean-up runs (02-architecture §7 «Physical erasure on time»): after an execution of due
// deletions that put tombstones, again at `nextAt` until done, one run per tenant at a time, and
// none once going down. The backend's outcome is stood in for: what it does is its own tests'.

import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type PurgeOutcome, RETRY_MAX_MS, type TenantStore } from "@fluxvita/saveslot-kernel";
import { afterAll, describe, expect, it, vi } from "vitest";
import { TEST_BACKEND, testBackend } from "../../test-backend/src/index.fixture.ts";
import { secondConnection } from "../../test-backend/src/second-connection.fixture.ts";
import { controlResidueLock, ResidueRunner, residueContext } from "./residue-runner.ts";

const T = 60_000;
const TENANT = `tn_${"6".repeat(26)}`;
const NOW = "2026-12-05T08:00:00.000Z";
const root = mkdtempSync(join(tmpdir(), "sst-residue-runner-"));
const open: TenantStore[] = [];
let n = 0;
afterAll(async () => {
  for (const s of open) await s.close().catch(() => {});
  await rm(root, { recursive: true, force: true });
});

const ctxFor = residueContext;

/**
 * A store with one stand-in tombstone, whose clean-up answers each call with the next of
 * `outcomes` (the last again once they run out), or waits for `gate` first when given.
 */
async function storeAnswering(outcomes: PurgeOutcome[], gate?: Promise<void>) {
  const real = await testBackend().open(
    { kind: "pglite", dir: join(root, String(n++)) },
    { create: true },
  );
  open.push(real);
  await real.write(async (tx) => {
    const seq = Number(
      (await tx.query<{ n: string }>("SELECT coalesce(max(seq), 0) + 1 AS n FROM log_events"))
        .rows[0]?.n,
    );
    await tx.query(
      `INSERT INTO log_events (seq, header, header_hash_text, type, actor, at, op, slot)
       VALUES ($1, '{}', 'h', 'deletion.executed', 'system', '2026-12-05T07:00:00.000Z', $1, NULL)`,
      [seq],
    );
    await tx.query(
      "INSERT INTO log_content (seq, path, body, checksum_text) VALUES ($1, 'positions', '[]', 'x')",
      [seq],
    );
  });
  let i = 0;
  const calls = { n: 0 };
  const store = new Proxy(real, {
    get(target, k) {
      if (k === "purgeResidue") {
        return async () => {
          calls.n++;
          await gate;
          return outcomes[Math.min(i++, outcomes.length - 1)];
        };
      }
      const v = Reflect.get(target, k, target);
      return typeof v === "function" ? v.bind(target) : v;
    },
  }) as TenantStore;
  return { store, calls };
}

/** `store` with its clean-up throwing, as a statement that fails does. */
const throwing = (store: TenantStore): TenantStore =>
  new Proxy(store, {
    get(target, k) {
      if (k === "purgeResidue")
        return async () => {
          throw Object.assign(new Error("statement failed"), { code: "query_failed" });
        };
      const v = Reflect.get(target, k, target);
      return typeof v === "function" ? v.bind(target) : v;
    },
  }) as TenantStore;

/** The back-off from the first wait, doubling, until it is held at the longest. */
const BACK_OFF = [60_000, 120_000, 240_000, 480_000, 960_000, 1_920_000, RETRY_MAX_MS];

/** A runner over `store`, its scheduled runs kept to be fired by the case. */
function runnerOver(
  store: TenantStore,
  more: { tryLock?: (t: string) => Promise<(() => Promise<void>) | undefined> } = {},
) {
  const scheduled: { ms: number; run: () => void; cancelled: boolean }[] = [];
  const events: [string, Readonly<Record<string, string>>][] = [];
  let opened = 0;
  const runner = new ResidueRunner({
    open: async (_tenant, fn) => {
      opened++;
      return fn(store);
    },
    ctxFor,
    now: () => NOW,
    warn: (e, f) => events.push([e, f]),
    schedule: (ms, run) => {
      const s = { ms, run, cancelled: false };
      scheduled.push(s);
      return {
        cancel: () => {
          s.cancelled = true;
        },
      };
    },
    ...more,
  });
  return { runner, scheduled, events, opened: () => opened };
}

const TIMEOUT: PurgeOutcome = { ok: false, why: "snapshot_timeout", holders: [] };

describe("ResidueRunner", () => {
  it(
    "an execution that put no tombstone: nothing run, the tenant not opened",
    async () => {
      const { store } = await storeAnswering([{ ok: true }]);
      const { runner, opened } = runnerOver(store);
      expect(await runner.afterDue(TENANT, { executed: [] })).toBeUndefined();
      expect(opened()).toBe(0);
    },
    T,
  );

  it(
    "not done: kept, and run again at nextAt; done then: no longer kept, nothing more scheduled",
    async () => {
      const { store, calls } = await storeAnswering([TIMEOUT, { ok: true }]);
      const { runner, scheduled, events } = runnerOver(store);
      expect(await runner.afterDue(TENANT, { executed: [{ id: "d", seq: 9 }] })).toMatchObject({
        outcome: "not_done",
        why: "snapshot_timeout",
        nextAt: "2026-12-05T08:01:00.000Z",
      });
      expect(runner.notDone(TENANT)).toMatchObject({ why: "snapshot_timeout" });
      expect(events.map(([e]) => e)).toEqual(["residue_cleanup_not_done"]);
      // One run waits, a minute from now.
      expect(scheduled.map((s) => s.ms)).toEqual([60_000]);
      scheduled[0]?.run();
      await expect.poll(() => runner.notDone(TENANT)).toBeUndefined();
      expect(calls.n).toBe(2);
      expect(scheduled).toHaveLength(1);
    },
    T,
  );

  it(
    "in line behind another tenant's rewriting: busy, no longer open, tried again after the back-off, nothing logged",
    async () => {
      const { store } = await storeAnswering([{ ok: false, why: "in_line" }, { ok: true }]);
      const { runner, scheduled, events } = runnerOver(store);
      expect(await runner.run(TENANT)).toEqual({ outcome: "busy" });
      expect(scheduled.map((x) => x.ms)).toEqual([60_000]);
      expect(await runner.run(TENANT)).toMatchObject({ outcome: "done" });
      expect(events).toEqual([]);
    },
    T,
  );

  it(
    "a full disk: logged once with its step, kept over an opening, tried again a day later by itself",
    async () => {
      const { store, calls } = await storeAnswering([
        { ok: false, why: "disk_full", step: "rewrite" },
        { ok: true },
      ]);
      // Every use of the tenant gives a store object of its own, as an opening does.
      let clock = Date.parse(NOW);
      const events: [string, Readonly<Record<string, string>>][] = [];
      const scheduled: { ms: number; run: () => void }[] = [];
      const runner = new ResidueRunner({
        open: async (_tenant, fn) =>
          fn(
            new Proxy(store, {
              get(target, k) {
                const v = Reflect.get(target, k, target);
                return typeof v === "function" ? v.bind(target) : v;
              },
            }) as TenantStore,
          ),
        ctxFor,
        now: () => new Date(clock).toISOString(),
        warn: (e, f) => events.push([e, f]),
        schedule: (ms, run) => {
          scheduled.push({ ms, run });
          return { cancel() {} };
        },
      });
      expect(await runner.run(TENANT)).toMatchObject({ outcome: "not_done", why: "disk_full" });
      clock += 3_600_000;
      expect(await runner.opened(TENANT, { executed: [{ id: "d", seq: 9 }] })).toMatchObject({
        why: "disk_full",
      });
      expect(calls.n).toBe(1);
      expect(events.map(([e, f]) => [e, f["why"], f["step"]])).toEqual([
        ["residue_cleanup_not_done", "disk_full", "rewrite"],
      ]);
      expect(scheduled.map((x) => x.ms)).toEqual([24 * 3_600_000, 23 * 3_600_000]);
      clock += 23 * 3_600_000;
      scheduled[1]?.run();
      await expect.poll(() => runner.notDone(TENANT)).toBeUndefined();
      expect(calls.n).toBe(2);
    },
    T,
  );

  it(
    "one run of a tenant at a time: a second while one runs is busy, and is made once the first ends",
    async () => {
      let open = () => {};
      const gate = new Promise<void>((r) => {
        open = r;
      });
      const { store, calls } = await storeAnswering([{ ok: true }], gate);
      const { runner, opened } = runnerOver(store);
      const first = runner.run(TENANT);
      await expect.poll(() => calls.n).toBe(1);
      expect(await runner.run(TENANT)).toEqual({ outcome: "busy" });
      open();
      expect(await first).toMatchObject({ outcome: "done" });
      // Its plan may have been read before what the second was for: run once more (here it finds
      // nothing left: the first cleaned up past the tombstone).
      await expect.poll(() => opened()).toBe(2);
      expect(calls.n).toBe(1);
    },
    T,
  );

  it(
    "the lock across processes held elsewhere: busy, the tenant not opened; had: let go after",
    async () => {
      const { store } = await storeAnswering([{ ok: true }]);
      const held = runnerOver(store, { tryLock: async () => undefined });
      expect(await held.runner.run(TENANT)).toEqual({ outcome: "busy" });
      expect(held.opened()).toBe(0);
      // Tried again after the back-off of a clean-up not done: a minute.
      expect(held.scheduled.map((x) => x.ms)).toEqual([60_000]);
      let released = 0;
      const had = runnerOver(store, {
        tryLock: async () => async () => {
          released++;
        },
      });
      expect(await had.runner.run(TENANT)).toMatchObject({ outcome: "done" });
      expect(released).toBe(1);
    },
    T,
  );

  it(
    "an error (here the store's opening): failed, logged with the store's code and the SQLSTATE only, kept as failed, tried again after the back-off",
    async () => {
      const { store } = await storeAnswering([{ ok: true }]);
      const events: [string, Readonly<Record<string, string>>][] = [];
      const scheduled: number[] = [];
      const runner = new ResidueRunner({
        open: async () => {
          throw Object.assign(new Error("value 'the deleted text' is refused"), {
            code: "query_failed",
            sqlState: "XX000",
          });
        },
        ctxFor,
        now: () => NOW,
        warn: (e, f) => events.push([e, f]),
        schedule: (ms) => {
          scheduled.push(ms);
          return { cancel() {} };
        },
      });
      expect(await runner.afterDue(TENANT, { executed: [{ id: "d", seq: 9 }] })).toEqual({
        outcome: "failed",
      });
      expect(events).toEqual([
        ["residue_cleanup_failed", { tenant: TENANT, code: "query_failed", sql_state: "XX000" }],
      ]);
      expect(JSON.stringify(events)).not.toContain("deleted text");
      // Kept as failed from the execution's tombstone, tried again a minute later.
      expect(runner.notDone(TENANT)).toEqual({
        why: "failed",
        fromSeq: 9,
        at: NOW,
        nextAt: "2026-12-05T08:01:00.000Z",
        delayMs: 60_000,
      });
      expect(scheduled).toEqual([60_000]);
      void store;
    },
    T,
  );

  it(
    "after an opening: run even when the opening carried out nothing (one not done before is tried again)",
    async () => {
      const { store, calls } = await storeAnswering([{ ok: true }]);
      const { runner, opened } = runnerOver(store);
      expect(await runner.opened(TENANT, { executed: [] })).toMatchObject({ outcome: "done" });
      expect(opened()).toBe(1);
      expect(calls.n).toBe(1);
    },
    T,
  );

  it(
    "after an opening that carried out nothing while a run of the tenant is under way here: none more (that run covers what was there)",
    async () => {
      let open = () => {};
      const gate = new Promise<void>((r) => {
        open = r;
      });
      const { store, calls } = await storeAnswering([{ ok: true }], gate);
      const { runner, opened } = runnerOver(store);
      const first = runner.run(TENANT);
      await expect.poll(() => calls.n).toBe(1);
      expect(await runner.opened(TENANT, { executed: [] })).toBeUndefined();
      open();
      expect(await first).toMatchObject({ outcome: "done" });
      // No second run was asked for: the tenant was opened once.
      await new Promise((r) => setTimeout(r, 50));
      expect(opened()).toBe(1);
    },
    T,
  );

  it(
    "after an opening that carried out deletions while a run of the tenant lets go of its lock: run once more when it ends",
    async () => {
      const { store, calls } = await storeAnswering([{ ok: true }]);
      let letGo = () => {};
      const releasing = new Promise<void>((r) => {
        letGo = r;
      });
      let releases = 0;
      const { runner, opened } = runnerOver(store, {
        tryLock: async () => async () => {
          releases++;
          if (releases === 1) await releasing;
        },
      });
      const first = runner.run(TENANT);
      // The first run has read its plan and cleaned up; it is letting go of the lock.
      await expect.poll(() => releases).toBe(1);
      expect(calls.n).toBe(1);
      // Meanwhile the tenant was closed and opened again, and that opening carried out a deletion.
      expect(await runner.opened(TENANT, { executed: [{ id: "d2", seq: 2 }] })).toEqual({
        outcome: "busy",
      });
      letGo();
      expect(await first).toMatchObject({ outcome: "done" });
      await expect.poll(() => opened()).toBe(2);
      await expect.poll(() => releases).toBe(2);
    },
    T,
  );

  it(
    "after an opening that carried out nothing, a run that fails: kept as failed from the first tombstone the store's plan names",
    async () => {
      const { store } = await storeAnswering([{ ok: true }]);
      const failing = throwing(store);
      const scheduled: number[] = [];
      const runner = new ResidueRunner({
        open: async (_t, fn) => fn(failing),
        ctxFor,
        now: () => NOW,
        warn: () => {},
        schedule: (ms) => {
          scheduled.push(ms);
          return { cancel() {} };
        },
      });
      expect(await runner.opened(TENANT, { executed: [] })).toEqual({ outcome: "failed" });
      // The stand-in tombstone is the store's first event.
      expect(runner.notDone(TENANT)).toEqual({
        why: "failed",
        fromSeq: 1,
        at: NOW,
        nextAt: "2026-12-05T08:01:00.000Z",
        delayMs: 60_000,
      });
      expect(scheduled).toEqual([60_000]);
    },
    T,
  );

  it(
    "a tenant frozen by a whole tenant's deletion: not run, nothing logged, nothing kept as failed; tried again later",
    async () => {
      const scheduled: number[] = [];
      const events: string[] = [];
      const runner = new ResidueRunner({
        open: async () => {
          throw Object.assign(new Error("the tenant is being deleted"), {
            code: "tenant_deleting",
          });
        },
        ctxFor,
        now: () => NOW,
        warn: (e) => events.push(e),
        schedule: (ms) => {
          scheduled.push(ms);
          return { cancel() {} };
        },
      });
      expect(await runner.run(TENANT)).toEqual({ outcome: "busy" });
      expect(events).toEqual([]);
      expect(runner.notDone(TENANT)).toBeUndefined();
      expect(scheduled).toEqual([60_000]);
    },
    T,
  );

  it(
    "a tenant frozen for long: its retries back off, doubling, though this process takes the lock each time",
    async () => {
      const scheduled: { ms: number; run: () => void }[] = [];
      const runner = new ResidueRunner({
        open: async () => {
          throw Object.assign(new Error("the tenant is being deleted"), {
            code: "tenant_deleting",
          });
        },
        ctxFor,
        now: () => NOW,
        warn: () => {},
        tryLock: async () => async () => {},
        schedule: (ms, run) => {
          scheduled.push({ ms, run });
          return { cancel() {} };
        },
      });
      await runner.run(TENANT);
      for (let i = 1; i < 4; i++) {
        scheduled[i - 1]?.run();
        await vi.waitFor(() => expect(scheduled).toHaveLength(i + 1));
      }
      expect(scheduled.map((x) => x.ms)).toEqual([60_000, 120_000, 240_000, 480_000]);
    },
    T,
  );

  it(
    "the tombstones of an immediate whole slot's deletion met by the freeze (afterTombstones): not run, nothing logged; withdrawn, the retry cleans up from them; deleted whole instead, the retry finds no tenant and leaves nothing",
    async () => {
      for (const end of ["withdrawn", "deleted"] as const) {
        const { store, calls } = await storeAnswering([{ ok: true }]);
        let state: "deleting" | "active" | "gone" = "deleting";
        const scheduled: { ms: number; run: () => void }[] = [];
        const events: string[] = [];
        const runner = new ResidueRunner({
          open: async (_t, fn) => {
            if (state === "active") return fn(store);
            throw Object.assign(new Error("refused"), {
              code: state === "deleting" ? "tenant_deleting" : "unknown_tenant",
            });
          },
          ctxFor,
          now: () => NOW,
          warn: (e) => events.push(e),
          schedule: (ms, run) => {
            scheduled.push({ ms, run });
            return { cancel() {} };
          },
        });
        expect(await runner.afterDue(TENANT, { executed: [{ id: "pi_X", seq: 1 }] })).toEqual({
          outcome: "busy",
        });
        expect(events).toEqual([]);
        expect(runner.notDone(TENANT)).toBeUndefined();
        expect(scheduled.map((x) => x.ms)).toEqual([60_000]);
        state = end === "withdrawn" ? "active" : "gone";
        // The retry itself, as its timer fires it.
        const ran = vi.spyOn(runner, "run");
        scheduled[0]?.run();
        expect(ran).toHaveBeenCalledTimes(1);
        expect(await ran.mock.results[0]?.value).toEqual(
          end === "withdrawn"
            ? expect.objectContaining({ outcome: "done" })
            : { outcome: "nothing" },
        );
        expect(calls.n).toBe(end === "withdrawn" ? 1 : 0);
        expect(events).toEqual([]);
        expect(runner.notDone(TENANT)).toBeUndefined();
        // Nothing more waits for it either way.
        expect(scheduled).toHaveLength(1);
      }
    },
    T,
  );

  it(
    "a run that fails lets go of the lock it had",
    async () => {
      const { store } = await storeAnswering([{ ok: true }]);
      let released = 0;
      const runner = new ResidueRunner({
        open: async (_t, fn) => fn(throwing(store)),
        ctxFor,
        now: () => NOW,
        warn: () => {},
        tryLock: async () => async () => {
          released++;
        },
        schedule: () => ({ cancel() {} }),
      });
      expect(await runner.afterDue(TENANT, { executed: [{ id: "d", seq: 1 }] })).toEqual({
        outcome: "failed",
      });
      expect(released).toBe(1);
    },
    T,
  );

  it(
    "failing again and again: the back-off doubles and is held at the longest wait",
    async () => {
      const scheduled: { ms: number; run: () => void }[] = [];
      const runner = new ResidueRunner({
        open: async () => {
          throw Object.assign(new Error("connection reset"), { code: "connection_lost" });
        },
        ctxFor,
        now: () => NOW,
        warn: () => {},
        schedule: (ms, run) => {
          scheduled.push({ ms, run });
          return { cancel() {} };
        },
      });
      await runner.afterDue(TENANT, { executed: [{ id: "d", seq: 9 }] });
      for (let i = 1; i <= BACK_OFF.length; i++) {
        scheduled[i - 1]?.run();
        await expect.poll(() => scheduled.length).toBe(i + 1);
      }
      expect(scheduled.map((x) => x.ms)).toEqual([...BACK_OFF, RETRY_MAX_MS]);
      expect(runner.notDone(TENANT)).toMatchObject({ delayMs: RETRY_MAX_MS });
    },
    T,
  );

  it(
    "the lock held elsewhere again and again: the back-off doubles and is held at the longest wait",
    async () => {
      const { store } = await storeAnswering([{ ok: true }]);
      const { runner, scheduled, opened } = runnerOver(store, { tryLock: async () => undefined });
      expect(await runner.run(TENANT)).toEqual({ outcome: "busy" });
      for (let i = 1; i <= BACK_OFF.length; i++) {
        scheduled[i - 1]?.run();
        await expect.poll(() => scheduled.length).toBe(i + 1);
      }
      expect(scheduled.map((x) => x.ms)).toEqual([...BACK_OFF, RETRY_MAX_MS]);
      expect(opened()).toBe(0);
    },
    T,
  );

  it(
    "after an opening that carried out deletions, a run that fails: kept as failed from their first tombstone",
    async () => {
      const scheduled: number[] = [];
      const runner = new ResidueRunner({
        open: async () => {
          throw Object.assign(new Error("connection reset"), { code: "connection_lost" });
        },
        ctxFor,
        now: () => NOW,
        warn: () => {},
        schedule: (ms) => {
          scheduled.push(ms);
          return { cancel() {} };
        },
      });
      expect(
        await runner.opened(TENANT, {
          executed: [
            { id: "d2", seq: 12 },
            { id: "d1", seq: 7 },
          ],
        }),
      ).toEqual({ outcome: "failed" });
      expect(runner.notDone(TENANT)).toEqual({
        why: "failed",
        fromSeq: 7,
        at: NOW,
        nextAt: "2026-12-05T08:01:00.000Z",
        delayMs: 60_000,
      });
      expect(scheduled).toEqual([60_000]);
    },
    T,
  );

  it(
    "not done, then the retry fails: kept as failed, from the same tombstone, with the next try ahead; done after it: no longer kept",
    async () => {
      const { store } = await storeAnswering([TIMEOUT, { ok: true }]);
      let fail = false;
      let clock = NOW;
      const scheduled: { ms: number; run: () => void }[] = [];
      const runner = new ResidueRunner({
        open: async (_t, fn) => {
          if (fail) {
            fail = false;
            throw Object.assign(new Error("connection reset"), { code: "connection_lost" });
          }
          return fn(store);
        },
        ctxFor,
        now: () => clock,
        warn: () => {},
        schedule: (ms, run) => {
          scheduled.push({ ms, run });
          return { cancel() {} };
        },
      });
      const first = await runner.afterDue(TENANT, { executed: [{ id: "d", seq: 9 }] });
      expect(first).toMatchObject({ outcome: "not_done" });
      const from = (first as { fromSeq: number }).fromSeq;
      // The retry, at its time, fails: not the stale "not done" with a next try now past.
      clock = "2026-12-05T08:01:00.000Z";
      fail = true;
      scheduled[0]?.run();
      await expect.poll(() => runner.notDone(TENANT)?.why).toBe("failed");
      expect(runner.notDone(TENANT)).toEqual({
        why: "failed",
        fromSeq: from,
        at: clock,
        nextAt: "2026-12-05T08:02:00.000Z",
        delayMs: 60_000,
      });
      expect(scheduled.map((x) => x.ms)).toEqual([60_000, 60_000]);
      scheduled[1]?.run();
      await expect.poll(() => runner.notDone(TENANT)).toBeUndefined();
    },
    T,
  );

  it(
    "a transient error: tried again after the back-off, which doubles while it keeps failing, and done then",
    async () => {
      const { store, calls } = await storeAnswering([{ ok: true }]);
      let failures = 2;
      const scheduled: { ms: number; run: () => void }[] = [];
      const events: string[] = [];
      const runner = new ResidueRunner({
        open: async (_t, fn) => {
          if (failures > 0) {
            failures--;
            throw Object.assign(new Error("terminating connection"), { sqlState: "57P01" });
          }
          return fn(store);
        },
        ctxFor,
        now: () => NOW,
        warn: (e) => events.push(e),
        schedule: (ms, run) => {
          scheduled.push({ ms, run });
          return { cancel() {} };
        },
      });
      expect(await runner.afterDue(TENANT, { executed: [{ id: "d", seq: 9 }] })).toEqual({
        outcome: "failed",
      });
      scheduled[0]?.run();
      await expect.poll(() => scheduled.length).toBe(2);
      expect(scheduled.map((x) => x.ms)).toEqual([60_000, 120_000]);
      scheduled[1]?.run();
      await expect.poll(() => calls.n).toBe(1);
      await expect.poll(() => runner.notDone(TENANT)).toBeUndefined();
      expect(events).toEqual(["residue_cleanup_failed", "residue_cleanup_failed"]);
      expect(scheduled).toHaveLength(2);
    },
    T,
  );

  it(
    "the lock let go with an error: logged with the step, the run's outcome as it was",
    async () => {
      const { store } = await storeAnswering([{ ok: true }]);
      const { runner, events } = runnerOver(store, {
        tryLock: async () => async () => {
          throw Object.assign(new Error("server closed the connection"), {
            code: "query_failed",
            sqlState: "08006",
          });
        },
      });
      expect(await runner.run(TENANT)).toMatchObject({ outcome: "done" });
      expect(events).toEqual([
        [
          "residue_cleanup_failed",
          { tenant: TENANT, step: "unlock", code: "query_failed", sql_state: "08006" },
        ],
      ]);
      expect(runner.notDone(TENANT)).toBeUndefined();
    },
    T,
  );

  it(
    "a store whose clean-up fails (PGlite's worker ended): the retry opens it again and starts over from the progress, done",
    async () => {
      const dir = join(root, String(n++));
      const first = await testBackend().open({ kind: "pglite", dir }, { create: true });
      await first.write(async (tx) => {
        await tx.query(
          `INSERT INTO log_events (seq, header, header_hash_text, type, actor, at, op, slot)
           VALUES (1, '{}', 'h', 'deletion.executed', 'system', '2026-12-05T07:00:00.000Z', 1, NULL)`,
        );
        await tx.query(
          "INSERT INTO log_content (seq, path, body, checksum_text) VALUES (1, 'positions', '[]', 'x')",
        );
      });
      await first.close();
      const progress = (st: TenantStore) =>
        st.read(
          async (tx) =>
            (await tx.query<{ s: unknown }>("SELECT tombstone_seq AS s FROM residue_progress"))
              .rows[0]?.s,
        );
      let opens = 0;
      const scheduled: (() => void)[] = [];
      // The retry's run ends with its open: awaited, not polled for (a store opened afresh and a
      // real clean-up take seconds on a slow machine).
      let retried = () => {};
      const retryEnded = new Promise<void>((r) => {
        retried = r;
      });
      const runner = new ResidueRunner({
        // Opened afresh each run, as the pool opens a store whose worker failed.
        open: async (_t, fn) => {
          const st = await testBackend().open({ kind: "pglite", dir }, { create: false });
          opens++;
          try {
            if (opens > 1) return await fn(st);
            const failing = new Proxy(st, {
              get(target, k) {
                if (k === "purgeResidue")
                  return async () => {
                    throw Object.assign(new Error("worker ended"), { code: "worker_failed" });
                  };
                const v = Reflect.get(target, k, target);
                return typeof v === "function" ? v.bind(target) : v;
              },
            }) as TenantStore;
            return await fn(failing);
          } finally {
            await st.close();
            if (opens === 2) retried();
          }
        },
        ctxFor,
        now: () => NOW,
        warn: () => {},
        schedule: (_ms, run) => {
          scheduled.push(run);
          return { cancel() {} };
        },
      });
      expect(await runner.afterDue(TENANT, { executed: [{ id: "d", seq: 1 }] })).toEqual({
        outcome: "failed",
      });
      const between = await testBackend().open({ kind: "pglite", dir }, { create: false });
      try {
        expect(await progress(between)).toBeUndefined();
      } finally {
        await between.close();
      }
      scheduled[0]?.();
      await retryEnded;
      await expect.poll(() => runner.notDone(TENANT)).toBeUndefined();
      expect(opens).toBe(2);
      const after = await testBackend().open({ kind: "pglite", dir }, { create: false });
      open.push(after);
      expect(Number(await progress(after))).toBe(1);
    },
    T,
  );

  it(
    "going down: a run waiting is cancelled, and none starts after",
    async () => {
      const { store, calls } = await storeAnswering([TIMEOUT]);
      const { runner, scheduled } = runnerOver(store);
      await runner.run(TENANT);
      runner.stop();
      expect(scheduled[0]?.cancelled).toBe(true);
      expect(await runner.run(TENANT)).toEqual({ outcome: "stopped" });
      expect(calls.n).toBe(1);
    },
    T,
  );
});

// The lock across processes: two sessions of one control database, as two server processes.
describe.skipIf(TEST_BACKEND !== "postgres")("controlResidueLock", () => {
  it(
    "held by one session: the other cannot have it until it is let go; the same session has it again",
    async () => {
      const dir = join(root, String(n++));
      const db = await testBackend().open({ kind: "pglite", dir }, { create: true });
      open.push(db);
      const other = await secondConnection(dir);
      try {
        const mine = controlResidueLock(db);
        const theirs = controlResidueLock(other);
        const release = await mine(TENANT);
        expect(release).toBeDefined();
        expect(await theirs(TENANT)).toBeUndefined();
        // Another tenant is a key of its own.
        const elsewhere = await theirs(`tn_${"5".repeat(26)}`);
        expect(elsewhere).toBeDefined();
        await elsewhere?.();
        // A session's lock is its own: the runner's guard, not the lock, keeps one process to one run.
        const again = await mine(TENANT);
        expect(again).toBeDefined();
        await again?.();
        await release?.();
        const now = await theirs(TENANT);
        expect(now).toBeDefined();
        await now?.();
      } finally {
        await other.close();
      }
    },
    T,
  );

  it(
    "a run that throws: the lock let go, another session has it after",
    async () => {
      const dir = join(root, String(n++));
      const db = await testBackend().open({ kind: "pglite", dir }, { create: true });
      open.push(db);
      const { store } = await storeAnswering([{ ok: true }]);
      const control = await secondConnection(dir);
      const other = await secondConnection(dir);
      let heldMeanwhile: unknown = "not asked";
      try {
        const runner = new ResidueRunner({
          open: async (_t, fn) => {
            // While the run is under way, the other session cannot have the lock.
            heldMeanwhile = await controlResidueLock(other)(TENANT);
            return fn(throwing(store));
          },
          ctxFor,
          now: () => NOW,
          warn: () => {},
          tryLock: controlResidueLock(control),
          schedule: () => ({ cancel() {} }),
        });
        expect(await runner.afterDue(TENANT, { executed: [{ id: "d", seq: 1 }] })).toEqual({
          outcome: "failed",
        });
        expect(heldMeanwhile).toBeUndefined();
        const theirs = await controlResidueLock(other)(TENANT);
        expect(theirs).toBeDefined();
        await theirs?.();
      } finally {
        await control.close();
        await other.close();
      }
    },
    T,
  );

  it(
    "a release that fails (its session gone): logged as residue_cleanup_failed with step unlock, the run done; the lock gone with the session",
    async () => {
      const dir = join(root, String(n++));
      const db = await testBackend().open({ kind: "pglite", dir }, { create: true });
      open.push(db);
      const { store } = await storeAnswering([{ ok: true }]);
      // The process's control connection, as one session; ended once the clean-up is done.
      const control = await secondConnection(dir);
      const other = await secondConnection(dir);
      try {
        const events: [string, Readonly<Record<string, string>>][] = [];
        const runner = new ResidueRunner({
          open: async (_t, fn) => {
            const r = await fn(store);
            await control.close();
            return r;
          },
          ctxFor,
          now: () => NOW,
          warn: (e, f) => events.push([e, f]),
          tryLock: controlResidueLock(control),
          schedule: () => ({ cancel() {} }),
        });
        expect(await runner.run(TENANT)).toMatchObject({ outcome: "done" });
        expect(events).toEqual([
          ["residue_cleanup_failed", expect.objectContaining({ tenant: TENANT, step: "unlock" })],
        ]);
        expect(runner.notDone(TENANT)).toBeUndefined();
        // Not let go by the call, but by the session's end: another process has it now.
        const theirs = await controlResidueLock(other)(TENANT);
        expect(theirs).toBeDefined();
        await theirs?.();
      } finally {
        await control.close().catch(() => {});
        await other.close();
      }
    },
    T,
  );
});
