// A layout that grows: a draft on a layout made (`base_version` its version) adds tables and
// optional fields, and nothing else; the layout's version moves on, and what was kept before stays.

import { beforeEach, describe, expect, it } from "vitest";
import type { ConnectorCore } from "./index.ts";
import { layoutDigest, type TableDocument } from "./model.ts";
import {
  call,
  connected,
  layoutDocument,
  newCore,
  nightOp,
  sleepTable,
  type TestDatabase,
  write,
} from "./testing/core.fixture.ts";

let core: ConnectorCore;
let pg: TestDatabase;
let token: string;
let sourceAccount: string;

beforeEach(async () => {
  ({ core, pg } = await newCore());
  ({ token, sourceAccount } = await connected(core));
});

const draft = (body: unknown, as = token) => call(core, "POST", "/v1/drafts", { token: as, body });

/** The layout as a schema document, as a connector reads it to draft on. */
async function schema(slot = "health"): Promise<{
  sv: number;
  document: { base_version: number; tables: TableDocument[] } & Record<string, unknown>;
}> {
  const r = await call(core, "GET", `/v1/slots/${slot}/schema`, { token });
  expect(r.status).toBe(200);
  return r.body as never;
}

/** The layout's document with `change` made to it, as a draft. */
async function edited(
  change: (tables: TableDocument[]) => TableDocument[],
): Promise<{ document: Record<string, unknown> }> {
  const { document } = await schema();
  return { document: { ...document, tables: change(document.tables) } };
}

const heartRate = {
  ...sleepTable("heart_rate"),
  description: "A heart rate reading",
  time: { type: "event", field: "started_at" },
  fields: [
    { name: "record_id", type: "text", required: true, description: "The store's ID" },
    { name: "started_at", type: "zoned_datetime", required: true, description: "When" },
    { name: "bpm", type: "integer", required: true, description: "Beats per minute" },
  ],
} as unknown as TableDocument;

const deepMinutes = { name: "deep_minutes", type: "integer", description: "Minutes of deep sleep" };

/** `sleep` with `fields` added. */
const withFields = (tables: TableDocument[], ...fields: unknown[]) =>
  tables.map((t) =>
    t.name === "sleep" ? ({ ...t, fields: [...t.fields, ...fields] } as TableDocument) : t,
  );

describe("the layout as a schema document", () => {
  it("is the layout as declared, at version 1 when made", async () => {
    const r = await schema();
    expect(r.sv).toBe(1);
    expect(r.document).toEqual({
      slot: "health",
      base_version: 1,
      timezone: "Asia/Shanghai",
      tables: [sleepTable()],
    });
  });

  it("is 404 before the layout is made", async () => {
    expect(await call(core, "GET", "/v1/slots/mail/schema", { token })).toMatchObject({
      status: 404,
      body: { error: { code: "not_found", reason: "slot" } },
    });
  });
});

