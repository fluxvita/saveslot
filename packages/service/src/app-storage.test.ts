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
  type AppStorageOpened,
  AppStorageUnavailable,
  layerFields,
  layerToTell,
  moveToTell,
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
          "artifact_shares",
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
    "format 1, of a version before shares: upgraded in place, what it holds kept, as one made now",
    async () => {
      const s = await open();
      const shape = () =>
        s.read(async (tx) => ({
          columns: (
            await tx.query(
              `SELECT table_name, column_name, data_type, is_nullable, column_default
                 FROM information_schema.columns WHERE table_schema = $1 ORDER BY 1, 2`,
              [S],
            )
          ).rows,
          indexes: (
            await tx.query("SELECT indexdef FROM pg_indexes WHERE schemaname = $1 ORDER BY 1", [S])
          ).rows,
        }));
      try {
        await s.write((tx) => openAppStorage(tx, { mode: "local", role: ROLE }));
        const made = await shape();
        await s.write(async (tx) => {
          await tx.query(`INSERT INTO ${S}.artifacts VALUES ('ar_AAAAAAAAAAAAAAAA',
            'sl_AAAAAAAAAAAAAAAA', 1, 'u_x', 't', 'u_x', 't', 'ok')`);
          await tx.query(`DROP TABLE ${S}.artifact_shares`);
          await tx.query(`UPDATE ${S}.app_meta SET value = '1' WHERE key = 'format'`);
        });
        expect(await s.write((tx) => openAppStorage(tx, { mode: "local", role: ROLE }))).toEqual({
          made: false,
          layers: { layers: 1, why: "local" },
          format: APP_FORMAT,
        });
        expect(await shape()).toEqual(made);
        const kept = await s.read((tx) =>
          withAppStorage(
            tx,
            ROLE,
            async (a) => (await a.query(`SELECT 1 FROM ${S}.artifacts`)).rows,
          ),
        );
        expect(kept).toHaveLength(1);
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
        // A sequence of its own in the schema, not a column's: a relation to move as the tables are.
        await db.asRole((tx) => tx.query(`CREATE SEQUENCE ${S}.loose`));
        await roleLater(db, app);
        const { opened, after } = await db.asRole(async (tx) => {
          await tx.query("SET LOCAL lock_timeout = '7s'");
          const opened = await openAppStorage(tx, { mode: "server", role: app });
          // The transaction's own wait is back once the move is done.
          const after = (
            await tx.query<{ t: string }>("SELECT current_setting('lock_timeout') AS t")
          ).rows[0]?.t;
          return { opened, after };
        });
        expect(opened).toEqual({
          made: false,
          layers: { layers: 2 },
          moved: true,
          format: APP_FORMAT,
        });
        expect(after).toBe("7s");
        expect(await ownerOf(db)).toBe(app);
        expect(await tableOwners(db)).toEqual([app]);
        const seq = await db.asServer(
          `SELECT pg_get_userbyid(c.relowner) AS owner FROM pg_class c
             JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND c.relname = 'loose'`,
          [S],
        );
        expect(seq.rows).toEqual([{ owner: app }]);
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
        const began = Date.now();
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
        // Given up after its own wait, not the transaction's 7 seconds.
        expect(Date.now() - began).toBeLessThan(3_000);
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

    /** A lock held on each of `tables` by a transaction of the server's user, until `release`. */
    const holding = async (db: RoleDatabase, tables: readonly string[]) => {
      let release = () => {};
      const held = new Promise<void>((r) => {
        release = r;
      });
      let ready = () => {};
      const holds = new Promise<void>((r) => {
        ready = r;
      });
      const done = db.asServerTx(async (tx) => {
        for (const t of tables) await tx.query(`LOCK TABLE ${S}.${t} IN ACCESS SHARE MODE`);
        ready();
        await held;
      });
      await holds;
      return async () => {
        release();
        await done;
      };
    };

    it(
      "a schema moved in part by hand whose finishing cannot be done now: one layer, and why, and the next opening finishes it",
      async () => {
        const { db, app } = await service("app_part_held", false);
        await open(db, app);
        await roleLater(db, app);
        await db.asServer(`ALTER SCHEMA ${S} OWNER TO "${app}"`);
        await db.asServer(`ALTER TABLE ${S}.app_meta OWNER TO "${app}"`);
        const release = await holding(db, ["artifacts"]);
        const tried = await db.asRole((tx) =>
          openAppStorage(tx, { mode: "server", role: app, moveLockTimeoutMs: 200 }),
        );
        expect(tried).toEqual({
          made: false,
          layers: { layers: 1, why: "partial" },
          could: 2,
          notMoved: "lock_timeout",
          format: APP_FORMAT,
        });
        await release();
        expect(await open(db, app)).toMatchObject({ layers: { layers: 2 }, moved: true });
        expect(await tableOwners(db)).toEqual([app]);
      },
      T,
    );

    it(
      "the move's wait is one budget for all its statements, not one each",
      async () => {
        const { db, app } = await service("app_budget", false);
        await open(db, app);
        await roleLater(db, app);
        // The tables are moved by name: artifact_requests before artifacts. The first lock goes
        // after 1.5 s; the second stays. One budget ends at 2 s; each statement given the whole of it
        // would end at 3.5 s. The limit is between the two, far from both for a slow machine.
        const first = await holding(db, ["artifact_requests"]);
        const second = await holding(db, ["artifacts"]);
        const began = Date.now();
        const tried = db.asRole((tx) =>
          openAppStorage(tx, { mode: "server", role: app, moveLockTimeoutMs: 2_000 }),
        );
        await new Promise((r) => setTimeout(r, 1_500));
        await first();
        expect((await tried).notMoved).toBe("lock_timeout");
        expect(Date.now() - began).toBeLessThan(2_750);
        await second();
      },
      T,
    );

    it(
      "an object in the schema other than a relation, not the role's: not moved, one layer, and why",
      async () => {
        const { db, app } = await service("app_func", false);
        await open(db, app);
        await db.asRole((tx) =>
          tx.query(`CREATE FUNCTION ${S}.one() RETURNS int LANGUAGE sql AS 'SELECT 1'`),
        );
        await roleLater(db, app);
        expect(await open(db, app)).toEqual({
          made: false,
          layers: { layers: 1, why: "no_role" },
          could: 2,
          notMoved: "objects",
          format: APP_FORMAT,
        });
        expect(await ownerOf(db)).toBe(db.role);
        // In a schema the role owns, such an object keeps it at one layer, said so.
        const made = await service("app_func2", true);
        await open(made.db, made.app);
        await made.db.asServer(`CREATE DOMAIN ${S}.positive AS int CHECK (VALUE > 0)`);
        await made.db.asServer(`ALTER DOMAIN ${S}.positive OWNER TO "${made.db.role}"`);
        expect(await open(made.db, made.app)).toEqual({
          made: false,
          layers: { layers: 1, why: "partial" },
          could: 2,
          notMoved: "objects",
          format: APP_FORMAT,
        });
      },
      T,
    );

    it(
      "the move stops when its wait is spent, before a statement, whatever lock there is or not",
      async () => {
        const { db, app } = await service("app_clock", false);
        await open(db, app);
        await roleLater(db, app);
        // A clock that has passed the deadline by the first statement: no lock is held anywhere.
        let calls = 0;
        const now = () => (calls++ === 0 ? 0 : 10_000);
        const tried = await db.asRole((tx) =>
          openAppStorage(tx, { mode: "server", role: app, now }),
        );
        expect(tried.notMoved).toBe("lock_timeout");
        expect(await ownerOf(db)).toBe(db.role);
      },
      T,
    );

    it(
      "objects of any kind the catalog has in the schema count, a composite type or an operator family included",
      async () => {
        for (const [name, make, own] of [
          ["app_comp", `CREATE TYPE ${S}.pair AS (a int, b int)`, `ALTER TYPE ${S}.pair`],
          [
            "app_opf",
            `CREATE OPERATOR FAMILY ${S}.fam USING btree`,
            `ALTER OPERATOR FAMILY ${S}.fam USING btree`,
          ],
        ] as const) {
          const m = await service(name, true);
          await open(m.db, m.app);
          await m.db.asServer(make);
          await m.db.asServer(`${own} OWNER TO "${m.db.role}"`);
          expect(await open(m.db, m.app), name).toMatchObject({
            layers: { layers: 1, why: "partial" },
            could: 2,
            notMoved: "objects",
          });
        }
      },
      T,
    );

    it(
      "a schema a third role owns is not moved: unopened, as before",
      async () => {
        const { db, app } = await service("app_third", false);
        const third = roleName("app_third_other");
        made.push({ db, others: [third] });
        await open(db, app);
        await db.asServer(`CREATE ROLE "${third}" NOLOGIN`);
        await db.asServer(`ALTER SCHEMA ${S} OWNER TO "${third}"`);
        // Even where the service's role could act for it: not the service role's, so not moved.
        await db.asServer(`GRANT "${third}" TO "${db.role}" WITH INHERIT TRUE`);
        await roleLater(db, app);
        await expect(open(db, app)).rejects.toMatchObject({ reason: "unopened" });
        expect(await ownerOf(db)).toBe(third);
      },
      T,
    );

    it(
      "moved, then found reachable by the service role on its own: one layer, reaches, and said moved",
      async () => {
        const { db, app } = await service("app_reach_mv", false);
        await open(db, app);
        await roleLater(db, app);
        await db.asServer(`GRANT pg_read_all_data TO "${db.role}"`);
        expect(await open(db, app)).toEqual({
          made: false,
          layers: { layers: 1, why: "reaches" },
          moved: true,
          format: APP_FORMAT,
        });
      },
      T,
    );

    it(
      "the owner's own privilege revoked, the owner unchanged: refused as before, not taken for a move",
      async () => {
        const { db, app } = await service("app_selfrev", false);
        await open(db, app);
        await roleLater(db, app);
        await db.asRole((tx) => tx.query(`REVOKE USAGE ON SCHEMA ${S} FROM CURRENT_USER`));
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

describe("what the service log says of a tenant's storage opened (02-architecture §9 app_storage_layer)", () => {
  const opened = (more: Partial<AppStorageOpened>): AppStorageOpened => ({
    made: false,
    layers: { layers: 2 },
    format: APP_FORMAT,
    ...more,
  });
  it("made or moved, each time; could have two and was not moved, once a process; else nothing", () => {
    expect(layerToTell(opened({ made: true }), false)).toBe(true);
    expect(layerToTell(opened({ moved: true }), true)).toBe(true);
    const could = opened({ layers: { layers: 1, why: "no_role" }, could: 2, notMoved: "denied" });
    expect([layerToTell(could, false), layerToTell(could, true)]).toEqual([true, false]);
    expect(layerToTell(opened({}), false)).toBe(false);
  });
  it("a restore tells a move tried, made or not, and nothing else", () => {
    expect(moveToTell(opened({ moved: true }))).toBe(true);
    expect(
      moveToTell(opened({ layers: { layers: 1, why: "partial" }, could: 2, notMoved: "objects" })),
    ).toBe(true);
    expect(moveToTell(opened({ made: true }))).toBe(false);
    expect(moveToTell(opened({}))).toBe(false);
  });
  it("its fields: layers, why, moved, could with not_moved", () => {
    expect(layerFields("t_1", opened({ moved: true }))).toEqual({
      tenant: "t_1",
      layers: "2",
      moved: "1",
    });
    expect(
      layerFields(
        "t_1",
        opened({ layers: { layers: 1, why: "partial" }, could: 2, notMoved: "lock_timeout" }),
      ),
    ).toEqual({
      tenant: "t_1",
      layers: "1",
      why: "partial",
      could: "2",
      not_moved: "lock_timeout",
    });
  });
});
