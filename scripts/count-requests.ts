// Counts the requests an app sends to saveslot, flow by flow, before the app ships: a local
// forwarder in front of a local saveslot service, and the app's flows run one after another
// against it. For each flow: how many requests, by route; the same request sent more than once;
// answers that said to come back later (429, 503); requests refused for an unknown name. The rules
// these numbers check are in the guide, docs/guide/14-building-an-app.md.
//
// Usage: node scripts/count-requests.ts --to <socket path | http://127.0.0.1:port> [--json]
//          [--timeout <seconds>] <flows.json>
//
// flows.json: {"flows": [{"name": "open the dashboard", "run": ["node", "app.js", "dashboard"]}]}
// Each `run` is a command and its arguments, run without a shell, in the directory of flows.json,
// with SAVESLOT_COUNT_URL set to the forwarder's address (`http://127.0.0.1:<port>`): the app sends
// its requests there instead of to the service, with its own token, which is passed on as it is
// and written nowhere. A flow not done within the time limit (default 300 s) is stopped.
//
// Exit code: 0 when every flow exited 0; 1 when one did not; 2 on a usage error.
//
// It takes no package of the repository, so it can be copied and run on its own (Node 24 or 26).

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, isAbsolute, resolve } from "node:path";

/** Where the requests go on to: the service's socket, or a server on a loopback address. */
export type Target =
  | { readonly socketPath: string }
  | { readonly host: string; readonly port: number };

export interface Flow {
  readonly name: string;
  readonly run: readonly string[];
}

export interface FlowReport {
  readonly name: string;
  /** The command's exit code; null when it was stopped (a signal, or the time limit). */
  readonly exit: number | null;
  readonly timedOut: boolean;
  readonly requests: number;
  /** Requests by route: the method and the path, IDs as `{id}`, no query string. */
  readonly routes: Readonly<Record<string, number>>;
  readonly statuses: Readonly<Record<string, number>>;
  /** Answered 429 or 503. */
  readonly comeBackLater: number;
  /** Refused with `unknown_table` or `unknown_field`. */
  readonly unknownName: number;
  /** Requests sent more than once in the flow, the same method, path, query and body. */
  readonly repeated: readonly { readonly request: string; readonly times: number }[];
  /** Bytes of the answers' bodies. */
  readonly answerBytes: number;
}

/** A usage error: said on stderr, exit code 2. */
export class UsageError extends Error {}

const LOOPBACK = new Set(["127.0.0.1", "[::1]", "localhost"]);
/** An ID in a path: a short lowercase prefix, an underscore, and the rest (`sl_…`, `pi_…`, `ci_…`). */
const ID = /^[a-z]{2,4}_[0-9A-Za-z]{6,}$/;
/** Error bodies read for their code, at most. */
const MAX_ERROR_BYTES = 64 * 1024;

/** `--to`: an absolute socket path, or an `http:` origin on a loopback address. */
export function parseTarget(to: string): Target {
  if (isAbsolute(to)) return { socketPath: to };
  let u: URL;
  try {
    u = new URL(to);
  } catch {
    throw new UsageError("--to is an absolute socket path or http://127.0.0.1:<port>");
  }
  if (u.protocol !== "http:" || !LOOPBACK.has(u.hostname) || u.pathname !== "/" || u.search) {
    throw new UsageError("--to must be a local server: http on 127.0.0.1, ::1 or localhost");
  }
  return {
    host: u.hostname.replace(/^\[(.*)\]$/, "$1"),
    port: u.port === "" ? 80 : Number(u.port),
  };
}

/** The flows of a flows file's text. */
export function parseFlows(text: string): Flow[] {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new UsageError("the flows file is not JSON");
  }
  const flows = (v as { flows?: unknown } | null)?.flows;
  if (!Array.isArray(flows) || flows.length === 0) {
    throw new UsageError('the flows file needs "flows": a list of {name, run}');
  }
  return flows.map((f, i) => {
    const { name, run } = (f ?? {}) as { name?: unknown; run?: unknown };
    if (typeof name !== "string" || name === "") {
      throw new UsageError(`flow ${i + 1}: "name" must be a string`);
    }
    if (
      !Array.isArray(run) ||
      run.length === 0 ||
      !run.every((a): a is string => typeof a === "string")
    ) {
      throw new UsageError(`flow ${name}: "run" must be a command and its arguments, as strings`);
    }
    return { name, run };
  });
}

