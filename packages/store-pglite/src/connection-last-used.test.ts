// A connection's last use in `connections.list` (04-contract «Administrative operations»,
// 04-contract-types `Connection.last_used_at`): the later of the recorded instant of its last
// operation in the log and the instant of its last read record kept in `read_log`; worked out
// when listed, from the log and the read records only. Reads still in the read buffer do not count
// until flushed (02-architecture «Durability of read_log»); `activity` does not count; a refused
// write moves nothing; a revoked connection keeps its last use. Fictional IDs and names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type ConnectionRecord,
  createOpsContext,
  createTenant,
  flushReads,
  issueConnection,
  listConnections,
  newReadId,
  OpsError,
  type ReadOrigin,
  readBufferOf,
  readTail,
  revokeConnection,
  schemaDraft,
  type TenantStore,
  WriteError,
  write,
} from "@fluxvita/saveslot-kernel";
import { scratchAnchorStore } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "./testing/test-backend.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;

/** The instant at minute `m` of the test's hour. */
const at = (m: number) => `2026-11-10T04:${String(m).padStart(2, "0")}:00.000Z`;
const ctx = (actor: string, minute: number, trigger: string | null = null) =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger,
    task: null,
    visibility: { kind: "all" },
    idempotency_key_window: 86_400_000,
    idempotency_window: 86_400_000,
    now: at(minute),
    confirmation: null,
  } as never);

const root = mkdtempSync(join(tmpdir(), "saveslot-last-used-"));
let store: TenantStore;

/** A read of `actor` at minute `m`, put in the read buffer (not yet in `read_log`). */
function bufferRead(actor: string, m: number, origin?: ReadOrigin, selfcheck = false): void {
  readBufferOf(store).record({
    read: newReadId(),
    actor,
    task: null,
    at: at(m),
    pos: 1,
    operation: "catalog",
    ...(origin !== undefined ? { origin } : {}),
    ...(selfcheck ? { selfcheck: true } : {}),
    rows: [],
    coarse: [],
    lastRead: [],
  } as never);
}
const flush = (m: number) => flushReads(store, ctx("system", m, "flushReads"));
const issue = async (name: string, m: number) =>
  (await issueConnection(store, ctx(USER, m), { name, via: "token" })).id;
const insert = (actor: string, m: number, table = "health.runs") =>
  write(store, ctx(actor, m), {
    sv: 1,
    ops: [{ intent: "insert", table, set: { note: `at ${m}` } }],
  } as never);

/** Each listed connection's last use, revoked ones included, by ID. */
async function lastUsed(): Promise<Record<string, string | undefined>> {
  const r = await listConnections(store, ctx(USER, 59), { include_revoked: true });
  return Object.fromEntries(r.connections.map((c: ConnectionRecord) => [c.id, c.last_used_at]));
}

/** Row counts of the log and of the read records, and of `activity_last_seen`. */
const counts = () =>
  store.read(async (tx) => {
    const out: Record<string, number> = {};
    for (const t of ["log_events", "log_content", "read_log", "read_log_rows", "last_read"]) {
      const r = await tx.query<{ n: string | number }>(`SELECT count(*) AS n FROM ${t}`);
      out[t] = Number(r.rows[0]?.n);
    }
    const s = await tx.query<{ actor: string; at: string }>(
      "SELECT actor, at FROM activity_last_seen ORDER BY actor",
    );
    return { rows: out, activity_last_seen: s.rows };
  });

const refusal = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof OpsError || e instanceof WriteError) return { code: e.code, ...e.detail };
    throw e;
  }
  return "accepted";
};

let logLater = "";
let readLater = "";
let unused = "";
let artifact = "";

beforeAll(async () => {
  store = await testBackend().open({ kind: "pglite", dir: join(root, "tenant") }, { create: true });
  await createTenant(store, ctx(USER, 0));
  await schemaDraft(store, ctx(USER, 1), {
    document: {
      slot: "health",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "runs",
          kind: "base",
          description: "one row each",
          time: { type: "none" },
          fields: [{ name: "note", type: "text", description: "what" }],
        },
      ],
    },
  } as never);
  logLater = await issue("Laptop · writer", 2);
  readLater = await issue("Phone · reader", 2);
  unused = await issue("Desk · idle", 2);
  artifact = await issue("Viewer · artifacts", 2);
  // Log later than its reads: a read at :05, a write at :10.
  bufferRead(logLater, 5);
  await flush(6);
  await insert(logLater, 10);
  // Reads later than its log: a write at :03, a read at :12.
  await insert(readLater, 3);
  bufferRead(readLater, 12);
  await flush(13);
  // Only reads made for an Artifact: its evaluation at :07 and a trial run at :08.
  bufferRead(artifact, 7, { artifact: "ar_x", rev: 1 });
  bufferRead(artifact, 8, { artifact: "ar_x", rev: 0, trial: true });
  await flush(9);
  // The idle one has called activity (not a read record); the moment is kept all the same.
  await store.write((tx) =>
    tx.query("INSERT INTO activity_last_seen (actor, at) VALUES ($1, $2)", [unused, at(20)]),
  );
}, T);
afterAll(async () => {
  await store?.close();
  rmSync(root, { recursive: true, force: true });
}, T);

