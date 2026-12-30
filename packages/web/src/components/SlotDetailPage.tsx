// Slot detail page (`/slots/{slot_id}`) — lists the slot's tables (with localized display names)
// and associated Artifacts. Never auto-refreshes; an empty slot can be removed, a change
// of its policy asked for, and there is no whole-slot delete.

import type { ArtifactHealth, ArtifactSummary } from "@fluxvita/saveslot-contract";
import { useCallback, useEffect, useRef, useState } from "react";
import type { BrowsingCatalogSlot } from "../browsing-contract.ts";
import type { WebClient } from "../client.ts";
import {
  mergeArtifactSummaries,
  runSlotArtifactsLoad,
  runSlotDetailLoad,
} from "../detail-loaders.ts";
import { errorText } from "../error-text.ts";
import { useActivityPoll } from "../hooks/useActivityPoll.ts";
import { useWho } from "../hooks/useWho.ts";
import { formatInstantFull, formatInstantShort, getStrings, type ViewerLocale } from "../i18n.ts";
import { pickDisplayName, shortTableName, slotRowsText } from "../labels.ts";
import { RequestGate } from "../request-gate.ts";
import { artifactPath, slotsPath, tablePath } from "../routes.ts";
import { useViewerTitle } from "../viewer-title.ts";
import { ActionDialog } from "./ActionDialog.tsx";
import { ActivityBanner } from "./ActivityBanner.tsx";
import { Breadcrumb } from "./Breadcrumb.tsx";
import { ChevronRightIcon, PageDocIcon, RefreshIcon, TableIcon } from "./Icons.tsx";
import { NotFoundView } from "./NotFoundView.tsx";
import { PageLink } from "./PageLink.tsx";
import { PolicySection } from "./PolicySection.tsx";
import { ZoneNote } from "./Zones.tsx";

function tableKindLabel(kind: "base" | "derived" | "linked", locale: ViewerLocale): string {
  const s = getStrings(locale);
  if (kind === "derived") return s.tableKindDerived;
  if (kind === "linked") return s.tableKindLinked;
  return s.tableKindBase;
}

function healthLabel(health: ArtifactHealth, locale: ViewerLocale): string {
  const s = getStrings(locale);
  if (health === "ok") return s.healthOk;
  if (health === "broken") return s.healthBroken;
  return s.healthSourceRemoved;
}

function healthLampClass(health: ArtifactHealth): string {
  if (health === "ok") return "ok";
  if (health === "broken") return "warn";
  return "bad";
}

