// Exhaustive rendering of all 13 `Marks` keys and all 5 `InputMarks` keys
// (`packages/contract/src/marks.ts`). Never drops a mark or merges distinct kinds into one badge.
// Item-bearing marks link strictly via `/pending/{item_id}`; `linked` carries no item link.

import {
  INPUT_MARK_KEYS,
  type InputMarkKey,
  type InputMarks,
  MARK_KEYS,
  type MarkKey,
  type Marks,
} from "@fluxvita/saveslot-contract";
import type { MouseEvent, ReactNode } from "react";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { pendingItemPath } from "../routes.ts";
import { ChevronRightIcon } from "./Icons.tsx";

function PendingChipLink({
  itemId,
  label,
  tone,
  onOpenPendingItem,
}: {
  readonly itemId: string;
  readonly label: string;
  readonly tone: "warn" | "bad" | "inf" | "neutral";
  readonly onOpenPendingItem: ((itemId: string) => void) | undefined;
}) {
  const href = pendingItemPath(itemId);
  const handleClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (onOpenPendingItem === undefined) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onOpenPendingItem(itemId);
  };
  return (
    <a
      className={`wv-mark-chip is-${tone} is-link`}
      href={href}
      onClick={handleClick}
      title={itemId}
    >
      <span>{label}</span>
      <ChevronRightIcon />
    </a>
  );
}

/**
 * Renders every present key of `Marks` without dropping or merging distinct mark kinds.
 * Type-checked exhaustively against `MARK_KEYS` via `switch` on `MarkKey`.
 */
function renderMarkKey(
  key: MarkKey,
  marks: Marks,
  locale: ViewerLocale,
  onOpenPendingItem: ((itemId: string) => void) | undefined,
  label: (field: string) => string,
): ReactNode[] {
  const s = getStrings(locale);
  switch (key) {
    case "disputed":
      return (marks.disputed ?? []).map((entry) => (
        <PendingChipLink
          key={`disputed-${entry.item}-${entry.fields.join(",")}`}
          itemId={entry.item}
          label={s.markDisputed(entry.fields.map(label))}
          tone="warn"
          onOpenPendingItem={onOpenPendingItem}
        />
      ));
    case "awaiting":
      return (marks.awaiting ?? []).map((entry) => (
        <PendingChipLink
          key={`awaiting-${entry.item}-${entry.fields.join(",")}-${entry.proposed_revert?.undo ?? ""}`}
          itemId={entry.item}
          label={s.markAwaiting(
            entry.fields.map(label),
            entry.proposed_revert !== undefined,
            entry.proposed === null,
          )}
          tone="inf"
          onOpenPendingItem={onOpenPendingItem}
        />
      ));
    case "flagged":
      return (marks.flagged ?? []).map((entry) => (
        <PendingChipLink
          key={`flagged-${entry.item}-${entry.reason}-${entry.related?.row ?? entry.related?.entity ?? ""}`}
          itemId={entry.item}
          label={s.markFlagged(entry.reason)}
          tone="warn"
          onOpenPendingItem={onOpenPendingItem}
        />
      ));
    case "corrected":
      return marks.corrected === true
        ? [
            <span key="corrected" className="wv-mark-chip is-neutral">
              {s.markCorrected}
            </span>,
          ]
        : [];
    case "revoked":
      return marks.revoked !== undefined
        ? [
            <span key="revoked" className="wv-mark-chip is-bad" title={`#${marks.revoked.seq}`}>
              {s.markRevoked}
            </span>,
          ]
        : [];
    case "possibly_affected":
      return marks.possibly_affected !== undefined
        ? [
            <span
              key="possibly_affected"
              className="wv-mark-chip is-warn"
              title={marks.possibly_affected.reason}
            >
              {s.markPossiblyAffected}
            </span>,
          ]
        : [];
    case "partially_deleted":
      return marks.partially_deleted === true
        ? [
            <span key="partially_deleted" className="wv-mark-chip is-bad">
              {s.markPartiallyDeleted}
            </span>,
          ]
        : [];
    case "pending_deletion":
      return marks.pending_deletion !== undefined
        ? [
            <PendingChipLink
              key={`pending_deletion-${marks.pending_deletion.item}`}
              itemId={marks.pending_deletion.item}
              label={s.markPendingDeletion}
              tone="bad"
              onOpenPendingItem={onOpenPendingItem}
            />,
          ]
        : [];
    case "dangling_ref":
      return (marks.dangling_ref ?? []).map((entry) => (
        <span key={`dangling_ref-${entry.field}-${entry.state}`} className="wv-mark-chip is-bad">
          {s.markDanglingRef(label(entry.field), entry.state)}
        </span>
      ));
    case "premise_changed":
      return (marks.premise_changed ?? []).map((entry) => (
        <span
          key={
            "hidden" in entry
              ? `premise_changed-hidden-${entry.since}-${entry.fields.join(",")}`
              : `premise_changed-${entry.premise.table}-${entry.premise.row ?? entry.premise.entity ?? ""}-${entry.since}-${entry.fields.join(",")}`
          }
          className="wv-mark-chip is-warn"
          title={"hidden" in entry ? `#${entry.since}` : `${entry.reason} · #${entry.since}`}
        >
          {"hidden" in entry
            ? s.markPremiseChangedHidden
            : s.markPremiseChanged(entry.premise.table)}
        </span>
      ));
    case "premise_changed_total": {
      if (marks.premise_changed_total === undefined) return [];
      const shown = marks.premise_changed?.length ?? 0;
      return [
        <span key="premise_changed_total" className="wv-mark-chip is-warn num">
          {s.markPremiseChangedTotal(marks.premise_changed_total, shown)}
        </span>,
      ];
    }
    case "computed_at_read":
      return marks.computed_at_read === true
        ? [
            <span key="computed_at_read" className="wv-mark-chip is-neutral">
              {s.markComputedAtRead}
            </span>,
          ]
        : [];
    case "linked":
      // Linked table rows carry no pending item and must never link to one.
      return marks.linked === true
        ? [
            <span key="linked" className="wv-mark-chip is-good">
              {s.markLinked}
            </span>,
          ]
        : [];
  }
}

