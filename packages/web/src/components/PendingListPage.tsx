// Pending items list page (`/pending`, docs/spec/13-web-viewer/05-browsing.md §1–§2, #639).
// Strictly fetches `summary: true` value-free summaries, never renders field values, and never
// exposes inline resolve buttons. Users open `/pending/{item_id}` to inspect details before acting.

import type { ItemStatus, ItemType, PendingListItem } from "@fluxvita/saveslot-contract";
import { type MouseEvent, useCallback, useEffect, useRef, useState } from "react";
import type { BrowsingCatalogSlot } from "../browsing-contract.ts";
import type { WebClient } from "../client.ts";
import { errorText } from "../error-text.ts";
import { useActivityPoll } from "../hooks/useActivityPoll.ts";
import { useWho } from "../hooks/useWho.ts";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { pickDisplayName, shortTableName } from "../labels.ts";
import { mergePendingListItems, runPendingListLoad } from "../pending-helpers.ts";
import { RequestGate } from "../request-gate.ts";
import { pendingItemPath } from "../routes.ts";
import { ActivityBanner } from "./ActivityBanner.tsx";
import { ChevronRightIcon, RefreshIcon } from "./Icons.tsx";
import { InstantText } from "./Zones.tsx";

const ITEM_TYPE_OPTIONS: readonly ItemType[] = [
  "awaiting_confirmation",
  "conflict",
  "flagged",
  "schema_change",
  "deletion",
];

const STATUS_OPTIONS: readonly (ItemStatus | "all")[] = ["open", "resolved", "superseded", "all"];

function renderSummaryText(item: PendingListItem, locale: ViewerLocale): string | undefined {
  const s = getStrings(locale);
  const summary = item.summary;
  if (summary === undefined) return undefined;
  if (summary.fields !== undefined) {
    return summary.fields.length === 0
      ? s.pendingSummaryWholeRow
      : s.pendingSummaryFields(summary.fields);
  }
  if (summary.changes !== undefined) {
    return s.pendingSummaryChanges(summary.changes);
  }
  if (summary.totals !== undefined) {
    return s.pendingSummaryDeletion(
      summary.totals.sources,
      summary.totals.rows,
      summary.totals.derived,
    );
  }
  return undefined;
}

function statusPillClass(status: ItemStatus): string {
  if (status === "open") return "wv-mark-chip is-warn";
  if (status === "resolved") return "wv-mark-chip is-good";
  return "wv-mark-chip is-neutral";
}

/**
 * Pure presentational row for one item in `/pending`.
 * Displays value-free summary metadata only and links to `/pending/{item_id}` (no resolve actions).
 */
export function PendingListRow({
  item,
  slots = [],
  locale,
  onOpenItem,
}: {
  readonly item: PendingListItem;
  /** For the names a reader knows the tables by. */
  readonly slots?: readonly BrowsingCatalogSlot[];
  readonly locale: ViewerLocale;
  readonly onOpenItem: (itemId: string) => void;
}) {
  const s = getStrings(locale);
  const who = useWho(locale);
  const summaryText = renderSummaryText(item, locale);
  const href = pendingItemPath(item.id);
  const name = item.target?.table;
  const table = slots
    .find((x) => x.slot === item.slot)
    ?.tables.find((x) => `${item.slot}.${x.table}` === name);
  const place =
    name === undefined
      ? item.slot
      : `${item.slot} / ${pickDisplayName(table?.label, shortTableName(name), locale)}`;

  const handleClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onOpenItem(item.id);
  };

  return (
    <a className="wv-pending-row" href={href} onClick={handleClick}>
      <div className="wv-pending-row-main">
        <div className="wv-pending-row-head">
          <span className="wv-pending-title">{s.pendingTypeLabels[item.type]}</span>
          {item.status !== "open" && (
            <span className={statusPillClass(item.status)}>
              {s.pendingStatusLabels[item.status]}
            </span>
          )}
          {item.blocked === true && (
            <span className="wv-mark-chip is-bad">{s.pendingBadgeBlocked}</span>
          )}
          {item.overdue === true && (
            <span className="wv-mark-chip is-bad">{s.pendingBadgeOverdue}</span>
          )}
        </div>

        {summaryText !== undefined && (
          <div className="wv-pending-summary" title={item.summary?.fields?.join(", ")}>
            {summaryText}
          </div>
        )}

        <div className="wv-pending-meta num">
          <span>{place}</span>
          <span>
            {who(item.opened_by)} · <InstantText at={item.opened_at} locale={locale} />
          </span>
        </div>
      </div>

      <div className="wv-pending-row-aside">
        <span>{s.pendingOpenDetail}</span>
        <ChevronRightIcon />
      </div>
    </a>
  );
}

