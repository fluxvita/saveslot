// A whole tenant's deletion, the PostgreSQL side (02-architecture §9 «Deleting a whole tenant (server mode)»,
// step ③; §7 «How residue is cleaned up»): the guard on the names, the drop with no `FORCE`, the instance's step
// and what it lacks, and which errors are the server out of reach.

import { describe, expect, it, vi } from "vitest";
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

  it("have the scratch one of the tenant's own name also where the directory names a staging one alone", () => {
    expect(tenantDatabases({ tenantDatabase: "t1", database: `t1_${IMPORT}` })).toEqual([
      "t1_reconcile",
      `t1_${IMPORT}_reconcile`,
      `t1_${IMPORT}`,
    ]);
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
    // What the step itself sends, with each answer. The server's log is every test file's: where it
    // stands says nothing of what this step did.
    const sent: { sql: string; rows: readonly unknown[] }[] = [];
    const run = Connection.prototype.run;
    const watched = vi.spyOn(Connection.prototype, "run").mockImplementation(async function (
      this: Connection,
      sql,
      params,
    ) {
      const r = await run.call(this, sql, params);
      sent.push({ sql, rows: r.rows });
      return r;
    });
    /** The step's statements among those sent; the look at which server it is, and at the grants, aside. */
    const steps = () => sent.filter((x) => /checkpoint$|pg_switch_wal\(\)$/i.test(x.sql.trim()));
    const stepped = async (on: "same" | "other_server" | "identity_unreadable") => {
      sent.length = 0;
      return instanceResidue(pg.cell, () => on);
    };
    try {
      // On a server that is not the one asked for, nothing is run: it asked which one, and stopped.
      for (const on of ["other_server", "identity_unreadable"] as const) {
        expect(await stepped(on)).toEqual({ waits: on });
        expect(sent.length).toBeGreaterThan(0);
        expect(steps()).toEqual([]);
        expect(sent.map((x) => x.sql).join("\n")).not.toMatch(/checkpoint|switch_wal/i);
      }
      const one = async (sql: string, params?: readonly string[]) =>
        (await pg.admin(sql, params)).rows[0] as Record<string, unknown>;
      // A record of this test's own in the log, before the step.
      const { at } = await one(
        "SELECT pg_logical_emit_message(false, 'saveslot-test', 'before the step')::text AS at",
      );
      const { off } = await one("SELECT current_setting('wal_recycle') = 'off' AS off");
      const r = await stepped("same");
      if (off !== true) {
        expect(r).toEqual({ missing: ["wal_recycle"] });
        expect(steps()).toEqual([]);
        return;
      }
      expect(r).toEqual({ done: true });
      expect(steps().map((x) => x.sql)).toEqual([
        "CHECKPOINT",
        "SELECT pg_switch_wal()",
        "CHECKPOINT",
        "CHECKPOINT",
      ]);
      // The switch ended a segment at or past the record's (its answer is where it ended it), and the
      // log goes on in a later one: the record's segment is written no more, whoever else writes.
      const ended = (steps()[1]?.rows[0] as { pg_switch_wal: unknown } | undefined)?.pg_switch_wal;
      expect(
        await one(
          `SELECT $2::pg_lsn > $1::pg_lsn AS after_the_record,
                  pg_walfile_name(pg_current_wal_insert_lsn()) > pg_walfile_name($1::pg_lsn) AS moved_on`,
          [String(at), String(ended)],
        ),
      ).toEqual({ after_the_record: true, moved_on: true });
    } finally {
      watched.mockRestore();
    }
  }, 300_000);
});
