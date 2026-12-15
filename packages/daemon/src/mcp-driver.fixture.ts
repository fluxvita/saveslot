// The MCP adapter as the contract suite's driver: the official client over the service's socket,
// speaking either protocol era, calling the tool that makes an operation with its parameters
// (05-surfaces «Tools and the operations they map to»). A tool result is
// text only (05 §3): the outcome is the contract result the service saw the call end with
// (`onToolResult`, given to the service in code), and every result is checked to carry no
// structuredContent. A refusal at the transport (401, 403: 05 §1, §3) is read from the
// response's body, the contract's error as on HTTP.

import { request } from "node:http";
import { TOOLS, type ToolResultSeen } from "@fluxvita/saveslot-server";
import type { Operation } from "@fluxvita/saveslot-service";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { Driver, Outcome } from "./contract-suite.fixture.ts";
import { type Target, targetOptions } from "./http-driver.fixture.ts";

/**
 * What a service saw its tool calls end with, in order: give `onToolResult` to `runService`;
 * `last()` is the contract result of the call that ended last.
 */
export function observer() {
  const seen: ToolResultSeen[] = [];
  return {
    seen,
    onToolResult: (x: ToolResultSeen) => {
      seen.push(x);
    },
    last: (): Record<string, unknown> => {
      const x = seen.at(-1);
      if (x === undefined) throw new Error("no tool call has ended");
      return x.result as Record<string, unknown>;
    },
  };
}

/** A tool result as MCP gives it: text only, never a structuredContent (05 §3). */
export function textOnly(r: Record<string, unknown>): string {
  if (Object.hasOwn(r, "structuredContent")) throw new Error("a tool result has structuredContent");
  const content = r["content"] as { type: string; text: string }[];
  if (content.length !== 1 || content[0]?.type !== "text") throw new Error("not one text");
  return content[0].text;
}

/** The protocol era a client speaks: 2025-11-25 by `initialize`, 2026-07-28 by `server/discover`. */
export type Era = "legacy" | "modern";

/** The operations MCP has a tool for (05-surfaces «Tools and the operations they map to»). */
export const MCP_OPERATIONS: ReadonlySet<Operation> = new Set(TOOLS.map((t) => t.operation));

type Params = Readonly<Record<string, unknown>>;

/** A stretch `[from, to)` as two parameters (05 §2): `valid_from` and, when it ends, `valid_to`. */
const stretch = (v: unknown, prefix = "") => {
  if (!Array.isArray(v)) return v === undefined ? {} : undefined;
  const [from, to] = v as unknown[];
  return { [`${prefix}valid_from`]: from, ...(to !== null ? { [`${prefix}valid_to`]: to } : {}) };
};

/** A point in record time as the history tools write it (05 §2): `read:`, `task:`, or as it is. */
const pointOf = (v: unknown): unknown => {
  if (v === null || typeof v !== "object") return v;
  const o = v as Record<string, unknown>;
  if (typeof o["read"] === "string") return `read:${o["read"]}`;
  if (typeof o["task"] === "string") return `task:${o["task"]}`;
  return v;
};

/** A write's ops as record_write takes them: each op's premises at the top, with its index. */
function writeCall(params: Params): { name: string; arguments: Params } | undefined {
  const { ops, ...rest } = params;
  if (!Array.isArray(ops)) return { name: "record_write", arguments: params };
  const premises: Record<string, unknown>[] = [];
  const bare: unknown[] = [];
  for (const [i, op] of ops.entries()) {
    if (op === null || typeof op !== "object" || Array.isArray(op)) {
      bare.push(op);
      continue;
    }
    const { premises: ps, ...o } = op as Record<string, unknown>;
    bare.push(o);
    if (ps === undefined) continue;
    if (!Array.isArray(ps)) return undefined;
    if (ps.length === 0) premises.push({ op: i, clear: true });
    for (const p of ps) {
      if (p === null || typeof p !== "object") return undefined;
      const { valid_during, ...x } = p as Record<string, unknown>;
      const s = stretch(valid_during);
      if (s === undefined) return undefined;
      premises.push({ op: i, ...x, ...s });
    }
  }
  return {
    name: "record_write",
    arguments: { ...rest, ops: bare, ...(premises.length > 0 ? { premises } : {}) },
  };
}

