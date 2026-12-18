// Artifact detail page (`/artifacts/{id}`):
// - Calm editorial header with quiet Customize button + overflow `···` menu (Revisions, Health, Auto-refresh, Delete)
// - Custom-styled parameter controls + subtle freshness indicator with one-click Refresh
// - Full Spec block rendering via ArtifactBlocks (supports Editorial and Copilot visual systems)

import type { ParamDecl } from "@fluxvita/saveslot-artifact";
import type {
  ArtifactEvaluation,
  ArtifactGetResult,
  ArtifactHealth,
  DateRangePreset,
  DateStr,
  ParamValue,
} from "@fluxvita/saveslot-contract";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArtifactBlocks } from "../blocks/ArtifactBlocks.tsx";
import type { ThemeMode } from "../blocks/chart-theme.ts";
import { isParamDecl } from "../blocks/spec-guards.ts";
import { type WebClient, WebError } from "../client.ts";
import {
  formatInstantShort,
  formatTimeOnly,
  formatValue,
  getStrings,
  PRESET_LABELS,
  type ViewerLocale,
} from "../i18n.ts";
import { DeleteConfirmModal } from "./DeleteConfirmModal.tsx";
import { HealthDrawer } from "./HealthDrawer.tsx";
import {
  ActivityIcon,
  CalendarIcon,
  ChevronDownIcon,
  HistoryIcon,
  LayoutIcon,
  MoreIcon,
  RefreshIcon,
  TrashIcon,
} from "./Icons.tsx";
import { LayoutEditorDrawer } from "./LayoutEditorDrawer.tsx";
import { RevisionsDrawer } from "./RevisionsDrawer.tsx";

type DrawerKind = "none" | "layout" | "revisions" | "health" | "delete";

interface CustomDraft {
  readonly from: string;
  readonly to: string;
  readonly error?: string;
}

function parseParamsDecl(rawSpec: Record<string, unknown>): Record<string, ParamDecl> {
  const raw = rawSpec["params"];
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const out: Record<string, ParamDecl> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (isParamDecl(val)) out[key] = val;
  }
  return out;
}

function isDateStr(v: string): v is DateStr {
  return /^\d{4}-\d{2}-\d{2}$/.test(v);
}

