// The HTTP adapter (docs/zh-CN/spec/05-surfaces.md §13–§15): `/v1/…` routes onto the contract's
// operations, through the service layer's authentication, permission, paging handles and contract
// errors. Requests in this version are the local ones, on the unix socket.
//
// For a `/v1/` request, in this order:
//   1. the service not ready (still opening the tenant): 503 `unavailable` (`starting`);
//   2. `Authorization` (`Bearer <token>`): none or not good, 401 `unauthenticated` with
//      `WWW-Authenticate` (local: no `resource_metadata`; `error="invalid_token"` for a token that
//      is not good);
//   3. the route: none, 404 `not_found` (`route`); a route of a later version, 501
//      `not_in_this_version` (`operation`);
//   4. the body (POST, PATCH): JSON, at most 1 MiB, read as it arrives and cut off past the limit
//      (413 `too_large`); GET takes its parameters from the query string, by the contract's names,
//      `limit`, `after_seq` and `per_connection` numbers, `include_revoked`,
//      `include_pending_deletion`, `include_profiles` and `summary` booleans, `tables` a
//      comma-separated list;
//   5. `X-Task-Id` and `Idempotency-Key`: their bytes decoded as UTF-8, 400 `invalid_argument`
//      (`malformed`) when they are not well-formed;
//   6. the operation; its result 200, its error by the contract code's status.
//
// Logged per request: method, route name, status, milliseconds. Never a header, a path parameter,
// the query string, a request body or a response body.

import type { IncomingMessage, ServerResponse } from "node:http";
import { type ImportResult, SCOPES } from "@fluxvita/saveslot-contract";
import {
  type ActivityWaits,
  type Asker,
  type AuthFailure,
  askedOperation,
  CALL_HEADER,
  type CallEffect,
  type CallEnd,
  type CallerResolver,
  type CallRecorder,
  type ConfirmUrlOf,
  ContractError,
  type CursorKeys,
  callRecord,
  contractError,
  IMPORT_BUSY_RETRY_AFTER,
  isOldSharing,
  isSharing,
  kernelCall,
  label,
  newCallId,
  type Operation,
  oldSharing,
  operationAllowed,
  outsideWebSet,
  type PendingOperation,
  type PendingOperations,
  type Principal,
  type RecordedParams,
  type ResolvedCaller,
  recordedExport,
  releaseWithResponse,
  requestIdFor,
  resolveScopeNeeded,
  runOperation,
  type ServedTenant,
  type SharingOperation,
  type SharingOperations,
  type TenantRateLimiter,
  tokenHash,
  type UserId,
  WEB_OPERATIONS,
  type WebAsker,
  waiterOf,
  webOnly,
} from "@fluxvita/saveslot-service";
import { activityParams, longPoll, waitMsOf } from "./activity-http.ts";
import {
  approve,
  askElsewhere,
  confirmationOf,
  isPendingKind,
  type RecentLogin,
  rejectAll,
  rejectOne,
  SessionEnded,
  statusOut,
  waitingOut,
} from "./confirmations.ts";
import { streamExport } from "./export-stream.ts";
import { header, readBody, readBodyText, readBytes, send } from "./http-io.ts";
import { requestUrl } from "./request-host.ts";
import { memberText } from "./spec-text.ts";
import { HTTP_STATUS } from "./status.ts";
import {
  csrfGood,
  currentWebSession,
  fromLocalViewer,
  fromViewer,
  localWebSessionOut,
  redeemLocalWebSession,
  redeemWebSession,
  sendWebError,
  sendWebUnauthenticated,
  WEB_TOKEN_HEADER,
  type WebApi,
  webCookie,
  webLogout,
  webLogoutExpired,
} from "./web.ts";

export {
  header,
  isJson,
  MAX_BODY_BYTES,
  readBody,
  readBodyText,
  readBytes,
  send,
  writeNumbers,
} from "./http-io.ts";

/** What the adapter needs once the service is ready. */
export interface ApiContext {
  /** Who a request comes from, and its tenant, lent for the request. */
  readonly callers: CallerResolver;
  /**
   * The protected resource metadata's URL (`<public URL>/.well-known/oauth-protected-resource`),
   * given in each 401's challenge (05-surfaces §14, RFC 9728): the server mode's; none locally.
   * The MCP endpoint's 401 names the same URL with `/mcp` appended, the metadata of `/mcp`.
   */
  readonly resourceMetadata?: string;
  /**
   * The page on connecting an agent to this deployment (`SAVESLOT_SETUP_URL`, 06-cli §4.1), named
   * in the message of a 401 and of a request to no route, so that an agent that reached the HTTP API
   * by guessing finds the way in; absent: the messages name nothing.
   */
  readonly setupUrl?: string;
  /** The per-tenant request limit (02-architecture §5 «Rate limiting and quotas»); absent: none. */
  readonly rateLimit?: TenantRateLimiter;
  /**
   * The waiting long polls of `activity` in this process (05-surfaces section 14); absent: a call
   * with `wait_ms` above 0 is answered with its first read.
   */
  readonly activityWaits?: ActivityWaits;
  /**
   * Where the server mode's call records go when the deployer turned them on
   * (`SAVESLOT_CALL_RECORDS`, 02-architecture §9 «Call record»); absent: none written.
   */
  readonly callRecords?: CallRecorder;
  readonly cursors: CursorKeys;
  readonly windows: { readonly requestKey: number; readonly idempotencyKey: number };
  readonly now: () => string;
  /**
   * The test clock, only when the service was started with one (02-architecture §11 «评测对实现的
   * 要求»): moves it forward by a number of milliseconds and gives the new moment. Absent, the
   * route that moves it does not exist.
   */
  readonly evalClock?: { readonly advance: (ms: number) => string };
  /**
   * Each MCP tool call's contract result, as the call ended (the result, or `{error}`): for the
   * tests and the evaluation log. Given only in code: never from the command line, configuration
   * or the environment. The tool result itself carries text only (05-surfaces §3).
   */
  readonly onToolResult?: (seen: ToolResultSeen) => void;
  /**
   * Tests only: how long an export waits for its reader to take what was written before it cuts
   * the connection (the kernel's EXPORT_STALL_MS otherwise).
   */
  readonly exportStallMs?: number;
  /** Not-implemented paths and internal errors (no request content). */
  readonly warn: (event: string, fields: Readonly<Record<string, string>>) => void;
  /**
   * `import` (`POST /v1/import`, 05-surfaces): the export file's bytes, read as they come in, into
   * the empty tenant, the user's session calling. Absent, the route is not in this version. Called
   * once the caller is authenticated and the tenant no longer lent for that: the import holds it.
   */
  readonly import?: (o: {
    readonly principal: Principal;
    /** The caller's tenant. */
    readonly tenant: ServedTenant["tenant"];
    readonly body: AsyncIterable<Uint8Array>;
    readonly now: string;
  }) => Promise<ImportResult>;
  /**
   * Whether an import holds the tenant now: every request is refused before it is authenticated
   * (`unavailable`, `importing`), another import with `rate_limited` (`busy`).
   */
  readonly importing?: () => boolean;
  /**
   * The web viewer's `/web/…` (13-web-viewer/02-sessions §3), when it is turned on: the same routes
   * as `/v1/…` under `/web`, with a web session as the credential (./web.ts).
   */
  readonly web?: WebApi;
  /**
   * `POST /v1/web/open` (05-surfaces §15): the viewer's address for a path on it, in local mode
   * with a one-time code, its loopback listener opened when needed (13-web-viewer/03-local-access).
   * Absent, the viewer is not turned on: `not_found`.
   */
  readonly webOpen?: (
    path: string,
    now: string,
  ) => Promise<{ readonly url: string; readonly expires_at?: string }>;
  /**
   * The server mode: the address of the confirmation page for an item only the user in person may
   * confirm, given in its detail and in a write receipt (05-surfaces «Confirmation page for the
   * user in person»). Absent (the local mode): none.
   */
  readonly confirmUrl?: ConfirmUrlOf;
  /**
   * The operations web and console sessions asked for that wait for a person's confirmation
   * (13-web-viewer/08-reverification): `/v1/confirmations…`, and what `/web` may start. Absent:
   * neither.
   */
  readonly pending?: PendingOperations;
  /**
   * The server mode: the console session (the deployer's front end) a caller's `grant` is, which
   * starts those operations and does not confirm them; undefined for one signed in from the command
   * line, `ended` when it is voided meanwhile.
   */
  readonly consoleSession?: (grant: string) => Promise<Asker | undefined | "ended">;
  /**
   * The server mode: lets a console session issue a connection directly after a recent sign-in.
   * Absent: each is confirmed.
   */
  readonly recentLogin?: RecentLogin;
  /** Sharing Artifacts between accounts (12-artifacts/06-sharing): server mode only. */
  readonly sharing?: SharingOperations | undefined;
  /** The address of an Artifact's sharing dialog; absent when the web viewer is off. */
  readonly shareDialog?: ((artifact: string) => string) | undefined;
  /** The address of the page that confirms one of them (server mode). */
  readonly pendingPage?: (p: PendingOperation) => Promise<string>;
}

