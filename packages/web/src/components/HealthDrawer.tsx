// Health inspection drawer (`GET /web/artifacts/{id}/health`).

import type { ArtifactHealthResult } from "@fluxvita/saveslot-contract";
import { useCallback, useEffect, useState } from "react";
import { type WebClient, WebError } from "../client.ts";
import { healthSummary, onlyMomentary } from "../health-text.ts";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { Overlay } from "./Overlay.tsx";

export function HealthDrawer({
  client,
  artifactId,
  locale,
  onClose,
  onUnauthorized,
}: {
  readonly client: WebClient;
  readonly artifactId: string;
  readonly locale: ViewerLocale;
  readonly onClose: () => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}) {
  const s = getStrings(locale);
  const [result, setResult] = useState<ArtifactHealthResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const runCheck = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await client.artifactHealth(artifactId);
      setResult(res);
    } catch (err) {
      if (err instanceof WebError && err.status === 401) {
        onUnauthorized(err.login, err.reason);
        return;
      }
      setError(err instanceof WebError ? `${err.message} (${err.code})` : String(err));
    } finally {
      setLoading(false);
    }
  }, [client, artifactId, onUnauthorized]);

  useEffect(() => {
    void runCheck();
  }, [runCheck]);

  const momentary = onlyMomentary(result?.problems);
  const summaryText = result === null ? "" : healthSummary(result, s);

  return (
    <Overlay label={s.healthTitle} onEscape={onClose}>
      <div className="wv-drawer">
        <div className="wv-drawer-head">
          <h2>{s.healthTitle}</h2>
          <button type="button" className="wv-btn wv-btn-sm" onClick={onClose}>
            {s.close}
          </button>
        </div>

        <div className="wv-drawer-body">
          {error !== null && (
            <div className="wv-banner wv-banner-bad" role="alert">
              <span>{error}</span>
            </div>
          )}

          {loading ? (
            <div className="ss-empty-compact">{s.checkingHealth}</div>
          ) : result !== null ? (
            <>
              <div>
                <span className={`wv-health-pill is-${result.health}`}>
                  <span
                    className={`ss-lamp ${result.health === "ok" ? "ok" : result.health === "broken" ? "unk" : "bad"}`}
                  />
                  <span>
                    {result.health === "ok"
                      ? s.healthOk
                      : result.health === "broken"
                        ? s.healthBroken
                        : s.healthSourceRemoved}
                  </span>
                </span>
              </div>
              <p className="wv-hint-text">{summaryText}</p>

              {result.problems !== undefined && result.problems.length > 0 ? (
                result.problems.map((p) => (
                  <div
                    key={`${p.path}:${p.code}:${p.sql_reason ?? ""}:${p.blocks.join(",")}`}
                    className="wv-problem-item"
                  >
                    <div className="wv-problem-code">
                      {p.code}
                      {p.sql_reason !== undefined ? `: ${p.sql_reason}` : ""}
                      {p.reason !== undefined ? `: ${p.reason}` : ""}
                    </div>
                    {p.retry_after !== undefined && !momentary && (
                      <div className="wv-rev-meta">{s.healthMomentaryProblem}</div>
                    )}
                    <div className="wv-problem-path">{p.path}</div>
                    {p.blocks.length > 0 && (
                      <div className="wv-rev-meta">{s.affectedBlocks(p.blocks)}</div>
                    )}
                  </div>
                ))
              ) : result.health !== "ok" ? (
                <div className="ss-empty-compact">{s.noProblemsListed}</div>
              ) : null}
            </>
          ) : null}
        </div>

        <div className="wv-drawer-foot">
          <button
            type="button"
            className="wv-btn"
            disabled={loading}
            onClick={() => void runCheck()}
          >
            {loading ? s.checkingHealth : s.recheckHealth}
          </button>
          <button type="button" className="wv-btn wv-btn-primary" onClick={onClose}>
            {s.close}
          </button>
        </div>
      </div>
    </Overlay>
  );
}
