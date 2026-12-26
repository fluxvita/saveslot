// The MCP adapter (docs/zh-CN/spec/05-surfaces.md §1–§3, §11): `/mcp`, Streamable HTTP, the
// official SDK serving both protocol eras (2025-11-25 by `initialize`, 2026-07-28 by
// `server/discover`), stateless: every request is served by a server built for it alone, so
// nothing a request does is carried to the next, and no request relies on an earlier one.
//
// For a request to `/mcp`, in this order, before anything reaches the SDK:
//   1. the service not ready: 503 `unavailable` (`starting`);
//   2. the credential: none or not good, 401 `unauthenticated` with `WWW-Authenticate`, as on HTTP;
//   3. the body (POST): at most 1 MiB, cut off past the limit (413 `too_large`);
//   4. a `tools/call` of a tool the credential has no scope for: 403 with
//      `WWW-Authenticate: Bearer error="insufficient_scope", scope="<scope>"` (05 §1 «How an overstep is reported»).
// Then the SDK, with a server whose tool list is the credential's (05 §1 «The tool list is trimmed by scope»).
// The SDK sees no `Authorization` header: the credential reaches the tools as the principal it
// was authenticated as.
//
// Logged per request: method, route `mcp`, the tool of a `tools/call` when it is one of the
// tools, status, milliseconds. Never a header, a parameter, a request body or a result.

import type { IncomingMessage, ServerResponse } from "node:http";
import {
  errorNamedBack,
  MAX_JSON_DEPTH,
  NOT_IN_THIS_VERSION,
  nestsDeeperThan,
  SEGMENT_KEYS,
} from "@fluxvita/saveslot-contract";
import {
  type CallEffect,
  type CallEnd,
  CHANNELS_PROVIDER,
  ContractError,
  callRecord,
  contractError,
  itemNow,
  kernelCall,
  newCallId,
  type Operation,
  type Principal,
  RetryOnLostConnection,
  releaseWithResponse,
  resolveScopeNeeded,
  runOperation,
  type ServedTenant,
  slotList,
  slotTableNames,
} from "@fluxvita/saveslot-service";
import {
  type CallToolResult,
  createMcpHandler,
  type McpHttpHandler,
  ProtocolError,
  ProtocolErrorCode,
  Server,
} from "@modelcontextprotocol/server";
import {
  type Api,
  type ApiContext,
  closesConnection,
  errorBody,
  header,
  readBytes,
  requestField,
  send,
  sendError,
  sendUnauthenticated,
} from "../api.ts";
import { requestUrl } from "../request-host.ts";
import { HTTP_STATUS } from "../status.ts";
import { BUDGET, budgetFor, plain } from "./budget.ts";
import { instructionsFor } from "./instructions.ts";
import { promptGet, promptList } from "./prompts.ts";
import { type RenderFor, renderError, renderResult } from "./render.ts";
import { handedBackCut } from "./spec-shown.ts";
import { SHOWN_CHARS } from "./text.ts";
import {
  callableBy,
  describe,
  mayCall,
  missingParam,
  notTaken,
  TOOLS,
  type Tool,
  type ToolName,
  toolsFor,
  withheldWhy,
} from "./tools.ts";

/** How long a `server/discover` result may be cached (05 §11; 08-open-questions). */
const DISCOVER_TTL_MS = 5 * 60_000;

/** The request headers the SDK is given: the protocol's own. */
const PASSED = /^(content-type|accept|last-event-id|mcp-[a-z-]+)$/;

/** The headers of a request as the SDK is given them: the protocol's own, never the credential. */
export function sdkHeaders(headers: IncomingMessage["headers"]): Headers {
  const out = new Headers();
  for (const [k, v] of Object.entries(headers)) {
    if (PASSED.test(k) && typeof v === "string") out.set(k, v);
  }
  return out;
}

