// The control configuration's proxy (./mcp-proxy.ts): `instructions` blanked in the handshake
// results only, and every other line passed on as it came.

import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { forHost, noteRequests, type Open, proxyArgs } from "./mcp-proxy.ts";

const TEXT = "saveslot is this user's long-term record.";
const discover = JSON.stringify({
  jsonrpc: "2.0",
  id: "d1",
  method: "server/discover",
  params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } },
});
const discovered = JSON.stringify({
  jsonrpc: "2.0",
  id: "d1",
  result: { supportedVersions: ["2026-07-28"], instructions: TEXT, capabilities: {} },
});
const initialize = JSON.stringify({
  jsonrpc: "2.0",
  id: 0,
  method: "initialize",
  params: { protocolVersion: "2025-11-25", capabilities: {} },
});
const initialized = JSON.stringify({
  jsonrpc: "2.0",
  id: 0,
  result: { protocolVersion: "2025-11-25", instructions: TEXT, serverInfo: { name: "saveslot" } },
});

describe("forHost", () => {
  it("blanks instructions in a server/discover result, and says what it held", () => {
    const open = new Map<string, Open>();
    noteRequests(discover, open);
    const r = forHost(discovered, open, true);
    const sent = JSON.parse(r.line);
    expect(sent.result.instructions).toBe("");
    expect(sent.result.supportedVersions).toEqual(["2026-07-28"]);
    expect(r.handshakes).toEqual([
      { method: "server/discover", id: "d1", protocol: "2026-07-28", received: TEXT, sent: "" },
    ]);
    expect(open.size).toBe(0);
  });

  it("blanks instructions in an initialize result; the protocol is the agreed one", () => {
    const open = new Map<string, Open>();
    noteRequests(initialize, open);
    const r = forHost(initialized, open, true);
    expect(JSON.parse(r.line).result).toEqual({
      protocolVersion: "2025-11-25",
      instructions: "",
      serverInfo: { name: "saveslot" },
    });
    expect(r.handshakes[0]).toMatchObject({ method: "initialize", protocol: "2025-11-25" });
  });

  it("not blanking: the line exactly as it came, and what the host got is what was given", () => {
    const open = new Map<string, Open>();
    noteRequests(discover, open);
    const r = forHost(discovered, open, false);
    expect(r.line).toBe(discovered);
    expect(r.handshakes[0]).toMatchObject({ received: TEXT, sent: TEXT });
  });

  it("leaves every other answer alone, the same id after its handshake too", () => {
    const open = new Map<string, Open>();
    const toolsList = JSON.stringify({ jsonrpc: "2.0", id: 1, result: { instructions: "x" } });
    expect(forHost(toolsList, open, true)).toEqual({ line: toolsList, handshakes: [] });
    noteRequests(discover, open);
    forHost(discovered, open, true);
    // Answered once: a later message with that id is not a handshake's.
    expect(forHost(discovered, open, true)).toEqual({ line: discovered, handshakes: [] });
    const notJson = "not json {";
    expect(forHost(notJson, open, true)).toEqual({ line: notJson, handshakes: [] });
  });

  it("a request from the server with a handshake's id is not its result", () => {
    const open = new Map<string, Open>();
    noteRequests(discover, open);
    const request = JSON.stringify({ jsonrpc: "2.0", id: "d1", method: "ping" });
    expect(forHost(request, open, true)).toEqual({ line: request, handshakes: [] });
    expect(open.size).toBe(1);
  });

  it("a result with no instructions is left as it is, and says none was given", () => {
    const open = new Map<string, Open>();
    noteRequests(initialize, open);
    const bare = JSON.stringify({
      jsonrpc: "2.0",
      id: 0,
      result: { protocolVersion: "2025-11-25" },
    });
    const r = forHost(bare, open, true);
    expect(r.line).toBe(bare);
    expect(r.handshakes[0]).toMatchObject({ received: null, sent: null });
  });

  it("in a batch: only the handshake's result is changed, and the batch stays a batch", () => {
    const open = new Map<string, Open>();
    noteRequests(
      `[${discover},${JSON.stringify({ jsonrpc: "2.0", id: 5, method: "tools/list" })}]`,
      open,
    );
    const other = { jsonrpc: "2.0", id: 5, result: { tools: [], instructions: "keep" } };
    const r = forHost(`[${discovered},${JSON.stringify(other)}]`, open, true);
    const sent = JSON.parse(r.line);
    expect(Array.isArray(sent)).toBe(true);
    expect(sent[0].result.instructions).toBe("");
    expect(sent[1]).toEqual(other);
  });
});

describe("proxyArgs", () => {
  it("the bridge's command after --, the log, and whether to blank", () => {
    expect(proxyArgs(["--blank-instructions", "--log", "/l", "--", "node", "bin", "mcp"])).toEqual({
      blank: true,
      log: "/l",
      command: ["node", "bin", "mcp"],
    });
    expect(proxyArgs(["--log", "/l", "--", "node", "--blank-instructions"])).toEqual({
      blank: false,
      log: "/l",
      command: ["node", "--blank-instructions"],
    });
  });

  it("refused: no command, no log, an unknown option", () => {
    expect(proxyArgs(["--log", "/l"])).toHaveProperty("error");
    expect(proxyArgs(["--log", "/l", "--"])).toHaveProperty("error");
    expect(proxyArgs(["--", "node"])).toHaveProperty("error");
    expect(proxyArgs(["--log", "/l", "--blank", "--", "node"])).toHaveProperty("error");
  });
});

it("between a host and a bridge: the host gets empty instructions, the log keeps both", () => {
  const log = mkdtempSync(join(tmpdir(), "mcp-proxy-"));
  // A bridge that answers server/discover with instructions, and echoes anything else back.
  const bridge = `
    const rl = require("node:readline").createInterface({ input: process.stdin });
    rl.on("line", (l) => {
      const m = JSON.parse(l);
      const result = m.method === "server/discover"
        ? { supportedVersions: ["2026-07-28"], instructions: ${JSON.stringify(TEXT)} }
        : { echo: m.method };
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }) + "\\n");
    });`;
  const r = spawnSync(
    process.execPath,
    [
      join(import.meta.dirname, "mcp-proxy.ts"),
      "--blank-instructions",
      "--log",
      log,
      "--",
      process.execPath,
      "-e",
      bridge,
    ],
    {
      input: `${discover}\n${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })}\n`,
      encoding: "utf8",
    },
  );
  expect(r.status).toBe(0);
  const out = r.stdout
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  expect(out).toEqual([
    { jsonrpc: "2.0", id: "d1", result: { supportedVersions: ["2026-07-28"], instructions: "" } },
    { jsonrpc: "2.0", id: 1, result: { echo: "tools/list" } },
  ]);
  const [file] = readdirSync(log);
  const lines = readFileSync(join(log, file as string), "utf8")
    .trim()
    .split("\n");
  rmSync(log, { recursive: true });
  expect(lines.map((l) => JSON.parse(l))).toEqual([
    expect.objectContaining({ method: "server/discover", received: TEXT, sent: "" }),
  ]);
});
