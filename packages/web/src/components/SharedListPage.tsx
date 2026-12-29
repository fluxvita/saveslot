// What other accounts share with this one (`/shared`, docs/spec/13-web-viewer/05-browsing.md «Shared
// with me»): who shares it by the name they gave themselves, and whether it can be seen now.

import type { SharedEntry, SharedListResult } from "@fluxvita/saveslot-contract";
import { useCallback } from "react";
import type { WebClient } from "../client.ts";
import { useCursorList } from "../hooks/useCursorList.ts";
import { formatInstantFull, formatInstantShort, getStrings, type ViewerLocale } from "../i18n.ts";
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
      <nav className="wv-breadcrumb" aria-label="Breadcrumb">
        <button type="button" className="wv-crumb-link" onClick={onGoArtifacts}>
          {s.navArtifacts}
        </button>
        <span className="wv-crumb-sep" aria-hidden="true">
          /
        </span>
        <span className="wv-crumb-current">{t.heading}</span>
      </nav>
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
  const why = x.available === false ? t.notAvailable : x.unavailable ? t.unread : undefined;
  return (
    <button type="button" className="wv-artifact-card" onClick={() => onOpen(x.share)}>
      <span className="wv-artifact-icon" aria-hidden="true">
        <PageDocIcon />
      </span>
      <div className="wv-artifact-body">
        <div className="wv-artifact-card-top">
          <h2 className="wv-artifact-card-title">{x.title ?? why ?? who}</h2>
        </div>
        <div className="wv-artifact-card-meta">
          <span>{who}</span>
          {x.confirmed_at !== undefined && (
            <span className="num" title={formatInstantFull(x.confirmed_at, locale)}>
              {t.since(formatInstantShort(x.confirmed_at, locale))}
            </span>
          )}
        </div>
      </div>
      <ChevronRightIcon className="wv-artifact-arrow" />
    </button>
  );
}