/** What a server built for one request is built from (the SDK's `authInfo.extra`). */
interface Caller {
  readonly principal: Principal;
  readonly ctx: ApiContext;
  /** Its tenant, lent for this request. */
  readonly tenant: ServedTenant;
  /**
   * The request is (or holds) an `initialize` or a `server/discover`, the only results that give
   * `instructions` (05 §11): only then are the slots read to make them.
   */
  readonly handshake: boolean;
  /**
   * Set when a read-only tool met the tenant's connection gone with nothing given yet: the
   * request is made once more on the tenant opened again (the use throws RetryOnLostConnection).
   */
  readonly lost: { hit: boolean; readonly retryable: boolean };
  /**
   * Set when a tool call was answered `unavailable` (`outdated`): the request's answer closes its
   * connection, so that a retry may reach a newer process (05-surfaces §14).
   */
  readonly closing: { hit: boolean };
  /** Writes a tool call's record, in the server mode; absent: none (the local mode). */
  readonly record?: (tool: Tool, started: number, end: CallEnd) => void;
}

/** The methods whose results carry `instructions` (05 §11). */
const HANDSHAKES: ReadonlySet<unknown> = new Set(["initialize", "server/discover"]);

/**
 * Whether a request body holds exactly one `tools/call`: only then is a request whose call met the
 * tenant's connection gone made once more (no other call of it may have done anything).
 */
export function singleToolCall(body: unknown): boolean {
  return (
    (Array.isArray(body) ? body : [body]).filter(
      (m) => (m as { method?: unknown } | null | undefined)?.method === "tools/call",
    ).length === 1
  );
}

/** Whether a request body is, or holds, a message of a method that gives `instructions`. */
export function isHandshake(body: unknown): boolean {
  return (Array.isArray(body) ? body : [body]).some((m) =>
    HANDSHAKES.has((m as { method?: unknown } | null | undefined)?.method),
  );
}

export interface McpAdapter {
  readonly handler: McpHttpHandler;
}

export function createMcpAdapter(o: { readonly version: () => string }): McpAdapter {
  const handler = createMcpHandler(
    ({ authInfo }) => {
      const caller = authInfo?.extra?.["caller"] as Caller | undefined;
      // Unreachable: every request is authenticated before the SDK sees it.
      if (caller === undefined) throw new Error("an MCP request reached the SDK unauthenticated");
      return serverFor(caller, o.version());
    },
    { responseMode: "json" },
  );
  return { handler };
}

/**
 * The server one request is served by: the tools of its credential, and no other. This is what
 * keeps a credential to its tools. `refusedTools` reads the same body before the SDK does, but only
 * to choose between a 403 and the protocol's error: should the two ever read a body differently, a
 * tool the credential may not call is still no tool here, and is never run. So this serves only
 * the tools the credential may call (its list, and a tool listed only with a scope its call does
 * not need), never all of them behind that check.
 */
async function serverFor(caller: Caller, version: string): Promise<Server> {
  const { principal, tenant } = caller;
  const listed = toolsFor(principal, whereOf(tenant));
  const names = new Set<ToolName>(listed.map((t) => t.name));
  const scoped = principal.visibility.kind === "scoped";
  // The slots it sees, by name and table count: read outside any operation, so no read is
  // recorded (05 §9 «Slot list» 7, §10.1 rule 1).
  const slots = () => slotList(tenant, principal.visibility);
  const instructions = caller.handshake
    ? instructionsFor(names, await slots(), { scoped })
    : undefined;
  const server = new Server(
    { name: "saveslot", version },
    {
      // The tool and prompt lists of a credential do not change while it is used (05 §1, §10.1).
      capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } },
      ...(instructions !== undefined ? { instructions } : {}),
      // What a credential is listed is its own: never cached across credentials (05 §11).
      cacheHints: {
        "server/discover": { ttlMs: DISCOVER_TTL_MS, cacheScope: "private" },
        "tools/list": { cacheScope: "private" },
        "prompts/list": { cacheScope: "private" },
      },
    },
  );
  server.setRequestHandler("prompts/list", async () => promptList(names));
  server.setRequestHandler("prompts/get", async (request) =>
    promptGet(request.params.name, request.params.arguments ?? {}, {
      tools: names,
      scoped,
      slotNames: async () => new Set((await slots()).map((s) => s.name)),
    }),
  );
  server.setRequestHandler("tools/list", async () => ({
    tools: listed.map((t) => describe(t, names)),
  }));
  // A tool listed only with a scope its call does not need is still served by name (05 §1).
  const callable = callableBy(principal, whereOf(tenant));
  server.setRequestHandler("tools/call", async (request) => {
    const tool = callable.find((t) => t.name === request.params.name);
    if (tool === undefined) {
      // A tool that exists but is not this credential's is answered with 403 before the SDK;
      // here a name is no tool at all: the protocol's error, not the contract's (05 §3).
      throw new ProtocolError(ProtocolErrorCode.InvalidParams, "Unknown tool");
    }
    return call(caller, tool, request.params.arguments ?? {});
  });
  return server;
}

