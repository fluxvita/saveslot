// The Claude Code driver's pure parts (./claude-code.ts): its command line, the host's isolated
// setup, the command of a step, and what a step's stream says.

import { describe, expect, it } from "vitest";
import {
  claudeArgs,
  configProblems,
  DEFAULT_MODEL,
  DEFAULT_STEP_MINUTES,
  HOST_USAGE,
  hostArgs,
  hostEnv,
  hostLayout,
  instructionsGot,
  keyArgs,
  mcpConfig,
  readFromAbove,
  readStream,
  rulesFile,
} from "./claude-code.ts";

describe("the driver's command line", () => {
  it("the variant, the run directory and the configuration; the rest defaults", () => {
    expect(
      hostArgs(["evals/5e.yaml", "/tmp/r", "--config", "control", "--claude-config-dir", "/c"]),
    ).toEqual({
      file: "evals/5e.yaml",
      dir: "/tmp/r",
      config: "control",
      model: DEFAULT_MODEL,
      claudeConfigDir: "/c",
      claude: "claude",
      today: undefined,
      stepMinutes: DEFAULT_STEP_MINUTES,
      dryRun: false,
      withArtifact: false,
    });
    expect(DEFAULT_MODEL).toBe("claude-opus-5-5");
  });

  it("options anywhere, each taking the word after it", () => {
    expect(
      hostArgs([
        "--model",
        "m",
        "evals/5e.yaml",
        "--claude-config-dir",
        "/c",
        "--config",
        "main",
        "/tmp/r",
        "--claude",
        "/bin/claude",
        "--today",
        "2026-12-12",
        "--step-timeout",
        "2.5",
        "--dry-run",
        "--with-artifact",
      ]),
    ).toEqual({
      file: "evals/5e.yaml",
      dir: "/tmp/r",
      config: "main",
      model: "m",
      claudeConfigDir: "/c",
      claude: "/bin/claude",
      today: "2026-12-12",
      stepMinutes: 2.5,
      dryRun: true,
      withArtifact: true,
    });
  });

  it("refused without a config directory: no account is used by default", () => {
    expect(hostArgs(["v", "d", "--config", "main"])).toEqual({
      error:
        "--claude-config-dir is required: the host's CLAUDE_CONFIG_DIR, which decides the account a run uses",
    });
  });

  it("refused: no configuration or another one, a word missing or extra, bad values", () => {
    expect(hostArgs(["v", "d", "--claude-config-dir", "/c"])).toEqual({
      error: "--config is one of main, no-text, control",
    });
    expect(hostArgs(["v", "d", "--config", "best"])).toHaveProperty("error");
    expect(hostArgs(["v", "--config", "main"])).toEqual({ error: HOST_USAGE });
    expect(hostArgs(["v", "d", "e", "--config", "main"])).toEqual({ error: HOST_USAGE });
    expect(hostArgs(["v", "d", "--config"])).toEqual({ error: "--config takes a value" });
    expect(hostArgs(["v", "d", "--config", "--model", "m"])).toEqual({
      error: "--config takes a value",
    });
    expect(hostArgs(["v", "d", "--config", "main", "--config", "control"])).toHaveProperty("error");
    expect(hostArgs(["v", "d", "--config", "main", "--fixture-only"])).toHaveProperty("error");
    expect(hostArgs(["v", "d", "--config", "main", "--today", "12/12"])).toHaveProperty("error");
    expect(hostArgs(["v", "d", "--config", "main", "--step-timeout", "0"])).toHaveProperty("error");
  });
});

