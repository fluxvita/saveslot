// The two database adapters and the migration of connector-core's tables.

import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { type PgPoolLike, pgliteDatabase, pgPoolDatabase } from "./database.ts";
import { createConnectorCore } from "./index.ts";
import { migrate } from "./schema.ts";
import { KEY } from "./testing/core.fixture.ts";

const service = { baseUrl: "http://saveslot.invalid/" };

describe("a PGlite database", () => {
  it("commits a transaction that resolves", async () => {
    const db = pgliteDatabase(new PGlite());
    await db.query("create table t (v int)");
    const out = await db.transaction(async (tx) => {
      await tx.query("insert into t values ($1)", [1]);
      await tx.query("insert into t values ($1)", [2]);
      return "done";
    });
    expect(out).toBe("done");
    expect((await db.query<{ v: number }>("select v from t order by v")).rows).toEqual([
      { v: 1 },
      { v: 2 },
    ]);
  });

  it("rolls back a transaction that rejects, and passes on its error", async () => {
    const db = pgliteDatabase(new PGlite());
    await db.query("create table t (v int)");
    await expect(
      db.transaction(async (tx) => {
        await tx.query("insert into t values ($1)", [1]);
        throw new Error("stop");
      }),
    ).rejects.toThrow("stop");
    expect((await db.query("select v from t")).rows).toEqual([]);
  });

  it("takes parameters given as a read-only list", async () => {
    const db = pgliteDatabase(new PGlite());
    const params: readonly unknown[] = Object.freeze([41]);
    expect((await db.query<{ v: number }>("select $1::int + 1 as v", params)).rows).toEqual([
      { v: 42 },
    ]);
  });
});

/** A pool-like object that records what is called on it. */
function fakePool(failOn?: string) {
  const log: string[] = [];
  const client = {
    async query<R>(sql: string, params?: unknown[]) {
      log.push(`client ${sql}${params?.length ? ` ${JSON.stringify(params)}` : ""}`);
      if (sql === failOn) throw new Error(`failed: ${sql}`);
      return { rows: [] as R[] };
    },
    release(err?: Error | boolean) {
      log.push(`release${err === undefined ? "" : ` ${String(err)}`}`);
    },
  };
  const pool: PgPoolLike = {
    async query<R>(sql: string, params?: unknown[]) {
      log.push(`pool ${sql}${params?.length ? ` ${JSON.stringify(params)}` : ""}`);
      return { rows: [] as R[] };
    },
    async connect() {
      log.push("connect");
      return client;
    },
  };
  return { pool, log };
}

describe("a pg pool database", () => {
  it("runs a statement on the pool, outside any transaction", async () => {
    const { pool, log } = fakePool();
    await pgPoolDatabase(pool).query("select $1", [1]);
    expect(log).toEqual(["pool select $1 [1]"]);
  });

  it("runs a transaction on one client: begin, the statements, commit, release", async () => {
    const { pool, log } = fakePool();
    const out = await pgPoolDatabase(pool).transaction(async (tx) => {
      await tx.query("insert 1", [1]);
      await tx.query("insert 2");
      return 7;
    });
    expect(out).toBe(7);
    expect(log).toEqual([
      "connect",
      "client begin",
      "client insert 1 [1]",
      "client insert 2",
      "client commit",
      "release",
    ]);
  });

  it("rolls back and releases the client as broken when the transaction rejects", async () => {
    const { pool, log } = fakePool();
    await expect(
      pgPoolDatabase(pool).transaction(async (tx) => {
        await tx.query("insert 1");
        throw new Error("stop");
      }),
    ).rejects.toThrow("stop");
    expect(log).toEqual([
      "connect",
      "client begin",
      "client insert 1",
      "client rollback",
      "release true",
    ]);
  });

  it("passes on the first error when the rollback fails too", async () => {
    const { pool, log } = fakePool("rollback");
    await expect(
      pgPoolDatabase(pool).transaction(async () => {
        throw new Error("stop");
      }),
    ).rejects.toThrow("stop");
    expect(log.at(-1)).toBe("release true");
  });

  it("rolls back when the commit fails, and releases once", async () => {
    const { pool, log } = fakePool("commit");
    await expect(pgPoolDatabase(pool).transaction(async () => 1)).rejects.toThrow("failed: commit");
    expect(log).toEqual([
      "connect",
      "client begin",
      "client commit",
      "client rollback",
      "release true",
    ]);
  });
});