/** Where the tenant's tools are listed: whether its provider of linked tables is configured. */
const whereOf = (tenant: ServedTenant) => ({
  linked: tenant.linked?.(CHANNELS_PROVIDER) !== undefined,
});

/**
 * Who a tool's result is written for: the credential's range and tools, and whether the local
 * service serves it (an Artifact's place to open it is `saveslot open` only there,
 * 13-web-viewer/01-origins §2).
 */
export function renderForOf(principal: Principal, tenant: ServedTenant): RenderFor {
  const tools = toolsFor(principal, whereOf(tenant));
  return {
    scoped: principal.visibility.kind === "scoped",
    schema: tools.some((t) => t.scope === "saveslot.schema"),
    delete: tools.some((t) => t.name === "deletion_apply"),
    write: tools.some((t) => t.scope === "saveslot.write"),
    artifact: tools.some((t) => t.name === "artifact_get"),
    local: tenant.local === true,
  };
}

/**
 * What the text of a write tool given a slot and no table says besides the error (05 §2 «Forms
 * written without the schema in view»): the names of that slot's tables the caller can see, looked
 * up, not read. For the text only. Nothing when the refusal is another, the caller sees no slot of
 * that name (one outside its range is told as one that is not there), or they cannot be looked up.
 */
export async function slotTablesOf(
  { principal, tenant }: Pick<Caller, "principal" | "tenant">,
  refused: ContractError,
): Promise<Record<string, unknown>> {
  const slot = refused.detail["slot"];
  if (
    refused.code !== "invalid_argument" ||
    refused.detail["reason"] !== "missing" ||
    refused.detail["param"] !== "table" ||
    typeof slot !== "string"
  ) {
    return {};
  }
  try {
    const names = await slotTableNames(tenant, principal.visibility, slot);
    return names !== undefined && names.length > 0 ? { slot_tables: names } : {};
  } catch {
    return {};
  }
}

/**
 * What the text of a decision refused for needing the user in person says besides the error
 * (05-surfaces §7 `insufficient_scope`): the item and the decision, the item's type, and in server
 * mode the address of its confirmation page, for the item as it is now (looked up, not read: nothing
 * is recorded as the connection's read); locally, nothing more
 * (the text gives the command). For the text only: the error itself is the contract's. Nothing
 * when the refusal is another, or the item cannot be read now.
 */
export async function inPersonOf(
  { principal, ctx, tenant }: Pick<Caller, "principal" | "ctx" | "tenant">,
  refused: ContractError,
  params: Readonly<Record<string, unknown>> | undefined,
): Promise<Record<string, unknown>> {
  const id = params?.["id"];
  const decision = params?.["decision"];
  if (
    refused.code !== "insufficient_scope" ||
    refused.detail["required_scope"] !== "user_session" ||
    typeof id !== "string" ||
    typeof decision !== "string"
  ) {
    return {};
  }
  // The candidate taken, so that the command handed over takes the same one (#1142).
  const candidate = params?.["candidate"];
  const said = {
    item: id,
    decision,
    ...(typeof candidate === "number" ? { candidate } : {}),
    local: ctx.confirmUrl === undefined,
  };
  try {
    // Looked up, not read: the caller is not taken to have seen the item by a refusal's text.
    const now = ctx.now();
    const item = await itemNow({ tenant, principal, id, now });
    if (item === undefined) return { in_person: said };
    let url: string | undefined;
    if (ctx.confirmUrl !== undefined && item.status === "open") {
      try {
        url = await ctx.confirmUrl({
          tenant: tenant.tenant,
          item: id,
          itemVer: item.item_ver,
          issuer: principal.actor,
          now,
        });
      } catch (e) {
        ctx.warn("confirm_url_failed", { error: e instanceof Error ? e.name : "unknown" });
      }
    }
    return {
      in_person: { ...said, type: item.type, ...(url !== undefined ? { confirm_url: url } : {}) },
    };
  } catch {
    return { in_person: said };
  }
}

