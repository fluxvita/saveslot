// connector-core on a real PostgreSQL, where transactions run at the same time (on PGlite they
// never do): two writes to one source account, the first slow to commit, and a sync between them;
// several processes migrating one empty schema at once.
//
// SAVESLOT_TEST_POSTGRES_URL names the server (scripts/test-postgres.ts runs this file with it);
// the tables go in a schema of their own there, dropped at the end. Without the variable the file
// is skipped, and says so; with SAVESLOT_TEST_POSTGRES_REQUIRED=1 its absence is an error instead.

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type ConnectorCore,
  createConnectorCore,
  type PgPoolLike,
  pgPoolDatabase,
} from "./index.ts";
import { connected, KEY, nightOp, write } from "./testing/core.fixture.ts";

const url = process.env["SAVESLOT_TEST_POSTGRES_URL"] ?? "";
if (url === "") {
  if (process.env["SAVESLOT_TEST_POSTGRES_REQUIRED"] === "1") {
    throw new Error("SAVESLOT_TEST_POSTGRES_REQUIRED=1, but SAVESLOT_TEST_POSTGRES_URL is not set");
  }
  process.stderr.write(
    "skipped: connector-core on PostgreSQL (SAVESLOT_TEST_POSTGRES_URL names no server)\n",
  );
}

const SCHEMA = `connector_core_test_${process.pid}`;

/**
 * A pool whose next commit (or next statement `at` picks), once `hold` is called, waits until it is
 * let go: a write that is slow to commit. `held` resolves when that statement has been reached.
 */
function gatedPool(pool: pg.Pool, at: (sql: string) => boolean = (sql) => sql === "commit") {
  let armed = false;
  let reached = () => {};
  let release = () => {};
  const held = new Promise<void>((r) => {
    reached = r;
  });
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const gated: PgPoolLike = {
    query: (sql, params) => pool.query(sql, params) as never,
    async connect() {
      const client = await pool.connect();
      return {
        async query(sql: string, params?: unknown[]) {
          if (armed && at(sql)) {
            armed = false;
            reached();
            await gate;
          }
          return client.query(sql, params) as never;
        },
        release: (err?: Error | boolean) => client.release(err),
      };
    },
  };
  return {
    gated,
    hold: () => {
      armed = true;
    },
    held,
    release: () => release(),
  };
}

/** The service as far as a subscription needs it: a slot with the target table, and writes kept by source key. */
function fakeService() {
  const rows = new Map<string, Record<string, unknown>>();
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith("/schema")) {
      return Response.json({
        sv: 1,
        document: {
          timezone: "UTC",
          tables: [{ name: "sleep", external_key: ["origin", "record_id"] }],
        },
      });
    }
    if (path.endsWith("/tables")) return Response.json({ tables: [{ table: "sleep", sv: 1 }] });
    if (path === "/v1/writes") {
      const body = JSON.parse(String(init?.body)) as {
        ops: { external_key: { record_id: string }; set: Record<string, unknown> }[];
      };
      return Response.json({
        status: "saved",
        ops: body.ops.map((op, i) => {
          rows.set(op.external_key.record_id, op.set);
          return {
            op_index: i,
            outcome: "applied",
            target: { row: `r_${op.external_key.record_id}` },
            ver: "v1.0",
          };
        }),
      });
    }
    return Response.json({ error: { code: "not_found", message: path } }, { status: 404 });
  };
  return { rows, fetch };
}

