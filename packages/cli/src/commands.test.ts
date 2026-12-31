// The command names and who may run them (06-cli §2, §4, §8.3): commands named "group action",
// one to one with the MCP tools but for the listed ones; the old spellings, which run as the new
// commands and say so on stderr; `--yes` on the listed commands only; the business writes, with a
// connection instance's token only and the tool's own arguments; the user's own commands, refused
// while SAVESLOT_TOKEN is set; `connect shell`, `help agent`, the channels, `slot definition` and
// `slot change`. A stand-in service answers on the home's socket.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ALL_TOOLS,
  commandHelp,
  commandOf,
  NOT_IN_THIS_VERSION,
  renderAgentRules,
  TOOL_NAMES,
} from "@fluxvita/saveslot-client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CURRENT_OPTIONS, NO_TOOL, OLD_SPELLINGS, run, TAKES_YES } from "./run.ts";
import { TEXTS } from "./texts.ts";

const TOOL_HELP = commandHelp();

const TOKEN = `slt_${"A".repeat(43)}`;
const SESSION = `sls_${"S".repeat(43)}`;
const NEW = `slt_${"N".repeat(43)}`;

const root = mkdtempSync(join(tmpdir(), "saveslot-commands-"));
const home = join(root, "home");
const seen: {
  method: string;
  url: string;
  auth: string;
  body: unknown;
  headers: IncomingMessage["headers"];
}[] = [];
let answer: (req: IncomingMessage, res: ServerResponse, body: unknown) => void;
let server: Server;

const json = (res: ServerResponse, status: number, v: unknown) =>
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(v));

beforeAll(async () => {
  mkdirSync(join(home, "run"), { recursive: true, mode: 0o700 });
  mkdirSync(join(home, "credentials"), { recursive: true, mode: 0o700 });
  writeFileSync(join(home, "credentials", "session"), SESSION, { mode: 0o600 });
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      const body = text === "" ? undefined : JSON.parse(text);
      seen.push({
        method: req.method ?? "",
        url: req.url ?? "",
        auth: req.headers["authorization"] ?? "",
        body,
        headers: req.headers,
      });
      answer(req, res, body);
    });
  });
  await new Promise<void>((r) => server.listen(join(home, "run", "saveslot.sock"), r));
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  rmSync(root, { recursive: true, force: true });
});
beforeEach(() => {
  seen.length = 0;
});

async function cli(
  argv: string[],
  o: { token?: boolean | string; stdin?: string } = {},
): Promise<{ code: number; out: string; err: string }> {
  let out = "";
  let err = "";
  const code = await run(
    ["--home", home, ...argv],
    o.token === true
      ? { SAVESLOT_TOKEN: TOKEN }
      : typeof o.token === "string"
        ? { SAVESLOT_TOKEN: o.token }
        : {},
    {
      out: (s) => {
        out += s;
      },
      err: (s) => {
        err += s;
      },
      stdoutIsTTY: false,
      stderrIsTTY: false,
      stdinIsTTY: false,
      version: "9.8.0",
      ...(o.stdin !== undefined ? { readStdin: async () => o.stdin as string } : {}),
    },
  );
  return { code, out, err };
}

describe("the commands and the MCP tools, one to one (06 §4)", () => {
  /** The commands with an MCP tool: every new spelling not listed as having none. */
  const withTool = [...CURRENT_OPTIONS.keys()].filter((c) => !NO_TOOL.has(c) && c !== "pending");

  it("every tool has its command, and every command not listed has its tool", () => {
    // The tools of this version: one it does not offer has no command registered either.
    const offered = [...ALL_TOOLS];
    const commands = new Set(CURRENT_OPTIONS.keys());
    for (const tool of offered) {
      expect(commands, tool).toContain(commandOf(tool).slice("saveslot ".length));
    }
    for (const tool of NOT_IN_THIS_VERSION) {
      expect(commands, tool).not.toContain(commandOf(tool).slice("saveslot ".length));
    }
    const tools = new Set<string>(offered.map((t) => commandOf(t).slice("saveslot ".length)));
    for (const c of withTool) expect(tools, c).toContain(c);
    expect(withTool).toHaveLength(offered.length);
  });

  it("the ones with none are of the list, and have no tool", () => {
    const tools = new Set<string>(TOOL_NAMES.map((t) => commandOf(t).slice("saveslot ".length)));
    for (const c of NO_TOOL) {
      expect(CURRENT_OPTIONS.has(c), c).toBe(true);
      expect(tools.has(c), c).toBe(false);
    }
  });

  it("each old spelling runs as a command of the new spellings", () => {
    for (const [old, now] of OLD_SPELLINGS) {
      expect(CURRENT_OPTIONS.has(now), old).toBe(true);
      expect(CURRENT_OPTIONS.has(old), old).toBe(false);
    }
  });
});