/** Calls the tool's operation: the result, or the contract's error as an error result. */
async function call(
  { principal, ctx, tenant, lost, closing, record }: Caller,
  tool: Tool,
  args: Readonly<Record<string, unknown>>,
): Promise<CallToolResult> {
  const t0 = performance.now();
  const operation = tool.operation;
  let effect: CallEffect | undefined;
  let refused: ContractError | undefined;
  let paramOf: ((path: string) => string) | undefined;
  let called: Readonly<Record<string, unknown>> | undefined;
  let outcome:
    | { readonly result: Record<string, unknown> }
    | { readonly error: Record<string, unknown> };
  try {
    // A tool call is what the per-tenant limit counts on MCP: refused, it is the tool's error.
    // Taken once a call: not again when the call is made once more (its first try met the
    // connection gone).
    if (tenant.retryOnLost !== false) ctx.rateLimit?.take(tenant.tenant);
    // The forms a host sends before loading the schema, read as the schema has them (05 §2).
    const read = tool.read?.(args) ?? args;
    // What the tool does not take, what MCP does not expose (05 §2) among it, is refused here:
    // the operation itself might take it.
    const withheld = notTaken(tool, read);
    if (withheld !== undefined) {
      // Why, where the tool says why it does not take it (05 §2): an agent then knows the way on.
      const why = withheldWhy(tool, withheld);
      throw new ContractError("invalid_argument", "not a parameter of this tool", {
        reason: "malformed",
        param: withheld,
        ...(why !== undefined ? { withheld: why } : {}),
      } as never);
    }
    // What the tool requires, checked here for every tool: an operation that also takes a call
    // without it (pending without id lists the items) would answer another question.
    const missing = missingParam(tool, read);
    if (missing !== undefined) {
      throw new ContractError("invalid_argument", `${missing} is required`, {
        reason: "missing",
        param: missing,
      });
    }
    const { task, idempotency_key: idempotencyKey, ...own } = read;
    for (const [param, v] of [
      ["task", task],
      ["idempotency_key", idempotencyKey],
    ] as const) {
      if (v !== undefined && typeof v !== "string") {
        throw new ContractError("invalid_argument", `${param} is a string`, {
          reason: "malformed",
          param,
        });
      }
    }
    // As on HTTP, the key goes with the call, not in the parameters; an operation that takes
    // none (a read) refuses it. The tool's own parameters as its operation takes them (05 §1).
    const contract = tool.toContract?.(own) ?? { params: own };
    paramOf = contract.paramOf;
    const params = contract.params;
    called = params;
    // Within the result budget (05 §3): a read is kept to what fits, and recorded so.
    const budget = budgetFor(tool.name, BUDGET, operation, renderForOf(principal, tenant));
    const run = async (body: Record<string, unknown>, op: Operation = operation) =>
      (await runOperation({
        tenant,
        cursors: ctx.cursors,
        operation: op,
        call: kernelCall({
          principal,
          tenant,
          operation: op,
          body,
          ...(typeof task === "string" ? { task } : {}),
          ...(typeof idempotencyKey === "string" ? { idempotencyKey } : {}),
          now: ctx.now(),
          windows: ctx.windows,
          cursors: ctx.cursors,
          // Values longer than this are shown cut (05 §3 «Long values»): a write replacing one
          // with a value from the call is refused (04-contract «Replacing a text value the caller
          // was shown only in part»).
          shownChars: SHOWN_CHARS,
        }),
        warn: ctx.warn,
        fit: budget.fit,
        onEffect: (e) => {
          effect = e;
        },
        ...(ctx.confirmUrl !== undefined ? { confirmUrl: ctx.confirmUrl } : {}),
        ...(op === operation && contract.extras !== undefined ? { extras: contract.extras } : {}),
      })) as Record<string, unknown>;
    // A Spec string shown in part over MCP is not taken back cut (05 §3 «Writing such a value
    // back»): the change is held to the Spec of the revision it is made on.
    if (tool.name === "artifact_update") {
      const cut = await cutBack(params, (rev) =>
        run({ artifact: params["artifact"], rev }, "artifact.get"),
      );
      if (cut !== undefined) {
        throw new ContractError("partially_shown", "a string of the Spec was shown in part", {
          param: cut.param,
          path: cut.path,
          length: cut.length,
          shown: SHOWN_CHARS,
        } as never);
      }
    }
    outcome = { result: budget.finish(plain(await run(params))) };
  } catch (e) {
    // Made once more by the use, when this call is the request's only one (no other call of it
    // has done anything): this try is not told, nor answered. Else answered busy, as a write is.
    if (e instanceof RetryOnLostConnection && lost.retryable) {
      lost.hit = true;
      return { isError: true, content: [] };
    }
    refused = contractError(e, ctx.warn, { tenant: tenant.tenant });
    if (closesConnection(refused)) closing.hit = true;
    outcome = {
      error: withSegmentKeys(withExample(namedBack(errorBody(refused), paramOf, tool), tool), args),
    };
  }
  // Its record (02-architecture §9 «Call record»): one a tool call, the one answered.
  record?.(
    tool,
    t0,
    refused !== undefined
      ? { ok: false, error: refused }
      : { ok: true, ...(effect !== undefined ? { effect } : {}) },
  );
  // Told once, after the call, outside it: an observer that fails changes nothing of the answer
  // (a write that took effect is not reported as an error), and is not told twice.
  try {
    ctx.onToolResult?.({
      principal,
      tool: tool.name,
      arguments: args,
      result: "result" in outcome ? outcome.result : { error: outcome.error },
    });
  } catch {
    ctx.warn("tool_result_observer_failed", {});
  }
  if ("error" in outcome) {
    const inPerson =
      refused !== undefined ? await inPersonOf({ principal, ctx, tenant }, refused, called) : {};
    const tables = refused !== undefined ? await slotTablesOf({ principal, tenant }, refused) : {};
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: renderError(
            { ...outcome.error, ...inPerson, ...tables },
            new Date(ctx.now()),
            (p) => Object.hasOwn(tool.params, p),
          ),
        },
      ],
    };
  }
  // The text only, inside the untrusted boundary (05 §3, §5): no structuredContent, whose
  // strings a host would give the model as they are, with no boundary.
  // "Opened 5 h ago" by the service's clock (the test clock, when there is one).
  return {
    content: [
      {
        type: "text",
        text: renderResult(tool.name, outcome.result, new Date(ctx.now()), {
          ...renderForOf(principal, tenant),
          args,
        }),
      },
    ],
  };
}