/**
 * The tool call that makes this operation with these parameters, or undefined when no tool's
 * parameters say it (05 §2: the `{confirm}` of `deletion_preview`, a write that mixes an undo with
 * other ops, `include_profiles` of the catalog).
 */
export function toolCall(
  operation: Operation,
  params: Params,
): { name: string; arguments: Params } | undefined {
  switch (operation) {
    case "catalog": {
      const { level, include_profiles, ...rest } = params;
      if (include_profiles !== undefined) return undefined;
      const name =
        level === undefined || level === "list"
          ? "slot_list"
          : level === "table"
            ? "slot_describe"
            : level === "schema"
              ? "slot_definition"
              : undefined;
      return name === undefined ? undefined : { name, arguments: rest };
    }
    case "query": {
      const { valid_during, ...rest } = params;
      const s = stretch(valid_during);
      return s === undefined ? undefined : { name: "record_read", arguments: { ...rest, ...s } };
    }
    case "sql":
      return { name: "record_sql", arguments: params };
    case "history": {
      const { mode, as_of, ...rest } = params;
      const name =
        mode === undefined || mode === "timeline"
          ? "history_show"
          : mode === "as_of"
            ? "history_as_of"
            : mode === "changes"
              ? "history_changes"
              : undefined;
      if (name === undefined) return undefined;
      return {
        name,
        arguments: { ...rest, ...(as_of !== undefined ? { as_of: pointOf(as_of) } : {}) },
      };
    }
    case "sources": {
      const { mode, ...rest } = params;
      if (mode === "get") return { name: "source_get", arguments: rest };
      // A search is a list with words to find (05 §1); a search without them is no call of its.
      if (mode === "search" && rest["q"] === undefined) return undefined;
      if (mode === "list" && rest["q"] !== undefined) return undefined;
      return mode === undefined || mode === "list" || mode === "search"
        ? { name: "source_find", arguments: rest }
        : undefined;
    }
    case "pending":
      return {
        name: params["id"] !== undefined ? "pending_show" : "pending_list",
        arguments: params,
      };
    case "deletion_preview": {
      const { kind, ...rest } = params;
      if ("confirm" in params || (kind !== undefined && kind !== "privacy")) return undefined;
      return { name: "deletion_preview", arguments: rest };
    }
    case "write": {
      const ops = Array.isArray(params["ops"]) ? (params["ops"] as Record<string, unknown>[]) : [];
      const undo = ops.filter((o) => o !== null && typeof o === "object" && "revert" in o);
      if (undo.length > 0) {
        // One op that undoes, and nothing an undo does not take: record_undo (05 §2).
        const [op] = undo;
        if (ops.length !== 1 || op === undefined) return undefined;
        const { revert, intent: _, ...target } = op as Record<string, unknown>;
        const { sv: __, ops: ___, ...rest } = params;
        const r = (revert ?? {}) as Record<string, unknown>;
        if (
          "to" in r ||
          Object.keys(target).some((k) => !["table", "row", "entity", "entity_key"].includes(k))
        )
          return undefined;
        return { name: "record_undo", arguments: { ...rest, ...target, ...r } };
      }
      return writeCall(params);
    }
    case "resolve":
      return { name: "pending_resolve", arguments: params };
    case "schema_draft": {
      const doc = params["document"] as Record<string, unknown> | null | undefined;
      const creates =
        doc === null || typeof doc !== "object" || (doc["base_version"] ?? null) === null;
      return { name: creates ? "slot_create" : "slot_change", arguments: params };
    }
    case "delete":
      return { name: "deletion_apply", arguments: params };
    case "channels.list":
      return { name: "channel_list", arguments: params };
    case "channels.tables":
      return { name: "channel_tables", arguments: params };
    default:
      return undefined;
  }
}

