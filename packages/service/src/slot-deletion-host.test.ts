// The host's part around a whole slot's deletion carried out (02-architecture §7 «Physical erasure
// on time», §11 «Service log»): a deletion deferred is logged `deletion_overdue`, and
// `tenant_drop_waited` too when its tables were not dropped within their wait; `delete` with
// `immediate` whose execution was deferred logs the same, and one carried out at once has the
// residue clean-up told of its tombstone, as a due run's are. Reached with `wholeSlotDeletion` on,
// as tests turn it (07-scope-v1 §7: closed to the surfaces in this version). Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  createOpsContext,
  createTenant,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";
import { scratchAnchorStore, slotDeletionEntriesForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import type { Principal } from "./auth.ts";
import type { ServedTenant } from "./callers.ts";
import { kernelCall, type Operation } from "./calls.ts";
import { CursorKeys } from "./cursor.ts";
import { deletionDeferredLines } from "./deletion-deferred.ts";
import { runOperation } from "./operations.ts";
import { rowsSlot } from "./testing/confirm-item.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"5".repeat(26)}` as const;
const USER = `u_${"6".repeat(26)}` as const;
const NOW = "2026-11-21T08:00:00.000Z";
const windows = { requestKey: 600_000, idempotencyKey: 86_400_000 };
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

const user: Principal = {
  kind: "user",
  actor: USER,
  scopes: ["saveslot.read", "saveslot.write", "saveslot.schema", "saveslot.delete"],
  visibility: { kind: "all" },
};

let root: string;
let store: TenantStore;
let anchor: AnchorStore;
let cursors: CursorKeys;
let minute = 0;
const at = () => new Date(Date.parse(NOW) + 60_000 * ++minute).toISOString();

/** The store with its bounded drops failing as PostgreSQL's do past their wait (SQLSTATE 55P03). */
const held = (s: TenantStore): TenantStore =>
  new Proxy(s, {
    get(target, k) {
      if (k === "write")
        return <R>(fn: (tx: never) => Promise<R>) =>
          target.write((tx) =>
            fn(
              new Proxy(tx, {
                get(t, m) {
                  if (m === "execBounded")
                    return async () => {
                      throw Object.assign(new Error("canceling statement due to lock timeout"), {
                        sqlState: "55P03",
                      });
                    };
                  const v = Reflect.get(t, m);
                  return typeof v === "function" ? v.bind(t) : v;
                },
              }) as never,
            ),
          );
      const v = Reflect.get(target, k);
      return typeof v === "function" ? v.bind(target) : v;
    },
  }) as TenantStore;

const served = (
  o: { store?: TenantStore; after?: ServedTenant["afterTombstones"] } = {},
): ServedTenant => ({
  tenant: TENANT,
  store: o.store ?? store,
  anchor,
  connections: {
    issue: async () => {
      throw new Error("not here");
    },
    revoke: async () => {
      throw new Error("not here");
    },
  },
  ...(o.after !== undefined ? { afterTombstones: o.after } : {}),
});
const run = (
  operation: Operation,
  body: object,
  o: {
    tenant?: ServedTenant;
    warn?: (e: string, f: Readonly<Record<string, string>>) => void;
  } = {},
): Promise<Any> => {
  const tenant = o.tenant ?? served();
  return runOperation({
    tenant,
    cursors,
    operation,
    call: kernelCall({ principal: user, tenant, operation, body, now: at(), windows, cursors }),
    warn: o.warn ?? (() => {}),
    wholeSlotDeletion: true,
  });
};

let accepting = false;
beforeAll(() => {
  accepting = slotDeletionEntriesForTests(true);
});
afterAll(() => {
  slotDeletionEntriesForTests(accepting);
});
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "saveslot-slot-deletion-host-"));
  minute = 0;
  store = await testBackend().open({ kind: "pglite", dir: join(root, "tenant") }, { create: true });
  anchor = scratchAnchorStore();
  await createTenant(
    store,
    createOpsContext({
      tenant: TENANT,
      actor: USER,
      trigger: null,
      task: null,
      visibility: { kind: "all" },
      idempotency_window: 600_000,
      idempotency_key_window: 86_400_000,
      now: at(),
      confirmation: null,
    }),
  );
  const keyFile = join(root, "handle-key");
  await CursorKeys.createFile(keyFile);
  cursors = await CursorKeys.fromFile(keyFile);
  await rowsSlot(store, USER, at());
}, T);
afterEach(async () => {
  await store?.close();
  rmSync(root, { recursive: true, force: true });
}, T);

/** The deletion's lines only: this tenant serves no Artifacts, which `delete` warns of too. */
const DELETION_EVENTS = new Set(["deletion_overdue", "tenant_drop_waited"]);

const slotId = async () =>
  (await store.read((tx) => tx.query<{ id: string }>("SELECT id FROM slots"))).rows[0]
    ?.id as string;