/** One MCP tool call, as the service saw it end. */
export interface ToolResultSeen {
  readonly principal: Principal;
  readonly tool: string;
  readonly arguments: Readonly<Record<string, unknown>>;
  readonly result: Readonly<Record<string, unknown>>;
}

/**
 * Why a service is not ready (04-contract `unavailable`): starting, or stopping, with when to try
 * again if it says.
 */
export interface NotReady {
  readonly reason: "starting" | "stopping";
  readonly retryAfter?: number;
}

export interface Api {
  /** The service's context, or undefined while it is not ready. */
  readonly ready: () => ApiContext | undefined;
  /** Why it is not ready, when `ready` gives nothing; starting when this is not given. */
  readonly notReady?: () => NotReady;
  /** One line per request: method, route name, status, milliseconds. */
  readonly log: (fields: Readonly<Record<string, string | number>>) => void;
}

/** One of the operations of sharing, outside any use of a tenant: it takes those it needs itself. */
async function shareRequest(o: {
  readonly ctx: ApiContext;
  readonly caller: ResolvedCaller;
  readonly operation: SharingOperation;
  readonly params: Obj;
  readonly now: string;
  readonly task?: string | undefined;
  readonly idempotencyKey?: string | undefined;
  /** The web session it came with; none of another kind. */
  readonly web?: WebAsker;
}): Promise<unknown> {
  const { ctx, caller, operation } = o;
  const call = kernelCall({
    principal: caller.principal,
    tenant: { tenant: caller.tenant },
    operation,
    body: o.params,
    ...(o.task !== undefined ? { task: o.task } : {}),
    ...(o.idempotencyKey !== undefined ? { idempotencyKey: o.idempotencyKey } : {}),
    now: o.now,
    windows: ctx.windows,
    cursors: ctx.cursors,
  });
  const { sharing } = ctx;
  if (sharing === undefined)
    throw new ContractError(
      "not_in_this_version",
      "local mode has one account: nothing is shared",
      {
        reason: "operation",
      },
    );
  const user = caller.principal.actor as UserId;
  // What others share is read in their tenants: its own is not held meanwhile, or one request
  // would keep two open.
  if (operation.startsWith("shared.")) caller.release?.();
  return sharing.run({
    user,
    tenant: caller.tenant,
    call,
    warn: ctx.warn,
    operation,
    ...(o.web !== undefined ? { web: o.web } : {}),
  });
}

/** An operation whose answer was streamed as it was made (`export`): nothing more to send. */
const STREAMED: unique symbol = Symbol("streamed");

/** A long poll's read after a wake-up found its credential no longer good (05-surfaces section 14). */
class Reauthentication extends Error {
  readonly failure: AuthFailure;
  constructor(failure: AuthFailure) {
    super("the credential is no longer good");
    this.failure = failure;
  }
}

/** The viewer's address (`saveslot open`), the user session's only (05-surfaces §15). */
export const WEB_OPEN_PATH = "/v1/web/open";

/**
 * `POST /v1/web/open`'s `path`: a path on the viewer origin, which can name no other host or
 * scheme (05-surfaces §15). Absent, `/`.
 */
export function webOpenPath(body: Readonly<Record<string, unknown>>): string {
  const path = body["path"];
  if (path === undefined) return "/";
  if (
    typeof path !== "string" ||
    !path.isWellFormed() ||
    path.length > 2048 ||
    !path.startsWith("/") ||
    path.startsWith("//") ||
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses
    /[\\#\u0000-\u001f\u007f]/.test(path)
  ) {
    throw new ContractError("invalid_argument", "a path on the viewer origin", {
      reason: "malformed",
      param: "path",
    });
  }
  return path;
}

/** The test clock's route: only when the service was started with one; otherwise no such route. */
export const EVAL_CLOCK_PATH = "/v1/eval/clock";

/** An ISO 8601 duration of days, hours, minutes and seconds (`P1D`, `PT2H30M`), forward only. */
const DURATION = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d{1,3})?)S)?)?$/;

/** `advance` in milliseconds: a duration above zero, or `invalid_argument`. */
export function durationMs(v: unknown): number {
  const m = typeof v === "string" && !v.endsWith("T") ? DURATION.exec(v) : null;
  const ms =
    m === null
      ? 0
      : ((Number(m[1] ?? 0) * 24 + Number(m[2] ?? 0)) * 60 + Number(m[3] ?? 0)) * 60_000 +
        Math.round(Number(m[4] ?? 0) * 1000);
  if (!(ms > 0)) {
    throw new ContractError("invalid_argument", "advance is a duration forward, such as PT2H", {
      reason: "malformed",
      param: "advance",
    });
  }
  return ms;
}

type Obj = Record<string, unknown>;

/** What each part of a path is, checked for its form before it goes anywhere. */
type Part = "slot" | "table" | "id" | "source" | "draft" | "any";
const PART_FORM: Readonly<Record<Exclude<Part, "any">, RegExp>> = {
  // Names in this version are ASCII letters, digits and underscores (08-open-questions).
  slot: /^[A-Za-z0-9_]{1,64}$/,
  table: /^[A-Za-z0-9_]{1,64}$/,
  // An item (`pi_`) or a connection (`ci_`): 01-objects «How identifiers are written».
  id: /^(pi_[0-9A-HJKMNP-TV-Z]{16}|ci_[0-9A-HJKMNP-TV-Z]{26})$/,
  // A source (`s_`): 01-objects «How identifiers are written».
  source: /^s_[0-9A-HJKMNP-TV-Z]{16}$/,
  // A schema draft (`d_`): 04-contract-types §1.1.
  draft: /^d_[0-9A-HJKMNP-TV-Z]{16}$/,
};

/** A table name with its slot, `slot.table`, each part of a name's form. */
const QUALIFIED_TABLE = /^([A-Za-z0-9_]{1,64})\.([A-Za-z0-9_]{1,64})$/;

interface Route {
  readonly method: string;
  readonly pattern: RegExp;
  readonly name: string;
  /** What the path's parts are, in order (later routes: not looked at). */
  readonly parts?: readonly Part[];
  /** The operation; absent: a route of a later version. */
  readonly operation?: Operation;
  /** Takes a JSON body. */
  /**
   * The operation takes no body: one given is handed on as the parameter `body`, for the operation
   * to refuse once the caller is checked (`slots.cancel_deletion`).
   */
  readonly noBody?: true;
  readonly body?: true;
  /** The body's `spec` is passed as written too (`WriteExtras.specText`, 01-spec-format §1). */
  readonly specText?: true;
  /** The parameters from the path's parts, the query and the body. */
  readonly params?: (parts: readonly string[], query: Obj, body: Obj) => Obj;
  /** `pending`'s detail of this type of item only: another is not found, and not read. */
  readonly onlyType?: string;
  /** Of `/web` only: `/v1` has no such route. */
  readonly webOnly?: true;
  /** The operations waiting for confirmation (./confirmations.ts); a web session has `status`. */
  readonly confirmations?: "list" | "status" | "approve" | "reject" | "reject_all";
}

const SEG = "([^/]+)";
const route = (method: string, path: string, name: string, more: Partial<Route> = {}): Route => ({
  method,
  pattern: new RegExp(`^${path.replaceAll("{}", SEG)}$`),
  name,
  ...more,
});
/** A body that may not name what the path names. */
const withPath = (body: Obj, key: string, value: string): Obj => {
  if (Object.hasOwn(body, key)) {
    throw new ContractError("invalid_argument", `${key} is in the path`, {
      reason: "malformed",
      param: key,
    });
  }
  return { ...body, [key]: value };
};

