// The rows a cancellation brought back though another deletion had taken them, each with the fields that
// have a value again (04-contract-types §4.8 `cancelled.rows[].came_back`). Nothing for the other rows.

import type { ResolveResult } from "@fluxvita/saveslot-contract";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { formatTargetLabel, formatTargetTable } from "../record-format.ts";

export type CancelledRows = NonNullable<ResolveResult["cancelled"]>["rows"];

export function CameBackNote({
  rows,
  locale,
}: {
  readonly rows: CancelledRows | undefined;
  readonly locale: ViewerLocale;
}) {
  const back = (rows ?? []).filter((r) => r.came_back !== undefined);
  if (back.length === 0) return null;
  return (
    <div className="wv-banner wv-banner-warn" role="status">
      <div className="wv-produced-list">
        <span>{getStrings(locale).deletionRowsCameBack}</span>
        {back.map((r) => {
          const row = `${formatTargetTable(r.target, locale)} · ${formatTargetLabel(r.target, locale)}`;
          const fields = r.came_back?.fields ?? [];
          return (
            <span key={row} className="wv-mono-text num">
              {fields.length > 0 ? `${row}: ${fields.join(", ")}` : row}
            </span>
          );
        })}
      </div>
    </div>
  );
}
