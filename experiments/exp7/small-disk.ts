// Experiment 7: whether the residue clean-up can fill a small disk with the write-ahead log of its
// own rewrites, which stops the whole instance. Run it on a server made for this, on a disk of its
// own, never on one in use: with a high --limit it is meant to stop the server.
//
//   SAVESLOT_CHECK_URL=postgres://<role>@<host>:<port>/<maintenance database> \
//     node --conditions=source experiments/exp7/small-disk.ts --tables 58,58,58 [--limit 64] [--beside 1]
//
// One database for each of --tables, holding one table of about that many MB whose rows were just
// written; then the steps on the databases one after the other, as many opened by one process, with
// at most --limit MB before a checkpoint passes. --beside 1: a session writes about 1 MB/s to the log
// meanwhile. `disk.sh` beside this file makes the disk and the server and runs it.

import { Connection, type PostgresCell } from "../../packages/store-postgres/src/connection.ts";
import { PostgresBackend } from "../../packages/store-postgres/src/index.ts";
import { arg } from "../lib/util.ts";

const at = new URL(process.env["SAVESLOT_CHECK_URL"] ?? "");
const cell: PostgresCell = {
  host: at.hostname,
  port: Number(at.port),
  user: at.username,
  maintenanceDatabase: at.pathname.slice(1),
};
const sizes = arg("tables", "58,58,58").split(",").map(Number);
const limit = Number(arg("limit", "64"));
const backend = new PostgresBackend({
  cells: { small: cell },
  rewriteLimitBytes: limit * 1024 * 1024,
});
const admin = async (sql: string) => {
  const c = await Connection.connect(cell, cell.maintenanceDatabase as string);
  try {
    return await c.run(sql);
  } finally {
    await c.end();
  }
};

const stores = [];
for (const [i, mb] of sizes.entries()) {
  const s = await backend.open(
    { kind: "postgres", cell: "small", database: `small_${i}` },
    { create: true },
  );
  await s.write(async (tx) => {
    await tx.exec("CREATE TABLE notes (id serial, body text)");
    // About 100 bytes a row with its header.
    await tx.query(
      `INSERT INTO notes (body) SELECT md5(g::text) || md5((g + 1)::text) FROM generate_series(1, $1::int) g`,
      [Math.round((mb * 1024 * 1024) / 102)],
    );
  });
  stores.push(s);
}
// PostgreSQL keeps old log files for reuse by an estimate that falls a tenth at each checkpoint:
// brought down, so that the rewrites' log needs room of its own, as it would after a quiet time.
for (let i = 0; i < 60; i++) {
  await admin("CREATE TABLE x ()");
  await admin("DROP TABLE x");
  await admin("SELECT pg_switch_wal()");
  await admin("CHECKPOINT");
}
await (await import("node:fs/promises")).writeFile(arg("ready", "/dev/null"), "ready");
if (arg("ready", "") !== "") await new Promise((f) => setTimeout(f, 3000));

let beside = arg("beside", "0") === "1";
const writing = (async () => {
  while (beside) {
    await admin("SELECT pg_logical_emit_message(false, 'beside', repeat('x', 1000000))").catch(
      () => {},
    );
    await new Promise((f) => setTimeout(f, 1000));
  }
})();

for (const [i, s] of stores.entries()) {
  const from = performance.now();
  const r = await s
    .purgeResidue(["notes"], { lacking: ["pg_checkpoint"] })
    .catch((e: { code?: string; step?: string }) =>
      e.step === "grants" ? "rewritten" : `failed: ${e.code ?? String(e)}`,
    );
  console.log(
    `table ${i + 1} of about ${sizes[i]} MB: ${typeof r === "string" ? r : JSON.stringify(r)} (${Math.round(performance.now() - from)} ms)`,
  );
}
beside = false;
await writing;
const up = await admin("SELECT 1").then(
  () => true,
  () => false,
);
console.log(up ? "the server is up" : "THE SERVER IS DOWN");
await Promise.all(stores.map((s) => s.close().catch(() => {})));
process.exitCode = up ? 0 : 1;
