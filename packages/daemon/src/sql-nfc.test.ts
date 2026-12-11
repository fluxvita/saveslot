// Text in restricted SQL is put into NFC before it is compared, as stored text and the comparison
// values of `query` are (03-data-model/11-restricted-sql.md «Determinism» 3): a literal, a `LIKE`
// pattern, a parameter and the rule of a derived table, through the service's operations.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initLocalHome, sessionFile } from "@fluxvita/saveslot-service";
import { osFileLock } from "@fluxvita/saveslot-store-pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../store-pglite/src/testing/test-backend.fixture.ts";
import { LEDGER } from "./contract-suite.fixture.ts";
import { httpDriver } from "./http-driver.fixture.ts";
import { type RunningService, runService } from "./service.ts";

const T = 60_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-sql-nfc-"));
const home = join(root, "home");
let service: RunningService | undefined;
let session = "";

const NFD = "cafe\u0301";
const NFC = "caf\u00e9";

const DOCUMENT = {
  ...LEDGER,
  tables: [
    ...LEDGER.tables,
    ...[
      ["count_nfc", NFC],
      ["count_nfd", NFD],
    ].map(([name, text]) => ({
      name,
      kind: "derived",
      description: "how many, by day",
      rule: {
        sql: `SELECT date, count(*) AS n FROM expenses WHERE note = '${text}' GROUP BY 1`,
        time_dependency: "bucketed",
      },
      fields: [
        { name: "date", description: "the day" },
        { name: "n", description: "how many" },
      ],
    })),
  ],
};

async function rows(operation: "query" | "sql", params: Record<string, unknown>) {
  const r = (await httpDriver(() => home)(session, operation, params)) as {
    result: { rows: unknown[] };
  };
  return r.result.rows.length;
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
  await httpDriver(() => home)(session, "write", {
    sv: 1,
    ops: [{ intent: "insert", table: "expenses", set: { date: "2026-12-01", note: NFD } }],
  });
}, T);
afterAll(async () => {
  await service?.stop();
  rmSync(root, { recursive: true, force: true });
}, T);

const SELECT = "SELECT note FROM ledger.expenses WHERE";

describe("a text written as NFD, looked up with the same NFD text", () => {
  it(
    "query finds it",
    async () => {
      expect(
        await rows("query", { table: "expenses", where: [{ field: "note", op: "=", value: NFD }] }),
      ).toBe(1);
    },
    T,
  );
  it(
    "SQL with the NFC text finds it",
    async () => {
      expect(await rows("sql", { sql: `${SELECT} note = '${NFC}'` })).toBe(1);
      expect(await rows("query", { table: "count_nfc" })).toBe(1);
    },
    T,
  );
  it(
    "SQL literal, =",
    async () => {
      expect(await rows("sql", { sql: `${SELECT} note = '${NFD}'` })).toBe(1);
    },
    T,
  );
  it(
    "SQL literal, IN",
    async () => {
      expect(await rows("sql", { sql: `${SELECT} note IN ('${NFD}')` })).toBe(1);
    },
    T,
  );
  it(
    "SQL literal, LIKE",
    async () => {
      expect(await rows("sql", { sql: `${SELECT} note LIKE '%${NFD}%'` })).toBe(1);
    },
    T,
  );
  it(
    "SQL literal, <>",
    async () => {
      expect(await rows("sql", { sql: `${SELECT} note <> '${NFD}'` })).toBe(0);
    },
    T,
  );
  it(
    "SQL parameter",
    async () => {
      expect(await rows("sql", { sql: `${SELECT} note = $1`, params: [NFD] })).toBe(1);
    },
    T,
  );
  it(
    "rule of a derived table",
    async () => {
      expect(await rows("query", { table: "count_nfd" })).toBe(1);
    },
    T,
  );
});
