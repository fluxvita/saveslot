// The records of one page of a table, as a table whose heading and first column stay in place, or
// as cards where the page is a phone's. A row is opened by its title, the first column, or by a
// click anywhere on it.

import type { Row } from "@fluxvita/saveslot-contract";
import { type MouseEvent, useRef } from "react";
import type { BrowsingCatalogTable } from "../browsing-contract.ts";
import { useColumnDrag } from "../hooks/useColumnDrag.ts";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { fieldLabel, pickDisplayName } from "../labels.ts";
import { formatTargetLabel, isDeletedValue, recordLinkId } from "../record-format.ts";
import {
  columnWidth,
  fieldsInOrder,
  hasMarks,
  isNumberField,
  type KindTones,
  recordTitle,
} from "../record-view.ts";
import type { SortState } from "../records-history.ts";
import { rowPath } from "../routes.ts";
import type { TableLayout } from "../table-layout.ts";
import { MarksBadges } from "./MarksBadges.tsx";
import { isPlainClick, PageLink } from "./PageLink.tsx";
import { RecordReading } from "./RecordReading.tsx";
import { RecordValue } from "./RecordValue.tsx";
import { bizTime, DeletedValue, segmentText, valueHover } from "./Zones.tsx";

type Field = BrowsingCatalogTable["fields"][number];

interface RecordList {
  readonly slotId: string;
  readonly table: BrowsingCatalogTable;
  readonly rows: readonly Row[];
  readonly titleField: Field | undefined;
  /** The colors of what says of what kind a record is. */
  readonly kinds: KindTones;
  readonly locale: ViewerLocale;
  readonly onOpenRow: (rowId: string) => void;
  /** Opens the row at a place of the page beside the list; absent where there is no room for it. */
  readonly onPeek?: ((at: number) => void) | undefined;
  readonly onOpenPendingItem: (itemId: string) => void;
}

/** Stretches of one entity, and rows of a linked table, have no ID of their own. */
const rowKey = (row: Row, at: number): string =>
  `${recordLinkId(row) ?? "row"}-${row.valid_from ?? ""}-${at}`;

function RecordTitle({
  row,
  slotId,
  table,
  titleField,
  locale,
  at,
  onOpenRow,
  onPeek,
}: Omit<RecordList, "rows" | "kinds" | "onOpenPendingItem"> & {
  readonly row: Row;
  readonly at: number;
}) {
  const id = table.kind === "base" ? recordLinkId(row) : undefined;
  const title = recordTitle(row, titleField, locale, table.timezone);
  const text = title ?? (table.kind === "linked" ? "—" : formatTargetLabel(row, locale));
  const taken = titleField !== undefined && isDeletedValue(row.values[titleField.name], row.marks);
  return (
    <>
      {id === undefined && onPeek !== undefined ? (
        <button
          type="button"
          className="wv-row-link wv-record-title"
          title={text}
          onClick={() => onPeek(at)}
        >
          {text}
        </button>
      ) : id === undefined ? (
        <span className="wv-record-title" title={text}>
          {text}
        </span>
      ) : (
        <PageLink
          href={rowPath(slotId, table.table_id, id)}
          className={`wv-row-link wv-record-title ${title === undefined ? "wv-mono-text num" : ""}`}
          title={title === undefined ? undefined : `${title}\n${id}`}
          onOpen={() => (onPeek === undefined ? onOpenRow(id) : onPeek(at))}
        >
          {text}
        </PageLink>
      )}
      {taken && <DeletedValue locale={locale} />}
    </>
  );
}

/** The columns that are not a field; no field's name has the sign. */
const TITLE = "$title";
const MARKS = "$marks";
const FROM = "$from";
const TO = "$to";

/** Of a column shown after the others were given their widths. */
const NEW_WIDTH = { short: 120, medium: 200, long: 320 };

