// Calls sent without the tool's schema in view, against a running service (05-surfaces §2
// «Forms written without the schema in view», §7 `invalid_argument`): a host that defers its tools has the model call
// one by its name before loading its schema. The forms models send are read as the schema has them:
// the statement under `query`, a table named by `slot` and `table` apart, or by `slot` alone. A
// bare table name two slots have stays refused, listing both. The write tools record_undo and
// record_upsert read `slot` and `table` apart too, but never `slot` alone, which is refused as a
// missing table with the slot's tables named. A refused argument comes with a whole call of the
// tool that works.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initLocalHome, sessionFile } from "@fluxvita/saveslot-service";
import { osFileLock } from "@fluxvita/saveslot-store-pglite";
import type { Client } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../store-pglite/src/testing/test-backend.fixture.ts";
import { LEDGER } from "./contract-suite.fixture.ts";
import { httpDriver } from "./http-driver.fixture.ts";
import { mcpClient, observer, textOnly } from "./mcp-driver.fixture.ts";
import { type RunningService, runService } from "./service.ts";

const T = 60_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-mcp-schemaless-"));
const home = join(root, "home");
const obs = observer();
let service: RunningService | undefined;
let client: Client | undefined;

/** A second slot with a table of the ledger's name, and one of its own. */
const TRIP = {
  ...LEDGER,
  slot: "trip",
  tables: [
    { ...LEDGER.tables[0], description: "one row per trip expense" },
    { ...LEDGER.tables[0], name: "stops", description: "one row per stop" },
  ],
};

beforeAll(async () => {
  await initLocalHome({
    home,
    backend: testBackend(),
    lock: osFileLock,
    now: new Date().toISOString(),
  });
  const session = readFileSync(sessionFile(home), "utf8").trim();
  service = await runService({
    home,
    version: "t",
    signals: false,
    log: () => {},
    onToolResult: obs.onToolResult,
  });
  const http = httpDriver(() => home);
  for (const document of [LEDGER, TRIP]) {
    expect(await http(session, "schema_draft", { document })).toMatchObject({
      result: { outcome: "applied" },
    });
  }
  client = await mcpClient(home, session, "legacy");
}, T);

afterAll(async () => {
  await client?.close();
  await service?.stop();
  rmSync(root, { recursive: true, force: true });
}, T);

/** A tool called with `args`: whether it was refused, its text, and the result the service gave. */
async function call(name: string, args: Record<string, unknown>) {
  if (client === undefined) throw new Error("no client");
  const r = (await client.callTool({ name, arguments: args })) as Record<string, unknown>;
  return { isError: r["isError"] === true, text: textOnly(r), result: obs.last() };
}

describe("read as the schema has them", () => {
  it("record_sql: the statement under query", async () => {
    const r = await call("record_sql", { query: "SELECT count(*) AS n FROM stops" });
    expect(r.isError).toBe(false);
    expect(r.result).toMatchObject({ columns: [{ name: "n" }], rows: [["0"]] });
  });

  it.each(["record_read", "history_changes"])(
    "%s: slot and table apart, as one name",
    async (name) => {
      const r = await call(name, {
        slot: "trip",
        table: "expenses",
        ...(name === "history_changes" ? { since: "#0" } : {}),
      });
      expect(r.isError).toBe(false);
      expect(JSON.stringify(r.result)).toContain("trip");
    },
  );

  it("record_read: a table name in slot, bare when only one slot has it", async () => {
    for (const slot of ["stops", "trip.stops", "ledger.expenses"]) {
      const r = await call("record_read", { slot });
      expect({ slot, isError: r.isError }).toEqual({ slot, isError: false });
    }
  });
});