/** 05-surfaces §14, §15: this version's routes, then the later ones. */
const ROUTES: readonly Route[] = [
  route("GET", "/v1/slots", "slots", {
    operation: "catalog",
    params: (_, q) => ({ ...q, level: "list" }),
  }),
  route("GET", "/v1/slots/{}", "slot", {
    operation: "catalog",
    parts: ["slot"],
    params: ([slot], q) => ({ ...q, level: "list", slot }),
  }),
  // Removing an empty slot, by its ID: a name there is refused (04-contract §17), since names can
  // be reused. The part has a slot name's form, which an ID has too.
  route("DELETE", "/v1/slots/{}", "slot_remove", {
    operation: "slots.remove",
    parts: ["slot"],
    params: ([slot], q) => ({ ...q, slot_id: slot }),
  }),
  route("GET", "/v1/slots/{}/schema", "slot_schema", {
    operation: "catalog",
    parts: ["slot"],
    params: ([slot], q) => ({ ...q, level: "schema", slot }),
  }),
  route("GET", "/v1/slots/{}/tables", "slot_tables", {
    operation: "catalog",
    parts: ["slot"],
    params: ([slot], q) => ({
      ...q,
      level: "table",
      // Left out when the query has none, so that the kernel says it is missing (04-contract-types §9).
      ...(q["tables"] !== undefined
        ? { tables: (q["tables"] as string[]).map((t) => `${slot}.${t}`) }
        : {}),
    }),
  }),
  route("GET", "/v1/slots/{}/tables/{}", "slot_table", {
    operation: "catalog",
    parts: ["slot", "table"],
    params: ([slot, table], q) => ({ ...q, level: "table", tables: [`${slot}.${table}`] }),
  }),
  route("GET", "/v1/tables/{}", "table", {
    operation: "catalog",
    parts: ["table"],
    params: ([table], q) => ({ ...q, level: "table", tables: [table] }),
  }),
  route("GET", "/v1/slots/{}/policy", "policy_get", {
    operation: "policy.get",
    parts: ["slot"],
    params: ([slot], q) => ({ ...q, slot }),
  }),
  // The channels of linked tables (linked-tables decision §4): the account's, and one's tables.
  route("GET", "/v1/channels", "channels_list", { operation: "channels.list" }),
  route("GET", "/v1/channels/{}/tables", "channels_tables", {
    operation: "channels.tables",
    parts: ["any"],
    params: ([channel], q) => ({ ...q, channel }),
  }),
  // The slot's name in the path; the body `{ "auto_apply"?: [...], "undo_revoke_others"?: …,
  // "user_session_only"?: [...] }`, at least one of them (04-contract §17).
  route("PUT", "/v1/slots/{}/policy", "policy_set", {
    operation: "policy.set",
    parts: ["slot"],
    body: true,
    params: ([slot], _, b) => withPath(b, "slot", slot as string),
  }),
  route("POST", "/v1/query", "query", { operation: "query", body: true }),
  route("POST", "/v1/history", "history", { operation: "history", body: true }),
  route("POST", "/v1/sql", "sql", { operation: "sql", body: true }),
  route("GET", "/v1/pending", "pending", { operation: "pending" }),
  route("GET", "/v1/pending/{}", "pending_item", {
    operation: "pending",
    parts: ["id"],
    params: ([id], q) => ({ ...q, id }),
  }),
  // Whole-slot deletions (05-surfaces §14, 04-contract section 17): the user's list, by `kind`
  // (this version takes `slot`), and cancelling one by its ID.
  route("GET", "/v1/deletions", "deletions_list", { operation: "slots.list_deletions" }),
  // The deletions overdue for physical erasure (02-architecture §7): the user session's, for
  // `saveslot status` and `saveslot doctor`. Before the one-part route, which takes a deletion's ID.
  route("GET", "/v1/deletions/overdue", "deletions_overdue", { operation: "deletions.overdue" }),
  // The ID's form is the service's to judge, after the caller: a connection is refused whatever
  // the ID (04-contract «slots.cancel_deletion»). It takes no body: one given is refused there too.
  route("POST", "/v1/deletions/{}/cancellation", "deletion_cancellation", {
    operation: "slots.cancel_deletion",
    parts: ["any"],
    noBody: true,
    params: ([deletion], q) => ({ ...q, deletion }),
  }),
  // A deletion by its ID (`pi_…`), by its kind (05-surfaces §14): a privacy deletion's item detail,
  // as /v1/pending/{id} of a deletion item only; a whole slot's status, for user sessions only.
  route("GET", "/v1/deletions/{}", "deletion", {
    operation: "pending",
    parts: ["id"],
    params: ([id], q) => ({ ...q, id }),
    onlyType: "deletion",
  }),
  route("POST", "/v1/writes", "writes", { operation: "write", body: true }),
  route("POST", "/v1/pending/{}/resolution", "resolution", {
    operation: "resolve",
    parts: ["id"],
    body: true,
    params: ([id], _, b) => withPath(b, "id", id as string),
  }),
  route("POST", "/v1/drafts", "drafts", { operation: "schema_draft", body: true }),
  // A draft's whole document: the slot's schema as it would be once switched to it (05-surfaces
  // §14); the slot is the query's, as catalog needs it.
  route("GET", "/v1/drafts/{}", "draft", {
    operation: "catalog",
    parts: ["draft"],
    params: ([draft], q) => ({ ...q, level: "schema", draft }),
  }),
  route("POST", "/v1/connections", "connections_issue", {
    operation: "connections.issue",
    body: true,
  }),
  route("GET", "/v1/connections", "connections_list", { operation: "connections.list" }),
  route("PATCH", "/v1/connections/{}", "connections_update", {
    operation: "connections.update",
    parts: ["id"],
    body: true,
    params: ([id], _, b) => withPath(b, "id", id as string),
  }),
  route("DELETE", "/v1/connections/{}", "connections_revoke", {
    operation: "connections.revoke",
    parts: ["id"],
    params: ([id], q) => ({ ...q, id }),
  }),
  route("GET", "/v1/reads", "reads", { operation: "reads.list" }),
  // The operation feed and a slot's tables changed after a position (05-surfaces section 14).
  route("GET", "/v1/activity", "activity", {
    operation: "activity",
    params: (_, q) => activityParams(q, "feed"),
  }),
  route("GET", "/v1/slots/{}/activity/tables", "activity_tables", {
    operation: "activity",
    parts: ["slot"],
    params: ([slot], q) => activityParams(q, "tables", slot),
  }),
  route("GET", "/v1/tenants", "tenants_list", { operation: "tenants.list" }),
  route("PATCH", "/v1/tenant", "tenants_rename", { operation: "tenants.rename", body: true }),
  route("GET", "/v1/log/verify", "log_verify", { operation: "log.verify" }),
  route("GET", "/v1/log/end", "log_end", { operation: "log.end" }),
  route("POST", "/v1/values/repair", "values_repair", { operation: "values.repair", body: true }),
  // A list, or with `q` a search (05-surfaces §14); one source by its ID.
  route("GET", "/v1/sources", "sources", {
    operation: "sources",
    params: (_, q) => ({ ...q, mode: q["q"] !== undefined ? "search" : "list" }),
  }),
  route("GET", "/v1/sources/{}", "source", {
    operation: "sources",
    parts: ["source"],
    params: ([id], q) => ({ ...q, mode: "get", id }),
  }),
  // The official skills (04-contract «skills»): an id the list does not give is not_found.
  route("GET", "/v1/skills", "skills", {
    operation: "skills",
    // A skill's id is in the path (05 §14): not in the list's query. A `file` without it goes to
    // the operation, which answers it as the contract does (`missing`, `id`).
    params: (_, q) => {
      if (Object.hasOwn(q, "id"))
        throw new ContractError("invalid_argument", "a skill is read at /v1/skills/{id}", {
          reason: "malformed",
          param: "id",
        });
      return q;
    },
  }),
  route("GET", "/v1/skills/{}", "skill", {
    operation: "skills",
    parts: ["any"],
    params: ([id], q) => ({ ...q, id }),
  }),
  route("GET", "/v1/export", "export", { operation: "export" }),
  // A web session asks for an export by POST only (13-web-viewer/08-reverification «Initiating»):
  // a GET is one another page of the site, or a prefetch, could make with its cookie.
  route("POST", "/v1/export", "export", { operation: "export", body: true, webOnly: true }),
  // The operations waiting for a person's confirmation (13-web-viewer/08-reverification).
  route("GET", "/v1/confirmations", "confirmations", { confirmations: "list" }),
  route("POST", "/v1/confirmations/reject", "confirmations_reject", {
    confirmations: "reject_all",
  }),
  route("GET", "/v1/confirmations/{}", "confirmation", { confirmations: "status" }),
  route("POST", "/v1/confirmations/{}/approve", "confirmation_approve", {
    confirmations: "approve",
  }),
  route("POST", "/v1/confirmations/{}/reject", "confirmation_reject", { confirmations: "reject" }),
  // Served when the context has `import` (the local mode, the server mode); not an operation.
  route("POST", "/v1/import", "import"),
  // Artifacts (05-surfaces §14). The catalog before the routes of one Artifact, whose ID part it
  // would match. An ID is not checked for its form here: one that names nothing visible is the
  // service's `not_found` (`artifact`), naming nothing (04-contract §18 «Visibility»).
  route("GET", "/v1/artifacts/catalog", "artifact_catalog", { operation: "artifact.catalog" }),
  route("GET", "/v1/artifacts", "artifacts", { operation: "artifact.list" }),
  route("GET", "/v1/artifacts/{}", "artifact", {
    operation: "artifact.get",
    parts: ["any"],
    params: ([artifact], q) => artifactGetParams(artifact as string, q),
  }),
  route("POST", "/v1/artifacts/{}/evaluate", "artifact_evaluate", {
    operation: "artifact.evaluate",
    parts: ["any"],
    body: true,
    params: ([artifact], _, b) => withPath(b, "artifact", artifact as string),
  }),
  route("GET", "/v1/artifacts/{}/health", "artifact_health", {
    operation: "artifact.health",
    parts: ["any"],
    params: ([artifact], q) => ({ ...q, artifact }),
  }),
  route("POST", "/v1/artifacts", "artifact_create", {
    operation: "artifact.create",
    body: true,
    specText: true,
  }),
  route("PATCH", "/v1/artifacts/{}", "artifact_update", {
    operation: "artifact.update",
    parts: ["any"],
    body: true,
    specText: true,
    params: ([artifact], _, b) => withPath(b, "artifact", artifact as string),
  }),
  route("POST", "/v1/artifacts/{}/restore", "artifact_restore", {
    operation: "artifact.restore",
    parts: ["any"],
    body: true,
    params: ([artifact], _, b) => withPath(b, "artifact", artifact as string),
  }),
  route("DELETE", "/v1/artifacts/{}", "artifact_delete", {
    operation: "artifact.delete",
    parts: ["any"],
    params: ([artifact], q) => ({ ...q, artifact }),
  }),
  // Sharing one with another account (12-artifacts/06-sharing «9. Endpoints»).
  route("GET", "/v1/artifacts/{}/shares", "artifact_shares", {
    operation: "artifact.shares",
    parts: ["any"],
    params: ([id], q) => ({ ...q, id }),
  }),
  route("POST", "/v1/artifacts/{}/shares", "artifact_share", {
    operation: "artifact.share",
    parts: ["any"],
    body: true,
    params: ([id], _, b) => withPath(b, "id", id as string),
  }),
  route("POST", "/v1/artifacts/{}/shares/preview", "artifact_share_preview", {
    operation: "artifact.share_preview",
    webOnly: true,
    parts: ["any"],
    body: true,
    params: ([id], _, b) => withPath(b, "id", id as string),
  }),
  route("POST", "/v1/artifacts/{}/link", "artifact_link", {
    operation: "artifact.link",
    parts: ["any"],
    noBody: true,
    params: ([id], q) => ({ ...q, id }),
  }),
  route("POST", "/v1/artifacts/{}/link/reset", "artifact_reset_link", {
    operation: "artifact.reset_link",
    parts: ["any"],
    noBody: true,
    params: ([id], q) => ({ ...q, id }),
  }),
  route("POST", "/v1/artifacts/{}/public", "artifact_publish", {
    operation: "artifact.publish",
    parts: ["any"],
    body: true,
    params: ([id], _, b) => withPath(b, "id", id as string),
  }),
  route("DELETE", "/v1/artifacts/{}/public", "artifact_unpublish", {
    operation: "artifact.unpublish",
    parts: ["any"],
    params: ([id], q) => ({ ...q, id }),
  }),
  route("DELETE", "/v1/artifacts/{}/shares/{}", "artifact_unshare", {
    operation: "artifact.unshare",
    parts: ["any", "any"],
    params: ([id, share], q) => ({ ...q, id, share }),
  }),
  route("GET", "/v1/shared", "shared", {
    operation: "shared.list",
    params: (_, q) => q,
  }),
  route("POST", "/v1/shared/open", "shared_open", {
    operation: "shared.open",
    webOnly: true,
    body: true,
  }),
  route("POST", "/v1/shared/{}/evaluate", "shared_evaluate", {
    operation: "shared.evaluate",
    parts: ["any"],
    body: true,
    params: ([share], _, b) => withPath(b, "share", share as string),
  }),
  // Later versions.
  // `lookup` (04-contract): not offered in this version, which waits for a stronger matching of
  // the user's words; the operation stays in the kernel.
  route("POST", "/v1/lookup", "lookup"),
  route("POST", "/v1/deletions/preview", "deletion_preview", {
    operation: "deletion_preview",
    body: true,
  }),
  route("POST", "/v1/deletions", "deletions", { operation: "delete", body: true }),
  route("POST", "/v1/claims", "claims"),
  route("POST", "/v1/claims/{}/results", "claim_results"),
  route("GET", "/v1/jobs", "jobs"),
  route("GET", "/v1/jobs/{}", "job"),
  route("POST", "/v1/log/reconcile", "log_reconcile"),
];

