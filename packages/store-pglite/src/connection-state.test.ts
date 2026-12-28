// The connection state in the anchor store, on PGlite with the file anchor store (03-data-model/
// 03-deletion.md «Connection state: a restore does not undo revocations and range changes»; 02-architecture §8 the restore flow;
// 09-event-format §5.3): a revocation and a change of range write it before their event, the
// opening corrects it from the log, and a restore of an older copy of the tenant's storage puts
// back what the copy lacks, once however often the flow is taken up. Fictional IDs and names.

import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  type ConnectionRecord,
  ConnectionStateError,
  changeConnectionSlots,
  createOpsContext,
  createTenant,
  issueConnection,
  listConnections,
  openTenantDecision,
  readEvents,
  readTail,
  reconcileDeletionRegistry,
  restoreTenant,
  revokeConnection,
  schemaDraft,
  type TenantStore,
  verifyLog,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { databaseOf, TEST_BACKEND } from "../../test-backend/src/index.fixture.ts";
import { maintenanceSql } from "../../test-backend/src/second-connection.fixture.ts";
import { testBackend } from "./testing/test-backend.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"8".repeat(26)}` as const;
const USER = `u_${"1".repeat(26)}`;
const SCOPES = ["saveslot.read", "saveslot.write", "saveslot.schema"];