describe("--yes (06 §4, global options)", () => {
  it("is taken by exactly the listed commands", () => {
    const taking = [...CURRENT_OPTIONS].filter(([, o]) => o.includes("yes")).map(([c]) => c);
    expect(new Set(taking)).toEqual(TAKES_YES);
  });

  it("given to any other command: a usage error, 2, nothing sent", async () => {
    for (const argv of [
      ["slot", "list", "--yes"],
      ["record", "read", "t", "--yes"],
      ["help", "agent", "--yes"],
      ["source", "find", "--yes"],
    ]) {
      const r = await cli(argv);
      expect([argv.join(" "), r.code]).toEqual([argv.join(" "), 2]);
      expect(r.err).toBe(`${TEXTS.usageError(TEXTS.optionNotHere("yes"))}\n`);
    }
    expect(seen).toEqual([]);
  });
});

describe("old spellings (06 §4)", () => {
  const LIST = { level: "list", total: 0, slots: [] };
  const QUERY = { table: "ledger.expenses", slot: "ledger", sv: 1, total: 0, rows: [] };

  it.each([
    [["query", "ledger.expenses"], "query", "record read", "POST /v1/query"],
    [["sql", "SELECT 1"], "sql", "record sql", "POST /v1/sql"],
    [["sources"], "sources", "source find", "GET /v1/sources"],
    [["sources", "search", "lunch"], "sources search", "source find", "GET /v1/sources"],
    [
      ["slot", "show", "ledger", "expenses"],
      "slot show",
      "slot describe",
      "GET /v1/slots/ledger/tables/expenses",
    ],
    [["schema", "get", "ledger"], "schema get", "slot definition", "GET /v1/slots/ledger/schema"],
  ])("%j: runs as the new command, and says so on stderr", async (argv, old, now, request) => {
    answer = (req, res) => {
      const u = req.url ?? "";
      if (u.startsWith("/v1/query")) return json(res, 200, QUERY);
      if (u.startsWith("/v1/sql")) return json(res, 200, { columns: [], rows: [], slots: [] });
      if (u.startsWith("/v1/sources")) return json(res, 200, { total: 0, sources: [] });
      if (u.endsWith("/schema"))
        return json(res, 200, { level: "schema", slot: "ledger", sv: 1, document: {}, policy: {} });
      return json(res, 200, { level: "table", tables: [] });
    };
    const r = await cli(argv, { token: true });
    expect(r.err.split("\n")[0]).toBe(TEXTS.oldSpelling(old, now));
    expect(`${seen[0]?.method} ${seen[0]?.url.split("?")[0]}`).toBe(request);
    expect(r.code).toBe(0);
  });

  it("the new spellings say nothing of the kind", async () => {
    answer = (_, res) => json(res, 200, LIST);
    const r = await cli(["slot", "list"], { token: true });
    expect(r.code).toBe(0);
    expect(r.err).toBe("");
  });

  it("schema draft <file>: slot change when the document carries a slot ID, slot create otherwise", async () => {
    const DRAFT = {
      draft: "dr_1",
      slot: "ledger",
      slot_id: `sl_${"1".repeat(26)}`,
      target_sv: 2,
      document: { tables: [] },
      changes: [],
      impact: { rows_affected: 0, derived_changed: [] },
      outcome: "applied",
      sv: 2,
    };
    answer = (_, res) => json(res, 200, DRAFT);
    const changed = join(root, "changed.json");
    writeFileSync(
      changed,
      JSON.stringify({ slot: "ledger", slot_id: DRAFT.slot_id, base_version: 1 }),
    );
    const created = join(root, "created.json");
    writeFileSync(created, JSON.stringify({ slot: "ledger", base_version: null, tables: [] }));
    const a = await cli(["schema", "draft", changed]);
    expect(a.code).toBe(0);
    expect(a.out).toContain(TEXTS.changedSlot);
    const b = await cli(["schema", "draft", created]);
    expect(b.code).toBe(0);
    expect(b.out).toContain(TEXTS.created);
    expect(seen.map((x) => `${x.method} ${x.url}`)).toEqual(["POST /v1/drafts", "POST /v1/drafts"]);
  });
});

