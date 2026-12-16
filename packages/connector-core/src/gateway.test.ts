// The gateway as a connector calls it over HTTP: the four operations of the service the connector
// SDKs use, in the service's shapes, and what each refuses.

import { beforeEach, describe, expect, it } from "vitest";
import type { ConnectorCore } from "./index.ts";
import { sealer } from "./seal.ts";
import {
  type Clock,
  call,
  clock,
  connected,
  KEY,
  layoutDocument,
  newCore,
  nightOp,
  revokeOp,
  sleepTable,
  type TestDatabase,
  write,
} from "./testing/core.fixture.ts";

let core: ConnectorCore;
let pg: TestDatabase;
let time: Clock;
let token: string;

beforeEach(async () => {
  time = clock();
  ({ core, pg } = await newCore({ now: () => time.now }));
  ({ token } = await connected(core));
});

const draft = (body: unknown) => call(core, "POST", "/v1/drafts", { token, body });
const writes = (body: unknown, headers: Record<string, string> = {}) =>
  call(core, "POST", "/v1/writes", { token, body, headers });

/** The seq of each record kept, by its source key. */
async function seqs(): Promise<Record<string, number>> {
  const { rows } = await pg.query<{ record_key: string; seq: string }>(
    "select record_key, seq::text as seq from connector_core.records order by record_key",
  );
  return Object.fromEntries(rows.map((r) => [r.record_key, Number(r.seq)]));
}

/** A record as kept. */
async function opened(id: string, slot = "health", table = "sleep") {
  const key = JSON.stringify([id.normalize("NFC")]);
  const { rows } = await pg.query<{
    data: Record<string, unknown> | null;
    event_at: Date | null;
    deleted: boolean;
  }>(
    "select data, event_at, deleted from connector_core.records where slot = $1 and table_name = $2 and record_key = $3",
    [slot, table, key],
  );
  const row = rows[0];
  if (!row) return undefined;
  // What the source deleted keeps no data, and no event time.
  if (row.deleted) {
    if (row.data !== null || row.event_at !== null) {
      throw new Error(`a deleted record keeps data: ${JSON.stringify(row)}`);
    }
    return { data: {} as Record<string, unknown>, deleted: true };
  }
  return { data: row.data ?? {}, deleted: row.deleted };
}

describe("the routes", () => {
  it("answer under whatever prefix the host mounts them at", async () => {
    for (const prefix of ["", "/connector", "/a/b/c"]) {
      const r = await core.handle(
        new Request(`http://host.local${prefix}/v1/slots/health`, {
          headers: { authorization: `Bearer ${token}` },
        }),
      );
      expect(r.status, prefix).toBe(200);
    }
  });

  it("answer 404 to an operation that is not one of the four", async () => {
    for (const [method, path] of [
      ["GET", "/v1/query"],
      ["POST", "/v1/slots/health"],
      ["DELETE", "/v1/slots/health"],
      ["GET", "/v1/writes"],
      ["GET", "/v1/drafts"],
      ["POST", "/v1/connections"],
      ["GET", "/v1/slots/health/tables/sleep"],
      ["GET", "/v2/slots/health"],
      ["GET", "/v1/slots/"],
    ] as const) {
      const r = await call(core, method, path, { token });
      expect(r, `${method} ${path}`).toMatchObject({
        status: 404,
        body: { error: { code: "not_found", reason: "route" } },
      });
    }
  });

  it("answer a slot name that is not valid percent-encoding as a refusal, not an exception", async () => {
    const r = await call(core, "GET", "/v1/slots/%E0%A4%A", { token });
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ error: { code: "invalid_argument" } });
  });

  it("refuse a body that is not a JSON object", async () => {
    for (const rawBody of ["", "not json", "[]", "42", "null", '"text"']) {
      for (const path of ["/v1/drafts", "/v1/writes"]) {
        const r = await call(core, "POST", path, { token, rawBody });
        expect(r, `${path} ${rawBody}`).toMatchObject({
          status: 400,
          body: { error: { code: "invalid_argument", reason: "malformed" } },
        });
      }
    }
  });
});

