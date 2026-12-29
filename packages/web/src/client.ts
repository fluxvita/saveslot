// The viewer's calls to the service, through /web/… (docs/spec/13-web-viewer/02-sessions.md §3,
// §5; 03-local-access.md §2): each /web path is `/web` followed by the /v1 path of the same
// operation (05-surfaces §14 «Endpoints»), with the contract's parameters and results.
//
// Server mode: the session is the cookie; every request but the session's own carries
// `X-CSRF-Token` from the session, so that none is answered for another session than the page's. On
// `csrf_mismatch` (another tab got a new session) the session is read again and, when it is the
// same user's, the request sent once more. A client is one user's: another user's pages have
// another client (`fresh`). Local mode: the short-lived token, kept in memory only, goes in
// `X-Web-Session`; there is no cookie and no CSRF token.

import type {
  ActivityFeedResult,
  ActivityPosition,
  ActivityTablesResult,
  ArtifactDeleteResult,
  ArtifactEvaluateResult,
  ArtifactGetResult,
  ArtifactHealthResult,
  ArtifactListResult,
  ArtifactPatchOp,
  ArtifactSharesResult,
  ArtifactSpec,
  ArtifactWriteResult,
  AsOfParams,
  AsOfResult,
  CatalogSchema,
  ConfirmationStatus,
  ConnectionsIssueParams,
  ConnectionsListParams,
  ConnectionsListResult,
  ConnectionsRevokeResult,
  ConnectionsUpdateResult,
  DeleteConfirm,
  DeleteResult,
  DeletionPreviewResult,
  HistoryParams,
  HistoryResult,
  ItemStatus,
  ItemType,
  ParamValue,
  PendingDetailResult,
  PendingListResult,
  PolicySetParams,
  QueryParams,
  QueryResult,
  ReadsListParams,
  ReadsListResult,
  ResolveResult,
  SharedEvaluateResult,
  SharedListResult,
  SlotPolicy,
  SlotsRemoveResult,
  SourcesGetResult,
  TenantsListResult,
  TenantsRenameResult,
  TimelineParams,
  TimelineResult,
} from "@fluxvita/saveslot-contract";
import { AskedOperations } from "./asked.ts";
import type {
  BrowsingCatalogList,
  BrowsingCatalogSlot,
  BrowsingCatalogTable,
  BrowsingCatalogTables,
  WebPrivacyDeletionPreviewParams,
  WebResolveParams,
} from "./browsing-contract.ts";
import type { QualifiedTableName } from "./labels.ts";
import type { WebErrorBody, WebSession } from "./session.ts";

/**
 * An answer's body as the service's error body, `{"error": {"code": "…", …}}`; undefined for
 * anything else (a gateway's `{"message": "Bad Gateway"}`, an array, a string), which is then no
 * body of the service's, as a non-JSON answer is.
 */
function serviceError(body: unknown): WebErrorBody | undefined {
  if (body === null || typeof body !== "object") return undefined;
  const e = (body as { error?: unknown }).error;
  if (e === null || typeof e !== "object" || typeof (e as { code?: unknown }).code !== "string")
    return undefined;
  return body as WebErrorBody;
}

/**
 * Parses `retry_after` from the service error body or HTTP `Retry-After` response header (in seconds).
 */
function parseRetryAfter(
  header: string | null,
  body: WebErrorBody | undefined,
): number | undefined {
  const fromBody = body?.error["retry_after"];
  if (typeof fromBody === "number" && Number.isFinite(fromBody) && fromBody > 0) {
    return Math.ceil(fromBody);
  }
  if (header !== null) {
    const trimmed = header.trim();
    if (/^\d+$/.test(trimmed)) {
      const secs = Number(trimmed);
      if (Number.isFinite(secs) && secs > 0) return secs;
    } else {
      const dateMs = Date.parse(trimmed);
      if (Number.isFinite(dateMs)) {
        const diff = Math.ceil((dateMs - Date.now()) / 1000);
        if (diff > 0) return diff;
      }
    }
  }
  return undefined;
}