export function SlotDetailPage({
  client,
  slotId,
  locale,
  onGoSlots,
  onRemoved,
  onOpenTable,
  onOpenArtifact,
  onOpenPending,
  onUnauthorized,
}: {
  readonly client: WebClient;
  readonly slotId: string;
  readonly locale: ViewerLocale;
  readonly onGoSlots: () => void;
  /** The slot, by its name, was removed. */
  readonly onRemoved: (name: string) => void;
  readonly onOpenTable: (slotId: string, tableId: string) => void;
  readonly onOpenArtifact: (artifactId: string) => void;
  readonly onOpenPending: () => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}) {
  const s = getStrings(locale);
  const who = useWho(locale);
  const [slot, setSlot] = useState<BrowsingCatalogSlot | null>(null);
  const [artifacts, setArtifacts] = useState<ArtifactSummary[]>([]);
  const [artifactsNextCursor, setArtifactsNextCursor] = useState<string | undefined>(undefined);
  const [artifactsTotal, setArtifactsTotal] = useState<number | undefined>(undefined);
  const [artifactsLoading, setArtifactsLoading] = useState(true);
  const [artifactsLoadingMore, setArtifactsLoadingMore] = useState(false);
  const [artifactsError, setArtifactsError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const slotGateRef = useRef<RequestGate | null>(null);
  const artifactsGateRef = useRef<RequestGate | null>(null);
  if (slotGateRef.current === null) slotGateRef.current = new RequestGate();
  if (artifactsGateRef.current === null) artifactsGateRef.current = new RequestGate();

  const loadArtifacts = useCallback(
    async (cursor?: string) => {
      const gate = artifactsGateRef.current;
      if (gate === null) return;
      await runSlotArtifactsLoad(
        gate,
        client,
        slotId,
        { cursor },
        {
          onStart: (append) => {
            if (append) setArtifactsLoadingMore(true);
            else setArtifactsLoading(true);
            setArtifactsError(null);
          },
          onSuccess: ({ artifacts: page, nextCursor, total, append }) => {
            setArtifacts((prev) => (append ? mergeArtifactSummaries(prev, page) : [...page]));
            setArtifactsNextCursor(nextCursor);
            setArtifactsTotal(total);
          },
          onEmpty: () => {
            setArtifacts([]);
            setArtifactsNextCursor(undefined);
            setArtifactsTotal(0);
          },
          onUnauthorized,
          onError: setArtifactsError,
          onFinally: (append) => {
            if (append) setArtifactsLoadingMore(false);
            else setArtifactsLoading(false);
          },
        },
      );
    },
    [client, onUnauthorized, slotId],
  );

  const loadSlot = useCallback(async () => {
    const gate = slotGateRef.current;
    if (gate === null) return;
    artifactsGateRef.current?.abort();
    await runSlotDetailLoad(gate, client, slotId, {
      onStart: () => {
        setLoading(true);
        setNotFound(false);
        setError(null);
        setArtifacts([]);
        setArtifactsNextCursor(undefined);
        setArtifactsTotal(undefined);
        setArtifactsError(null);
        setArtifactsLoading(true);
        setArtifactsLoadingMore(false);
      },
      onSuccess: (found) => {
        setSlot(found);
        void loadArtifacts();
      },
      onNotFound: () => {
        setSlot(null);
        setNotFound(true);
      },
      onUnauthorized,
      onError: setError,
      onFinally: () => {
        setLoading(false);
      },
    });
  }, [client, loadArtifacts, onUnauthorized, slotId]);

  useEffect(() => {
    const slotGate = slotGateRef.current;
    const artifactsGate = artifactsGateRef.current;
    slotGate?.setScope(slotId);
    artifactsGate?.setScope(slotId);
    setSlot(null);
    void loadSlot();
    return () => {
      slotGate?.abort();
      artifactsGate?.abort();
    };
  }, [loadSlot, slotId]);

  const activity = useActivityPoll({
    client,
    slot: slot?.slot,
    slotId: slot?.slot_id,
    enabled: slot !== null && !notFound,
    onUnauthorized,
  });

  const handleManualRefresh = () => {
    activity.dismissAndAcknowledge();
    void loadSlot();
  };

  useViewerTitle(
    locale,
    notFound ? s.notFoundTitle : slot?.slot || (loading ? s.loading : s.genericErrorTitle),
  );
  if (loading && slot === null) {
    return <div className="ss-empty-compact">{s.loading}</div>;
  }

  if (notFound) {
    return <NotFoundView locale={locale} onGoHome={onGoSlots} />;
  }

  if (slot === null) {
    return (
      <div className="wv-banner wv-banner-bad" role="alert">
        <span>{error === null ? s.genericErrorTitle : errorText(error, locale)}</span>
        <button type="button" className="wv-btn wv-btn-sm" onClick={() => void loadSlot()}>
          {s.retry}
        </button>
      </div>
    );
  }

  const pendingCount = slot.counts?.pending ?? 0;
  const rowsText = slotRowsText(slot, locale);

  return (
    <div className="wv-browsing-page">
      <Breadcrumb
        above={[{ label: s.navSlots, href: slotsPath(), onOpen: onGoSlots }]}
        locale={locale}
      />

      <header className="wv-detail-head">
        <div className="wv-detail-title-col">
          <div className="wv-detail-title-row">
            <h1 className="wv-detail-title">{slot.slot}</h1>
          </div>
          {slot.description !== undefined && slot.description !== "" && (
            <p className="wv-browsing-desc">{slot.description}</p>
          )}
        </div>
        <div className="wv-detail-actions">
          {/* Rows or open items now: not empty for certain. Neither: the service judges by the log. */}
          {slot.counts?.rows === 0 && slot.counts.pending === 0 && (
            <button
              type="button"
              className="wv-btn wv-btn-sm wv-btn-danger"
              onClick={() => setRemoving(true)}
            >
              {s.slotRemove}
            </button>
          )}
          <button
            type="button"
            className="wv-icon-btn"
            aria-label={s.refreshNow}
            title={s.refreshNow}
            disabled={loading}
            onClick={handleManualRefresh}
          >
            <RefreshIcon className={loading ? "wv-spin" : undefined} />
          </button>
        </div>
      </header>

      <ActivityBanner
        hasUpdates={activity.hasUpdates}
        restored={activity.restored}
        locale={locale}
        refreshing={loading}
        onRefresh={handleManualRefresh}
      />

      <ZoneNote timeZone={slot.timezone} locale={locale} />

      {pendingCount > 0 && (
        <div className="wv-slot-meta-row">
          <button
            type="button"
            className="wv-health-pill is-broken wv-health-btn num"
            onClick={onOpenPending}
          >
            <span className="ss-lamp warn" />
            <span>{s.slotPendingCount(pendingCount)}</span>
          </button>
        </div>
      )}

      {error !== null && (
        <div className="wv-banner wv-banner-bad" role="alert">
          <span>{errorText(error, locale)}</span>
          <button type="button" className="wv-btn wv-btn-sm" onClick={() => void loadSlot()}>
            {s.retry}
          </button>
        </div>
      )}

      <section className="wv-section-block">
        <div className="wv-section-head">
          <h2>{s.slotTablesHeading}</h2>
          <span className="wv-section-count num">{slot.tables.length}</span>
        </div>

        {slot.tables.length === 0 ? (
          <div className="ss-empty-compact">{s.slotNoTables}</div>
        ) : (
          <div className="wv-artifact-grid">
            {slot.tables.map((t) => {
              const rawShort = shortTableName(t.table, slot.slot);
              const display = pickDisplayName(t.label, rawShort, locale);
              return (
                <PageLink
                  key={t.table_id}
                  className="wv-artifact-card"
                  href={tablePath(slot.slot_id, t.table_id)}
                  onOpen={() => onOpenTable(slot.slot_id, t.table_id)}
                >
                  <span className="wv-artifact-icon" aria-hidden="true">
                    <TableIcon />
                  </span>
                  <div className="wv-artifact-body">
                    <div className="wv-artifact-card-top">
                      <h3 className="wv-artifact-card-title">{display}</h3>
                      {t.kind !== "base" && (
                        <span className={`wv-kind-pill is-${t.kind}`}>
                          {tableKindLabel(t.kind, locale)}
                        </span>
                      )}
                    </div>
                    <div className="wv-artifact-card-meta">
                      {t.description !== "" && <span>{t.description}</span>}
                      {t.profile !== undefined && (
                        <span className="wv-artifact-rev num">
                          {s.slotRowsCount(t.profile.rows)}
                        </span>
                      )}
                    </div>
                  </div>
                  <ChevronRightIcon className="wv-artifact-arrow" />
                </PageLink>
              );
            })}
          </div>
        )}
      </section>

      <section className="wv-section-block">
        <div className="wv-section-head">
          <h2>{s.slotArtifactsHeading}</h2>
          {artifactsError === null && !artifactsLoading && (
            <span className="wv-section-count num">{artifactsTotal ?? artifacts.length}</span>
          )}
        </div>

        {artifactsError !== null && (
          <div className="wv-banner wv-banner-bad" role="alert">
            <span>{errorText(artifactsError, locale)}</span>
            <button
              type="button"
              className="wv-btn wv-btn-sm"
              onClick={() =>
                void loadArtifacts(artifacts.length > 0 ? artifactsNextCursor : undefined)
              }
            >
              {s.retry}
            </button>
          </div>
        )}

        {artifactsLoading && artifacts.length === 0 ? (
          <div className="ss-empty-compact">{s.loading}</div>
        ) : artifacts.length === 0 && artifactsError === null ? (
          <div className="ss-empty-compact">{s.slotNoArtifacts}</div>
        ) : artifacts.length > 0 ? (
          <>
            <div className="wv-artifact-grid">
              {artifacts.map((a) => (
                <PageLink
                  key={a.id}
                  className={`wv-artifact-card is-health-${a.health}`}
                  href={artifactPath(a.id)}
                  onOpen={() => onOpenArtifact(a.id)}
                >
                  <span className="wv-artifact-icon" aria-hidden="true">
                    <PageDocIcon />
                  </span>
                  <div className="wv-artifact-body">
                    <div className="wv-artifact-card-top">
                      <h3 className="wv-artifact-card-title">{a.title}</h3>
                      {a.health !== "ok" && (
                        <span className={`wv-health-pill is-${a.health}`}>
                          <span className={`ss-lamp ${healthLampClass(a.health)}`} />
                          <span>{healthLabel(a.health, locale)}</span>
                        </span>
                      )}
                    </div>
                    <div className="wv-artifact-card-meta">
                      <span title={formatInstantFull(a.updated_at, locale)}>
                        {s.updatedByAt(who(a.updated_by), formatInstantShort(a.updated_at, locale))}
                      </span>
                    </div>
                  </div>
                  <ChevronRightIcon className="wv-artifact-arrow" />
                </PageLink>
              ))}
            </div>

            {artifactsNextCursor !== undefined && (
              <div className="wv-load-more">
                <button
                  type="button"
                  className="wv-btn"
                  disabled={artifactsLoadingMore}
                  onClick={() => void loadArtifacts(artifactsNextCursor)}
                >
                  {artifactsLoadingMore ? s.loading : s.loadMore}
                </button>
              </div>
            )}
          </>
        ) : null}
      </section>

      <PolicySection
        client={client}
        slotId={slot.slot_id}
        reload={slot}
        locale={locale}
        onUnauthorized={onUnauthorized}
      />

      <details className="wv-technical">
        <summary>{s.browse.technical}</summary>
        <dl className="wv-kv-table">
          <dt>{s.browse.slotId}</dt>
          <dd className="wv-mono-text num">{slot.slot_id}</dd>
          <dt>{s.browse.tableVersion}</dt>
          <dd className="num">{slot.sv}</dd>
          <dt>{s.browse.tableZone}</dt>
          <dd>{slot.timezone}</dd>
          {rowsText !== undefined && (
            <>
              <dt>{s.browse.amount}</dt>
              <dd className="num">{rowsText}</dd>
            </>
          )}
        </dl>
      </details>

      {removing && (
        <ActionDialog
          title={s.slotRemove}
          confirm={s.slotRemove}
          danger
          run={async () => {
            await client.removeSlot(slot.slot_id);
            onRemoved(slot.slot);
          }}
          refusal={(e) => (e.reason === "slot_not_empty" ? s.slotRemoveNotEmpty : undefined)}
          locale={locale}
          onClose={() => setRemoving(false)}
          onUnauthorized={onUnauthorized}
        >
          <p className="wv-hint-text">{s.slotRemoveAsk(slot.slot)}</p>
          <p className="wv-hint-text">{s.slotRemoveConnections}</p>
          {artifactsTotal !== 0 && <p className="wv-hint-text">{s.slotRemoveArtifacts}</p>}
        </ActionDialog>
      )}
    </div>
  );
}
