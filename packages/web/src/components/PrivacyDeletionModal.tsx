// Source-based privacy deletion modal (`kind: "privacy"` ONLY, docs/spec/13-web-viewer/05-browsing.md §6).
// Never exposes whole-slot deletion (`kind: "slot"`) or `immediate` deletion.
// Shows `deletion_preview` impact (affected sources, rows capped at 50 + `totals`, Artifacts,
// live 1-second local countdown from `grace_until` alongside absolute deadline), confirms via
// `POST /web/deletions` (`dc_...`), handles `preview_outdated` without auto-resubmitting, and
// supports cancelling within the grace period (`resolve` `cancel`) with `item_closed` handling.

import type { DeleteResult, DeletionPreviewResult, SourceId } from "@fluxvita/saveslot-contract";
import { type MouseEvent, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { type WebClient, WebError } from "../client.ts";
import { formatInstantShort, getStrings, type ViewerLocale } from "../i18n.ts";
import {
  computeGraceCountdown,
  extractHandleExpiredDeletion,
  extractItemClosedInfo,
  extractPreviewOutdated,
  formatGraceCountdown,
  runPrivacyDeletionPreviewLoad,
} from "../pending-helpers.ts";
import { formatTargetLabel } from "../record-format.ts";
import { RequestGate } from "../request-gate.ts";
import { artifactPath, pendingItemPath } from "../routes.ts";

/**
 * Pure presentational body for a privacy deletion preview (exported for SSR and CSP tests).
 */
export function PrivacyDeletionPreviewBody({
  sources,
  preview,
  locale,
  nowMs,
  loadingMoreRows,
  onLoadMoreRows,
}: {
  readonly sources: readonly SourceId[];
  readonly preview: DeletionPreviewResult;
  readonly locale: ViewerLocale;
  readonly nowMs: number;
  readonly loadingMoreRows: boolean;
  readonly onLoadMoreRows: () => void;
}) {
  const s = getStrings(locale);
  const countdown = computeGraceCountdown(preview.grace_until, nowMs);
  const formattedGraceUntil = formatInstantShort(preview.grace_until, locale, {
    includeYear: true,
  });
  const formattedHandleExpires = formatInstantShort(preview.confirm_expires_at, locale, {
    includeYear: true,
  });
  const isTruncated = preview.totals.rows > preview.rows.length;

  return (
    <div className="wv-modal-body">
      <div className="wv-banner wv-banner-neutral" role="note">
        <span>{s.privacyDeleteScopeNote}</span>
      </div>

      <div className="wv-meta-chip num">
        {s.privacyDeleteTotals(preview.totals.sources, preview.totals.rows, preview.totals.derived)}
      </div>

      <div className={`wv-grace-box ${countdown.expired ? "is-expired" : ""}`}>
        <span className="wv-meta-k">{s.privacyDeleteGraceNote}</span>
        <div className="wv-grace-countdown num">{formatGraceCountdown(countdown, locale)}</div>
        <div className="wv-grace-deadline num">
          {s.pendingDeletionAbsoluteDeadline(formattedGraceUntil)}
        </div>
        <div className="wv-grace-deadline num">
          {s.privacyDeleteHandleExpires(formattedHandleExpires)}
        </div>
        {preview.local_deferred === true && (
          <div className="wv-rev-meta">{s.privacyDeleteLocalDeferred}</div>
        )}
      </div>

      <section className="wv-source-section">
        <div className="wv-section-head">
          <h3>{s.privacyDeleteAffectedSources}</h3>
          <span className="wv-section-count num">{preview.totals.sources}</span>
        </div>
        <div className="wv-inline-links">
          {sources.map((srcId) => (
            <span key={srcId} className="wv-type-pill num">
              {srcId}
            </span>
          ))}
        </div>
      </section>

      <section className="wv-source-section">
        <div className="wv-section-head">
          <h3>{s.privacyDeleteAffectedRows}</h3>
          <span className="wv-section-count num">{preview.totals.rows}</span>
        </div>
        {isTruncated && (
          <div className="wv-banner wv-banner-neutral" role="status">
            <span>{s.pendingDeletionTruncated(preview.rows.length, preview.totals.rows)}</span>
          </div>
        )}
        <div className="wv-produced-list">
          {preview.rows.map((row) => (
            <div
              key={`${row.target.table}-${formatTargetLabel(row.target, locale)}-${row.result}`}
              className="wv-rev-item"
            >
              <div className="wv-rev-top">
                <span className="wv-mono-text num">
                  {row.target.table} · {formatTargetLabel(row.target, locale)}
                </span>
                <span className={`wv-mark-chip ${row.result === "deleted" ? "is-bad" : "is-warn"}`}>
                  {row.result}
                </span>
              </div>
              {row.cleared !== undefined && row.cleared.length > 0 && (
                <div className="wv-rev-meta wv-mono-text">{row.cleared.join(", ")}</div>
              )}
              {row.reverted_to !== undefined && Object.keys(row.reverted_to).length > 0 && (
                <div className="wv-rev-meta wv-mono-text">
                  {Object.keys(row.reverted_to).join(", ")}
                </div>
              )}
            </div>
          ))}
        </div>
        {preview.next_cursor !== undefined && (
          <div className="wv-load-more">
            <button
              type="button"
              className="wv-btn wv-btn-sm"
              disabled={loadingMoreRows}
              onClick={onLoadMoreRows}
            >
              {loadingMoreRows ? s.loading : s.privacyDeleteLoadMoreRows}
            </button>
          </div>
        )}
      </section>

      {preview.affected_artifacts !== undefined && preview.affected_artifacts.length > 0 && (
        <section className="wv-source-section">
          <h3>{s.privacyDeleteAffectedArtifacts}</h3>
          <p className="wv-hint-text">{s.privacyDeleteArtifactsNote}</p>
          <div className="wv-produced-list">
            {preview.affected_artifacts.map((art) => (
              <a key={art.id} className="wv-rev-item wv-row-link" href={artifactPath(art.id)}>
                <span>{art.title}</span>
                <span className="wv-mono-sub num"> · {art.id}</span>
              </a>
            ))}
          </div>
        </section>
      )}

      {(preview.now_effective_total > 0 ||
        preview.now_awaiting_total > 0 ||
        preview.superseded_total > 0 ||
        (preview.dangling_refs_total ?? 0) > 0 ||
        (preview.orphaned_sources_total ?? 0) > 0) && (
        <section className="wv-source-section">
          <h3>{s.privacyDeleteOtherEffects}</h3>
          <div className="wv-inline-links num">
            {preview.now_effective_total > 0 && (
              <span className="wv-meta-chip">now_effective: {preview.now_effective_total}</span>
            )}
            {preview.now_awaiting_total > 0 && (
              <span className="wv-meta-chip">now_awaiting: {preview.now_awaiting_total}</span>
            )}
            {preview.superseded_total > 0 && (
              <span className="wv-meta-chip">superseded: {preview.superseded_total}</span>
            )}
            {(preview.dangling_refs_total ?? 0) > 0 && (
              <span className="wv-meta-chip">dangling_refs: {preview.dangling_refs_total}</span>
            )}
            {(preview.orphaned_sources_total ?? 0) > 0 && (
              <span className="wv-meta-chip">
                orphaned_sources: {preview.orphaned_sources_total}
              </span>
            )}
          </div>
        </section>
      )}

      {preview.not_deleted.length > 0 && (
        <section className="wv-source-section">
          <h3>{s.privacyDeleteNotDeleted}</h3>
          <div className="wv-inline-links">
            {preview.not_deleted.map((nd) => (
              <span
                key={`${nd.kind}-${nd.sources?.join(",") ?? ""}`}
                className="wv-meta-chip wv-mono-text"
              >
                {nd.kind}
              </span>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

export function PrivacyDeletionModal({
  client,
  sources,
  locale,
  onClose,
  onOpenPendingItem,
  onDeletionChanged,
  onUnauthorized,
}: {
  readonly client: WebClient;
  readonly sources: readonly SourceId[];
  readonly locale: ViewerLocale;
  readonly onClose: () => void;
  readonly onOpenPendingItem: (itemId: string) => void;
  readonly onDeletionChanged?: (() => void) | undefined;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}) {
  const s = getStrings(locale);
  const [preview, setPreview] = useState<DeletionPreviewResult | null>(null);
  const [receipt, setReceipt] = useState<DeleteResult | null>(null);
  const [cancelled, setCancelled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [outdatedNotice, setOutdatedNotice] = useState(false);
  const [expiredNotice, setExpiredNotice] = useState(false);
  const [executedDeletionId, setExecutedDeletionId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const previewGateRef = useRef<RequestGate | null>(null);
  if (previewGateRef.current === null) previewGateRef.current = new RequestGate();

  const scopeKey = sources.join(",");
  const sourcesRef = useRef(sources);
  sourcesRef.current = sources;

  const loadPreview = useCallback(
    async (opts?: {
      readonly confirm?: DeletionPreviewResult["confirm"];
      readonly cursor?: string;
    }) => {
      const gate = previewGateRef.current;
      if (gate === null) return;
      const params =
        opts?.confirm !== undefined
          ? {
              confirm: opts.confirm,
              limit: 50,
              ...(opts.cursor !== undefined ? { cursor: opts.cursor } : {}),
            }
          : { sources: sourcesRef.current, limit: 50 };
      await runPrivacyDeletionPreviewLoad(gate, client, scopeKey, params, {
        onStart: (append) => {
          if (append) {
            setLoadingMore(true);
          } else {
            setLoading(true);
            setError(null);
            setExpiredNotice(false);
            setOutdatedNotice(false);
            setExecutedDeletionId(null);
          }
        },
        onSuccess: (res, append) => {
          setPreview((prev) =>
            append && prev !== null
              ? {
                  ...res,
                  rows: [...prev.rows, ...res.rows],
                }
              : res,
          );
        },
        onUnauthorized,
        onError: (err) => {
          if (err instanceof WebError && err.code === "handle_expired") {
            setExpiredNotice(true);
            return;
          }
          setError(err instanceof WebError ? `${err.message} (${err.code})` : String(err));
        },
        onFinally: (append) => {
          if (append) {
            setLoadingMore(false);
          } else {
            setLoading(false);
          }
        },
      });
    },
    [client, onUnauthorized, scopeKey],
  );

  useEffect(() => {
    void loadPreview();
    return () => {
      previewGateRef.current?.abort();
    };
  }, [loadPreview]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const hasCountdownTarget = preview !== null || receipt !== null;

  // 1-second local countdown for preview grace estimate and confirmed deletion grace period.
  useEffect(() => {
    if (cancelled || !hasCountdownTarget) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [cancelled, hasCountdownTarget]);

  const handleConfirm = async () => {
    if (preview === null || confirming) return;
    setConfirming(true);
    setError(null);
    setOutdatedNotice(false);
    setExpiredNotice(false);
    setExecutedDeletionId(null);
    try {
      const res = await client.confirmPrivacyDeletion(preview.confirm);
      setReceipt(res);
      onDeletionChanged?.();
    } catch (err: unknown) {
      if (err instanceof WebError && err.status === 401) {
        onUnauthorized(err.login, err.reason);
        return;
      }
      const updatedPreview = extractPreviewOutdated(err);
      if (updatedPreview !== undefined) {
        // Refresh preview with the new `dc_` handle; NEVER auto-resubmit confirmation.
        setPreview(updatedPreview);
        setOutdatedNotice(true);
        return;
      }
      if (err instanceof WebError && err.code === "handle_expired") {
        const executedId = extractHandleExpiredDeletion(err);
        if (executedId !== undefined) {
          setExecutedDeletionId(executedId);
        } else {
          setExpiredNotice(true);
        }
        return;
      }
      setError(err instanceof WebError ? `${err.message} (${err.code})` : String(err));
    } finally {
      setConfirming(false);
    }
  };

  const receiptCountdown =
    receipt !== null ? computeGraceCountdown(receipt.deletion.expires_at, nowMs) : undefined;
  const receiptGraceExpired = receiptCountdown?.expired === true;

  const handleCancelDeletion = async () => {
    if (receipt === null || cancelling || receiptGraceExpired) return;
    setCancelling(true);
    setError(null);
    try {
      await client.resolvePendingItem(receipt.deletion.id, { decision: "cancel" });
      setCancelled(true);
      onDeletionChanged?.();
    } catch (err: unknown) {
      if (err instanceof WebError && err.status === 401) {
        onUnauthorized(err.login, err.reason);
        return;
      }
      const closed = extractItemClosedInfo(err);
      if (closed !== undefined) {
        setError(s.privacyDeleteGraceExpiredBanner);
        return;
      }
      setError(err instanceof WebError ? `${err.message} (${err.code})` : String(err));
    } finally {
      setCancelling(false);
    }
  };

  const handleOpenPendingLink = (e: MouseEvent<HTMLAnchorElement>, itemId: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onClose();
    onOpenPendingItem(itemId);
  };

  const modalNode = (
    <div
      className="wv-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={s.privacyDeleteTitle}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <div className="wv-modal wv-modal-wide">
        <div className="wv-drawer-head">
          <h2>{receipt !== null ? s.privacyDeleteReceiptTitle : s.privacyDeleteTitle}</h2>
          <button type="button" className="wv-btn wv-btn-sm" onClick={onClose}>
            {s.close}
          </button>
        </div>

        {outdatedNotice && (
          <div className="wv-banner wv-banner-warn" role="alert">
            <span>{s.privacyDeleteOutdatedBanner}</span>
          </div>
        )}

        {expiredNotice && (
          <div className="wv-banner wv-banner-warn" role="alert">
            <span>{s.privacyDeleteExpiredBanner}</span>
            <button type="button" className="wv-btn wv-btn-sm" onClick={() => void loadPreview()}>
              {s.privacyDeleteRefreshPreview}
            </button>
          </div>
        )}

        {executedDeletionId !== null && (
          <div className="wv-banner wv-banner-neutral" role="status">
            <span>{s.privacyDeleteExecutedBanner(executedDeletionId)}</span>
            <a
              className="wv-btn wv-btn-sm"
              href={pendingItemPath(executedDeletionId)}
              onClick={(e) => handleOpenPendingLink(e, executedDeletionId)}
            >
              {s.sourceViewPendingItem}
            </a>
          </div>
        )}

        {error !== null && (
          <div className="wv-banner wv-banner-bad" role="alert">
            <span>{error}</span>
          </div>
        )}

        {receipt !== null ? (
          <div className="wv-modal-body">
            <p className="wv-hint-text">{s.privacyDeleteReceiptDesc(receipt.deletion.id)}</p>

            {cancelled ? (
              <div className="wv-banner wv-banner-good" role="status">
                <span>{s.privacyDeleteCancelledBanner}</span>
              </div>
            ) : (
              <div className={`wv-grace-box ${receiptGraceExpired ? "is-expired" : ""}`}>
                <span className="wv-meta-k">{s.pendingDeletionCountdownLabel}</span>
                <div className="wv-grace-countdown num">
                  {receiptCountdown !== undefined
                    ? formatGraceCountdown(receiptCountdown, locale)
                    : "—"}
                </div>
                <div className="wv-grace-deadline num">
                  {s.pendingDeletionAbsoluteDeadline(
                    formatInstantShort(receipt.deletion.expires_at, locale, { includeYear: true }),
                  )}
                </div>
                {receiptGraceExpired && (
                  <div className="wv-filter-error">{s.privacyDeleteGraceExpiredBanner}</div>
                )}
              </div>
            )}

            <div className="wv-modal-actions">
              <a
                className="wv-btn"
                href={pendingItemPath(receipt.deletion.id)}
                onClick={(e) => handleOpenPendingLink(e, receipt.deletion.id)}
              >
                {s.sourceViewPendingItem}
              </a>
              {!cancelled && !receiptGraceExpired && (
                <button
                  type="button"
                  className="wv-btn wv-btn-danger"
                  disabled={cancelling}
                  onClick={() => void handleCancelDeletion()}
                >
                  {cancelling ? s.privacyDeleteCancelling : s.privacyDeleteCancelBtn}
                </button>
              )}
              <button type="button" className="wv-btn wv-btn-primary" onClick={onClose}>
                {s.close}
              </button>
            </div>
          </div>
        ) : loading && preview === null ? (
          <div className="ss-empty-compact">{s.loading}</div>
        ) : preview !== null ? (
          <>
            <PrivacyDeletionPreviewBody
              sources={sources}
              preview={preview}
              locale={locale}
              nowMs={nowMs}
              loadingMoreRows={loadingMore}
              onLoadMoreRows={() =>
                void loadPreview({
                  confirm: preview.confirm,
                  ...(preview.next_cursor !== undefined ? { cursor: preview.next_cursor } : {}),
                })
              }
            />
            <div className="wv-modal-actions">
              <button type="button" className="wv-btn" disabled={confirming} onClick={onClose}>
                {s.close}
              </button>
              <button
                type="button"
                className="wv-btn wv-btn-danger"
                disabled={confirming || expiredNotice}
                onClick={() => void handleConfirm()}
              >
                {confirming ? s.privacyDeleteConfirming : s.privacyDeleteConfirmBtn}
              </button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalNode, document.body) : modalNode;
}
