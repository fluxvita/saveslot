// What other accounts share with this one (`/shared`, docs/spec/13-web-viewer/05-browsing.md «Shared
// with me»): who shares it by their masked address, and whether it can be seen now.

import type { SharedEntry, SharedListResult } from "@fluxvita/saveslot-contract";
import { useCallback } from "react";
import type { WebClient } from "../client.ts";
import { useCursorList } from "../hooks/useCursorList.ts";
import { formatInstantFull, formatInstantShort, getStrings, type ViewerLocale } from "../i18n.ts";
import { artifactsPath } from "../routes.ts";
import { Breadcrumb } from "./Breadcrumb.tsx";
import { CursorListBody } from "./CursorListBody.tsx";
import { ChevronRightIcon, PageDocIcon, RefreshIcon } from "./Icons.tsx";

export function SharedListPage({
  client,
  locale,
  onGoArtifacts,
  onOpen,
  onUnauthorized,
}: {
  readonly client: WebClient;
  readonly locale: ViewerLocale;
  readonly onGoArtifacts: () => void;
  readonly onOpen: (share: string) => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}) {
  const s = getStrings(locale);
  const t = s.shared;
  const read = useCallback(
    async (cursor: string | undefined, signal: AbortSignal) => {
      const { cursor: next, ...page }: SharedListResult = await client.listShared({
        ...(cursor !== undefined ? { cursor } : {}),
        signal,
      });
      return { ...page, ...(next !== undefined ? { next_cursor: next } : {}) };
    },
    [client],
  );
  const list = useCursorList({ scope: "shared", read, onUnauthorized });
  const entries = list.pages.flatMap((p) => p.shared);
  return (
    <div className="wv-list-page">
      <Breadcrumb
        above={[{ label: s.navArtifacts, href: artifactsPath(), onOpen: onGoArtifacts }]}
        current={t.heading}
        locale={locale}
      />
      <div className="wv-list-head">
        <div>
          <h1>{t.heading}</h1>
          <p className="wv-list-sub">{t.subtitle}</p>
        </div>
        <button
          type="button"
          className="wv-icon-btn"
          aria-label={s.refreshNow}
          title={s.refreshNow}
          onClick={list.reload}
        >
          <RefreshIcon className={list.loading ? "wv-spin" : undefined} />
        </button>
      </div>
      <CursorListBody
        list={list}
        // A page may be short, or empty, with more to come: a share that ended is left out of it.
        count={list.nextCursor !== undefined ? Math.max(1, entries.length) : entries.length}
        emptyTitle={t.emptyTitle}
        emptyDesc={t.emptyDesc}
        locale={locale}
      >
        <div className="wv-artifact-grid">
          {entries.map((x) => (
            <SharedCard key={x.share} entry={x} locale={locale} onOpen={onOpen} />
          ))}
        </div>
      </CursorListBody>
    </div>
  );
}

function SharedCard({
  entry: x,
  locale,
  onOpen,
}: {
  readonly entry: SharedEntry;
  readonly locale: ViewerLocale;
  readonly onOpen: (share: string) => void;
}) {
  const t = getStrings(locale).shared;
  const who = x.from !== undefined ? t.from(x.from) : t.fromNone;
  const unavailable = x.available === false || x.unavailable === true;
  const why = x.available === false ? t.notAvailable : x.unavailable ? t.unread : undefined;
  const badge =
    x.available === false ? t.notAvailableBadge : x.unavailable ? t.unreadBadge : undefined;
  return (
    <button
      type="button"
      className={`wv-artifact-card wv-shared-card${unavailable ? " is-unavailable" : ""}`}
      onClick={() => onOpen(x.share)}
    >
      <span className="wv-artifact-icon" aria-hidden="true">
        <PageDocIcon />
      </span>
      <div className="wv-artifact-body">
        <div className="wv-artifact-card-top">
          {x.title !== undefined ? (
            <h2 className="wv-artifact-card-title">{x.title}</h2>
          ) : (
            <div className="wv-shared-card-unavailable">
              {badge !== undefined && <span className="wv-shared-card-badge">{badge}</span>}
              <span className="wv-shared-card-reason">{why ?? who}</span>
            </div>
          )}
        </div>
        <div className="wv-artifact-card-meta wv-shared-card-meta">
          <span>{who}</span>
          {x.added_at !== undefined && (
            <>
              <span aria-hidden="true">·</span>
              <span className="num" title={formatInstantFull(x.added_at, locale)}>
                {t.since(formatInstantShort(x.added_at, locale))}
              </span>
            </>
          )}
        </div>
      </div>
      <ChevronRightIcon className="wv-artifact-arrow" />
    </button>
  );
}
