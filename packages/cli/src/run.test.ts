// The command line (06-cli §4, §6) against a stand-in service on a home's socket: the global
// options, the forms of the output, an error's text and exit code, the usage errors. The real
// service is the entry package's tests'.

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NOT_IN_THIS_VERSION } from "@fluxvita/saveslot-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CURRENT_OPTIONS, run } from "./run.ts";
import { TEXTS } from "./texts.ts";

const TOKEN = `slt_${"A".repeat(43)}`;
const LIST = {
  level: "list",
  total: 1,
  slots: [
    {
      slot: "health",
      slot_id: "sl_8VEZWJ3J7BMKMXTV",
      sv: 1,
      timezone: "Asia/Shanghai",
      tables: [{ table: "health.runs", kind: "base", description: "runs \u202e" }],
    },
  ],
};

const root = mkdtempSync(join(tmpdir(), "saveslot-cli-"));
const home = join(root, "home");
const seen: IncomingMessage[] = [];
/** The questions the command asked, in order. */
const asked: string[] = [];
/** The bodies of the requests, in order, as JSON. */
const bodies: unknown[] = [];
let answer: (req: IncomingMessage, res: ServerResponse) => void;
let server: Server;
beforeAll(async () => {
  mkdirSync(join(home, "run"), { recursive: true, mode: 0o700 });
  server = createServer((req, res) => {
    seen.push(req);
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      bodies.push(text === "" ? undefined : JSON.parse(text));
      answer(req, res);
    });
  });
  await new Promise<void>((r) => server.listen(join(home, "run", "saveslot.sock"), r));
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  rmSync(root, { recursive: true, force: true });
});

const json = (res: ServerResponse, status: number, v: unknown) =>
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(v));

async function cli(
  argv: string[],
  o: {
    env?: Record<string, string | undefined>;
    tty?: boolean;
    answers?: string[];
    stdinIsTTY?: boolean;
  } = {},
) {
  let out = "";
  let err = "";
  const code = await run(["--home", home, ...argv], o.env ?? { SAVESLOT_TOKEN: TOKEN }, {
    out: (s) => {
      out += s;
    },
    err: (s) => {
      err += s;
    },
    stdoutIsTTY: o.tty ?? false,
    stderrIsTTY: o.tty ?? false,
    stdinIsTTY: o.stdinIsTTY ?? o.answers !== undefined,
    ask: async (prompt) => {
      asked.push(prompt);
      return o.answers?.shift();
    },
  });
  return { code, out, err };
}

describe("slot list", () => {
  it("asks the catalog with the token; not a terminal: values in one numbered boundary", async () => {
    answer = (_, res) => json(res, 200, LIST);
    seen.length = 0;
    const r = await cli(["slot", "list", "--limit", "20"]);
    expect(r.code).toBe(0);
    expect(seen[0]?.headers["authorization"]).toBe(`Bearer ${TOKEN}`);
    expect(seen[0]?.url).toBe("/v1/slots?limit=20");
    const n = /<untrusted-data-([0-9a-f]{16})>/.exec(r.out)?.[1] as string;
    expect(r.out).toContain(`<untrusted-data-${n}>runs <U+202E></untrusted-data-${n}>`);
    expect(r.out).not.toContain("\u202e");
    expect(r.err).toBe("");
  });

  it("a terminal: between brackets, dim when it may, plain when NO_COLOR is set", async () => {
    answer = (_, res) => json(res, 200, LIST);
    const dim = await cli(["slot", "list"], {
      tty: true,
      env: { SAVESLOT_TOKEN: TOKEN, TERM: "xterm" },
    });
    expect(dim.out).toContain("\u001b[2m「runs <U+202E>」\u001b[22m");
    const bare = await cli(["slot", "list"], {
      tty: true,
      env: { SAVESLOT_TOKEN: TOKEN, NO_COLOR: "1" },
    });
    expect(bare.out).toContain("「runs <U+202E>」");
    expect(bare.out).not.toContain("\u001b");
  });

  it("--untrusted-tags: always tags in a terminal; never leaves them out off one", async () => {
    answer = (_, res) => json(res, 200, LIST);
    expect((await cli(["slot", "list", "--untrusted-tags", "always"], { tty: true })).out).toMatch(
      /<untrusted-data-[0-9a-f]{16}>/,
    );
    const never = await cli(["slot", "list", "--untrusted-tags", "never"]);
    expect(never.out).not.toContain("untrusted-data");
    expect(never.out).toContain("runs <U+202E>");
  });

  it("--json: the contract's result, with the bidi control written as \\u202e", async () => {
    answer = (_, res) => json(res, 200, LIST);
    const r = await cli(["slot", "list", "--json"]);
    expect(r.out).toContain("runs \\u202e");
    expect(JSON.parse(r.out)).toEqual(LIST);
  });
});

describe("errors", () => {
  it("a contract error: its exit code, the text on stderr; --json gives the error object", async () => {
    const body = {
      error: { code: "unavailable", reason: "starting", message: "the service is starting" },
    };
    answer = (_, res) => json(res, 503, body);
    const r = await cli(["slot", "list"]);
    expect(r.code).toBe(7);
    expect(r.out).toBe("");
    // The reason is saveslot's own code, written as it is; the message stays inside.
    expect(r.err).toMatch(/^error unavailable \(starting\): <untrusted-data-/);
    const j = await cli(["slot", "list", "--json"]);
    expect(j.code).toBe(7);
    expect(JSON.parse(j.out)).toEqual(body);
  });

  it("no service on the socket: 7", async () => {
    const other = join(root, "elsewhere");
    mkdirSync(join(other, "run"), { recursive: true });
    let err = "";
    const code = await run(
      ["--home", other, "slot", "list"],
      { SAVESLOT_TOKEN: TOKEN },
      {
        out: () => {},
        err: (s) => {
          err += s;
        },
        stdoutIsTTY: false,
        stderrIsTTY: false,
      },
    );
    expect(code).toBe(7);
    expect(err).toBe(`${TEXTS.transport("unreachable")}\n`);
  });

  it("a credential it cannot use: 6, and the token never in the text", async () => {
    const bad = await cli(["slot", "list"], { env: { SAVESLOT_TOKEN: "sls_not_a_connection" } });
    expect(bad.code).toBe(6);
    expect(bad.err).not.toContain("sls_not_a_connection");
    const none = await cli(["slot", "list"], { env: {} });
    expect(none.code).toBe(6);
  });
});

const TABLE = (name: string) => ({
  table: name,
  slot: "health",
  sv: 1,
  timezone: "UTC",
  kind: "base",
  description: "d",
  time: { type: "none" },
  fields: [],
});

/** The stand-in's catalog for slot `health`: the list, several tables, one table. */
function catalogOf(names: readonly string[]) {
  return (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "", "http://x");
    if (url.pathname === "/v1/slots/health") {
      // Pages of `limit` tables (50 when not given), the cursor carrying where the next starts.
      const limit = Number(url.searchParams.get("limit") ?? "50");
      const from = Number(/^cur_(\d+)\./.exec(url.searchParams.get("cursor") ?? "")?.[1] ?? "0");
      const page = names.slice(from, from + limit);
      const tables = page.map((n) => ({ table: n, kind: "base", description: "d" }));
      const more = from + limit < names.length;
      json(res, 200, {
        level: "list",
        total: names.length,
        slots: [{ ...LIST.slots[0], tables }],
        ...(more ? { next_cursor: `cur_${from + limit}.${"A".repeat(43)}` } : {}),
      });
      return;
    }
    const one = /^\/v1\/slots\/health\/tables\/(\w+)$/.exec(url.pathname)?.[1];
    const asked = one !== undefined ? [one] : (url.searchParams.get("tables") ?? "").split(",");
    json(res, 200, { level: "table", tables: asked.map((t) => TABLE(`health.${t}`)) });
  };
}

describe("slot show", () => {
  it("no tables named: the slot's tables from the list, asked ten at a time", async () => {
    const names = Array.from({ length: 12 }, (_, i) => `t${i}`);
    answer = catalogOf(names);
    seen.length = 0;
    const r = await cli(["slot", "describe", "health", "--json"]);
    expect(r.code).toBe(0);
    const urls = seen.map((x) => x.url ?? "");
    expect(urls[0]).toBe("/v1/slots/health?limit=200");
    // Twelve tables: ten, then two, each a call for several tables of the slot.
    expect(urls.slice(1).map((u) => new URL(u, "http://x").pathname)).toEqual([
      "/v1/slots/health/tables",
      "/v1/slots/health/tables",
    ]);
    expect(urls.slice(1).map((u) => new URL(u, "http://x").searchParams.get("tables"))).toEqual([
      names.slice(0, 10).join(","),
      names.slice(10).join(","),
    ]);
    expect(JSON.parse(r.out).tables.map((x: { table: string }) => x.table)).toEqual(
      names.map((n) => `health.${n}`),
    );
  });

  it("a slot whose tables fill more than one page of the list: every page taken", async () => {
    const names = Array.from({ length: 450 }, (_, i) => `t${i}`);
    answer = catalogOf(names);
    seen.length = 0;
    const r = await cli(["slot", "describe", "health", "--json"]);
    expect(r.code).toBe(0);
    const lists = seen
      .map((x) => new URL(x.url ?? "", "http://x"))
      .filter((u) => u.pathname === "/v1/slots/health");
    expect(lists).toHaveLength(3);
    expect(JSON.parse(r.out).tables).toHaveLength(450);
  });

  it("tables named: those only, qualified by the slot; --tables adds to them", async () => {
    answer = catalogOf(["runs", "y"]);
    seen.length = 0;
    const r = await cli(["slot", "describe", "health", "runs", "--tables", " y ", "--json"]);
    expect(r.code).toBe(0);
    expect(seen).toHaveLength(1);
    expect(new URL(seen[0]?.url ?? "", "http://x").searchParams.get("tables")).toBe("runs,y");
  });

  it("a table of another slot: a usage error, nothing asked", async () => {
    seen.length = 0;
    const r = await cli(["slot", "describe", "health", "runs", "other.x"]);
    expect(r.code).toBe(2);
    expect(seen).toHaveLength(0);
  });
});

