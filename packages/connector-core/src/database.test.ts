// The two database adapters and the migration of connector-core's tables.

import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { type CoreDatabase, type PgPoolLike, pgliteDatabase, pgPoolDatabase } from "./database.ts";
import { eventTime, toTimestamp } from "./event-time.ts";
import { createConnectorCore } from "./index.ts";
import { layoutDigest, recordContext, type TableDocument } from "./model.ts";
import { migrate } from "./schema.ts";
import { sealer } from "./seal.ts";
import { KEY, sleepTable } from "./testing/core.fixture.ts";

/** What the tests migrate with: the key the records were sealed with. */
const keyed = sealer(KEY);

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
    await migrate(db, "connector_core", keyed);
    await db.query(
      "insert into connector_core.source_accounts values ('sa_1', 'acc_ada', 'hc', now())",
    );
    await migrate(db, "connector_core", keyed);
    expect((await db.query("select id from connector_core.source_accounts")).rows).toEqual([
      { id: "sa_1" },
    ]);
    expect((await db.query("select version from connector_core.meta")).rows).toEqual([
      { version: 8 },
    ]);
  });

  it("upgrades the first version: a table of records set aside, and no data of deleted records", async () => {
    const pg = new PGlite();
    const db = pgliteDatabase(pg);
    await migrate(db, "connector_core", keyed);
    // As the first version left it: records sealed, no table of records set aside.
    await asVersion3(db);
    await db.query("drop table connector_core.skipped");
    await db.query("update connector_core.meta set version = 1");
    await db.query(
      "insert into connector_core.source_accounts values ('sa_1', 'acc_ada', 'hc', now())",
    );
    await db.query("insert into connector_core.layouts values ('sa_1', 'health', 'UTC', now())");
    await db.query(
      "insert into connector_core.layout_tables values ('sa_1', 'health', 'sleep', $1)",
      [JSON.stringify(sleepTable())],
    );
    await db.query(
      `insert into connector_core.records (source_account_id, slot, table_name, record_key, data, digest, deleted, seq, updated_at) values
      ('sa_1', 'health', 'sleep', '["n1"]', $1, 'd1', true, 1, now()),
      ('sa_1', 'health', 'sleep', '["n2"]', $2, 'd2', false, 2, now())`,
      [
        sealed("sa_1", "health", "sleep", '["n1"]', { record_id: "n1", minutes: 1 }),
        sealed("sa_1", "health", "sleep", '["n2"]', { record_id: "n2", minutes: 2 }),
      ],
    );
    await migrate(db, "connector_core", keyed);
    expect(
      (await db.query("select record_key, data, digest from connector_core.records order by seq"))
        .rows,
    ).toEqual([
      { record_key: '["n1"]', data: null, digest: "" },
      { record_key: '["n2"]', data: { record_id: "n2", minutes: 2 }, digest: "d2" },
    ]);
    expect((await db.query("select count(*)::int as n from connector_core.skipped")).rows).toEqual([
      { n: 0 },
    ]);
    expect((await db.query("select version from connector_core.meta")).rows).toEqual([
      { version: 8 },
    ]);
  });

  it("upgrades version 4: a table of the linked tables the person removed, records untouched", async () => {
    const pg = new PGlite();
    const db = pgliteDatabase(pg);
    await migrate(db, "connector_core", keyed);
    await db.query(
      "insert into connector_core.source_accounts values ('sa_1', 'acc_ada', 'hc', now())",
    );
    await db.query("insert into connector_core.layouts values ('sa_1', 'health', 'UTC', now())");
    await db.query(
      `insert into connector_core.records (source_account_id, slot, table_name, record_key, data, digest, deleted, seq, updated_at)
       values ('sa_1', 'health', 'sleep', '["n1"]', '{"record_id":"n1"}', 'd1', false, 1, now())`,
    );
    // As version 4 left it: no table of removed linked tables, layouts without a version.
    await asVersion4(db);
    await migrate(db, "connector_core", keyed);
    expect(
      (await db.query("select count(*)::int as n from connector_core.linked_revocations")).rows,
    ).toEqual([{ n: 0 }]);
    expect((await db.query("select record_key, data from connector_core.records")).rows).toEqual([
      { record_key: '["n1"]', data: { record_id: "n1" } },
    ]);
    expect((await db.query("select version from connector_core.meta")).rows).toEqual([
      { version: 8 },
    ]);
  });

  it("refuses a schema a newer version made, and leaves it as it is", async () => {
    const pg = new PGlite();
    const db = pgliteDatabase(pg);
    await migrate(db, "connector_core", keyed);
    await db.query("update connector_core.meta set version = 9");
    await expect(migrate(db, "connector_core", keyed)).rejects.toThrow(/newer version \(9\)/);
    expect((await db.query("select version from connector_core.meta")).rows).toEqual([
      { version: 9 },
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

describe("migrating to counts kept as records are written (version 8)", () => {
  it("counts each table's records kept, deleted and with an event time, and indexes a table's changes", async () => {
    const db = pgliteDatabase(new PGlite());
    await migrate(db, "connector_core", keyed);
    await db.query(
      "insert into connector_core.source_accounts values ('sa_1', 'acc_ada', 'hc', now()), ('sa_2', 'acc_bo', 'hc', now())",
    );
    await db.query(
      "insert into connector_core.layouts values ('sa_1', 'health', 'UTC', now()), ('sa_1', 'notes', 'UTC', now()), ('sa_2', 'health', 'UTC', now())",
    );
    await asVersion7(db);
    // sa_1's sleep: two kept with an event time, one kept with none, one deleted; its naps: one
    // deleted; its notes: one kept, a table with no time. sa_2's sleep: one kept.
    for (const [sa, slot, table, key, deleted, at] of [
      ["sa_1", "health", "sleep", "n1", false, "2026-12-01T00:00:00Z"],
      ["sa_1", "health", "sleep", "n2", false, "2026-12-02T00:00:00Z"],
      ["sa_1", "health", "sleep", "n3", false, null],
      ["sa_1", "health", "sleep", "n4", true, null],
      ["sa_1", "health", "naps", "p1", true, null],
      ["sa_1", "notes", "note", "t1", false, null],
      ["sa_2", "health", "sleep", "n1", false, "2026-12-01T00:00:00Z"],
    ] as const) {
      await db.query(
        `insert into connector_core.records (source_account_id, slot, table_name, record_key, data, event_at, digest, deleted, seq, updated_at)
         values ($1, $2, $3, $4, $5, $6, 'd', $7, nextval('connector_core.record_seq'), now())`,
        [sa, slot, table, `["${key}"]`, deleted ? null : "{}", at, deleted],
      );
    }
    await migrate(db, "connector_core", keyed);
    expect(
      (
        await db.query(
          `select source_account_id, slot, table_name, live::int as live, deleted::int as deleted, timed::int as timed
           from connector_core.record_counts order by 1, 2, 3`,
        )
      ).rows,
    ).toEqual([
      {
        source_account_id: "sa_1",
        slot: "health",
        table_name: "naps",
        live: 0,
        deleted: 1,
        timed: 0,
      },
      {
        source_account_id: "sa_1",
        slot: "health",
        table_name: "sleep",
        live: 3,
        deleted: 1,
        timed: 2,
      },
      {
        source_account_id: "sa_1",
        slot: "notes",
        table_name: "note",
        live: 1,
        deleted: 0,
        timed: 0,
      },
      {
        source_account_id: "sa_2",
        slot: "health",
        table_name: "sleep",
        live: 1,
        deleted: 0,
        timed: 1,
      },
    ]);
    expect(
      (
        await db.query(
          "select indexname from pg_indexes where schemaname = 'connector_core' and tablename = 'records' order by 1",
        )
      ).rows,
    ).toEqual([
      { indexname: "records_by_event_at" },
      { indexname: "records_by_table_seq" },
      { indexname: "records_pkey" },
    ]);
    expect((await db.query("select version from connector_core.meta")).rows).toEqual([
      { version: 8 },
    ]);
  });
});

describe("migrating to rows that know their record (version 7)", () => {
  it("marks a row revoked for its record's deletion, and keeps the subscriptions' connections", async () => {
    const db = pgliteDatabase(new PGlite());
    await migrate(db, "connector_core", keyed);
    await db.query(
      "insert into connector_core.source_accounts values ('sa_1', 'acc_ada', 'hc', now())",
    );
    await db.query("insert into connector_core.layouts values ('sa_1', 'health', 'UTC', now())");
    // n1 kept, n2 deleted and synced, n3 deleted after the position.
    for (const [key, deleted, seq] of [
      ["n1", false, 1],
      ["n2", true, 2],
      ["n3", true, 4],
    ] as const) {
      await db.query(
        `insert into connector_core.records (source_account_id, slot, table_name, record_key, data, digest, deleted, seq, updated_at)
         values ('sa_1', 'health', 'sleep', $1, $2, $3, $4, $5, now())`,
        [`["${key}"]`, deleted ? null : `{"record_id":"${key}"}`, deleted ? "" : "d", deleted, seq],
      );
    }
    await db.query(
      `insert into connector_core.subscriptions (id, account, source_account_id, source_slot, source_table, fields,
         target_slot, target_table, kernel_connection, kernel_token, position, created_at)
       values ('sub_1', 'acc_ada', 'sa_1', 'health', 'sleep', '["minutes"]', 'me', 'sleep', 'kc_1', 't', 3, now()),
              ('sub_0', 'acc_ada', 'sa_1', 'health', 'sleep', '["minutes"]', 'me', 'naps', null, 't', 0, now())`,
    );
    await asVersion6(db);
    for (const key of ["n1", "n2", "n3"]) {
      await db.query(
        "insert into connector_core.row_map (subscription_id, record_key, row_id, ver) values ('sub_1', $1, $2, $3)",
        [`["${key}"]`, `r_${key}`, `v_${key}`],
      );
    }
    await migrate(db, "connector_core", keyed);
    expect(
      (
        await db.query(
          "select record_key, ver, made_seq::text as made_seq from connector_core.row_map order by record_key",
        )
      ).rows,
    ).toEqual([
      { record_key: '["n1"]', ver: "v_n1", made_seq: "0" },
      { record_key: '["n2"]', ver: "v_n2", made_seq: null },
      { record_key: '["n3"]', ver: "v_n3", made_seq: "0" },
    ]);
    // One made by an earlier build recorded no connection.
    expect((await db.query("select * from connector_core.sync_connections")).rows).toEqual([
      { account: "acc_ada", connection: "kc_1" },
    ]);
    expect(
      (await db.query("select distinct made_seq::text as made_seq from connector_core.records"))
        .rows,
    ).toEqual([{ made_seq: "0" }]);
    expect((await db.query("select version from connector_core.meta")).rows).toEqual([
      { version: 8 },
    ]);
  });
});

describe("migrating to layouts that grow (version 6)", () => {
  it.each([
    ["version 5", asVersion5],
    ["version 4", asVersion4],
  ])(
    "from %s, puts every layout at version 1, its tables as made, and keeps that version's digest",
    async (_, from) => {
      const db = pgliteDatabase(new PGlite());
      await migrate(db, "connector_core", keyed);
      await from(db);
      await db.query(
        "insert into connector_core.source_accounts values ('sa_1', 'acc_ada', 'hc', now())",
      );
      await db.query("insert into connector_core.layouts values ('sa_1', 'health', 'UTC', now())");
      await db.query("insert into connector_core.layouts values ('sa_1', 'empty', 'UTC', now())");
      for (const t of [sleepTable("weight"), sleepTable()]) {
        await db.query(
          "insert into connector_core.layout_tables values ('sa_1', 'health', $1, $2)",
          [t.name, JSON.stringify(t)],
        );
      }
      await migrate(db, "connector_core", keyed);
      expect(
        (await db.query("select slot, sv from connector_core.layouts order by slot")).rows,
      ).toEqual([
        { slot: "empty", sv: 1 },
        { slot: "health", sv: 1 },
      ]);
      const { rows } = await db.query<{
        slot: string;
        sv: number;
        changes: unknown;
        digest: string;
      }>("select slot, sv, changes, digest from connector_core.layout_changes order by slot");
      expect(rows.map(({ digest: _, ...r }) => r)).toEqual([
        { slot: "empty", sv: 1, changes: [] },
        {
          slot: "health",
          sv: 1,
          changes: [
            { target: { table: "sleep" }, change: "add_table" },
            { target: { table: "weight" }, change: "add_table" },
          ],
        },
      ]);
      expect(rows[1]?.digest).toBe(layoutDigest([sleepTable(), sleepTable("weight")] as never));
      expect((await db.query("select version from connector_core.meta")).rows).toEqual([
        { version: 8 },
      ]);
    },
  );
});

describe("migrating to records in the clear (version 4)", () => {
  /** A database at version 3 with one source account and a layout of three tables. */
  async function version3(): Promise<CoreDatabase> {
    const db = pgliteDatabase(new PGlite());
    await migrate(db, "connector_core", keyed);
    await asVersion3(db);
    await db.query(
      "insert into connector_core.source_accounts values ('sa_1', 'acc_ada', 'hc', now())",
    );
    await db.query(
      "insert into connector_core.layouts values ('sa_1', 'health', 'Asia/Shanghai', now())",
    );
    const tables = [
      sleepTable(),
      {
        ...sleepTable("weight"),
        time: { type: "event", field: "on" },
        fields: [
          { name: "record_id", type: "text", required: true },
          { name: "on", type: "date" },
        ],
      },
      { ...sleepTable("devices"), time: { type: "none" } },
    ];
    for (const t of tables) {
      await db.query("insert into connector_core.layout_tables values ('sa_1', 'health', $1, $2)", [
        t.name,
        JSON.stringify(t),
      ]);
    }
    return db;
  }

  /** Records as version 3 kept them: sealed, a deleted one with no data. */
  async function put(
    db: CoreDatabase,
    records: readonly (readonly [
      table: string,
      id: string,
      data: Record<string, unknown> | null,
    ])[],
    seal = keyed,
  ): Promise<void> {
    for (const [i, [table, id, data]] of records.entries()) {
      const key = JSON.stringify([id]);
      await db.query(
        "insert into connector_core.records (source_account_id, slot, table_name, record_key, data, digest, deleted, seq, updated_at) values ('sa_1', 'health', $1, $2, $3, $4, $5, $6, now())",
        [
          table,
          key,
          data === null ? "" : sealed("sa_1", "health", table, key, data, seal),
          data === null ? "" : `d-${id}`,
          data === null,
          i + 1,
        ],
      );
    }
  }

  const kept = async (db: CoreDatabase) =>
    (
      await db.query<{ table_name: string; record_key: string; data: unknown; event_at: unknown }>(
        "select table_name, record_key, data, event_at from connector_core.records order by seq, record_key",
      )
    ).rows;

  it("opens every record, keeps it as JSON, and works out its event time", async () => {
    const db = await version3();
    const night = { record_id: "n1", started_at: "2026-11-30T23:00:00[Asia/Shanghai]", app: "x" };
    await put(db, [
      ["sleep", "n1", night],
      ["sleep", "n2", { record_id: "n2", minutes: 5 }],
      ["sleep", "n3", null],
      ["weight", "w1", { record_id: "w1", on: "2026-12-01" }],
      ["devices", "d1", { record_id: "d1", started_at: "2026-11-30T23:00:00Z" }],
    ]);
    await migrate(db, "connector_core", keyed);
    expect(await kept(db)).toEqual([
      {
        table_name: "sleep",
        record_key: '["n1"]',
        data: night,
        event_at: new Date("2026-11-30T15:00:00Z"),
      },
      // No value in the time field.
      {
        table_name: "sleep",
        record_key: '["n2"]',
        data: { record_id: "n2", minutes: 5 },
        event_at: null,
      },
      // Deleted at the source.
      { table_name: "sleep", record_key: '["n3"]', data: null, event_at: null },
      // A date: the start of its day in the layout's time zone.
      {
        table_name: "weight",
        record_key: '["w1"]',
        data: { record_id: "w1", on: "2026-12-01" },
        event_at: new Date("2026-11-30T16:00:00Z"),
      },
      // A table without event time.
      {
        table_name: "devices",
        record_key: '["d1"]',
        data: { record_id: "d1", started_at: "2026-11-30T23:00:00Z" },
        event_at: null,
      },
    ]);
    expect((await db.query("select version from connector_core.meta")).rows).toEqual([
      { version: 8 },
    ]);
    const { rows: columns } = await db.query<{ data_type: string }>(
      `select data_type from information_schema.columns
       where table_schema = 'connector_core' and table_name = 'records' and column_name = 'data'`,
    );
    expect(columns).toEqual([{ data_type: "jsonb" }]);
    const { rows: indexes } = await db.query<{ indexname: string }>(
      "select indexname from pg_indexes where schemaname = 'connector_core' and indexname = 'records_by_event_at'",
    );
    expect(indexes).toHaveLength(1);
    // Run again, it changes nothing.
    await migrate(db, "connector_core", keyed);
    expect((await kept(db))[0]).toMatchObject({ data: night });
  });

  it("goes through more records than it reads at once", async () => {
    const db = await version3();
    const many = Array.from(
      { length: 1234 },
      (_, i) =>
        [
          "sleep",
          `n${String(i).padStart(4, "0")}`,
          {
            record_id: `n${i}`,
            started_at: `2026-11-01T00:00:${String(i % 60).padStart(2, "0")}Z`,
          },
        ] as const,
    );
    await put(db, many);
    await migrate(db, "connector_core", keyed);
    const { rows } = await db.query<{ n: number; timed: number }>(
      `select count(*)::int as n, count(event_at)::int as timed from connector_core.records
       where jsonb_typeof(data) = 'object'`,
    );
    expect(rows).toEqual([{ n: 1234, timed: 1234 }]);
  });

  it("leaves everything as it was when the key does not open a record, and is run again with the right one", async () => {
    const db = await version3();
    const other = sealer(new Uint8Array(32).fill(8));
    await put(db, [["sleep", "n1", { record_id: "n1" }]]);
    await put(db, [["sleep", "n2", { record_id: "n2" }]], other);
    await expect(migrate(db, "connector_core", keyed)).rejects.toThrow(
      /the key given does not open the record of the table health\.sleep with seq 1; run the migration with that key .* Nothing was migrated\./,
    );
    expect((await db.query("select version from connector_core.meta")).rows).toEqual([
      { version: 3 },
    ]);
    // Not even the record opened before it: the columns are as version 3 had them.
    expect(await columns(db)).toEqual([{ column_name: "data", data_type: "text" }]);
    const { rows } = await db.query<{ record_key: string; data: string }>(
      "select record_key, data from connector_core.records order by record_key",
    );
    expect(rows.map((r) => r.record_key)).toEqual(['["n1"]', '["n2"]']);
    expect(
      keyed.open(rows[0]?.data ?? "", recordContext("sa_1", "health", "sleep", '["n1"]')),
    ).toBe('{"record_id":"n1"}');
    // The host fixes it (here: the record sealed with another key is put right) and starts again.
    await db.query("delete from connector_core.records where record_key = '[\"n2\"]'");
    await put(db, [["sleep", "n2", { record_id: "n2" }]]);
    await migrate(db, "connector_core", keyed);
    expect((await kept(db)).map((r) => r.data)).toEqual([{ record_id: "n1" }, { record_id: "n2" }]);
  });

  it("needs no key when there is no sealed record: a schema never written to, or with deleted records only", async () => {
    const zeros = { key: new Uint8Array(32), saveslot: { baseUrl: "http://unused.invalid/" } };
    const empty = await version3();
    await createConnectorCore({ database: empty, ...zeros }).migrate();
    expect((await empty.query("select version from connector_core.meta")).rows).toEqual([
      { version: 8 },
    ]);
    const deletedOnly = await version3();
    await put(deletedOnly, [["sleep", "n1", null]]);
    await createConnectorCore({ database: deletedOnly, ...zeros }).migrate();
    expect(await kept(deletedOnly)).toEqual([
      { table_name: "sleep", record_key: '["n1"]', data: null, event_at: null },
    ]);
    expect(await columns(deletedOnly)).toEqual([
      { column_name: "data", data_type: "jsonb" },
      { column_name: "event_at", data_type: "timestamp with time zone" },
    ]);
  });

  it("with records sealed and a key that is not theirs (all zeros), changes nothing and says which key it needs", async () => {
    const db = await version3();
    await put(db, [
      ["sleep", "n1", { record_id: "n1" }],
      ["sleep", "n2", { record_id: "n2" }],
    ]);
    const zeros = createConnectorCore({
      database: db,
      key: new Uint8Array(32),
      saveslot: { baseUrl: "http://unused.invalid/" },
    });
    const refused = await zeros.migrate().then(
      () => undefined,
      (err: Error) => err.message,
    );
    // Neither the record's source key nor its source account: either can say who it is about.
    expect(refused).not.toContain("n1");
    expect(refused).not.toContain("sa_1");
    await expect(zeros.migrate()).rejects.toThrow(
      /moving records out of their seal \(layout version 4\) needs the key they were written with, and the key given does not open the record of the table health\.sleep with seq 1/,
    );
    expect((await db.query("select version from connector_core.meta")).rows).toEqual([
      { version: 3 },
    ]);
    expect(await columns(db)).toEqual([{ column_name: "data", data_type: "text" }]);
    // The host runs it again with the key the records were written with.
    await createConnectorCore({
      database: db,
      key: KEY,
      saveslot: { baseUrl: "http://unused.invalid/" },
    }).migrate();
    expect((await kept(db)).map((r) => r.data)).toEqual([{ record_id: "n1" }, { record_id: "n2" }]);
  });

  it("fills an event time in year 0 or 10000 UTC, from a time of year 1 or 9999", async () => {
    const db = await version3();
    await put(db, [
      ["sleep", "n1", { record_id: "n1", started_at: "0001-01-01T00:00:00+14:00" }],
      ["sleep", "n2", { record_id: "n2", started_at: "9999-12-31T23:00:00-23:59" }],
    ]);
    await migrate(db, "connector_core", keyed);
    const { rows } = await db.query<{ ms: string }>(
      "select round(extract(epoch from event_at) * 1000)::bigint::text as ms from connector_core.records order by record_key",
    );
    expect(rows.map((r) => new Date(Number(r.ms)).toISOString())).toEqual([
      "0000-12-31T10:00:00.000Z",
      "+010000-01-01T22:59:00.000Z",
    ]);
  });

  it("stops at a record the database cannot keep as JSON, and leaves everything as it was", async () => {
    const db = await version3();
    await put(db, [["sleep", "n1", { record_id: "n1", extra: "a\u0000b" }]]);
    await expect(migrate(db, "connector_core", keyed)).rejects.toThrow(
      /the record of the table health\.sleep with seq 1 has text the database cannot keep as JSON/,
    );
    expect((await db.query("select version from connector_core.meta")).rows).toEqual([
      { version: 3 },
    ]);
  });

  /**
   * `n` records kept and one deleted after every seventh, over the three tables: sleep with an
   * event time or without one, weight by date, devices with no event time.
   */
  function records(n: number) {
    const out: [string, string, Record<string, unknown> | null][] = [];
    for (let i = 0; i < n; i++) {
      const id = `r${String(i).padStart(5, "0")}`;
      const k = i % 4;
      if (k === 0)
        out.push([
          "sleep",
          id,
          {
            record_id: id,
            started_at: `2026-11-30T23:${String(i % 60).padStart(2, "0")}:00[Asia/Shanghai]`,
          },
        ]);
      else if (k === 1) out.push(["sleep", id, { record_id: id, minutes: i }]);
      else if (k === 2) out.push(["weight", id, { record_id: id, on: "2026-12-01" }]);
      else out.push(["devices", id, { record_id: id, label: `Phone ${i}` }]);
      if (i % 7 === 6) out.push(["sleep", `x${id}`, null]);
    }
    return out;
  }

  /** A database at version 3 with `n` records kept and some deleted, each row the same every time. */
  async function version3With(n: number): Promise<CoreDatabase> {
    const db = await version3();
    await put(db, records(n));
    await db.query("update connector_core.records set updated_at = '2026-12-01T00:00:00Z'");
    return db;
  }

  /** Every column of every record but those later versions add, in the key's order. */
  const everything = async (db: CoreDatabase) =>
    (
      await db.query<{ row: unknown }>(
        `select to_jsonb(r) - 'made_seq' as row from connector_core.records r
         order by source_account_id, slot, table_name, record_key`,
      )
    ).rows.map((r) => r.row);

  /**
   * Version 4 as it was before it wrote a batch in one statement: one statement a record. Kept here
   * to show that writing a batch at once leaves every record as writing them one by one did.
   */
  async function version4OneByOne(db: CoreDatabase): Promise<void> {
    await db.transaction(async (tx) => {
      await tx.query(
        "alter table connector_core.records add column plain jsonb, add column event_at timestamptz",
      );
      const { rows: declared } = await tx.query<{
        source_account_id: string;
        slot: string;
        timezone: string;
        definition: TableDocument;
      }>(
        `select t.source_account_id, t.slot, l.timezone, t.definition
         from connector_core.layout_tables t join connector_core.layouts l using (source_account_id, slot)`,
      );
      const tables = new Map(
        declared.map((t) => [`${t.source_account_id}\n${t.slot}\n${t.definition.name}`, t]),
      );
      const { rows } = await tx.query<{
        source_account_id: string;
        slot: string;
        table_name: string;
        record_key: string;
        data: string;
      }>(
        `select source_account_id, slot, table_name, record_key, data from connector_core.records
         where not deleted order by source_account_id, slot, table_name, record_key`,
      );
      for (const r of rows) {
        const data = JSON.parse(
          keyed.open(
            r.data,
            recordContext(r.source_account_id, r.slot, r.table_name, r.record_key),
          ),
        ) as Record<string, unknown>;
        const table = tables.get(`${r.source_account_id}\n${r.slot}\n${r.table_name}`);
        const at = table ? eventTime(table.definition, table.timezone, data) : null;
        await tx.query(
          `update connector_core.records set plain = $5, event_at = ${toTimestamp("$6")}
           where source_account_id = $1 and slot = $2 and table_name = $3 and record_key = $4`,
          [r.source_account_id, r.slot, r.table_name, r.record_key, JSON.stringify(data), at],
        );
      }
      await tx.query("alter table connector_core.records drop column data");
      await tx.query("alter table connector_core.records rename column plain to data");
    });
  }

  it.each([0, 1, 499, 500, 501, 999, 1000, 1001])(
    "leaves %i records kept, and those deleted, as writing them one by one did",
    async (n) => {
      const batched = await version3With(n);
      await migrate(batched, "connector_core", keyed);
      const oneByOne = await version3With(n);
      await version4OneByOne(oneByOne);
      const rows = await everything(batched);
      expect(rows).toEqual(await everything(oneByOne));
      expect(rows).toHaveLength(records(n).length);
      const { rows: counted } = await batched.query<{
        kept: number;
        timed: number;
        deleted: number;
      }>(
        `select count(*) filter (where jsonb_typeof(data) = 'object')::int as kept,
                count(event_at)::int as timed,
                count(*) filter (where deleted and data is null)::int as deleted
         from connector_core.records`,
      );
      expect(counted).toEqual([
        {
          kept: n,
          timed: records(n).filter(
            ([t, , d]) => d !== null && (t === "weight" || "started_at" in d),
          ).length,
          deleted: records(n).filter(([, , d]) => d === null).length,
        },
      ]);
    },
  );

  it("leaves nothing of a batch when a record in its middle does not open", async () => {
    const db = await version3With(1200);
    // Halfway into the second batch: the records before it in that batch are opened, not written.
    const { rows: middle } = await db.query<{ record_key: string; table_name: string }>(
      `select record_key, table_name from connector_core.records where not deleted
       order by source_account_id, slot, table_name, record_key offset 750 limit 1`,
    );
    const [r] = middle;
    if (!r) throw new Error("no record");
    await db.query("update connector_core.records set data = $1 where record_key = $2", [
      sealed(
        "sa_1",
        "health",
        r.table_name,
        r.record_key,
        { record_id: "other" },
        sealer(new Uint8Array(32).fill(8)),
      ),
      r.record_key,
    ]);
    const before = await everything(db);
    await expect(migrate(db, "connector_core", keyed)).rejects.toThrow(/does not open the record/);
    expect(await everything(db)).toEqual(before);
    expect(await columns(db)).toEqual([{ column_name: "data", data_type: "text" }]);
    expect((await db.query("select version from connector_core.meta")).rows).toEqual([
      { version: 3 },
    ]);
  });

  it("leaves nothing of the batches written when writing a later one fails", async () => {
    const db = await version3With(1200);
    const before = await everything(db);
    // The second batch's statement fails in the database, after the first was written.
    let writes = 0;
    const failing: CoreDatabase = {
      query: (sql, params) => db.query(sql, params),
      transaction: (fn) =>
        db.transaction((tx) =>
          fn({
            async query(sql, params) {
              if (sql.includes("from unnest(") && ++writes === 2) {
                await tx.query("select 1 / 0");
              }
              return tx.query(sql, params);
            },
          }),
        ),
    };
    await expect(migrate(failing, "connector_core", keyed)).rejects.toThrow(/division by zero/);
    expect(writes).toBe(2);
    expect(await everything(db)).toEqual(before);
    expect(await columns(db)).toEqual([{ column_name: "data", data_type: "text" }]);
    expect((await db.query("select version from connector_core.meta")).rows).toEqual([
      { version: 3 },
    ]);
    // Run again as it is, it moves every record.
    await migrate(db, "connector_core", keyed);
    expect(await everything(db)).toHaveLength(before.length);
  });
});

/** The records table's data and event time columns, as the database has them. */
async function columns(db: CoreDatabase) {
  return (
    await db.query<{ column_name: string; data_type: string }>(
      `select column_name, data_type from information_schema.columns
       where table_schema = 'connector_core' and table_name = 'records'
         and column_name in ('data', 'event_at', 'plain')
       order by column_name`,
    )
  ).rows;
}

/** Turns a database this build migrated back into what version 3 left: records sealed, as text. */
async function asVersion3(db: CoreDatabase): Promise<void> {
  await asVersion4(db);
  await db.query("drop index connector_core.records_by_event_at");
  await db.query("alter table connector_core.records drop column event_at");
  await db.query(
    "alter table connector_core.records alter column data type text using coalesce(data::text, '')",
  );
  await db.query("alter table connector_core.records alter column data set not null");
  await db.query("update connector_core.meta set version = 3");
}

/** A schema as version 5 left it: layouts without a version, no changes kept. */
async function asVersion5(db: CoreDatabase): Promise<void> {
  await asVersion6(db);
  await db.query("drop table connector_core.layout_changes");
  await db.query("alter table connector_core.layouts drop column sv");
  await db.query("update connector_core.meta set version = 5");
}

/** A schema as version 7 left it: no counts kept, the changes indexed by source account alone. */
async function asVersion7(db: CoreDatabase): Promise<void> {
  await db.query("drop table connector_core.record_counts");
  await db.query("drop index connector_core.records_by_table_seq");
  await db.query("create index records_by_seq on connector_core.records (source_account_id, seq)");
  await db.query("update connector_core.meta set version = 7");
}

/** A schema as version 6 left it: records and rows without the record they stand for. */
async function asVersion6(db: CoreDatabase): Promise<void> {
  await asVersion7(db);
  await db.query("alter table connector_core.records drop column made_seq");
  await db.query("alter table connector_core.row_map drop column made_seq");
  await db.query("drop table connector_core.sync_connections");
  await db.query("update connector_core.meta set version = 6");
}

/** A schema as version 4 left it: also no table of removed linked tables. */
async function asVersion4(db: CoreDatabase): Promise<void> {
  await asVersion5(db);
  await db.query("drop table connector_core.linked_revocations");
  await db.query("update connector_core.meta set version = 4");
}

/** A record's data as versions before 4 sealed it. */
function sealed(
  sourceAccount: string,
  slot: string,
  table: string,
  key: string,
  data: Record<string, unknown>,
  seal = keyed,
): string {
  return seal.seal(JSON.stringify(data), recordContext(sourceAccount, slot, table, key));
}
