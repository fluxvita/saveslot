// Artifact detail page (`/artifacts/{id}`):
// - Calm editorial header with quiet Customize button + overflow `···` menu (Revisions, Health, Sharing, Delete)
// - Custom-styled parameter controls + subtle freshness indicator with one-click Refresh
// - Refreshes with the data: the browser's one long poll of `activity` (../activity-hub.ts) and
//   the rules of when to evaluate again (../artifact-refresh.ts), 13-web-viewer/02-sessions §3.1;
//   pages showing the same Artifact and parameters share each evaluation (../evaluation-share.ts)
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
import { activityHubFor, browserSharing } from "../activity-hub.ts";
import { type RefreshOutcome, RefreshScheduler } from "../artifact-refresh.ts";
import { type WebClient, WebError } from "../client.ts";
import { errorText } from "../error-text.ts";
import { EvaluationShare, paramsKey, type SharedEvaluation } from "../evaluation-share.ts";
import { dropShareHash, useShareHash } from "../hooks/useShareHash.ts";
import { type Seen, seenBy, sharedWith, useShares } from "../hooks/useShares.ts";
import { formatInstantShort, getStrings, type ViewerLocale } from "../i18n.ts";
import { artifactsPath } from "../routes.ts";
import { useViewerTitle } from "../viewer-title.ts";
import { Breadcrumb } from "./Breadcrumb.tsx";
import { DeleteConfirmModal } from "./DeleteConfirmModal.tsx";
import { HealthDrawer } from "./HealthDrawer.tsx";
import {
  ActivityIcon,
  HistoryIcon,
  LayoutIcon,
  MoreIcon,
  PictureIcon,
  ShareIcon,
  TrashIcon,
} from "./Icons.tsx";
import { LayoutEditorDrawer } from "./LayoutEditorDrawer.tsx";
import { NotFoundView } from "./NotFoundView.tsx";
import { PictureDialog } from "./PictureDialog.tsx";
import { RevisionsDrawer } from "./RevisionsDrawer.tsx";
import { ShareDialog } from "./ShareDialog.tsx";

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

/**
 * Of the parameters chosen, those a Spec still takes: a newer revision may have dropped a
 * parameter, an option or a preset, and the service refuses an evaluation that names one.
 */
