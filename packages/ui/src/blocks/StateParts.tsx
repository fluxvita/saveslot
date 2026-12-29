// State boxes and MarksBanner UI parts for Artifact blocks.

import { getStrings, type MarksSummaryInput, normalizeMarks, type ViewerLocale } from "../i18n.ts";

export {
  type CellValue,
  extractReferencedQueries,
  hasResponseSizeTruncation,
  interpolateText,
  mergeQueryMarks,
  outcomeToObjects,
  type ParsedOutcome,
  type QueryRow,
  rowKey,
  sortTimelineRows,
} from "./outcome.ts";

export function MarksBanner({
  marks,
  locale,
  onOpenPendingItem,
}: {
  readonly marks: MarksSummaryInput | undefined;
  readonly locale: ViewerLocale;
  /** A pending item to open, by its ID. Without it, the IDs are text. */
  readonly onOpenPendingItem?: ((itemId: string) => void) | undefined;
}) {
  const norm = normalizeMarks(marks);
  if (norm === null) return null;
  const s = getStrings(locale);
  const parts: string[] = [];
  if (norm.disputed > 0) parts.push(s.marksBreakdown.disputed(norm.disputed));
  if (norm.awaiting > 0) parts.push(s.marksBreakdown.awaiting(norm.awaiting));
  if (norm.flagged > 0) parts.push(s.marksBreakdown.flagged(norm.flagged));
  if (norm.premiseChanged > 0) parts.push(s.marksBreakdown.premiseChanged(norm.premiseChanged));
  if (norm.possiblyAffected > 0)
    parts.push(s.marksBreakdown.possiblyAffected(norm.possiblyAffected));
  if (norm.partiallyDeleted) parts.push(s.marksBreakdown.partiallyDeleted);

  const hasBad = norm.disputed > 0;
  const shownItems = norm.items.slice(0, 5);
  const extraCount = Math.max(0, norm.items.length - shownItems.length);
  const partiallyDeletedOnly = norm.total <= 0 && norm.partiallyDeleted;

  return (
    <div className={`ss-marks-row ${hasBad ? "is-bad" : ""}`}>
      <span className="ss-marks-main">
        <span className={`ss-lamp ${hasBad ? "bad" : "unk"}`} />
        <span>
          {norm.total <= 0 && norm.marked === true
            ? s.marksUncounted
            : s.marksSummary(norm.total, parts, partiallyDeletedOnly)}
        </span>
      </span>
      {shownItems.length > 0 && (
        <span className="ss-marks-items">
          {shownItems.map((itemId) =>
            onOpenPendingItem !== undefined ? (
              <button
                key={itemId}
                type="button"
                className="ss-mark-item-tag is-action num"
                aria-label={s.openPendingItem(itemId)}
                onClick={() => onOpenPendingItem(itemId)}
              >
                {itemId}
              </button>
            ) : (
              <span key={itemId} className="ss-mark-item-tag num">
                {itemId}
              </span>
            ),
          )}
          {extraCount > 0 && <span className="ss-mark-more num">+{extraCount}</span>}
        </span>
      )}
    </div>
  );
}

export function ResponseSizeNotice({
  show,
  locale,
}: {
  readonly show: boolean;
  readonly locale: ViewerLocale;
}) {
  if (!show) return null;
  const s = getStrings(locale);
  return (
    <div className="ss-trunc-size-note">
      <span className="ss-lamp warn" />
      <span>{s.truncatedResponseSize}</span>
    </div>
  );
}

export function StateBox({
  status,
  error,
  locale,
}: {
  readonly status: string;
  readonly error?: { readonly code: string; readonly reason?: string } | undefined;
  readonly locale: ViewerLocale;
}) {
  const s = getStrings(locale);
  if (status === "empty") {
    return <div className="ss-empty-compact">{s.noRecords}</div>;
  }
  if (status === "source_removed") {
    return (
      <div className="ss-empty-compact is-bad">
        <span className="ss-lamp bad" />
        <span>{s.sourceRemoved}</span>
      </div>
    );
  }
  if (status === "chart_not_loaded") {
    return (
      <div className="ss-empty-compact is-bad">
        <span className="ss-lamp bad" />
        <span>{s.chartNotLoaded}</span>
      </div>
    );
  }
  // A state a newer version returns (12-artifacts/01-spec-format §7).
  if (status === "unknown") {
    return (
      <div className="ss-empty-compact">
        <span className="ss-lamp unk" />
        <span>{s.valueNeedsUpdate}</span>
      </div>
    );
  }
  if (status === "skipped") {
    return (
      <div className="ss-empty-compact">
        <span className="ss-lamp unk" />
        <span>{s.skippedTimeout}</span>
      </div>
    );
  }
  const detail = error ? ` (${error.code}${error.reason ? `: ${error.reason}` : ""})` : "";
  return (
    <div className="ss-empty-compact is-bad">
      <span className="ss-lamp bad" />
      <span>
        {s.blockUnavailable}
        {detail}
      </span>
    </div>
  );
}
