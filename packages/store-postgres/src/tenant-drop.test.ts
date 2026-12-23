// A whole tenant's deletion, the PostgreSQL side (02-architecture §9 «Deleting a whole tenant (server mode)»,
// step ③; §7 «How residue is cleaned up»): the guard on the names, the drop with no `FORCE`, the instance's step
// and what it lacks, and which errors are the server out of reach.

import { describe, expect, it } from "vitest";
import { type ClusterIdentity, PostgresBackend } from "./backend.ts";
import { Connection, Gone, Refused } from "./connection.ts";
import { PostgresStoreError } from "./errors.ts";
import {
  dropTenantDatabases,
  instanceResidue,
  noAnswer,
  outOfReach,
  tenantDatabases,
  tenantDatabasesOn,
} from "./tenant-drop.ts";
import { testCell, testPostgres } from "./testing/test-postgres.fixture.ts";

const IMPORT = "im_0123456789abcdef";

describe("the databases a whole tenant's deletion drops", () => {
  it("are the tenant's own and its staging one, each after its scratch database", () => {
    expect(tenantDatabases({ tenantDatabase: "t1", database: "t1" })).toEqual([
      "t1_reconcile",
      "t1",
    ]);
    expect(
      tenantDatabases({ tenantDatabase: "t1", database: `t1_${IMPORT}`, staging: "t1" }),
    ).toEqual(["t1_reconcile", "t1", `t1_${IMPORT}_reconcile`, `t1_${IMPORT}`]);
  });

  it("refuses any other name, nothing dropped", () => {
    for (const o of [
      { tenantDatabase: "t1", database: "t2" },
      { tenantDatabase: "t1", database: "postgres" },
      { tenantDatabase: "t1|x", database: "t1zzz" },
      { tenantDatabase: "t1", database: "t1", staging: "t1" },
      { tenantDatabase: "t1", database: "t1", staging: `t2_${IMPORT}` },
      { tenantDatabase: "t1", database: "t1_x" },
    ]) {
      expect(() => tenantDatabases(o), JSON.stringify(o)).toThrow(PostgresStoreError);
    }
  });

  it("leaves out a scratch name past 63 bytes", () => {
    const long = `t${"a".repeat(55)}`;
    expect(tenantDatabases({ tenantDatabase: long, database: long })).toEqual([long]);
  });
});

describe("outOfReach", () => {
  it("is a connection gone, or refused as too many; not a statement refused", () => {
    expect(outOfReach(new Gone("gone", undefined, undefined, false))).toBe(true);
    expect(outOfReach(new PostgresStoreError("connection_failed", "x"))).toBe(true);
    expect(outOfReach(new Refused("too many", "53300", undefined))).toBe(true);
    expect(outOfReach(new Refused("shutting down", "57P01", undefined))).toBe(true);
    expect(outOfReach(new Refused("in use", "55006", undefined))).toBe(false);
    expect(outOfReach(new PostgresStoreError("query_failed", "x", { sqlState: "53100" }))).toBe(
      false,
    );
    expect(outOfReach(new Error("x"))).toBe(false);
  });
});

describe("noAnswer", () => {
  it("is a connection that got no answer; not one the server refused, nor one ended in use", () => {
    expect(noAnswer(new Gone("timed out", undefined, undefined, false))).toBe(true);
    expect(noAnswer(new PostgresStoreError("connection_failed", "x"))).toBe(true);
    expect(noAnswer(new PostgresStoreError("connection_failed", "x", { sqlState: "53300" }))).toBe(
      false,
    );
    expect(noAnswer(new Gone("no such database", "3D000", undefined, false))).toBe(false);
    expect(noAnswer(new PostgresStoreError("connection_lost", "x"))).toBe(false);
    expect(noAnswer(new Error("x"))).toBe(false);
  });
});

const cell = testCell();

