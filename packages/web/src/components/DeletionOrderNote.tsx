// The other deletions of the same or connected rows, in the order in which to cancel them, each with when it is
// carried out, and until when it can be cancelled where that is sooner: before a deletion is cancelled
// (`DeletionDetail.cancel_first`), and after (`ResolveResult.cancelled.still_pending`).

import type { CancelLimit, Instant, ItemId } from "@fluxvita/saveslot-contract";
import type { MouseEvent } from "react";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { pendingItemPath } from "../routes.ts";
import { deadlineText } from "./Zones.tsx";

export function DeletionOrderNote({
  text,
  deletions,
  locale,
  timeZone,
  onOpenPendingItem,
}: {
  readonly text: string;
  readonly deletions:
    | readonly ({ readonly deletion: ItemId; readonly expires_at: Instant } & CancelLimit)[]
    | undefined;
  readonly locale: ViewerLocale;
  /** The slot's time zone, when it is known. */
  readonly timeZone: string | undefined;
  readonly onOpenPendingItem: (itemId: string) => void;
}) {
  if (deletions === undefined || deletions.length === 0) return null;
  const s = getStrings(locale);
  const open = (e: MouseEvent<HTMLAnchorElement>, id: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onOpenPendingItem(id);
  };
  return (
    <div className="wv-banner wv-banner-warn" role="status">
      <div className="wv-produced-list">
        <span>{text}</span>
        <div className="wv-inline-links">
          {deletions.map((d) => (
            <a
              key={d.deletion}
              href={pendingItemPath(d.deletion)}
              className="wv-mark-chip is-warn num"
              onClick={(e) => open(e, d.deletion)}
            >
              {d.deletion} · {s.deletionDue(deadlineText(d.expires_at, locale, timeZone))}
              {d.uncancellable !== undefined
                ? ` · ${s.deletionDueUncancellable}`
                : d.cancellable_until !== undefined
                  ? ` · ${s.deletionDueSooner(deadlineText(d.cancellable_until, locale, timeZone))}`
                  : ""}
            </a>
          ))}
        </div>
      </div>
    </div>
  );
}