export function RecordsTable({
  fields,
  layout,
  onLayout,
  sort,
  onSort,
  open,
  ...list
}: RecordList & {
  /** The columns after the title's, in the order they are shown in. */
  readonly fields: readonly Field[];
  readonly layout: TableLayout;
  readonly onLayout: (layout: TableLayout) => void;
  readonly sort: SortState | null;
  readonly onSort: (field: string) => void;
  /** The place of the row open beside the list. */
  readonly open?: number | undefined;
}) {
  const { table, rows, titleField, kinds, locale, onOpenRow, onPeek, onOpenPendingItem } = list;
  const s = getStrings(locale);
  const isState = table.time?.type === "state";
  // Every mark is shown (13-web-viewer/05-browsing): the column is left out where there is none.
  const marked = rows.some((r) => hasMarks(r.marks, r.input_marks));
  // A linked table without a title field has nothing to call a row by.
  const titled = titleField !== undefined || table.kind !== "linked";
  const columns = fields.map((field) => ({
    field,
    width: columnWidth(field, rows),
    number: isNumberField(field),
  }));

  const ref = useRef<HTMLTableElement>(null);
  const drag = useColumnDrag(
    ref,
    fields.map((f) => f.name),
    layout,
    onLayout,
  );
  // Once one width is the person's, all are fixed, and what is left over is no column's.
  const sized = Object.keys(layout.widths).length > 0;
  const widths = [
    ...(titled ? [{ name: TITLE, width: layout.widths[TITLE] ?? 280 }] : []),
    ...(marked ? [{ name: MARKS, width: layout.widths[MARKS] ?? 240 }] : []),
    ...(isState
      ? [FROM, TO].map((name) => ({ name, width: layout.widths[name] ?? NEW_WIDTH.short }))
      : []),
    ...columns.map((c) => ({
      name: c.field.name,
      width: layout.widths[c.field.name] ?? NEW_WIDTH[c.width],
    })),
  ];
  const edge = (name: string, side: string) => (
    // biome-ignore lint/a11y/noStaticElementInteractions: by keyboard the width is set from the heading.
    <span
      className={`wv-col-grip ${side} ${drag.sizing === name ? "is-held" : ""}`}
      aria-hidden="true"
      title={s.browse.columnWidth}
      onPointerDown={(e) => drag.startSize(e, name)}
      onDoubleClick={() => drag.fit(name)}
    />
  );
  /** Both sides of the line between two columns set the width of the one before it. */
  const grip = (name: string) => {
    const before = widths[widths.findIndex((w) => w.name === name) - 1];
    return (
      <>
        {before !== undefined && edge(before.name, "is-start")}
        {edge(name, "is-end")}
      </>
    );
  };
  const label = (field: Field) => pickDisplayName(field.label, field.name, locale);

  const heading = (field: Field, className: string, name = field.name) => {
    const dir = sort?.field === field.name ? sort.dir : undefined;
    return (
      <th
        key={field.name}
        scope="col"
        data-column={name}
        onPointerDown={(e) => drag.startMove(e, name)}
        className={`${className} ${drag.held?.name === name ? "is-held" : ""}`}
        aria-sort={dir === undefined ? "none" : dir === "asc" ? "ascending" : "descending"}
      >
        <button
          type="button"
          className={`wv-sort-btn ${dir === undefined ? "" : "is-active"}`}
          title={name === TITLE ? undefined : s.browse.columnMove}
          onKeyDown={(e) => drag.onKey(e, name)}
          onClick={() => {
            if (drag.dragged.current) drag.dragged.current = false;
            else onSort(field.name);
          }}
        >
          <span>{label(field)}</span>
          {dir !== undefined && (
            <span className="wv-sort-arrow" aria-hidden="true">
              {dir === "asc" ? "↑" : "↓"}
            </span>
          )}
        </button>
        {grip(name)}
      </th>
    );
  };
  const heldField = fields.find((f) => f.name === drag.held?.name);

  const openOnClick = (e: MouseEvent<HTMLTableRowElement>, at: number, id: string | undefined) => {
    if (!isPlainClick(e) || (e.target as Element).closest("a, button") !== null) return;
    // The end of a selection of text is a click too.
    if (window.getSelection()?.isCollapsed === false) return;
    if (onPeek !== undefined) onPeek(at);
    else if (id !== undefined) onOpenRow(id);
  };

  return (
    <>
      <table
        ref={ref}
        className={`wv-records-table ${sized ? "is-sized" : ""}`}
        style={sized ? { width: widths.reduce((sum, w) => sum + w.width, 0) } : undefined}
      >
        {sized && (
          <colgroup>
            {widths.map((w) => (
              <col key={w.name} style={{ width: w.width }} />
            ))}
            <col />
          </colgroup>
        )}
        <thead>
          <tr>
            {titled &&
              (titleField === undefined ? (
                <th scope="col" className="is-title" data-column={TITLE}>
                  {s.browse.record}
                  {grip(TITLE)}
                </th>
              ) : (
                heading(titleField, "is-title", TITLE)
              ))}
            {marked && (
              <th scope="col" data-column={MARKS}>
                {s.recordsColMarks}
                {grip(MARKS)}
              </th>
            )}
            {isState && (
              <>
                <th scope="col" data-column={FROM}>
                  {s.recordsColValidFrom}
                  {grip(FROM)}
                </th>
                <th scope="col" data-column={TO}>
                  {s.recordsColValidTo}
                  {grip(TO)}
                </th>
              </>
            )}
            {columns.map((c) => heading(c.field, c.number ? "is-number" : `is-${c.width}`))}
            {sized && <td className="wv-col-rest" aria-hidden="true" />}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, at) => {
            const id = table.kind === "base" ? recordLinkId(row) : undefined;
            return (
              // biome-ignore lint/a11y/useKeyWithClickEvents: the link in the first column is the way by keyboard.
              <tr
                key={rowKey(row, at)}
                className={`${id === undefined && onPeek === undefined ? "" : "is-link"} ${at === open ? "is-open" : ""}`}
                aria-current={at === open ? "true" : undefined}
                onClick={(e) => openOnClick(e, at, id)}
              >
                {titled && (
                  <th scope="row" className="is-title">
                    <RecordTitle {...list} row={row} at={at} />
                  </th>
                )}
                {marked && (
                  <td className="wv-marks-cell">
                    <MarksBadges
                      marks={row.marks}
                      fieldLabel={(f) => fieldLabel(table, f, locale)}
                      inputMarks={row.input_marks}
                      locale={locale}
                      onOpenPendingItem={onOpenPendingItem}
                    />
                  </td>
                )}
                {isState && (
                  <>
                    <td className="is-short num">
                      {isDeletedValue(row.valid_from, row.marks) ? (
                        <DeletedValue locale={locale} />
                      ) : typeof row.valid_from === "string" ? (
                        bizTime(row.valid_from, locale, table.timezone)
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="is-short num">
                      {isDeletedValue(row.valid_to, row.marks) ? (
                        <DeletedValue locale={locale} />
                      ) : row.valid_to === null || row.valid_to === undefined ? (
                        s.spansOngoing
                      ) : (
                        (row.valid_to_inclusive ?? bizTime(row.valid_to, locale, table.timezone))
                      )}
                    </td>
                  </>
                )}
                {columns.map(({ field, width, number }) => {
                  const value = row.values[field.name];
                  const hover =
                    valueHover(value, field.type, locale, table.timezone) ??
                    (width !== "short" && typeof value === "string" ? value : undefined);
                  return (
                    <td
                      key={field.name}
                      className={number ? "is-number num" : `is-${width}`}
                      title={hover}
                    >
                      <div className="wv-cell">
                        <RecordValue
                          value={value}
                          field={field}
                          marks={row.marks}
                          locale={locale}
                          timeZone={table.timezone}
                          tones={kinds.get(field.name)}
                          inList
                        />
                      </div>
                    </td>
                  );
                })}
                {sized && <td className="wv-col-rest" aria-hidden="true" />}
              </tr>
            );
          })}
        </tbody>
      </table>
      {drag.held !== undefined && heldField !== undefined && (
        <>
          <div
            className="wv-col-held"
            aria-hidden="true"
            style={{ left: drag.held.x + 12, top: drag.held.y + 8 }}
          >
            {label(heldField)}
          </div>
          <div className="wv-col-line" aria-hidden="true" style={drag.held.line} />
        </>
      )}
    </>
  );
}