/**
 * The paths a GET is served at, a part written `{}`: for the test that holds each of them, on
 * `/web`, to change nothing (13-web-viewer/02-sessions §2.2).
 */
export const GET_PATHS: readonly string[] = ROUTES.filter((r) => r.method === "GET").map((r) =>
  r.pattern.source.slice(1, -1).replaceAll("\\/", "/").replaceAll(SEG, "{}"),
);

/**
 * `artifact.get`'s parameters from its query string: `rev` a number, `evaluate` and `check`
 * booleans. The Artifact's parameters `p.<name>` are not among them: `queryTexts` gives them to
 * the operation apart (`extras.queryParams`), where no caller can set them.
 */
function artifactGetParams(artifact: string, q: Obj): Obj {
  const out: Obj = Object.create(null) as Obj;
  for (const [k, v] of Object.entries(q)) {
    if (k.startsWith("p.")) continue;
    out[k] =
      k === "rev" && typeof v === "string" && /^[1-9][0-9]{0,15}$/.test(v)
        ? Number(v)
        : (k === "evaluate" || k === "check") && (v === "true" || v === "false")
          ? v === "true"
          : v;
  }
  return withPath(out, "artifact", artifact);
}

/**
 * The Artifact's parameters of `artifact.get`'s query string, `p.<name>` as written
 * (percent-decoded), for the service to read by each one's kind in the Spec (05-surfaces §14).
 */
function queryTexts(q: Obj): Record<string, string> | undefined {
  const texts: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const [k, v] of Object.entries(q)) if (k.startsWith("p.")) texts[k.slice(2)] = v as string;
  return Object.keys(texts).length > 0 ? texts : undefined;
}

/**
 * The etag `If-None-Match` names (05-surfaces §14): one strong entity-tag as RFC 9110 §8.8.3 writes
 * it, its quotes taken off (`"…"`), or the etag as it is, unquoted. A weak one (`W/"…"`), a list of
 * them and `*` are refused: an evaluation compares one etag exactly.
 */
function entityTag(v: string): string {
  const t = v.trim();
  const quoted = /^"([\x21\x23-\x7e]*)"$/.exec(t);
  if (quoted !== null) return quoted[1] as string;
  if (t === "*" || t.startsWith("W/") || t.includes(",") || t.includes('"') || t === "") {
    throw new ContractError("invalid_argument", "If-None-Match names one strong etag", {
      reason: "malformed",
      param: "if_none_match",
    });
  }
  return t;
}

