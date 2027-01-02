// The server mode's control plane on a real database, on either backend (02-architecture §11
// «The test matrix»; `pnpm test:postgres` runs this file on PostgreSQL): its tables made once, the tenant
// directory and the credentials, and the anchor store — the kernel's conformance cases, and that
// each of its writes commits on its own, whatever a tenant's transaction does. Fictional IDs.

import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TenantStore } from "@fluxvita/saveslot-kernel";
import {
  anchorStoreConformance,
  deletionEntry,
  principalEntry,
} from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  databaseOf,
  POSTGRES_DATABASE_NAME,
  TEST_BACKEND,
  testBackend,
} from "../../test-backend/src/index.fixture.ts";
import { secondConnection } from "../../test-backend/src/second-connection.fixture.ts";
import {
  AS_CONTROL_FORMAT_1,
  AS_CONTROL_FORMAT_3,
  AS_CONTROL_FORMAT_5,
  AS_CONTROL_FORMAT_6,
  AS_CONTROL_FORMAT_7,
} from "./control-format.fixture.ts";
import {
  type ControlUpgradeEvent,
  TableFormatError,
  upgradeTableGroup,
  upgradeTables,
} from "./control-tables.ts";
import {
  CONTROL_FORMAT,
  CONTROL_TABLES,
  ControlPlaneError,
  DATABASE_NAME,
  INIT_LOCK,
  initControlPlane,
  openControlPlane,
  raiseServerGeneration,
  type ServerControlPlane,
  serverGeneration,
} from "./server-control-plane.ts";

const T = 120_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-server-control-"));
// Removing a directory holding a PGlite data directory can pass the default 10 s hook time under load.
afterAll(() => rm(root, { recursive: true, force: true }), T);

const TENANT = `tn_${"8".repeat(26)}` as const;
const USER = `u_${"1".repeat(26)}` as const;
const CI = `ci_${"5".repeat(26)}` as const;
const HASH = "a".repeat(64);

let n = 0;
const open: TenantStore[] = [];
afterEach(async () => {
  for (const s of open.splice(0)) await s.close().catch(() => {});
}, T);

/** A database of its own, closed after the test: the test backend's storage for a directory. */
async function database(dir = join(root, String(n++))): Promise<{ db: TenantStore; dir: string }> {
  const db = await testBackend().open({ kind: "pglite", dir }, { create: true });
  open.push(db);
  return { db, dir };
}

// One control database for the file, its tables made once and emptied before each use: opening a
// PGlite database takes about a second, emptying four tables milliseconds.
const sharedDir = join(root, "control");
let shared: TenantStore;
let sharedCp: ServerControlPlane;
beforeAll(async () => {
  shared = await testBackend().open({ kind: "pglite", dir: sharedDir }, { create: true });
  sharedCp = await initControlPlane(shared);
}, T);
afterAll(async () => {
  await shared?.close();
}, T);

/** The file's control plane, with nothing in it. */
async function controlPlane(): Promise<{ cp: ServerControlPlane; db: TenantStore }> {
  await shared.write((tx) =>
    tx.exec(
      "DELETE FROM credentials; DELETE FROM tenants; DELETE FROM anchor_deletions; DELETE FROM anchor_principals; DELETE FROM anchors",
    ),
  );
  return { cp: sharedCp, db: shared };
}

describe("initControlPlane", () => {
  it(
    "makes the tables once; run again, it checks the format and changes nothing",
    async () => {
      const { db } = await database();
      await initControlPlane(db);
      await db.write((tx) =>
        tx.query(
          "INSERT INTO tenants (id, owner, cell, database, state) VALUES ($1, $2, 'a', 'db1', 'active')",
          [TENANT, USER],
        ),
      );
      await initControlPlane(db);
      const r = await db.read((tx) =>
        tx.query<{ n: number }>("SELECT count(*)::int AS n FROM tenants"),
      );
      expect(Number(r.rows[0]?.n)).toBe(1);
      const f = await db.read((tx) =>
        tx.query<{ value: string }>("SELECT value FROM control_meta WHERE key = 'format'"),
      );
      expect(f.rows[0]?.value).toBe(String(CONTROL_FORMAT));
    },
    T,
  );

  it(
    "refuses a control database of another format, and so does opening one",
    async () => {
      const { db } = await database();
      await initControlPlane(db);
      await db.write((tx) =>
        tx.query("UPDATE control_meta SET value = $1 WHERE key = 'format'", [
          String(CONTROL_FORMAT + 1),
        ]),
      );
      await expect(initControlPlane(db)).rejects.toMatchObject({
        name: TableFormatError.name,
        code: "control_format_mismatch",
        tables: "control",
      });
      await expect(openControlPlane(db)).rejects.toMatchObject({
        code: "control_format_mismatch",
      });
    },
    T,
  );

  it(
    "opens a control plane only over a control database made, and makes nothing itself",
    async () => {
      const { db } = await database();
      await expect(openControlPlane(db)).rejects.toMatchObject({
        code: "control_not_initialized",
      });
      await initControlPlane(db);
      const cp = await openControlPlane(db);
      expect(await cp.tenant(TENANT)).toBeUndefined();
    },
    T,
  );
});

/** Turns a control database of this version back into format 1, as 0.1.0 made it. */
async function asFormat1(db: TenantStore): Promise<void> {
  await db.write((tx) => tx.exec(AS_CONTROL_FORMAT_1));
}

const formatIn = async (db: TenantStore): Promise<string | undefined> =>
  (
    await db.read((tx) =>
      tx.query<{ value: string }>("SELECT value FROM control_meta WHERE key = 'format'"),
    )
  ).rows[0]?.value;

const hasHolder = async (db: TenantStore): Promise<boolean> =>
  (
    await db.read((tx) =>
      tx.query(
        "SELECT 1 FROM information_schema.columns WHERE table_name = 'tenants' AND column_name = 'import_holder'",
      ),
    )
  ).rows.length === 1;

// The server generation (02-architecture §7 «Break of the control database»): a row of control_meta, from 0, raised by
// one each time the "server is running" lock is taken alone; a server that reconnects after a break
// compares it with the one it kept.
describe("the server generation", () => {
  it(
    "starts at 0 in a control database made, and each raise adds one",
    async () => {
      const { db } = await database();
      await initControlPlane(db);
      expect(await serverGeneration(db)).toBe(0n);
      expect(await raiseServerGeneration(db)).toBe(1n);
      expect(await raiseServerGeneration(db)).toBe(2n);
      expect(await serverGeneration(db)).toBe(2n);
    },
    T,
  );

  it(
    "is 0 in a control database upgraded from format 3, by the step 3 -> 4",
    async () => {
      const { db } = await database();
      await initControlPlane(db);
      await db.write((tx) => tx.exec(AS_CONTROL_FORMAT_3));
      const told: ControlUpgradeEvent[] = [];
      await upgradeTables(db, [CONTROL_TABLES], { onEvent: (e) => told.push(e) });
      expect(told).toContainEqual({
        event: "control_upgrade_step",
        tables: "control",
        step: "3->4",
      });
      expect(await formatIn(db)).toBe(String(CONTROL_FORMAT));
      expect(await serverGeneration(db)).toBe(0n);
      expect(await raiseServerGeneration(db)).toBe(1n);
    },
    T,
  );
});

