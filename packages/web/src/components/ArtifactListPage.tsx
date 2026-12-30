// Artifact list page (`/`) — calm editorial index (Editorial) or soft consumer cards (Copilot).

import type { ArtifactHealth, ArtifactSummary } from "@fluxvita/saveslot-contract";
import { useCallback, useEffect, useMemo, useState } from "react";
import { type WebClient, WebError } from "../client.ts";
import { useWho } from "../hooks/useWho.ts";
import { formatInstantFull, formatInstantShort, getStrings, type ViewerLocale } from "../i18n.ts";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  PageDocIcon,
  RefreshIcon,
  SearchIcon,
} from "./Icons.tsx";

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

function formatSlotShort(slot: string, index: number, locale: ViewerLocale): string {
  const s = getStrings(locale);
  const tail = slot.length > 4 ? slot.slice(-4) : slot;
  return s.slotShort(index + 1, tail);
}

export function ArtifactListPage({
  client,
  locale,
  onOpenArtifact,
  onOpenShared,
  onUnauthorized,
}: {
  readonly client: WebClient;
  readonly locale: ViewerLocale;
  readonly onOpenArtifact: (id: string) => void;
  /** To what others share with this account; none in local mode, which has no sharing. */
  readonly onOpenShared: (() => void) | undefined;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}) {
  const s = getStrings(locale);
  const who = useWho(locale);
  const [artifacts, setArtifacts] = useState<ArtifactSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [selectedSlot, setSelectedSlot] = useState<string>("all");
  const [knownSlots, setKnownSlots] = useState<Array<{ id: string; name?: string }>>([]);

  const loadList = useCallback(
    async (opts?: { cursor?: string; slot?: string }) => {
      const cursor = opts?.cursor;
      const slot = opts?.slot ?? selectedSlot;
      const append = cursor !== undefined;
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await client.listArtifacts({
          ...(slot !== "all" ? { slot } : {}),
          ...(cursor !== undefined ? { cursor } : {}),
        });
        setArtifacts((prev) => (append ? [...prev, ...res.artifacts] : res.artifacts));
        setKnownSlots((prev) => {
          const map = new Map(prev.map((item) => [item.id, item]));
          let changed = false;
          for (const a of res.artifacts) {
            const existing = map.get(a.slot);
            if (existing === undefined) {
              map.set(a.slot, {
                id: a.slot,
                ...(a.slot_name !== undefined ? { name: a.slot_name } : {}),
              });
              changed = true;
            } else if (existing.name === undefined && a.slot_name !== undefined) {
              map.set(a.slot, { id: a.slot, name: a.slot_name });
              changed = true;
            }
          }
          return changed ? [...map.values()] : prev;
        });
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
    [client, onUnauthorized, selectedSlot],
  );

  useEffect(() => {
    void loadList({ slot: selectedSlot });
  }, [loadList, selectedSlot]);

  const slots = knownSlots;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return artifacts.filter((a) => {
      if (selectedSlot !== "all" && a.slot !== selectedSlot) return false;
      if (q !== "" && !a.title.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [artifacts, search, selectedSlot]);

  return (
    <div className="wv-list-page">
      <div className="wv-list-head">
        <div>
          <h1>{s.listHeading}</h1>
          <p className="wv-list-sub">{s.listSubtitle}</p>
        </div>
        <div className="wv-detail-actions">
          {onOpenShared !== undefined && (
            <button type="button" className="wv-btn wv-btn-sm" onClick={onOpenShared}>
              {s.shared.heading}
            </button>
          )}
          <button
            type="button"
            className="wv-icon-btn"
            aria-label={s.refreshNow}
            title={s.refreshNow}
            onClick={() => void loadList()}
          >
            <RefreshIcon className={loading ? "wv-spin" : undefined} />
          </button>
        </div>
      </div>

      {error !== null && (
        <div className="wv-banner wv-banner-bad" role="alert">
          <span>{error}</span>
          <button type="button" className="wv-btn wv-btn-sm" onClick={() => void loadList()}>
            {s.retry}
          </button>
        </div>
      )}

      {!loading && (artifacts.length > 0 || selectedSlot !== "all") && (
        <div className="wv-filter-bar">
          <div className="wv-search-wrap">
            <SearchIcon className="wv-search-icon" />
            <input
              type="search"
              className="wv-input wv-search-input"
              placeholder={s.searchPlaceholder}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label={s.searchPlaceholder}
            />
          </div>

          {slots.length > 1 && (
            <div className="wv-select-wrap">
              <select
                className="wv-select wv-slot-select"
                aria-label={s.allSlots}
                value={selectedSlot}
                onChange={(e) => setSelectedSlot(e.target.value)}
              >
                <option value="all">{s.allSlots}</option>
                {slots.map((slot, idx) => (
                  <option key={slot.id} value={slot.id} title={slot.id}>
                    {slot.name ?? formatSlotShort(slot.id, idx, locale)}
                  </option>
                ))}
              </select>
              <ChevronDownIcon className="wv-select-chevron" />
            </div>
          )}
        </div>
      )}

      {loading ? (
        <div className="ss-empty-compact">{s.loading}</div>
      ) : artifacts.length === 0 && error === null ? (
        <section className="wv-center-stage">
          <h2>{s.emptyListTitle}</h2>
          <p>{s.emptyListDesc}</p>
        </section>
      ) : filtered.length === 0 ? (
        <section className="wv-center-stage">
          <h2>{s.emptySearchTitle}</h2>
          <p>{s.emptySearchDesc}</p>
        </section>
      ) : (
        <>
          <div className="wv-artifact-grid">
            {filtered.map((a) => (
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
                    <h2 className="wv-artifact-card-title">{a.title}</h2>
                    {a.public === true && (
                      <span className="wv-share-mark">{s.shared.publicMark}</span>
                    )}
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
                    <span className="wv-artifact-rev num">{s.revBadge(a.rev)}</span>
                  </div>
                </div>

                <ChevronRightIcon className="wv-artifact-arrow" />
              </button>
            ))}
          </div>

          {nextCursor !== undefined && (
            <div className="wv-load-more">
              <button
                type="button"
                className="wv-btn"
                disabled={loadingMore}
                onClick={() => void loadList({ cursor: nextCursor })}
              >
                {loadingMore ? s.loading : s.loadMoreRevisions}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
