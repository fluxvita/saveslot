// Serving linked tables: resolving a target, reading its rows (filtered by the host's policy for a
// connection), listing channels and their tables, the catalog's figures, and the hold after the
// person removed a linked table.

import { beforeEach, describe, expect, it } from "vitest";
import {
  type ConnectorCore,
  type CoreDatabase,
  CoreError,
  createConnectorCore,
  defaultWindowHours,
  formatTarget,
  type LinkedCaller,
  type LinkedOptions,
  parseTarget,
  type ReadPolicyInput,
  type ResolvedTable,
} from "./index.ts";
import { structureVersion } from "./linked.ts";
import {
  type Clock,
  call,
  clock,
  KEY,
  type TestDatabase,
  testDb,
  write,
} from "./testing/core.fixture.ts";

const USER: LinkedCaller = { principal: "u_ada", kind: "user" };
const AGENT: LinkedCaller = { principal: "cn_agent", kind: "connection", slots: "all" };
const NARROW: LinkedCaller = { principal: "cn_narrow", kind: "connection", slots: ["diary"] };

/** A wearable's tables: a reading a minute, a weight a day, devices (no time), a battery level (state), and a table whose time field is text. */
const bodyTables = [
  {
    name: "heart_rate",
    kind: "base",
    description: "Heart rate readings",
    time: { type: "event", field: "measured_at" },
    fields: [
      { name: "record_id", type: "text", required: true },
      { name: "measured_at", type: "zoned_datetime", required: true, description: "When" },
      { name: "bpm", type: "integer", description: "Beats a minute" },
      { name: "app", type: "text" },
    ],
    external_key: ["record_id"],
  },
  {
    name: "weight",
    kind: "base",
    description: "Weight, once a day",
    time: { type: "event", field: "day" },
    fields: [
      { name: "record_id", type: "text", required: true },
      { name: "day", type: "date", required: true },
      { name: "kg", type: "quantity", unit: "kg", precision: { scale: 1, rounding: "half_up" } },
      { name: "fat", type: "decimal" },
    ],
    external_key: ["record_id"],
  },
  {
    name: "devices",
    kind: "base",
    description: "Paired devices",
    time: { type: "none" },
    fields: [
      { name: "device_id", type: "text", required: true },
      { name: "model", type: "text" },
    ],
    external_key: ["device_id"],
  },
  {
    name: "battery",
    kind: "base",
    description: "Battery level",
    time: { type: "state", granularity: "instant" },
    fields: [
      { name: "device_id", type: "text", required: true },
      { name: "level", type: "integer" },
    ],
    external_key: ["device_id"],
  },
  {
    name: "notes",
    kind: "base",
    description: "Notes with a time written as text",
    time: { type: "event", field: "when" },
    fields: [
      { name: "note_id", type: "text", required: true },
      { name: "when", type: "text" },
    ],
    external_key: ["note_id"],
  },
];

let time: Clock;
let core: ConnectorCore;
let pg: TestDatabase;
/** Statements the core ran, in order. */
let statements: { sql: string; params: readonly unknown[] }[];

/** A database that remembers the statements run on it. */
function recording(db: CoreDatabase): CoreDatabase {
  return {
    query: (sql, params = []) => {
      statements.push({ sql, params });
      return db.query(sql, params);
    },
    transaction: (fn) =>
      db.transaction((tx) =>
        fn({
          query: (sql, params = []) => {
            statements.push({ sql, params });
            return tx.query(sql, params);
          },
        }),
      ),
  };
}

async function start(linked: LinkedOptions = {}): Promise<void> {
  time = clock("2026-12-01T08:00:00Z");
  statements = [];
  pg = await testDb();
  core = createConnectorCore({
    database: recording(pg.database),
    key: KEY,
    saveslot: {
      baseUrl: "http://saveslot.invalid/",
      fetch: () => Promise.reject(new Error("none")),
    },
    now: () => time.now,
    linked,
  });
  await core.migrate();
}

/** Connects `account`'s wearable and declares the body layout; its source account and token. */
async function wearable(account = "acc_ada"): Promise<{ sourceAccount: string; token: string }> {
  const { token, connection } = await core.connect({
    account,
    source: "wearable",
    installation: `inst_${account}`,
    label: "Watch",
  });
  const made = await call(core, "POST", "/v1/drafts", {
    token,
    body: {
      document: { slot: "body", base_version: null, timezone: "Asia/Shanghai", tables: bodyTables },
    },
  });
  if (made.status !== 200) throw new Error(`draft: ${JSON.stringify(made.body)}`);
  return { sourceAccount: connection.sourceAccount, token };
}

/**
 * Heart rate readings, straight into the database: one every `stepSeconds`, over the `seconds`
 * before `end` (now when left out), their keys starting `prefix`. Faster than writing them through
 * the gateway, and what a read sees is the same.
 */
async function readings(
  sourceAccount: string,
  seconds: number,
  stepSeconds = 60,
  end: Date = time.now,
  prefix = "hr",
): Promise<number> {
  const { rows } = await pg.query<{ n: number }>(
    `with g as (
       select i, $2::timestamptz - make_interval(secs => i * $4::int) as at
       from generate_series(1, $3::int) i)
     insert into connector_core.records (source_account_id, slot, table_name, record_key, data, event_at, digest, deleted, seq, updated_at)
     select $1, 'body', 'heart_rate', json_build_array($5 || i)::text,
            jsonb_build_object('record_id', $5 || i, 'measured_at', to_char(at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'bpm', 60 + i % 40),
            at, 'd' || i, false, i, $2
     from g returning 1 as n`,
    [sourceAccount, end, Math.floor(seconds / stepSeconds), stepSeconds, prefix],
  );
  // And their table's counts, as the gateway keeps them with what it writes.
  await pg.query(
    `insert into connector_core.record_counts as c (source_account_id, slot, table_name, live, deleted, timed)
     values ($1, 'body', 'heart_rate', $2, 0, $2)
     on conflict (source_account_id, slot, table_name) do update set
       live = c.live + excluded.live, timed = c.timed + excluded.timed`,
    [sourceAccount, rows.length],
  );
  return rows.length;
}

const hrOp = (id: string, at: string, bpm: number) => ({
  intent: "update",
  table: "body.heart_rate",
  external_key: { record_id: id },
  set: { measured_at: at, bpm, app: "Watch" },
});

async function refusal(run: Promise<unknown>): Promise<unknown> {
  try {
    await run;
  } catch (err) {
    if (err instanceof CoreError) return { status: err.status, code: err.code, ...err.extra };
    throw err;
  }
  throw new Error("not refused");
}

async function resolved(target: string, submitter = USER): Promise<ResolvedTable> {
  const r = await core.linked.resolve({ account: "acc_ada", target, submitter });
  if (!r.ok) throw new Error(`refused: ${r.code} ${r.reason}`);
  return r.table;
}