/**
 * Whether an artifact_update hands back a string of the Spec as MCP showed it in part: the Spec of
 * its `base_rev`'s revision read (`get`). Checked only on an update the operation would otherwise
 * take as far as its Spec: one of `spec` and `patch`, a `base_rev` of the form the operation takes
 * and that is the current revision's token. Any other is the update's own to answer
 * (`mutually_exclusive`, `malformed`, `artifact_outdated`), never shadowed by `partially_shown`; so
 * is a revision that is not there (`not_found`). Any other refusal of the read is the call's.
 */
export async function cutBack(
  params: Readonly<Record<string, unknown>>,
  get: (rev: number) => Promise<Record<string, unknown>>,
): Promise<ReturnType<typeof handedBackCut>> {
  // The form the operation takes (its `baseRevOf`).
  const base_rev = params["base_rev"];
  const m = typeof base_rev === "string" ? /^([1-9][0-9]*)\.[0-9]+$/.exec(base_rev) : null;
  if (m === null) return undefined;
  // A revision past the safe integers is no revision there is: never read as another `rev`, the
  // update's own answer (`artifact_outdated`).
  const rev = Number(m[1]);
  if (!Number.isSafeInteger(rev)) return undefined;
  const hasPatch = params["patch"] !== undefined;
  const hasSpec = params["spec"] !== undefined;
  if (hasPatch === hasSpec) return undefined;
  const change = hasPatch
    ? Array.isArray(params["patch"])
      ? { patch: params["patch"] as readonly unknown[] }
      : undefined
    : { spec: params["spec"] };
  if (change === undefined) return undefined;
  let base: unknown;
  try {
    const read = await get(rev);
    // Not the current revision's token: the update refuses it as outdated, before any Spec.
    const current = read["artifact"];
    if (
      typeof current === "object" &&
      current !== null &&
      (current as Record<string, unknown>)["rev_token"] !== base_rev
    )
      return undefined;
    base = read["spec"];
  } catch (e) {
    // The base not there, or not that revision: the update answers it the same. Any other
    // refusal (a transient `unavailable` among them) is the update's too, never a check skipped.
    if (e instanceof ContractError && (e.code === "not_found" || e.code === "artifact_outdated")) {
      return undefined;
    }
    throw e;
  }
  return handedBackCut(base, change);
}

