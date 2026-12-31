// Root Web Viewer application (docs/spec/13-web-viewer, #639).
// Uses ID-only permanent routes so links survive slot and table renames:
//   - `/` and `/slots`                                -> Slots list
//   - `/slots/{slot_id}`                              -> Slot detail (tables + Artifacts)
//   - `/slots/{slot_id}/tables/{table_id}`            -> Table schema & records
//   - `/slots/{slot_id}/tables/{table_id}/rows/{id}`  -> Record detail
//   - `/pending` and `/pending/{item_id}`             -> Pending items
//   - `/artifacts` and `/artifacts/{artifact_id}`     -> Artifacts list & detail
//   - `/shared` and `/shared/{share_id}`             -> What others share with this account
//   - `/reads`                                        -> Read audit
//   - `/connections`                                  -> Connections list
// Unrecognized paths and missing/frozen/unauthorized targets all render the unified NotFoundView.

import type { ArtifactSummary } from "@fluxvita/saveslot-contract";
import type { ThemeMode } from "@fluxvita/saveslot-ui";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { browserSharing } from "./activity-hub.ts";
import { isSettled } from "./asked.ts";
import { type BootState, boot, viewerPath } from "./boot.ts";
import { type WebClient, WebError } from "./client.ts";
import { ArtifactDetailPage } from "./components/ArtifactDetailPage.tsx";
import { ArtifactListPage } from "./components/ArtifactListPage.tsx";
import { AsciiAmbientCanvas } from "./components/AsciiAmbientCanvas.tsx";
import { LeaveDialog } from "./components/AskDialogs.tsx";
import { CodeFailedView, FatalErrorView, SignedOutView } from "./components/AuthViews.tsx";
import { ConnectionsPage } from "./components/ConnectionsPage.tsx";
import { NameDialog } from "./components/NameDialog.tsx";
import { NotFoundView } from "./components/NotFoundView.tsx";
import { PendingDetailPage } from "./components/PendingDetailPage.tsx";
import { PendingListPage } from "./components/PendingListPage.tsx";
import { ReadsPage } from "./components/ReadsPage.tsx";
import { openAgain, RelayPage } from "./components/RelayPage.tsx";
import { RowDetailPage } from "./components/RowDetailPage.tsx";
import { SharedListPage } from "./components/SharedListPage.tsx";
import { ExpiredDialog, Renew, type RenewAddress } from "./components/SignInAgain.tsx";
import { SlotDetailPage } from "./components/SlotDetailPage.tsx";
import { SlotsListPage } from "./components/SlotsListPage.tsx";
import { TableDetailPage } from "./components/TableDetailPage.tsx";
import { TopBar } from "./components/TopBar.tsx";
import { useSignInAgain } from "./hooks/useSignInAgain.ts";
import { Me } from "./hooks/useWho.ts";
import { getStrings, normalizeLocale, type ViewerLocale } from "./i18n.ts";
import { announceUser } from "./identity.ts";
import type { PageAsLeft } from "./left-as.ts";
import { putBackScroll } from "./put-back-scroll.ts";
import type { HistoryState } from "./records-history.ts";
import {
  artifactPath,
  artifactsPath,
  parseRoute,
  pendingItemPath,
  pendingListPath,
  routeSection,
  rowPath,
  sharedListPath,
  slotPath,
  slotsPath,
  tablePath,
} from "./routes.ts";
import { readFragment, relayAddress } from "./sandbox/address.ts";
import type { WebSession } from "./session.ts";
import { hasSignedOut } from "./signed-out.ts";
import { useViewerTitle } from "./viewer-title.ts";
import { routeTitle } from "./viewer-title-format.ts";

const THEME_STORAGE_KEY = "saveslot.web.theme.v1";
const LOCALE_STORAGE_KEY = "saveslot.web.locale.v1";