describe("targets", () => {
  it("name a table of a source account, and the fields chosen", () => {
    expect(parseTarget("cc1:sa_x-Y_1/body/heart_rate")).toEqual({
      sourceAccount: "sa_x-Y_1",
      slot: "body",
      table: "heart_rate",
    });
    expect(parseTarget("cc1:sa_1/body/heart_rate?fields=bpm,app")).toEqual({
      sourceAccount: "sa_1",
      slot: "body",
      table: "heart_rate",
      fields: ["bpm", "app"],
    });
    const parts = { sourceAccount: "sa_1", slot: "body", table: "weight", fields: ["kg"] };
    expect(parseTarget(formatTarget(parts))).toEqual(parts);
  });

  it.each([
    ["another format", "cc2:sa_1/body/weight"],
    ["no table", "cc1:sa_1/body"],
    ["a path too long", "cc1:sa_1/body/weight/kg"],
    ["a field named twice", "cc1:sa_1/body/weight?fields=kg,kg"],
    ["no fields after fields=", "cc1:sa_1/body/weight?fields="],
    ["a name that is not one", "cc1:sa_1/body/9weight"],
    ["text around it", " cc1:sa_1/body/weight"],
  ])("refuse %s", (_what, target) => {
    expect(parseTarget(target)).toBeUndefined();
  });
});

describe("the default window", () => {
  const now = new Date("2026-12-01T08:00:00Z");
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);

  it.each([
    // A reading a minute for a week: 1,440 a day, 3,000 rows are 50 hours.
    ["a reading a minute", 1440 * 7, ago(7), 50],
    // A table a day old with the same rate: measured over the day it has, not a week.
    ["a reading a minute, a day of them", 1440, ago(1), 50],
    // 200 a day: 360 hours.
    ["200 a day", 200 * 7, ago(7), 360],
    // 2,000 a day: 36 hours.
    ["2,000 a day", 2000 * 7, ago(7), 36],
    // 5,000 a day: 14.4 hours, down to 14.
    ["5,000 a day", 5000 * 7, ago(7), 14],
    // A night a day: far more than 30 days of them fit; 720 hours.
    ["a night a day", 7, ago(7), 720],
    // A reading a second: 3,000 rows are less than an hour; an hour, the least there is.
    ["a reading a second", 86_400 * 7, ago(7), 1],
  ])("for %s", (_what, recent, earliest, hours) => {
    expect(defaultWindowHours(recent, earliest, now)).toBe(hours);
  });

  it("is none for a table with no recent records", () => {
    expect(defaultWindowHours(0, null, now)).toBeNull();
  });

  it("counts a table younger than a day as a day", () => {
    // 1,000 readings in the last hour: 1,000 a day (72 hours), not 24,000 (3 hours).
    expect(defaultWindowHours(1000, new Date(now.getTime() - 3_600_000), now)).toBe(72);
  });
});

describe("resolve", () => {
  beforeEach(() => start());

  it("gives the fields, types, units, time, structure version and a window by the table's density", async () => {
    const { sourceAccount } = await wearable();
    // A reading a minute for the last 2 days.
    await readings(sourceAccount, 2 * 86_400);
    const table = await resolved(`cc1:${sourceAccount}/body/heart_rate`);
    expect(table).toEqual({
      target: `cc1:${sourceAccount}/body/heart_rate`,
      channel: { sourceAccount, source: "wearable", slot: "body", table: "heart_rate" },
      description: "Heart rate readings",
      fields: [
        // A field without a description is described by its name.
        { name: "record_id", type: "text", description: "record_id" },
        { name: "measured_at", type: "zoned_datetime", description: "When" },
        { name: "bpm", type: "integer", description: "Beats a minute" },
        { name: "app", type: "text", description: "app" },
      ],
      time: { type: "event", field: "measured_at" },
      structureVersion: expect.stringMatching(/^s1-[0-9a-f]{16}$/),
      defaultWindowHours: 50,
    });
    const weight = await resolved(`cc1:${sourceAccount}/body/weight`);
    // The scale as the draft declares it (`precision.scale`); 6 when it declares none.
    expect(weight.fields).toContainEqual({
      name: "kg",
      type: "quantity",
      description: "kg",
      unit: "kg",
      scale: 1,
    });
    expect(weight.fields).toContainEqual({
      name: "fat",
      type: "decimal",
      description: "fat",
      scale: 6,
    });
    expect(weight.time).toEqual({ type: "event", field: "day" });
  });

  it("gives no window for a table with no recent records, or with no time", async () => {
    const { sourceAccount } = await wearable();
    expect((await resolved(`cc1:${sourceAccount}/body/heart_rate`)).defaultWindowHours).toBeNull();
    const devices = await resolved(`cc1:${sourceAccount}/body/devices`);
    expect(devices.time).toEqual({ type: "none" });
    expect(devices.defaultWindowHours).toBeNull();
  });

  it("measures density on records of the last 7 days only, none after now", async () => {
    const { sourceAccount } = await wearable();
    // A reading a minute for the last 2 days: 1,440 a day, 50 hours.
    await readings(sourceAccount, 2 * 86_400);
    // A reading every 10 seconds for a day a month ago: counted, the 11,520 readings would span 30
    // days, 384 a day, 187 hours.
    await readings(
      sourceAccount,
      86_400,
      10,
      new Date(time.now.getTime() - 29 * 86_400_000),
      "old",
    );
    // And for a day ahead: counted, 11,520 over 2 days, 5,760 a day, 12 hours.
    await readings(
      sourceAccount,
      86_400,
      10,
      new Date(time.now.getTime() + 2 * 86_400_000),
      "ahead",
    );
    expect((await resolved(`cc1:${sourceAccount}/body/heart_rate`)).defaultWindowHours).toBe(50);
  });

  it("gives a scale the connector did not declare by the unit: a currency's minor unit, else 6; refuses a quantity without a unit of the vocabulary", async () => {
    const { sourceAccount, token } = await wearable();
    const money = (name: string, fields: unknown[]) => ({
      name,
      kind: "base",
      description: "Spending",
      time: { type: "none" },
      fields: [{ name: "id", type: "text", required: true }, ...fields],
      external_key: ["id"],
    });
    const made = await call(core, "POST", "/v1/drafts", {
      token,
      body: {
        document: {
          slot: "wallet",
          base_version: null,
          timezone: "UTC",
          tables: [
            money("spending", [
              { name: "cny", type: "quantity", unit: "CNY" },
              { name: "jpy", type: "quantity", unit: "JPY" },
              { name: "bhd", type: "quantity", unit: "BHD" },
              { name: "km", type: "quantity", unit: "km" },
              { name: "declared", type: "quantity", unit: "JPY", scale: 2 },
            ]),
            money("loose", [{ name: "amount", type: "quantity" }]),
            money("walks", [{ name: "steps", type: "quantity", unit: "steps" }]),
          ],
        },
      },
    });
    expect(made.status).toBe(200);
    const spending = await resolved(`cc1:${sourceAccount}/wallet/spending`);
    expect(Object.fromEntries(spending.fields.map((f) => [f.name, f.scale]))).toEqual({
      id: undefined,
      cny: 2,
      jpy: 0,
      bhd: 3,
      km: 6,
      declared: 2,
    });
    expect(
      await core.linked.resolve({
        account: "acc_ada",
        target: `cc1:${sourceAccount}/wallet/loose`,
        submitter: USER,
      }),
    ).toEqual({
      ok: false,
      code: "link_refused",
      reason: "the quantity field amount of the table loose declares no unit",
    });
    // A unit saveslot's vocabulary does not have: saveslot could not compile it.
    expect(
      await core.linked.resolve({
        account: "acc_ada",
        target: `cc1:${sourceAccount}/wallet/walks`,
        submitter: USER,
      }),
    ).toEqual({
      ok: false,
      code: "link_refused",
      reason:
        "the quantity field steps of the table walks is in steps, which is not in saveslot's unit vocabulary",
    });
  });

  it("takes the fields a target chooses, the time field always among them, in the declared order", async () => {
    const { sourceAccount } = await wearable();
    const full = await resolved(`cc1:${sourceAccount}/body/heart_rate`);
    const some = await resolved(`cc1:${sourceAccount}/body/heart_rate?fields=app,bpm`);
    expect(some.fields.map((f) => f.name)).toEqual(["measured_at", "bpm", "app"]);
    expect(some.structureVersion).not.toBe(full.structureVersion);
    // The same choice in another order is the same structure.
    const again = await resolved(`cc1:${sourceAccount}/body/heart_rate?fields=bpm,app`);
    expect(again.structureVersion).toBe(some.structureVersion);
  });

  it("finds the slot and table whatever their case", async () => {
    const { sourceAccount } = await wearable();
    const table = await resolved(`cc1:${sourceAccount}/Body/Heart_Rate`);
    expect(table.channel).toMatchObject({ slot: "body", table: "heart_rate" });
  });

  it("does not find a target that is malformed, missing, or another account's", async () => {
    const { sourceAccount } = await wearable();
    const { sourceAccount: theirs } = await wearable("acc_bob");
    const notFound = { ok: false, code: "link_target_not_found", reason: expect.any(String) };
    for (const target of [
      "not a target",
      `cc1:${sourceAccount}/body/sleep`,
      `cc1:${sourceAccount}/other/heart_rate`,
      `cc1:${sourceAccount}/body/heart_rate?fields=bpm,spo2`,
      "cc1:sa_nobody/body/heart_rate",
      // Bob's wearable, asked for by Ada: as if it were not there.
      `cc1:${theirs}/body/heart_rate`,
    ]) {
      expect(
        await core.linked.resolve({ account: "acc_ada", target, submitter: USER }),
        target,
      ).toEqual(notFound);
    }
    // Bob's own is found.
    expect(
      (
        await core.linked.resolve({
          account: "acc_bob",
          target: `cc1:${theirs}/body/heart_rate`,
          submitter: USER,
        })
      ).ok,
    ).toBe(true);
  });

  it("refuses a state table, and an event table whose time field is not a date or a date-time", async () => {
    const { sourceAccount } = await wearable();
    expect(
      await core.linked.resolve({
        account: "acc_ada",
        target: `cc1:${sourceAccount}/body/battery`,
        submitter: USER,
      }),
    ).toEqual({
      ok: false,
      code: "link_refused",
      reason:
        "the table battery has time type state: only event tables and tables with no time can be linked",
    });
    expect(
      await core.linked.resolve({
        account: "acc_ada",
        target: `cc1:${sourceAccount}/body/notes`,
        submitter: AGENT,
      }),
    ).toMatchObject({ ok: false, code: "link_refused" });
  });

  it("refuses a submitter or account that is not one", async () => {
    await wearable();
    expect(
      await refusal(
        core.linked.resolve({
          account: "acc_ada",
          target: "cc1:sa_1/body/weight",
          submitter: { principal: "x", kind: "robot" } as never,
        }),
      ),
    ).toMatchObject({ status: 400, code: "invalid_argument", param: "submitter" });
    expect(
      await refusal(
        core.linked.resolve({ account: "", target: "cc1:sa_1/body/weight", submitter: USER }),
      ),
    ).toMatchObject({ status: 400, param: "account" });
  });
});

