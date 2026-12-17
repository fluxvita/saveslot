// 04-contract §1 «The encoding of values»: on HTTP a JSON number in a write's values is parsed from its original
// text, not through a double, so a decimal or an integer given as a JSON number is stored as
// written. The bodies are sent as raw text over the local socket: the HTTP entry as a client meets
// it. A string is the control; the rest of the body (`sv`) is a plain JSON number throughout.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initLocalHome, sessionFile } from "@fluxvita/saveslot-service";
import { osFileLock } from "@fluxvita/saveslot-store-pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../store-pglite/src/testing/test-backend.fixture.ts";
import { httpDriver, httpRequest } from "./http-driver.fixture.ts";
import { type RunningService, runService } from "./service.ts";

const T = 60_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-http-numbers-"));
const home = join(root, "home");
let service: RunningService | undefined;
let session = "";

const DOCUMENT = {
  slot: "ledger",
  base_version: null,
  timezone: "Asia/Shanghai",
  tables: [
    {
      name: "expenses",
      kind: "base",
      description: "one row per expense",
      time: { type: "event", field: "date" },
      fields: [
        { name: "date", type: "date", required: true, description: "the day" },
        { name: "note", type: "text", description: "what for" },
        { name: "amount", type: "decimal", description: "how much" },
        { name: "ref", type: "integer", description: "an ID" },
        { name: "cost", type: "quantity", unit: "CNY", scale: 2, description: "what it cost" },
      ],
    },
    {
      name: "accounts",
      kind: "base",
      description: "a balance over time, by account number",
      time: { type: "state", granularity: "date" },
      entity_key: ["acct"],
      fields: [
        { name: "acct", type: "integer", required: true, description: "the account number" },
        { name: "balance", type: "decimal", description: "the balance" },
      ],
    },
    {
      name: "orders",
      kind: "base",
      description: "orders from a shop, by their ID there",
      time: { type: "none" },
      external_key: ["order_id"],
      fields: [
        { name: "order_id", type: "integer", description: "its ID there" },
        { name: "total", type: "decimal", description: "the total" },
      ],
    },
  ],
};

const read = async (sql: string): Promise<unknown> =>
  (
    (await httpDriver(() => home)(session, "sql", { sql })) as {
      result: { rows: unknown[][] };
    }
  ).result.rows[0]?.[0];

/** The entity a write receipt's first op wrote. */
const entityOf = (r: { body: string }): string =>
  ((JSON.parse(r.body) as { ops: { target: { entity: string } }[] }).ops[0]?.target.entity ??
    "") as string;

/** Writes one expense whose `field` is `raw`, as it stands in the body; reads the field back. */
async function roundTrip(field: string, raw: string) {
  const note = `n${Math.random().toString(36).slice(2)}`;
  const set = `{"date":"2026-12-01","note":"${note}","${field}":${raw}}`;
  const body = `{"sv":1,"ops":[{"intent":"insert","table":"expenses","set":${set}}]}`;
  const r = await httpRequest(home, { method: "POST", path: "/v1/writes", token: session, body });
  if (r.status !== 200) return { status: r.status, value: undefined };
  return {
    status: r.status,
    value: await read(`SELECT ${field} FROM ledger.expenses WHERE note = '${note}'`),
  };
}

beforeAll(async () => {
  await initLocalHome({
    home,
    backend: testBackend(),
    lock: osFileLock,
    now: new Date().toISOString(),
  });
  session = readFileSync(sessionFile(home), "utf8").trim();
  service = await runService({ home, version: "test", signals: false, log: () => {} });
  expect(
    await httpDriver(() => home)(session, "schema_draft", { document: DOCUMENT }),
  ).toMatchObject({ result: { outcome: "applied" } });
}, T);
afterAll(async () => {
  await service?.stop();
  rmSync(root, { recursive: true, force: true });
}, T);