describe("adding to a layout", () => {
  it("adds a table, and moves the layout to the next version", async () => {
    const r = await draft(await edited((t) => [...t, heartRate]));
    expect(r).toMatchObject({
      status: 200,
      body: {
        outcome: "applied",
        target_sv: 2,
        sv: 2,
        changes: [
          { target: { table: "heart_rate" }, change: "add_table", class: "create", auto: true },
        ],
      },
    });
    const slot = await call(core, "GET", "/v1/slots/health", { token });
    expect(slot.body).toMatchObject({
      slots: [{ sv: 2, tables: [{ table: "heart_rate" }, { table: "sleep" }] }],
    });
    const receipt = await write(core, token, [
      {
        intent: "update",
        table: "health.heart_rate",
        external_key: { record_id: "h1" },
        set: { started_at: "2026-12-01T08:00:00+08:00", bpm: 61 },
      },
    ]);
    expect(receipt["sv"]).toBe(2);
  });

  it("adds optional fields to a table that has records: those read them as absent", async () => {
    await write(core, token, [nightOp("n1")]);
    const r = await draft(await edited((t) => withFields(t, deepMinutes)));
    expect(r).toMatchObject({
      status: 200,
      body: {
        sv: 2,
        changes: [
          {
            target: { table: "sleep", field: "deep_minutes" },
            change: "add_optional_field",
            class: "metadata",
            auto: true,
          },
        ],
      },
    });
    const tables = await call(core, "GET", "/v1/slots/health/tables?tables=sleep", { token });
    const [sleep] = tables.body["tables"] as { sv: number; fields: { name: string }[] }[];
    expect(sleep?.sv).toBe(2);
    expect(sleep?.fields).toEqual([...sleepTable().fields, deepMinutes]);
    // Old and new records, written and read.
    await write(core, token, [
      nightOp("n2", { deep_minutes: 80 }),
      nightOp("n1", { minutes: 400 }),
    ]);
    const page = await core.records("acc_ada", sourceAccount, { slot: "health", table: "sleep" });
    expect(page.records.map((x) => x.fields)).toEqual([
      expect.not.objectContaining({ deep_minutes: expect.anything() }),
      expect.objectContaining({ record_id: "n2", deep_minutes: 80 }),
    ]);
    expect(page.records[0]?.fields).toMatchObject({ record_id: "n1", minutes: 400 });
    expect(page.table.fields.map((f) => f.name)).toContain("deep_minutes");
    await write(core, token, [nightOp("n1", { deep_minutes: 30 })]);
    const again = await core.records("acc_ada", sourceAccount, { slot: "health", table: "sleep" });
    expect(again.records[0]?.fields).toMatchObject({ record_id: "n1", deep_minutes: 30 });
  });

  it("adds tables and fields in one draft, a table it does not list left as it is", async () => {
    const made = await draft(layoutDocument("mail", [sleepTable("messages")]));
    expect(made.status).toBe(200);
    const { document } = (await call(core, "GET", "/v1/slots/mail/schema", { token })).body as {
      document: { tables: TableDocument[] } & Record<string, unknown>;
    };
    // Only the new table listed: `messages` stays as it is.
    const r = await draft({ document: { ...document, tables: [sleepTable("threads")] } });
    expect(r).toMatchObject({ status: 200, body: { sv: 2 } });
    const both = await call(core, "GET", "/v1/slots/mail/tables", { token });
    expect((both.body["tables"] as { table: string }[]).map((t) => t.table)).toEqual([
      "messages",
      "threads",
    ]);
    const r2 = await draft(
      await edited((t) => [
        ...withFields(t, deepMinutes, { name: "rem", type: "integer" }),
        heartRate,
      ]),
    );
    expect(r2).toMatchObject({ status: 200, body: { sv: 2 } });
    expect((r2.body["changes"] as unknown[]).length).toBe(3);
  });

  it("keeps each version's changes and the digest of its tables", async () => {
    await draft(await edited((t) => withFields(t, deepMinutes)));
    const { rows } = await pg.query<{ sv: number; changes: unknown; digest: string }>(
      "select sv, changes, digest from connector_core.layout_changes where slot = 'health' order by sv",
    );
    expect(rows.map((r) => [r.sv, r.changes])).toEqual([
      [1, [{ target: { table: "sleep" }, change: "add_table" }]],
      [2, [{ target: { table: "sleep", field: "deep_minutes" }, change: "add_optional_field" }]],
    ]);
    const now = (await schema()).document.tables;
    expect(rows[0]?.digest).toBe(layoutDigest([sleepTable() as never]));
    expect(rows[1]?.digest).toBe(layoutDigest(now));
  });

  it("leaves the subscriptions' tables of record as they were", async () => {
    await write(core, token, [nightOp("n1")]);
    const before = await pg.query("select seq, data from connector_core.records order by seq");
    await draft(await edited((t) => [...withFields(t, deepMinutes), heartRate]));
    // Nothing kept is rewritten, and no change is made for a subscription to sync.
    expect(
      (await pg.query("select seq, data from connector_core.records order by seq")).rows,
    ).toEqual(before.rows);
  });
});

describe("what a layout made does not take", () => {
  /** A draft refused as `not_in_this_version`, the layout left as it was. */
  async function refused(body: unknown, param?: string): Promise<void> {
    const before = await schema();
    const r = await draft(body);
    expect(r, JSON.stringify(r.body)).toMatchObject({
      status: 501,
      body: {
        error: {
          code: "not_in_this_version",
          reason: "layout_change",
          ...(param === undefined ? {} : { param }),
        },
      },
    });
    expect(await schema()).toEqual(before);
  }

  it("a required field", async () => {
    await refused(
      await edited((t) => withFields(t, { ...deepMinutes, required: true })),
      "document/tables/0/fields/4/required",
    );
  });

  it("a field changed: its type, its unit, required or not, its description", async () => {
    for (const change of [
      { type: "decimal" },
      { type: "quantity", unit: "min" },
      { required: true },
      { description: "Length" },
    ]) {
      await refused(
        await edited((tables) =>
          tables.map((t) => ({
            ...t,
            fields: t.fields.map((f) => (f.name === "minutes" ? { ...f, ...change } : f)),
          })),
        ),
        "document/tables/0/fields/2",
      );
    }
  });

  it("a field left out, or renamed", async () => {
    await refused(
      await edited((tables) =>
        tables.map((t) => ({ ...t, fields: t.fields.filter((f) => f.name !== "app") })),
      ),
      "document/tables/0/fields",
    );
    await refused(
      await edited((tables) =>
        tables.map((t) => ({
          ...t,
          fields: t.fields.map((f) => (f.name === "app" ? { ...f, name: "App" } : f)),
        })),
      ),
    );
  });

  it("a table changed: its source key, its time, its description", async () => {
    for (const change of [
      { external_key: ["record_id", "app"] },
      { time: { type: "none" } },
      { description: "Sleep" },
    ]) {
      await refused(
        await edited((tables) => tables.map((t) => ({ ...t, ...change }) as TableDocument)),
        "document/tables/0",
      );
    }
  });

  it("a table or field dropped, the slot renamed or its time zone changed", async () => {
    const { document } = await schema();
    await refused({ document: { ...document, drop_tables: ["sleep"] } }, "document/drop_tables");
    await refused(
      { document: { ...document, drop_fields: [{ table: "sleep", field: "app" }] } },
      "document/drop_fields",
    );
    await refused({ document: { ...document, rename_to: "body" } }, "document/rename_to");
    await refused({ document: { ...document, timezone: "UTC" } }, "document/timezone");
    // Empty lists of what to drop are nothing dropped.
    expect(
      await draft({
        document: { ...document, drop_tables: [], drop_fields: [], tables: [heartRate] },
      }),
    ).toMatchObject({ status: 200 });
  });

  it("a draft that changes nothing", async () => {
    expect(await draft(await edited((t) => t))).toMatchObject({
      status: 400,
      body: { error: { code: "invalid_argument", reason: "no_change", param: "document" } },
    });
  });

  it("a new table without a source key, as when a layout is made", async () => {
    const { external_key: _, ...keyless } = heartRate;
    expect(await draft(await edited((t) => [...t, keyless as TableDocument]))).toMatchObject({
      status: 422,
      body: { error: { reason: "external_key_required" } },
    });
  });
});