describe("the hold after the person removed a linked table", () => {
  beforeEach(() => start());

  it("refuses a connection adding the same table to the same slot for 24 hours", async () => {
    const { sourceAccount } = await wearable();
    const target = `cc1:${sourceAccount}/body/heart_rate`;
    expect(await core.linked.revoked({ account: "acc_ada", slot: "fitness", target })).toEqual({
      recorded: true,
    });
    const add = (submitter: LinkedCaller, slot?: string, t = target) =>
      core.linked.resolve({ account: "acc_ada", target: t, submitter, ...(slot ? { slot } : {}) });
    expect(await add(AGENT, "fitness")).toEqual({
      ok: false,
      code: "link_refused",
      reason:
        "the person removed this table from the slot recently; only they can add it again for now",
    });
    // Another choice of fields of the same table is the same table.
    expect((await add(AGENT, "fitness", `${target}?fields=bpm`)).ok).toBe(false);
    // Another slot, and the person themselves, are not held.
    expect((await add(AGENT, "diary")).ok).toBe(true);
    expect((await add(USER, "fitness")).ok).toBe(true);
    // Not told the slot: a removal from any slot holds.
    expect((await add(AGENT)).ok).toBe(false);
    // Removed again later: the hold runs from the latest.
    time.advance(12 * 3_600_000);
    await core.linked.revoked({ account: "acc_ada", slot: "fitness", target });
    time.advance(23 * 3_600_000);
    expect((await add(AGENT, "fitness")).ok).toBe(false);
    time.advance(3_600_000 + 1);
    expect((await add(AGENT, "fitness")).ok).toBe(true);
  });

  it("is as long as the host says, and off at 0", async () => {
    await start({ holdAfterRevoke: 60_000 });
    const { sourceAccount } = await wearable();
    const target = `cc1:${sourceAccount}/body/weight`;
    await core.linked.revoked({ account: "acc_ada", slot: "fitness", target });
    const add = () =>
      core.linked.resolve({ account: "acc_ada", target, submitter: AGENT, slot: "fitness" });
    expect((await add()).ok).toBe(false);
    time.advance(60_001);
    expect((await add()).ok).toBe(true);

    await start({ holdAfterRevoke: 0 });
    const again = await wearable();
    const t2 = `cc1:${again.sourceAccount}/body/weight`;
    await core.linked.revoked({ account: "acc_ada", slot: "fitness", target: t2 });
    expect(
      (
        await core.linked.resolve({
          account: "acc_ada",
          target: t2,
          submitter: AGENT,
          slot: "fitness",
        })
      ).ok,
    ).toBe(true);
  });

  it("records nothing for a target of no table of the account's, and refuses one that is not a target", async () => {
    const { sourceAccount } = await wearable();
    const { sourceAccount: theirs } = await wearable("acc_bob");
    expect(
      await core.linked.revoked({
        account: "acc_ada",
        slot: "fitness",
        target: `cc1:${theirs}/body/weight`,
      }),
    ).toEqual({ recorded: false });
    expect(
      await core.linked.revoked({
        account: "acc_ada",
        slot: "fitness",
        target: `cc1:${sourceAccount}/body/nothing`,
      }),
    ).toEqual({ recorded: false });
    expect(
      await refusal(core.linked.revoked({ account: "acc_ada", slot: "fitness", target: "weight" })),
    ).toMatchObject({ status: 400, param: "target" });
  });

  it("goes with the account", async () => {
    const { sourceAccount } = await wearable();
    await core.linked.revoked({
      account: "acc_ada",
      slot: "fitness",
      target: `cc1:${sourceAccount}/body/weight`,
    });
    await core.forgetAccount("acc_ada");
    expect((await pg.query("select * from connector_core.linked_revocations")).rows).toEqual([]);
  });
});

