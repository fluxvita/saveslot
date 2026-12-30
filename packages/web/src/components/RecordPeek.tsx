// One record open beside the list it is in, made to be read: what is short in a grid, then the texts,
// then what only identifies it. It shows what the list has read already, so going from one record to
// the next takes no time; the history and the evidence are on the record's own page.

import type { Row } from "@fluxvita/saveslot-contract";
import { useEffect, useRef } from "react";
import type { BrowsingCatalogTable } from "../browsing-contract.ts";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { fieldLabel } from "../labels.ts";
import { formatTargetLabel, recordLinkId } from "../record-format.ts";
import { type KindTones, recordTitle } from "../record-view.ts";
import { CloseIcon, ExpandIcon } from "./Icons.tsx";
import { MarksBadges } from "./MarksBadges.tsx";
import { RecordReading } from "./RecordReading.tsx";
import { segmentText } from "./Zones.tsx";

type Field = BrowsingCatalogTable["fields"][number];

export function RecordPeek({
  table,
  row,
  titleField,
  kinds,
  at,
  of,
  locale,
  onStep,
  onOpenPage,
  onClose,
  onOpenPendingItem,
}: {
  readonly table: BrowsingCatalogTable;
  readonly row: Row;
  readonly titleField: Field | undefined;
  /** The colors of what says of what kind a record is. */
  readonly kinds: KindTones;
  readonly at: number;
  readonly of: number;
  readonly locale: ViewerLocale;
  readonly onStep: (at: number) => void;
  /** Absent: the record has no page of its own. */
  readonly onOpenPage: (() => void) | undefined;
  readonly onClose: () => void;
  readonly onOpenPendingItem: (itemId: string) => void;
}) {
  const s = getStrings(locale);
  const t = s.browse;
  const ref = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  // The arrow keys go on from here, and a screen reader reads what opened.
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another record starts at its top.
  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 });
  }, [at]);

  const id = recordLinkId(row);
  const called = recordTitle(row, titleField, locale, table.timezone);
  const title = called ?? formatTargetLabel(row, locale);
  return (
    <aside ref={ref} className="wv-peek" aria-label={title} tabIndex={-1}>
      <div className="wv-peek-bar">
        <button
          type="button"
          className="wv-btn wv-btn-sm"
          disabled={at === 0}
          onClick={() => onStep(at - 1)}
        >
          {t.prevRecord}
        </button>
        <button
          type="button"
          className="wv-btn wv-btn-sm"
          disabled={at >= of - 1}
          onClick={() => onStep(at + 1)}
        >
          {t.nextRecord}
        </button>
        <span className="wv-pager-info num">{t.recordPosition(at + 1, of)}</span>
        <span className="wv-peek-space" />
        {onOpenPage !== undefined && (
          <button
            type="button"
            className="wv-icon-btn"
            aria-label={t.openPage}
            title={t.openPage}
            onClick={onOpenPage}
          >
            <ExpandIcon />
          </button>
        )}
        <button
          type="button"
          className="wv-icon-btn"
          aria-label={t.closeRecord}
          title={t.closeRecord}
          onClick={onClose}
        >
          <CloseIcon />
        </button>
      </div>
      <section
        ref={bodyRef}
        className="wv-peek-body"
        aria-label={title}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls has to take the focus for the keys to move it.
        tabIndex={0}
      >
        <h2 className="wv-peek-title" aria-live="polite">
          {title}
        </h2>
        {table.time?.type === "state" && (
          <p className="wv-rev-meta num">{segmentText(row, locale, table.timezone)}</p>
        )}
        <MarksBadges
          marks={row.marks}
          fieldLabel={(f) => fieldLabel(table, f, locale)}
          inputMarks={row.input_marks}
          locale={locale}
          onOpenPendingItem={onOpenPendingItem}
        />
        <RecordReading
          key={id ?? at}
          table={table}
          row={row}
          // Without a title to show above, the field says whether it is empty or was deleted.
          titleField={called === undefined ? undefined : titleField}
          kinds={kinds}
          locale={locale}
          foot={
            id === undefined ? undefined : (
              <p>
                {t.recordId} <span className="wv-mono-id num">{id}</span>
              </p>
            )
          }
        />
      </section>
    </aside>
  );
}
