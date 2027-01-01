// Headless helpers, error payload extractors, grace-period countdown math, and RequestGate-guarded
// loaders for the 0.6.0 pending-items and privacy-deletion flows (docs/spec/13-web-viewer/05-browsing.md).

import type {
  Decision,
  DeleteConfirm,
  DeletionPreviewResult,
  ErrorDetails,
  ItemBase,
  ItemDetail,
  ItemResolution,
  ItemStatus,
  ItemType,
  PendingDetailResult,
  PendingListItem,
} from "@fluxvita/saveslot-contract";
import type { WebPrivacyDeletionPreviewParams } from "./browsing-contract.ts";
import { type WebClient, WebError } from "./client.ts";
import type { ViewerLocale } from "./i18n.ts";
import type { RequestGate } from "./request-gate.ts";

export interface GraceCountdown {
  readonly valid: boolean;
  readonly expired: boolean;
  readonly remainingMs: number;
  readonly days: number;
  readonly hours: number;
  readonly minutes: number;
  readonly seconds: number;
}

/**
 * Computes local grace-period remaining time from an absolute RFC 3339 timestamp (`grace_until`
 * or `expires_at`). Returns `expired: true` once `remainingMs <= 0`.
 */
export function computeGraceCountdown(
  targetIso: string | undefined,
  nowMs: number = Date.now(),
): GraceCountdown {
  if (targetIso === undefined) {
    return {
      valid: false,
      expired: false,
      remainingMs: 0,
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
    };
  }
  const targetMs = Date.parse(targetIso);
  if (!Number.isFinite(targetMs)) {
    return {
      valid: false,
      expired: false,
      remainingMs: 0,
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
    };
  }
  const remainingMs = targetMs - nowMs;
  if (remainingMs <= 0) {
    return {
      valid: true,
      expired: true,
      remainingMs: 0,
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
    };
  }
  const totalSeconds = Math.ceil(remainingMs / 1_000);
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  return { valid: true, expired: false, remainingMs, days, hours, minutes, seconds };
}

/** Formats a positive `GraceCountdown` concisely in EN or zh-CN. */
export function formatGraceCountdown(countdown: GraceCountdown, locale: ViewerLocale): string {
  if (!countdown.valid) return "—";
  if (countdown.expired) {
    return locale === "zh-CN" ? "宽限期已过" : "Grace period ended";
  }
  const pad = (n: number) => String(n).padStart(2, "0");
  if (locale === "zh-CN") {
    if (countdown.days > 0) {
      return `${countdown.days}天 ${countdown.hours}小时 ${pad(countdown.minutes)}分 ${pad(countdown.seconds)}秒`;
    }
    if (countdown.hours > 0) {
      return `${countdown.hours}小时 ${pad(countdown.minutes)}分 ${pad(countdown.seconds)}秒`;
    }
    if (countdown.minutes > 0) {
      return `${countdown.minutes}分 ${pad(countdown.seconds)}秒`;
    }
    return `${countdown.seconds}秒`;
  }
  if (countdown.days > 0) {
    return `${countdown.days}d ${countdown.hours}h ${pad(countdown.minutes)}m ${pad(countdown.seconds)}s`;
  }
  if (countdown.hours > 0) {
    return `${countdown.hours}h ${pad(countdown.minutes)}m ${pad(countdown.seconds)}s`;
  }
  if (countdown.minutes > 0) {
    return `${countdown.minutes}m ${pad(countdown.seconds)}s`;
  }
  return `${countdown.seconds}s`;
}

/**
 * Builds the exact CLI command shown in local mode for `user_session_only` decisions
 * (`docs/spec/13-web-viewer/05-browsing.md` §5).
 */
export function buildLocalResolveCommand(
  itemId: string,
  decision: Decision,
  candidateIndex?: number,
): string {
  if (decision === "take_candidate" && candidateIndex !== undefined) {
    return `saveslot pending resolve ${itemId} take_candidate --candidate ${candidateIndex}`;
  }
  return `saveslot pending resolve ${itemId} ${decision}`;
}