describe("slot create", () => {
  const created = (doc: Record<string, unknown>) => ({
    draft: "d_8VEZWJ3J7BMKMXTV",
    slot: doc["slot"],
    slot_id: "sl_8VEZWJ3J7BMKMXTV",
    target_sv: 1,
    sv: 1,
    document: doc,
    changes: [],
    impact: {},
    outcome: "applied",
  });
  const answering = () => {
    answer = (_, res) => json(res, 200, created(bodies[bodies.length - 1] as never));
  };

  it("a template: named by the command line, a new slot, the time zone given", async () => {
    answering();
    bodies.length = 0;
    const r = await cli([
      "slot",
      "create",
      "mine",
      "--template",
      "running",
      "--timezone",
      "Europe/Berlin",
    ]);
    expect(r.code).toBe(0);
    const doc = (bodies[0] as { document: Record<string, unknown> }).document;
    expect(doc).toMatchObject({ slot: "mine", base_version: null, timezone: "Europe/Berlin" });
    expect(r.out).not.toContain(TEXTS.timezoneChosen);
  });

  it("a template with no --timezone: this computer's, and the output says so", async () => {
    answering();
    bodies.length = 0;
    const r = await cli(["slot", "create", "mine", "--template", "budget"]);
    expect(r.code).toBe(0);
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect((bodies[0] as { document: { timezone: string } }).document.timezone).toBe(zone);
    expect(r.out).toContain(TEXTS.timezoneChosen);
  });

  it("a file: its own time zone kept, unless --timezone is given; the name the command line's", async () => {
    answering();
    const file = join(root, "schema.json");
    writeFileSync(
      file,
      JSON.stringify({ slot: "x", base_version: 3, timezone: "Asia/Tokyo", tables: [] }),
    );
    bodies.length = 0;
    expect((await cli(["slot", "create", "mine", "--file", file])).code).toBe(0);
    expect((bodies[0] as { document: unknown }).document).toMatchObject({
      slot: "mine",
      base_version: null,
      timezone: "Asia/Tokyo",
    });
    bodies.length = 0;
    expect((await cli(["slot", "create", "mine", "--file", file, "--timezone", "UTC"])).code).toBe(
      0,
    );
    expect((bodies[0] as { document: { timezone: string } }).document.timezone).toBe("UTC");
  });

  it("a --timezone the service refuses: the error says it was the one given, and what it takes", async () => {
    answer = (_, res) =>
      json(res, 400, {
        error: {
          code: "validation_failed",
          reason: "schema",
          message: "the document does not compile",
          details: [{ code: "timezone_unknown", path: "timezone" }],
        },
      });
    const given = await cli([
      "slot",
      "create",
      "mine",
      "--template",
      "running",
      "--timezone",
      "Mars/Olympus",
    ]);
    expect(given.code).toBe(5);
    expect(given.err).toContain(TEXTS.timezoneRefused);
    // Not the command line's time zone (a file's own): no such line.
    const file = join(root, "tz.json");
    writeFileSync(file, JSON.stringify({ timezone: "Mars/Olympus", tables: [] }));
    const fromFile = await cli(["slot", "create", "mine", "--file", file]);
    expect(fromFile.code).toBe(5);
    expect(fromFile.err).not.toContain(TEXTS.timezoneRefused);
  });

  it("a compile failure: each detail with where it is", async () => {
    answer = (_, res) =>
      json(res, 400, {
        error: {
          code: "validation_failed",
          message: "the schema does not compile",
          details: [
            { code: "reserved_name", path: "tables/0/fields/1" },
            { code: "rule_sql_rejected", table: "w", line: 3 },
          ],
        },
      });
    const r = await cli(["slot", "create", "mine", "--template", "running"]);
    expect(r.code).toBe(5);
    const lines = r.err.replace(/untrusted-data-[0-9a-f]{16}/g, "U").split("\n");
    expect(lines.slice(1, 3)).toEqual([
      // The keys are the CLI's words; the values, the service's, are inside the boundary.
      "  reserved_name  at path <U>tables/0/fields/1</U>",
      "  rule_sql_rejected  at table <U>w</U>, line 3",
    ]);
  });

  it.each([
    [["slot", "create", "mine"], TEXTS.createNeedsOne],
    [["slot", "create", "mine", "--template", "running", "--file", "x.json"], TEXTS.createNeedsOne],
    [["slot", "create", "mine", "--template", "nope"], TEXTS.templateUnknown],
    [["slot", "create", "mine", "--file", "/nonexistent/x.json"], TEXTS.fileUnreadable],
    [["slot", "create", "--template", "running"], TEXTS.slotNameMissing],
    [["slot", "list", "--template", "running"], TEXTS.optionNotHere("template")],
    [["slot", "describe"], TEXTS.slotShowMissing],
  ])("%j: 2", async (argv, text) => {
    seen.length = 0;
    const r = await cli(argv);
    expect(r.code).toBe(2);
    expect(r.err).toBe(`${TEXTS.usageError(text)}\n`);
    expect(seen).toHaveLength(0);
  });
});

describe("query", () => {
  const RESULT = { table: "ledger.expenses", slot: "ledger", sv: 1, total: 0, rows: [] };
  /** The stand-in: the table's catalog (for --where), and the query. */
  const answering = () => {
    answer = (req, res) => {
      if (req.method === "GET") {
        json(res, 200, {
          level: "table",
          tables: [
            {
              ...TABLE("ledger.expenses"),
              fields: [
                { name: "amount", type: "quantity", unit: "CNY", description: "d" },
                { name: "n", type: "integer", description: "d" },
                { name: "note", type: "text", description: "d" },
                { name: "Paid", type: "boolean", description: "d" },
              ],
            },
          ],
        });
        return;
      }
      json(res, 200, RESULT);
    };
  };

  it("--where by the fields' types, read from the catalog first; --where-json after them", async () => {
    answering();
    seen.length = 0;
    bodies.length = 0;
    const r = await cli([
      "query",
      "expenses",
      "--where",
      "amount>50CNY",
      "--where",
      "n = 007",
      "--where-json",
      '{"field":"note","op":"contains","value":"x"}',
      "--order",
      "n:desc",
      "--fields",
      "amount, n",
      "--valid-during",
      "2026-11-01,",
      "--detail",
      "detailed",
      "--include-revoked",
      "--limit",
      "5",
    ]);
    expect(r.code).toBe(0);
    expect(seen.map((x) => `${x.method} ${x.url}`)).toEqual([
      "GET /v1/tables/expenses",
      "POST /v1/query",
    ]);
    expect(bodies[1]).toEqual({
      table: "expenses",
      where: [
        { field: "amount", op: ">", value: { value: "50", unit: "CNY" } },
        { field: "n", op: "=", value: "7" },
        { field: "note", op: "contains", value: "x" },
      ],
      order: [{ field: "n", dir: "desc" }],
      fields: ["amount", "n"],
      valid_during: ["2026-11-01", null],
      include_revoked: true,
      detail: "detailed",
      limit: 5,
    });
  });

  it("a field in another ASCII case: its type found all the same (a quantity, a boolean)", async () => {
    answering();
    bodies.length = 0;
    const r = await cli([
      "record",
      "read",
      "expenses",
      "--where",
      "AMOUNT>50CNY",
      "--where",
      "paid=true",
    ]);
    expect(r.code).toBe(0);
    // The catalog has `amount` and `Paid`: each found from the other case.
    expect((bodies[1] as { where: unknown }).where).toEqual([
      { field: "AMOUNT", op: ">", value: { value: "50", unit: "CNY" } },
      { field: "paid", op: "=", value: true },
    ]);
  });

  it("no --where: no catalog read", async () => {
    answering();
    seen.length = 0;
    expect((await cli(["record", "read", "expenses"])).code).toBe(0);
    expect(seen.map((x) => x.method)).toEqual(["POST"]);
  });

  it.each([
    [["record", "read"], TEXTS.queryTableMissing],
    [["record", "read", "a", "b"], TEXTS.queryTableMissing],
    [["record", "read", "t", "--order", "n:sideways"], TEXTS.orderBad],
    [["record", "read", "t", "--valid-during", ",2026-11-01"], TEXTS.validDuringBad],
    [["record", "read", "t", "--detail", "full"], TEXTS.detailBad],
    [["record", "read", "t", "--where-json", "nope"], TEXTS.whereJsonBad(1)],
    [["record", "read", "t", "--sources"], TEXTS.optionNotHere("sources")],
  ])("%j: 2", async (argv, text) => {
    answering();
    const r = await cli(argv);
    expect(r.code).toBe(2);
    expect(r.err).toBe(`${TEXTS.usageError(text)}\n`);
  });

  it("a --where the catalog's types refuse: 2, after reading the catalog only", async () => {
    answering();
    seen.length = 0;
    const r = await cli(["record", "read", "expenses", "--where", "amount>50"]);
    expect(r.code).toBe(2);
    expect(r.err).toBe(`${TEXTS.usageError(TEXTS.whereUnitMissing(1))}\n`);
    expect(seen.map((x) => x.method)).toEqual(["GET"]);
  });
});