describe("refused, with what makes it work", () => {
  it("a bare name two slots have: refused, both listed, nothing guessed", async () => {
    for (const args of [{ table: "expenses" }, { slot: "expenses" }]) {
      const r = await call("record_read", args);
      expect(r.isError).toBe(true);
      expect(r.result).toMatchObject({
        error: { code: "invalid_argument", reason: "ambiguous_table" },
      });
      expect(
        ((r.result["error"] as Record<string, unknown>)["candidates"] as string[]).sort(),
      ).toEqual(["ledger.expenses", "trip.expenses"]);
      expect(r.text).toContain("ledger.expenses");
      expect(r.text).toContain("trip.expenses");
    }
  });

  it("two slots named apart: refused, not read as either", async () => {
    const r = await call("record_read", { slot: "ledger", table: "trip.stops" });
    expect(r.isError).toBe(true);
    expect(r.result).toMatchObject({ error: { code: "invalid_argument", param: "slot" } });
  });

  it.each([
    [
      "record_sql",
      { statement: "SELECT 1 AS n" },
      "statement",
      { sql: "SELECT count(*) AS n FROM expenses" },
    ],
    [
      "record_sql",
      { sql: "SELECT count(*) AS n FROM stops", params: [{ v: 1 }] },
      "params/0",
      undefined,
    ],
    ["record_sql", {}, "sql", { sql: "SELECT count(*) AS n FROM expenses" }],
    ["record_read", { name: "stops" }, "name", { table: "ledger.expenses" }],
    ["slot_list", { slot: 7 }, "slot", { slot: "ledger" }],
    // A parameter the tool requires, checked for every tool: pending_show without id is not the
    // list pending without id gives, and source_get without id is not run.
    ["pending_show", {}, "id", undefined],
    ["source_get", {}, "id", undefined],
  ] as const)(
    "%s %j: refused at %s, with a whole call that works",
    async (name, args, param, example) => {
      const r = await call(name, args);
      expect(r.isError).toBe(true);
      const error = r.result["error"] as Record<string, unknown>;
      expect(error).toMatchObject({ code: "invalid_argument", param });
      expect(["malformed", "missing"]).toContain(error["reason"]);
      const shown = error["example"] as Record<string, unknown>;
      if (example !== undefined) expect(shown).toEqual(example);
      // The parameter refused is in the example, when one of the tool's has it.
      if (param === "params/0") expect(shown).toHaveProperty("params");
      expect(r.text).toContain(`Example: `);
      expect(r.text).toContain(JSON.stringify(shown));
    },
  );
});

describe("the write tools: slot and table apart, never slot alone (05 §2)", () => {
  it.each([
    ["record_undo", { undo: 999_999 }],
    ["record_upsert", { records: [{ key: { id: "k-1" }, set: {} }] }],
  ] as const)("%s: slot and a bare table are one name", async (name, rest) => {
    const r = await call(name, { slot: "trip", table: "stops", ...rest });
    // Refused for what the call writes, not for how it named the table.
    const error = r.result["error"] as Record<string, unknown>;
    expect(error["param"]).not.toBe("slot");
    expect(error["param"]).not.toBe("table");
    expect(error["code"]).not.toBe("unknown_table");
  });

  it.each(["record_undo", "record_upsert"])(
    "%s: slot alone is a missing table, the slot's tables named",
    async (name) => {
      for (const slot of ["trip", "Trip"]) {
        const r = await call(name, { slot, undo: 1, records: [] });
        expect(r.isError).toBe(true);
        expect(r.result).toMatchObject({
          error: { code: "invalid_argument", reason: "missing", param: "table" },
        });
        expect(r.text).toContain("The slot's tables: trip.expenses, trip.stops.");
      }
      // A slot this connection does not see: refused alike, no tables named.
      const r = await call(name, { slot: "nowhere", undo: 1, records: [] });
      expect(r.result).toMatchObject({
        error: { code: "invalid_argument", reason: "missing", param: "table" },
      });
      expect(r.text).not.toContain("The slot's tables");
    },
  );

  it.each(["record_undo", "record_upsert"])("%s: two slots named: refused", async (name) => {
    const r = await call(name, { slot: "ledger", table: "trip.stops", undo: 1, records: [] });
    expect(r.isError).toBe(true);
    expect(r.result).toMatchObject({ error: { code: "invalid_argument", param: "slot" } });
  });
});
