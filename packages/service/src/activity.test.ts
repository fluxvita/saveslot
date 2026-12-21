// `activity` and what goes with it in the service layer (04-contract section 10 `activity`,
// `catalog`; §17 `connections.list`): the operation, its scope, the caller at catalog's list level,
// and the moment a principal last called it, written with the reads and given as
// `last_activity_at`; a feed that is no read (K10: `reads.list` and `my_last_read` as they were),
// and whose entries a privacy deletion carried out leaves as they were (taken from headers and
// metadata only).

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  createOpsContext,
  createTenant,
  flushReads,
  runDueDeletions,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import type { Principal } from "./auth.ts";
import type { ServedTenant } from "./callers.ts";
import { kernelCall, type Operation } from "./calls.ts";
import { CursorKeys } from "./cursor.ts";
import { connectionOut, runOperation } from "./operations.ts";
import { rowsSlot } from "./testing/confirm-item.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"9".repeat(26)}` as const;
const USER = `u_${"8".repeat(26)}` as const;
const CONN = `ci_${"7".repeat(26)}` as const;
const NOW = "2026-12-18T08:00:00.000Z";
const windows = { requestKey: 600_000, idempotencyKey: 86_400_000 };
// biome-ignore lint/suspicious/noExplicitAny: results as the service returns them
type Any = any;

const root = mkdtempSync(join(tmpdir(), "saveslot-activity-service-"));
let store: TenantStore;
let anchor: AnchorStore;
let cursors: CursorKeys;
let minute = 0;
const at = () => new Date(Date.parse(NOW) + 60_000 * ++minute).toISOString();

const user: Principal = {
  kind: "user",
  actor: USER,
  scopes: ["saveslot.read", "saveslot.write", "saveslot.schema", "saveslot.delete"],
  visibility: { kind: "all" },
};
const reader = (visibility: Principal["visibility"]): Principal => ({
  kind: "connection",
  actor: CONN,
  scopes: ["saveslot.read"],
  visibility,
});
const served = (): ServedTenant => ({
  tenant: TENANT,
  store,
  anchor,
  connections: {
    issue: async () => {
      throw new Error("not here");
    },
    revoke: async () => {
      throw new Error("not here");
    },
  },
});
const flush = () =>
  flushReads(
    store,
    createOpsContext({
      tenant: TENANT,
      actor: "system",
      trigger: "flushReads",
      task: null,
      visibility: { kind: "all" },
      idempotency_window: 0,
      idempotency_key_window: 0,
      now: at(),
      confirmation: null,
    }),
  );
const run = (principal: Principal, operation: Operation, body: object): Promise<Any> => {
  const now = at();
  return runOperation({
    tenant: served(),
    cursors,
    operation,
    call: kernelCall({ principal, tenant: served(), operation, body, now, windows, cursors }),
    warn: () => {},
  });
};

let slot = "";

beforeAll(async () => {
  store = await testBackend().open({ kind: "pglite", dir: join(root, "tenant") }, { create: true });
  await createTenant(
    store,
    createOpsContext({
      tenant: TENANT,
      actor: USER,
      trigger: null,
      task: null,
      visibility: { kind: "all" },
      idempotency_window: 0,
      idempotency_key_window: 0,
      now: NOW,
      confirmation: null,
    }),
  );
  const keyFile = join(root, "handle-key");
  await CursorKeys.createFile(keyFile);
  cursors = await CursorKeys.fromFile(keyFile);
  anchor = openFileAnchorStore(join(root, "anchor.json"));
  await rowsSlot(store, USER, at());
  slot = (await store.read((tx) => tx.query<{ id: string }>("SELECT id FROM slots"))).rows[0]
    ?.id as string;
}, T);
afterAll(async () => {
  await store?.close();
  rmSync(root, { recursive: true, force: true });
}, T);

