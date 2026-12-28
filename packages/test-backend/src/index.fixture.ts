// The backend that tests open their stores with (02-architecture §11 «The test matrix»: the kernel's
// tests run on both backends).
//
// By default it is PGlite, without passing PostgreSQL's fsync to the host (durability
// "pglite-default"). With "host-fsync" every commit and every checkpoint calls fs.fsyncSync on the
// host, which on macOS is fcntl(F_FULLFSYNC) (see store-pglite's durability.ts): the drive flushes
// its cache to the medium, one request at a time for the whole drive. Test files running in
// parallel then queue behind each other's flushes; the suite's time grows with the number of
// flushes, not with the number of workers, and a file at the end of the queue can spend over a
// minute closing its store. On Linux the same call is a plain fsync and costs little.
//
// What the default leaves out is only a power loss: a killed process loses nothing that reached
// the operating system, and opening after a kill still replays the WAL. The fsync path itself is
// covered by the tests that pass durability "host-fsync" explicitly, by the service tests (the
// service opens with the backend's default), and by the full runs that set
// SAVESLOT_TEST_DURABILITY=host-fsync, which makes every store opened here use it.
//
// The product default does not change: PgliteBackend without options uses "host-fsync".
//
// A new PGlite storage is copied from the run's template for its creation parameters rather than
// made, unless `template` is false (store-template.fixture.ts).
//
// With SAVESLOT_TEST_BACKEND=postgres it is PostgreSQL in PGlite's place, on the server
// SAVESLOT_TEST_POSTGRES_URL names: the tests go on asking for the storage of a directory, and
// each directory is given a database of its own. No test file knows; what a test asks of PGlite
// itself (its lock, its owner file, its worker, its durability) it does not get, and such tests are
// left out of a run on PostgreSQL by name, each with its reason (scripts/test-postgres.ts).
//
// Loading this file turns on the kernel's recheck of derived partitions (setRecheckRecomputed):
// apply of a live write's `write.derived` recomputes the partition the write's derived step gave it
// and stops as inconsistent when the two differ, so every test writing through the pipeline in this
// process checks the one against the other. SAVESLOT_TEST_DERIVED_RECHECK=off turns it off, to time
// the product's path.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import type { TenantRef } from "@fluxvita/saveslot-kernel";
import { setRecheckRecomputed } from "@fluxvita/saveslot-kernel/testing";
import {
  type Durability,
  PgliteBackend,
  type PgliteBackendOptions,
  PgliteStoreError,
} from "@fluxvita/saveslot-store-pglite";
import { discardDatabase, PostgresBackend } from "@fluxvita/saveslot-store-postgres";
import { type Findings, watch } from "./interval-ends.fixture.ts";
import { INTERVAL_ENDS } from "./interval-ends-off.fixture.ts";
import { copyTemplate, TEMPLATES_ENV } from "./store-template.fixture.ts";

/** The server mode's drop guard, for the tests that drop a tenant's databases by their names. */
export { checkDiscard } from "@fluxvita/saveslot-store-postgres";

import {
  cellFromEnv,
  dropDatabases,
  sqlOn,
  testDatabase,
} from "../../store-postgres/src/testing/server.fixture.ts";

/** What PostgreSQL takes as a database's name here, for the packages that keep a copy to compare. */
export { DATABASE_NAME as POSTGRES_DATABASE_NAME } from "@fluxvita/saveslot-store-postgres";

function durabilityFromEnv(): Durability {
  const v = process.env["SAVESLOT_TEST_DURABILITY"];
  if (v === undefined || v === "") return "pglite-default";
  if (v === "host-fsync" || v === "pglite-default") return v;
  throw new Error(`SAVESLOT_TEST_DURABILITY must be "host-fsync" or "pglite-default", not "${v}"`);
}

/** The durability tests open their stores with. */
export const TEST_DURABILITY: Durability = durabilityFromEnv();

/**
 * When PGlite stores in tests gather statistics: as the product does ("stale", default), or after
 * every write and at every open ("always"). Running a suite with "always" shows a query whose
 * result depends on a plan: an order the query does not fix changes once the planner has
 * statistics.
 */
function analyzeFromEnv(): "stale" | "always" {
  const v = process.env["SAVESLOT_TEST_ANALYZE"];
  if (v === undefined || v === "" || v === "stale") return "stale";
  if (v === "always") return v;
  throw new Error(`SAVESLOT_TEST_ANALYZE must be "stale" or "always", not "${v}"`);
}

/** When the stores tests open on PGlite gather statistics. */
export const TEST_ANALYZE = analyzeFromEnv();

/** Whether apply rechecks the derived partitions a live write gives it: "on" (default) or "off". */
function derivedRecheckFromEnv(): boolean {
  const v = process.env["SAVESLOT_TEST_DERIVED_RECHECK"];
  if (v === undefined || v === "" || v === "on") return true;
  if (v === "off") return false;
  throw new Error(`SAVESLOT_TEST_DERIVED_RECHECK must be "on" or "off", not "${v}"`);
}