describe("the control database's upgrade (02-architecture §8 «The control database's upgrade»)", () => {
  it(
    "format 1 is refused as to be upgraded first, unless upgrading; upgraded, its rows are kept and it is this version's format",
    async () => {
      const { db } = await database();
      await initControlPlane(db);
      await db.write((tx) =>
        tx.query(
          "INSERT INTO tenants (id, owner, cell, database, state) VALUES ($1, $2, 'a', 'db1', 'active')",
          [TENANT, USER],
        ),
      );
      await asFormat1(db);
      await expect(initControlPlane(db)).rejects.toMatchObject({ code: "control_format_old" });
      await expect(openControlPlane(db)).rejects.toMatchObject({ code: "control_format_old" });
      expect(await formatIn(db)).toBe("1");
      const told: ControlUpgradeEvent[] = [];
      await upgradeTables(db, [CONTROL_TABLES], { onEvent: (e) => told.push(e) });
      const cp = await initControlPlane(db);
      expect(told).toEqual([
        { event: "control_upgrading", tables: "control", from: 1, to: 8 },
        { event: "control_upgrade_step", tables: "control", step: "1->2" },
        { event: "control_upgrade_step", tables: "control", step: "2->3" },
        { event: "control_upgrade_step", tables: "control", step: "3->4" },
        { event: "control_upgrade_step", tables: "control", step: "4->5" },
        { event: "control_upgrade_step", tables: "control", step: "5->6" },
        { event: "control_upgrade_step", tables: "control", step: "6->7" },
        { event: "control_upgrade_step", tables: "control", step: "7->8" },
        { event: "control_upgraded", tables: "control", from: 1, to: 8 },
      ]);
      expect(await formatIn(db)).toBe(String(CONTROL_FORMAT));
      expect(await hasHolder(db)).toBe(true);
      expect((await cp.tenant(TENANT))?.owner).toBe(USER);
      // Nothing to do the second time: nothing told.
      told.length = 0;
      await upgradeTables(db, [CONTROL_TABLES], { onEvent: (e) => told.push(e) });
      expect(told).toEqual([]);
      await openControlPlane(db);
    },
    T,
  );

  it(
    "a step that fails: control_upgrade_failed with the step and the SQLSTATE, the format left as it was; a format it does not take is refused",
    async () => {
      const { db } = await database();
      await initControlPlane(db);
      // Format 1 recorded, the column there already: the step's statement fails (42701).
      await db.write((tx) => tx.query("UPDATE control_meta SET value = '1' WHERE key = 'format'"));
      const e = await upgradeTableGroup(db, CONTROL_TABLES).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(TableFormatError);
      expect(e).toMatchObject({ code: "control_upgrade_failed", tables: "control", step: "1->2" });
      if (TEST_BACKEND === "postgres") expect(e).toMatchObject({ sqlState: "42701" });
      expect((e as Error).message).not.toContain("import_holder");
      expect(await formatIn(db)).toBe("1");
      // Newer than this version's, or not a number: refused, left as it is.
      for (const v of [String(CONTROL_FORMAT + 1), "0", "x"]) {
        await db.write((tx) =>
          tx.query("UPDATE control_meta SET value = $1 WHERE key = 'format'", [v]),
        );
        await expect(upgradeTables(db, [CONTROL_TABLES])).rejects.toMatchObject({
          code: "control_format_mismatch",
        });
        expect(await formatIn(db)).toBe(v);
        await expect(initControlPlane(db)).rejects.toMatchObject({
          code: "control_format_mismatch",
        });
      }
    },
    T,
  );
});

describe("the tenant directory", () => {
  it(
    "gives a tenant by its ID and by its owner, its storage a database of a cell",
    async () => {
      const { cp, db } = await controlPlane();
      await db.write((tx) =>
        tx.query(
          "INSERT INTO tenants (id, owner, cell, database, state) VALUES ($1, $2, 'cell_a', 'tdb_1', 'creating')",
          [TENANT, USER],
        ),
      );
      const entry = {
        id: TENANT,
        owner: USER,
        ref: { kind: "postgres", cell: "cell_a", database: "tdb_1" },
        state: "creating",
      };
      expect(await cp.tenant(TENANT)).toEqual(entry);
      expect(await cp.tenantOf(USER)).toEqual(entry);
      expect(await cp.tenant(`tn_${"9".repeat(26)}` as const)).toBeUndefined();
      expect(await cp.tenantOf(`u_${"2".repeat(26)}` as const)).toBeUndefined();
    },
    T,
  );
});

describe("credentials", () => {
  it(
    "are recorded and found by hash, with an expiry and a grant when they have them, and removed by principal",
    async () => {
      const { cp, db } = await controlPlane();
      await db.write((tx) =>
        tx.query(
          "INSERT INTO tenants (id, owner, cell, database, state) VALUES ($1, $2, 'a', 'db1', 'active')",
          [TENANT, USER],
        ),
      );
      const session = {
        hash: HASH,
        kind: "session",
        principal: USER,
        tenant: TENANT,
        expiresAt: "2026-12-01T00:00:00.000Z",
      } as const;
      const connection = {
        hash: "b".repeat(64),
        kind: "connection",
        principal: CI,
        tenant: TENANT,
        expiresAt: "2026-11-21T00:00:00.000Z",
        grant: "g_1",
      } as const;
      await cp.putCredential(session);
      await cp.putCredential(connection);
      expect(await cp.credential(HASH)).toEqual(session);
      expect(await cp.credential("b".repeat(64))).toEqual(connection);
      expect(await cp.credential("c".repeat(64))).toBeUndefined();
      expect(await cp.removeCredentials(TENANT, new Set([CI]))).toBe(1);
      expect(await cp.removeCredentials(TENANT, new Set())).toBe(0);
      expect(await cp.credential("b".repeat(64))).toBeUndefined();
      expect(await cp.credential(HASH)).toEqual(session);
    },
    T,
  );

  it(
    "are refused for a tenant the directory does not have",
    async () => {
      const { cp } = await controlPlane();
      await expect(
        cp.putCredential({ hash: HASH, kind: "connection", principal: CI, tenant: TENANT }),
      ).rejects.toMatchObject({ name: ControlPlaneError.name, code: "unknown_tenant" });
      expect(await cp.credential(HASH)).toBeUndefined();
    },
    T,
  );

  it(
    "are refused not of their form, or with a hash already there, and nothing is stored",
    async () => {
      const { cp, db } = await controlPlane();
      await db.write((tx) =>
        tx.query(
          "INSERT INTO tenants (id, owner, cell, database, state) VALUES ($1, $2, 'a', 'db1', 'active')",
          [TENANT, USER],
        ),
      );
      const c = { hash: HASH, kind: "connection", principal: CI, tenant: TENANT } as const;
      for (const bad of [
        { ...c, hash: HASH.toUpperCase() },
        { ...c, hash: `${HASH}0` },
        { ...c, expiresAt: "never" },
        { ...c, expiresAt: "2026-12-01T00:00:00Z" },
        { ...c, expiresAt: "2026-02-30T00:00:00.000Z" },
      ]) {
        await expect(cp.putCredential(bad)).rejects.toMatchObject({ code: "invalid_credential" });
      }
      expect(await cp.credential(HASH)).toBeUndefined();
      await cp.putCredential(c);
      await expect(
        cp.putCredential({ ...c, principal: `ci_${"6".repeat(26)}` }),
      ).rejects.toMatchObject({ code: "already_exists" });
      expect(await cp.credential(HASH)).toEqual(c);
    },
    T,
  );

  it(
    "are removed in their tenant only, a principal's ID being in two tenants' logs",
    async () => {
      const { cp, db } = await controlPlane();
      const OTHER_TENANT = `tn_${"9".repeat(26)}` as const;
      await db.write((tx) =>
        tx.exec(`INSERT INTO tenants (id, owner, cell, database, state) VALUES
          ('${TENANT}', '${USER}', 'a', 'db1', 'active'),
          ('${OTHER_TENANT}', 'u_${"2".repeat(26)}', 'a', 'db2', 'active')`),
      );
      await cp.putCredential({
        hash: "a".repeat(64),
        kind: "connection",
        principal: CI,
        tenant: TENANT,
      });
      await cp.putCredential({
        hash: "b".repeat(64),
        kind: "connection",
        principal: CI,
        tenant: OTHER_TENANT,
      });
      expect(await cp.removeCredentials(OTHER_TENANT, new Set([CI]))).toBe(1);
      expect(await cp.credential("a".repeat(64))).toBeDefined();
      expect(await cp.credential("b".repeat(64))).toBeUndefined();
    },
    T,
  );

  it(
    "are removed by kind when asked: a user's sessions, not the connections recorded for it",
    async () => {
      const { cp, db } = await controlPlane();
      await db.write((tx) =>
        tx.query(
          "INSERT INTO tenants (id, owner, cell, database, state) VALUES ($1, $2, 'a', 'db1', 'active')",
          [TENANT, USER],
        ),
      );
      await cp.putCredential({
        hash: "a".repeat(64),
        kind: "session",
        principal: USER,
        tenant: TENANT,
      });
      await cp.putCredential({
        hash: "b".repeat(64),
        kind: "connection",
        principal: USER,
        tenant: TENANT,
      });
      expect(await cp.removeCredentials(TENANT, new Set([USER]), { kind: "session" })).toBe(1);
      expect(await cp.credential("a".repeat(64))).toBeUndefined();
      expect(await cp.credential("b".repeat(64))).toBeDefined();
    },
    T,
  );
});

