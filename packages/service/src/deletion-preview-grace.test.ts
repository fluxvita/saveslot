// A privacy deletion's preview gives `grace_until` (04-contract-types `DeletionPreviewResult`):
// the preview's instant plus the kernel's grace period, on the clock a confirmation's expiry is set
// by; given again by `{confirm}`, worked out at that moment, and never part of what the handle
// binds: the same handle, given again later, is still the one `delete` takes. Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DeleteConfirm, ErrorDetails } from "@fluxvita/saveslot-contract";
import {
  type AnchorStore,
  createOpsContext,
  createTenant,
  GRACE_MS,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";
import { scratchAnchorStore } from "@fluxvita/saveslot-kernel/testing";
import { afterEach, beforeEach, describe, expect, expectTypeOf, it } from "vitest";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import type { Principal } from "./auth.ts";
import type { ServedTenant } from "./callers.ts";
import { kernelCall, type Operation } from "./calls.ts";
import { CursorKeys } from "./cursor.ts";
import { runOperation } from "./operations.ts";
import { rowsSlot } from "./testing/confirm-item.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"5".repeat(26)}` as const;
const USER = `u_${"6".repeat(26)}` as const;
const START = "2026-11-21T08:00:00.000Z";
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
/** Local mode: what a preview says of the next start (`local_deferred`). */
let local: boolean;

const served = (): ServedTenant => ({
  tenant: TENANT,
  store,
  anchor,
  ...(local ? { local: true } : {}),
  connections: {
    issue: async () => {
      throw new Error("not here");
    },
    revoke: async () => {
      throw new Error("not here");
    },
  },
});
const run = (operation: Operation, body: object, now: string): Promise<Any> => {
  const tenant = served();
  return runOperation({
    tenant,
    cursors,
    operation,
    call: kernelCall({ principal: user, tenant, operation, body, now, windows, cursors }),
    warn: () => {},
  });
};
const later = (ms: number) => new Date(Date.parse(START) + ms).toISOString();
const graceFrom = (now: string) => new Date(Date.parse(now) + GRACE_MS).toISOString();

beforeEach(async () => {
  local = false;
  root = mkdtempSync(join(tmpdir(), "saveslot-deletion-preview-grace-"));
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
      now: START,
      confirmation: null,
    }),
  );
  const keyFile = join(root, "handle-key");
  await CursorKeys.createFile(keyFile);
  cursors = await CursorKeys.fromFile(keyFile);
  await rowsSlot(store, USER, later(1_000));
}, T);
afterEach(async () => {
  await store?.close();
  rmSync(root, { recursive: true, force: true });
}, T);

