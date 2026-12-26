// A deletion's detail asked for by an ID of another kind of item (05-surfaces `GET
// /v1/deletions/{id}`): not found, and nothing recorded as read, on both backends. The generic
// `pending` detail of the same item is a read (its version is kept for the `item_ver` fallback,
// 04-contract «Fallback»): asked for as a deletion, the caller is told there is none and is not
// held to have seen it. Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOpsContext, createTenant, type TenantStore } from "@fluxvita/saveslot-kernel";
import { registerActors } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import type { Principal } from "./auth.ts";
import type { ServedTenant } from "./callers.ts";
import { kernelCall, type Operation } from "./calls.ts";
import { CursorKeys } from "./cursor.ts";
import { runOperation } from "./operations.ts";
import { readsRecorded, rowsSlot, userConfirms } from "./testing/confirm-item.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"5".repeat(26)}` as const;
const USER = `u_${"4".repeat(26)}` as const;
const A = `ci_${"2".repeat(26)}` as const;
const B = `ci_${"3".repeat(26)}` as const;
const NOW = "2026-11-21T08:00:00.000Z";
const windows = { requestKey: 600_000, idempotencyKey: 86_400_000 };
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

const root = mkdtempSync(join(tmpdir(), "saveslot-deletion-detail-only-"));
let store: TenantStore;
let cursors: CursorKeys;
let minute = 0;
const at = () => new Date(Date.parse(NOW) + 60_000 * ++minute).toISOString();

const conn = (actor: `ci_${string}`): Principal => ({
  kind: "connection",
  actor,
  scopes: ["saveslot.read", "saveslot.write", "saveslot.delete"],
  visibility: { kind: "all" },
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
const run = (
  principal: Principal,
  operation: Operation,
  body: object,
  o: { readonly onlyType?: string } = {},
): Promise<Any> => {
  const now = at();
  return runOperation({
    tenant: served(),
    cursors,
    operation,
    call: kernelCall({ principal, tenant: served(), operation, body, now, windows, cursors }),
    warn: () => {},
    ...o,
  });
};
const failure = async (p: Promise<unknown>): Promise<Any> => {
  try {
    await p;
  } catch (e) {
    return { code: (e as Any).code };
  }
  return { code: "none" };
};
const lastReadOf = async (id: string): Promise<number> =>
  Number(
    (
      await store.read((tx) =>
        tx.query<{ n: number }>("SELECT count(*)::int AS n FROM last_read WHERE target = $1", [id]),
      )
    ).rows[0]?.n,
  );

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
  await registerActors(store, [A, B]);
  const keyFile = join(root, "handle-key");
  await CursorKeys.createFile(keyFile);
  cursors = await CursorKeys.fromFile(keyFile);
  await rowsSlot(store, USER, at());
}, T);
afterAll(async () => {
  await store?.close();
  rmSync(root, { recursive: true, force: true });
}, T);

/** An open conflict: A inserts a row, B changes it, A changes it again from the first version. */
async function aConflict(): Promise<string> {
  const a = await run(conn(A), "write", {
    sv: 1,
    ops: [{ intent: "insert", table: "rows", set: { b: `r${minute}`, c: "x" } }],
  });
  const row = a.ops[0].target.row;
  await run(conn(B), "write", {
    sv: 1,
    ops: [{ intent: "update", table: "rows", row, ver: a.ops[0].ver, set: { c: "y" } }],
  });
  const c = await run(conn(A), "write", {
    sv: 1,
    ops: [{ intent: "update", table: "rows", row, ver: a.ops[0].ver, set: { c: "z" } }],
  });
  const id = c.pending?.[0]?.id ?? c.ops?.[0]?.fields?.c?.pending;
  expect(typeof id).toBe("string");
  return id as string;
}

/** An item awaiting the user's confirmation: A inserts a row, B changes it, A undoes B's write. */
async function anAwaiting(): Promise<string> {
  const a = await run(conn(A), "write", {
    sv: 1,
    ops: [{ intent: "insert", table: "rows", set: { b: `r${minute}`, c: "x" } }],
  });
  const row = a.ops[0].target.row;
  const b = await run(conn(B), "write", {
    sv: 1,
    ops: [{ intent: "update", table: "rows", row, ver: a.ops[0].ver, set: { c: "y" } }],
  });
  await userConfirms(store, TENANT, USER, at());
  const u = await run(conn(A), "write", {
    sv: 1,
    ops: [{ table: "rows", row, revert: { undo: b.seq } }],
  });
  const id = u.pending?.[0]?.id;
  expect(typeof id).toBe("string");
  return id as string;
}

describe("a deletion's detail by the ID of another kind of item", () => {
  for (const [kind, make] of [
    ["conflict", aConflict],
    ["awaiting_confirmation", anAwaiting],
  ] as const) {
    it(
      `${kind}: not found, and nothing recorded as read; the generic detail of it is a read`,
      async () => {
        const id = await make();
        const before = await readsRecorded(store, TENANT, A, at());
        expect(await failure(run(conn(A), "pending", { id }, { onlyType: "deletion" }))).toEqual({
          code: "not_found",
        });
        expect(await readsRecorded(store, TENANT, A, at())).toBe(before);
        expect(await lastReadOf(id)).toBe(0);
        // The control: the same item's generic detail is of its kind, and is recorded as read.
        expect((await run(conn(A), "pending", { id })).type).toBe(kind);
        expect(await readsRecorded(store, TENANT, A, at())).toBe(before + 1);
        expect(await lastReadOf(id)).toBe(1);
      },
      T,
    );
  }

  it(
    "a closed conflict and an unknown ID: not found, and nothing recorded as read",
    async () => {
      const id = await aConflict();
      await run(conn(A), "resolve", { id, decision: "keep_effective" });
      const unknown = `pi_${"7".repeat(16)}`;
      const before = await readsRecorded(store, TENANT, A, at());
      for (const x of [id, unknown])
        expect(await failure(run(conn(A), "pending", { id: x }, { onlyType: "deletion" }))).toEqual(
          { code: "not_found" },
        );
      expect(await readsRecorded(store, TENANT, A, at())).toBe(before);
      expect(await lastReadOf(id)).toBe(0);
      expect((await run(conn(A), "pending", { id })).status).toBe("resolved");
    },
    T,
  );
});
