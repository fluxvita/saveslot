// Subscriptions against the real local service: what `subscribe` checks and creates, how the
// source's changes reach the slot, and what happens when the service cannot be reached, refuses
// the subscription's connection, or several syncs run at once.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { socketFetch } from "../../connector-ts/src/testing/socket-fetch.fixture.ts";
import { type RunningService, runService, socketFile } from "../../daemon/src/service.ts";
import { initLocalHome, sessionFile } from "../../service/src/index.ts";
import { osFileLock } from "../../store-pglite/src/index.ts";
import {
  type ConnectorCore,
  createConnectorCore,
  type SubscriptionView,
  type SyncedEvent,
} from "./index.ts";
import {
  call,
  connected,
  KEY,
  layoutDocument,
  nightOp,
  revokeOp,
  serviceBackend,
  sleepTable,
  type TestDatabase,
  testDb,
  write,
} from "./testing/core.fixture.ts";

const T = 60_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-connector-core-sync-"));
const home = join(root, "home");
const BASE = "http://saveslot.local";
let service: RunningService;
let session = "";

const viaSocket = () => socketFetch(socketFile(home));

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

interface Row {
  row: string;
  ver: string;
  values: Record<string, unknown>;
}

/** The rows of a table, as the user reads them. */
async function rowsOf(table: string): Promise<Row[]> {
  const result = await asUser("POST", "/v1/query", { table, limit: 100 });
  expect(result["next_cursor"] ?? null).toBeNull();
  return result["rows"] as Row[];
}

