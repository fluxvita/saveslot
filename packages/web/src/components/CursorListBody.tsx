// What a list paged with a cursor shows around its rows: an error with a way to read again, the
// first load, no rows, and the button for the next page.

import type { ReactNode } from "react";
import type { CursorList } from "../hooks/useCursorList.ts";
import { getStrings, type ViewerLocale } from "../i18n.ts";

export function CursorListBody<R>({
  list,
  count,
  emptyTitle,
  emptyDesc,
  locale,
  children,
}: {
  readonly list: CursorList<R>;
  /** The rows shown. */
  readonly count: number;
  readonly emptyTitle: string;
  readonly emptyDesc: string;
  readonly locale: ViewerLocale;
  readonly children: ReactNode;
}) {
  const s = getStrings(locale);
  return (
    <>
      {list.error !== null && (
        <div className="wv-banner wv-banner-bad" role="alert">
          <span>{list.error}</span>
          <button type="button" className="wv-btn wv-btn-sm" onClick={list.reload}>
            {s.retry}
          </button>
        </div>
      )}
      {count > 0 ? (
        <>
          {children}
          {list.nextCursor !== undefined && (
            <div className="wv-load-more">
              <button
                type="button"
                className="wv-btn"
                disabled={list.loadingMore}
                onClick={list.loadMore}
              >
                {list.loadingMore ? s.loading : s.loadMore}
              </button>
            </div>
          )}
        </>
      ) : list.loading ? (
        <div className="ss-empty-compact">{s.loading}</div>
      ) : (
        list.error === null && (
          <section className="wv-center-stage">
            <h2>{emptyTitle}</h2>
            <p>{emptyDesc}</p>
          </section>
        )
      )}
    </>
  );
}