describe("read", () => {
  beforeEach(() => start());

  async function heartRate() {
    const { sourceAccount, token } = await wearable();
    await write(core, token, [
      hrOp("a", "2026-11-30T23:00:00+08:00", 61),
      hrOp("b", "2026-11-30T23:01:00+08:00", 62),
      hrOp("c", "2026-11-30T23:02:00+08:00", 63),
      hrOp("d", "2026-11-30T23:03:00+08:00", 64),
      hrOp("gone", "2026-11-30T23:04:00+08:00", 65),
    ]);
    await write(core, token, [
      { intent: "revoke", table: "body.heart_rate", external_key: { record_id: "gone" } },
    ]);
    const target = `cc1:${sourceAccount}/body/heart_rate`;
    const table = await resolved(target);
    const read = (more: Partial<Parameters<ConnectorCore["linked"]["read"]>[0]> = {}) =>
      core.linked.read({
        account: "acc_ada",
        target,
        caller: USER,
        structureVersion: table.structureVersion,
        limit: 100,
        ...more,
      });
    return { sourceAccount, token, target, table, read };
  }

  it("gives the rows of a range of event time, in order, deleted ones left out", async () => {
    const { read } = await heartRate();
    expect(
      await read({ time: { from: "2026-11-30T23:01:00+08:00", to: "2026-11-30T23:03:00+08:00" } }),
    ).toEqual({
      ok: true,
      rows: [
        // An integer as decimal text, as the contract writes one.
        {
          record_id: "b",
          measured_at: "2026-11-30T23:01:00+08:00[Asia/Shanghai]",
          bpm: "62",
          app: "Watch",
        },
        {
          record_id: "c",
          measured_at: "2026-11-30T23:02:00+08:00[Asia/Shanghai]",
          bpm: "63",
          app: "Watch",
        },
      ],
      exceeded: false,
      limitedBy: null,
      total: 2,
      withheld: [],
    });
    const all = await read();
    expect(all.ok && all.rows.map((r) => r["record_id"])).toEqual(["a", "b", "c", "d"]);
  });

  it("gives the fields asked for, null for a field the table does not have", async () => {
    const { read } = await heartRate();
    const r = await read({ fields: ["bpm", "spo2"], time: { to: "2026-11-30T23:01:00+08:00" } });
    expect(r).toMatchObject({ ok: true, rows: [{ bpm: "61", spo2: null }] });
  });

  it("says when more rows match than the limit, and how many", async () => {
    const { read } = await heartRate();
    expect(await read({ limit: 3, fields: ["record_id"] })).toEqual({
      ok: true,
      rows: [{ record_id: "a" }, { record_id: "b" }, { record_id: "c" }],
      exceeded: true,
      limitedBy: "rows",
      total: 4,
      withheld: [],
    });
    expect(await read({ limit: 4, fields: ["record_id"] })).toMatchObject({
      exceeded: false,
      total: 4,
    });
  });

  it("stops before the rows come to more bytes than asked, and says so", async () => {
    const { read } = await heartRate();
    const one = JSON.stringify({ record_id: "a" });
    // The brackets and two rows with the comma between them: room for two, not three.
    expect(await read({ fields: ["record_id"], maxBytes: 2 + one.length * 2 + 1 })).toEqual({
      ok: true,
      rows: [{ record_id: "a" }, { record_id: "b" }],
      exceeded: true,
      limitedBy: "bytes",
      total: 4,
      withheld: [],
    });
    expect(await read({ fields: ["record_id"], maxBytes: 1 })).toMatchObject({
      rows: [],
      limitedBy: "bytes",
    });
    expect(await refusal(read({ maxBytes: 0 }))).toMatchObject({ status: 400, param: "max_bytes" });
  });

  it("gives values as the contract writes them", async () => {
    const { sourceAccount, token } = await wearable();
    await write(core, token, [
      {
        intent: "update",
        table: "body.weight",
        external_key: { record_id: "w1" },
        // A scale of 1: 61.25 is 61.3. A decimal with an exponent, plain; with no scale declared, 6.
        set: { day: "2026-11-30", kg: { value: 61.25, unit: "kg" }, fat: "2.15e1" },
      },
      // A date-time without an offset: the zone it names gives it.
      hrOp("z1", "2026-11-30T23:00:00[Asia/Tokyo]", 70),
      // Without a zone either: the layout's (Asia/Shanghai).
      hrOp("z2", "2026-11-30 22:30:00.5", 71),
    ]);
    const read = async (table: string) => {
      const target = `cc1:${sourceAccount}/body/${table}`;
      const { structureVersion } = await resolved(target);
      const r = await core.linked.read({
        account: "acc_ada",
        target,
        caller: USER,
        structureVersion,
        limit: 10,
      });
      return r.ok ? r.rows : [];
    };
    expect(await read("weight")).toEqual([
      { record_id: "w1", day: "2026-11-30", kg: { value: "61.3", unit: "kg" }, fat: "21.5" },
    ]);
    expect((await read("heart_rate")).map((r) => [r["measured_at"], r["bpm"]])).toEqual([
      // 14:00Z, then 14:30Z.
      ["2026-11-30T23:00:00+09:00[Asia/Tokyo]", "70"],
      ["2026-11-30T22:30:00.500+08:00[Asia/Shanghai]", "71"],
    ]);
  });

  it("reads by the event-time index", async () => {
    const { read } = await heartRate();
    statements.length = 0;
    await read({ time: { from: "2026-11-30T23:01:00+08:00", to: "2026-11-30T23:03:00+08:00" } });
    const select = statements.find((st) => st.sql.includes("as event_ms from"));
    if (!select) throw new Error("no read statement");
    const plan = await pg.database.transaction(async (tx) => {
      await tx.query("set local enable_seqscan = off");
      const { rows } = await tx.query<Record<string, string>>(`explain ${select.sql}`, [
        ...select.params,
      ]);
      return rows.map((r) => Object.values(r)[0]).join("\n");
    });
    expect(plan).toContain("records_by_event_at");
  });

  it("answers with the structure version the table has when asked for another", async () => {
    const { read, table } = await heartRate();
    expect(await read({ structureVersion: "s1-0000000000000000" })).toEqual({
      ok: false,
      code: "structure_changed",
      current: table.structureVersion,
    });
  });

  it("reads a table whose fields have aliases at the structure version it had before aliases counted", async () => {
    // A link registered before the upgrade holds the digest without aliases; the rows are the same.
    const { token, connection } = await core.connect({
      account: "acc_ada",
      source: "wearable",
      installation: "inst_acc_ada",
      label: "Watch",
    });
    const aliased = bodyTables.map((t) =>
      t.name !== "heart_rate"
        ? t
        : {
            ...t,
            fields: t.fields.map((f) => (f.name === "bpm" ? { ...f, aliases: ["心率"] } : f)),
          },
    );
    const made = await call(core, "POST", "/v1/drafts", {
      token,
      body: {
        document: { slot: "body", base_version: null, timezone: "Asia/Shanghai", tables: aliased },
      },
    });
    expect(made.status).toBe(200);
    await write(core, token, [hrOp("a", "2026-11-30T23:00:00+08:00", 61)]);
    const target = `cc1:${connection.sourceAccount}/body/heart_rate`;
    const table = await resolved(target);
    const before = structureVersion(
      table.time,
      table.fields.map(({ aliases: _a, ...f }) => f),
    );
    expect(before).not.toBe(table.structureVersion);
    const read = (structureVersion: string) =>
      core.linked.read({ account: "acc_ada", target, caller: USER, structureVersion, limit: 10 });
    const now = await read(table.structureVersion);
    expect(now.ok).toBe(true);
    expect(await read(before)).toEqual(now);
    expect(await read("s1-0000000000000000")).toEqual({
      ok: false,
      code: "structure_changed",
      current: table.structureVersion,
    });
    // And an earlier layout's: an optional field added since, the link made before both.
    const grown = aliased.map((t) =>
      t.name !== "heart_rate"
        ? t
        : { ...t, fields: [...t.fields, { name: "zone", type: "text", description: "Zone" }] },
    );
    const again = await call(core, "POST", "/v1/drafts", {
      token,
      body: {
        document: { slot: "body", base_version: 1, timezone: "Asia/Shanghai", tables: grown },
      },
    });
    expect(again.status).toBe(200);
    expect((await resolved(target)).structureVersion).not.toBe(table.structureVersion);
    const rows = (r: Awaited<ReturnType<typeof read>>) => (r.ok ? r.rows : r);
    expect(rows(await read(before))).toEqual(rows(now));
  });

  it("leaves out stored aliases that break the rules, as a layout declared before they were checked may hold", async () => {
    const { sourceAccount } = await wearable();
    const stored = [
      "心率",
      "a\u0007b",
      "心率",
      "BPM",
      "Record_ID",
      " x",
      ...Array.from({ length: 9 }, (_, i) => `p${i}`),
    ];
    await pg.query(
      `update connector_core.layout_tables set definition = jsonb_set(definition, '{fields,2,aliases}', $1::jsonb)
        where source_account_id = $2 and name = 'heart_rate'`,
      [JSON.stringify(stored), sourceAccount],
    );
    const table = await resolved(`cc1:${sourceAccount}/body/heart_rate`);
    const bpm = table.fields.find((f) => f.name === "bpm");
    // The good ones in order, each once, none a field's name, at most 8.
    expect(bpm?.aliases).toEqual(["心率", "p0", "p1", "p2", "p3", "p4", "p5", "p6"]);
  });

  it("reads a table with no time by its key, without a range", async () => {
    const { sourceAccount, token } = await wearable();
    await write(core, token, [
      {
        intent: "update",
        table: "body.devices",
        external_key: { device_id: "w2" },
        set: { model: "Watch 2" },
      },
      {
        intent: "update",
        table: "body.devices",
        external_key: { device_id: "w1" },
        set: { model: "Watch 1" },
      },
    ]);
    const target = `cc1:${sourceAccount}/body/devices`;
    const { structureVersion } = await resolved(target);
    const r = await core.linked.read({
      account: "acc_ada",
      target,
      caller: USER,
      structureVersion,
      limit: 10,
    });
    expect(r).toMatchObject({
      ok: true,
      rows: [{ device_id: "w1" }, { device_id: "w2" }],
      total: 2,
    });
    // Its rows have no event time: a range is ignored.
    expect(
      await core.linked.read({
        account: "acc_ada",
        target,
        caller: USER,
        structureVersion,
        limit: 10,
        time: { from: "2099-01-01T00:00:00Z" },
      }),
    ).toEqual(r);
  });

  it("does not find another account's table, and refuses a limit out of range or a range not of instants", async () => {
    const { read, sourceAccount } = await heartRate();
    expect(await read({ account: "acc_bob" })).toMatchObject({
      ok: false,
      code: "link_target_not_found",
    });
    expect(await refusal(read({ limit: 0 }))).toMatchObject({ status: 400, reason: "limit" });
    expect(await refusal(read({ limit: 50_001 }))).toMatchObject({ status: 400, reason: "limit" });
    expect(await refusal(read({ time: { from: "2026-11-30" } }))).toMatchObject({ reason: "time" });
    expect(sourceAccount).toMatch(/^sa_/);
  });
});