describe("last_used_at in connections.list", () => {
  it("the later of the last operation in the log and the last read record; none when there is neither", async () => {
    const used = await lastUsed();
    expect(used[logLater]).toBe(at(10));
    expect(used[readLater]).toBe(at(12));
    // An Artifact's evaluation and trial run are read records: they count.
    expect(used[artifact]).toBe(at(8));
    // Never wrote or read: absent, though it called activity.
    expect(used[unused]).toBeUndefined();
    const r = await listConnections(store, ctx(USER, 59));
    expect(r.connections.find((c) => c.id === unused)).not.toHaveProperty("last_used_at");
  });

  it("reads only the log and the read records: a list changes no row of them", async () => {
    const before = await counts();
    expect(before.rows["log_events"]).toBeGreaterThan(0);
    expect(before.rows["read_log"]).toBeGreaterThan(0);
    expect(before.activity_last_seen.length).toBeGreaterThan(0);
    await lastUsed();
    await listConnections(store, ctx(USER, 59));
    expect(await counts()).toEqual(before);
  });

  it("a write refused appends nothing and does not move it", async () => {
    const tail = await store.read(async (tx) => (await readTail(tx))?.seq);
    expect(await refusal(insert(logLater, 30, "health.nowhere"))).toMatchObject({
      code: "unknown_table",
    });
    expect(await store.read(async (tx) => (await readTail(tx))?.seq)).toBe(tail);
    expect((await lastUsed())[logLater]).toBe(at(10));
  });

  it("a read still in the buffer counts once it is flushed, not before", async () => {
    bufferRead(readLater, 40);
    expect((await lastUsed())[readLater]).toBe(at(12));
    await flush(41);
    expect((await lastUsed())[readLater]).toBe(at(40));
  });

  it("a revoked connection keeps its last use before the revocation", async () => {
    await revokeConnection(store, scratchAnchorStore(), ctx(USER, 45), { id: logLater as never });
    const r = await listConnections(store, ctx(USER, 59), { include_revoked: true });
    expect(r.connections.find((c) => c.id === logLater)).toMatchObject({
      state: "revoked",
      revoked_at: at(45),
      last_used_at: at(10),
    });
  });

  it("the self-check of `saveslot connect` does not count, alone or after a read", async () => {
    const checked = await issue("Tablet · connected", 46);
    bufferRead(checked, 47, undefined, true);
    await flush(47);
    expect((await lastUsed())[checked]).toBeUndefined();
    bufferRead(checked, 48);
    bufferRead(checked, 49, undefined, true);
    await flush(49);
    expect((await lastUsed())[checked]).toBe(at(48));
  });

  it("a connection's revocation of itself does not count: none when never used, its last use before it", async () => {
    const idle = await issue("Old laptop · idle", 50);
    const wrote = await issue("Old phone · writer", 50);
    await insert(wrote, 51);
    for (const id of [idle, wrote])
      await revokeConnection(store, scratchAnchorStore(), ctx(id, 52), { id: id as never });
    const r = await listConnections(store, ctx(USER, 59), { include_revoked: true });
    const listed = (id: string) => r.connections.find((c) => c.id === id);
    expect(listed(idle)).toMatchObject({ state: "revoked", revoked_at: at(52) });
    expect(listed(idle)).not.toHaveProperty("last_used_at");
    expect(listed(wrote)).toMatchObject({ revoked_at: at(52), last_used_at: at(51) });
  });

  it("the index it reads the log by is in the store", async () => {
    const r = await store.read((tx) =>
      tx.query<{ def: string }>(
        `SELECT pg_get_indexdef(i.indexrelid) AS def FROM pg_index i
           JOIN pg_class c ON c.oid = i.indexrelid WHERE c.relname = 'log_events_head_actor'`,
      ),
    );
    expect(r.rows.map((x) => x.def)).toEqual([
      "CREATE INDEX log_events_head_actor ON public.log_events USING btree (actor, seq) WHERE (seq = op)",
    ]);
  });

  it("each half is one step down its actor index, with statistics and without, however long both are", async () => {
    await store.write((tx) =>
      tx.query(
        `INSERT INTO read_log (read_id, actor, at, pos, operation)
           SELECT 'rd_many' || i, $1, $2, 1, 'catalog' FROM generate_series(1, 5000) i`,
        [readLater, at(57)],
      ),
    );
    // Operations of the user's as many, so that no scan of the whole log is the cheaper one. Rows
    // of the index columns only: the last case, as the log is not one a write could follow.
    await store.write((tx) =>
      tx.query(
        `INSERT INTO log_events (seq, header, header_hash, type, actor, at, op)
           SELECT t.seq + i, '{}', decode(repeat('00', 32), 'hex'), 'record.written', $1, $2, t.seq + i
             FROM (SELECT max(seq) AS seq FROM log_events) t, generate_series(1, 5000) i`,
        [USER, at(57)],
      ),
    );
    // The statement `listConnections` runs, explained with its own parameters.
    let sent: [string, unknown] | undefined;
    const watching = {
      read: (f: (tx: unknown) => Promise<unknown>) =>
        store.read((tx) =>
          f({
            query: (sql: string, params: unknown) => {
              if (sql.includes("read_log")) sent = [sql, params];
              return tx.query(sql, params as never);
            },
          }),
        ),
    } as unknown as TenantStore;
    await listConnections(watching, ctx(USER, 59));
    const [sql, params] = sent ?? ["", undefined];
    for (const analyzed of [false, true]) {
      if (analyzed)
        await store.write(async (tx) => {
          for (const t of ["read_log", "log_events", "principals"]) await tx.query(`ANALYZE ${t}`);
        });
      const plan = await store.read((tx) =>
        tx.query<Record<string, string>>(`EXPLAIN ${sql}`, params as never),
      );
      const scans = plan.rows
        .map((x) => Object.values(x)[0] as string)
        .filter((l) => /on (read_log|log_events)\b/.test(l))
        .map(
          (l) =>
            /(Index Scan|Index Only Scan|Seq Scan|Bitmap)( Backward)?( using \w+)?/.exec(l)?.[0],
        );
      expect(scans, `analyzed: ${analyzed}`).toEqual([
        "Index Scan Backward using log_events_head_actor",
        "Index Scan Backward using read_log_actor",
      ]);
    }
  });
});