/** The rows of a table, by source key, with the minutes as text. */
async function minutesOf(table: string): Promise<Record<string, string>> {
  return Object.fromEntries(
    (await rowsOf(table))
      .map((r) => [String(r.values["record_id"]), String(r.values["minutes"])] as const)
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

/** A table of the slot's schema, as the user reads it. */
async function schemaTable(slot: string, table: string): Promise<Record<string, unknown>> {
  const schema = await asUser("GET", `/v1/slots/${slot}/schema`);
  const tables = (schema["document"] as { tables: Record<string, unknown>[] }).tables;
  const found = tables.find((t) => t["name"] === table);
  if (!found) throw new Error(`no table ${table} in ${slot}`);
  return found;
}

let slotCount = 0;
/** A new slot of the user's, with a table of notes, under a name no other test uses. */
async function userSlot(tables: unknown[] = []): Promise<string> {
  const slot = `s${++slotCount}_${process.pid}`;
  await asUser("POST", "/v1/drafts", {
    document: {
      slot,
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
        ...tables,
      ],
    },
  });
  return slot;
}

/** A connection of the service for one subscription. */
let issued = 0;
async function issue(slots?: string[]): Promise<{ token: string; id: string }> {
  const made = await asUser("POST", "/v1/connections", {
    name: `health → slot ${++issued}`,
    ...(slots === undefined ? {} : { slots }),
  });
  return { token: made["token"] as string, id: made["id"] as string };
}

/** The service as the core reaches it: down while `down` is set; every write it is sent, counted. */
let down = false;
/** Set: each write waits for it before it reaches the service. */
let writesWait: Promise<void> | undefined;
/** Set: told when a write arrives, before it waits for `writesWait`. */
let onWrite: (() => void) | undefined;
const sent: { key: string | null; ops: number }[] = [];
/** Every revoke the service is sent: its row and the version it is at. */
const revokes: { row: string; ver: string }[] = [];
/** Set: the service answers a read of this row's history with this status and error. */
let historyFails: { row: string; status: number; code: string; param?: string } | undefined;
const toService: typeof fetch = async (input, init) => {
  if (down) throw new Error("the service is unreachable");
  if (init?.method === "POST" && pathOf(input) === "/v1/writes") {
    onWrite?.();
    await writesWait;
    const body = JSON.parse(String(init.body)) as {
      ops: { intent?: string; row?: string; ver?: string }[];
    };
    sent.push({ key: new Headers(init.headers).get("idempotency-key"), ops: body.ops.length });
    for (const op of body.ops)
      if (op.intent === "revoke") revokes.push({ row: String(op.row), ver: String(op.ver) });
  }
  if (init?.method === "POST" && pathOf(input) === "/v1/history" && historyFails) {
    const body = JSON.parse(String(init.body)) as { row?: string };
    if (body.row === historyFails.row)
      return Response.json(
        { error: { code: historyFails.code, message: "refused", param: historyFails.param } },
        { status: historyFails.status },
      );
  }
  return viaSocket()(input, init);
};

function pathOf(input: string | URL | Request): string {
  return new URL(input instanceof Request ? input.url : String(input)).pathname;
}

let pg: TestDatabase;
let core: ConnectorCore;
let synced: SyncedEvent[];
let errors: { subscription: string; error: unknown }[];

function coreOn(db: TestDatabase): ConnectorCore {
  return createConnectorCore({
    database: db.database,
    key: KEY,
    saveslot: { baseUrl: BASE, fetch: toService },
    onSynced: (e) => synced.push(e),
    onSyncError: (subscription, error) => errors.push({ subscription, error }),
  });
}

beforeEach(async () => {
  down = false;
  writesWait = undefined;
  onWrite = undefined;
  sent.length = 0;
  revokes.length = 0;
  historyFails = undefined;
  synced = [];
  errors = [];
  pg = await testDb();
  core = coreOn(pg);
  await core.migrate();
});
// No sync a write started outlives its test: on PostgreSQL the next test empties the same database.
afterEach(() => core.idle());

/** A source account of acc_ada with a connector that declared the health layout. */
async function source(account = "acc_ada") {
  return connected(core, account);
}

async function subscribe(
  sourceAccount: string,
  targetSlot: string,
  options: { fields?: string[]; targetTable?: string; account?: string; slots?: string[] } = {},
): Promise<SubscriptionView & { connection: string }> {
  const connection = await issue(options.slots);
  const sub = await core.subscribe({
    account: options.account ?? "acc_ada",
    sourceAccount,
    sourceSlot: "health",
    sourceTable: "sleep",
    fields: options.fields ?? ["started_at", "minutes"],
    targetSlot,
    ...(options.targetTable === undefined ? {} : { targetTable: options.targetTable }),
    connection,
  });
  return { ...sub, connection: connection.id };
}

/** The position a subscription has synced to. */
async function position(id: string): Promise<number> {
  const { rows } = await pg.query<{ position: string }>(
    "select position::text as position from connector_core.subscriptions where id = $1",
    [id],
  );
  return Number(rows[0]?.position);
}

async function lastSeq(): Promise<number> {
  const { rows } = await pg.query<{ seq: string }>(
    "select max(seq)::text as seq from connector_core.records",
  );
  return Number(rows[0]?.seq);
}

describe("a number a double does not hold", () => {
  it("reaches the slot with every digit it was written with (#1270)", async () => {
    const { sourceAccount, token } = await source();
    const draft = await call(core, "POST", "/v1/drafts", {
      token,
      body: layoutDocument("money", [
        {
          name: "entries",
          kind: "base",
          description: "Entries",
          time: { type: "none" },
          fields: [
            { name: "entry_id", type: "text", required: true, description: "ID" },
            { name: "count", type: "integer", description: "Count" },
            { name: "amount", type: "decimal", scale: 9, description: "Amount" },
            { name: "cost", type: "quantity", unit: "CNY", scale: 2, description: "Cost" },
          ],
          external_key: ["entry_id"],
        },
      ]),
    });
    expect(draft.status).toBe(200);
    const slot = await userSlot();
    const sub = await core.subscribe({
      account: "acc_ada",
      sourceAccount,
      sourceSlot: "money",
      sourceTable: "entries",
      fields: ["count", "amount", "cost"],
      targetSlot: slot,
      connection: await issue(),
    });
    const op = (id: string, count: string, amount: string, cost: string) =>
      `{"intent":"update","table":"money.entries","external_key":{"entry_id":"${id}"},"set":{"count":${count},"amount":${amount},"cost":{"value":${cost},"unit":"CNY"}}}`;
    const [count, amount, cost] = [
      "9007199254740993",
      "1234567890.123456789",
      "12345678901234567.89",
    ];
    const reply = await call(core, "POST", "/v1/writes", {
      token,
      rawBody: `{"ops":[${op("numbers", count, amount, cost)},${op("strings", `"${count}"`, `"${amount}"`, `"${cost}"`)}]}`,
    });
    expect(reply.status).toBe(200);
    await core.idle();
    expect(errors).toEqual([]);
    const values = { count, amount, cost: { value: cost, unit: "CNY" } };
    const rows = (await rowsOf(`${slot}.entries`)).map((r) => r.values);
    expect(rows).toHaveLength(2);
    for (const id of ["numbers", "strings"])
      expect(rows.find((r) => r["entry_id"] === id)).toMatchObject(values);
    expect((await core.subscriptions("acc_ada")).find((x) => x.id === sub.id)).toMatchObject({
      lastError: null,
      skipped: 0,
    });
  });
});

describe("subscribing", () => {
  it("refuses a source account, slot or table that is not there", async () => {
    const { sourceAccount } = await source();
    const base = {
      account: "acc_ada",
      sourceAccount,
      sourceSlot: "health",
      sourceTable: "sleep",
      fields: ["minutes"],
      targetSlot: "anywhere",
      connection: { token: "sls_not_used", id: "cn_not_used" },
    };
    for (const wrong of [
      { sourceAccount: "sa_no_such" },
      { sourceSlot: "mail" },
      { sourceTable: "steps" },
      { account: "acc_bo" },
    ]) {
      await expect(
        core.subscribe({ ...base, ...wrong }),
        JSON.stringify(wrong),
      ).rejects.toMatchObject({
        status: 404,
        code: "not_found",
        extra: { reason: "source_table" },
      });
    }
    expect(await core.subscriptions("acc_ada")).toEqual([]);
  });

  it("refuses fields the source table does not have, and no fields at all", async () => {
    const { sourceAccount } = await source();
    const base = {
      account: "acc_ada",
      sourceAccount,
      sourceSlot: "health",
      sourceTable: "sleep",
      targetSlot: "anywhere",
      connection: { token: "sls_not_used", id: "cn_not_used" },
    };
    await expect(
      core.subscribe({ ...base, fields: ["minutes", "steps", "heart_rate"] }),
    ).rejects.toMatchObject({
      status: 400,
      code: "invalid_argument",
      extra: { reason: "fields", fields: ["steps", "heart_rate"] },
    });
    await expect(core.subscribe({ ...base, fields: [] })).rejects.toMatchObject({
      status: 400,
      extra: { reason: "fields", fields: [] },
    });
    // The source key only: it is always taken, and the subscription would never write a row.
    await expect(core.subscribe({ ...base, fields: ["record_id"] })).rejects.toMatchObject({
      status: 400,
      code: "invalid_argument",
      extra: { reason: "fields", fields: [] },
    });
    expect(await core.subscriptions("acc_ada")).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("creates the target table: origin and the source key as its key, and only the chosen fields", async () => {
    const { sourceAccount } = await source();
    const slot = await userSlot();
    const sub = await subscribe(sourceAccount, slot, { fields: ["started_at", "minutes"] });
    expect(sub).toMatchObject({
      sourceAccount,
      source: "health-connect",
      sourceSlot: "health",
      sourceTable: "sleep",
      fields: ["started_at", "minutes"],
      targetSlot: slot,
      targetTable: "sleep",
      lastError: null,
      behind: 0,
    });
    const table = await schemaTable(slot, "sleep");
    expect((table["fields"] as { name: string }[]).map((f) => f.name)).toEqual([
      "origin",
      "record_id",
      "started_at",
      "minutes",
    ]);
    expect(table["external_key"]).toEqual(["origin", "record_id"]);
    // The event time is kept when its field is chosen.
    expect(table["time"]).toMatchObject({ type: "event", field: "started_at" });
  });

  it("creates the target table without the connector's labels, which a slot's schema has no place for", async () => {
    const { token, connection: made } = await core.connect({
      account: "acc_ada",
      source: "health-connect",
      installation: "inst_pixel",
      label: "Pixel 9a",
    });
    const t = sleepTable();
    const draft = await call(core, "POST", "/v1/drafts", {
      token,
      body: layoutDocument("health", [
        {
          ...t,
          labels: { en: "Sleep", "zh-CN": "睡眠" },
          fields: t.fields.map((f) => ({ ...f, labels: { en: f.name, "zh-CN": f.name } })),
        },
      ]),
    });
    expect(draft.status).toBe(200);
    await write(core, token, [nightOp("n1", { minutes: 400 })]);
    const slot = await userSlot();
    const sub = await subscribe(made.sourceAccount, slot, { fields: ["started_at", "minutes"] });
    expect(sub).toMatchObject({ lastError: null, skipped: 0 });
    const table = await schemaTable(slot, "sleep");
    expect(JSON.stringify(table)).not.toContain('"labels"');
    expect(table["description"]).toBe("One night's sleep");
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "400" });
  });

  it("names the target table and its fields as the host says, in the person's language", async () => {
    const { sourceAccount } = await source();
    const slot = await userSlot();
    const connection = await issue();
    const sub = await core.subscribe({
      account: "acc_ada",
      sourceAccount,
      sourceSlot: "health",
      sourceTable: "sleep",
      fields: ["started_at", "minutes"],
      targetSlot: slot,
      targetTable: "nights",
      connection,
      labels: { table: "睡眠", fields: { minutes: "睡眠时长（分钟）", origin: "来源" } },
    });
    const table = await schemaTable(slot, "nights");
    expect(table["description"]).toBe("睡眠");
    const described = Object.fromEntries(
      (table["fields"] as { name: string; description: string }[]).map((f) => [
        f.name,
        f.description,
      ]),
    );
    expect(described).toMatchObject({ minutes: "睡眠时长（分钟）", origin: "来源" });
    // A field the host gave no name keeps the connector's own description.
    expect(described["started_at"]).toBe("When it started");
    // The subscription's view names the service connection it writes with.
    expect(sub.connection).toBe(connection.id);
    expect((await core.subscriptions("acc_ada"))[0]?.connection).toBe(connection.id);
  });

  it("makes a table without event time when the time field is not chosen", async () => {
    const { sourceAccount } = await source();
    const slot = await userSlot();
    await subscribe(sourceAccount, slot, { fields: ["minutes"], targetTable: "nights" });
    const table = await schemaTable(slot, "nights");
    expect(table["time"]).toMatchObject({ type: "none" });
    expect((table["fields"] as { name: string }[]).map((f) => f.name)).toEqual([
      "origin",
      "record_id",
      "minutes",
    ]);
  });

  it("takes a table already in the slot with the same source key", async () => {
    const { sourceAccount, token } = await source();
    await write(core, token, [nightOp("n1", { minutes: 400 })]);
    const slot = await userSlot();
    const first = await subscribe(sourceAccount, slot, { fields: ["started_at", "minutes"] });
    const second = await subscribe(sourceAccount, slot, { fields: ["started_at", "minutes"] });
    expect(second.id).not.toBe(first.id);
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "400" });
  });

  it("refuses a table already in the slot with another source key, and keeps no subscription", async () => {
    const { sourceAccount } = await source();
    const slot = await userSlot([
      {
        name: "nights",
        kind: "base",
        description: "Nights kept by hand",
        time: { type: "none" },
        fields: [
          { name: "record_id", type: "text", description: "ID" },
          { name: "minutes", type: "integer", description: "How long" },
        ],
        external_key: ["record_id"],
      },
    ]);
    await expect(
      subscribe(sourceAccount, slot, { fields: ["minutes"], targetTable: "nights" }),
    ).rejects.toMatchObject({ status: 409, code: "conflict", extra: { reason: "target_table" } });
    expect(await core.subscriptions("acc_ada")).toEqual([]);
  });

  it("refuses a state table of the same name, which has no source key", async () => {
    // A deletion's history read on a state table is refused as the row's own: subscribing into one
    // would set every deletion aside.
    const { sourceAccount } = await source();
    const slot = await userSlot([
      {
        name: "sleep",
        kind: "base",
        description: "Sleep as it is now",
        time: { type: "state", granularity: "instant" },
        fields: [
          { name: "record_id", type: "text", required: true, description: "ID" },
          { name: "minutes", type: "integer", description: "How long" },
        ],
        entity_key: ["record_id"],
      },
    ]);
    await expect(
      subscribe(sourceAccount, slot, { fields: ["started_at", "minutes"] }),
    ).rejects.toMatchObject({ status: 409, code: "conflict", extra: { reason: "target_table" } });
    expect(await core.subscriptions("acc_ada")).toEqual([]);
  });

  it("fills the table with what the source has, skipping records with none of the chosen fields", async () => {
    const { sourceAccount, token } = await source();
    await write(core, token, [
      nightOp("n1", { minutes: 400 }),
      nightOp("n2", { minutes: 380 }),
      // Only fields the subscription does not take.
      {
        intent: "update",
        table: "health.sleep",
        external_key: { record_id: "n3" },
        set: { started_at: "2026-11-30T23:00:00+08:00[Asia/Shanghai]", app: "x" },
      },
    ]);
    await write(core, token, [revokeOp("n2")]);
    const slot = await userSlot();
    const sub = await subscribe(sourceAccount, slot, { fields: ["minutes"] });
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "400" });
    // A record deleted before it was ever synced is not sent.
    expect(sent).toEqual([{ key: expect.any(String), ops: 1 }]);
    expect(sub.behind).toBe(0);
    expect(await position(sub.id)).toBe(await lastSeq());
    expect(synced).toEqual([
      { account: "acc_ada", subscription: sub.id, slot, records: 1, skipped: 0 },
    ]);
    const row = (await rowsOf(`${slot}.sleep`))[0];
    expect(row?.values).toMatchObject({ origin: sourceAccount, record_id: "n1" });
    expect(row?.values).not.toHaveProperty("app");
    expect(row?.values).not.toHaveProperty("started_at");
  });

  it("keeps the subscription's connection sealed", async () => {
    const { sourceAccount } = await source();
    const slot = await userSlot();
    const connection = await issue();
    await core.subscribe({
      account: "acc_ada",
      sourceAccount,
      sourceSlot: "health",
      sourceTable: "sleep",
      fields: ["minutes"],
      targetSlot: slot,
      connection,
    });
    const { rows } = await pg.query("select * from connector_core.subscriptions");
    expect(JSON.stringify(rows)).not.toContain(connection.token);
  });

  it("works with a connection of the service limited to the target slot", async () => {
    const { sourceAccount, token } = await source();
    await write(core, token, [nightOp("n1", { minutes: 400 })]);
    const slot = await userSlot();
    const sub = await subscribe(sourceAccount, slot, { fields: ["minutes"], slots: [slot] });
    await write(core, token, [nightOp("n2", { minutes: 300 })]);
    await core.idle();
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "400", n2: "300" });
    expect((await core.subscriptions("acc_ada", slot))[0]).toMatchObject({
      id: sub.id,
      lastError: null,
      behind: 0,
    });
  });

  it("is refused by the service with a connection limited to another slot", async () => {
    const { sourceAccount } = await source();
    const slot = await userSlot();
    const other = await userSlot();
    await expect(
      subscribe(sourceAccount, slot, { fields: ["minutes"], slots: [other] }),
    ).rejects.toMatchObject({ status: 502 });
    expect(await core.subscriptions("acc_ada")).toEqual([]);
  });
});

