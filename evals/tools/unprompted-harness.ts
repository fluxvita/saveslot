// In-process saveslot MCP harness for the unprompted read/write eval (docs/zh-CN/spec/10-evals.md).
// Uses the real Pglite store, service operations, and MCP adapter (`listenLocal` -> `/mcp`) so
// changes to `instructions`, tool titles, tool descriptions, or `catalog` rendering take effect
// immediately without mocks.
//
// Each profile is seeded once into a clean template home directory, then cloned into isolated
// working copies as needed so writes in one case never leak into another.

import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type CallerResolver,
  CursorKeys,
  closeLocalTenant,
  initLocalHome,
  kernelCall,
  type LocalTenant,
  openLocalTenant,
  type Principal,
  runOperation,
  type ServedTenant,
} from "@fluxvita/saveslot-service";
import { osFileLock, PgliteBackend } from "@fluxvita/saveslot-store-pglite";
import { registerActors } from "../../packages/kernel/src/ops/register-actors.fixture.ts";
import type { ApiContext, ToolResultSeen } from "../../packages/server/src/api.ts";
import { type LocalListener, listenLocal } from "../../packages/server/src/local.ts";
import type { RecordedToolCall } from "./unprompted-metrics.ts";
import type { McpToolDef } from "./unprompted-presentations.ts";
import { slotDocumentOf, type UnpromptedProfile } from "./unprompted-schema.ts";

const MCP_PROTOCOL_VERSION = "2025-11-25";
/** The connection the evaluated agent calls as, registered in every template tenant. */
const AGENT = `ci_${"0".repeat(26)}` as const;

/** Fast in-eval PGlite backend: eval temp homes are discarded after each run, no host fsync needed. */
const evalBackend = () => new PgliteBackend({ durability: "pglite-default" });

const MUTATING_TOOLS = new Set([
  "record_write",
  "record_undo",
  "record_upsert",
  "slot_create",
  "slot_change",
  "pending_resolve",
  "deletion_apply",
]);

interface JsonRpcResponse {
  readonly jsonrpc?: string;
  readonly id?: unknown;
  readonly result?: Record<string, unknown>;
  readonly error?: { readonly code: number; readonly message: string };
}

export interface ProfileServerInfo {
  readonly instructions: string;
  readonly tools: readonly McpToolDef[];
}

export interface ToolExecutor {
  callTool(name: string, args: Readonly<Record<string, unknown>>): Promise<RecordedToolCall>;
}

/** One running in-process saveslot instance serving `/mcp` on a short temp unix socket. */
class LiveInstance implements ToolExecutor {
  private readonly dir: string;
  private readonly socketPath: string;
  private readonly tenant: LocalTenant;
  private readonly listener: LocalListener;
  private readonly onToolResultRef: { fn: ((seen: ToolResultSeen) => void) | undefined };
  private rpcId = 0;
  private callQueue: Promise<unknown> = Promise.resolve();

  private constructor(o: {
    readonly dir: string;
    readonly socketPath: string;
    readonly tenant: LocalTenant;
    readonly listener: LocalListener;
    readonly onToolResultRef: { fn: ((seen: ToolResultSeen) => void) | undefined };
  }) {
    this.dir = o.dir;
    this.socketPath = o.socketPath;
    this.tenant = o.tenant;
    this.listener = o.listener;
    this.onToolResultRef = o.onToolResultRef;
  }