describe("read, filtered for the caller", () => {
  const asked: ReadPolicyInput[] = [];

  async function withPolicy(policy: LinkedOptions["readPolicy"]) {
    asked.length = 0;
    await start(policy ? { readPolicy: policy } : {});
    const { sourceAccount, token } = await wearable();
    await write(core, token, [
      hrOp("a", "2026-11-30T10:00:00Z", 61),
      hrOp("b", "2026-11-30T11:00:00Z", 62),
      hrOp("c", "2026-11-30T12:00:00Z", 63),
      hrOp("d", "2026-11-30T13:00:00Z", 64),
    ]);
    const target = `cc1:${sourceAccount}/body/heart_rate`;
    const { structureVersion } = await resolved(target);
    return (caller: LinkedCaller, time?: { from?: string; to?: string }) =>
      core.linked.read({
        account: "acc_ada",
        target,
        caller,
        structureVersion,
        limit: 100,
        fields: ["record_id", "bpm"],
        ...(time ? { time } : {}),
      });
  }

  it("holds back whole rows of a range, and says so, without their values", async () => {
    const read = await withPolicy((input) => {
      asked.push(input);
      return {
        withhold: [
          {
            from: "2026-11-30T11:00:00Z",
            to: "2026-11-30T13:00:00Z",
            reason: "the source's terms keep these from AI",
          },
        ],
      };
    });
    expect(await read(AGENT)).toEqual({
      ok: true,
      rows: [
        { record_id: "a", bpm: "61" },
        { record_id: "d", bpm: "64" },
      ],
      exceeded: false,
      limitedBy: null,
      total: 2,
      withheld: [
        {
          fields: null,
          from: "2026-11-30T11:00:00.000Z",
          to: "2026-11-30T13:00:00.000Z",
          reason: "the source's terms keep these from AI",
        },
      ],
    });
    expect(asked).toEqual([
      {
        account: "acc_ada",
        caller: AGENT,
        source: "wearable",
        sourceAccount: expect.stringMatching(/^sa_/),
        slot: "body",
        table: "heart_rate",
        fields: ["record_id", "bpm"],
      },
    ]);
    // The range held back, as far as the read's range goes; a read outside it is told nothing.
    const part = await read(AGENT, { from: "2026-11-30T12:00:00Z" });
    expect(part).toMatchObject({
      rows: [{ record_id: "d" }],
      withheld: [{ from: "2026-11-30T12:00:00.000Z", to: "2026-11-30T13:00:00.000Z" }],
    });
    expect(await read(AGENT, { to: "2026-11-30T11:00:00Z" })).toMatchObject({ withheld: [] });
  });

  it("holds back fields of a range, as nulls", async () => {
    const read = await withPolicy(() => ({
      withhold: [
        { fields: ["bpm"], from: "2026-11-30T12:00:00Z", reason: "switched off for agents" },
      ],
    }));
    expect(await read(AGENT)).toMatchObject({
      rows: [
        { record_id: "a", bpm: "61" },
        { record_id: "b", bpm: "62" },
        { record_id: "c", bpm: null },
        { record_id: "d", bpm: null },
      ],
      total: 4,
      withheld: [
        {
          fields: ["bpm"],
          from: "2026-11-30T12:00:00.000Z",
          to: null,
          reason: "switched off for agents",
        },
      ],
    });
  });

  it("holds back a whole table", async () => {
    const read = await withPolicy(() => ({ withhold: [{ reason: "not shared with agents" }] }));
    expect(await read(AGENT)).toEqual({
      ok: true,
      rows: [],
      exceeded: false,
      limitedBy: null,
      total: 0,
      withheld: [{ fields: null, from: null, to: null, reason: "not shared with agents" }],
    });
  });

  it("gives the person's own session everything, without asking the policy", async () => {
    const read = await withPolicy((input) => {
      asked.push(input);
      return { withhold: [{ reason: "not shared with agents" }] };
    });
    expect(await read(USER)).toMatchObject({ total: 4, withheld: [] });
    expect(asked).toEqual([]);
  });

  it("gives everyone everything when the host gives no policy", async () => {
    const read = await withPolicy(undefined);
    expect(await read(AGENT)).toMatchObject({ total: 4, withheld: [] });
  });

  it("fails on a policy answer that is not one", async () => {
    const read = await withPolicy(() => ({ withhold: [{ fields: ["bpm"] }] }) as never);
    await expect(read(AGENT)).rejects.toThrow(/withhold\[0\] needs a reason/);
  });
});