describe("reading a slot", () => {
  it("is 404 before the connector declared it, and its layout after", async () => {
    const { token: other } = await core.connect({
      account: "acc_ada",
      source: "mailbox",
      installation: "inst_mail",
      label: "Mail",
    });
    expect(await call(core, "GET", "/v1/slots/mail", { token: other })).toEqual({
      status: 404,
      body: { error: { code: "not_found", message: "no slot mail", reason: "slot" } },
    });
    expect((await call(core, "GET", "/v1/slots/mail/tables", { token: other })).body).toMatchObject(
      { error: { code: "not_found", reason: "slot" } },
    );

    const receipt = await call(core, "POST", "/v1/drafts", {
      token: other,
      body: layoutDocument("mail", [sleepTable("messages"), sleepTable("threads")]),
    });
    expect(receipt.status).toBe(200);
    expect(receipt.body).toMatchObject({
      slot: "mail",
      outcome: "applied",
      sv: 1,
      target_sv: 1,
    });
    expect(receipt.body["draft"]).toMatch(/^dr_/);
    const sa = (await core.connections("acc_ada")).find((c) => c.installation === "inst_mail");
    expect(await call(core, "GET", "/v1/slots/mail", { token: other })).toEqual({
      status: 200,
      body: {
        slots: [
          {
            slot: "mail",
            slot_id: `${sa?.sourceAccount}:mail`,
            sv: 1,
            timezone: "Asia/Shanghai",
            tables: [
              { table: "messages", kind: "base" },
              { table: "threads", kind: "base" },
            ],
          },
        ],
      },
    });
  });

  it("finds the slot whatever the case of its name, and gives the name it was made with", async () => {
    const r = await call(core, "GET", "/v1/slots/HEALTH", { token });
    expect(r.status).toBe(200);
    expect((r.body["slots"] as { slot: string }[])[0]?.slot).toBe("health");
  });

  it("does not show another source account's layouts", async () => {
    const { token: mail } = await core.connect({
      account: "acc_ada",
      source: "mailbox",
      installation: "inst_mail",
      label: "Mail",
    });
    expect((await call(core, "GET", "/v1/slots/health", { token: mail })).status).toBe(404);
    const { token: bo } = await core.connect({
      account: "acc_bo",
      source: "health-connect",
      installation: "inst_pixel",
      label: "Pixel",
    });
    expect((await call(core, "GET", "/v1/slots/health", { token: bo })).status).toBe(404);
  });
});

describe("reading a slot's tables", () => {
  beforeEach(async () => {
    const { token: mail } = await core.connect({
      account: "acc_ada",
      source: "mailbox",
      installation: "inst_mail",
      label: "Mail",
    });
    token = mail;
    expect(
      (await draft(layoutDocument("mail", [sleepTable("messages"), sleepTable("threads")]))).status,
    ).toBe(200);
  });

  it("gives every table without a filter, in the service's shape", async () => {
    const r = await call(core, "GET", "/v1/slots/mail/tables", { token });
    expect(r.status).toBe(200);
    const tables = r.body["tables"] as Record<string, unknown>[];
    expect(tables.map((t) => t["table"])).toEqual(["messages", "threads"]);
    expect(tables[0]).toEqual({
      slot: "mail",
      table: "messages",
      sv: 1,
      kind: "base",
      fields: sleepTable().fields,
      external_key: ["record_id"],
    });
  });

  it("gives the tables a filter names, whatever their case", async () => {
    const one = await call(core, "GET", "/v1/slots/mail/tables?tables=THREADS", { token });
    expect((one.body["tables"] as { table: string }[]).map((t) => t.table)).toEqual(["threads"]);
    const both = await call(core, "GET", "/v1/slots/Mail/tables?tables=threads,Messages,nope", {
      token,
    });
    expect((both.body["tables"] as { table: string }[]).map((t) => t.table)).toEqual([
      "messages",
      "threads",
    ]);
    const none = await call(core, "GET", "/v1/slots/mail/tables?tables=nope", { token });
    expect(none).toEqual({ status: 200, body: { tables: [] } });
  });
});