describe("deletion_preview: grace_until", () => {
  it(
    "the preview's instant plus 24 hours; given again later by its handle, worked out then, the handle the same and still taken by delete",
    async () => {
      await run(
        "write",
        {
          sv: 1,
          evidence: [{ kind: "user_message", text: "it was 7" }],
          ops: [{ intent: "insert", table: "ledger.rows", set: { b: "7" } }],
        },
        later(2_000),
      );
      const source = (
        await store.read((tx) => tx.query<{ source_id: string }>("SELECT source_id FROM sources"))
      ).rows[0]?.source_id as string;
      const t1 = later(60_000);
      const first = await run("deletion_preview", { kind: "privacy", sources: [source] }, t1);
      expect(GRACE_MS).toBe(24 * 60 * 60 * 1000);
      expect(first.grace_until).toBe(graceFrom(t1));
      // Given again five minutes on: the same handle and expiry, the grace worked out now.
      const t2 = later(360_000);
      const again = await run("deletion_preview", { confirm: first.confirm }, t2);
      expect(again.confirm).toBe(first.confirm);
      expect(again.confirm_expires_at).toBe(first.confirm_expires_at);
      expect(again.grace_until).toBe(graceFrom(t2));
      // The handle still confirms: its expiry the grace from the confirmation's instant.
      const t3 = later(420_000);
      const done = await run("delete", { confirm: again.confirm }, t3);
      expect(done.deletion.expires_at).toBe(graceFrom(t3));
    },
    T,
  );

  it(
    "another deletion of the row due before that, clearing what an undo that stays gave back: until then, given again by the handle too, gone once that one is cancelled, the handle still taken",
    async () => {
      const write = (now: string, op: object) =>
        run(
          "write",
          {
            sv: 1,
            evidence: [{ kind: "user_message", text: `at ${now}` }],
            ops: [{ table: "ledger.rows", ...op }],
          },
          now,
        );
      const w = (await write(later(2_000), { intent: "insert", set: { b: "7" } })).ops[0];
      const row = w.target.row;
      const over = await write(later(3_000), {
        intent: "update",
        row,
        ver: w.ver,
        set: { b: "8" },
      });
      const back = await write(later(4_000), {
        row,
        ver: over.ops[0].ver,
        revert: { undo: over.seq },
      });
      await write(later(5_000), {
        intent: "update",
        row,
        ver: back.ops[0].ver,
        set: { b: "9" },
      });
      const [first, , , last] = (
        await store.read((tx) =>
          tx.query<{ source_id: string }>("SELECT source_id FROM sources ORDER BY seq"),
        )
      ).rows.map((x) => x.source_id);
      const preview = (source: unknown, at: string) =>
        run("deletion_preview", { kind: "privacy", sources: [source] }, at);
      const c = await preview(first, later(60_000));
      expect(c).not.toHaveProperty("cancellable_until");
      const one = (await run("delete", { confirm: c.confirm }, later(61_000))).deletion;
      expect(one).not.toHaveProperty("cancellable_until");
      const limit = { cancellable_until: one.expires_at, cancellable_until_by: one.id };
      const p = await preview(last, later(3_600_000));
      expect(p).toMatchObject(limit);
      const again = await run("deletion_preview", { confirm: p.confirm }, later(3_601_000));
      expect(again).toMatchObject({ ...limit, confirm: p.confirm });
      const done = await run("delete", { confirm: p.confirm }, later(3_602_000));
      expect(done.deletion).toMatchObject({ ...limit, expires_at: graceFrom(later(3_602_000)) });
      // Its receipt again, once the other one is cancelled: as things stand then.
      await run("resolve", { id: one.id, decision: "cancel" }, later(3_603_000));
      const resent = await run("delete", { confirm: p.confirm }, later(3_604_000));
      expect(resent.replayed).toBe(true);
      expect(resent.deletion.id).toBe(done.deletion.id);
      expect(resent.deletion).not.toHaveProperty("cancellable_until");
      expect(resent.deletion).not.toHaveProperty("uncancellable");
    },
    T,
  );

  it(
    "the new preview a preview_outdated carries: with its grace_until, worked out then",
    async () => {
      const w = await run(
        "write",
        {
          sv: 1,
          evidence: [{ kind: "user_message", text: "it was 8" }],
          ops: [{ intent: "insert", table: "ledger.rows", set: { b: "8" } }],
        },
        later(2_000),
      );
      const source = (
        await store.read((tx) => tx.query<{ source_id: string }>("SELECT source_id FROM sources"))
      ).rows[0]?.source_id as string;
      const first = await run(
        "deletion_preview",
        { kind: "privacy", sources: [source] },
        later(60_000),
      );
      // The row changed since the preview: what it lists has changed.
      const op = w.ops[0];
      await run(
        "write",
        {
          sv: 1,
          ops: [
            {
              intent: "update",
              table: "ledger.rows",
              row: op.target.row,
              ver: op.ver,
              set: { c: "x" },
            },
          ],
        },
        later(120_000),
      );
      const t = later(180_000);
      const e = await run("deletion_preview", { confirm: first.confirm }, t).then(
        () => undefined,
        (x: Any) => x,
      );
      expect(e?.code).toBe("preview_outdated");
      expect(e.detail.confirm).not.toBe(first.confirm);
      expect(e.detail.preview.grace_until).toBe(graceFrom(t));
    },
    T,
  );
});

