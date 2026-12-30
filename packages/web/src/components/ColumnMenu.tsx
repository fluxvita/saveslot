// How a table's records are shown: how many on a page, and which columns. The columns are a choice of
// this device that leaves the data as it is.

import type { BrowsingCatalogTable } from "../browsing-contract.ts";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { pickDisplayName } from "../labels.ts";
import { Popover } from "./Popover.tsx";

const PAGE_SIZE_OPTIONS = [20, 50, 100] as const;

export function PageSize({
  size,
  locale,
  onChange,
}: {
  readonly size: number;
  readonly locale: ViewerLocale;
  readonly onChange: (size: number) => void;
}) {
  return (
    <label className="wv-pager-size">
      <span>{getStrings(locale).recordsPageSize}</span>
      <select
        className="wv-select wv-pager-select"
        value={size}
        onChange={(e) => onChange(Number(e.target.value))}
      >
        {PAGE_SIZE_OPTIONS.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
    </label>
  );
}

export function ColumnMenu({
  fields,
  hidden,
  pageSize,
  locale,
  laidOut,
  onChange,
  onReset,
  onPageSize,
}: {
  readonly fields: readonly BrowsingCatalogTable["fields"][number][];
  readonly hidden: readonly string[];
  readonly pageSize: number;
  readonly locale: ViewerLocale;
  /** The person changed the widths or the order. */
  readonly laidOut: boolean;
  readonly onChange: (hidden: readonly string[]) => void;
  /** All the columns, as wide and in the order they would be. */
  readonly onReset: () => void;
  readonly onPageSize: (size: number) => void;
}) {
  const t = getStrings(locale).browse;
  const count = fields.filter((f) => hidden.includes(f.name)).length;
  return (
    <>
      {count > 0 && <span className="wv-pager-info num">{t.columnsHidden(count)}</span>}
      <Popover label={t.columns}>
        <div className="wv-menu-row">
          <PageSize size={pageSize} locale={locale} onChange={onPageSize} />
          <button
            type="button"
            className="wv-btn wv-btn-sm wv-btn-ghost"
            disabled={count === 0 && !laidOut}
            onClick={onReset}
          >
            {t.columnsAll}
          </button>
        </div>
        <p className="wv-hint-text">{t.columnsHint}</p>
        <div className="wv-column-menu">
          {fields.map((f) => (
            <label key={f.name} className="wv-column-choice">
              <input
                type="checkbox"
                checked={!hidden.includes(f.name)}
                onChange={(e) =>
                  onChange(
                    e.target.checked ? hidden.filter((n) => n !== f.name) : [...hidden, f.name],
                  )
                }
              />
              <span>{pickDisplayName(f.label, f.name, locale)}</span>
            </label>
          ))}
        </div>
      </Popover>
    </>
  );
}
