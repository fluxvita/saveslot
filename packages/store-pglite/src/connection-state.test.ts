// The connection state in the anchor store, on PGlite with the file anchor store (03-data-model/
// 03-deletion.md «连接状态：恢复备份不让吊销与范围变化失效»; 02-architecture §8 the restore flow;
// 09-event-format §5.3): a revocation and a change of range write it before their event, the
// opening corrects it from the log, and a restore of an older copy of the tenant's storage puts
// back what the copy lacks, once however often the flow is taken up. Fictional IDs and names.

import { mkdtempSync, rmSync } from "node:fs";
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
      actor: e.header["actor"],
      trigger: e.header["trigger"],
    }));

/** An anchor store that refuses every connection state write; counts the tries. */
function refusing(a: AnchorStore): { store: AnchorStore; tries: () => number } {
  let tries = 0;
  return {
    tries: () => tries,
    store: new Proxy(a, {
      get(target, k) {
        if (k === "putPrincipal")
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
      await fresh.putPrincipal(TENANT, { principal: phone, state: "revoked", scopes: SCOPES });
      await fresh.putPrincipal(TENANT, { principal: other, state: "revoked", scopes: SCOPES });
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
});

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
      anchor.putPrincipal(TENANT, {
        principal,
        state,
        scopes: SCOPES,
        ...(slots === undefined ? {} : { slots: [...slots].sort() }),
      });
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
      });
      // `laptop`'s range less the slot the restored log lacks is what it had: nothing to put back.
      expect((await principalEvents(restored)).slice(-3)).toEqual([
        { type: "principal.revoked", actor: "system", trigger: "restore" },
        { type: "principal.scope_changed", actor: "system", trigger: "restore" },
        { type: "principal.scope_changed", actor: "system", trigger: "restore" },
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
      expect(again).toMatchObject({ resumed: true, reapplied: { revoked: [], ranges: [] } });
      expect(await principalEvents(restored)).toEqual(events);
      expect(calls).toBe(2);
    },
    T,
  );

  it(
    "stops, appending nothing, on a connection the anchor has disabled and the log has active",
    async () => {
      const restored = store;
      await anchor.putPrincipal(TENANT, { principal: phone, state: "disabled", scopes: SCOPES });
      const before = await principalEvents(restored);
      const e = await restoreTenant({ store: restored, anchor, tenant: TENANT, now: NOW }).catch(
        (x: unknown) => x,
      );
      expect(e).toBeInstanceOf(ConnectionStateError);
      expect((e as ConnectionStateError).connections).toEqual([phone]);
      expect(await principalEvents(restored)).toEqual(before);
      expect((await anchor.read(TENANT)).restoreInProgress).toBeDefined();
    },
    T,
  );
});