describe("drafts on the same version", () => {
  it("are taken once: one sent again is outdated, and changes nothing", async () => {
    const body = await edited((t) => withFields(t, deepMinutes));
    expect((await draft(body)).status).toBe(200);
    expect(await draft(body)).toMatchObject({
      status: 409,
      body: { error: { code: "draft_outdated", reason: "base_version", current_sv: 2 } },
    });
    expect((await schema()).sv).toBe(2);
  });

  it("at once, from several connections: one applies, the others are outdated", async () => {
    const others = await Promise.all(
      ["inst_a", "inst_b", "inst_c"].map(async (installation) => {
        const made = await core.connect({
          account: "acc_ada",
          source: "health-connect",
          installation,
          label: installation,
        });
        return made.token;
      }),
    );
    const body = await edited((t) => [...withFields(t, deepMinutes), heartRate]);
    const replies = await Promise.all([token, ...others].map((as) => draft(body, as)));
    expect(replies.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
    const { sv, document } = await schema();
    expect(sv).toBe(2);
    expect(document.tables.map((t) => t.name)).toEqual(["heart_rate", "sleep"]);
    const { rows } = await pg.query("select sv from connector_core.layout_changes order by sv");
    expect(rows).toEqual([{ sv: 1 }, { sv: 2 }]);
  });

  it("while records are written: each write sees the layout before the draft or after it", async () => {
    const body = await edited((t) => withFields(t, deepMinutes));
    const results = await Promise.all([
      draft(body),
      ...Array.from({ length: 5 }, (_, i) =>
        call(core, "POST", "/v1/writes", { token, body: { ops: [nightOp(`w${i}`)] } }),
      ),
    ]);
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200, 200]);
    await write(core, token, [nightOp("w0", { deep_minutes: 5 })]);
  });
});

describe("an added field's aliases (decision linked-field-aliases §3.2)", () => {
  const refused = (param: string) => ({
    status: 400,
    body: { error: { code: "invalid_argument", param } },
  });

  it("are checked as when the table is declared, against all the table's names", async () => {
    const at = "document/tables/0/fields/4";
    for (const aliases of [
      Array.from({ length: 9 }, (_, i) => `a${i}`),
      ["a\u0007b"],
      ["MINUTES"],
      ["Deep", "deep"],
    ]) {
      expect(
        await draft(await edited((t) => withFields(t, { ...deepMinutes, aliases }))),
        JSON.stringify(aliases),
      ).toMatchObject(refused(`${at}/aliases`));
    }
    expect((await schema()).sv).toBe(1);
    expect(
      await draft(await edited((t) => withFields(t, { ...deepMinutes, aliases: ["深睡"] }))),
    ).toMatchObject({ status: 200 });
    expect((await schema()).sv).toBe(2);
  });

  it("a new field named as another field's alias is refused", async () => {
    await pg.query(
      `update connector_core.layout_tables
          set definition = jsonb_set(definition, '{fields,2,aliases}', '["Deep_Minutes"]')
        where name = 'sleep'`,
    );
    const r = await draft(await edited((t) => withFields(t, deepMinutes)));
    expect(r).toMatchObject(refused("document/tables/0/fields/4/name"));
  });
});