describe("preview_outdated: what it carries, as 04-contract-types §9 and `ErrorDetails` say", () => {
  type Preview = NonNullable<ErrorDetails["preview"]>;
  const HANDLE = ["confirm", "confirm_expires_at"];
  let at = 60_000;
  const next = () => {
    at += 1_000;
    return later(at);
  };
  const add = (b: string, text: string) =>
    run(
      "write",
      {
        sv: 1,
        evidence: [{ kind: "user_message", text }],
        ops: [{ intent: "insert", table: "ledger.rows", set: { b } }],
      },
      next(),
    );
  /** The one source recorded so far. */
  const source = async () =>
    (await store.read((tx) => tx.query<{ source_id: string }>("SELECT source_id FROM sources")))
      .rows[0]?.source_id as string;
  const refused = async (operation: "deletion_preview" | "delete", confirm: string) => {
    const e = await run(operation, { confirm }, next()).then(
      () => undefined,
      (x: Any) => x,
    );
    expect(e?.code).toBe("preview_outdated");
    return e.detail as ErrorDetails;
  };

  it("the types: the handle beside the preview, not in it", () => {
    expectTypeOf<Preview>().not.toHaveProperty("confirm");
    expectTypeOf<Preview>().not.toHaveProperty("confirm_expires_at");
    expectTypeOf<ErrorDetails["confirm"]>().toEqualTypeOf<DeleteConfirm | undefined>();
    expectTypeOf<ErrorDetails["confirm_expires_at"]>().toEqualTypeOf<string | undefined>();
  });

  for (const [kind, mode] of [
    ["privacy", "a server's"],
    ["privacy", "local"],
    ["slot", "a server's"],
    ["slot", "local"],
  ] as const)
    it(
      `${kind}, ${mode} tenant: the new preview without its handle, the new handle beside it, which confirms`,
      async () => {
        local = mode === "local";
        const w = await add("7", "it was 7");
        const slot = (await run("catalog", {}, next())).slots[0].slot_id as string;
        const params =
          kind === "slot" ? { kind, slot_id: slot } : { kind, sources: [await source()] };
        const first = await run("deletion_preview", params, next());
        const op = w.ops[0];
        await run(
          "write",
          {
            sv: 1,
            ops: [
              {
                intent: "update",
                table: "ledger.rows",
                row: op.target.row,
                ver: op.ver,
                set: { c: "x" },
              },
            ],
          },
          next(),
        );
        for (const operation of ["deletion_preview", "delete"] as const) {
          const d = await refused(operation, first.confirm);
          expect(Object.keys(d).sort()).toEqual(["confirm", "confirm_expires_at", "preview"]);
          expect(d.confirm).toMatch(/^dc_/);
          expect(d.confirm).not.toBe(first.confirm);
          expect((d.preview as Any).local_deferred).toBe(local ? true : undefined);
          expect(Date.parse(d.confirm_expires_at as string)).toBeGreaterThan(Date.parse(later(at)));
          // Every other field of a preview's result, and no handle.
          expect(Object.keys(d.preview as object).sort()).toEqual(
            Object.keys(first)
              .filter((k) => !HANDLE.includes(k))
              .sort(),
          );
          if (operation === "delete") {
            const done = await run("delete", { confirm: d.confirm }, next());
            expect(done.deletion.id).toMatch(/^pi_/);
          }
        }
      },
      T,
    );

  it(
    "refused now: preview_refused, the error itself, and none of the three",
    async () => {
      await add("7", "it was 7");
      const params = { kind: "privacy", sources: [await source()] };
      const first = await run("deletion_preview", params, next());
      const second = await run("deletion_preview", params, next());
      await run("delete", { confirm: second.confirm }, next());
      for (const operation of ["deletion_preview", "delete"] as const) {
        const d = await refused(operation, first.confirm);
        expect(Object.keys(d)).toEqual(["preview_refused"]);
        expect(d.preview_refused).toMatchObject({ code: "not_found", reason: "source" });
      }
    },
    T,
  );
});
