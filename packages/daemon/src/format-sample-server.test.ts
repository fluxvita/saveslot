// Samples of a storage format, server mode (docs/zh-CN/process/decisions/data-compatibility.md
// §4.5, §4.6): a control database and two tenants' databases written through `runServer`, dumped,
// restored into new databases and read again; and every server sample kept in the repository
// opened by this version. Only on PostgreSQL (`pnpm test:postgres` runs this file): a sample is a
// set of pg_dump scripts. `scripts/make-format-sample.ts` runs this file with
// SAVESLOT_FORMAT_SAMPLE_OUT to leave the sample there.
//
// Passwords are hashed with cheap scrypt parameters unless the sample is left for the repository:
// each hash records its own parameters, and a kept sample has the product's.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  addLocalUser,
  CursorKeys,
  downgradeTables,
  initControlPlane,
  initExternalLogin,
  initLocalAccounts,
  initOAuthTables,
  initWebTables,
  inOrder,
  scratchDatabaseOf,
  TABLE_GROUPS,
  type TenantId,
  type TenantPoolOptions,
  TenantReconciler,
  tableFormats,
  type UserId,
  upgradeTables,
  writeUserSession,
} from "@fluxvita/saveslot-service";
import { useScryptForTests } from "@fluxvita/saveslot-service/testing";
import { BUILTIN_LOCALE, type ControlDatabase } from "@fluxvita/saveslot-store-postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { kernelCatalog } from "../../store-pglite/src/testing/kernel-catalog.fixture.ts";
import { cellFromEnv, sqlOn } from "../../store-postgres/src/testing/server.fixture.ts";
import { databaseOf, TEST_BACKEND, testBackend } from "../../test-backend/src/index.fixture.ts";
import {
  CURRENT_FORMAT,
  CURRENT_TABLE_FORMATS,
  dumpDatabase,
  dumpScript,
  expectedOf,
  REPO,
  SAMPLE_REVOKED,
  SAMPLE_SWITCHED,
  SAMPLES_DIR,
  type ServerSampleExpected,
  sampledFormats,
  writeSampleHistory,
} from "./format-sample.fixture.ts";
import { type RunningServer, runServer } from "./run-server.ts";
import type { ServerConfig } from "./server-config.ts";

type Store = Awaited<ReturnType<ReturnType<typeof testBackend>["open"]>>;

const T = 300_000;
const CELL = "main";
const SESSION_ENDS = "2099-01-01T00:00:00.000Z";
/** Where the script wants the sample left; a temporary directory otherwise. */
const OUT = process.env["SAVESLOT_FORMAT_SAMPLE_OUT"];
const ON_POSTGRES = TEST_BACKEND === "postgres";
const root = mkdtempSync(join(tmpdir(), "saveslot-format-sample-server-"));
const open: { close(): Promise<unknown> }[] = [];

beforeAll(() => {
  if (OUT === undefined) useScryptForTests({ N: 2 ** 10, r: 8, p: 1 });
});
afterAll(async () => {
  useScryptForTests(undefined);
  for (const x of open.reverse()) await x.close().catch(() => {});
  rmSync(root, { recursive: true, force: true });
}, T);

let n = 0;

/** A deployment's storage on the test server: a control database and its tenants' databases. */
function deployment() {
  const control = join(root, `control${n}`);
  const tenants = join(root, `tenants${n++}`);
  const dirOf = (database: string) => join(tenants, CELL, database);
  const backend: TenantPoolOptions["backend"] = {
    open: (ref, opts) => {
      if (ref.kind !== "postgres") throw new Error("a server tenant's storage is a database");
      return testBackend().open({ kind: "pglite", dir: dirOf(ref.database) }, opts);
    },
  };
  return { control, dirOf, backend };
}

