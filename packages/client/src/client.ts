// The contract's operations as calls on the local service's HTTP routes (docs/zh-CN/spec/05-surfaces.md
// §14; 04-contract-types for the shapes). Each call maps its parameters onto the route as the
// service reads them back:
// - `task` goes in `X-Task-Id` and `idempotency_key` in `Idempotency-Key`, never in a body or a
//   query (04-contract-types §1.7);
// - IDs and names that the route takes in its path go there, percent-encoded, and not in the body;
// - GET parameters go in the query string: `limit` as a number, `include_revoked` as true / false,
//   `tables` comma-separated; absent ones are left out.
// Parameters no route takes, or that the route would take differently from what was given, are
// refused as a ClientUsageError and nothing is sent: a parameter is never dropped, since the
// contract answers an unexpected one with invalid_argument, and a call must not turn that into a
// success. Results come back as the contract's result types, errors as ContractCallError or
// TransportError (./transport.ts); every error comes out of the returned promise.
//
// Under load the client paces itself, so that an app built on it needs no layer of its own:
// - a 429 `rate_limited`, or a 503 `unavailable` with a `Retry-After`, did nothing (04-contract
//   «Idempotency»: such answers are not recorded), so the same request goes again once its
//   `Retry-After` has passed, a few times at most (`retries`); a 429 without one, after a short
//   backoff; a `Retry-After` longer than MAX_RETRY_WAIT_MS is not waited out, the answer is the
//   caller's at once. A 503 without one is not retried: the service gives one whenever a retry
//   can succeed (04-contract-types §9). Nothing else is retried: a connection that broke may have
//   done the request. An import is never sent again: its body is read once, as it is sent.
// - a request refused with `unknown_table` or `unknown_field` is answered the same as long as the
//   schema is: this client does not send it again unchanged, it throws the same refusal at once.
//   What it remembers is forgotten after REFUSED_FOR_MS, so that a name made known another way
//   (a draft confirmed elsewhere, a table created through another client, a wider slot range) is
//   seen within it; and at once when this client changes a schema (`schemaDraft`, `resolve`).

import type { IncomingMessage } from "node:http";
import type {
  ActivityFeedParams,
  ActivityFeedResult,
  ActivityPosition,
  ActivityTablesParams,
  ActivityTablesResult,
  ArtifactCatalogParams,
  ArtifactCatalogResult,
  ArtifactCreateParams,
  ArtifactDeleteParams,
  ArtifactDeleteResult,
  ArtifactEvaluateParams,
  ArtifactEvaluateResult,
  ArtifactGetParams,
  ArtifactGetResult,
  ArtifactHealthParams,
  ArtifactHealthResult,
  ArtifactListParams,
  ArtifactListResult,
  ArtifactRestoreParams,
  ArtifactShareConfirmParams,
  ArtifactShareConfirmResult,
  ArtifactShareInviteParams,
  ArtifactShareInviteResult,
  ArtifactSharesParams,
  ArtifactSharesResult,
  ArtifactUnpublishParams,
  ArtifactUnpublishResult,
  ArtifactUnshareParams,
  ArtifactUnshareResult,
  ArtifactUpdateParams,
  ArtifactWriteResult,
  AsOfParams,
  AsOfResult,
  CatalogList,
  CatalogParams,
  CatalogResult,
  CatalogSchema,
  CatalogTables,
  ChangesParams,
  ChangesResult,
  ConfirmationStatus,
  ConnectionsIssueParams,
  ConnectionsIssueResult,
  ConnectionsListParams,
  ConnectionsListResult,
  ConnectionsRevokeParams,
  ConnectionsRevokeResult,
  ConnectionsUpdateParams,
  ConnectionsUpdateResult,
  DeleteParams,
  DeleteResult,
  DeletionPreviewParams,
  DeletionPreviewResult,
  DeletionsOverdueResult,
  ExportHeader,
  ExportParams,
  HistoryParams,
  HistoryResult,
  ImportResult,
  LogEndResult,
  LogVerifyResult,
  LookupParams,
  LookupResult,
  PendingDetailResult,
  PendingListResult,
  PendingParams,
  PendingResult,
  PolicyGetParams,
  PolicySetParams,
  QueryParams,
  QueryResult,
  ReadsListParams,
  ReadsListResult,
  ResolveParams,
  ResolveResult,
  SchemaDraftParams,
  SchemaDraftResult,
  SharedEvaluateParams,
  SharedEvaluateResult,
  SharedListParams,
  SharedListResult,
  SlotPolicy,
  SlotsCancelDeletionParams,
  SlotsCancelDeletionResult,
  SlotsDeletionStatusResult,
  SlotsListDeletionsParams,
  SlotsListDeletionsResult,
  SlotsRemoveParams,
  SlotsRemoveResult,
  SourcesGetResult,
  SourcesListResult,
  SourcesParams,
  SourcesResult,
  SqlParams,
  SqlResult,
  TimelineParams,
  TimelineResult,
  ValuesRepairParams,
  ValuesRepairResult,
  WaitingConfirmation,
  WriteResult,
} from "@fluxvita/saveslot-contract";
import { CredentialError } from "./credentials.ts";
import {
  ClientUsageError,
  ContractCallError,
  type Destination,
  encode,
  type JsonText,
  type RequestOptions,
  request,
  requestStream,
  requestUpload,
  TransportError,
} from "./transport.ts";