/**
 * A refusal of the operation as the tool names things (05 §7): its parameter and its details'
 * paths by `paramOf` (`errorNamedBack`), and an example the operation gave in its own names: its
 * `valid_during` becomes the tool's `valid_from` and `valid_to`, and a `mode` the tool fixes goes.
 * One that still names them, or names nothing else, is left out: never shown as a call that would
 * be refused. An example of a part of a value (a draft's rule) names no parameter and stays.
 */
export function namedBack(
  error: Record<string, unknown>,
  paramOf: ((path: string) => string) | undefined,
  tool?: Pick<Tool, "params">,
): Record<string, unknown> {
  const named = errorNamedBack(error, paramOf);
  const example = named["example"];
  if (tool === undefined || example === null || typeof example !== "object") return named;
  const x = example as Record<string, unknown>;
  if (!Object.hasOwn(x, "valid_during") && !Object.hasOwn(x, "mode")) return named;
  const takes = (k: string) => Object.hasOwn(tool.params, k);
  const { valid_during, mode, ...rest } = x;
  const during =
    Array.isArray(valid_during) && takes("valid_from")
      ? {
          ...(valid_during[0] != null ? { valid_from: valid_during[0] } : {}),
          ...(valid_during[1] != null ? { valid_to: valid_during[1] } : {}),
        }
      : valid_during !== undefined
        ? { valid_during }
        : {};
  const back: Record<string, unknown> = {
    ...rest,
    ...during,
    ...(mode !== undefined && takes("mode") ? { mode } : {}),
  };
  const { example: _, ...without } = named;
  return Object.keys(back).length > 0 &&
    (!Object.hasOwn(back, "valid_during") || takes("valid_during"))
    ? { ...named, example: back }
    : without;
}

/**
 * A refused argument's error with a whole call of the tool that works, when it gives none of its
 * own (05 §7 `invalid_argument`): the tool's first example that has the parameter named, else its
 * first with any. A model that called the tool without its schema in view sees how it is called.
 */
export function withExample(
  error: Record<string, unknown>,
  tool: Pick<Tool, "examples">,
): Record<string, unknown> {
  if (
    error["code"] !== "invalid_argument" ||
    (error["reason"] !== "malformed" && error["reason"] !== "missing") ||
    error["example"] !== undefined
  )
    return error;
  const param = typeof error["param"] === "string" ? error["param"].split("/")[0] : undefined;
  // A handle is answered alike whatever it is (04-contract §15: one never given, one of a slot the
  // caller does not see): no example, which could only show a handle that is none.
  if (param === "confirm") return error;
  const example =
    tool.examples.find((x) => param !== undefined && param !== "" && Object.hasOwn(x, param)) ??
    tool.examples.find((x) => Object.keys(x).length > 0);
  return example === undefined ? error : { ...error, example };
}

/**
 * A refused key of an evidence segment, as the tool names it (`evidence/<j>/<key>`,
 * `op_evidence/<k>/<key>`): the segment's kind, from the arguments, when the key is not one that
 * kind takes, or that a `stated_at` is not of its form (05 §7), for the text to say.
 */
export function withSegmentKeys(
  error: Record<string, unknown>,
  args: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  if (error["code"] !== "invalid_argument" || typeof error["param"] !== "string") return error;
  const m = /^(evidence|op_evidence)\/(\d+)\/([^/]+)$/.exec(error["param"]);
  if (m === null) return error;
  const list = args[m[1] as string];
  const seg = Array.isArray(list) ? (list[Number(m[2])] as unknown) : undefined;
  const kind =
    seg !== null && typeof seg === "object" ? (seg as Record<string, unknown>)["kind"] : undefined;
  const keys = typeof kind === "string" ? SEGMENT_KEYS[kind] : undefined;
  const key = m[3] as string;
  if (key === "stated_at" && keys !== undefined) return { ...error, stated_at_form: true };
  // `op` of op_evidence is its own (an index), not a segment's key.
  if (keys === undefined || keys.includes(key) || (m[1] === "op_evidence" && key === "op"))
    return error;
  return { ...error, segment_kind: kind };
}

