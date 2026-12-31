// A mock of the service's /web/… for working on the pages before the service serves them
// (README.md, "Run it"). Pure by default for unit tests; when `scenario.store` is attached
// (dev server), mutations update an in-memory copy so layout editing, restore, delete, logout,
// and parameter switching can be exercised interactively end-to-end.
//
// `activity` is played as a long poll the caller controls: `appendMockActivity` (or, on the dev
// server, `POST /web/__mock/activity`) adds an operation and wakes the waiting polls, and
// `restoreMockActivity` plays a restore (README.md, "Run it").
//
// Imported directly by `vite.config.ts`, so this module must keep workspace imports type-only
// (`import type`) and avoid runtime imports from unbuilt workspace packages; a workspace package's
// package.json, which needs no build, is read as JSON.

import type {
  ActivityEntry,
  ActivityFeedResult,
  ActivityPosition,
  ActivityTablesResult,
  ArtifactDeleteResult,
  ArtifactEvaluateResult,
  ArtifactEvaluation,
  ArtifactGetResult,
  ArtifactHealthResult,
  ArtifactListResult,
  ArtifactRevisionEntry,
  ArtifactWriteResult,
  ConfirmationStatus,
  Connection,
  DateRangePreset,
  DateStr,
  Decision,
  DeleteConfirm,
  DeleteResult,
  DeletionDetail,
  DeletionPreviewResult,
  ItemId,
  PendingDetailResult,
  PendingListItem,
  PendingListResult,
  QueryResult,
  ResolveResult,
  Row,
  SlotPolicy,
  SourceId,
  SourcesGetResult,
  WhereOp,
} from "@fluxvita/saveslot-contract";
import uiPackage from "../../../ui/package.json" with { type: "json" };
import type {
  BrowsingCatalogList,
  BrowsingCatalogSlot,
  BrowsingCatalogTable,
  BrowsingCatalogTables,
} from "../browsing-contract.ts";
import type { WebErrorBody, WebSession } from "../session.ts";
import { challengeOf } from "../signin.ts";
import { MOCK_CONNECTIONS, MOCK_READS, mockPolicy } from "./admin-fixtures.ts";
import {
  buildMockPrivacyDeletionPreview,
  MOCK_ACTIVITY_ENTRIES,
  MOCK_ACTIVITY_HEAD_SEQ,
  MOCK_PENDING_4_ID,
  MOCK_PENDING_6_ID,
  MOCK_PENDING_10_ID,
  MOCK_PENDING_DETAILS,
  MOCK_PENDING_ITEMS,
  MOCK_SLOTS,
  MOCK_SOURCE_FLAGGED_ID,
  MOCK_SOURCE_PENDING_DEL_ID,
  MOCK_SOURCE_PREMISE_ID,
  MOCK_SOURCES,
  MOCK_TABLE_ROWS,
  mockAsOfFor,
  mockTimelineFor,
} from "./browsing-fixtures.ts";
import { ARTIFACTS, type MockArtifact, REVISION_ACTOR, USER } from "./fixtures.ts";
import { createMockSharing, handleSharing, type MockSharing } from "./sharing.ts";

interface MockRevisionRecord {
  readonly entry: ArtifactRevisionEntry;
  readonly spec: ArtifactGetResult["spec"];
}

interface MutableMockArtifact {
  summary: MockArtifact["summary"];
  spec: ArtifactGetResult["spec"];
  evaluation?: ArtifactEvaluation | undefined;
  problems?: MockArtifact["problems"] | undefined;
  revisions: MockRevisionRecord[];
}

export interface MockStore {
  artifacts: MutableMockArtifact[];
  pendingItems: PendingListItem[];
  pendingDetails: Map<string, PendingDetailResult>;
  sources: Map<string, SourcesGetResult>;
  deletionPreviews: Map<
    string,
    {
      readonly sources: SourceId[];
      readonly preview: DeletionPreviewResult;
      executedDeletionId?: ItemId | undefined;
      receipt?: DeleteResult | undefined;
    }
  >;
  nextDeletionNum: number;
  signedOut: boolean;
  /** Why, as the 401 says it: `missing` when not given (02-sessions §5). */
  ended?: "expired" | "invalid";
  /** The session's verified address counts no more, until somebody signs in (06-sharing §1). */
  addressExpired?: boolean;
  activity: MockActivity;
  connections: Connection[];
  sharing: MockSharing;
  /** The IDs of the slots removed. */
  removedSlots: Set<string>;
  /** By the slot's ID; one not there has the default policy. */
  policies: Map<string, SlotPolicy>;
  /** The operations that wait for confirmation, by their ID. */
  confirmations: Map<string, MockConfirmation>;
}

/** One is carried out by itself after a few reads of its status, for want of a person. */
export interface MockConfirmation {
  readonly body: ConfirmationStatus;
  readonly key: string | undefined;
  readonly run: () => void;
  reads: number;
}

/** The log as `activity` reads it, and the long polls waiting on it. */
export interface MockActivity {
  restoreCount: number;
  /** The end of the log: the last operation's `seq`. */
  end: number;
  entries: ActivityEntry[];
  /** The long polls waiting now (at most `MOCK_ACTIVITY_WAITERS`, as for the user's sessions). */
  waiting: number;
  /** Every call of `GET /web/activity`, with its query, for tests. */
  readonly calls: string[];
  readonly wake: Set<() => void>;
}

/** The bound on the user's waiting long polls (05-surfaces section 14, "Bounds": 4 by default). */
export const MOCK_ACTIVITY_WAITERS = 4;

const newActivity = (): MockActivity => ({
  restoreCount: 0,
  end: MOCK_ACTIVITY_HEAD_SEQ,
  entries: [...MOCK_ACTIVITY_ENTRIES],
  waiting: 0,
  calls: [],
  wake: new Set(),
});

/**
 * Adds an operation to the mock's log and wakes the waiting long polls. A `write`, `resolve` or
 * `schema_change` in an Artifact's slot also changes that Artifact's `etag`, so its next
 * evaluation is not "not modified".
 */
export function appendMockActivity(
  store: MockStore,
  op: Partial<Omit<ActivityEntry, "seq">> & Pick<ActivityEntry, "slot_id">,
): ActivityEntry {
  const a = store.activity;
  a.end += 1;
  const entry: ActivityEntry = {
    at: new Date().toISOString(),
    actor: { id: "c_mockagent000001" as ActivityEntry["actor"]["id"], kind: "connection" },
    kind: "write",
    event_type: "write.head",
    tables: [],
    ...op,
    seq: a.end,
  };
  a.entries.push(entry);
  if (["write", "resolve", "schema_change"].includes(entry.kind))
    for (const art of store.artifacts)
      if (art.summary.slot === entry.slot_id && art.evaluation !== undefined) {
        art.evaluation.etag = `${art.evaluation.etag.replace(/~\d+$/, "")}~${entry.seq}`;
        art.evaluation.at = entry.at;
        art.evaluation.tables_changed_at = entry.at;
      }
  for (const w of [...a.wake]) w();
  return entry;
}

/** A restore: the restore count goes up, every stored position expires (410). */
export function restoreMockActivity(store: MockStore): void {
  store.activity.restoreCount += 1;
  for (const w of [...store.activity.wake]) w();
}

const ACTIVITY_POSITION = /^(0|[1-9][0-9]{0,15}):(0|[1-9][0-9]{0,8})$/;

/** `GET /web/activity`: one read, and the wait when it finds nothing (05-surfaces section 14). */
async function mockActivity(
  store: MockStore | undefined,
  req: MockRequest,
  url: URL,
): Promise<MockAnswer> {
  const a = store?.activity ?? newActivity();
  a.calls.push(url.search);
  const afterText = url.searchParams.get("after") ?? "0:0";
  const m = ACTIVITY_POSITION.exec(afterText);
  if (afterText !== "end" && m === null)
    return error(400, "invalid_argument", { reason: "malformed", param: "after" });
  const waitText = url.searchParams.get("wait_ms") ?? "0";
  const waitMs = /^\d+$/.test(waitText) ? Number(waitText) : Number.NaN;
  if (!(waitMs >= 0 && waitMs <= 30_000))
    return error(400, "invalid_argument", { reason: "malformed", param: "wait_ms" });
  const limit = Number(url.searchParams.get("limit") ?? "50");
  const slotId = url.searchParams.get("slot") ?? undefined;
  const from = m === null ? a.end : Number(m[1]);
  const restore = m === null ? a.restoreCount : Number(m[2]);
  const read = (): MockAnswer => {
    if (restore !== a.restoreCount)
      return error(410, "handle_expired", {
        reason: "restored",
        current: { seq: a.end, restore_count: a.restoreCount },
      });
    if (from > a.end)
      return error(400, "invalid_argument", { reason: "malformed", param: "after" });
    const after = a.entries.filter(
      (e) => e.seq > from && (slotId === undefined || e.slot_id === slotId || e.slot === slotId),
    );
    const entries = after.slice(0, limit);
    const hasMore = after.length > entries.length;
    const last = entries.at(-1);
    const body: ActivityFeedResult = {
      mode: "feed",
      restore_count: a.restoreCount,
      head_seq: a.end,
      entries,
      next_position: {
        seq: hasMore && last !== undefined ? last.seq : a.end,
        restore_count: a.restoreCount,
      },
      has_more: hasMore,
    };
    return { status: 200, body };
  };
  const first = read();
  const page = first.body as Partial<ActivityFeedResult> | undefined;
  if (
    first.status !== 200 ||
    waitMs === 0 ||
    store === undefined ||
    (page?.entries?.length ?? 0) > 0 ||
    page?.has_more
  )
    return first;
  if (a.waiting >= MOCK_ACTIVITY_WAITERS)
    return {
      ...error(429, "rate_limited", { reason: "busy", retry_after: 1 }),
      headers: { "retry-after": "1" },
    };
  a.waiting += 1;
  try {
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        a.wake.delete(done);
        req.signal?.removeEventListener("abort", done);
        resolve();
      };
      const timer = setTimeout(done, waitMs);
      a.wake.add(done);
      req.signal?.addEventListener("abort", done);
    });
  } finally {
    a.waiting -= 1;
  }
  return read();
}

/**
 * What the mock plays: the mode, and one state the pages must handle.
 * - `ok`: a session, the Artifacts answering;
 * - `unauthenticated`: no session (401; in server mode with `login`);
 * - `csrf_once`: the first non-GET request answers `csrf_mismatch`, the next goes through;
 * - `code_used`: redeeming a one-time code answers `code_used`.
 */
export interface MockScenario {
  readonly mode: "local" | "server";
  readonly state: "ok" | "unauthenticated" | "csrf_once" | "code_used";
  /** Whose service state this is, with a token and a CSRF token of their own; by default alex's. */
  readonly user?: { readonly id: string; readonly name: string };
  /** Whether the confirmation page can carry out what the session asks for; by default it can. */
  confirmsInBrowser?: boolean;
  /** For `csrf_once`: whether the mismatch was answered already. */
  csrfAnswered?: boolean;
  /** Server mode: the codes the login entry issued, each with its `code_challenge`, and used ones. */
  codes?: Map<string, { challenge: string; used: boolean }>;
  /** Whether a session was obtained (`unauthenticated` until one is, in server mode). */
  signedIn?: boolean;
  /** Optional interactive store used by the Vite dev server. */
  store?: MockStore;
}

