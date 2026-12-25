// The state of a list paged with a cursor (cursor-list.ts): its first page is read when the page
// opens and when a filter changes, the later ones when the person asks.

import { useCallback, useEffect, useRef, useState } from "react";
import { type CursorPage, loadCursorPage } from "../cursor-list.ts";
import { RequestGate } from "../request-gate.ts";

export interface CursorList<R> {
  /** The pages read so far, the first one first. */
  readonly pages: readonly R[];
  readonly loading: boolean;
  readonly loadingMore: boolean;
  readonly error: string | null;
  readonly nextCursor: string | undefined;
  readonly reload: () => void;
  readonly loadMore: () => void;
}

/** `read` changes with the filters (`useCallback`); `scope` is the filters as one text. */
export function useCursorList<R extends CursorPage>(o: {
  readonly scope: string;
  readonly read: (cursor: string | undefined, signal: AbortSignal) => Promise<R>;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}): CursorList<R> {
  const { scope, read, onUnauthorized } = o;
  const [pages, setPages] = useState<readonly R[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const gateRef = useRef<RequestGate | null>(null);
  if (gateRef.current === null) gateRef.current = new RequestGate();

  const load = useCallback(
    (cursor?: string) => {
      const gate = gateRef.current;
      if (gate === null) return;
      void loadCursorPage(gate, scope, read, cursor, {
        onStart: (append) => {
          setError(null);
          setLoading(!append);
          setLoadingMore(append);
        },
        onSuccess: (page, append) => setPages((prev) => (append ? [...prev, page] : [page])),
        onUnauthorized,
        onError: setError,
        onFinally: () => {
          setLoading(false);
          setLoadingMore(false);
        },
      });
    },
    [scope, read, onUnauthorized],
  );

  useEffect(() => {
    setPages([]);
    load();
    return () => gateRef.current?.abort();
  }, [load]);

  const nextCursor = pages.at(-1)?.next_cursor;
  return {
    pages,
    loading,
    loadingMore,
    error,
    nextCursor,
    reload: () => load(),
    loadMore: () => {
      if (nextCursor !== undefined) load(nextCursor);
    },
  };
}