describe("a draft", () => {
  beforeEach(async () => {
    const { token: mail } = await core.connect({
      account: "acc_ada",
      source: "mailbox",
      installation: "inst_mail",
      label: "Mail",
    });
    token = mail;
  });

  const malformed = (param: string) => ({
    status: 400,
    body: { error: { code: "invalid_argument", param } },
  });

  it("needs a document", async () => {
    expect(await draft({})).toMatchObject({
      status: 400,
      body: { error: { code: "invalid_argument", param: "document" } },
    });
    expect(await draft({ document: [] })).toMatchObject({ status: 400 });
  });

  it("needs a slot name", async () => {
    for (const slot of [
      undefined,
      "",
      7,
      "1mail",
      "mail-box",
      "mail.box",
      "a".repeat(64),
      "邮件",
    ]) {
      expect(await draft(layoutDocument("x", undefined, { slot })), String(slot)).toMatchObject(
        malformed("document/slot"),
      );
    }
  });

  it("needs a time zone", async () => {
    for (const timezone of [undefined, "", 8]) {
      expect(await draft(layoutDocument("mail", undefined, { timezone }))).toMatchObject(
        malformed("document/timezone"),
      );
    }
  });

  it("needs at least one table", async () => {
    expect(await draft(layoutDocument("mail", []))).toMatchObject(malformed("document/tables"));
    expect(await draft(layoutDocument("mail", undefined, { tables: "sleep" }))).toMatchObject(
      malformed("document/tables"),
    );
  });

  it("refuses a table name used twice, whatever its case", async () => {
    expect(await draft(layoutDocument("mail", [sleepTable("a"), sleepTable("A")]))).toMatchObject(
      malformed("document/tables/1/name"),
    );
  });

  it("refuses a table that is not well formed", async () => {
    const t = sleepTable("messages");
    const cases: [unknown, string][] = [
      ["messages", "document/tables/0"],
      [{ ...t, name: "bad name" }, "document/tables/0/name"],
      [{ ...t, name: undefined }, "document/tables/0/name"],
      [{ ...t, kind: "derived" }, "document/tables/0/kind"],
      [{ ...t, kind: undefined }, "document/tables/0/kind"],
      [{ ...t, time: undefined }, "document/tables/0/time"],
      [{ ...t, time: { field: "started_at" } }, "document/tables/0/time"],
      [{ ...t, fields: [] }, "document/tables/0/fields"],
      [{ ...t, fields: undefined }, "document/tables/0/fields"],
      [{ ...t, fields: [{ name: "a" }] }, "document/tables/0/fields/0"],
      [{ ...t, fields: [{ type: "text" }] }, "document/tables/0/fields/0"],
      [{ ...t, fields: [{ name: "a b", type: "text" }] }, "document/tables/0/fields/0"],
      [{ ...t, fields: ["a"] }, "document/tables/0/fields/0"],
    ];
    for (const [table, param] of cases) {
      expect(await draft(layoutDocument("mail", [table])), param).toMatchObject(malformed(param));
    }
  });

  it("takes a field's aliases under a schema field's rules, and refuses one that breaks them when the table is declared", async () => {
    const t = sleepTable("messages");
    const withAliases = (aliases: unknown) => ({
      ...t,
      fields: t.fields.map((f, i) => (i === 0 ? { ...f, aliases } : f)),
    });
    for (const aliases of [
      ["睡眠记录", "Record"],
      [],
      Array.from({ length: 8 }, (_, i) => `a${i}`),
    ]) {
      expect(
        await draft(layoutDocument("mail", [withAliases(aliases)])),
        JSON.stringify(aliases),
      ).not.toMatchObject(malformed("document/tables/0/fields/0/aliases"));
    }
    for (const aliases of [
      Array.from({ length: 9 }, (_, i) => `a${i}`),
      [""],
      ["a\u0007b"],
      [" a"],
      ["Same", "same"],
      [t.fields[1]?.name.toUpperCase()],
      ["x".repeat(65)],
      ["e\u0301"],
      ["<untrusted-data-1>"],
      [3],
      "a",
    ]) {
      expect(
        await draft(layoutDocument("mail", [withAliases(aliases)])),
        JSON.stringify(aliases),
      ).toMatchObject(malformed("document/tables/0/fields/0/aliases"));
    }
  });

  it("refuses a table without a source key of its own fields", async () => {
    const t = sleepTable("messages");
    for (const external_key of [undefined, [], ["nope"], ["record_id", "nope"], [1], "record_id"]) {
      expect(
        await draft(layoutDocument("mail", [{ ...t, external_key }])),
        JSON.stringify(external_key),
      ).toMatchObject({
        status: 422,
        body: {
          error: {
            code: "validation_failed",
            reason: "external_key_required",
            param: "document/tables/0/external_key",
          },
        },
      });
    }
  });

  it("takes a source key of several fields", async () => {
    const t = { ...sleepTable("messages"), external_key: ["record_id", "app"] };
    expect((await draft(layoutDocument("mail", [t]))).status).toBe(200);
  });

  it("takes a base version of none, or of a layout made: not one of another form", async () => {
    for (const base_version of ["1", 0, 1.5, undefined]) {
      expect(await draft(layoutDocument("mail", undefined, { base_version }))).toMatchObject({
        status: 400,
        body: { error: { code: "invalid_argument", param: "document/base_version" } },
      });
    }
    expect(await draft(layoutDocument("mail", undefined, { base_version: 1 }))).toMatchObject({
      status: 404,
      body: { error: { code: "not_found", reason: "slot" } },
    });
  });

  it("cannot make a slot a second time, and keeps the first", async () => {
    expect((await draft(layoutDocument("mail", [sleepTable("messages")]))).status).toBe(200);
    expect(await draft(layoutDocument("mail", [sleepTable("threads")]))).toMatchObject({
      status: 501,
      body: { error: { code: "not_in_this_version", reason: "layout_change" } },
    });
    const tables = await call(core, "GET", "/v1/slots/mail/tables", { token });
    expect((tables.body["tables"] as { table: string }[]).map((t) => t.table)).toEqual([
      "messages",
    ]);
  });

  it("compares slot names whatever their case", async () => {
    expect((await draft(layoutDocument("mail", [sleepTable("messages")]))).status).toBe(200);
    expect(await draft(layoutDocument("MAIL", [sleepTable("threads")]))).toMatchObject({
      status: 501,
      body: { error: { code: "not_in_this_version" } },
    });
    const { rows } = await pg.query("select slot from connector_core.layouts");
    expect(rows).toHaveLength(2); // health, and mail once
  });

  it("makes nothing when it is refused", async () => {
    await draft(
      layoutDocument("mail", [sleepTable("messages"), { ...sleepTable("x"), kind: "y" }]),
    );
    expect((await call(core, "GET", "/v1/slots/mail", { token })).status).toBe(404);
  });
});

