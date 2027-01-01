// A cancellation that did not go through (04-contract-types «Error codes», `uncancelled`): that the
// deletion is still carried out and when, and which others to cancel first, before what the service says of
// it. A service that does not give this has its message alone.

import type { MouseEvent } from "react";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import type { Uncancelled } from "../pending-helpers.ts";
import { pendingItemPath } from "../routes.ts";
import { deadlineText } from "./Zones.tsx";

export function UncancelledNote({
  of,
  message,
  locale,
  timeZone,
  onOpenPendingItem,
}: {
  readonly of: Uncancelled | undefined;
  readonly message: string;
  readonly locale: ViewerLocale;
  readonly timeZone: string | undefined;
  readonly onOpenPendingItem: (itemId: string) => void;
}) {
  if (of === undefined) return <span>{message}</span>;
  const s = getStrings(locale);
  const at = (x: string) => deadlineText(x, locale, timeZone);
  const open = (e: MouseEvent<HTMLAnchorElement>, id: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onOpenPendingItem(id);
  };
  return (
    <div className="wv-produced-list">
      <strong>{s.deletionNotCancelled(at(of.expires_at))}</strong>
      {of.others !== undefined && of.others.length > 0 && (
        <>
          <span>
            {s.deletionCancelOthers(
              of.cancellable_until !== undefined ? at(of.cancellable_until) : undefined,
            )}
          </span>
          <div className="wv-inline-links">
            {of.others.map((id) => (
              <a
                key={id}
                href={pendingItemPath(id)}
                className="wv-mark-chip is-warn num"
                onClick={(e) => open(e, id)}
              >
                {id}
              </a>
            ))}
          </div>
        </>
      )}
      <span>{message}</span>
    </div>
  );
}