describe("the tenant directory's databases", () => {
  it(
    "are one tenant's in a cell; the same name in another cell is another database",
    async () => {
      const { db } = await controlPlane();
      await db.write((tx) =>
        tx.exec(`INSERT INTO tenants (id, owner, cell, database, state) VALUES
          ('tn_${"1".repeat(26)}', 'u_${"1".repeat(26)}', 'cell_a', 'tdb', 'active'),
          ('tn_${"2".repeat(26)}', 'u_${"2".repeat(26)}', 'cell_b', 'tdb', 'active')`),
      );
      await expect(
        db.write((tx) =>
          tx.exec(`INSERT INTO tenants (id, owner, cell, database, state) VALUES
            ('tn_${"3".repeat(26)}', 'u_${"3".repeat(26)}', 'cell_a', 'tdb', 'active')`),
        ),
      ).rejects.toBeDefined();
    },
    T,
  );
});

describe("the tenant directory's states", () => {
  const ref = (database: string) => ({ kind: "postgres", cell: "cell_a", database }) as const;
  const OTHER = `u_${"2".repeat(26)}` as const;
  const ID2 = `tn_${"9".repeat(26)}` as const;

  it(
    "registers a tenant as creating, and gives an owner's tenant as it is when it has one",
    async () => {
      const { cp } = await controlPlane();
      const e = await cp.registerTenant({ id: TENANT, owner: USER, ref: ref("tdb_1") });
      expect(e).toEqual({ id: TENANT, owner: USER, ref: ref("tdb_1"), state: "creating" });
      expect(await cp.registerTenant({ id: ID2, owner: USER, ref: ref("tdb_2") })).toEqual(e);
      expect(await cp.tenant(ID2)).toBeUndefined();
    },
    T,
  );

  it(
    "refuses another owner's tenant ID, or a database of the same cell; takes the name in another cell",
    async () => {
      const { cp } = await controlPlane();
      await cp.registerTenant({ id: TENANT, owner: USER, ref: ref("tdb_1") });
      await expect(
        cp.registerTenant({ id: TENANT, owner: OTHER, ref: ref("tdb_2") }),
      ).rejects.toMatchObject({ name: ControlPlaneError.name, code: "tenant_taken" });
      await expect(
        cp.registerTenant({ id: ID2, owner: OTHER, ref: ref("tdb_1") }),
      ).rejects.toMatchObject({ code: "tenant_taken" });
      expect(await cp.tenantOf(OTHER)).toBeUndefined();
      const elsewhere = { kind: "postgres", cell: "cell_b", database: "tdb_1" } as const;
      expect(await cp.registerTenant({ id: ID2, owner: OTHER, ref: elsewhere })).toMatchObject({
        id: ID2,
        ref: elsewhere,
      });
    },
    T,
  );

  it(
    "activates a tenant, again without error; refuses a tenant not there",
    async () => {
      const { cp } = await controlPlane();
      await cp.registerTenant({ id: TENANT, owner: USER, ref: ref("tdb_1") });
      await cp.activateTenant(TENANT);
      await cp.activateTenant(TENANT);
      expect((await cp.tenant(TENANT))?.state).toBe("active");
      await expect(cp.activateTenant(ID2)).rejects.toMatchObject({ code: "unknown_tenant" });
    },
    T,
  );

  it(
    "forgets the staging database only while the directory still names it",
    async () => {
      const { cp } = await controlPlane();
      await cp.registerTenant({ id: TENANT, owner: USER, ref: ref("tdb_1") });
      await cp.setStaging(TENANT, "tdb_staging");
      // Another database named: the record is left as it is.
      await cp.forgetStaging(TENANT, "tdb_other");
      expect((await cp.tenant(TENANT))?.staging).toBe("tdb_staging");
      await cp.forgetStaging(TENANT, "tdb_staging");
      expect((await cp.tenant(TENANT))?.staging).toBeUndefined();
    },
    T,
  );

  it(
    "swaps the staging database in, in one step, and records the one it replaced as staging",
    async () => {
      const { cp, db } = await controlPlane();
      await cp.registerTenant({ id: TENANT, owner: USER, ref: ref("tdb_1") });
      await cp.setStaging(TENANT, "tdb_staging");
      await cp.swapInStaging(TENANT);
      expect((await cp.tenant(TENANT))?.ref).toEqual(ref("tdb_staging"));
      const r = await db.read((tx) =>
        tx.query<{ s: string | null }>("SELECT staging_database AS s FROM tenants WHERE id = $1", [
          TENANT,
        ]),
      );
      expect(r.rows[0]?.s).toBe("tdb_1");
    },
    T,
  );

  it(
    "refuses a swap with no staging database, and leaves the tenant as it was",
    async () => {
      const { cp } = await controlPlane();
      await cp.registerTenant({ id: TENANT, owner: USER, ref: ref("tdb_1") });
      await expect(cp.swapInStaging(TENANT)).rejects.toMatchObject({ code: "no_staging" });
      await cp.setStaging(TENANT, "tdb_staging");
      await cp.setStaging(TENANT, null);
      await expect(cp.swapInStaging(TENANT)).rejects.toMatchObject({ code: "no_staging" });
      expect((await cp.tenant(TENANT))?.ref).toEqual(ref("tdb_1"));
      await expect(cp.swapInStaging(ID2)).rejects.toMatchObject({ code: "unknown_tenant" });
      await expect(cp.setStaging(ID2, "x")).rejects.toMatchObject({ code: "unknown_tenant" });
    },
    T,
  );
});

