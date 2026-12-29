// A whole tenant's deletion as this server wires it (docs/spec/02-architecture.md «Deleting a whole
// tenant (server mode)»), when the tenant's database is not there: whether it is missing or out of
// reach is told by the server the deployment records, read from the control database while the
// deletion's own transaction on it is open. The control database runs one transaction at a time,
// so a read outside that transaction would wait for it for good.
//
// Twice: the PostgreSQL backend's answers stood in for, on the test storage; and, given a server
// (`pnpm test:postgres`), the real control database, cell and databases.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  addLocalUser,
  type CellIdentity,
  type ControlDb,
  cellItem,
  checkConfigFingerprint,
  databaseOf,
  fingerprintOf,
  type ImportHold,
  type ImportHolders,
  initControlPlane,
  initLocalAccounts,
  type TenantId,
  type TenantPoolOptions,
} from "@fluxvita/saveslot-service";
import { openControlDatabase, PostgresBackend } from "@fluxvita/saveslot-store-postgres";
import { afterAll, describe, expect, it, vi } from "vitest";
import { AS_CONTROL_FORMAT_5 } from "../../service/src/control-format.fixture.ts";
import {
  secondCell,
  testCell,
  testPostgres,
} from "../../store-postgres/src/testing/test-postgres.fixture.ts";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import { oneTransaction } from "../../test-backend/src/one-transaction.fixture.ts";
import { cellBackend, cellIdentityOf, runServer } from "./run-server.ts";
import { serverCommand } from "./server-commands.ts";
import { readServerConfig, type ServerConfig } from "./server-config.ts";
import { cellDeletions } from "./server-deletions.ts";
import { testRoot } from "./test-root.fixture.ts";

type Backend = TenantPoolOptions["backend"];

const T = 60_000;
const CELL = "main";
const { root } = testRoot("saveslot-server-deletions-", T);

const holders: ImportHolders = {
  held: async () => false,
  take: async () =>
    ({ release: async () => {}, clear: async () => {} }) as Partial<ImportHold> as ImportHold,
};

const configOf = (cell: ServerConfig["cell"], control: string): ServerConfig => ({
  control: { cell, database: control },
  cell,
  cellName: CELL,
  publicUrl: "http://127.0.0.1:8080",
  handleKeyFile: join(root, "handle-key"),
  listen: { host: "127.0.0.1", port: 0 },
  trustedProxies: [],
  allowedOrigins: [],
  shutdown: { drainSeconds: 0, timeoutSeconds: 30 },
  tenants: { maxOpen: 50, idleSeconds: 300 },
  residueRewriteLimitMb: 64,
});

/** Records, as a server's start does, which server the cell is on. */
const record = (db: ControlDb, cell: CellIdentity) =>
  checkConfigFingerprint(
    db,
    fingerprintOf({
      trustedProxies: [],
      publicUrl: "http://127.0.0.1:8080",
      allowedOrigins: [],
      handleKeyIds: [],
      deletionGraceS: 0,
      cell,
      appRole: "saveslot_app",
      sqlRole: "saveslot_sql",
      recentLoginSeconds: 600,
    }),
    { exclusive: true },
  );

/** Forgets which server the cell is on. */
const forget = (db: ControlDb) =>
  db.write((tx) => tx.query("DELETE FROM control_meta WHERE key = 'config_fingerprint'"));

const deletionsOf = (
  config: ServerConfig,
  db: ControlDb,
  backend: Backend,
  cellIdentity: () => Promise<CellIdentity>,
) =>
  cellDeletions({
    config,
    db,
    holders,
    backend,
    external: false,
    discardDatabase: async () => {},
    cellIdentity,
  });

const stateOf = async (db: ControlDb, tenant: TenantId) =>
  (
    await db.read((tx) =>
      tx.query<{ state: string; deletion_unconfirmed: string | null }>(
        "SELECT state, deletion_unconfirmed FROM tenants WHERE id = $1",
        [tenant],
      ),
    )
  ).rows[0];

