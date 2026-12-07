// The provider interface over HTTP: the key on every call, the calls in the interface's shapes, and
// what each answers, as saveslot's provider interface (02-architecture) has them.

import { beforeEach, describe, expect, it } from "vitest";
import { type ConnectorCore, CoreError, createConnectorCore, type LinkedOptions } from "./index.ts";
import { type Clock, call, clock, KEY, testDb, write } from "./testing/core.fixture.ts";

const SERVICE_KEY = "test-service-key-1";
const USER = { principal: "u_ada", kind: "user", all_slots: true };
const AGENT = { principal: "cn_agent", kind: "connection", all_slots: true };
const NARROW = { principal: "cn_narrow", kind: "connection", all_slots: false };

const tables = [
  {
    name: "heart_rate",
    kind: "base",
    description: "Heart rate readings",
    time: { type: "event", field: "measured_at" },
    fields: [
      { name: "record_id", type: "text", required: true, description: "The reading's ID" },
      { name: "measured_at", type: "zoned_datetime", required: true, description: "When" },
      { name: "bpm", type: "integer", description: "Beats a minute" },
    ],
    external_key: ["record_id"],
  },
  {
    name: "battery",
    kind: "base",
    description: "Battery level",
    time: { type: "state", granularity: "instant" },
    fields: [{ name: "device_id", type: "text", required: true }],
    external_key: ["device_id"],
  },
];

let time: Clock;
let core: ConnectorCore;
let sourceAccount: string;
let target: string;

async function start(linked: LinkedOptions = { key: SERVICE_KEY }): Promise<void> {
  time = clock("2026-12-01T08:00:00Z");
  const pg = await testDb();
  core = createConnectorCore({
    database: pg.database,
    key: KEY,
    saveslot: {
      baseUrl: "http://saveslot.invalid/",
      fetch: () => Promise.reject(new Error("none")),
    },
    now: () => time.now,
    linked,
  });
  await core.migrate();
  const { token, connection } = await core.connect({
    account: "acc_ada",
    source: "wearable",
    installation: "inst_watch",
    label: "Watch",
  });
  const made = await call(core, "POST", "/v1/drafts", {
    token,
    body: { document: { slot: "body", base_version: null, timezone: "Asia/Shanghai", tables } },
  });
  if (made.status !== 200) throw new Error(`draft: ${JSON.stringify(made.body)}`);
  sourceAccount = connection.sourceAccount;
  target = `cc1:${sourceAccount}/body/heart_rate`;
  await write(
    core,
    token,
    ["a", "b", "c"].map((id, i) => ({
      intent: "update",
      table: "body.heart_rate",
      external_key: { record_id: id },
      set: { measured_at: `2026-11-30T1${i}:00:00Z`, bpm: 60 + i },
    })),
  );
}