  static async start(templateHome: string, clock: string): Promise<LiveInstance> {
    const dir = mkdtempSync(join(tmpdir(), "ss-u-"));
    const home = join(dir, "h");
    const socketPath = join(dir, "s.sock");
    cpSync(templateHome, home, { recursive: true });

    const opened = await openLocalTenant({ home, backend: evalBackend() });
    if (!opened.ok) {
      rmSync(dir, { recursive: true, force: true });
      throw new Error(`failed to open cloned eval tenant: ${opened.failure}`);
    }
    const tenant = opened.tenant;
    const cursors = await CursorKeys.open(home);
    const nowIso = new Date(clock).toISOString();
    const served: ServedTenant = {
      tenant: tenant.tenant,
      store: tenant.store,
      anchor: tenant.anchor,
      connections: {
        // Local mode handles connections through the store; eval agent calls only read/write slots.
        issue: async () => {
          throw new Error("connections.issue not used in direct-API eval");
        },
        revoke: async () => {
          throw new Error("connections.revoke not used in direct-API eval");
        },
        update: async () => {
          throw new Error("connections.update not used in direct-API eval");
        },
      } as unknown as ServedTenant["connections"],
    };

    const agentPrincipal: Principal = {
      kind: "connection",
      actor: AGENT,
      scopes: ["saveslot.read", "saveslot.write"],
      visibility: { kind: "all" },
    };

    const callers: CallerResolver = {
      async resolve(authorization) {
        if (authorization !== "Bearer eval-agent") {
          return { code: "unauthenticated", reason: "invalid" };
        }
        return {
          principal: agentPrincipal,
          tenant: tenant.tenant,
          use: async (fn) => fn(served),
        };
      },
    };

    const onToolResultRef: { fn: ((seen: ToolResultSeen) => void) | undefined } = { fn: undefined };
    const apiCtx: ApiContext = {
      callers,
      cursors,
      windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
      now: () => nowIso,
      warn: () => {},
      onToolResult: (seen) => onToolResultRef.fn?.(seen),
    };

    const listener = await listenLocal({
      socketPath,
      health: () => ({
        state: "ready",
        version: "eval",
        pid: process.pid,
        since: nowIso,
      }),
      api: {
        ready: () => apiCtx,
        log: () => {},
      },
    });

    return new LiveInstance({ dir, socketPath, tenant, listener, onToolResultRef });
  }

  private mcpRpc(method: string, params: Record<string, unknown> = {}): Promise<JsonRpcResponse> {
    this.rpcId += 1;
    const body = JSON.stringify({ jsonrpc: "2.0", id: this.rpcId, method, params });
    return new Promise((resolve, reject) => {
      const req = request(
        {
          socketPath: this.socketPath,
          agent: false,
          method: "POST",
          path: "/mcp",
          headers: {
            authorization: "Bearer eval-agent",
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            "mcp-protocol-version": MCP_PROTOCOL_VERSION,
          },
        },
        (res) => {
          let raw = "";
          res.setEncoding("utf8");
          res.on("data", (chunk: string) => {
            raw += chunk;
          });
          res.on("end", () => {
            try {
              const trimmed = raw.trim();
              if (trimmed.startsWith("{")) {
                resolve(JSON.parse(trimmed) as JsonRpcResponse);
                return;
              }
              // Streamable HTTP may wrap the JSON-RPC message in an SSE `data:` frame.
              const dataLines = trimmed
                .split(/\r?\n/)
                .filter((l) => l.startsWith("data:"))
                .map((l) => l.slice("data:".length).trim())
                .filter((l) => l !== "");
              const payload = dataLines[dataLines.length - 1];
              if (payload === undefined) {
                throw new Error("no JSON payload found");
              }
              resolve(JSON.parse(payload) as JsonRpcResponse);
            } catch (e) {
              reject(
                new Error(
                  `invalid MCP JSON response (${res.statusCode}): ${raw.slice(0, 200)}: ${String(e)}`,
                ),
              );
            }
          });
        },
      );
      req.on("error", reject);
      req.write(body);
      req.end();
    });
  }

  async discover(): Promise<ProfileServerInfo> {
    const init = await this.mcpRpc("initialize", {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "saveslot-unprompted-eval", version: "0.0.0" },
    });
    if (init.error !== undefined) {
      throw new Error(`MCP initialize failed: ${init.error.message}`);
    }
    const instructions =
      typeof init.result?.["instructions"] === "string" ? init.result["instructions"] : "";