/** The query string as parameters, by the contract's names. */
function queryParams(search: URLSearchParams): Obj {
  // Keys are the caller's: no prototype, so `__proto__` or `constructor` is a key like any other,
  // for the operation to refuse as unknown.
  const out: Obj = Object.create(null) as Obj;
  for (const key of new Set(search.keys())) {
    const all = search.getAll(key);
    if (all.length > 1) {
      throw new ContractError("invalid_argument", `${key} given twice`, {
        reason: "malformed",
        param: key,
      });
    }
    const v = all[0] as string;
    out[key] =
      (key === "limit" || key === "after_seq" || key === "per_connection") &&
      /^(0|[1-9][0-9]{0,8})$/.test(v)
        ? Number(v)
        : (key === "include_revoked" ||
              key === "include_pending_deletion" ||
              key === "include_profiles" ||
              key === "summary" ||
              key === "counts") &&
            (v === "true" || v === "false")
          ? v === "true"
          : key === "tables"
            ? v.split(",")
            : v;
  }
  return out;
}

const IMPORT_PATH = "/v1/import";

/**
 * `POST /v1/import`: the user's session only; the body is the export file's NDJSON
 * (`Content-Type: application/x-ndjson`), given to the import as it comes in, never held whole
 * (05-surfaces). The limit on a request's body does not apply: the import bounds each line.
 */