/**
 * The scope a `tools/call` in `body` needs and `principal` does not have, if any: a call of a
 * tool that exists but is not in the credential's list (05 §1 «How an overstep is reported»).
 */
/** The tools of every `tools/call` in `body` the credential may not make, in their order. */
/** Each tool call in `body` that `principal` may not make, with its arguments. */
export function refusedTools(
  body: unknown,
  principal: Principal,
): { readonly tool: Tool; readonly args: Readonly<Record<string, unknown>> }[] {
  const out: { tool: Tool; args: Readonly<Record<string, unknown>> }[] = [];
  for (const m of Array.isArray(body) ? body : [body]) {
    if (m === null || typeof m !== "object") continue;
    const { method, params } = m as {
      method?: unknown;
      params?: { name?: unknown; arguments?: unknown };
    };
    if (method !== "tools/call") continue;
    // A tool this version does not offer is no tool at all, whatever the scopes (the protocol's
    // error, below), not one a scope would open.
    const tool = TOOLS.find((t) => t.name === params?.name && !NOT_IN_THIS_VERSION.has(t.name));
    if (tool === undefined || mayCall(principal, tool)) continue;
    const a = params?.arguments;
    out.push({
      tool,
      args:
        a !== null && typeof a === "object" && !Array.isArray(a)
          ? (a as Record<string, unknown>)
          : {},
    });
  }
  return out;
}

/** The scope the first refused tool call in `body` names before its item is known: its tool's. */
export function missingScope(body: unknown, principal: Principal): string | undefined {
  return refusedTools(body, principal)[0]?.tool.scope;
}