describe("the host's setup", () => {
  const layout = hostLayout("/runs/x", "/eval-config");

  it("its own working directory, home and config directory in the run directory", () => {
    expect(layout).toEqual({
      root: "/runs/x/host",
      work: "/runs/x/host/work",
      home: "/runs/x/host/home",
      config: "/eval-config",
      steps: "/runs/x/host/steps",
      proxy: "/runs/x/host/proxy",
    });
    expect(rulesFile(layout)).toBe("/runs/x/host/work/CLAUDE.md");
  });

  it("the environment: none of the caller's Claude Code session, its own home and config", () => {
    const parent = {
      PATH: "/bin",
      HOME: "/Users/someone",
      CLAUDE_CONFIG_DIR: "/Users/someone/.claude",
      CLAUDECODE: "1",
      CLAUDE_EFFORT: "medium",
      AI_AGENT: "claude-code",
      CLAUDE_CODE_SESSION_ID: "s",
      SAVESLOT_TOKEN: "slt_x",
      LANG: "",
    };
    const env = hostEnv(parent, layout, "main");
    expect(env).toEqual({
      PATH: "/bin",
      HOME: "/runs/x/host/home",
      CLAUDE_CONFIG_DIR: "/eval-config",
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
      DISABLE_AUTOUPDATER: "1",
    });
    // No rules file at all outside the main configuration.
    expect(hostEnv(parent, layout, "no-text")["CLAUDE_CODE_DISABLE_CLAUDE_MDS"]).toBe("1");
    expect(hostEnv(parent, layout, "control")["CLAUDE_CODE_DISABLE_CLAUDE_MDS"]).toBe("1");
    // A sign-in from the environment is passed on.
    expect(hostEnv({ CLAUDE_CODE_OAUTH_TOKEN: "t" }, layout, "main")).toHaveProperty(
      "CLAUDE_CODE_OAUTH_TOKEN",
      "t",
    );
  });

  it("the MCP configuration: saveslot only, through the proxy, blanking only when asked", () => {
    const o = {
      node: "/node",
      proxy: "/evals/tools/mcp-proxy.ts",
      proxyLog: "/runs/x/host/proxy/A",
      saveslot: ["/node", "--conditions=source", "/bin.ts"],
      home: "/runs/x/home",
      records: "/runs/x/records/A",
      token: "slt_secret",
    };
    const control = mcpConfig({ ...o, blank: true }) as {
      mcpServers: Record<string, { command: string; args: string[]; env: Record<string, string> }>;
    };
    expect(Object.keys(control.mcpServers)).toEqual(["saveslot"]);
    const server = control.mcpServers["saveslot"];
    expect(server?.command).toBe("/node");
    expect(server?.args).toEqual([
      "/evals/tools/mcp-proxy.ts",
      "--blank-instructions",
      "--log",
      "/runs/x/host/proxy/A",
      "--",
      "/node",
      "--conditions=source",
      "/bin.ts",
      "mcp",
      "--home",
      "/runs/x/home",
      "--record",
      "/runs/x/records/A",
    ]);
    // The token in the server's environment, never on its command line.
    expect(server?.env).toEqual({ SAVESLOT_TOKEN: "slt_secret" });
    const main = mcpConfig({ ...o, blank: false }) as typeof control;
    expect(main.mcpServers["saveslot"]?.args).not.toContain("--blank-instructions");
  });

  it("a step's command: a new session or the last one, saveslot's tools only, the text appended", () => {
    const base = {
      user: "我想开始记我读过的书",
      model: "claude-opus-5-5",
      mcpConfigFile: "/runs/x/host/mcp-A.json",
      systemPrompt: "你是用户的个人助手",
    };
    const first = claudeArgs({ ...base, session: { id: "u1", resume: false } });
    expect(first).toEqual([
      "-p",
      "我想开始记我读过的书",
      "--output-format",
      "stream-json",
      "--verbose",
      "--model",
      "claude-opus-5-5",
      "--mcp-config",
      "/runs/x/host/mcp-A.json",
      "--strict-mcp-config",
      "--tools",
      "",
      "--allowedTools",
      "mcp__saveslot",
      "--append-system-prompt",
      "你是用户的个人助手",
      "--session-id",
      "u1",
    ]);
    const next = claudeArgs({ ...base, session: { id: "u1", resume: true } });
    expect(next.slice(-2)).toEqual(["--resume", "u1"]);
    expect(next).not.toContain("--session-id");
  });

  it("refuses what a host would read from above its working directory", () => {
    const there = new Set(["/Users/someone/.claude/CLAUDE.md", "/Users/someone/code/.git"]);
    expect(readFromAbove("/Users/someone/code/runs/x/host/work", (p) => there.has(p))).toEqual([
      "/Users/someone/code/.git",
      "/Users/someone/.claude/CLAUDE.md",
    ]);
    expect(readFromAbove("/tmp/runs/x/host/work", (p) => there.has(p))).toEqual([]);
    // The working directory itself is not above it: the main configuration's file is there.
    expect(readFromAbove("/w", (p) => p === "/w/CLAUDE.md")).toEqual([]);
  });

  it("refuses a config directory that holds rules, settings or tools", () => {
    const there = new Set(["/c/CLAUDE.md", "/c/plugins", "/c/projects"]);
    expect(configProblems("/c", (p) => there.has(p))).toEqual(["/c/CLAUDE.md", "/c/plugins"]);
  });
});