async function importRequest(
  req: IncomingMessage,
  url: URL,
  ctx: ApiContext,
  who: Principal,
  tenant: ServedTenant["tenant"],
  run: NonNullable<ApiContext["import"]>,
): Promise<ImportResult> {
  if (who.kind !== "user") {
    throw new ContractError("insufficient_scope", "only the user session imports", {
      required_scope: "user_session",
    });
  }
  if (url.search !== "") {
    throw new ContractError("invalid_argument", "an import takes no parameters", {
      reason: "malformed",
      param: "",
    });
  }
  const type = (req.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase();
  if (type !== "application/x-ndjson") {
    throw new ContractError(
      "invalid_argument",
      "the body is the export file's NDJSON (Content-Type: application/x-ndjson)",
      { reason: "malformed", param: "" },
    );
  }
  return run({ principal: who, tenant, body: req, now: ctx.now() });
}

/**
 * The contract's error object: its detail, then its code and message, which no key of the detail
 * can take the place of.
 */
export function errorBody(e: ContractError): Record<string, unknown> {
  return { ...e.detail, code: e.code, message: e.message };
}

const SCOPE_SET: ReadonlySet<string> = new Set<string>(SCOPES);

/**
 * The challenge of a 403 (05-surfaces §14, RFC 6750 §3.1): `scope` only when what is needed is a
 * scope; a user session or a range of every slot is not one a client can ask for.
 */
function insufficientScopeChallenge(e: ContractError): string {
  const needed = e.detail["required_scope"];
  return typeof needed === "string" && SCOPE_SET.has(needed)
    ? `Bearer error="insufficient_scope", scope="${needed}"`
    : 'Bearer error="insufficient_scope"';
}

/**
 * Whether an error's answer closes its connection: `unavailable` (`outdated`), from a process older
 * than the tenant's storage (05-surfaces §14).
 */
export function closesConnection(e: ContractError): boolean {
  return e.code === "unavailable" && e.detail["reason"] === "outdated";
}

export function sendError(
  req: IncomingMessage,
  res: ServerResponse,
  e: ContractError,
  /** `/web`: no OAuth challenge on a 403 (13-web-viewer/02-sessions §3). */
  o: { readonly challenge?: false } = {},
): number {
  const status = HTTP_STATUS[e.code];
  const retryAfter = e.detail["retry_after"];
  send(
    req,
    res,
    status,
    { error: errorBody(e) },
    {
      ...(e.code === "insufficient_scope" && o.challenge !== false
        ? { "www-authenticate": insufficientScopeChallenge(e) }
        : {}),
      // 05-surfaces §14: `rate_limited`, and `unavailable` when it says when to try again.
      ...(typeof retryAfter === "number" ? { "retry-after": String(retryAfter) } : {}),
      // An older process (05-surfaces §14): the connection closed, so that a retry opens a new one,
      // which a load balancer forwarding by connection may hand to a newer process.
      ...(closesConnection(e) ? { connection: "close" } : {}),
    },
  );
  return status;
}

/**
 * The 401 of a request whose caller is not resolved (05-surfaces §14, RFC 6750 §3.1, RFC 9728 §5.1):
 * a missing credential is told only the scheme; any other reason, as a token that is not good; and
 * in the server mode, either way, where the resource's metadata is.
 */
export function unauthenticatedChallenge(failure: AuthFailure, resourceMetadata?: string): string {
  const params = [
    ...(failure.reason === "missing" ? [] : ['error="invalid_token"']),
    ...(resourceMetadata !== undefined
      ? [`resource_metadata="${resourceMetadata.replace(/[\\"]/g, "\\$&")}"`]
      : []),
  ];
  return params.length === 0 ? "Bearer" : `Bearer ${params.join(", ")}`;
}

/** A message, with where to read how to connect an agent when the deployment names a page for it. */
const withSetup = (message: string, setupUrl: string | undefined): string =>
  setupUrl === undefined ? message : `${message}; to connect an agent, read ${setupUrl}`;

export function sendUnauthenticated(
  req: IncomingMessage,
  res: ServerResponse,
  failure: AuthFailure,
  resourceMetadata?: string,
  setupUrl?: string,
): number {
  const status = HTTP_STATUS.unauthenticated;
  send(
    req,
    res,
    status,
    {
      error: {
        code: failure.code,
        message: withSetup("the credential is not good", setupUrl),
        reason: failure.reason,
      },
    },
    { "www-authenticate": unauthenticatedChallenge(failure, resourceMetadata) },
  );
  return status;
}

const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** Whether it ends what waits: by whom is told apart, and a console session does not approve. */
const settles = (c: Route["confirmations"]) =>
  c === "approve" || c === "reject" || c === "reject_all";

/**
 * The console session `grant` is, if it is one. A service that could not tell, or not hold what one
 * asks for, answers an internal error: never as the command line's session, which runs it.
 */
async function consoleOf(ctx: ApiContext, grant: string): Promise<Asker | undefined | "ended"> {
  if (ctx.consoleSession === undefined || ctx.pending === undefined) {
    throw new Error("a session of a grant, and no way to hold what a console session asks for");
  }
  return await ctx.consoleSession(grant);
}

/**
 * A header whose value is text, `X-Task-Id` or `Idempotency-Key` (05-surfaces §13): its bytes are
 * UTF-8. Node reads a header's bytes one character each (Latin-1); they are taken back as bytes
 * and decoded, and bytes that are not well-formed UTF-8 are refused. The contract's checks of the
 * value (04-contract-types §1.7) are the operation's, on the decoded text.
 */
export function textHeader(req: IncomingMessage, name: string, param: string): string | undefined {
  const v = header(req, name);
  if (v === undefined) return undefined;
  try {
    return UTF8.decode(Buffer.from(v, "latin1"));
  } catch {
    throw new ContractError("invalid_argument", `${param} is not UTF-8`, {
      reason: "malformed",
      param,
    });
  }
}

/**
 * Handles `req` when it is a `/v1/` request: true when it did (the response is sent or being
 * sent), false for any other path.
 */
/** The request's ID as a request line's field (02-architecture §9 «The service log»), when it has one. */
export function requestField(req: IncomingMessage): { readonly request?: string } {
  const id = requestIdFor(req);
  return id !== undefined ? { request: id } : {};
}

export function handleApi(api: Api, req: IncomingMessage, res: ServerResponse): boolean {
  const url = requestUrl(req);
  // `/web/…` is `/v1/…` with a web session (13-web-viewer/02-sessions §3): the same routes, matched
  // by their `/v1` path. Answered only with the viewer turned on (`ctx.web`, read when it is ready).
  const web = url.pathname === "/web" || url.pathname.startsWith("/web/");
  if (!url.pathname.startsWith("/v1/") && !web) return false;
  const path = web ? `/v1${url.pathname.slice("/web".length)}` : url.pathname;
  const started = Date.now();
  let name = "unknown";
  /** Writes this call's record, once it has a tenant and a route (02-architecture §9). */
  let record: ((end: CallEnd) => void) | undefined;
  const finish = (status: number) =>
    api.log({
      ...requestField(req),
      method: req.method ?? "",
      route: name,
      status,
      ms: Date.now() - started,
    });

  void (async () => {
    const ctx = api.ready();
    if (ctx === undefined) {
      const why = api.notReady?.() ?? { reason: "starting" };
      finish(
        sendError(
          req,
          res,
          new ContractError("unavailable", `the service is ${why.reason}`, {
            reason: why.reason,
            ...(why.retryAfter !== undefined ? { retry_after: why.retryAfter } : {}),
          }),
        ),
      );
      return;
    }
    const viewer = ctx.web;
    const resolveWeb = ctx.callers.resolveWeb;
    if (web && (viewer === undefined || resolveWeb === undefined)) {
      finish(
        sendError(req, res, new ContractError("not_found", "no such route", { reason: "route" })),
      );
      return;
    }
    try {
      if (ctx.importing?.() === true) {
        throw url.pathname === IMPORT_PATH && req.method === "POST"
          ? new ContractError("rate_limited", "an import of this tenant is in progress", {
              reason: "busy",
              retry_after: IMPORT_BUSY_RETRY_AFTER,
            })
          : new ContractError("unavailable", "the tenant is being imported into", {
              reason: "importing",
            });
      }
      /**
       * The server mode: a call of a route there is gets its ID (`Saveslot-Call`, whether records
       * are written or not) and its record once it has ended (02-architecture §9 «Call record»).
       */
      const recordFor = (c: ResolvedCaller, operation: string, route: string) => {
        if (c.source === undefined) return;
        const call = newCallId();
        res.setHeader(CALL_HEADER, call);
        const t0 = performance.now();
        const source = c.source;
        record = (end) =>
          ctx.callRecords?.write(
            callRecord({
              call,
              ...requestField(req),
              at: new Date().toISOString(),
              started: t0,
              now: performance.now(),
              tenant: c.tenant,
              actor: c.principal.actor,
              source,
              surface: "http",
              operation,
              route,
              end,
            }),
          );
      };
      let webCaller: (ResolvedCaller & { readonly session: Omit<WebAsker, "session"> }) | undefined;
      // Its token, to authenticate a long poll's reads again (05-surfaces section 14).
      let webToken: string | undefined;
      // Server mode: the session's end moved on, once the request is known to be a use of it.
      let renew: (() => Promise<void>) | undefined;
      if (web && viewer?.mode === "local" && resolveWeb !== undefined) {
        // Local mode (13-web-viewer/03-local-access §2, §3): the short-lived token in
        // `X-Web-Session`, never `Authorization`; no cookie, no CSRF token.
        const now = ctx.now();
        if (header(req, "authorization") !== undefined) {
          name = "web";
          finish(
            sendWebUnauthenticated(
              req,
              res,
              { code: "unauthenticated", reason: "invalid" },
              undefined,
            ),
          );
          return;
        }
        if (req.method !== "GET" && !fromLocalViewer(req, viewer)) {
          name = "web";
          finish(sendWebError(req, res, 403, "origin_mismatch", "not from the viewer origin"));
          return;
        }
        if (url.pathname === "/web/session" && req.method === "POST") {
          name = "web.session.redeem";
          finish(await redeemLocalWebSession(req, res, viewer, now));
          return;
        }
        const token = header(req, WEB_TOKEN_HEADER);
        const found = await resolveWeb(token);
        if (!("principal" in found)) {
          name = url.pathname === "/web/session" ? "web.session" : "web";
          finish(sendWebUnauthenticated(req, res, found, undefined));
          return;
        }
        if (url.pathname === "/web/session" && req.method === "GET") {
          found.release?.();
          name = "web.session";
          send(req, res, 200, localWebSessionOut(viewer, found.session));
          finish(200);
          return;
        }
        if (url.pathname === "/web/logout" && req.method === "POST") {
          found.release?.();
          name = "web.logout";
          viewer.sessions.void(token as string);
          res.writeHead(204, { "cache-control": "no-store" });
          res.end();
          finish(204);
          return;
        }
        webCaller = found;
        webToken = token;
      } else if (
        web &&
        viewer !== undefined &&
        viewer.mode !== "local" &&
        resolveWeb !== undefined
      ) {
        const now = ctx.now();
        const sent = webCookie(req);
        // Never both: a request with `Authorization` is refused, and so is more than one cookie.
        if (header(req, "authorization") !== undefined || sent.many) {
          name = "web";
          finish(
            sendWebUnauthenticated(
              req,
              res,
              { code: "unauthenticated", reason: "invalid" },
              viewer,
            ),
          );
          return;
        }
        if (req.method !== "GET" && !fromViewer(req, viewer)) {
          name = "web";
          finish(sendWebError(req, res, 403, "origin_mismatch", "not from the viewer origin"));
          return;
        }
        if (url.pathname === "/web/session" && req.method === "POST") {
          name = "web.session.redeem";
          finish(await redeemWebSession(req, res, viewer, now));
          return;
        }
        const found = await resolveWeb(sent.token);
        // Signing out where the session has expired signs out all the same: refused as expired, the
        // page or another tab would sign in again by itself (02-sessions §2.3).
        if (
          !("principal" in found) &&
          found.reason === "expired" &&
          url.pathname === "/web/logout" &&
          req.method === "POST" &&
          csrfGood(req, viewer, sent.token as string)
        ) {
          name = "web.logout";
          finish(await webLogoutExpired(res, viewer, sent.token as string, now));
          return;
        }
        if (!("principal" in found)) {
          name = url.pathname === "/web/session" ? "web.session" : "web";
          finish(sendWebUnauthenticated(req, res, found, viewer));
          return;
        }
        const token = sent.token as string;
        // A GET may come without the token; one that carries it is of the session it names, or
        // refused before anything is read (02-sessions §2.2).
        const checked = req.method !== "GET" || header(req, "x-csrf-token") !== undefined;
        if (checked && !csrfGood(req, viewer, token)) {
          found.release?.();
          name = "web";
          finish(
            sendWebError(req, res, 403, "csrf_mismatch", "the CSRF token is not this session's"),
          );
          return;
        }
        // The session's own endpoints: a call as `/web/…`'s are, its record, its ID and its count
        // toward the tenant's rate limit (02-sessions §3).
        const own =
          url.pathname === "/web/session" && req.method === "GET"
            ? "web.session"
            : url.pathname === "/web/logout" && req.method === "POST"
              ? "web.logout"
              : undefined;
        if (own !== undefined) {
          releaseWithResponse(found, res);
          name = own;
          recordFor(found, own, own);
          ctx.rateLimit?.take(found.tenant);
          finish(
            own === "web.session"
              ? currentWebSession(req, res, viewer, token, found.session)
              : await webLogout(req, res, viewer, found.session, now),
          );
          record?.({ ok: true });
          return;
        }
        webCaller = found;
        webToken = sent.token;
        // Only a page's own request is a use: one without the token may be another page's doing.
        if (checked) renew = () => viewer.sessions.renew(token, found.session, now);
      }
      const caller = await (webCaller !== undefined
        ? Promise.resolve(webCaller)
        : ctx.callers.resolve(header(req, "authorization"))
      ).catch((e: unknown) => {
        // The server mode authenticates through the tenant, which an import holding it refuses
        // (`importing`): another import is told it is busy, as the local mode tells it above.
        throw e instanceof ContractError &&
          e.code === "unavailable" &&
          e.detail["reason"] === "importing" &&
          url.pathname === IMPORT_PATH &&
          req.method === "POST"
          ? new ContractError("rate_limited", "an import of this tenant is in progress", {
              reason: "busy",
              retry_after: IMPORT_BUSY_RETRY_AFTER,
            })
          : e;
      });
      if (!("principal" in caller)) {
        finish(sendUnauthenticated(req, res, caller, ctx.resourceMetadata, ctx.setupUrl));
        return;
      }
      // Its tenant held until this response ends (02-architecture §7 «Connection»).
      releaseWithResponse(caller, res);
      const who = caller.principal;
      // A path no route has gets no ID and no record: an ID with no record behind it only wastes
      // a search.
      const matched = ROUTES.find(
        (x) => x.method === req.method && (web || x.webOnly !== true) && x.pattern.test(path),
      );
      if (matched !== undefined) {
        // The `/web` route's own name (13-web-viewer/02-sessions §3 «Call records»).
        recordFor(
          caller,
          matched.operation ?? matched.name,
          web ? `web.${matched.name}` : matched.name,
        );
      }
      // Counted once a request has a tenant, before anything else is done for it.
      ctx.rateLimit?.take(caller.tenant);
      // Nor is what an open page asks by itself for as long as it is open (02-sessions §2.3). A
      // request is answered all the same when the end could not be moved: the next one moves it.
      if (
        matched !== undefined &&
        matched.name !== "activity" &&
        matched.confirmations !== "status"
      )
        await renew?.().catch((e: unknown) => {
          ctx.warn("web_session_renew_failed", { error: (e as Error)?.name ?? "unknown" });
        });
      if (!web && url.pathname === WEB_OPEN_PATH && req.method === "POST") {
        name = "web_open";
        // The user session's only: an app's token is refused, never a code made for it.
        if (who.kind !== "user") {
          throw new ContractError("insufficient_scope", "only the user session opens the viewer", {
            required_scope: "user_session",
          });
        }
        const path = webOpenPath(await readBody(req));
        if (ctx.webOpen === undefined) {
          throw new ContractError("not_found", "the web viewer is not turned on", {
            reason: "route",
          });
        }
        send(req, res, 200, await ctx.webOpen(path, ctx.now()));
        finish(200);
        return;
      }
      if (
        ctx.evalClock !== undefined &&
        url.pathname === EVAL_CLOCK_PATH &&
        req.method === "POST"
      ) {
        name = "eval_clock";
        if (who.kind !== "user") {
          throw new ContractError("insufficient_scope", "only the user session moves the clock", {
            required_scope: "user_session",
          });
        }
        const ms = durationMs((await readBody(req))["advance"]);
        send(req, res, 200, { now: ctx.evalClock.advance(ms) });
        finish(200);
        return;
      }
      let parts: string[] = [];
      const r = ROUTES.find((x) => {
        if (x.method !== req.method || (x.webOnly === true && !web)) return false;
        const m = x.pattern.exec(path);
        if (m === null) return false;
        parts = m.slice(1).map((p) => {
          try {
            return decodeURIComponent(p);
          } catch {
            throw new ContractError("invalid_argument", "a path part is not percent-encoded", {
              reason: "malformed",
              param: "",
            });
          }
        });
        return true;
      });
      if (r === undefined) {
        throw new ContractError("not_found", withSetup("no such route", ctx.setupUrl), {
          reason: "route",
        });
      }
      name = web ? `web.${r.name}` : r.name;
      // A web session: only the operations of its set, refused before anything else is done for
      // the request, its idempotency record looked up included (02-sessions §3).
      const allowed = viewer?.operations ?? WEB_OPERATIONS;
      const pending = ctx.pending;
      // A front end in a browser starts these, to be confirmed elsewhere, or run where that is not
      // needed: a web session, and a console session, asked of its grant only where it matters.
      const kind = r.operation !== undefined && isPendingKind(r.operation);
      const viaGrant =
        !web && (kind || settles(r.confirmations)) && caller.grant !== undefined
          ? await consoleOf(ctx, caller.grant)
          : undefined;
      if (viaGrant === "ended") throw new SessionEnded();
      const asker: Asker | undefined =
        web && kind ? { from: "viewer", session: tokenHash(webToken as string) } : viaGrant;
      const asks = pending !== undefined && kind && asker !== undefined;
      if (web && asks && r.name === "export" && req.method === "GET") {
        res.setHeader("allow", "POST");
        finish(sendWebError(req, res, 405, "method_not_allowed", "an export is asked for by POST"));
        return;
      }
      if (
        web &&
        !asks &&
        !(r.confirmations === "status" && pending !== undefined) &&
        (r.operation === undefined || !allowed.has(r.operation))
      ) {
        throw outsideWebSet();
      }
      // Giving access is the web viewer's alone; a connection is refused below, as everywhere.
      if (
        !web &&
        who.kind === "user" &&
        ctx.sharing !== undefined &&
        r.operation !== undefined &&
        webOnly(r.operation)
      ) {
        const url = ctx.shareDialog?.(parts[0] as string);
        throw new ContractError("insufficient_scope", "only the web viewer does this", {
          required_scope: "web_session",
          ...(url !== undefined ? { url } : {}),
        });
      }
      if (r.confirmations !== undefined && pending !== undefined) {
        if (who.kind !== "user") {
          throw new ContractError("insufficient_scope", "only the user session does this", {
            required_scope: "user_session",
          });
        }
        // A script in the front end that asked would confirm it by itself, and read the result.
        if (asker !== undefined && r.confirmations === "approve") {
          throw new ContractError(
            "insufficient_scope",
            "only a session signed in from the command line confirms this",
            { required_scope: "cli_session" },
          );
        }
        if (url.search !== "" || (await readBytes(req)).length > 0) {
          throw new ContractError("invalid_argument", "it takes no parameters", {
            reason: "malformed",
            param: "",
          });
        }
        const user = who.actor;
        const id = parts[0] ?? "";
        const by = asker === undefined ? "command_line" : "console";
        let effect: CallEffect | undefined;
        const answer = async () => {
          switch (r.confirmations) {
            case "list":
              return { confirmations: (await pending.waiting(user)).map(waitingOut) };
            case "status":
              return statusOut(await confirmationOf(pending, user, id));
            case "reject":
              return rejectOne({ pending, warn: ctx.warn, user, by }, id);
            case "reject_all":
              return rejectAll({ pending, warn: ctx.warn, user, by });
            default:
              return approve(
                { pending, warn: ctx.warn, user, tenant: caller.tenant, use: caller.use },
                id,
                async (p, tenant, done) => {
                  if (isOldSharing(p.kind)) throw oldSharing();
                  const call = kernelCall({
                    principal: who,
                    tenant,
                    operation: p.kind,
                    body:
                      p.kind === "export"
                        ? recordedExport(p.params as unknown as RecordedParams["export"])
                        : {},
                    now: ctx.now(),
                    windows: ctx.windows,
                    cursors: ctx.cursors,
                  });
                  if (p.kind === "export") {
                    const end = await streamExport(req, res, {
                      tenant,
                      call,
                      warn: ctx.warn,
                      ...(ctx.exportStallMs !== undefined ? { stallMs: ctx.exportStallMs } : {}),
                      done,
                    });
                    record?.({ ok: true, complete: end === "whole" });
                    finish(200);
                    return STREAMED;
                  }
                  return runOperation({
                    tenant,
                    cursors: ctx.cursors,
                    operation: p.kind,
                    call,
                    warn: ctx.warn,
                    recorded: p.params,
                    onEffect: (e) => {
                      effect = e;
                    },
                  });
                },
              );
          }
        };
        const result = await answer();
        if (result === STREAMED) return;
        send(req, res, 200, result);
        record?.({ ok: true, ...(effect !== undefined ? { effect } : {}) });
        finish(200);
        return;
      }
      if (r.name === "import" && ctx.import !== undefined) {
        // Not inside `caller.use`: the import holds the tenant, and waits for every use to end.
        const result = await importRequest(req, url, ctx, who, caller.tenant, ctx.import).finally(
          // Its connections disabled and its restore count new: each waiter reads again.
          () => ctx.activityWaits?.wakeTenant(caller.tenant),
        );
        send(req, res, 200, result);
        record?.({ ok: true });
        finish(200);
        return;
      }
      if (r.operation === undefined) {
        throw new ContractError("not_in_this_version", "not in this version", {
          reason: "operation",
        });
      }
      // A table named with its slot on the one-part route: refused, pointing at the two-part
      // route (05-surfaces §14). The names go into the example only when they are names.
      if (r.name === "table" && (parts[0] ?? "").includes(".")) {
        const m = QUALIFIED_TABLE.exec(parts[0] ?? "");
        throw new ContractError(
          "invalid_argument",
          "a table with its slot is read at /v1/slots/{slot}/tables/{table}",
          {
            reason: "malformed",
            param: "table",
            ...(m !== null ? { example: { path: `/v1/slots/${m[1]}/tables/${m[2]}` } } : {}),
          },
        );
      }
      // Each part of the path of its form, or refused before it reaches anything.
      (r.parts ?? []).forEach((kind, i) => {
        if (kind !== "any" && !PART_FORM[kind].test(parts[i] ?? "")) {
          throw new ContractError(
            "invalid_argument",
            `the ${kind} in the path is not of its form`,
            {
              reason: "malformed",
              // A source's ID is the `id` the operation takes.
              param: kind === "source" ? "id" : kind,
            },
          );
        }
      });
      const query = queryParams(url.searchParams);
      let body: Obj = {};
      let extras: { specText?: string; queryParams?: Record<string, string> } | undefined;
      if (r.body) {
        if (url.search !== "") {
          throw new ContractError("invalid_argument", "parameters go in the body", {
            reason: "malformed",
            param: "",
          });
        }
        const read = await readBodyText(req, r.operation === "write");
        body = read.body;
        if (r.specText) {
          const spec = memberText(read.text, "spec");
          if (spec !== undefined && "duplicate" in spec) {
            throw new ContractError("invalid_argument", "spec given twice", {
              reason: "malformed",
              param: "spec",
            });
          }
          if (spec !== undefined) extras = { specText: spec.text };
        }
      }
      let params = r.params !== undefined ? r.params(parts, query, body) : r.body ? body : query;
      // A body where the operation takes none: named, for the operation to refuse in its turn.
      if (r.noBody && (await readBytes(req)).length > 0) params = { ...params, body: true };
      if (r.operation === "artifact.get") {
        const texts = queryTexts(query);
        if (texts !== undefined) extras = { ...extras, queryParams: texts };
      }
      // An evaluation's previous etag, in `If-None-Match` (05-surfaces §14), or in the body.
      const etag = req.headers["if-none-match"];
      if (
        (r.name === "artifact_evaluate" || r.name === "shared_evaluate") &&
        typeof etag === "string"
      ) {
        if (Object.hasOwn(params, "if_none_match")) {
          throw new ContractError("invalid_argument", "if_none_match is in If-None-Match", {
            reason: "malformed",
            param: "if_none_match",
          });
        }
        params = { ...params, if_none_match: entityTag(etag) };
      }
      const task = textHeader(req, "x-task-id", "task");
      const idempotencyKey = textHeader(req, "idempotency-key", "idempotency_key");
      const operation = r.operation;
      const requestNow = ctx.now();
      let effect: CallEffect | undefined;
      const request = params;
      if (isSharing(operation)) {
        const result = await shareRequest({
          ctx,
          caller,
          operation,
          params,
          task,
          idempotencyKey,
          now: requestNow,
          ...(webCaller !== undefined && webToken !== undefined
            ? { web: { ...webCaller.session, session: tokenHash(webToken) } }
            : {}),
        });
        send(req, res, 200, result);
        record?.({ ok: true });
        finish(200);
        return;
      }
      // `params` the request's; a long poll's later reads read on from the page before.
      const readWith = (caller: ResolvedCaller, params: Obj = request, now = requestNow) => {
        const who = caller.principal;
        return caller.use(async (tenant) => {
          // A `resolve` the credential may make on no item names the scope its item needs.
          if (operation === "resolve" && !operationAllowed(who, operation)) {
            throw new ContractError(
              "insufficient_scope",
              "the credential may not call this operation",
              {
                required_scope: await resolveScopeNeeded({
                  tenant,
                  principal: who,
                  id: (params as Obj)["id"],
                  now,
                }),
              },
            );
          }
          const call = kernelCall({
            principal: who,
            tenant,
            operation,
            body: params,
            ...(task !== undefined ? { task } : {}),
            // Of what is asked for to be confirmed it is the recording's (./confirmations.ts).
            ...(idempotencyKey !== undefined && !asks ? { idempotencyKey } : {}),
            now,
            windows: ctx.windows,
            cursors: ctx.cursors,
          });
          for (let again = 2; ; again--) {
            // Recorded and refused, unless it may be run now (13-web-viewer/08-reverification).
            const asked =
              asks && asker !== undefined && pending !== undefined && isPendingKind(operation);
            let direct: Awaited<ReturnType<typeof askElsewhere>> = {};
            if (asked) {
              direct = await askElsewhere({
                pending,
                tenant,
                operation,
                call,
                judge: () => askedOperation(tenant, operation, call),
                user: who.actor as UserId,
                asker,
                key: label({ idempotency_key: idempotencyKey }, "idempotency_key"),
                ...(ctx.pendingPage !== undefined ? { pageOf: ctx.pendingPage } : {}),
                ...(ctx.recentLogin !== undefined ? { recentLogin: ctx.recentLogin } : {}),
                warn: ctx.warn,
              });
            }
            try {
              // The export is written while the tenant is lent: its read runs on the tenant's store.
              if (operation === "export") {
                const end = await streamExport(req, res, {
                  tenant,
                  call,
                  warn: ctx.warn,
                  ...(ctx.exportStallMs !== undefined ? { stallMs: ctx.exportStallMs } : {}),
                });
                record?.({ ok: true, complete: end === "whole" });
                finish(200);
                return STREAMED;
              }
              return await runOperation({
                tenant,
                cursors: ctx.cursors,
                operation,
                call,
                warn: ctx.warn,
                ...(extras !== undefined ? { extras } : {}),
                onEffect: (e) => {
                  effect = e;
                },
                // The web viewer's session, by the credential resolved, not the path (decision record
                // web-session-reads): its reads are not recorded.
                ...(webCaller !== undefined ? { web: true as const } : {}),
                ...(asked && webCaller === undefined ? { narrowOnly: true as const } : {}),
                ...direct,
                ...(ctx.confirmUrl !== undefined ? { confirmUrl: ctx.confirmUrl } : {}),
                ...(r.onlyType !== undefined ? { onlyType: r.onlyType } : {}),
              });
            } catch (e) {
              // A range that was no wider when judged is by the time it is written: asked again.
              const wider = e instanceof ContractError && e.code === "insufficient_scope";
              if (!asked || !wider || again === 0) throw e;
            }
          }
        });
      };
      const waits = ctx.activityWaits;
      const waitMs = operation === "activity" && params["mode"] === "feed" ? waitMsOf(params) : 0;
      const result =
        waitMs > 0 && waits !== undefined && !waits.stopping
          ? await longPoll({
              waits,
              of: waiterOf(caller.tenant, who, params),
              waitMs,
              closed: new Promise<void>((resolve) => {
                if (res.closed) resolve();
                else res.once("close", () => resolve());
              }),
              read: {
                first: () => readWith(caller),
                release: () => caller.release?.(),
                again: async (after) => {
                  // As a new request: authenticated again, with the principal's current state;
                  // the tenant's uses at their bound, in that or in the read: no read, waiting on.
                  const busy = (e: unknown) => {
                    // Only judged: told once, by the answer it ends in.
                    const c = contractError(e, () => {});
                    return c.code === "rate_limited" && c.detail["reason"] === "busy";
                  };
                  let again: Awaited<ReturnType<CallerResolver["resolve"]>>;
                  try {
                    again = await (webCaller !== undefined && resolveWeb !== undefined
                      ? resolveWeb(webToken)
                      : ctx.callers.resolve(header(req, "authorization")));
                  } catch (e) {
                    if (busy(e)) return "busy";
                    throw e;
                  }
                  if (!("principal" in again)) throw new Reauthentication(again);
                  try {
                    return await readWith(again, { ...params, after }, ctx.now());
                  } catch (e) {
                    if (busy(e)) return "busy";
                    throw e;
                  } finally {
                    again.release?.();
                  }
                },
              },
            })
          : await readWith(caller);
      if (result === STREAMED) return;
      // A confirmed deletion is accepted, its grace period, erasure and backups later states
      // (05-surfaces §15): 202. Every other result is 200.
      const ok = operation === "delete" ? 202 : 200;
      send(req, res, ok, result);
      record?.({ ok: true, ...(effect !== undefined ? { effect } : {}) });
      finish(ok);
    } catch (e) {
      // A long poll's credential no longer good: its 401 as any request's (05-surfaces section 14).
      const failure =
        e instanceof Reauthentication
          ? e.failure
          : e instanceof SessionEnded
            ? ({ code: "unauthenticated", reason: "invalid" } as const)
            : undefined;
      if (failure !== undefined) {
        finish(
          web
            ? sendWebUnauthenticated(
                req,
                res,
                failure,
                ctx.web?.mode === "local" ? undefined : ctx.web,
              )
            : sendUnauthenticated(req, res, failure, ctx.resourceMetadata, ctx.setupUrl),
        );
        record?.({
          ok: false,
          error: contractError(
            new ContractError("unauthenticated", "the credential is not valid", {
              reason: failure.reason,
            }),
            ctx.warn,
          ),
        });
        return;
      }
      const c = contractError(e, ctx.warn);
      finish(sendError(req, res, c, web ? { challenge: false } : {}));
      record?.({ ok: false, error: c });
    }
  })().catch(() => {
    // What threw before the request's own handling (its context not to be had): a bare 500, never
    // a rejection nothing waits for, which would end the process.
    if (!res.headersSent) res.writeHead(500, { "content-length": 0 });
    res.end();
  });
  return true;
}