describe("a source's changes", () => {
  it("reach the slot: new records, changed ones and deletions", async () => {
    const { sourceAccount, token } = await source();
    const slot = await userSlot();
    await subscribe(sourceAccount, slot, { fields: ["minutes"] });
    await write(core, token, [nightOp("n1", { minutes: 400 }), nightOp("n2", { minutes: 380 })]);
    await core.idle();
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "400", n2: "380" });
    await write(core, token, [nightOp("n1", { minutes: 410 })]);
    await core.idle();
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "410", n2: "380" });
    await write(core, token, [revokeOp("n2")]);
    await core.idle();
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "410" });
    expect((await core.subscriptions("acc_ada"))[0]).toMatchObject({ behind: 0, lastError: null });
  });

  it("do not send a field that is not taken, and a change only to such a field writes nothing new", async () => {
    const { sourceAccount, token } = await source();
    await write(core, token, [nightOp("n1", { minutes: 400, app: "a" })]);
    const slot = await userSlot();
    await subscribe(sourceAccount, slot, { fields: ["minutes"] });
    const before = await rowsOf(`${slot}.sleep`);
    await write(core, token, [nightOp("n1", { minutes: 400, app: "b" })]);
    await core.idle();
    expect((await rowsOf(`${slot}.sleep`)).map((r) => r.ver)).toEqual(before.map((r) => r.ver));
  });

  // The service does not revive a revoked row (03-data-model «Writing by external key»): the write is sent
  // and skipped there, and the sync goes on.
  it("do not bring back a record deleted at the source and then made again", async () => {
    const { sourceAccount, token } = await source();
    const slot = await userSlot();
    await subscribe(sourceAccount, slot, { fields: ["minutes"] });
    await write(core, token, [nightOp("n1", { minutes: 400 })]);
    await core.idle();
    await write(core, token, [revokeOp("n1")]);
    await core.idle();
    expect(await minutesOf(`${slot}.sleep`)).toEqual({});
    sent.length = 0;
    await write(core, token, [nightOp("n1", { minutes: 405 })]);
    await core.idle();
    expect(sent).toHaveLength(1);
    expect(await minutesOf(`${slot}.sleep`)).toEqual({});
    expect((await core.subscriptions("acc_ada"))[0]).toMatchObject({ behind: 0, lastError: null });
    // Deleted again: its row was taken back already, and is not revoked a second time.
    sent.length = 0;
    await write(core, token, [revokeOp("n1")]);
    await core.idle();
    expect(sent).toHaveLength(0);
    expect((await core.subscriptions("acc_ada"))[0]).toMatchObject({ behind: 0, lastError: null });
  });

  it("do not take away a row the user changed: the deletion waits for the user", async () => {
    const { sourceAccount, token } = await source();
    const slot = await userSlot();
    await subscribe(sourceAccount, slot, { fields: ["minutes"] });
    await write(core, token, [nightOp("n1", { minutes: 400 })]);
    await core.idle();
    const [n1] = await rowsOf(`${slot}.sleep`);
    await asUser("POST", "/v1/writes", {
      ops: [
        {
          intent: "update",
          table: `${slot}.sleep`,
          row: n1?.row,
          ver: n1?.ver,
          set: { minutes: 999 },
        },
      ],
    });
    const pendingBefore = await asUser("GET", "/v1/pending");
    await write(core, token, [revokeOp("n1")]);
    await core.idle();
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "999" });
    expect((await core.subscriptions("acc_ada"))[0]).toMatchObject({ behind: 0, lastError: null });
    // The deletion at the version the sync wrote is a conflict for the user on that row.
    const pendingAfter = await asUser("GET", "/v1/pending");
    expect(pendingAfter["total"]).toBe((pendingBefore["total"] as number) + 1);
    expect(pendingAfter["items"]).toContainEqual(
      expect.objectContaining({
        type: "conflict",
        status: "open",
        slot,
        target: expect.objectContaining({ table: `${slot}.sleep`, row: n1?.row }),
      }),
    );
  });

  // A row the user made, which the sync took over by key: no version of it is the sync's to
  // revoke at, and a revoke at its first one would take the user's row away without them.
  it("do not take away a row the user made that the sync took over: the deletion is set aside", async () => {
    const { sourceAccount, token } = await source();
    const slot = await userSlot();
    const sub = await subscribe(sourceAccount, slot, { fields: ["minutes"] });
    // A write is read at the version the user last read (04-contract «sv»).
    expect(await rowsOf(`${slot}.sleep`)).toEqual([]);
    await asUser("POST", "/v1/writes", {
      ops: [
        {
          intent: "update",
          table: `${slot}.sleep`,
          external_key: { origin: sourceAccount, record_id: "n1" },
          set: { minutes: 380 },
        },
      ],
    });
    await write(core, token, [nightOp("n1", { minutes: 400 })]);
    await core.idle();
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "400" });
    revokes.length = 0;
    await write(core, token, [revokeOp("n1")]);
    await core.idle();
    expect(revokes).toEqual([]);
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "400" });
    expect((await core.subscriptions("acc_ada"))[0]).toMatchObject({
      behind: 0,
      skipped: 1,
      lastError: null,
    });
    expect((await core.skipped("acc_ada", sub.id)).map((k) => [k.recordKey, k.code])).toEqual([
      ['["n1"]', "made_by_other"],
    ]);
    // Made again at the source: the row still stands for the deleted record, and is set aside the same way.
    sent.length = 0;
    await write(core, token, [nightOp("n1", { minutes: 450 })]);
    await core.idle();
    expect(revokes).toEqual([]);
    expect(sent).toEqual([]);
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "400" });
    expect((await core.skipped("acc_ada", sub.id)).map((k) => [k.recordKey, k.code])).toEqual([
      ['["n1"]', "made_by_other"],
    ]);
  });

  // One batch deleting a row the user made and a row the sync made: the first is set aside, and
  // the second is still revoked in the same write, at the version the sync wrote.
  it("in one batch, set aside a row the user made and still revoke a row the sync made", async () => {
    const { sourceAccount, token } = await source();
    const slot = await userSlot();
    const sub = await subscribe(sourceAccount, slot, { fields: ["minutes"] });
    expect(await rowsOf(`${slot}.sleep`)).toEqual([]);
    await asUser("POST", "/v1/writes", {
      ops: [
        {
          intent: "update",
          table: `${slot}.sleep`,
          external_key: { origin: sourceAccount, record_id: "n1" },
          set: { minutes: 380 },
        },
      ],
    });
    await write(core, token, [nightOp("n1", { minutes: 400 }), nightOp("n2", { minutes: 300 })]);
    await core.idle();
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "400", n2: "300" });
    const n2 = (await rowsOf(`${slot}.sleep`)).find((r) => r.values["record_id"] === "n2");
    revokes.length = 0;
    await write(core, token, [revokeOp("n1"), revokeOp("n2")]);
    await core.idle();
    expect(revokes).toEqual([{ row: n2?.row, ver: n2?.ver }]);
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "400" });
    expect((await core.subscriptions("acc_ada"))[0]).toMatchObject({
      behind: 0,
      skipped: 1,
      lastError: null,
    });
    expect((await core.skipped("acc_ada", sub.id)).map((k) => [k.recordKey, k.code])).toEqual([
      ['["n1"]', "made_by_other"],
    ]);
  });

  // A sync after the user's correction answers with the row's current version, which already
  // has the correction in it: the deletion must still be revoked at a version before it.
  for (const [what, fields, change] of [
    ["the corrected field", ["started_at", "minutes"], { minutes: 420 }],
    [
      "another field taken",
      ["started_at", "minutes"],
      { started_at: "2026-11-30T22:30:00+08:00[Asia/Shanghai]" },
    ],
    ["a field not taken", ["started_at", "minutes"], { app: "b" }],
  ] as const) {
    it(`do not take away a row the user changed when the source changed ${what} before deleting it`, async () => {
      const { sourceAccount, token } = await source();
      const slot = await userSlot();
      await subscribe(sourceAccount, slot, { fields: [...fields] });
      await write(core, token, [nightOp("n1", { minutes: 400, app: "a" })]);
      await core.idle();
      const [n1] = await rowsOf(`${slot}.sleep`);
      await asUser("POST", "/v1/writes", {
        ops: [
          {
            intent: "update",
            table: `${slot}.sleep`,
            row: n1?.row,
            ver: n1?.ver,
            set: { minutes: 450 },
          },
        ],
      });
      await write(core, token, [nightOp("n1", { minutes: 400, app: "a", ...change })]);
      await core.idle();
      expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "450" });
      const pendingBefore = await asUser("GET", "/v1/pending");
      const openBefore = (pendingBefore["items"] as { status: string }[]).filter(
        (i) => i.status === "open",
      );
      await write(core, token, [revokeOp("n1")]);
      await core.idle();
      expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "450" });
      expect((await core.subscriptions("acc_ada"))[0]).toMatchObject({
        behind: 0,
        lastError: null,
      });
      const pendingAfter = await asUser("GET", "/v1/pending");
      const openAfter = (pendingAfter["items"] as { status: string }[]).filter(
        (i) => i.status === "open",
      );
      expect(openAfter.length).toBeGreaterThanOrEqual(Math.max(openBefore.length, 1));
      expect(pendingAfter["items"]).toContainEqual(
        expect.objectContaining({
          type: "conflict",
          status: "open",
          target: expect.objectContaining({ table: `${slot}.sleep`, row: n1?.row }),
        }),
      );
    });
  }

  it("revoke a row the user changed twice, with a sync between, at the version before the first change", async () => {
    const { sourceAccount, token } = await source();
    const slot = await userSlot();
    await subscribe(sourceAccount, slot, { fields: ["minutes"] });
    await write(core, token, [nightOp("n1", { minutes: 400 })]);
    await core.idle();
    const [synced1] = await rowsOf(`${slot}.sleep`);
    const correct = async (minutes: number) => {
      const [r] = await rowsOf(`${slot}.sleep`);
      await asUser("POST", "/v1/writes", {
        ops: [
          { intent: "update", table: `${slot}.sleep`, row: r?.row, ver: r?.ver, set: { minutes } },
        ],
      });
    };
    await correct(450);
    await write(core, token, [nightOp("n1", { minutes: 410 })]);
    await core.idle();
    await correct(460);
    await write(core, token, [revokeOp("n1")]);
    await core.idle();
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "460" });
    // Before the user's first change. The sync's write between the two changes was held as a
    // candidate, not a version of the row: a revoke at it would be refused and set aside.
    expect(revokes).toEqual([{ row: synced1?.row, ver: synced1?.ver }]);
    expect((await core.subscriptions("acc_ada"))[0]).toMatchObject({
      behind: 0,
      skipped: 0,
      lastError: null,
    });
    expect((await asUser("GET", "/v1/pending"))["items"]).toContainEqual(
      expect.objectContaining({
        type: "conflict",
        status: "open",
        target: expect.objectContaining({ row: synced1?.row, unit: ["*"] }),
      }),
    );
  });

  it("take away a row only the source changed, after more than one sync wrote it", async () => {
    const { sourceAccount, token } = await source();
    const slot = await userSlot();
    await subscribe(sourceAccount, slot);
    await write(core, token, [nightOp("n1", { minutes: 400 })]);
    await core.idle();
    await write(core, token, [nightOp("n1", { minutes: 410 })]);
    await core.idle();
    const pendingBefore = await asUser("GET", "/v1/pending");
    await write(core, token, [revokeOp("n1")]);
    await core.idle();
    expect(await minutesOf(`${slot}.sleep`)).toEqual({});
    expect((await asUser("GET", "/v1/pending"))["total"]).toBe(pendingBefore["total"]);
  });

  // `records` keeps one row per key: a deletion followed by the same key made again, both before
  // the sync, reaches it as one record. It is the new record, not a change of the old one.
  for (const [what, between] of [
    ["in one write", "one"],
    ["while the service is unreachable", "down"],
  ] as const) {
    it(`do not mix a record deleted and made again ${what} with the deleted one`, async () => {
      const { sourceAccount, token } = await source();
      const slot = await userSlot();
      await subscribe(sourceAccount, slot);
      await write(core, token, [nightOp("n1", { minutes: 400 })]);
      await core.idle();
      const again = {
        intent: "update",
        table: "health.sleep",
        external_key: { record_id: "n1" },
        set: { started_at: "2026-12-01T23:00:00+08:00[Asia/Shanghai]" },
      };
      if (between === "one") {
        await write(core, token, [revokeOp("n1"), again]);
      } else {
        down = true;
        await write(core, token, [revokeOp("n1")]);
        await write(core, token, [again]);
        await core.idle();
        down = false;
        await core.catchUp();
      }
      await core.idle();
      // As when a sync runs in between: the deleted record's row is revoked, and the service does
      // not write a revoked row back.
      expect(await minutesOf(`${slot}.sleep`)).toEqual({});
      expect((await core.subscriptions("acc_ada"))[0]).toMatchObject({
        behind: 0,
        lastError: null,
      });
    });
  }

  it("reach two subscriptions of different slots, each on its own", async () => {
    const { sourceAccount, token } = await source();
    await write(core, token, [nightOp("n1", { minutes: 400 })]);
    const one = await userSlot();
    const two = await userSlot();
    const a = await subscribe(sourceAccount, one, { fields: ["minutes"] });
    const b = await subscribe(sourceAccount, two, {
      fields: ["started_at"],
      targetTable: "nights",
    });
    await write(core, token, [nightOp("n2", { minutes: 300 })]);
    await core.idle();
    expect(await minutesOf(`${one}.sleep`)).toEqual({ n1: "400", n2: "300" });
    expect((await rowsOf(`${two}.nights`)).map((r) => r.values["record_id"]).sort()).toEqual([
      "n1",
      "n2",
    ]);
    // One that cannot sync does not hold the other back.
    await asUser("DELETE", `/v1/connections/${b.connection}`);
    await write(core, token, [nightOp("n3", { minutes: 200 })]);
    await core.idle();
    expect(await minutesOf(`${one}.sleep`)).toEqual({ n1: "400", n2: "300", n3: "200" });
    const views = await core.subscriptions("acc_ada");
    expect(views.find((v) => v.id === a.id)).toMatchObject({ behind: 0, lastError: null });
    expect(views.find((v) => v.id === b.id)).toMatchObject({ behind: 1 });
    expect(views.find((v) => v.id === b.id)?.lastError).not.toBeNull();
    expect(await core.subscriptions("acc_ada", one)).toHaveLength(1);
    expect((await core.subscriptions("acc_ada", two))[0]?.id).toBe(b.id);
  });

  it("stop reaching a slot that unsubscribed; its rows stay, and the host gets the connection to revoke", async () => {
    const { sourceAccount, token } = await source();
    await write(core, token, [nightOp("n1", { minutes: 400 })]);
    const slot = await userSlot();
    const sub = await subscribe(sourceAccount, slot, { fields: ["minutes"] });
    expect(await core.unsubscribe("acc_ada", sub.id)).toEqual({ connection: sub.connection });
    await expect(core.unsubscribe("acc_ada", sub.id)).rejects.toMatchObject({ status: 404 });
    sent.length = 0;
    await write(core, token, [nightOp("n2", { minutes: 300 }), revokeOp("n1")]);
    await core.idle();
    await core.catchUp();
    expect(sent).toEqual([]);
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "400" });
    const { rows } = await pg.query("select * from connector_core.row_map");
    expect(rows).toEqual([]);
  });

  it("is refused without the id of its connection, which the host would have no way to revoke", async () => {
    const { sourceAccount } = await source();
    const slot = await userSlot();
    const { token } = await issue();
    await expect(
      core.subscribe({
        account: "acc_ada",
        sourceAccount,
        sourceSlot: "health",
        sourceTable: "sleep",
        fields: ["minutes"],
        targetSlot: slot,
        connection: { token } as unknown as { token: string; id: string },
      }),
    ).rejects.toMatchObject({
      status: 400,
      code: "invalid_argument",
      extra: { param: "connection.id" },
    });
    expect(await core.subscriptions("acc_ada")).toEqual([]);
  });
});

