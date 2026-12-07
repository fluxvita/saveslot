// connector-core between the connector SDK and the real local service: the SDK reaches it by its
// base URL and credential alone; what it writes is kept by source key, once; a slot subscribed to
// part of it gets those fields in a table of its own, by source key, and follows the source's
// changes and deletions, keeping what the user changed.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  ConnectorClient,
  type ConnectorManifest,
  ConnectorPlatform,
  type ConnectorProvider,
  SaveslotError,
  type SchemaBuilder,
  SlotRecord,
} from "../../connector-ts/src/index.ts";
import { socketFetch } from "../../connector-ts/src/testing/socket-fetch.fixture.ts";
import { type RunningService, runService, socketFile } from "../../daemon/src/service.ts";
import { initLocalHome, sessionFile } from "../../service/src/index.ts";
import { osFileLock } from "../../store-pglite/src/index.ts";
import { type ConnectorCore, createConnectorCore } from "./index.ts";
import { serviceBackend, type TestDatabase, testDb } from "./testing/core.fixture.ts";

const T = 60_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-connector-core-"));
const home = join(root, "home");
const BASE = "http://saveslot.local";
let service: RunningService;
let session = "";
let pg: TestDatabase;
let core: ConnectorCore;

const viaSocket = () => socketFetch(socketFile(home));