/** A call of saveslot's, with the key unless told otherwise; its status and JSON body. */
async function provider(
  name: string,
  body?: unknown,
  options: { key?: string | null; method?: string } = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  const key = options.key === undefined ? SERVICE_KEY : options.key;
  const response = await core.linked.handle(
    new Request(`http://host.local/linked/${name}`, {
      method: options.method ?? (body === undefined ? "GET" : "POST"),
      headers: {
        ...(key === null ? {} : { authorization: `Bearer ${key}` }),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined
        ? {}
        : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    }),
  );
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

async function resolution(): Promise<Record<string, unknown>> {
  const r = await provider("resolve", { tenant: "acc_ada", target, caller: USER });
  return r.body["resolution"] as Record<string, unknown>;
}

describe("the key", () => {
  beforeEach(() => start());

  it("is asked of every call, before anything else", async () => {
    for (const [name, body] of [
      ["capabilities", undefined],
      ["resolve", { tenant: "acc_ada", target, caller: USER }],
      ["channels", { tenant: "acc_ada", caller: USER }],
      ["no_such_call", {}],
    ] as const) {
      expect((await provider(name, body, { key: null })).status, name).toBe(401);
      expect((await provider(name, body, { key: `${SERVICE_KEY}-not-it` })).status, name).toBe(401);
      expect((await provider(name, body, { key: "" })).status, name).toBe(401);
    }
    expect((await provider("capabilities")).status).toBe(200);
  });

  it("refuses every call when the host gave none", async () => {
    await start({});
    expect(await provider("capabilities")).toEqual({
      status: 401,
      body: { error: { code: "unauthenticated", message: expect.any(String) } },
    });
  });
});

describe("the calls", () => {
  beforeEach(() => start());

  it("capabilities: interface version 1 and its five calls", async () => {
    expect(await provider("capabilities")).toEqual({
      status: 200,
      body: {
        interface_versions: [1],
        calls: ["resolve", "read", "catalog", "channels", "channel_tables"],
      },
    });
  });

  it("answers a call it does not know 404, a call by the wrong method 405, a body not of its shape 400", async () => {
    expect((await provider("conformance_no_such_call", {})).status).toBe(404);
    expect((await provider("resolve", undefined, { method: "GET" })).status).toBe(405);
    expect((await provider("capabilities", {}, { method: "POST" })).status).toBe(405);
    expect((await provider("resolve", "{not json")).status).toBe(400);
    expect(
      await provider("resolve", { tenant: "acc_ada", target, caller: USER, extra: 1 }),
    ).toMatchObject({ status: 400, body: { error: { code: "invalid_argument", param: "extra" } } });
    expect(
      await provider("resolve", {
        tenant: "acc_ada",
        target,
        caller: { ...USER, all_slots: "yes" },
      }),
    ).toMatchObject({ status: 400, body: { error: { param: "caller" } } });
    expect(
      await provider("read", {
        tenant: "acc_ada",
        target,
        structure_version: "s1",
        caller: USER,
        fields: ["bpm"],
        limits: { rows: 0, bytes: 10 },
      }),
    ).toMatchObject({ status: 400, body: { error: { param: "limits/rows" } } });
  });

  it("resolve: a resolution, not_found, or refused with the reason", async () => {
    expect(await provider("resolve", { tenant: "acc_ada", target, caller: USER })).toEqual({
      status: 200,
      body: {
        outcome: "resolved",
        resolution: {
          fields: [
            { name: "record_id", type: "text", description: "The reading's ID" },
            { name: "measured_at", type: "zoned_datetime", description: "When" },
            { name: "bpm", type: "integer", description: "Beats a minute" },
          ],
          time: { type: "event", field: "measured_at" },
          structure_version: expect.stringMatching(/^s1-/),
          // Three readings in a day: far more than 30 days of them fit, 720 hours.
          default_window_hours: 720,
        },
      },
    });
    for (const t of [`cc1:${sourceAccount}/body/nothing`, "not a target"]) {
      expect(
        (await provider("resolve", { tenant: "acc_ada", target: t, caller: USER })).body,
      ).toEqual({
        outcome: "not_found",
      });
    }
    // Another tenant's channel is not there for this one.
    expect((await provider("resolve", { tenant: "acc_bob", target, caller: USER })).body).toEqual({
      outcome: "not_found",
    });
    expect(
      (
        await provider("resolve", {
          tenant: "acc_ada",
          target: `cc1:${sourceAccount}/body/battery`,
          caller: AGENT,
        })
      ).body,
    ).toEqual({ outcome: "refused", reason: expect.stringContaining("time type state") });
  });

  it("resolve: refuses a connection the table was removed from recently, in the slot it names", async () => {
    await core.linked.revoked({ account: "acc_ada", slot: "fitness", target });
    const agent = (slot?: string) =>
      provider("resolve", {
        tenant: "acc_ada",
        target,
        caller: AGENT,
        ...(slot === undefined ? {} : { slot }),
      });
    expect((await agent("fitness")).body).toMatchObject({ outcome: "refused" });
    expect((await agent("diary")).body).toMatchObject({ outcome: "resolved" });
    // Not told the slot: a removal from any slot holds.
    expect((await agent()).body).toMatchObject({ outcome: "refused" });
    expect((await agent("")).status).toBe(400);
    expect(
      (await provider("resolve", { tenant: "acc_ada", target, caller: AGENT })).body,
    ).toMatchObject({
      outcome: "refused",
    });
    expect(
      (await provider("resolve", { tenant: "acc_ada", target, caller: USER })).body,
    ).toMatchObject({
      outcome: "resolved",
    });
  });

  it("read: the fields asked, in the range, in the contract's encoding", async () => {
    const r = await resolution();
    const read = (more: Record<string, unknown> = {}) =>
      provider("read", {
        tenant: "acc_ada",
        target,
        structure_version: r["structure_version"],
        caller: USER,
        range: { from: "2026-11-30T11:00:00Z", to: "2026-11-30T13:00:00+00:00" },
        fields: ["measured_at", "bpm", "spo2"],
        limits: { rows: 10, bytes: 1 << 20 },
        ...more,
      });
    expect((await read()).body).toEqual({
      outcome: "rows",
      rows: [
        { measured_at: "2026-11-30T19:00:00+08:00[Asia/Shanghai]", bpm: "61", spo2: null },
        { measured_at: "2026-11-30T20:00:00+08:00[Asia/Shanghai]", bpm: "62", spo2: null },
      ],
    });
    // Cut by the rows asked for, and said.
    expect((await read({ limits: { rows: 1, bytes: 1 << 20 } })).body).toEqual({
      outcome: "rows",
      rows: [{ measured_at: "2026-11-30T19:00:00+08:00[Asia/Shanghai]", bpm: "61", spo2: null }],
      truncated: "rows",
    });
    // Within the bytes asked for: the rows that fit (one is 81 bytes, with the brackets 83).
    expect((await read({ limits: { rows: 10, bytes: 89 } })).body).toEqual({
      outcome: "rows",
      rows: [{ measured_at: "2026-11-30T19:00:00+08:00[Asia/Shanghai]", bpm: "61", spo2: null }],
      truncated: "bytes",
    });
    expect((await read({ structure_version: "s1-other" })).body).toEqual({
      outcome: "structure_unavailable",
      current_version: r["structure_version"],
    });
    expect((await read({ target: `cc1:${sourceAccount}/body/nothing` })).body).toEqual({
      outcome: "target_not_found",
    });
    // A target that no longer resolves is gone for a read, a refused one too.
    expect((await read({ target: `cc1:${sourceAccount}/body/battery` })).body).toEqual({
      outcome: "target_not_found",
    });
    expect((await read({ range: { from: "2026-11-30" } })).status).toBe(400);
  });

  it("read: what the host's policy holds back from a connection, by range and reason, fields in the reason", async () => {
    await start({
      key: SERVICE_KEY,
      readPolicy: () => ({
        withhold: [
          { from: "2026-11-30T10:00:00Z", to: "2026-11-30T11:00:00Z", reason: "kept from AI" },
          { fields: ["bpm"], reason: "x".repeat(600) },
        ],
      }),
    });
    const r = await resolution();
    const { body } = await provider("read", {
      tenant: "acc_ada",
      target,
      structure_version: r["structure_version"],
      caller: AGENT,
      fields: ["measured_at", "bpm"],
      limits: { rows: 10, bytes: 1 << 20 },
    });
    expect(body["rows"]).toEqual([
      { measured_at: "2026-11-30T19:00:00+08:00[Asia/Shanghai]", bpm: null },
      { measured_at: "2026-11-30T20:00:00+08:00[Asia/Shanghai]", bpm: null },
    ]);
    const filtered = body["filtered"] as { reason: string }[];
    expect(filtered[0]).toEqual({
      from: "2026-11-30T10:00:00.000Z",
      to: "2026-11-30T11:00:00.000Z",
      reason: "kept from AI",
    });
    // The fields held back by name, the reason as the host gave it, cut at 512 code points.
    expect(filtered[1]).toEqual({ fields: ["bpm"], reason: "x".repeat(512) });
  });

  it("answers a failure below it 500, never a status saveslot reads as the key refused or a call not known", async () => {
    for (const thrown of [
      new CoreError(403, "insufficient_scope", "from below"),
      new CoreError(404, "not_found", "from below"),
      new Error("the database went away"),
    ]) {
      await start({
        key: SERVICE_KEY,
        readPolicy: () => {
          throw thrown;
        },
      });
      const r = await resolution();
      const answer = await provider("read", {
        tenant: "acc_ada",
        target,
        structure_version: r["structure_version"],
        caller: AGENT,
        fields: ["bpm"],
        limits: { rows: 10, bytes: 1 << 20 },
      });
      expect(answer).toEqual({
        status: 500,
        body: { error: { code: "internal", message: "the provider failed" } },
      });
    }
  });

  it("catalog: one entry a target asked, unavailable for one it does not have", async () => {
    const r = await resolution();
    expect(
      (
        await provider("catalog", {
          tenant: "acc_ada",
          caller: USER,
          targets: [
            { target, structure_version: r["structure_version"] },
            { target: `cc1:${sourceAccount}/body/nothing`, structure_version: "1" },
          ],
        })
      ).body,
    ).toEqual({
      outcome: "catalog",
      entries: [
        {
          target,
          rows: 3,
          earliest: "2026-11-30T10:00:00.000Z",
          latest: "2026-11-30T12:00:00.000Z",
        },
        { target: `cc1:${sourceAccount}/body/nothing`, unavailable: true },
      ],
    });
  });

  it("channels: the connected ones, and the host's connectable ones but for a source already connected", async () => {
    await start({
      key: SERVICE_KEY,
      connectable: () => [
        { name: "mailbox", tables: ["messages"], connect: "https://host.example/connect/mailbox" },
        {
          name: "wearable",
          tables: ["heart_rate"],
          connect: "https://host.example/connect/wearable",
        },
      ],
    });
    expect((await provider("channels", { tenant: "acc_ada", caller: USER })).body).toEqual({
      outcome: "channels",
      channels: [
        {
          channel: sourceAccount,
          name: "wearable",
          connected: true,
          last_sync: "2026-12-01T08:00:00.000Z",
          failing: false,
          tables: ["heart_rate"],
        },
        {
          channel: "mailbox",
          name: "mailbox",
          connected: false,
          connect_at: "https://host.example/connect/mailbox",
          tables: ["messages"],
        },
      ],
    });
    const [connection] = await core.connections("acc_ada");
    await core.disconnect("acc_ada", connection?.id ?? "");
    const after = await provider("channels", { tenant: "acc_ada", caller: AGENT });
    expect((after.body["channels"] as Record<string, unknown>[])[0]).toMatchObject({
      connected: true,
      failing: true,
    });
    // A connection limited to some slots sees none.
    expect((await provider("channels", { tenant: "acc_ada", caller: NARROW })).body).toEqual({
      outcome: "channels",
      channels: [],
    });
  });

  it("channel_tables: each table that can be linked, with its target and resolution; not_found otherwise", async () => {
    const r = await resolution();
    expect(
      (
        await provider("channel_tables", {
          tenant: "acc_ada",
          channel: sourceAccount,
          caller: USER,
        })
      ).body,
    ).toEqual({ outcome: "tables", tables: [{ table: "heart_rate", target, ...r }] });
    for (const [tenant, channel, caller] of [
      ["acc_ada", "sa_nothing", USER],
      ["acc_bob", sourceAccount, USER],
      ["acc_ada", sourceAccount, NARROW],
    ] as const) {
      expect((await provider("channel_tables", { tenant, channel, caller })).body).toEqual({
        outcome: "not_found",
      });
    }
  });
});