describe("who may run a command (06 §2, §8.3)", () => {
  it("policy show runs with a connection token too: not the user's only (06 §4)", async () => {
    const POLICY = {
      slot: "health",
      slot_id: `sl_${"1".repeat(26)}`,
      version: 1,
      auto_apply: ["add_table"],
      undo_revoke_others: "apply",
    };
    answer = (_, res) => json(res, 200, POLICY);
    const r = await cli(["policy", "show", "health", "--json"], { token: true });
    expect(r.code).toBe(0);
    expect(r.err).toBe("");
    expect(seen.map((x) => `${x.method} ${x.url} ${x.auth}`)).toEqual([
      `GET /v1/slots/health/policy Bearer ${TOKEN}`,
    ]);
    expect(JSON.parse(r.out)).toEqual(POLICY);
  });

  it.each([
    ["write", { sv: 1, ops: [{ intent: "insert", table: "t", set: { a: 1 } }] }],
    ["undo", { table: "t", row: `r_${"4".repeat(26)}`, undo: 1 }],
    ["upsert", { table: "t", records: [{ key: { id: "1" }, set: { a: 1 } }] }],
  ])(
    "record %s with SAVESLOT_TOKEN set but empty: refused by the credential (token_empty, 6), not the connection check; nothing sent",
    async (w, args) => {
      const r = await cli(["record", w, "--args", JSON.stringify(args)], { token: "" });
      expect(r.code).toBe(6);
      // The variable is set, so the connection check lets it by; the client refuses its value.
      expect(r.err).not.toContain(TEXTS.writeNeedsToken);
      expect(r.err).toContain(TEXTS.credential("token_empty"));
      expect(seen).toEqual([]);
    },
  );

  it.each([
    [["connect", "claude-code", "--name", "x"]],
    [["connect", "shell", "--name", "x"]],
    [["connection", "list"]],
    [["connection", "revoke", "x", "--yes"]],
    [["slot", "remove", "health", "--yes"]],
    [["policy", "set", "health", "--allow", "add_table"]],
    [["reads"]],
    [["verify"]],
    [["export"]],
    [["import", "x.ndjson"]],
  ])("%j with SAVESLOT_TOKEN set: refused, 6, unset it; nothing sent", async (argv) => {
    const r = await cli(argv, { token: true });
    expect(r.code).toBe(6);
    expect(r.err).toBe(`${TEXTS.needsSession}\n`);
    expect(seen).toEqual([]);
  });

  it.each([["write"], ["undo"], ["upsert"]])(
    "record %s without SAVESLOT_TOKEN: refused, 6, connect shell named; nothing sent",
    async (w) => {
      const r = await cli(["record", w, "--args", "{}"]);
      expect(r.code).toBe(6);
      expect(r.err).toBe(`${TEXTS.writeNeedsToken}\n`);
      expect(r.err).toContain("saveslot connect shell");
      expect(seen).toEqual([]);
    },
  );
});