function loadInitialLocale(): ViewerLocale {
  try {
    const saved = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (saved === "zh-CN" || saved === "en") return saved;
  } catch {
    // Ignore storage restriction.
  }
  if (typeof navigator !== "undefined" && typeof navigator.language === "string") {
    return normalizeLocale(navigator.language);
  }
  return "en";
}

function saveLocale(locale: ViewerLocale): void {
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // Ignore storage restriction.
  }
}

function loadInitialTheme(): ThemeMode {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // Ignore storage errors.
  }
  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  ) {
    return "dark";
  }
  return "light";
}

function isCodeFailure(code: string | undefined): boolean {
  return code === "code_used" || code === "code_invalid";
}

function browserBootPlace() {
  return {
    hash: window.location.hash.slice(1),
    replace: (path: string | undefined) => {
      window.history.replaceState(
        null,
        "",
        path ?? window.location.pathname + window.location.search,
      );
    },
    store: window.sessionStorage,
  };
}

/** How `navigate` leaves the present page. */
interface NavigateOptions {
  /** Kept in the browser's history with the page, and never in its address. */
  readonly state?: HistoryState | undefined;
  /** The next page takes the place of this one: going back skips it. */
  readonly replace?: boolean;
}

/** How soon to read the session again when reading it failed (no answer, a 5xx). */
const SESSION_RETRY_MS = 5_000;

/** The page itself; who did something is said there as `me` sees it. */
function Main({
  me,
  renew,
  children,
}: {
  readonly me: string | undefined;
  readonly renew: RenewAddress | undefined;
  readonly children: ReactNode;
}) {
  return (
    <Me.Provider value={me}>
      <Renew.Provider value={renew}>
        <main className="wv-main">{children}</main>
      </Renew.Provider>
    </Me.Provider>
  );
}