describe("a sync that fails", () => {
  it("keeps its position and its error while the service is unreachable, and the catch-up brings it in", async () => {
    const { sourceAccount, token } = await source();
    const slot = await userSlot();
    const sub = await subscribe(sourceAccount, slot, { fields: ["minutes"] });
    const at = await position(sub.id);
    down = true;
    await write(core, token, [nightOp("n1", { minutes: 400 }), nightOp("n2", { minutes: 300 })]);
    await write(core, token, [nightOp("n1", { minutes: 410 })]);
    await core.idle();
    expect(await position(sub.id)).toBe(at);
    // Two records changed since the last sync.
    expect((await core.subscriptions("acc_ada"))[0]).toMatchObject({
      behind: 2,
      lastError: expect.stringContaining("unreachable"),
    });
    // A change while a sync runs joins it; a sync that failed is not run again until the next.
    expect(errors.length).toBeGreaterThanOrEqual(1);
    expect(new Set(errors.map((e) => e.subscription))).toEqual(new Set([sub.id]));
    // Still down: the catch-up fails the same way and moves nothing.
    await core.catchUp();
    expect(await position(sub.id)).toBe(at);
    down = false;
    await core.catchUp();
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "410", n2: "300" });
    expect((await core.subscriptions("acc_ada"))[0]).toMatchObject({ behind: 0, lastError: null });
    expect(await position(sub.id)).toBe(await lastSeq());
    expect(synced.at(-1)).toMatchObject({ subscription: sub.id, records: 2 });
  });

  it("keeps its position and the service's refusal when the service no longer takes its connection", async () => {
    const { sourceAccount, token } = await source();
    const slot = await userSlot();
    const sub = await subscribe(sourceAccount, slot, { fields: ["minutes"] });
    const at = await position(sub.id);
    await asUser("DELETE", `/v1/connections/${sub.connection}`);
    await write(core, token, [nightOp("n1", { minutes: 400 })]);
    await core.idle();
    expect(await position(sub.id)).toBe(at);
    expect((await core.subscriptions("acc_ada"))[0]).toMatchObject({ behind: 1 });
    expect((await core.subscriptions("acc_ada"))[0]?.lastError).toMatch(/^GET /);
    expect(errors[0]?.error).toMatchObject({ status: 401, extra: { upstream_status: 401 } });
    // Nothing reached the slot, and a catch-up does not make it so.
    await core.catchUp();
    expect(await minutesOf(`${slot}.sleep`)).toEqual({});
  });

  it("is recorded on subscribing when the backfill cannot be sent, and caught up later", async () => {
    const { sourceAccount, token } = await source();
    await write(core, token, [nightOp("n1", { minutes: 400 })]);
    const slot = await userSlot();
    // The table is made, then the service goes away before the backfill.
    const connection = await issue();
    let reads = 0;
    const flaky = createConnectorCore({
      database: pg.database,
      key: KEY,
      saveslot: {
        baseUrl: BASE,
        fetch: (input, init) => {
          if (pathOf(input).endsWith("/tables") && reads++ === 0) {
            return Promise.reject(new Error("the service is unreachable"));
          }
          return toService(input, init);
        },
      },
    });
    const sub = await flaky.subscribe({
      account: "acc_ada",
      sourceAccount,
      sourceSlot: "health",
      sourceTable: "sleep",
      fields: ["minutes"],
      targetSlot: slot,
      connection,
    });
    expect(sub).toMatchObject({ behind: 1, lastError: expect.stringContaining("unreachable") });
    await flaky.catchUp();
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "400" });
  });
});

