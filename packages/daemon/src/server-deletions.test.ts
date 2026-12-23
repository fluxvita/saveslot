// A whole tenant's deletion as this server wires it (docs/spec/02-architecture.md «Deleting a whole
// tenant (server mode)»), when the tenant's database is not there: whether it is missing or out of
// reach is told by the server the deployment records, read from the control database while the
// deletion's own transaction on it is open. The control database runs one transaction at a time,
// so a read outside that transaction would wait for it for good.
//
// Twice: the PostgreSQL backend's answers stood in for, on the test storage; and, given a server
// (`pnpm test:postgres`), the real control database, cell and databases.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  addLocalUser,
  type CellIdentity,
  type ControlDb,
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
import { afterAll, describe, expect, it } from "vitest";
import { testCell, testPostgres } from "../../store-postgres/src/testing/test-postgres.fixture.ts";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import { oneTransaction } from "../../test-backend/src/one-transaction.fixture.ts";
import { cellBackend, cellIdentityOf } from "./run-server.ts";
import type { ServerConfig } from "./server-config.ts";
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

  async function deployment() {
    const control = pg.name();
    const db = await openControlDatabase(pg.cell, control, { create: true });
    const cp = await initControlPlane(db);
    const accounts = await initLocalAccounts(db);
    const config = configOf(pg.cell, control);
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
    return { db, user, exists, open, lockHeld, identity, d };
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

  it(
    "the cell on another server than the one recorded, once past the point of no return: nothing dropped, still at ③; the recorded one again: done",
    async () => {
      const { db, user, exists, open, identity, d } = await deployment();
      try {
        const robin = await user("robin");
        const s = await d.start({ tenant: robin }, { graceS: 0 });
        if (s.kind === "no_tenant") throw new Error("a tenant");
        // Past ①, stopped at ③ by a connection still open.
        const other = await open(robin);
        expect(await d.carryOut(robin)).toBe("retry");
        await other.close();
        expect(await stateOf(db, robin)).toMatchObject({ state: "purging" });

        await forget(db);
        // None recorded: which server it is cannot be told.
        expect(await d.carryOut(robin)).toBe("retry");
        await record(db, { by: "system_identifier", value: "7002" });
        expect(await d.carryOut(robin)).toBe("retry");
        expect(await exists(robin)).toBe(true);
        expect(await stateOf(db, robin)).toMatchObject({ state: "purging" });
        expect(await d.status(s.deletion)).toMatchObject({ state: "purging" });

        await forget(db);
        await record(db, await identity());
        expect(await d.carryOut(robin)).toMatchObject({ deletion: s.deletion });
        expect(await exists(robin)).toBe(false);
      } finally {
        await db.close();
      }
    },
    T,
  );

  it(
    "a tenant's lock never let go: a start and a withdrawal answer in seconds, a scan goes on to the next tenant, and the control database is free meanwhile",
    async () => {
      const { db, user, exists, open, lockHeld, d } = await deployment();
      const letGo: (() => Promise<void>)[] = [];
      // Far past the wait of a few seconds, far short of a lock never let go.
      const soon = async <R>(p: Promise<R>): Promise<R> => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<never>((_, no) => {
          timer = setTimeout(() => no(new Error("still waiting for the lock")), 20_000);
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
    3 * T,
  );
});