async function serve(store: Store, backend: TenantPoolOptions["backend"]): Promise<RunningServer> {
  const keys = mkdtempSync(join(root, "keys-"));
  const config: ServerConfig = {
    control: { cell: { host: "unused", user: "unused" }, database: "unused" },
    cell: { host: "unused", user: "unused" },
    cellName: CELL,
    publicUrl: "http://127.0.0.1:8080",
    handleKeyFile: join(keys, "handle-key"),
    listen: { host: "127.0.0.1", port: 0 },
    trustedProxies: [],
    allowedOrigins: [],
    shutdown: { drainSeconds: 0, timeoutSeconds: 30 },
    tenants: { maxOpen: 50, idleSeconds: 300 },
    residueRewriteLimitMb: 64,
    deletionGraceSeconds: 604800,
  };
  await CursorKeys.createFile(config.handleKeyFile);
  const db: ControlDatabase = {
    read: store.read.bind(store),
    write: store.write.bind(store),
    close: async () => {},
    onLost: () => {},
  };
  const server = await runServer({
    config,
    version: "sample",
    openControl: async () => db,
    backend,
  });
  open.push(server);
  return server;
}

/** The server named by SAVESLOT_TEST_POSTGRES_URL; the tests that call this run only with one. */
function cell() {
  const c = cellFromEnv();
  if (c === undefined) throw new Error("SAVESLOT_TEST_POSTGRES_URL names no server");
  return c;
}

/**
 * Makes the sample: two local accounts, each with the sample's history in a tenant of its own. The
 * external login's tables are made too, as in a deployment that changed its identity provider, and
 * the web viewer's, as in one that turned the viewer on, so that the sample holds a format of each
 * group (02-architecture §8 «The control database's upgrade»).
 */
async function makeSample(out: string): Promise<ServerSampleExpected> {
  const d = deployment();
  const store = await testBackend().open({ kind: "pglite", dir: d.control }, { create: true });
  open.push(store);
  const cp = await initControlPlane(store);
  await initOAuthTables(store);
  const accounts = await initLocalAccounts(store);
  await initExternalLogin(store);
  await initWebTables(store);
  const server = await serve(store, d.backend);
  const tenants: ServerSampleExpected["tenants"][number][] = [];
  for (const name of ["sample_one", "sample_two"]) {
    const { user, tenant } = await addLocalUser(accounts, {
      control: cp,
      backend: d.backend,
      name,
      password: "correct horse battery",
      cell: CELL,
      cells: new Set([CELL]),
      now: new Date().toISOString(),
    });
    const session = await store.write((tx) =>
      writeUserSession(tx, user, { expiresAt: SESSION_ENDS }),
    );
    const entry = await cp.tenant(tenant);
    if (entry === undefined || entry.ref.kind !== "postgres") {
      throw new Error("the sample's tenant has no database");
    }
    const expected = await writeSampleHistory(server.address, session, {
      switched: SAMPLE_SWITCHED,
      revoked: SAMPLE_REVOKED,
    });
    tenants.push({ name, tenant, database: entry.ref.database, session, expected });
  }
  await server.close();
  const table_formats = await tableFormatsIn(store);
  await store.close();

  const c = cell();
  const from = {
    host: c.host,
    user: c.user,
    ...(c.port !== undefined ? { port: c.port } : {}),
    ...(typeof c.password === "string" ? { password: c.password } : {}),
  };
  mkdirSync(out, { recursive: true });
  dumpDatabase(from, databaseOf(d.control), join(out, "control.sql"));
  for (const t of tenants) {
    dumpDatabase(from, databaseOf(d.dirOf(t.database)), join(out, `tenant-${t.database}.sql`));
  }
  const sample: ServerSampleExpected = { storage_format: CURRENT_FORMAT, table_formats, tenants };
  writeFileSync(join(out, "expected.json"), `${JSON.stringify(sample, null, 2)}\n`);
  return sample;
}