describe("a sync of many records", () => {
  it("goes in batches by seq, sending each record once, and none is left behind", async () => {
    const { sourceAccount, token } = await source();
    const slot = await userSlot();
    const sub = await subscribe(sourceAccount, slot, { fields: ["minutes"] });
    sent.length = 0;
    // 250 records, seqs 1 to 250: past 100, where seqs as text would sort out of order.
    await write(
      core,
      token,
      Array.from({ length: 250 }, (_, i) => nightOp(`n${i}`, { minutes: i })),
    );
    await core.idle();
    expect(sent.map((s) => s.ops)).toEqual([100, 100, 50]);
    // Each from where its batch starts, and naming its content.
    const keys = sent.map((s) => s.key ?? "");
    expect(keys.map((k) => k.split(".").slice(0, 2).join("."))).toEqual([
      `${sub.id}.0`,
      `${sub.id}.100`,
      `${sub.id}.200`,
    ]);
    expect(new Set(keys.map((k) => k.split(".")[2])).size).toBe(3);
    const ids = new Set<unknown>();
    let cursor: unknown = null;
    do {
      const page = await asUser("POST", "/v1/query", {
        table: `${slot}.sleep`,
        limit: 100,
        ...(cursor === null ? {} : { cursor }),
      });
      for (const r of page["rows"] as Row[]) ids.add(r.values["record_id"]);
      cursor = page["next_cursor"] ?? null;
    } while (cursor !== null);
    expect(ids.size).toBe(250);
    expect(await position(sub.id)).toBe(250);
    expect((await core.subscriptions("acc_ada"))[0]).toMatchObject({ behind: 0, lastError: null });
  });
});

