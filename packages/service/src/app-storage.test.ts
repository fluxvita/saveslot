// Application-layer storage (02-architecture §8 «Application-layer storage»): the schema made at a
// tenant's opening with its format, used by a transaction with the format checked first, and its
// two layers of isolation on PostgreSQL. A superuser passes every privilege check, so the layers
// are tested as a role of its own that is no superuser (test-backend's role-database fixture).

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TenantStore } from "@fluxvita/saveslot-kernel";
import { afterAll, describe, expect, it } from "vitest";
import { TEST_BACKEND, testBackend } from "../../test-backend/src/index.fixture.ts";
import {
  type RoleDatabase,
  type RoleTx,
  roleDatabase,
  roleName,
} from "../../test-backend/src/role-database.fixture.ts";
import {
  APP_FORMAT,
  APP_SCHEMA,
  AppStorageOutdated,
  openAppStorage,
  withAppStorage,
} from "./app-storage.ts";

const T = 120_000;
const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
}, T);

const S = APP_SCHEMA;

describe("application-layer storage, local mode", () => {
  const open = async (): Promise<TenantStore> => {
    const root = mkdtempSync(join(tmpdir(), "saveslot-app-storage-"));
    roots.push(root);
    return testBackend().open({ kind: "pglite", dir: join(root, "tenant") }, { create: true });
  };
  const ROLE = "saveslot_app";

  it(
    "made at the first opening, with the first layer only; found at the next",
    async () => {
      const s = await open();
      try {
        const first = await s.write((tx) => openAppStorage(tx, { mode: "local", role: ROLE }));
        expect(first).toEqual({
          made: true,
          layers: { layers: 1, why: "local" },
          format: APP_FORMAT,
        });
        const tables = await s.read(async (tx) =>
          (
            await tx.query<{ t: string }>(
              "SELECT tablename AS t FROM pg_tables WHERE schemaname = $1 ORDER BY 1",
              [S],
            )
          ).rows.map((r) => r.t),
        );
        expect(tables).toEqual([
          "app_meta",
          "artifact_requests",
          "artifact_revisions",
          "artifacts",
        ]);
        expect(await s.write((tx) => openAppStorage(tx, { mode: "local", role: ROLE }))).toEqual({
          made: false,
          layers: { layers: 1, why: "local" },
          format: APP_FORMAT,
        });
      } finally {
        await s.close();
      }
    },
    T,
  );

  it(
    "a transaction uses it after checking the format; a newer format is refused, and left as it is",
    async () => {
      const s = await open();
      try {
        await s.write((tx) => openAppStorage(tx, { mode: "local", role: ROLE }));
        const n = await s.write((tx) =>
          withAppStorage(tx, ROLE, async (a) => {
            await a.query(
              `INSERT INTO ${S}.artifacts VALUES ('ar_AAAAAAAAAAAAAAAA', 'sl_AAAAAAAAAAAAAAAA', 1,
                'u_x', 't', 'u_x', 't', 'ok')`,
            );
            return (await a.query<{ n: string }>(`SELECT count(*) AS n FROM ${S}.artifacts`))
              .rows[0]?.n;
          }),
        );
        expect(Number(n)).toBe(1);
        await s.write((tx) =>
          tx.query(`UPDATE ${S}.app_meta SET value = '${APP_FORMAT + 1}' WHERE key = 'format'`),
        );
        await expect(
          s.read((tx) => withAppStorage(tx, ROLE, async () => "used")),
        ).rejects.toBeInstanceOf(AppStorageOutdated);
        const again = await s.write((tx) => openAppStorage(tx, { mode: "local", role: ROLE }));
        expect(again.format).toBe(APP_FORMAT + 1);
      } finally {
        await s.close();
      }
    },
    T,
  );
});