/**
 * Where the client sends its calls: the local service's socket, from the configuration (06-cli
 * §8.1), or a server profile's origin (06-cli §2); and with which token.
 */
export type ClientOptions = Destination & {
  /** The credential's token (./credentials.ts). */
  readonly token: string;
  /** Milliseconds before a request is given up (default 60 s). */
  readonly timeoutMs?: number;
  /**
   * A server profile's sign-in: the token to use instead of `rejected`, which a request was just
   * refused with (`unauthenticated`), and the server it is for. That request is sent once more
   * with it, once, and only when that server is this client's: a sign-in for another server (the
   * profile moved meanwhile) is `signed_out` here, nothing sent (06-cli §2). A refusal then is the
   * caller's (06-cli §2: refreshed once on a refused token).
   */
  readonly renew?: (
    rejected: string,
  ) => Promise<{ readonly token: string; readonly server: string | undefined }>;
  /**
   * How many times a request answered "come back later" is sent again (see the head of this file):
   * a whole number, 0 to MAX_RETRIES (default DEFAULT_RETRIES); 0 sends each request once.
   */
  readonly retries?: number;
  /** How the client waits before sending again (tests). */
  readonly sleep?: (ms: number) => Promise<void>;
  /** The time now, in milliseconds (tests). */
  readonly now?: () => number;
};

/** Tries after the first, by default, for an answer that says to come back later. */
export const DEFAULT_RETRIES = 3;
/** The most `retries` may be. */
export const MAX_RETRIES = 10;
/** The longest `Retry-After` the client waits out; past it the answer is the caller's at once. */
export const MAX_RETRY_WAIT_MS = 30_000;
/** The first wait for a 429 without `Retry-After`, doubled at each try. */
const BACKOFF_MS = 500;
/** Refusals for an unknown name remembered at most; past it the oldest is forgotten. */
const MAX_REFUSED = 256;
/** How long a refusal for an unknown name is remembered. */
export const REFUSED_FOR_MS = 60_000;
const UNKNOWN_NAME = new Set(["unknown_table", "unknown_field"]);

/** How long to wait before sending `e`'s request again (try `attempt`, from 0), or undefined. */
function retryWait(e: unknown, attempt: number): number | undefined {
  if (!(e instanceof ContractCallError)) return undefined;
  const limited = e.status === 429 && e.code === "rate_limited";
  if (!limited && !(e.status === 503 && e.code === "unavailable")) return undefined;
  if (e.retryAfterMs === undefined) return limited ? BACKOFF_MS * 2 ** attempt : undefined;
  return e.retryAfterMs <= MAX_RETRY_WAIT_MS ? e.retryAfterMs : undefined;
}

type Sent = Pick<RequestOptions, "method" | "path" | "query" | "body" | "task" | "idempotencyKey">;

/**
 * What makes two requests the same for the service's answer: the method, path, query and body.
 * Undefined for a body that is no JSON (the transport refuses it).
 */
function sameness(r: Sent): string | undefined {
  try {
    return JSON.stringify([r.method, r.path, [...(r.query ?? [])], r.body ?? null]);
  } catch {
    return undefined;
  }
}

type Query = Map<string, string>;
type Obj = Record<string, unknown>;

/**
 * One path segment, percent-encoded. Empty, `.` and `..` are refused: percent-encoding leaves the
 * dots as they are, and the service's URL parsing would fold them into another route.
 */
function seg(s: unknown): string {
  if (typeof s !== "string") throw new ClientUsageError("a name or ID in a path must be a string");
  if (s === "" || s === "." || s === "..") {
    throw new ClientUsageError(`"${s}" cannot be a name or ID in a path`);
  }
  return encode(s);
}

/** `task` and `idempotency_key` taken out of `p`, for the headers. */
function split(p: object): { rest: Obj; task?: string; idempotencyKey?: string } {
  const { task, idempotency_key, ...rest } = p as Obj;
  // Passed on whatever their type: the transport refuses a value that is no string.
  return {
    rest,
    ...(task !== undefined ? { task: task as string } : {}),
    ...(idempotency_key !== undefined ? { idempotencyKey: idempotency_key as string } : {}),
  };
}

/**
 * An Artifact's parameters as `artifact.get`'s query string writes them (05-surfaces §14):
 * `p.<name>`, a choice's value or a preset's name as it is, a date range as `<from>..<to>`.
 */
function artifactQueryParams(params: ArtifactGetParams["params"]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, v] of Object.entries(params ?? {})) {
    out[`p.${name}`] = typeof v === "string" ? v : "preset" in v ? v.preset : `${v.from}..${v.to}`;
  }
  return out;
}

/** The query string of `p`: each present value as the service parses it back. */
function query(p: Obj): Query {
  const q: Query = new Map();
  for (const [k, v] of Object.entries(p)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) q.set(k, v.join(","));
    else if (typeof v === "string" || typeof v === "number" || typeof v === "boolean")
      q.set(k, String(v));
    else throw new ClientUsageError(`${k} cannot go in a query string`);
  }
  return q;
}

/** An `activity` position as the query string has it: `<seq>:<restore_count>`, or `end`. */
const positionText = (p: ActivityPosition | "end"): string =>
  p === "end" ? p : `${p.seq}:${p.restore_count}`;