describe("record write, undo, upsert: the tool's arguments, as the contract's write (06 §2)", () => {
  const R = `r_${"4".repeat(26)}`;
  const RECEIPT = {
    status: "saved",
    sv: 1,
    seq: 41,
    ops: [
      {
        target: { table: "health.runs", row: R },
        intent: "insert",
        ver: "v41.0",
        fields: { distance: { result: "applied", after: { value: "5", unit: "km" } } },
      },
    ],
    derived: [],
    derived_total: 0,
    pending: [],
    superseded: [],
  };
  const writes = (status = 200, body: unknown = RECEIPT) => {
    answer = (_, res) => json(res, status, body);
  };
  const ARGS = {
    sv: 1,
    evidence: [{ kind: "user_message", text: "ran 5 km" }],
    ops: [{ intent: "insert", table: "health.runs", set: { distance: "5 km" } }],
    premises: [{ op: 0, clear: true }],
    task: "run-log",
    idempotency_key: "k-1",
  };

  it.each([
    [
      "write",
      ARGS,
      {
        sv: 1,
        evidence: ARGS.evidence,
        ops: [{ ...ARGS.ops[0], premises: [] }],
      },
    ],
    [
      "undo",
      { table: "health.runs", row: R, undo: 41, include_later: true },
      { ops: [{ table: "health.runs", row: R, revert: { undo: 41, include_later: true } }] },
    ],
    [
      "upsert",
      { table: "health.runs", records: [{ key: { source_id: "w-1" }, set: { minutes: 30 } }] },
      {
        ops: [
          {
            intent: "update",
            table: "health.runs",
            external_key: { source_id: "w-1" },
            set: { minutes: 30 },
          },
        ],
      },
    ],
  ])(
    "record %s --args: POST /v1/writes with the tool's arguments as write takes them",
    async (w, args, body) => {
      writes();
      const r = await cli(["record", w, "--args", JSON.stringify(args)], { token: true });
      expect(r.code).toBe(0);
      expect(seen).toHaveLength(1);
      expect(`${seen[0]?.method} ${seen[0]?.url}`).toBe("POST /v1/writes");
      expect(seen[0]?.auth).toBe(`Bearer ${TOKEN}`);
      expect(seen[0]?.body).toEqual(body);
      expect(r.out).toContain("Saved as #41");
      expect(r.out).toContain("saveslot record undo");
      expect(r.out).not.toMatch(/record_undo|record_write/);
    },
  );

  it("task and idempotency_key go as the call's headers", async () => {
    writes();
    await cli(["record", "write", "--args", JSON.stringify(ARGS)], { token: true });
    expect(seen[0]?.headers["x-task-id"]).toBe("run-log");
    expect(seen[0]?.headers["idempotency-key"]).toBe("k-1");
  });

  it("a source_ref segment, which MCP does not take yet, goes on as the CLI takes it (07-scope-v1)", async () => {
    writes();
    const sourceRef = { kind: "source_ref", source: `s_${"1".repeat(16)}` };
    const args = { ...ARGS, evidence: [sourceRef], op_evidence: [{ op: 0, ...sourceRef }] };
    const r = await cli(["record", "write", "--args", JSON.stringify(args)], { token: true });
    expect(r.code).toBe(0);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.body).toMatchObject({ evidence: [sourceRef] });
  });

  it("--args -: the arguments from stdin; --json: the contract's receipt", async () => {
    writes();
    const r = await cli(["record", "write", "--args", "-", "--json"], {
      token: true,
      stdin: JSON.stringify(ARGS),
    });
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out)).toEqual(RECEIPT);
  });

  it("refused by the service: exit by its code, the parameter as the tool names it", async () => {
    writes(409, { error: { code: "read_first", message: "read it first" } });
    const a = await cli(["record", "write", "--args", JSON.stringify(ARGS)], { token: true });
    expect(a.code).toBe(3);
    writes(400, {
      error: {
        code: "invalid_argument",
        message: "no",
        reason: "malformed",
        param: "ops/0/revert/undo",
      },
    });
    const b = await cli(
      ["record", "undo", "--args", JSON.stringify({ table: "t", row: R, undo: 1 }), "--json"],
      { token: true },
    );
    expect(b.code).toBe(5);
    expect(JSON.parse(b.out).error.param).toBe("undo");
  });

  it("a detail of record upsert's names its record, as MCP does (05 §6); record write keeps op", async () => {
    const refused = {
      error: {
        code: "validation_failed",
        message: "no",
        details: [{ op: 2, field: "minutes", code: "type_mismatch" }],
      },
    };
    writes(400, refused);
    const u = await cli(
      [
        "record",
        "upsert",
        "--args",
        JSON.stringify({ table: "t", records: [{ key: { id: "1" }, set: { a: 1 } }] }),
      ],
      { token: true },
    );
    expect(u.err).toContain("record 2");
    expect(u.err).not.toMatch(/\bop 2\b/);
    writes(400, refused);
    const w = await cli(["record", "write", "--args", JSON.stringify(ARGS)], { token: true });
    expect(w.err).toContain("op 2");
  });

  it.each([
    [{ ...ARGS, mode: "job" }, "mode"],
    [{ ...ARGS, ops: [{ ...ARGS.ops[0], revert: { undo: 1 } }] }, "ops/0/revert"],
    [{ table: "t", records: [{ key: {}, row: R }] }, "records/0/row"],
  ])(
    "what the tool does not take: invalid_argument (5), named, nothing sent",
    async (args, param) => {
      const tool = "records" in args ? "upsert" : "write";
      const r = await cli(["record", tool, "--args", JSON.stringify(args), "--json"], {
        token: true,
      });
      expect(r.code).toBe(5);
      expect(JSON.parse(r.out).error).toMatchObject({ code: "invalid_argument", param });
      expect(seen).toEqual([]);
    },
  );

  it.each([
    [["record", "write"], TEXTS.argsMissing],
    [["record", "write", "--args", "[1]"], TEXTS.argsBad],
    [["record", "write", "--args", "not json"], TEXTS.argsBad],
    [["record", "write", "x", "--args", "{}"], TEXTS.argsMissing],
  ])("%j: a usage error, 2, nothing sent", async (argv, text) => {
    const r = await cli(argv, { token: true });
    expect(r.code).toBe(2);
    expect(r.err).toBe(`${TEXTS.usageError(text)}\n`);
    expect(seen).toEqual([]);
  });
});