describe.skipIf(cell === undefined)("against a server", () => {
  const pg = testPostgres(cell);
  const exists = async (name: string) =>
    (await pg.admin("SELECT 1 FROM pg_database WHERE datname = $1", [name])).rows.length === 1;

  it("drops the tenant's databases, each not there taken as dropped; one connected to is left", async () => {
    const tenant = pg.name();
    const staging = `${tenant}_${IMPORT}`;
    for (const n of [tenant, `${tenant}_reconcile`, staging]) {
      await pg.admin(`CREATE DATABASE "${n}"`);
    }
    // A connection still on the tenant's database: no FORCE, refused (55006); the ones before it
    // in order dropped, the rest left for the next round.
    const held = await Connection.connect(pg.cell, tenant);
    try {
      const e = await dropTenantDatabases(
        pg.cell,
        { tenantDatabase: tenant, database: tenant, staging },
        () => "same",
      ).catch((x: unknown) => x);
      expect((e as { sqlState?: unknown }).sqlState).toBe("55006");
      expect(outOfReach(e)).toBe(false);
      expect([
        await exists(staging),
        await exists(`${tenant}_reconcile`),
        await exists(tenant),
      ]).toEqual([false, false, true]);
    } finally {
      await held.end();
    }
    const all = { tenantDatabase: tenant, database: tenant, staging };
    // On a server that is not the one asked for, none is dropped.
    const asked: ClusterIdentity[] = [];
    expect(
      await dropTenantDatabases(pg.cell, all, (server) => {
        asked.push(server);
        return "other_server";
      }),
    ).toBe("other_server");
    expect(asked).toEqual([
      await new PostgresBackend({ cells: { main: pg.cell } }).clusterIdentity("main"),
    ]);
    expect(await exists(tenant)).toBe(true);
    // What is there of the tenant's name, asked with which server it is; not when it is that one.
    const left = `${tenant}_left`;
    await pg.admin(`CREATE DATABASE "${left}"`);
    await pg.admin(`CREATE DATABASE "${tenant}x"`);
    try {
      expect(await tenantDatabasesOn(pg.cell, all, () => "other_server")).toEqual({
        server: asked[0],
        names: [tenant, left],
        beyond: [left],
      });
    } finally {
      for (const n of [left, `${tenant}x`]) await pg.admin(`DROP DATABASE "${n}"`);
    }
    for (const on of ["same", "identity_unreadable"] as const)
      expect(await tenantDatabasesOn(pg.cell, all, () => on)).toBe(on);
    expect(await dropTenantDatabases(pg.cell, all, () => "same")).toBe("dropped");
    expect(await tenantDatabasesOn(pg.cell, all, () => "other_server")).toMatchObject({
      names: [],
    });
    expect([
      await exists(staging),
      await exists(tenant),
      await exists(`${tenant}_reconcile`),
    ]).toEqual([false, false, false]);
    // Again, all gone: nothing to do.
    expect(await dropTenantDatabases(pg.cell, all, () => "same")).toBe("dropped");
  }, 300_000);

  it("runs the instance's step, or says what it lacks", async () => {
    const segment = async () =>
      (
        (await pg.admin("SELECT pg_walfile_name(pg_current_wal_lsn()) AS f")).rows[0] as {
          f: string;
        }
      ).f;
    const before = await segment();
    // On a server that is not the one asked for, nothing is run.
    expect(await instanceResidue(pg.cell, () => "identity_unreadable")).toEqual({
      waits: "identity_unreadable",
    });
    expect(await segment()).toBe(before);
    const r = await instanceResidue(pg.cell, () => "same");
    const after = await segment();
    const wal = (await pg.admin("SELECT current_setting('wal_recycle') AS v")).rows[0] as {
      v: string;
    };
    if (wal.v === "off") {
      expect(r).toEqual({ done: true });
      // The segment written before the step was switched out: the log goes on in a later one.
      expect(after > before).toBe(true);
    } else {
      expect(r).toEqual({ missing: ["wal_recycle"] });
    }
  }, 300_000);
});
