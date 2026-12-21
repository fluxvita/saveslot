// Quiet manual-refresh notice shown when `activity` reports matching changes (#639).
// Browsing pages never reload data automatically.

import { getStrings, type ViewerLocale } from "../i18n.ts";
import { RefreshIcon } from "./Icons.tsx";

export function ActivityBanner({
  hasUpdates,
  restored,
  locale,
  refreshing,
  onRefresh,
}: {
  readonly hasUpdates: boolean;
  readonly restored: boolean;
  readonly locale: ViewerLocale;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
}) {
  if (!hasUpdates) return null;
  const s = getStrings(locale);
  return (
    <div
      className="wv-banner wv-banner-neutral wv-activity-banner"
      role="status"
      aria-live="polite"
    >
      <span>{restored ? s.activityRestoredBanner : s.activityNewDataBanner}</span>
      <button type="button" className="wv-btn wv-btn-sm" disabled={refreshing} onClick={onRefresh}>
        <RefreshIcon className={refreshing ? "wv-spin" : undefined} />
        <span>{s.activityRefreshBtn}</span>
      </button>
    </div>
  );
}
