// The sandboxed page's content (docs/spec/12-artifacts/07-public-links.md «8. The sandboxed page,
// the relay page and the endpoints», 13-web-viewer/05-browsing.md «Shared with me»): someone else's
// Artifact, by a link's token or a view credential. When it checks again, and what is taken away,
// is ../shared-refresh.ts.

import {
  ArtifactBlocks,
  Freshness,
  ParamsBar,
  type ThemeMode,
  type ViewerLocale,
} from "@fluxvita/saveslot-ui";
import { formatInstantShort } from "@fluxvita/saveslot-ui/i18n";
import { type ReactNode, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { SharedRefresh } from "../shared-refresh.ts";
import { WebError } from "../web-error.ts";
import type { Fragment } from "./address.ts";
import { evaluatePublic, evaluateShared } from "./evaluate.ts";
import { sandboxStrings } from "./i18n.ts";

const textOf = (v: unknown): string => (typeof v === "string" ? v : "");

/** One thing said in the middle of the page, with what can be done about it. */
export function Said({
  title,
  children,
}: {
  readonly title: string;
  readonly children?: ReactNode;
}) {
  return (
    <section className="wv-center-stage" role="status">
      <h1>{title}</h1>
      {children}
    </section>
  );
}

export function SandboxPage({
  given,
  theme,
  locale,
  onChosen,
  onRelay,
}: {
  /** What the address held when the page was loaded. */
  readonly given: Fragment;
  readonly theme: ThemeMode;
  readonly locale: ViewerLocale;
  /** Kept in the address, for when the page is loaded again. */
  readonly onChosen: (chosen: Fragment["chosen"]) => void;
  /** To the relay page, which asks for a session and gives a credential. */
  readonly onRelay: (chosen: Fragment["chosen"]) => void;
}) {
  const s = sandboxStrings(locale);
  const { view: credential, opened } = given;
  const token = opened !== undefined && "token" in opened ? opened.token : undefined;
  const [refused, setRefused] = useState(false);
  const page = useMemo(() => {
    let taken = false;
    return new SharedRefresh({
      evaluate: async (o) => {
        if (credential === undefined) return evaluatePublic(token ?? "", o);
        try {
          const r = await evaluateShared(credential, o);
          taken = true;
          return r;
        } catch (e) {
          // Any other refusal is of one that was good.
          if (e instanceof WebError && e.status !== 401 && e.code !== "rate_limited") taken = true;
          throw e;
        }
      },
      hidden: () => document.visibilityState === "hidden",
      // For a new one, once its hour is over. One never good is not replaced by itself: the two
      // pages would send each other back and forth.
      onUnauthorized: (chosen) => (taken ? onRelay(chosen) : setRefused(true)),
      onDropped: onChosen,
      ...(credential !== undefined && given.chosen !== undefined ? { params: given.chosen } : {}),
    });
  }, [credential, token, given, onChosen, onRelay]);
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
  // Not public, or not a link at all: the relay page tells which, to who may know. With a
  // credential the person is asked instead, or the two pages would send each other back and forth.
  const leaves = state.kind === "gone" && credential === undefined;
  useEffect(() => {
    if (leaves) onRelay(undefined);
  }, [leaves, onRelay]);

  const { evaluation, failed } = state;
  const view = evaluation?.view;
  const title = textOf(view?.["title"]) || s.untitled;
  useEffect(() => {
    document.title = view === undefined ? "SaveSlot" : `${title} · SaveSlot`;
  }, [view, title]);

  const again = (onClick: () => void) => (
    <button type="button" className="wv-btn wv-btn-sm" disabled={state.checking} onClick={onClick}>
      {s.again}
    </button>
  );
  const check = () => void page.check();
  if (evaluation === undefined || view === undefined) {
    if (refused || (state.kind === "gone" && !leaves))
      return (
        <Said title={s.gone}>
          <p>{s.goneWhat}</p>
          <div className="wv-center-actions">{again(() => onRelay(given.chosen))}</div>
        </Said>
      );
    if (state.kind === "unavailable" || (failed !== undefined && !leaves))
      return (
        <Said title={state.kind === "unavailable" ? s.notAvailable : s.unreadTitle}>
          <p>{state.kind === "unavailable" ? s.notAvailableWhat : why(failed, s.unread)}</p>
          <div className="wv-center-actions">
            {/* While what is public is paused, somebody added may still see it. */}
            {state.kind === "unavailable" && credential === undefined && (
              <button
                type="button"
                className="wv-btn wv-btn-sm wv-btn-primary"
                onClick={() => onRelay(undefined)}
              >
                {s.signIn}
              </button>
            )}
            {again(check)}
          </div>
        </Said>
      );
    return <div className="ss-empty-compact">{s.loading}</div>;
  }

  const description = textOf(view["description"]);
  const freshness = (
    <Freshness
      evaluation={evaluation}
      {...(state.unchangedAt !== undefined ? { unchangedAt: state.unchangedAt } : {})}
      refreshing={state.checking}
      locale={locale}
      onRefresh={check}
    />
  );
  const hasParams = credential !== undefined && Object.keys(view["params"] ?? {}).length > 0;
  return (
    <>
      <p className="wv-banner wv-banner-neutral" data-testid="by-a-user">
        <span>
          {s.byAUser}
          {credential !== undefined && (
            <>
              {" "}
              {"from" in evaluation && typeof evaluation.from === "string"
                ? s.from(evaluation.from)
                : s.fromNone}{" "}
              {s.whoLooked}
            </>
          )}
        </span>
      </p>
      <div className="wv-detail-page">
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
          </div>
          {!hasParams && <div className="wv-detail-actions">{freshness}</div>}
        </header>
        {failed !== undefined && (
          <div className="wv-banner wv-banner-bad" role="alert">
            <span>
              {(state.earlierChoice === true ? s.notUpdatedForChoice : s.notUpdated)(
                formatInstantShort(evaluation.at, locale),
              )}{" "}
              {why(failed, s.unread)}
            </span>
            {again(check)}
          </div>
        )}
        {hasParams && (
          <div className="wv-controls-strip">
            <ParamsBar
              spec={view}
              evaluation={evaluation}
              {...(state.params !== undefined ? { chosen: state.params } : {})}
              locale={locale}
              onChange={(params) => {
                onChosen(params);
                void page.choose(params);
              }}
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
    </>
  );
}

/** Why the last check gave nothing: only that it can be tried again, when that is all there is. */
function why(failed: unknown, unread: string): string {
  const passing =
    !(failed instanceof WebError) ||
    failed.code === "unavailable" ||
    failed.code === "rate_limited";
  return passing ? unread : `${failed.message} (${failed.code})`;
}