    const listed = await this.mcpRpc("tools/list", {});
    if (listed.error !== undefined) {
      throw new Error(`MCP tools/list failed: ${listed.error.message}`);
    }
    const rawTools = (listed.result?.["tools"] ?? []) as Record<string, unknown>[];
    const tools: McpToolDef[] = rawTools.map((t) => ({
      name: String(t["name"] ?? ""),
      ...(typeof t["title"] === "string" ? { title: t["title"] } : {}),
      ...(typeof t["description"] === "string" ? { description: t["description"] } : {}),
      inputSchema: (t["inputSchema"] as Readonly<Record<string, unknown>>) ?? {
        type: "object",
        properties: {},
      },
    }));
    return { instructions, tools };
  }

  callTool(name: string, args: Readonly<Record<string, unknown>>): Promise<RecordedToolCall> {
    // Serialize calls per LiveInstance so `onToolResultRef` pairs 1-to-1 with each RPC and
    // concurrent reads never race on the unix socket.
    const next = this.callQueue.then(() => this.callToolExclusive(name, args));
    this.callQueue = next.catch(() => {});
    return next;
  }

  private async callToolExclusive(
    name: string,
    args: Readonly<Record<string, unknown>>,
  ): Promise<RecordedToolCall> {
    let seen: ToolResultSeen | undefined;
    this.onToolResultRef.fn = (s) => {
      seen = s;
    };
    try {
      const resp = await this.mcpRpc("tools/call", { name, arguments: args });
      if (resp.error !== undefined) {
        return {
          tool: name,
          arguments: args,
          isError: true,
          text: `MCP protocol error (${resp.error.code}): ${resp.error.message}`,
        };
      }
      const result = resp.result ?? {};
      const isError = result["isError"] === true;
      const content = Array.isArray(result["content"]) ? result["content"] : [];
      const text = content
        .filter(
          (c): c is { type: string; text: string } =>
            c !== null && typeof c === "object" && (c as { type?: unknown }).type === "text",
        )
        .map((c) => c.text)
        .join("\n");
      return {
        tool: name,
        arguments: args,
        isError,
        ...(seen !== undefined ? { contractResult: seen.result } : {}),
        text,
      };
    } finally {
      this.onToolResultRef.fn = undefined;
    }
  }

  async close(): Promise<void> {
    await this.listener.close();
    await closeLocalTenant(this.tenant);
    rmSync(this.dir, { recursive: true, force: true });
  }
}

/**
 * Prepares a seeded template home for one profile and hands out isolated `LiveInstance`s for
 * individual case runs. Reuses a clean instance across read-only cases and replaces it whenever
 * any write occurred.
 */
export class ProfileHarness {
  readonly profile: UnpromptedProfile;
  readonly serverInfo: ProfileServerInfo;
  private readonly templateDir: string;
  private readonly templateHome: string;
  private sharedClean: LiveInstance | undefined;

  private constructor(
    profile: UnpromptedProfile,
    templateDir: string,
    templateHome: string,
    serverInfo: ProfileServerInfo,
    initialClean: LiveInstance,
  ) {
    this.profile = profile;
    this.templateDir = templateDir;
    this.templateHome = templateHome;
    this.serverInfo = serverInfo;
    this.sharedClean = initialClean;
  }