/**
 * Renders every present key of `InputMarks` exhaustively against `INPUT_MARK_KEYS`.
 */
function renderInputMarkKey(
  key: InputMarkKey,
  inputMarks: InputMarks,
  locale: ViewerLocale,
  onOpenPendingItem: ((itemId: string) => void) | undefined,
): ReactNode[] {
  const s = getStrings(locale);
  switch (key) {
    case "disputed":
      return inputMarks.disputed > 0
        ? [
            <span key="in-disputed" className="wv-mark-chip is-warn num">
              {s.inputMarkDisputed(inputMarks.disputed)}
            </span>,
          ]
        : [];
    case "awaiting":
      return inputMarks.awaiting > 0
        ? [
            <span key="in-awaiting" className="wv-mark-chip is-inf num">
              {s.inputMarkAwaiting(inputMarks.awaiting)}
            </span>,
          ]
        : [];
    case "flagged":
      return inputMarks.flagged > 0
        ? [
            <span key="in-flagged" className="wv-mark-chip is-warn num">
              {s.inputMarkFlagged(inputMarks.flagged)}
            </span>,
          ]
        : [];
    case "premise_changed":
      return inputMarks.premise_changed > 0
        ? [
            <span key="in-premise_changed" className="wv-mark-chip is-warn num">
              {s.inputMarkPremiseChanged(inputMarks.premise_changed)}
            </span>,
          ]
        : [];
    case "items":
      return inputMarks.items.map((itemId) => (
        <PendingChipLink
          key={`in-item-${itemId}`}
          itemId={itemId}
          label={s.inputMarkItemsLabel}
          tone="neutral"
          onOpenPendingItem={onOpenPendingItem}
        />
      ));
  }
}

export function MarksBadges({
  marks,
  inputMarks,
  locale,
  onOpenPendingItem,
  fieldLabel = (field) => field,
}: {
  readonly marks?: Marks | undefined;
  readonly inputMarks?: InputMarks | undefined;
  readonly locale: ViewerLocale;
  readonly onOpenPendingItem?: ((itemId: string) => void) | undefined;
  /** The name a reader knows a field by. */
  readonly fieldLabel?: ((field: string) => string) | undefined;
}) {
  const s = getStrings(locale);
  const markNodes: ReactNode[] =
    marks !== undefined
      ? MARK_KEYS.flatMap((key) => renderMarkKey(key, marks, locale, onOpenPendingItem, fieldLabel))
      : [];
  const inputNodes: ReactNode[] =
    inputMarks !== undefined
      ? INPUT_MARK_KEYS.flatMap((key) =>
          renderInputMarkKey(key, inputMarks, locale, onOpenPendingItem),
        )
      : [];

  if (markNodes.length === 0 && inputNodes.length === 0) return null;

  return (
    <div className="wv-marks-group">
      {markNodes.length > 0 && <div className="wv-marks-list">{markNodes}</div>}
      {inputNodes.length > 0 && (
        <div className="wv-marks-list is-input">
          <span className="wv-marks-prefix">{s.inputMarksPrefix}</span>
          {inputNodes}
        </div>
      )}
    </div>
  );
}
