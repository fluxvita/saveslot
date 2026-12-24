// A JSON number in a connector's write keeps the value it was written with, as the service keeps it
// (04-contract §1 «The encoding of values»): one a double holds exactly is kept as a number, as it
// always was; any other as its decimal text. The first five cases are those of the report (#1270).

import { beforeEach, describe, expect, it } from "vitest";
import type { ConnectorCore } from "./index.ts";
import { canonical } from "./model.ts";
import { digest } from "./seal.ts";
import {
  call,
  connected,
  layoutDocument,
  newCore,
  type TestDatabase,
} from "./testing/core.fixture.ts";

let core: ConnectorCore;
let pg: TestDatabase;
let token: string;
let sourceAccount: string;

beforeEach(async () => {
  ({ core, pg } = await newCore());
  ({ token, sourceAccount } = await connected(core, "acc_ada", "inst_typed", "typed-source"));
  const r = await call(core, "POST", "/v1/drafts", {
    token,
    body: layoutDocument("kinds", [
      {
        name: "things",
        kind: "base",
        description: "Things",
        time: { type: "none" },
        fields: [
          { name: "id", type: "text", required: true, description: "ID" },
          { name: "count", type: "integer", description: "Count" },
          { name: "amount", type: "decimal", description: "Amount" },
          { name: "cost", type: "quantity", unit: "CNY", scale: 2, description: "Cost" },
          { name: "note", type: "text", description: "Note" },
        ],
        external_key: ["id"],
      },
      {
        name: "numbered",
        kind: "base",
        description: "Things the source numbers",
        time: { type: "none" },
        fields: [
          { name: "id", type: "integer", required: true, description: "ID" },
          { name: "note", type: "text", description: "Note" },
        ],
        external_key: ["id"],
      },
    ]),
  });
  expect(r.status).toBe(200);
});

/** A write whose body is raw JSON text, so its numbers reach the gateway as written. */
const rawOps = (ops: string, headers: Record<string, string> = {}) =>
  call(core, "POST", "/v1/writes", { token, headers, rawBody: `{"ops":[${ops}]}` });
const op = (id: string, set: string) =>
  `{"intent":"update","table":"kinds.things","external_key":{"id":"${id}"},"set":${set}}`;
const rawWrite = (id: string, set: string, headers?: Record<string, string>) =>
  rawOps(op(id, set), headers);

async function kept(id: string): Promise<string | undefined> {
  const { rows } = await pg.query<{ data: string }>(
    "select data::text as data from connector_core.records where record_key = $1",
    [JSON.stringify([id])],
  );
  return rows[0]?.data;
}

const outcomes = (body: Record<string, unknown>) =>
  (body["ops"] as { outcome: string }[]).map((o) => o.outcome);
const codes = (body: Record<string, unknown>) =>
  (body["error"] as { details: { field: string; code: string }[] }).details.map((d) => [
    d.field,
    d.code,
  ]);