  static async create(profile: UnpromptedProfile): Promise<ProfileHarness> {
    const templateDir = mkdtempSync(join(tmpdir(), "ss-tpl-"));
    const templateHome = join(templateDir, "h");
    const nowIso = new Date(profile.clock).toISOString();

    await initLocalHome({
      home: templateHome,
      backend: evalBackend(),
      lock: osFileLock,
      now: nowIso,
    });

    const opened = await openLocalTenant({ home: templateHome, backend: evalBackend() });
    if (!opened.ok) {
      rmSync(templateDir, { recursive: true, force: true });
      throw new Error(`failed to open template tenant for ${profile.id}: ${opened.failure}`);
    }
    const tenant = opened.tenant;
    const cursors = await CursorKeys.open(templateHome);
    const served: ServedTenant = {
      tenant: tenant.tenant,
      store: tenant.store,
      anchor: tenant.anchor,
      connections: undefined as never,
    };
    const userPrincipal: Principal = {
      kind: "user",
      actor: tenant.user,
      scopes: ["saveslot.read", "saveslot.write", "saveslot.schema", "saveslot.delete"],
      visibility: { kind: "all" },
    };
    const windows = { requestKey: 600_000, idempotencyKey: 86_400_000 };

    try {
      await registerActors(tenant.store, [AGENT]);
      const svBySlot = new Map<string, number>();
      for (const s of profile.slots) {
        const doc = slotDocumentOf(s, profile.timezone);
        const res = (await runOperation({
          tenant: served,
          cursors,
          operation: "schema_draft",
          call: kernelCall({
            principal: userPrincipal,
            tenant: served,
            operation: "schema_draft",
            body: { document: doc },
            idempotencyKey: `${profile.id}-slot-${s.name}`,
            now: nowIso,
            windows,
            cursors,
          }),
          warn: () => {},
        })) as Record<string, unknown>;
        const sv = res["sv"];
        if (typeof sv !== "number") {
          throw new Error(`slot ${s.name} creation returned no sv`);
        }
        svBySlot.set(s.name, sv);
      }

      for (const [i, seed] of profile.seed.entries()) {
        const slot = seed.table.split(".")[0] ?? "";
        const sv = svBySlot.get(slot);
        if (sv === undefined) {
          throw new Error(`seed[${i}] table "${seed.table}": unknown slot "${slot}"`);
        }
        const op: Record<string, unknown> = {
          intent: seed.intent ?? "insert",
          table: seed.table,
          set: seed.set,
          ...(seed.entity_key !== undefined ? { entity_key: seed.entity_key } : {}),
          ...(seed.valid_from !== undefined ? { valid_from: seed.valid_from } : {}),
          ...(seed.valid_to !== undefined ? { valid_to: seed.valid_to } : {}),
        };
        await runOperation({
          tenant: served,
          cursors,
          operation: "write",
          call: kernelCall({
            principal: userPrincipal,
            tenant: served,
            operation: "write",
            body: {
              sv,
              evidence: [{ kind: "user_message", text: seed.evidence }],
              ops: [op],
            },
            idempotencyKey: `${profile.id}-seed-${i + 1}`,
            now: nowIso,
            windows,
            cursors,
          }),
          warn: () => {},
        });
      }
    } catch (e) {
      await closeLocalTenant(tenant);
      rmSync(templateDir, { recursive: true, force: true });
      throw e;
    }
    await closeLocalTenant(tenant);

    let initialClean: LiveInstance | undefined;
    try {
      initialClean = await LiveInstance.start(templateHome, profile.clock);
      const serverInfo = await initialClean.discover();
      return new ProfileHarness(profile, templateDir, templateHome, serverInfo, initialClean);
    } catch (e) {
      if (initialClean !== undefined) await initialClean.close();
      rmSync(templateDir, { recursive: true, force: true });
      throw e;
    }
  }

  /**
   * Runs one isolated case callback with a `ToolExecutor`.
   *
   * Uses copy-on-write isolation: read-only calls run against the shared clean instance (safe
   * under concurrency because PgliteBackend serializes queries per store). As soon as a case
   * invokes any mutating tool, a dedicated clone is started lazily (replaying any prior reads in
   * this case so read-tracking / `ver` checks remain faithful) and closed when the case ends.
   */
  async withExecutor<T>(fn: (exec: ToolExecutor) => Promise<T>): Promise<T> {
    if (this.sharedClean === undefined) {
      this.sharedClean = await LiveInstance.start(this.templateHome, this.profile.clock);
    }
    const clean = this.sharedClean;
    let clone: LiveInstance | undefined;
    const priorReads: { name: string; args: Readonly<Record<string, unknown>> }[] = [];

    const exec: ToolExecutor = {
      callTool: async (name, args) => {
        if (clone !== undefined) {
          return clone.callTool(name, args);
        }
        if (MUTATING_TOOLS.has(name)) {
          clone = await LiveInstance.start(this.templateHome, this.profile.clock);
          for (const prev of priorReads) {
            await clone.callTool(prev.name, prev.args);
          }
          return clone.callTool(name, args);
        }
        if (
          name === "record_read" ||
          name === "history_show" ||
          name === "history_as_of" ||
          name === "history_changes" ||
          name === "pending_list" ||
          name === "pending_show"
        ) {
          priorReads.push({ name, args });
        }
        return clean.callTool(name, args);
      },
    };
    try {
      return await fn(exec);
    } finally {
      if (clone !== undefined) {
        await clone.close();
      }
    }
  }

  async close(): Promise<void> {
    if (this.sharedClean !== undefined) {
      const inst = this.sharedClean;
      this.sharedClean = undefined;
      await inst.close();
    }
    rmSync(this.templateDir, { recursive: true, force: true });
  }
}