/** Whether MCP takes this call: an operation it has, by a tool whose parameters say it. */
export const mcpTakes = (operation: Operation, params: Params) =>
  MCP_OPERATIONS.has(operation) && toolCall(operation, params) !== undefined;

interface Sent {
  readonly status: number;
  readonly body: string;
}

/** A fetch on the service at `home` (its socket or TCP address), `credential` the bearer token. */
export function socketFetch(
  home: Target,
  credential: string,
  seen: (r: Sent) => void = () => {},
): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const req = new Request(input, init);
    const body = req.body === null ? undefined : Buffer.from(await req.arrayBuffer());
    const headers: Record<string, string> = {};
    req.headers.forEach((v, k) => {
      headers[k] = v;
    });
    if (credential !== "") headers["authorization"] = `Bearer ${credential}`;
    return new Promise<Response>((resolve, reject) => {
      const r = request(
        {
          ...targetOptions(home),
          method: req.method,
          path: new URL(req.url).pathname,
          headers,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            const status = res.statusCode ?? 0;
            seen({ status, body: text });
            const h = new Headers();
            for (const [k, v] of Object.entries(res.headers)) {
              if (typeof v === "string") h.set(k, v);
            }
            const empty = status === 202 || status === 204 || status === 304;
            resolve(new Response(empty ? null : text, { status, headers: h }));
          });
        },
      );
      r.on("error", reject);
      if (body !== undefined) r.write(body);
      r.end();
    });
  }) as typeof fetch;
}

/** A client of the service at `home`, connected as `credential` in `era`. */
export async function mcpClient(
  home: Target,
  credential: string,
  era: Era,
  seen?: (r: Sent) => void,
): Promise<Client> {
  const client = new Client(
    { name: "saveslot-tests", version: "0" },
    era === "modern" ? { versionNegotiation: { mode: { pin: "2026-07-28" } } } : {},
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://local/mcp"), {
      fetch: socketFetch(home, credential, seen),
    }),
  );
  return client;
}

/** The contract's operations over MCP, on the service at `home()`. */
export const mcpDriver =
  (home: () => Target, era: Era, obs: { readonly seen: readonly ToolResultSeen[] }): Driver =>
  async (credential, operation, params, o = {}) => {
    let last: Sent | undefined;
    const refused = (): Outcome | undefined => {
      if (last === undefined || (last.status !== 401 && last.status !== 403)) return undefined;
      const { message: _, ...error } = (JSON.parse(last.body) as { error: Record<string, unknown> })
        .error;
      return { error } as Outcome;
    };
    let client: Client | undefined;
    try {
      client = await mcpClient(home(), credential, era, (r) => {
        last = r;
      });
      const before = obs.seen.length;
      const call = toolCall(operation, params);
      if (call === undefined) throw new Error(`no tool call for ${operation}`);
      const r = await client.callTool({
        name: call.name,
        arguments: {
          ...call.arguments,
          ...(o.task !== undefined ? { task: o.task } : {}),
          ...(o.idempotencyKey !== undefined ? { idempotency_key: o.idempotencyKey } : {}),
        },
      });
      textOnly(r);
      // This call's own result: exactly one more seen, of this tool, with these arguments. A
      // path that did not report would otherwise hand on the result of the call before.
      const seen = obs.seen.slice(before);
      if (seen.length !== 1 || seen[0]?.tool !== call.name) {
        throw new Error(`${call.name}: ${seen.length} results seen for one call`);
      }
      const content = seen[0].result as Record<string, unknown>;
      if (r.isError === true) {
        const { message: _, ...error } = content["error"] as Record<string, unknown>;
        return { error } as Outcome;
      }
      return { result: content };
    } catch (e) {
      const outcome = refused();
      if (outcome !== undefined) return outcome;
      throw e;
    } finally {
      await client?.close().catch(() => {});
    }
  };
