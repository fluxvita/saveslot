// The control database's tables taken one step back in place (02-architecture §8 «The control
// database's upgrade»): what is lost, what stays, and that any other format changes nothing. The
// tables themselves are compared with a released version's in the daemon's sample tests.
// Fictional data.

import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TenantStore } from "@fluxvita/saveslot-kernel";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import { downgradePlan, downgradeTables } from "./control-downgrade.ts";
import { AS_CONTROL_FORMAT_6 } from "./control-format.fixture.ts";
import { inOrder, tableFormats } from "./control-table-formats.ts";
import { upgradeTables } from "./control-tables.ts";
import { initExternalLogin } from "./external-identity.ts";
import { initLocalAccounts } from "./local-accounts.ts";
import { initOAuthTables } from "./oauth-store.ts";
import { initControlPlane } from "./server-control-plane.ts";
import { initWebTables } from "./web-sessions.ts";

const T = 120_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-control-downgrade-"));
afterAll(() => rm(root, { recursive: true, force: true }), T);
const open: TenantStore[] = [];
afterEach(async () => {
  for (const s of open.splice(0)) await s.close().catch(() => {});
}, T);
let n = 0;

const TENANT = `tn_${"8".repeat(26)}`;
const FORMATS = inOrder(tableFormats());

async function database(o: { external: boolean }): Promise<TenantStore> {
  const db = await testBackend().open(
    { kind: "pglite", dir: join(root, String(n++)) },
    { create: true },
  );
  open.push(db);
  await initControlPlane(db);
  await initOAuthTables(db);
  if (o.external) {
    await initExternalLogin(db);
    await initWebTables(db);
  } else await initLocalAccounts(db);
  await db.write((tx) =>
    tx.query(
      "INSERT INTO tenants (id, owner, cell, database, state) VALUES ($1, 'u_1', 'c', 'd', 'active')",
      [TENANT],
    ),
  );
  return db;
}

const rows = async (db: TenantStore, sql: string) =>
  (await db.read((tx) => tx.query<Record<string, unknown>>(sql))).rows;

const formats = async (db: TenantStore) =>
  Object.fromEntries(
    (
      await rows(db, "SELECT key, value FROM control_meta WHERE key LIKE '%format' ORDER BY key")
    ).map((r) => [r["key"], r["value"]]),
  );

/** A share somebody opened, two nobody has, a public Artifact, one that is not, and one a restore ended. */
const fill = (db: TenantStore) =>
  db.write((tx) =>
    tx.exec(`
      INSERT INTO artifact_share_index
          (share, user_id, account_name, email, from_name, tenant, artifact, viewer, restore_count, created_at) VALUES
        ('sh_opened', 'u_2', 'lin', 'lin@example.com', 'ow***@example.com', '${TENANT}', 'ar_1', 'vw_1', 0, 'a'),
        ('sh_new', NULL, NULL, 'wei@example.com', NULL, '${TENANT}', 'ar_1', 'vw_2', 0, 'a'),
        ('sh_other', NULL, NULL, 'wei@example.com', NULL, '${TENANT}', 'ar_2', 'vw_2', 0, 'a');
      INSERT INTO artifact_links
          (token_hash, link, tenant, artifact, public_share, public_restore_count, created_at) VALUES
        ('h1', 'l1', '${TENANT}', 'ar_1', 'sh_public', 2, 'a'), ('h2', 'l2', '${TENANT}', 'ar_2', NULL, NULL, 'a'),
        ('h3', 'l3', '${TENANT}', 'ar_3', 'sh_restored', 1, 'a');
      INSERT INTO anchors (tenant, high_water, restore_count, deletion_count) VALUES ('${TENANT}', 7, 2, 3)`),
  );

