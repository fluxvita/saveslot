// Experiment 7: the residue clean-up's steps on a server as it is, to be run on a managed PostgreSQL
// before a release changes them. It makes a database of its own on that server, writes made-up rows,
// deletes them, runs the clean-up as SaveSlot does (packages/store-postgres), says of each step
// whether it was done and of each file whether it was replaced, and drops the database.
//
//   SAVESLOT_CHECK_URL=postgres://<role>@<host>:<port>/<maintenance database>[?sslmode=require] \
//     node --conditions=source experiments/exp7/managed.ts [--rows 2000]
//
// The role is the one SaveSlot connects as (CREATEDB). The password comes from the URL or PGPASSWORD
// and is not printed, nor is the address. Exit code 0 when the steps on the database were all done.
// What it cannot see is the server's files: that a replaced file leaves nothing of the old one is
// what the experiment measured on a server of its own.

import { randomBytes } from "node:crypto";
import { Connection, type PostgresCell } from "../../packages/store-postgres/src/connection.ts";
import { PostgresBackend } from "../../packages/store-postgres/src/index.ts";
import { arg } from "../lib/util.ts";

const url = process.env["SAVESLOT_CHECK_URL"];
if (url === undefined) {
  console.error("SAVESLOT_CHECK_URL is not set: the server to check, as the role SaveSlot uses");
  process.exit(64);
}
const rows = Number(arg("rows", "2000"));
/** The server's address; `sslmode` as SAVESLOT_CELL_DATABASE_URL takes it. */
const cell: PostgresCell = ((u) => {
  const ssl = u.searchParams.get("sslmode") ?? "disable";
  const password = decodeURIComponent(u.password) || process.env["PGPASSWORD"];
  return {
    host: decodeURIComponent(u.hostname),
    user: decodeURIComponent(u.username),
    ...(u.port !== "" ? { port: Number(u.port) } : {}),
    ...(password !== undefined && password !== "" ? { password } : {}),
    ...(ssl === "disable" ? {} : { ssl: { rejectUnauthorized: ssl !== "require" } }),
    maintenanceDatabase: u.pathname.replace(/^\//, "") || "postgres",
  };
})(new URL(url));
const database = `saveslot_check_${randomBytes(4).toString("hex")}`;
const marker = `MADE_UP_${randomBytes(6).toString("hex")}`;
const TABLES = ["notes", "pg_catalog.pg_statistic"];

const ran: { step: string; from: number }[] = [];
const backend = new PostgresBackend({
  cells: { check: cell },
  purgeBeforeStep: async (step) => {
    ran.push({ step, from: performance.now() });
  },
});
const told = (e: unknown) => {
  const { code, sqlState, step, missing } = e as Record<string, unknown>;
  return JSON.stringify({ code, sqlState, step, missing });
};

let ok = false;
console.log(`database ${database} (dropped at the end; drop it by hand if this is interrupted)`);
const missing = await backend.residueGrants("check").catch((e: unknown) => told(e));
console.log(`at start, on the maintenance database, missing: ${JSON.stringify(missing)}`);
const store = await backend.open({ kind: "postgres", cell: "check", database }, { create: true });
try {
  const files = () =>
    store.read(async (tx) => {
      const out: Record<string, string> = {};
      for (const t of TABLES) {
        const r = await tx.query<{ f: string }>(
          "SELECT pg_relation_filenode($1::regclass)::text AS f",
          [t],
        );
        out[t] = r.rows[0]?.f ?? "none";
      }
      return out;
    });
  const statistics = () =>
    store.read(async (tx) => {
      const r = await tx.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM pg_stats
         WHERE schemaname = 'public' AND tablename = 'notes' AND most_common_vals::text LIKE $1`,
        [`%${marker}%`],
      );
      return r.rows[0]?.n ?? 0;
    });
  await store.write(async (tx) => {
    await tx.exec("CREATE TABLE notes (id serial PRIMARY KEY, body text)");
    await tx.exec("CREATE INDEX notes_body ON notes (body)");
    await tx.query("INSERT INTO notes (body) SELECT $1 FROM generate_series(1, $2::int)", [
      marker,
      rows,
    ]);
    await tx.exec("ANALYZE notes");
  });
  await store.write((tx) => tx.exec("DELETE FROM notes"));
  const lacking = await store.residueLacks();
  console.log(`missing for the whole clean-up: ${JSON.stringify(lacking)}`);
  // How the bound on rewriting tells that a checkpoint has passed (packages/store-postgres/src/rewrite-budget.ts).
  for (const [what, sql] of [
    [
      "pg_control_checkpoint()",
      "SELECT redo_lsn::text AS redo, (pg_current_wal_insert_lsn() - redo_lsn)::text AS written_since FROM pg_control_checkpoint()",
    ],
    [
      "pg_stat_checkpointer",
      "SELECT num_done::text AS done, current_setting('checkpoint_timeout') AS timeout, current_setting('max_wal_size') AS max_wal_size, current_setting('data_checksums') AS checksums FROM pg_stat_checkpointer",
    ],
  ] as const) {
    const r = await store.read((tx) => tx.query(sql)).catch((e: unknown) => told(e));
    console.log(
      `${what}: ${typeof r === "string" ? `NOT readable ${r}` : `readable ${JSON.stringify(r.rows[0])}`}`,
    );
  }
  const was = await files();
  console.log(
    `statistics with the made-up text before: ${await statistics()} (expected 1 or more)`,
  );
  let onDatabase = false;
  let said = "";
  ran.length = 0;
  const begun = performance.now();
  try {
    const r = await store.purgeResidue(["notes"], {
      lacking,
      onDatabaseDone: async () => {
        onDatabase = true;
      },
    });
    said = r.ok ? "wholly done" : `not done: ${JSON.stringify(r)}`;
  } catch (e) {
    said = `ended: ${told(e)}`;
  }
  const end = performance.now();
  const finished = said === "wholly done" || said.includes('"step":"grants"');
  for (const [i, x] of ran.entries()) {
    const last = i === ran.length - 1;
    const ms = Math.round((ran[i + 1]?.from ?? end) - x.from);
    console.log(`  ${last && !finished ? "STOPPED" : "done   "} ${x.step} (${ms} ms)`);
  }
  console.log(`outcome after ${Math.round(end - begun)} ms: ${said}`);
  console.log(`steps on the database: ${onDatabase ? "all done" : "NOT all done"}`);
  const is = await files();
  const replaced = TABLES.map((t) => is[t] !== was[t]);
  for (const [i, t] of TABLES.entries())
    console.log(`file of ${t}: ${replaced[i] === true ? "replaced" : "NOT replaced"}`);
  const left = await statistics();
  console.log(`statistics with the made-up text after: ${left} (expected 0)`);
  ok = onDatabase && left === 0 && replaced.every(Boolean);
} finally {
  await store.close();
  const c = await Connection.connect(cell, cell.maintenanceDatabase ?? "postgres");
  try {
    await c.run(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
    console.log(`database ${database} dropped`);
  } finally {
    await c.end();
  }
}
console.log(ok ? "OK" : "NOT OK");
process.exitCode = ok ? 0 : 1;