/** A slot-qualified table name `slot.table` split, or undefined for a bare name. */
function qualified(name: string): { slot: string; table: string } | undefined {
  const i = name.indexOf(".");
  return i < 0 ? undefined : { slot: name.slice(0, i), table: name.slice(i + 1) };
}

/** Parameters whose `spec` may also be a `JsonText`, sent as it is written. */
export type WithSpecText<P extends { spec?: unknown }> = Omit<P, "spec"> &
  (undefined extends P["spec"] ? { spec?: P["spec"] | JsonText } : { spec: P["spec"] | JsonText });

export interface Client {
  catalog(p: CatalogParams & { level?: "list" }): Promise<CatalogList>;
  catalog(p: CatalogParams & { level: "table" }): Promise<CatalogTables>;
  catalog(p: CatalogParams & { level: "schema" }): Promise<CatalogSchema>;
  catalog(p: CatalogParams): Promise<CatalogResult>;
  query(p: QueryParams): Promise<QueryResult>;
  sql(p: SqlParams): Promise<SqlResult>;
  lookup(p: LookupParams): Promise<LookupResult>;
  history(p: TimelineParams): Promise<TimelineResult>;
  history(p: AsOfParams): Promise<AsOfResult>;
  history(p: ChangesParams): Promise<ChangesResult>;
  history(p: HistoryParams): Promise<HistoryResult>;
  pending(p: PendingParams & { id: string }): Promise<PendingDetailResult>;
  pending(p?: PendingParams & { id?: undefined }): Promise<PendingListResult>;
  pending(p?: PendingParams): Promise<PendingResult>;
  resolve(p: ResolveParams): Promise<ResolveResult>;
  schemaDraft(p: SchemaDraftParams): Promise<SchemaDraftResult>;
  /** A deletion's preview and its `dc_` handle, by sources or again by a handle (04-contract «deletion_preview»). */
  deletionPreview(p: DeletionPreviewParams): Promise<DeletionPreviewResult>;
  /** Confirms what a `dc_` handle binds (04-contract «delete»): its receipt (202). */
  delete(p: DeleteParams): Promise<DeleteResult>;
  /** The web viewer (13-web-viewer): its address, for `saveslot open` (05-surfaces §15). */
  readonly web: {
    /**
     * `POST /v1/web/open`: the viewer's address for `path`; in local mode with a one-time code
     * after `#`, valid until `expires_at`. The user session's only.
     */
    open(p?: {
      readonly path?: string;
    }): Promise<{ readonly url: string; readonly expires_at?: string }>;
  };
  /**
   * A deletion by its ID (`GET /v1/deletions/{id}`, 05-surfaces §14), by the kind of the ID: a
   * privacy deletion's item detail, or a whole slot's status (`kind: "slot"`, user sessions only).
   * The ID of another kind of item is not found, and not read.
   */
  deletion(p: { id: string }): Promise<PendingDetailResult | SlotsDeletionStatusResult>;
  readonly connections: {
    issue(p: ConnectionsIssueParams): Promise<ConnectionsIssueResult>;
    list(p?: ConnectionsListParams): Promise<ConnectionsListResult>;
    update(p: ConnectionsUpdateParams): Promise<ConnectionsUpdateResult>;
    revoke(p: ConnectionsRevokeParams): Promise<ConnectionsRevokeResult>;
  };
  /** Artifacts (05-surfaces §14; 04-contract-types §10). */
  readonly artifacts: {
    catalog(p?: ArtifactCatalogParams): Promise<ArtifactCatalogResult>;
    list(p?: ArtifactListParams): Promise<ArtifactListResult>;
    /** Its parameters, with `evaluate`, go as `p.<name>` in the query string. */
    get(p: ArtifactGetParams): Promise<ArtifactGetResult>;
    evaluate(p: ArtifactEvaluateParams): Promise<ArtifactEvaluateResult>;
    health(p: ArtifactHealthParams): Promise<ArtifactHealthResult>;
    /** `spec` as a `JsonText` goes as written: the service stores that text (01-spec-format §1). */
    create(p: WithSpecText<ArtifactCreateParams>): Promise<ArtifactWriteResult>;
    update(p: WithSpecText<ArtifactUpdateParams>): Promise<ArtifactWriteResult>;
    restore(p: ArtifactRestoreParams): Promise<ArtifactWriteResult>;
    delete(p: ArtifactDeleteParams): Promise<ArtifactDeleteResult>;
    /** Its invitations and shares: a user session only, in server mode, as the next three. */
    shares(p: ArtifactSharesParams): Promise<ArtifactSharesResult>;
    /** Makes an invitation; its link is in this answer only. */
    invite(p: ArtifactShareInviteParams): Promise<ArtifactShareInviteResult>;
    /** Confirms who accepted an invitation, or resumes a paused share. */
    confirmShare(p: ArtifactShareConfirmParams): Promise<ArtifactShareConfirmResult>;
    /** Withdraws a share or an invitation. */
    unshare(p: ArtifactUnshareParams): Promise<ArtifactUnshareResult>;
    /** Its link no longer lets anyone in but the people added; the same when nothing is public. */
    unpublish(p: ArtifactUnpublishParams): Promise<ArtifactUnpublishResult>;
  };
  /** Artifacts other accounts share with this one (12-artifacts/06-sharing): a user session only. */
  readonly shared: {
    list(p?: SharedListParams): Promise<SharedListResult>;
    evaluate(p: Extract<SharedEvaluateParams, { share: unknown }>): Promise<SharedEvaluateResult>;
  };
  readonly slots: {
    /** Removes an empty slot, by its ID only (04-contract §17). */
    remove(p: SlotsRemoveParams): Promise<SlotsRemoveResult>;
    /** A slot's policy in effect (04-contract «policy.get»): any credential that sees the slot. */
    policy(p: PolicyGetParams): Promise<SlotPolicy>;
    /**
     * Changes a slot's `auto_apply`, the whole set after the change (04-contract §17 `policy.set`):
     * a user session only. The slot by name only.
     */
    setPolicy(p: PolicySetParams): Promise<SlotPolicy>;
    /** Cancels a whole slot's deletion within its grace period, by its ID: a user session only. */
    cancelDeletion(p: SlotsCancelDeletionParams): Promise<SlotsCancelDeletionResult>;
    /** The tenant's whole-slot deletions (`kind: "slot"`), newest first: a user session only. */
    listDeletions(p: SlotsListDeletionsParams): Promise<SlotsListDeletionsResult>;
  };
  /** Operations over every kind of deletion (04-contract §17). */
  readonly deletions: {
    /** The deletions overdue for physical erasure, either kind: a user session only. */
    overdue(): Promise<DeletionsOverdueResult>;
  };
  /** A list (default), a search (with `q`), or one source by its `id` (05-surfaces §14). */
  sources(p: SourcesParams & { mode: "get"; id: string }): Promise<SourcesGetResult>;
  sources(p?: SourcesParams & { mode?: "list" | "search" }): Promise<SourcesListResult>;
  sources(p?: SourcesParams): Promise<SourcesResult>;
  readsList(p?: ReadsListParams): Promise<ReadsListResult>;
  logVerify(): Promise<LogVerifyResult>;
  logEnd(): Promise<LogEndResult>;
  /**
   * The values that are not what the log gives, as they are and as they would be, and with the
   * `confirm` that list came with, put right (04-contract §17 `values.repair`): a user session only.
   */
  repairValues(p?: ValuesRepairParams): Promise<ValuesRepairResult>;
  /**
   * `activity` (`feed`): the operations after a position, newest first or in order (05-surfaces
   * §14 `GET /v1/activity`); with `wait_ms`, a long poll.
   */
  activity(p?: Omit<ActivityFeedParams, "mode">): Promise<ActivityFeedResult>;
  /**
   * `activity` (`tables`): which of a slot's tables changed after a position (05-surfaces §14
   * `GET /v1/slots/{slot}/activity/tables`).
   */
  activityTables(p: Omit<ActivityTablesParams, "mode">): Promise<ActivityTablesResult>;
  /**
   * `export` (04-contract §17): the manifest, and the whole NDJSON (manifest line first) as a
   * stream, checked as it is read: the lines are the manifest's count and the last event is its
   * `upto`, or the stream fails with a `TransportError` (`broken`) at its end, so a file that was
   * cut off is never taken for a whole one.
   */
  export(p?: ExportParams): Promise<ExportStream>;
  /**
   * The operations the web viewer asked for that wait for the user (13-web-viewer/08-reverification
   * «Endpoints»): the user session's only. `approve` answers as the operation itself does; an
   * export is `approveExport`'s, `after` the position it was asked to start after.
   */
  readonly confirmations: {
    list(): Promise<{ confirmations: WaitingConfirmation[] }>;
    status(id: string): Promise<ConfirmationStatus>;
    approve(id: string): Promise<unknown>;
    approveExport(id: string, after?: number): Promise<ExportStream>;
    reject(id: string): Promise<ConfirmationStatus>;
    rejectAll(): Promise<{ rejected: number }>;
  };
  /**
   * Loads an export into the empty tenant (04-contract «Administrative operations» `import`): `body` is the export's
   * plain bytes, its continuations one after another; streamed as it comes. A `body` that fails on
   * the way is not sent whole: the request is destroyed, and its error is thrown.
   */
  import(body: AsyncIterable<Uint8Array>, p?: { task?: string }): Promise<ImportResult>;
  /** The channels of linked tables (04-contract `channels.list`): the account's. */
  channels(p?: { task?: string }): Promise<Record<string, unknown>>;
  /** One channel's tables (04-contract `channels.tables`). */
  channelTables(p: { channel: string; task?: string }): Promise<Record<string, unknown>>;
  /** The official skills (04-contract «skills»): the list, or one file of one skill. */
  skills(p?: { id?: string; file?: string; task?: string }): Promise<Record<string, unknown>>;
  /**
   * The contract's `write` (04-contract «write»): the ops as the operation takes them; `task` and
   * `idempotency_key` go as headers.
   */
  write(
    p: Record<string, unknown> & { task?: string; idempotency_key?: string },
  ): Promise<WriteResult>;
}