describe("channels and their tables", () => {
  it("lists the connected channels with their state, and the connectable ones the host gives", async () => {
    const connectable = [
      { name: "mailbox", tables: ["messages"], connect: "https://host.example/connect/mailbox" },
    ];
    await start({ connectable: (account) => (account === "acc_ada" ? connectable : []) });
    const { sourceAccount, token } = await wearable();
    time.advance(60_000);
    await write(core, token, [hrOp("a", "2026-11-30T10:00:00Z", 61)]);
    expect(await core.linked.channels("acc_ada", USER)).toEqual({
      connected: [
        {
          sourceAccount,
          source: "wearable",
          lastSyncAt: "2026-12-01T08:01:00.000Z",
          error: null,
          connections: 1,
          // Those that can be linked.
          tables: ["devices", "heart_rate", "weight"],
        },
      ],
      connectable,
    });
    const [connection] = await core.connections("acc_ada");
    await core.disconnect("acc_ada", connection?.id ?? "");
    expect((await core.linked.channels("acc_ada", AGENT)).connected[0]?.error).toBe("disconnected");
    expect(await core.linked.channels("acc_bob", USER)).toEqual({ connected: [], connectable: [] });
  });

  it("lists no connectable channels when the host gives none, and none to a connection limited to some slots", async () => {
    await start();
    await wearable();
    expect((await core.linked.channels("acc_ada", USER)).connectable).toEqual([]);
    expect(await refusal(core.linked.channels("acc_ada", NARROW))).toEqual({
      status: 403,
      code: "insufficient_scope",
      required_scope: "all_slots",
    });
  });

  it("gives a channel's tables with their targets, and which cannot be linked", async () => {
    await start();
    const { sourceAccount } = await wearable();
    const view = await core.linked.tables("acc_ada", sourceAccount, USER);
    expect(view.channel).toEqual({ sourceAccount, source: "wearable" });
    expect(view.tables.map((t) => [t.name, t.linkable])).toEqual([
      ["battery", false],
      ["devices", true],
      ["heart_rate", true],
      ["notes", false],
      ["weight", true],
    ]);
    const hr = view.tables.find((t) => t.name === "heart_rate");
    const resolvedHr = await resolved(`cc1:${sourceAccount}/body/heart_rate`);
    expect(hr).toEqual({
      slot: "body",
      name: "heart_rate",
      table: "heart_rate",
      description: "Heart rate readings",
      fields: resolvedHr.fields,
      linkable: true,
      time: { type: "event", field: "measured_at" },
      target: `cc1:${sourceAccount}/body/heart_rate`,
      structureVersion: resolvedHr.structureVersion,
      defaultWindowHours: resolvedHr.defaultWindowHours,
    });
    expect(view.tables.find((t) => t.name === "battery")).toMatchObject({
      linkable: false,
      time: { type: "state" },
      reason: expect.stringContaining("only event tables and tables with no time"),
    });
    // Every target given resolves.
    for (const t of view.tables) if (t.linkable) await resolved(t.target);
    expect(await refusal(core.linked.tables("acc_bob", sourceAccount, USER))).toMatchObject({
      status: 404,
      reason: "source_account",
    });
    expect(await refusal(core.linked.tables("acc_ada", sourceAccount, NARROW))).toMatchObject({
      status: 403,
    });
  });

  it("gives each table's default window, as resolving its target does, in one statement", async () => {
    await start();
    const { sourceAccount } = await wearable();
    await readings(sourceAccount, 2 * 86_400);
    statements.length = 0;
    const view = await core.linked.tables("acc_ada", sourceAccount, USER);
    const windows = statements.filter((st) => st.sql.includes("cross join lateral"));
    expect(windows).toHaveLength(1);
    expect(
      view.tables.flatMap((t) => (t.linkable ? [[t.name, t.defaultWindowHours]] : [])),
    ).toEqual([
      ["devices", null],
      ["heart_rate", 50],
      ["weight", null],
    ]);
  });

  it("names a table by its layout slot too when another slot has a table of that name", async () => {
    await start();
    const { sourceAccount, token } = await wearable();
    const made = await call(core, "POST", "/v1/drafts", {
      token,
      body: {
        document: {
          slot: "spare",
          base_version: null,
          timezone: "UTC",
          tables: [bodyTables[2], { ...bodyTables[1], name: "scale" }],
        },
      },
    });
    expect(made.status).toBe(200);
    const view = await core.linked.tables("acc_ada", sourceAccount, USER);
    expect(view.tables.filter((t) => t.linkable).map((t) => t.table)).toEqual([
      "body.devices",
      "heart_rate",
      "weight",
      "spare.devices",
      "scale",
    ]);
    expect((await core.linked.channels("acc_ada", USER)).connected[0]?.tables).toEqual([
      "body.devices",
      "heart_rate",
      "weight",
      "spare.devices",
      "scale",
    ]);
  });

  it("marks registered links whose table's structure is not the one they were added with", async () => {
    await start();
    const { sourceAccount } = await wearable();
    const { sourceAccount: theirs } = await wearable("acc_bob");
    const hr = await resolved(`cc1:${sourceAccount}/body/heart_rate?fields=bpm`);
    const view = await core.linked.tables("acc_ada", sourceAccount, USER, [
      { target: hr.target, structureVersion: hr.structureVersion },
      { target: `cc1:${sourceAccount}/body/weight`, structureVersion: "s1-0000000000000000" },
      { target: `cc1:${sourceAccount}/body/gone`, structureVersion: "s1-0000000000000000" },
      // Not this channel's: left out.
      { target: `cc1:${theirs}/body/weight`, structureVersion: "s1-0000000000000000" },
      { target: "not a target", structureVersion: "s1-0000000000000000" },
    ]);
    const weight = await resolved(`cc1:${sourceAccount}/body/weight`);
    expect(view.registered).toEqual([
      {
        target: hr.target,
        structureVersion: hr.structureVersion,
        current: hr.structureVersion,
        newer: false,
      },
      {
        target: `cc1:${sourceAccount}/body/weight`,
        structureVersion: "s1-0000000000000000",
        current: weight.structureVersion,
        newer: true,
      },
      {
        target: `cc1:${sourceAccount}/body/gone`,
        structureVersion: "s1-0000000000000000",
        current: null,
        newer: true,
      },
    ]);
  });
});