const tombstoneSeq = async () =>
  Number(
    (
      await store.read((tx) =>
        tx.query<{ seq: unknown }>(
          "SELECT max(seq) AS seq FROM log_events WHERE type = 'deletion.executed'",
        ),
      )
    ).rows[0]?.seq,
  );

describe("the service log's lines for a deletion deferred", () => {
  it("deletion_overdue with the reason; tenant_drop_waited too for a drop not done within its wait", () => {
    expect(deletionDeferredLines({ tenant: TENANT, deletion: "pi_A", reason: "error" })).toEqual([
      { event: "deletion_overdue", fields: { tenant: TENANT, deletion: "pi_A", reason: "error" } },
    ]);
    expect(deletionDeferredLines({ deletion: "pi_A", reason: "error", incident: "inc_1" })).toEqual(
      [
        {
          event: "deletion_overdue",
          fields: { deletion: "pi_A", reason: "error", incident: "inc_1" },
        },
      ],
    );
    expect(deletionDeferredLines({ deletion: "pi_A", reason: "drop_waited" })).toEqual([
      { event: "deletion_overdue", fields: { deletion: "pi_A", reason: "drop_waited" } },
      { event: "tenant_drop_waited", fields: { deletion: "pi_A" } },
    ]);
  });
});

describe('delete with immediate (03-deletion «Deleting a whole slot», "Immediately")', () => {
  it(
    "carried out at once: the residue clean-up told of its tombstone, nothing logged",
    async () => {
      const preview = await run("deletion_preview", { kind: "slot", slot_id: await slotId() });
      const after: Any[] = [];
      const warned: string[] = [];
      const r = await run(
        "delete",
        { confirm: preview.confirm, immediate: true },
        {
          tenant: served({ after: (due) => after.push(due) }),
          warn: (e) => {
            if (DELETION_EVENTS.has(e)) warned.push(e);
          },
        },
      );
      expect(r.execution).toBe("executed");
      expect(after).toEqual([{ executed: [{ id: r.deletion.id, seq: await tombstoneSeq() }] }]);
      expect(warned).toEqual([]);
    },
    T,
  );

  it(
    "deferred, its tables not dropped within their wait: deletion_overdue and tenant_drop_waited logged with the tenant and the deletion, no clean-up told",
    async () => {
      const preview = await run("deletion_preview", { kind: "slot", slot_id: await slotId() });
      const after: Any[] = [];
      const warned: [string, Readonly<Record<string, string>>][] = [];
      const r = await run(
        "delete",
        { confirm: preview.confirm, immediate: true },
        {
          tenant: served({ store: held(store), after: (due) => after.push(due) }),
          warn: (e, f) => {
            if (DELETION_EVENTS.has(e)) warned.push([e, f]);
          },
        },
      );
      expect(r.execution).toBe("deferred");
      expect(warned).toEqual([
        ["deletion_overdue", { tenant: TENANT, deletion: r.deletion.id, reason: "drop_waited" }],
        ["tenant_drop_waited", { tenant: TENANT, deletion: r.deletion.id }],
      ]);
      expect(after).toEqual([]);
    },
    T,
  );
});

describe("delete with immediate, its execution failing", () => {
  it(
    "deferred by an error: the error logged as internal with an incident (its name and code, never its text), the overdue line naming that incident",
    async () => {
      const preview = await run("deletion_preview", { kind: "slot", slot_id: await slotId() });
      const warned: [string, Readonly<Record<string, string>>][] = [];
      // The drop failing with an error of the store's that is no lock wait.
      const failing = new Proxy(store, {
        get(target, k) {
          if (k === "write")
            return <R>(fn: (tx: never) => Promise<R>) =>
              target.write((tx) =>
                fn(
                  new Proxy(tx, {
                    get(t, m) {
                      if (m === "exec")
                        return async (sql: string) => {
                          if (sql.startsWith("DROP TABLE"))
                            throw Object.assign(new Error("disk full: /secret/path"), {
                              sqlState: "53100",
                            });
                          return t.exec(sql);
                        };
                      const v = Reflect.get(t, m);
                      return typeof v === "function" ? v.bind(t) : v;
                    },
                  }) as never,
                ),
              );
          const v = Reflect.get(target, k);
          return typeof v === "function" ? v.bind(target) : v;
        },
      }) as TenantStore;
      const r = await run(
        "delete",
        { confirm: preview.confirm, immediate: true },
        {
          tenant: served({ store: failing }),
          warn: (e, f) => {
            if (e === "internal" || DELETION_EVENTS.has(e)) warned.push([e, f]);
          },
        },
      );
      expect(r.execution).toBe("deferred");
      expect(warned.map(([e]) => e)).toEqual(["internal", "deletion_overdue"]);
      const [internal, overdue] = warned.map(([, f]) => f);
      expect(internal?.["incident"]).toMatch(/^inc_/);
      expect(overdue).toEqual({
        tenant: TENANT,
        deletion: r.deletion.id,
        reason: "error",
        incident: internal?.["incident"],
      });
      expect(JSON.stringify(warned)).not.toContain("secret");
    },
    T,
  );
});