/** The format of each group of the control database's tables in `store`, as `control_meta` has it. */
async function tableFormatsIn(store: Store): Promise<ServerSampleExpected["table_formats"]> {
  const formats = tableFormats();
  const r = await store.read((tx) =>
    tx.query<{ key: string; value: string }>("SELECT key, value FROM control_meta"),
  );
  const out: Partial<Record<(typeof TABLE_GROUPS)[number], number>> = {};
  for (const g of TABLE_GROUPS) {
    const v = r.rows.find((x) => x.key === formats[g].key)?.value;
    if (v !== undefined) out[g] = Number(v);
  }
  return out;
}

/** Restores a dump into the database that stands for `dir`, made here. */
async function restore(dir: string, file: string): Promise<void> {
  const c = cell();
  mkdirSync(dir, { recursive: true });
  // As the backend makes a tenant's database (store-postgres's backend.ts).
  await sqlOn(
    c,
    c.maintenanceDatabase ?? "postgres",
    `CREATE DATABASE "${databaseOf(dir)}" TEMPLATE template0 ENCODING 'UTF8'
       LOCALE_PROVIDER builtin BUILTIN_LOCALE '${BUILTIN_LOCALE}' LOCALE 'C'`,
  );
  await sqlOn(c, databaseOf(dir), dumpScript(file));
}

/** Restores the sample in `dir` into new databases, opens it with this version and checks it. */
async function readSample(dir: string): Promise<void> {
  const sample = JSON.parse(
    readFileSync(join(dir, "expected.json"), "utf8"),
  ) as ServerSampleExpected;
  const d = deployment();
  await restore(d.control, join(dir, "control.sql"));
  for (const t of sample.tenants) {
    await restore(d.dirOf(t.database), join(dir, `tenant-${t.database}.sql`));
  }
  const store = await testBackend().open({ kind: "pglite", dir: d.control });
  open.push(store);
  // The formats the sample records are those its control database holds.
  expect(await tableFormatsIn(store)).toEqual(sample.table_formats);
  const server = await serve(store, d.backend);
  // Remote authorization's format 4 voids every user session made before it, which has no recorded
  // source (02-architecture §8 «The control database's upgrade»): a sample older than that is read with a new one.
  const sessionsVoided = (sample.table_formats.oauth ?? 4) < 4;
  for (const t of sample.tenants) {
    let session = t.session;
    if (sessionsVoided) {
      const refused = await fetch(`http://${server.address.host}:${server.address.port}/v1/slots`, {
        headers: { authorization: `Bearer ${t.session}` },
      });
      expect(refused.status).toBe(401);
      const owner = (
        await store.read((tx) =>
          tx.query<{ owner: string }>("SELECT owner FROM tenants WHERE id = $1", [t.tenant]),
        )
      ).rows[0]?.owner as UserId;
      session = await store.write((tx) => writeUserSession(tx, owner, { expiresAt: SESSION_ENDS }));
    }
    // The session issued when the sample was made is still taken, unless the upgrade voided it.
    const now = await expectedOf(server.address, session, {
      switched: t.expected.switched === true,
      revoked: t.expected.revoked === true,
    });
    // Reads made since the sample was dumped are more reads, and nothing else; the format it was
    // dumped in is its own (a tenant of an older one is upgraded when opened: checked below).
    expect({
      ...now,
      reads_at_least: t.expected.reads_at_least,
      storage_format: t.expected.storage_format,
    }).toEqual(t.expected);
    expect(now.reads_at_least).toBeGreaterThanOrEqual(t.expected.reads_at_least);
    expect(t.expected.storage_format).toBe(sample.storage_format);
  }
  await server.close();
  // Every group of the control database's tables the sample holds was upgraded to this version's
  // format when it started; a group it has no tables of is still not there (02-architecture §8).
  const now = tableFormats();
  expect(await tableFormatsIn(store)).toEqual(
    Object.fromEntries(
      Object.keys(sample.table_formats).map((g) => [g, now[g as keyof typeof now].current]),
    ),
  );
  // K12: each tenant's log replayed into an empty database gives the tables the sample holds.
  const reconciler = new TenantReconciler({
    scratch: {
      open: (tenant) =>
        d.backend.open(
          { kind: "postgres", cell: CELL, database: scratchDatabaseOf(tenant) },
          { create: true },
        ),
      // Dropped with the run's other databases.
      discard: async () => {},
    },
  });
  for (const t of sample.tenants) {
    const live = await d.backend.open({ kind: "postgres", cell: CELL, database: t.database }, {});
    try {
      // Opened by this version, the tenant's storage is of this version's format.
      const format = await live.read(async (tx) => {
        const m = await tx.query<{ value: string }>(
          "SELECT value FROM meta WHERE key = 'storage_format'",
        );
        return Number(m.rows[0]?.value);
      });
      expect(format).toBe(CURRENT_FORMAT);
      // Its indexes included: those the upgrade built, against those replay builds.
      const r = await reconciler.reconcile(t.tenant as TenantId, (fn) => fn(live));
      expect(r.mismatches).toEqual([]);
      expect(r.compared_to).toBe(t.expected.log_end);
      expect(r.tables.length).toBeGreaterThan(10);
      // The kernel's tables, as the scratch database created at this format has them (02-architecture
      // §8 «The upgrade mechanism»): a column, index or function a step leaves out is told here.
      const scratch = await d.backend.open(
        { kind: "postgres", cell: CELL, database: scratchDatabaseOf(t.tenant as TenantId) },
        {},
      );
      try {
        expect(await live.read((tx) => kernelCatalog(tx))).toEqual(
          await scratch.read((tx) => kernelCatalog(tx)),
        );
      } finally {
        await scratch.close();
      }
    } finally {
      await live.close();
    }
  }
  await store.close();
}

