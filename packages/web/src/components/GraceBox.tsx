// Until when a deletion can be cancelled: on its preview, its receipt and its pending item. Another deletion of
// one of its rows can end that before its own expiry, or have ended it (04-contract-types §4.8 `CancelLimit`).

import type { CancelLimit } from "@fluxvita/saveslot-contract";
import type { MouseEvent, ReactNode } from "react";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { computeGraceCountdown, formatGraceCountdown } from "../pending-helpers.ts";
import { pendingItemPath } from "../routes.ts";
import { deadlineText } from "./Zones.tsx";

export function GraceBox({
  limit,
  expiresAt,
  label,
  overdue = false,
  tryAnyway = false,
  nowMs,
  locale,
  timeZone,
  onOpenPendingItem,
  children,
}: {
  readonly limit: CancelLimit;
  /** When it is carried out itself. */
  readonly expiresAt: string;
  readonly label: string;
  readonly overdue?: boolean;
  /** Past the time by this device's clock, there is a button to try with. */
  readonly tryAnyway?: boolean;
  readonly nowMs: number;
  readonly locale: ViewerLocale;
  readonly timeZone: string | undefined;
  readonly onOpenPendingItem: ((itemId: string) => void) | undefined;
  readonly children?: ReactNode;
}) {
  const s = getStrings(locale);
  const { uncancellable: closed, cancellable_until: sooner, cancellable_until_by: by } = limit;
  const other = (id: string) => (
    <a
      href={pendingItemPath(id)}
      className="wv-mark-chip is-warn num"
      onClick={(e: MouseEvent<HTMLAnchorElement>) => {
        if (onOpenPendingItem === undefined) return;
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        onOpenPendingItem(id);
      }}
    >
      {id}
    </a>
  );
  const erased = (
    <div className="wv-grace-deadline num">
      {s.deletionErasedAt(deadlineText(expiresAt, locale, timeZone))}
    </div>
  );

  if (closed !== undefined)
    return (
      <div className="wv-grace-box is-expired">
        <strong>{s.deletionUncancellable}</strong>
        {/* A reason of a later version is not explained. */}
        {closed.reason === "row_erased" && (
          <div className="wv-rev-meta">
            {s.deletionUncancellableErased} {other(closed.deletion)}
          </div>
        )}
        {closed.reason === "row_written" && (
          <div className="wv-rev-meta">{s.deletionUncancellableWritten}</div>
        )}
        {erased}
        {children}
      </div>
    );

  const until = sooner ?? expiresAt;
  const countdown = computeGraceCountdown(until, nowMs);
  const past = overdue || countdown.expired;
  const tryNote = !overdue && countdown.expired && tryAnyway && (
    <div className="wv-rev-meta">{s.pendingDeletionGraceEndedNote}</div>
  );
  // The other one is due: being carried out, until the service says that it was.
  if (sooner !== undefined && past)
    return (
      <div className="wv-grace-box is-expired">
        <strong>{s.deletionLimitDue}</strong>
        <div className="wv-rev-meta">
          {s.deletionLimitDueOther} {by !== undefined && other(by)}
        </div>
        {erased}
        {tryNote}
        {children}
      </div>
    );
  return (
    <div className={`wv-grace-box ${past ? "is-expired" : ""}`}>
      <span className="wv-meta-k">{label}</span>
      <div className="wv-grace-countdown num">{formatGraceCountdown(countdown, locale)}</div>
      <div className="wv-grace-deadline num">
        {s.pendingDeletionAbsoluteDeadline(deadlineText(until, locale, timeZone))}
      </div>
      {sooner !== undefined && (
        <>
          <div className="wv-rev-meta">
            {s.deletionCancelSooner} {by !== undefined && other(by)}
          </div>
          {erased}
        </>
      )}
      {tryNote}
      {!past && <div className="wv-rev-meta">{s.deletionCancelCondition}</div>}
      {children}
    </div>
  );
}