function dayDiffInclusive(from: string, to: string): number {
  const a = new Date(`${from}T00:00:00Z`).getTime();
  const b = new Date(`${to}T00:00:00Z`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return Number.NaN;
  return Math.round((b - a) / 86_400_000) + 1;
}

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
  theme,
  locale,
  onTitleChange,
  onBack,
  onDeleted,
  onUnauthorized,
}: {
  readonly client: WebClient;
  readonly artifactId: string;
  readonly sessionMode: "local" | "server";
  readonly theme: ThemeMode;
  readonly locale: ViewerLocale;
  readonly onTitleChange: (title: string | undefined) => void;
  readonly onBack: () => void;
  readonly onDeleted: () => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}) {
  const s = getStrings(locale);
  const presetLabels = PRESET_LABELS[locale];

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
  const [customOpen, setCustomOpen] = useState<Record<string, CustomDraft>>({});
  const [drawer, setDrawer] = useState<DrawerKind>("none");
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  // Default check interval: 5 min in local mode (03-local-access §3), 1 min in server mode.
  const [refreshSeconds, setRefreshSeconds] = useState<number>(sessionMode === "local" ? 300 : 60);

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
      setLoading(true);
      setError(null);
      setNotFound(false);
      try {
        const keepParams = preserveParams && activeParamsRef.current !== undefined;
        const res = await client.getArtifact(artifactId, keepParams ? {} : { evaluate: true });
        setData(res);
        if (keepParams && activeParamsRef.current !== undefined) {
          const ev = await client.evaluateArtifact(artifactId, { params: activeParamsRef.current });
          if (!("not_modified" in ev)) setEvaluation(ev);
        } else {
          setActiveParams(undefined);
          setCustomOpen({});
          if (res.evaluation !== undefined) {
            setEvaluation(res.evaluation);
          } else {
            const ev = await client.evaluateArtifact(artifactId);
            if (!("not_modified" in ev)) setEvaluation(ev);
          }
        }
        nextAllowedCheckAtRef.current = 0;
        setLastCheckedAt(new Date());
        setWasUnchanged(false);
      } catch (err) {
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
        setLoading(false);
      }
    },
    [client, artifactId, onUnauthorized],
  );

  useEffect(() => {
    setActiveParams(undefined);
    setCustomOpen({});
    setDrawer("none");
    setMenuOpen(false);
    setToast(null);
    void loadArtifact(false);
  }, [loadArtifact]);

  const specTitle = useMemo(() => {
    if (data === null) return undefined;
    return typeof data.spec["title"] === "string" && data.spec["title"] !== ""
      ? data.spec["title"]
      : data.artifact.title;
  }, [data]);

  useEffect(() => {
    onTitleChange(specTitle);
    return () => onTitleChange(undefined);
  }, [specTitle, onTitleChange]);

  const evaluateNow = useCallback(
    async (overrideParams?: Record<string, ParamValue>, useEtag = true) => {
      if (useEtag && Date.now() < nextAllowedCheckAtRef.current) {
        setLastCheckedAt(new Date());
        setWasUnchanged(true);
        setError(null);
        return;
      }
      setRefreshing(true);
      setError(null);
      try {
        const paramsToSend = overrideParams ?? activeParamsRef.current;
        const etagToSend = useEtag ? etagRef.current : undefined;
        const res = await client.evaluateArtifact(artifactId, {
          ...(paramsToSend !== undefined ? { params: paramsToSend } : {}),
          ...(etagToSend !== undefined ? { etag: etagToSend } : {}),
        });
        nextAllowedCheckAtRef.current = 0;
        setLastCheckedAt(new Date());
        if ("not_modified" in res) {
          setWasUnchanged(true);
        } else {
          setEvaluation(res);
          setWasUnchanged(false);
        }
      } catch (err) {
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
          setLastCheckedAt(new Date());
          setWasUnchanged(true);
          setError(null);
          return;
        }
        setError(err instanceof WebError ? `${err.message} (${err.code})` : String(err));
      } finally {
        setRefreshing(false);
      }
    },
    [client, artifactId, onUnauthorized],
  );

  // Automatic refresh timer: pauses while tab is hidden, a drawer/modal is open, or within `retry_after`.
  useEffect(() => {
    if (refreshSeconds <= 0 || data === null) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "hidden" || drawer !== "none") return;
      if (Date.now() < nextAllowedCheckAtRef.current) return;
      void evaluateNow(undefined, true);
    }, refreshSeconds * 1000);
    return () => window.clearInterval(id);
  }, [refreshSeconds, data, drawer, evaluateNow]);

  const paramsDecl = useMemo(() => (data !== null ? parseParamsDecl(data.spec) : {}), [data]);
  const paramEntries = useMemo(() => Object.entries(paramsDecl).slice(0, 3), [paramsDecl]);

  const currentParamMap = useMemo((): Record<string, ParamValue> => {
    const map: Record<string, ParamValue> = {};
    for (const [key, decl] of paramEntries) {
      const explicit = activeParams?.[key];
      if (explicit !== undefined) {
        map[key] = explicit;
        continue;
      }
      const resolved = evaluation?.params[key];
      if (decl.kind === "date_range") {
        if (resolved?.kind === "date_range") {
          map[key] =
            resolved.preset !== undefined
              ? { preset: resolved.preset }
              : { from: resolved.from, to: resolved.to };
        } else {
          map[key] = { preset: decl.default };
        }
      } else {
        map[key] = resolved?.kind === "choice" ? resolved.value : decl.default;
      }
    }
    return map;
  }, [paramEntries, activeParams, evaluation]);

  const handleParamUpdate = (key: string, value: ParamValue) => {
    const next: Record<string, ParamValue> = { ...currentParamMap, [key]: value };
    nextAllowedCheckAtRef.current = 0;
    setActiveParams(next);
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

  if (loading && data === null) {
    return <div className="ss-empty-compact">{s.loading}</div>;
  }

  if (notFound) {
    return (
      <section className="wv-center-stage">
        <h1>{s.notFoundTitle}</h1>
        <p>{s.notFoundDesc}</p>
        <div className="wv-center-actions">
          <button type="button" className="wv-btn wv-btn-primary" onClick={onBack}>
            {s.backToList}
          </button>
        </div>
      </section>
    );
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
  const hasParams = paramEntries.length > 0;

  const openDrawer = (kind: DrawerKind) => {
    setMenuOpen(false);
    setDrawer(kind);
  };

  const freshnessControls = (
    <div className="wv-freshness-row">
      <span className="wv-freshness-meta num">
        {wasUnchanged && lastCheckedAt !== null ? (
          <span className="wv-uptodate-pill">
            <span className="ss-lamp ok" />
            <span>
              {s.unchangedBadge} · {formatTimeOnly(lastCheckedAt, locale)}
            </span>
          </span>
        ) : evaluation !== null ? (
          <span>{s.dataAsOf(formatInstantShort(evaluation.at, locale))}</span>
        ) : null}
      </span>

      <button
        type="button"
        className="wv-icon-btn"
        aria-label={s.refreshNow}
        title={s.refreshNow}
        disabled={refreshing}
        onClick={() => void evaluateNow(undefined, true)}
      >
        <RefreshIcon className={refreshing ? "wv-spin" : undefined} />
      </button>
    </div>
  );

  return (
    <div className="wv-detail-page">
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
          <section className="wv-params-row" aria-label={s.paramsAria}>
            {paramEntries.map(([key, decl]) => {
              const val = currentParamMap[key];
              const resolved = evaluation?.params[key];

              if (decl.kind === "date_range") {
                const offeredPresets: DateRangePreset[] = [decl.default];
                for (const p of decl.presets ?? []) {
                  if (!offeredPresets.includes(p)) offeredPresets.push(p);
                }
                const isCustomSelected =
                  customOpen[key] !== undefined ||
                  (typeof val === "object" && val !== null && "from" in val);
                const selectValue = isCustomSelected
                  ? "__custom__"
                  : typeof val === "object" && val !== null && "preset" in val
                    ? val.preset
                    : decl.default;
                const draftCustom = customOpen[key];

                return (
                  <div key={key} className="wv-param-chip">
                    <CalendarIcon className="wv-param-icon" />
                    <label htmlFor={`wv-p-${key}`} className="wv-param-lbl">
                      {decl.label}
                    </label>
                    <div className="wv-select-wrap">
                      <select
                        id={`wv-p-${key}`}
                        className="wv-param-select"
                        value={selectValue}
                        onChange={(e) => {
                          const chosen = e.target.value;
                          if (chosen === "__custom__") {
                            const initFrom =
                              resolved?.kind === "date_range"
                                ? resolved.from
                                : new Date().toISOString().slice(0, 10);
                            const initTo =
                              resolved?.kind === "date_range"
                                ? resolved.to
                                : new Date().toISOString().slice(0, 10);
                            setCustomOpen((prev) => ({
                              ...prev,
                              [key]: { from: initFrom, to: initTo },
                            }));
                            return;
                          }
                          setCustomOpen((prev) => {
                            const copy = { ...prev };
                            delete copy[key];
                            return copy;
                          });
                          const matched = offeredPresets.find((p) => p === chosen);
                          if (matched !== undefined) {
                            handleParamUpdate(key, { preset: matched });
                          }
                        }}
                      >
                        {offeredPresets.map((p) => (
                          <option key={p} value={p}>
                            {presetLabels[p]}
                          </option>
                        ))}
                        {decl.custom === true && (
                          <option value="__custom__">{s.customRange}</option>
                        )}
                      </select>
                      <ChevronDownIcon className="wv-select-chevron" />
                    </div>

                    {draftCustom !== undefined ? (
                      <span className="wv-custom-range">
                        <input
                          type="date"
                          className="wv-date-input"
                          value={draftCustom.from}
                          onChange={(e) =>
                            setCustomOpen((prev) => ({
                              ...prev,
                              [key]: { from: e.target.value, to: draftCustom.to },
                            }))
                          }
                        />
                        <span>—</span>
                        <input
                          type="date"
                          className="wv-date-input"
                          value={draftCustom.to}
                          onChange={(e) =>
                            setCustomOpen((prev) => ({
                              ...prev,
                              [key]: { from: draftCustom.from, to: e.target.value },
                            }))
                          }
                        />
                        <button
                          type="button"
                          className="wv-btn wv-btn-sm wv-btn-primary"
                          onClick={() => {
                            const fromStr = draftCustom.from;
                            const toStr = draftCustom.to;
                            const days = dayDiffInclusive(fromStr, toStr);
                            if (
                              !isDateStr(fromStr) ||
                              !isDateStr(toStr) ||
                              !Number.isFinite(days) ||
                              days < 1
                            ) {
                              setCustomOpen((prev) => ({
                                ...prev,
                                [key]: { ...draftCustom, error: s.rangeInvalidOrder },
                              }));
                              return;
                            }
                            const maxDays = decl.max_days;
                            if (maxDays !== undefined && days > maxDays) {
                              setCustomOpen((prev) => ({
                                ...prev,
                                [key]: { ...draftCustom, error: s.rangeTooLong(maxDays) },
                              }));
                              return;
                            }
                            setCustomOpen((prev) => ({
                              ...prev,
                              [key]: { from: fromStr, to: toStr },
                            }));
                            handleParamUpdate(key, { from: fromStr, to: toStr });
                          }}
                        >
                          {s.applyRange}
                        </button>
                        {draftCustom.error !== undefined && (
                          <span className="td-bad">{draftCustom.error}</span>
                        )}
                      </span>
                    ) : resolved?.kind === "date_range" ? (
                      <span className="wv-param-dates num">
                        {formatValue(resolved.from, { name: "from", type: "date" }, { locale })} –{" "}
                        {formatValue(resolved.to, { name: "to", type: "date" }, { locale })}
                      </span>
                    ) : null}
                  </div>
                );
              }

              const choiceVal = typeof val === "string" ? val : decl.default;
              return (
                <div key={key} className="wv-param-chip">
                  <label htmlFor={`wv-p-${key}`} className="wv-param-lbl">
                    {decl.label}
                  </label>
                  <div className="wv-select-wrap">
                    <select
                      id={`wv-p-${key}`}
                      className="wv-param-select"
                      value={choiceVal}
                      onChange={(e) => handleParamUpdate(key, e.target.value)}
                    >
                      {decl.options.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <ChevronDownIcon className="wv-select-chevron" />
                  </div>
                </div>
              );
            })}
          </section>

          {freshnessControls}
        </div>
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
        />
      ) : (
        <div className="ss-empty-compact">{s.loading}</div>
      )}

      {drawer === "layout" && (
        <LayoutEditorDrawer
          client={client}
          artifactId={artifactId}
          baseRev={data.artifact.rev_token}
          rawSpec={data.spec}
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
