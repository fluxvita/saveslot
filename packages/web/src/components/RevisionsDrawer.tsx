// Revision history drawer (`POST /web/artifacts/{id}/restore`).
// Restores only revisions whose query part matches the current revision; gracefully handles
// `queries_same: false` (when returned by the service) and `queries_need_agent` refusals.

import type { ArtifactRevisionEntry } from "@fluxvita/saveslot-contract";
import { useState } from "react";
import { type WebClient, WebError } from "../client.ts";
import { useWho } from "../hooks/useWho.ts";
import { formatInstantFull, formatInstantShort, getStrings, type ViewerLocale } from "../i18n.ts";
import { Overlay } from "./Overlay.tsx";

export function RevisionsDrawer({
  client,
  artifactId,
  currentRev,
  baseRev,
  initialRevisions,
  initialNextCursor,
  locale,
  onClose,
  onRestored,
  onOutdated,
  onUnauthorized,
}: {
  readonly client: WebClient;
  readonly artifactId: string;
  readonly currentRev: number;
  readonly baseRev: string;
  readonly initialRevisions: readonly ArtifactRevisionEntry[];
  readonly initialNextCursor: string | undefined;
  readonly locale: ViewerLocale;
  readonly onClose: () => void;
  readonly onRestored: (newRev: number) => void;
  readonly onOutdated: () => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}) {
  const s = getStrings(locale);
  const who = useWho(locale);
  const [revisions, setRevisions] = useState<readonly ArtifactRevisionEntry[]>(initialRevisions);
  const [nextCursor, setNextCursor] = useState<string | undefined>(initialNextCursor);
  const [loadingMore, setLoadingMore] = useState(false);
  const [confirmRev, setConfirmRev] = useState<number | null>(null);
  const [restoringRev, setRestoringRev] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [outdated, setOutdated] = useState(false);

  const handleLoadMore = async () => {
    if (nextCursor === undefined || loadingMore) return;
    setLoadingMore(true);
    setError(null);
    try {
      const res = await client.getArtifact(artifactId, { cursor: nextCursor });
      setRevisions((prev) => [...prev, ...res.revisions]);
      setNextCursor(res.next_cursor);
    } catch (err) {
      if (err instanceof WebError && err.status === 401) {
        onUnauthorized(err.login, err.reason);
        return;
      }
      setError(err instanceof WebError ? `${err.message} (${err.code})` : String(err));
    } finally {
      setLoadingMore(false);
    }
  };

  const handleRestore = async (toRev: number) => {
    setRestoringRev(toRev);
    setError(null);
    setOutdated(false);
    try {
      const res = await client.restoreArtifact(artifactId, { base_rev: baseRev, to_rev: toRev });
      setConfirmRev(null);
      onRestored(res.rev);
    } catch (err) {
      if (err instanceof WebError && err.status === 401) {
        onUnauthorized(err.login, err.reason);
        return;
      }
      if (err instanceof WebError && (err.status === 409 || err.code === "artifact_outdated")) {
        setOutdated(true);
        setError(s.conflictReloadMsg);
      } else if (
        err instanceof WebError &&
        (err.code === "queries_need_agent" || err.reason === "queries_need_agent")
      ) {
        setError(s.queriesNeedAgentMsg);
      } else {
        setError(err instanceof WebError ? `${err.message} (${err.code})` : String(err));
      }
    } finally {
      setRestoringRev(null);
    }
  };

  return (
    <Overlay label={s.revisionsTitle} onEscape={onClose}>
      <div className="wv-drawer" data-unsaved={restoringRev !== null ? "" : undefined}>
        <div className="wv-drawer-head">
          <h2>{s.revisionsTitle}</h2>
          <button type="button" className="wv-btn wv-btn-sm" onClick={onClose}>
            {s.close}
          </button>
        </div>

        <div className="wv-drawer-body">
          <p className="wv-hint-text">{s.revisionsHint}</p>

          {error !== null && (
            <div className="wv-banner wv-banner-bad" role="alert">
              <span>{error}</span>
              {outdated && (
                <button type="button" className="wv-btn wv-btn-sm" onClick={onOutdated}>
                  {s.reloadLatest}
                </button>
              )}
            </div>
          )}

          {revisions.length === 0 ? (
            <div className="ss-empty-compact">{s.noRevisions}</div>
          ) : (
            revisions.map((r) => {
              const isCurrent = r.rev === currentRev;
              const blockedByQuery = r.queries_same === false;
              const isConfirming = confirmRev === r.rev;
              return (
                <div key={r.rev_token} className="wv-rev-item">
                  <div className="wv-rev-top">
                    <span className="wv-rev-title num">
                      <span>{s.revBadge(r.rev)}</span>
                      {isCurrent && <span className="ss-badge neutral">{s.currentRevTag}</span>}
                    </span>

                    {!isCurrent && !blockedByQuery && !isConfirming && (
                      <button
                        type="button"
                        className="wv-btn wv-btn-sm"
                        disabled={restoringRev !== null}
                        onClick={() => setConfirmRev(r.rev)}
                      >
                        {s.restoreBtn}
                      </button>
                    )}
                  </div>

                  <div className="wv-rev-meta" title={formatInstantFull(r.at, locale)}>
                    {s.updatedByAt(who(r.actor), formatInstantShort(r.at, locale))}
                  </div>

                  {r.note !== undefined && r.note !== "" && (
                    <div className="wv-rev-note">{r.note}</div>
                  )}

                  {!isCurrent && blockedByQuery && (
                    <div className="wv-rev-meta">{s.restoreBlockedQueryDiff}</div>
                  )}

                  {isConfirming && (
                    <div className="wv-banner wv-banner-neutral">
                      <span>{s.restoreConfirm(r.rev)}</span>
                      <div className="wv-layout-block-controls">
                        <button
                          type="button"
                          className="wv-btn wv-btn-sm"
                          disabled={restoringRev !== null}
                          onClick={() => setConfirmRev(null)}
                        >
                          {s.cancel}
                        </button>
                        <button
                          type="button"
                          className="wv-btn wv-btn-sm wv-btn-primary"
                          disabled={restoringRev !== null}
                          onClick={() => void handleRestore(r.rev)}
                        >
                          {restoringRev === r.rev ? s.restoring : s.restoreBtn}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}

          {nextCursor !== undefined && (
            <button
              type="button"
              className="wv-btn"
              disabled={loadingMore}
              onClick={() => void handleLoadMore()}
            >
              {loadingMore ? s.loading : s.loadMoreRevisions}
            </button>
          )}
        </div>

        <div className="wv-drawer-foot">
          <button type="button" className="wv-btn wv-btn-primary" onClick={onClose}>
            {s.close}
          </button>
        </div>
      </div>
    </Overlay>
  );
}