describe("syncs at the same time", () => {
  it("write each record once when changes come quickly one after another", async () => {
    const { sourceAccount, token } = await source();
    const slot = await userSlot();
    const sub = await subscribe(sourceAccount, slot, { fields: ["minutes"] });
    sent.length = 0;
    await Promise.all(
      Array.from({ length: 8 }, (_, i) => write(core, token, [nightOp(`n${i}`, { minutes: i })])),
    );
    await core.idle();
    const rows = await rowsOf(`${slot}.sleep`);
    expect(rows.map((r) => r.values["record_id"]).sort()).toEqual(
      Array.from({ length: 8 }, (_, i) => `n${i}`),
    );
    // No record went out twice, and no idempotency key was used twice.
    expect(sent.reduce((n, s) => n + s.ops, 0)).toBe(8);
    expect(new Set(sent.map((s) => s.key)).size).toBe(sent.length);
    expect(await position(sub.id)).toBe(await lastSeq());
  });

  it("from two processes on one database write each record once and end at the same position", async () => {
    const { sourceAccount, token } = await source();
    const slot = await userSlot();
    const sub = await subscribe(sourceAccount, slot, { fields: ["minutes"] });
    down = true;
    await write(
      core,
      token,
      Array.from({ length: 30 }, (_, i) => nightOp(`n${i}`, { minutes: i })),
    );
    await core.idle();
    down = false;
    sent.length = 0;
    const other = coreOn(pg);
    await Promise.all([core.catchUp(), other.catchUp(), core.catchUp()]);
    const rows = await rowsOf(`${slot}.sleep`);
    expect(rows).toHaveLength(30);
    expect(new Set(rows.map((r) => r.values["record_id"])).size).toBe(30);
    // Whatever went out twice went under the same key, so the service applied it once.
    const byKey = new Map<string | null, number>();
    for (const s of sent) byKey.set(s.key, s.ops);
    expect([...byKey.values()].reduce((n, x) => n + x, 0)).toBe(30);
    expect(await position(sub.id)).toBe(await lastSeq());
    expect((await core.subscriptions("acc_ada"))[0]).toMatchObject({ behind: 0, lastError: null });
  });

  it("send a batch again under the same key after its receipt was lost", async () => {
    const { sourceAccount, token } = await source();
    const slot = await userSlot();
    const sub = await subscribe(sourceAccount, slot, { fields: ["minutes"] });
    let lose = true;
    const keys: (string | null)[] = [];
    const lossy = createConnectorCore({
      database: pg.database,
      key: KEY,
      saveslot: {
        baseUrl: BASE,
        fetch: async (input, init) => {
          const response = await toService(input, init);
          if (pathOf(input) === "/v1/writes") {
            keys.push(new Headers(init?.headers).get("idempotency-key"));
            if (lose) {
              lose = false;
              throw new Error("the answer was lost");
            }
          }
          return response;
        },
      },
    });
    await write(lossy, token, [nightOp("n1", { minutes: 400 })]);
    await lossy.idle();
    expect((await lossy.subscriptions("acc_ada"))[0]).toMatchObject({ behind: 1 });
    await lossy.catchUp();
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "400" });
    expect(await position(sub.id)).toBe(await lastSeq());
    // The row map was filled from the replayed receipt: a deletion at the source still reaches it.
    await write(lossy, token, [revokeOp("n1")]);
    await lossy.idle();
    expect(await minutesOf(`${slot}.sleep`)).toEqual({});
  });
});

describe("a batch sent again after its receipt was lost", () => {
  it("asks again for the rows its replayed receipt does not name, so a deletion still reaches them", async () => {
    const { sourceAccount, token } = await source();
    await write(core, token, [nightOp("n1", { minutes: 400 })]);
    const slot = await userSlot();
    // A slot subscribed before keeps its rows: subscribed again, n1 is written unchanged.
    const before = await subscribe(sourceAccount, slot, { fields: ["minutes"] });
    await core.unsubscribe("acc_ada", before.id);
    await write(core, token, [nightOp("n2", { minutes: 300 })]);
    let lose = true;
    const keys: (string | null)[] = [];
    const lossy = createConnectorCore({
      database: pg.database,
      key: KEY,
      saveslot: {
        baseUrl: BASE,
        fetch: async (input, init) => {
          const response = await toService(input, init);
          if (pathOf(input) === "/v1/writes") {
            keys.push(new Headers(init?.headers).get("idempotency-key"));
            if (lose) {
              lose = false;
              throw new Error("the answer was lost");
            }
          }
          return response;
        },
      },
    });
    const connection = await issue();
    const sub = await lossy.subscribe({
      account: "acc_ada",
      sourceAccount,
      sourceSlot: "health",
      sourceTable: "sleep",
      fields: ["minutes"],
      targetSlot: slot,
      connection,
    });
    expect(sub.lastError).not.toBeNull();
    // The batch again, under its key: n2 was created, n1 unchanged, so the receipt is replayed
    // and names no row for n1; n1 alone goes once more, under a key of its own.
    await lossy.catchUp();
    await lossy.idle();
    expect(keys).toHaveLength(3);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
    const { rows: mapped } = await pg.query<{ record_key: string }>(
      "select record_key from connector_core.row_map where subscription_id = $1 order by record_key",
      [sub.id],
    );
    expect(mapped.map((m) => m.record_key)).toEqual(['["n1"]', '["n2"]']);
    expect((await lossy.subscriptions("acc_ada"))[0]).toMatchObject({
      behind: 0,
      skipped: 0,
      lastError: null,
    });
    await write(lossy, token, [revokeOp("n1")]);
    await lossy.idle();
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n2: "300" });
  });

  it("goes under another key once its content changed, and is not refused as a reused key", async () => {
    const { sourceAccount, token } = await source();
    const slot = await userSlot();
    const sub = await subscribe(sourceAccount, slot, { fields: ["minutes"] });
    let lose = true;
    const keys: (string | null)[] = [];
    const lossy = createConnectorCore({
      database: pg.database,
      key: KEY,
      saveslot: {
        baseUrl: BASE,
        fetch: async (input, init) => {
          const response = await toService(input, init);
          if (pathOf(input) === "/v1/writes") {
            keys.push(new Headers(init?.headers).get("idempotency-key"));
            if (lose) {
              lose = false;
              throw new Error("the answer was lost");
            }
          }
          return response;
        },
      },
    });
    await write(lossy, token, [nightOp("n1", { minutes: 400 })]);
    await lossy.idle();
    // The slot's schema moves on meanwhile: the same records are now sent at another `sv`, so the
    // batch from the same position is another request.
    const read = await asUser("GET", `/v1/slots/${slot}`);
    const sv = (read["slots"] as { sv: number }[])[0]?.sv;
    await asUser("POST", "/v1/drafts", {
      document: {
        slot,
        base_version: sv,
        timezone: "Asia/Shanghai",
        tables: [
          {
            name: "extra",
            kind: "base",
            description: "Extra",
            time: { type: "none" },
            fields: [{ name: "x", type: "text", description: "X" }],
          },
        ],
      },
    });
    await lossy.catchUp();
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
    expect((await lossy.subscriptions("acc_ada"))[0]).toMatchObject({ behind: 0, lastError: null });
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "400" });
    expect(await position(sub.id)).toBe(await lastSeq());
  });
});

describe("a write the service takes without naming its row", () => {
  it("sets the record aside when asking again names no row either, where the host sees it", async () => {
    const { sourceAccount, token } = await source();
    await write(core, token, [nightOp("n1", { minutes: 400 })]);
    const slot = await userSlot();
    // Every receipt gives the op's index only, as a replay does for a write by key that changed nothing.
    const blind = createConnectorCore({
      database: pg.database,
      key: KEY,
      saveslot: {
        baseUrl: BASE,
        fetch: async (input, init) => {
          const response = await toService(input, init);
          if (pathOf(input) !== "/v1/writes" || !response.ok) return response;
          const body = (await response.json()) as { ops: unknown[] };
          return Response.json({ ...body, ops: body.ops.map((_, i) => ({ op_index: i })) });
        },
      },
    });
    const sub = await blind.subscribe({
      account: "acc_ada",
      sourceAccount,
      sourceSlot: "health",
      sourceTable: "sleep",
      fields: ["minutes"],
      targetSlot: slot,
      connection: await issue(),
    });
    expect(sub).toMatchObject({ behind: 0, skipped: 1, lastError: null });
    expect(await blind.skipped("acc_ada", sub.id)).toMatchObject([
      { recordKey: '["n1"]', code: "no_row" },
    ]);
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "400" });
  });
});