const STATES = ["ok", "unauthenticated", "csrf_once", "code_used"] as const;

export function createMockStore(): MockStore {
  return {
    signedOut: false,
    activity: newActivity(),
    connections: structuredClone([...MOCK_CONNECTIONS]),
    sharing: createMockSharing(),
    removedSlots: new Set(),
    policies: new Map(),
    confirmations: new Map(),
    pendingItems: structuredClone([...MOCK_PENDING_ITEMS]),
    pendingDetails: new Map(
      Object.entries(MOCK_PENDING_DETAILS).map(([k, v]) => [k, structuredClone(v)]),
    ),
    sources: new Map(Object.entries(MOCK_SOURCES).map(([k, v]) => [k, structuredClone(v)])),
    deletionPreviews: new Map(),
    nextDeletionNum: 100,
    artifacts: ARTIFACTS.map((a) => ({
      summary: structuredClone(a.summary),
      spec: structuredClone(a.spec),
      ...(a.evaluation !== undefined ? { evaluation: structuredClone(a.evaluation) } : {}),
      ...(a.problems !== undefined ? { problems: structuredClone(a.problems) } : {}),
      revisions: Array.from({ length: a.summary.rev }, (_, i) => {
        const rev = a.summary.rev - i;
        return {
          entry: {
            rev,
            rev_token: `${rev}.0`,
            at: a.summary.updated_at,
            actor: REVISION_ACTOR,
            // Rev 1 on multi-revision items illustrates a revision whose query part differs.
            queries_same: a.summary.rev <= 1 || rev > 1,
          },
          spec: structuredClone(a.spec),
        };
      }),
    })),
  };
}

/** The scenario from `SAVESLOT_WEB_MOCK`: words separated by commas, a mode and a state. */
export function scenarioFrom(text: string | undefined): MockScenario {
  const words = (text ?? "")
    .split(",")
    .map((w) => w.trim())
    .filter((w) => w !== "");
  const mode = words.includes("server") ? "server" : "local";
  const state = STATES.find((s) => words.includes(s)) ?? "ok";
  return { mode, state };
}

export interface MockRequest {
  readonly method: string;
  /** The path with its query. */
  readonly url: string;
  /** Lower-case names. */
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  /** Aborted when the client goes away: a waiting long poll ends. */
  readonly signal?: AbortSignal;
}

export interface MockAnswer {
  readonly status: number;
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
}

const CSRF = "mock-csrf-token";
const TOKEN = "mock-local-token";
const EXPIRES = "2026-12-14T20:00:00.000Z";
/** The service's version the mock gives: the components' own, so its layout editor edits. */
export const MOCK_SERVICE_VERSION: string = uiPackage.version;

/** A credential of the scenario's user. */
const own = (secret: string, { user }: MockScenario) =>
  user === undefined ? secret : `${secret}-${user.id}`;

const session = (scenario: MockScenario): WebSession => ({
  user: scenario.user ?? { id: USER.id, name: USER.name },
  mode: scenario.mode,
  expires_at: EXPIRES,
  ...(scenario.mode === "server" ? { csrf: own(CSRF, scenario), login: "/oauth/web" } : {}),
  features: [],
  ...(scenario.confirmsInBrowser === false ? { confirms_in_browser: false } : {}),
  version: MOCK_SERVICE_VERSION,
});

const error = (status: number, code: string, more: Record<string, unknown> = {}): MockAnswer => {
  const body: WebErrorBody = { error: { code, message: code, ...more } };
  return { status, body };
};

const unauthenticated = ({ mode, store }: MockScenario): MockAnswer => ({
  status: 401,
  body: {
    error: {
      code: "unauthenticated",
      message: "no web session",
      reason: store?.ended ?? "missing",
    },
    ...(mode === "server" ? { login: "/oauth/web" } : {}),
  } satisfies WebErrorBody,
});

const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;

/**
 * A code's redemption (02-sessions §2.1 step 3, 03-local-access §2). Server mode as the service
 * plays it: the code must be one the login entry issued, not used yet, and the verifier the one
 * whose digest it was issued with; used once, whatever the outcome.
 */
async function redeem(scenario: MockScenario, req: MockRequest): Promise<MockAnswer> {
  if (scenario.state === "code_used") return error(400, "code_used");
  let given: { code?: unknown; code_verifier?: unknown };
  try {
    given = JSON.parse(req.body) as typeof given;
  } catch {
    return error(400, "invalid_argument", { reason: "malformed", param: "" });
  }
  const s = session(scenario);
  if (scenario.mode === "server") {
    const issued = typeof given.code === "string" ? scenario.codes?.get(given.code) : undefined;
    if (issued === undefined) return error(400, "code_invalid", { reason: "unknown" });
    if (issued.used) return error(400, "code_used");
    issued.used = true;
    if (
      typeof given.code_verifier !== "string" ||
      (await challengeOf(given.code_verifier)) !== issued.challenge
    )
      return error(400, "code_invalid", { reason: "verifier_mismatch" });
    scenario.signedIn = true;
    if (scenario.store !== undefined) {
      scenario.store.signedOut = false;
      delete scenario.store.ended;
      scenario.store.addressExpired = false;
    }
    return { status: 200, body: { session: s } };
  }
  // `{session, token?}`, the token in local mode only (README.md, "Settled, and what may change").
  scenario.signedIn = true;
  if (scenario.store !== undefined) scenario.store.signedOut = false;
  return { status: 200, body: { session: s, token: own(TOKEN, scenario) } };
}

function deepJsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((v, i) => deepJsonEqual(v, b[i]));
  }
  if (typeof a === "object" && a !== null && typeof b === "object" && b !== null) {
    if (Array.isArray(b)) return false;
    const ao = a as Record<string, unknown>;
    const bo = b as Record<string, unknown>;
    const ka = Object.keys(ao);
    return (
      ka.length === Object.keys(bo).length &&
      ka.every((k) => Object.hasOwn(bo, k) && deepJsonEqual(ao[k], bo[k]))
    );
  }
  return false;
}

function specQueryPartChanged(
  current: ArtifactGetResult["spec"],
  next: Record<string, unknown>,
): boolean {
  return (
    !deepJsonEqual(current["queries"], next["queries"]) ||
    !deepJsonEqual(current["params"], next["params"])
  );
}

function touchesQueryOrParams(patch: unknown): boolean {
  if (!Array.isArray(patch)) return false;
  for (const op of patch) {
    if (typeof op !== "object" || op === null) continue;
    const p = (op as Record<string, unknown>)["path"];
    const f = (op as Record<string, unknown>)["from"];
    for (const ptr of [p, f]) {
      if (
        typeof ptr === "string" &&
        (ptr === "/queries" ||
          ptr.startsWith("/queries/") ||
          ptr === "/params" ||
          ptr.startsWith("/params/"))
      ) {
        return true;
      }
    }
  }
  return false;
}

function isDateStr(v: string): v is DateStr {
  return /^\d{4}-\d{2}-\d{2}$/.test(v);
}