describe("a write's values sent over HTTP as JSON numbers keep their text", () => {
  it(
    "decimal: a string (control), and a number past what a double holds, stored as written",
    async () => {
      expect(await roundTrip("amount", '"10000000000000001"')).toEqual({
        status: 200,
        value: "10000000000000001",
      });
      expect(await roundTrip("amount", "10000000000000001")).toEqual({
        status: 200,
        value: "10000000000000001",
      });
    },
    T,
  );

  it(
    "decimal of 17 significant digits as a number: taken as written, not refused (stored as the string of the same text is)",
    async () => {
      const asString = await roundTrip("amount", '"0.12345678901234567"');
      expect(asString.status).toBe(200);
      expect(await roundTrip("amount", "0.12345678901234567")).toEqual(asString);
    },
    T,
  );

  it(
    "integer past 2^53 − 1: a string (control), and a number, stored as written, not refused",
    async () => {
      expect(await roundTrip("ref", '"9007199254740993"')).toEqual({
        status: 200,
        value: "9007199254740993",
      });
      expect(await roundTrip("ref", "9007199254740993")).toEqual({
        status: 200,
        value: "9007199254740993",
      });
    },
    T,
  );

  it(
    "quantity: its value as a number of 19 significant digits, stored as written",
    async () => {
      expect(await roundTrip("cost", '{"value":12345678901234567.89,"unit":"CNY"}')).toEqual({
        status: 200,
        value: "12345678901234567.89",
      });
    },
    T,
  );

  it(
    "a state table's entity key past 2^53 − 1 as a number: the entity made by it as written, and found by it again",
    async () => {
      const op = (balance: string, from: string) =>
        `{"intent":"update","table":"accounts","entity_key":{"acct":9007199254740993},"valid_from":"${from}","set":{"balance":${balance}}}`;
      const write = (balance: string, from: string) =>
        httpRequest(home, {
          method: "POST",
          path: "/v1/writes",
          token: session,
          body: `{"sv":1,"ops":[${op(balance, from)}]}`,
        });
      const first = await write('"10"', "2026-11-01");
      expect(first.status).toBe(200);
      expect(await read("SELECT acct FROM ledger.accounts FOR VALID_TIME AS OF '2026-11-15'")).toBe(
        "9007199254740993",
      );
      // The same key again: the same entity, not a second one.
      const again = await write('"12"', "2026-12-01");
      expect(again.status).toBe(200);
      expect(entityOf(again)).toBe(entityOf(first));
    },
    T,
  );

  it(
    "a premise naming an entity by a key past 2^53 − 1 as a number: found as written, the write taken",
    async () => {
      const note = `n${Math.random().toString(36).slice(2)}`;
      const premise = `{"table":"accounts","entity_key":{"acct":9007199254740993},"fields":["balance"]}`;
      const body = `{"sv":1,"ops":[{"intent":"insert","table":"expenses","set":{"date":"2026-12-01","note":"${note}","amount":"3"},"premises":[${premise}]}]}`;
      const r = await httpRequest(home, {
        method: "POST",
        path: "/v1/writes",
        token: session,
        body,
      });
      expect(r.status).toBe(200);
      // The entity the premise names is the one the key made above.
      const made = await httpRequest(home, {
        method: "POST",
        path: "/v1/writes",
        token: session,
        body: `{"sv":1,"ops":[{"intent":"update","table":"accounts","entity_key":{"acct":"9007199254740993"},"valid_from":"2026-12-05","set":{"balance":"13"}}]}`,
      });
      expect(r.body).toContain(entityOf(made));
    },
    T,
  );

  it(
    "an external key past 2^53 − 1 as a number: the row is keyed by it as written, and found by it again",
    async () => {
      const op = (total: string) =>
        `{"intent":"update","table":"orders","external_key":{"order_id":9007199254740993},"set":{"total":${total}}}`;
      const write = (total: string) =>
        httpRequest(home, {
          method: "POST",
          path: "/v1/writes",
          token: session,
          body: `{"sv":1,"ops":[${op(total)}]}`,
        });
      expect((await write('"10"')).status).toBe(200);
      expect(await read("SELECT order_id FROM ledger.orders")).toBe("9007199254740993");
      // The same key again: the same row, updated, not a second one.
      expect((await write('"12"')).status).toBe(200);
      expect(await read("SELECT count(*) FROM ledger.orders")).toBe("1");
      expect(await read("SELECT total FROM ledger.orders")).toBe("12");
    },
    T,
  );
});