describe("a record the slot refuses", () => {
  /** A slot whose sleep table takes at most 500 minutes: the source's layout has no such bound. */
  const boundedSlot = () =>
    userSlot([
      {
        name: "sleep",
        kind: "base",
        description: "Sleep",
        time: { type: "none" },
        fields: [
          { name: "origin", type: "text", required: true, description: "Origin" },
          { name: "record_id", type: "text", required: true, description: "ID" },
          { name: "minutes", type: "integer", max: "500", description: "Minutes" },
        ],
        external_key: ["origin", "record_id"],
      },
    ]);

  it("is set aside with the service's reason, and the records around it reach the slot", async () => {
    const { sourceAccount, token } = await source();
    await write(core, token, [
      nightOp("n1", { minutes: 400 }),
      nightOp("n2", { minutes: 600 }),
      nightOp("n3", { minutes: 300 }),
    ]);
    const slot = await boundedSlot();
    const sub = await subscribe(sourceAccount, slot, { fields: ["minutes"] });
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "400", n3: "300" });
    expect(sub).toMatchObject({ behind: 0, skipped: 1, lastError: null });
    expect(await position(sub.id)).toBe(await lastSeq());
    const skipped = await core.skipped("acc_ada", sub.id);
    expect(skipped).toEqual([
      {
        recordKey: '["n2"]',
        code: "validation_failed",
        message: expect.any(String),
        at: expect.any(String),
      },
    ]);
    expect(synced).toEqual([
      { account: "acc_ada", subscription: sub.id, slot, records: 2, skipped: 1 },
    ]);
    // Later changes go on; and the record, once the source changes it, is sent again.
    await write(core, token, [nightOp("n4", { minutes: 200 })]);
    await core.idle();
    expect(await minutesOf(`${slot}.sleep`)).toMatchObject({ n4: "200" });
    await write(core, token, [nightOp("n2", { minutes: 450 })]);
    await core.idle();
    expect(await minutesOf(`${slot}.sleep`)).toEqual({
      n1: "400",
      n2: "450",
      n3: "300",
      n4: "200",
    });
    expect((await core.subscriptions("acc_ada"))[0]).toMatchObject({ skipped: 0, behind: 0 });
    expect(await core.skipped("acc_ada", sub.id)).toEqual([]);
    // Another account sees none of it.
    expect(await core.skipped("acc_bo", sub.id)).toEqual([]);
  });

  it("is found by sending one at a time when the service names no op", async () => {
    const { sourceAccount, token } = await source();
    await write(core, token, [
      nightOp("n1", { minutes: 400 }),
      nightOp("n2", { minutes: 380 }),
      nightOp("n3", { minutes: 300 }),
    ]);
    const slot = await userSlot();
    const batches: number[] = [];
    const picky = createConnectorCore({
      database: pg.database,
      key: KEY,
      saveslot: {
        baseUrl: BASE,
        fetch: async (input, init) => {
          if (pathOf(input) === "/v1/writes") {
            const body = JSON.parse(String(init?.body)) as {
              ops: { external_key: { record_id: string } }[];
            };
            batches.push(body.ops.length);
            if (body.ops.some((o) => o.external_key.record_id === "n2")) {
              return Response.json(
                { error: { code: "invalid_argument", message: "refused", reason: "malformed" } },
                { status: 400 },
              );
            }
          }
          return toService(input, init);
        },
      },
    });
    const connection = await issue();
    const sub = await picky.subscribe({
      account: "acc_ada",
      sourceAccount,
      sourceSlot: "health",
      sourceTable: "sleep",
      fields: ["minutes"],
      targetSlot: slot,
      connection,
    });
    expect(batches).toEqual([3, 1, 1, 1]);
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "400", n3: "300" });
    expect(sub).toMatchObject({ behind: 0, skipped: 1, lastError: null });
    expect((await picky.skipped("acc_ada", sub.id)).map((k) => [k.recordKey, k.code])).toEqual([
      ['["n2"]', "invalid_argument"],
    ]);
  });
});

describe("a deletion whose row's history cannot be read", () => {
  /** n1 and n2 synced, then both deleted at the source, after `before` (given n1's row); with the source's token. */
  async function deleteBoth(before: (n1row: string) => Promise<void>) {
    const { sourceAccount, token } = await source();
    const slot = await userSlot();
    const sub = await subscribe(sourceAccount, slot, { fields: ["minutes"] });
    await write(core, token, [nightOp("n1", { minutes: 400 }), nightOp("n2", { minutes: 300 })]);
    await core.idle();
    const n1 = (await rowsOf(`${slot}.sleep`)).find((r) => r.values["record_id"] === "n1");
    await before(String(n1?.row));
    await write(core, token, [revokeOp("n1"), revokeOp("n2")]);
    await core.idle();
    return { slot, sub, n1, token };
  }
  /** n1's row, as the sync holds it, is `row`: the service itself answers a read of its history. */
  const mappedTo = (row: string) => async () => {
    await pg.query("update connector_core.row_map set row_id = $1 where record_key = $2", [
      row,
      '["n1"]',
    ]);
  };
  /** The service answers a read of n1's history with this status and error. */
  const answered = (status: number, code: string, param?: string) => async (row: string) => {
    historyFails = { row, status, code, ...(param === undefined ? {} : { param }) };
  };

  for (const [name, row, code] of [
    ["is not there", `r_${"0".repeat(26)}`, "not_found"],
    ["is not a row id", "r_not_a_row", "invalid_argument"],
  ] as const) {
    it(`sets the record aside when its row ${name}, and the other records of the batch go on`, async () => {
      const { slot, sub } = await deleteBoth(mappedTo(row));
      // Not revoked at the version the sync holds: n1's row stays, n2's is taken away.
      expect(revokes.map((r) => r.row)).not.toContain(row);
      expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "400" });
      expect((await core.subscriptions("acc_ada"))[0]).toMatchObject({
        behind: 0,
        skipped: 1,
        lastError: null,
      });
      expect((await core.skipped("acc_ada", sub.id)).map((k) => [k.recordKey, k.code])).toEqual([
        ['["n1"]', code],
      ]);
    });

    it(`writes nothing back when the source makes the key again after its row ${name}`, async () => {
      const { slot, sub, token } = await deleteBoth(mappedTo(row));
      sent.length = 0;
      revokes.length = 0;
      await write(core, token, [nightOp("n1", { minutes: 450 })]);
      await core.idle();
      // The record made again is a new one, and the row the sync holds stands for the deleted one:
      // its history is read again, refused again, and the record set aside again. As after a
      // revoke that succeeded, nothing of it is written into the slot.
      expect(revokes).toEqual([]);
      expect(sent).toEqual([]);
      expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "400" });
      expect((await core.subscriptions("acc_ada"))[0]).toMatchObject({
        behind: 0,
        skipped: 1,
        lastError: null,
      });
      expect((await core.skipped("acc_ada", sub.id)).map((k) => [k.recordKey, k.code])).toEqual([
        ['["n1"]', code],
      ]);
    });
  }

  for (const [name, status, code, param] of [
    ["the service fails", 503, "unavailable", undefined],
    ["the row's not_found comes with a 5xx", 500, "not_found", "row"],
    ["a not_found names the slot, not the row", 404, "not_found", "slot"],
    [
      "an invalid_argument names the request's cursor, not the row",
      400,
      "invalid_argument",
      "cursor",
    ],
  ] as const) {
    it(`stops the sync when ${name}, and the next sync takes both`, async () => {
      const { slot, sub } = await deleteBoth(answered(status, code, param));
      const at = await position(sub.id);
      expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "400", n2: "300" });
      expect((await core.subscriptions("acc_ada"))[0]).toMatchObject({
        behind: 2,
        skipped: 0,
        lastError: expect.stringContaining("v1/history"),
      });
      historyFails = undefined;
      await core.catchUp();
      expect(await position(sub.id)).toBeGreaterThan(at);
      expect(await minutesOf(`${slot}.sleep`)).toEqual({});
      expect((await core.subscriptions("acc_ada"))[0]).toMatchObject({
        behind: 0,
        lastError: null,
      });
    });
  }
});