describe("sql", () => {
  const RESULT = { sv: { ledger: 1 }, columns: [{ name: "n", type: "integer" }], rows: [["2"]] };
  const answering = () => {
    answer = (_req, res) => json(res, 200, RESULT);
  };

  it("the statement, each --param as text in order, --max-rows, --at, --cursor", async () => {
    answering();
    seen.length = 0;
    bodies.length = 0;
    const cursor = `cur_abc.${"A".repeat(43)}`;
    const r = await cli([
      "sql",
      "SELECT count(*) AS n FROM expenses WHERE date >= $1 AND amount > $2",
      "--param",
      "2026-11-01",
      "--param",
      "50",
      "--max-rows",
      "20",
      "--at",
      "2026-11-20T00:00:00Z",
      "--cursor",
      cursor,
    ]);
    expect(r.code).toBe(0);
    expect(seen.map((x) => `${x.method} ${x.url}`)).toEqual(["POST /v1/sql"]);
    expect(bodies[0]).toEqual({
      sql: "SELECT count(*) AS n FROM expenses WHERE date >= $1 AND amount > $2",
      params: ["2026-11-01", "50"],
      max_rows: 20,
      at: "2026-11-20T00:00:00Z",
      cursor,
    });
    expect(r.out).toContain("ledger schema v1 · 1 row");
  });

  it("--json: the result as the service gave it", async () => {
    answering();
    const r = await cli(["record", "sql", "SELECT count(*) AS n FROM expenses", "--json"]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out)).toEqual(RESULT);
  });

  it.each([
    [["record", "sql"], TEXTS.sqlMissing],
    [["record", "sql", "SELECT 1", "SELECT 2"], TEXTS.sqlMissing],
    [["record", "sql", "SELECT 1", "--max-rows", "0"], TEXTS.maxRowsInvalid],
    [["record", "sql", "SELECT 1", "--max-rows", "ten"], TEXTS.maxRowsInvalid],
    [["record", "sql", "SELECT 1", "--limit", "5"], TEXTS.sqlNoLimit],
    [["record", "sql", "SELECT 1", "--where", "a=1"], TEXTS.optionNotHere("where")],
  ])("%j: 2, nothing sent", async (argv, text) => {
    answering();
    seen.length = 0;
    const r = await cli(argv);
    expect(r.code).toBe(2);
    expect(r.err).toBe(`${TEXTS.usageError(text)}\n`);
    expect(seen).toEqual([]);
  });
});

describe("record lookup, not in this version", () => {
  it("is no command: a usage error, nothing sent", async () => {
    const r = await cli(["record", "lookup", "sleep"]);
    expect(r.code).toBe(2);
    expect(r.err).not.toBe("");
    expect(seen).toEqual([]);
  });
});