/** How many fields a card shows; the record's page has them all. Without a page the card has. */
const CARD_FIELDS = 4;

export function RecordCards(list: RecordList) {
  const { table, rows, titleField, kinds, locale, onOpenPendingItem } = list;
  const isState = table.time?.type === "state";
  // What every record must have says the most of one.
  const rank = (f: Field) =>
    table.external_key?.includes(f.name) === true ? 2 : f.required === true ? 0 : 1;
  const fields = [...fieldsInOrder(table, titleField)].sort((a, b) => rank(a) - rank(b));
  return (
    <ul className="wv-record-cards">
      {rows.map((row, at) => {
        const hasPage = table.kind === "base" && recordLinkId(row) !== undefined;
        const shown = fields
          .filter((f) => row.values[f.name] !== null)
          .filter((f) => row.values[f.name] !== undefined || isDeletedValue(undefined, row.marks))
          .slice(0, CARD_FIELDS);
        return (
          <li key={rowKey(row, at)} className="wv-record-item">
            <RecordTitle {...list} row={row} at={at} />
            {isState && (
              <div className="wv-rev-meta num">{segmentText(row, locale, table.timezone)}</div>
            )}
            <MarksBadges
              marks={row.marks}
              fieldLabel={(f) => fieldLabel(table, f, locale)}
              inputMarks={row.input_marks}
              locale={locale}
              onOpenPendingItem={onOpenPendingItem}
            />
            {hasPage ? (
              <dl className="wv-record-item-fields">
                {shown.map((field) => (
                  <div key={field.name}>
                    <dt>{pickDisplayName(field.label, field.name, locale)}</dt>
                    <dd>
                      <RecordValue
                        value={row.values[field.name]}
                        field={field}
                        marks={row.marks}
                        locale={locale}
                        timeZone={table.timezone}
                        tones={kinds.get(field.name)}
                        inList
                      />
                    </dd>
                  </div>
                ))}
              </dl>
            ) : (
              <RecordReading
                table={table}
                row={row}
                titleField={
                  recordTitle(row, titleField, locale, table.timezone) === undefined
                    ? undefined
                    : titleField
                }
                kinds={kinds}
                locale={locale}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