describe("the tenant directory's database names", () => {
  it("are checked by the same shape as the PostgreSQL backend's", () => {
    expect(DATABASE_NAME.source).toBe(POSTGRES_DATABASE_NAME.source);
    expect(DATABASE_NAME.flags).toBe(POSTGRES_DATABASE_NAME.flags);
  });

  const ref = (database: string, cell = "cell_a") =>
    ({ kind: "postgres", cell, database }) as const;
  const OTHER = `u_${"2".repeat(26)}` as const;
  const THIRD = `u_${"3".repeat(26)}` as const;
  const ID2 = `tn_${"9".repeat(26)}` as const;
  const ID3 = `tn_${"7".repeat(26)}` as const;
  const staging = async (db: TenantStore, id: string) =>
    (
      await db.read((tx) =>
        tx.query<{ s: string | null }>("SELECT staging_database AS s FROM tenants WHERE id = $1", [
          id,
        ]),
      )
    ).rows[0]?.s;

  it(
    "refuses one not of a database's shape, the server's own, or a scratch database's, registered or as staging",
    async () => {
      const { cp, db } = await controlPlane();
      await cp.registerTenant({ id: TENANT, owner: USER, ref: ref("tdb_1") });
      for (const bad of [
        "postgres",
        "template0",
        "template1",
        'a"; DROP DATABASE x; --',
        "",
        "Tdb",
        "1db",
        "a".repeat(64),
        "tn_00000000000000000000000001_reconcile",
        "tdb_reconcile",
      ]) {
        await expect(
          cp.registerTenant({ id: ID2, owner: OTHER, ref: ref(bad) }),
          bad,
        ).rejects.toMatchObject({ name: ControlPlaneError.name, code: "invalid_database" });
        await expect(cp.setStaging(TENANT, bad), bad).rejects.toMatchObject({
          code: "invalid_database",
        });
      }
      expect(await cp.tenantOf(OTHER)).toBeUndefined();
      expect(await staging(db, TENANT)).toBeNull();
    },
    T,
  );

  it(
    "refuses as staging a database a tenant of the cell has, or another's staging; takes it in another cell",
    async () => {
      const { cp, db } = await controlPlane();
      await cp.registerTenant({ id: TENANT, owner: USER, ref: ref("tdb_a") });
      await cp.registerTenant({ id: ID2, owner: OTHER, ref: ref("tdb_b") });
      await cp.registerTenant({ id: ID3, owner: THIRD, ref: ref("tdb_c", "cell_b") });
      await expect(cp.setStaging(TENANT, "tdb_b")).rejects.toMatchObject({ code: "tenant_taken" });
      await expect(cp.setStaging(TENANT, "tdb_a")).rejects.toMatchObject({ code: "tenant_taken" });
      await cp.setStaging(ID2, "tdb_s");
      await expect(cp.setStaging(TENANT, "tdb_s")).rejects.toMatchObject({ code: "tenant_taken" });
      expect(await staging(db, TENANT)).toBeNull();
      await cp.setStaging(ID3, "tdb_b");
      await cp.setStaging(ID3, "tdb_s");
      expect(await staging(db, ID3)).toBe("tdb_s");
    },
    T,
  );

  it(
    "refuses to register a database another tenant of the cell has as staging",
    async () => {
      const { cp } = await controlPlane();
      await cp.registerTenant({ id: TENANT, owner: USER, ref: ref("tdb_a") });
      await cp.setStaging(TENANT, "tdb_s");
      await expect(
        cp.registerTenant({ id: ID2, owner: OTHER, ref: ref("tdb_s") }),
      ).rejects.toMatchObject({ code: "tenant_taken" });
      expect(await cp.tenantOf(OTHER)).toBeUndefined();
      expect(
        await cp.registerTenant({ id: ID2, owner: OTHER, ref: ref("tdb_s", "cell_b") }),
      ).toMatchObject({ id: ID2 });
    },
    T,
  );

  it(
    "a swap that would take another tenant's database is refused as taken, and changes neither",
    async () => {
      const { cp, db } = await controlPlane();
      await cp.registerTenant({ id: TENANT, owner: USER, ref: ref("tdb_a") });
      await cp.registerTenant({ id: ID2, owner: OTHER, ref: ref("tdb_b") });
      // Only by hand now that setStaging refuses it: the directory as a bug could leave it.
      await db.write((tx) =>
        tx.query("UPDATE tenants SET staging_database = 'tdb_b' WHERE id = $1", [TENANT]),
      );
      await expect(cp.swapInStaging(TENANT)).rejects.toMatchObject({
        name: ControlPlaneError.name,
        code: "tenant_taken",
      });
      expect((await cp.tenant(TENANT))?.ref).toEqual(ref("tdb_a"));
      expect((await cp.tenant(ID2))?.ref).toEqual(ref("tdb_b"));
    },
    T,
  );
});

anchorStoreConformance("server control plane", async () => {
  const { cp } = await controlPlane();
  return {
    store: cp.anchors,
    // The database closed and opened again: what was written is on disk, not in a connection. The
    // file goes on with the new one.
    reopen: async () => {
      await shared.close();
      shared = await testBackend().open({ kind: "pglite", dir: sharedDir }, {});
      sharedCp = await openControlPlane(shared);
      return sharedCp.anchors;
    },
  };
});