/** Whether apply rechecks a live write's derived partitions in this process. */
export const TEST_DERIVED_RECHECK = derivedRecheckFromEnv();
setRecheckRecomputed(TEST_DERIVED_RECHECK);

/**
 * The read-only connections a process of the PostgreSQL backend holds (`readConnections`): 10, as a
 * server runs by default, unless SAVESLOT_TEST_READ_CONNECTIONS names another limit; 0 for the
 * cases scripts/test-postgres.ts runs again with them off (READS_OFF).
 */
function readConnectionsFromEnv(): number {
  const v = process.env["SAVESLOT_TEST_READ_CONNECTIONS"];
  if (v === undefined || v === "") return 10;
  if (/^(0|[1-9][0-9]{0,3})$/.test(v)) return Number(v);
  throw new Error(`SAVESLOT_TEST_READ_CONNECTIONS must be a whole number from 0, not "${v}"`);
}

/** The read-only connections of the test backend on PostgreSQL. */
export const TEST_READ_CONNECTIONS = readConnectionsFromEnv();

export type TestBackendKind = "pglite" | "postgres";

function kindFromEnv(): TestBackendKind {
  const v = process.env["SAVESLOT_TEST_BACKEND"];
  if (v === undefined || v === "" || v === "pglite") return "pglite";
  if (v === "postgres") return "postgres";
  throw new Error(`SAVESLOT_TEST_BACKEND must be "pglite" or "postgres", not "${v}"`);
}

/** The backend tests open their stores on. */
export const TEST_BACKEND: TestBackendKind = kindFromEnv();

const CELL = "test";

/** The database that stands for a directory: the same directory, the same database. */
export const databaseOf = (dir: string): string =>
  testDatabase(createHash("sha256").update(resolve(dir)).digest("hex").slice(0, 24));

/**
 * PostgreSQL where the tests ask for PGlite: a reference to a directory opens the database that
 * stands for it. The directory is made as PGlite makes it, and one that is not there is no
 * storage, so that what tests do around a store (make it, look for it, remove it) goes on working.
 */
function postgresInPlaceOfPglite(
  formatUpgrade: PgliteBackendOptions["formatUpgrade"],
  readConnections: number,
) {
  const cell = cellFromEnv();
  if (cell === undefined) {
    throw new Error(
      "SAVESLOT_TEST_BACKEND=postgres, but SAVESLOT_TEST_POSTGRES_URL names no server to run on",
    );
  }
  // A test's own format and steps hold on PostgreSQL too; a hold before a step is PGlite's alone.
  if (formatUpgrade?.beforeStep !== undefined) {
    throw new TypeError("the test backend on PostgreSQL takes no `beforeStep`");
  }
  const backend = new PostgresBackend({
    cells: { [CELL]: cell },
    // As a server runs it: the suites on PostgreSQL go through the read-only connections too.
    readConnections,
    ...(formatUpgrade !== undefined
      ? { formatUpgrade: { format: formatUpgrade.format, steps: formatUpgrade.steps } }
      : {}),
  });
  return {
    async open(tenant: TenantRef, opts: { readonly create?: boolean } = {}) {
      if (tenant.kind !== "pglite") {
        throw new TypeError(
          `the test backend opens the storage of a directory, not a ${tenant.kind} tenant`,
        );
      }
      const dir = resolve(tenant.dir);
      if (opts.create) mkdirSync(dir, { recursive: true });
      else if (!existsSync(dir)) {
        throw new PgliteStoreError("store_not_found", `no storage at ${dir}`);
      }
      const store = await backend.open(
        { kind: "postgres", database: databaseOf(dir), cell: CELL },
        opts,
      );
      return Object.assign(store, { dir });
    },
  };
}

/** PGlite's backend, a new storage copied from the run's template for its parameters. */
class TemplatedPgliteBackend extends PgliteBackend {
  readonly #durability: Durability;
  readonly #root: string;

  constructor(opts: PgliteBackendOptions & { readonly durability: Durability }, root: string) {
    super(opts);
    this.#durability = opts.durability;
    this.#root = root;
  }