describe("migrating", () => {
  it("creates the tables, and doing it again changes nothing", async () => {
    const pg = new PGlite();
    const db = pgliteDatabase(pg);
    await migrate(db, "connector_core");
    await db.query(
      "insert into connector_core.source_accounts values ('sa_1', 'acc_ada', 'hc', now())",
    );
    await migrate(db, "connector_core");
    expect((await db.query("select id from connector_core.source_accounts")).rows).toEqual([
      { id: "sa_1" },
    ]);
    expect((await db.query("select version from connector_core.meta")).rows).toEqual([
      { version: 2 },
    ]);
  });

  it("upgrades the first version: a table of records set aside, and no data of deleted records", async () => {
    const pg = new PGlite();
    const db = pgliteDatabase(pg);
    await migrate(db, "connector_core");
    // As the first version left it.
    await db.query("drop table connector_core.skipped");
    await db.query("update connector_core.meta set version = 1");
    await db.query(
      "insert into connector_core.source_accounts values ('sa_1', 'acc_ada', 'hc', now())",
    );
    await db.query("insert into connector_core.layouts values ('sa_1', 'health', 'UTC', now())");
    await db.query(`insert into connector_core.records values
      ('sa_1', 'health', 'sleep', '["n1"]', 'sealed-1', 'd1', true, 1, now()),
      ('sa_1', 'health', 'sleep', '["n2"]', 'sealed-2', 'd2', false, 2, now())`);
    await migrate(db, "connector_core");
    expect(
      (await db.query("select record_key, data, digest from connector_core.records order by seq"))
        .rows,
    ).toEqual([
      { record_key: '["n1"]', data: "", digest: "" },
      { record_key: '["n2"]', data: "sealed-2", digest: "d2" },
    ]);
    expect((await db.query("select count(*)::int as n from connector_core.skipped")).rows).toEqual([
      { n: 0 },
    ]);
    expect((await db.query("select version from connector_core.meta")).rows).toEqual([
      { version: 2 },
    ]);
  });

  it("refuses a schema a newer version made, and leaves it as it is", async () => {
    const pg = new PGlite();
    const db = pgliteDatabase(pg);
    await migrate(db, "connector_core");
    await db.query("update connector_core.meta set version = 3");
    await expect(migrate(db, "connector_core")).rejects.toThrow(/newer version \(3\)/);
    expect((await db.query("select version from connector_core.meta")).rows).toEqual([
      { version: 3 },
    ]);
  });

  it("puts the tables in the schema the host names, beside another one", async () => {
    const pg = new PGlite();
    const one = createConnectorCore({
      database: pgliteDatabase(pg),
      schema: "cc_one",
      key: KEY,
      saveslot: service,
    });
    const two = createConnectorCore({
      database: pgliteDatabase(pg),
      schema: "cc_two",
      key: KEY,
      saveslot: service,
    });
    await one.migrate();
    await two.migrate();
    await one.connect({ account: "acc_ada", source: "hc", installation: "i", label: "p" });
    expect(await one.connections("acc_ada")).toHaveLength(1);
    expect(await two.connections("acc_ada")).toHaveLength(0);
    const { rows } = await pg.query<{ schema_name: string }>(
      "select schema_name from information_schema.schemata where schema_name like 'cc_%' order by 1",
    );
    expect(rows.map((r) => r.schema_name)).toEqual(["cc_one", "cc_two"]);
  });

  it("refuses a schema name that is not a plain lower-case name", () => {
    for (const schema of ["", "Core", "1core", "core-x", "core;drop", "a".repeat(64), "public.x"]) {
      expect(() =>
        createConnectorCore({
          database: pgliteDatabase(new PGlite()),
          schema,
          key: KEY,
          saveslot: service,
        }),
      ).toThrow(/not a schema name/);
    }
  });

  it("refuses a key that is not 32 bytes", () => {
    expect(() =>
      createConnectorCore({
        database: pgliteDatabase(new PGlite()),
        key: new Uint8Array(31),
        saveslot: service,
      }),
    ).toThrow(/32 bytes/);
  });
});