describe("the anchor store's writes are the control database's own", () => {
  it.each<[string, Record<string, unknown>[], string]>([
    [
      "an entry with an unknown key and a bad value: newer",
      [{ ...deletionEntry(1), state: "secret", closes: ["pi_secret"] }],
      "too_new",
    ],
    [
      "a damaged entry before a newer one: newer",
      [
        { ...deletionEntry(1), state: "secret" },
        { ...deletionEntry(2), kind: "evidence" },
      ],
      "too_new",
    ],
    ["an entry whose kind is not a name: damage", [{ ...deletionEntry(1), kind: 7 }], "corrupt"],
  ])(
    "%s",
    async (_, entries, code) => {
      const { cp, db } = await controlPlane();
      await cp.anchors.putDeletion(TENANT, deletionEntry(1));
      await cp.anchors.putDeletion(TENANT, deletionEntry(2));
      await db.write(async (tx) => {
        await tx.query("DELETE FROM anchor_deletions WHERE tenant = $1", [TENANT]);
        for (const [i, e] of entries.entries())
          await tx.query(
            "INSERT INTO anchor_deletions (tenant, position, entry) VALUES ($1, $2, $3)",
            [TENANT, i, JSON.stringify(e)],
          );
      });
      await expect(cp.anchors.read(TENANT)).rejects.toMatchObject({
        name: "AnchorStoreError",
        code,
      });
    },
    T,
  );

  it.each([
    ["a kind this version does not know", { kind: "evidence", slot_id: "sl_secret" }, "kind"],
    ["a key this version does not know", { closes: ["pi_secret"] }, "an unknown key"],
  ])(
    "an entry with %s, written by a newer release: refused as newer (too_new), never as damage, the entry kept (02-architecture §8)",
    async (_, extra, what) => {
      const { cp, db } = await controlPlane();
      await cp.anchors.putDeletion(TENANT, deletionEntry(1));
      await db.write((tx) =>
        tx.query("UPDATE anchor_deletions SET entry = $1 WHERE tenant = $2", [
          JSON.stringify({ ...deletionEntry(1), ...extra }),
          TENANT,
        ]),
      );
      const e = await cp.anchors.read(TENANT).then(
        () => undefined,
        (x: unknown) => x,
      );
      expect(e).toMatchObject({ name: "AnchorStoreError", code: "too_new" });
      expect((e as Error).message).toBe(
        `control anchor store: a tenant's anchor: deletions[0]: ${what}: written by a newer SaveSlot`,
      );
      await expect(cp.anchors.advanceHighWater(TENANT, 9)).rejects.toMatchObject({
        code: "too_new",
      });
      const rows = await db.read((tx) =>
        tx.query<{ entry: string }>("SELECT entry FROM anchor_deletions"),
      );
      expect(rows.rows.map((r) => JSON.parse(r.entry))).toEqual([
        { ...deletionEntry(1), ...extra },
      ]);
    },
    T,
  );

  it(
    "a deletion entry written inside a tenant transaction is there before that commits, and stays when it rolls back",
    async () => {
      const { cp } = await controlPlane();
      const tenant = (await database()).db;
      await tenant.write((tx) => tx.exec("CREATE TABLE confirmed (n integer)"));
      const entry = deletionEntry(1, { state: "intent" });
      await expect(
        tenant.write(async (tx) => {
          await tx.query("INSERT INTO confirmed (n) VALUES (1)");
          await cp.anchors.putDeletion(TENANT, entry);
          // Seen through the control database while the tenant transaction is still open.
          expect((await cp.anchors.read(TENANT)).deletions).toEqual([entry]);
          throw new Error("the tenant transaction rolls back");
        }),
      ).rejects.toThrow("the tenant transaction rolls back");
      expect((await cp.anchors.read(TENANT)).deletions).toEqual([entry]);
      const rows = await tenant.read((tx) => tx.query("SELECT n FROM confirmed"));
      expect(rows.rows).toEqual([]);
    },
    T,
  );

  it(
    "a write that fails leaves the anchor as it was",
    async () => {
      const { cp } = await controlPlane();
      await cp.anchors.putDeletion(TENANT, deletionEntry(1));
      await cp.anchors.putPrincipals(TENANT, [principalEntry(1)]);
      await cp.anchors.advanceHighWater(TENANT, 5);
      await expect(cp.anchors.endRestore(TENANT, "rs_1", 9)).rejects.toMatchObject({
        code: "not_in_progress",
      });
      expect(await cp.anchors.read(TENANT)).toEqual({
        deletions: [deletionEntry(1)],
        principals: [principalEntry(1)],
        highWater: 5,
        restoreCount: 0,
      });
    },
    T,
  );
});

// Two connections to one control database (two processes, or two cells sharing it): the row lock
// is what keeps their writes of one tenant apart. One connection runs one transaction at a time,
// so this needs two; PGlite has one connection to a database, so the case runs on PostgreSQL only.
describe.runIf(TEST_BACKEND === "postgres")("two connections to one control database", () => {
  it(
    "initializing after waiting for another's initialization finds its tables, though this connection had found none before",
    async () => {
      const { dir } = await database();
      const [waiter, other] = await Promise.all([secondConnection(dir), secondConnection(dir)]);
      let init: Promise<ServerControlPlane> | undefined;
      try {
        // This connection looks first and finds no tables.
        await expect(openControlPlane(waiter)).rejects.toMatchObject({
          code: "control_not_initialized",
        });
        await other.write(async (tx) => {
          await tx.query("SELECT pg_advisory_xact_lock($1)", [INIT_LOCK]);
          init = initControlPlane(waiter);
          // An initialization that fails or ends before it waits ends this with what it did.
          await Promise.race([
            (async () => {
              for (let i = 0; i < 600; i++) {
                const r = await tx.query<{ n: number }>(
                  `SELECT count(*)::int4 AS n FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
                   WHERE l.locktype = 'advisory' AND NOT l.granted AND a.datname = $1`,
                  [databaseOf(dir)],
                );
                if (r.rows[0]?.n === 1) return;
                await new Promise((r) => setTimeout(r, 10));
              }
              throw new Error("the initialization never waited for the lock");
            })(),
            init.then(() => {
              throw new Error("the initialization ended without waiting for the lock");
            }),
          ]);
          // `control_meta` and its format only, all the initialization checks for: a commit of
          // the whole DDL appears to make PostgreSQL reset the waiting connection's catalog caches.
          await tx.exec("CREATE TABLE control_meta (key text PRIMARY KEY, value text NOT NULL)");
          await tx.query("INSERT INTO control_meta (key, value) VALUES ('format', $1)", [
            String(CONTROL_FORMAT),
          ]);
        });
        await init;
      } finally {
        await other.close();
        await init?.catch(() => {});
        await waiter.close();
      }
    },
    T,
  );

  it(
    "upgrading format 1 at the same time: each step once, both succeed",
    async () => {
      for (let round = 0; round < 5; round++) {
        const { db, dir } = await database();
        await initControlPlane(db);
        await asFormat1(db);
        const [a, b] = await Promise.all([secondConnection(dir), secondConnection(dir)]);
        try {
          // A step done twice would fail: its column is there after the first.
          const results = await Promise.allSettled([
            upgradeTables(a, [CONTROL_TABLES]).then(() => initControlPlane(a)),
            upgradeTables(b, [CONTROL_TABLES]).then(() => initControlPlane(b)),
          ]);
          expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
          expect(await formatIn(db)).toBe(String(CONTROL_FORMAT));
        } finally {
          await a.close();
          await b.close();
        }
      }
    },
    T,
  );

  it(
    "initializing an empty one at the same time take turns, and both succeed",
    async () => {
      for (let round = 0; round < 5; round++) {
        const { dir } = await database();
        const [a, b] = await Promise.all([secondConnection(dir), secondConnection(dir)]);
        try {
          const results = await Promise.allSettled([initControlPlane(a), initControlPlane(b)]);
          expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
        } finally {
          await a.close();
          await b.close();
        }
      }
    },
    T,
  );

  it(
    "writing a tenant's first entries at the same time keep every entry",
    async () => {
      const { db, dir } = await database();
      await initControlPlane(db);
      const [a, b] = await Promise.all([secondConnection(dir), secondConnection(dir)]);
      try {
        const one = await openControlPlane(a);
        const two = await openControlPlane(b);
        const N = 20;
        await Promise.all(
          Array.from({ length: N }, (_, i) => [
            one.anchors.putDeletion(TENANT, deletionEntry(i + 1)),
            two.anchors.putDeletion(TENANT, deletionEntry(N + i + 1)),
          ]).flat(),
        );
        const ids = (await one.anchors.read(TENANT)).deletions.map((e) => e.deletion).sort();
        expect(ids).toEqual(
          Array.from({ length: 2 * N }, (_, i) => deletionEntry(i + 1).deletion).sort(),
        );
      } finally {
        await a.close();
        await b.close();
      }
    },
    T,
  );

  it(
    "each of 20 tenants never written gets both of two first writes made at the same time",
    async () => {
      const { db, dir } = await database();
      await initControlPlane(db);
      const [a, b] = await Promise.all([secondConnection(dir), secondConnection(dir)]);
      try {
        const one = await openControlPlane(a);
        const two = await openControlPlane(b);
        const tenants = Array.from({ length: 20 }, (_, i) => `tn_${String(i).padStart(26, "0")}`);
        await Promise.all(
          tenants.flatMap((t) => [
            one.anchors.putDeletion(t, deletionEntry(1)),
            two.anchors.putDeletion(t, deletionEntry(2)),
          ]),
        );
        for (const t of tenants) {
          const ids = (await one.anchors.read(t)).deletions.map((e) => e.deletion).sort();
          expect({ t, ids }).toEqual({
            t,
            ids: [deletionEntry(1).deletion, deletionEntry(2).deletion],
          });
        }
      } finally {
        await a.close();
        await b.close();
      }
    },
    T,
  );

  it(
    "a database name registered by one and set as staging by the other at the same time is given to one",
    async () => {
      const ref = (database: string) => ({ kind: "postgres", cell: "cell_a", database }) as const;
      for (let round = 0; round < 10; round++) {
        const { dir } = await database();
        const [a, b] = await Promise.all([secondConnection(dir), secondConnection(dir)]);
        try {
          const cpa = await initControlPlane(a);
          const cpb = await openControlPlane(b);
          await cpa.registerTenant({ id: TENANT, owner: USER, ref: ref("tdb_a") });
          const results = await Promise.allSettled([
            cpa.registerTenant({
              id: `tn_${"9".repeat(26)}`,
              owner: `u_${"2".repeat(26)}`,
              ref: ref("tdb_x"),
            }),
            cpb.setStaging(TENANT, "tdb_x"),
          ]);
          expect(
            results.filter((r) => r.status === "fulfilled"),
            `round ${round}`,
          ).toHaveLength(1);
          const refused = results.find((r) => r.status === "rejected");
          expect(refused?.reason).toMatchObject({ code: "tenant_taken" });
        } finally {
          await a.close();
          await b.close();
        }
      }
    },
    T,
  );
});

