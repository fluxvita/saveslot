// Two server processes of one build on one control database and one cell, one of them taking a
// tenant storage format one additive step further (02-architecture §8 «Format versions, export, import and restore»;
// docs/zh-CN/process/decisions/server-more-than-one-process.md, decision 8 and its verification):
// what a rolling update that brings a tenant format upgrade looks like over the server's API.
//
// The newer process is the same build given the cell backend's `formatUpgrade` (a format one past
// the kernel's, and a step that only adds a table), as packages/store-postgres/src/upgrade.test.ts
// "one format at a time" does for the store; here both processes are `runServer`, over HTTP, on
// PostgreSQL. Once the newer one upgraded a tenant (on its first use there), the older one answers
// that tenant's calls `unavailable` (`outdated`) and closes the connection, and goes on serving a
// tenant not upgraded; a read transaction the older one began before the upgrade committed
// completes with what it read, and a call whose next transaction (another read, a read's record, a
// write) begins after it is answered `outdated`, nothing of it written: the format is checked
// per transaction (02-architecture §7 «Lock and format check»), reads included.
//
// PostgreSQL only (`pnpm test:postgres`): two processes on one tenant is what the server mode has
// and the local mode does not; without a server the file is skipped. Tenants' databases are made
// in the cell under their own names, as a deployment's are, and dropped when the file ends.
// Fictional names.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  addLocalUser,
  CursorKeys,
  databaseOf,
  initControlPlane,
  initLocalAccounts,
  initOAuthTables,
  type LocalAccounts,
  type ServerControlPlane,
  type TenantId,
  writeUserSession,
} from "@fluxvita/saveslot-service";
import {
  type ControlDatabase,
  openControlDatabase,
  PostgresBackend,
} from "@fluxvita/saveslot-store-postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testCell, testPostgres } from "../../store-postgres/src/testing/test-postgres.fixture.ts";
import { LEDGER, type Outcome } from "./contract-suite.fixture.ts";
import { httpDriver, httpRequest } from "./http-driver.fixture.ts";
import { cellBackend, type RunningServer, runServer } from "./run-server.ts";
import type { ServerConfig } from "./server-config.ts";
import { testRoot } from "./test-root.fixture.ts";

const T = 120_000;
const CELL = "main";
const SESSION_ENDS = "2099-01-01T00:00:00.000Z";
/** The newer process's step from format `from`: it only adds a table, which the older one never reads. */
const step = (from: number) => ({
  from,
  statements: ["CREATE TABLE two_processes_added (x int)"],
});

const cell = testCell();
// First: its removal runs after every other hook of the file. Made only when the file runs: a
// skipped file runs no `afterAll`, and would leave it behind.
const tmp = cell === undefined ? undefined : testRoot("saveslot-two-processes-", T);

const result = (o: Outcome): Record<string, unknown> => {
  if (!("result" in o)) throw new Error(`refused: ${JSON.stringify(o.error)}`);
  return o.result;
};