export function PendingListPage({
  client,
  locale,
  onOpenItem,
  onPendingCountChange,
  onUnauthorized,
}: {
  readonly client: WebClient;
  readonly locale: ViewerLocale;
  readonly onOpenItem: (itemId: string) => void;
  readonly onPendingCountChange?: ((openTotal: number) => void) | undefined;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}) {
  const s = getStrings(locale);
  const [status, setStatus] = useState<ItemStatus | "all">("open");
  const [typeFilter, setTypeFilter] = useState<ItemType | "">("");
  const [slotFilter, setSlotFilter] = useState<string>("");
  const [slots, setSlots] = useState<BrowsingCatalogSlot[]>([]);
  const [items, setItems] = useState<PendingListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const listGateRef = useRef<RequestGate | null>(null);
  if (listGateRef.current === null) listGateRef.current = new RequestGate();

  useEffect(() => {
    const controller = new AbortController();
    void client
      .listSlots({ limit: 100, signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted) setSlots(res.slots);
      })
      .catch(() => {
        // Non-fatal: slot filter remains usable even if catalog list is unavailable.
      });
    return () => controller.abort();
  }, [client]);

  const loadPage = useCallback(
    async (cursor?: string) => {
      const gate = listGateRef.current;
      if (gate === null) return;
      await runPendingListLoad(
        gate,
        client,
        {
          status,
          type: typeFilter === "" ? undefined : typeFilter,
          slot: slotFilter === "" ? undefined : slotFilter,
          cursor,
          limit: 20,
        },
        {
          onStart: (append) => {
            if (append) {
              setLoadingMore(true);
            } else {
              setLoading(true);
              setError(null);
            }
          },
          onSuccess: (res) => {
            setItems((prev) =>
              res.append ? mergePendingListItems(prev, res.items) : [...res.items],
            );
            setTotal(res.total);
            setNextCursor(res.nextCursor);
            if (status === "open" && typeFilter === "" && slotFilter === "") {
              onPendingCountChange?.(res.total);
            }
          },
          onUnauthorized,
          onError: setError,
          onFinally: (append) => {
            if (append) {
              setLoadingMore(false);
            } else {
              setLoading(false);
            }
          },
        },
      );
    },
    [client, onPendingCountChange, onUnauthorized, slotFilter, status, typeFilter],
  );

  useEffect(() => {
    void loadPage();
    return () => {
      listGateRef.current?.abort();
    };
  }, [loadPage]);

  const selectedSlotObj = slots.find((sl) => sl.slot === slotFilter || sl.slot_id === slotFilter);
  const activity = useActivityPoll({
    client,
    slot: slotFilter === "" ? undefined : slotFilter,
    slotId: selectedSlotObj?.slot_id,
    enabled: !loading,
    onUnauthorized,
  });

  const handleManualRefresh = () => {
    activity.dismissAndAcknowledge();
    void loadPage();
  };

  return (
    <div className="wv-list-page">
      <div className="wv-list-head">
        <div>
          <h1>{s.pendingHeading}</h1>
          <p className="wv-list-sub">{s.pendingSubtitle}</p>
        </div>
        <button
          type="button"
          className="wv-btn wv-btn-sm"
          disabled={loading}
          onClick={handleManualRefresh}
        >
          <RefreshIcon />
          <span>{s.activityRefreshBtn}</span>
        </button>
      </div>

      <ActivityBanner
        hasUpdates={activity.hasUpdates}
        restored={activity.restored}
        locale={locale}
        refreshing={loading}
        onRefresh={handleManualRefresh}
      />

      <div className="wv-pending-filters">
        <label className="wv-field wv-pending-filter-field">
          <span>{s.pendingStatusFilterLabel}</span>
          <select
            className="wv-select"
            value={status}
            onChange={(e) => setStatus(e.target.value as ItemStatus | "all")}
          >
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {opt === "all" ? s.pendingStatusAll : s.pendingStatusLabels[opt]}
              </option>
            ))}
          </select>
        </label>

        <label className="wv-field wv-pending-filter-field">
          <span>{s.pendingTypeFilterLabel}</span>
          <select
            className="wv-select"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as ItemType | "")}
          >
            <option value="">{s.pendingAllTypes}</option>
            {ITEM_TYPE_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {s.pendingTypeLabels[opt]}
              </option>
            ))}
          </select>
        </label>

        {slots.length > 0 && (
          <label className="wv-field wv-pending-filter-field">
            <span>{s.pendingSlotFilterLabel}</span>
            <select
              className="wv-select"
              value={slotFilter}
              onChange={(e) => setSlotFilter(e.target.value)}
            >
              <option value="">{s.allSlots}</option>
              {slots.map((sl) => (
                <option key={sl.slot_id} value={sl.slot}>
                  {sl.slot}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {error !== null && (
        <div className="wv-banner wv-banner-bad" role="alert">
          <span>{errorText(error, locale)}</span>
          <button type="button" className="wv-btn wv-btn-sm" onClick={() => void loadPage()}>
            {s.retry}
          </button>
        </div>
      )}

      {loading && items.length === 0 ? (
        <div className="ss-empty-compact">{s.loading}</div>
      ) : items.length === 0 ? (
        <section className="wv-center-stage">
          <h2>{s.pendingEmptyTitle}</h2>
          <p>{s.pendingEmptyDesc}</p>
        </section>
      ) : (
        <>
          <p className="wv-list-count num">{s.browse.totalItems(total)}</p>
          <div className="wv-pending-list">
            {items.map((item) => (
              <PendingListRow
                key={item.id}
                item={item}
                slots={slots}
                locale={locale}
                onOpenItem={onOpenItem}
              />
            ))}
          </div>
          {nextCursor !== undefined && (
            <div className="wv-load-more">
              <button
                type="button"
                className="wv-btn"
                disabled={loadingMore}
                onClick={() => void loadPage(nextCursor)}
              >
                {loadingMore ? s.loading : s.loadMore}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