describe("tenantsWithDueDeletions", () => {
  it(
    "the tenants with a pending registry entry due by now, by the due-time index; not one due later, cancelled or executed",
    async () => {
      const { cp, db } = await controlPlane();
      const OTHER = `tn_${"7".repeat(26)}` as const;
      const LATER = `tn_${"6".repeat(26)}` as const;
      const DONE = `tn_${"4".repeat(26)}` as const;
      await cp.anchors.putDeletion(TENANT, deletionEntry(1, { dueAt: "2026-11-11T04:00:00.000Z" }));
      await cp.anchors.putDeletion(OTHER, deletionEntry(2, { dueAt: "2026-11-11T05:00:00.000Z" }));
      await cp.anchors.putDeletion(LATER, deletionEntry(3, { dueAt: "2026-11-12T00:00:00.000Z" }));
      await cp.anchors.putDeletion(DONE, deletionEntry(4, { state: "executed" }));
      await cp.anchors.putDeletion(DONE, deletionEntry(5, { state: "cancelled" }));
      expect(await cp.tenantsWithDueDeletions("2026-11-11T03:59:59.999Z")).toEqual([]);
      expect(await cp.tenantsWithDueDeletions("2026-11-11T04:00:00.000Z")).toEqual([TENANT]);
      expect(await cp.tenantsWithDueDeletions("2026-11-11T06:00:00.000Z")).toEqual(
        [TENANT, OTHER].sort(),
      );
      // One left `intent`, its confirmation's process gone before the move to `pending`: the scan
      // opens the tenant, and corrects the entry or removes it (03-deletion).
      await cp.anchors.putDeletion(
        LATER,
        deletionEntry(6, { state: "intent", dueAt: "2026-11-11T04:30:00.000Z" }),
      );
      expect(await cp.tenantsWithDueDeletions("2026-11-11T04:29:59.999Z")).toEqual([TENANT]);
      expect(await cp.tenantsWithDueDeletions("2026-11-11T04:30:00.000Z")).toEqual(
        [TENANT, LATER].sort(),
      );
      // A held one counts from its `heldUntil`, not from its due time.
      await cp.anchors.putDeletion(
        TENANT,
        deletionEntry(1, {
          dueAt: "2026-11-11T04:00:00.000Z",
          heldUntil: "2026-11-18T04:00:00.000Z",
        }),
      );
      expect(await cp.tenantsWithDueDeletions("2026-11-11T04:30:00.000Z")).toEqual([LATER]);
      expect(await cp.tenantsWithDueDeletions("2026-11-18T03:59:59.999Z")).not.toContain(TENANT);
      expect(await cp.tenantsWithDueDeletions("2026-11-18T04:00:00.000Z")).toContain(TENANT);
      // A wrong one, far later or no moment of the calendar: at most 7 days after its due time.
      for (const heldUntil of ["9999-12-31T23:59:59.999Z", "2026-13-45T04:00:00.000Z"]) {
        await cp.anchors.putDeletion(
          TENANT,
          deletionEntry(1, { dueAt: "2026-11-11T04:00:00.000Z", heldUntil }),
        );
        expect(await cp.tenantsWithDueDeletions("2026-11-18T03:59:59.999Z")).not.toContain(TENANT);
        expect(await cp.tenantsWithDueDeletions("2026-11-18T04:00:00.000Z")).toContain(TENANT);
      }
      // The index is there, on the pending entries' due time.
      const ix = await db.read((tx) =>
        tx.query<{ indexdef: string }>(
          "SELECT indexdef FROM pg_indexes WHERE indexname = 'anchor_deletions_due'",
        ),
      );
      expect(ix.rows[0]?.indexdef).toMatch(/dueAt/);
      expect(ix.rows[0]?.indexdef).toMatch(/pending/);
    },
    T,
  );

  it(
    "leaves out a tenant frozen by a whole tenant's deletion, and finds it again once withdrawn",
    async () => {
      const { cp, db } = await controlPlane();
      await db.write((tx) =>
        tx.query(
          `INSERT INTO tenants (id, owner, cell, database, state)
             VALUES ($1, 'u_${"3".repeat(26)}', 'a', 'db_frozen', 'active')`,
          [TENANT],
        ),
      );
      await cp.anchors.putDeletion(TENANT, deletionEntry(1, { dueAt: "2026-11-11T04:00:00.000Z" }));
      const at = "2026-11-11T05:00:00.000Z";
      expect(await cp.tenantsWithDueDeletions(at)).toEqual([TENANT]);
      for (const state of ["deleting", "purging"]) {
        await db.write((tx) =>
          tx.query("UPDATE tenants SET state = $2 WHERE id = $1", [TENANT, state]),
        );
        expect(await cp.tenantsWithDueDeletions(at)).toEqual([]);
      }
      for (const state of ["unconfirmed", "active"]) {
        await db.write((tx) =>
          tx.query("UPDATE tenants SET state = $2 WHERE id = $1", [TENANT, state]),
        );
        expect(await cp.tenantsWithDueDeletions(at)).toEqual([TENANT]);
      }
    },
    T,
  );
});