// The formats the sample tools take as this version's are the service's.
it("the control database's formats the sample tools know are the service's", () => {
  const formats = tableFormats();
  expect(CURRENT_TABLE_FORMATS).toEqual(
    Object.fromEntries(TABLE_GROUPS.map((g) => [g, formats[g].current])),
  );
});

describe.skipIf(!ON_POSTGRES)("a sample of the current storage format, server mode", () => {
  const out = OUT ?? join(root, "sample");
  let sample: ServerSampleExpected;

  beforeAll(async () => {
    sample = await makeSample(out);
  }, T);

  it("holds two tenants, each with what the history wrote", () => {
    expect(sample.tenants.map((t) => t.name)).toEqual(["sample_one", "sample_two"]);
    expect(new Set(sample.tenants.map((t) => t.database)).size).toBe(2);
    for (const t of sample.tenants) {
      expect(t.expected).toMatchObject({
        storage_format: CURRENT_FORMAT,
        budget: { "2026-10-05": 5000, "2026-11-15": 4000 },
        open_items: { conflict: 1, awaiting_confirmation: 1 },
      });
    }
  });

  it(
    "dumped and restored into new databases, opens with the same values, and replays to the same tables",
    () => readSample(out),
    T,
  );
});

// None is kept until the first release's sample is added; then every format's is read.
const KEPT = sampledFormats("server");

