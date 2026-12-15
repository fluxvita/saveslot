// The request counter (./count-requests.ts), against a stand-in service on a unix socket.

import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  countRequests,
  parseArgs,
  parseFlows,
  parseTarget,
  render,
  routeOf,
} from "./count-requests.ts";

const TOKEN = `sls_${"a".repeat(43)}`;
const SCRIPT = join(import.meta.dirname, "count-requests.ts");

let dir: string;
let socketPath: string;
let service: Server;
const headersSeen: IncomingHttpHeaders[] = [];

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "saveslot-count-requests-"));
  socketPath = join(dir, "s.sock");
  service = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      headersSeen.push(req.headers);
      const body = Buffer.concat(chunks).toString("utf8");
      const json = (status: number, v: unknown, extra: Record<string, string> = {}) => {
        res.writeHead(status, { "content-type": "application/json", ...extra });
        res.end(JSON.stringify(v));
      };
      if (req.url === "/v1/query" && body.includes('"nope"')) {
        json(404, { error: { code: "unknown_table", message: "no table", name: "nope" } });
      } else if (req.url === "/v1/log/verify") {
        json(
          429,
          { error: { code: "rate_limited", message: "later", retry_after: 1 } },
          { "retry-after": "1" },
        );
      } else {
        json(200, { ok: true, url: req.url });
      }
    });
  });
  await new Promise<void>((r) => service.listen(socketPath, r));
});
afterAll(async () => {
  service.closeAllConnections();
  await new Promise<void>((r) => service.close(() => r()));
  await rm(dir, { recursive: true, force: true });
});

/** A flow that runs `code` in Node, with `call(method, path, body?)` sending to the counter. */
const node = (name: string, code: string) => ({
  name,
  run: [
    process.execPath,
    "-e",
    `const call = (method, path, body) => fetch(process.env.SAVESLOT_COUNT_URL + path, {
       method, headers: { authorization: "Bearer ${TOKEN}", "content-type": "application/json" },
       body: body === undefined ? undefined : JSON.stringify(body) }).then((r) => r.text());
     (async () => { ${code} })();`,
  ],
});

describe("count requests", () => {
  it("counts each flow's requests: routes, the same request again, 429, unknown names", async () => {
    const reports = await countRequests({
      target: { socketPath },
      cwd: dir,
      flows: [
        node(
          "open the dashboard",
          `await call("GET", "/v1/log/end");
           await call("GET", "/v1/log/end");
           await call("POST", "/v1/query", { table: "nope" });
           await call("POST", "/v1/query", { table: "runs", limit: 20 });
           await call("GET", "/v1/pending/pi_0123456789ABCDEF?x=1");
           await call("GET", "/v1/log/verify");`,
        ),
        node("fails", "process.exit(3)"),
      ],
    });
    const [a, b] = reports as [(typeof reports)[0], (typeof reports)[0]];
    expect(a).toMatchObject({
      name: "open the dashboard",
      exit: 0,
      timedOut: false,
      requests: 6,
      routes: {
        "GET /v1/log/end": 2,
        "POST /v1/query": 2,
        "GET /v1/pending/{id}": 1,
        "GET /v1/log/verify": 1,
      },
      statuses: { "200": 4, "404": 1, "429": 1 },
      comeBackLater: 1,
      unknownName: 1,
      repeated: [{ request: "GET /v1/log/end", times: 2 }],
    });
    expect(a.answerBytes).toBeGreaterThan(0);
    expect(b).toMatchObject({ name: "fails", exit: 3, requests: 0, repeated: [] });
    // The token passed on as it was.
    expect(headersSeen.at(-1)?.authorization).toBe(`Bearer ${TOKEN}`);

    const text = render(reports);
    expect(text).toContain("open the dashboard: 6 requests");
    expect(text).toContain("the same request 2 times: GET /v1/log/end");
    expect(text).toContain("answered 429 or 503: 1");
    expect(text).toContain("refused for an unknown name: 1");
    expect(text).toContain("fails: 0 requests, 0 B answered, exit 3");
    expect(text).not.toContain(TOKEN);
  });

  it("a flow past the time limit is stopped", async () => {
    const [r] = await countRequests({
      target: { socketPath },
      cwd: dir,
      timeoutMs: 300,
      flows: [node("hangs", "setTimeout(() => {}, 60_000)")],
    });
    expect(r).toMatchObject({ timedOut: true, exit: null });
  });

  it("from the command line: the report as JSON on stdout, exit 1 when a flow failed", async () => {
    const file = join(dir, "flows.json");
    await writeFile(
      file,
      JSON.stringify({
        flows: [node("one", 'await call("GET", "/v1/log/end")'), node("bad", "process.exit(1)")],
      }),
    );
    const run = promisify(execFile);
    const e = (await run(process.execPath, [SCRIPT, "--to", socketPath, "--json", file]).catch(
      (x: unknown) => x,
    )) as { code: number; stdout: string };
    expect(e.code).toBe(1);
    const out = JSON.parse(e.stdout) as { flows: { name: string; requests: number }[] };
    expect(out.flows.map((f) => [f.name, f.requests])).toEqual([
      ["one", 1],
      ["bad", 0],
    ]);

    const u = (await run(process.execPath, [SCRIPT, file]).catch((x: unknown) => x)) as {
      code: number;
      stderr: string;
    };
    expect(u.code).toBe(2);
    expect(u.stderr).toContain("--to is required");
  });
});

