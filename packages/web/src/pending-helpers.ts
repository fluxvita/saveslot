// Headless helpers, error payload extractors, grace-period countdown math, and RequestGate-guarded
// loaders for the 0.6.0 pending-items and privacy-deletion flows (docs/spec/13-web-viewer/05-browsing.md).

import type {
  Decision,
  DeletionPreviewResult,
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
 * Strictly filters out `user_session_only` decisions, closed/blocked items, and expired/overdue deletions.
 */
export function viewerSubmittableDecisions(detail: ItemDetail, graceExpired = false): Decision[] {
  if (detail.status !== "open") return [];
  if (detail.blocked !== undefined) return [];
  if (detail.type === "deletion" && (detail.overdue === true || graceExpired)) return [];
  return detail.decisions.filter((d) => !isUserSessionOnlyDecision(detail, d));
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

/** Extracts the refreshed privacy preview from a `preview_outdated` error. */
export function extractPreviewOutdated(err: unknown): DeletionPreviewResult | undefined {
  if (!(err instanceof WebError) || err.code !== "preview_outdated") return undefined;
  const preview = err.body?.error["preview"];
  if (!isObjectRecord(preview)) return undefined;
  if (preview["kind"] !== "privacy" || typeof preview["confirm"] !== "string") return undefined;
  return preview as unknown as DeletionPreviewResult;
}

/** Extracts the already-created deletion item ID from a `handle_expired` (`executed`) error. */
export function extractHandleExpiredDeletion(err: unknown): string | undefined {
  if (!(err instanceof WebError) || err.code !== "handle_expired") return undefined;
  const deletion = err.body?.error["deletion"];
  return typeof deletion === "string" && deletion !== "" ? deletion : undefined;
}

function formatError(err: unknown): string {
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
 * Only `404` maps to `NotFoundView`; `403` (`insufficient_scope`) surfaces as an error with Retry.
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
    if (err instanceof WebError && err.status === 404) {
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