/** A refused call: the HTTP status and the error body's code, reason and the rest. */
export class WebError extends Error {
  override readonly name = "WebError";
  readonly status: number;
  readonly code: string;
  readonly reason: string | undefined;
  /** Server mode, 401: where to log in. */
  readonly login: string | undefined;
  /** 429 `rate_limited`: seconds to wait before retrying. */
  readonly retryAfter: number | undefined;
  readonly body: WebErrorBody | undefined;
  constructor(status: number, body: WebErrorBody | undefined, retryAfter?: number) {
    super(body?.error.message ?? body?.error.code ?? `HTTP ${status}`);
    this.status = status;
    // No error body of the service's: the 421 (plain text, 02-sessions §5), or something in front
    // of the service answering.
    this.code = body?.error.code ?? (status === 421 ? "misdirected" : "http_error");
    this.reason = body?.error.reason;
    this.login = body?.login;
    this.retryAfter = retryAfter ?? parseRetryAfter(null, body);
    this.body = body;
  }
}

export interface WebClientOptions {
  /** `fetch`, the global one by default (tests give their own). */
  readonly fetch?: typeof fetch;
  /** Prefixed to every path; empty (the viewer's own origin) by default. */
  readonly base?: string;
}

/** A read of one table, its slot named too: another slot may have a table of the same name. */
export type OfOneTable<P> = P & { readonly table: QualifiedTableName };

const withKey = (key: string | undefined) =>
  key === undefined ? {} : { headers: { "idempotency-key": key } };

/** An invitation or a share, as `artifact.share_confirm` names it. */
export type ShareNamed = { readonly invitation: string } | { readonly share: string };
const sharesPath = (artifact: string) => `/web/artifacts/${encodeURIComponent(artifact)}/shares`;

type Query = Record<string, string | number | boolean | undefined>;

const queryOf = (q: Query = {}): string => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined) s.set(k, String(v));
  const text = s.toString();
  return text === "" ? "" : `?${text}`;
};

function formatActivityPos(pos: ActivityPosition | "end"): string {
  return pos === "end" ? "end" : `${pos.seq}:${pos.restore_count}`;
}

/** What `POST /web/session` answers: the session, and in local mode the short-lived token apart. */
interface RedeemAnswer {
  session: WebSession;
  token?: string;
}

/** The viewer's calls to `/web/…` (session, Artifacts, and browsing). */
export class WebClient {
  readonly #options: WebClientOptions;
  readonly #fetch: typeof fetch;
  readonly #base: string;
  /** What this user asked for in this tab, to be confirmed elsewhere. */
  readonly asked = new AskedOperations();
  #session: WebSession | undefined;
  /** Local mode: the short-lived token, in memory only. */
  #token: string | undefined;

  constructor(o: WebClientOptions = {}) {
    this.#options = o;
    this.#fetch = o.fetch ?? ((input, init) => fetch(input, init));
    this.#base = o.base ?? "";
  }

  /**
   * Called when the session read again is another user's: another tab signed in as someone else.
   * This client keeps the session it had, whose requests are refused from then on; the pages of
   * the other user have a client of their own (`fresh`).
   */
  onUserChange: ((session: WebSession) => void) | undefined;

  /** Called when a request was refused and the session could not be read again: it is to be. */
  onSessionUnread: (() => void) | undefined;