describe("a write", () => {
  it("needs at least one op", async () => {
    for (const body of [{}, { ops: [] }, { ops: "n1" }, { ops: {} }]) {
      expect(await writes(body), JSON.stringify(body)).toMatchObject({
        status: 400,
        body: { error: { code: "invalid_argument", param: "ops" } },
      });
    }
  });

  it("takes at most 500 ops", async () => {
    const ops = Array.from({ length: 500 }, (_, i) => nightOp(`n${i}`));
    expect((await writes({ ops })).status).toBe(200);
    expect(await writes({ ops: [...ops, nightOp("n500")] })).toMatchObject({
      status: 413,
      body: { error: { code: "too_large", reason: "ops" } },
    });
  });

  it("refuses an op that is not an object", async () => {
    expect(await writes({ ops: [nightOp("n1"), "n2"] })).toMatchObject({
      status: 400,
      body: { error: { code: "invalid_argument", param: "ops/1" } },
    });
  });

  it("refuses a table the connector did not declare", async () => {
    for (const table of ["health.nope", "nope", "other.sleep", 7, undefined]) {
      expect(await writes({ ops: [{ ...nightOp("n1"), table }] }), String(table)).toMatchObject({
        status: 404,
        body: { error: { code: "unknown_table", param: "ops/0/table", op: 0 } },
      });
    }
  });

  it("finds a table by slot.table or by its name alone, whatever the case", async () => {
    for (const table of ["health.sleep", "sleep", "HEALTH.Sleep", "SLEEP"]) {
      expect((await writes({ ops: [{ ...nightOp("n1"), table }] })).status, table).toBe(200);
    }
    expect(Object.keys(await seqs())).toEqual(['["n1"]']);
  });

  it("needs slot.table when two layouts of the source account have the table", async () => {
    expect((await draft(layoutDocument("archive", [sleepTable()]))).status).toBe(200);
    expect(await writes({ ops: [nightOp("n1", {}, "sleep")] })).toMatchObject({
      status: 404,
      body: { error: { code: "unknown_table" } },
    });
    await write(core, token, [nightOp("n1", {}, "health.sleep")]);
    await write(core, token, [nightOp("n1", { minutes: 1 }, "archive.sleep")]);
    expect((await opened("n1", "health"))?.data["minutes"]).toBe(420);
    expect((await opened("n1", "archive"))?.data["minutes"]).toBe(1);
  });

  it("needs the table's source key, all of it and only it, with values", async () => {
    const cases: [unknown, string][] = [
      [undefined, "ops/0/external_key"],
      [null, "ops/0/external_key"],
      ["n1", "ops/0/external_key"],
      [{}, "ops/0/external_key"],
      [{ record_id: "n1", app: "x" }, "ops/0/external_key"],
      [{ id: "n1" }, "ops/0/external_key"],
      [{ record_id: null }, "ops/0/external_key/record_id"],
    ];
    for (const [external_key, param] of cases) {
      for (const op of [nightOp("n1"), revokeOp("n1")]) {
        expect(
          await writes({ ops: [{ ...op, external_key }] }),
          `${op.intent} ${JSON.stringify(external_key)}`,
        ).toMatchObject({ status: 400, body: { error: { code: "invalid_argument", param } } });
      }
    }
  });

  it("refuses a field the table does not have", async () => {
    expect(await writes({ ops: [nightOp("n1", { steps: 4000 })] })).toMatchObject({
      status: 422,
      body: {
        error: {
          code: "validation_failed",
          reason: "unknown_field",
          param: "ops/0/set/steps",
          op: 0,
        },
      },
    });
  });

  it("refuses an op without fields to write", async () => {
    for (const set of [undefined, null, "x", [1]]) {
      expect(await writes({ ops: [{ ...nightOp("n1"), set }] }), JSON.stringify(set)).toMatchObject(
        { status: 400, body: { error: { param: "ops/0/set" } } },
      );
    }
  });

  it("takes update and revoke only", async () => {
    for (const intent of ["create", "delete", "UPDATE", undefined, 1]) {
      expect(await writes({ ops: [{ ...nightOp("n1"), intent }] }), String(intent)).toMatchObject({
        status: 400,
        body: { error: { code: "invalid_argument", reason: "intent", param: "ops/0/intent" } },
      });
    }
  });

  it("keeps nothing of a write one of whose ops is refused", async () => {
    expect(await writes({ ops: [nightOp("n1"), nightOp("n2", { steps: 1 })] })).toMatchObject({
      status: 422,
    });
    expect(await seqs()).toEqual({});
    expect((await core.sources("acc_ada"))[0]?.records).toBe(0);
  });

  it("counts what was created, updated and unchanged, and says how each op ended", async () => {
    expect(await write(core, token, [nightOp("n1"), nightOp("n2")])).toMatchObject({
      status: "saved",
      sv: 1,
      ops: [
        { op_index: 0, outcome: "created" },
        { op_index: 1, outcome: "created" },
      ],
      derived: [],
      derived_total: 0,
      pending: [],
      superseded: [],
      external_key_summary: {
        created: 2,
        updated: 0,
        unchanged: 0,
        pending: 0,
        skipped: 0,
        revoked: 0,
      },
    });
    const r = await write(core, token, [
      nightOp("n1"),
      nightOp("n2", { minutes: 1 }),
      nightOp("n3"),
    ]);
    expect(r["ops"]).toEqual([
      { op_index: 0, outcome: "unchanged" },
      { op_index: 1, outcome: "updated" },
      { op_index: 2, outcome: "created" },
    ]);
    expect(r["external_key_summary"]).toMatchObject({ created: 1, updated: 1, unchanged: 1 });
  });

  it("keeps the fields a later write does not send", async () => {
    await write(core, token, [nightOp("n1", { app: "com.example.watch" })]);
    const r = await write(core, token, [
      {
        intent: "update",
        table: "health.sleep",
        external_key: { record_id: "n1" },
        set: { minutes: 1 },
      },
    ]);
    expect(r["external_key_summary"]).toMatchObject({ updated: 1 });
    expect((await opened("n1"))?.data).toEqual({
      record_id: "n1",
      started_at: "2026-11-30T23:00:00+08:00[Asia/Shanghai]",
      minutes: 1,
      app: "com.example.watch",
    });
    // Sending a field already kept, with its value, changes nothing.
    const same = await write(core, token, [
      {
        intent: "update",
        table: "sleep",
        external_key: { record_id: "n1" },
        set: { app: "com.example.watch" },
      },
    ]);
    expect(same["external_key_summary"]).toMatchObject({ unchanged: 1 });
  });

  it("keeps a null that is sent", async () => {
    await write(core, token, [nightOp("n1", { app: "com.example.watch" })]);
    await write(core, token, [nightOp("n1", { app: null })]);
    expect((await opened("n1"))?.data["app"]).toBeNull();
  });

  it("takes the same record twice in one write, in order", async () => {
    const r = await write(core, token, [
      nightOp("n1", { minutes: 1 }),
      nightOp("n1", { minutes: 2 }),
      nightOp("n1", { minutes: 2 }),
    ]);
    expect(r["ops"]).toEqual([
      { op_index: 0, outcome: "created" },
      { op_index: 1, outcome: "updated" },
      { op_index: 2, outcome: "unchanged" },
    ]);
    expect((await opened("n1"))?.data["minutes"]).toBe(2);
  });

  it("refuses a source key that is a number where the key field is text, as the service would", async () => {
    const r = await call(core, "POST", "/v1/writes", {
      token,
      body: { ops: [{ ...nightOp("x"), external_key: { record_id: 7 } }] },
    });
    expect(r.status).toBe(422);
    expect(r.body["error"]).toMatchObject({
      code: "validation_failed",
      details: [{ op: 0, table: "health.sleep", field: "record_id", code: "type_mismatch" }],
    });
    expect(await seqs()).toEqual({});
  });
});

