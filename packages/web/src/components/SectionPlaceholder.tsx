// Scoped read-only section shells for routes completed in follow-up PRs of #639
// (Pending, Read audit, Connections, and Row detail).

import { getStrings, type ViewerLocale } from "../i18n.ts";

export function SectionPlaceholder({
  kind,
  locale,
  itemId,
  onGoSlots,
}: {
  readonly kind: "pending" | "reads" | "connections" | "row";
  readonly locale: ViewerLocale;
  readonly itemId?: string | undefined;
  readonly onGoSlots: () => void;
}) {
  const s = getStrings(locale);
  const heading =
    kind === "pending"
      ? s.pendingHeading
      : kind === "reads"
        ? s.readsHeading
        : kind === "connections"
          ? s.connectionsHeading
          : s.rowDetailHeading;
  const subtitle =
    kind === "pending"
      ? s.pendingSubtitle
      : kind === "reads"
        ? s.readsSubtitle
        : kind === "connections"
          ? s.connectionsSubtitle
          : undefined;

  return (
    <div className="wv-list-page">
      <div className="wv-list-head">
        <div>
          <h1>{heading}</h1>
          {subtitle !== undefined && <p className="wv-list-sub">{subtitle}</p>}
        </div>
      </div>

      {kind === "reads" && (
        <div className="wv-banner wv-banner-neutral" role="note">
          <span>{s.readsSelfNotice}</span>
        </div>
      )}

      <section className="wv-center-stage">
        <h2>{itemId !== undefined ? itemId : heading}</h2>
        <p>{s.sectionPendingImpl}</p>
        <div className="wv-center-actions">
          <button type="button" className="wv-btn" onClick={onGoSlots}>
            {s.backToSlots}
          </button>
        </div>
      </section>
    </div>
  );
}