describe("saveslot help agent (06 §3.5)", () => {
  it("the glossary, the routing table and the rules from the one source, as commands; nothing sent", async () => {
    const r = await cli(["help", "agent"]);
    expect(r.code).toBe(0);
    // Between the first and the end line, so a reader whose host cut the output knows it did.
    expect(r.out).toBe(
      `${TEXTS.agentOutStart("help-agent", "9.8.0")}\n\n${renderAgentRules(ALL_TOOLS, { range: "all", voice: "commands" }).join("\n\n")}\n\n[saveslot:end] help-agent 9.8.0\n`,
    );
    expect(r.out.split("\n")[0]).toMatch(
      /^\[saveslot:start\] help-agent 9\.8\.0: ends with \[saveslot:end\];/,
    );
    const json = await cli(["help", "agent", "--json"]);
    expect(json.out).not.toContain("[saveslot:");
    for (const tool of TOOL_NAMES) expect(r.out).not.toMatch(new RegExp(`\\b${tool}\\b`));
    expect(r.out).toContain("saveslot pending resolve");
    expect(r.out).toContain("R8. ");
    expect(seen).toEqual([]);
    expect((await cli(["help", "agent", "x"])).code).toBe(2);
  });
});

describe("saveslot connect shell (06 §4.4, §8.3)", () => {
  it("issues with the user session, checks the new token, prints it once and where it goes", async () => {
    answer = (req, res) =>
      req.url?.startsWith("/v1/connections")
        ? json(res, 201, {
            id: "ci_01JF0000000000000000000000",
            name: "MacBook · shell",
            scopes: ["saveslot.read", "saveslot.write", "saveslot.schema"],
            via: "token",
            created_at: "2026-11-18T10:00:00Z",
            token: NEW,
          })
        : json(res, 200, { level: "list", total: 0, slots: [] });
    const r = await cli(["connect", "shell", "--name", "MacBook · shell", "--scope", "-schema"]);
    expect(r.code).toBe(0);
    expect(seen.map((x) => `${x.method} ${x.url.split("?")[0]} ${x.auth.slice(7, 11)}`)).toEqual([
      "POST /v1/connections sls_",
      "GET /v1/slots slt_",
    ]);
    expect(seen[0]?.body).toEqual({
      name: "MacBook · shell",
      scopes: ["saveslot.read", "saveslot.write"],
    });
    expect(r.out.split(NEW)).toHaveLength(2);
    expect(r.out).toContain(`SAVESLOT_TOKEN=${NEW}`);
    expect(r.out).toContain(TEXTS.shellTokenWhere);
    expect(r.err).toBe(`${TEXTS.tokenOnce}\n`);
  });

  it("without a name: a usage error, nothing sent", async () => {
    const r = await cli(["connect", "shell"]);
    expect(r.code).toBe(2);
    expect(seen).toEqual([]);
  });
});