export function App({
  client: first,
  started,
}: {
  readonly client: WebClient;
  readonly started: Promise<BootState>;
}) {
  const [state, setState] = useState<BootState | undefined>(undefined);
  const [pathname, setPathname] = useState<string>(() => window.location.pathname);
  const [theme, setTheme] = useState<ThemeMode>(loadInitialTheme);
  const [locale, setLocale] = useState<ViewerLocale>(loadInitialLocale);
  /** One user's: another user's pages, and a session begun again, have another. */
  const [client, setClient] = useState(first);
  /** The open items' count, and the client it was read with: another's is not shown. */
  const [pending, setPending] = useState<{ of: WebClient; total: number } | undefined>(undefined);
  const [pages, setPages] = useState<{ of: WebClient; list: ArtifactSummary[] }>();
  const [signingOut, setSigningOut] = useState(false);
  /** Asked about first: something waits for confirmation, or is being carried out. */
  const [leaving, setLeaving] = useState(false);
  /** Whose name is being changed: by its client, so not another user's who signs in meanwhile. */
  const [naming, setNaming] = useState<WebClient>();
  /** The slot just removed, for the list of slots to say so, until the person goes on. */
  const [removedSlot, setRemovedSlot] = useState<string | undefined>(undefined);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage errors.
    }
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = locale;
    saveLocale(locale);
  }, [locale]);

  /** Back from signing in: how the page was left, for as long as it is the one shown. */
  const left = useRef<PageAsLeft>(undefined);
  const stopScroll = useRef(() => {});
  const openedBlocks = useRef<readonly string[]>([]);
  const otherPage = useCallback(() => {
    stopScroll.current();
    left.current = undefined;
    openedBlocks.current = [];
  }, []);

  useEffect(() => {
    const onPopState = () => {
      otherPage();
      setRemovedSlot(undefined);
      setPathname(window.location.pathname);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [otherPage]);

  useEffect(() => {
    let ignore = false;
    started.then(
      (outcome) => {
        if (ignore) return;
        if (outcome.kind === "ready" && outcome.left !== undefined) {
          left.current = outcome.left;
          stopScroll.current = putBackScroll(outcome.left.scroll);
        }
        setState(outcome);
        if (outcome.kind === "ready") {
          setPathname(window.location.pathname);
        }
      },
      // `boot` does not reject; should it ever, the page says so rather than loading for good.
      (e: unknown) => {
        if (!ignore) setState({ kind: "failed", error: String(e) });
      },
    );
    return () => {
      ignore = true;
    };
  }, [started]);

  // The same function while the client is: the list reads again when it changes.
  const showPendingCount = useCallback(
    (total: number) => setPending({ of: client, total }),
    [client],
  );

  const refreshPendingCount = useCallback(() => {
    if (state?.kind !== "ready") return;
    void client
      .listPending({ status: "open", limit: 1 })
      .then((res) => {
        setPending({ of: client, total: res.total });
      })
      .catch(() => {
        // Non-fatal: nav badge stays at last known count.
      });
  }, [client, state?.kind]);

  // Fetch open pending count once when a session becomes ready for the subtle nav badge.
  useEffect(() => {
    if (state?.kind !== "ready") return;
    let cancelled = false;
    void client
      .listPending({ status: "open", limit: 1 })
      .then((res) => {
        if (!cancelled) setPending({ of: client, total: res.total });
      })
      .catch(() => {
        // Non-fatal: browsing works even before the pending endpoint is enabled.
      });
    return () => {
      cancelled = true;
    };
  }, [client, state?.kind]);

  // The Artifacts the rail names: read again on the list, where one just deleted or made shows.
  const onList = parseRoute(pathname).kind === "artifacts";
  // biome-ignore lint/correctness/useExhaustiveDependencies: `onList` says when, not what.
  useEffect(() => {
    if (state?.kind !== "ready") return;
    const gone = new AbortController();
    client.listArtifacts({ limit: 20, signal: gone.signal }).then(
      (res) => {
        if (gone.signal.aborted) return;
        const list = [...res.artifacts].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
        setPages({ of: client, list });
      },
      () => {
        // Non-fatal: the list itself says what went wrong.
      },
    );
    return () => gone.abort();
  }, [client, state?.kind, onList]);

  const reloadSession = useCallback(() => {
    setState(undefined);
    const next = client.fresh();
    setClient(next);
    void boot(next, browserBootPlace()).then((outcome) => {
      setState(outcome);
      if (outcome.kind === "ready") {
        setPathname(window.location.pathname);
      }
    });
  }, [client]);

  // Every refusal with a 401 comes here (02-sessions §2.3 «An open page whose session expired»).
  const again = useSignInAgain(client, {
    onSignedOut: (login) => setState({ kind: "signed_out", login }),
    onLeaving: () => setState({ kind: "signing_in" }),
    opened: () => openedBlocks.current,
  });
  const {
    refused: handleUnauthorized,
    back,
    pending: toReadAgain,
    signingOut: personSignsOut,
    notSignedOut,
  } = again;

  // Another tab signed in as another user: this page's requests are refused from then on, and it
  // becomes that user's page, with a client of its own (02-sessions §3.1).
  const userId = state?.kind === "ready" ? state.session.user.id : undefined;
  const cookieSession = state?.kind === "ready" && state.session.mode === "server";
  useEffect(() => {
    if (userId === undefined || !cookieSession) return;
    let gone = false;
    let again: ReturnType<typeof setTimeout> | undefined;
    client.onUserChange = (session: WebSession) => {
      if (gone) return;
      setClient(client.fresh(session));
      setState({ kind: "ready", session });
    };
    const later = () => {
      clearTimeout(again);
      if (!gone) again = setTimeout(check, SESSION_RETRY_MS);
    };
    const check = () => {
      clearTimeout(again);
      client.readSession().then(
        (now) => {
          if (!gone && now.user.id === userId) back();
        },
        (e: unknown) => {
          if (gone) return;
          if (e instanceof WebError && e.status === 401) handleUnauthorized(e.login, e.reason);
          else later();
        },
      );
    };
    // Expired in the background, or waiting for the person to sign in in another tab.
    const checkIfDue = () => {
      if (document.visibilityState !== "hidden" && toReadAgain()) check();
    };
    client.onSessionUnread = later;
    const stop = announceUser(browserSharing().channel, userId, check, () => {
      if (toReadAgain()) check();
    });
    // Restored by the browser as it was left (its back/forward cache): it heard nothing meanwhile.
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) check();
    };
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", checkIfDue);
    return () => {
      gone = true;
      clearTimeout(again);
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", checkIfDue);
      stop();
      client.onUserChange = undefined;
      client.onSessionUnread = undefined;
    };
  }, [client, userId, cookieSession, handleUnauthorized, back, toReadAgain]);

  const navigate = useCallback(
    (nextPath: string, to?: NavigateOptions) => {
      otherPage();
      if (to?.replace === true) {
        window.history.replaceState(to.state ?? null, "", nextPath);
      } else if (window.location.pathname !== nextPath) {
        window.history.pushState(to?.state ?? null, "", nextPath);
      }
      setPathname(nextPath);
      setRemovedSlot(undefined);
      window.scrollTo({ top: 0 });
    },
    [otherPage],
  );

  const handleSignOut = useCallback(async () => {
    if (signingOut) return;
    setSigningOut(true);
    setSignOutError(null);
    personSignsOut();
    try {
      await client.logout();
      client.asked.clear();
      const outcome = await boot(client, browserBootPlace());
      setState(outcome);
    } catch (err) {
      if (err instanceof WebError && err.status === 401) {
        setState({ kind: "signed_out", login: err.login });
      } else {
        // Keep the current active session intact and surface the error instead of faking signed_out.
        notSignedOut();
        setSignOutError(err instanceof WebError ? `${err.message} (${err.code})` : String(err));
      }
    } finally {
      setSigningOut(false);
    }
  }, [client, signingOut, personSignsOut, notSignedOut]);

  const s = getStrings(locale);
  const route = parseRoute(pathname);
  const currentPath = viewerPath(window.location);
  // Nothing is behind what is read: only signing in has the canvas.
  const reading = state === undefined || state.kind === "ready";
  const rail = state === undefined || state.kind === "ready";
  useViewerTitle(
    locale,
    state?.kind === "ready"
      ? routeTitle(locale, route.kind)
      : state?.kind === "signed_out"
        ? hasSignedOut()
          ? s.youSignedOut
          : s.signedOutTitle
        : state?.kind === "failed"
          ? s.genericErrorTitle
          : s.loading,
  );
  // Nothing is shared in local mode: its addresses are of no page there.
  const served = state?.kind === "ready" && state.session.mode === "server";
  const missing =
    route.kind === "not_found" ||
    (!served && (route.kind === "shared_list" || route.kind === "shared_open"));
  const activeSession = state?.kind === "ready" ? state.session : undefined;

  return (
    <div className={`wv-shell ${reading ? "is-data" : ""} ${rail ? "has-rail" : ""}`}>
      {!reading && <AsciiAmbientCanvas theme={theme} />}
      <TopBar
        rail={rail}
        session={activeSession}
        theme={theme}
        locale={locale}
        activeSection={routeSection(route)}
        pages={state?.kind === "ready" && pages?.of === client ? pages.list : []}
        openPage={route.kind === "artifact" ? route.id : undefined}
        pendingCount={state?.kind === "ready" && pending?.of === client ? pending.total : 0}
        signingOut={signingOut}
        onNavigate={navigate}
        onThemeChange={setTheme}
        onLocaleChange={setLocale}
        onSignOut={() => {
          if (client.asked.list().some((x) => !isSettled(x))) setLeaving(true);
          else void handleSignOut();
        }}
        onOwnName={() => setNaming(client)}
      />
      {naming === client && served && (
        <NameDialog
          client={client}
          locale={locale}
          onClose={() => setNaming(undefined)}
          onDone={() => setNaming(undefined)}
          onUnauthorized={handleUnauthorized}
        />
      )}
      {leaving && state?.kind === "ready" && (
        <LeaveDialog
          client={client}
          locale={locale}
          run={async () => {
            await handleSignOut();
            setLeaving(false);
          }}
          onClose={() => setLeaving(false)}
          onUnauthorized={handleUnauthorized}
        />
      )}

      <Main key={`${userId ?? ""} ${again.epoch}`} me={userId} renew={again.renew}>
        <span className="wv-eng-tk is-tl" aria-hidden="true" />
        <span className="wv-eng-tk is-tr" aria-hidden="true" />
        {signOutError !== null && (
          <div className="wv-banner wv-banner-bad" role="alert">
            <span>{signOutError}</span>
            <button
              type="button"
              className="wv-btn wv-btn-sm"
              onClick={() => setSignOutError(null)}
            >
              {s.close}
            </button>
          </div>
        )}

        {(state === undefined || state.kind === "signing_in") && (
          <div className="ss-empty-compact">{s.loading}</div>
        )}

        {state?.kind === "signed_out" && isCodeFailure(state.failed) && (
          <CodeFailedView
            code={state.failed ?? "code_invalid"}
            login={state.login}
            currentPath={currentPath}
            locale={locale}
            onRetry={reloadSession}
          />
        )}

        {state?.kind === "signed_out" && !isCodeFailure(state.failed) && (
          <SignedOutView
            login={state.login}
            currentPath={currentPath}
            asked={route.kind === "shared_open"}
            locale={locale}
            onRetry={() => {
              const { opened } = readFragment(window.location.hash);
              if (route.kind === "shared_open" && opened !== undefined && "token" in opened)
                openAgain(opened);
              else void reloadSession();
            }}
          />
        )}

        {state?.kind === "failed" && isCodeFailure(state.error) && (
          <CodeFailedView
            code={state.error}
            login={undefined}
            currentPath={currentPath}
            locale={locale}
            onRetry={reloadSession}
          />
        )}

        {state?.kind === "failed" && !isCodeFailure(state.error) && (
          <FatalErrorView code={state.error} locale={locale} onRetry={reloadSession} />
        )}

        {state?.kind === "ready" && route.kind === "slots" && (
          <SlotsListPage
            client={client}
            locale={locale}
            removed={removedSlot}
            onOpenSlot={(id) => navigate(slotPath(id))}
            onOpenTable={(sid, tid) => navigate(tablePath(sid, tid))}
            onOpenPending={() => navigate(pendingListPath())}
            onUnauthorized={handleUnauthorized}
          />
        )}

        {state?.kind === "ready" && route.kind === "slot" && (
          <SlotDetailPage
            key={route.slotId}
            client={client}
            slotId={route.slotId}
            locale={locale}
            onGoSlots={() => navigate(slotsPath())}
            onRemoved={(name) => {
              navigate(slotsPath());
              setRemovedSlot(name);
            }}
            onOpenTable={(sid, tid) => navigate(tablePath(sid, tid))}
            onOpenArtifact={(id) => navigate(artifactPath(id))}
            onOpenPending={() => navigate(pendingListPath())}
            onUnauthorized={handleUnauthorized}
          />
        )}

        {state?.kind === "ready" && route.kind === "table" && (
          <TableDetailPage
            key={`${route.slotId}/${route.tableId}`}
            client={client}
            slotId={route.slotId}
            tableId={route.tableId}
            locale={locale}
            onGoSlots={() => navigate(slotsPath())}
            onOpenSlot={(id) => navigate(slotPath(id))}
            onOpenRow={(sid, tid, rid, state) => navigate(rowPath(sid, tid, rid), { state })}
            onOpenPendingItem={(itemId) => navigate(pendingItemPath(itemId))}
            onUnauthorized={handleUnauthorized}
          />
        )}

        {state?.kind === "ready" && route.kind === "row" && (
          <RowDetailPage
            key={`${route.slotId}/${route.tableId}`}
            client={client}
            slotId={route.slotId}
            tableId={route.tableId}
            rowId={route.rowId}
            locale={locale}
            onGoSlots={() => navigate(slotsPath())}
            onOpenSlot={(id) => navigate(slotPath(id))}
            onOpenTable={(sid, tid, state) => navigate(tablePath(sid, tid), { state })}
            onStepRow={(rid, state) =>
              navigate(rowPath(route.slotId, route.tableId, rid), { state, replace: true })
            }
            onOpenPendingItem={(itemId) => navigate(pendingItemPath(itemId))}
            onPendingMutated={refreshPendingCount}
            onUnauthorized={handleUnauthorized}
          />
        )}

        {state?.kind === "ready" && route.kind === "pending_list" && (
          <PendingListPage
            client={client}
            locale={locale}
            onOpenItem={(itemId) => navigate(pendingItemPath(itemId))}
            onPendingCountChange={showPendingCount}
            onUnauthorized={handleUnauthorized}
          />
        )}

        {state?.kind === "ready" && route.kind === "pending_item" && (
          <PendingDetailPage
            key={route.itemId}
            client={client}
            itemId={route.itemId}
            sessionMode={state.session.mode}
            locale={locale}
            onGoPendingList={() => navigate(pendingListPath())}
            onOpenPendingItem={(itemId) => navigate(pendingItemPath(itemId))}
            onPendingMutated={refreshPendingCount}
            onUnauthorized={handleUnauthorized}
          />
        )}

        {state?.kind === "ready" && route.kind === "artifacts" && (
          <ArtifactListPage
            client={client}
            locale={locale}
            onOpenArtifact={(id) => navigate(artifactPath(id))}
            onOpenShared={
              state.session.mode === "server" ? () => navigate(sharedListPath()) : undefined
            }
            onUnauthorized={handleUnauthorized}
          />
        )}

        {served && route.kind === "shared_list" && (
          <SharedListPage
            client={client}
            locale={locale}
            onGoArtifacts={() => navigate(artifactsPath())}
            onOpen={(share) => window.location.assign(relayAddress({ opened: { share } }))}
            onUnauthorized={handleUnauthorized}
          />
        )}

        {served && route.kind === "shared_open" && (
          <RelayPage
            client={client}
            {...(route.share !== undefined ? { share: route.share } : {})}
            account={state.session.user.name}
            locale={locale}
            onOtherAccount={() => void handleSignOut()}
            onUnauthorized={handleUnauthorized}
          />
        )}

        {state?.kind === "ready" && route.kind === "artifact" && (
          <ArtifactDetailPage
            key={route.id}
            client={client}
            artifactId={route.id}
            userId={state.session.user.id}
            serviceVersion={state.session.version}
            shareable={state.session.mode === "server"}
            theme={theme}
            locale={locale}
            onBack={() => navigate(artifactsPath())}
            onDeleted={() => navigate(artifactsPath())}
            onOpenPendingItem={(itemId) => navigate(pendingItemPath(itemId))}
            onUnauthorized={handleUnauthorized}
            openedAtFirst={left.current?.opened}
            onOpenedChange={(ids) => {
              openedBlocks.current = ids;
            }}
          />
        )}

        {state?.kind === "ready" && route.kind === "reads" && (
          <ReadsPage client={client} locale={locale} onUnauthorized={handleUnauthorized} />
        )}

        {state?.kind === "ready" && route.kind === "connections" && (
          <ConnectionsPage client={client} locale={locale} onUnauthorized={handleUnauthorized} />
        )}

        {state?.kind === "ready" && missing && (
          <NotFoundView locale={locale} onGoHome={() => navigate(artifactsPath())} />
        )}
      </Main>
      {again.asking !== undefined && state?.kind === "ready" && (
        <ExpiredDialog
          path={currentPath}
          locale={locale}
          onHere={() => again.goNow(again.asking as string)}
          onClose={again.dismiss}
        />
      )}
    </div>
  );
}