/** Validates that `confirm_url` is a safe http(s) URL or same-origin relative path (never `javascript:`). */
export function isSafeConfirmUrl(url: string | undefined): url is string {
  if (url === undefined || url.trim() === "") return false;
  if (url.startsWith("/") && !url.startsWith("//")) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

/** Returns whether `decision` is restricted to a user session (cannot be submitted on `/web`). */
export function isUserSessionOnlyDecision(detail: ItemDetail, decision: Decision): boolean {
  return detail.user_session_only?.includes(decision) === true;
}

/**
 * Returns the decisions the viewer may submit directly for `detail`.
 * Strictly filters out `user_session_only` decisions, closed items, blocked ones (a blocked
 * `schema_change` keeps what the server lists: `reject`), and server-reported
 * `overdue` deletions. Never disables `cancel` based on the local computer clock (the server's
 * `item_closed` (`expired`) answer is authoritative).
 */
export function viewerSubmittableDecisions(detail: ItemDetail): Decision[] {
  if (detail.status !== "open") return [];
  // A draft a pending deletion holds up can still be rejected.
  if (detail.blocked !== undefined && detail.type !== "schema_change") return [];
  if (detail.type === "deletion" && detail.overdue === true) return [];
  return detail.decisions.filter((d) => !isUserSessionOnlyDecision(detail, d));
}

/**
 * Computes the selected conflict candidate after loading or refreshing an item detail.
 * Whenever the item ID or `item_ver` changes, the selection is unconditionally cleared so a user
 * can never submit a candidate whose values changed under the same index.
 */
export function nextSelectedCandidate(
  prevDetail: PendingDetailResult | null,
  nextDetail: PendingDetailResult,
  prevSelected: number | undefined,
): number | undefined {
  if (nextDetail.type !== "conflict") return undefined;
  if (
    prevDetail !== null &&
    (prevDetail.id !== nextDetail.id || prevDetail.item_ver !== nextDetail.item_ver)
  ) {
    return undefined;
  }
  if (prevSelected !== undefined && nextDetail.candidates.some((c) => c.index === prevSelected)) {
    return prevSelected;
  }
  return undefined;
}

/** Appends incoming pending list items without duplicating existing IDs across cursor pages. */
export function mergePendingListItems(
  existing: readonly PendingListItem[],
  incoming: readonly PendingListItem[],
): PendingListItem[] {
  const seen = new Set(existing.map((item) => item.id));
  const out = [...existing];
  for (const item of incoming) {
    if (!seen.has(item.id)) {
      out.push(item);
      seen.add(item.id);
    }
  }
  return out;
}

function isObjectRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Extracts `current` item detail from a `confirmation_mismatch` error so the page can refresh
 * state and ask the user to confirm again (never auto-resending).
 */
export function extractConfirmationMismatchCurrent(err: unknown): PendingDetailResult | undefined {
  if (!(err instanceof WebError) || err.code !== "confirmation_mismatch") return undefined;
  const cur = err.body?.error["current"];
  if (!isObjectRecord(cur)) return undefined;
  if (
    typeof cur["id"] !== "string" ||
    typeof cur["item_ver"] !== "string" ||
    typeof cur["type"] !== "string" ||
    typeof cur["status"] !== "string"
  ) {
    return undefined;
  }
  return cur as unknown as PendingDetailResult;
}

export interface ItemClosedInfo {
  readonly reason: string | undefined;
  readonly resolution: ItemResolution | undefined;
  readonly superseded: ItemBase["superseded"] | undefined;
  readonly expiresAt: string | undefined;
}

/** Extracts closure metadata from an `item_closed` error. */
export function extractItemClosedInfo(err: unknown): ItemClosedInfo | undefined {
  if (!(err instanceof WebError) || err.code !== "item_closed") return undefined;
  const raw = err.body?.error;
  return {
    reason: err.reason,
    resolution: isObjectRecord(raw?.["resolution"])
      ? (raw["resolution"] as unknown as ItemResolution)
      : undefined,
    superseded: isObjectRecord(raw?.["superseded"])
      ? (raw["superseded"] as unknown as ItemBase["superseded"])
      : undefined,
    expiresAt: typeof raw?.["expires_at"] === "string" ? raw["expires_at"] : undefined,
  };
}

export type Uncancelled = NonNullable<ErrorDetails["uncancelled"]>;

/** What a cancellation that did not go through leaves as it was; nothing where the service does not say. */
export function uncancelledOf(err: unknown): Uncancelled | undefined {
  const raw = err instanceof WebError ? err.body?.error["uncancelled"] : undefined;
  if (!isObjectRecord(raw) || typeof raw["expires_at"] !== "string") return undefined;
  return raw as unknown as Uncancelled;
}

/**
 * Extracts the refreshed privacy preview from a `preview_outdated` error.
 * Accepts `confirm` and `confirm_expires_at` either beside `preview` on the error body (where the
 * real service places them) or nested inside `preview`.
 */
export function extractPreviewOutdated(err: unknown): DeletionPreviewResult | undefined {
  if (!(err instanceof WebError) || err.code !== "preview_outdated") return undefined;
  const raw = err.body?.error;
  const preview = raw?.["preview"];
  if (!isObjectRecord(preview) || preview["kind"] !== "privacy") return undefined;
  const confirm =
    typeof raw?.["confirm"] === "string"
      ? raw["confirm"]
      : typeof preview["confirm"] === "string"
        ? preview["confirm"]
        : undefined;
  if (confirm === undefined || confirm === "") return undefined;
  const confirmExpiresAt =
    typeof raw?.["confirm_expires_at"] === "string"
      ? raw["confirm_expires_at"]
      : typeof preview["confirm_expires_at"] === "string"
        ? preview["confirm_expires_at"]
        : "";
  return {
    ...(preview as unknown as DeletionPreviewResult),
    confirm: confirm as DeleteConfirm,
    confirm_expires_at: confirmExpiresAt,
  };
}

export interface PreviewRefusedInfo {
  readonly code: string;
  readonly reason: string | undefined;
  readonly kind: string | undefined;
  readonly deletionIds: readonly string[];
  readonly itemIds: readonly string[];
}

/**
 * Extracts structured refusal details when `preview_outdated` carries `preview_refused` without a
 * new `preview` (for example when a source was deleted elsewhere meanwhile).
 */
export function extractPreviewRefused(err: unknown): PreviewRefusedInfo | undefined {
  if (!(err instanceof WebError) || err.code !== "preview_outdated") return undefined;
  const raw = err.body?.error;
  const refused = raw?.["preview_refused"];
  if (!isObjectRecord(refused)) return undefined;
  const code = typeof refused["code"] === "string" ? refused["code"] : "preview_refused";
  const reason = typeof refused["reason"] === "string" ? refused["reason"] : undefined;
  const kind = typeof refused["kind"] === "string" ? refused["kind"] : undefined;
  const seenDeletions = new Set<string>();
  const addDeletion = (val: unknown) => {
    if (typeof val === "string" && val.trim() !== "") seenDeletions.add(val.trim());
  };
  addDeletion(refused["deletion"]);
  if (Array.isArray(refused["deletions"])) {
    for (const d of refused["deletions"]) addDeletion(d);
  }
  if (Array.isArray(refused["sources"])) {
    for (const src of refused["sources"]) {
      if (isObjectRecord(src)) addDeletion(src["deletion"]);
    }
  }
  const seenItems = new Set<string>();
  if (Array.isArray(refused["items"])) {
    for (const it of refused["items"]) {
      if (typeof it === "string" && it.trim() !== "") seenItems.add(it.trim());
    }
  }
  return {
    code,
    reason,
    kind,
    deletionIds: [...seenDeletions],
    itemIds: [...seenItems],
  };
}

export interface DeletionUnsupportedInfo {
  readonly kind: string | undefined;
  readonly itemIds: readonly string[];
}

/**
 * Extracts reader-friendly refusal details when privacy deletion returns `501 not_in_this_version`
 * (`reason: "not_implemented"`), such as `kind: "external_key"` or `kind: "pending_items_touched"`.
 */
export function extractDeletionUnsupported(err: unknown): DeletionUnsupportedInfo | undefined {
  if (!(err instanceof WebError) || err.code !== "not_in_this_version") return undefined;
  const raw = err.body?.error;
  if (raw?.["reason"] !== undefined && raw["reason"] !== "not_implemented") return undefined;
  const kind = typeof raw?.["kind"] === "string" ? raw["kind"] : undefined;
  const seenItems = new Set<string>();
  if (Array.isArray(raw?.["items"])) {
    for (const it of raw["items"]) {
      if (typeof it === "string" && it.trim() !== "") seenItems.add(it.trim());
    }
  }
  return { kind, itemIds: [...seenItems] };
}

/** Extracts the already-created deletion item ID from a `handle_expired` (`executed`) error. */
export function extractHandleExpiredDeletion(err: unknown): string | undefined {
  if (!(err instanceof WebError) || err.code !== "handle_expired") return undefined;
  const deletion = err.body?.error["deletion"];
  return typeof deletion === "string" && deletion !== "" ? deletion : undefined;
}

/** An error as the pages show it: the service's message and its code. */
export function formatError(err: unknown): string {
  return err instanceof WebError ? `${err.message} (${err.code})` : String(err);
}

export interface PendingListLoadHandlers {
  readonly onStart: (append: boolean) => void;
  readonly onSuccess: (result: {
    readonly items: readonly PendingListItem[];
    readonly nextCursor: string | undefined;
    readonly total: number;
    readonly append: boolean;
  }) => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
  readonly onError: (message: string) => void;
  readonly onFinally: (append: boolean) => void;
}

/**
 * Loads one page of `/web/pending?summary=true` under `gate`.
 * Strictly passes `summary: true` (value-free summaries only) and drops stale responses.
 */
export async function runPendingListLoad(
  gate: RequestGate,
  client: WebClient,
  opts: {
    readonly status: ItemStatus | "all";
    readonly type?: ItemType | undefined;
    readonly slot?: string | undefined;
    readonly cursor?: string | undefined;
    readonly limit?: number | undefined;
  },
  handlers: PendingListLoadHandlers,
): Promise<void> {
  const append = opts.cursor !== undefined;
  const scope = `${opts.status}|${opts.type ?? ""}|${opts.slot ?? ""}`;
  const req = gate.start(scope);
  handlers.onStart(append);
  try {
    const res = await client.listPending({
      status: opts.status,
      ...(opts.type !== undefined ? { type: opts.type } : {}),
      ...(opts.slot !== undefined && opts.slot !== "" ? { slot: opts.slot } : {}),
      summary: true,
      limit: opts.limit ?? 20,
      ...(opts.cursor !== undefined ? { cursor: opts.cursor } : {}),
      signal: req.signal,
    });
    if (!req.isCurrent()) return;
    handlers.onSuccess({
      items: res.items,
      nextCursor: res.next_cursor,
      total: res.total,
      append,
    });
  } catch (err) {
    if (!req.isCurrent()) return;
    if (err instanceof WebError && err.status === 401) {
      handlers.onUnauthorized(err.login, err.reason);
      return;
    }
    handlers.onError(formatError(err));
  } finally {
    if (req.isCurrent()) {
      handlers.onFinally(append);
    }
  }
}

export interface PendingDetailLoadHandlers {
  readonly onStart: () => void;
  readonly onSuccess: (detail: PendingDetailResult) => void;
  readonly onNotFound: () => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
  readonly onError: (message: string) => void;
  readonly onFinally: () => void;
}

/**
 * Loads `GET /web/pending/{itemId}` under `gate`.
 * Maps `404` and malformed item ID `400 invalid_argument` (`malformed`) to `NotFoundView`;
 * `403` (`insufficient_scope`) surfaces as an error with Retry.
 */
export async function runPendingDetailLoad(
  gate: RequestGate,
  client: WebClient,
  itemId: string,
  handlers: PendingDetailLoadHandlers,
): Promise<void> {
  const req = gate.start(itemId);
  handlers.onStart();
  try {
    const detail = await client.getPendingItem(itemId, req.signal);
    if (!req.isCurrent()) return;
    handlers.onSuccess(detail);
  } catch (err) {
    if (!req.isCurrent()) return;
    if (err instanceof WebError && err.status === 401) {
      handlers.onUnauthorized(err.login, err.reason);
      return;
    }
    if (
      err instanceof WebError &&
      (err.status === 404 ||
        (err.status === 400 && err.code === "invalid_argument" && err.reason === "malformed"))
    ) {
      handlers.onNotFound();
      return;
    }
    handlers.onError(formatError(err));
  } finally {
    if (req.isCurrent()) {
      handlers.onFinally();
    }
  }
}

export interface PrivacyPreviewLoadHandlers {
  readonly onStart: (append: boolean) => void;
  readonly onSuccess: (preview: DeletionPreviewResult, append: boolean) => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
  readonly onError: (err: unknown) => void;
  readonly onFinally: (append: boolean) => void;
}

/** Loads a privacy-only deletion preview (`POST /web/deletions/preview`) under `gate`. */
export async function runPrivacyDeletionPreviewLoad(
  gate: RequestGate,
  client: WebClient,
  scope: string,
  params: WebPrivacyDeletionPreviewParams,
  handlers: PrivacyPreviewLoadHandlers,
): Promise<void> {
  const append = params.cursor !== undefined;
  const req = gate.start(scope);
  handlers.onStart(append);
  try {
    const preview = await client.previewPrivacyDeletion(params, req.signal);
    if (!req.isCurrent()) return;
    handlers.onSuccess(preview, append);
  } catch (err) {
    if (!req.isCurrent()) return;
    if (err instanceof WebError && err.status === 401) {
      handlers.onUnauthorized(err.login, err.reason);
      return;
    }
    handlers.onError(err);
  } finally {
    if (req.isCurrent()) {
      handlers.onFinally(append);
    }
  }
}