describe("a write's values", () => {
  /** A layout of every field type, in a slot of its own; the token of a connection to it. */
  async function typed(): Promise<string> {
    const made = await connected(core, "acc_ada", "inst_typed", "typed-source");
    const r = await call(core, "POST", "/v1/drafts", {
      token: made.token,
      body: layoutDocument("kinds", [
        {
          name: "things",
          kind: "base",
          description: "Things",
          time: { type: "none" },
          fields: [
            { name: "id", type: "text", required: true, description: "ID" },
            { name: "label", type: "text", required: true, description: "Label" },
            { name: "note", type: "text", description: "Note" },
            { name: "count", type: "integer", description: "Count" },
            { name: "amount", type: "decimal", description: "Amount" },
            { name: "done", type: "boolean", description: "Done" },
            { name: "level", type: "enum", values: ["low", "high"], description: "Level" },
            { name: "day", type: "date", description: "Day" },
            { name: "at", type: "zoned_datetime", description: "At" },
            { name: "weight", type: "quantity", unit: "kg", description: "Weight" },
          ],
          external_key: ["id"],
        },
      ]),
    });
    expect(r.status).toBe(200);
    return made.token;
  }

  const thing = (set: Record<string, unknown>, id = "t1") => ({
    intent: "update",
    table: "kinds.things",
    external_key: { id },
    set: { label: "A thing", ...set },
  });

  it("are taken when they fit their fields", async () => {
    const t = await typed();
    const r = await write(core, t, [
      thing({
        note: null,
        count: "9007199254740993",
        amount: 1.25,
        done: false,
        level: "high",
        day: "2026-12-01",
        at: "2026-12-01T08:00:00+08:00[Asia/Shanghai]",
        weight: { value: "70.5", unit: "kg" },
      }),
      thing({ count: 12, amount: "1e3", at: "2026-12-01T00:00:00Z" }, "t2"),
    ]);
    expect(r["ops"]).toEqual([
      { op_index: 0, outcome: "created" },
      { op_index: 1, outcome: "created" },
    ]);
  });

  it("are refused as the service refuses them, every one in the details, and nothing is kept", async () => {
    const t = await typed();
    const before = await seqs();
    const r = await call(core, "POST", "/v1/writes", {
      token: t,
      body: {
        ops: [
          thing({
            note: 5,
            count: 1.5,
            amount: "01",
            done: "yes",
            level: "medium",
            day: "2026-02-30",
            at: "2026-12-01T08:00:00+08:00[PRC]",
            weight: { value: "70" },
          }),
          thing({ count: "9223372036854775808", note: "a\u0000b" }, "t2"),
        ],
      },
    });
    expect(r.status).toBe(422);
    const error = r.body["error"] as { code: string; details: unknown[] };
    expect(error.code).toBe("validation_failed");
    const t1 = (field: string, code: string) => ({ op: 0, table: "kinds.things", field, code });
    const t2 = (field: string, code: string) => ({ op: 1, table: "kinds.things", field, code });
    expect(error.details).toEqual([
      t1("note", "type_mismatch"),
      t1("count", "type_mismatch"),
      t1("amount", "malformed"),
      t1("done", "type_mismatch"),
      t1("level", "enum_value"),
      t1("day", "type_mismatch"),
      t1("at", "type_mismatch"),
      t1("weight", "unit_missing"),
      t2("count", "out_of_range"),
      t2("note", "type_mismatch"),
    ]);
    expect(await seqs()).toEqual(before);
  });

  it("leave a quantity's range to the service, which judges it in the field's unit", async () => {
    const t = await typed();
    // 1e19 g is 1e16 kg: the service takes it, so the gateway does not refuse it on its digits.
    const r = await write(core, t, [thing({ weight: { value: "1e19", unit: "g" } })]);
    expect(r["ops"]).toEqual([{ op_index: 0, outcome: "created" }]);
    const bad = await call(core, "POST", "/v1/writes", {
      token: t,
      body: { ops: [thing({ weight: { value: "1e", unit: "g" } }, "t2")] },
    });
    expect(bad.status).toBe(422);
    expect((bad.body["error"] as { details: unknown[] }).details).toEqual([
      { op: 0, table: "kinds.things", field: "weight", code: "malformed" },
    ]);
  });

  it("must give a new record every required field, and cannot clear one", async () => {
    const t = await typed();
    const missing = await call(core, "POST", "/v1/writes", {
      token: t,
      body: {
        ops: [
          {
            intent: "update",
            table: "kinds.things",
            external_key: { id: "t1" },
            set: { note: "x" },
          },
        ],
      },
    });
    expect(missing.status).toBe(422);
    expect((missing.body["error"] as { details: unknown[] }).details).toEqual([
      { op: 0, table: "kinds.things", field: "label", code: "required_missing" },
    ]);
    await write(core, t, [thing({})]);
    // An existing record: what is not sent keeps its value.
    await write(core, t, [
      { intent: "update", table: "kinds.things", external_key: { id: "t1" }, set: { note: "x" } },
    ]);
    const cleared = await call(core, "POST", "/v1/writes", {
      token: t,
      body: { ops: [thing({ label: null })] },
    });
    expect(cleared.status).toBe(422);
    expect((cleared.body["error"] as { details: unknown[] }).details).toEqual([
      { op: 0, table: "kinds.things", field: "label", code: "required_missing" },
    ]);
  });
});

