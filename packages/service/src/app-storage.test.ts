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
  AppStorageMoved,
  AppStorageUnavailable,
  openAppStorage,
  openAppStorageOf,
  withAppStorage,
} from "./app-storage.ts";
import { contractError } from "./contract-error.ts";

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
        ).rejects.toBeInstanceOf(AppStorageUnavailable);
        await expect(
          s.write((tx) => openAppStorage(tx, { mode: "local", role: ROLE })),
        ).rejects.toMatchObject({ reason: "outdated", format: APP_FORMAT + 1 });
        const left = await s.read((tx) =>
          tx.query<{ value: string }>(`SELECT value FROM ${S}.app_meta WHERE key = 'format'`),
        );
        expect(left.rows[0]?.value).toBe(String(APP_FORMAT + 1));
      } finally {
        await s.close();
      }
    },
    T,
  );

  it(
    "no format recorded: refused as no_format, at opening and at use",
    async () => {
      const s = await open();
      try {
        await s.write((tx) => openAppStorage(tx, { mode: "local", role: ROLE }));
        await s.write((tx) => tx.query(`DELETE FROM ${S}.app_meta WHERE key = 'format'`));
        await expect(
          s.write((tx) => openAppStorage(tx, { mode: "local", role: ROLE })),
        ).rejects.toMatchObject({ name: "AppStorageUnavailable", reason: "no_format" });
        await expect(
          s.read((tx) => withAppStorage(tx, ROLE, async () => "used")),
        ).rejects.toMatchObject({ reason: "no_format" });
      } finally {
        await s.close();
      }
    },
    T,
  );
});