describe("forgetting an account with subscriptions", () => {
  it("stops its syncs, and leaves the rows already synced in the slot", async () => {
    const { sourceAccount, token } = await source();
    await write(core, token, [nightOp("n1", { minutes: 400 })]);
    const slot = await userSlot();
    const sub = await subscribe(sourceAccount, slot, { fields: ["minutes"] });
    // The subscription's service connection, for the host to revoke.
    expect(await core.forgetAccount("acc_ada")).toEqual({ connections: [sub.connection] });
    expect(await core.subscriptions("acc_ada")).toEqual([]);
    sent.length = 0;
    await core.catchUp();
    expect(sent).toEqual([]);
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "400" });
  });
});

describe("forgetting a source account with subscriptions", () => {
  it("stops their syncs, gives their service connections, and leaves the rows already synced in the slot", async () => {
    const { sourceAccount, token } = await source();
    await write(core, token, [nightOp("n1", { minutes: 400 })]);
    const slot = await userSlot();
    const sub = await subscribe(sourceAccount, slot, { fields: ["minutes"] });
    expect(await core.forgetSourceAccount("acc_ada", sourceAccount)).toEqual({
      connections: [sub.connection],
    });
    expect(await core.subscriptions("acc_ada")).toEqual([]);
    sent.length = 0;
    await core.catchUp();
    expect(sent).toEqual([]);
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "400" });
  });

  it("returns only once a sync of this process under way has sent its batch", async () => {
    const { sourceAccount, token } = await source();
    const slot = await userSlot();
    await subscribe(sourceAccount, slot, { fields: ["minutes"] });
    let letGo = () => {};
    writesWait = new Promise<void>((r) => {
      letGo = r;
    });
    // A write starts a sync, which reads its batch and, sending it, is held: told when it is.
    const sending = new Promise<void>((r) => {
      onWrite = r;
    });
    await write(core, token, [nightOp("n1", { minutes: 400 })]);
    await sending;
    let forgotten = false;
    const forgetting = core.forgetSourceAccount("acc_ada", sourceAccount).finally(() => {
      forgotten = true;
    });
    // However long the rest takes, it has not returned while the batch is held: turns of the event
    // loop given to it, not a pause that a slow machine may outlast.
    for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
    expect(forgotten).toBe(false);
    letGo();
    await forgetting;
    // The batch it had read went out before the call returned; nothing comes after.
    expect(sent.map((w) => w.ops)).toEqual([1]);
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "400" });
    sent.length = 0;
    await core.idle();
    await core.catchUp();
    expect(sent).toEqual([]);
  });
});

describe("a layout that grows", () => {
  it("leaves a subscription as it is, and a new field reaches a slot only by a new subscription", async () => {
    const { sourceAccount, token } = await source();
    const slot = await userSlot();
    const sub = await subscribe(sourceAccount, slot, { fields: ["started_at", "minutes"] });
    await write(core, token, [nightOp("n1")]);
    await core.idle();
    const read = await call(core, "GET", "/v1/slots/health/schema", { token });
    const document = read.body["document"] as { tables: { fields: unknown[] }[] };
    const grown = await call(core, "POST", "/v1/drafts", {
      token,
      body: {
        document: {
          ...document,
          tables: document.tables.map((t) => ({
            ...t,
            fields: [...t.fields, { name: "deep_minutes", type: "integer", description: "Deep" }],
          })),
        },
      },
    });
    expect(grown).toMatchObject({ status: 200, body: { sv: 2 } });
    await write(core, token, [nightOp("n1", { minutes: 400, deep_minutes: 80 }), nightOp("n2")]);
    await core.idle();
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "400", n2: "420" });
    const [view] = await core.subscriptions("acc_ada");
    expect(view).toMatchObject({ id: sub.id, fields: ["started_at", "minutes"], lastError: null });
    // The target table is as the subscription made it: the new field is not in it.
    const table = await schemaTable(slot, "sleep");
    expect((table["fields"] as { name: string }[]).map((f) => f.name)).not.toContain(
      "deep_minutes",
    );
    // A new subscription can take it.
    const other = await userSlot();
    await subscribe(sourceAccount, other, { fields: ["minutes", "deep_minutes"] });
    const rows = await rowsOf(`${other}.sleep`);
    expect(
      Object.fromEntries(
        rows.map((r) => [r.values["record_id"], r.values["deep_minutes"] ?? null]),
      ),
    ).toEqual({ n1: "80", n2: null }); // integers come back as text
  });
});

describe("a table unsubscribed, then subscribed again into the same target", () => {
  /** A night of 400 minutes synced by a first subscription, then taken over by a second one. */
  async function again(correction?: number) {
    const { sourceAccount, token } = await source();
    const slot = await userSlot();
    await write(core, token, [nightOp("n1", { minutes: 400 })]);
    const first = await subscribe(sourceAccount, slot);
    if (correction !== undefined) {
      const [r] = await rowsOf(`${slot}.sleep`);
      const op = { intent: "update", row: r?.row, ver: r?.ver, set: { minutes: correction } };
      await asUser("POST", "/v1/writes", { ops: [{ ...op, table: `${slot}.sleep` }] });
    }
    await core.unsubscribe("acc_ada", first.id);
    await subscribe(sourceAccount, slot);
    await core.idle();
    return { token, slot };
  }

  it("a row the user corrected before is not taken away: the deletion waits", async () => {
    const { token, slot } = await again(450);
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "450" });
    await write(core, token, [revokeOp("n1")]);
    await core.idle();
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "450" });
  });

  it("a row only the source changed is taken away", async () => {
    const { token, slot } = await again();
    await write(core, token, [nightOp("n1", { minutes: 410 })]);
    await core.idle();
    expect(await minutesOf(`${slot}.sleep`)).toEqual({ n1: "410" });
    await write(core, token, [revokeOp("n1")]);
    await core.idle();
    expect(await minutesOf(`${slot}.sleep`)).toEqual({});
  });
});

describe("a field named after a member every object inherits (#1737)", () => {
  /** A source whose table has an optional field called `field`, and two records: one with it. */
  async function named(field: string) {
    const { token, connection } = await core.connect({
      account: "acc_ada",
      source: "named-app",
      installation: "inst_named",
      label: "Named",
    });
    const made = await call(core, "POST", "/v1/drafts", {
      token,
      body: layoutDocument("health", [
        {
          name: "sleep",
          kind: "base",
          description: "Entries",
          time: { type: "none" },
          fields: [
            { name: "record_id", type: "text", required: true, description: "ID" },
            { name: "other", type: "text", description: "Another value" },
            { name: field, type: "text", description: "Who built it" },
          ],
          external_key: ["record_id"],
        },
      ]),
    });
    expect(made.status).toBe(200);
    for (const [id, set] of [
      ["without", { other: "n" }],
      ["with", { [field]: "me" }],
    ] as const) {
      const r = await call(core, "POST", "/v1/writes", {
        token,
        body: {
          ops: [{ intent: "update", table: "health.sleep", external_key: { record_id: id }, set }],
        },
      });
      expect(r.status).toBe(200);
    }
    return connection.sourceAccount;
  }
  const taking = async (field: string, labels?: Record<string, string>) => {
    const sourceAccount = await named(field);
    const slot = await userSlot();
    const sub = await core.subscribe({
      account: "acc_ada",
      sourceAccount,
      sourceSlot: "health",
      sourceTable: "sleep",
      fields: [field],
      targetSlot: slot,
      connection: await issue(),
      ...(labels === undefined ? {} : { labels: { fields: labels } }),
    });
    await core.idle();
    return { slot, sub: (await core.subscriptions("acc_ada")).find((x) => x.id === sub.id) };
  };

  // `note` is the control: a field of an ordinary name.
  it.each(["note", "constructor", "toString"])(
    "%s: a record without the one field taken is not written, and not set aside",
    async (field) => {
      const { slot, sub } = await taking(field);
      expect(errors).toEqual([]);
      expect(sub).toMatchObject({ lastError: null, skipped: 0, behind: 0 });
      expect(sent.map((w) => w.ops)).toEqual([1]);
      expect((await rowsOf(`${slot}.sleep`)).map((r) => r.values["record_id"])).toEqual(["with"]);
    },
    T,
  );

  it.each(["note", "constructor", "toString"])(
    "%s: a subscription with a label for another field is made",
    async (field) => {
      const { slot, sub } = await taking(field, { record_id: "Identifier" });
      expect(sub).toMatchObject({ lastError: null, skipped: 0 });
      expect((await rowsOf(`${slot}.sleep`)).map((r) => r.values[field])).toEqual(["me"]);
    },
    T,
  );
});