describe("a table that grows", () => {
  beforeEach(() => start());

  /** Adds `fields` to the body layout's `table`, and `tables` to it, by a draft on its version. */
  async function grow(
    token: string,
    table: string,
    fields: unknown[],
    tables: unknown[] = [],
  ): Promise<void> {
    const got = await call(core, "GET", "/v1/slots/body/schema", { token });
    const { document } = got.body as {
      document: { tables: { name: string; fields: unknown[] }[] } & Record<string, unknown>;
    };
    const r = await call(core, "POST", "/v1/drafts", {
      token,
      body: {
        document: {
          ...document,
          tables: [
            ...document.tables.map((t) =>
              t.name === table ? { ...t, fields: [...t.fields, ...fields] } : t,
            ),
            ...tables,
          ],
        },
      },
    });
    if (r.status !== 200) throw new Error(`draft: ${JSON.stringify(r.body)}`);
  }

  const spo2 = { name: "spo2", type: "integer", description: "Blood oxygen" };

  async function linkedHeartRate() {
    const { sourceAccount, token } = await wearable();
    await write(core, token, [hrOp("a", "2026-11-30T23:00:00+08:00", 61)]);
    const target = `cc1:${sourceAccount}/body/heart_rate`;
    const before = await resolved(target);
    const read = (structureVersion: string) =>
      core.linked.read({ account: "acc_ada", target, caller: USER, structureVersion, limit: 100 });
    const registered = () =>
      core.linked.tables("acc_ada", sourceAccount, USER, [
        { target, structureVersion: before.structureVersion },
      ]);
    return { sourceAccount, token, target, before, read, registered };
  }

  it("goes on reading a whole table linked before it gained an optional field, without the field, until refreshed", async () => {
    const { token, target, before, read, registered } = await linkedHeartRate();
    await grow(token, "heart_rate", [spo2]);
    await write(core, token, [
      {
        ...hrOp("b", "2026-11-30T23:01:00+08:00", 62),
        set: { ...hrOp("b", "2026-11-30T23:01:00+08:00", 62).set, spo2: 97 },
      },
    ]);
    const old = await read(before.structureVersion);
    expect(old).toMatchObject({ ok: true, total: 2 });
    expect(old.ok && old.rows.map((r) => Object.keys(r))).toEqual([
      ["record_id", "measured_at", "bpm", "app"],
      ["record_id", "measured_at", "bpm", "app"],
    ]);
    const after = await resolved(target);
    expect(after.structureVersion).not.toBe(before.structureVersion);
    expect((await registered()).registered).toEqual([
      {
        target,
        structureVersion: before.structureVersion,
        current: after.structureVersion,
        newer: true,
      },
    ]);
    const refreshed = await read(after.structureVersion);
    expect(refreshed.ok && refreshed.rows.map((r) => r["spo2"])).toEqual([null, "97"]);
    expect(await read("s1-0000000000000000")).toEqual({
      ok: false,
      code: "structure_changed",
      current: after.structureVersion,
    });
  });

  it("reads each earlier version a link was made on, after several drafts", async () => {
    const { token, target, before, read } = await linkedHeartRate();
    await grow(token, "heart_rate", [spo2]);
    const middle = await resolved(target);
    await grow(token, "heart_rate", [{ name: "source", type: "text" }]);
    await grow(token, "devices", [{ name: "firmware", type: "text" }]);
    expect(await read(before.structureVersion)).toMatchObject({ ok: true, total: 1 });
    const r = await read(middle.structureVersion);
    expect(r.ok && Object.keys(r.rows[0] ?? {})).toEqual([
      "record_id",
      "measured_at",
      "bpm",
      "app",
      "spo2",
    ]);
  });

  it("goes on reading a whole table that gained a field a linked table cannot have, and refuses resolving it whole", async () => {
    const { sourceAccount, token, target, before, read, registered } = await linkedHeartRate();
    const odd = { name: "distance", type: "quantity", unit: "furlong" };
    await grow(token, "heart_rate", [odd]);
    expect(await read(before.structureVersion)).toMatchObject({ ok: true, total: 1 });
    expect(
      await core.linked.resolve({ account: "acc_ada", target, submitter: USER }),
    ).toMatchObject({
      ok: false,
      code: "link_refused",
    });
    // A target choosing its fields still resolves.
    await resolved(`${target}?fields=bpm`);
    expect((await registered()).registered).toEqual([
      { target, structureVersion: before.structureVersion, current: null, newer: true },
    ]);
    expect(await core.linked.catalog("acc_ada", [target], USER)).toMatchObject([
      { target, ok: true, rows: 1 },
    ]);
    const channel = await core.linked.tables("acc_ada", sourceAccount, USER);
    expect(channel.tables.find((x) => x.name === "heart_rate")).toMatchObject({ linkable: false });
  });

  it("lists a table a draft added among the channel's tables, and resolves it", async () => {
    const { sourceAccount, token } = await wearable();
    await grow(
      token,
      "devices",
      [],
      [
        {
          name: "steps",
          kind: "base",
          description: "Steps a day",
          time: { type: "event", field: "day" },
          fields: [
            { name: "record_id", type: "text", required: true },
            { name: "day", type: "date", required: true },
            { name: "count", type: "integer" },
          ],
          external_key: ["record_id"],
        },
      ],
    );
    const channels = await core.linked.channels("acc_ada", USER);
    expect(channels.connected[0]?.tables).toContain("steps");
    const channel = await core.linked.tables("acc_ada", sourceAccount, USER);
    expect(channel.tables.find((x) => x.name === "steps")).toMatchObject({
      linkable: true,
      target: `cc1:${sourceAccount}/body/steps`,
    });
    await resolved(`cc1:${sourceAccount}/body/steps`);
  });
});