describe("activity in the service layer", () => {
  it(
    "catalog's list level says who the caller is: a user session's range all, a connection's the slots it lists",
    async () => {
      const u = await run(user, "catalog", { level: "list" });
      expect(u.caller).toEqual({
        actor: USER,
        kind: "user",
        scopes: ["saveslot.read", "saveslot.write", "saveslot.schema", "saveslot.delete"],
        slots: "all",
      });
      expect(u.caller.name).toBeUndefined();
      const c = await run(reader({ kind: "scoped", slots: [{ slot }] } as never), "catalog", {
        level: "list",
      });
      expect(c.caller).toEqual({
        actor: CONN,
        kind: "connection",
        scopes: ["saveslot.read"],
        slots: [slot],
      });
      const t = await run(user, "catalog", { level: "table", tables: ["ledger.rows"] }).catch(
        () => undefined,
      );
      if (t !== undefined) expect(t.caller).toBeUndefined();
    },
    T,
  );

  it(
    "activity answers with saveslot.read; the moment it was called kept with the reads and written by their flush",
    async () => {
      const r = await run(reader({ kind: "all" }), "activity", {});
      expect(r).toMatchObject({ mode: "feed", restore_count: 0 });
      expect(r.entries.length).toBeGreaterThan(0);
      await flush();
      const seen = await store.read((tx) =>
        tx.query<{ actor: string }>("SELECT actor FROM activity_last_seen"),
      );
      expect(seen.rows.map((x) => x.actor)).toEqual([CONN]);
    },
    T,
  );

  it("a connection's last_activity_at, only when it has called activity", () => {
    const c = {
      id: CONN,
      name: "Agent A",
      scopes: ["saveslot.read"],
      via: "token",
      created_at: NOW,
      state: "active",
    } as never;
    expect((connectionOut(c, new Map()) as Any).last_activity_at).toBeUndefined();
    expect((connectionOut(c, new Map(), new Map([[CONN, NOW]])) as Any).last_activity_at).toBe(NOW);
  });

  it(
    "reading the feed leaves reads.list and my_last_read as they were",
    async () => {
      const insert = (b: string) =>
        run(user, "write", { sv: 1, ops: [{ intent: "insert", table: "rows", set: { b } }] });
      const read = await insert("before the read");
      await run(user, "query", { table: "rows" });
      await flush();
      const before = await run(user, "reads.list", {});
      expect(before.reads.length).toBeGreaterThan(0);
      const later = await insert("after the read");
      for (const order of ["asc", "desc"])
        expect((await run(user, "activity", { order })).mode).toBe("feed");
      await run(user, "activity", { mode: "tables", slot: "ledger" });
      await flush();
      expect(await run(user, "reads.list", {})).toEqual(before);
      // my_last_read is still the query's position: the window starts there and holds the write
      // made after it, which the feed listed.
      const since = await run(user, "history", {
        mode: "changes",
        table: "rows",
        since: "my_last_read",
      });
      expect(since.since).toBe(read.seq);
      expect(since.changes.map((x: Any) => x.seq)).toEqual([later.seq]);
    },
    T,
  );

  it(
    "a privacy deletion carried out leaves every entry listed before it as it was; its own come after them",
    async () => {
      for (const text of ["a page the user wants forgotten", "a page that stays"])
        await run(user, "write", {
          sv: 1,
          evidence: [{ kind: "user_message", text }],
          ops: [{ intent: "insert", table: "rows", set: { b: text } }],
        });
      // The whole feed in one page, so that nothing listed before is left out of the comparison.
      const feed = async () => {
        const page = await run(user, "activity", { limit: 200 });
        expect(page.has_more).toBe(false);
        return page.entries as Any[];
      };
      const before = await feed();
      const sources = async () => (await run(user, "sources", { slot: "ledger" })).sources as Any[];
      const source = (await sources()).find((x) => x.excerpt?.includes("forgotten"))?.id;
      expect(typeof source).toBe("string");
      const preview = await run(user, "deletion_preview", { kind: "privacy", sources: [source] });
      await run(user, "delete", { confirm: preview.confirm });
      // Carried out at the end of its grace period (03-deletion «Cancelling a deletion and the
      // grace period»): the tombstone written, the source's content cleared.
      minute += 2 * 24 * 60;
      const due = await runDueDeletions(store, anchor, { tenant: TENANT, now: at() });
      expect(due).toMatchObject({ executed: [expect.anything()], failed: [] });
      expect((await sources()).find((x) => x.id === source)).not.toHaveProperty("excerpt");
      const after = await feed();
      expect(after.slice(0, before.length)).toEqual(before);
      expect(after.slice(before.length).map((x) => x.event_type)).toEqual([
        "deletion.confirmed",
        "deletion.executed",
      ]);
    },
    T,
  );
});
