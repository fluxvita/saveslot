// connector-core on a real PostgreSQL, where transactions run at the same time (on PGlite they
// never do): two writes to one source account, the first slow to commit, and a sync between them.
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
 * A pool whose next commit, once `hold` is called, waits until it is let go: a write that is slow
 * to commit. `held` resolves when that commit has been reached.
 */
function gatedPool(pool: pg.Pool) {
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
          if (armed && sql === "commit") {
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
});