describe("a tenant whose database is not there, on the server the deployment records", () => {
  const RECORDED: CellIdentity = { by: "system_identifier", value: "7001" };

  async function deployment() {
    mkdirSync(root, { recursive: true });
    const store = await testBackend().open(
      { kind: "pglite", dir: join(root, "control") },
      { create: true },
    );
    const db = oneTransaction(store);
    const cp = await initControlPlane(store);
    const accounts = await initLocalAccounts(store);
    await record(store, RECORDED);
    const missing = new Set<string>();
    // The PostgreSQL backend to `cellDeletions`, which asks that of it; its databases, the test's.
    const backend: Backend = Object.assign(Object.create(PostgresBackend.prototype), {
      open: async (ref: Parameters<Backend["open"]>[0], o: { create?: boolean }) => {
        if (ref.kind !== "postgres") throw new Error("a server tenant's storage is a database");
        if (missing.has(ref.database)) {
          throw Object.assign(new Error("no database"), {
            code: "store_not_found",
            sqlState: "3D000",
          });
        }
        return testBackend().open({ kind: "pglite", dir: join(root, ref.database) }, o);
      },
    });
    const user = async (name: string) =>
      (
        await addLocalUser(accounts, {
          control: cp,
          backend,
          name,
          password: "correct horse battery",
          cell: CELL,
          cells: new Set([CELL]),
          now: new Date().toISOString(),
          holders,
        })
      ).tenant;
    return { store, db, missing, backend, user };
  }

  it(
    "a start is refused as missing and taken with the operator's word; one due is left unconfirmed; another server's cell: out of reach",
    async () => {
      const { store, db, missing, backend, user } = await deployment();
      try {
        const config = configOf({ host: "127.0.0.1", user: "saveslot" }, "control");
        const d = deletionsOf(config, db, backend, async () => RECORDED);
        const robin = await user("robin");
        const sam = await user("sam");
        expect(await d.start({ tenant: sam }, { graceS: 0 })).toMatchObject({ kind: "started" });
        missing.add(databaseOf(robin));
        missing.add(databaseOf(sam));

        await expect(d.start({ tenant: robin }, { graceS: 60 })).rejects.toMatchObject({
          code: "refused",
          why: "database_missing",
        });
        expect(await d.carryOut(sam)).toBe("unconfirmed");
        expect(await stateOf(store, sam)).toEqual({
          state: "unconfirmed",
          deletion_unconfirmed: "database_missing",
        });
        // The cell on a server that is not the recorded one: not taken for missing.
        const elsewhere = deletionsOf(config, db, backend, async () => ({
          by: "system_identifier",
          value: "7002",
        }));
        await expect(
          elsewhere.start({ tenant: robin }, { graceS: 60, databaseMissing: true }),
        ).rejects.toMatchObject({ code: "unavailable", why: "unreachable" });
        expect(
          await d.start({ tenant: robin }, { graceS: 60, databaseMissing: true }),
        ).toMatchObject({ kind: "started" });
        expect(db.nested()).toBe(0);
      } finally {
        await store.close();
      }
    },
    T,
  );
});

