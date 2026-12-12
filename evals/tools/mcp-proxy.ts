// A stdio proxy between an evaluation's host and `saveslot mcp` (docs/zh-CN/spec/10-evals.md §2.2,
// "Three configurations"). The control configuration gives the host the tool descriptions only: no
// text, and an empty `instructions`. The server has no switch for that, and gets none for
// evaluations: the proxy blanks `instructions` on the way to the host, in the results of
// `initialize` and `server/discover`, the only ones that carry it (05-surfaces §11). What the host
// receives is the same as from a server that gave it empty.
//
// Everything else passes through as it came, byte for byte, both ways; so does every message when
// not blanking. The bridge's own record (`--record`) keeps what the server gave; this proxy keeps
// what the host received: one line per handshake result it passed on, in a new file per proxy.
//
//   node evals/tools/mcp-proxy.ts [--blank-instructions] --log <directory> -- <bridge command…>
//
// The log's lines: `{"t", "method", "id", "protocol", "received", "sent"}`, `received` the
// `instructions` the bridge gave (null when none) and `sent` what the host got. The proxy ends
// when the bridge does, with its exit code; the host closing stdin closes the bridge's.

import { spawn } from "node:child_process";
import { closeSync, openSync, writeSync } from "node:fs";
import { join } from "node:path";

type Obj = Record<string, unknown>;

/** The methods whose results carry `instructions` (05-surfaces §11). */
export const HANDSHAKES: ReadonlySet<string> = new Set(["initialize", "server/discover"]);

/** What one handshake result held, and what the host was given. */
export interface Handshake {
  readonly method: string;
  readonly id: unknown;
  /** The protocol version the result names (`initialize`), or else the request. */
  readonly protocol: string | undefined;
  /** The `instructions` the bridge gave; null when it gave none. */
  readonly received: string | null;
  /** The `instructions` the host got; null when none. */
  readonly sent: string | null;
}

const isObj = (x: unknown): x is Obj => x !== null && typeof x === "object" && !Array.isArray(x);

/** The messages of a line: one, or a batch's; none when it is not JSON. */
const messagesOf = (line: string): unknown[] | undefined => {
  try {
    const x = JSON.parse(line) as unknown;
    return Array.isArray(x) ? x : [x];
  } catch {
    return undefined;
  }
};

/** A handshake request the host sent, waiting for its result. */
export interface Open {
  readonly method: string;
  /** The protocol version the request names (`initialize`'s, or the envelope's `_meta`). */
  readonly protocol: string | undefined;
}

/** The protocol version a request names: `initialize`'s parameter, or its `_meta`'s. */
const protocolOf = (m: Obj): string | undefined => {
  const params = isObj(m["params"]) ? m["params"] : {};
  const meta = isObj(params["_meta"]) ? params["_meta"] : {};
  const v = params["protocolVersion"] ?? meta["io.modelcontextprotocol/protocolVersion"];
  return typeof v === "string" ? v : undefined;
};

/** Notes, from a line the host sent, the requests whose results carry `instructions`. */
export function noteRequests(line: string, open: Map<string, Open>): void {
  for (const m of messagesOf(line) ?? []) {
    if (!isObj(m) || typeof m["method"] !== "string" || !Object.hasOwn(m, "id")) continue;
    if (HANDSHAKES.has(m["method"])) {
      open.set(JSON.stringify(m["id"]), { method: m["method"], protocol: protocolOf(m) });
    }
  }
}

/**
 * A line the bridge sent, as the host is to get it: a handshake result's `instructions` made
 * empty when `blank`; the line itself, unchanged, when nothing in it is. With what each handshake
 * result in it held and gave.
 */