function formatUtcDate(d: Date): DateStr {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}` as DateStr;
}

function addUtcDays(base: Date, days: number): Date {
  const copy = new Date(base.getTime());
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

function mockPresetRange(
  preset: DateRangePreset,
  todayIso: DateStr,
): { from: DateStr; to: DateStr } {
  const today = new Date(`${todayIso}T00:00:00Z`);
  switch (preset) {
    case "today":
      return { from: todayIso, to: todayIso };
    case "yesterday": {
      const y = formatUtcDate(addUtcDays(today, -1));
      return { from: y, to: y };
    }
    case "last_7_days":
      return { from: formatUtcDate(addUtcDays(today, -6)), to: todayIso };
    case "last_30_days":
      return { from: formatUtcDate(addUtcDays(today, -29)), to: todayIso };
    case "last_90_days":
      return { from: formatUtcDate(addUtcDays(today, -89)), to: todayIso };
    case "this_week": {
      const dow = (today.getUTCDay() + 6) % 7;
      return { from: formatUtcDate(addUtcDays(today, -dow)), to: todayIso };
    }
    case "last_week": {
      const dow = (today.getUTCDay() + 6) % 7;
      const start = addUtcDays(today, -dow - 7);
      const end = addUtcDays(start, 6);
      return { from: formatUtcDate(start), to: formatUtcDate(end) };
    }
    case "this_month": {
      const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
      const end = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0));
      return { from: formatUtcDate(start), to: formatUtcDate(end) };
    }
    case "last_month": {
      const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1));
      const end = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 0));
      return { from: formatUtcDate(start), to: formatUtcDate(end) };
    }
    case "this_year": {
      const start = new Date(Date.UTC(today.getUTCFullYear(), 0, 1));
      const end = new Date(Date.UTC(today.getUTCFullYear(), 11, 31));
      return { from: formatUtcDate(start), to: formatUtcDate(end) };
    }
  }
}

function decodePointer(ptr: string): string[] | undefined {
  if (ptr === "") return [];
  if (!ptr.startsWith("/")) return undefined;
  return ptr
    .slice(1)
    .split("/")
    .map((s) => s.replace(/~1/g, "/").replace(/~0/g, "~"));
}

function arrayIndex(token: string): number | undefined {
  return /^(0|[1-9][0-9]*)$/.test(token) ? Number(token) : undefined;
}

function resolveParent(
  doc: unknown,
  tokens: string[],
): { parent: Record<string, unknown> | unknown[]; last: string } | undefined {
  if (tokens.length === 0) return undefined;
  let cur: unknown = doc;
  for (const t of tokens.slice(0, -1)) {
    if (Array.isArray(cur)) {
      const idx = arrayIndex(t);
      if (idx === undefined || idx >= cur.length) return undefined;
      cur = cur[idx];
    } else if (typeof cur === "object" && cur !== null && Object.hasOwn(cur, t)) {
      cur = (cur as Record<string, unknown>)[t];
    } else {
      return undefined;
    }
  }
  if (!Array.isArray(cur) && (typeof cur !== "object" || cur === null)) return undefined;
  const last = tokens.at(-1);
  return last === undefined
    ? undefined
    : { parent: cur as Record<string, unknown> | unknown[], last };
}

function getAt(doc: unknown, tokens: string[]): { found: true; value: unknown } | { found: false } {
  if (tokens.length === 0) return { found: true, value: doc };
  const resolved = resolveParent(doc, tokens);
  if (resolved === undefined) return { found: false };
  const { parent, last } = resolved;
  if (Array.isArray(parent)) {
    const idx = arrayIndex(last);
    if (idx === undefined || idx >= parent.length) return { found: false };
    return { found: true, value: parent[idx] };
  }
  if (!Object.hasOwn(parent, last)) return { found: false };
  return { found: true, value: parent[last] };
}

function applyMockPatch(
  spec: unknown,
  patch: unknown,
): { ok: true; value: unknown } | { ok: false; details: Array<{ path: string; code: string }> } {
  if (!Array.isArray(patch)) return { ok: false, details: [{ path: "/patch", code: "malformed" }] };
  if (patch.length > 50) return { ok: false, details: [{ path: "/patch", code: "out_of_bounds" }] };
  let doc: unknown = structuredClone(spec);
  for (let i = 0; i < patch.length; i++) {
    const rawOp = patch[i];
    if (typeof rawOp !== "object" || rawOp === null || Array.isArray(rawOp)) {
      return { ok: false, details: [{ path: `/patch/${i}`, code: "malformed" }] };
    }
    const opObj = rawOp as Record<string, unknown>;
    const op = opObj["op"];
    const pathTokens = typeof opObj["path"] === "string" ? decodePointer(opObj["path"]) : undefined;
    if (typeof op !== "string" || pathTokens === undefined) {
      return { ok: false, details: [{ path: `/patch/${i}`, code: "malformed" }] };
    }
    if (op === "test") {
      const cur = getAt(doc, pathTokens);
      if (!cur.found)
        return { ok: false, details: [{ path: `/patch/${i}`, code: "patch_path_missing" }] };
      if (!deepJsonEqual(cur.value, opObj["value"])) {
        return { ok: false, details: [{ path: `/patch/${i}`, code: "patch_test_failed" }] };
      }
      continue;
    }
    if (op === "add") {
      const val = structuredClone(opObj["value"]);
      if (pathTokens.length === 0) {
        doc = val;
        continue;
      }
      const resolved = resolveParent(doc, pathTokens);
      if (resolved === undefined) {
        return { ok: false, details: [{ path: `/patch/${i}`, code: "patch_path_missing" }] };
      }
      if (Array.isArray(resolved.parent)) {
        const idx = resolved.last === "-" ? resolved.parent.length : arrayIndex(resolved.last);
        if (idx === undefined || idx > resolved.parent.length) {
          return { ok: false, details: [{ path: `/patch/${i}`, code: "patch_path_missing" }] };
        }
        resolved.parent.splice(idx, 0, val);
      } else {
        resolved.parent[resolved.last] = val;
      }
      continue;
    }
    if (op === "remove") {
      const resolved = resolveParent(doc, pathTokens);
      if (resolved === undefined) {
        return { ok: false, details: [{ path: `/patch/${i}`, code: "patch_path_missing" }] };
      }
      if (Array.isArray(resolved.parent)) {
        const idx = arrayIndex(resolved.last);
        if (idx === undefined || idx >= resolved.parent.length) {
          return { ok: false, details: [{ path: `/patch/${i}`, code: "patch_path_missing" }] };
        }
        resolved.parent.splice(idx, 1);
      } else {
        if (!Object.hasOwn(resolved.parent, resolved.last)) {
          return { ok: false, details: [{ path: `/patch/${i}`, code: "patch_path_missing" }] };
        }
        delete resolved.parent[resolved.last];
      }
      continue;
    }
    if (op === "replace") {
      const val = structuredClone(opObj["value"]);
      if (pathTokens.length === 0) {
        doc = val;
        continue;
      }
      const cur = getAt(doc, pathTokens);
      if (!cur.found) {
        return { ok: false, details: [{ path: `/patch/${i}`, code: "patch_path_missing" }] };
      }
      const resolved = resolveParent(doc, pathTokens);
      if (resolved === undefined) {
        return { ok: false, details: [{ path: `/patch/${i}`, code: "patch_path_missing" }] };
      }
      if (Array.isArray(resolved.parent)) {
        const idx = arrayIndex(resolved.last);
        if (idx === undefined || idx >= resolved.parent.length) {
          return { ok: false, details: [{ path: `/patch/${i}`, code: "patch_path_missing" }] };
        }
        resolved.parent[idx] = val;
      } else {
        resolved.parent[resolved.last] = val;
      }
      continue;
    }
    if (op === "move") {
      const fromTokens =
        typeof opObj["from"] === "string" ? decodePointer(opObj["from"]) : undefined;
      if (fromTokens === undefined || fromTokens.length === 0) {
        return { ok: false, details: [{ path: `/patch/${i}`, code: "malformed" }] };
      }
      const srcResolved = resolveParent(doc, fromTokens);
      if (srcResolved === undefined) {
        return { ok: false, details: [{ path: `/patch/${i}`, code: "patch_path_missing" }] };
      }
      let moved: unknown;
      if (Array.isArray(srcResolved.parent)) {
        const idx = arrayIndex(srcResolved.last);
        if (idx === undefined || idx >= srcResolved.parent.length) {
          return { ok: false, details: [{ path: `/patch/${i}`, code: "patch_path_missing" }] };
        }
        moved = srcResolved.parent.splice(idx, 1)[0];
      } else {
        if (!Object.hasOwn(srcResolved.parent, srcResolved.last)) {
          return { ok: false, details: [{ path: `/patch/${i}`, code: "patch_path_missing" }] };
        }
        moved = srcResolved.parent[srcResolved.last];
        delete srcResolved.parent[srcResolved.last];
      }
      const dstResolved = resolveParent(doc, pathTokens);
      if (dstResolved === undefined) {
        return { ok: false, details: [{ path: `/patch/${i}`, code: "patch_path_missing" }] };
      }
      if (Array.isArray(dstResolved.parent)) {
        const idx =
          dstResolved.last === "-" ? dstResolved.parent.length : arrayIndex(dstResolved.last);
        if (idx === undefined || idx > dstResolved.parent.length) {
          return { ok: false, details: [{ path: `/patch/${i}`, code: "patch_path_missing" }] };
        }
        dstResolved.parent.splice(idx, 0, moved);
      } else {
        dstResolved.parent[dstResolved.last] = moved;
      }
      continue;
    }
    return { ok: false, details: [{ path: `/patch/${i}`, code: "malformed" }] };
  }
  return { ok: true, value: doc };
}

function isValidMockSpec(spec: unknown): spec is ArtifactGetResult["spec"] {
  if (typeof spec !== "object" || spec === null || Array.isArray(spec)) return false;
  const obj = spec as Record<string, unknown>;
  return (
    obj["spec_version"] === 1 &&
    typeof obj["title"] === "string" &&
    obj["title"].trim() !== "" &&
    typeof obj["queries"] === "object" &&
    obj["queries"] !== null &&
    !Array.isArray(obj["queries"]) &&
    Array.isArray(obj["blocks"])
  );
}

function evaluateWithParams(base: ArtifactEvaluation, rawBody: string): ArtifactEvaluation {
  let reqParams: Record<string, unknown> | undefined;
  try {
    const parsed = rawBody.trim() !== "" ? (JSON.parse(rawBody) as { params?: unknown }) : {};
    if (
      typeof parsed.params === "object" &&
      parsed.params !== null &&
      !Array.isArray(parsed.params)
    ) {
      reqParams = parsed.params as Record<string, unknown>;
    }
  } catch {
    reqParams = undefined;
  }

  const periodReq = reqParams?.["period"];
  if (typeof periodReq !== "object" || periodReq === null) return base;

  const pObj = periodReq as Record<string, unknown>;
  let from: DateStr = "2026-12-01";
  let to: DateStr = "2026-12-31";
  let preset: DateRangePreset | undefined;
  let tagSuffix = "";

  if (typeof pObj["preset"] === "string") {
    const p = pObj["preset"] as DateRangePreset;
    if (p === "this_month") return base;
    preset = p;
    const range = mockPresetRange(p, "2026-12-14");
    from = range.from;
    to = range.to;
    tagSuffix = p;
  } else if (
    typeof pObj["from"] === "string" &&
    typeof pObj["to"] === "string" &&
    isDateStr(pObj["from"]) &&
    isDateStr(pObj["to"])
  ) {
    from = pObj["from"];
    to = pObj["to"];
    tagSuffix = `${from}_${to}`;
  } else {
    return base;
  }

  const scaled = structuredClone(base);
  scaled.etag = `${base.etag}-${tagSuffix}`;
  scaled.params["period"] = {
    kind: "date_range",
    ...(preset !== undefined ? { preset } : {}),
    from,
    to,
  };

  // Scale mock summary slightly so switching periods produces a clear visual update.
  const sumQ = scaled.queries["summary"];
  if (sumQ?.status === "ok" && sumQ.rows[0] !== undefined) {
    sumQ.rows[0] = preset === "last_month" ? [15, "2310.00", "154.00"] : [9, "1412.25", "156.92"];
  }
  return scaled;
}

/**
 * The table a read names, resolved as the service does: `slot.table` or, when one slot only has a
 * table of that name, `table`. The slot is its name here, never its ID.
 */
function findMockTable(
  name: string,
  param: string,
):
  | { readonly slot: (typeof MOCK_SLOTS)[number]; readonly table: BrowsingCatalogTable }
  | MockAnswer {
  const dot = name.indexOf(".");
  const [slotName, tableName] =
    dot < 0 ? [undefined, name] : [name.slice(0, dot), name.slice(dot + 1)];
  const hits = MOCK_SLOTS.filter(
    (s) => slotName === undefined || s.summary.slot === slotName,
  ).flatMap((slot) =>
    slot.tables.filter((t) => t.table === tableName).map((table) => ({ slot, table })),
  );
  if (hits[0] === undefined) return error(404, "unknown_table", { param, name });
  if (hits.length > 1) {
    return error(400, "invalid_argument", {
      reason: "ambiguous_table",
      param,
      candidates: hits.map((h) => `${h.slot.summary.slot}.${h.table.table}`),
    });
  }
  return hits[0];
}

function rawRowFieldValue(row: Row, field: string): unknown {
  if (field === "valid_from") return row.valid_from ?? null;
  if (field === "valid_to") return row.valid_to ?? null;
  return row.values[field] ?? null;
}

const MOCK_DECIMAL_RE = /^-?\d+(?:\.\d+)?$/;

function isValidMockQuantity(
  val: unknown,
): val is { readonly value: string; readonly unit: string } {
  if (typeof val !== "object" || val === null || Array.isArray(val)) return false;
  const obj = val as Record<string, unknown>;
  return (
    typeof obj["value"] === "string" &&
    MOCK_DECIMAL_RE.test(obj["value"].trim()) &&
    typeof obj["unit"] === "string" &&
    obj["unit"].trim() !== ""
  );
}

function normalizeMockQuantity(q: { readonly value: string; readonly unit: string }): {
  readonly dimension: string;
  readonly scaled: number;
} {
  const num = Number(q.value);
  const unit = q.unit.trim();
  if (unit === "km") return { dimension: "length", scaled: num * 1000 };
  if (unit === "m") return { dimension: "length", scaled: num };
  if (unit === "kg") return { dimension: "mass", scaled: num * 1000 };
  if (unit === "g") return { dimension: "mass", scaled: num };
  return { dimension: `unit:${unit}`, scaled: num };
}

function compareQuantityValues(a: unknown, b: unknown): number | undefined {
  if (!isValidMockQuantity(a) || !isValidMockQuantity(b)) return undefined;
  const na = normalizeMockQuantity(a);
  const nb = normalizeMockQuantity(b);
  if (na.dimension !== nb.dimension) return undefined;
  return na.scaled - nb.scaled;
}

function comparableValue(val: unknown): string | number | boolean | null {
  if (val === null || val === undefined) return null;
  if (isValidMockQuantity(val)) {
    return normalizeMockQuantity(val).scaled;
  }
  if (typeof val === "object" && "value" in val) {
    const num = Number((val as { value: unknown }).value);
    return Number.isFinite(num) ? num : String((val as { value: unknown }).value);
  }
  if (typeof val === "number" || typeof val === "boolean") return val;
  return String(val);
}

function compareValues(a: unknown, b: unknown, fieldType?: string): number {
  const ca = comparableValue(a);
  const cb = comparableValue(b);
  if (ca === null && cb === null) return 0;
  if (ca === null) return 1;
  if (cb === null) return -1;
  if (fieldType === "integer" || fieldType === "decimal" || fieldType === "quantity") {
    const na = Number(ca);
    const nb = Number(cb);
    if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  }
  if (typeof ca === "number" && typeof cb === "number") return ca - cb;
  if (typeof ca === "boolean" && typeof cb === "boolean") return Number(ca) - Number(cb);
  return String(ca).localeCompare(String(cb));
}

function matchesWhereClause(
  row: Row,
  clause: { readonly field: string; readonly op: WhereOp; readonly value?: unknown },
  fieldType?: string,
): boolean {
  const actual = rawRowFieldValue(row, clause.field);
  if (clause.op === "is_null") {
    const wantNull = clause.value !== false;
    return wantNull ? actual === null : actual !== null;
  }
  if (actual === null) return false;
  if (fieldType === "quantity") {
    if (clause.op === "in") {
      const list = Array.isArray(clause.value) ? clause.value : [];
      return list.some((candidate) => compareQuantityValues(actual, candidate) === 0);
    }
    const cmp = compareQuantityValues(actual, clause.value);
    if (cmp === undefined) return clause.op === "!=";
    switch (clause.op) {
      case "=":
        return cmp === 0;
      case "!=":
        return cmp !== 0;
      case "<":
        return cmp < 0;
      case "<=":
        return cmp <= 0;
      case ">":
        return cmp > 0;
      case ">=":
        return cmp >= 0;
      default:
        return false;
    }
  }
  if (clause.op === "contains") {
    return String(actual)
      .toLowerCase()
      .includes(String(clause.value ?? "").toLowerCase());
  }
  if (clause.op === "in") {
    const list = Array.isArray(clause.value) ? clause.value : [];
    return list.some((candidate) => compareValues(actual, candidate, fieldType) === 0);
  }
  const cmp = compareValues(actual, clause.value, fieldType);
  switch (clause.op) {
    case "=":
      return cmp === 0;
    case "!=":
      return cmp !== 0;
    case "<":
      return cmp < 0;
    case "<=":
      return cmp <= 0;
    case ">":
      return cmp > 0;
    case ">=":
      return cmp >= 0;
  }
}

function parseActivityPositionParam(
  raw: string | null,
):
  | { readonly ok: true; readonly value: ActivityPosition | "end" | undefined }
  | { readonly ok: false } {
  if (raw === null || raw === "") return { ok: true, value: undefined };
  if (raw === "end") return { ok: true, value: "end" };
  const m = /^(\d+):(\d+)$/.exec(raw);
  if (m === null) return { ok: false };
  const seq = Number(m[1]);
  const restore_count = Number(m[2]);
  if (!Number.isSafeInteger(seq) || !Number.isSafeInteger(restore_count)) return { ok: false };
  return { ok: true, value: { seq, restore_count } };
}

function parseJsonBody(rawBody: string): Record<string, unknown> {
  if (rawBody.trim() === "") return {};
  try {
    const raw: unknown = JSON.parse(rawBody);
    if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
      return raw as Record<string, unknown>;
    }
  } catch {
    // Fall through to empty object.
  }
  return {};
}

/** The answer of the mock to one request. */
export async function handleMock(scenario: MockScenario, req: MockRequest): Promise<MockAnswer> {
  const url = new URL(req.url, "http://viewer.invalid");
  const path = url.pathname;
  const method = req.method.toUpperCase();

  // The service origin's login entry, played on the dev server (02-sessions §2.1 step 2): a code
  // bound to the `code_challenge`, and back to the viewer with it.
  if (path === "/oauth/web" && method === "GET") {
    const challenge = url.searchParams.get("code_challenge") ?? "";
    if (!CHALLENGE.test(challenge))
      return error(400, "invalid_argument", { reason: "malformed", param: "code_challenge" });
    scenario.codes ??= new Map();
    const code = `mock-code-${scenario.codes.size + 1}`;
    scenario.codes.set(code, { challenge, used: false });
    return { status: 302, headers: { location: `/#code=${code}` } };
  }
  if (path === "/web/session" && method === "POST") return redeem(scenario, req);
  // The dev server's control of the mock's log: an operation as `appendMockActivity` takes it, or
  // `{"restore": true}`. Not a route of the service.
  if (path === "/web/__mock/activity" && method === "POST" && scenario.store !== undefined) {
    let op: Record<string, unknown> = {};
    try {
      op = req.body.trim() === "" ? {} : (JSON.parse(req.body) as Record<string, unknown>);
    } catch {
      return error(400, "invalid_argument", { reason: "malformed", param: "" });
    }
    if (op["restore"] === true) {
      restoreMockActivity(scenario.store);
      return { status: 200, body: {} };
    }
    const slotId = typeof op["slot_id"] === "string" ? op["slot_id"] : null;
    return {
      status: 200,
      body: appendMockActivity(scenario.store, {
        ...(op as Partial<ActivityEntry>),
        slot_id: slotId as ActivityEntry["slot_id"],
      }),
    };
  }
  if (
    (scenario.state === "unauthenticated" && scenario.signedIn !== true) ||
    scenario.store?.signedOut === true
  ) {
    return unauthenticated(scenario);
  }
  // Local mode: only the short-lived token a redemption gave, kept in the page's memory; a page
  // reloaded has none, and must be opened again with `saveslot open` (03-local-access §2 step 3).
  if (scenario.mode === "local" && req.headers["x-web-session"] !== own(TOKEN, scenario))
    return unauthenticated(scenario);
  // A request with Authorization is refused on /web, always (02-sessions §3).
  if (req.headers["authorization"] !== undefined) return unauthenticated(scenario);
  // A GET is checked when it carries the token (02-sessions §2.2).
  const csrf = req.headers["x-csrf-token"];
  if (
    scenario.mode === "server" &&
    (method !== "GET" || csrf !== undefined) &&
    csrf !== own(CSRF, scenario)
  )
    return error(403, "csrf_mismatch");
  if (path === "/web/session" && method === "GET") {
    return { status: 200, body: session(scenario) };
  }

  if (method !== "GET") {
    if (scenario.state === "csrf_once" && scenario.csrfAnswered !== true) {
      scenario.csrfAnswered = true;
      return error(403, "csrf_mismatch");
    }
  }
  if (path === "/web/activity" && method === "GET") return mockActivity(scenario.store, req, url);
  if (path === "/web/logout" && method === "POST") {
    scenario.signedIn = false;
    if (scenario.store !== undefined) scenario.store.signedOut = true;
    return { status: 200, body: {} };
  }

  const listSource: readonly (MockArtifact | MutableMockArtifact)[] =
    scenario.store !== undefined ? scenario.store.artifacts : ARTIFACTS;

  const projectSlotSummary = (
    slot: BrowsingCatalogSlot,
    counts: boolean,
    includeProfiles: boolean,
  ): BrowsingCatalogSlot => {
    const { counts: slotCounts, tables, ...rest } = slot;
    return {
      ...rest,
      ...(counts && slotCounts !== undefined ? { counts: slotCounts } : {}),
      tables: tables.map((t) => {
        if (includeProfiles) return t;
        const { profile: _profile, ...tableRest } = t;
        return tableRest;
      }),
    };
  };

  const mockCaller: BrowsingCatalogList["caller"] = {
    actor: USER.id as BrowsingCatalogList["caller"]["actor"],
    kind: "user",
    scopes: ["saveslot.read", "saveslot.write", "saveslot.delete", "saveslot.schema"],
    slots: "all",
  };

  if (path === "/web/slots" && method === "GET") {
    const counts = url.searchParams.get("counts") === "true";
    const includeProfiles = url.searchParams.get("include_profiles") === "true";
    const slots = MOCK_SLOTS.filter(
      (s) => scenario.store?.removedSlots.has(s.summary.slot_id) !== true,
    ).map((s) => projectSlotSummary(s.summary, counts, includeProfiles));
    const body: BrowsingCatalogList = {
      level: "list",
      slots,
      total: slots.length,
      caller: mockCaller,
    };
    return { status: 200, body };
  }

  const slotTableMatch = /^\/web\/slots\/([^/]+)\/tables\/([^/]+)$/.exec(path);
  if (slotTableMatch !== null && method === "GET") {
    const slotKey = decodeURIComponent(slotTableMatch[1] ?? "");
    const tableKey = decodeURIComponent(slotTableMatch[2] ?? "");
    const found = findMockTable(`${slotKey}.${tableKey}`, "tables/0");
    if ("status" in found) return found;
    const body: BrowsingCatalogTables = {
      level: "table",
      tables: [found.table],
    };
    return { status: 200, body };
  }

  const slotTablesMatch = /^\/web\/slots\/([^/]+)\/tables$/.exec(path);
  if (slotTablesMatch !== null && method === "GET") {
    const slotKey = decodeURIComponent(slotTablesMatch[1] ?? "");
    const rawNames = (url.searchParams.get("tables") ?? "")
      .split(",")
      .map((t) => t.trim())
      .filter((t) => t !== "");
    if (rawNames.length === 0) return error(400, "invalid_argument", { param: "tables" });
    const tables: BrowsingCatalogTable[] = [];
    for (const [i, name] of rawNames.entries()) {
      const found = findMockTable(`${slotKey}.${name}`, `tables/${i}`);
      if ("status" in found) return found;
      tables.push(found.table);
    }
    const body: BrowsingCatalogTables = { level: "table", tables };
    return { status: 200, body };
  }

  const singleSlotMatch = /^\/web\/slots\/([^/]+)$/.exec(path);
  if (singleSlotMatch !== null && method === "GET") {
    const slotKey = decodeURIComponent(singleSlotMatch[1] ?? "");
    const slotMatch = MOCK_SLOTS.find(
      (s) => s.summary.slot_id === slotKey || s.summary.slot === slotKey,
    );
    if (
      slotMatch === undefined ||
      scenario.store?.removedSlots.has(slotMatch.summary.slot_id) === true
    )
      return error(404, "not_found", { reason: "slot" });
    const counts = url.searchParams.get("counts") === "true";
    const includeProfiles = url.searchParams.get("include_profiles") === "true";
    const body: BrowsingCatalogList = {
      level: "list",
      slots: [projectSlotSummary(slotMatch.summary, counts, includeProfiles)],
      total: 1,
      caller: mockCaller,
    };
    return { status: 200, body };
  }

  if (singleSlotMatch !== null && method === "DELETE") {
    const id = decodeURIComponent(singleSlotMatch[1] ?? "");
    const found = MOCK_SLOTS.find((s) => s.summary.slot_id === id)?.summary;
    if (found === undefined) return error(404, "not_found", { reason: "slot" });
    if (found.counts?.rows !== 0)
      return error(400, "invalid_argument", { reason: "slot_not_empty", param: "slot_id" });
    scenario.store?.removedSlots.add(id);
    return { status: 200, body: { slot: { slot: found.slot, slot_id: id } } };
  }

  const projectDetailForMode = (detail: PendingDetailResult): PendingDetailResult => {
    if (scenario.mode === "server") return structuredClone(detail);
    const copy = structuredClone(detail);
    delete copy.confirm_url;
    return copy;
  };

  const pendingListSource: readonly PendingListItem[] =
    scenario.store !== undefined ? scenario.store.pendingItems : MOCK_PENDING_ITEMS;

  const lookupPendingDetail = (id: string): PendingDetailResult | undefined =>
    scenario.store !== undefined ? scenario.store.pendingDetails.get(id) : MOCK_PENDING_DETAILS[id];

  const lookupSource = (id: string): SourcesGetResult | undefined =>
    scenario.store !== undefined ? scenario.store.sources.get(id) : MOCK_SOURCES[id];

  const VALID_PENDING_STATUSES = new Set(["open", "resolved", "superseded", "all"]);
  const VALID_PENDING_TYPES = new Set([
    "awaiting_confirmation",
    "conflict",
    "flagged",
    "schema_change",
    "deletion",
  ]);
  const ITEM_ID_RE = /^pi_[0-9A-HJKMNP-TV-Z]{16}$/;

  const rangeOf = (ids: readonly string[]) =>
    MOCK_SLOTS.map((x) => x.summary)
      .filter((x) => ids.includes(x.slot_id))
      .map((x) => ({ slot: x.slot, slot_id: x.slot_id }));
  /** Records an operation and refuses it, as the service does (08-reverification §3). */
  const ask = (kind: string, run: () => void): MockAnswer => {
    const all = scenario.store?.confirmations;
    if (all === undefined) return error(403, "insufficient_scope");
    const key = req.headers["idempotency-key"];
    const same = [...all.values()].find((x) => key !== undefined && x.key === key);
    const body: ConfirmationStatus = same?.body ?? {
      id: `cf_${String(all.size + 1).padStart(16, "0")}`,
      kind,
      status: "waiting",
      expires_at: new Date(Date.now() + 600_000).toISOString(),
    };
    if (same === undefined) all.set(body.id, { body, key, run, reads: 0 });
    return error(403, "reverification_required", {
      pending: body.id,
      expires_at: body.expires_at,
      ...(scenario.mode === "server"
        ? { confirm_url: `https://saveslot.example/confirm/${body.id}` }
        : {}),
    });
  };
  const confirmationMatch = /^\/web\/confirmations\/([^/]+)$/.exec(path);
  if (confirmationMatch !== null && method === "GET") {
    const x = scenario.store?.confirmations.get(confirmationMatch[1] ?? "");
    if (x === undefined) return error(404, "not_found", { reason: "item" });
    x.reads += 1;
    if (x.reads === 3) x.body.status = "executing";
    if (x.reads === 4) {
      x.body.status = "executed";
      x.run();
    }
    return { status: 200, body: { ...x.body } };
  }
  if (path === "/web/export" && method === "POST") return ask("export", () => {});
  if (path === "/web/connections" && method === "POST") {
    const o = JSON.parse(req.body) as {
      name: string;
      scopes: Connection["scopes"];
      slots?: string[];
    };
    return ask("connections.issue", () => {
      scenario.store?.connections.unshift({
        id: `ci_${String(scenario.store.connections.length).padStart(16, "8")}`,
        name: o.name,
        scopes: o.scopes,
        ...(o.slots !== undefined ? { slots: rangeOf(o.slots) } : {}),
        via: "token",
        created_at: "2026-12-14T10:00:00.000Z",
      });
    });
  }
  const policyMatch = /^\/web\/slots\/([^/]+)\/(schema|policy)$/.exec(path);
  if (policyMatch !== null) {
    const slot = MOCK_SLOTS.find((x) => x.summary.slot === policyMatch[1])?.summary;
    if (slot === undefined) return error(404, "not_found", { reason: "slot" });
    const policy = scenario.store?.policies.get(slot.slot_id) ?? mockPolicy(slot.slot);
    // Of the document only what the pages read.
    if (policyMatch[2] === "schema" && method === "GET")
      return { status: 200, body: { level: "schema", slot: slot.slot, sv: slot.sv, policy } };
    if (policyMatch[2] === "policy" && method === "PUT") {
      const o = JSON.parse(req.body) as Partial<SlotPolicy>;
      return ask("policy.set", () => {
        scenario.store?.policies.set(slot.slot_id, { ...policy, ...o });
      });
    }
  }

  // Both in one page, however small the `limit`.
  if (path === "/web/connections" && method === "GET") {
    const all = url.searchParams.get("include_revoked") === "true";
    const connections = (scenario.store?.connections ?? MOCK_CONNECTIONS).filter(
      (c) => all || c.state === undefined,
    );
    return { status: 200, body: { connections, total: connections.length } };
  }
  const connectionMatch = /^\/web\/connections\/([^/]+)$/.exec(path);
  if (connectionMatch !== null && (method === "PATCH" || method === "DELETE")) {
    const c = scenario.store?.connections.find((x) => x.id === connectionMatch[1]);
    if (c === undefined) return error(404, "not_found", { reason: "connection" });
    if (method === "DELETE") {
      c.state = "revoked";
      c.revoked_at = "2026-12-14T10:00:00.000Z";
      return { status: 200, body: c };
    }
    const o = JSON.parse(req.body ?? "{}") as { name?: string; slots?: string[] | "all" };
    if (o.name !== undefined) c.name = o.name;
    if (o.slots !== undefined) {
      const now = c.slots?.map((x) => x.slot_id as string);
      const next = o.slots;
      const set = () => {
        if (next === "all") delete c.slots;
        else c.slots = rangeOf(next);
      };
      if (now !== undefined && (next === "all" || next.some((x) => !now.includes(x))))
        return ask("connections.update", set);
      set();
    }
    return { status: 200, body: c };
  }
  if (path === "/web/reads" && method === "GET") {
    const connection = url.searchParams.get("connection");
    const slot = url.searchParams.get("slot");
    const reads = MOCK_READS.filter(
      (r) =>
        (connection === null || r.actor.id === connection || r.actor.name === connection) &&
        (slot === null ||
          r.slot === slot ||
          [...(r.rows ?? []).map((x) => x.target.table), ...(r.coarse ?? []).map((x) => x.table)]
            // As `reads.list` has it: a read of several slots is in the list of each.
            .some((table) => table.startsWith(`${slot}.`))),
    );
    const body = { reads, total: reads.length, covered_since: "2026-10-01T08:00:00.000Z" };
    return { status: 200, body };
  }

  if (path === "/web/pending" && method === "GET") {
    const slotFilter = url.searchParams.get("slot");
    const typeFilter = url.searchParams.get("type");
    const statusFilter = url.searchParams.get("status") ?? "open";
    const includeSummary = url.searchParams.get("summary") === "true";
    const limitParam = url.searchParams.get("limit");
    if (!VALID_PENDING_STATUSES.has(statusFilter)) {
      return error(400, "invalid_argument", { reason: "malformed", param: "status" });
    }
    if (typeFilter !== null && !VALID_PENDING_TYPES.has(typeFilter)) {
      return error(400, "invalid_argument", { reason: "malformed", param: "type" });
    }
    let limit = 20;
    if (limitParam !== null) {
      if (!/^\d+$/.test(limitParam)) {
        return error(400, "invalid_argument", { reason: "malformed", param: "limit" });
      }
      const parsedLimit = Number(limitParam);
      if (!Number.isSafeInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 200) {
        return error(400, "invalid_argument", { reason: "malformed", param: "limit" });
      }
      limit = parsedLimit;
    }
    let slotNameFilter: string | undefined;
    if (slotFilter !== null) {
      if (slotFilter === "") {
        return error(400, "invalid_argument", { reason: "malformed", param: "slot" });
      }
      const matchedSlot = MOCK_SLOTS.find(
        (s) => s.summary.slot_id === slotFilter || s.summary.slot === slotFilter,
      );
      if (matchedSlot === undefined) {
        return error(404, "not_found", { reason: "slot", param: "slot" });
      }
      slotNameFilter = matchedSlot.summary.slot;
    }
    const cursorRaw = url.searchParams.get("cursor");
    let offset = 0;
    if (cursorRaw !== null && cursorRaw !== "") {
      const m = /^cur_pending_(\d+)$/.exec(cursorRaw);
      if (m === null) return error(400, "invalid_argument", { param: "cursor" });
      offset = Number(m[1]);
    }
    const matched = [...pendingListSource]
      .filter((item) => {
        if (statusFilter !== "all" && item.status !== statusFilter) return false;
        if (typeFilter !== null && item.type !== typeFilter) return false;
        if (slotNameFilter !== undefined && item.slot !== slotNameFilter) return false;
        return true;
      })
      // Kernel orders pending items oldest-first (`ORDER BY h.at, p.id`).
      .sort((a, b) => a.opened_at.localeCompare(b.opened_at) || a.id.localeCompare(b.id))
      .map((item) => {
        if (includeSummary) return item;
        const { summary: _summary, ...rest } = item;
        return rest;
      });
    const pageItems = matched.slice(offset, offset + limit);
    const nextOffset = offset + pageItems.length;
    const body: PendingListResult = {
      items: pageItems,
      total: matched.length,
      ...(nextOffset < matched.length ? { next_cursor: `cur_pending_${nextOffset}` } : {}),
    };
    return { status: 200, body };
  }

  const pendingResolveMatch = /^\/web\/pending\/([^/]+)\/resolution$/.exec(path);
  if (pendingResolveMatch !== null && method === "POST") {
    const itemId = decodeURIComponent(pendingResolveMatch[1] ?? "");
    if (!ITEM_ID_RE.test(itemId)) {
      return error(400, "invalid_argument", { reason: "malformed", param: "id" });
    }
    const body = parseJsonBody(req.body);
    if (Object.hasOwn(body, "id")) {
      return error(400, "invalid_argument", { reason: "malformed", param: "id" });
    }
    const item = lookupPendingDetail(itemId);
    if (item === undefined) return error(404, "not_found", { reason: "item" });
    const decision =
      typeof body["decision"] === "string" ? (body["decision"] as Decision) : undefined;
    if (decision === undefined) {
      return error(400, "invalid_argument", { reason: "missing", param: "decision" });
    }
    if (item.status !== "open") {
      return error(409, "item_closed", {
        ...(item.resolution !== undefined ? { resolution: item.resolution } : {}),
        ...(item.superseded !== undefined ? { superseded: item.superseded } : {}),
      });
    }
    if (item.type === "deletion") {
      if (decision !== "cancel") {
        return error(400, "invalid_argument", { param: "decision" });
      }
      if (body["note"] !== undefined) {
        return error(400, "invalid_argument", { param: "note" });
      }
      const expiresMs = Date.parse(item.expires_at);
      if (item.overdue === true || (Number.isFinite(expiresMs) && expiresMs <= Date.now())) {
        return error(409, "item_closed", { reason: "expired", expires_at: item.expires_at });
      }
      const nextVer = `${item.item_ver}_cancelled`;
      const nowIso = new Date().toISOString();
      if (scenario.store !== undefined) {
        const updated: DeletionDetail = {
          ...item,
          status: "resolved",
          item_ver: nextVer,
          decisions: [],
          states: [],
          resolution: {
            decision: "cancel",
            seq: MOCK_ACTIVITY_HEAD_SEQ + 1,
            at: nowIso,
            actor: USER,
          },
        };
        scenario.store.pendingDetails.set(itemId, updated);
        scenario.store.pendingItems = scenario.store.pendingItems.map((entry) =>
          entry.id === itemId ? { ...entry, status: "resolved" } : entry,
        );
        for (const srcId of item.sources) {
          const src = scenario.store.sources.get(srcId);
          if (src !== undefined && src.deletion?.state === "pending") {
            const { deletion: _del, ...rest } = src;
            scenario.store.sources.set(srcId, rest);
          }
        }
      }
      const result: ResolveResult = {
        id: item.id,
        type: "deletion",
        decision: "cancel",
        item_ver: nextVer,
        status: "resolved",
        cancelled: {
          rows: item.rows.map((target) => ({ target })),
          reverted: [],
          restored: [],
          kept_superseded: [],
          kept_effective: [],
          rejudged: [],
          derived: [],
        },
      };
      return { status: 200, body: result };
    }

    if (item.user_session_only?.includes(decision) === true) {
      return error(403, "insufficient_scope", { required_scope: "user_session" });
    }
    if (item.blocked !== undefined && !(item.type === "schema_change" && decision === "reject")) {
      return error(400, "invalid_argument", {
        reason: "pending_deletion_target",
        deletions: item.blocked.deletions,
      });
    }
    if (!item.decisions.includes(decision)) {
      return error(400, "invalid_argument", { param: "decision" });
    }
    const itemVer = typeof body["item_ver"] === "string" ? body["item_ver"] : undefined;
    if (itemVer === undefined || itemVer.trim() === "") {
      return error(409, "read_first", { reason: "no_read", target: "item", ref: item.id });
    }
    if (itemVer !== item.item_ver) {
      return error(409, "confirmation_mismatch", { current: projectDetailForMode(item) });
    }
    const candidate = typeof body["candidate"] === "number" ? body["candidate"] : undefined;
    if (item.type === "conflict" && decision === "take_candidate") {
      if (candidate === undefined || !item.candidates.some((c) => c.index === candidate)) {
        return error(400, "invalid_argument", {
          reason: "candidate_required",
          param: "candidate",
          candidate_choices: item.candidates.map((c) => ({
            index: c.index,
            seq: c.seq,
            actor: c.actor,
          })),
        });
      }
    }
    const note =
      typeof body["note"] === "string" && body["note"].trim() !== ""
        ? body["note"].trim()
        : undefined;
    const nextVer = `${item.item_ver}_resolved`;
    const nowIso = new Date().toISOString();
    const failedSchemaMigration =
      item.id === MOCK_PENDING_10_ID && item.type === "schema_change" && decision === "confirm"
        ? {
            target_sv: item.target_sv,
            state: "failed" as const,
            failure: {
              table: "health.workouts",
              field: "distance_km",
              row: `r_${"201".padStart(16, "0")}` as `r_${string}`,
              reason: "unit_dimension" as const,
            },
          }
        : undefined;
    if (scenario.store !== undefined) {
      const updated: PendingDetailResult = {
        ...item,
        status: "resolved",
        item_ver: nextVer,
        decisions: [],
        ...(failedSchemaMigration !== undefined ? { migration: failedSchemaMigration } : {}),
        resolution: {
          decision,
          ...(candidate !== undefined ? { candidate } : {}),
          seq: MOCK_ACTIVITY_HEAD_SEQ + 1,
          at: nowIso,
          actor: USER,
          ...(note !== undefined ? { note } : {}),
        },
      };
      scenario.store.pendingDetails.set(itemId, updated);
      scenario.store.pendingItems = scenario.store.pendingItems.map((entry) =>
        entry.id === itemId ? { ...entry, status: "resolved" } : entry,
      );
    }
    const result: ResolveResult = {
      id: item.id,
      type: item.type,
      decision,
      item_ver: nextVer,
      status: "resolved",
      ...(item.type === "schema_change" && decision === "confirm"
        ? failedSchemaMigration !== undefined
          ? { schema: { switched: false, migration: failedSchemaMigration } }
          : { schema: { switched: true, sv: item.target_sv } }
        : {}),
      ...(item.type === "conflict" && decision === "take_previous"
        ? { reverted_by_previous: item.reverted_by_previous }
        : {}),
    };
    return { status: 200, body: result };
  }

  const pendingItemMatch = /^\/web\/pending\/([^/]+)$/.exec(path);
  if (pendingItemMatch !== null && method === "GET") {
    const itemId = decodeURIComponent(pendingItemMatch[1] ?? "");
    if (!ITEM_ID_RE.test(itemId)) {
      return error(400, "invalid_argument", { reason: "malformed", param: "id" });
    }
    const item = lookupPendingDetail(itemId);
    if (item === undefined) return error(404, "not_found", { reason: "item" });
    return { status: 200, body: projectDetailForMode(item) };
  }

  if (path === "/web/deletions/preview" && method === "POST") {
    const body = parseJsonBody(req.body);
    if (body["kind"] === "slot") {
      return error(403, "insufficient_scope", { required_scope: "user_session" });
    }
    // Mirror 04-contract: this version does not page deletion previews.
    if (Object.hasOwn(body, "limit") && body["limit"] !== undefined) {
      return error(501, "not_in_this_version", { reason: "not_implemented", param: "limit" });
    }
    if (Object.hasOwn(body, "cursor") && body["cursor"] !== undefined) {
      return error(501, "not_in_this_version", { reason: "not_implemented", param: "cursor" });
    }
    const confirmRaw = typeof body["confirm"] === "string" ? body["confirm"] : undefined;
    if (confirmRaw !== undefined) {
      if (confirmRaw === "dc_mock_expired") {
        return error(410, "handle_expired", { reason: "expired" });
      }
      const existing = scenario.store?.deletionPreviews.get(confirmRaw);
      if (existing === undefined) {
        return error(400, "invalid_argument", { reason: "malformed", param: "confirm" });
      }
      if (existing.receipt !== undefined) {
        return error(410, "handle_expired", {
          reason: "executed",
          deletion: existing.receipt.deletion.id,
        });
      }
      return { status: 200, body: existing.preview };
    }
    if (body["kind"] !== "privacy") {
      return error(400, "invalid_argument", { param: "kind" });
    }
    const rawSources = Array.isArray(body["sources"]) ? body["sources"] : [];
    const sources = rawSources.filter(
      (s): s is SourceId => typeof s === "string" && s.trim() !== "",
    );
    if (sources.length === 0) {
      return error(400, "invalid_argument", { reason: "missing", param: "sources" });
    }
    for (const srcId of sources) {
      const src = lookupSource(srcId);
      if (src === undefined) {
        return error(404, "not_found", {
          reason: "source",
          sources: [{ id: srcId, state: "unknown" }],
        });
      }
      if (src.deletion !== undefined) {
        return error(404, "not_found", {
          reason: "source",
          sources: [
            {
              id: srcId,
              state: src.deletion.state === "pending" ? "pending_deletion" : "removed",
              ...(src.deletion.state === "pending" ? { deletion: src.deletion.item } : {}),
            },
          ],
        });
      }
    }
    if (sources.includes(MOCK_SOURCE_PREMISE_ID)) {
      return error(501, "not_in_this_version", {
        reason: "not_implemented",
        kind: "premise",
        row: `r_${"1".padStart(16, "0")}`,
      });
    }
    if (sources.includes(MOCK_SOURCE_FLAGGED_ID)) {
      return error(501, "not_in_this_version", {
        reason: "not_implemented",
        kind: "pending_items_touched",
        items: [MOCK_PENDING_6_ID],
      });
    }
    const confirmHandle = `dc_mock_${sources.join("_")}` as DeleteConfirm;
    const preview = buildMockPrivacyDeletionPreview(sources, {
      confirm: confirmHandle,
      mode: scenario.mode,
    });
    if (scenario.store !== undefined) {
      scenario.store.deletionPreviews.set(confirmHandle, { sources, preview });
    }
    return { status: 200, body: preview };
  }

  if (path === "/web/deletions" && method === "POST") {
    const body = parseJsonBody(req.body);
    if (body["immediate"] !== undefined) {
      return error(403, "insufficient_scope", { required_scope: "user_session" });
    }
    const confirm = typeof body["confirm"] === "string" ? body["confirm"] : undefined;
    if (confirm === undefined || confirm.trim() === "") {
      return error(400, "invalid_argument", { reason: "missing", param: "confirm" });
    }
    if (confirm === "dc_mock_expired") {
      return error(410, "handle_expired", { reason: "expired" });
    }
    if (confirm === "dc_mock_refused") {
      return error(409, "preview_outdated", {
        preview_refused: {
          code: "not_found",
          reason: "source",
          param: "sources",
          sources: [
            {
              id: MOCK_SOURCE_PENDING_DEL_ID,
              state: "pending_deletion",
              deletion: MOCK_PENDING_4_ID,
            },
          ],
        },
      });
    }
    if (confirm === "dc_mock_outdated") {
      const refreshedSources: SourceId[] = [`s_${"1".repeat(16)}`];
      const refreshedHandle = "dc_mock_refreshed_1" as DeleteConfirm;
      const refreshed = buildMockPrivacyDeletionPreview(refreshedSources, {
        confirm: refreshedHandle,
        mode: scenario.mode,
      });
      if (scenario.store !== undefined) {
        scenario.store.deletionPreviews.set(refreshedHandle, {
          sources: refreshedSources,
          preview: refreshed,
        });
      }
      // Mirror real service (`service/src/operations.ts`): `confirm` and `confirm_expires_at` sit
      // beside `preview` on the error body rather than inside `preview`.
      const {
        confirm: nextConfirm,
        confirm_expires_at: nextExpires,
        ...previewWithoutConfirm
      } = refreshed;
      return error(409, "preview_outdated", {
        preview: previewWithoutConfirm,
        confirm: nextConfirm,
        confirm_expires_at: nextExpires,
      });
    }
    const stored = scenario.store?.deletionPreviews.get(confirm);
    if (stored === undefined) {
      return error(400, "invalid_argument", { reason: "malformed", param: "confirm" });
    }
    if (stored.receipt !== undefined) {
      // Mirror real kernel (`ops/deletion.ts`): confirming an already-used handle replays 202
      // with `replayed: true`, even after cancellation.
      return {
        status: 202,
        body: {
          ...stored.receipt,
          replayed: true,
          omitted: ["rows"],
        },
      };
    }
    const sources = stored.sources;
    const preview = stored.preview;
    const nextNum = scenario.store !== undefined ? scenario.store.nextDeletionNum++ : 900;
    const deletionId = `pi_${String(nextNum).padStart(16, "0")}` as ItemId;
    const itemVer = `iv_del_${nextNum}`;
    const nowIso = new Date().toISOString();
    // From now, as the service counts it: at a fixed moment, it could not be cancelled after that.
    const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const states: DeleteResult["states"] = [
      { place: "store", state: "logically_deleted", since: nowIso, due: expiresAt },
      { place: "backups", state: "retained", since: nowIso, managed: false },
    ];
    const receipt: DeleteResult = {
      deletion: {
        id: deletionId,
        item_ver: itemVer,
        expires_at: expiresAt,
        cancel_with: { op: "resolve", id: deletionId, decision: "cancel" },
      },
      seq: MOCK_ACTIVITY_HEAD_SEQ + 1,
      kind: "privacy",
      totals: preview.totals,
      rows: preview.rows,
      rows_total: preview.totals.rows,
      now_effective: preview.now_effective,
      now_effective_total: preview.now_effective_total,
      now_awaiting: [],
      now_awaiting_total: 0,
      ...(preview.now_removes_others !== undefined
        ? {
            now_removes_others: preview.now_removes_others,
            now_removes_others_total:
              preview.now_removes_others_total ?? preview.now_removes_others.length,
          }
        : {}),
      ...(preview.now_overridden !== undefined ? { now_overridden: preview.now_overridden } : {}),
      ...(preview.group_keys_cleared !== undefined
        ? { group_keys_cleared: preview.group_keys_cleared }
        : {}),
      superseded: preview.superseded,
      superseded_total: preview.superseded_total,
      dangling_refs: preview.dangling_refs ?? [],
      dangling_refs_total: preview.dangling_refs_total ?? 0,
      not_deleted: preview.not_deleted,
      orphaned_sources: preview.orphaned_sources ?? [],
      orphaned_sources_total: preview.orphaned_sources_total ?? 0,
      ...(preview.affected_artifacts !== undefined
        ? { affected_artifacts: preview.affected_artifacts }
        : {}),
      ...(scenario.mode === "local" ? { local_deferred: true as const } : {}),
      derived: [],
      derived_total: preview.totals.derived,
      states,
      retained_metadata: ["event_headers", "row_existence", "actors_and_intents"],
    };
    if (scenario.store !== undefined) {
      stored.executedDeletionId = deletionId;
      stored.receipt = receipt;
      const newDetail: DeletionDetail = {
        id: deletionId,
        item_ver: itemVer,
        sv: 4,
        type: "deletion",
        status: "open",
        slot: preview.slot,
        reason: "request",
        opened_at: nowIso,
        opened_by: USER,
        decisions: ["cancel"],
        kind: "privacy",
        expires_at: expiresAt,
        totals: preview.totals,
        sources: [...sources],
        rows: preview.rows.slice(0, 50).map((r) => r.target),
        states,
      };
      scenario.store.pendingDetails.set(deletionId, newDetail);
      scenario.store.pendingItems.push({
        id: deletionId,
        type: "deletion",
        status: "open",
        slot: preview.slot,
        sv: 4,
        reason: "request",
        opened_at: nowIso,
        opened_by: USER,
        summary: { totals: preview.totals },
      });
      for (const srcId of sources) {
        const src = scenario.store.sources.get(srcId);
        if (src !== undefined) {
          const { text: _t, file: _f, produced: _p, produced_total: _pt, ...meta } = src;
          scenario.store.sources.set(srcId, {
            ...meta,
            deletion: { state: "pending", item: deletionId, expires_at: expiresAt },
          });
        }
      }
    }
    return { status: 202, body: receipt };
  }

  if (path === "/web/query" && method === "POST") {
    const body = parseJsonBody(req.body);
    const tableRef = typeof body["table"] === "string" ? body["table"] : "";
    const resolved = findMockTable(tableRef, "table");
    if ("status" in resolved) return resolved;
    const tableName = `${resolved.slot.summary.slot}.${resolved.table.table}`;

    const fieldTypes = new Map(resolved.table.fields.map((f) => [f.name, f.type]));
    const includeRevoked = body["include_revoked"] === true;
    const allRows = [...(MOCK_TABLE_ROWS[tableName] ?? [])].filter(
      (r) => includeRevoked || r.marks?.revoked === undefined,
    );

    const hasRowParam = Object.hasOwn(body, "row") && body["row"] !== undefined;
    const hasEntityParam = Object.hasOwn(body, "entity") && body["entity"] !== undefined;
    if (hasRowParam && hasEntityParam) {
      return error(400, "invalid_argument", { reason: "mutually_exclusive", param: "entity" });
    }
    if (hasRowParam || hasEntityParam) {
      const targetParam = hasRowParam ? "row" : "entity";
      if (resolved.table.kind === "derived") {
        return error(400, "invalid_argument", { reason: "derived_table", param: targetParam });
      }
      if (resolved.table.kind === "linked") {
        return error(400, "invalid_argument", { reason: "linked_table", param: targetParam });
      }
      const isStateTable = resolved.table.time?.type === "state";
      if (hasRowParam) {
        if (isStateTable || typeof body["row"] !== "string" || !body["row"].startsWith("r_")) {
          return error(400, "invalid_argument", { reason: "malformed", param: "row" });
        }
      } else {
        if (!isStateTable) {
          return error(400, "invalid_argument", { reason: "not_state_table", param: "entity" });
        }
        if (typeof body["entity"] !== "string" || !body["entity"].startsWith("e_")) {
          return error(400, "invalid_argument", { reason: "malformed", param: "entity" });
        }
      }
    }

    const rowFilter = typeof body["row"] === "string" ? body["row"] : undefined;
    const entityFilter = typeof body["entity"] === "string" ? body["entity"] : undefined;
    let filtered = allRows;
    if (rowFilter !== undefined) {
      filtered = filtered.filter((r) => r.row === rowFilter);
    } else if (entityFilter !== undefined) {
      filtered = filtered.filter((r) => r.entity === entityFilter);
    }

    const validDuring = body["valid_during"];
    const hasValidDuring =
      Array.isArray(validDuring) &&
      validDuring.length === 2 &&
      typeof validDuring[0] === "string" &&
      (validDuring[1] === null || typeof validDuring[1] === "string");

    const where = Array.isArray(body["where"]) ? body["where"] : [];
    for (let i = 0; i < where.length; i++) {
      const rawClause = where[i];
      if (typeof rawClause !== "object" || rawClause === null) continue;
      const clause = rawClause as { field?: unknown; op?: unknown; value?: unknown };
      if (typeof clause.field !== "string" || typeof clause.op !== "string") continue;
      const fieldName = clause.field;
      // Mirror 04-contract §4 (`read/params.ts`): `valid_from` / `valid_to` in `where` are only
      // allowed on state tables read over an interval (`valid_during`).
      if (fieldName === "valid_from" || fieldName === "valid_to") {
        if (resolved.table.time?.type !== "state" || !hasValidDuring) {
          return error(400, "invalid_argument", {
            reason: "malformed",
            param: `where/${i}/field`,
          });
        }
      }
      const fieldType = fieldTypes.get(fieldName);
      // Mirror 04-contract `where`: quantity comparison values must carry `{ value, unit }`.
      if (fieldType === "quantity" && clause.op !== "is_null") {
        if (clause.op === "in") {
          if (
            !Array.isArray(clause.value) ||
            clause.value.length === 0 ||
            !clause.value.every(isValidMockQuantity)
          ) {
            return error(400, "invalid_argument", { reason: "malformed", param: "where" });
          }
        } else if (!isValidMockQuantity(clause.value)) {
          return error(400, "invalid_argument", { reason: "malformed", param: "where" });
        }
      }
      filtered = filtered.filter((r) =>
        matchesWhereClause(
          r,
          { field: fieldName, op: clause.op as WhereOp, value: clause.value },
          fieldType,
        ),
      );
    }

    const order = Array.isArray(body["order"]) ? body["order"] : [];
    if (order.length > 0) {
      filtered = [...filtered].sort((a, b) => {
        for (const rawRule of order) {
          if (typeof rawRule !== "object" || rawRule === null) continue;
          const rule = rawRule as { field?: unknown; dir?: unknown };
          if (typeof rule.field !== "string") continue;
          const cmp = compareValues(
            rawRowFieldValue(a, rule.field),
            rawRowFieldValue(b, rule.field),
            fieldTypes.get(rule.field),
          );
          if (cmp !== 0) return rule.dir === "desc" ? -cmp : cmp;
        }
        return 0;
      });
    }

    const detail = body["detail"] === "detailed";
    const limitRaw = typeof body["limit"] === "number" ? Math.floor(body["limit"]) : 20;
    const limit = Math.min(Math.max(limitRaw, 1), 200);
    const cursorRaw = typeof body["cursor"] === "string" ? body["cursor"] : undefined;
    let offset = 0;
    if (cursorRaw !== undefined) {
      if (cursorRaw === "cur_mock_expired") {
        return error(410, "handle_expired", { reason: "expired" });
      }
      const m = /^cur_mock_(\d+)$/.exec(cursorRaw);
      if (m === null) return error(400, "invalid_argument", { param: "cursor" });
      offset = Number(m[1]);
    }
    const pageRows = filtered.slice(offset, offset + limit).map((r) => {
      if (detail) return r;
      const { detail: _detail, ...rest } = r;
      return rest;
    });
    const nextOffset = offset + pageRows.length;
    const result: QueryResult = {
      table: tableName,
      slot: resolved.slot.summary.slot,
      sv: resolved.table.sv,
      total: filtered.length,
      rows: pageRows,
      ...(nextOffset < filtered.length ? { next_cursor: `cur_mock_${nextOffset}` } : {}),
      ...(resolved.table.kind === "linked"
        ? {
            linked: {
              table: tableName,
              default_window_hours: 168,
            },
          }
        : {}),
    };
    return { status: 200, body: result };
  }

  if (path === "/web/history" && method === "POST") {
    const body = parseJsonBody(req.body);
    const mode = body["mode"] === "as_of" ? "as_of" : "timeline";
    const tableRef = typeof body["table"] === "string" ? body["table"] : "";
    const resolved = findMockTable(tableRef, "table");
    if ("status" in resolved) return resolved;
    const tableName = `${resolved.slot.summary.slot}.${resolved.table.table}`;
    if (resolved.table.kind === "linked") {
      return error(400, "invalid_argument", { reason: "linked_table" });
    }
    const allRows = MOCK_TABLE_ROWS[tableName] ?? [];
    const targetRow =
      typeof body["row"] === "string"
        ? allRows.find((r) => r.row === body["row"])
        : typeof body["entity"] === "string"
          ? allRows.find((r) => r.entity === body["entity"])
          : allRows[0];
    if (targetRow === undefined) return error(404, "not_found", { reason: "row" });

    if (mode === "as_of") {
      const asOf = body["as_of"];
      if (typeof asOf !== "number" && typeof asOf !== "string") {
        return error(400, "invalid_argument", { param: "as_of" });
      }
      return { status: 200, body: mockAsOfFor(tableName, targetRow, asOf) };
    }
    return { status: 200, body: mockTimelineFor(tableName, targetRow) };
  }

  const sourceMatch = /^\/web\/sources\/([^/]+)$/.exec(path);
  if (sourceMatch !== null && method === "GET") {
    const sourceId = decodeURIComponent(sourceMatch[1] ?? "");
    const source = lookupSource(sourceId);
    if (source === undefined) return error(404, "not_found", { reason: "source" });
    return { status: 200, body: source };
  }

  const activityTablesMatch = /^\/web\/slots\/([^/]+)\/activity\/tables$/.exec(path);
  if (activityTablesMatch !== null && method === "GET") {
    const slotKey = decodeURIComponent(activityTablesMatch[1] ?? "");
    const slotMatch = MOCK_SLOTS.find(
      (s) => s.summary.slot_id === slotKey || s.summary.slot === slotKey,
    );
    if (slotMatch === undefined) return error(404, "not_found", { reason: "slot" });
    const afterParsed = parseActivityPositionParam(url.searchParams.get("after"));
    if (!afterParsed.ok || afterParsed.value === "end") {
      return error(400, "invalid_argument", { reason: "malformed", param: "after" });
    }
    if (afterParsed.value !== undefined && afterParsed.value.restore_count !== 0) {
      return error(410, "handle_expired", {
        reason: "restored",
        current: { seq: MOCK_ACTIVITY_HEAD_SEQ, restore_count: 0 },
      });
    }
    const body: ActivityTablesResult = {
      mode: "tables",
      slot: slotMatch.summary.slot,
      slot_id: slotMatch.summary.slot_id,
      restore_count: 0,
      head_seq: MOCK_ACTIVITY_HEAD_SEQ,
      sv: slotMatch.summary.sv,
      tables: slotMatch.tables
        .filter((t) => t.kind === "base" || t.kind === "derived")
        .map((t) => ({
          table_id: t.table_id,
          table: t.table,
          kind: t.kind === "derived" ? "derived" : "base",
          last_op: MOCK_ACTIVITY_HEAD_SEQ,
          last_at: "2026-12-14T09:15:00.000Z",
          last_actor: USER.id as ActivityTablesResult["tables"][number]["last_actor"],
        })),
    };
    return { status: 200, body };
  }

  if (path === "/web/artifacts" && method === "GET") {
    const slot = url.searchParams.get("slot");
    const matchedSlot =
      slot !== null
        ? MOCK_SLOTS.find((s) => s.summary.slot_id === slot || s.summary.slot === slot)
        : undefined;
    const artifacts = listSource
      .filter((a) => {
        if (slot === null) return true;
        if (a.summary.slot === slot) return true;
        return matchedSlot !== undefined && a.summary.slot === matchedSlot.summary.slot_id;
      })
      .map((a) => a.summary);
    const body: ArtifactListResult = { artifacts, total: artifacts.length };
    return { status: 200, body };
  }

  if (scenario.mode === "server" && scenario.store !== undefined) {
    const answer = handleSharing(scenario.store.sharing, {
      path,
      method,
      body: req.body,
      etag: req.headers["if-none-match"],
      addressExpired: scenario.store.addressExpired,
    });
    if (answer !== undefined) return answer;
  }

  const m = /^\/web\/artifacts\/([^/]+)(\/evaluate|\/health|\/restore)?$/.exec(path);
  if (m === null) return error(404, "not_found");
  const id = decodeURIComponent(m[1] ?? "");
  const foundIdx = listSource.findIndex((a) => a.summary.id === id);
  const found = foundIdx >= 0 ? listSource[foundIdx] : undefined;
  if (found === undefined) return error(404, "not_found", { reason: "artifact" });
  const tail = m[2];

  if (tail === undefined && method === "GET") {
    const evaluate = url.searchParams.get("evaluate") === "true";
    const revisions: ArtifactRevisionEntry[] =
      "revisions" in found
        ? found.revisions.map((r) => r.entry)
        : Array.from({ length: found.summary.rev }, (_, i) => {
            const rev = found.summary.rev - i;
            return {
              rev,
              rev_token: `${rev}.0`,
              at: found.summary.updated_at,
              actor: REVISION_ACTOR,
              queries_same: true,
            };
          });
    const body: ArtifactGetResult = {
      artifact: found.summary,
      spec: found.spec,
      revisions,
      total: revisions.length,
      ...(evaluate && found.evaluation !== undefined ? { evaluation: found.evaluation } : {}),
    };
    return { status: 200, body };
  }
  if (tail === "/evaluate" && method === "POST") {
    if (found.evaluation === undefined) return error(500, "internal");
    const evaluated = evaluateWithParams(found.evaluation, req.body);
    // The previous etag, and nothing changed: 200 with `not_modified`, not 304.
    const body: ArtifactEvaluateResult =
      req.headers["if-none-match"] === evaluated.etag
        ? { not_modified: true, etag: evaluated.etag }
        : evaluated;
    return { status: 200, body };
  }
  if (tail === "/health" && method === "GET") {
    const body: ArtifactHealthResult = {
      health: found.summary.health,
      ...(found.problems !== undefined ? { problems: found.problems } : {}),
    };
    return { status: 200, body };
  }

  let parsedBody: Record<string, unknown> = {};
  if (req.body.trim() !== "") {
    try {
      const raw: unknown = JSON.parse(req.body);
      if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
        parsedBody = raw as Record<string, unknown>;
      }
    } catch {
      parsedBody = {};
    }
  }

  const baseRev =
    method === "DELETE"
      ? (url.searchParams.get("base_rev") ?? undefined)
      : typeof parsedBody["base_rev"] === "string"
        ? parsedBody["base_rev"]
        : undefined;

  if (
    (tail === undefined && (method === "PATCH" || method === "DELETE")) ||
    (tail === "/restore" && method === "POST")
  ) {
    if (method === "PATCH") {
      if (touchesQueryOrParams(parsedBody["patch"])) {
        return error(400, "invalid_argument", { reason: "queries_need_agent" });
      }
      const nextSpecCandidate = parsedBody["spec"];
      if (
        typeof nextSpecCandidate === "object" &&
        nextSpecCandidate !== null &&
        !Array.isArray(nextSpecCandidate) &&
        specQueryPartChanged(found.spec, nextSpecCandidate as Record<string, unknown>)
      ) {
        return error(400, "invalid_argument", { reason: "queries_need_agent" });
      }
    }
    if (baseRev !== found.summary.rev_token) {
      return error(409, "artifact_outdated", {
        current_rev: found.summary.rev,
        current_rev_token: found.summary.rev_token,
      });
    }
    if (method === "DELETE") {
      const revCount = "revisions" in found ? found.revisions.length : found.summary.rev;
      if (scenario.store !== undefined) {
        scenario.store.artifacts.splice(foundIdx, 1);
      }
      const body: ArtifactDeleteResult = { artifact: found.summary, revisions: revCount };
      return { status: 200, body };
    }

    if (tail === "/restore" && method === "POST") {
      const toRev = typeof parsedBody["to_rev"] === "number" ? parsedBody["to_rev"] : 0;
      if ("revisions" in found) {
        const target = found.revisions.find((r) => r.entry.rev === toRev);
        if (target?.entry.queries_same === false) {
          return error(400, "invalid_argument", { reason: "queries_need_agent" });
        }
        const nextRev = found.summary.rev + 1;
        const nextToken = `${nextRev}.0`;
        const nextSpec = target !== undefined ? structuredClone(target.spec) : found.spec;
        const nextTitle =
          typeof nextSpec["title"] === "string" ? nextSpec["title"] : found.summary.title;
        found.spec = nextSpec;
        found.summary = {
          ...found.summary,
          title: nextTitle,
          rev: nextRev,
          rev_token: nextToken,
          updated_at: new Date().toISOString(),
          updated_by: USER,
        };
        found.revisions.unshift({
          entry: {
            rev: nextRev,
            rev_token: nextToken,
            at: found.summary.updated_at,
            actor: USER,
            note: `Restored from rev ${toRev}`,
            queries_same: true,
          },
          spec: structuredClone(nextSpec),
        });
        const body: ArtifactWriteResult = { artifact: found.summary, rev: nextRev };
        return { status: 200, body };
      }
      const rev = found.summary.rev + 1;
      const body: ArtifactWriteResult = {
        artifact: { ...found.summary, rev, rev_token: `${rev}.0` },
        rev,
      };
      return { status: 200, body };
    }

    // PATCH (supports both `patch` and whole-`spec` display-only updates)
    const hasPatch = Array.isArray(parsedBody["patch"]);
    const hasWholeSpec =
      typeof parsedBody["spec"] === "object" &&
      parsedBody["spec"] !== null &&
      !Array.isArray(parsedBody["spec"]);

    if (scenario.store !== undefined && "revisions" in found && (hasPatch || hasWholeSpec)) {
      let candidateSpec: unknown;
      if (hasPatch) {
        const patched = applyMockPatch(found.spec, parsedBody["patch"]);
        if (!patched.ok)
          return error(400, "validation_failed", { reason: "artifact", details: patched.details });
        candidateSpec = patched.value;
      } else {
        candidateSpec = structuredClone(parsedBody["spec"]);
      }
      if (!isValidMockSpec(candidateSpec)) {
        return error(400, "validation_failed", {
          reason: "artifact",
          details: [{ path: "", code: "malformed" }],
        });
      }
      const nextSpec = candidateSpec;
      const nextRev = found.summary.rev + 1;
      const nextToken = `${nextRev}.0`;
      const nextTitle =
        typeof nextSpec["title"] === "string" ? nextSpec["title"] : found.summary.title;
      const note = typeof parsedBody["note"] === "string" ? parsedBody["note"] : undefined;
      found.spec = nextSpec;
      found.summary = {
        ...found.summary,
        title: nextTitle,
        rev: nextRev,
        rev_token: nextToken,
        updated_at: new Date().toISOString(),
        updated_by: USER,
      };
      found.revisions.unshift({
        entry: {
          rev: nextRev,
          rev_token: nextToken,
          at: found.summary.updated_at,
          actor: USER,
          ...(note !== undefined ? { note } : {}),
          queries_same: true,
        },
        spec: structuredClone(nextSpec),
      });
      const body: ArtifactWriteResult = { artifact: found.summary, rev: nextRev };
      return { status: 200, body };
    }

    const rev = found.summary.rev + 1;
    const body: ArtifactWriteResult = {
      artifact: { ...found.summary, rev, rev_token: `${rev}.0` },
      rev,
    };
    return { status: 200, body };
  }
  return error(404, "not_found");
}