/** Handles `req` when it is a request to `/mcp`: true when it did. */
export function handleMcp(
  adapter: McpAdapter,
  api: Api,
  req: IncomingMessage,
  res: ServerResponse,
): boolean {
  // The path as `/v1/` is matched: an absolute-form target is taken the same way.
  if (requestUrl(req).pathname !== "/mcp") return false;
  const started = Date.now();
  let tool: string | undefined;
  const finish = (status: number) =>
    api.log({
      ...requestField(req),
      method: req.method ?? "",
      route: "mcp",
      ...(tool !== undefined ? { tool } : {}),
      status,
      ms: Date.now() - started,
    });

  void (async () => {
    const ctx = api.ready();
    if (ctx === undefined) {
      finish(
        sendError(
          req,
          res,
          new ContractError("unavailable", "the service is starting", { reason: "starting" }),
        ),
      );
      return;
    }
    try {
      const resolved = await ctx.callers.resolve(header(req, "authorization"));
      if (!("principal" in resolved)) {
        // The MCP endpoint's resource is `<public URL>/mcp`: its metadata is the one under the
        // endpoint's path (RFC 9728 §3.1), whose `resource` is the address the client was given.
        const metadata =
          ctx.resourceMetadata === undefined ? undefined : `${ctx.resourceMetadata}/mcp`;
        finish(sendUnauthenticated(req, res, resolved, metadata));
        return;
      }
      // Its tenant held until this response ends (02-architecture §7 «Connection»).
      releaseWithResponse(resolved, res);
      const who = resolved.principal;
      const bytes = req.method === "POST" ? await readBytes(req) : undefined;
      // A body past the nesting limit: refused before it is parsed, as one that is not JSON is
      // answered, with a JSON-RPC error (05-surfaces §3, §13).
      if (bytes !== undefined && nestsDeeperThan(bytes.toString("utf8"), MAX_JSON_DEPTH)) {
        send(req, res, 400, {
          jsonrpc: "2.0",
          id: null,
          error: {
            code: -32600,
            message: `the request nests deeper than ${MAX_JSON_DEPTH} levels of objects and arrays`,
          },
        });
        finish(400);
        return;
      }
      let parsed: unknown;
      if (bytes !== undefined) {
        try {
          parsed = JSON.parse(bytes.toString("utf8"));
        } catch {
          // Not JSON: the SDK answers it with the protocol's parse error.
        }
      }
      const called = (Array.isArray(parsed) ? parsed : [parsed]).find(
        (m) => (m as { method?: unknown } | undefined)?.method === "tools/call",
      ) as { params?: { name?: unknown } } | undefined;
      tool = TOOLS.find((t) => t.name === called?.params?.name)?.name;
      // Each tool call's record, in the server mode (02-architecture §9 «Call record»): its own ID,
      // from when the call began to when its result was made.
      const source = resolved.source;
      const record =
        source === undefined
          ? undefined
          : (t: Tool, started: number, end: CallEnd) =>
              ctx.callRecords?.write(
                callRecord({
                  call: newCallId(),
                  ...requestField(req),
                  at: new Date().toISOString(),
                  started,
                  now: performance.now(),
                  tenant: resolved.tenant,
                  actor: who.actor,
                  source,
                  surface: "mcp",
                  operation: t.operation,
                  route: t.name,
                  end,
                }),
              );
      const refused = refusedTools(parsed, who);
      if (refused.length > 0) {
        const status = HTTP_STATUS.insufficient_scope;
        // The whole request refused: each call of it the credential may not make has its record.
        // A call of it that would have been let through did not happen, and has none.
        const t0 = performance.now();
        // A `pending_resolve` names the scope its item needs (operations.ts `resolveScopeNeeded`).
        // Only the first refused call's item is looked up, as only it names the challenge: a
        // refused request takes no token from the rate limiter, so a batch of refused calls must
        // not cost a lookup each. The other calls' records keep the tool's own scope.
        const first = refused[0];
        const scope =
          first === undefined
            ? undefined
            : first.tool.name === "pending_resolve"
              ? await resolved.use((tenant) =>
                  resolveScopeNeeded({
                    tenant,
                    principal: who,
                    id: first.args["id"],
                    now: ctx.now(),
                  }),
                )
              : first.tool.scope;
        const named = refused.map(({ tool: t }, i) => ({
          t,
          scope: i === 0 && scope !== undefined ? scope : t.scope,
        }));
        for (const { t, scope: required } of named) {
          record?.(t, t0, {
            ok: false,
            error: new ContractError(
              "insufficient_scope",
              "the credential may not call this tool",
              {
                required_scope: required,
              },
            ),
          });
        }
        send(
          req,
          res,
          status,
          {
            error: {
              code: "insufficient_scope",
              message: "the credential may not call this tool",
              required_scope: scope,
            },
          },
          { "www-authenticate": `Bearer error="insufficient_scope", scope="${scope}"` },
        );
        finish(status);
        return;
      }
      const headers = sdkHeaders(req.headers);
      // The whole response is made while the tenant is lent: its body is read before it goes back.
      const { response, body, close } = await resolved.use(async (tenant) => {
        const lost = { hit: false, retryable: singleToolCall(parsed) };
        const closing = { hit: false };
        const response = await adapter.handler.fetch(
          new Request("http://local/mcp", {
            method: req.method ?? "GET",
            headers,
            ...(bytes !== undefined ? { body: new Uint8Array(bytes) } : {}),
          }),
          {
            authInfo: {
              token: "",
              clientId: who.actor,
              scopes: [...who.scopes],
              extra: {
                caller: {
                  principal: who,
                  ctx,
                  tenant,
                  handshake: isHandshake(parsed),
                  lost,
                  closing,
                  ...(record !== undefined ? { record } : {}),
                } satisfies Caller,
              },
            },
            ...(parsed !== undefined ? { parsedBody: parsed } : {}),
          },
        );
        const body =
          response.body === null ? undefined : new Uint8Array(await response.arrayBuffer());
        // Nothing of it was sent: the request is made once more, on the tenant opened again.
        if (lost.hit) throw new RetryOnLostConnection();
        return { response, body, close: closing.hit };
      });
      const out: Record<string, string> = { "cache-control": "no-store" };
      response.headers.forEach((v, k) => {
        out[k] = v;
      });
      // After the response's own headers: a tool call answered `outdated` closes the connection.
      if (close) out["connection"] = "close";
      res.writeHead(response.status, out);
      res.end(body);
      finish(response.status);
    } catch (e) {
      finish(sendError(req, res, contractError(e, ctx.warn)));
    }
  })();
  return true;
}
