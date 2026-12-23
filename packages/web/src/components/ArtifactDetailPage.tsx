// Artifact detail page (`/artifacts/{id}`):
// - Calm editorial header with quiet Customize button + overflow `···` menu (Revisions, Health, Auto-refresh, Delete)
// - Custom-styled parameter controls + subtle freshness indicator with one-click Refresh
// - Full Spec block rendering via ArtifactBlocks (supports Editorial and Copilot visual systems)

import type {
  ArtifactEvaluation,
  ArtifactGetResult,
  ArtifactHealth,
  ParamValue,
} from "@fluxvita/saveslot-contract";
import {
  ArtifactBlocks,
  Freshness,
  ParamsBar,
  paramsDeclared,
  paramsShown,
  type ThemeMode,
} from "@fluxvita/saveslot-ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type WebClient, WebError } from "../client.ts";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { RequestGate } from "../request-gate.ts";
import { DeleteConfirmModal } from "./DeleteConfirmModal.tsx";
import { HealthDrawer } from "./HealthDrawer.tsx";
import {
  ActivityIcon,
  ChevronDownIcon,
  HistoryIcon,
  LayoutIcon,
  MoreIcon,
  TrashIcon,
} from "./Icons.tsx";
import { LayoutEditorDrawer } from "./LayoutEditorDrawer.tsx";
import { NotFoundView } from "./NotFoundView.tsx";
import { RevisionsDrawer } from "./RevisionsDrawer.tsx";

export function linkedParams(spec: Record<string, unknown>, hash: string) {
  const choices = new URLSearchParams(hash.slice(1));
  const result: Record<string, ParamValue> = Object.create(null);
  for (const [name, decl] of paramsShown(spec)) {
    const value = choices.get(`p.${name}`);
    if (value === null) continue;
    if (decl.kind === "choice") {
      if (decl.options.some((option) => option.value === value)) result[name] = value;
    } else {
      const preset = [decl.default, ...(decl.presets ?? [])].find((p) => p === value);
      if (preset !== undefined) result[name] = { preset };
    }
  }
  return Object.keys(result).length ? result : undefined;
}

export function externalArtifactLink(link: string | undefined, origin: string) {
  if (!link || !URL.canParse(link)) return undefined;
  const url = new URL(link);
  if (
    url.origin === origin ||
    url.username ||
    url.password ||
    !["https:", "http:"].includes(url.protocol)
  )
    return undefined;
  return url.href;
}

type DrawerKind = "none" | "layout" | "revisions" | "health" | "delete";

function healthLabel(health: ArtifactHealth, locale: ViewerLocale): string {
  const s = getStrings(locale);
  if (health === "ok") return s.healthOk;
  if (health === "broken") return s.healthBroken;
  return s.healthSourceRemoved;
}

function healthLamp(health: ArtifactHealth): string {
  if (health === "ok") return "ok";
  if (health === "broken") return "warn";
  return "bad";
}

export function ArtifactDetailTitleBlock({
  title,
  description,
  health,
  locale,
  onOpenHealth,
}: {
  readonly title: string;
  readonly description: string;
  readonly health: ArtifactHealth;
  readonly locale: ViewerLocale;
  readonly onOpenHealth: () => void;
}) {
  return (
    <div className="wv-detail-title-col">
      <div className="wv-detail-title-row">
        <h1 className="wv-detail-title">{title}</h1>
        {health !== "ok" && (
          <button
            type="button"
            className={`wv-health-pill wv-health-btn is-${health}`}
            onClick={onOpenHealth}
          >
            <span className={`ss-lamp ${healthLamp(health)}`} />
            <span>{healthLabel(health, locale)}</span>
          </button>
        )}
      </div>
      {description !== "" && (
        <p className="wv-detail-desc" title={description}>
          {description}
        </p>
      )}
    </div>
  );
}