describe("the control database's format 6: the due-time index over `intent` entries too", () => {
  const indexIn = async (db: TenantStore) =>
    (
      await db.read((tx) =>
        tx.query<{ indexdef: string }>(
          "SELECT indexdef FROM pg_indexes WHERE indexname = 'anchor_deletions_due'",
        ),
      )
    ).rows.map((x) => x.indexdef);

  it(
    "upgraded from format 5, the index is the one a new control database has, and serves the scan of either state",
    async () => {
      const { db } = await database();
      const cp = await initControlPlane(db);
      const made = await indexIn(db);
      expect(made).toHaveLength(1);
      expect(made[0]).toMatch(/intent/);
      await cp.anchors.putDeletion(TENANT, deletionEntry(1));
      await db.write((tx) => tx.exec(AS_CONTROL_FORMAT_5));
      expect((await indexIn(db))[0]).not.toMatch(/intent/);
      await upgradeTables(db, [CONTROL_TABLES]);
      expect(await formatIn(db)).toBe(String(CONTROL_FORMAT));
      expect(await indexIn(db)).toEqual(made);
      expect((await cp.anchors.read(TENANT)).deletions).toEqual([deletionEntry(1)]);
      for (const state of ["pending", "intent"]) {
        const plan = await db.write(async (tx) => {
          await tx.exec("SET LOCAL enable_seqscan = off");
          return tx.query<{ "QUERY PLAN": string }>(
            `EXPLAIN SELECT tenant FROM anchor_deletions
             WHERE entry::jsonb ->> 'state' = '${state}' AND (entry::jsonb ->> 'dueAt') <= '2026-11-11'`,
          );
        });
        expect(plan.rows.map((r) => r["QUERY PLAN"]).join("\n")).toMatch(/anchor_deletions_due/);
      }
    },
    T,
  );
});