export function acceptedParams(
  spec: Record<string, unknown>,
  chosen: Record<string, ParamValue>,
): Record<string, ParamValue> | undefined {
  const result: Record<string, ParamValue> = Object.create(null);
  for (const [name, decl] of paramsShown(spec)) {
    const v = Object.hasOwn(chosen, name) ? chosen[name] : undefined;
    if (v === undefined) continue;
    const accepted =
      decl.kind === "choice"
        ? typeof v === "string" && decl.options.some((option) => option.value === v)
        : typeof v === "object" &&
          ("preset" in v
            ? [decl.default, ...(decl.presets ?? [])].includes(v.preset)
            : decl.custom === true);
    if (accepted) result[name] = v;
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

/** While another page evaluates: how soon to look again, should its result not come. */
const ELSEWHERE_RETRY_S = 1;
/** A reading or an evaluation not answered by then has failed; other pages may wait for it. */
const TIMEOUT_MS = 60_000;
/** Readings of the Artifact in a row, when each time it changed before its evaluation. */
const READ_TRIES = 3;

type DrawerKind = "none" | "layout" | "revisions" | "health" | "share" | "picture" | "delete";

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
  userId,
  serviceVersion,
  shareable,
  theme,
  locale,
  onBack,
  onDeleted,
  onOpenPendingItem,
  onUnauthorized,
  openedAtFirst,
  onOpenedChange,
}: {
  readonly client: WebClient;
  readonly artifactId: string;
  /** The signed-in user: pages of one user share the long poll and evaluations. */
  readonly userId: string;
  /** The service's version, from the session: the layout editor edits only at its minor version. */
  readonly serviceVersion: string;
  /** Whether there is sharing: in server mode only. */
  readonly shareable: boolean;
  readonly theme: ThemeMode;
  readonly locale: ViewerLocale;
  readonly onBack: () => void;
  readonly onDeleted: () => void;
  readonly onOpenPendingItem: (itemId: string) => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
  /** The IDs of the blocks opened when the page was left to sign in. */
  readonly openedAtFirst: readonly string[] | undefined;
  readonly onOpenedChange: (ids: readonly string[]) => void;
}) {
  const s = getStrings(locale);

  const [data, setData] = useState<ArtifactGetResult | null>(null);
  const [evaluation, setEvaluation] = useState<ArtifactEvaluation | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<Date | null>(null);
  const [wasUnchanged, setWasUnchanged] = useState(false);

  const [activeParams, setActiveParams] = useState<Record<string, ParamValue> | undefined>(
    undefined,
  );
  // Bumped to drop the custom date ranges being typed in the parameter bar.
  const [paramsEpoch, setParamsEpoch] = useState(0);
  const [drawer, setDrawer] = useState<DrawerKind>("none");
  /**
   * The Artifact as it was when the drawer opened: what the person changes is based on it, though
   * the page behind may read a newer revision meanwhile (the change is then refused as outdated).
   */
  const [drawerData, setDrawerData] = useState<ArtifactGetResult | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const shares = useShares(client, artifactId, shareable, onUnauthorized);
  const reloadShares = shares.reload;
  const menuRef = useRef<HTMLDivElement>(null);

  const activeParamsRef = useRef(activeParams);
  activeParamsRef.current = activeParams;
  const dataRef = useRef(data);
  dataRef.current = data;
  const evaluationRef = useRef(evaluation);
  evaluationRef.current = evaluation;
  const drawerRef = useRef(drawer);
  drawerRef.current = drawer;
  /** When the evaluation shown was sent: one sent earlier does not replace it. */
  const shownStartedAtRef = useRef(0);
  /**
   * The last evaluation that waits to be shown: the Artifact is being read, a drawer or dialog is
   * over the page, or it asks to read the Artifact again and the page is in the background.
   */
  const heldRef = useRef<Extract<SharedEvaluation, { evaluation: unknown }> | null>(null);
  /** Readings of the Artifact under way: what arrives meanwhile is judged by what they give. */
  const readingRef = useRef(0);
  /** The parameters of the evaluation shown (`paramsKey`). */
  const shownParamsRef = useRef<string | undefined>(undefined);
  /**
   * Restores and imports heard of, and how many of them the reading shown came after: when it
   * misses one, the Artifact is read again even at the same revision number.
   */
  const restoresRef = useRef(0);
  const readAfterRef = useRef(0);
  const shareRef = useRef<EvaluationShare | null>(null);
  /** Earliest timestamp (ms) at which another `If-None-Match` check may be sent after a 429 `min_interval`. */
  const nextAllowedCheckAtRef = useRef<number>(0);
  const hub = useMemo(() => activityHubFor(client, userId), [client, userId]);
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

  const chooseParams = useCallback((next: Record<string, ParamValue> | undefined) => {
    activeParamsRef.current = next;
    setActiveParams(next);
  }, []);

  /** One reading of the Artifact with its evaluation, shown together. */
  const readArtifact = useCallback(
    async (preserveParams: boolean, tries = READ_TRIES): Promise<void> => {
      setLoading(true);
      setError(null);
      setNotFound(false);
      const startedAt = Date.now();
      const restores = restoresRef.current;
      try {
        const chosen = activeParamsRef.current;
        const retained = preserveParams ? chosen : undefined;
        const hash = window.location.hash;
        const hasChoices = /(?:^#|&)p\./.test(hash);
        const res = await client.getArtifact(artifactId, {
          ...(retained || hasChoices ? {} : { evaluate: true }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        let selected = retained
          ? acceptedParams(res.spec, retained)
          : hasChoices
            ? linkedParams(res.spec, hash)
            : undefined;
        // The link's parameters are the page's from here on, before their evaluation is back.
        if (!preserveParams) chooseParams(selected);
        const expected = preserveParams ? chosen : selected;
        if (dataRef.current?.artifact.id !== artifactId) {
          // The first reading: its name is shown while it is evaluated, and entries count from now.
          dataRef.current = res;
          setData(res);
          schedulerRef.current?.setTarget(res.artifact.slot, undefined);
        }
        let made = selected === undefined ? res.evaluation : undefined;
        if (made === undefined) {
          const evaluate = async (params: Record<string, ParamValue> | undefined) => {
            const ev = await client.evaluateArtifact(artifactId, {
              ...(params !== undefined ? { params } : {}),
              signal: AbortSignal.timeout(TIMEOUT_MS),
            });
            return "not_modified" in ev ? undefined : ev;
          };
          try {
            made = await evaluate(selected);
          } catch (err) {
            if (!(err instanceof WebError) || err.code !== "invalid_argument" || !selected)
              throw err;
            selected = undefined;
            made = await evaluate(undefined);
          }
        }
        // A parameter chosen meanwhile, or a revision saved between the two answers: once more.
        if (activeParamsRef.current !== expected) return await readArtifact(true, tries);
        if (made !== undefined && made.rev !== res.artifact.rev && tries > 1)
          return await readArtifact(preserveParams, tries - 1);
        // A reading begun after this one is shown already (no evaluation alone is shown meanwhile).
        if (startedAt < shownStartedAtRef.current) return;
        dataRef.current = res;
        setData(res);
        readAfterRef.current = restores;
        if (selected !== expected) chooseParams(selected);
        if (selected === undefined && (!preserveParams || chosen !== undefined))
          setParamsEpoch((n) => n + 1);
        if (made !== undefined) {
          const params = paramsKey(res.spec, selected);
          evaluationRef.current = made;
          setEvaluation(made);
          shownStartedAtRef.current = startedAt;
          shownParamsRef.current = params;
          shareRef.current?.publish({ artifact: artifactId, params, startedAt, evaluation: made });
        }
        schedulerRef.current?.setTarget(res.artifact.slot, made?.tables);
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
        // Tried again as an evaluation is, once the page has the Artifact.
        schedulerRef.current?.failed(startedAt);
        setError(err);
      } finally {
        setLoading(false);
      }
    },
    [client, artifactId, onUnauthorized, chooseParams],
  );

  const takeRef = useRef<(m: SharedEvaluation, byHand?: boolean) => void>(() => {});
  /** Judges again an evaluation that waited: shown, or it waits on. */
  const takeHeld = useCallback(() => {
    const held = heldRef.current;
    heldRef.current = null;
    if (held !== null) takeRef.current(held);
  }, []);

  /** Reads the Artifact and evaluates it; the evaluations that arrive meanwhile are taken after. */
  const loadArtifact = useCallback(
    async (preserveParams = false): Promise<void> => {
      readingRef.current += 1;
      try {
        await readArtifact(preserveParams);
      } finally {
        readingRef.current -= 1;
        if (readingRef.current === 0) takeHeld();
      }
    },
    [readArtifact, takeHeld],
  );

  const [seenShared, setSeenShared] = useState<Seen>();
  const [rereading, setRereading] = useState(0);
  /**
   * How it is shared, then the page: changed between the two, the page has the newer content, and
   * the service refuses the `acceptance` of the older.
   */
  const rereadShared = useCallback(async () => {
    setRereading((n) => n + 1);
    try {
      await reloadShares();
      await loadArtifact(true);
    } finally {
      setRereading((n) => n - 1);
    }
  }, [reloadShares, loadArtifact]);
  const bothRead = data !== null && shares.value !== undefined && !shares.loading;
  const acceptance = shares.value?.acceptance;
  // The first time only: the ones read later are compared with it.
  useEffect(() => {
    const rev = dataRef.current?.artifact.rev;
    if (bothRead && rev !== undefined) setSeenShared((was) => was ?? { acceptance, rev });
  }, [bothRead, acceptance]);
  const openShare = useCallback(() => {
    setMenuOpen(false);
    setDrawer("share");
    // The page may have been refreshed since: what it shows now is what was seen of it.
    const rev = dataRef.current?.artifact.rev;
    if (rev !== undefined) setSeenShared((was) => was && { ...was, rev });
    void rereadShared();
  }, [rereadShared]);
  useShareHash(shareable && data !== null, openShare);

  /**
   * An evaluation of this Artifact, made by this page or another of the browser: shown when it has
   * this page's parameters and is not older than the one shown. One of another revision (a newer
   * one, or an older one after a restore) makes the page read the Artifact again: its blocks are
   * the other Spec's.
   */
  const take = (m: SharedEvaluation, byHand = false) => {
    const shown = dataRef.current;
    if (shown === null || shown.artifact.id !== artifactId || m.artifact !== artifactId) return;
    if (m.params !== paramsKey(shown.spec, activeParamsRef.current)) return;
    if ("limitedUntil" in m) {
      nextAllowedCheckAtRef.current = m.limitedUntil;
      schedulerRef.current?.limited(m.limitedUntil);
      return;
    }
    if (m.startedAt < shownStartedAtRef.current) return;
    const rereads =
      readAfterRef.current < restoresRef.current || m.evaluation.rev !== shown.artifact.rev;
    if (
      readingRef.current > 0 ||
      drawerRef.current !== "none" ||
      (rereads && document.visibilityState === "hidden")
    ) {
      const held = heldRef.current;
      const newer = held !== null && held.params === m.params && held.startedAt > m.startedAt;
      if (!newer) heldRef.current = m;
      return;
    }
    if (rereads) {
      void loadArtifact(true);
      return;
    }
    shownStartedAtRef.current = m.startedAt;
    nextAllowedCheckAtRef.current = 0;
    setError(null);
    setLastCheckedAt(new Date());
    // An `etag` made from the result alone may be the same for other parameters.
    const unchanged =
      m.evaluation.etag === evaluationRef.current?.etag && m.params === shownParamsRef.current;
    // A check of the page's own that finds the same says nothing (12-artifacts/02-blocks «New data on
    // an open page»); what a refresh by hand said before goes on.
    setWasUnchanged((was) => unchanged && (byHand || was));
    if (!unchanged) {
      evaluationRef.current = m.evaluation;
      shownParamsRef.current = m.params;
      setEvaluation(m.evaluation);
    }
    schedulerRef.current?.setTarget(shown.artifact.slot, m.evaluation.tables);
    schedulerRef.current?.evaluated(m.startedAt);
  };
  takeRef.current = take;

  // Opening: the position first, then the evaluation, then the entries after that position
  // (02-sessions «Position and the start»).
  useEffect(() => {
    chooseParams(undefined);
    setParamsEpoch((n) => n + 1);
    setDrawer("none");
    setMenuOpen(false);
    setToast(null);
    const scheduler = new RefreshScheduler({ evaluate: () => evaluateRef.current() });
    schedulerRef.current = scheduler;
    heldRef.current = null;
    const share = new EvaluationShare({ identity: userId, ...browserSharing() }, (m) =>
      takeRef.current(m),
    );
    shareRef.current = share;
    let open = true;
    const subscription = hub.subscribe({
      entries: (entries) => scheduler.offer(entries),
      resync: () => {
        restoresRef.current += 1;
        scheduler.resync();
      },
      unauthorized: (login, reason) => onUnauthorizedRef.current(login, reason),
    });
    void subscription.start.then(() => {
      if (open) void loadArtifact(false);
    });
    return () => {
      open = false;
      heldRef.current = null;
      subscription.unsubscribe();
      scheduler.dispose();
      share.close();
      if (shareRef.current === share) shareRef.current = null;
      if (schedulerRef.current === scheduler) schedulerRef.current = null;
    };
  }, [loadArtifact, hub, userId, chooseParams]);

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
      byHand = true,
    ): Promise<RefreshOutcome> => {
      const startedAt = Date.now();
      const paramsToSend = overrideParams ?? activeParamsRef.current;
      const of = {
        artifact: artifactId,
        params: paramsKey(dataRef.current?.spec ?? {}, paramsToSend),
      };
      // The `etag` is of the evaluation shown: not sent for parameters it was not made with.
      const before = useEtag && shownParamsRef.current === of.params ? evaluationRef.current : null;
      const etagToSend = before?.etag;
      if (etagToSend !== undefined && startedAt < nextAllowedCheckAtRef.current) {
        setError(null);
        return {
          kind: "limited",
          retryAfter: Math.ceil((nextAllowedCheckAtRef.current - startedAt) / 1000),
        };
      }
      if (byHand) setRefreshing(true);
      setError(null);
      try {
        const res = await client.evaluateArtifact(artifactId, {
          ...(paramsToSend !== undefined ? { params: paramsToSend } : {}),
          ...(etagToSend !== undefined ? { etag: etagToSend } : {}),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        // "Not modified": the evaluation the `etag` came with, which another page may not have.
        const evaluation = "not_modified" in res ? before : res;
        if (evaluation !== null) {
          const made = { ...of, startedAt, evaluation };
          takeRef.current(made, byHand);
          shareRef.current?.publish(made);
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
          const limitedUntil = Date.now() + waitSec * 1000;
          nextAllowedCheckAtRef.current = limitedUntil;
          shareRef.current?.publish({ ...of, limitedUntil });
          setError(null);
          return { kind: "limited", retryAfter: waitSec };
        }
        if (
          err instanceof WebError &&
          err.code === "invalid_argument" &&
          paramsToSend !== undefined &&
          activeParamsRef.current === paramsToSend
        ) {
          // A newer revision may not take these parameters: read it, and keep those it takes.
          await loadArtifact(true);
          return { kind: "done" };
        }
        setError(err);
        return { kind: "failed" };
      } finally {
        if (byHand) setRefreshing(false);
      }
    },
    [client, artifactId, onUnauthorized, loadArtifact],
  );

  /**
   * The scheduler's evaluation: with the `etag`, as any check (02-sessions «Joining entries»), by
   * one page of those showing the same; the others look again shortly, should its result not come.
   */
  const evaluateRef = useRef<() => Promise<RefreshOutcome>>(async () => ({ kind: "failed" }));
  evaluateRef.current = async () => {
    const run = () => evaluateNow(undefined, true, false);
    const share = shareRef.current;
    if (share === null) return run();
    const params = paramsKey(dataRef.current?.spec ?? {}, activeParamsRef.current);
    return (
      (await share.exclusive(artifactId, params, run)) ?? {
        kind: "limited",
        retryAfter: ELSEWHERE_RETRY_S,
      }
    );
  };

  /** The page's own evaluation (the refresh button, a parameter): the scheduler counts it too. */
  const evaluateByHand = useCallback(
    async (overrideParams?: Record<string, ParamValue>, useEtag = true) => {
      const startedAt = Date.now();
      const outcome = await evaluateNow(overrideParams, useEtag);
      if (outcome.kind === "done") schedulerRef.current?.evaluated(startedAt);
      else if (outcome.kind === "limited") {
        schedulerRef.current?.limited(Date.now() + outcome.retryAfter * 1000);
        // Checked less than 30 seconds ago: up to date, unless entries have arrived since.
        const scheduler = schedulerRef.current;
        if (scheduler !== null && !scheduler.pending && !scheduler.evaluating) {
          setLastCheckedAt(new Date());
          setWasUnchanged(true);
        }
      }
    },
    [evaluateNow],
  );

  // Evaluations for entries only in the foreground, with no drawer or dialog over the page: what
  // arrives meanwhile waits (02-sessions «In the background»).
  useEffect(() => {
    if (data === null) return;
    const scheduler = schedulerRef.current;
    if (scheduler === null) return;
    const update = () => {
      const active = document.visibilityState !== "hidden" && drawer === "none";
      scheduler.setActive(active);
      if (active) takeHeld();
    };
    update();
    document.addEventListener("visibilitychange", update);
    return () => {
      document.removeEventListener("visibilitychange", update);
      scheduler.setActive(false);
    };
  }, [data, drawer, takeHeld]);

  const hasParams = useMemo(() => data !== null && paramsDeclared(data.spec).length > 0, [data]);

  const handleParamsChange = (next: Record<string, ParamValue>) => {
    nextAllowedCheckAtRef.current = 0;
    chooseParams(next);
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

  useViewerTitle(
    locale,
    notFound ? s.notFoundTitle : specTitle || (loading ? s.loading : s.genericErrorTitle),
  );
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
        <p>{error === null ? "" : errorText(error, locale)}</p>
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
    // From an item of the menu, which goes: the menu's button is what the focus goes back to.
    if (menuRef.current?.contains(document.activeElement))
      menuRef.current.querySelector("button")?.focus();
    setMenuOpen(false);
    setDrawerData(data);
    setDrawer(kind);
    if (kind === "delete") void shares.reload();
  };

  const seen = shares.value === undefined ? undefined : seenBy(shares.value);
  const sharingOnDelete = (): string | undefined => {
    if (!shareable) return undefined;
    if (shares.failed !== undefined) return s.shared.deleteUnread;
    if (shares.loading || shares.value === undefined) return s.shared.deleteChecking;
    const { people, anyone } = sharedWith(shares.value);
    return people > 0 || anyone ? s.shared.deleteShared(people, anyone) : undefined;
  };

  /** Something was chosen that the page does not begin with. */
  const chosen = hasParams && activeParams !== undefined;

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
      <Breadcrumb
        above={[{ label: s.navArtifacts, href: artifactsPath(), onOpen: onBack }]}
        locale={locale}
      />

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
          {shareable ? (
            <button type="button" className="wv-btn wv-btn-subtle" onClick={openShare}>
              <ShareIcon />
              <span>{s.shared.share}</span>
            </button>
          ) : (
            // With sharing, it is in its dialog.
            <button
              type="button"
              className="wv-btn wv-btn-subtle"
              disabled={evaluation === null}
              onClick={() => openDrawer("picture")}
            >
              <PictureIcon />
              <span>{s.picture.heading}</span>
            </button>
          )}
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

      {seen !== undefined && <SeenBy seen={seen} locale={locale} onOpen={openShare} />}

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
          <span>{errorText(error, locale)}</span>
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
          onOpenPendingItem={onOpenPendingItem}
          openedAtFirst={openedAtFirst}
          onOpenedChange={onOpenedChange}
        />
      ) : (
        <div className="ss-empty-compact">{s.loading}</div>
      )}

      {drawer === "layout" && drawerData !== null && (
        <LayoutEditorDrawer
          client={client}
          artifactId={artifactId}
          baseRev={drawerData.artifact.rev_token}
          rawSpec={drawerData.spec}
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

      {drawer === "revisions" && drawerData !== null && (
        <RevisionsDrawer
          client={client}
          artifactId={artifactId}
          currentRev={drawerData.artifact.rev}
          baseRev={drawerData.artifact.rev_token}
          initialRevisions={drawerData.revisions}
          initialNextCursor={drawerData.next_cursor}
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

      {drawer === "share" && (
        <ShareDialog
          client={client}
          artifactId={artifactId}
          title={displayTitle}
          blocks={rawBlocks}
          shares={{ ...shares, loading: shares.loading || rereading > 0, reload: rereadShared }}
          rev={data.artifact.rev}
          seen={seenShared}
          evaluation={evaluation}
          chosen={chosen}
          onSeen={setSeenShared}
          theme={theme}
          locale={locale}
          onClose={() => {
            setDrawer("none");
            dropShareHash();
          }}
          onUnauthorized={onUnauthorized}
        />
      )}

      {drawer === "picture" && evaluation !== null && (
        <PictureDialog
          title={displayTitle}
          blocks={rawBlocks}
          evaluation={evaluation}
          chosen={chosen}
          theme={theme}
          locale={locale}
          onClose={() => setDrawer("none")}
        />
      )}

      {drawer === "delete" && drawerData !== null && (
        <DeleteConfirmModal
          client={client}
          artifactId={artifactId}
          title={displayTitle}
          baseRev={drawerData.artifact.rev_token}
          revCount={drawerData.total ?? drawerData.revisions.length}
          sharing={sharingOnDelete()}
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

/** Who can see it now, without opening the dialog; nothing when nobody can and nothing is amiss. */
function SeenBy({
  seen,
  locale,
  onOpen,
}: {
  readonly seen: ReturnType<typeof seenBy>;
  readonly locale: ViewerLocale;
  readonly onOpen: () => void;
}) {
  const t = getStrings(locale).shared;
  const words = [
    ...(seen.anyone ? [t.seenByAnyone] : []),
    ...(seen.textChangedAt !== undefined
      ? [t.textChangedAt(formatInstantShort(seen.textChangedAt, locale))]
      : []),
    ...(seen.people > 0 ? [t.seenByPeople(seen.people)] : []),
  ];
  if (words.length === 0 && !seen.paused && !seen.restored) return null;
  return (
    <div className="wv-share-line" role="status">
      {words.length > 0 && <span>{words.join(" · ")}</span>}
      {seen.paused && (
        <>
          <span>{t.paused(!seen.anyone && seen.people === 0)}</span>
          <button type="button" className="wv-btn wv-btn-sm" onClick={onOpen}>
            {t.seeChanges}
          </button>
        </>
      )}
      {seen.restored && <span>{t.restored}</span>}
    </div>
  );
}