describe.skipIf(TEST_BACKEND !== "postgres")(
  "application-layer storage, server mode, its layers",
  () => {
    const made: { db: RoleDatabase; others: string[] }[] = [];
    afterAll(async () => {
      for (const m of made) await m.db.drop(m.others);
    }, T);

    /** A service role (no superuser) with its own database, and an application-layer role name. */
    const service = async (name: string, createrole: boolean) => {
      const db = await roleDatabase({ name, createrole });
      const app = roleName(`${name}_app`);
      made.push({ db, others: [app] });
      return { db, app };
    };
    const open = (db: RoleDatabase, app: string) =>
      db.asRole((tx) => openAppStorage(tx, { mode: "server", role: app }));
    const ownerOf = async (db: RoleDatabase) =>
      (
        await db.asServer(
          "SELECT pg_get_userbyid(nspowner) AS owner FROM pg_namespace WHERE nspname = $1",
          [S],
        )
      ).rows[0]?.["owner"];
    /** The service role's membership of the role, read back as the server has it. */
    const membership = async (db: RoleDatabase, app: string) =>
      (
        await db.asServer(
          `SELECT m.inherit_option AS inherit, m.set_option AS set, r.rolcanlogin AS login
           FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.roleid JOIN pg_roles u ON u.oid = m.member
          WHERE r.rolname = $1 AND u.rolname = $2`,
          [app, db.role],
        )
      ).rows;
    const sqlState = (e: unknown) =>
      (e as { sqlState?: string; code?: string }).sqlState ?? (e as { code?: string }).code;
    const denied = async (db: RoleDatabase, run: (tx: RoleTx) => Promise<unknown>) => {
      try {
        await db.asRole(run);
      } catch (e) {
        return sqlState(e);
      }
      return undefined;
    };

    it(
      "a service role with CREATEROLE makes the role, a member WITH INHERIT FALSE, SET TRUE: two layers",
      async () => {
        const { db, app } = await service("app_cr", true);
        expect(await open(db, app)).toEqual({
          made: true,
          layers: { layers: 2 },
          format: APP_FORMAT,
        });
        // Read back. Two grants: the one PostgreSQL gives the role's maker (16 and later: admin, no
        // inherit, no set) and the service's own. None inherits, which would defeat the layer; one
        // lets the role be set; the role cannot log in.
        const grants = await membership(db, app);
        expect(grants.length).toBeGreaterThan(0);
        expect(grants.every((g) => g["inherit"] === false)).toBe(true);
        expect(grants.some((g) => g["set"] === true)).toBe(true);
        expect(grants.every((g) => g["login"] === false)).toBe(true);
        expect(await ownerOf(db)).toBe(app);
        // As the service's role, without setting the role (as restricted SQL runs): no privilege.
        expect(await denied(db, (tx) => tx.query(`SELECT * FROM ${S}.artifacts`))).toBe("42501");
        // Through the storage: the role set, then reset for the rest of the transaction.
        const after = await db.asRole(async (tx) => {
          await withAppStorage(tx, app, (a) => a.query(`SELECT count(*) FROM ${S}.artifacts`));
          return (await tx.query<{ me: string }>("SELECT current_user AS me")).rows[0]?.me;
        });
        expect(after).toBe(db.role);
        // Opened again: found, two layers, as its owner says.
        expect(await open(db, app)).toEqual({
          made: false,
          layers: { layers: 2 },
          format: APP_FORMAT,
        });
      },
      T,
    );

    it(
      "a role the deployer made and granted, the service role with no CREATEROLE: two layers",
      async () => {
        const { db, app } = await service("app_pre", false);
        await db.asServer(`CREATE ROLE "${app}" NOLOGIN`);
        await db.asServer(`GRANT "${app}" TO "${db.role}" WITH INHERIT FALSE, SET TRUE`);
        expect((await open(db, app)).layers).toEqual({ layers: 2 });
        expect(await ownerOf(db)).toBe(app);
      },
      T,
    );

    it(
      "no role and no CREATEROLE: the first layer, the schema the service role's",
      async () => {
        const { db, app } = await service("app_none", false);
        expect((await open(db, app)).layers).toEqual({ layers: 1, why: "no_role" });
        expect(await ownerOf(db)).toBe(db.role);
        await db.asRole((tx) =>
          withAppStorage(tx, app, (a) => a.query(`SELECT 1 FROM ${S}.artifacts`)),
        );
      },
      T,
    );

    it(
      "a membership that inherits would defeat the layer: the first layer only",
      async () => {
        const { db, app } = await service("app_inh", false);
        await db.asServer(`CREATE ROLE "${app}" NOLOGIN`);
        await db.asServer(`GRANT "${app}" TO "${db.role}" WITH INHERIT TRUE, SET TRUE`);
        expect((await open(db, app)).layers).toEqual({ layers: 1, why: "inherits" });
        expect(await ownerOf(db)).toBe(db.role);
      },
      T,
    );

    it(
      "a tenant made with the first layer keeps it when the role appears later, and says it could have two",
      async () => {
        const { db, app } = await service("app_late", false);
        expect((await open(db, app)).layers).toEqual({ layers: 1, why: "no_role" });
        await db.asServer(`CREATE ROLE "${app}" NOLOGIN`);
        await db.asServer(`GRANT "${app}" TO "${db.role}" WITH INHERIT FALSE, SET TRUE`);
        expect(await open(db, app)).toEqual({
          made: false,
          layers: { layers: 1, why: "no_role" },
          could: 2,
          format: APP_FORMAT,
        });
        expect(await ownerOf(db)).toBe(db.role);
      },
      T,
    );
  },
);