describe("opening the storage, a transient failure", () => {
  const open = async (): Promise<TenantStore> => {
    const root = mkdtempSync(join(tmpdir(), "saveslot-app-storage-"));
    roots.push(root);
    return testBackend().open({ kind: "pglite", dir: join(root, "tenant") }, { create: true });
  };
  /** `s` with its first `fails` writes failing with `error` before they run. */
  const failing = (s: TenantStore, fails: number, error: object) => {
    let left = fails;
    return {
      writes: 0,
      write<T>(fn: Parameters<TenantStore["write"]>[0] & ((tx: never) => Promise<T>)): Promise<T> {
        this.writes++;
        if (left > 0) {
          left--;
          return Promise.reject(Object.assign(new Error("PROBE"), error));
        }
        return s.write(fn as never) as Promise<T>;
      },
    };
  };
  const O = { mode: "local", role: "saveslot_app" } as const;

  it.each([
    ["a serialization failure", { sqlState: "40001" }],
    ["a connection lost", { code: "connection_lost" }],
    ["the server shutting down", { sqlState: "57P01" }],
  ])(
    "tried once more after %s",
    async (_n, error) => {
      const s = await open();
      try {
        const f = failing(s, 1, error);
        expect(await openAppStorageOf(f, O)).toMatchObject({ made: true });
        expect(f.writes).toBe(2);
      } finally {
        await s.close();
      }
    },
    T,
  );

  it(
    "twice: unavailable, not tried a third time",
    async () => {
      const s = await open();
      try {
        const f = failing(s, 2, { sqlState: "40001" });
        expect(await openAppStorageOf(f, O)).toMatchObject({
          name: "AppStorageUnavailable",
          reason: "unopened",
          sqlState: "40001",
        });
        expect(f.writes).toBe(2);
      } finally {
        await s.close();
      }
    },
    T,
  );

  it(
    "a failure that is not transient: unavailable at once",
    async () => {
      const s = await open();
      try {
        const f = failing(s, 1, { sqlState: "42501" });
        expect(await openAppStorageOf(f, O)).toMatchObject({
          reason: "unopened",
          sqlState: "42501",
        });
        expect(f.writes).toBe(1);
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

    /** The owners of the schema's tables, as the server has them. */
    const tableOwners = async (db: RoleDatabase) =>
      (
        await db.asServer(
          "SELECT DISTINCT tableowner AS owner FROM pg_tables WHERE schemaname = $1",
          [S],
        )
      ).rows.map((r) => r["owner"]);
    /** A role the deployer makes and grants after the tenant's schema was made. */
    const roleLater = async (db: RoleDatabase, app: string) => {
      await db.asServer(`CREATE ROLE "${app}" NOLOGIN`);
      await db.asServer(`GRANT "${app}" TO "${db.role}" WITH INHERIT FALSE, SET TRUE`);
    };

    it(
      "a tenant made with the first layer is moved to the role at an opening once the role can be used",
      async () => {
        const { db, app } = await service("app_late", false);
        expect((await open(db, app)).layers).toEqual({ layers: 1, why: "no_role" });
        await db.asRole((tx) =>
          withAppStorage(tx, app, (a) =>
            a.query(`INSERT INTO ${S}.app_meta (key, value) VALUES ('kept', 'yes')`),
          ),
        );
        await roleLater(db, app);
        expect(await open(db, app)).toEqual({
          made: false,
          layers: { layers: 2 },
          moved: true,
          format: APP_FORMAT,
        });
        expect(await ownerOf(db)).toBe(app);
        expect(await tableOwners(db)).toEqual([app]);
        // The service's role holds no privilege of its own any longer, as with a schema made so.
        expect(await usage(db)).toBe(false);
        expect(await denied(db, (tx) => tx.query(`SELECT * FROM ${S}.app_meta`))).toBe("42501");
        // What was there is kept, and used through the role.
        const kept = await db.asRole((tx) =>
          withAppStorage(tx, app, (a) =>
            a.query<{ value: string }>(`SELECT value FROM ${S}.app_meta WHERE key = 'kept'`),
          ),
        );
        expect(kept.rows).toEqual([{ value: "yes" }]);
        // Opened again: nothing more to move.
        expect(await open(db, app)).toEqual({
          made: false,
          layers: { layers: 2 },
          format: APP_FORMAT,
        });
      },
      T,
    );

    it(
      "a read of another process holding a table: the move gives up after its wait, the first layer kept and usable, and the next opening moves it",
      async () => {
        const { db, app } = await service("app_held", false);
        await open(db, app);
        await roleLater(db, app);
        let release = () => {};
        const held = new Promise<void>((r) => {
          release = r;
        });
        let holding = () => {};
        const holds = new Promise<void>((r) => {
          holding = r;
        });
        const reader = db.asRole(async (tx) => {
          await withAppStorage(tx, app, (a) => a.query(`SELECT count(*) FROM ${S}.artifacts`));
          holding();
          await held;
        });
        await holds;
        const { tried, after } = await db.asRole(async (tx) => {
          await tx.query("SET LOCAL lock_timeout = '7s'");
          const tried = await openAppStorage(tx, {
            mode: "server",
            role: app,
            moveLockTimeoutMs: 200,
          });
          // The transaction goes on as before the move was tried: its own wait, its own role.
          const after = (
            await tx.query<{ t: string; me: string }>(
              "SELECT current_setting('lock_timeout') AS t, current_user AS me",
            )
          ).rows[0];
          return { tried, after };
        });
        expect(after).toEqual({ t: "7s", me: db.role });
        expect(tried).toEqual({
          made: false,
          layers: { layers: 1, why: "no_role" },
          could: 2,
          notMoved: "lock_timeout",
          format: APP_FORMAT,
        });
        expect(await ownerOf(db)).toBe(db.role);
        expect(await tableOwners(db)).toEqual([db.role]);
        await db.asRole((tx) =>
          withAppStorage(tx, app, (a) => a.query(`SELECT 1 FROM ${S}.artifacts`)),
        );
        release();
        await reader;
        expect((await open(db, app)).moved).toBe(true);
        expect(await ownerOf(db)).toBe(app);
      },
      T,
    );

    it(
      "a transaction whose snapshot predates the move meets the schema gone from its role: unavailable (busy), and the next finds the role",
      async () => {
        const { db, app } = await service("app_snap", false);
        await open(db, app);
        await roleLater(db, app);
        let moved = () => {};
        const done = new Promise<void>((r) => {
          moved = r;
        });
        let begun = () => {};
        const snapshot = new Promise<void>((r) => {
          begun = r;
        });
        // A read as a read transaction is made (REPEATABLE READ), its snapshot taken before the move.
        const reader = db.asRole(async (tx) => {
          await tx.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
          await tx.query("SELECT 1");
          begun();
          await done;
          return withAppStorage(tx, app, (a) => a.query(`SELECT 1 FROM ${S}.artifacts`)).then(
            () => "read",
            (e: unknown) => e,
          );
        });
        await snapshot;
        expect((await open(db, app)).moved).toBe(true);
        moved();
        const met = await reader;
        expect(met).toBeInstanceOf(AppStorageMoved);
        const answer = contractError(met, () => {});
        expect([answer.code, answer.detail]).toEqual([
          "unavailable",
          { reason: "busy", retry_after: 1 },
        ]);
        await db.asRole((tx) =>
          withAppStorage(tx, app, (a) => a.query(`SELECT 1 FROM ${S}.artifacts`)),
        );
      },
      T,
    );

    it(
      "a schema moved in part by hand is moved the rest of the way",
      async () => {
        const { db, app } = await service("app_part", false);
        await open(db, app);
        await roleLater(db, app);
        await db.asServer(`ALTER SCHEMA ${S} OWNER TO "${app}"`);
        await db.asServer(`ALTER TABLE ${S}.artifacts OWNER TO "${app}"`);
        expect((await tableOwners(db)).sort()).toEqual([app, db.role].sort());
        expect(await open(db, app)).toEqual({
          made: false,
          layers: { layers: 2 },
          moved: true,
          format: APP_FORMAT,
        });
        expect(await tableOwners(db)).toEqual([app]);
        // The privilege granted for the move is taken back.
        expect(await usage(db)).toBe(false);
      },
      T,
    );

    it(
      "a moved tenant is read and written through the path of a schema the role owns, which the version before has the same",
      async () => {
        // The path of a schema owned by the role (the role set, the format read as the role, the
        // role reset) is the earlier version's unchanged (compare v0.5.0's app-storage.ts): what a
        // process of that version runs on a moved tenant.
        const { db, app } = await service("app_prev", false);
        await open(db, app);
        await roleLater(db, app);
        expect((await open(db, app)).moved).toBe(true);
        const read = await db.asRole(async (tx) => {
          await tx.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
          return withAppStorage(tx, app, (a) =>
            a.query<{ n: string }>(`SELECT count(*)::text AS n FROM ${S}.artifacts`),
          );
        });
        expect(read.rows).toEqual([{ n: "0" }]);
        await db.asRole((tx) =>
          withAppStorage(tx, app, (a) =>
            a.query(`INSERT INTO ${S}.app_meta (key, value) VALUES ('written', 'yes')`),
          ),
        );
        const back = await db.asServer(`SELECT value FROM ${S}.app_meta WHERE key = 'written'`);
        expect(back.rows).toEqual([{ value: "yes" }]);
      },
      T,
    );

    it(
      "a table with a serial column is moved with the sequence it owns",
      async () => {
        const { db, app } = await service("app_seq", false);
        await open(db, app);
        await db.asRole((tx) => tx.query(`CREATE TABLE ${S}.counted (id serial PRIMARY KEY)`));
        await roleLater(db, app);
        expect((await open(db, app)).moved).toBe(true);
        const owners = await db.asServer(
          `SELECT DISTINCT pg_get_userbyid(c.relowner) AS owner FROM pg_class c
             JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1`,
          [S],
        );
        expect(owners.rows).toEqual([{ owner: app }]);
      },
      T,
    );

    it(
      "a table moved by hand alone, the schema still the service role's and the role not usable: refused as before, not taken for a move",
      async () => {
        const { db, app } = await service("app_lone", false);
        await open(db, app);
        await db.asServer(`CREATE ROLE "${app}" NOLOGIN`);
        await db.asServer(`ALTER TABLE ${S}.app_meta OWNER TO "${app}"`);
        const met = await db
          .asRole((tx) => withAppStorage(tx, app, (a) => a.query(`SELECT 1 FROM ${S}.artifacts`)))
          .then(
            () => "used",
            (e: unknown) => e,
          );
        expect(met).not.toBeInstanceOf(AppStorageMoved);
        expect(sqlState(met)).toBe("42501");
      },
      T,
    );

    it(
      "a membership that inherits: not moved, the first layer as before",
      async () => {
        const { db, app } = await service("app_inh_late", false);
        await open(db, app);
        await db.asServer(`CREATE ROLE "${app}" NOLOGIN`);
        await db.asServer(`GRANT "${app}" TO "${db.role}" WITH INHERIT TRUE, SET TRUE`);
        expect(await open(db, app)).toEqual({
          made: false,
          layers: { layers: 1, why: "inherits" },
          format: APP_FORMAT,
        });
        expect(await ownerOf(db)).toBe(db.role);
      },
      T,
    );

    /** The service role's own privileges on the schema, without setting a role. */
    const usage = async (db: RoleDatabase) =>
      db.asRole(
        async (tx) =>
          (
            await tx.query<{ u: boolean }>(
              "SELECT has_schema_privilege(current_user, $1, 'USAGE') AS u",
              [S],
            )
          ).rows[0]?.u,
      );

    it(
      "made with the role, the role reset before the transaction goes on",
      async () => {
        const { db, app } = await service("app_reset", true);
        const me = await db.asRole(async (tx) => {
          await openAppStorage(tx, { mode: "server", role: app });
          return (await tx.query<{ me: string }>("SELECT current_user AS me")).rows[0]?.me;
        });
        expect(me).toBe(db.role);
      },
      T,
    );

    for (const predefined of ["pg_read_all_data", "pg_write_all_data"]) {
      it(
        `the service role a member of ${predefined}: it reaches the schema on its own, so the first layer, made and reopened`,
        async () => {
          const { db, app } = await service(`app_${predefined.slice(3, 7)}`, true);
          await db.asServer(`GRANT ${predefined} TO "${db.role}"`);
          expect((await open(db, app)).layers).toEqual({ layers: 1, why: "reaches" });
          expect(await usage(db)).toBe(true);
          expect((await open(db, app)).layers).toEqual({ layers: 1, why: "reaches" });
        },
        T,
      );
    }

    it(
      "made with two layers, then a predefined role granted: reported with the first at the next opening",
      async () => {
        const { db, app } = await service("app_drift", true);
        expect((await open(db, app)).layers).toEqual({ layers: 2 });
        await db.asServer(`GRANT pg_read_all_data TO "${db.role}"`);
        expect((await open(db, app)).layers).toEqual({ layers: 1, why: "reaches" });
      },
      T,
    );

    it(
      "the role's privileges inherited through another role, beside a direct membership that sets: the first layer",
      async () => {
        const { db, app } = await service("app_chain", false);
        const mid = roleName("app_chain_mid");
        await db.asServer(`CREATE ROLE "${app}" NOLOGIN`);
        await db.asServer(`CREATE ROLE "${mid}" NOLOGIN`);
        await db.asServer(`GRANT "${app}" TO "${mid}" WITH INHERIT TRUE`);
        await db.asServer(`GRANT "${mid}" TO "${db.role}" WITH INHERIT TRUE`);
        await db.asServer(`GRANT "${app}" TO "${db.role}" WITH INHERIT FALSE, SET TRUE`);
        try {
          expect((await open(db, app)).layers).toEqual({ layers: 1, why: "inherits" });
          expect(await ownerOf(db)).toBe(db.role);
        } finally {
          await db.asServer(`REVOKE "${mid}" FROM "${db.role}"`);
          await db.asServer(`DROP ROLE "${mid}"`);
        }
      },
      T,
    );

    it(
      "a role with an attribute besides NOLOGIN: the first layer",
      async () => {
        const { db, app } = await service("app_attr", false);
        await db.asServer(`CREATE ROLE "${app}" NOLOGIN CREATEDB`);
        await db.asServer(`GRANT "${app}" TO "${db.role}" WITH INHERIT FALSE, SET TRUE`);
        expect((await open(db, app)).layers).toEqual({ layers: 1, why: "role_attributes" });
        expect(await ownerOf(db)).toBe(db.role);
      },
      T,
    );

    it(
      "the service role a superuser: the first layer, said so",
      async () => {
        const { db, app } = await service("app_su", false);
        await db.asServer(`CREATE ROLE "${app}" NOLOGIN`);
        await db.asServer(`GRANT "${app}" TO "${db.role}" WITH INHERIT FALSE, SET TRUE`);
        await db.asServer(`ALTER ROLE "${db.role}" SUPERUSER`);
        try {
          expect((await open(db, app)).layers).toEqual({ layers: 1, why: "superuser" });
          expect(await ownerOf(db)).toBe(db.role);
        } finally {
          await db.asServer(`ALTER ROLE "${db.role}" NOSUPERUSER`);
        }
      },
      T,
    );

    it(
      "made with two layers, then the membership revoked or SAVESLOT_APP_ROLE changed: unopened, not a database error",
      async () => {
        const { db, app } = await service("app_gone", false);
        await db.asServer(`CREATE ROLE "${app}" NOLOGIN`);
        await db.asServer(`GRANT "${app}" TO "${db.role}" WITH INHERIT FALSE, SET TRUE`);
        expect((await open(db, app)).layers).toEqual({ layers: 2 });
        await expect(open(db, roleName("app_gone_other"))).rejects.toMatchObject({
          name: "AppStorageUnavailable",
          reason: "unopened",
        });
        await db.asServer(`REVOKE "${app}" FROM "${db.role}"`);
        await expect(open(db, app)).rejects.toMatchObject({
          name: "AppStorageUnavailable",
          reason: "unopened",
          sqlState: "42501",
        });
        await expect(
          db.asRole((tx) => withAppStorage(tx, app, async () => "used")),
        ).rejects.toMatchObject({ reason: "unopened" });
      },
      T,
    );

    it(
      "a statement that fails inside: its own error, not the transaction's abort",
      async () => {
        const { db, app } = await service("app_err", true);
        await open(db, app);
        const got = await denied(db, (tx) =>
          withAppStorage(tx, app, (a) => a.query(`SELECT * FROM ${S}.no_such_table`)),
        );
        expect(got).toBe("42P01");
      },
      T,
    );

    it(
      "two tenants of one service role opened at once, the role not there: both made with two layers",
      async () => {
        const { db, app } = await service("app_race", true);
        const both = await Promise.all([
          open(db, app),
          db.asRoleOnSecond((tx) => openAppStorage(tx, { mode: "server", role: app })),
        ]);
        expect(both.map((b) => b.made)).toEqual([true, true]);
        expect(both.map((b) => b.layers)).toEqual([{ layers: 2 }, { layers: 2 }]);
      },
      T,
    );
  },
);
