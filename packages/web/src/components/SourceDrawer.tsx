// Slide-over Source detail drawer (`GET /web/sources/{source_id}`, #639).
// Respects the 50-item cap on `produced` and shows `produced_total` when truncated.
// Plain text only (zero HTML injection); withholds text/file/produced when deletion state is set.

import type { SourcesGetResult } from "@fluxvita/saveslot-contract";
import { type MouseEvent, useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { type WebClient, WebError } from "../client.ts";
import { useWho } from "../hooks/useWho.ts";
import { formatInstantShort, getStrings, type ViewerLocale } from "../i18n.ts";
import { formatTargetLabel } from "../record-format.ts";
import { pendingItemPath } from "../routes.ts";
import { Overlay } from "./Overlay.tsx";
import { PrivacyDeletionModal } from "./PrivacyDeletionModal.tsx";
import { deadlineText, InstantText } from "./Zones.tsx";

export function SourceDrawer({
  client,
  sourceId,
  locale,
  onClose,
  timeZone,
  onOpenPendingItem,
  onPendingMutated,
  onUnauthorized,
}: {
  readonly client: WebClient;
  readonly sourceId: string;
  readonly locale: ViewerLocale;
  /** The time zone of the slot it was opened from. */
  readonly timeZone: string | undefined;
  readonly onClose: () => void;
  readonly onOpenPendingItem: (itemId: string) => void;
  readonly onPendingMutated?: (() => void) | undefined;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}) {
  const s = getStrings(locale);
  const who = useWho(locale);
  const [source, setSource] = useState<SourcesGetResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deletionModalOpen, setDeletionModalOpen] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  const reloadSource = useCallback(() => {
    setReloadTick((n) => n + 1);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadTick triggers a fresh source load after privacy deletion/cancel.
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setNotFound(false);
    setError(null);
    void client
      .getSource(sourceId, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setSource(res);
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (err instanceof WebError && err.status === 401) {
          onUnauthorized(err.login, err.reason);
          return;
        }
        if (err instanceof WebError && err.status === 404) {
          setNotFound(true);
          return;
        }
        setError(err instanceof WebError ? `${err.message} (${err.code})` : String(err));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [client, onUnauthorized, reloadTick, sourceId]);

  const handlePendingClick = (e: MouseEvent<HTMLAnchorElement>, itemId: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onOpenPendingItem(itemId);
  };

  const produced = source?.produced ?? [];
  const producedTotal = source?.produced_total ?? produced.length;
  const isTruncated = producedTotal > produced.length;

  const deletionSources = useMemo(
    () => (source !== null ? ([source.id] as const) : ([] as const)),
    [source],
  );

  const drawerNode = (
    <Overlay label={s.sourceDrawerTitle} onEscape={onClose} onBackdrop={onClose}>
      <div className="wv-drawer">
        <header className="wv-drawer-head">
          <div>
            <h2>{s.sourceDrawerTitle}</h2>
            <div className="wv-mono-sub num">{sourceId}</div>
          </div>
          <button type="button" className="wv-btn wv-btn-sm" onClick={onClose}>
            {s.close}
          </button>
        </header>

        <div className="wv-drawer-body">
          {loading && <div className="ss-empty-compact">{s.loading}</div>}
          {!loading && notFound && <p className="wv-hint-text">{s.sourceNotFound}</p>}
          {!loading && error !== null && (
            <div className="wv-banner wv-banner-bad" role="alert">
              <span>{error}</span>
            </div>
          )}

          {!loading && source !== null && (
            <>
              <div className="wv-schema-meta-grid">
                <div className="wv-meta-kv">
                  <span className="wv-meta-k">{s.sourceKindLabel}</span>
                  <span className="wv-meta-v wv-mono-text">{source.kind}</span>
                </div>
                <div className="wv-meta-kv">
                  <span className="wv-meta-k">{s.sourceLevelLabel}</span>
                  <span className="wv-meta-v wv-mono-text">{source.level}</span>
                </div>
                <div className="wv-meta-kv">
                  <span className="wv-meta-k">{s.sourceActor}</span>
                  <span className="wv-meta-v">{who(source.actor)}</span>
                </div>
                <div className="wv-meta-kv">
                  <span className="wv-meta-k">{s.sourceRecordedAt}</span>
                  <span className="wv-meta-v num">
                    <InstantText at={source.recorded_at} locale={locale} />
                  </span>
                </div>
                {source.stated_at !== undefined && (
                  <div className="wv-meta-kv">
                    <span className="wv-meta-k">{s.sourceStatedAt}</span>
                    <span className="wv-meta-v num">
                      <InstantText at={source.stated_at} locale={locale} />
                    </span>
                  </div>
                )}
                {source.correction === true && (
                  <span className="wv-mark-chip is-neutral">{s.sourceCorrectionBadge}</span>
                )}
              </div>

              {source.deletion !== undefined && (
                <div
                  className={`wv-banner ${source.deletion.state === "pending" ? "wv-banner-warn" : "wv-banner-bad"}`}
                  role="status"
                >
                  <span>
                    {source.deletion.state === "pending"
                      ? source.deletion.overdue === true
                        ? s.sourceDeletionOverdue(
                            deadlineText(source.deletion.expires_at, locale, timeZone),
                          )
                        : source.deletion.uncancellable !== undefined
                          ? s.sourceDeletionUncancellable(
                              deadlineText(source.deletion.expires_at, locale, timeZone),
                            )
                          : s.sourceDeletionPending(
                              deadlineText(
                                source.deletion.cancellable_until ?? source.deletion.expires_at,
                                locale,
                                timeZone,
                              ),
                            )
                      : s.sourceDeletionRemoved(
                          formatInstantShort(source.deletion.at, locale, { includeYear: true }),
                          source.deletion.reason,
                        )}
                  </span>
                  {source.deletion.state === "pending" && (
                    <a
                      className="wv-btn wv-btn-sm"
                      href={pendingItemPath(source.deletion.item)}
                      onClick={(e) => {
                        if (source.deletion?.state === "pending") {
                          handlePendingClick(e, source.deletion.item);
                        }
                      }}
                    >
                      {s.sourceViewPendingItem}
                    </a>
                  )}
                </div>
              )}

              {source.deletion === undefined && source.text !== undefined && (
                <section className="wv-source-section">
                  <h3>{s.sourceTextHeading}</h3>
                  <pre className="wv-rule-sql">{source.text}</pre>
                </section>
              )}

              {source.deletion === undefined && source.file !== undefined && (
                <section className="wv-source-section">
                  <h3>{s.sourceFileHeading}</h3>
                  <div className="wv-rev-item">
                    <div className="wv-field-display">{source.file.name}</div>
                    <div className="wv-rev-meta num">
                      {source.file.mime} · {s.sourceFileSize(source.file.size)}
                    </div>
                    <div className="wv-mono-sub num">
                      {s.sourceFileSha256}: {source.file.sha256}
                    </div>
                    {source.file.origin !== undefined && (
                      <div className="wv-rev-meta">
                        {s.sourceFileOrigin}: {source.file.origin}
                      </div>
                    )}
                    {source.file.excerpt !== undefined && (
                      <div className="wv-source-excerpt">
                        <span className="wv-meta-k">{s.sourceFileExcerpt}: </span>
                        <span>{source.file.excerpt}</span>
                      </div>
                    )}
                  </div>
                </section>
              )}

              {source.deletion === undefined && (
                <section className="wv-source-section">
                  <div className="wv-section-head">
                    <h3>{s.sourceProducedHeading}</h3>
                    <span className="wv-section-count num">{producedTotal}</span>
                  </div>
                  {isTruncated && (
                    <div className="wv-banner wv-banner-neutral" role="status">
                      <span>{s.sourceProducedTruncated(produced.length, producedTotal)}</span>
                    </div>
                  )}
                  {produced.length === 0 ? (
                    <p className="wv-hint-text">{s.sourceNoProduced}</p>
                  ) : (
                    <div className="wv-produced-list">
                      {produced.map((entry) => (
                        <div
                          key={`${entry.target.table}-${formatTargetLabel(entry.target, locale)}-${entry.seq}-${entry.role}-${entry.fields.join(",")}`}
                          className="wv-rev-item"
                        >
                          <div className="wv-rev-top">
                            <span className="wv-mono-text num">
                              {entry.target.table} · {formatTargetLabel(entry.target, locale)}
                            </span>
                            <span className="wv-meta-chip num">
                              #{entry.seq} · {s.sourceProducedRole(entry.role)}
                            </span>
                          </div>
                          {entry.fields.length > 0 && (
                            <div className="wv-rev-meta wv-mono-text">
                              {entry.fields.join(", ")}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}
              {source.deletion === undefined && (
                <div className="wv-source-drawer-actions">
                  <button
                    type="button"
                    className="wv-btn wv-btn-sm wv-btn-danger"
                    onClick={() => setDeletionModalOpen(true)}
                  >
                    {s.sourceDeleteAction}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {deletionModalOpen && source !== null && (
        <PrivacyDeletionModal
          client={client}
          sources={deletionSources}
          locale={locale}
          timeZone={timeZone}
          onClose={() => setDeletionModalOpen(false)}
          onOpenPendingItem={(id) => {
            setDeletionModalOpen(false);
            onClose();
            onOpenPendingItem(id);
          }}
          onDeletionChanged={() => {
            reloadSource();
            onPendingMutated?.();
          }}
          onUnauthorized={onUnauthorized}
        />
      )}
    </Overlay>
  );

  return typeof document !== "undefined" ? createPortal(drawerNode, document.body) : drawerNode;
}