describe("a revoke by source key", () => {
  it("marks a record there deleted, and counts one absent or already revoked as unchanged", async () => {
    await write(core, token, [nightOp("n1"), nightOp("n2")]);
    const r = await write(core, token, [revokeOp("n1"), revokeOp("n9")]);
    expect(r["ops"]).toEqual([
      { op_index: 0, outcome: "revoked" },
      { op_index: 1, outcome: "absent" },
    ]);
    expect(r["external_key_summary"]).toMatchObject({ revoked: 1, unchanged: 1, created: 0 });
    expect((await opened("n1"))?.deleted).toBe(true);
    expect((await core.sources("acc_ada"))[0]?.records).toBe(1);
    const again = await write(core, token, [revokeOp("n1")]);
    expect(again["ops"]).toEqual([{ op_index: 0, outcome: "absent" }]);
    expect(again["seq"]).toBeUndefined();
  });

  it("is undone by writing the record again, which counts it created, without its old fields", async () => {
    await write(core, token, [nightOp("n1", { app: "com.example.watch" })]);
    await write(core, token, [revokeOp("n1")]);
    const started_at = "2026-12-01T23:00:00+08:00[Asia/Shanghai]";
    const r = await write(core, token, [
      {
        intent: "update",
        table: "sleep",
        external_key: { record_id: "n1" },
        set: { started_at, minutes: 5 },
      },
    ]);
    expect(r["ops"]).toEqual([{ op_index: 0, outcome: "created" }]);
    expect(await opened("n1")).toEqual({
      data: { record_id: "n1", started_at, minutes: 5 },
      deleted: false,
    });
    expect((await core.sources("acc_ada"))[0]?.records).toBe(1);
  });

  it("does not need fields, and ignores what it is sent beyond the key", async () => {
    await write(core, token, [nightOp("n1")]);
    const r = await write(core, token, [{ ...revokeOp("n1"), set: { minutes: 9 } }]);
    expect(r["external_key_summary"]).toMatchObject({ revoked: 1 });
  });
});

describe("a layout's time zone", () => {
  it("is refused when it is not UTC or a zone name the runtime knows, as the service refuses it", async () => {
    for (const timezone of ["Mars/Olympus", "Asia/Shanghaii", "PRC", "+08:00", "utc"]) {
      const r = await draft(layoutDocument("zoned", [sleepTable()], { timezone }));
      expect(r.status, timezone).toBe(422);
      expect(r.body["error"]).toMatchObject({
        code: "validation_failed",
        details: [{ path: "timezone", code: "timezone_unknown" }],
      });
    }
    expect((await draft(layoutDocument("zoned", [sleepTable()], { timezone: "UTC" }))).status).toBe(
      200,
    );
  });
});