const cell = testCell();
describe.skipIf(cell === undefined)("the same on PostgreSQL, the database dropped", () => {
  const pg = testPostgres(cell);
  const made: string[] = [];
  afterAll(async () => {
    for (const name of made) await pg.admin(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  }, T);

  async function deployment(at: ServerConfig["cell"] = pg.cell) {
    const control = pg.name();
    const db = await openControlDatabase(pg.cell, control, { create: true });
    const cp = await initControlPlane(db);
    const accounts = await initLocalAccounts(db);
    const config = configOf(at, control);
    const backend = cellBackend(config, () => {});
    const identity = () => cellIdentityOf(backend, config);
    await record(db, await identity());
    const user = async (name: string) => {
      const { tenant } = await addLocalUser(accounts, {
        control: cp,
        backend,
        name,
        password: "correct horse battery",
        cell: CELL,
        cells: new Set([CELL]),
        now: new Date().toISOString(),
        holders,
      });
      made.push(databaseOf(tenant));
      return tenant;
    };
    const exists = async (t: TenantId) =>
      (await pg.admin("SELECT 1 FROM pg_database WHERE datname = $1", [databaseOf(t)])).rows
        .length === 1;
    const open = (t: TenantId, o: { lockWaitMs?: number } = {}) =>
      backend.open({ kind: "postgres", cell: CELL, database: databaseOf(t) }, o);
    /** Another connection's transaction holding the tenant's lock; gives what lets it go. */
    const lockHeld = async (t: TenantId) => {
      const store = await open(t);
      let go = () => {};
      let taken = () => {};
      const has = new Promise<void>((r) => {
        taken = r;
      });
      const held = new Promise<void>((r) => {
        go = r;
      });
      const w = store.write(async (tx) => {
        await tx.query("SELECT 1");
        taken();
        await held;
      });
      await has;
      return async () => {
        go();
        await w;
        await store.close();
      };
    };
    const d = deletionsOf(config, db, backend, identity);
    return { db, user, exists, open, lockHeld, identity, d, backend, config };
  }

  it(
    "a start is refused as missing and taken with the operator's word; one due is left unconfirmed",
    async () => {
      const { db, user, d } = await deployment();
      try {
        const robin = await user("robin");
        const sam = await user("sam");
        expect(await d.start({ tenant: sam }, { graceS: 0 })).toMatchObject({ kind: "started" });
        for (const t of [robin, sam]) {
          await pg.admin(`DROP DATABASE "${databaseOf(t)}" WITH (FORCE)`);
        }
        await expect(d.start({ tenant: robin }, { graceS: 60 })).rejects.toMatchObject({
          code: "refused",
          why: "database_missing",
        });
        expect(await d.carryOut(sam)).toBe("unconfirmed");
        expect(await stateOf(db, sam)).toMatchObject({ deletion_unconfirmed: "database_missing" });
        expect(
          await d.start({ tenant: robin }, { graceS: 60, databaseMissing: true }),
        ).toMatchObject({ kind: "started" });
      } finally {
        await db.close();
      }
    },
    T,
  );

  it.each([true, false])(
    "the cell on another server than the one the row records, or none recorded there: nothing dropped, still at ③; that one again: still there while the deployment records another, done once it records that one, or none (recorded: %s)",
    async (records) => {
      const { db, user, exists, open, identity, d } = await deployment();
      try {
        const robin = await user("robin");
        // Before ①, none recorded by the deployment: which server it is cannot be told.
        await forget(db);
        const s = await d.start({ tenant: robin }, { graceS: 0 });
        if (s.kind === "no_tenant") throw new Error("a tenant");
        expect(await d.carryOut(robin)).toBe("retry");
        expect(await stateOf(db, robin)).toMatchObject({ state: "deleting" });
        await record(db, await identity());
        // Past ①, stopped at ③ by a connection still open.
        const other = await open(robin);
        expect(await d.carryOut(robin)).toBe("retry");
        await other.close();
        expect(await stateOf(db, robin)).toMatchObject({ state: "purging" });

        const server = async (v: string | null) => {
          await db.write((tx) =>
            tx.query("UPDATE tenants SET deletion_server = $2 WHERE id = $1", [robin, v]),
          );
        };
        const its = cellItem(await identity());
        for (const v of [null, cellItem({ by: "system_identifier", value: "7002" })]) {
          await server(v);
          expect(await d.carryOut(robin)).toBe("retry");
          expect(await exists(robin)).toBe(true);
          expect(await d.status(s.deletion)).toMatchObject({
            state: "purging",
            waiting: "other_server",
          });
        }
        await server(its);
        // The row's server, still up, while the servers were started on another since.
        await forget(db);
        await record(db, { by: "system_identifier", value: "7002" });
        expect(await d.carryOut(robin)).toBe("retry");
        expect(await exists(robin)).toBe(true);
        expect(await d.status(s.deletion)).toMatchObject({
          state: "purging",
          waiting: "other_server",
        });
        await forget(db);
        if (records) await record(db, await identity());
        expect(await d.carryOut(robin)).toMatchObject({ deletion: s.deletion });
        expect(await exists(robin)).toBe(false);
      } finally {
        await db.close();
      }
    },
    T,
  );

  it(
    "a dead import to finish first, the tenant's lock never let go: a start answers in seconds",
    async () => {
      const { db, user, lockHeld } = await deployment();
      let letGo: (() => Promise<void>) | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const robin = await user("robin");
        // Taken once the storage was looked at, before the import is finished on it.
        const config = configOf(pg.cell, "unused");
        const backend = cellBackend(config, () => {});
        let opened = 0;
        const between: Backend = Object.assign(Object.create(PostgresBackend.prototype), {
          open: async (...a: Parameters<Backend["open"]>) => {
            if (++opened === 2) letGo = await lockHeld(robin);
            return backend.open(...a);
          },
        });
        await db.write((tx) =>
          tx.query("UPDATE tenants SET import_holder = 'im_gone' WHERE id = $1", [robin]),
        );
        const starting = deletionsOf(config, db, between, () => cellIdentityOf(backend, config))
          .start({ tenant: robin }, { graceS: 60 })
          .catch((e: unknown) => e);
        const late = new Promise((r) => {
          timer = setTimeout(() => r("still waiting"), 20_000);
        });
        expect(await Promise.race([starting, late])).toMatchObject({
          code: "unavailable",
          why: "unreachable",
        });
        expect(opened).toBe(2);
        expect(await stateOf(db, robin)).toMatchObject({ state: "active" });
      } finally {
        clearTimeout(timer);
        await letGo?.();
        await db.close();
      }
    },
    2 * T,
  );

  it(
    "a tenant's lock never let go: a start and a withdrawal answer in seconds, a scan goes on to the next tenant, and the control database is free meanwhile",
    async () => {
      const { db, user, exists, open, lockHeld, d } = await deployment();
      const letGo: (() => Promise<void>)[] = [];
      // Far past the wait of a few seconds.
      const soon = async <R>(p: Promise<R>): Promise<R> => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<never>((_, no) => {
          // Wide, for a slow machine: a lock never let go is past any bound.
          timer = setTimeout(() => no(new Error("still waiting for the lock")), 60_000);
        });
        try {
          return await Promise.race([p, late]);
        } finally {
          clearTimeout(timer);
        }
      };
      try {
        const [robin, sam, alex, quinn] = [
          await user("robin"),
          await user("sam"),
          await user("alex"),
          await user("quinn"),
        ];
        // Sam's falls due first, so the scan meets it before Alex's.
        await d.start({ tenant: sam }, { graceS: 0 });
        await d.start({ tenant: alex }, { graceS: 0 });
        const q = await d.start({ tenant: quinn }, { graceS: 3600 });
        if (q.kind === "no_tenant") throw new Error("a tenant");
        // The bound is the opening's only: the storage handed on waits as any other.
        const bounded = await open(robin, { lockWaitMs: 1_234 });
        const wait = await bounded.read((tx) =>
          tx.query<{ v: string }>("SELECT current_setting('lock_timeout') AS v"),
        );
        await bounded.close();
        expect(wait.rows).toEqual([{ v: "0" }]);

        for (const t of [robin, sam, quinn]) letGo.push(await lockHeld(t));

        const starting = soon(d.start({ tenant: robin }, { graceS: 60 })).catch((e: unknown) => e);
        // Its row neither locked nor the one control connection taken while it waits.
        await new Promise((r) => setTimeout(r, 1_000));
        const asked = performance.now();
        await db.write((tx) =>
          tx.query("SELECT 1 FROM tenants WHERE id = $1 FOR UPDATE NOWAIT", [robin]),
        );
        expect(performance.now() - asked).toBeLessThan(2_000);
        expect(await starting).toMatchObject({ code: "unavailable", why: "unreachable" });
        expect(await stateOf(db, robin)).toMatchObject({ state: "active" });

        const failed: unknown[] = [];
        await soon(
          d.scan(
            () => {},
            (_, f) => failed.push(f),
          ),
        );
        expect(failed).toEqual([]);
        expect(await stateOf(db, sam)).toMatchObject({ state: "deleting" });
        expect(await stateOf(db, alex)).toBeUndefined();
        expect(await exists(alex)).toBe(false);

        expect(await soon(d.withdraw(q.deletion))).toMatchObject({ kind: "withdrawal_pending" });

        // Let go: each is finished.
        for (const f of letGo.splice(0)) await f();
        await d.scan(
          () => {},
          (_, f) => failed.push(f),
        );
        expect(failed).toEqual([]);
        expect(await stateOf(db, sam)).toBeUndefined();
        expect(await stateOf(db, quinn)).toMatchObject({ state: "active" });
        // The opening's own bound is not left on the storage's connection.
        expect(await d.start({ tenant: robin }, { graceS: 60 })).toMatchObject({ kind: "started" });
      } finally {
        for (const f of letGo) await f();
        await db.close();
      }
    },
    5 * T,
  );

  it(
    "at ①, the server asked on the tenant's own connection, and compared with the one recorded",
    async () => {
      const { db, user, backend, config, identity } = await deployment();
      try {
        const robin = await user("robin");
        // What the maintenance database's connection would say is not asked.
        const d = deletionsOf(config, db, backend, async () => {
          throw new Error("asked on another connection");
        });
        const s = await d.start({ tenant: robin }, { graceS: 0 });
        if (s.kind === "no_tenant") throw new Error("a tenant");
        await forget(db);
        await record(db, { by: "system_identifier", value: "7002" });
        expect(await d.carryOut(robin)).toBe("retry");
        expect(await d.status(s.deletion)).toMatchObject({
          state: "deleting",
          waiting: "other_server",
        });
        await forget(db);
        await record(db, await identity());
        expect(await d.carryOut(robin)).toMatchObject({ deletion: s.deletion });
      } finally {
        await db.close();
      }
    },
    T,
  );

  it(
    "the grant to read the system identifier taken in one database or the other, or after ①: a server recorded by its address is known by that; one recorded by the identifier waits, saying why, and goes on once it is given again",
    async () => {
      const role = `zz_${pg.name()}`.slice(0, 63);
      await pg.admin(`CREATE ROLE "${role}" LOGIN CREATEDB`);
      // On a maintenance database of its own: the grant is per database, and others' tests ask too.
      const maintenance = pg.name();
      await pg.admin(`CREATE DATABASE "${maintenance}"`);
      const grant = (database: string, on: boolean) =>
        pg.sql(
          database,
          `${on ? "GRANT" : "REVOKE"} EXECUTE ON FUNCTION pg_control_system() ${on ? "TO" : "FROM"} PUBLIC`,
        );
      const x = await deployment({ ...pg.cell, user: role, maintenanceDatabase: maintenance });
      const { db, user, open, exists, identity, d } = x;
      const begin = async (name: string) => {
        const t = await user(name);
        const s = await d.start({ tenant: t }, { graceS: 0 });
        if (s.kind === "no_tenant") throw new Error("a tenant");
        return { t, deletion: s.deletion };
      };
      const waits = async (e: { t: TenantId; deletion: string }, state: string) => {
        expect(await d.carryOut(e.t)).toBe("retry");
        expect(await d.status(e.deletion)).toMatchObject({ state, waiting: "identity_unreadable" });
        expect(await exists(e.t)).toBe(true);
        // No word on that server is taken: nothing says it is another one.
        expect(await d.start({ tenant: e.t }, { graceS: 0, databaseMissing: true })).toMatchObject({
          kind: "in_progress",
        });
        expect(await d.status(e.deletion)).not.toHaveProperty("declared");
      };
      try {
        // Refused in the tenant's own database only: ① waits.
        const a = await begin("robin");
        await grant(databaseOf(a.t), false);
        await waits(a, "deleting");
        await grant(databaseOf(a.t), true);
        expect(await d.carryOut(a.t)).toMatchObject({ deletion: a.deletion });
        // Refused in the maintenance database after ①: ③ waits.
        const b = await begin("sam");
        const held = await open(b.t);
        expect(await d.carryOut(b.t)).toBe("retry");
        await held.close();
        await grant(maintenance, false);
        await waits(b, "purging");
        await grant(maintenance, true);
        expect(await d.carryOut(b.t)).toMatchObject({ deletion: b.deletion });
        expect(await exists(b.t)).toBe(false);
        // Recorded by its address, the identifier read again since: the same server.
        await grant(maintenance, false);
        await forget(db);
        await record(db, await identity());
        const c = await begin("alex");
        const kept = await open(c.t);
        expect(await d.carryOut(c.t)).toBe("retry");
        await kept.close();
        expect(await d.status(c.deletion)).toMatchObject({ state: "purging" });
        await grant(maintenance, true);
        expect(await d.carryOut(c.t)).toMatchObject({ deletion: c.deletion });
        expect(await exists(c.t)).toBe(false);
      } finally {
        await db.close();
        for (const name of made) await pg.admin(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
        await pg.admin(`DROP DATABASE IF EXISTS "${maintenance}" WITH (FORCE)`);
        await pg.admin(`DROP OWNED BY "${role}"`);
        await pg.admin(`DROP ROLE "${role}"`);
      }
    },
    2 * T,
  );
});

