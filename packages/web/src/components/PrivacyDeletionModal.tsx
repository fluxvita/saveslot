// Source-based privacy deletion modal (`kind: "privacy"` ONLY, docs/spec/13-web-viewer/05-browsing.md §6).
// Never exposes whole-slot deletion (`kind: "slot"`) or `immediate` deletion.
// Never sends `limit` or `cursor` on `POST /web/deletions/preview` (this version does not page
// previews; rendered rows are capped client-side instead).
// Shows full `deletion_preview` impact in plain language (sources, affected rows, Artifacts,
// `now_removes_others`, `now_shorter`, `now_overridden`, `now_effective`, `now_awaiting`, `group_keys_cleared`, live 1-second
// informational countdown from `grace_until`), confirms via `POST /web/deletions`, guards against
// accidental double-click after `409 preview_outdated` (and handles `preview_refused` and `501`
// unsupported deletions), and keeps grace-period cancellation authoritative on the server.

import type {
  DeleteResult,
  DeletionDetail,
  DeletionPreviewResult,
  Interval,
  SourceId,
} from "@fluxvita/saveslot-contract";
import { type MouseEvent, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { type WebClient, WebError } from "../client.ts";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import {
  computeGraceCountdown,
  type DeletionUnsupportedInfo,
  extractDeletionUnsupported,
  extractHandleExpiredDeletion,
  extractItemClosedInfo,
  extractPreviewOutdated,
  extractPreviewRefused,
  formatGraceCountdown,
  type PreviewRefusedInfo,
  runPrivacyDeletionPreviewLoad,
  type Uncancelled,
  uncancelledOf,
} from "../pending-helpers.ts";
import { formatRecordValue, formatTargetLabel, formatTargetTable } from "../record-format.ts";
import { RequestGate } from "../request-gate.ts";
import { artifactPath, pendingItemPath } from "../routes.ts";
import { CameBackNote, type CancelledRows } from "./CameBackNote.tsx";
import { DeletionOrderNote } from "./DeletionOrderNote.tsx";
import { GraceBox } from "./GraceBox.tsx";
import { Overlay } from "./Overlay.tsx";
import { UncancelledNote } from "./UncancelledNote.tsx";
import { deadlineText } from "./Zones.tsx";

const INITIAL_VISIBLE_ROWS = 50;

function rowResultLabel(
  labels: ReturnType<typeof getStrings>["privacyDeleteRowResultLabels"],
  result: string,
): string {
  return Object.hasOwn(labels, result) ? labels[result as keyof typeof labels] : result;
}

function notDeletedLabel(
  labels: ReturnType<typeof getStrings>["privacyDeleteNotDeletedLabels"],
  kind: string,
): string {
  return Object.hasOwn(labels, kind) ? labels[kind as keyof typeof labels] : kind;
}

/**
 * Pure presentational body for a privacy deletion preview (exported for SSR and CSP tests).
 */
export function PrivacyDeletionPreviewBody({
  sources,
  preview,
  locale,
  timeZone,
  nowMs,
  visibleRowLimit = INITIAL_VISIBLE_ROWS,
  onShowMoreRows,
  onOpenPendingItem,
}: {
  readonly sources: readonly SourceId[];
  readonly preview: DeletionPreviewResult;
  readonly locale: ViewerLocale;
  readonly timeZone?: string | undefined;
  readonly nowMs: number;
  readonly visibleRowLimit?: number;
  readonly onShowMoreRows?: (() => void) | undefined;
  readonly onOpenPendingItem?: ((itemId: string) => void) | undefined;
}) {
  const s = getStrings(locale);
  const formattedPreviewExpires =
    preview.confirm_expires_at !== ""
      ? deadlineText(preview.confirm_expires_at, locale, timeZone)
      : undefined;

  const shownRows = preview.rows.slice(0, visibleRowLimit);
  const totalRows = Math.max(preview.totals.rows, preview.rows.length);
  const isTruncated = totalRows > shownRows.length;
  const remainingLocalRows = Math.max(0, preview.rows.length - shownRows.length);

  const removesOthers = preview.now_removes_others ?? [];
  const removesOthersTotal = preview.now_removes_others_total ?? removesOthers.length;
  const shorter = preview.now_shorter ?? [];
  const shorterTotal = preview.now_shorter_total ?? shorter.length;
  const overridden = preview.now_overridden ?? [];
  const periodOf = (x: Interval) =>
    s.rowSegmentHeading(
      x.valid_from ?? "—",
      x.valid_to === null ? s.spansOngoing : (x.valid_to_inclusive ?? x.valid_to),
    );
  const historyErased = preview.history_erased ?? [];
  const nowEffective = preview.now_effective ?? [];
  const nowEffectiveTotal = preview.now_effective_total;
  const nowAwaiting = preview.now_awaiting ?? [];
  const nowAwaitingTotal = preview.now_awaiting_total;
  const groupKeysCleared = preview.group_keys_cleared ?? [];

  const handlePendingLink = (e: MouseEvent<HTMLAnchorElement>, itemId: string) => {
    if (onOpenPendingItem === undefined) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onOpenPendingItem(itemId);
  };

  return (
    <div className="wv-modal-body">
      <div className="wv-banner wv-banner-neutral" role="note">
        <span>{s.privacyDeleteScopeNote}</span>
      </div>

      <div className="wv-meta-chip num">
        {s.privacyDeleteTotals(preview.totals.sources, preview.totals.rows, preview.totals.derived)}
      </div>

      <GraceBox
        limit={preview}
        expiresAt={preview.grace_until}
        label={s.privacyDeleteGraceNote}
        nowMs={nowMs}
        locale={locale}
        timeZone={timeZone}
        onOpenPendingItem={onOpenPendingItem}
      >
        {formattedPreviewExpires !== undefined && (
          <div className="wv-grace-deadline num">
            {s.privacyDeleteHandleExpires(formattedPreviewExpires)}
          </div>
        )}
        {preview.local_deferred === true && (
          <div className="wv-rev-meta">{s.privacyDeleteLocalDeferred}</div>
        )}
      </GraceBox>

      {removesOthersTotal > 0 && (
        <section className="wv-impact-warn-card" aria-label={s.privacyDeleteRemovesOthersHeading}>
          <div className="wv-section-head">
            <h3>{s.privacyDeleteRemovesOthersHeading}</h3>
            <span className="wv-section-count num">{removesOthersTotal}</span>
          </div>
          <p className="wv-hint-text">{s.privacyDeleteRemovesOthersNote}</p>
          {removesOthersTotal > removesOthers.length && (
            <div className="wv-banner wv-banner-warn" role="status">
              <span>{s.pendingDeletionTruncated(removesOthers.length, removesOthersTotal)}</span>
            </div>
          )}
          {removesOthers.length > 0 && (
            <div className="wv-produced-list">
              {removesOthers.map((entry) => (
                <div
                  key={`${entry.seq}-${formatTargetTable(entry.target, locale)}-${formatTargetLabel(entry.target, locale)}-${entry.item ?? ""}`}
                  className="wv-rev-item"
                >
                  <div className="wv-rev-top">
                    <span className="wv-mono-text num">
                      {formatTargetTable(entry.target, locale)} ·{" "}
                      {formatTargetLabel(entry.target, locale)}
                    </span>
                    <span className="wv-mark-chip is-bad num">#{entry.seq}</span>
                  </div>
                  <div className="wv-rev-meta">
                    {s.privacyDeleteRemovesOthersWriters(entry.writers.map((w) => w.name))}
                    {entry.decision !== undefined
                      ? ` · ${
                          Object.hasOwn(s.pendingDecisionLabels, entry.decision)
                            ? s.pendingDecisionLabels[entry.decision]
                            : entry.decision
                        }`
                      : ""}
                    {entry.item !== undefined && (
                      <>
                        {" · "}
                        <a
                          href={pendingItemPath(entry.item)}
                          className="wv-row-link num"
                          onClick={(e) => handlePendingLink(e, entry.item as string)}
                        >
                          {entry.item}
                        </a>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {historyErased.length > 0 && (
        <section className="wv-source-section">
          <div className="wv-section-head">
            <h3>{s.privacyDeleteHistoryHeading}</h3>
            <span className="wv-section-count num">
              {preview.history_erased_total ?? historyErased.length}
            </span>
          </div>
          <p className="wv-hint-text">{s.privacyDeleteHistoryNote}</p>
          <div className="wv-produced-list">
            {historyErased.map((entry) => (
              <div
                key={`${formatTargetTable(entry.target, locale)}-${formatTargetLabel(entry.target, locale)}`}
                className="wv-rev-item"
              >
                <div className="wv-rev-top">
                  <span className="wv-mono-text num">
                    {formatTargetTable(entry.target, locale)} ·{" "}
                    {formatTargetLabel(entry.target, locale)}
                  </span>
                  <span className="wv-mark-chip num">#{entry.from}</span>
                </div>
                {entry.values_unchanged === true && (
                  <div className="wv-rev-meta">{s.privacyDeleteHistoryValuesStay}</div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
      {shorter.length > 0 && (
        <section className="wv-impact-warn-card" aria-label={s.privacyDeleteShorterHeading}>
          <div className="wv-section-head">
            <h3>{s.privacyDeleteShorterHeading}</h3>
            <span className="wv-section-count num">{shorterTotal}</span>
          </div>
          {shorterTotal > shorter.length && (
            <p className="wv-hint-text num">
              {s.privacyDeleteShorterFirst(shorter.length, shorterTotal)}
            </p>
          )}
          <p className="wv-hint-text">{s.privacyDeleteShorterNote}</p>
          <div className="wv-produced-list">
            {shorter.map((entry) => (
              <div
                key={`${entry.from_seq ?? `sv-${entry.schema_const?.sv}`}-${formatTargetLabel(entry.target, locale)}-${Object.keys(entry.fields).join(",")}-${entry.before[0]?.valid_from ?? "open"}`}
                className="wv-rev-item"
              >
                <div className="wv-rev-top">
                  <span className="wv-mono-text num">
                    {formatTargetTable(entry.target, locale)} ·{" "}
                    {formatTargetLabel(entry.target, locale)}
                  </span>
                  <span className="wv-mark-chip is-warn num">
                    {entry.from_seq !== undefined
                      ? `#${entry.from_seq}`
                      : s.privacyDeleteShorterConstant}
                  </span>
                </div>
                <div className="wv-rev-meta num">
                  {Object.entries(entry.fields)
                    .map(([field, value]) => `${field}: ${formatRecordValue(value, locale)}`)
                    .join(" · ")}
                </div>
                {entry.lost.map((x) => (
                  <div key={x.valid.valid_from ?? "open"} className="wv-rev-meta num">
                    {s.privacyDeleteShorterLost(
                      periodOf(x.valid),
                      s.privacyDeleteShorterReasons[x.reason],
                    )}
                  </div>
                ))}
                <div className="wv-rev-meta num">
                  {entry.after.length === 0
                    ? s.privacyDeleteShorterNoneLeft
                    : s.privacyDeleteShorterLeft(entry.after.map(periodOf).join(", "))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
      {overridden.length > 0 && (
        <section className="wv-impact-warn-card" aria-label={s.privacyDeleteOverriddenHeading}>
          <div className="wv-section-head">
            <h3>{s.privacyDeleteOverriddenHeading}</h3>
            <span className="wv-section-count num">{overridden.length}</span>
          </div>
          <p className="wv-hint-text">{s.privacyDeleteOverriddenNote}</p>
          <div className="wv-produced-list">
            {overridden.map((entry) => (
              <div
                key={`${entry.seq}-${entry.field}-${formatTargetLabel(entry.target, locale)}-${entry.valid?.valid_from ?? "open"}`}
                className="wv-rev-item"
              >
                <div className="wv-rev-top">
                  <span className="wv-mono-text num">
                    {entry.target.table} · {formatTargetLabel(entry.target, locale)}
                  </span>
                  <span className="wv-mark-chip is-warn num">#{entry.seq}</span>
                </div>
                <div className="wv-rev-meta num">
                  {`${entry.field}: ${formatRecordValue(entry.before, locale)} → ${formatRecordValue(entry.after, locale)}`}
                </div>
                {entry.valid !== undefined && (
                  <div className="wv-rev-meta num">
                    {s.rowSegmentHeading(
                      entry.valid.valid_from ?? "—",
                      entry.valid.valid_to === null
                        ? s.spansOngoing
                        : (entry.valid.valid_to_inclusive ?? entry.valid.valid_to),
                    )}
                  </div>
                )}
                <div className="wv-rev-meta">
                  {s.privacyDeleteOverriddenBy(s.pendingDecisionLabels[entry.decision])}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="wv-source-section">
        <div className="wv-section-head">
          <h3>{s.privacyDeleteAffectedSources}</h3>
          <span className="wv-section-count num">{preview.totals.sources}</span>
        </div>
        <div className="wv-inline-links">
          {sources.map((srcId) => (
            <span key={srcId} className="wv-type-pill num">
              {srcId}
            </span>
          ))}
        </div>
      </section>

      <section className="wv-source-section">
        <div className="wv-section-head">
          <h3>{s.privacyDeleteAffectedRows}</h3>
          <span className="wv-section-count num">{preview.totals.rows}</span>
        </div>
        {isTruncated && (
          <div className="wv-banner wv-banner-neutral" role="status">
            <span>{s.pendingDeletionTruncated(shownRows.length, totalRows)}</span>
          </div>
        )}
        <div className="wv-produced-list">
          {shownRows.map((row) => (
            <div
              key={`${formatTargetTable(row.target, locale)}-${formatTargetLabel(row.target, locale)}-${row.result}`}
              className="wv-rev-item"
            >
              <div className="wv-rev-top">
                <span className="wv-mono-text num">
                  {formatTargetTable(row.target, locale)} · {formatTargetLabel(row.target, locale)}
                </span>
                <span className={`wv-mark-chip ${row.result === "deleted" ? "is-bad" : "is-warn"}`}>
                  {row.absent_before === true
                    ? s.privacyDeleteRowComesBack
                    : rowResultLabel(s.privacyDeleteRowResultLabels, row.result)}
                </span>
              </div>
              {row.cleared !== undefined && row.cleared.length > 0 && (
                <div className="wv-rev-meta wv-mono-text">{row.cleared.join(", ")}</div>
              )}
              {row.gaps_closed !== undefined && (
                <div className="wv-rev-meta num">
                  {s.privacyDeleteReappears(
                    row.gaps_closed
                      .map((x) =>
                        s.rowSegmentHeading(
                          x.valid_from ?? "—",
                          x.valid_to === null
                            ? s.spansOngoing
                            : (x.valid_to_inclusive ?? x.valid_to),
                        ),
                      )
                      .join(", "),
                  )}
                </div>
              )}
              {row.gaps_closed !== undefined && row.gaps_closed_total !== undefined && (
                <div className="wv-rev-meta num">
                  {s.pendingDeletionTruncated(row.gaps_closed.length, row.gaps_closed_total)}
                </div>
              )}
              {row.reverted_to !== undefined && Object.keys(row.reverted_to).length > 0 && (
                <>
                  {Object.entries(row.reverted_to).flatMap(([field, stretches]) =>
                    stretches.map((x) => (
                      <div
                        key={`${field}-${x.valid?.valid_from ?? "open"}`}
                        className="wv-rev-meta num"
                      >
                        {x.valid !== undefined &&
                          `${s.rowSegmentHeading(
                            x.valid.valid_from ?? "—",
                            x.valid.valid_to === null
                              ? s.spansOngoing
                              : (x.valid.valid_to_inclusive ?? x.valid.valid_to),
                          )} · `}
                        {s.privacyDeleteGoesBack(field, formatRecordValue(x.value, locale))}
                        {x.from_seq !== undefined && ` (#${x.from_seq})`}
                      </div>
                    )),
                  )}
                  {row.reverted_to_total !== undefined && (
                    <div className="wv-rev-meta num">
                      {s.pendingDeletionTruncated(
                        Object.values(row.reverted_to).flat().length,
                        row.reverted_to_total,
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          ))}
        </div>
        {remainingLocalRows > 0 && onShowMoreRows !== undefined && (
          <div className="wv-load-more">
            <button type="button" className="wv-btn wv-btn-sm" onClick={onShowMoreRows}>
              {s.privacyDeleteShowMoreRows(remainingLocalRows)}
            </button>
          </div>
        )}
      </section>

      {nowEffectiveTotal > 0 && (
        <section className="wv-source-section">
          <div className="wv-section-head">
            <h3>{s.privacyDeleteNowEffectiveHeading}</h3>
            <span className="wv-section-count num">{nowEffectiveTotal}</span>
          </div>
          {nowEffectiveTotal > nowEffective.length && (
            <div className="wv-banner wv-banner-neutral" role="status">
              <span>{s.pendingDeletionTruncated(nowEffective.length, nowEffectiveTotal)}</span>
            </div>
          )}
          {nowEffective.length > 0 && (
            <div className="wv-produced-list">
              {nowEffective.map((entry) => {
                const fieldNames = Object.keys(entry.fields);
                return (
                  <div
                    key={`${entry.seq}-${formatTargetTable(entry.target, locale)}-${formatTargetLabel(entry.target, locale)}-${entry.item}`}
                    className="wv-rev-item"
                  >
                    <div className="wv-rev-top">
                      <span className="wv-mono-text num">
                        {formatTargetTable(entry.target, locale)} ·{" "}
                        {formatTargetLabel(entry.target, locale)}
                      </span>
                      <span className="wv-meta-chip num">
                        #{entry.seq} · {s.privacyDeleteItemBecomes(entry.item_becomes)}
                      </span>
                    </div>
                    <div className="wv-rev-meta">
                      {fieldNames.length > 0 ? (
                        <span className="wv-mono-text">{fieldNames.join(", ")} · </span>
                      ) : null}
                      <a
                        href={pendingItemPath(entry.item)}
                        className="wv-row-link num"
                        onClick={(e) => handlePendingLink(e, entry.item)}
                      >
                        {entry.item}
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {nowAwaitingTotal > 0 && (
        <section className="wv-source-section">
          <div className="wv-section-head">
            <h3>{s.privacyDeleteNowAwaitingHeading}</h3>
            <span className="wv-section-count num">{nowAwaitingTotal}</span>
          </div>
          {nowAwaitingTotal > nowAwaiting.length && (
            <div className="wv-banner wv-banner-neutral" role="status">
              <span>{s.pendingDeletionTruncated(nowAwaiting.length, nowAwaitingTotal)}</span>
            </div>
          )}
          {nowAwaiting.length > 0 && (
            <div className="wv-produced-list">
              {nowAwaiting.map((entry) => {
                const fieldNames = Object.keys(entry.fields);
                return (
                  <div
                    key={`${entry.seq}-${formatTargetTable(entry.target, locale)}-${formatTargetLabel(entry.target, locale)}-${entry.from_item}`}
                    className="wv-rev-item"
                  >
                    <div className="wv-rev-top">
                      <span className="wv-mono-text num">
                        {formatTargetTable(entry.target, locale)} ·{" "}
                        {formatTargetLabel(entry.target, locale)}
                      </span>
                      <span className="wv-meta-chip num">#{entry.seq}</span>
                    </div>
                    <div className="wv-rev-meta">
                      {fieldNames.length > 0 ? (
                        <span className="wv-mono-text">{fieldNames.join(", ")} · </span>
                      ) : null}
                      <a
                        href={pendingItemPath(entry.from_item)}
                        className="wv-row-link num"
                        onClick={(e) => handlePendingLink(e, entry.from_item)}
                      >
                        {entry.from_item}
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {groupKeysCleared.length > 0 && (
        <section className="wv-source-section">
          <div className="wv-section-head">
            <h3>{s.privacyDeleteGroupKeysClearedHeading}</h3>
            <span className="wv-section-count num">{groupKeysCleared.length}</span>
          </div>
          <div className="wv-produced-list">
            {groupKeysCleared.map((grp) => (
              <div key={grp.table} className="wv-rev-item num">
                {s.privacyDeleteGroupKeysClearedRow(grp.table, grp.count)}
              </div>
            ))}
          </div>
        </section>
      )}

      {preview.affected_artifacts !== undefined && preview.affected_artifacts.length > 0 && (
        <section className="wv-source-section">
          <h3>{s.privacyDeleteAffectedArtifacts}</h3>
          <p className="wv-hint-text">{s.privacyDeleteArtifactsNote}</p>
          <div className="wv-produced-list">
            {preview.affected_artifacts.map((art) => (
              <a key={art.id} className="wv-rev-item wv-row-link" href={artifactPath(art.id)}>
                <span>{art.title}</span>
                <span className="wv-mono-sub num"> · {art.id}</span>
              </a>
            ))}
          </div>
        </section>
      )}

      {(preview.superseded_total > 0 ||
        (preview.dangling_refs_total ?? 0) > 0 ||
        (preview.orphaned_sources_total ?? 0) > 0) && (
        <section className="wv-source-section">
          <h3>{s.privacyDeleteOtherEffects}</h3>
          <div className="wv-inline-links num">
            {preview.superseded_total > 0 && (
              <span className="wv-meta-chip">
                {s.privacyDeleteSupersededCount(preview.superseded_total)}
              </span>
            )}
            {(preview.dangling_refs_total ?? 0) > 0 && (
              <span className="wv-meta-chip">
                {s.privacyDeleteDanglingRefsCount(preview.dangling_refs_total ?? 0)}
              </span>
            )}
            {(preview.orphaned_sources_total ?? 0) > 0 && (
              <span className="wv-meta-chip">
                {s.privacyDeleteOrphanedSourcesCount(preview.orphaned_sources_total ?? 0)}
              </span>
            )}
          </div>
        </section>
      )}

      {preview.not_deleted.length > 0 && (
        <section className="wv-source-section">
          <h3>{s.privacyDeleteNotDeleted}</h3>
          <div className="wv-inline-links">
            {preview.not_deleted.map((nd) => (
              <span key={`${nd.kind}-${nd.sources?.join(",") ?? ""}`} className="wv-meta-chip">
                {notDeletedLabel(s.privacyDeleteNotDeletedLabels, nd.kind)}
              </span>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

export function PrivacyDeletionModal({
  client,
  sources,
  locale,
  timeZone,
  onClose,
  onOpenPendingItem,
  onDeletionChanged,
  onUnauthorized,
}: {
  readonly client: WebClient;
  readonly sources: readonly SourceId[];
  readonly locale: ViewerLocale;
  /** The time zone of the slot it was opened from. */
  readonly timeZone: string | undefined;
  readonly onClose: () => void;
  readonly onOpenPendingItem: (itemId: string) => void;
  readonly onDeletionChanged?: (() => void) | undefined;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}) {
  const s = getStrings(locale);
  const [preview, setPreview] = useState<DeletionPreviewResult | null>(null);
  const [visibleRowLimit, setVisibleRowLimit] = useState<number>(INITIAL_VISIBLE_ROWS);
  const [receipt, setReceipt] = useState<DeleteResult | null>(null);
  const [cancelled, setCancelled] = useState(false);
  // The deletions the cancellation left on the same rows.
  const [cancelledRows, setCancelledRows] = useState<CancelledRows | undefined>(undefined);
  /** With the error of the cancellation: the deletion is as it was. */
  const [uncancelled, setUncancelled] = useState<Uncancelled>();
  const [left, setLeft] = useState<DeletionDetail["cancel_first"]>(undefined);
  const [cancelClosed, setCancelClosed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [outdatedNotice, setOutdatedNotice] = useState(false);
  /** Counts the refusals of Confirm: each is shown beside the buttons and takes the focus. */
  const [refusals, setRefusals] = useState(0);
  const [reviewAcknowledged, setReviewAcknowledged] = useState(false);
  const [refusedInfo, setRefusedInfo] = useState<PreviewRefusedInfo | null>(null);
  const [unsupportedInfo, setUnsupportedInfo] = useState<DeletionUnsupportedInfo | null>(null);
  const [expiredNotice, setExpiredNotice] = useState(false);
  const [executedDeletionId, setExecutedDeletionId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const previewGateRef = useRef<RequestGate | null>(null);
  if (previewGateRef.current === null) previewGateRef.current = new RequestGate();
  const answerRef = useRef<HTMLDivElement | null>(null);

  const scopeKey = sources.join(",");
  const sourcesRef = useRef(sources);
  sourcesRef.current = sources;

  const loadPreview = useCallback(async () => {
    const gate = previewGateRef.current;
    if (gate === null) return;
    // Never pass `limit` or `cursor`: this version does not page previews (04-contract).
    const params = { sources: sourcesRef.current };
    await runPrivacyDeletionPreviewLoad(gate, client, scopeKey, params, {
      onStart: () => {
        setLoading(true);
        setError(null);
        setExpiredNotice(false);
        setOutdatedNotice(false);
        setReviewAcknowledged(false);
        setRefusedInfo(null);
        setUnsupportedInfo(null);
        setExecutedDeletionId(null);
      },
      onSuccess: (res) => {
        setPreview(res);
        setVisibleRowLimit(INITIAL_VISIBLE_ROWS);
      },
      onUnauthorized,
      onError: (err) => {
        const unsupported = extractDeletionUnsupported(err);
        if (unsupported !== undefined) {
          setUnsupportedInfo(unsupported);
          return;
        }
        if (err instanceof WebError && err.code === "handle_expired") {
          setExpiredNotice(true);
          return;
        }
        setError(err instanceof WebError ? `${err.message} (${err.code})` : String(err));
      },
      onFinally: () => {
        setLoading(false);
      },
    });
  }, [client, onUnauthorized, scopeKey]);

  useEffect(() => {
    void loadPreview();
    return () => {
      previewGateRef.current?.abort();
    };
  }, [loadPreview]);

  // What Confirm was answered is beside the buttons; bring it into view and move the focus to it.
  useEffect(() => {
    if (refusals === 0) return;
    const node = answerRef.current;
    if (node === null) return;
    if (typeof node.scrollIntoView === "function") {
      node.scrollIntoView({ block: "nearest", behavior: "instant" });
    }
    node.focus();
  }, [refusals]);

  const hasCountdownTarget = preview !== null || receipt !== null;

  // 1-second informational countdown for preview grace estimate and confirmed deletion grace period.
  useEffect(() => {
    if (cancelled || !hasCountdownTarget) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [cancelled, hasCountdownTarget]);

  const handleConfirm = async () => {
    if (preview === null || confirming || refusedInfo !== null || unsupportedInfo !== null) return;
    if (outdatedNotice && !reviewAcknowledged) return;
    setConfirming(true);
    setError(null);
    setExpiredNotice(false);
    setExecutedDeletionId(null);
    try {
      const res = await client.confirmPrivacyDeletion(preview.confirm);
      setOutdatedNotice(false);
      setReviewAcknowledged(false);
      setReceipt(res);
      setCancelClosed(false);
      onDeletionChanged?.();
    } catch (err: unknown) {
      if (err instanceof WebError && err.status === 401) {
        onUnauthorized(err.login, err.reason);
        return;
      }
      setRefusals((n) => n + 1);
      const updatedPreview = extractPreviewOutdated(err);
      if (updatedPreview !== undefined) {
        // Refresh preview with the new confirmation; require explicit review ack before confirming.
        setPreview(updatedPreview);
        setVisibleRowLimit(INITIAL_VISIBLE_ROWS);
        setOutdatedNotice(true);
        setReviewAcknowledged(false);
        return;
      }
      const refused = extractPreviewRefused(err);
      if (refused !== undefined) {
        setOutdatedNotice(false);
        setReviewAcknowledged(false);
        setRefusedInfo(refused);
        return;
      }
      const unsupported = extractDeletionUnsupported(err);
      if (unsupported !== undefined) {
        setOutdatedNotice(false);
        setReviewAcknowledged(false);
        setUnsupportedInfo(unsupported);
        return;
      }
      if (err instanceof WebError && err.code === "handle_expired") {
        const executedId = extractHandleExpiredDeletion(err);
        if (executedId !== undefined) {
          setExecutedDeletionId(executedId);
        } else {
          setExpiredNotice(true);
        }
        return;
      }
      setError(err instanceof WebError ? `${err.message} (${err.code})` : String(err));
    } finally {
      setConfirming(false);
    }
  };

  const handleCancelDeletion = async () => {
    if (receipt === null || cancelling || cancelled || cancelClosed || receipt.replayed === true) {
      return;
    }
    setCancelling(true);
    setError(null);
    try {
      const r = await client.resolvePendingItem(receipt.deletion.id, { decision: "cancel" });
      setLeft(r.cancelled?.still_pending);
      setCancelledRows(r.cancelled?.rows);
      setCancelled(true);
      onDeletionChanged?.();
    } catch (err: unknown) {
      if (err instanceof WebError && err.status === 401) {
        onUnauthorized(err.login, err.reason);
        return;
      }
      setUncancelled(uncancelledOf(err));
      const closed = extractItemClosedInfo(err);
      if (closed !== undefined) {
        setCancelClosed(true);
        setError(s.privacyDeleteGraceExpiredBanner);
        return;
      }
      setError(err instanceof WebError ? `${err.message} (${err.code})` : String(err));
    } finally {
      setCancelling(false);
    }
  };

  const handleOpenPendingLink = (e: MouseEvent<HTMLAnchorElement>, itemId: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onClose();
    onOpenPendingItem(itemId);
  };

  const handleOpenPendingById = (itemId: string) => {
    onClose();
    onOpenPendingItem(itemId);
  };

  const canConfirm =
    preview !== null &&
    refusedInfo === null &&
    unsupportedInfo === null &&
    !expiredNotice &&
    (!outdatedNotice || reviewAcknowledged);

  // Beside the buttons under a preview, which can be long; at the top when there is none.
  const notices = (
    <>
      {expiredNotice && (
        <div className="wv-banner wv-banner-warn" role="alert">
          <span>{s.privacyDeleteExpiredBanner}</span>
          <button type="button" className="wv-btn wv-btn-sm" onClick={() => void loadPreview()}>
            {s.privacyDeleteRefreshPreview}
          </button>
        </div>
      )}

      {executedDeletionId !== null && (
        <div className="wv-banner wv-banner-neutral" role="status">
          <span>{s.privacyDeleteExecutedBanner(executedDeletionId)}</span>
          <a
            className="wv-btn wv-btn-sm"
            href={pendingItemPath(executedDeletionId)}
            onClick={(e) => handleOpenPendingLink(e, executedDeletionId)}
          >
            {s.sourceViewPendingItem}
          </a>
        </div>
      )}

      {refusedInfo !== null && (
        <div className="wv-banner wv-banner-bad" role="alert">
          <div className="wv-produced-list">
            <span>
              {s.privacyDeleteRefusedBanner(refusedInfo.code, refusedInfo.reason, refusedInfo.kind)}
            </span>
            {refusedInfo.deletionIds.length > 0 && (
              <div className="wv-inline-links">
                <span className="wv-meta-k">{s.privacyDeleteRefusedDeletionsLabel}:</span>
                {refusedInfo.deletionIds.map((delId) => (
                  <a
                    key={delId}
                    className="wv-mark-chip is-warn num"
                    href={pendingItemPath(delId)}
                    onClick={(e) => handleOpenPendingLink(e, delId)}
                  >
                    {delId}
                  </a>
                ))}
              </div>
            )}
            {refusedInfo.itemIds.length > 0 && (
              <div className="wv-inline-links">
                <span className="wv-meta-k">{s.privacyDeleteUnsupportedItemsLabel}:</span>
                {refusedInfo.itemIds.map((itId) => (
                  <a
                    key={itId}
                    className="wv-mark-chip is-warn num"
                    href={pendingItemPath(itId)}
                    onClick={(e) => handleOpenPendingLink(e, itId)}
                  >
                    {itId}
                  </a>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {unsupportedInfo !== null && (
        <div className="wv-banner wv-banner-warn" role="alert">
          <div className="wv-produced-list">
            <span>{s.privacyDeleteUnsupportedBanner(unsupportedInfo.kind)}</span>
            {unsupportedInfo.itemIds.length > 0 && (
              <div className="wv-inline-links">
                <span className="wv-meta-k">{s.privacyDeleteUnsupportedItemsLabel}:</span>
                {unsupportedInfo.itemIds.map((itId) => (
                  <a
                    key={itId}
                    className="wv-mark-chip is-warn num"
                    href={pendingItemPath(itId)}
                    onClick={(e) => handleOpenPendingLink(e, itId)}
                  >
                    {itId}
                  </a>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {error !== null && (
        <div className="wv-banner wv-banner-bad" role="alert">
          <UncancelledNote
            of={uncancelled}
            message={error}
            locale={locale}
            timeZone={timeZone}
            onOpenPendingItem={handleOpenPendingById}
          />
          {preview === null && !loading && refusedInfo === null && unsupportedInfo === null && (
            <button type="button" className="wv-btn wv-btn-sm" onClick={() => void loadPreview()}>
              {s.retry}
            </button>
          )}
        </div>
      )}
    </>
  );

  const modalNode = (
    <Overlay label={s.privacyDeleteTitle} centered onEscape={onClose} onBackdrop={onClose}>
      <div className="wv-modal wv-modal-wide">
        <div className="wv-drawer-head">
          <h2>{receipt !== null ? s.privacyDeleteReceiptTitle : s.privacyDeleteTitle}</h2>
          <button type="button" className="wv-btn wv-btn-sm" onClick={onClose}>
            {s.close}
          </button>
        </div>

        {(preview === null || receipt !== null) && <div className="wv-modal-answer">{notices}</div>}

        {receipt !== null ? (
          <div className="wv-modal-body">
            <p className="wv-hint-text">{s.privacyDeleteReceiptDesc(receipt.deletion.id)}</p>

            {receipt.replayed === true && (
              <div className="wv-banner wv-banner-neutral" role="status">
                <span>{s.privacyDeleteReplayedBanner}</span>
              </div>
            )}

            {cancelled ? (
              <div className="wv-banner wv-banner-good" role="status">
                <span>{s.privacyDeleteCancelledBanner}</span>
                <CameBackNote rows={cancelledRows} locale={locale} />
                <DeletionOrderNote
                  text={s.deletionStillPending}
                  deletions={left}
                  locale={locale}
                  timeZone={timeZone}
                  onOpenPendingItem={handleOpenPendingById}
                />
              </div>
            ) : receipt.replayed !== true ? (
              <GraceBox
                limit={receipt.deletion}
                expiresAt={receipt.deletion.expires_at}
                label={s.pendingDeletionCountdownLabel}
                overdue={cancelClosed}
                tryAnyway
                nowMs={nowMs}
                locale={locale}
                timeZone={timeZone}
                onOpenPendingItem={handleOpenPendingById}
              />
            ) : null}

            <div className="wv-modal-actions">
              <a
                className="wv-btn"
                href={pendingItemPath(receipt.deletion.id)}
                onClick={(e) => handleOpenPendingLink(e, receipt.deletion.id)}
              >
                {s.sourceViewPendingItem}
              </a>
              {!cancelled &&
                !cancelClosed &&
                receipt.replayed !== true &&
                receipt.deletion.uncancellable === undefined && (
                  <button
                    type="button"
                    className="wv-btn wv-btn-danger"
                    disabled={cancelling}
                    onClick={() => void handleCancelDeletion()}
                  >
                    {cancelling ? s.privacyDeleteCancelling : s.privacyDeleteCancelBtn}
                  </button>
                )}
              <button type="button" className="wv-btn wv-btn-primary" onClick={onClose}>
                {s.close}
              </button>
            </div>
          </div>
        ) : loading && preview === null ? (
          <div className="ss-empty-compact">{s.loading}</div>
        ) : preview !== null ? (
          <>
            <PrivacyDeletionPreviewBody
              sources={sources}
              preview={preview}
              locale={locale}
              timeZone={timeZone}
              nowMs={nowMs}
              visibleRowLimit={visibleRowLimit}
              onShowMoreRows={() => setVisibleRowLimit((n) => n + INITIAL_VISIBLE_ROWS)}
              onOpenPendingItem={handleOpenPendingById}
            />

            <div ref={answerRef} className="wv-modal-answer" tabIndex={-1}>
              {notices}
              {outdatedNotice && refusedInfo === null && unsupportedInfo === null && (
                <div className="wv-reconfirm-box" role="alert">
                  <span>{s.privacyDeleteOutdatedBanner}</span>
                  <label className="wv-reconfirm-check">
                    <input
                      type="checkbox"
                      checked={reviewAcknowledged}
                      onChange={(e) => setReviewAcknowledged(e.target.checked)}
                    />
                    <span>{s.privacyDeleteReviewAck}</span>
                  </label>
                </div>
              )}
            </div>

            <div className="wv-modal-actions">
              <button type="button" className="wv-btn" disabled={confirming} onClick={onClose}>
                {s.close}
              </button>
              {refusedInfo === null && unsupportedInfo === null && (
                <button
                  type="button"
                  className="wv-btn wv-btn-danger"
                  disabled={confirming || !canConfirm}
                  onClick={() => void handleConfirm()}
                >
                  {confirming
                    ? s.privacyDeleteConfirming
                    : outdatedNotice
                      ? s.privacyDeleteConfirmUpdatedBtn
                      : s.privacyDeleteConfirmBtn}
                </button>
              )}
            </div>
          </>
        ) : (
          <div className="wv-modal-actions">
            <button type="button" className="wv-btn" onClick={onClose}>
              {s.close}
            </button>
          </div>
        )}
      </div>
    </Overlay>
  );

  return typeof document !== "undefined" ? createPortal(modalNode, document.body) : modalNode;
}