describe("the channels (06 §4.7)", () => {
  it("channel list and channel tables: their routes, the text of the channels", async () => {
    answer = (req, res) =>
      req.url?.startsWith("/v1/channels/strava/tables")
        ? json(res, 200, {
            channel: "strava",
            tables: [
              {
                table: "activities",
                target: "strava.activities",
                link: { provider: "channels", target: "strava.activities" },
                time: { type: "event", field: "start" },
                structure_version: "3",
                fields: [
                  {
                    name: "distance",
                    type: "quantity",
                    unit: "km",
                    description: "d",
                    aliases: ["Distance", "距离"],
                  },
                ],
              },
              // Without a ready-made link: the target alone.
              {
                table: "laps",
                target: "strava.laps",
                time: { type: "none" },
                structure_version: "1",
              },
            ],
          })
        : json(res, 200, {
            channels: [
              { channel: "strava", name: "Strava", connected: false, connect_at: "https://x" },
            ],
          });
    const list = await cli(["channel", "list"]);
    expect(list.code).toBe(0);
    expect(list.out).toContain("1 channel");
    expect(list.out).toContain("not connected");
    const tables = await cli(["channel", "tables", "strava"]);
    expect(tables.code).toBe(0);
    expect(tables.out).toContain("2 tables");
    expect(tables.out).toContain("structure version");
    // What a draft's linked table puts in its link, as MCP channel_tables writes it (05 §6): one
    // line, no JSON; the provider's name is the deployment's, outside the boundary; the target inside.
    const u = (x: string) => `<untrusted-data-[0-9a-f]+>${x}</untrusted-data-[0-9a-f]+>`;
    expect(tables.out).toMatch(
      new RegExp(
        `^${u("activities")} · link: provider channels, target ${u("strava\\.activities")} · event table on `,
        "m",
      ),
    );
    expect(tables.out).toMatch(
      new RegExp(`^${u("laps")} · target ${u("strava\\.laps")} · no time field`, "m"),
    );
    // A field's aliases, each inside the boundary, as MCP channel_tables gives them (05 §6).
    expect(tables.out).toMatch(new RegExp(` · aliases: ${u("Distance")}, ${u("距离")}$`, "m"));
    expect(seen.map((x) => x.url)).toEqual(["/v1/channels", "/v1/channels/strava/tables"]);
    expect((await cli(["channel", "tables"])).code).toBe(2);
  });
});