// `record lookup` is not registered while its tool is not in this version (NOT_IN_THIS_VERSION):
// these cases run again once it is offered.
describe.skipIf(NOT_IN_THIS_VERSION.has("record_lookup"))("record lookup", () => {
  const ANSWERED = {
    status: "answered",
    table: "ledger.expenses",
    time: { type: "event", field: "date" },
    fields: ["amount"],
    filters: [],
    matched: [{ term: "spending", kind: "table_alias", table: "ledger.expenses" }],
    period: { from: "2026-12-01", to: "2026-12-31", timezone: "Asia/Shanghai", applied: true },
    summary: { count: 2, fields: [{ field: "amount", unit: "CNY", sum: "57.5" }] },
    sv: { ledger: 1 },
    queries: { summary: { sql: "SELECT count(*) AS count FROM ledger.expenses", params: [] } },
  };
  const AMBIGUOUS = {
    status: "ambiguous",
    candidates: [
      { table: "health.workouts", description: "one row per workout", matched: [] },
      { table: "travel.workouts", description: "workouts on the road", matched: [] },
    ],
  };

  it("the words as one about, --period, --group-by, --rows; the answer as text", async () => {
    answer = (_req, res) => json(res, 200, ANSWERED);
    seen.length = 0;
    bodies.length = 0;
    const r = await cli([
      "record",
      "lookup",
      "food",
      "spending",
      "--period",
      "this month",
      "--group-by",
      "week",
      "--rows",
      "0",
    ]);
    expect(r.code).toBe(0);
    expect(seen.map((x) => `${x.method} ${x.url}`)).toEqual(["POST /v1/lookup"]);
    expect(bodies[0]).toEqual({
      about: "food spending",
      period: "this month",
      group_by: "week",
      rows: 0,
    });
    expect(r.out).toContain("ledger.expenses · 2026-12-01 to 2026-12-31");
    expect(r.out).toContain("2 rows · amount total 57.5");
    expect(r.out).toContain("saveslot record sql");
  });

  it("ambiguous is an answer: exit 0, each candidate with the command to ask for it", async () => {
    answer = (_req, res) => json(res, 200, AMBIGUOUS);
    const r = await cli(["record", "lookup", "workout"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("saveslot record lookup health.workouts");
    expect(r.out).toContain("saveslot record lookup travel.workouts");
  });

  it.each([
    [["record", "lookup"], TEXTS.lookupMissing],
    [["record", "lookup", "sleep", "--rows", "51"], TEXTS.lookupRowsInvalid],
    [["record", "lookup", "sleep", "--rows", "five"], TEXTS.lookupRowsInvalid],
    [["record", "lookup", "sleep", "--limit", "5"], TEXTS.lookupNoLimit],
    [["record", "lookup", "sleep", "--cursor", "c_1"], TEXTS.lookupNoLimit],
  ])("%j: 2, nothing sent", async (argv, text) => {
    answer = (_req, res) => json(res, 200, ANSWERED);
    seen.length = 0;
    const r = await cli(argv);
    expect(r.code).toBe(2);
    expect(r.err).toBe(`${TEXTS.usageError(text)}\n`);
    expect(seen).toEqual([]);
  });
});

describe("history", () => {
  const TIMELINE = {
    mode: "timeline",
    target: { table: "t" },
    sv: 1,
    timezone: "UTC",
    ver: "v1.0",
    total: 0,
    entries: [],
  };
  const AS_OF = { mode: "as_of", as_of: { seq: 3 }, sv: 1, timezone: "UTC", total: 0, rows: [] };
  const answering = () => {
    answer = (req, res) => {
      if (req.method === "GET") {
        json(res, 200, {
          level: "table",
          tables: [
            {
              ...TABLE("plan.budgets"),
              fields: [{ name: "category", type: "text", description: "d" }],
            },
          ],
        });
        return;
      }
      json(
        res,
        200,
        (bodies[bodies.length - 1] as { mode?: string }).mode === "as_of" ? AS_OF : TIMELINE,
      );
    };
  };
  const row = "r_4KWKRM296X61WJ89DY5XJNVA4P";

  it.each([
    [["history", "expenses", row], { table: "expenses", row, mode: "timeline" }],
    [
      ["history", "expenses", row, "--sources"],
      { table: "expenses", row, mode: "timeline", expand_sources: true },
    ],
    [
      ["history", "budgets", "e_4KWKRM296X61WJ89DY5XJNVA4P"],
      { table: "budgets", entity: "e_4KWKRM296X61WJ89DY5XJNVA4P", mode: "timeline" },
    ],
    [
      ["history", "expenses", row, "--as-of", "12"],
      { table: "expenses", row, mode: "as_of", as_of: 12 },
    ],
    [
      ["history", "expenses", row, "--as-of", "2026-11-10T00:00:00Z", "--detail", "detailed"],
      { table: "expenses", row, mode: "as_of", as_of: "2026-11-10T00:00:00Z", detail: "detailed" },
    ],
    [
      ["history", "expenses", row, "--as-of-read", "rd_VE4MY5TRXJHK2HQ7"],
      { table: "expenses", row, mode: "as_of", as_of: { read: "rd_VE4MY5TRXJHK2HQ7" } },
    ],
    // The new spellings (06 §4.7): show and as-of, the point after the table and the row.
    [["history", "show", "expenses", row], { table: "expenses", row, mode: "timeline" }],
    [
      ["history", "show", "expenses", row, "--sources"],
      { table: "expenses", row, mode: "timeline", expand_sources: true },
    ],
    [
      ["history", "as-of", "expenses", row, "#12"],
      { table: "expenses", row, mode: "as_of", as_of: 12 },
    ],
    [
      ["history", "as-of", "expenses", row, "2026-11-10T00:00:00Z", "--detail", "detailed"],
      { table: "expenses", row, mode: "as_of", as_of: "2026-11-10T00:00:00Z", detail: "detailed" },
    ],
    [
      ["history", "as-of", "expenses", row, "read:rd_VE4MY5TRXJHK2HQ7"],
      { table: "expenses", row, mode: "as_of", as_of: { read: "rd_VE4MY5TRXJHK2HQ7" } },
    ],
    [
      ["history", "as-of", "expenses", "task:weekly-review"],
      { table: "expenses", mode: "as_of", as_of: { task: "weekly-review" } },
    ],
    // Spaces around a point are not part of it, whichever kind it is.
    [
      ["history", "as-of", "expenses", row, " read:rd_VE4MY5TRXJHK2HQ7 "],
      { table: "expenses", row, mode: "as_of", as_of: { read: "rd_VE4MY5TRXJHK2HQ7" } },
    ],
    [
      ["history", "as-of", "expenses", " task:weekly-review"],
      { table: "expenses", mode: "as_of", as_of: { task: "weekly-review" } },
    ],
  ])("%j", async (argv, body) => {
    answering();
    bodies.length = 0;
    const r = await cli(argv);
    expect(r.code).toBe(0);
    expect(bodies[bodies.length - 1]).toEqual(body);
  });

  it("--key: the entity by its key, the value by the field's type from the catalog", async () => {
    answering();
    bodies.length = 0;
    seen.length = 0;
    const r = await cli([
      "history",
      "budgets",
      "--key",
      "category=food",
      "--as-of",
      "5",
      "--valid-at",
      "2026-11-02",
    ]);
    expect(r.code).toBe(0);
    expect(seen.map((x) => x.method)).toEqual(["GET", "POST"]);
    expect(bodies[1]).toEqual({
      table: "budgets",
      entity_key: { category: "food" },
      mode: "as_of",
      as_of: 5,
      valid_at: "2026-11-02",
    });
  });

  it("history as-of --key of a name no table has now: asked all the same, the value as written", async () => {
    bodies.length = 0;
    answer = (req, res) =>
      req.method === "GET"
        ? json(res, 404, {
            error: { code: "unknown_table", message: "unknown table", name: "old" },
          })
        : json(res, 200, AS_OF);
    const r = await cli(["history", "as-of", "old", "--key", "category=food", "#5"]);
    expect(r.code).toBe(0);
    expect(bodies.at(-1)).toEqual({
      table: "old",
      entity_key: { category: "food" },
      mode: "as_of",
      as_of: 5,
    });
  });

  it("history as-of --key: the entity by its key, the point last", async () => {
    answering();
    bodies.length = 0;
    const r = await cli([
      "history",
      "as-of",
      "budgets",
      "--key",
      "category=food",
      "5",
      "--valid-at",
      "2026-11-02",
    ]);
    expect(r.code).toBe(0);
    expect(bodies[1]).toEqual({
      table: "budgets",
      entity_key: { category: "food" },
      mode: "as_of",
      as_of: 5,
      valid_at: "2026-11-02",
    });
  });

  it.each([
    [["history", "show", "t"], TEXTS.historyTarget],
    [["history", "show", "t", "nope"], TEXTS.historyTarget],
    [["history", "show", "t", row, "--key", "a=b"], TEXTS.historyTarget],
    [["history", "show", "t", "--key", "nokey"], TEXTS.keyBad],
    [["history", "as-of", "t"], TEXTS.asOfArgs],
    [["history", "as-of", "t", row, "3", "x"], TEXTS.asOfArgs],
    [["history", "as-of", "t", "nope", "3"], TEXTS.asOfArgs],
  ])("%j: 2", async (argv, text) => {
    answering();
    const r = await cli(argv);
    expect(r.code).toBe(2);
    expect(r.err).toBe(`${TEXTS.usageError(text)}\n`);
  });

  it.each([
    [["history", "t", row, "--as-of", "3", "--as-of-read", "rd_x"], TEXTS.asOfBoth],
    [["history", "t", row, "--valid-at", "2026-11-01"], TEXTS.asOfOnly],
  ])("the old spelling %j: its note, then 2", async (argv, text) => {
    answering();
    const r = await cli(argv);
    expect(r.code).toBe(2);
    expect(r.err).toBe(
      `${TEXTS.oldSpelling("history", "history show")}\n${TEXTS.usageError(text)}\n`,
    );
  });
});

describe("history changes", () => {
  const CHANGES = {
    mode: "changes",
    target: { table: "expenses" },
    timezone: "UTC",
    since: 3,
    until: 9,
    total: 0,
    changes: [],
  };
  const answering = () => {
    answer = (req, res) => {
      if (req.method === "GET") {
        json(res, 200, {
          level: "table",
          tables: [
            {
              ...TABLE("plan.budgets"),
              fields: [{ name: "category", type: "text", description: "d" }],
            },
          ],
        });
        return;
      }
      json(res, 200, CHANGES);
    };
  };
  const row = "r_4KWKRM296X61WJ89DY5XJNVA4P";

  it("--since and --until as how long ago (15m), as reads --since takes them: the moment it was", async () => {
    answering();
    bodies.length = 0;
    const before = Date.now();
    const r = await cli(["history", "changes", "expenses", "--since", "15m", "--until", "1m"]);
    expect(r.code).toBe(0);
    const body = bodies[bodies.length - 1] as { since: string; until: string };
    const ago = (x: string, min: number) => {
      const d = before - Date.parse(x);
      return d > (min - 1) * 60_000 && d < (min + 1) * 60_000;
    };
    expect({ since: ago(body.since, 15), until: ago(body.until, 1) }).toEqual({
      since: true,
      until: true,
    });
  });

  it.each([
    [
      ["history", "changes", "expenses", "--since", "3"],
      { table: "expenses", mode: "changes", since: 3 },
    ],
    [
      ["history", "changes", "expenses", "--since", "my_last_read", "--limit", "5"],
      { table: "expenses", mode: "changes", since: "my_last_read", limit: 5 },
    ],
    [
      ["history", "changes", "expenses", row, "--since", "2026-11-10T00:00:00Z", "--until", "9"],
      { table: "expenses", row, mode: "changes", since: "2026-11-10T00:00:00Z", until: 9 },
    ],
    [
      ["history", "changes", "budgets", "e_4KWKRM296X61WJ89DY5XJNVA4P", "--since", "0"],
      { table: "budgets", entity: "e_4KWKRM296X61WJ89DY5XJNVA4P", mode: "changes", since: 0 },
    ],
  ])("%j", async (argv, body) => {
    answering();
    bodies.length = 0;
    const r = await cli(argv);
    expect(r.code).toBe(0);
    expect(bodies[bodies.length - 1]).toEqual(body);
    expect(r.out).toContain("expenses · after #3 up to #9 · 0 changes");
  });

  it("--key: the entity by its key, the value by the field's type from the catalog", async () => {
    answering();
    bodies.length = 0;
    seen.length = 0;
    const r = await cli([
      "history",
      "changes",
      "budgets",
      "--key",
      "category=food",
      "--since",
      "5",
    ]);
    expect(r.code).toBe(0);
    expect(seen.map((x) => x.method)).toEqual(["GET", "POST"]);
    expect(bodies[1]).toEqual({
      table: "budgets",
      entity_key: { category: "food" },
      mode: "changes",
      since: 5,
    });
  });

  it("--json writes the result as the service gave it", async () => {
    answering();
    const r = await cli(["history", "changes", "expenses", "--since", "3", "--json"]);
    expect(JSON.parse(r.out)).toEqual(CHANGES);
  });

  it.each([
    [["history", "changes"], TEXTS.changesArgs],
    [["history", "changes", "t"], TEXTS.changesSince],
    [["history", "changes", "t", "nope", "--since", "1"], TEXTS.changesArgs],
    [["history", "changes", "t", row, "--key", "a=b", "--since", "1"], TEXTS.changesArgs],
    [["history", "changes", "t", "x", "y", "--since", "1"], TEXTS.changesArgs],
    [["history", "changes", "t", "--key", "nokey", "--since", "1"], TEXTS.keyBad],
  ])("%j: 2", async (argv, text) => {
    answering();
    const r = await cli(argv);
    expect(r.code).toBe(2);
    expect(r.err).toBe(`${TEXTS.usageError(text)}\n`);
  });

  it("my_last_read before any read: the service's read_first, and what to do", async () => {
    answer = (_req, res) =>
      json(res, 409, {
        error: {
          code: "read_first",
          message: "read the table first",
          reason: "no_read",
          target: "table",
          ref: { table: "plan.budgets" },
          param: "since",
        },
      });
    const r = await cli(["history", "changes", "budgets", "--since", "my_last_read"]);
    expect(r.code).toBe(3);
    expect(r.err).toContain(TEXTS.changesReadFirst);
  });

  it("--since and --until are not for the other commands", async () => {
    answering();
    const r = await cli(["history", "expenses", row, "--until", "3"]);
    expect(r.code).toBe(2);
    expect(r.err).toBe(`${TEXTS.usageError(TEXTS.optionNotHere("until"))}\n`);
  });
});

describe("pending, reads, verify", () => {
  // The user session, for reads and verify, which only it runs (06-cli §8.3): `{ env: {} }`.
  const session = join(home, "credentials", "session");
  beforeAll(() => {
    mkdirSync(join(home, "credentials"), { recursive: true, mode: 0o700 });
    writeFileSync(session, `sls_${"S".repeat(43)}`, { mode: 0o600 });
  });
  afterAll(() => rmSync(session));
  const VERIFY = {
    events: 3,
    chain: { intact: true },
    checksum_mismatch: [],
    index_mismatch: [],
    removed: 0,
    gaps: [],
  };
  const answering = (verify: unknown = VERIFY) => {
    answer = (req, res) => {
      const u = new URL(req.url ?? "", "http://x");
      if (u.pathname === "/v1/pending") json(res, 200, { total: 0, items: [] });
      else if (u.pathname.startsWith("/v1/pending/"))
        json(res, 404, { error: { code: "not_found", message: "no such item" } });
      else if (u.pathname === "/v1/reads")
        json(res, 200, { covered_since: "2026-01-01T00:00:00.000Z", total: 0, reads: [] });
      else json(res, 200, verify);
    };
  };

  it("pending and pending list: the list, with the filters as asked", async () => {
    answering();
    seen.length = 0;
    expect((await cli(["pending"])).code).toBe(0);
    expect(
      (await cli(["pending", "list", "--slot", "ledger", "--type", "conflict", "--status", "all"]))
        .code,
    ).toBe(0);
    const u = new URL(seen[1]?.url ?? "", "http://x");
    expect(seen[0]?.url).toBe("/v1/pending");
    expect([...u.searchParams]).toEqual([
      ["slot", "ledger"],
      ["type", "conflict"],
      ["status", "all"],
    ]);
  });

  it("pending show <pi_…>: the item's route; not found is 4", async () => {
    answering();
    seen.length = 0;
    const r = await cli(["pending", "show", "pi_8VEZWJ3J7BMKMXTV"]);
    expect(seen[0]?.url).toBe("/v1/pending/pi_8VEZWJ3J7BMKMXTV");
    expect(r.code).toBe(4);
  });

  it("reads --since 10m: a moment ten minutes ago; --connection as given", async () => {
    answering();
    seen.length = 0;
    const before = Date.now();
    expect(
      (await cli(["reads", "--since", "10m", "--connection", "MacBook · Codex"], { env: {} })).code,
    ).toBe(0);
    const u = new URL(seen[0]?.url ?? "", "http://x");
    expect(u.searchParams.get("connection")).toBe("MacBook · Codex");
    const since = Date.parse(u.searchParams.get("since") ?? "");
    expect(before - 600_000 - since).toBeLessThanOrEqual(0);
    expect(Date.now() - 600_000 - since).toBeGreaterThanOrEqual(0);
    seen.length = 0;
    expect((await cli(["reads", "--since", "2026-11-10T00:00:00Z"], { env: {} })).code).toBe(0);
    expect(new URL(seen[0]?.url ?? "", "http://x").searchParams.get("since")).toBe(
      "2026-11-10T00:00:00Z",
    );
  });

  it("reads --per-connection 20: per_connection, a number, with no limit or cursor", async () => {
    answering();
    seen.length = 0;
    expect((await cli(["reads", "--per-connection", "20"], { env: {} })).code).toBe(0);
    const u = new URL(seen[0]?.url ?? "", "http://x");
    expect(u.searchParams.get("per_connection")).toBe("20");
    expect(u.searchParams.has("limit")).toBe(false);
    expect(u.searchParams.has("cursor")).toBe(false);
  });

  it("reads --per-connection against a service that predates it: says so, a usage error (2)", async () => {
    // An older service refuses a parameter it does not know as malformed, naming it.
    answer = (_req, res) =>
      json(res, 400, {
        error: {
          code: "invalid_argument",
          message: "per_connection: malformed",
          reason: "malformed",
          param: "per_connection",
        },
      });
    const r = await cli(["reads", "--per-connection", "20"], { env: {} });
    expect(r.code).toBe(2);
    expect(r.err).toBe(`${TEXTS.usageError(TEXTS.perConnectionOlderService)}\n`);
    // Another refusal is the service's own, as before.
    answer = (_req, res) =>
      json(res, 400, {
        error: {
          code: "invalid_argument",
          message: "since: malformed",
          reason: "malformed",
          param: "since",
        },
      });
    expect((await cli(["reads", "--per-connection", "20"], { env: {} })).code).not.toBe(2);
  });

  it("verify: 0 when all is well, 9 when it finds a problem (the result written all the same)", async () => {
    answering();
    expect((await cli(["verify"], { env: {} })).code).toBe(0);
    answering({ ...VERIFY, chain: { intact: false, broken_at: 2 } });
    const bad = await cli(["verify"], { env: {} });
    expect(bad.code).toBe(9);
    expect(bad.out).toContain("problems found");
  });

  it("verify with values that differ: 0, and the last line does not call it all well", async () => {
    const wrong = [{ slot: "home", table: "food", row: "r_1", fields: ["amount"] }];
    answering({ ...VERIFY, values: { wrong } });
    const r = await cli(["verify"], { env: {}, tty: true });
    expect(r.code).toBe(0);
    expect(r.out.trimEnd().split("\n").at(-1)).toBe(
      "no problems found in the log; values that differ from it: 1; to see each and put it right: saveslot verify --repair",
    );
    answering({ ...VERIFY, values: { wrong: [{ ...wrong[0], blocked: "pending_deletion" }] } });
    const held = await cli(["verify"], { env: {}, tty: true });
    expect(held.out.trimEnd().split("\n").at(-1)).toBe(
      "no problems found in the log; values that differ from it: 1",
    );
  });

  describe("verify --covered", () => {
    const period = {
      slot: "home",
      table: "food",
      entity: "e_1",
      sv: 3,
      ver: "v40.0",
      field: "word",
      valid: { from: "2026-02-07", to: "2026-02-11" },
      deletion: "pi_1",
      now: "one",
      covered: { seq: 33, at: "2026-11-10T08:00:12.000Z", value: "it's five" },
      certain: true,
    };

    it("gives both values and a command a shell takes as it is", async () => {
      const perhaps = {
        ...period,
        entity: "e_2",
        valid: { from: "2026-03-01", to: null },
        certain: false,
      };
      answering({ ...VERIFY, covered: { certain: 1, total: 2, periods: [period, perhaps] } });
      seen.length = 0;
      const r = await cli(["verify", "--covered"], { env: {} });
      expect(r.code).toBe(0);
      expect(seen.at(-1)?.url).toContain("covered=true");
      expect(r.out).toContain("please check which value is right");
      expect(r.out.indexOf("e_1")).toBeLessThan(r.out.indexOf("may have been meant to read so"));
      expect(r.out.indexOf("e_2")).toBeGreaterThan(r.out.indexOf("may have been meant to read so"));
      // As a person copies it, from a terminal.
      const shown = await cli(["verify", "--covered"], { env: {}, tty: true });
      const command = /saveslot (record write --args '.*')$/m.exec(shown.out)?.[1] as string;
      const args = JSON.parse(
        execFileSync("sh", ["-c", `for x in ${command}; do printf '%s\\0' "$x"; done`])
          .toString()
          .split("\0")[3] as string,
      );
      // The one that is not certain has none.
      expect(shown.out.match(/--args/g)).toHaveLength(1);
      expect(args).toMatchObject({
        sv: 3,
        ops: [
          {
            intent: "update",
            table: "home.food",
            entity: "e_1",
            ver: "v40.0",
            valid_from: "2026-02-07",
            valid_to: "2026-02-11",
            set: { word: "it's five" },
          },
        ],
      });
    });

    it("writes a period with no end to no end", async () => {
      const on = { ...period, valid: { from: "2026-02-07", to: null } };
      answering({ ...VERIFY, covered: { certain: 1, total: 1, periods: [on] } });
      const r = await cli(["verify", "--covered"], { env: {}, tty: true });
      expect(r.out).toContain('"valid_to":"open"');
    });

    it("gives no command that would write another value", async () => {
      const said = { ...period, covered: { ...period.covered, value: 'he said "five"' } };
      answering({ ...VERIFY, covered: { certain: 1, total: 1, periods: [said] } });
      const r = await cli(["verify", "--covered"], { env: {}, tty: true });
      expect(r.out).toContain("give this value to saveslot record write");
      expect(r.out).not.toContain("--args");
    });

    it("keeps the value inside the marks for an agent", async () => {
      answering({ ...VERIFY, covered: { certain: 1, total: 1, periods: [period] } });
      const r = await cli(["verify", "--covered"], { env: {} });
      expect(r.out).toMatch(/to write it again: <[^>]+>saveslot record write --args .*<\/[^>]+>$/m);
    });

    it("gives no command where the field was converted since", async () => {
      answering({
        ...VERIFY,
        covered: { certain: 1, total: 1, periods: [{ ...period, converted_since: true }] },
      });
      const r = await cli(["verify", "--covered"], { env: {} });
      expect(r.out).toContain("converted since");
      expect(r.out).not.toContain("--args");
    });

    it("verify itself says where to look, and only when there is something", async () => {
      answering({ ...VERIFY, covered: { certain: 2 } });
      const r = await cli(["verify"], { env: {} });
      expect(r.code).toBe(0);
      expect(r.out).toContain("another write: 2; to check them: saveslot verify --covered");
      answering({ ...VERIFY, covered: { certain: 0 } });
      expect((await cli(["verify"], { env: {} })).out).not.toContain("--covered");
    });

    it("goes by itself, and says so of a service from before it", async () => {
      expect((await cli(["verify", "--covered", "--repair"], { env: {} })).code).toBe(2);
      answering();
      const r = await cli(["verify", "--covered"], { env: {} });
      expect(r.code).toBe(1);
      expect(r.err).toContain("update the service");
    });
  });

  describe("verify --repair, from the command line", () => {
    const confirm = `vr_${"0".repeat(64)}`;
    const wrong = [
      {
        slot: "home",
        table: "food",
        row: "r_1",
        fields: ["amount"],
        values: [{ field: "amount", before: "5", after: "5000" }],
      },
    ];
    const repairing = () => {
      seen.length = 0;
      bodies.length = 0;
      asked.length = 0;
      answer = (_req, res) => {
        const given = (bodies.at(-1) as { confirm?: string } | undefined)?.confirm;
        json(
          res,
          200,
          given === undefined
            ? { wrong, confirm }
            : { wrong, repaired: [{ slot: "home", op: 41 }] },
        );
      };
    };

    it("shows the list, asks, and sends the confirmation of that list", async () => {
      repairing();
      const r = await cli(["verify", "--repair"], {
        env: { NO_COLOR: "1" },
        tty: true,
        answers: ["y"],
      });
      expect(r.err).toBe("");
      expect(r.code).toBe(0);
      expect(seen.map((x) => `${x.method} ${x.url}`)).toEqual([
        "POST /v1/values/repair",
        "POST /v1/values/repair",
      ]);
      expect(bodies).toEqual([{ left: true }, { left: true, confirm }]);
      expect(asked).toHaveLength(1);
      expect(asked[0]).toContain("「amount」: 「5」 -> 「5000」");
      expect(r.out).toContain("put right: 1");
    });

    it("declined, or no terminal to ask on: nothing is confirmed", async () => {
      repairing();
      expect((await cli(["verify", "--repair"], { env: {}, answers: ["n"] })).code).toBe(8);
      expect(bodies).toEqual([{ left: true }]);
      repairing();
      expect((await cli(["verify", "--repair"], { env: {} })).code).toBe(8);
      expect(bodies).toEqual([]);
    });

    it("a service from before `left` refuses it: asked for the values alone", async () => {
      repairing();
      const values = answer;
      answer = (req, res) => {
        if ((bodies.at(-1) as { left?: true }).left === undefined) return values(req, res);
        json(res, 400, { error: { code: "invalid_argument", message: "unknown parameter" } });
      };
      const r = await cli(["verify", "--repair", "--yes"], { env: { NO_COLOR: "1" } });
      expect(r.code).toBe(0);
      expect(bodies).toEqual([{ left: true }, {}, { confirm }]);
      expect(r.out).toContain("put right: 1");
    });

    it("confirmed, and no operation in the answer: not called done", async () => {
      repairing();
      answer = (_req, res) => json(res, 200, { wrong, confirm });
      const r = await cli(["verify", "--repair", "--yes"], { env: {} });
      expect(r.code).toBe(1);
      expect(r.out).not.toContain("put right");
      expect(r.err).toContain(TEXTS.verifyRepairNotDone);
    });

    it("--yes: not asked, the list written with the result; without --repair, a usage error", async () => {
      repairing();
      const r = await cli(["verify", "--repair", "--yes"], { env: { NO_COLOR: "1" }, tty: true });
      expect(r.code).toBe(0);
      expect(asked).toEqual([]);
      expect(bodies).toEqual([{ left: true }, { left: true, confirm }]);
      expect(r.out).toContain("「amount」: 「5」 -> 「5000」");
      expect(r.out).toContain("put right: 1");
      expect((await cli(["verify", "--yes"], { env: {} })).code).toBe(2);
    });
  });

  it("verify after a restore: its gap listed with 0; with a break beside it, 9 and the gap listed still", async () => {
    const gaps = [{ after: 1, before: 5, restore: 5 }];
    const listed = "a gap a restore left: after #1, before #5 (restore #5)";
    answering({ ...VERIFY, gaps });
    const restored = await cli(["verify"], { env: {} });
    expect(restored.code).toBe(0);
    expect(restored.out).toContain(listed);
    expect(restored.out).toContain("no problems found");
    answering({ ...VERIFY, gaps, chain: { intact: false, broken_at: 7 } });
    const broken = await cli(["verify"], { env: {} });
    expect(broken.code).toBe(9);
    expect(broken.out).toContain(listed);
    expect(broken.out).not.toContain("no problems found");
  });

  it.each([
    [["pending", "list", "extra"], TEXTS.pendingListArgs],
    [["pending", "--type", "nope"], TEXTS.pendingTypeBad],
    [["pending", "--status", "closed"], TEXTS.pendingStatusBad],
    [["pending", "show"], TEXTS.pendingShowArgs],
    [["pending", "show", "r_1"], TEXTS.pendingShowArgs],
    [["reads", "--since", "yesterday"], TEXTS.sinceBad],
    [["reads", "x"], TEXTS.readsArgs],
    [["reads", "--per-connection", "0"], TEXTS.perConnectionInvalid],
    [["reads", "--per-connection", "51"], TEXTS.perConnectionInvalid],
    [["reads", "--per-connection", "050"], TEXTS.perConnectionInvalid],
    [["reads", "--per-connection", "many"], TEXTS.perConnectionInvalid],
    [["reads", "--per-connection", "5", "--limit", "5"], TEXTS.perConnectionNotPaged],
    [["reads", "--per-connection", "5", "--cursor", "cur_x"], TEXTS.perConnectionNotPaged],
    [["verify", "x"], TEXTS.verifyArgs],
  ])("%j: 2", async (argv, text) => {
    answering();
    seen.length = 0;
    // reads and verify run as the user session only (06-cli §8.3).
    const r = await cli(argv, ["reads", "verify"].includes(argv[0] ?? "") ? { env: {} } : {});
    expect(r.code).toBe(2);
    expect(r.err).toBe(`${TEXTS.usageError(text)}\n`);
    expect(seen).toHaveLength(0);
  });
});

describe("pending resolve", () => {
  const ID = "pi_8VEZWJ3J7BMKMXTV";
  const actor = { kind: "user", id: `u_${"2".repeat(26)}` };
  const awaiting = (iv: string, status = "open") => ({
    id: ID,
    item_ver: iv,
    type: "awaiting_confirmation",
    status,
    slot: "ledger",
    target: { table: "ledger.budgets", entity: "e_4KWKRM296X61WJ89DY5XJNVA4P" },
    reason: "overwrites_change_point",
    opened_at: "2026-11-10T18:02:00.000Z",
    opened_by: actor,
    decisions: status === "open" ? ["confirm", "reject"] : [],
    proposal: { seq: 4, actor, intent: "update", set: { amount: { value: "3", unit: "CNY" } } },
    current: { values: { amount: { value: "4", unit: "CNY" } } },
    impact: {},
  });
  const resolved = (iv: string) => ({
    id: ID,
    type: "awaiting_confirmation",
    decision: "confirm",
    item_ver: iv,
    status: "resolved",
  });
  /** The stand-in: each GET of the item and each POST of a resolution answered from a queue. */
  const queue = (gets: unknown[], posts: [number, unknown][]) => {
    answer = (req, res) => {
      if (req.method === "GET") json(res, 200, gets.shift());
      else {
        const [status, body] = posts.shift() as [number, unknown];
        json(res, status, body);
      }
    };
  };
  const posts = () =>
    seen
      .map((x, i) => [x, bodies[i]] as const)
      .filter(([x]) => x.method === "POST")
      .map(([, b]) => b);

  it("asked: the item read and shown, then resolved with the version of that read", async () => {
    queue([awaiting("iv_A1B2C3D4E5F6G7H8.4.0")], [[200, resolved("iv_A1B2C3D4E5F6G7H8.5.0")]]);
    seen.length = 0;
    bodies.length = 0;
    asked.length = 0;
    const r = await cli(["pending", "resolve", ID, "confirm", "--note", "fine"], {
      answers: ["y"],
    });
    expect(r.code).toBe(0);
    expect(seen.map((x) => `${x.method} ${x.url}`)).toEqual([
      `GET /v1/pending/${ID}`,
      `POST /v1/pending/${ID}/resolution`,
    ]);
    expect(posts()).toEqual([
      { decision: "confirm", item_ver: "iv_A1B2C3D4E5F6G7H8.4.0", note: "fine" },
    ]);
    expect(r.err).toContain("proposed: update amount 3");
    expect(asked).toEqual([`confirm ${ID}? [y/N] `]);
    expect(r.out).toContain(
      `${ID} awaiting_confirmation resolved: confirm · version iv_A1B2C3D4E5F6G7H8.5.0`,
    );
  });

  it("a schema change: confirm asked and sent as for a change awaiting confirmation", async () => {
    // The command MCP hands the user when only a user session may confirm (user_session_only).
    const change = {
      ...awaiting("iv_A1B2C3D4E5F6G7H8.4.0"),
      type: "schema_change",
      reason: "schema_change",
      target: { slot: "ledger" },
      draft: "d_70X6PV5TZ2VJ1N8J",
      target_sv: 2,
      changes: [],
      impact: { rows_affected: 0, derived_changed: [] },
    };
    queue(
      [change],
      [
        [
          200,
          {
            ...resolved("iv_A1B2C3D4E5F6G7H8.5.0"),
            type: "schema_change",
            schema: { switched: true, sv: 2 },
          },
        ],
      ],
    );
    seen.length = 0;
    bodies.length = 0;
    asked.length = 0;
    const r = await cli(["pending", "resolve", ID, "confirm"], { answers: ["y"] });
    expect(r.code).toBe(0);
    expect(posts()).toEqual([{ decision: "confirm", item_ver: "iv_A1B2C3D4E5F6G7H8.4.0" }]);
    expect(asked).toEqual([`confirm ${ID}? [y/N] `]);
    expect(r.out).toContain("switched to schema v2");
  });

  it("a schema change a deletion still pending holds up: confirming asks and sends nothing, 5; rejecting goes on", async () => {
    const change = {
      ...awaiting("iv_A1B2C3D4E5F6G7H8.4.0"),
      type: "schema_change",
      reason: "schema_change",
      target: { slot: "ledger" },
      draft: "d_70X6PV5TZ2VJ1N8J",
      target_sv: 2,
      changes: [],
      impact: { rows_affected: 0, derived_changed: [] },
      decisions: ["reject"],
      blocked: {
        reason: "pending_deletion",
        deletions: ["pi_4KWKRM296X61WJ8V"],
        expires_at: "2026-11-11T21:05:00.000Z",
      },
    };
    queue([change], []);
    seen.length = 0;
    asked.length = 0;
    bodies.length = 0;
    const no = await cli(["pending", "resolve", ID, "confirm"], { answers: ["y"] });
    expect(no.code).toBe(5);
    expect([asked, posts()]).toEqual([[], []]);
    expect(no.err).toContain("cannot be confirmed for now");
    queue(
      [change],
      [
        [
          200,
          {
            ...resolved("iv_A1B2C3D4E5F6G7H8.5.0"),
            type: "schema_change",
            decision: "reject",
            schema: { switched: false },
          },
        ],
      ],
    );
    const yes = await cli(["pending", "resolve", ID, "reject"], { answers: ["y"] });
    expect(yes.code).toBe(0);
    expect(posts()).toEqual([{ decision: "reject", item_ver: "iv_A1B2C3D4E5F6G7H8.4.0" }]);
  });

  it("a decision that does not fit the item: the ones that do, nothing sent", async () => {
    const change = { ...awaiting("iv_A1B2C3D4E5F6G7H8.4.0"), type: "schema_change" };
    queue([change], []);
    seen.length = 0;
    asked.length = 0;
    const r = await cli(["pending", "resolve", ID, "keep"], { answers: ["y"] });
    expect(r.code).not.toBe(0);
    expect(asked).toEqual([]);
    expect(seen.map((x) => x.method)).toEqual(["GET"]);
    expect(r.err).toContain(TEXTS.decisionNotFor("schema_change", ["confirm", "reject"]));
  });

  it("an item a deletion still pending blocks: shown, nothing asked, nothing sent; 5", async () => {
    const blocked = {
      ...awaiting("iv_A1B2C3D4E5F6G7H8.4.0"),
      decisions: [],
      blocked: {
        reason: "pending_deletion",
        deletions: ["pi_4KWKRM296X61WJ8V"],
        expires_at: "2026-11-11T21:05:00.000Z",
      },
    };
    queue([blocked], []);
    seen.length = 0;
    bodies.length = 0;
    asked.length = 0;
    const r = await cli(["pending", "resolve", ID, "confirm"], { answers: ["y"] });
    expect(r.code).toBe(5);
    expect(asked).toEqual([]);
    expect(seen.map((x) => x.method)).toEqual(["GET"]);
    expect(r.err).toContain("affected by a deletion still pending (pi_4KWKRM296X61WJ8V");
  });

  it("an undo of what is the first creation by now: confirm is not asked or sent, 5; rejected as usual", async () => {
    const refused = {
      ...awaiting("iv_A1B2C3D4E5F6G7H8.4.0"),
      decisions: ["reject"],
      decisions_refused: [{ decision: "confirm", reason: "first_creation" }],
    };
    queue([refused], []);
    seen.length = 0;
    bodies.length = 0;
    asked.length = 0;
    const r = await cli(["pending", "resolve", ID, "confirm"], { answers: ["y"] });
    expect(r.code).toBe(5);
    expect(asked).toEqual([]);
    expect(seen.map((x) => x.method)).toEqual(["GET"]);
    expect(r.err).toContain("cannot be confirmed: after a deletion");
    expect(r.err).toContain("choices: reject");
    queue([refused], [[200, resolved("iv_A1B2C3D4E5F6G7H8.7.0")]]);
    seen.length = 0;
    const rejected = await cli(["pending", "resolve", ID, "reject"], { answers: ["y"] });
    expect(rejected.code).toBe(0);
    expect(seen.map((x) => x.method)).toEqual(["GET", "POST"]);
    // A reason not known here: that it cannot be, and no why.
    queue([{ ...refused, decisions_refused: [{ decision: "confirm", reason: "later" }] }], []);
    const later = await cli(["pending", "resolve", ID, "confirm"], { answers: ["y"] });
    expect(later.code).toBe(5);
    expect(later.err).toContain("cannot be done now: confirm");
    queue(
      [{ ...refused, decisions_refused: [{ decision: "confirm", reason: "row_left_absent" }] }],
      [],
    );
    const left = await cli(["pending", "resolve", ID, "confirm"], { answers: ["y"] });
    expect(left.code).toBe(5);
    expect(left.err).toContain(
      "cannot be confirmed: it would leave the entity without a value on any day",
    );
    queue(
      [
        {
          ...refused,
          decisions_refused: [
            { decision: "confirm", reason: "required_left_empty", fields: ["on"] },
          ],
        },
      ],
      [],
    );
    const empty = await cli(["pending", "resolve", ID, "confirm"], { answers: ["y"] });
    expect(empty.err).toContain("it would leave a required field without a value (on)");
  });

  it("changed between the question and the answer: shown again, asked again, sent with the new version", async () => {
    const mismatch = {
      error: {
        code: "confirmation_mismatch",
        message: "changed",
        current: awaiting("iv_A1B2C3D4E5F6G7H8.6.0"),
      },
    };
    queue(
      [awaiting("iv_A1B2C3D4E5F6G7H8.4.0")],
      [
        [409, mismatch],
        [200, resolved("iv_A1B2C3D4E5F6G7H8.7.0")],
      ],
    );
    seen.length = 0;
    bodies.length = 0;
    const r = await cli(["pending", "resolve", ID, "confirm"], { answers: ["y", "y"] });
    expect(r.code).toBe(0);
    expect(posts().map((b) => (b as { item_ver: string }).item_ver)).toEqual([
      "iv_A1B2C3D4E5F6G7H8.4.0",
      "iv_A1B2C3D4E5F6G7H8.6.0",
    ]);
    expect(r.err).toContain(TEXTS.changedSince);
  });

  it("changed under every one of three questions: its own words, not done (8)", async () => {
    const mismatch = (v: string) => ({
      error: { code: "confirmation_mismatch", message: "changed", current: awaiting(v) },
    });
    queue(
      [awaiting("iv_A1B2C3D4E5F6G7H8.4.0")],
      [
        [409, mismatch("iv_A1B2C3D4E5F6G7H8.5.0")],
        [409, mismatch("iv_A1B2C3D4E5F6G7H8.6.0")],
        [409, mismatch("iv_A1B2C3D4E5F6G7H8.7.0")],
      ],
    );
    seen.length = 0;
    bodies.length = 0;
    const r = await cli(["pending", "resolve", ID, "confirm"], { answers: ["y", "y", "y"] });
    expect(r.code).toBe(8);
    expect(posts()).toHaveLength(3);
    expect(r.err.endsWith(`${TEXTS.keptChanging}\n`)).toBe(true);
    expect(r.err).not.toContain(`${TEXTS.declined}\n`);
  });

  it("--item-ver older than the item: said so, and the version shown is the one sent", async () => {
    queue([awaiting("iv_A1B2C3D4E5F6G7H8.6.0")], [[200, resolved("iv_A1B2C3D4E5F6G7H8.7.0")]]);
    bodies.length = 0;
    seen.length = 0;
    const r = await cli(
      ["pending", "resolve", ID, "confirm", "--item-ver", "iv_A1B2C3D4E5F6G7H8.4.0"],
      { answers: ["y"] },
    );
    expect(r.code).toBe(0);
    expect(r.err).toContain(TEXTS.changedSince);
    expect((posts()[0] as { item_ver: string }).item_ver).toBe("iv_A1B2C3D4E5F6G7H8.6.0");
  });

  it("declined, or stdin ends: not done (8), nothing sent", async () => {
    for (const answers of [["n"], [""], []]) {
      queue([awaiting("iv_A1B2C3D4E5F6G7H8.4.0")], []);
      seen.length = 0;
      const r = await cli(["pending", "resolve", ID, "confirm"], { answers });
      expect(r.code).toBe(8);
      expect(seen.map((x) => x.method)).toEqual(["GET"]);
    }
  });

  it("no terminal and no --yes: not done (8), nothing asked or read", async () => {
    seen.length = 0;
    asked.length = 0;
    const r = await cli(["pending", "resolve", ID, "confirm"], { stdinIsTTY: false });
    expect(r.code).toBe(8);
    expect(r.err).toBe(`${TEXTS.noTerminal}\n`);
    expect(seen).toHaveLength(0);
    expect(asked).toHaveLength(0);
  });

  it("--yes: the --item-ver given, as it is, the item not read; without it, not done (8)", async () => {
    queue([], [[200, resolved("iv_A1B2C3D4E5F6G7H8.5.0")]]);
    seen.length = 0;
    bodies.length = 0;
    const r = await cli([
      "pending",
      "resolve",
      ID,
      "confirm",
      "--yes",
      "--item-ver",
      "iv_A1B2C3D4E5F6G7H8.4.0",
    ]);
    expect(r.code).toBe(0);
    expect(seen.map((x) => x.method)).toEqual(["POST"]);
    expect(posts()).toEqual([{ decision: "confirm", item_ver: "iv_A1B2C3D4E5F6G7H8.4.0" }]);
    seen.length = 0;
    const none = await cli(["pending", "resolve", ID, "confirm", "--yes"]);
    expect(none.code).toBe(8);
    expect(seen).toHaveLength(0);
  });

  it("an item closed already: said how, 3, nothing sent", async () => {
    const closed = {
      ...awaiting("iv_A1B2C3D4E5F6G7H8.5.0", "resolved"),
      resolution: { decision: "reject", seq: 9, at: "2026-11-10T19:00:00.000Z", actor },
    };
    queue([closed], []);
    seen.length = 0;
    const r = await cli(["pending", "resolve", ID, "confirm"], { answers: ["y"] });
    expect(r.code).toBe(3);
    expect(r.err).toContain("resolved: reject (#9");
    expect(seen.map((x) => x.method)).toEqual(["GET"]);
  });

  it("a conflict, take_candidate, several candidates: asked which (a wrong answer asked again)", async () => {
    const conflict = {
      ...awaiting("iv_A1B2C3D4E5F6G7H8.4.0"),
      type: "conflict",
      reason: "stale_write",
      decisions: ["keep_effective", "take_candidate", "take_previous"],
      effective: { seq: 3, actor, values: { amount: { value: "4", unit: "CNY" } }, exists: true },
      candidates: [
        {
          index: 0,
          seq: 4,
          actor,
          intent: "update",
          ver: "v3.0",
          values: { amount: { value: "5", unit: "CNY" } },
          cause: "stale_write",
        },
        {
          index: 1,
          seq: 5,
          actor,
          intent: "update",
          ver: "v3.0",
          values: { amount: { value: "6", unit: "CNY" } },
          cause: "stale_write",
        },
      ],
      previous: { seq: 2, exists: true, values: { amount: { value: "1", unit: "CNY" } } },
      reverted_by_previous: [],
    };
    queue(
      [conflict],
      [
        [
          200,
          { ...resolved("iv_A1B2C3D4E5F6G7H8.5.0"), type: "conflict", decision: "take_candidate" },
        ],
      ],
    );
    bodies.length = 0;
    seen.length = 0;
    asked.length = 0;
    const r = await cli(["pending", "resolve", ID, "take_candidate"], { answers: ["7", "1", "y"] });
    expect(r.code).toBe(0);
    expect(asked).toEqual([
      `${TEXTS.candidateNumber} (0, 1): `,
      `${TEXTS.candidateNumber} (0, 1): `,
      `take_candidate ${ID}? [y/N] `,
    ]);
    expect((posts()[0] as { candidate: number }).candidate).toBe(1);
  });

  it("a decision that does not fit the item: the decisions that do, 2, nothing sent", async () => {
    const conflict = {
      ...awaiting("iv_A1B2C3D4E5F6G7H8.4.0"),
      type: "conflict",
      reason: "stale_write",
      decisions: ["keep_effective", "take_candidate", "take_previous"],
    };
    queue([conflict], []);
    seen.length = 0;
    const r = await cli(["pending", "resolve", ID, "keep"], { answers: ["y"] });
    expect(r.code).toBe(2);
    expect(r.err).toContain("keep_effective, take_candidate or take_previous");
    expect(r.err).not.toContain("later version");
    expect(seen.map((x) => x.method)).toEqual(["GET"]);
    // The decisions this version takes include a flagged record's.
    expect(TEXTS.decisionNotYet).toContain("keep and revoke (a flagged record)");
  });

  it("--yes and a conflict with candidates unnamed: the service's refusal, the candidates listed, 2", async () => {
    queue(
      [],
      [
        [
          400,
          {
            error: {
              code: "invalid_argument",
              reason: "candidate_required",
              message: "name one",
              candidate_choices: [
                { index: 0, seq: 4, actor },
                { index: 1, seq: 5, actor },
              ],
            },
          },
        ],
      ],
    );
    const r = await cli([
      "pending",
      "resolve",
      ID,
      "take_candidate",
      "--yes",
      "--item-ver",
      "iv_A1B2C3D4E5F6G7H8.4.0",
    ]);
    expect(r.code).toBe(2);
    expect(r.err).toContain("  --candidate 0 (#4)");
    expect(r.err).toContain("  --candidate 1 (#5)");
  });

  it("a replay: already resolved so, nothing new, 0", async () => {
    queue([], [[200, { ...resolved("iv_A1B2C3D4E5F6G7H8.5.0"), replayed: true }]]);
    const r = await cli([
      "pending",
      "resolve",
      ID,
      "confirm",
      "--yes",
      "--item-ver",
      "iv_A1B2C3D4E5F6G7H8.4.0",
    ]);
    expect(r.code).toBe(0);
    expect(r.out).toContain(
      `${ID} awaiting_confirmation was already resolved as confirm; nothing new was recorded`,
    );
  });

  it("a mismatch with --yes: 3, and the version the item is at now", async () => {
    queue(
      [],
      [
        [
          409,
          {
            error: {
              code: "confirmation_mismatch",
              message: "changed",
              current: awaiting("iv_A1B2C3D4E5F6G7H8.6.0"),
            },
          },
        ],
      ],
    );
    const r = await cli([
      "pending",
      "resolve",
      ID,
      "confirm",
      "--yes",
      "--item-ver",
      "iv_A1B2C3D4E5F6G7H8.4.0",
    ]);
    expect(r.code).toBe(3);
    expect(r.err).toContain(`${TEXTS.itemVersionNow} iv_A1B2C3D4E5F6G7H8.6.0`);
  });

  it("the connection broken after the request went: where to see whether it took effect", async () => {
    answer = (req) => req.socket.destroy();
    const r = await cli([
      "pending",
      "resolve",
      ID,
      "confirm",
      "--yes",
      "--item-ver",
      "iv_A1B2C3D4E5F6G7H8.4.0",
    ]);
    expect(r.code).toBe(7);
    expect(r.err).toContain(TEXTS.unknownOutcome);
  });

  it("--evidence-json: segments, or the object form, sent with the decision", async () => {
    const file = join(root, "evidence.json");
    writeFileSync(file, JSON.stringify([{ kind: "user_message", text: "yes, 3000" }]));
    queue([], [[200, resolved("iv_A1B2C3D4E5F6G7H8.5.0")]]);
    bodies.length = 0;
    seen.length = 0;
    await cli([
      "pending",
      "resolve",
      ID,
      "confirm",
      "--yes",
      "--item-ver",
      "iv_A1B2C3D4E5F6G7H8.4.0",
      "--evidence-json",
      file,
    ]);
    expect(posts()).toEqual([
      {
        decision: "confirm",
        item_ver: "iv_A1B2C3D4E5F6G7H8.4.0",
        evidence: [{ kind: "user_message", text: "yes, 3000" }],
      },
    ]);
  });

  it.each([
    [["pending", "resolve", ID], TEXTS.resolveArgs],
    [["pending", "resolve", "pi_short", "confirm"], TEXTS.resolveArgs],
    [["pending", "resolve", `${ID}\u001b[2J`, "confirm"], TEXTS.resolveArgs],
    [["pending", "resolve", ID, "cancel"], TEXTS.decisionNotYet],
    [["pending", "resolve", ID, "take_candidate", "--candidate", "x"], TEXTS.candidateBad],
    [
      ["pending", "resolve", ID, "confirm", "--evidence-json", "/nonexistent.json"],
      TEXTS.evidenceBad,
    ],
  ])("%j: 2", async (argv, text) => {
    seen.length = 0;
    const r = await cli(argv, { answers: ["y"] });
    expect(r.code).toBe(2);
    expect(r.err).toBe(`${TEXTS.usageError(text)}\n`);
    expect(seen).toHaveLength(0);
  });

  it("an item of a kind this version does not resolve (flagged): 2 after reading it, nothing sent", async () => {
    queue([{ ...awaiting("iv_A1B2C3D4E5F6G7H8.4.0"), type: "flagged" }], []);
    seen.length = 0;
    const r = await cli(["pending", "resolve", ID, "confirm"], { answers: ["y"] });
    expect(r.code).toBe(2);
    expect(seen.map((x) => x.method)).toEqual(["GET"]);
  });
});

describe("usage", () => {
  it.each([
    [["nope"], TEXTS.unknownCommand],
    [["slot", "list", "--profile", "Cloud"], TEXTS.usageError(TEXTS.profileBad)],
    [["slot", "list", "--profile", "../x"], TEXTS.usageError(TEXTS.profileBad)],
    [["slot", "list", "--limit", "0"], TEXTS.usageError(TEXTS.limitInvalid)],
    [
      ["slot", "list", "--untrusted-tags", "sometimes"],
      TEXTS.usageError(TEXTS.untrustedTagsInvalid),
    ],
  ])("%j: 2", async (argv, text) => {
    seen.length = 0;
    const r = await cli(argv);
    expect(r.code).toBe(2);
    expect(r.err).toBe(`${text}\n`);
    expect(seen).toHaveLength(0);
  });

  it("an unknown option, no command: 2; --help: the usage, 0", async () => {
    expect((await cli(["slot", "list", "--nope"])).code).toBe(2);
    expect((await cli([])).code).toBe(2);
    // A command with a usage of its own: setup gives its options, not the commands' list.
    const own = await cli(["setup", "--help"]);
    expect(own.code).toBe(0);
    expect(own.out).toContain("usage: saveslot setup ");
    expect(own.out).toContain("--yes                  ask nothing: what is not given is not done");
    expect(own.out).not.toContain("slot list ");
    const h = await cli(["--help"]);
    expect(h.code).toBe(0);
    expect(h.out).toBe(`${TEXTS.usage}\n`);
    // The commands' list names the server mode's commands, which the daemon package has.
    expect(TEXTS.usage).toContain("\n  server init | start | restore | user ");
  });

  it("<command> --help: that command's own lines and the options, not the whole list", async () => {
    // The commands by their new spellings (06 §4); an old one's word has no lines of its own.
    const words = [...new Set([...CURRENT_OPTIONS.keys()].map((n) => n.split(" ")[0] as string))];
    expect(words.length).toBeGreaterThan(15);
    for (const word of words.filter((w) => w !== "setup")) {
      const r = await cli([word, "--help"]);
      expect([word, r.code]).toEqual([word, 0]);
      const lines = r.out.split("\n");
      expect(lines[0]).toBe("usage:");
      // Every command line shown is this word's; the options follow.
      const commandLines = lines.filter((l) => /^ {2}\S/.test(l));
      expect(commandLines.length).toBeGreaterThan(0);
      for (const l of commandLines) expect([word, l.slice(2).split(" ")[0]]).toEqual([word, word]);
      expect(r.out).toContain("options: --home <dir>");
      expect(r.out.length).toBeLessThan(TEXTS.usage.length);
    }
    // A two-word command: the lines of its first word, the others of that word with it.
    const pending = await cli(["pending", "show", "--help"]);
    expect(pending.out).toContain("  pending resolve <pi_…>");
    expect(pending.out).toContain("  pending show <pi_…>");
    expect(pending.out).not.toContain("  slot list");
    // The lines that go on from a command's line come with it, and with no other command.
    expect((await cli(["record", "read", "--help"])).out).toContain(
      "quote a condition with < or >",
    );
    const exp = await cli(["export", "--help"]);
    expect(exp.out).toContain("--encrypt: an age file under a passphrase");
    expect(exp.out).not.toContain("  import ");
    const imp = await cli(["import", "--help"]);
    expect(imp.out).toContain("  import <file>…");
    expect(imp.out).not.toContain("--encrypt");
    // The service commands' line: each of its words gets it, `init` no more than `start`.
    for (const word of ["init", "start", "stop", "status", "config", "mcp"]) {
      const r = await cli([word, "--help"]);
      expect([word, r.out]).toEqual([
        word,
        expect.stringContaining("  init | start | stop | status"),
      ]);
      expect([word, r.out.length < TEXTS.usage.length]).toEqual([word, true]);
    }
    // A ` | ` after a command's two words separates its own words, not commands.
    expect((await cli(["uninstall", "--help"])).out).toBe(`${TEXTS.usage}\n`);
    expect((await cli(["use", "--help"])).out).toBe(`${TEXTS.usage}\n`);
    // A word that is no command: the whole list.
    expect((await cli(["nope", "--help"])).out).toBe(`${TEXTS.usage}\n`);
  });

  it("SAVESLOT_TOKEN not a connection token: 6, the text names the variable and what it holds", async () => {
    for (const [value, code] of [
      ["", "token_empty"],
      [`sls_${"A".repeat(43)}`, "token_session"],
      ["slt_short", "token_malformed"],
    ] as const) {
      seen.length = 0;
      const r = await cli(["slot", "list"], { env: { SAVESLOT_TOKEN: value } });
      expect([code, r.code, r.err]).toEqual([code, 6, `${TEXTS.credential(code)}\n`]);
      expect(r.err).toContain("SAVESLOT_TOKEN");
      expect(seen).toHaveLength(0);
    }
  });

  it("schema templates needs no service and no credential", async () => {
    seen.length = 0;
    const r = await cli(["slot", "templates"], { env: {} });
    expect(r.code).toBe(0);
    expect(r.out.split("\n")[0]).toMatch(/^running +/);
    expect(seen).toHaveLength(0);
  });
});