/** A call to the service as the user. */
async function asUser(
  method: string,
  path: string,
  body?: unknown,
): Promise<Record<string, unknown>> {
  const response = await viaSocket()(`${BASE}${path}`, {
    method,
    headers: { authorization: `Bearer ${session}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const parsed = (await response.json()) as Record<string, unknown>;
  if (!response.ok) throw new Error(`${method} ${path}: ${JSON.stringify(parsed)}`);
  return parsed;
}

/** The rows of a table, as the user reads them: values by field. */
async function rowsOf(table: string): Promise<Record<string, unknown>[]> {
  const result = await asUser("POST", "/v1/query", { table });
  return (result["rows"] as { values: Record<string, unknown> }[]).map((r) => r.values);
}

const manifest: ConnectorManifest = {
  id: "com.example.health",
  name: "Health",
  description: "Records of a phone's health store.",
  logo: "https://example.com/health.png",
  version: "1.0.0",
  publisher: "Example",
  platforms: [ConnectorPlatform.Android],
  packages: { android: "com.example.health" },
};

class HealthProvider implements ConnectorProvider {
  defineSchema(schema: SchemaBuilder): SchemaBuilder {
    return schema.addSlot("health", "Asia/Shanghai").addTable({
      name: "sleep",
      description: "One night's sleep",
      time: { type: "event", field: "started_at" },
      externalKey: ["record_id"],
      fields: [
        { name: "record_id", type: "text", required: true, description: "The store's ID" },
        {
          name: "started_at",
          type: "zoned_datetime",
          required: true,
          description: "When it started",
        },
        { name: "minutes", type: "integer", description: "How long" },
        { name: "app", type: "text", description: "The app that wrote it" },
      ],
    });
  }
}

class Night extends SlotRecord {
  readonly #v: Record<string, unknown>;
  constructor(v: Record<string, unknown>) {
    super();
    this.#v = v;
  }
  table() {
    return "sleep";
  }
  fields() {
    return this.#v;
  }
}

const night = (id: string, minutes: number) =>
  new Night({
    record_id: id,
    started_at: "2026-11-30T23:00:00+08:00[Asia/Shanghai]",
    minutes,
    app: "com.example.watch",
  });

/** The connector's SDK, reaching connector-core where the host mounts it. */
function sdkWith(credential: string): ConnectorClient {
  ConnectorClient.reset();
  return ConnectorClient.builder()
    .setManifest(manifest)
    .setCredential(credential)
    .setBaseUrl("http://host.local/connector/")
    .setFetch((input, init) => core.handle(new Request(input, init)))
    .setRetries(0)
    .setProvider(new HealthProvider())
    .build();
}

beforeAll(async () => {
  await initLocalHome({
    home,
    backend: serviceBackend(),
    lock: osFileLock,
    now: new Date().toISOString(),
  });
  service = await runService({ home, version: "t", signals: false, log: () => {} });
  expect(service.state).toBe("ready");
  session = readFileSync(sessionFile(home), "utf8").trim();
}, T);
afterAll(async () => {
  await service?.stop();
  rmSync(root, { recursive: true, force: true });
}, T);
beforeEach(async () => {
  pg = await testDb();
  core = createConnectorCore({
    database: pg.database,
    key: new Uint8Array(32).fill(7),
    saveslot: { baseUrl: BASE, fetch: viaSocket() },
  });
  await core.migrate();
});
// No sync a write started outlives its test: on PostgreSQL the next test empties the same database.
afterEach(() => core.idle());

describe("what a connector reports", () => {
  it("is kept by source key, once; a changed record is updated", async () => {
    const { token, connection } = await core.connect({
      account: "acc_ada",
      source: "health-connect",
      installation: "inst_1",
      label: "Pixel 9a",
    });
    const sdk = sdkWith(token);
    await sdk.init();
    expect(await sdk.write([night("n1", 420), night("n2", 380)])).toMatchObject({ created: 2 });
    expect(await sdk.write([night("n1", 420), night("n2", 380)])).toMatchObject({
      created: 0,
      unchanged: 2,
    });
    expect(await sdk.write([night("n1", 425)])).toMatchObject({ updated: 1 });
    // Records are kept in the clear.
    const { rows } = await pg.query<{ data: Record<string, unknown> }>(
      "select data from connector_core.records order by record_key",
    );
    expect(rows.map((r) => r.data["minutes"])).toEqual([425, 380]);

    const [source] = await core.sources("acc_ada");
    expect(source).toMatchObject({ source: "health-connect", records: 2 });
    expect(source?.layouts[0]?.tables[0]?.name).toBe("sleep");
    expect((await core.connections("acc_ada"))[0]).toMatchObject({
      id: connection.id,
      label: "Pixel 9a",
    });
  });

  it("takes a source's deletions, and a write sent again under its key once", async () => {
    const { token } = await core.connect({
      account: "acc_ada",
      source: "hc",
      installation: "i",
      label: "p",
    });
    const sdk = sdkWith(token);
    await sdk.init();
    await sdk.write([night("n1", 420)], { key: "run-1" });
    expect(await sdk.write([night("n1", 420)], { key: "run-1" })).toMatchObject({ replayed: 1 });
    await expect(sdk.write([night("n1", 1)], { key: "run-1" })).rejects.toMatchObject({
      code: "key_reused",
    });
    expect(await sdk.revoke([night("n1", 0), night("n9", 0)])).toMatchObject({
      revoked: 1,
      absent: 1,
    });
    expect((await core.sources("acc_ada"))[0]?.records).toBe(0);
  });

  it("refuses a table without a source key, and a credential that was disconnected", async () => {
    const { token, connection } = await core.connect({
      account: "acc_ada",
      source: "hc",
      installation: "i",
      label: "p",
    });
    ConnectorClient.reset();
    const keyless = ConnectorClient.builder()
      .setManifest(manifest)
      .setCredential(token)
      .setBaseUrl("http://host.local/connector/")
      .setFetch((input, init) => core.handle(new Request(input, init)))
      .setProvider({
        defineSchema: (s: SchemaBuilder) =>
          s.addSlot("x", "UTC").addTable({
            name: "t",
            description: "t",
            time: { type: "none" },
            fields: [{ name: "a", type: "text", description: "a" }],
          }),
      })
      .build();
    await expect(keyless.init()).rejects.toMatchObject({ code: "validation_failed" });

    await core.disconnect("acc_ada", connection.id);
    const sdk = sdkWith(token);
    const err = await sdk.init().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SaveslotError);
    expect(err).toMatchObject({ code: "unauthenticated", status: 401 });
  });
});

describe("a slot subscribed to part of a source", () => {
  it("gets the chosen fields by source key, and follows changes and deletions", async () => {
    const { token } = await core.connect({
      account: "acc_ada",
      source: "health-connect",
      installation: "i",
      label: "p",
    });
    const sdk = sdkWith(token);
    await sdk.init();
    await sdk.write([night("n1", 420), night("n2", 380)]);

    // The user's sleep slot, and a connection for this subscription only.
    await asUser("POST", "/v1/drafts", {
      document: {
        slot: "sleep",
        base_version: null,
        timezone: "Asia/Shanghai",
        tables: [
          {
            name: "notes",
            kind: "base",
            description: "Notes",
            time: { type: "none" },
            fields: [{ name: "note", type: "text", description: "Note" }],
          },
        ],
      },
    });
    const issued = await asUser("POST", "/v1/connections", { name: "Health Connect → sleep" });
    const [source] = await core.sources("acc_ada");
    const sub = await core.subscribe({
      account: "acc_ada",
      sourceAccount: source?.id as string,
      sourceSlot: "health",
      sourceTable: "sleep",
      fields: ["started_at", "minutes"],
      targetSlot: "sleep",
      targetTable: "nights",
      connection: { token: issued["token"] as string, id: issued["id"] as string },
    });
    expect(sub).toMatchObject({ targetTable: "nights", behind: 0, lastError: null });
    let rows = await rowsOf("sleep.nights");
    expect(rows.map((r) => r["record_id"]).sort()).toEqual(["n1", "n2"]);
    // Only the chosen fields, with the source key and the origin.
    expect(rows[0]).not.toHaveProperty("app");
    expect(rows[0]?.["origin"]).toBe(source?.id);

    // A change at the source reaches the slot.
    await sdk.write([night("n1", 430), night("n3", 300)]);
    await core.idle();
    rows = await rowsOf("sleep.nights");
    expect(rows.map((r) => r["record_id"]).sort()).toEqual(["n1", "n2", "n3"]);
    expect(String(rows.find((r) => r["record_id"] === "n1")?.["minutes"])).toBe("430");

    // A deletion at the source revokes its row.
    await sdk.revoke([night("n2", 0)]);
    await core.idle();
    rows = await rowsOf("sleep.nights");
    expect(rows.map((r) => r["record_id"]).sort()).toEqual(["n1", "n3"]);
    expect((await core.subscriptions("acc_ada", "sleep"))[0]).toMatchObject({
      behind: 0,
      lastError: null,
    });

    // A row the user changed since is not taken away by a deletion at the source: the revoke
    // waits for the user, and the row stays as the user left it.
    const q = await asUser("POST", "/v1/query", { table: "sleep.nights" });
    const n1 = (q["rows"] as { row: string; ver: string; values: Record<string, unknown> }[]).find(
      (r) => r.values["record_id"] === "n1",
    );
    await asUser("POST", "/v1/writes", {
      ops: [
        {
          intent: "update",
          table: "sleep.nights",
          row: n1?.row,
          ver: n1?.ver,
          set: { minutes: 999 },
        },
      ],
    });
    await sdk.revoke([night("n1", 0)]);
    await core.idle();
    rows = await rowsOf("sleep.nights");
    expect(String(rows.find((r) => r["record_id"] === "n1")?.["minutes"])).toBe("999");

    // Unsubscribing gives the connection to revoke; the synced rows stay.
    expect(await core.unsubscribe("acc_ada", sub.id)).toEqual({ connection: issued["id"] });
    expect((await rowsOf("sleep.nights")).length).toBe(2);
    expect((await core.subscriptions("acc_ada")).length).toBe(0);
  });

  it("catches up a subscription whose sync failed", async () => {
    const { token } = await core.connect({
      account: "acc_bo",
      source: "hc",
      installation: "i",
      label: "p",
    });
    const sdk = sdkWith(token);
    await sdk.init();
    await asUser("POST", "/v1/drafts", {
      document: {
        slot: "rest",
        base_version: null,
        timezone: "UTC",
        tables: [
          {
            name: "notes",
            kind: "base",
            description: "Notes",
            time: { type: "none" },
            fields: [{ name: "note", type: "text", description: "Note" }],
          },
        ],
      },
    });
    const issued = await asUser("POST", "/v1/connections", { name: "hc → rest" });
    const [source] = await core.sources("acc_bo");
    await core.subscribe({
      account: "acc_bo",
      sourceAccount: source?.id as string,
      sourceSlot: "health",
      sourceTable: "sleep",
      fields: ["minutes"],
      targetSlot: "rest",
      connection: { token: issued["token"] as string, id: issued["id"] as string },
    });
    // The service cannot be reached for a while: the change waits.
    const down = createConnectorCore({
      database: pg.database,
      key: new Uint8Array(32).fill(7),
      saveslot: { baseUrl: BASE, fetch: () => Promise.reject(new Error("down")) },
    });
    const downSdk = ConnectorClient.reset();
    void downSdk;
    ConnectorClient.builder()
      .setManifest(manifest)
      .setCredential(token)
      .setBaseUrl("http://host.local/connector/")
      .setFetch((input, init) => down.handle(new Request(input, init)))
      .setProvider(new HealthProvider())
      .build();
    await ConnectorClient.with().init();
    await ConnectorClient.with().write([night("m1", 100)]);
    await down.idle();
    expect((await down.subscriptions("acc_bo"))[0]).toMatchObject({ behind: 1 });
    expect((await down.subscriptions("acc_bo"))[0]?.lastError).toContain("down");
    // Back up: the catch-up brings it in.
    await core.catchUp();
    expect((await rowsOf("rest.sleep")).map((r) => r["record_id"])).toEqual(["m1"]);
    expect((await core.subscriptions("acc_bo"))[0]).toMatchObject({ behind: 0, lastError: null });
  });
});
