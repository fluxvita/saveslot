// Destructive delete confirmation dialog (`DELETE /web/artifacts/{id}?base_rev=…`).

import { useState } from "react";
import { type WebClient, WebError } from "../client.ts";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { Overlay } from "./Overlay.tsx";

export function DeleteConfirmModal({
  client,
  artifactId,
  title,
  baseRev,
  revCount,
  sharing,
  locale,
  onClose,
  onDeleted,
  onOutdated,
  onUnauthorized,
}: {
  readonly client: WebClient;
  readonly artifactId: string;
  readonly title: string;
  readonly baseRev: string;
  readonly revCount: number;
  /** What is known of whom it is shared with; none in local mode, which has no sharing. */
  readonly sharing?: string | undefined;
  readonly locale: ViewerLocale;
  readonly onClose: () => void;
  readonly onDeleted: () => void;
  readonly onOutdated: () => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}) {
  const s = getStrings(locale);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outdated, setOutdated] = useState(false);

  const handleConfirm = async () => {
    setDeleting(true);
    setError(null);
    setOutdated(false);
    try {
      await client.deleteArtifact(artifactId, baseRev);
      onDeleted();
    } catch (err) {
      if (err instanceof WebError && err.status === 401) {
        onUnauthorized(err.login, err.reason);
        return;
      }
      if (err instanceof WebError && (err.status === 409 || err.code === "artifact_outdated")) {
        setOutdated(true);
        setError(s.conflictReloadMsg);
      } else {
        setError(err instanceof WebError ? `${err.message} (${err.code})` : String(err));
      }
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Overlay label={s.deleteTitle} centered onEscape={onClose}>
      <div className="wv-modal">
        <div className="wv-drawer-head">
          <h2>{s.deleteTitle}</h2>
          <button type="button" className="wv-btn wv-btn-sm" onClick={onClose}>
            {s.close}
          </button>
        </div>

        <div className="wv-drawer-body">
          <p className="wv-hint-text">{s.deleteWarning(title, revCount)}</p>
          {sharing !== undefined && (
            <p className="wv-hint-text" role="status">
              {sharing}
            </p>
          )}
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
        </div>

        <div className="wv-drawer-foot">
          <button type="button" className="wv-btn" disabled={deleting} onClick={onClose}>
            {s.cancel}
          </button>
          <button
            type="button"
            className="wv-btn wv-btn-danger-solid"
            disabled={deleting}
            onClick={() => void handleConfirm()}
          >
            {deleting ? s.deleting : s.deleteConfirmBtn}
          </button>
        </div>
      </div>
    </Overlay>
  );
}