/**
 * A request's route: its method and path, an ID in the path as `{id}`, no query string; a tool
 * call on `/mcp` as `MCP <tool>`.
 */
export function routeOf(method: string, url: string, body: Buffer): string {
  const path = url.split("?")[0] ?? "";
  if (method === "POST" && path === "/mcp") {
    try {
      const m = JSON.parse(body.toString("utf8")) as {
        method?: unknown;
        params?: { name?: unknown };
      };
      if (m.method === "tools/call" && typeof m.params?.name === "string") {
        return `MCP ${m.params.name}`;
      }
      if (typeof m.method === "string") return `MCP ${m.method}`;
    } catch {
      // A batch or no JSON: the route as it is.
    }
  }
  const segs = path.split("/").map((s) => (ID.test(decodeSafe(s)) ? "{id}" : s));
  return `${method} ${segs.join("/")}`;
}

function decodeSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** One request seen by the forwarder. */
interface Seen {
  route: string;
  /** The same for the same method, path, query and body. */
  same: string;
  status: number;
  code: string | undefined;
  answerBytes: number;
}

/** A forwarder to `target` on a loopback port; `seen` gets each request once it is answered. */
export async function forwarder(
  target: Target,
  seen: (s: Seen) => void,
): Promise<{ url: string; close: () => Promise<void> }> {
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      const method = req.method ?? "GET";
      const url = req.url ?? "/";
      const route = routeOf(method, url, body);
      const same = createHash("sha256").update(`${method} ${url}\n`).update(body).digest("hex");
      const headers = { ...req.headers };
      if ("socketPath" in target) headers.host = "localhost";
      else
        headers.host = `${target.host.includes(":") ? `[${target.host}]` : target.host}:${target.port}`;
      const up = httpRequest({ ...target, method, path: url, headers }, (answer) => {
        const status = answer.statusCode ?? 0;
        res.writeHead(status, answer.headers);
        let answerBytes = 0;
        const errorChunks: Buffer[] = [];
        let errorBytes = 0;
        answer.on("data", (c: Buffer) => {
          answerBytes += c.length;
          if (status >= 400 && errorBytes < MAX_ERROR_BYTES) {
            errorChunks.push(c);
            errorBytes += c.length;
          }
          res.write(c);
        });
        answer.on("end", () => {
          res.end();
          seen({ route, same, status, code: errorCode(errorChunks), answerBytes });
        });
        answer.on("error", () => res.destroy());
      });
      up.on("error", () => {
        seen({ route, same, status: 502, code: undefined, answerBytes: 0 });
        res.writeHead(502, { "content-type": "text/plain" });
        res.end("the saveslot service could not be reached\n");
      });
      up.end(body);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}

/** The contract error code of an error answer's body, if it has one. */
function errorCode(chunks: Buffer[]): string | undefined {
  if (chunks.length === 0) return undefined;
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { error?: { code?: unknown } };
    return typeof v.error?.code === "string" ? v.error.code : undefined;
  } catch {
    return undefined;
  }
}