describe.skipIf(url === "")("on PostgreSQL", () => {
  let pool: pg.Pool;

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url, max: 8 });
    await pool.query(`drop schema if exists ${SCHEMA} cascade`);
  });
  afterAll(async () => {
    await pool?.query(`drop schema if exists ${SCHEMA} cascade`);
    await pool?.end();
  });

  it("a write that commits after a later one is not passed over by a sync between the two", async () => {
    const gate = gatedPool(pool);
    const service = fakeService();
    const core: ConnectorCore = createConnectorCore({
      database: pgPoolDatabase(gate.gated),
      schema: SCHEMA,
      key: KEY,
      saveslot: { baseUrl: "http://saveslot.test/", fetch: service.fetch },
    });
    await core.migrate();
    // Two installations reporting into one source account: a phone and a watch.
    const phone = await connected(core, "acc_ada", "inst_phone");
    const watch = await connected(core, "acc_ada", "inst_watch");
    expect(watch.sourceAccount).toBe(phone.sourceAccount);
    const sub = await core.subscribe({
      account: "acc_ada",
      sourceAccount: phone.sourceAccount,
      sourceSlot: "health",
      sourceTable: "sleep",
      fields: ["minutes"],
      targetSlot: "life",
      connection: { token: "sls_test", id: "cn_test" },
    });

    // The phone's write takes its seq first and is slow to commit.
    gate.hold();
    const phoneWrite = write(core, phone.token, [nightOp("from_phone", { minutes: 400 })]);
    await gate.held;
    // The watch's write comes meanwhile; whatever it commits is synced at once.
    let watchDone = false;
    const watchWrite = write(core, watch.token, [nightOp("from_watch", { minutes: 300 })]).then(
      (r) => {
        watchDone = true;
        return r;
      },
    );
    await Promise.race([watchWrite, new Promise((r) => setTimeout(r, 500))]);
    await core.idle();
    const watchDoneFirst = watchDone;

    gate.release();
    await Promise.all([phoneWrite, watchWrite]);
    await core.idle();
    await core.catchUp();
    await core.idle();
    expect([...service.rows.keys()].sort()).toEqual(["from_phone", "from_watch"]);
    expect((await core.subscriptions("acc_ada")).find((s) => s.id === sub.id)).toMatchObject({
      behind: 0,
      skipped: 0,
      lastError: null,
    });
    // The watch's write waited for the phone's to commit: one write at a time per source account.
    expect(watchDoneFirst).toBe(false);
  });
  it("forgetting a source account waits for a write into it under way, and removes what it wrote", async () => {
    const gate = gatedPool(pool);
    const core: ConnectorCore = createConnectorCore({
      database: pgPoolDatabase(gate.gated),
      schema: SCHEMA,
      key: KEY,
      saveslot: { baseUrl: "http://saveslot.test/", fetch: fakeService().fetch },
    });
    await core.migrate();
    const phone = await connected(core, "acc_forget", "inst_phone");
    gate.hold();
    const writing = write(core, phone.token, [nightOp("late", { minutes: 400 })]);
    await gate.held;
    let forgotten = false;
    const forgetting = core.forgetSourceAccount("acc_forget", phone.sourceAccount).then((r) => {
      forgotten = true;
      return r;
    });
    await Promise.race([forgetting, new Promise((r) => setTimeout(r, 500))]);
    const forgottenFirst = forgotten;
    gate.release();
    await writing;
    expect(await forgetting).toEqual({ connections: [] });
    expect(forgottenFirst).toBe(false);
    const { rows } = await pool.query<{ n: number }>(
      `select count(*)::int as n from ${SCHEMA}.records where source_account_id = $1`,
      [phone.sourceAccount],
    );
    expect(rows).toEqual([{ n: 0 }]);
    expect(await core.sources("acc_forget")).toEqual([]);
  });
  it("forgetting an account and one of its source accounts at once: one waits for the other, no deadlock", async () => {
    // forgetAccount held after it deleted the subscriptions, before it deletes the source accounts.
    const gate = gatedPool(pool, (sql) =>
      sql.startsWith(`delete from ${SCHEMA}.source_accounts where account`),
    );
    const core: ConnectorCore = createConnectorCore({
      database: pgPoolDatabase(gate.gated),
      schema: SCHEMA,
      key: KEY,
      saveslot: { baseUrl: "http://saveslot.test/", fetch: fakeService().fetch },
    });
    await core.migrate();
    const phone = await connected(core, "acc_both", "inst_phone");
    await pool.query(
      `insert into ${SCHEMA}.subscriptions (id, account, source_account_id, source_slot, source_table, fields,
         target_slot, target_table, kernel_connection, kernel_token, created_at)
       values ('sb_both', 'acc_both', $1, 'health', 'sleep', '["minutes"]', 'life', 'sleep', 'kc_both', 'sealed', now())`,
      [phone.sourceAccount],
    );
    gate.hold();
    const all = core.forgetAccount("acc_both");
    await gate.held;
    let oneDone = false;
    // Its outcome taken at once: it may fail before `all` is awaited, and a rejection with no
    // handler yet would be reported as unhandled.
    const one = core.forgetSourceAccount("acc_both", phone.sourceAccount).then(
      () => undefined,
      (e: unknown) => e,
    );
    void one.finally(() => {
      oneDone = true;
    });
    await new Promise((r) => setTimeout(r, 500));
    const oneWaited = !oneDone;
    gate.release();
    expect(await all).toEqual({ connections: ["kc_both"] });
    expect(await one).toMatchObject({ status: 404, extra: { reason: "source_account" } });
    expect(oneWaited).toBe(true);
  });

  it("a subscription made while a source account is forgotten waits for it and fails, rather than going unreported", async () => {
    // forgetSourceAccount held after it deleted the subscriptions, before it deletes the source account.
    const gate = gatedPool(pool, (sql) =>
      sql.startsWith(`delete from ${SCHEMA}.source_accounts where id`),
    );
    const core: ConnectorCore = createConnectorCore({
      database: pgPoolDatabase(gate.gated),
      schema: SCHEMA,
      key: KEY,
      saveslot: { baseUrl: "http://saveslot.test/", fetch: fakeService().fetch },
    });
    await core.migrate();
    const phone = await connected(core, "acc_late_sub", "inst_phone");
    gate.hold();
    const forgetting = core.forgetSourceAccount("acc_late_sub", phone.sourceAccount);
    await gate.held;
    // As `subscribe` inserts it, on another connection.
    let inserted = false;
    const inserting = pool
      .query(
        `insert into ${SCHEMA}.subscriptions (id, account, source_account_id, source_slot, source_table, fields,
           target_slot, target_table, kernel_connection, kernel_token, created_at)
         values ('sb_late', 'acc_late_sub', $1, 'health', 'sleep', '["minutes"]', 'life', 'sleep', 'kc_late', 'sealed', now())`,
        [phone.sourceAccount],
      )
      .finally(() => {
        inserted = true;
      })
      // Its outcome taken at once: the insert may fail before `forgetting` is awaited, and a
      // rejection with no handler yet would be reported as unhandled.
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    await new Promise((r) => setTimeout(r, 500));
    const insertWaited = !inserted;
    gate.release();
    // Not inserted, so not removed by the cascade with its connection given to no one.
    expect(await forgetting).toEqual({ connections: [] });
    expect(await inserting).toMatchObject({ code: "23503" });
    expect(insertWaited).toBe(true);
    const { rows } = await pool.query(
      `select id from ${SCHEMA}.subscriptions where id = 'sb_late'`,
    );
    expect(rows).toEqual([]);
  });
  it("migrates once when several processes start together on an empty schema", async () => {
    const schema = `${SCHEMA}_m`;
    // Four connections, each of which has looked for the schema and found it not there.
    const own = new pg.Pool({ connectionString: url, max: 4 });
    const clients = await Promise.all(Array.from({ length: 4 }, () => own.connect()));
    for (const c of clients) await c.query(`drop schema if exists ${schema} cascade`);
    for (const c of clients) c.release();
    try {
      const cores = Array.from({ length: 4 }, () =>
        createConnectorCore({
          database: pgPoolDatabase(own),
          schema,
          key: KEY,
          saveslot: { baseUrl: "http://saveslot.test/" },
        }),
      );
      // All four wait for the lock while the test holds it, so each waited for another's
      // migration when it gets it.
      const holder = await pool.connect();
      let results: PromiseSettledResult<void>[];
      try {
        await holder.query("begin");
        await holder.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [
          `connector-core:${schema}`,
        ]);
        const migrating = Promise.allSettled(cores.map((c) => c.migrate()));
        // This lock's waiters only: another run on the server may wait for advisory locks too.
        for (let waiting = 0, tries = 0; waiting < 4; tries++) {
          if (tries > 500) throw new Error(`only ${waiting} of 4 migrations wait for the lock`);
          await new Promise((r) => setTimeout(r, 20));
          const { rows } = await pool.query<{ n: number }>(
            `select count(*)::int as n from pg_locks
             where locktype = 'advisory' and not granted and database = (
               select oid from pg_database where datname = current_database())
               and ((classid::bigint << 32) | objid::bigint) = hashtextextended($1, 0)`,
            [`connector-core:${schema}`],
          );
          waiting = rows[0]?.n ?? 0;
        }
        await holder.query("commit");
        results = await migrating;
      } finally {
        holder.release();
      }
      expect(results.filter((r) => r.status === "rejected")).toEqual([]);
      const { rows } = await own.query<{ version: number }>(`select version from ${schema}.meta`);
      expect(rows).toEqual([{ version: 6 }]);
    } finally {
      await own.query(`drop schema if exists ${schema} cascade`);
      await own.end();
    }
  });
  it("pages a table's records from its primary key, whatever the database's collation", async () => {
    // The order records() asks for, by the key's bytes, must be the primary key's: no Sort, even
    // on a database whose collation is not "C" (PGlite's always is, so only this file shows it).
    const core = createConnectorCore({
      database: pgPoolDatabase(pool),
      schema: SCHEMA,
      key: KEY,
      saveslot: { baseUrl: "http://saveslot.test/" },
    });
    await core.migrate();
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("set local enable_seqscan = off");
      const { rows } = await client.query<{ "QUERY PLAN": unknown }>(
        `explain (format json) select record_key from ${SCHEMA}.records
         where source_account_id = $1 and slot = $2 and table_name = $3 and record_key collate "C" > $4
         order by record_key collate "C" limit 51`,
        ["sa_x", "health", "sleep", "[]"],
      );
      const plan = JSON.stringify(rows[0]?.["QUERY PLAN"]);
      expect(plan).toContain("records_pkey");
      expect(plan).not.toContain('"Node Type":"Sort"');
    } finally {
      await client.query("rollback");
      client.release();
    }
  });

  it("reads a table's records by a range of event time from its index, in its order", async () => {
    // The statement records() sends with a range and a cursor: no Sort, from records_by_event_at.
    const core = createConnectorCore({
      database: pgPoolDatabase(pool),
      schema: SCHEMA,
      key: KEY,
      saveslot: { baseUrl: "http://saveslot.test/" },
    });
    await core.migrate();
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("set local enable_seqscan = off");
      const { rows } = await client.query<{ "QUERY PLAN": unknown }>(
        `explain (format json) select record_key from ${SCHEMA}.records
         where source_account_id = $1 and slot = $2 and table_name = $3 and event_at is not null
           and event_at >= $5 and event_at < $6 and (event_at, record_key) > ($7::timestamptz, $8)
         order by event_at, record_key limit $4`,
        [
          "sa_x",
          "health",
          "sleep",
          51,
          "2026-11-01T00:00:00Z",
          "2026-12-01T00:00:00Z",
          "2026-11-02T00:00:00Z",
          "[]",
        ],
      );
      const plan = JSON.stringify(rows[0]?.["QUERY PLAN"]);
      expect(plan).toContain("records_by_event_at");
      expect(plan).not.toContain('"Node Type":"Sort"');
    } finally {
      await client.query("rollback");
      client.release();
    }
  });
});
