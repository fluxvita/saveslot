// The two names a user fills in (04-contract section 17, `tenants.rename`), in the control database.

import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TenantStore } from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, expect, it } from "vitest";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import type { TenantId, UserId } from "./control-plane.ts";
import { initControlPlane } from "./server-control-plane.ts";
import { renameParams, renameTenant, tenantNames } from "./tenant-names.ts";

const T = 120_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-tenant-names-"));
const TENANT = `tn_${"1".repeat(26)}` as TenantId;
const USER = `u_${"1".repeat(26)}` as UserId;
let db: TenantStore;

beforeAll(async () => {
  db = await testBackend().open({ kind: "pglite", dir: root }, { create: true });
  await initControlPlane(db);
  await db.write((tx) =>
    tx.query(
      "INSERT INTO tenants (id, owner, cell, database, state) VALUES ($1, $2, 'c', 'd', 'active')",
      [TENANT, USER],
    ),
  );
}, T);
afterAll(async () => {
  await db?.close();
  await rm(root, { recursive: true, force: true });
}, T);

const state = (s: string) =>
  db.write((tx) => tx.query("UPDATE tenants SET state = $2 WHERE id = $1", [TENANT, s]));

it("fills in, changes and clears either, the one not given left alone", async () => {
  const to = (p: Record<string, unknown>) => renameTenant(db, TENANT, USER, renameParams(p));
  expect(await tenantNames(db, TENANT, USER)).toEqual({});
  expect(await to({ name: "Home" })).toEqual({ name: "Home" });
  expect(await to({ user_name: "Robin" })).toEqual({ name: "Home", userName: "Robin" });
  expect(await to({ user_name: "Rob", name: null })).toEqual({ userName: "Rob" });
  expect(await to({ user_name: null })).toEqual({});
  expect(await to({ user_name: null })).toEqual({});
});

it("takes a name of up to 64 code points, and refuses what is none", () => {
  expect(renameParams({ name: "😀".repeat(64) })).toEqual({ name: "😀".repeat(64) });
  for (const [params, param, reason] of [
    [{}, "name", "missing"],
    [{ name: "" }, "name", "malformed"],
    [{ name: "x".repeat(65) }, "name", "malformed"],
    [{ name: " x" }, "name", "malformed"],
    [{ name: "a\nb" }, "name", "malformed"],
    [{ user_name: 5 }, "user_name", "malformed"],
    [{ name: "x", other: 1 }, "other", "malformed"],
  ] as const) {
    expect(() => renameParams(params)).toThrow(
      expect.objectContaining({
        code: "invalid_argument",
        detail: expect.objectContaining({ param, reason }),
      }),
    );
  }
});

it("writes nothing while the tenant is being deleted", async () => {
  for (const s of ["deleting", "purging"]) {
    await state(s);
    await expect(renameTenant(db, TENANT, USER, { userName: "x" })).rejects.toMatchObject({
      detail: { reason: "account_disabled" },
    });
  }
  await state("active");
  expect(await tenantNames(db, TENANT, USER)).toEqual({});
});