/** Runs one flow's command; its output goes to stderr, so the report alone is on stdout. */
function runFlow(
  flow: Flow,
  cwd: string,
  url: string,
  timeoutMs: number,
): Promise<{ exit: number | null; timedOut: boolean }> {
  return new Promise((done) => {
    const [cmd, ...args] = flow.run as [string, ...string[]];
    const child = spawn(cmd, args, {
      cwd,
      env: { ...process.env, SAVESLOT_COUNT_URL: url },
      stdio: ["ignore", 2, 2],
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.on("error", () => {
      clearTimeout(timer);
      done({ exit: null, timedOut });
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      done({ exit: code, timedOut });
    });
  });
}

/** The report of one flow from the requests it sent. */
export function report(
  name: string,
  run: { exit: number | null; timedOut: boolean },
  seen: readonly Seen[],
): FlowReport {
  const routes: Record<string, number> = {};
  const statuses: Record<string, number> = {};
  const same = new Map<string, { request: string; times: number }>();
  let answerBytes = 0;
  for (const s of seen) {
    routes[s.route] = (routes[s.route] ?? 0) + 1;
    statuses[String(s.status)] = (statuses[String(s.status)] ?? 0) + 1;
    answerBytes += s.answerBytes;
    const r = same.get(s.same) ?? { request: s.route, times: 0 };
    r.times += 1;
    same.set(s.same, r);
  }
  return {
    name,
    exit: run.exit,
    timedOut: run.timedOut,
    requests: seen.length,
    routes,
    statuses,
    comeBackLater: seen.filter((s) => s.status === 429 || s.status === 503).length,
    unknownName: seen.filter((s) => s.code === "unknown_table" || s.code === "unknown_field")
      .length,
    repeated: [...same.values()].filter((r) => r.times > 1).sort((a, b) => b.times - a.times),
    answerBytes,
  };
}

/** Runs the flows one after another against a forwarder to `target`. */
export async function countRequests(o: {
  readonly target: Target;
  readonly flows: readonly Flow[];
  readonly cwd: string;
  readonly timeoutMs?: number;
}): Promise<FlowReport[]> {
  let current: Seen[] = [];
  const fw = await forwarder(o.target, (s) => current.push(s));
  const out: FlowReport[] = [];
  try {
    for (const flow of o.flows) {
      current = [];
      const run = await runFlow(flow, o.cwd, fw.url, o.timeoutMs ?? 300_000);
      out.push(report(flow.name, run, current));
    }
  } finally {
    await fw.close();
  }
  return out;
}

/** The reports as text, one block a flow. */
export function render(reports: readonly FlowReport[]): string {
  const lines: string[] = [];
  for (const r of reports) {
    const ended = r.timedOut ? "stopped at the time limit" : `exit ${r.exit ?? "by a signal"}`;
    const requests = `${r.requests} request${r.requests === 1 ? "" : "s"}`;
    lines.push(`${r.name}: ${requests}, ${kb(r.answerBytes)} answered, ${ended}`);
    const width = String(Math.max(0, ...Object.values(r.routes))).length;
    for (const [route, n] of Object.entries(r.routes).sort((a, b) => b[1] - a[1])) {
      lines.push(`  ${String(n).padStart(width)}  ${route}`);
    }
    for (const x of r.repeated) {
      lines.push(`  the same request ${x.times} times: ${x.request}`);
    }
    if (r.comeBackLater > 0) lines.push(`  answered 429 or 503: ${r.comeBackLater}`);
    if (r.unknownName > 0) lines.push(`  refused for an unknown name: ${r.unknownName}`);
    lines.push("");
  }
  return lines.join("\n");
}

function kb(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}

/** The command line: the options, and the flows file. */
export function parseArgs(argv: readonly string[]): {
  to: string;
  json: boolean;
  timeoutMs: number;
  file: string;
} {
  let to: string | undefined;
  let json = false;
  let timeoutMs = 300_000;
  let file: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === "--json") json = true;
    else if (a === "--to") to = argv[++i];
    else if (a === "--timeout") {
      const s = Number(argv[++i]);
      if (!Number.isInteger(s) || s <= 0) throw new UsageError("--timeout is whole seconds");
      timeoutMs = s * 1000;
    } else if (a.startsWith("--")) throw new UsageError(`unknown option ${a}`);
    else if (file === undefined) file = a;
    else throw new UsageError("one flows file");
  }
  if (to === undefined) throw new UsageError("--to is required");
  if (file === undefined) throw new UsageError("the flows file is required");
  return { to, json, timeoutMs, file };
}

if (import.meta.main) {
  try {
    const a = parseArgs(process.argv.slice(2));
    const target = parseTarget(a.to);
    const file = resolve(a.file);
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      throw new UsageError(`cannot read ${a.file}`);
    }
    const reports = await countRequests({
      target,
      flows: parseFlows(text),
      cwd: dirname(file),
      timeoutMs: a.timeoutMs,
    });
    process.stdout.write(
      a.json ? `${JSON.stringify({ flows: reports }, null, 2)}\n` : render(reports),
    );
    process.exitCode = reports.every((r) => r.exit === 0) ? 0 : 1;
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    process.stderr.write(
      `${e.message}\nusage: node scripts/count-requests.ts --to <socket path | http://127.0.0.1:port> [--json] [--timeout <seconds>] <flows.json>\n`,
    );
    process.exitCode = 2;
  }
}