export interface ExportStream {
  readonly manifest: ExportHeader;
  readonly body: ReadableStream<Uint8Array>;
}

export function createClient(o: ClientOptions): Client {
  let token = o.token;
  const destination = o.server !== undefined ? { server: o.server } : { socketPath: o.socketPath };
  const retries = o.retries ?? DEFAULT_RETRIES;
  if (!Number.isInteger(retries) || retries < 0 || retries > MAX_RETRIES) {
    throw new ClientUsageError(`retries must be a whole number, 0 to ${MAX_RETRIES}`);
  }
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  /** `go` once, and again while the answer says to come back later and tries are left. */
  const paced = async <T>(go: () => Promise<T>): Promise<T> => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await go();
      } catch (e) {
        const wait = attempt < retries ? retryWait(e, attempt) : undefined;
        if (wait === undefined) throw e;
        await sleep(wait);
      }
    }
  };
  const once = (r: Sent) =>
    paced(() =>
      request({
        ...destination,
        token,
        ...(o.timeoutMs !== undefined ? { timeoutMs: o.timeoutMs } : {}),
        ...r,
      }),
    );
  const now = o.now ?? Date.now;
  const refused = new Map<string, { readonly e: ContractCallError; readonly at: number }>();
  const send = async (r: Sent) => {
    const key = sameness(r);
    const known = key === undefined ? undefined : refused.get(key);
    if (known !== undefined) {
      if (now() - known.at < REFUSED_FOR_MS) {
        throw new ContractCallError(known.e.status, known.e.body);
      }
      refused.delete(key as string);
    }
    try {
      return await renewing(r);
    } catch (e) {
      if (key !== undefined && e instanceof ContractCallError && UNKNOWN_NAME.has(e.code)) {
        refused.set(key, { e, at: now() });
        if (refused.size > MAX_REFUSED) refused.delete(refused.keys().next().value as string);
      }
      throw e;
    }
  };
  /** After this client changed a schema, a name refused before may be known now. */
  const schemaChanged = <T>(v: T): T => {
    refused.clear();
    return v;
  };
  const renewing = async (r: Sent) => {
    try {
      return await once(r);
    } catch (e) {
      if (
        o.renew === undefined ||
        !(e instanceof ContractCallError) ||
        e.code !== "unauthenticated"
      )
        throw e;
      // A refused session token: nothing was done with it, so the same request goes once more.
      const next = await o.renew(token);
      if (next.server !== o.server) {
        throw new CredentialError(
          "signed_out",
          "the profile's sign-in is now for another server; nothing more was sent",
        );
      }
      token = next.token;
      return once(r);
    }
  };
  const get = (path: string, p: object = {}) => {
    const { rest, task } = split(p);
    return send({
      method: "GET",
      path,
      query: query(rest),
      ...(task !== undefined ? { task } : {}),
    });
  };
  const withBody = (method: "POST" | "PATCH" | "PUT", path: string, p: object) => {
    const { rest, task, idempotencyKey } = split(p);
    return send({
      method,
      path,
      body: rest,
      ...(task !== undefined ? { task } : {}),
      ...(idempotencyKey !== undefined ? { idempotencyKey } : {}),
    });
  };

  async function catalog(p: CatalogParams): Promise<unknown> {
    const { level = "list", slot, tables, ...rest } = p;
    if (level !== "table" && tables !== undefined) {
      throw new ClientUsageError(`catalog ${String(level)}: tables is for the table level`);
    }
    switch (level) {
      case "list":
        return get(slot === undefined ? "/v1/slots" : `/v1/slots/${seg(slot)}`, rest);
      case "schema":
        if (slot === undefined) throw new ClientUsageError("catalog schema: slot is required");
        return get(`/v1/slots/${seg(slot)}/schema`, rest);
      case "table": {
        if (slot !== undefined) throw new ClientUsageError("catalog table: name tables, not slot");
        const ts = tables ?? [];
        const one = ts.length === 1 ? (ts[0] as string) : undefined;
        if (one !== undefined) {
          const q = qualified(one);
          return get(
            q === undefined
              ? `/v1/tables/${seg(one)}`
              : `/v1/slots/${seg(q.slot)}/tables/${seg(q.table)}`,
            rest,
          );
        }
        // Several tables: HTTP has one route for them, of one slot (05-surfaces §13, §14); the
        // contract's other combinations (no tables, tables of several slots, bare names) have none.
        const qs = ts.map(qualified);
        const s = qs[0]?.slot;
        if (s === undefined || qs.some((q) => q === undefined || q.slot !== s)) {
          throw new ClientUsageError(
            "catalog table: HTTP has no endpoint for this combination of tables; give one table, or several of one slot, each written slot.table",
          );
        }
        return get(`/v1/slots/${seg(s)}/tables`, {
          ...rest,
          tables: qs.map((q) => q?.table as string),
        });
      }
      default:
        throw new ClientUsageError(`catalog: no level ${String(level)}`);
    }
  }

  async function pending(p: PendingParams = {}): Promise<unknown> {
    const { id, ...rest } = p;
    return get(id === undefined ? "/v1/pending" : `/v1/pending/${seg(id)}`, rest);
  }

  return {
    catalog: catalog as Client["catalog"],
    query: async (p) => withBody("POST", "/v1/query", p) as Promise<QueryResult>,
    sql: async (p) => withBody("POST", "/v1/sql", p) as Promise<SqlResult>,
    lookup: async (p) => withBody("POST", "/v1/lookup", p) as Promise<LookupResult>,
    history: (async (p: HistoryParams) => withBody("POST", "/v1/history", p)) as Client["history"],
    pending: pending as Client["pending"],
    resolve: async (p) => {
      const { id, ...rest } = p;
      return schemaChanged(
        (await withBody("POST", `/v1/pending/${seg(id)}/resolution`, rest)) as ResolveResult,
      );
    },
    schemaDraft: async (p) =>
      schemaChanged((await withBody("POST", "/v1/drafts", p)) as SchemaDraftResult),
    deletionPreview: async (p) =>
      withBody("POST", "/v1/deletions/preview", p) as Promise<DeletionPreviewResult>,
    delete: async (p) => withBody("POST", "/v1/deletions", p) as Promise<DeleteResult>,
    web: {
      open: async (p = {}) =>
        withBody("POST", "/v1/web/open", p) as Promise<{
          readonly url: string;
          readonly expires_at?: string;
        }>,
    },
    deletion: async (p) =>
      get(`/v1/deletions/${seg(p.id)}`, {}) as Promise<
        PendingDetailResult | SlotsDeletionStatusResult
      >,
    connections: {
      issue: async (p) => withBody("POST", "/v1/connections", p) as Promise<ConnectionsIssueResult>,
      list: async (p = {}) => get("/v1/connections", p) as Promise<ConnectionsListResult>,
      update: async (p) => {
        const { id, ...rest } = p;
        return withBody("PATCH", `/v1/connections/${seg(id)}`, rest) as Promise<Connection>;
      },
      revoke: async (p) => {
        const { id, ...rest } = p;
        const extra = Object.keys(rest);
        if (extra.length > 0) {
          throw new ClientUsageError(`connections.revoke takes only id, not ${extra.join(", ")}`);
        }
        return send({
          method: "DELETE",
          path: `/v1/connections/${seg(id)}`,
        }) as Promise<Connection>;
      },
    },
    artifacts: {
      catalog: async (p = {}) => get("/v1/artifacts/catalog", p) as Promise<ArtifactCatalogResult>,
      list: async (p = {}) => get("/v1/artifacts", p) as Promise<ArtifactListResult>,
      get: async (p) => {
        const { artifact, params, ...rest } = p;
        return get(`/v1/artifacts/${seg(artifact)}`, {
          ...rest,
          ...artifactQueryParams(params),
        }) as Promise<ArtifactGetResult>;
      },
      evaluate: async (p) => {
        const { artifact, ...rest } = p;
        return withBody(
          "POST",
          `/v1/artifacts/${seg(artifact)}/evaluate`,
          rest,
        ) as Promise<ArtifactEvaluateResult>;
      },
      health: async (p) => {
        const { artifact, ...rest } = p;
        return get(`/v1/artifacts/${seg(artifact)}/health`, rest) as Promise<ArtifactHealthResult>;
      },
      create: async (p) => withBody("POST", "/v1/artifacts", p) as Promise<ArtifactWriteResult>,
      update: async (p) => {
        const { artifact, ...rest } = p;
        return withBody(
          "PATCH",
          `/v1/artifacts/${seg(artifact)}`,
          rest,
        ) as Promise<ArtifactWriteResult>;
      },
      restore: async (p) => {
        const { artifact, ...rest } = p;
        return withBody(
          "POST",
          `/v1/artifacts/${seg(artifact)}/restore`,
          rest,
        ) as Promise<ArtifactWriteResult>;
      },
      delete: async (p) => {
        const { artifact, ...all } = p;
        const { rest, task, idempotencyKey } = split(all);
        return send({
          method: "DELETE",
          path: `/v1/artifacts/${seg(artifact)}`,
          query: query(rest),
          ...(task !== undefined ? { task } : {}),
          ...(idempotencyKey !== undefined ? { idempotencyKey } : {}),
        }) as Promise<ArtifactDeleteResult>;
      },
      shares: async ({ id, ...rest }) =>
        get(`/v1/artifacts/${seg(id)}/shares`, rest) as Promise<ArtifactSharesResult>,
      // It takes no body, and an empty object is one.
      invite: async (p) => {
        const { id, ...rest } = p;
        const extra = Object.keys(rest);
        if (extra.length > 0) {
          throw new ClientUsageError(
            `artifact.share_invite takes only id, not ${extra.join(", ")}`,
          );
        }
        return send({
          method: "POST",
          path: `/v1/artifacts/${seg(id)}/shares`,
        }) as Promise<ArtifactShareInviteResult>;
      },
      confirmShare: async ({ id, ...rest }) =>
        withBody(
          "POST",
          `/v1/artifacts/${seg(id)}/shares/confirm`,
          rest,
        ) as Promise<ArtifactShareConfirmResult>,
      unshare: async (p) => {
        const { id, ...of } = p;
        // The path has one place for either: the prefix of the ID tells which.
        const given = Object.values(of);
        if (given.length !== 1) {
          throw new ClientUsageError("artifact.unshare takes one of share and invitation");
        }
        return send({
          method: "DELETE",
          path: `/v1/artifacts/${seg(id)}/shares/${seg(given[0] as string)}`,
        }) as Promise<ArtifactUnshareResult>;
      },
      unpublish: async ({ id }) =>
        send({
          method: "DELETE",
          path: `/v1/artifacts/${seg(id)}/public`,
        }) as Promise<ArtifactUnpublishResult>,
    },
    shared: {
      list: async (p = {}) => get("/v1/shared", p) as Promise<SharedListResult>,
      evaluate: async ({ share, ...rest }) =>
        withBody(
          "POST",
          `/v1/shared/${seg(share)}/evaluate`,
          rest,
        ) as Promise<SharedEvaluateResult>,
    },
    slots: {
      remove: async (p) => {
        const { slot_id, ...rest } = p;
        const extra = Object.keys(rest);
        if (extra.length > 0) {
          throw new ClientUsageError(`slots.remove takes only slot_id, not ${extra.join(", ")}`);
        }
        return send({
          method: "DELETE",
          path: `/v1/slots/${seg(slot_id)}`,
        }) as Promise<SlotsRemoveResult>;
      },
      policy: async ({ slot, ...rest }) =>
        get(`/v1/slots/${seg(slot)}/policy`, rest) as Promise<SlotPolicy>,
      setPolicy: async ({ slot, ...rest }) =>
        withBody("PUT", `/v1/slots/${seg(slot)}/policy`, rest) as Promise<SlotPolicy>,
      cancelDeletion: async (p) => {
        const { deletion, ...rest } = p;
        const extra = Object.keys(rest);
        if (extra.length > 0) {
          throw new ClientUsageError(
            `slots.cancel_deletion takes only deletion, not ${extra.join(", ")}`,
          );
        }
        return send({
          method: "POST",
          path: `/v1/deletions/${seg(deletion)}/cancellation`,
        }) as Promise<SlotsCancelDeletionResult>;
      },
      listDeletions: async (p) => get("/v1/deletions", p) as Promise<SlotsListDeletionsResult>,
    },
    deletions: {
      overdue: async () => get("/v1/deletions/overdue") as Promise<DeletionsOverdueResult>,
    },
    // The route says the mode: one by its ID; a search is a list with `q` (05-surfaces §14).
    sources: (async (p: SourcesParams = {}) => {
      const { mode = "list", id, ...rest } = p;
      if (mode === "get") {
        if (id === undefined) throw new ClientUsageError("sources get takes an id");
        return get(`/v1/sources/${seg(id)}`, rest);
      }
      if (id !== undefined) throw new ClientUsageError(`sources ${mode} takes no id`);
      if ((mode === "search") !== (rest.q !== undefined)) {
        throw new ClientUsageError("q is for a search, and a search needs q");
      }
      return get("/v1/sources", rest);
    }) as Client["sources"],
    readsList: async (p = {}) => get("/v1/reads", p) as Promise<ReadsListResult>,
    logVerify: async () => get("/v1/log/verify") as Promise<LogVerifyResult>,
    logEnd: async () => get("/v1/log/end") as Promise<LogEndResult>,
    repairValues: async (p = {}) =>
      send({ method: "POST", path: "/v1/values/repair", body: p }) as Promise<ValuesRepairResult>,
    // A position goes in the query string as `<seq>:<restore_count>` (05-surfaces §14).
    activity: async (p = {}) => {
      const { after, before, ...rest } = p;
      return get("/v1/activity", {
        ...rest,
        ...(after !== undefined ? { after: positionText(after) } : {}),
        ...(before !== undefined ? { before: positionText(before) } : {}),
      }) as Promise<ActivityFeedResult>;
    },
    activityTables: async ({ slot, after, ...rest }) =>
      get(`/v1/slots/${seg(slot)}/activity/tables`, {
        ...rest,
        ...(after !== undefined ? { after: positionText(after) } : {}),
      }) as Promise<ActivityTablesResult>,
    export: async (p = {}) => {
      const { rest, task } = split(p);
      return exportStream(
        await paced(() =>
          requestStream({
            ...destination,
            token,
            ...(o.timeoutMs !== undefined ? { timeoutMs: o.timeoutMs } : {}),
            method: "GET",
            path: "/v1/export",
            query: query(rest),
            ...(task !== undefined ? { task } : {}),
          }),
        ),
        typeof rest["after_seq"] === "number" ? rest["after_seq"] : undefined,
      );
    },
    confirmations: {
      list: async () =>
        get("/v1/confirmations") as Promise<{ confirmations: WaitingConfirmation[] }>,
      status: async (id) => get(`/v1/confirmations/${seg(id)}`) as Promise<ConfirmationStatus>,
      approve: async (id) => send({ method: "POST", path: `/v1/confirmations/${seg(id)}/approve` }),
      approveExport: async (id, after) =>
        exportStream(
          await paced(() =>
            requestStream({
              ...destination,
              token,
              ...(o.timeoutMs !== undefined ? { timeoutMs: o.timeoutMs } : {}),
              method: "POST",
              path: `/v1/confirmations/${seg(id)}/approve`,
            }),
          ),
          after,
        ),
      reject: async (id) =>
        send({
          method: "POST",
          path: `/v1/confirmations/${seg(id)}/reject`,
        }) as Promise<ConfirmationStatus>,
      rejectAll: async () =>
        send({ method: "POST", path: "/v1/confirmations/reject" }) as Promise<{
          rejected: number;
        }>,
    },
    import: async (body, p = {}) =>
      requestUpload({
        ...(o.server !== undefined ? { server: o.server } : { socketPath: o.socketPath }),
        token: o.token,
        ...(o.timeoutMs !== undefined ? { timeoutMs: o.timeoutMs } : {}),
        method: "POST",
        path: "/v1/import",
        upload: body,
        contentType: "application/x-ndjson",
        ...(p.task !== undefined ? { task: p.task } : {}),
      }) as Promise<ImportResult>,
    channels: async (p = {}) => (await get("/v1/channels", p)) as Record<string, unknown>,
    channelTables: async (p) => {
      const { channel, ...rest } = p;
      return (await get(`/v1/channels/${seg(channel)}/tables`, rest)) as Record<string, unknown>;
    },
    skills: async (p = {}) => {
      const { id, ...rest } = p;
      return (await get(id !== undefined ? `/v1/skills/${seg(id)}` : "/v1/skills", rest)) as Record<
        string,
        unknown
      >;
    },
    write: async (p) => withBody("POST", "/v1/writes", p) as Promise<WriteResult>,
  };
}