const second = secondCell();
describe.skipIf(cell === undefined || second === undefined)(
  "the cell's address changed to another PostgreSQL server, the whole server process stopped and started",
  () => {
    const pg = testPostgres(cell);
    const made: string[] = [];
    afterAll(async () => {
      for (const name of made) await pg.admin(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    }, T);
    const url = (c: NonNullable<typeof cell>, database: string) => {
      const who = `${encodeURIComponent(c.user)}${typeof c.password !== "string" ? "" : `:${encodeURIComponent(c.password)}`}`;
      return c.host.startsWith("/")
        ? `postgres://${who}@/${database}?host=${encodeURIComponent(c.host)}`
        : `postgres://${who}@${c.host}:${c.port ?? 5432}/${database}`;
    };
    let n = 0;

    /** A deployment on the first server, not started yet: its control database, commands and process. */
    async function deployed() {
      const control = pg.name();
      await (await openControlDatabase(pg.cell, control, { create: true })).close();
      const keys = join(root, `restart-keys${n++}`);
      mkdirSync(keys, { recursive: true, mode: 0o700 });
      const on = (c: NonNullable<typeof cell>) => ({
        SAVESLOT_CONTROL_DATABASE_URL: url(pg.cell, control),
        SAVESLOT_CELL_DATABASE_URL: url(c, c.maintenanceDatabase ?? "postgres"),
        SAVESLOT_PUBLIC_URL: "http://127.0.0.1:8080",
        SAVESLOT_HANDLE_KEY_FILE: join(keys, "handle-key"),
      });
      const [first, other] = [on(pg.cell), on(second as NonNullable<typeof cell>)];
      const run = async (env: Record<string, string>, argv: string[], asked?: string[]) => {
        let out = "";
        let err = "";
        const code = await serverCommand(argv, {
          env,
          out: (l) => {
            out += `${l}\n`;
          },
          err: (l) => {
            err += `${l}\n`;
          },
          // Asked, given: what it is asked kept, and answered yes.
          terminal: () =>
            asked === undefined
              ? undefined
              : {
                  readHidden: async (prompt: string) => {
                    asked.push(prompt);
                    return "y";
                  },
                  close: () => {},
                },
        });
        return { code, out, err };
      };
      /** The server process on `env`, its events kept, scanning often. */
      const serve = async (env: Record<string, string>) => {
        const events: { event: string; fields: Record<string, string> }[] = [];
        const s = await runServer({
          config: {
            ...readServerConfig(env),
            listen: { host: "127.0.0.1", port: 0 },
            shutdown: { drainSeconds: 0, timeoutSeconds: 30 },
          },
          version: "0.0.0-test",
          warn: (event, fields) => events.push({ event, fields: { ...fields } }),
          testing: { deletionScanMs: 200 },
        });
        const told = (event: string, deletion: string) =>
          vi.waitFor(
            () => {
              const e = events.find((x) => x.event === event && x.fields["deletion"] === deletion);
              if (e === undefined) throw new Error(`no ${event}: ${JSON.stringify(events)}`);
              return e;
            },
            { timeout: 30_000, interval: 100 },
          );
        return { s, events, told };
      };
      expect((await run(first, ["init"])).code).toBe(0);
      const add = async (name: string) => {
        const file = join(keys, `pw-${name}`);
        writeFileSync(file, "correct horse battery", { mode: 0o600 });
        const r = await run(first, ["user", "add", name, "--password-file", file]);
        expect(r.code, r.err).toBe(0);
        const tenant = /tenant (tn_\w+)/.exec(r.out)?.[1] as TenantId;
        made.push(databaseOf(tenant));
        return tenant;
      };
      return { control, first, other, run, serve, add };
    }

    /** A deployment on the first server, and a tenant of it stopped at ③ by a connection open. */
    async function stopped() {
      const { control, first, other, run, serve, add } = await deployed();
      const robin = await add("robin");
      // The server started once: which server the cell is on is recorded.
      await (await serve(first)).s.close();
      const config = readServerConfig(first);
      const open = await cellBackend(config, () => {}).open(
        { kind: "postgres", cell: config.cellName, database: databaseOf(robin) },
        {},
      );
      const started = await run(first, [
        "tenant",
        "delete",
        "--user",
        "robin",
        "--grace",
        "0",
        "--yes",
      ]);
      await open.close();
      expect(started.out).toContain("the running servers finish what is left");
      const deletion = /Started deletion (td_\w+)/.exec(started.out)?.[1] as string;
      const exists = async () =>
        (await pg.admin("SELECT 1 FROM pg_database WHERE datname = $1", [databaseOf(robin)])).rows
          .length === 1;
      return { control, first, other, run, serve, robin, deletion, exists };
    }

    it.each(["made by this version", "upgraded from format 5"])(
      "the receipt alone says how the storage was at the start and what the drop left, not who dropped a database; the control database %s",
      async (made) => {
        const { control, first, run, serve, add } = await deployed();
        if (made !== "made by this version") await pg.sql(control, AS_CONTROL_FORMAT_5);
        // Started once: upgraded, and which server the cell is on recorded.
        await (await serve(first)).s.close();
        const [robin, sam, kim, lee] = [
          await add("robin"),
          await add("sam"),
          await add("kim"),
          await add("lee"),
        ];
        await pg.sql(control, `UPDATE tenants SET state = 'creating' WHERE id = '${lee}'`);
        for (const t of [sam, kim, lee])
          await pg.admin(`DROP DATABASE "${databaseOf(t)}" WITH (FORCE)`);
        const started = "started without the tenant's storage";
        const lost = "The tenant's database was not there when the deletion started";
        const never = "The tenant's creation had not finished when the deletion started";
        const there = "none of the tenant's databases is left on its server";
        const found = "If a database of the tenant's name was on its server";
        const start = (t: TenantId, ...more: string[]) =>
          run(first, ["tenant", "delete", "--tenant", t, "--yes", ...more]);
        expect(await start(kim, "--grace", "3600", "--database-missing")).toMatchObject({
          code: 0,
        });
        expect((await run(first, ["tenant", "delete", "--list"])).out).toContain(started);
        expect((await run(first, ["tenant", "delete", "--status", kim])).out).toContain(started);

        const one = await start(robin, "--grace", "0");
        const two = await start(sam, "--grace", "0", "--database-missing");
        const three = await start(lee, "--grace", "0");
        const left = await pg.sql(
          control,
          "SELECT t.id, a.name FROM tenants t FULL JOIN accounts a ON a.id = t.owner",
        );
        expect(left.rows).toEqual([{ id: kim, name: "kim" }]);
        const all = [lost, never, there, found];
        for (const [t, said, says] of [
          [robin, one.out, [there]],
          [sam, two.out, [lost, found]],
          [lee, three.out, [never, found]],
        ] as const) {
          const receipt = (await run(first, ["tenant", "delete", "--status", t])).out;
          expect(receipt).toContain(": done");
          for (const text of [said, receipt]) {
            expect(all.filter((x) => text.includes(x))).toEqual(says);
            expect(text).not.toContain("saveslot dropped");
          }
        }
      },
      3 * T,
    );

    it(
      "not said to be done: it waits and says why, the others served; the address put back, it is dropped",
      async () => {
        const { first, other, run, serve, robin, deletion, exists } = await stopped();
        const b = await serve(other);
        try {
          const e = await b.told("tenant_deletion_waiting", deletion);
          expect(e.fields).toEqual({ tenant: robin, deletion, why: "other_server" });
          expect(b.events.map((x) => x.event)).not.toContain("tenant_deleted");
        } finally {
          await b.s.close();
        }
        expect(await exists()).toBe(true);
        for (const ask of [["--list"], ["--status", deletion]]) {
          const said = await run(other, ["tenant", "delete", ...ask]);
          expect(said.out).toContain("being carried out (other_server: ");
        }
        const a = await serve(first);
        try {
          expect((await a.told("tenant_deleted", deletion)).fields["residue"]).not.toBe(
            "declared_missing",
          );
        } finally {
          await a.s.close();
        }
        expect(await exists()).toBe(false);
      },
      3 * T,
    );

    const there = testPostgres(second);
    /** The tenant's database made on the second server, as a move of the instance leaves it. */
    const moveAlong = async (tenant: TenantId, freeze: string | undefined) => {
      const name = databaseOf(tenant);
      const on = cellBackend(configOf(second as ServerConfig["cell"], "unused"), () => {});
      await (
        await on.open({ kind: "postgres", cell: CELL, database: name }, { create: true })
      ).close();
      await there.sql(name, "DELETE FROM meta WHERE key IN ('tenant_id', 'deletion_freeze')");
      await there.sql(name, `INSERT INTO meta (key, value) VALUES ('tenant_id', '${tenant}')`);
      if (freeze !== undefined)
        await there.sql(
          name,
          `INSERT INTO meta (key, value) VALUES ('deletion_freeze', '${freeze}')`,
        );
    };
    const isThere = async (tenant: TenantId) =>
      (await there.admin("SELECT 1 FROM pg_database WHERE datname = $1", [databaseOf(tenant)])).rows
        .length === 1;
    afterAll(async () => {
      for (const name of made) await there.admin(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    }, T);
    /** Waiting at ③ on the second server; what the operator then says. */
    async function waiting() {
      const x = await stopped();
      const b = await x.serve(x.other);
      try {
        await b.told("tenant_deletion_waiting", x.deletion);
      } finally {
        await b.s.close();
      }
      const again = ["tenant", "delete", "--tenant", x.robin, "--yes"];
      return {
        ...x,
        again: () => x.run(x.other, again),
        declare: () => x.run(x.other, [...again, "--database-missing"]),
        status: async () =>
          (await x.run(x.other, ["tenant", "delete", "--status", x.deletion])).out,
      };
    }

    it(
      "moved with its databases, the servers started there, and a round run on the former server, still up: nothing dropped on either; that one in use again: dropped there",
      async () => {
        const { control, first, serve, robin, deletion, exists } = await waiting();
        await moveAlong(robin, deletion);
        const config = readServerConfig(first);
        const db = await openControlDatabase(config.control.cell, control, {});
        try {
          const onFirst = cellBackend(config, () => {});
          const d = deletionsOf(config, db, onFirst, () => cellIdentityOf(onFirst, config));
          expect(await d.carryOut(robin)).toBe("retry");
          expect(await d.status(deletion)).toMatchObject({
            state: "purging",
            waiting: "other_server",
          });
        } finally {
          await db.close();
        }
        expect([await exists(), await isThere(robin)]).toEqual([true, true]);
        const a = await serve(first);
        try {
          await a.told("tenant_deleted", deletion);
        } finally {
          await a.s.close();
        }
        expect(await exists()).toBe(false);
      },
      3 * T,
    );

    it(
      "that server gone for good: --database-missing again ends it, none on the one in use, the receipt saying it was declared",
      async () => {
        const { other, run, robin, again, status, exists } = await waiting();
        expect((await again()).out).toContain("A deletion is in progress already");
        const asked: string[] = [];
        const declared = await run(
          other,
          ["tenant", "delete", "--tenant", robin, "--database-missing"],
          asked,
        );
        expect(asked).toEqual([
          "Is the database server this tenant's databases were on gone for good? [y/N] ",
        ]);
        expect(declared.out).not.toMatch(/export (it )?first/i);
        expect(declared.code).toBe(0);
        expect(declared.err).toContain('"tenant_deletion_declared_missing"');
        expect(declared.out).toContain("the server in use has none of them");
        expect(await status()).toContain("the server in use has none of them");
        // Nothing was done on the server it was on.
        expect(await exists()).toBe(true);
      },
      3 * T,
    );

    it(
      "its databases moved along to the server in use: dropped there, also after a stop between the row and the drop; the former server waits its turn no more",
      async () => {
        const { first, other, serve, robin, deletion, declare, status, exists } = await waiting();
        await moveAlong(robin, deletion);
        const held = await cellBackend(
          configOf(second as ServerConfig["cell"], "unused"),
          () => {},
        ).open({ kind: "postgres", cell: CELL, database: databaseOf(robin) }, {});
        const said = await declare();
        expect(said.code).toBe(0);
        expect(said.out).toContain("the running servers finish what is left");
        await held.close();
        // The former address meanwhile: that is another server now, and it is left as it is.
        const a = await serve(first);
        try {
          await a.told("tenant_deletion_waiting", deletion);
        } finally {
          await a.s.close();
        }
        expect(await exists()).toBe(true);
        expect(await isThere(robin)).toBe(true);
        const b = await serve(other);
        try {
          expect((await b.told("tenant_deleted", deletion)).fields).toMatchObject({
            declared: "moved",
          });
        } finally {
          await b.s.close();
        }
        expect(await isThere(robin)).toBe(false);
        expect(await status()).toContain("SaveSlot found them on the server in use");
      },
      4 * T,
    );

    it(
      "declared with the command's address on another server than the deployment's, whether or not the tenant's databases are there: nothing completed, moved or dropped, and said so; the servers find the copy on theirs",
      async () => {
        for (const there1 of [true, false]) {
          const { first, other, run, serve, robin, deletion, exists, status } = await waiting();
          await moveAlong(robin, deletion);
          // The first server plays a third one: neither the former one nor the deployment's.
          const control = new URL(first.SAVESLOT_CONTROL_DATABASE_URL).pathname.slice(1);
          await pg.sql(
            control,
            `UPDATE tenants SET deletion_server = 'system_identifier:${"0".repeat(64)}' WHERE deletion = '${deletion}'`,
          );
          if (!there1) await pg.admin(`DROP DATABASE "${databaseOf(robin)}" WITH (FORCE)`);
          const said = await run(first, [
            "tenant",
            "delete",
            "--tenant",
            robin,
            "--yes",
            "--database-missing",
          ]);
          expect(said.code).toBe(0);
          expect(said.out).toContain("leads to another database server than the one the servers");
          expect(await status()).toContain("being carried out (other_server: ");
          expect([await exists(), await isThere(robin)]).toEqual([there1, true]);
          const b = await serve(other);
          try {
            expect((await b.told("tenant_deleted", deletion)).fields).toMatchObject({
              declared: "moved",
            });
          } finally {
            await b.s.close();
          }
          expect([await exists(), await isThere(robin)]).toEqual([there1, false]);
        }
      },
      8 * T,
    );

    it(
      "declared with the command still on the former server's address, that one up: nothing dropped or completed, and said so; then the servers go by theirs, the new one or the former put back",
      async () => {
        for (const back of [false, true]) {
          const { first, other, run, serve, robin, deletion, exists, status } = await waiting();
          await moveAlong(robin, deletion);
          const said = await run(first, [
            "tenant",
            "delete",
            "--tenant",
            robin,
            "--yes",
            "--database-missing",
          ]);
          expect(said.code).toBe(0);
          expect(said.out).toContain("leads to another database server than the one the servers");
          expect(await status()).toContain("you declared that one gone");
          expect([await exists(), await isThere(robin)]).toEqual([true, true]);
          const b = await serve(back ? first : other);
          try {
            const { fields } = await b.told("tenant_deleted", deletion);
            expect(fields["declared"]).toBe(back ? undefined : "moved");
          } finally {
            await b.s.close();
          }
          expect([await exists(), await isThere(robin)]).toEqual([!back, back]);
        }
      },
      8 * T,
    );

    it(
      "a database of its name there without this deletion's freeze: kept, saying why; dropped by hand, it ends",
      async () => {
        for (const freeze of [undefined, "td_another"]) {
          const { other, serve, robin, deletion, declare, status } = await waiting();
          await moveAlong(robin, freeze);
          expect((await declare()).out).toContain("the running servers finish what is left");
          expect(await status()).toContain("(databases_unrecognized: ");
          expect(await isThere(robin)).toBe(true);
          await there.admin(`DROP DATABASE "${databaseOf(robin)}"`);
          const b = await serve(other);
          try {
            expect((await b.told("tenant_deleted", deletion)).fields).toMatchObject({
              residue: "not_run",
              declared: "gone",
            });
          } finally {
            await b.s.close();
          }
        }
      },
      6 * T,
    );
  },
);

const residueCell = testCell();
describe.skipIf(residueCell === undefined || second === undefined)(
  "the cell on another server between the drop and the instance's step",
  () => {
    const pg = testPostgres(residueCell);
    it.each([
      ["the cell leads to another server", "cell"],
      ["the servers were started on another one, which the deployment records now", "record"],
    ] as const)(
      "%s: nothing run there, still at ③",
      async (_, moved) => {
        const control = pg.name();
        const db = await openControlDatabase(pg.cell, control, { create: true });
        try {
          const cp = await initControlPlane(db);
          const accounts = await initLocalAccounts(db);
          const fixed = configOf(pg.cell, control);
          const backend = cellBackend(fixed, () => {});
          const identity = () => cellIdentityOf(backend, fixed);
          await record(db, await identity());
          const { tenant } = await addLocalUser(accounts, {
            control: cp,
            backend,
            name: "robin",
            password: "correct horse battery",
            cell: CELL,
            cells: new Set([CELL]),
            now: new Date().toISOString(),
            holders,
          });
          // ③'s first connection to the first server, its next ones to the second, once ① is past.
          let past = false;
          let asked = 0;
          let recorded = false;
          const config: ServerConfig = {
            ...fixed,
            get cell() {
              return past && asked++ > 0 && moved === "cell"
                ? (second as ServerConfig["cell"])
                : fixed.cell;
            },
          };
          const watched: ControlDb = {
            read: async (fn) => {
              if (moved === "record" && asked === 2 && !recorded) {
                recorded = true;
                await forget(db);
                await record(db, { by: "system_identifier", value: "7002" });
              }
              return db.read(fn);
            },
            write: async (fn) => {
              const r = await db.write(fn);
              past = (await stateOf(db, tenant))?.state === "purging";
              return r;
            },
          };
          const d = deletionsOf(config, watched, backend, identity);
          const s = await d.start({ tenant }, { graceS: 0 });
          if (s.kind === "no_tenant") throw new Error("a tenant");
          expect(await d.carryOut(tenant)).toBe("retry");
          expect(asked).toBe(2);
          expect(recorded).toBe(moved === "record");
          const left = await pg.admin("SELECT 1 FROM pg_database WHERE datname = $1", [
            databaseOf(tenant),
          ]);
          expect(left.rows).toEqual([]);
          expect(await d.status(s.deletion)).toMatchObject({
            state: "purging",
            waiting: "other_server",
          });
        } finally {
          await db.close();
        }
      },
      T,
    );
  },
);