describe("the control database's tables taken one step back", () => {
  it(
    "loses the shares nobody opened and what is public, keeps the rest; upgraded again, it is as a new one",
    async () => {
      const db = await database({ external: true });
      await fill(db);
      const before = await formats(db);
      const plan = {
        groups: [
          { tables: "control", from: 8, to: 7 },
          { tables: "external", from: 5, to: 4 },
          { tables: "web", from: 2, to: 1 },
        ],
        unopenedShares: 2,
        links: 3,
        publicArtifacts: 1,
      };
      expect(await db.read((tx) => downgradePlan(tx, FORMATS))).toEqual(plan);
      expect(await downgradeTables(db, FORMATS)).toEqual(plan);
      expect(await formats(db)).toEqual({
        ...before,
        format: "7",
        external_format: "4",
        web_format: "1",
      });
      expect(await rows(db, "SELECT * FROM artifact_share_index")).toEqual([
        {
          share: "sh_opened",
          user_id: "u_2",
          account_name: "lin",
          tenant: TENANT,
          artifact: "ar_1",
          viewer: "vw_1",
          restore_count: 0,
          created_at: "a",
        },
      ]);
      // Back already: nothing more to do.
      expect(await downgradeTables(db, FORMATS)).toEqual({
        groups: [],
        unopenedShares: 0,
        links: 0,
        publicArtifacts: 0,
      });
      await upgradeTables(db, FORMATS);
      expect(await formats(db)).toEqual(before);
      expect(await rows(db, "SELECT share, user_id, email FROM artifact_share_index")).toEqual([
        { share: "sh_opened", user_id: "u_2", email: null },
      ]);
      expect(await rows(db, "SELECT * FROM artifact_links")).toEqual([]);
      expect(
        await rows(db, "SELECT high_water::int AS h, restore_count::int AS r FROM anchors"),
      ).toEqual([{ h: 7, r: 2 }]);
    },
    T,
  );

  it(
    "leaves out the groups not made, and those an upgrade did not reach",
    async () => {
      const local = await database({ external: false });
      expect((await downgradeTables(local, FORMATS)).groups.map((g) => g.tables)).toEqual([
        "control",
      ]);
      const half = await database({ external: true });
      await half.write((tx) =>
        tx.exec(`ALTER TABLE web_sessions DROP COLUMN email, DROP COLUMN has_auth_time;
          UPDATE control_meta SET value = '1' WHERE key = 'web_format'`),
      );
      expect((await downgradeTables(half, FORMATS)).groups.map((g) => g.tables)).toEqual([
        "control",
        "external",
      ]);
    },
    T,
  );

  it(
    "refuses any other format of any group, one it does not know, and changes nothing",
    async () => {
      const db = await database({ external: true });
      await fill(db);
      const kept = await rows(db, "SELECT share FROM artifact_share_index ORDER BY share");
      const now = await formats(db);
      const set = (key: string, value: string) =>
        db.write((tx) =>
          tx.query("UPDATE control_meta SET value = $2 WHERE key = $1", [key, value]),
        );
      for (const [key, value, code] of [
        ["web_format", "3", "web_format_mismatch"],
        ["external_format", "3", "external_format_mismatch"],
        ["oauth_format", "5", "oauth_format_mismatch"],
      ] as const) {
        await set(key, value);
        await expect(downgradeTables(db, FORMATS)).rejects.toMatchObject({ code });
        await set(key, now[key] as string);
        expect(await formats(db)).toEqual(now);
      }
      await db.write((tx) =>
        tx.query("INSERT INTO control_meta (key, value) VALUES ('later_format', '1')"),
      );
      await expect(downgradeTables(db, FORMATS)).rejects.toMatchObject({
        code: "unknown_table_group",
      });
      expect(await rows(db, "SELECT share FROM artifact_share_index ORDER BY share")).toEqual(kept);
      const old = await database({ external: false });
      await old.write((tx) => tx.exec(AS_CONTROL_FORMAT_6));
      await expect(downgradeTables(old, FORMATS)).rejects.toMatchObject({
        code: "control_format_mismatch",
      });
      expect((await formats(old))["format"]).toBe("6");
    },
    T,
  );

  it(
    "refuses a database without the control plane's tables: it is not a deployment's",
    async () => {
      const db = await testBackend().open(
        { kind: "pglite", dir: join(root, String(n++)) },
        { create: true },
      );
      open.push(db);
      await expect(downgradeTables(db, FORMATS)).rejects.toMatchObject({
        code: "control_not_initialized",
      });
    },
    T,
  );

  it(
    "in one transaction: a group that cannot be taken back leaves the ones before it as they were",
    async () => {
      const db = await database({ external: true });
      await fill(db);
      const before = await formats(db);
      await db.write((tx) => tx.exec("ALTER TABLE web_sessions DROP COLUMN email"));
      await expect(downgradeTables(db, FORMATS)).rejects.toThrow();
      expect(await formats(db)).toEqual(before);
      expect(await rows(db, "SELECT count(*)::int AS n FROM artifact_links")).toEqual([{ n: 3 }]);
      expect(await rows(db, "SELECT count(*)::int AS n FROM artifact_share_index")).toEqual([
        { n: 3 },
      ]);
    },
    T,
  );
});