  override async open(tenant: TenantRef, opts: { readonly create?: boolean } = {}) {
    if (opts.create && tenant.kind === "pglite") {
      await copyTemplate(this.#root, resolve(tenant.dir), this.#durability);
    }
    return super.open(tenant, opts);
  }
}

export interface TestBackendOptions extends PgliteBackendOptions {
  /**
   * Whether a new PGlite storage is copied from the run's template (store-template.fixture.ts).
   * Default true; false for a test whose subject is making a storage.
   */
  readonly template?: boolean;
  /**
   * The read-only connections on PostgreSQL: `TEST_READ_CONNECTIONS` unless given. 0 for a test
   * that changes a session of the main connection only and reads what it changed (a `SET ROLE`
   * standing for a login's default role, which a real login gives every session).
   */
  readonly readConnections?: number;
}

/**
 * A backend for tests. On PGlite: `TEST_DURABILITY` unless the options name a durability; a new
 * storage copied from the run's template unless `template` is false. On PostgreSQL the options
 * are PGlite's own and are not used, but for `formatUpgrade`'s format and steps.
 *
 * Where interval-ends-setup.fixture.ts turned it on, what the stores append is checked for ends of
 * stretches of days without their source (interval-ends.fixture.ts).
 */
export function testBackend(opts: TestBackendOptions = {}): PgliteBackend {
  const backend = backendOf(opts);
  const to = (globalThis as { [INTERVAL_ENDS]?: Findings })[INTERVAL_ENDS];
  if (to === undefined) return backend;
  const open = backend.open.bind(backend);
  return Object.assign(backend, {
    open: async (...args: Parameters<typeof open>) => {
      const store = await open(...args);
      watch(store, to);
      return store;
    },
  });
}

function backendOf(opts: TestBackendOptions): PgliteBackend {
  if (TEST_BACKEND === "postgres")
    return postgresInPlaceOfPglite(
      opts.formatUpgrade,
      opts.readConnections ?? TEST_READ_CONNECTIONS,
    ) as unknown as PgliteBackend;
  const { template = true, readConnections: _, ...rest } = opts;
  const o = { durability: TEST_DURABILITY, analyze: TEST_ANALYZE, ...rest };
  const root = process.env[TEMPLATES_ENV];
  if (!template || root === undefined || root === "") return new PgliteBackend(o);
  return new TemplatedPgliteBackend(o, root);
}

/**
 * Drops the storage that stands for a directory, as the server mode drops a database: on
 * PostgreSQL the database itself, by store-postgres's own `discardDatabase` (its `DROP DATABASE …
 * WITH (FORCE)`; the name is the directory's, so its guard on a tenant's names has nothing to tell
 * apart here and is tested on its own in store-postgres); on PGlite the directory removed. Nothing
 * when it is gone. The storage must be closed.
 */
export async function dropTestStorage(dir: string): Promise<void> {
  if (TEST_BACKEND === "postgres") {
    const cell = cellFromEnv();
    if (cell === undefined) {
      throw new Error(
        "SAVESLOT_TEST_BACKEND=postgres, but SAVESLOT_TEST_POSTGRES_URL names no server to run on",
      );
    }
    const database = databaseOf(dir);
    await discardDatabase(cell, { tenantDatabase: database, current: "", database });
  }
  rmSync(resolve(dir), { recursive: true, force: true });
}

/** Whether the storage that stands for a directory is there: on PostgreSQL, asked of the server. */
export async function testStorageExists(dir: string): Promise<boolean> {
  if (TEST_BACKEND !== "postgres") return existsSync(resolve(dir));
  const cell = cellFromEnv();
  if (cell === undefined) throw new Error("SAVESLOT_TEST_POSTGRES_URL names no server");
  const r = await sqlOn(
    cell,
    cell.maintenanceDatabase ?? "postgres",
    "SELECT 1 FROM pg_database WHERE datname = $1",
    [databaseOf(dir)],
  );
  return r.rows.length === 1;
}

/**
 * Removes the storage of a directory: the directory, and on PostgreSQL what stands for it too, which
 * removing the directory alone leaves as it was (a store made there again would find its rows).
 * Nothing when there is none.
 *
 * On PostgreSQL the database is emptied, not dropped: its `public` schema, where a store keeps all
 * it has (the backend's `search_path`), is dropped and made again, and a store made there afterwards
 * is set up as in a new database. A DROP DATABASE waits for a checkpoint, and drops made one after
 * another mid-test wait for one each, behind every other file's; the run's end drops this run's
 * databases together. Unlike DROP DATABASE … WITH (FORCE), dropping the schema waits for any session
 * still holding a lock in it: close the store first. `drop` drops the database itself, as a host's
 * discarding would.
 */
export async function removeStorage(
  dir: string,
  o: { readonly drop?: boolean } = {},
): Promise<void> {
  rmSync(resolve(dir), { recursive: true, force: true });
  if (TEST_BACKEND !== "postgres") return;
  const cell = cellFromEnv();
  if (cell === undefined) throw new Error("SAVESLOT_TEST_POSTGRES_URL names no server");
  if (o.drop === true) {
    const failed = await dropDatabases(cell, [databaseOf(dir)]);
    if (failed !== undefined) throw failed;
    return;
  }
  try {
    await sqlOn(cell, databaseOf(dir), "DROP SCHEMA IF EXISTS public CASCADE");
    await sqlOn(cell, databaseOf(dir), "CREATE SCHEMA public");
  } catch (e) {
    // No such database: nothing to remove.
    if ((e as { sqlState?: unknown } | null)?.sqlState !== "3D000") throw e;
  }
}
