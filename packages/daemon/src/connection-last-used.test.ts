// A connection's last use (04-contract-types `Connection.last_used_at`) through the local service's
// socket: worked out when listed, nothing written on the authentication path; a request refused
// and MCP's `tools/list`, which reads no data, do not move it; a write does. Fictional names.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  authenticate,
  flushLocalReads,
  initLocalHome,
  type LocalTenant,
  sessionFile,
} from "@fluxvita/saveslot-service";
import { osFileLock } from "@fluxvita/saveslot-store-pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../store-pglite/src/testing/test-backend.fixture.ts";
import { httpDriver, httpRequest } from "./http-driver.fixture.ts";
import { type RunningService, runService } from "./service.ts";

const T = 60_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-last-used-"));
const home = join(root, "home");
let service: RunningService;
let session = "";
let writer = { id: "", token: "" };
let reader = { id: "", token: "" };
const driver = httpDriver(() => home);

const tenant = (): LocalTenant => {
  const t = service.tenant;
  if (t === undefined) throw new Error("no tenant open");
  return t;
};

/** The result of `operation`, or a throw with its error. */
async function ok(
  token: string,
  operation: string,
  params: Record<string, unknown> = {},
  o: { task?: string } = {},
) {
  const r = await driver(token, operation as never, params, o);
  if (!("result" in r)) throw new Error(JSON.stringify(r.error));
  return r.result;
}

/** Each connection's last use, by ID, the reads made so far flushed first. */
async function lastUsed(): Promise<Record<string, unknown>> {
  await flushLocalReads(tenant());
  const r = await ok(session, "connections.list", { include_revoked: true });
  return Object.fromEntries(
    (r["connections"] as Record<string, unknown>[]).map((c) => [c["id"], c["last_used_at"]]),
  );
}

/** Row counts of the log, of the read records, and of `activity_last_seen`, reads flushed first. */
async function counts() {
  await flushLocalReads(tenant());
  return tenant().store.read(async (tx) => {
    const out: Record<string, number> = {};
    for (const t of [
      "log_events",
      "read_log",
      "read_log_rows",
      "last_read",
      "activity_last_seen",
    ]) {
      const r = await tx.query<{ n: string | number }>(`SELECT count(*) AS n FROM ${t}`);
      out[t] = Number(r.rows[0]?.n);
    }
    return out;
  });
}

/** A JSON-RPC request to /mcp with `token`: its status and the answer's text. */
const rpc = (token: string, method: string) =>
  httpRequest(home, {
    method: "POST",
    path: "/mcp",
    token,
    headers: {
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-11-25",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: {} }),
  });

/** Until the clock has moved past `at`, so that a use now would show a later instant. */
async function after(at: unknown): Promise<void> {
  while (new Date().toISOString() <= String(at)) await new Promise((r) => setTimeout(r, 2));
}

beforeAll(async () => {
  await initLocalHome({
    home,
    backend: testBackend(),
    lock: osFileLock,
    now: new Date().toISOString(),
  });
  session = readFileSync(sessionFile(home), "utf8").trim();
  service = await runService({ home, version: "t", signals: false, log: () => {} });
  expect(service.state).toBe("ready");
  await ok(session, "schema_draft", {
    document: {
      slot: "garden",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "plants",
          kind: "base",
          description: "one row per plant",
          time: { type: "none" },
          fields: [{ name: "note", type: "text", description: "which" }],
        },
      ],
    },
  });
  const w = await ok(session, "connections.issue", { name: "Laptop · writer" });
  writer = { id: String(w["id"]), token: String(w["token"]) };
  const r = await ok(session, "connections.issue", {
    name: "Phone · reader",
    scopes: ["saveslot.read"],
  });
  reader = { id: String(r["id"]), token: String(r["token"]) };
  // A state that is not empty: a write, reads and an activity call by the writer.
  await ok(writer.token, "write", {
    sv: 1,
    ops: [{ intent: "insert", table: "garden.plants", set: { note: "fern" } }],
  });
  await ok(writer.token, "query", { table: "garden.plants" });
  await ok(writer.token, "activity", {});
}, T);
afterAll(async () => {
  await service?.stop();
  rmSync(root, { recursive: true, force: true });
}, T);

