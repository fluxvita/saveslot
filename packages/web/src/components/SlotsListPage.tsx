// Slots list page (`/` and `/slots`) — read-only overview of slots with counts and table shortcuts.
// Never auto-refreshes; updates only when the user explicitly refreshes.

import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { BrowsingCatalogSlot } from "../browsing-contract.ts";
import { mergeCatalogSlots } from "../catalog-paging.ts";
import { type WebClient, WebError } from "../client.ts";
import { isExecuting, useAskedAt } from "../hooks/useAsked.ts";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { pickDisplayName, shortTableName } from "../labels.ts";
import { ExportDialog } from "./AskDialogs.tsx";
import { AskedList } from "./AskedList.tsx";
import { ChevronRightIcon, RefreshIcon, SlotsIcon } from "./Icons.tsx";

/** Of what is asked for here (../asked.ts). */
const PLACE = "slots";

export function SlotsListPage({
  client,
  locale,
  removed,
  onOpenSlot,
  onOpenTable,
  onOpenPending,
  onUnauthorized,
}: {
  readonly client: WebClient;
  readonly locale: ViewerLocale;
  /** The slot just removed, by its name: said here, with the focus on it. */
  readonly removed: string | undefined;
  readonly onOpenSlot: (slotId: string) => void;
  readonly onOpenTable: (slotId: string, tableId: string) => void;
  readonly onOpenPending: () => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}) {
  const s = getStrings(locale);
  const [slots, setSlots] = useState<BrowsingCatalogSlot[]>([]);
  const [nextCursor, setNextCursor] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSlots = useCallback(
    async (cursor?: string) => {
      const append = cursor !== undefined;
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await client.listSlots({
          counts: true,
          include_profiles: true,
          ...(cursor !== undefined ? { cursor } : {}),
        });
        setSlots((prev) => (append ? mergeCatalogSlots(prev, res.slots) : res.slots));
        setNextCursor(res.next_cursor);
      } catch (err) {
        if (err instanceof WebError && err.status === 401) {
          onUnauthorized(err.login, err.reason);
          return;
        }
        setError(err instanceof WebError ? `${err.message} (${err.code})` : String(err));
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [client, onUnauthorized],
  );

  useEffect(() => {
    void loadSlots();
  }, [loadSlots]);

  const [exporting, setExporting] = useState(false);
  const askedRef = useRef<HTMLHeadingElement>(null);
  const asks = useAskedAt(client, PLACE, { onSettled: () => {}, onUnauthorized });

  const removedRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (removed !== undefined) removedRef.current?.focus();
  }, [removed]);

  return (
    <div className="wv-list-page">
      <div className="wv-list-head">
        <div>
          <h1>{s.slotsHeading}</h1>
          <p className="wv-list-sub">{s.slotsSubtitle}</p>
        </div>
        <div className="wv-detail-actions">
          <button
            type="button"
            className="wv-btn wv-btn-sm"
            disabled={isExecuting(asks, "export")}
            onClick={() => setExporting(true)}
          >
            {s.asked.export}
          </button>
          <button
            type="button"
            className="wv-icon-btn"
            aria-label={s.refreshNow}
            title={s.refreshNow}
            disabled={loading}
            onClick={() => void loadSlots()}
          >
            <RefreshIcon className={loading ? "wv-spin" : undefined} />
          </button>
        </div>
      </div>

      <AskedList client={client} list={asks} firstRef={askedRef} locale={locale} />

      {removed !== undefined && (
        <p ref={removedRef} tabIndex={-1} role="status" className="wv-told">
          {s.slotRemoved(removed)}
        </p>
      )}

      {error !== null && (
        <div className="wv-banner wv-banner-bad" role="alert">
          <span>{error}</span>
          <button type="button" className="wv-btn wv-btn-sm" onClick={() => void loadSlots()}>
            {s.retry}
          </button>
        </div>
      )}

      {loading && slots.length === 0 ? (
        <div className="ss-empty-compact">{s.loading}</div>
      ) : slots.length === 0 && error === null ? (
        <section className="wv-center-stage">
          <h2>{s.slotsEmptyTitle}</h2>
          <p>{s.slotsEmptyDesc}</p>
        </section>
      ) : (
        <>
          <div className="wv-slot-list">
            {slots.map((slot) => {
              const rowCount = slot.counts?.rows;
              const pendingCount = slot.counts?.pending ?? 0;
              return (
                <article key={slot.slot_id} className="wv-slot-card">
                  <div className="wv-slot-card-head">
                    <button
                      type="button"
                      className="wv-slot-open-btn"
                      onClick={() => onOpenSlot(slot.slot_id)}
                    >
                      <span className="wv-artifact-icon" aria-hidden="true">
                        <SlotsIcon />
                      </span>
                      <div className="wv-slot-head-body">
                        <div className="wv-slot-title-row">
                          <h2 className="wv-slot-title">{slot.slot}</h2>
                          <span className="wv-mono-id num">{slot.slot_id}</span>
                        </div>
                        {slot.description !== undefined && slot.description !== "" && (
                          <p className="wv-slot-desc">{slot.description}</p>
                        )}
                      </div>
                      <ChevronRightIcon className="wv-artifact-arrow" />
                    </button>
                  </div>

                  <div className="wv-slot-meta-row">
                    <span className="wv-meta-chip num">
                      {s.slotTablesCount(slot.tables.length)}
                    </span>
                    {rowCount !== undefined && (
                      <span className="wv-meta-chip num">{s.slotRowsCount(rowCount)}</span>
                    )}
                    <span className="wv-meta-chip num">{s.slotSchemaVer(slot.sv)}</span>
                    <span className="wv-meta-chip">{slot.timezone}</span>
                    {pendingCount > 0 && (
                      <button
                        type="button"
                        className="wv-health-pill is-broken wv-health-btn num"
                        onClick={onOpenPending}
                      >
                        <span className="ss-lamp warn" />
                        <span>{s.slotPendingCount(pendingCount)}</span>
                      </button>
                    )}
                  </div>

                  {slot.tables.length > 0 && (
                    <div className="wv-slot-table-pills">
                      {slot.tables.map((t) => {
                        const display = pickDisplayName(
                          t.label,
                          shortTableName(t.table, slot.slot),
                          locale,
                        );
                        return (
                          <button
                            key={t.table_id}
                            type="button"
                            className="wv-table-pill"
                            title={t.table}
                            onClick={() => onOpenTable(slot.slot_id, t.table_id)}
                          >
                            <span
                              className={`ss-lamp ${
                                t.kind === "linked"
                                  ? "unk"
                                  : t.kind === "derived"
                                    ? "wv-lamp-derived"
                                    : "ok"
                              }`}
                            />
                            <span className="wv-table-pill-name">{display}</span>
                            {t.profile !== undefined && (
                              <span className="wv-table-pill-count num">{t.profile.rows}</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </article>
              );
            })}
          </div>

          {nextCursor !== undefined && (
            <div className="wv-load-more">
              <button
                type="button"
                className="wv-btn"
                disabled={loadingMore}
                onClick={() => void loadSlots(nextCursor)}
              >
                {loadingMore ? s.loading : s.loadMore}
              </button>
            </div>
          )}
        </>
      )}
      {exporting && (
        <ExportDialog
          client={client}
          locale={locale}
          place={PLACE}
          onClose={() => setExporting(false)}
          onDone={() => {
            flushSync(() => setExporting(false));
            askedRef.current?.focus();
          }}
          onUnauthorized={onUnauthorized}
        />
      )}
    </div>
  );
}
