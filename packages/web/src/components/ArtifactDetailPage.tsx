// Artifact detail page (`/artifacts/{id}`):
// - Calm editorial header with quiet Customize button + overflow `···` menu (Revisions, Health, Delete)
// - Custom-styled parameter controls + subtle freshness indicator with one-click Refresh
// - Refreshes with the data: the browser's one long poll of `activity` (../activity-hub.ts) and
//   the rules of when to evaluate again (../artifact-refresh.ts), 13-web-viewer/02-sessions §3.1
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
import { activityHubFor } from "../activity-hub.ts";
import { type RefreshOutcome, RefreshScheduler } from "../artifact-refresh.ts";
import { type WebClient, WebError } from "../client.ts";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { DeleteConfirmModal } from "./DeleteConfirmModal.tsx";
import { HealthDrawer } from "./HealthDrawer.tsx";
import { ActivityIcon, HistoryIcon, LayoutIcon, MoreIcon, TrashIcon } from "./Icons.tsx";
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
  serviceVersion,
  theme,
  locale,
  onBack,
  onDeleted,
  onUnauthorized,
}: {
  readonly client: WebClient;
  readonly artifactId: string;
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

  const activeParamsRef = useRef(activeParams);
  activeParamsRef.current = activeParams;
  const etagRef = useRef<string | undefined>(evaluation?.etag);
  etagRef.current = evaluation?.etag;
  /** Earliest timestamp (ms) at which another `If-None-Match` check may be sent after a 429 `min_interval`. */
  const nextAllowedCheckAtRef = useRef<number>(0);
  const hub = useMemo(() => activityHubFor(client), [client]);
  /** When to evaluate again for `activity` entries; one per Artifact opened. */
  const schedulerRef = useRef<RefreshScheduler | null>(null);
  const onUnauthorizedRef = useRef(onUnauthorized);
  onUnauthorizedRef.current = onUnauthorized;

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
      const startedAt = Date.now();
      try {
        const retained = preserveParams ? activeParamsRef.current : undefined;
        const hash = window.location.hash;
        const hasChoices = /(?:^#|&)p\./.test(hash);
        const res = await client.getArtifact(
          artifactId,
          retained || hasChoices ? {} : { evaluate: true },
        );
        setData(res);
        let tables: readonly string[] | undefined;
        const selected = retained ?? (hasChoices ? linkedParams(res.spec, hash) : undefined);
        if (selected) {
          setActiveParams(selected);
          const ev = await client.evaluateArtifact(artifactId, { params: selected });
          if (!("not_modified" in ev)) {
            setEvaluation(ev);
            tables = ev.tables;
          }
        } else {
          setActiveParams(undefined);
          setParamsEpoch((n) => n + 1);
          if (res.evaluation !== undefined) {
            setEvaluation(res.evaluation);
            tables = res.evaluation.tables;
          } else {
            const ev = await client.evaluateArtifact(artifactId);
            if (!("not_modified" in ev)) {
              setEvaluation(ev);
              tables = ev.tables;
            }
          }
        }
        schedulerRef.current?.setTarget(res.artifact.slot, tables);
        schedulerRef.current?.evaluated(startedAt);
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

  // Opening: the position first, then the evaluation, then the entries after that position
  // (02-sessions «Position and the start»).
  useEffect(() => {
    setActiveParams(undefined);
    setParamsEpoch((n) => n + 1);
    setDrawer("none");
    setMenuOpen(false);
    setToast(null);
    const scheduler = new RefreshScheduler({ evaluate: () => evaluateRef.current() });
    schedulerRef.current = scheduler;
    let open = true;
    const subscription = hub.subscribe({
      entries: (entries) => scheduler.offer(entries),
      resync: () => scheduler.resync(),
      unauthorized: (login, reason) => onUnauthorizedRef.current(login, reason),
    });
    void subscription.start.then(() => {
      if (open) void loadArtifact(false);
    });
    return () => {
      open = false;
      subscription.unsubscribe();
      scheduler.dispose();
      if (schedulerRef.current === scheduler) schedulerRef.current = null;
    };
  }, [loadArtifact, hub]);

  const specTitle = useMemo(() => {
    if (data === null) return undefined;
    return typeof data.spec["title"] === "string" && data.spec["title"] !== ""
      ? data.spec["title"]
      : data.artifact.title;
  }, [data]);

  const evaluateNow = useCallback(
    async (
      overrideParams?: Record<string, ParamValue>,
      useEtag = true,
    ): Promise<RefreshOutcome> => {
      if (useEtag && Date.now() < nextAllowedCheckAtRef.current) {
        setLastCheckedAt(new Date());
        setWasUnchanged(true);
        setError(null);
        return {
          kind: "limited",
          retryAfter: Math.ceil((nextAllowedCheckAtRef.current - Date.now()) / 1000),
        };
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
          if (data !== null) schedulerRef.current?.setTarget(data.artifact.slot, res.tables);
        }
        return { kind: "done" };
      } catch (err) {
        if (err instanceof WebError && err.status === 401) {
          onUnauthorized(err.login, err.reason);
          return { kind: "stop" };
        }
        if (err instanceof WebError && err.status === 404) {
          setNotFound(true);
          setError(null);
          return { kind: "stop" };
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
          return { kind: "limited", retryAfter: waitSec };
        }
        setError(err instanceof WebError ? `${err.message} (${err.code})` : String(err));
        return { kind: "failed" };
      } finally {
        setRefreshing(false);
      }
    },
    [client, artifactId, onUnauthorized, data],
  );

  /** The scheduler's evaluation: with the `etag`, as any check (02-sessions «Joining entries»). */
  const evaluateRef = useRef<() => Promise<RefreshOutcome>>(async () => ({ kind: "failed" }));
  evaluateRef.current = () => evaluateNow(undefined, true);

  /** The page's own evaluation (the refresh button, a parameter): the scheduler counts it too. */
  const evaluateByHand = useCallback(
    async (overrideParams?: Record<string, ParamValue>, useEtag = true) => {
      const startedAt = Date.now();
      const outcome = await evaluateNow(overrideParams, useEtag);
      if (outcome.kind === "done") schedulerRef.current?.evaluated(startedAt);
      else if (outcome.kind === "limited")
        schedulerRef.current?.limited(Date.now() + outcome.retryAfter * 1000);
    },
    [evaluateNow],
  );

  // Evaluations for entries only in the foreground, with no drawer or dialog over the page: what
  // arrives meanwhile waits (02-sessions «In the background»).
  useEffect(() => {
    if (data === null) return;
    const scheduler = schedulerRef.current;
    if (scheduler === null) return;
    const update = () =>
      scheduler.setActive(document.visibilityState !== "hidden" && drawer === "none");
    update();
    document.addEventListener("visibilitychange", update);
    return () => {
      document.removeEventListener("visibilitychange", update);
      scheduler.setActive(false);
    };
  }, [data, drawer]);

  const hasParams = useMemo(() => data !== null && paramsDeclared(data.spec).length > 0, [data]);

  const handleParamsChange = (next: Record<string, ParamValue>) => {
    nextAllowedCheckAtRef.current = 0;
    setActiveParams(next);
    void evaluateByHand(next, false);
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
      onRefresh={() => void evaluateByHand(undefined, true)}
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
            onClick={() => void evaluateByHand(undefined, false)}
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
        <div className="ss-empty-compact">{s.loading}</div>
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
