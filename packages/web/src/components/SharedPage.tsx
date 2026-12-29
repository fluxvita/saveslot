// An Artifact someone else shares (`/shared/{share_id}`, docs/spec/13-web-viewer/05-browsing.md
// «Shared with me»): what the owner lets this account see and nothing that leads to the rest of
// theirs. When it checks again, and what is taken away, is ../shared-refresh.ts.

import { ArtifactBlocks, Freshness, ParamsBar, type ThemeMode } from "@fluxvita/saveslot-ui";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { type WebClient, WebError } from "../client.ts";
import { formatInstantShort, getStrings, type ViewerLocale } from "../i18n.ts";
import { formatError } from "../pending-helpers.ts";
import { SharedRefresh } from "../shared-refresh.ts";
import { useViewerTitle } from "../viewer-title.ts";
import { NotFoundView } from "./NotFoundView.tsx";

export function SharedPage({
  client,
  share,
  theme,
  locale,
  onGoList,
  onGoHome,
  onUnauthorized,
}: {
  readonly client: WebClient;
  readonly share: string;
  readonly theme: ThemeMode;
  readonly locale: ViewerLocale;
  readonly onGoList: () => void;
  readonly onGoHome: () => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}) {
  const s = getStrings(locale);
  const t = s.shared;
  const page = useMemo(
    () =>
      new SharedRefresh({
        evaluate: (o) => client.evaluateShared(share, o),
        hidden: () => document.visibilityState === "hidden",
        onUnauthorized,
      }),
    [client, share, onUnauthorized],
  );
  const state = useSyncExternalStore(page.subscribe, page.state, page.state);
  useEffect(() => {
    void page.open();
    const seen = () => page.seen();
    document.addEventListener("visibilitychange", seen);
    return () => {
      document.removeEventListener("visibilitychange", seen);
      page.dispose();
    };
  }, [page]);

  const { evaluation, failed } = state;
  const view = evaluation?.view;
  const title = textOf(view?.["title"]) || t.heading;
  useViewerTitle(
    locale,
    state.kind === "gone"
      ? s.notFoundTitle
      : state.kind === "none" && failed === undefined
        ? s.loading
        : title,
  );
  if (state.kind === "gone") return <NotFoundView locale={locale} onGoHome={onGoHome} />;

  const crumbs = (
    <nav className="wv-breadcrumb" aria-label="Breadcrumb">
      <button type="button" className="wv-crumb-link" onClick={onGoList}>
        {t.heading}
      </button>
      {evaluation !== undefined && (
        <>
          <span className="wv-crumb-sep" aria-hidden="true">
            /
          </span>
          <span className="wv-crumb-current">{title}</span>
        </>
      )}
    </nav>
  );
  const again = (
    <button
      type="button"
      className="wv-btn wv-btn-sm"
      disabled={state.checking}
      onClick={() => void page.check()}
    >
      {s.retry}
    </button>
  );
  if (evaluation === undefined || view === undefined) {
    return (
      <div className="wv-detail-page">
        {crumbs}
        {state.kind === "none" && failed === undefined ? (
          <div className="ss-empty-compact">{s.loading}</div>
        ) : (
          <section className="wv-center-stage" role="status">
            <h1>{state.kind === "unavailable" ? t.notAvailable : t.unreadTitle}</h1>
            {state.kind !== "unavailable" && <p>{whyUnread(failed, locale)}</p>}
            <div className="wv-center-actions">{again}</div>
          </section>
        )}
      </div>
    );
  }

  const description = textOf(view["description"]);
  const freshness = (
    <Freshness
      evaluation={evaluation}
      {...(state.unchangedAt !== undefined ? { unchangedAt: state.unchangedAt } : {})}
      refreshing={state.checking}
      locale={locale}
      onRefresh={() => void page.check()}
    />
  );
  const hasParams = Object.keys(view["params"] ?? {}).length > 0;
  return (
    <div className="wv-detail-page">
      {crumbs}
      <header className="wv-detail-head">
        <div className="wv-detail-title-col">
          <div className="wv-detail-title-row">
            <h1 className="wv-detail-title">{title}</h1>
          </div>
          {description !== "" && (
            <p className="wv-detail-desc" title={description}>
              {description}
            </p>
          )}
          <p className="wv-hint-text">
            {evaluation.from !== undefined
              ? `${t.from(evaluation.from)} · ${t.unverified}`
              : t.fromNone}
          </p>
        </div>
        {!hasParams && <div className="wv-detail-actions">{freshness}</div>}
      </header>
      {failed !== undefined && (
        <div className="wv-banner wv-banner-bad" role="alert">
          <span>
            {(state.earlierChoice === true ? t.notUpdatedForChoice : t.notUpdated)(
              formatInstantShort(evaluation.at, locale),
            )}{" "}
            {whyUnread(failed, locale)}
          </span>
          {again}
        </div>
      )}
      {hasParams && (
        <div className="wv-controls-strip">
          <ParamsBar
            spec={view}
            evaluation={evaluation}
            {...(state.params !== undefined ? { chosen: state.params } : {})}
            locale={locale}
            onChange={(params) => void page.choose(params)}
          />
          {freshness}
        </div>
      )}
      <ArtifactBlocks
        rawBlocks={Array.isArray(view["blocks"]) ? view["blocks"] : []}
        evaluation={evaluation}
        mode={theme}
        locale={locale}
        specVersion={view["spec_version"]}
      />
    </div>
  );
}

const textOf = (v: unknown): string => (typeof v === "string" ? v : "");

/** Why the last check gave nothing: only that it can be tried again, when that is all there is. */
function whyUnread(failed: unknown, locale: ViewerLocale): string {
  const passing =
    !(failed instanceof WebError) ||
    failed.code === "unavailable" ||
    failed.code === "rate_limited";
  return passing ? getStrings(locale).shared.unread : formatError(failed);
}