export function forHost(
  line: string,
  open: Map<string, Open>,
  blank: boolean,
): { line: string; handshakes: Handshake[] } {
  const parsed = messagesOf(line);
  if (parsed === undefined) return { line, handshakes: [] };
  const handshakes: Handshake[] = [];
  let changed = false;
  const out = parsed.map((m) => {
    if (!isObj(m) || !Object.hasOwn(m, "id") || Object.hasOwn(m, "method")) return m;
    const key = JSON.stringify(m["id"]);
    const request = open.get(key);
    if (request === undefined) return m;
    open.delete(key);
    const { method } = request;
    const result = m["result"];
    if (!isObj(result)) return m;
    const given = result["instructions"];
    const received = typeof given === "string" ? given : null;
    const protocol =
      typeof result["protocolVersion"] === "string" ? result["protocolVersion"] : request.protocol;
    if (blank && received !== null && received !== "") {
      changed = true;
      handshakes.push({ method, id: m["id"], protocol, received, sent: "" });
      return { ...m, result: { ...result, instructions: "" } };
    }
    handshakes.push({ method, id: m["id"], protocol, received, sent: received });
    return m;
  });
  if (!changed) return { line, handshakes };
  return { line: JSON.stringify(Array.isArray(JSON.parse(line)) ? out : out[0]), handshakes };
}

/** The proxy's command line: whether to blank, where to log, the bridge's command. */
export function proxyArgs(
  args: readonly string[],
): { blank: boolean; log: string; command: string[] } | { error: string } {
  const usage = "usage: mcp-proxy.ts [--blank-instructions] --log <directory> -- <bridge command…>";
  const dash = args.indexOf("--");
  if (dash < 0 || dash === args.length - 1) return { error: usage };
  const own = args.slice(0, dash);
  const logAt = own.indexOf("--log");
  const log = logAt >= 0 ? own[logAt + 1] : undefined;
  if (log === undefined || log.startsWith("--")) return { error: usage };
  const rest = own.filter((_, i) => i !== logAt && i !== logAt + 1);
  if (rest.some((a) => a !== "--blank-instructions")) return { error: usage };
  return { blank: rest.includes("--blank-instructions"), log, command: args.slice(dash + 1) };
}

/** Calls `each` with every whole line of a stream, as it comes; the rest at its end. */
function lines(stream: NodeJS.ReadableStream, each: (line: string) => void, end: () => void) {
  let held = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk: string) => {
    held += chunk;
    let at = held.indexOf("\n");
    while (at >= 0) {
      each(held.slice(0, at));
      held = held.slice(at + 1);
      at = held.indexOf("\n");
    }
  });
  stream.on("end", () => {
    if (held !== "") each(held);
    end();
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const parsed = proxyArgs(process.argv.slice(2));
  if ("error" in parsed) {
    process.stderr.write(`${parsed.error}\n`);
    process.exit(2);
  }
  const { blank, log, command } = parsed;
  const fd = openSync(
    join(log, `proxy-${new Date().toISOString().replace(/[-:.]/g, "")}-${process.pid}.jsonl`),
    "wx",
    0o600,
  );
  const [cmd, ...cmdArgs] = command as [string, ...string[]];
  const bridge = spawn(cmd, cmdArgs, { stdio: ["pipe", "pipe", "inherit"] });
  const open = new Map<string, Open>();
  lines(
    process.stdin,
    (line) => {
      noteRequests(line, open);
      bridge.stdin.write(`${line}\n`);
    },
    () => bridge.stdin.end(),
  );
  lines(
    bridge.stdout,
    (line) => {
      const r = forHost(line, open, blank);
      for (const h of r.handshakes) {
        writeSync(fd, `${JSON.stringify({ t: new Date().toISOString(), ...h })}\n`);
      }
      process.stdout.write(`${r.line}\n`);
    },
    () => {},
  );
  // The host going away (stdin, a signal) ends the bridge; the bridge's end ends the proxy.
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(sig, () => bridge.kill(sig));
  }
  bridge.stdin.on("error", () => {});
  // `close`: the bridge has ended and its stdout is read to the end; what is written to the host
  // is flushed before the proxy ends.
  bridge.on("close", (code, signal) => {
    closeSync(fd);
    process.stdout.write("", () => process.exit(code ?? (signal !== null ? 1 : 0)));
  });
}