describe.skipIf(cell === undefined)(
  "two server processes of one build, the newer with a tenant format upgrade",
  () => {
    const pg = testPostgres(cell);
    const control = pg.name();
    let db: ControlDatabase;
    let accounts: LocalAccounts;
    let cp: ServerControlPlane;
    let config: ServerConfig;
    /** Tenants' databases made in the cell, dropped at the end. */
    const made: string[] = [];
    const servers: RunningServer[] = [];

    beforeAll(async () => {
      db = await openControlDatabase(pg.cell, control, { create: true });
      // What `server init` makes for local accounts.
      cp = await initControlPlane(db);
      await initOAuthTables(db);
      accounts = await initLocalAccounts(db);
      const keys = join((tmp as NonNullable<typeof tmp>).root, "keys");
      mkdirSync(keys, { mode: 0o700 });
      config = {
        control: { cell: pg.cell, database: control },
        cell: pg.cell,
        cellName: CELL,
        publicUrl: "http://127.0.0.1:8080",
        handleKeyFile: join(keys, "handle-key"),
        listen: { host: "127.0.0.1", port: 0 },
        trustedProxies: [],
        allowedOrigins: [],
        shutdown: { drainSeconds: 0, timeoutSeconds: 30 },
        tenants: { maxOpen: 50, idleSeconds: 300 },
        residueRewriteLimitMb: 64,
      };
      await CursorKeys.createFile(config.handleKeyFile);
    }, T);

    afterAll(async () => {
      for (const s of servers.splice(0)) await s.close();
      await db?.close();
      for (const name of made) {
        await pg.admin(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      }
    }, T);

    /** A local user with a tenant of their own (made at the kernel's format) and a session. */
    async function user(name: string): Promise<{ tenant: TenantId; session: string }> {
      const { user, tenant } = await addLocalUser(accounts, {
        control: cp,
        backend: cellBackend(config, () => {}),
        name,
        password: "correct horse battery",
        cell: CELL,
        cells: new Set([CELL]),
        now: new Date().toISOString(),
      });
      made.push(databaseOf(tenant));
      const session = await db.write((tx) =>
        writeUserSession(tx, user, { expiresAt: SESSION_ENDS }),
      );
      return { tenant, session };
    }

    const formatOf = async (tenant: TenantId) =>
      Number(
        (await pg.sql(databaseOf(tenant), "SELECT value FROM meta WHERE key = 'storage_format'"))
          .rows[0]?.["value"],
      );

    const started = async (o: Parameters<typeof runServer>[0]) => {
      const s = await runServer(o);
      servers.push(s);
      return s;
    };

    it(
      "the older process answers an upgraded tenant outdated and serves one not upgraded; a read it began before the upgrade committed completes, a call crossing the commit is answered outdated",
      async () => {
        const robin = await user("robin");
        const sam = await user("sam");
        const kim = await user("kim");
        const jo = await user("jo");
        const lee = await user("lee");
        const ash = await user("ash");
        // The kernel's format, as the tenants were made at.
        const F = await formatOf(robin.tenant);

        // The older process: the kernel's format. Its reads of a tenant can be held open after
        // their last statement, before they commit, as a slow read would be; or its next read
        // record or write transaction held before it begins (`hold`).
        const olderWarned: string[] = [];
        const hold = {
          /** The tenant's database whose reads are counted; undefined: none. */
          database: undefined as string | undefined,
          /** Its reads counted so far, and which of them is held (1 the first). */
          seen: 0,
          at: Number.POSITIVE_INFINITY,
          /** Held instead before the first of these transactions begins; undefined: none. */
          before: undefined as "recordReads" | "write" | undefined,
          entered: () => {},
          release: Promise.resolve(),
        };
        const robinDb = databaseOf(robin.tenant);
        const kimDb = databaseOf(kim.tenant);
        const joDb = databaseOf(jo.tenant);
        const leeDb = databaseOf(lee.tenant);
        const ashDb = databaseOf(ash.tenant);
        // A PostgreSQL backend still, so that the process tells the cell apart as the newer one
        // does (the deployment's recorded settings name the cell's cluster).
        class Held extends PostgresBackend {
          override async open(...a: Parameters<PostgresBackend["open"]>) {
            const store = await super.open(...a);
            const [ref] = a;
            if (ref.kind !== "postgres") return store;
            return new Proxy(store, {
              get(target, p) {
                if (p === "read") {
                  const read: typeof target.read = (fn) =>
                    target.read(async (tx) => {
                      const r = await fn(tx);
                      if (hold.database === ref.database && ++hold.seen === hold.at) {
                        hold.entered();
                        await hold.release;
                      }
                      return r;
                    });
                  return read;
                }
                if (p === "recordReads" || p === "write") {
                  const begin = Reflect.get(target, p, target) as (fn: unknown) => Promise<unknown>;
                  return async (fn: unknown) => {
                    if (hold.database === ref.database && hold.before === p) {
                      hold.before = undefined;
                      hold.entered();
                      await hold.release;
                    }
                    return begin.call(target, fn);
                  };
                }
                const v: unknown = Reflect.get(target, p, target);
                return typeof v === "function" ? v.bind(target) : v;
              },
            });
          }
        }
        const held = new Held({ cells: { [CELL]: config.cell } });
        const older = await started({
          config,
          version: "0.0.0-older",
          backend: held,
          warn: (event) => olderWarned.push(event),
        });
        // The newer process: the same build, a format one further, by one additive step.
        const newerSeen: { event: string; fields: Readonly<Record<string, string>> }[] = [];
        const newer = await started({
          config,
          version: "0.0.0-newer",
          warn: (event, fields) => newerSeen.push({ event, fields }),
          testing: { formatUpgrade: { format: F + 1, steps: [step(F)] } },
        });
        const onOlder = httpDriver(() => older.address);
        const onNewer = httpDriver(() => newer.address);
        const tea = {
          sv: 1,
          ops: [
            {
              intent: "insert",
              table: "ledger.expenses",
              set: { date: "2026-11-20", note: "tea" },
            },
          ],
        };

        // Both tenants made and written through the older process, at the kernel's format.
        for (const u of [robin, sam, kim, jo, lee, ash]) {
          result(await onOlder(u.session, "schema_draft", { document: LEDGER }));
          result(await onOlder(u.session, "write", tea));
        }
        expect(await formatOf(robin.tenant)).toBe(F);
        expect(await formatOf(sam.tenant)).toBe(F);
        expect(await formatOf(kim.tenant)).toBe(F);

        /**
         * `call` on the older process, one of its reads of `database` held after its last
         * statement, before it commits; meanwhile `upgrade` (on the newer process) upgrades that
         * tenant; then the read is let go. Gives what `call` answered. A call may read in more than
         * one transaction: how many, counted on a first call made before (`counted` runs after
         * it). `last`: its last read is held, so every read of the call has begun before the
         * upgrade committed; `first`: its first, so its next read begins after the commit;
         * `recordReads`, `write`: the call's first transaction of that kind is held before it
         * begins, every read before it having completed, so that transaction begins after the
         * commit.
         */
        async function heldAcross(
          database: string,
          call: () => Promise<Outcome>,
          upgrade: () => Promise<Outcome>,
          which: "last" | "first" | "recordReads" | "write" = "last",
          counted: () => Promise<void> = async () => {},
        ): Promise<Outcome> {
          hold.database = database;
          hold.seen = 0;
          hold.at = Number.POSITIVE_INFINITY;
          result(await call());
          const reads = hold.seen;
          expect(reads).toBeGreaterThan(0);
          await counted();
          hold.seen = 0;
          hold.at = which === "last" ? reads : which === "first" ? 1 : Number.POSITIVE_INFINITY;
          hold.before = which === "recordReads" || which === "write" ? which : undefined;
          let release!: () => void;
          hold.release = new Promise<void>((r) => {
            release = r;
          });
          const entered = new Promise<void>((r) => {
            hold.entered = r;
          });
          const answer = call();
          await entered;
          result(await upgrade());
          release();
          const r = await answer;
          hold.database = undefined;
          hold.before = undefined;
          return r;
        }

        // A catalog call of robin's on the older process, every read of it begun before the newer
        // one's first use of robin's tenant upgraded it: the reads complete, and the call is
        // answered with them.
        const catalog = await heldAcross(
          robinDb,
          () => onOlder(robin.session, "catalog", {}),
          () => onNewer(robin.session, "query", { table: "ledger.expenses" }),
        );
        expect(JSON.stringify(result(catalog))).toContain("ledger");
        expect(await formatOf(robin.tenant)).toBe(F + 1);

        // The same for a query of kim's (whose read is recorded as well): answered with the rows.
        const query = await heldAcross(
          kimDb,
          () => onOlder(kim.session, "query", { table: "ledger.expenses" }),
          () => onNewer(kim.session, "catalog", {}),
        );
        expect(JSON.stringify(result(query))).toContain("tea");
        expect(await formatOf(kim.tenant)).toBe(F + 1);

        // Upgraded by the newer process, each on its first use there, and logged.
        expect(newerSeen.map((e) => e.event)).toEqual(
          expect.arrayContaining(["upgrading", "upgrade_step", "upgraded"]),
        );
        expect(
          newerSeen.filter((e) => e.event === "upgraded").map((e) => e.fields["database"]),
        ).toEqual([robinDb, kimDb]);

        // From now on the older process answers robin's calls outdated, to retry elsewhere, and
        // closes the connection so that the retry may reach a newer process (05-surfaces §14).
        const read = await httpRequest(older.address, {
          method: "POST",
          path: "/v1/query",
          token: robin.session,
          body: JSON.stringify({ table: "ledger.expenses" }),
        });
        expect(read.status).toBe(503);
        expect(JSON.parse(read.body)).toMatchObject({
          error: { code: "unavailable", reason: "outdated", retry_after: 1 },
        });
        expect(read.headers["connection"]).toBe("close");
        const coffee = {
          sv: 1,
          ops: [
            {
              intent: "insert",
              table: "ledger.expenses",
              set: { date: "2026-11-21", note: "coffee" },
            },
          ],
        };
        expect(await onOlder(robin.session, "write", coffee)).toEqual({
          error: expect.objectContaining({ code: "unavailable", reason: "outdated" }),
        });
        expect(olderWarned).toContain("tenant_format_too_new");
        // Nothing of the refused write is there: the newer process reads robin's one row.
        const robinRows = JSON.stringify(
          result(await onNewer(robin.session, "query", { table: "ledger.expenses" })),
        );
        expect(robinRows).toContain("tea");
        expect(robinRows).not.toContain("coffee");

        // A call whose reads are not recorded (a slot's policy) is refused as well: the read
        // transaction itself checks the format, not only a read record's or a write's.
        expect(await onOlder(robin.session, "policy.get", { slot: "ledger" })).toEqual({
          error: expect.objectContaining({ code: "unavailable", reason: "outdated" }),
        });

        // Reads of queries recorded in a tenant. Queries only: the newer process records its own
        // catalog call, the one that upgrades.
        const readLog = async (database: string) =>
          Number(
            (await pg.sql(database, "SELECT count(*) AS n FROM read_log WHERE operation = 'query'"))
              .rows[0]?.["n"],
          );

        // A call of jo's, its reads not recorded (a slot's policy), whose first read began before
        // the upgrade committed and whose next read begins after: answered outdated, what the
        // first read read not given.
        const crossingRead = await heldAcross(
          joDb,
          () => onOlder(jo.session, "policy.get", { slot: "ledger" }),
          () => onNewer(jo.session, "catalog", {}),
          "first",
        );
        expect(crossingRead).toEqual({
          error: expect.objectContaining({ code: "unavailable", reason: "outdated" }),
        });
        expect(await formatOf(jo.tenant)).toBe(F + 1);

        // A query of lee's whose read completed before the upgrade committed, and whose read
        // record (a transaction of its own) begins after: answered outdated, and no query read
        // recorded.
        let recorded = -1;
        const crossingQuery = await heldAcross(
          leeDb,
          () => onOlder(lee.session, "query", { table: "ledger.expenses" }),
          () => onNewer(lee.session, "catalog", {}),
          "recordReads",
          async () => {
            recorded = await readLog(leeDb);
          },
        );
        expect(crossingQuery).toEqual({
          error: expect.objectContaining({ code: "unavailable", reason: "outdated" }),
        });
        expect(await formatOf(lee.tenant)).toBe(F + 1);
        expect(await readLog(leeDb)).toBe(recorded);

        // A write of ash's whose reads began before the upgrade committed, and whose write
        // transaction (under the tenant's lock) begins after: answered outdated, nothing written.
        const juice = {
          sv: 1,
          ops: [
            {
              intent: "insert",
              table: "ledger.expenses",
              set: { date: "2026-11-22", note: "juice" },
            },
          ],
        };
        // The first (counting) write is tea again; the held one is juice.
        let writes = 0;
        const crossingWrite = await heldAcross(
          ashDb,
          () => onOlder(ash.session, "write", writes++ === 0 ? tea : juice),
          () => onNewer(ash.session, "catalog", {}),
          "write",
        );
        expect(crossingWrite).toEqual({
          error: expect.objectContaining({ code: "unavailable", reason: "outdated" }),
        });
        expect(await formatOf(ash.tenant)).toBe(F + 1);
        expect(
          JSON.stringify(result(await onNewer(ash.session, "query", { table: "ledger.expenses" }))),
        ).not.toContain("juice");
        expect(
          newerSeen.filter((e) => e.event === "upgraded").map((e) => e.fields["database"]),
        ).toEqual([robinDb, kimDb, joDb, leeDb, ashDb]);

        // Sam's tenant, not upgraded, is served by the older process as before, reads and writes.
        result(await onOlder(sam.session, "write", coffee));
        const samRows = JSON.stringify(
          result(await onOlder(sam.session, "query", { table: "ledger.expenses" })),
        );
        expect(samRows).toContain("tea");
        expect(samRows).toContain("coffee");
        expect(await formatOf(sam.tenant)).toBe(F);
        // The older process stays ready, for its other tenants.
        expect((await httpRequest(older.address, { method: "GET", path: "/ready" })).status).toBe(
          200,
        );
      },
      T,
    );
  },
);