type Connection = ConnectionsUpdateResult;

const broken = (why: string) =>
  new TransportError("broken", `the export stream is not whole: ${why}`);

/**
 * The export answer as a checked stream. The first line is read and checked as the manifest
 * (its `after` must be the `after_seq` asked for) before this resolves; the rest is passed on as
 * it comes, each line parsed and checked: the events' `seq` follow one another from `after` + 1
 * (a gap only where a `tenant.restored` explains it, its `restored_to` being the event before),
 * and at the end their number and the last `seq` must be the manifest's (with no events, `upto`
 * is `after`). Whenever the reader stops early (it cancels, or a check fails) the answer is
 * destroyed, so the service stops reading the log.
 */
async function exportStream(
  res: IncomingMessage,
  askedAfter: number | undefined,
): Promise<ExportStream> {
  let done = false;
  const stop = () => {
    if (!done) res.destroy();
    done = true;
  };
  const it = (res as AsyncIterable<Buffer>)[Symbol.asyncIterator]();
  let first = Buffer.alloc(0);
  let manifest: ExportHeader;
  let nl: number;
  try {
    // The manifest line: read until its line end.
    for (;;) {
      nl = first.indexOf(0x0a);
      if (nl >= 0) break;
      let n: IteratorResult<Buffer>;
      try {
        n = await it.next();
      } catch {
        throw new TransportError("broken", "the answer was cut off");
      }
      if (n.done) throw broken("it ends inside the manifest line");
      first = Buffer.concat([first, n.value]);
      if (first.length > 1 << 20) {
        throw new TransportError("bad_answer", "the manifest line is too long");
      }
    }
    try {
      manifest = JSON.parse(first.subarray(0, nl).toString("utf8")) as ExportHeader;
    } catch {
      throw new TransportError("bad_answer", "the first line is not the manifest");
    }
    if (
      manifest === null ||
      typeof manifest !== "object" ||
      (manifest.saveslot_export !== 1 && manifest.saveslot_export !== 2) ||
      !Number.isSafeInteger(manifest.events) ||
      !Number.isSafeInteger(manifest.upto)
    ) {
      throw new TransportError("bad_answer", "the first line is not an export manifest");
    }
    if ((manifest.after ?? undefined) !== (askedAfter || undefined)) {
      throw new TransportError("bad_answer", "the manifest's after is not the after_seq asked for");
    }
  } catch (e) {
    stop();
    throw e;
  }
  const after = manifest.after ?? 0;

  async function* lines(): AsyncGenerator<Uint8Array> {
    let events = 0;
    let prev = after; // the seq of the last event line, or `after`
    let tail = Buffer.alloc(0); // the bytes of the line in progress
    const line = (bytes: Buffer) => {
      let ev: { h?: { seq?: unknown; type?: unknown; restored_to?: unknown } };
      try {
        ev = JSON.parse(bytes.toString("utf8")) as typeof ev;
      } catch {
        throw broken(`line ${events + 2} is not JSON`);
      }
      const seq = ev?.h?.seq;
      if (typeof seq !== "number") throw broken(`line ${events + 2} has no seq`);
      const gapExplained = ev.h?.type === "tenant.restored" && ev.h.restored_to === prev;
      if (seq !== prev + 1 && !(gapExplained && seq > prev)) {
        throw broken(`event ${seq} does not follow ${prev}`);
      }
      prev = seq;
      events += 1;
    };
    const take = (chunk: Buffer) => {
      let at = 0;
      for (;;) {
        const i = chunk.indexOf(0x0a, at);
        if (i < 0) break;
        line(Buffer.concat([tail, chunk.subarray(at, i)]));
        tail = Buffer.alloc(0);
        at = i + 1;
      }
      tail = Buffer.concat([tail, chunk.subarray(at)]);
    };
    try {
      yield first;
      take(first.subarray(nl + 1));
      for (;;) {
        let n: IteratorResult<Buffer>;
        try {
          n = await it.next();
        } catch {
          throw new TransportError("broken", "the answer was cut off");
        }
        if (n.done) break;
        take(n.value);
        yield n.value;
      }
      if (tail.length > 0) throw broken("the last line has no end");
      if (events !== manifest.events) {
        throw broken(`${events} events, the manifest says ${manifest.events}`);
      }
      if (prev !== manifest.upto) {
        throw broken(
          events === 0
            ? "no events, and upto is not after"
            : "the last event is not the manifest's upto",
        );
      }
      done = true;
    } finally {
      // Cancelled by the reader, or a check failed: let the service know at once.
      stop();
    }
  }
  return { manifest, body: ReadableStream.from(lines()) };
}