describe("the official skills (06 §4.4)", () => {
  it("skill read: the list and one file, by their routes; --file only with an id", async () => {
    answer = (req, res) =>
      req.url?.startsWith("/v1/skills/fitness-log")
        ? json(res, 200, {
            id: "fitness-log",
            file: "SKILL.md",
            text: "---\nname: fitness-log\n---\nAsk first.",
            files: ["SKILL.md", "references/table-schemas/memory.json"],
          })
        : json(res, 200, {
            skills: [{ id: "fitness-log", description: "Records sleep and workouts." }],
          });
    const list = await cli(["skill", "read"]);
    expect(list.code).toBe(0);
    expect(list.out).toContain("Records sleep and workouts.");
    expect(list.out.trimEnd().split("\n").at(-1)).toBe(TEXTS.skillNoneFits);
    const file = await cli(["skill", "read", "fitness-log", "--file", "SKILL.md"]);
    expect(file.code).toBe(0);
    expect(file.out).toContain("Ask first.");
    expect(file.out.split("\n")[0]).toMatch(/^Skill .*fitness-log · SKILL\.md/);
    expect(file.out).toContain("references/table-schemas/memory.json");
    expect(seen.map((x) => x.url)).toEqual(["/v1/skills", "/v1/skills/fitness-log?file=SKILL.md"]);
    expect((await cli(["skill", "read", "--file", "SKILL.md"])).code).toBe(2);
    expect((await cli(["skill", "read", "a", "b"])).code).toBe(2);
  });
});

describe("slot definition and slot change (06 §4.3)", () => {
  const DOC = { slot: "ledger", slot_id: `sl_${"1".repeat(26)}`, base_version: 1, tables: [] };

  it("slot definition: the document; -o writes it to a new file, owner only, and not over one", async () => {
    answer = (_, res) =>
      json(res, 200, { level: "schema", slot: "ledger", sv: 1, document: DOC, policy: {} });
    const r = await cli(["slot", "definition", "ledger"]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out.replace(/<\/?untrusted-data-[0-9a-f]+>/g, ""))).toEqual(DOC);
    const file = join(root, "ledger.json");
    const w = await cli(["slot", "definition", "ledger", "-o", file]);
    expect(w.code).toBe(0);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(DOC);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const again = await cli(["slot", "definition", "ledger", "-o", file]);
    expect(again.code).toBe(2);
    expect(again.err).toBe(`${TEXTS.usageError(TEXTS.outputExists)}\n`);
  });

  it("slot definition: its notices on stderr, the document alone on stdout; with -o, after the file's line", async () => {
    answer = (_, res) =>
      json(res, 200, {
        level: "schema",
        slot: "ledger",
        sv: 1,
        document: DOC,
        policy: {},
        notices: [
          {
            code: "pending_items",
            slot: "ledger",
            count: 2,
            oldest_opened_at: "2026-12-01T09:00:00Z",
          },
        ],
      });
    const r = await cli(["slot", "definition", "ledger"]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out.replace(/<\/?untrusted-data-[0-9a-f]+>/g, ""))).toEqual(DOC);
    expect(r.err).toContain("saveslot pending list --slot");
    const file = join(root, "ledger-notices.json");
    const w = await cli(["slot", "definition", "ledger", "-o", file]);
    expect(w.out).toContain("saveslot pending list --slot");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(DOC);
  });

  it("slot change <file>: the document submitted as it is; each change and whether it waits", async () => {
    answer = (_, res) =>
      json(res, 200, {
        draft: "dr_1",
        slot: "ledger",
        slot_id: DOC.slot_id,
        target_sv: 2,
        document: DOC,
        changes: [
          { change: "add_table", target: { table: "ledger.trips" }, auto: true },
          {
            change: "rename_field",
            target: { table: "ledger.expenses", field: "cost" },
            from: "amount",
            auto: false,
            destructive: true,
            as_never_written: true,
          },
        ],
        impact: { rows_affected: 3, derived_changed: [{ table: "ledger.monthly", rows: 4 }] },
        outcome: "pending",
        item: { id: "pi_8VEZWJ3J7BMKMXTV", item_ver: "iv_4NQDMY7N9WMTHYFT.11.0" },
        superseded_draft: "d_8VEZWJ3J7BMKMXTV",
        affected_artifacts: [{ id: "ar_8VEZWJ3J7BMKMXTV", title: "Spending" }],
      });
    const file = join(root, "change.json");
    writeFileSync(file, JSON.stringify(DOC));
    const r = await cli(["slot", "change", file]);
    expect(r.code).toBe(0);
    expect(seen[0]?.body).toEqual({ document: DOC });
    expect(r.out).toContain(TEXTS.changeSubmitted);
    expect(r.out).toContain(TEXTS.changeAuto);
    expect(r.out).toContain(TEXTS.changeAwaits);
    expect(r.out).toContain("pi_8VEZWJ3J7BMKMXTV");
    // What MCP's receipt says, the command's too.
    expect(r.out).toContain(`${TEXTS.changeLoses} · ${TEXTS.changeAsNeverWritten}`);
    expect(r.out).toContain(TEXTS.changeLosesNothing);
    // A rename by its name before and after (04-contract-types §5.3 `SchemaChange.from`).
    expect(r.out.replace(/<\/?untrusted-data-[0-9a-f]+>/g, "")).toContain(
      "rename_field ledger.expenses.amount → cost",
    );
    expect(r.out).toContain(`${TEXTS.derivedChange} ledger.monthly 4 rows`);
    expect(r.out).toContain(
      "superseded the unconfirmed draft d_8VEZWJ3J7BMKMXTV; its item is closed",
    );
    expect(r.out).toContain("pi_8VEZWJ3J7BMKMXTV (version iv_4NQDMY7N9WMTHYFT.11.0)");
    expect(r.out).toMatch(
      /ar_8VEZWJ3J7BMKMXTV \(<untrusted-data-([0-9a-f]+)>Spending<\/untrusted-data-\1>\)/,
    );
    expect((await cli(["slot", "change"])).code).toBe(2);
  });
});