export function ArtifactDetailPage({
  client,
  artifactId,
  sessionMode,
  serviceVersion,
  theme,
  locale,
  onBack,
  onDeleted,
  onUnauthorized,
}: {
  readonly client: WebClient;
  readonly artifactId: string;
  readonly sessionMode: "local" | "server";
  /** The service's version, from the session: the layout editor edits only at its minor version. */
  readonly serviceVersion: string;
  readonly theme: ThemeMode;
  readonly locale: ViewerLocale;
  readonly onBack: () => void;
  readonly onDeleted: () => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}) {
  const s = getStrings(locale);

  const [data, setData] = useState<ArtifactGetResult | null>(null);
  const [evaluation, setEvaluation] = useState<ArtifactEvaluation | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<Date | null>(null);
  const [wasUnchanged, setWasUnchanged] = useState(false);

  const [activeParams, setActiveParams] = useState<Record<string, ParamValue> | undefined>(
    undefined,
  );
  // Bumped to drop the custom date ranges being typed in the parameter bar.
  const [paramsEpoch, setParamsEpoch] = useState(0);
  const [drawer, setDrawer] = useState<DrawerKind>("none");
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  // Default check interval: 5 min in local mode (03-local-access §3), 1 min in server mode.
  const [refreshSeconds, setRefreshSeconds] = useState<number>(sessionMode === "local" ? 300 : 60);

  const gate = useMemo(() => new RequestGate(), []);
  const activeParamsRef = useRef(activeParams);
  activeParamsRef.current = activeParams;
  const etagRef = useRef<string | undefined>(evaluation?.etag);
  etagRef.current = evaluation?.etag;
  /** Earliest timestamp (ms) at which another `If-None-Match` check may be sent after a 429 `min_interval`. */
  const nextAllowedCheckAtRef = useRef<number>(0);

  // Close overflow menu on outside click or Escape.
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current !== null && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  const loadArtifact = useCallback(
    async (preserveParams = false) => {
      const request = gate.start(artifactId);
      setRefreshing(false);
      setLoading(true);
      setError(null);
      setNotFound(false);
      try {
        const retained = preserveParams ? activeParamsRef.current : undefined;
        const hash = window.location.hash;
        const hasChoices = /(?:^#|&)p\./.test(hash);
        const res = await client.getArtifact(artifactId, {
          signal: request.signal,
          ...(retained || hasChoices ? {} : { evaluate: true }),
        });
        if (!request.isCurrent()) return;
        setData(res);
        setEvaluation(null);
        const selected = retained ?? (hasChoices ? linkedParams(res.spec, hash) : undefined);
        if (selected) {
          setActiveParams(selected);
          const ev = await client.evaluateArtifact(artifactId, {
            params: selected,
            signal: request.signal,
          });
          if (!request.isCurrent()) return;
          if (!("not_modified" in ev)) setEvaluation(ev);
        } else {
          setActiveParams(undefined);
          setParamsEpoch((n) => n + 1);
          if (res.evaluation !== undefined) {
            setEvaluation(res.evaluation);
          } else {
            const ev = await client.evaluateArtifact(artifactId, { signal: request.signal });
            if (!request.isCurrent()) return;
            if (!("not_modified" in ev)) setEvaluation(ev);
          }
        }
        nextAllowedCheckAtRef.current = 0;
        setLastCheckedAt(new Date());
        setWasUnchanged(false);
      } catch (err) {
        if (!request.isCurrent()) return;
        if (err instanceof WebError && err.status === 401) {
          onUnauthorized(err.login, err.reason);
          return;
        }
        if (err instanceof WebError && err.status === 404) {
          setNotFound(true);
          return;
        }
        setError(err instanceof WebError ? `${err.message} (${err.code})` : String(err));
      } finally {
        if (request.isCurrent()) setLoading(false);
      }
    },
    [client, artifactId, onUnauthorized, gate],
  );

  useEffect(() => {
    setActiveParams(undefined);
    setParamsEpoch((n) => n + 1);
    setDrawer("none");
    setMenuOpen(false);
    setToast(null);
    setData(null);
    setEvaluation(null);
    void loadArtifact(false);
    return () => gate.abort();
  }, [loadArtifact, gate]);

  const specTitle = useMemo(() => {
    if (data === null) return undefined;
    return typeof data.spec["title"] === "string" && data.spec["title"] !== ""
      ? data.spec["title"]
      : data.artifact.title;
  }, [data]);

  const evaluateNow = useCallback(
    async (overrideParams?: Record<string, ParamValue>, useEtag = true) => {
      if (useEtag && Date.now() < nextAllowedCheckAtRef.current) return;
      const request = gate.start(artifactId);
      setWasUnchanged(false);
      setRefreshing(true);
      setError(null);
      try {
        const paramsToSend = overrideParams ?? activeParamsRef.current;
        const etagToSend = useEtag ? etagRef.current : undefined;
        const res = await client.evaluateArtifact(artifactId, {
          signal: request.signal,
          ...(paramsToSend !== undefined ? { params: paramsToSend } : {}),
          ...(etagToSend !== undefined ? { etag: etagToSend } : {}),
        });
        if (!request.isCurrent()) return;
        if (!("not_modified" in res) && data?.artifact.rev !== res.rev) {
          await loadArtifact(true);
          return;
        }
        nextAllowedCheckAtRef.current = 0;
        setLastCheckedAt(new Date());
        if ("not_modified" in res) {
          setWasUnchanged(true);
        } else {
          setEvaluation(res);
          setWasUnchanged(false);
        }
      } catch (err) {
        if (!request.isCurrent()) return;
        if (err instanceof WebError && err.status === 401) {
          onUnauthorized(err.login, err.reason);
          return;
        }
        if (err instanceof WebError && err.status === 404) {
          setNotFound(true);
          setError(null);
          return;
        }
        if (
          err instanceof WebError &&
          (err.status === 429 || err.code === "rate_limited") &&
          (err.reason === "min_interval" || useEtag)
        ) {
          const waitSec = err.retryAfter ?? 30;
          nextAllowedCheckAtRef.current = Date.now() + waitSec * 1000;
          setWasUnchanged(false);
          if (!useEtag) setError(err.message);
          return;
        }
        setError(err instanceof WebError ? `${err.message} (${err.code})` : String(err));
      } finally {
        if (request.isCurrent()) setRefreshing(false);
      }
    },
    [client, artifactId, onUnauthorized, gate, data, loadArtifact],
  );

  // Automatic refresh timer: pauses while tab is hidden, a drawer/modal is open, or within `retry_after`.
  useEffect(() => {
    if (refreshSeconds <= 0 || data === null || loading || refreshing || notFound) return;
    const foreground = () => {
      if (document.visibilityState === "visible" && drawer === "none")
        void evaluateNow(undefined, true);
    };
    document.addEventListener("visibilitychange", foreground);
    const id = window.setInterval(() => {
      if (document.visibilityState === "hidden" || drawer !== "none") return;
      if (Date.now() < nextAllowedCheckAtRef.current) return;
      void evaluateNow(undefined, true);
    }, refreshSeconds * 1000);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", foreground);
    };
  }, [refreshSeconds, data, drawer, evaluateNow, loading, refreshing, notFound]);

  const hasParams = useMemo(() => data !== null && paramsDeclared(data.spec).length > 0, [data]);

  const handleParamsChange = (next: Record<string, ParamValue>) => {
    nextAllowedCheckAtRef.current = 0;
    setActiveParams(next);
    setEvaluation(null);
    void evaluateNow(next, false);
  };

  const rawBlocks = useMemo(
    () => (data !== null && Array.isArray(data.spec["blocks"]) ? data.spec["blocks"] : []),
    [data],
  );

  const hiddenCount = useMemo(() => {
    let count = 0;
    for (const b of rawBlocks) {
      if (
        typeof b === "object" &&
        b !== null &&
        (b as Record<string, unknown>)["hidden"] === true
      ) {
        count += 1;
      }
    }
    return count;
  }, [rawBlocks]);

  if ((loading && data === null) || (data !== null && data.artifact.id !== artifactId)) {
    return <div className="ss-empty-compact">{s.loading}</div>;
  }

  if (notFound) {
    return <NotFoundView locale={locale} onGoHome={onBack} />;
  }

  if (data === null) {
    return (
      <section className="wv-center-stage">
        <h1>{s.genericErrorTitle}</h1>
        <p>{error ?? ""}</p>
        <div className="wv-center-actions">
          <button
            type="button"
            className="wv-btn wv-btn-primary"
            onClick={() => void loadArtifact()}
          >
            {s.retry}
          </button>
          <button type="button" className="wv-btn" onClick={onBack}>
            {s.backToList}
          </button>
        </div>
      </section>
    );
  }

  const displayTitle = specTitle ?? data.artifact.title;
  const specDesc = typeof data.spec["description"] === "string" ? data.spec["description"] : "";

  const openDrawer = (kind: DrawerKind) => {
    setMenuOpen(false);
    setDrawer(kind);
  };

  const freshnessControls = (
    <Freshness
      evaluation={evaluation}
      {...(wasUnchanged && lastCheckedAt !== null ? { unchangedAt: lastCheckedAt } : {})}
      refreshing={refreshing}
      locale={locale}
      onRefresh={() => void evaluateNow(undefined, true)}
    />
  );

  const externalLink = externalArtifactLink(data.artifact.link, window.location.origin);
  return (
    <div className="wv-detail-page">
      <nav className="wv-breadcrumb" aria-label="Breadcrumb">
        <button type="button" className="wv-crumb-link" onClick={onBack}>
          {s.navArtifacts}
        </button>
        <span className="wv-crumb-sep" aria-hidden="true">
          /
        </span>
        <span className="wv-crumb-current">{displayTitle}</span>
      </nav>

      <header className="wv-detail-head">
        <ArtifactDetailTitleBlock
          title={displayTitle}
          description={specDesc}
          health={data.artifact.health}
          locale={locale}
          onOpenHealth={() => openDrawer("health")}
        />

        <div className="wv-detail-actions">
          {!hasParams && freshnessControls}
          <button
            type="button"
            className="wv-btn wv-btn-subtle"
            onClick={() => openDrawer("layout")}
          >
            <LayoutIcon />
            <span>{s.editLayout}</span>
          </button>

          <div ref={menuRef} className="wv-menu-anchor">
            <button
              type="button"
              className={`wv-icon-btn ${menuOpen ? "is-open" : ""}`}
              aria-label={s.moreActions}
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((prev) => !prev)}
            >
              <MoreIcon />
            </button>

            {menuOpen && (
              <div className="wv-menu-popover">
                <div className="wv-menu-status num">
                  <span className="wv-menu-status-left">
                    <span className={`ss-lamp ${healthLamp(data.artifact.health)}`} />
                    <span>{healthLabel(data.artifact.health, locale)}</span>
                  </span>
                  <span className="wv-menu-rev">{s.revBadge(data.artifact.rev)}</span>
                </div>

                <div className="wv-menu-sep" />
                {externalLink && (
                  <a className="wv-menu-item" href={externalLink}>
                    {s.openWorkbench}
                  </a>
                )}

                <button
                  type="button"
                  className="wv-menu-item"
                  onClick={() => openDrawer("revisions")}
                >
                  <HistoryIcon />
                  <span>{s.revisions}</span>
                  <span className="wv-menu-meta num">{s.revBadge(data.artifact.rev)}</span>
                </button>

                <button type="button" className="wv-menu-item" onClick={() => openDrawer("health")}>
                  <ActivityIcon />
                  <span>{s.healthCheck}</span>
                </button>

                <div className="wv-menu-sep" />

                <div className="wv-menu-refresh-row">
                  <label htmlFor="wv-auto-refresh" className="wv-menu-refresh-lbl">
                    {s.autoRefreshLabel}
                  </label>
                  <div className="wv-select-wrap">
                    <select
                      id="wv-auto-refresh"
                      className="wv-menu-select"
                      value={refreshSeconds}
                      onChange={(e) => setRefreshSeconds(Number(e.target.value))}
                    >
                      <option value={0}>{s.autoRefreshOff}</option>
                      <option value={30}>{s.autoRefreshSeconds(30)}</option>
                      <option value={60}>{s.autoRefreshMinutes(1)}</option>
                      <option value={300}>{s.autoRefreshMinutes(5)}</option>
                      <option value={900}>{s.autoRefreshMinutes(15)}</option>
                    </select>
                    <ChevronDownIcon className="wv-select-chevron" />
                  </div>
                </div>

                <div className="wv-menu-sep" />

                <button
                  type="button"
                  className="wv-menu-item is-danger"
                  onClick={() => openDrawer("delete")}
                >
                  <TrashIcon />
                  <span>{s.deleteArtifact}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {toast !== null && (
        <div className="wv-banner wv-banner-good">
          <span>{toast}</span>
          <button
            type="button"
            className="wv-btn wv-btn-sm wv-btn-ghost"
            onClick={() => setToast(null)}
          >
            {s.close}
          </button>
        </div>
      )}

      {error !== null && (
        <div className="wv-banner wv-banner-bad" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="wv-btn wv-btn-sm"
            onClick={() => void evaluateNow(undefined, false)}
          >
            {s.retry}
          </button>
        </div>
      )}

      {hasParams && (
        <div className="wv-controls-strip">
          <ParamsBar
            key={paramsEpoch}
            spec={data.spec}
            evaluation={evaluation}
            {...(activeParams !== undefined ? { chosen: activeParams } : {})}
            locale={locale}
            onChange={handleParamsChange}
          />

          {freshnessControls}
        </div>
      )}

      {data.artifact.sources && evaluation?.query_sources && (
        <details className="wv-controls-strip">
          <summary>
            {s.artifactSources} · {data.artifact.sources.length}
          </summary>
          {Object.entries(evaluation.query_sources).map(([name, refs]) => (
            <div key={name}>
              {name} ·{" "}
              {[
                ...new Set(
                  refs.map(
                    (r) =>
                      data.artifact.sources?.find((src) => src.slot === r.slot)?.slot_name ??
                      r.slot,
                  ),
                ),
              ].join(" · ")}
            </div>
          ))}
        </details>
      )}
      {hiddenCount > 0 && (
        <div className="wv-banner wv-banner-neutral">
          <span>{s.hiddenBlocksNotice(hiddenCount)}</span>
          <button type="button" className="wv-btn wv-btn-sm" onClick={() => openDrawer("layout")}>
            {s.editLayout}
          </button>
        </div>
      )}

      {evaluation !== null ? (
        <ArtifactBlocks
          rawBlocks={rawBlocks}
          evaluation={evaluation}
          mode={theme}
          locale={locale}
          specVersion={data.spec["spec_version"]}
        />
      ) : (
        !error && <div className="ss-empty-compact">{s.loading}</div>
      )}

      {drawer === "layout" && (
        <LayoutEditorDrawer
          client={client}
          artifactId={artifactId}
          baseRev={data.artifact.rev_token}
          rawSpec={data.spec}
          serviceVersion={serviceVersion}
          locale={locale}
          onClose={() => setDrawer("none")}
          onSaved={() => {
            setDrawer("none");
            setToast(s.layoutSaved);
            void loadArtifact(true);
          }}
          onOutdated={() => {
            setDrawer("none");
            void loadArtifact(true);
          }}
          onUnauthorized={onUnauthorized}
        />
      )}

      {drawer === "revisions" && (
        <RevisionsDrawer
          client={client}
          artifactId={artifactId}
          currentRev={data.artifact.rev}
          baseRev={data.artifact.rev_token}
          initialRevisions={data.revisions}
          initialNextCursor={data.next_cursor}
          locale={locale}
          onClose={() => setDrawer("none")}
          onRestored={(newRev) => {
            setDrawer("none");
            setToast(s.restoreDone(newRev));
            void loadArtifact(true);
          }}
          onOutdated={() => {
            setDrawer("none");
            void loadArtifact(true);
          }}
          onUnauthorized={onUnauthorized}
        />
      )}

      {drawer === "health" && (
        <HealthDrawer
          client={client}
          artifactId={artifactId}
          locale={locale}
          onClose={() => setDrawer("none")}
          onUnauthorized={onUnauthorized}
        />
      )}

      {drawer === "delete" && (
        <DeleteConfirmModal
          client={client}
          artifactId={artifactId}
          title={displayTitle}
          baseRev={data.artifact.rev_token}
          revCount={data.total ?? data.revisions.length}
          locale={locale}
          onClose={() => setDrawer("none")}
          onDeleted={() => {
            setDrawer("none");
            onDeleted();
          }}
          onOutdated={() => {
            setDrawer("none");
            void loadArtifact(true);
          }}
          onUnauthorized={onUnauthorized}
        />
      )}
    </div>
  );
}