describe("last_used_at through the service", () => {
  it(
    "authenticating a connection's request writes nothing: no row of the log, the read records or activity_last_seen",
    async () => {
      const before = await counts();
      expect(before["log_events"]).toBeGreaterThan(0);
      expect(before["read_log"]).toBeGreaterThan(0);
      expect(before["activity_last_seen"]).toBeGreaterThan(0);
      const used = await lastUsed();
      await after(used[writer.id]);
      for (const token of [writer.token, reader.token]) {
        const p = await authenticate({
          credentials: service.credentials as never,
          tenant: tenant(),
          authorization: `Bearer ${token}`,
        });
        expect(p).toHaveProperty("kind", "connection");
      }
      expect(await counts()).toEqual(before);
      expect(await lastUsed()).toEqual(used);
    },
    T,
  );

  it(
    "a request refused, and MCP's tools/list, leave it where it was; a write moves it",
    async () => {
      const used = await lastUsed();
      expect(used[writer.id]).toEqual(expect.any(String));
      expect(used[reader.id]).toBeUndefined();
      const before = await counts();
      await after(used[writer.id]);
      // Authenticated, then refused: no write scope.
      const refused = await driver(reader.token, "write", {
        sv: 1,
        ops: [{ intent: "insert", table: "garden.plants", set: { note: "moss" } }],
      });
      expect(refused).toMatchObject({ error: { code: "insufficient_scope" } });
      // Authenticated, then refused: no such table.
      const unknown = await driver(writer.token, "write", {
        sv: 1,
        ops: [{ intent: "insert", table: "garden.nowhere", set: { note: "moss" } }],
      });
      expect(unknown).toMatchObject({ error: { code: "unknown_table" } });
      for (const token of [writer.token, reader.token])
        expect((await rpc(token, "tools/list")).status).toBe(200);
      expect(await counts()).toEqual(before);
      expect(await lastUsed()).toEqual(used);

      await ok(writer.token, "write", {
        sv: 1,
        ops: [{ intent: "insert", table: "garden.plants", set: { note: "ivy" } }],
      });
      const moved = await lastUsed();
      expect(String(moved[writer.id]) > String(used[writer.id])).toBe(true);
      expect(moved[reader.id]).toBeUndefined();
    },
    T,
  );

  it(
    "a read moves it; the self-check of `saveslot connect` does not",
    async () => {
      const selfcheck = { task: "saveslot-connect-selfcheck" };
      // As `saveslot connect` calls it, with a connection that has done nothing else.
      const c = await ok(session, "connections.issue", { name: "Tablet · connected" });
      await ok(String(c["token"]), "catalog", {}, selfcheck);
      const used = await lastUsed();
      expect(used[String(c["id"])]).toBeUndefined();
      await after(used[writer.id]);
      await ok(writer.token, "query", { table: "garden.plants" });
      const moved = await lastUsed();
      expect(String(moved[writer.id]) > String(used[writer.id])).toBe(true);
      await after(moved[writer.id]);
      await ok(writer.token, "catalog", {}, selfcheck);
      expect(await lastUsed()).toEqual(moved);
    },
    T,
  );

  it(
    "only the list gives it: not the receipts of issue, update and revoke",
    async () => {
      const issued = await ok(session, "connections.issue", { name: "Kiosk" });
      const id = String(issued["id"]);
      await ok(String(issued["token"]), "query", { table: "garden.plants" });
      expect((await lastUsed())[id]).toEqual(expect.any(String));
      const updated = await ok(session, "connections.update", { id, name: "Kiosk · hall" });
      const revoked = await ok(session, "connections.revoke", { id });
      for (const receipt of [issued, updated, revoked])
        expect(JSON.stringify(receipt)).not.toContain("last_used_at");
    },
    T,
  );
});
