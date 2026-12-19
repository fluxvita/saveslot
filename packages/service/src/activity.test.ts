// `activity` and what goes with it in the service layer (04-contract section 10 `activity`,
// `catalog`; §17 `connections.list`): the operation, its scope, the caller at catalog's list level,
// and the moment a principal last called it, written with the reads and given as
// `last_activity_at`.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createOpsContext,
  createTenant,
  flushReads,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";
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
  anchor: undefined as never,
  connections: {
    issue: async () => {
      throw new Error("not here");
    },
    revoke: async () => {
      throw new Error("not here");
    },
  },
});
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
      await flushReads(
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
});