describe("a step's stream", () => {
  const stream = [
    {
      type: "system",
      subtype: "init",
      session_id: "s1",
      claude_code_version: "2.1.341",
      model: "claude-opus-5-5",
      tools: ["mcp__saveslot__saveslot_catalog", "mcp__saveslot__saveslot_schema_draft"],
      mcp_servers: [{ name: "saveslot", status: "connected" }],
    },
    {
      type: "assistant",
      message: {
        content: [
          { type: "text", text: "Let me look." },
          { type: "tool_use", id: "t1", name: "mcp__saveslot__saveslot_catalog", input: {} },
        ],
      },
    },
    {
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "…" }] },
    },
    {
      type: "assistant",
      message: {
        content: [
          {
            type: "tool_use",
            id: "t2",
            name: "mcp__saveslot__saveslot_schema_draft",
            input: { document: { slot: "reading", tables: [{ name: "books" }] } },
          },
        ],
      },
    },
    {
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: "t2", is_error: true }] },
    },
    {
      type: "result",
      subtype: "success",
      is_error: false,
      result: "Here is the draft.",
      total_cost_usd: 0.12,
      num_turns: 3,
    },
  ].map((m) => JSON.stringify(m));

  it("the calls in order with their errors, the texts, the result, the host and its server", () => {
    const r = readStream(["", ...stream, "not json"]);
    expect(r.sessionId).toBe("s1");
    expect(r.version).toBe("2.1.341");
    expect(r.model).toBe("claude-opus-5-5");
    expect(r.mcpServers).toEqual([{ name: "saveslot", status: "connected" }]);
    expect(r.calls).toEqual([
      { tool: "mcp__saveslot__saveslot_catalog", args: {}, isError: false },
      {
        tool: "mcp__saveslot__saveslot_schema_draft",
        args: { document: { slot: "reading", tables: [{ name: "books" }] } },
        isError: true,
      },
    ]);
    expect(r.texts).toEqual(["Let me look."]);
    expect(r.result?.["result"]).toBe("Here is the draft.");
  });

  it("a stream cut short: no result, and a call with no answer has no error said", () => {
    const r = readStream(stream.slice(0, 2));
    expect(r.result).toBeUndefined();
    expect(r.calls).toEqual([
      { tool: "mcp__saveslot__saveslot_catalog", args: {}, isError: undefined },
    ]);
  });
});

it("a call's key arguments, short", () => {
  expect(
    keyArgs({
      level: "table",
      tables: ["health.runs"],
      ops: [
        { intent: "insert", table: "health.runs" },
        { intent: "revoke", target: { row: "r_1" } },
      ],
      document: { slot: "reading", tables: [{ name: "books" }, { name: "authors" }] },
      evidence: [{ kind: "user_message", text: "…" }],
      sql: "x".repeat(200),
      premises: { a: 1 },
    }),
  ).toBe(
    `level=table tables=[health.runs] ops=[insert health.runs; revoke r_1] document={slot reading, tables [books, authors]} evidence=[1] sql=${"x".repeat(79)}… premises={a}`,
  );
  expect(keyArgs({})).toBe("");
});

it("what the host got in the handshakes, from the proxy's logs", () => {
  const blanked = JSON.stringify({
    method: "server/discover",
    protocol: "2026-07-28",
    received: "T",
    sent: "",
  });
  const given = JSON.stringify({
    method: "initialize",
    protocol: "2025-11-25",
    received: "T",
    sent: "T",
  });
  expect(instructionsGot([blanked, ""])).toEqual({
    handshakes: 1,
    via: ["server/discover"],
    protocols: ["2026-07-28"],
    got: false,
    blanked: true,
  });
  expect(instructionsGot([given])).toMatchObject({ got: true, blanked: false });
  expect(instructionsGot([])).toMatchObject({ handshakes: 0, got: false, blanked: false });
});