describe("a number a double does not hold", () => {
  it("keeps a decimal of 19 significant digits as written", async () => {
    const r = await rawWrite("d1", `{"amount": 1234567890.123456789}`);
    expect(r.status).toBe(200);
    expect(await kept("d1")).toContain("1234567890.123456789");
  });

  it("keeps 10000000000000001 in a decimal field as written", async () => {
    const r = await rawWrite("d2", `{"amount": 10000000000000001}`);
    expect(r.status).toBe(200);
    expect(await kept("d2")).toContain("10000000000000001");
  });

  it("takes an integer above 2^53 written as a JSON number, as the service does", async () => {
    const r = await rawWrite("i1", `{"count": 9007199254740993}`);
    expect(r.status).toBe(200);
    expect(await kept("i1")).toContain("9007199254740993");
  });

  it("keeps a quantity's value of 19 significant digits as written", async () => {
    const r = await rawWrite("q1", `{"cost": {"value": 12345678901234567.89, "unit": "CNY"}}`);
    expect(r.status).toBe(200);
    expect(await kept("q1")).toContain("12345678901234567.89");
  });

  it("control: the same values written as strings are kept as written", async () => {
    const r = await rawWrite(
      "s1",
      `{"amount": "1234567890.123456789", "count": "9007199254740993", "cost": {"value": "12345678901234567.89", "unit": "CNY"}}`,
    );
    expect(r.status).toBe(200);
    const data = await kept("s1");
    expect(data).toContain("1234567890.123456789");
    expect(data).toContain("9007199254740993");
    expect(data).toContain("12345678901234567.89");
  });

  it("is given back by records() with every digit", async () => {
    await rawWrite("r1", `{"amount": 1234567890.123456789, "count": -9223372036854775808}`);
    const page = await core.records("acc_ada", sourceAccount, { slot: "kinds", table: "things" });
    expect(page.records.map((r) => r.fields)).toEqual([
      { id: "r1", amount: "1234567890.123456789", count: "-9223372036854775808" },
    ]);
  });

  it("is judged by its text, as the service judges it", async () => {
    const long = `1.${"0".repeat(99)}`;
    expect(long).toHaveLength(101);
    const cases: [string, string, string][] = [
      ["count", "9223372036854775808", "out_of_range"],
      ["count", "1.0000000000000000001", "type_mismatch"],
      ["count", "1e-999999999", "type_mismatch"],
      ["count", `"1e-999999999"`, "type_mismatch"],
      ["amount", "1234567890123456789", "out_of_range"],
      ["amount", "1e400", "out_of_range"],
      ["amount", long, "malformed"],
      ["note", "10000000000000001", "type_mismatch"],
      ["cost", "10000000000000001", "type_mismatch"],
    ];
    for (const [field, text, code] of cases) {
      const r = await rawWrite("x", `{"${field}": ${text}}`);
      expect([text, r.status, codes(r.body)]).toEqual([text, 422, [[field, code]]]);
    }
  });

  it("where an object belongs, is refused and not read as one", async () => {
    const n = "10000000000000001";
    for (const ops of [
      n,
      op("x", n),
      `{"intent":"update","table":"kinds.things","external_key":${n},"set":{}}`,
    ]) {
      const r = await rawOps(ops);
      expect([ops, r.status, (r.body["error"] as { code: string }).code]).toEqual([
        ops,
        400,
        "invalid_argument",
      ]);
    }
  });

  it("in a source key, names a record of its own, the one its text names", async () => {
    const numbered = (id: string, note: string) =>
      `{"intent":"update","table":"kinds.numbered","external_key":{"id":${id}},"set":{"note":"${note}"}}`;
    const r = await rawOps(
      [
        numbered("9007199254740992", "a"),
        numbered("9007199254740993", "b"),
        numbered(`"9007199254740993"`, "b"),
      ].join(","),
    );
    expect(r.status).toBe(200);
    expect(outcomes(r.body)).toEqual(["created", "created", "unchanged"]);
  });
});

describe("a number a double holds", () => {
  // What earlier versions kept and digested: a record they kept, reported again, is unchanged.
  it("is kept as it always was, however it is written", async () => {
    const cases: [string, number][] = [
      ["420", 420],
      ["12.50", 12.5],
      ["1e2", 100],
      ["0.1", 0.1],
      ["-0", 0],
      ["0.30000000000000004", 0.30000000000000004],
      ["10000000000000000", 1e16],
    ];
    for (const [i, [text, value]] of cases.entries()) {
      const id = `n${i}`;
      expect((await rawWrite(id, `{"amount": ${text}}`)).status).toBe(200);
      const { rows } = await pg.query<{ data: Record<string, unknown>; digest: string }>(
        "select data, digest from connector_core.records where record_key = $1",
        [JSON.stringify([id])],
      );
      expect([text, rows[0]]).toEqual([
        text,
        { data: { id, amount: value }, digest: digest(canonical({ id, amount: value })) },
      ]);
    }
  });

  it("above 2^53 is taken in an integer field too, as the service takes it", async () => {
    expect((await rawWrite("p", `{"count": 18014398509481984}`)).status).toBe(200);
    expect(await kept("p")).toContain("18014398509481984");
  });
});

describe("the same record, and the same request, once numbers keep their text", () => {
  it("a record kept with its value changed by an earlier version is put right when reported again", async () => {
    await rawWrite("old", `{"amount": 1234567890.1234567}`);
    const again = await rawWrite("old", `{"amount": 1234567890.123456789}`);
    expect(outcomes(again.body)).toEqual(["updated"]);
    expect(await kept("old")).toContain("1234567890.123456789");
    const same = await rawWrite("old", `{"amount": 1234567890.123456789}`);
    expect(outcomes(same.body)).toEqual(["unchanged"]);
  });

  it("an idempotency key tells two numbers apart that one double stands for", async () => {
    const key = { "idempotency-key": "k1" };
    const first = await rawWrite("k", `{"amount": 10000000000000001}`, key);
    expect(first.status).toBe(200);
    const replay = await rawWrite("k", `{"amount": 10000000000000001}`, key);
    expect(replay.body).toEqual({ ...first.body, replayed: true });
    const other = await rawWrite("k", `{"amount": 10000000000000000}`, key);
    expect(other).toMatchObject({
      status: 400,
      body: { error: { reason: "idempotency_key_reuse" } },
    });
  });
});