describe("records at rest", () => {
  it("keep no data of a record the source deleted, only its key", async () => {
    await write(core, token, [nightOp("n1", { app: "com.example.secret-watch" })]);
    await write(core, token, [revokeOp("n1")]);
    const { rows } = await pg.query<{
      data: unknown;
      event_at: unknown;
      digest: string;
      deleted: boolean;
    }>("select data, event_at, digest, deleted from connector_core.records");
    expect(rows).toEqual([{ data: null, event_at: null, digest: "", deleted: true }]);
  });

  it("are kept in the clear as JSON, with their event time beside them", async () => {
    await write(core, token, [nightOp("n1", { app: "com.example.watch" })]);
    const { rows } = await pg.query<{ data: unknown; event_at: Date | null; kind: string }>(
      "select data, event_at, jsonb_typeof(data) as kind from connector_core.records",
    );
    expect(rows).toEqual([
      {
        data: {
          record_id: "n1",
          started_at: "2026-11-30T23:00:00+08:00[Asia/Shanghai]",
          minutes: 420,
          app: "com.example.watch",
        },
        event_at: new Date("2026-11-30T15:00:00Z"),
        kind: "object",
      },
    ]);
  });

  it("move their event time with the time field, and keep it when another field changes", async () => {
    const eventAt = async () =>
      (
        await pg.query<{ event_at: Date | null }>(
          "select event_at from connector_core.records where record_key = '[\"n1\"]'",
        )
      ).rows[0]?.event_at;
    await write(core, token, [nightOp("n1")]);
    await write(core, token, [
      { ...nightOp("n1"), set: { started_at: "2026-12-01T22:30:00[Asia/Shanghai]" } },
    ]);
    expect(await eventAt()).toEqual(new Date("2026-12-01T14:30:00Z"));
    await write(core, token, [{ ...nightOp("n1"), set: { minutes: 300 } }]);
    expect(await eventAt()).toEqual(new Date("2026-12-01T14:30:00Z"));
    // Made again after the source deleted it: from what is sent.
    await write(core, token, [revokeOp("n1")]);
    await write(core, token, [nightOp("n1", { started_at: "2026-12-02T23:00:00Z" })]);
    expect(await eventAt()).toEqual(new Date("2026-12-02T23:00:00Z"));
  });

  it("refuse text the database cannot keep as JSON, in a field of a type not checked here", async () => {
    const table = {
      ...sleepTable("notes"),
      fields: [...sleepTable().fields, { name: "extra", type: "geo_point" }],
    };
    expect((await draft(layoutDocument("notes", [table]))).status).toBe(200);
    for (const extra of ["a\u0000b", { lat: "\ud800" }]) {
      const r = await writes({ ops: [nightOp("n1", { extra }, "notes.notes")] });
      expect(r.status).toBe(422);
      expect(r.body["error"]).toMatchObject({
        code: "validation_failed",
        details: [{ op: 0, table: "notes.notes", field: "extra", code: "malformed" }],
      });
    }
    expect(await seqs()).toEqual({});
    // The same field with text it can keep is taken.
    await write(core, token, [nightOp("n1", { extra: { lat: "31.2" } }, "notes.notes")]);
  });

  it("are the same record by a source key in NFC or NFD", async () => {
    const nfc = "café-夜".normalize("NFC");
    const nfd = nfc.normalize("NFD");
    expect(nfd).not.toBe(nfc);
    await write(core, token, [nightOp(nfc)]);
    const r = await write(core, token, [nightOp(nfd)]);
    expect(r["ops"]).toEqual([{ op_index: 0, outcome: "unchanged" }]);
    expect(Object.keys(await seqs())).toEqual([JSON.stringify([nfc])]);
    const revoked = await write(core, token, [revokeOp(nfd)]);
    expect(revoked["ops"]).toEqual([{ op_index: 0, outcome: "revoked" }]);
  });
});

describe("seq", () => {
  it("moves on with every change, deletions included, and not on a write that changes nothing", async () => {
    const a = await write(core, token, [nightOp("n1"), nightOp("n2")]);
    const s1 = await seqs();
    expect(s1['["n2"]']).toBeGreaterThan(s1['["n1"]'] as number);
    expect(a["seq"]).toBe(s1['["n2"]']);

    const b = await write(core, token, [nightOp("n1"), nightOp("n2")]);
    expect(b["seq"]).toBeUndefined();
    expect(await seqs()).toEqual(s1);

    const c = await write(core, token, [nightOp("n1", { minutes: 1 })]);
    const s2 = await seqs();
    expect(s2['["n1"]']).toBeGreaterThan(s1['["n2"]'] as number);
    expect(c["seq"]).toBe(s2['["n1"]']);
    expect(s2['["n2"]']).toBe(s1['["n2"]']);

    const d = await write(core, token, [revokeOp("n2")]);
    const s3 = await seqs();
    expect(s3['["n2"]']).toBeGreaterThan(s2['["n1"]'] as number);
    expect(d["seq"]).toBe(s3['["n2"]']);

    await write(core, token, [revokeOp("n2"), revokeOp("n9")]);
    expect(await seqs()).toEqual(s3);
  });
});