describe("catalog", () => {
  it("gives several tables' row counts and earliest and latest event times in one statement", async () => {
    await start();
    const { sourceAccount, token } = await wearable();
    const { sourceAccount: theirs } = await wearable("acc_bob");
    await write(core, token, [
      hrOp("a", "2026-11-30T10:00:00Z", 61),
      hrOp("b", "2026-11-30T12:00:00Z", 62),
      hrOp("c", "2026-11-29T12:00:00Z", 63),
      {
        intent: "update",
        table: "body.devices",
        external_key: { device_id: "w1" },
        set: { model: "Watch" },
      },
    ]);
    await write(core, token, [
      { intent: "revoke", table: "body.heart_rate", external_key: { record_id: "c" } },
    ]);
    const targets = [
      `cc1:${sourceAccount}/body/heart_rate`,
      `cc1:${sourceAccount}/body/devices`,
      `cc1:${sourceAccount}/body/weight?fields=kg`,
      `cc1:${sourceAccount}/body/battery`,
      `cc1:${theirs}/body/heart_rate`,
      "not a target",
    ];
    statements.length = 0;
    expect(await core.linked.catalog("acc_ada", targets, USER)).toEqual([
      {
        target: targets[0],
        ok: true,
        rows: 2,
        earliest: "2026-11-30T10:00:00.000Z",
        latest: "2026-11-30T12:00:00.000Z",
      },
      { target: targets[1], ok: true, rows: 1, earliest: null, latest: null },
      { target: targets[2], ok: true, rows: 0, earliest: null, latest: null },
      { target: targets[3], ok: false, code: "link_target_not_found" },
      { target: targets[4], ok: false, code: "link_target_not_found" },
      { target: targets[5], ok: false, code: "link_target_not_found" },
    ]);
    expect(statements).toHaveLength(1);
  });

  it("answers from what it read for 30 seconds", async () => {
    await start();
    const { sourceAccount, token } = await wearable();
    const target = `cc1:${sourceAccount}/body/heart_rate`;
    await write(core, token, [hrOp("a", "2026-11-30T10:00:00Z", 61)]);
    expect(await core.linked.catalog("acc_ada", [target], USER)).toMatchObject([{ rows: 1 }]);
    await write(core, token, [hrOp("b", "2026-11-30T11:00:00Z", 62)]);
    time.advance(29_999);
    statements.length = 0;
    expect(await core.linked.catalog("acc_ada", [target], USER)).toMatchObject([{ rows: 1 }]);
    expect(statements).toHaveLength(0);
    // Not another account's: the cache is the account's.
    expect(await core.linked.catalog("acc_bob", [target], USER)).toMatchObject([{ ok: false }]);
    time.advance(1);
    expect(await core.linked.catalog("acc_ada", [target], USER)).toMatchObject([{ rows: 2 }]);
  });

  it("reads every time with the cache off", async () => {
    await start({ catalogCacheMs: 0 });
    const { sourceAccount, token } = await wearable();
    const target = `cc1:${sourceAccount}/body/heart_rate`;
    expect(await core.linked.catalog("acc_ada", [target, target], USER)).toMatchObject([
      { rows: 0 },
      { rows: 0 },
    ]);
    await write(core, token, [hrOp("a", "2026-11-30T10:00:00Z", 61)]);
    expect(await core.linked.catalog("acc_ada", [target], USER)).toMatchObject([{ rows: 1 }]);
  });

  it("leaves out of a connection's figures the rows its read policy holds back, not the fields", async () => {
    const asked: ReadPolicyInput[] = [];
    await start({
      catalogCacheMs: 0,
      readPolicy: (input) => {
        asked.push(input);
        return {
          withhold: [
            { from: "2026-11-30T12:00:00Z", reason: "the source's terms keep these from AI" },
            { fields: ["bpm"], reason: "kept from AI" },
          ],
        };
      },
    });
    const { sourceAccount, token } = await wearable();
    await write(core, token, [
      hrOp("a", "2026-11-30T10:00:00Z", 61),
      hrOp("b", "2026-11-30T11:00:00Z", 62),
      hrOp("c", "2026-11-30T12:00:00Z", 63),
    ]);
    const target = `cc1:${sourceAccount}/body/heart_rate`;
    expect(await core.linked.catalog("acc_ada", [target], AGENT)).toEqual([
      {
        target,
        ok: true,
        rows: 2,
        earliest: "2026-11-30T10:00:00.000Z",
        latest: "2026-11-30T11:00:00.000Z",
      },
    ]);
    expect(asked[0]).toMatchObject({
      account: "acc_ada",
      caller: AGENT,
      sourceAccount,
      slot: "body",
      table: "heart_rate",
    });
    // A person's own session is not asked about and sees every row.
    asked.length = 0;
    expect(await core.linked.catalog("acc_ada", [target], USER)).toMatchObject([
      { rows: 3, latest: "2026-11-30T12:00:00.000Z" },
    ]);
    expect(asked).toHaveLength(0);
  });

  it("gives a connection nothing of a table whose rows are all held back, from the cache too", async () => {
    await start({ readPolicy: () => ({ withhold: [{ reason: "kept from AI" }] }) });
    const { sourceAccount, token } = await wearable();
    await write(core, token, [hrOp("a", "2026-11-30T10:00:00Z", 61)]);
    const target = `cc1:${sourceAccount}/body/heart_rate`;
    expect(await core.linked.catalog("acc_ada", [target], USER)).toMatchObject([{ rows: 1 }]);
    statements.length = 0;
    expect(await core.linked.catalog("acc_ada", [target], AGENT)).toEqual([
      { target, ok: true, rows: 0, earliest: null, latest: null },
    ]);
    expect(statements).toHaveLength(0);
  });

  it("refuses a call without a caller", async () => {
    await start();
    await expect(
      core.linked.catalog("acc_ada", [], undefined as unknown as LinkedCaller),
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe("capabilities", () => {
  it("lists the calls served, the target format and the read limit", async () => {
    await start();
    expect(core.linked.capabilities()).toEqual({
      interfaceVersions: [1],
      calls: ["resolve", "read", "catalog", "channels", "channel_tables"],
      targetFormat: "cc1",
      limits: { maxReadRows: 50_000 },
    });
  });
});

/** `structureVersion` of the two fields below with no time, as `main` computed it before aliases counted. */
const PINNED = "s1-ff07e10ea566dd0b";

describe("a table's structure version and its fields' aliases (decision linked-field-aliases §4.1)", () => {
  const fields = [
    { name: "record_id", type: "text", description: "id" },
    { name: "bpm", type: "integer", description: "beats" },
  ];
  const time = { type: "none" } as const;

  it("without aliases, or with [], the digest it always had; aliases moved, another", () => {
    // Pinned: the digest of a table without aliases, as before aliases counted.
    expect(structureVersion(time, fields)).toBe(PINNED);
    expect(
      structureVersion(
        time,
        fields.map((f) => ({ ...f, aliases: [] })),
      ),
    ).toBe(PINNED);
    const a = structureVersion(time, [{ ...fields[0], aliases: ["记录"] }, fields[1]] as never);
    const b = structureVersion(time, [fields[0], { ...fields[1], aliases: ["记录"] }] as never);
    expect(a).not.toBe(PINNED);
    expect(b).not.toBe(a);
    // A description is not counted.
    expect(
      structureVersion(
        time,
        fields.map((f) => ({ ...f, description: "other" })),
      ),
    ).toBe(PINNED);
  });
});
