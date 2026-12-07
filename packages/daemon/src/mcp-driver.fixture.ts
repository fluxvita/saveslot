// The MCP adapter as the contract suite's driver: the official client over the service's socket,
// speaking either protocol era, calling an operation's tool (05-surfaces §1). A tool result is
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

/** The operations MCP has a tool for, or a mode of one (`deletion_preview`: 05-surfaces §1). */
export const MCP_OPERATIONS: ReadonlySet<Operation> = new Set(
  TOOLS.flatMap((t) => [t.operation, ...Object.values(t.routed ?? {})]),
);

/**
 * Whether MCP takes this call: an operation it has, less what it does not expose (05-surfaces
 * §2: the `{confirm}` of `deletion_preview`, the preview again by a handle).
 */
export const mcpTakes = (operation: Operation, params: Readonly<Record<string, unknown>>) =>
  MCP_OPERATIONS.has(operation) && !(operation === "deletion_preview" && "confirm" in params);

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

const toolOf = (operation: Operation) => {
  const tool =
    TOOLS.find((t) => t.operation === operation) ??
    TOOLS.find((t) => Object.values(t.routed ?? {}).includes(operation));
  if (tool === undefined) throw new Error(`no tool for ${operation}`);
  return tool.name;
};

/** An operation's parameters as its tool takes them: a preview is a mode of saveslot_sources. */
const argumentsOf = (operation: Operation, params: Readonly<Record<string, unknown>>) => {
  if (operation !== "deletion_preview") return params;
  const { kind, sources, ...rest } = params;
  return { ...rest, mode: "deletion_preview", deletion: { kind, sources } };
};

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
      const r = await client.callTool({
        name: toolOf(operation),
        arguments: {
          ...argumentsOf(operation, params),
          ...(o.task !== undefined ? { task: o.task } : {}),
          ...(o.idempotencyKey !== undefined ? { idempotency_key: o.idempotencyKey } : {}),
        },
      });
      textOnly(r);
      // This call's own result: exactly one more seen, of this tool, with these arguments. A
      // path that did not report would otherwise hand on the result of the call before.
      const seen = obs.seen.slice(before);
      if (seen.length !== 1 || seen[0]?.tool !== toolOf(operation)) {
        throw new Error(`${toolOf(operation)}: ${seen.length} results seen for one call`);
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