describe("an idempotency key", () => {
  it("replays the first receipt for the same request, and changes nothing", async () => {
    const first = await write(core, token, [nightOp("n1")], "run-1");
    // Written again meanwhile under no key, so a replay that re-applied would show.
    await write(core, token, [nightOp("n1", { minutes: 5 })]);
    const before = await seqs();
    const again = await write(core, token, [nightOp("n1")], "run-1");
    expect(again).toEqual({ ...first, replayed: true });
    expect(await seqs()).toEqual(before);
    expect((await opened("n1"))?.data["minutes"]).toBe(5);
  });

  it("replays a request whose object keys come in another order", async () => {
    await write(core, token, [nightOp("n1")], "run-1");
    const reordered = {
      table: "health.sleep",
      set: { minutes: 420, started_at: "2026-11-30T23:00:00+08:00[Asia/Shanghai]" },
      external_key: { record_id: "n1" },
      intent: "update",
    };
    expect((await write(core, token, [reordered], "run-1"))["replayed"]).toBe(true);
  });

  it("refuses the same key with another request, and keeps nothing of it", async () => {
    await write(core, token, [nightOp("n1")], "run-1");
    expect(await writes({ ops: [nightOp("n2")] }, { "idempotency-key": "run-1" })).toMatchObject({
      status: 400,
      body: {
        error: {
          code: "invalid_argument",
          reason: "idempotency_key_reuse",
          param: "Idempotency-Key",
        },
      },
    });
    expect(Object.keys(await seqs())).toEqual(['["n1"]']);
  });

  it("is kept for a receipt even when nothing changed", async () => {
    await write(core, token, [nightOp("n1")]);
    const r = await write(core, token, [nightOp("n1")], "run-2");
    expect(await write(core, token, [nightOp("n1")], "run-2")).toEqual({ ...r, replayed: true });
  });

  it("is per connection", async () => {
    const tablet = await connected(core, "acc_ada", "inst_tablet");
    await write(core, token, [nightOp("n1")], "run-1");
    const r = await write(core, tablet.token, [nightOp("n2")], "run-1");
    expect(r["replayed"]).toBeUndefined();
    expect(r["external_key_summary"]).toMatchObject({ created: 1 });
  });

  it("is forgotten after 24 hours", async () => {
    await write(core, token, [nightOp("n1")], "run-1");
    time.advance(24 * 3600_000 - 1000);
    expect((await writes({ ops: [nightOp("n2")] }, { "idempotency-key": "run-1" })).status).toBe(
      400,
    );
    time.advance(2000);
    const r = await write(core, token, [nightOp("n2")], "run-1");
    expect(r["replayed"]).toBeUndefined();
    expect(r["external_key_summary"]).toMatchObject({ created: 1 });
    // And it now stands for the new request.
    expect((await write(core, token, [nightOp("n2")], "run-1"))["replayed"]).toBe(true);
  });

  it("past 24 hours is removed by the catch-up, and the ones still fresh are kept", async () => {
    await write(core, token, [nightOp("n1")], "old");
    time.advance(23 * 3600_000);
    await write(core, token, [nightOp("n2")], "fresh");
    time.advance(2 * 3600_000);
    await core.catchUp();
    const { rows } = await pg.query<{ key: string }>("select key from connector_core.idempotency");
    expect(rows.map((r) => r.key)).toEqual(["fresh"]);
  });

  it("is not kept for a write that was refused", async () => {
    await writes({ ops: [nightOp("n1", { steps: 1 })] }, { "idempotency-key": "run-1" });
    const r = await write(core, token, [nightOp("n1")], "run-1");
    expect(r["replayed"]).toBeUndefined();
  });
});

describe("a change", () => {
  it("is told to the core after a write that changed records, and not after one that did not", async () => {
    // Watched through `behind` of a subscription made directly in the table: only the core's
    // own sync would move it, and with no service reachable it records an error instead.
    const errors: string[] = [];
    const { core: watched, pg: db } = await newCore({
      onSyncError: (id) => errors.push(id),
    });
    const c = await connected(watched);
    await db.query(
      `insert into connector_core.subscriptions (id, account, source_account_id, source_slot, source_table, fields,
         target_slot, target_table, kernel_token, created_at)
       values ('sb_1', 'acc_ada', $1, 'health', 'sleep', '["minutes"]', 'sleep', 'sleep', $2, now())`,
      [c.sourceAccount, sealer(KEY).seal("sls_fictional", "subscription:sb_1")],
    );
    await write(watched, c.token, [nightOp("n1")]);
    await watched.idle();
    expect(errors).toEqual(["sb_1"]);
    await write(watched, c.token, [nightOp("n1")]);
    await write(watched, c.token, [revokeOp("n9")]);
    await watched.idle();
    expect(errors).toEqual(["sb_1"]);
    expect((await watched.subscriptions("acc_ada"))[0]).toMatchObject({
      behind: 1,
      lastError: expect.stringContaining("no service in this test"),
    });
  });
});