describe("parts", () => {
  it("routes: IDs as {id}, no query string, MCP tool calls by tool", () => {
    const none = Buffer.alloc(0);
    expect(routeOf("GET", "/v1/slots/fitness/tables/runs?limit=5", none)).toBe(
      "GET /v1/slots/fitness/tables/runs",
    );
    expect(routeOf("DELETE", "/v1/connections/ci_00000000000000000000000000", none)).toBe(
      "DELETE /v1/connections/{id}",
    );
    const call = Buffer.from(
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "query" } }),
    );
    expect(routeOf("POST", "/mcp", call)).toBe("MCP query");
    expect(routeOf("POST", "/mcp", Buffer.from('{"method":"tools/list"}'))).toBe("MCP tools/list");
    expect(routeOf("POST", "/mcp", Buffer.from("[]"))).toBe("POST /mcp");
  });

  it("the target: a socket path or a local http server only", () => {
    expect(parseTarget("/tmp/s.sock")).toEqual({ socketPath: "/tmp/s.sock" });
    expect(parseTarget("http://127.0.0.1:8080")).toEqual({ host: "127.0.0.1", port: 8080 });
    expect(parseTarget("http://[::1]:8080")).toEqual({ host: "::1", port: 8080 });
    for (const bad of ["https://saveslot.example.com", "http://10.0.0.2:8080", "s.sock"]) {
      expect(() => parseTarget(bad)).toThrow(/--to/);
    }
  });

  it("the flows file and the command line, refused when malformed", () => {
    expect(parseFlows('{"flows":[{"name":"a","run":["node","x.js"]}]}')).toEqual([
      { name: "a", run: ["node", "x.js"] },
    ]);
    for (const bad of ["[]", '{"flows":[]}', '{"flows":[{"name":"a","run":"node x.js"}]}', "{"]) {
      expect(() => parseFlows(bad)).toThrow();
    }
    expect(parseArgs(["--to", "/s", "--timeout", "5", "f.json"])).toEqual({
      to: "/s",
      json: false,
      timeoutMs: 5000,
      file: "f.json",
    });
    expect(() => parseArgs(["--to", "/s", "--timeout", "0", "f.json"])).toThrow(/timeout/);
    expect(() => parseArgs(["--to", "/s", "--x", "f.json"])).toThrow(/unknown option/);
  });
});