let minute = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_key_window: 86_400_000,
    idempotency_window: 86_400_000,
    now: `2026-11-10T0${Math.floor(++minute / 60)}:${String(minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  } as never);
const NOW = "2026-11-12T08:00:00.000Z" as Parameters<typeof restoreTenant>[0]["now"];

const roots: string[] = [];
const open: TenantStore[] = [];
afterAll(async () => {
  for (const s of open) await s.close().catch(() => {});
  for (const r of roots) rmSync(r, { recursive: true, force: true });
}, T);

let root: string;
let store: TenantStore;
let anchor: AnchorStore;

const openAt = async (dir: string, create: boolean) => {
  const s = await testBackend().open({ kind: "pglite", dir: join(root, dir) }, { create });
  open.push(s);
  return s;
};

/** A slot with one timeless table, created by the user; its ID. */
async function slot(s: TenantStore, name: string): Promise<string> {
  const r = (await schemaDraft(s, ctx(), {
    document: {
      slot: name,
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "notes",
          kind: "base",
          description: "one row each",
          time: { type: "none" },
          fields: [{ name: "note", type: "text", description: "what" }],
        },
      ],
    },
  } as never)) as unknown as { slot_id: string };
  return r.slot_id;
}

const issue = async (s: TenantStore, name: string, slots?: string[]) =>
  (
    await issueConnection(s, ctx(), {
      name,
      via: "token",
      ...(slots === undefined ? {} : { slots: slots as never }),
    })
  ).id as string;
const revoke = (s: TenantStore, id: string, a: AnchorStore = anchor) =>
  revokeConnection(s, a, ctx(), { id: id as never });
const change = (s: TenantStore, id: string, slots: string[] | "all", a: AnchorStore = anchor) =>
  changeConnectionSlots(s, a, ctx(), { id: id as never, slots: slots as never });
const connections = async (s: TenantStore) =>
  new Map(
    (await listConnections(s, ctx(), { include_revoked: true })).connections.map(
      (c): [string, ConnectionRecord] => [c.id, c],
    ),
  );
const tail = (s: TenantStore) => s.read(async (tx) => (await readTail(tx))?.seq ?? 0);
const principalEvents = async (s: TenantStore) =>
  (await s.read((tx) => readEvents(tx, 1, 10_000)))
    .filter((e) => String(e.header["type"]).startsWith("principal."))
    .map((e) => ({
      type: e.header["type"],
      v: e.header["v"],
      actor: e.header["actor"],
      trigger: e.header["trigger"],
    }));

/** An anchor store that refuses every call of `method` (a connection state write by default). */
function refusing(
  a: AnchorStore,
  method: "putPrincipals" | "advanceHighWater" = "putPrincipals",
): { store: AnchorStore; tries: () => number } {
  let tries = 0;
  return {
    tries: () => tries,
    store: new Proxy(a, {
      get(target, k) {
        if (k === method)
          return async () => {
            tries++;
            throw new Error("the anchor store is down");
          };
        const v = Reflect.get(target, k);
        return typeof v === "function" ? v.bind(target) : v;
      },
    }),
  };
}

let A: string;
let B: string;
let watch: string;
let phone: string;
let laptop: string;
let tablet: string;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "saveslot-connection-state-"));
  roots.push(root);
  store = await openAt("live", true);
  anchor = openFileAnchorStore(join(root, "anchor.json"));
  await createTenant(store, ctx());
  A = await slot(store, "health");
  B = await slot(store, "gym");
  watch = await issue(store, "watch", [A, B]);
  phone = await issue(store, "phone");
  laptop = await issue(store, "laptop", [A]);
  tablet = await issue(store, "tablet", [B]);
}, T);

describe("a revocation and a change of range", () => {
  it(
    "write the connection's new state to the anchor before their event; nothing for no event",
    async () => {
      await revoke(store, watch);
      await change(store, phone, [A]);
      expect((await anchor.read(TENANT)).principals).toEqual([
        { principal: watch, state: "revoked", scopes: SCOPES, slots: [A, B].sort() },
        { principal: phone, state: "active", scopes: SCOPES, slots: [A] },
      ]);
      // A revocation of a revoked connection and the same range append nothing, and write nothing.
      const r = refusing(anchor);
      await revoke(store, watch, r.store);
      await change(store, phone, [A], r.store);
      expect(r.tries()).toBe(0);
      await change(store, phone, "all");
      expect((await anchor.read(TENANT)).principals[1]).toEqual({
        principal: phone,
        state: "active",
        scopes: SCOPES,
      });
    },
    T,
  );

  it(
    "append nothing when the anchor cannot be written",
    async () => {
      const before = await tail(store);
      const r = refusing(anchor);
      await expect(revoke(store, watch, r.store)).rejects.toThrow("the anchor store is down");
      await expect(change(store, phone, [A], r.store)).rejects.toThrow("the anchor store is down");
      expect(r.tries()).toBe(2);
      expect(await tail(store)).toBe(before);
      const c = await connections(store);
      expect(c.get(watch)?.state).toBe("active");
      expect(c.get(phone)?.slots).toBeUndefined();
    },
    T,
  );

  it(
    "advance the high water mark to their seq once committed; a failure to advance is left to the close",
    async () => {
      await revoke(store, watch);
      expect((await anchor.read(TENANT)).highWater).toBe(await tail(store));
      await change(store, phone, [A]);
      expect((await anchor.read(TENANT)).highWater).toBe(await tail(store));
      // No event, no advance.
      const r = refusing(anchor, "advanceHighWater");
      await change(store, phone, [A], r.store);
      expect(r.tries()).toBe(0);
      // Committed although the mark could not be advanced: the change stands, and the failure is
      // told to the caller, for the host to report.
      const told: unknown[] = [];
      const tell = { onHighWaterError: (e: unknown) => told.push(e) };
      await revokeConnection(store, r.store, ctx(), { id: laptop as never }, tell);
      expect(r.tries()).toBe(1);
      expect((await connections(store)).get(laptop)?.state).toBe("revoked");
      expect((await anchor.read(TENANT)).highWater).toBeLessThan(await tail(store));
      await changeConnectionSlots(
        store,
        r.store,
        ctx(),
        { id: tablet as never, slots: [A] as never },
        tell,
      );
      expect(r.tries()).toBe(2);
      expect((await connections(store)).get(tablet)?.slots).toEqual([A]);
      expect(told.map((e) => (e as Error).message)).toEqual([
        "the anchor store is down",
        "the anchor store is down",
      ]);
      // A report that throws does not fail the committed change.
      await revokeConnection(
        store,
        r.store,
        ctx(),
        { id: tablet as never },
        {
          onHighWaterError: () => {
            throw new Error("the report failed");
          },
        },
      );
      expect((await connections(store)).get(tablet)?.state).toBe("revoked");
    },
    T,
  );
});

describe("the opening", () => {
  it(
    "corrects the anchor from the log: added when missing, replaced when different, others kept",
    async () => {
      await revoke(store, watch);
      await change(store, phone, [A]);
      // An anchor that never saw them (an upgrade from before the connection state).
      const fresh = openFileAnchorStore(join(root, "fresh.json"));
      const r = await reconcileDeletionRegistry({ store, anchor: fresh, tenant: TENANT });
      expect(r).toEqual({ kind: "agrees", corrected: [], connections: [watch, phone].sort() });
      // Added in the order of their IDs, each as the writes before had put it.
      const byId = (x: { principal: string }, y: { principal: string }) =>
        x.principal < y.principal ? -1 : 1;
      expect((await fresh.read(TENANT)).principals).toEqual(
        [...(await anchor.read(TENANT)).principals].sort(byId),
      );
      // A change whose transaction never committed: the anchor narrower than the log.
      const other = `ci_${"9".repeat(26)}`;
      await fresh.putPrincipals(TENANT, [{ principal: phone, state: "revoked", scopes: SCOPES }]);
      await fresh.putPrincipals(TENANT, [{ principal: other, state: "revoked", scopes: SCOPES }]);
      const again = await reconcileDeletionRegistry({ store, anchor: fresh, tenant: TENANT });
      expect(again).toMatchObject({ kind: "agrees", connections: [phone] });
      const held = new Map((await fresh.read(TENANT)).principals.map((e) => [e.principal, e]));
      expect(held.get(phone)).toEqual({
        principal: phone,
        state: "active",
        scopes: SCOPES,
        slots: [A],
      });
      expect(held.get(other)?.state).toBe("revoked");
      // Agreeing already: nothing written.
      expect(await reconcileDeletionRegistry({ store, anchor: fresh, tenant: TENANT })).toEqual({
        kind: "agrees",
        corrected: [],
        connections: [],
      });
    },
    T,
  );

  it(
    "corrects the entry a failed revocation left of a connection the log has no revocation or change of",
    async () => {
      // The revocation wrote the anchor, then its transaction failed: `tablet` has neither event.
      const failing = new Proxy(store, {
        get(target, k) {
          if (k === "write")
            return (fn: (tx: unknown) => Promise<unknown>) =>
              target.write(async (tx) => {
                await fn(tx);
                throw new Error("the transaction failed");
              });
          const v = Reflect.get(target, k);
          return typeof v === "function" ? v.bind(target) : v;
        },
      });
      await expect(revoke(failing, tablet)).rejects.toThrow("the transaction failed");
      expect((await anchor.read(TENANT)).principals).toEqual([
        { principal: tablet, state: "revoked", scopes: SCOPES, slots: [B] },
      ]);
      expect((await connections(store)).get(tablet)?.state).toBe("active");
      const r = await reconcileDeletionRegistry({ store, anchor, tenant: TENANT });
      expect(r).toMatchObject({ kind: "agrees", connections: [tablet] });
      expect((await anchor.read(TENANT)).principals).toEqual([
        { principal: tablet, state: "active", scopes: SCOPES, slots: [B] },
      ]);
    },
    T,
  );

  it(
    "a log that went back past a committed revocation fails the high water check before any correction",
    async () => {
      // `phone` narrowed before the backup; after it, `phone` and `watch` revoked, and the process
      // died before the tenant was closed.
      await change(store, phone, [A]);
      const backupEnd = await tail(store);
      await revoke(store, phone);
      await revoke(store, watch);
      const a = await anchor.read(TENANT);
      // The backup swapped in is refused on opening, so the opening's correction (which would
      // read `phone` as active and overwrite the anchor's revocation) never runs on it.
      expect(openTenantDecision({ logEnd: backupEnd, highWater: a.highWater })).toEqual({
        kind: "not_implemented",
        what: "log_behind_high_water",
      });
      expect(new Map(a.principals.map((e) => [e.principal, e.state]))).toEqual(
        new Map([
          [phone, "revoked"],
          [watch, "revoked"],
        ]),
      );
    },
    T,
  );
});

it(
  "a connection's scopes in the anchor other than the log's: refused before it begins",
  async () => {
    await anchor.putPrincipals(TENANT, [
      { principal: phone, state: "active", scopes: ["saveslot.read"] },
    ]);
    const end = await tail(store);
    const e = await restoreTenant({ store, anchor, tenant: TENANT, now: NOW }).catch(
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(ConnectionStateError);
    expect((e as ConnectionStateError).principals).toEqual([phone]);
    expect(await tail(store)).toBe(end);
  },
  T,
);

describe("the restore flow", () => {
  /**
   * The store as a backup left it, and the anchor as the live tenant left it after the backup:
   * `watch` revoked, `phone` narrowed to A, `laptop` widened to A and a slot made after the backup,
   * `tablet` moved to that slot only, and a connection issued and revoked after the backup. Written
   * to the anchor as the writes would have (the same on both backends: no copy of the storage).
   */
  const kiosk = `ci_${"7".repeat(26)}`;
  async function afterTheBackup(): Promise<TenantStore> {
    const C = `sl_${"C".repeat(16)}`;
    const put = (principal: string, state: "active" | "revoked", slots?: string[]) =>
      anchor.putPrincipals(TENANT, [
        {
          principal,
          state,
          scopes: SCOPES,
          ...(slots === undefined ? {} : { slots: [...slots].sort() }),
        },
      ]);
    await put(watch, "revoked", [A, B]);
    await put(phone, "active", [A]);
    await put(laptop, "active", [A, C]);
    await put(tablet, "active", [C]);
    await put(kiosk, "revoked");
    return store;
  }

  it(
    "puts back the revocations and ranges the restored log lacks, by system, then serves them",
    async () => {
      const restored = await afterTheBackup();
      const cleaned: string[][] = [];
      const r = await restoreTenant({
        store: restored,
        anchor,
        tenant: TENANT,
        now: NOW,
        revokedCleanup: async (ids) => {
          cleaned.push([...ids]);
        },
      });
      expect(r.reapplied).toEqual({
        revoked: [{ id: watch, name: "watch" }],
        ranges: [
          { id: phone, name: "phone" },
          { id: tablet, name: "tablet" },
        ],
        members: { revoked: [], changed: [] },
      });
      // `laptop`'s range less the slot the restored log lacks is what it had: nothing to put back.
      expect((await principalEvents(restored)).slice(-3)).toEqual([
        { type: "principal.revoked", v: 2, actor: "system", trigger: "restore" },
        { type: "principal.scope_changed", v: 2, actor: "system", trigger: "restore" },
        { type: "principal.scope_changed", v: 2, actor: "system", trigger: "restore" },
      ]);
      const c = await connections(restored);
      expect(c.get(watch)?.state).toBe("revoked");
      expect(c.get(phone)?.slots).toEqual([A]);
      expect(c.get(laptop)?.slots).toEqual([A]);
      // The only slot left of its range is not in the restored log: an empty range, still active.
      expect(c.get(tablet)).toMatchObject({ state: "active", slots: [] });
      // Every connection the anchor has revoked, the one the restored log lacks too.
      expect(cleaned).toEqual([[watch, kiosk]]);
      expect(await restored.read((tx) => verifyLog(tx))).toMatchObject({ gaps: [] });
      expect((await anchor.read(TENANT)).restoreInProgress).toBeUndefined();
    },
    T,
  );

  it(
    "taken up after it put them back appends nothing more, and cleans up again",
    async () => {
      const restored = await afterTheBackup();
      let calls = 0;
      await expect(
        restoreTenant({
          store: restored,
          // Stopped at the last step: the marker is not cleared.
          anchor: new Proxy(anchor, {
            get(target, key) {
              if (key === "endRestore") {
                return async () => {
                  throw new Error("stopped before the marker was cleared");
                };
              }
              const v = Reflect.get(target, key) as unknown;
              return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
            },
          }),
          tenant: TENANT,
          now: NOW,
          revokedCleanup: async () => {
            calls++;
          },
        }),
      ).rejects.toThrow("stopped before the marker was cleared");
      const events = await principalEvents(restored);
      expect((await anchor.read(TENANT)).restoreInProgress).toBeDefined();
      const again = await restoreTenant({
        store: restored,
        anchor,
        tenant: TENANT,
        now: NOW,
        revokedCleanup: async () => {
          calls++;
        },
      });
      expect(again).toMatchObject({
        resumed: true,
        reapplied: { revoked: [], ranges: [], members: { revoked: [], changed: [] } },
      });
      expect(await principalEvents(restored)).toEqual(events);
      expect(calls).toBe(2);
    },
    T,
  );

  it(
    "puts back a range widened to all after the backup over the narrower range the restored log has",
    async () => {
      await change(store, laptop, [A, B]);
      // After the backup: `laptop` widened to all.
      await anchor.putPrincipals(TENANT, [{ principal: laptop, state: "active", scopes: SCOPES }]);
      const r = await restoreTenant({ store, anchor, tenant: TENANT, now: NOW });
      expect(r.reapplied).toMatchObject({
        revoked: [],
        ranges: [{ id: laptop, name: "laptop" }],
      });
      expect((await connections(store)).get(laptop)?.slots).toBeUndefined();
    },
    T,
  );

  describe("with an anchor store put back from before the log's last change of a range", () => {
    /** Ranges by the slots' names, for the cases. */
    const range = (names: readonly string[] | "all") =>
      names === "all" ? names : names.map((n) => (n === "A" ? A : B));
    const cases = [
      ["narrowed", ["A", "B"], ["A"], ["A"]],
      ["narrowed from all", "all", ["B"], ["B"]],
      ["moved to another slot", ["A"], ["B"], []],
      ["widened to all", ["A"], "all", ["A"]],
    ] as const;
    it.each(
      cases.flatMap((c) => [[...c, "at once"] as const, [...c, "stopped and taken up"] as const]),
    )(
      "%s since (%j to %j): the slots both have, %j; restored %s",
      async (_, before, since, wanted, how) => {
        const file = join(root, "anchor.json");
        // Changed twice, so that the anchor store has an entry of it whatever `before` is.
        await change(store, tablet, [A, B]);
        if (before !== "all" && before.length === 2) await change(store, tablet, [A]);
        await change(store, tablet, range(before));
        const kept = readFileSync(file);
        await change(store, tablet, range(since));
        writeFileSync(file, kept);
        anchor = openFileAnchorStore(file);
        const run = (revokedCleanup: () => Promise<void> = async () => {}) =>
          restoreTenant({ store, anchor, tenant: TENANT, now: NOW, revokedCleanup });
        if (how !== "at once")
          await expect(run(() => Promise.reject(new Error("stopped")))).rejects.toThrow("stopped");
        const end = await tail(store);
        const r = await run();
        if (how !== "at once") {
          expect(r).toMatchObject({ resumed: true, reapplied: { ranges: [] } });
          expect(await tail(store)).toBe(end);
        }
        expect((await connections(store)).get(tablet)?.slots).toEqual(range(wanted));
        // Restored once more before the tenant is opened, the high water now past the change.
        expect((await run()).reapplied).toMatchObject({ ranges: [] });
        expect((await connections(store)).get(tablet)?.slots).toEqual(range(wanted));
        // The next opening takes the log's.
        await reconcileDeletionRegistry({ store, anchor, tenant: TENANT });
        expect((await anchor.read(TENANT)).principals.find((e) => e.principal === tablet)).toEqual({
          principal: tablet,
          state: "active",
          scopes: SCOPES,
          slots: range(wanted),
        });
      },
      T,
    );

    it.each(["cleared", "missing"] as const)(
      "the change's `principal` block %s, whose it was not known: the slots both have all the same",
      async (how) => {
        const file = join(root, "anchor.json");
        await change(store, tablet, [A]);
        await change(store, tablet, [A, B]);
        const kept = readFileSync(file);
        await change(store, tablet, [A]);
        writeFileSync(file, kept);
        anchor = openFileAnchorStore(file);
        await store.write(async (tx) => {
          const at = `path = 'principal' AND seq =
            (SELECT max(seq) FROM log_events WHERE type = 'principal.scope_changed')`;
          const r = await tx.query(
            how === "cleared"
              ? `UPDATE log_content SET body = NULL, checksum = NULL, checksum_text = NULL, removed_by = seq WHERE ${at} RETURNING seq`
              : `DELETE FROM log_content WHERE ${at} RETURNING seq`,
          );
          expect(r.rows).toHaveLength(1);
        });
        await restoreTenant({ store, anchor, tenant: TENANT, now: NOW });
        expect((await connections(store)).get(tablet)?.slots).toEqual([A]);
      },
      T,
    );
  });

  describe("with an older anchor store, in histories where a later run could give access back", () => {
    const file = () => join(root, "anchor.json");
    /** The closed storage at `from` copied to `to`: its database, on PostgreSQL. */
    async function copy(from: string, to: string): Promise<void> {
      if (TEST_BACKEND === "postgres") {
        await maintenanceSql(`DROP DATABASE IF EXISTS "${databaseOf(to)}"`);
        await maintenanceSql(`CREATE DATABASE "${databaseOf(to)}" TEMPLATE "${databaseOf(from)}"`);
        return;
      }
      rmSync(to, { recursive: true, force: true });
      cpSync(from, to, { recursive: true });
    }
    /** The live storage copied, for `putBack`. */
    async function backup(): Promise<string> {
      await store.close();
      const to = join(root, `copy-${++minute}`);
      await copy(join(root, "live"), to);
      store = await openAt("live", false);
      return to;
    }
    async function putBack(from: string): Promise<void> {
      await store.close();
      await copy(from, join(root, "live"));
      store = await openAt("live", false);
    }
    /** `changing` run, then the anchor store put back from before it. */
    async function missed(changing: () => Promise<unknown>): Promise<void> {
      const kept = readFileSync(file());
      await changing();
      writeFileSync(file(), kept);
      anchor = openFileAnchorStore(file());
    }
    const restore = (a: AnchorStore = anchor, cleaned: string[] = []) =>
      restoreTenant({
        store,
        anchor: a,
        tenant: TENANT,
        now: NOW,
        revokedCleanup: async (ids) => {
          cleaned.push(...ids);
        },
      });

    it(
      "stopped once the high water mark moved, the same backup put back and restored again: narrowed all the same",
      async () => {
        await change(store, tablet, [A, B]);
        await missed(() => change(store, tablet, [A]));
        const copy = await backup();
        let moved = false;
        const stopping = new Proxy(anchor, {
          get(target, k) {
            const v = Reflect.get(target, k);
            if (typeof v !== "function") return v;
            return async (...x: unknown[]) => {
              if (moved) throw new Error("stopped");
              const r = await v.apply(target, x);
              moved = k === "advanceHighWater";
              return r;
            };
          },
        });
        await expect(restore(stopping)).rejects.toThrow("stopped");
        await putBack(copy);
        expect(await restore()).toMatchObject({ resumed: true, eventWasThere: false });
        expect((await connections(store)).get(tablet)?.slots).toEqual([A]);
      },
      T,
    );

    it(
      "no entry of the connection it narrowed: a backup from before that, restored next, has it narrowed",
      async () => {
        await change(store, watch, [A]);
        const older = await backup();
        await missed(() => change(store, phone, [A]));
        await restore();
        await putBack(older);
        await restore();
        expect((await connections(store)).get(phone)?.slots).toEqual([A]);
      },
      T,
    );

    it(
      "an active entry of the connection it revoked: its clean-up is run; a backup from before that, restored next, has it revoked",
      async () => {
        await change(store, laptop, [A, B]);
        const older = await backup();
        await missed(() => revoke(store, laptop));
        const cleaned: string[] = [];
        await restore(anchor, cleaned);
        expect(cleaned).toEqual([laptop]);
        await putBack(older);
        await restore();
        expect((await connections(store)).get(laptop)?.state).toBe("revoked");
      },
      T,
    );

    /** A restore finished and the tenant opened again, the anchor store then put back from its middle. */
    async function finishedSince(changing: () => Promise<unknown>): Promise<void> {
      let during: Buffer | undefined;
      await restoreTenant({
        store,
        anchor,
        tenant: TENANT,
        now: NOW,
        revokedCleanup: async () => {
          during = readFileSync(file());
        },
      });
      await reconcileDeletionRegistry({ store, anchor, tenant: TENANT });
      await changing();
      writeFileSync(file(), during as Buffer);
      anchor = openFileAnchorStore(file());
      expect((await anchor.read(TENANT)).restoreInProgress).toBeDefined();
    }

    it(
      "the anchor store of a restore under way, finished and narrowed since: taken up again, narrowed all the same",
      async () => {
        await change(store, tablet, [A, B]);
        await finishedSince(() => change(store, tablet, [A]));
        expect(await restore()).toMatchObject({ resumed: true, eventWasThere: true });
        expect((await connections(store)).get(tablet)?.slots).toEqual([A]);
      },
      T,
    );

    it(
      "the anchor store of a restore under way, finished and revoked since: taken up again, then a backup from before that, has it revoked",
      async () => {
        await change(store, laptop, [A, B]);
        const older = await backup();
        await finishedSince(() => revoke(store, laptop));
        await restore();
        await putBack(older);
        await restore();
        expect((await connections(store)).get(laptop)?.state).toBe("revoked");
      },
      T,
    );

    it(
      "the deletion register naming the seq the change took, for a confirmation that never committed: narrowed",
      async () => {
        await change(store, tablet, [A, B]);
        const named = (await tail(store)) + 1;
        await anchor.putDeletion(TENANT, {
          deletion: `pi_${"3".repeat(16)}`,
          kind: "slot",
          state: "intent",
          dueAt: "2027-01-01T00:00:00.000Z",
          confirmedSeq: named,
          sources: [],
          positions: [],
          slotId: B,
          deletions: [],
        } as never);
        await missed(() => change(store, tablet, [A]));
        expect(await tail(store)).toBe(named);
        await restore();
        expect((await connections(store)).get(tablet)?.slots).toEqual([A]);
      },
      T,
    );
  });

  it(
    "revokes nothing of a connection the restored log has disabled",
    async () => {
      // Disabled comes from an import only; set here as the import's apply leaves it.
      await store.write((tx) =>
        tx.query("UPDATE principals SET state = 'disabled' WHERE id = $1", [watch]),
      );
      await anchor.putPrincipals(TENANT, [{ principal: watch, state: "revoked", scopes: SCOPES }]);
      const before = await principalEvents(store);
      const r = await restoreTenant({ store, anchor, tenant: TENANT, now: NOW });
      expect(r.reapplied).toEqual({
        revoked: [],
        ranges: [],
        members: { revoked: [], changed: [] },
      });
      expect(await principalEvents(store)).toEqual(before);
    },
    T,
  );

  it(
    "refuses before it begins, changing nothing, a connection the anchor has disabled and the log has active",
    async () => {
      const restored = store;
      await anchor.putPrincipals(TENANT, [{ principal: phone, state: "disabled", scopes: SCOPES }]);
      const before = await anchor.read(TENANT);
      const end = await tail(restored);
      const e = await restoreTenant({ store: restored, anchor, tenant: TENANT, now: NOW }).catch(
        (x: unknown) => x,
      );
      expect(e).toBeInstanceOf(ConnectionStateError);
      expect((e as ConnectionStateError).principals).toEqual([phone]);
      expect((e as ConnectionStateError).beforeWriting).toBe(true);
      // No `tenant.restored`, no marker, the restore count as it was.
      expect(await tail(restored)).toBe(end);
      expect(await anchor.read(TENANT)).toEqual(before);
      // Refused so when taking up a restore an earlier run began: not before writing.
      await anchor.beginRestore(TENANT, `rs_${"7".repeat(16)}`);
      const again = await restoreTenant({
        store: restored,
        anchor,
        tenant: TENANT,
        now: NOW,
      }).catch((x: unknown) => x);
      expect(again).toBeInstanceOf(ConnectionStateError);
      expect((again as ConnectionStateError).beforeWriting).toBe(false);
    },
    T,
  );
});