// Every format this version upgrades, of every group of the control database's tables, has a kept
// sample holding it, which the upgrade is tested from (02-architecture §8 «The control database's upgrade»).
it("each format a group of the control database's tables is upgraded from has a kept sample", () => {
  const formats = tableFormats();
  const missing: string[] = [];
  for (const g of TABLE_GROUPS) {
    for (let f = formats[g].oldest; f < formats[g].current; f++) {
      if (!KEPT.some((k) => k.tableFormats?.[g] === f)) missing.push(`${g} ${f}`);
    }
  }
  expect(missing, "no server sample holds these tables' formats").toEqual([]);
});
describe.skipIf(!ON_POSTGRES || KEPT.length === 0)(
  "the samples kept in the repository, server mode",
  () => {
    it.each(KEPT)(
      "$name: opens with this version, with the values it was dumped with",
      async ({ format, name }) => {
        const dir = join(REPO, SAMPLES_DIR, name);
        const sample = JSON.parse(
          readFileSync(join(dir, "expected.json"), "utf8"),
        ) as ServerSampleExpected;
        expect(sample.storage_format).toBe(format);
        await readSample(dir);
      },
      T,
    );

    // A control database upgraded from a sample has the tables this version makes: the same
    // columns, constraints and indexes as one made new (02-architecture §8 «The control database's upgrade»).
    it.each(KEPT)(
      "$name: upgraded, its control database's tables are those this version makes",
      async ({ name }) => {
        const dir = join(REPO, SAMPLES_DIR, name);
        const sample = JSON.parse(
          readFileSync(join(dir, "expected.json"), "utf8"),
        ) as ServerSampleExpected;
        const upgraded = deployment();
        await restore(upgraded.control, join(dir, "control.sql"));
        const a = await testBackend().open({ kind: "pglite", dir: upgraded.control });
        open.push(a);
        await upgradeTables(a, inOrder(tableFormats()));
        const made = deployment();
        const b = await testBackend().open({ kind: "pglite", dir: made.control }, { create: true });
        open.push(b);
        await initControlPlane(b);
        await initOAuthTables(b);
        if (sample.table_formats.accounts !== undefined) await initLocalAccounts(b);
        if (sample.table_formats.external !== undefined) await initExternalLogin(b);
        if (sample.table_formats.web !== undefined) await initWebTables(b);
        expect(await tablesOf(a)).toEqual(await tablesOf(b));
      },
      T,
    );

    // The one step back in place (02-architecture §8 «The control database's upgrade»): from this
    // version's tables to those of 0.7.0, as 0.7.0 itself made them.
    it.each(KEPT.filter((k) => k.tableFormats?.control === 7))(
      "$name: upgraded and taken back, its control database's tables are those it was dumped with",
      async ({ name }) => {
        const d = deployment();
        await restore(d.control, join(REPO, SAMPLES_DIR, name, "control.sql"));
        const store = await testBackend().open({ kind: "pglite", dir: d.control });
        open.push(store);
        const [formats, tables] = [await tableFormatsIn(store), await tablesOf(store)];
        const groups = inOrder(tableFormats());
        await upgradeTables(store, groups);
        expect(await tablesOf(store)).not.toEqual(tables);
        await downgradeTables(store, groups);
        expect(await tablesOf(store)).toEqual(tables);
        expect(await tableFormatsIn(store)).toEqual(formats);
        await upgradeTables(store, groups);
        expect(await tableFormatsIn(store)).not.toEqual(formats);
      },
      T,
    );

    it("a kept sample has the formats the step back goes to", () => {
      expect(KEPT.map((k) => k.tableFormats)).toContainEqual(
        expect.objectContaining({ control: 7, external: 4, web: 1 }),
      );
    });
  },
);

/**
 * The control database's tables as the catalog has them: each table's columns (as a set: a column
 * an upgrade adds comes last), constraints and indexes, by name, with their definitions.
 */
async function tablesOf(store: Store): Promise<unknown> {
  return store.read(async (tx) => {
    const columns = await tx.query<Record<string, string>>(
      `SELECT table_name, column_name, data_type, is_nullable, coalesce(column_default, '') AS d
         FROM information_schema.columns WHERE table_schema = 'public'
         ORDER BY table_name, column_name`,
    );
    const constraints = await tx.query<Record<string, string>>(
      `SELECT c.conrelid::regclass::text AS t, c.conname, c.contype::text AS type,
           pg_get_constraintdef(c.oid) AS def
         FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
         WHERE n.nspname = 'public' ORDER BY t, c.conname`,
    );
    const indexes = await tx.query<Record<string, string>>(
      `SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = 'public'
         ORDER BY tablename, indexname`,
    );
    return { columns: columns.rows, constraints: constraints.rows, indexes: indexes.rows };
  });
}