describe("a tool's command, --help (06 §3.5)", () => {
  const withTool = TOOL_NAMES.map((t) => commandOf(t).slice("saveslot ".length));

  it("every command that is a tool's has the tool description's fixed lines", () => {
    expect(Object.keys(TOOL_HELP).sort()).toEqual([...withTool].sort());
    const effects =
      /^Effect: (Read-only\.|Takes effect at once|Handles a pending item|Some changes take effect|Deletes permanently|Saves at once|Deletes the view)/;
    for (const [c, lines] of Object.entries(TOOL_HELP)) {
      expect(lines[1], c).toMatch(/^Use for: /);
      expect(lines[2], c).toMatch(effects);
      const pre = lines[3]?.startsWith("Precondition: ") === true;
      expect(pre, c).toBe(
        ["slot create", "slot change", "deletion apply", "artifact delete"].includes(c),
      );
      expect(lines[pre ? 4 : 3], c).toMatch(/^Returns: /);
      expect(lines.length - (pre ? 5 : 4), c).toBeLessThanOrEqual(3);
      // The tools named as commands.
      expect(lines.join("\n"), c).not.toMatch(new RegExp(`\\b(${TOOL_NAMES.join("|")})\\b`));
    }
  });

  it("saveslot record read --help: the group's lines, then each command's fixed lines", async () => {
    const r = await cli(["record", "read", "--help"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("  record read <table>");
    expect(r.out).toContain("saveslot record read:\n    Reads rows of one table.\n    Use for: ");
    expect(r.out).toContain("saveslot record write:\n");
    expect(r.out).toContain("Not for: totals, joins → saveslot record sql");
    expect(r.out).not.toContain("saveslot slot list:");
  });

  it("describes every command there is that is a tool's, and none this version does not have", async () => {
    const described: string[] = [];
    for (const group of new Set(withTool.map((c) => c.split(" ")[0] as string))) {
      const r = await cli([group, "--help"]);
      expect(r.code, group).toBe(0);
      for (const m of r.out.matchAll(/^saveslot ([a-z-]+(?: [a-z-]+)*):$/gm))
        described.push(m[1] as string);
    }
    expect(described.sort()).toEqual(withTool.filter((c) => CURRENT_OPTIONS.has(c)).sort());
  });
});