describe("the control database's formats 7 and 8: the names, the invitations, the shares and the links", () => {
  const addTenant = (db: TenantStore) =>
    db.write((tx) =>
      tx.query(
        "INSERT INTO tenants (id, owner, cell, database, state) VALUES ($1, $2, 'c', 'd', 'active')",
        [TENANT, USER],
      ),
    );
  const shape = (db: TenantStore) =>
    db.read(async (tx) => {
      const of = async (sql: string) => (await tx.query<{ d: string }>(sql)).rows.map((r) => r.d);
      const tables =
        "('anchors', 'artifact_links', 'artifact_share_index', 'invitations', 'principal_names', 'tenants')";
      return {
        columns: await of(
          `SELECT concat_ws(' ', table_name, column_name, data_type, is_nullable, column_default) AS d
             FROM information_schema.columns WHERE table_name IN ${tables} ORDER BY 1`,
        ),
        constraints: await of(
          `SELECT concat_ws(' ', conrelid::regclass, conname, pg_get_constraintdef(oid)) AS d
             FROM pg_constraint WHERE conrelid::regclass::text IN ${tables} ORDER BY 1`,
        ),
        indexes: await of(
          `SELECT indexdef AS d FROM pg_indexes WHERE tablename IN ${tables} ORDER BY 1`,
        ),
      };
    });

  it(
    "upgraded from format 6, the tables are those a new control database has, the tenants kept",
    async () => {
      const { db } = await database();
      const cp = await initControlPlane(db);
      const made = await shape(db);
      expect(made.columns).toContain("tenants name text YES");
      expect(made.columns).toContain("artifact_share_index share text NO");
      await addTenant(db);
      const before = await cp.tenant(TENANT);
      expect(before).toBeDefined();
      await db.write((tx) => tx.exec(AS_CONTROL_FORMAT_6));
      const old = (await shape(db)).columns;
      expect(old).not.toContain("tenants name text YES");
      expect(old.filter((c) => !/^(tenants|anchors) /.test(c))).toEqual([]);
      const told: ControlUpgradeEvent[] = [];
      await upgradeTables(db, [CONTROL_TABLES], { onEvent: (e) => told.push(e) });
      expect(told).toContainEqual({
        event: "control_upgrade_step",
        tables: "control",
        step: "6->7",
      });
      expect(await formatIn(db)).toBe(String(CONTROL_FORMAT));
      expect(await shape(db)).toEqual(made);
      expect(await cp.tenant(TENANT)).toEqual(before);
    },
    T,
  );

  it(
    "upgraded from format 7: the shares and the counts kept, the invitations to an Artifact not finished withdrawn",
    async () => {
      const { db } = await database();
      const cp = await initControlPlane(db);
      const made = await shape(db);
      await addTenant(db);
      await db.write((tx) => tx.exec(AS_CONTROL_FORMAT_7));
      expect(await shape(db)).not.toEqual(made);
      await db.write((tx) =>
        tx.exec(`
          INSERT INTO anchors (tenant, high_water, restore_count) VALUES ('${TENANT}', 7, 2);
          INSERT INTO artifact_share_index VALUES ('sh_1', 'u_2', 'lin', '${TENANT}', 'ar_1', 'vw_1', 2, 'a');
          INSERT INTO invitations (id, tenant, kind, token_hash, sent_by, status, created_at,
              expires_at, accepted_by, account_name, result_id, written_at, member_label,
              member_scopes, member_slots, artifact) VALUES
            ('a_sent', '${TENANT}', 'artifact', '1', 'o', 'sent', 'a', 'b', NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'ar_1'),
            ('b_accepted', '${TENANT}', 'artifact', '2', 'o', 'accepted', 'a', 'b', 'u_2', 'lin', NULL, NULL, NULL, NULL, NULL, 'ar_1'),
            ('c_half_way', '${TENANT}', 'artifact', '3', 'o', 'used', 'a', 'b', 'u_2', 'lin', 'sh_2', NULL, NULL, NULL, NULL, 'ar_1'),
            ('d_done', '${TENANT}', 'artifact', '4', 'o', 'used', 'a', 'b', 'u_2', 'lin', 'sh_1', 'a', NULL, NULL, NULL, 'ar_1'),
            ('e_member', '${TENANT}', 'member', '5', 'o', 'accepted', 'a', 'b', 'u_2', 'lin', NULL, NULL, 'l', '[]', 'all', NULL)`),
      );
      await upgradeTables(db, [CONTROL_TABLES]);
      expect(await formatIn(db)).toBe(String(CONTROL_FORMAT));
      expect(await shape(db)).toEqual(made);
      const rows = async (sql: string) =>
        (await db.read((tx) => tx.query<Record<string, unknown>>(sql))).rows;
      expect(await rows("SELECT id, status, account_name FROM invitations ORDER BY id")).toEqual([
        { id: "a_sent", status: "withdrawn", account_name: null },
        { id: "b_accepted", status: "withdrawn", account_name: null },
        { id: "c_half_way", status: "used", account_name: "lin" },
        { id: "d_done", status: "used", account_name: "lin" },
        { id: "e_member", status: "accepted", account_name: "lin" },
      ]);
      expect(await rows("SELECT * FROM artifact_share_index")).toMatchObject([
        { share: "sh_1", user_id: "u_2", account_name: "lin", email: null, from_name: null },
      ]);
      expect(await rows("SELECT * FROM artifact_links")).toEqual([]);
      expect(await cp.anchors.read(TENANT)).toMatchObject({ highWater: 7, restoreCount: 2 });
    },
    T,
  );

  it(
    "holds a share to an account or an address, one of an address for an Artifact, and a link to one Artifact",
    async () => {
      const { db } = await database();
      await initControlPlane(db);
      await addTenant(db);
      const share = (
        id: string,
        user: string | null,
        email: string | null,
        artifact = "ar_1",
        name: string | null = user === null ? null : "lin",
      ) =>
        db.write((tx) =>
          tx.query(
            `INSERT INTO artifact_share_index
               (share, user_id, account_name, email, tenant, artifact, viewer, restore_count, created_at)
               VALUES ($1, $2, $6, $3, $4, $5, 'vw', 0, 'a')`,
            [id, user, email, TENANT, artifact, name],
          ),
        );
      await share("sh_1", null, "lin@example.com");
      await share("sh_2", null, "wei@example.com");
      await share("sh_3", null, "lin@example.com", "ar_2");
      await share("sh_4", "u_2", null);
      await share("sh_5", "u_3", null);
      await expect(share("sh_6", null, null)).rejects.toThrow(/artifact_share_index_whose/);
      // An account and its name together: a row of one alone could not be taken back to format 7.
      for (const [user, name] of [
        ["u_4", null],
        [null, "yan"],
      ] as const)
        await expect(share("sh_6", user, "yan@example.com", "ar_1", name)).rejects.toThrow(
          /artifact_share_index_whose/,
        );
      await expect(share("sh_6", null, "lin@example.com")).rejects.toThrow(
        /artifact_share_index_email/,
      );
      await expect(share("sh_6", "u_2", "yan@example.com")).rejects.toThrow(
        /artifact_share_index_tenant/,
      );
      const link = (id: string, artifact: string, isPublic: string | null, count: number | null) =>
        db.write((tx) =>
          tx.query(
            `INSERT INTO artifact_links
               (token_hash, link, tenant, artifact, public_share, public_restore_count, created_at)
               VALUES ($1, $1, $2, $3, $4, $5, 'a')`,
            [id, TENANT, artifact, isPublic, count],
          ),
        );
      await link("l1", "ar_1", null, null);
      await link("l2", "ar_2", "sh_p", 0);
      await expect(link("l3", "ar_1", null, null)).rejects.toThrow(
        /artifact_links_tenant_artifact/,
      );
      await expect(link("l3", "ar_3", "sh_p", null)).rejects.toThrow(/artifact_links_public/);
    },
    T,
  );

  it(
    "counts every change of the deletion registers, and nothing else; the count never goes down",
    async () => {
      const { db } = await database();
      const cp = await initControlPlane(db);
      const count = async (tenant: string = TENANT) => {
        const r = await db.read((tx) =>
          tx.query<{ n: unknown }>("SELECT deletion_count AS n FROM anchors WHERE tenant = $1", [
            tenant,
          ]),
        );
        return r.rows[0] === undefined ? undefined : Number(r.rows[0].n);
      };
      const { anchors, artifactRegister } = cp;
      await anchors.advanceHighWater(TENANT, 5);
      await anchors.putPrincipals(TENANT, [principalEntry(1)]);
      expect(await count()).toBe(0);
      await anchors.putDeletion(TENANT, { ...deletionEntry(1), state: "intent" });
      expect(await count()).toBe(1);
      await anchors.putDeletion(TENANT, deletionEntry(1));
      expect(await count()).toBe(2);
      await anchors.advanceHighWater(TENANT, 9);
      await anchors.beginRestore(TENANT, "r1");
      await anchors.endRestore(TENANT, "r1", 9);
      await anchors.removeDeletion(TENANT, "not_there");
      expect(await count()).toBe(2);
      await anchors.removeDeletion(TENANT, deletionEntry(1).deletion);
      expect(await count()).toBe(3);
      const e = { artifact: "ar_1", at: "2026-12-31T00:00:00.000Z", attempt: "a1" };
      await artifactRegister.put(TENANT, { ...e, state: "intent" });
      expect(await count()).toBe(4);
      await artifactRegister.correct(TENANT, { ...e, state: "intent" }, "deleted");
      expect(await count()).toBe(5);
      // What changes no entry is no change, and makes no anchor of a tenant that has none.
      const nobody = `tn_${"5".repeat(26)}` as const;
      await artifactRegister.put(TENANT, { ...e, state: "intent" });
      for (const t of [TENANT, nobody]) {
        await artifactRegister.correct(t, { ...e, state: "intent" }, undefined);
        await artifactRegister.remove(t, "not_there");
      }
      expect([await count(), await count(nobody)]).toEqual([5, undefined]);
      await artifactRegister.remove(TENANT, "ar_1");
      expect(await count()).toBe(6);
      // A tenant whose anchor has no row yet; and what the count's row makes is an empty anchor.
      const other = `tn_${"7".repeat(26)}` as const;
      const empty = await anchors.read(other);
      await artifactRegister.put(other, { ...e, state: "deleted" });
      expect(await count(other)).toBe(1);
      expect(await anchors.read(other)).toEqual(empty);
      // An import writes the register anew.
      const third = `tn_${"6".repeat(26)}` as const;
      await anchors.beginImport(third, "i1");
      expect(await count(third)).toBe(0);
      await anchors.endImport(third, "i1", {
        deletions: [deletionEntry(1)],
        highWater: 1,
        restoreCount: 0,
      });
      expect(await count(third)).toBe(1);
    },
    T,
  );

  it(
    "holds an invitation to the columns of its own kind, and a used one to a result of its own",
    async () => {
      const { db } = await database();
      await initControlPlane(db);
      let i = 0;
      const put = (row: Record<string, string | boolean>) => {
        i += 1;
        const all: Record<string, string | boolean> = {
          id: `in_${i}`,
          tenant: TENANT,
          token_hash: `h${i}`,
          sent_by: USER,
          status: "sent",
          created_at: "a",
          expires_at: "b",
          ...row,
        };
        const keys = Object.keys(all);
        const places = keys.map((_, k) => `$${k + 1}`);
        return db.write((tx) =>
          tx.query(
            `INSERT INTO invitations (${keys.join(", ")}) VALUES (${places.join(", ")})`,
            Object.values(all),
          ),
        );
      };
      const label = { kind: "member", member_label: "l", member_scopes: "[]" };
      const member = { ...label, member_slots: "all" };
      const artifact = { kind: "artifact", artifact: "ar_1" };
      await expect(put(artifact)).rejects.toThrow(/foreign key/);
      await addTenant(db);
      await put(member);
      await put(artifact);
      await expect(put(label)).rejects.toThrow(/invitations_given/);
      await expect(put({ ...member, artifact: "ar_1" })).rejects.toThrow(/invitations_given/);
      await expect(put({ kind: "artifact" })).rejects.toThrow(/invitations_given/);
      await expect(put({ ...artifact, kind: "other" })).rejects.toThrow(/invitations_(kind|given)/);
      await expect(put({ ...artifact, status: "used" })).rejects.toThrow(/invitations_result/);
      await expect(put({ ...artifact, end_result: true })).rejects.toThrow(/invitations_result/);
      await put({ ...artifact, status: "used", result_id: "r" });
      await expect(put({ ...artifact, status: "used", result_id: "r" })).rejects.toThrow(
        /invitations_result_id/,
      );
      // Another kind's results are numbered on their own.
      await put({ ...member, status: "used", result_id: "r" });
    },
    T,
  );
});

describe("the control database's format 4: the due-time index", () => {
  it(
    "upgraded from format 3 by the step 3 -> 4: the due-time index made, the rows kept",
    async () => {
      const { db } = await database();
      const cp = await initControlPlane(db);
      await cp.anchors.putDeletion(TENANT, deletionEntry(1));
      await db.write((tx) => tx.exec(AS_CONTROL_FORMAT_3));
      const told: ControlUpgradeEvent[] = [];
      await upgradeTables(db, [CONTROL_TABLES], { onEvent: (e) => told.push(e) });
      expect(told).toContainEqual({
        event: "control_upgrade_step",
        tables: "control",
        step: "3->4",
      });
      expect(await formatIn(db)).toBe(String(CONTROL_FORMAT));
      const ix = await db.read((tx) =>
        tx.query("SELECT 1 FROM pg_indexes WHERE indexname = 'anchor_deletions_due'"),
      );
      expect(ix.rows).toHaveLength(1);
      expect((await cp.anchors.read(TENANT)).deletions).toEqual([deletionEntry(1)]);
    },
    T,
  );
});