  /** Another client of the same service, holding `session`, or none yet (its own is read then). */
  fresh(session?: WebSession): WebClient {
    const c = new WebClient(this.#options);
    // Local mode: the token is this tab's, whichever session is read with it.
    c.#token = this.#token;
    c.#session = session;
    return c;
  }

  /** The session last read or obtained, if any. */
  get session(): WebSession | undefined {
    return this.#session;
  }

  async #call<T>(
    method: string,
    path: string,
    o: {
      body?: unknown;
      headers?: Record<string, string>;
      signal?: AbortSignal;
      retried?: boolean;
      /** Never sent twice: a code's redemption (02-sessions §2.1 step 3). */
      once?: true;
    } = {},
  ): Promise<T> {
    const headers: Record<string, string> = { accept: "application/json", ...o.headers };
    if (o.body !== undefined) headers["content-type"] = "application/json";
    if (this.#token !== undefined) headers["x-web-session"] = this.#token;
    const { csrf, mode, user } = this.#session ?? {};
    const own = path === "/web/session";
    if (csrf !== undefined && !own) headers["x-csrf-token"] = csrf;
    const res = await this.#fetch(`${this.#base}${path}`, {
      method,
      headers,
      credentials: "same-origin",
      // Never from the browser's cache, nor waiting for it: it holds a second request of the same
      // address back until the first, a long poll say, is answered.
      cache: "no-store",
      ...(o.signal !== undefined ? { signal: o.signal } : {}),
      ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}),
    });
    const text = await res.text();
    // A JSON answer, or none: anything else (the 421's plain text, a proxy's error page) is a
    // refusal with no body of the service's.
    let body: unknown;
    let json = true;
    try {
      body = text === "" ? undefined : JSON.parse(text);
    } catch {
      json = false;
    }
    if (res.ok && json) return body as T;
    const errBody = serviceError(json ? body : undefined);
    const error = new WebError(
      res.status,
      errBody,
      parseRetryAfter(res.headers.get("retry-after"), errBody),
    );
    // Another tab replaced the session, before the request (`csrf_mismatch`) or while it was
    // answered (401: the session it was sent with is voided, a long poll's say): the session is
    // read again, then once more (02-sessions §5), for the same user only. Never a redemption: a
    // code is redeemed once, never retried.
    const replaced = error.code === "csrf_mismatch" || (error.status === 401 && mode === "server");
    if (replaced && !own && o.retried !== true && o.once !== true) {
      let now: WebSession;
      try {
        now = await this.readSession();
      } catch (e) {
        // Not known whose the session is now: no sign-out, unless there is none (401).
        if (!(e instanceof WebError && e.status === 401)) this.onSessionUnread?.();
        throw e;
      }
      // Another user's (told by `readSession`): never a 401, which a page takes for a sign-out.
      if (user !== undefined && now.user.id !== user.id)
        throw new WebError(403, {
          error: { code: "csrf_mismatch", message: "the session is another user's" },
        });
      return this.#call<T>(method, path, { ...o, retried: true });
    }
    throw error;
  }

  /**
   * `GET /web/session`: the session, or a `WebError` 401 (`login` gives where to log in). Another
   * user's than the one held is told (`onUserChange`) and given, not taken.
   */
  async readSession(): Promise<WebSession> {
    const now = await this.#call<WebSession>("GET", "/web/session");
    if (this.#session !== undefined && this.#session.user.id !== now.user.id)
      this.onUserChange?.(now);
    else this.#session = now;
    return now;
  }

  /**
   * `POST /web/session`: redeems a one-time code, once, never retried (a second redemption voids
   * the first one's session). Server mode: `{code, code_verifier}`, the session then being the
   * cookie. Local mode: `{code}`. Both answer `{session, token?}`, the short-lived token present
   * in local mode only: a credential apart from the session, which `GET /web/session` gives as it
   * is (README.md, "Settled, and what may change").
   */
  async redeem(code: string, codeVerifier?: string): Promise<WebSession> {
    const r = await this.#call<RedeemAnswer>("POST", "/web/session", {
      body: codeVerifier === undefined ? { code } : { code, code_verifier: codeVerifier },
      once: true,
    });
    if (r.token !== undefined) this.#token = r.token;
    this.#session = r.session;
    return this.#session;
  }

  /** `POST /web/logout` (server mode). */
  async logout(): Promise<void> {
    await this.#call<unknown>("POST", "/web/logout");
    this.#session = undefined;
    this.#token = undefined;
  }

  listArtifacts(q: { slot?: string; limit?: number; cursor?: string; signal?: AbortSignal } = {}) {
    const { signal, ...rest } = q;
    return this.#call<ArtifactListResult>(
      "GET",
      `/web/artifacts${queryOf(rest)}`,
      signal !== undefined ? { signal } : {},
    );
  }

  getArtifact(
    id: string,
    q: {
      rev?: number;
      evaluate?: boolean;
      check?: boolean;
      limit?: number;
      cursor?: string;
      signal?: AbortSignal;
    } = {},
  ) {
    const { signal, ...rest } = q;
    return this.#call<ArtifactGetResult>(
      "GET",
      `/web/artifacts/${encodeURIComponent(id)}${queryOf(rest)}`,
      signal !== undefined ? { signal } : {},
    );
  }

  /** `POST …/evaluate`; with the previous `etag`, nothing changed gives `not_modified`. */
  evaluateArtifact(
    id: string,
    o: { params?: Record<string, ParamValue>; etag?: string; signal?: AbortSignal } = {},
  ) {
    return this.#call<ArtifactEvaluateResult>(
      "POST",
      `/web/artifacts/${encodeURIComponent(id)}/evaluate`,
      {
        body: o.params !== undefined ? { params: o.params } : {},
        ...(o.etag !== undefined ? { headers: { "if-none-match": o.etag } } : {}),
        ...(o.signal !== undefined ? { signal: o.signal } : {}),
      },
    );
  }

  artifactHealth(id: string) {
    return this.#call<ArtifactHealthResult>(
      "GET",
      `/web/artifacts/${encodeURIComponent(id)}/health`,
    );
  }

  /** `PATCH`: the display part only from a web session (the query part is `queries_need_agent`). */
  updateArtifact(
    id: string,
    o:
      | { base_rev: string; patch: ArtifactPatchOp[]; note?: string }
      | { base_rev: string; spec: ArtifactSpec; note?: string },
  ) {
    return this.#call<ArtifactWriteResult>("PATCH", `/web/artifacts/${encodeURIComponent(id)}`, {
      body: o,
    });
  }

  restoreArtifact(id: string, o: { base_rev: string; to_rev: number }) {
    return this.#call<ArtifactWriteResult>(
      "POST",
      `/web/artifacts/${encodeURIComponent(id)}/restore`,
      { body: o },
    );
  }

  deleteArtifact(id: string, baseRev: string) {
    return this.#call<ArtifactDeleteResult>(
      "DELETE",
      `/web/artifacts/${encodeURIComponent(id)}${queryOf({ base_rev: baseRev })}`,
    );
  }

  /** `GET /web/slots` or `GET /web/slots/{slot}` (`catalog` at the `list` level). */
  listSlots(
    q: {
      slot?: string;
      include_profiles?: boolean;
      counts?: boolean;
      limit?: number;
      cursor?: string;
      signal?: AbortSignal;
    } = {},
  ) {
    const { slot, signal, ...rest } = q;
    const basePath = slot !== undefined ? `/web/slots/${encodeURIComponent(slot)}` : "/web/slots";
    return this.#call<BrowsingCatalogList>(
      "GET",
      `${basePath}${queryOf(rest)}`,
      signal !== undefined ? { signal } : {},
    );
  }

  /**
   * `GET /web/slots/{slot}/tables/{table}` (`catalog` at the `table` level for one table), by the
   * slot's name and the table's name without it.
   */
  getTable(slot: string, table: string, signal?: AbortSignal) {
    return this.#call<BrowsingCatalogTables>(
      "GET",
      `/web/slots/${encodeURIComponent(slot)}/tables/${encodeURIComponent(table)}`,
      signal !== undefined ? { signal } : {},
    );
  }

  /** `GET /web/slots/{slot}/tables?tables=...` (`catalog` at the `table` level for up to 10 tables). */
  getTables(slot: string, tables: readonly string[], signal?: AbortSignal) {
    return this.#call<BrowsingCatalogTables>(
      "GET",
      `/web/slots/${encodeURIComponent(slot)}/tables${queryOf({ tables: tables.join(",") })}`,
      signal !== undefined ? { signal } : {},
    );
  }

  /**
   * Resolves a stable `table_id` inside a slot by walking `catalog` (`list`) pages until the
   * table is found or the cursor ends. Returns `undefined` if the slot or table cannot be shown.
   */
  async resolveTableById(
    slotId: string,
    tableId: string,
    signal?: AbortSignal,
  ): Promise<
    | { readonly slot: BrowsingCatalogSlot; readonly table: BrowsingCatalogSlot["tables"][number] }
    | undefined
  > {
    let cursor: string | undefined;
    for (let page = 0; page < 50; page++) {
      let res: BrowsingCatalogList;
      try {
        res = await this.listSlots({
          slot: slotId,
          limit: 200,
          ...(cursor !== undefined ? { cursor } : {}),
          ...(signal !== undefined ? { signal } : {}),
        });
      } catch (err) {
        if (err instanceof WebError && err.status === 404) {
          return undefined;
        }
        throw err;
      }
      const slot = res.slots.find((s) => s.slot_id === slotId);
      if (slot === undefined) return undefined;
      const table = slot.tables.find((t) => t.table_id === tableId);
      if (table !== undefined) return { slot, table };
      if (res.next_cursor === undefined) return undefined;
      cursor = res.next_cursor;
    }
    return undefined;
  }

  /**
   * A table by its IDs, as an address has them, with its slot and its whole definition. The service
   * reads a table by names: `GET /web/slots/{slot}/tables/{table}` takes the slot's name, not its ID.
   */
  async getTableById(
    slotId: string,
    tableId: string,
    signal?: AbortSignal,
  ): Promise<
    { readonly slot: BrowsingCatalogSlot; readonly table: BrowsingCatalogTable } | undefined
  > {
    const named = await this.resolveTableById(slotId, tableId, signal);
    if (named === undefined) return undefined;
    const { tables } = await this.getTable(named.slot.slot, named.table.table, signal);
    return tables[0] === undefined ? undefined : { slot: named.slot, table: tables[0] };
  }

  /** `GET /web/connections` (`connections.list`): the connections, without the inactive ones by default. */
  listConnections(q: ConnectionsListParams & { signal?: AbortSignal } = {}) {
    const { signal, ...rest } = q;
    return this.#call<ConnectionsListResult>(
      "GET",
      `/web/connections${queryOf(rest)}`,
      signal !== undefined ? { signal } : {},
    );
  }

  /** `DELETE /web/connections/{id}` (`connections.revoke`). */
  revokeConnection(id: string) {
    return this.#call<ConnectionsRevokeResult>(
      "DELETE",
      `/web/connections/${encodeURIComponent(id)}`,
    );
  }

  /**
   * `PATCH /web/connections/{id}` (`connections.update`): the name, or the whole slot range. A range
   * that is wider when it is written waits for confirmation (`reverification_required`).
   */
  updateConnection(id: string, o: { name: string } | { slots: string[] | "all" }, key?: string) {
    return this.#call<ConnectionsUpdateResult>(
      "PATCH",
      `/web/connections/${encodeURIComponent(id)}`,
      { body: o, ...withKey(key) },
    );
  }

  // The next three are never done at once: each is refused with `reverification_required`, and
  // waits for confirmation (13-web-viewer/08-reverification §3).

  /** `POST /web/connections` (`connections.issue`). */
  issueConnection(o: ConnectionsIssueParams, key: string) {
    return this.#call<unknown>("POST", "/web/connections", { body: o, ...withKey(key) });
  }

  /** `PUT /web/slots/{slot}/policy` (`policy.set`), by the slot's name: the keys that change. */
  setPolicy(slot: string, o: Omit<PolicySetParams, "slot">, key: string) {
    return this.#call<unknown>("PUT", `/web/slots/${encodeURIComponent(slot)}/policy`, {
      body: o,
      ...withKey(key),
    });
  }

  /** `GET /web/artifacts/{id}/shares` (`artifact.shares`): what sharing gives, and with whom. */
  listShares(artifact: string, signal?: AbortSignal) {
    return this.#call<ArtifactSharesResult>("GET", sharesPath(artifact), {
      ...(signal !== undefined ? { signal } : {}),
    });
  }

  /** `POST /web/artifacts/{id}/shares` (`artifact.share_invite`): only asked for here. It takes no body. */
  inviteToShare(artifact: string, key: string) {
    return this.#call<unknown>("POST", sharesPath(artifact), withKey(key));
  }

  /** `POST …/shares/confirm` (`artifact.share_confirm`): only asked for here. */
  confirmShare(artifact: string, o: ShareNamed & { acceptance: string }, key: string) {
    return this.#call<unknown>("POST", `${sharesPath(artifact)}/confirm`, {
      body: o,
      ...withKey(key),
    });
  }

  /** `DELETE …/shares/{share or invitation}` (`artifact.unshare`). */
  unshare(artifact: string, id: string) {
    return this.#call<unknown>("DELETE", `${sharesPath(artifact)}/${encodeURIComponent(id)}`);
  }

  /** `GET /web/tenants` (`tenants.list`): the name this user filled in for themselves, if any. */
  async ownName(signal?: AbortSignal): Promise<{ name?: string | undefined }> {
    const r = await this.#call<TenantsListResult>("GET", "/web/tenants", {
      ...(signal !== undefined ? { signal } : {}),
    });
    return { name: r.tenants.find((x) => x.own)?.user_name };
  }

  /** `PATCH /web/tenant` (`tenants.rename`): this user's name; null clears it. */
  async setOwnName(name: string | null): Promise<{ name?: string | undefined }> {
    const r = await this.#call<TenantsRenameResult>("PATCH", "/web/tenant", {
      body: { user_name: name },
    });
    return { name: r.user_name };
  }

  /** `GET /web/shared` (`shared.list`): what others share with this account. */
  listShared(o: { cursor?: string; signal?: AbortSignal } = {}) {
    return this.#call<SharedListResult>("GET", `/web/shared${queryOf({ cursor: o.cursor })}`, {
      ...(o.signal !== undefined ? { signal: o.signal } : {}),
    });
  }

  /** `POST /web/shared/{share}/evaluate` (`shared.evaluate`). */
  evaluateShared(
    share: string,
    o: { params?: Readonly<Record<string, ParamValue>>; etag?: string; signal?: AbortSignal } = {},
  ) {
    return this.#call<SharedEvaluateResult>(
      "POST",
      `/web/shared/${encodeURIComponent(share)}/evaluate`,
      {
        body: o.params !== undefined ? { params: o.params } : {},
        ...(o.etag !== undefined ? { headers: { "if-none-match": o.etag } } : {}),
        ...(o.signal !== undefined ? { signal: o.signal } : {}),
      },
    );
  }

  /** `POST /web/export` (`export`), with its defaults. */
  exportAll(key: string) {
    return this.#call<unknown>("POST", "/web/export", { body: {}, ...withKey(key) });
  }

  /** `GET /web/confirmations/{id}`: where an operation asked for stands; no result. */
  getConfirmation(id: string, signal: AbortSignal) {
    return this.#call<ConfirmationStatus>("GET", `/web/confirmations/${encodeURIComponent(id)}`, {
      signal,
    });
  }

  /** A slot's policy in effect (`catalog` at the `schema` level), by its ID: with its name now. */
  async getPolicy(slotId: string, signal: AbortSignal): Promise<SlotPolicy> {
    const slot = (await this.listSlots({ slot: slotId, signal })).slots[0]?.slot ?? slotId;
    const path = `/web/slots/${encodeURIComponent(slot)}/schema`;
    return (await this.#call<CatalogSchema>("GET", path, { signal })).policy;
  }

  /** `DELETE /web/slots/{slot_id}` (`slots.remove`): an empty slot, by its ID only. */
  removeSlot(slotId: string) {
    return this.#call<SlotsRemoveResult>("DELETE", `/web/slots/${encodeURIComponent(slotId)}`);
  }

  /** `GET /web/reads` (`reads.list`): the read records, the newest first; versions, no values. */
  listReads(q: ReadsListParams & { signal?: AbortSignal } = {}) {
    const { signal, ...rest } = q;
    return this.#call<ReadsListResult>(
      "GET",
      `/web/reads${queryOf(rest)}`,
      signal !== undefined ? { signal } : {},
    );
  }

  /** `GET /web/pending` (`pending` list, optionally with `summary: true` carrying no values). */
  listPending(
    q: {
      slot?: string;
      type?: ItemType;
      status?: ItemStatus | "all";
      summary?: boolean;
      limit?: number;
      cursor?: string;
      signal?: AbortSignal;
    } = {},
  ) {
    const { signal, ...rest } = q;
    return this.#call<PendingListResult>(
      "GET",
      `/web/pending${queryOf(rest)}`,
      signal !== undefined ? { signal } : {},
    );
  }

  /** `GET /web/pending/{id}` (`pending` detail read; yields `item_ver` needed for `resolve`). */
  getPendingItem(id: string, signal?: AbortSignal) {
    return this.#call<PendingDetailResult>(
      "GET",
      `/web/pending/${encodeURIComponent(id)}`,
      signal !== undefined ? { signal } : {},
    );
  }

  /**
   * `POST /web/pending/{id}/resolution` (`resolve` a pending item).
   * `id` is strictly sent in the URL path (never duplicated in the body).
   */
  resolvePendingItem(id: string, params: WebResolveParams, signal?: AbortSignal) {
    const body: Record<string, unknown> = { decision: params.decision };
    if (params.item_ver !== undefined) body["item_ver"] = params.item_ver;
    if (params.candidate !== undefined) body["candidate"] = params.candidate;
    if (params.note !== undefined && params.note.trim() !== "") body["note"] = params.note.trim();
    return this.#call<ResolveResult>("POST", `/web/pending/${encodeURIComponent(id)}/resolution`, {
      body,
      ...(signal !== undefined ? { signal } : {}),
    });
  }

  /**
   * `POST /web/deletions/preview` for source-based privacy deletions only (`kind: "privacy"`).
   * Whole-slot deletion (`kind: "slot"`) is never called from the web viewer (05-browsing.md §6).
   */
  previewPrivacyDeletion(params: WebPrivacyDeletionPreviewParams, signal?: AbortSignal) {
    const body: Record<string, unknown> =
      "confirm" in params
        ? { confirm: params.confirm }
        : { kind: "privacy", sources: [...params.sources] };
    if (params.limit !== undefined) body["limit"] = params.limit;
    if (params.cursor !== undefined) body["cursor"] = params.cursor;
    return this.#call<DeletionPreviewResult>("POST", "/web/deletions/preview", {
      body,
      ...(signal !== undefined ? { signal } : {}),
    });
  }

  /**
   * `POST /web/deletions` confirming a privacy deletion by its `dc_` preview handle.
   * Never sends `immediate` (whole-slot only, disallowed on `/web`).
   */
  confirmPrivacyDeletion(confirm: DeleteConfirm, signal?: AbortSignal) {
    return this.#call<DeleteResult>("POST", "/web/deletions", {
      body: { confirm },
      ...(signal !== undefined ? { signal } : {}),
    });
  }

  /** `POST /web/query` (`query` table rows or a single `row`/`entity`). */
  queryTable(params: OfOneTable<QueryParams>, signal?: AbortSignal) {
    return this.#call<QueryResult>("POST", "/web/query", {
      body: params,
      ...(signal !== undefined ? { signal } : {}),
    });
  }

  /** `POST /web/history` (`timeline` or `as_of`). */
  history(params: OfOneTable<TimelineParams>, signal?: AbortSignal): Promise<TimelineResult>;
  history(params: OfOneTable<AsOfParams>, signal?: AbortSignal): Promise<AsOfResult>;
  history(params: HistoryParams, signal?: AbortSignal) {
    return this.#call<HistoryResult>("POST", "/web/history", {
      body: params,
      ...(signal !== undefined ? { signal } : {}),
    });
  }

  /** `GET /web/sources/{id}` (`sources` `get`, with `produced` capped at 50 + `produced_total`). */
  getSource(sourceId: string, signal?: AbortSignal) {
    return this.#call<SourcesGetResult>(
      "GET",
      `/web/sources/${encodeURIComponent(sourceId)}`,
      signal !== undefined ? { signal } : {},
    );
  }

  /**
   * `GET /web/activity` (`activity` `feed`): the long poll when `wait_ms` is above 0, capped at
   * 30000 (05-surfaces section 14, "Positions and long polling of `activity`").
   */
  getActivity(
    q: {
      slot?: string;
      order?: "asc" | "desc";
      after?: ActivityPosition | "end";
      before?: ActivityPosition;
      exclude_actor?: string;
      include_principals?: boolean;
      limit?: number;
      wait_ms?: number;
      signal?: AbortSignal;
    } = {},
  ) {
    const { signal, after, before, wait_ms, ...rest } = q;
    const clampedWait =
      wait_ms !== undefined ? Math.min(Math.max(Math.floor(wait_ms), 0), 30_000) : undefined;
    return this.#call<ActivityFeedResult>(
      "GET",
      `/web/activity${queryOf({
        ...rest,
        ...(after !== undefined ? { after: formatActivityPos(after) } : {}),
        ...(before !== undefined ? { before: formatActivityPos(before) } : {}),
        ...(clampedWait !== undefined ? { wait_ms: clampedWait } : {}),
      })}`,
      signal !== undefined ? { signal } : {},
    );
  }

  /** `GET /web/slots/{slot}/activity/tables` (`activity` `tables`). */
  getActivityTables(slot: string, q: { after?: ActivityPosition; signal?: AbortSignal } = {}) {
    const { signal, after } = q;
    return this.#call<ActivityTablesResult>(
      "GET",
      `/web/slots/${encodeURIComponent(slot)}/activity/tables${queryOf({
        ...(after !== undefined ? { after: formatActivityPos(after) } : {}),
      })}`,
      signal !== undefined ? { signal } : {},
    );
  }
}
