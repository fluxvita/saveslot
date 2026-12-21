// Unified "Not found" view (#639).
// Removed, frozen, unauthorized, and nonexistent slots, tables, records, pending items, Artifacts,
// and unknown routes all render this exact same page without revealing which condition applied.

import { getStrings, type ViewerLocale } from "../i18n.ts";

export function NotFoundView({
  locale,
  onGoHome,
}: {
  readonly locale: ViewerLocale;
  readonly onGoHome: () => void;
}) {
  const s = getStrings(locale);
  return (
    <section className="wv-center-stage" data-testid="unified-not-found">
      <h1>{s.notFoundTitle}</h1>
      <p>{s.notFoundDesc}</p>
      <div className="wv-center-actions">
        <button type="button" className="wv-btn wv-btn-primary" onClick={onGoHome}>
          {s.backToSlots}
        </button>
      </div>
    </section>
  );
}
