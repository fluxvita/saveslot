// Slot detail page (`/slots/{slot_id}`) — lists the slot's tables (with localized display names)
// and associated Artifacts. Read-only; never auto-refreshes; no whole-slot delete or export.

import type { ArtifactHealth, ArtifactSummary } from "@fluxvita/saveslot-contract";
import { useCallback, useEffect, useState } from "react";
import type { BrowsingCatalogSlot } from "../browsing-contract.ts";
import { fetchFullSlot } from "../catalog-paging.ts";
import { type WebClient, WebError } from "../client.ts";
import { formatInstantShort, getStrings, type ViewerLocale } from "../i18n.ts";
import { pickDisplayName, shortTableName } from "../labels.ts";
import { ChevronRightIcon, PageDocIcon, RefreshIcon, TableIcon } from "./Icons.tsx";
import { NotFoundView } from "./NotFoundView.tsx";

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
  onOpenTable,
  onOpenArtifact,
  onOpenPending,
  onUnauthorized,
}: {
  readonly client: WebClient;
  readonly slotId: string;
  readonly locale: ViewerLocale;
  readonly onGoSlots: () => void;
  readonly onOpenTable: (slotId: string, tableId: string) => void;
  readonly onOpenArtifact: (artifactId: string) => void;
  readonly onOpenPending: () => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}) {
  const s = getStrings(locale);
  const [slot, setSlot] = useState<BrowsingCatalogSlot | null>(null);
  const [artifacts, setArtifacts] = useState<ArtifactSummary[]>([]);
  const [artifactsLoading, setArtifactsLoading] = useState(true);
  const [artifactsError, setArtifactsError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadArtifacts = useCallback(async () => {
    setArtifactsLoading(true);
    setArtifactsError(null);
    try {
      const res = await client.listArtifacts({ slot: slotId });
      setArtifacts(res.artifacts);
    } catch (err) {
      if (err instanceof WebError && err.status === 401) {
        onUnauthorized(err.login, err.reason);
        return;
      }
      if (err instanceof WebError && err.status === 404) {
        setArtifacts([]);
        return;
      }
      setArtifactsError(err instanceof WebError ? `${err.message} (${err.code})` : String(err));
    } finally {
      setArtifactsLoading(false);
    }
  }, [client, onUnauthorized, slotId]);

  const loadSlot = useCallback(async () => {
    setLoading(true);
    setNotFound(false);
    setError(null);
    setArtifacts([]);
    setArtifactsError(null);
    try {
      const found = await fetchFullSlot(client, slotId);
      if (found === undefined) {
        setSlot(null);
        setNotFound(true);
        return;
      }
      setSlot(found);
      void loadArtifacts();
    } catch (err) {
      if (err instanceof WebError && err.status === 401) {
        onUnauthorized(err.login, err.reason);
        return;
      }
      if (err instanceof WebError && (err.status === 404 || err.status === 403)) {
        setSlot(null);
        setNotFound(true);
        return;
      }
      setError(err instanceof WebError ? `${err.message} (${err.code})` : String(err));
    } finally {
      setLoading(false);
    }
  }, [client, loadArtifacts, onUnauthorized, slotId]);

  useEffect(() => {
    void loadSlot();
  }, [loadSlot]);

  if (loading && slot === null) {
    return <div className="ss-empty-compact">{s.loading}</div>;
  }

  if (notFound) {
    return <NotFoundView locale={locale} onGoHome={onGoSlots} />;
  }

  if (slot === null) {
    return (
      <div className="wv-banner wv-banner-bad" role="alert">
        <span>{error ?? s.genericErrorTitle}</span>
        <button type="button" className="wv-btn wv-btn-sm" onClick={() => void loadSlot()}>
          {s.retry}
        </button>
      </div>
    );
  }

  const pendingCount = slot.counts?.pending ?? 0;

  return (
    <div className="wv-browsing-page">
      <nav className="wv-breadcrumb" aria-label="Breadcrumb">
        <button type="button" className="wv-crumb-link" onClick={onGoSlots}>
          {s.navSlots}
        </button>
        <span className="wv-crumb-sep" aria-hidden="true">
          /
        </span>
        <span className="wv-crumb-current">{slot.slot}</span>
      </nav>

      <header className="wv-detail-head">
        <div className="wv-detail-title-col">
          <div className="wv-detail-title-row">
            <h1 className="wv-detail-title">{slot.slot}</h1>
            <span className="wv-mono-id num">{slot.slot_id}</span>
            <span className="wv-meta-chip">{s.slotReadOnlyBadge}</span>
          </div>
          {slot.description !== undefined && slot.description !== "" && (
            <p className="wv-browsing-desc">{slot.description}</p>
          )}
        </div>
        <div className="wv-detail-actions">
          <button
            type="button"
            className="wv-icon-btn"
            aria-label={s.refreshNow}
            title={s.refreshNow}
            disabled={loading}
            onClick={() => void loadSlot()}
          >
            <RefreshIcon className={loading ? "wv-spin" : undefined} />
          </button>
        </div>
      </header>

      <div className="wv-slot-meta-row wv-slot-meta-bar">
        <span className="wv-meta-chip num">{s.slotTablesCount(slot.tables.length)}</span>
        {slot.counts !== undefined && (
          <span className="wv-meta-chip num">{s.slotRowsCount(slot.counts.rows)}</span>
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

      {error !== null && (
        <div className="wv-banner wv-banner-bad" role="alert">
          <span>{error}</span>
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
              const showTechName = display !== rawShort;
              return (
                <button
                  key={t.table_id}
                  type="button"
                  className="wv-artifact-card"
                  onClick={() => onOpenTable(slot.slot_id, t.table_id)}
                >
                  <span className="wv-artifact-icon" aria-hidden="true">
                    <TableIcon />
                  </span>
                  <div className="wv-artifact-body">
                    <div className="wv-artifact-card-top">
                      <h3 className="wv-artifact-card-title">{display}</h3>
                      {showTechName && <span className="wv-mono-id">{rawShort}</span>}
                      <span className={`wv-kind-pill is-${t.kind}`}>
                        {tableKindLabel(t.kind, locale)}
                      </span>
                    </div>
                    <div className="wv-artifact-card-meta">
                      {t.description !== "" && <span>{t.description}</span>}
                      {t.profile !== undefined && (
                        <span className="wv-artifact-rev num">
                          {s.slotRowsCount(t.profile.rows)}
                        </span>
                      )}
                      <span className="wv-mono-id num">{t.table_id}</span>
                    </div>
                  </div>
                  <ChevronRightIcon className="wv-artifact-arrow" />
                </button>
              );
            })}
          </div>
        )}
      </section>

      <section className="wv-section-block">
        <div className="wv-section-head">
          <h2>{s.slotArtifactsHeading}</h2>
          {artifactsError === null && !artifactsLoading && (
            <span className="wv-section-count num">{artifacts.length}</span>
          )}
        </div>

        {artifactsError !== null ? (
          <div className="wv-banner wv-banner-bad" role="alert">
            <span>{artifactsError}</span>
            <button type="button" className="wv-btn wv-btn-sm" onClick={() => void loadArtifacts()}>
              {s.retry}
            </button>
          </div>
        ) : artifactsLoading && artifacts.length === 0 ? (
          <div className="ss-empty-compact">{s.loading}</div>
        ) : artifacts.length === 0 ? (
          <div className="ss-empty-compact">{s.slotNoArtifacts}</div>
        ) : (
          <div className="wv-artifact-grid">
            {artifacts.map((a) => (
              <button
                key={a.id}
                type="button"
                className={`wv-artifact-card is-health-${a.health}`}
                onClick={() => onOpenArtifact(a.id)}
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
                    <span>
                      {s.updatedByAt(a.updated_by.name, formatInstantShort(a.updated_at, locale))}
                    </span>
                    <span className="wv-artifact-rev num">{s.revBadge(a.rev)}</span>
                  </div>
                </div>
                <ChevronRightIcon className="wv-artifact-arrow" />
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
