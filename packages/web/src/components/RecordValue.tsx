// One value of a record: a value a deletion took says so, one that is a web address as a whole is a
// link to it, and what says of what kind a record is has a color. In a list an address is shown as
// its site; everywhere else as it is.

import type { Marks, Value } from "@fluxvita/saveslot-contract";
import type { BrowsingCatalogTable } from "../browsing-contract.ts";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { formatRecordValue, isDeletedValue } from "../record-format.ts";
import { isNumberField, siteOf, webAddress } from "../record-view.ts";
import { DeletedValue } from "./Zones.tsx";

export function RecordValue({
  value,
  field,
  marks,
  locale,
  timeZone,
  /** The record may not have had this field at that moment: it is empty, not deleted. */
  mayBeAbsent = false,
  tones,
  inList = false,
}: {
  readonly value: Value | undefined;
  readonly field: BrowsingCatalogTable["fields"][number];
  readonly marks: Marks | undefined;
  readonly locale: ViewerLocale;
  readonly timeZone: string;
  readonly mayBeAbsent?: boolean;
  /** The colors of the kinds this field tells records apart by, when it does (`kindTones`). */
  readonly tones?: ReadonlyMap<string, number> | undefined;
  readonly inList?: boolean;
}) {
  if (!mayBeAbsent && isDeletedValue(value, marks)) return <DeletedValue locale={locale} />;
  const href = field.type === "text" ? webAddress(value) : undefined;
  if (href !== undefined && typeof value === "string") {
    return (
      <a
        className="wv-value-link"
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        title={`${value}\n${getStrings(locale).browse.opensNewTab}`}
      >
        {inList ? siteOf(value) : value}
      </a>
    );
  }
  if (value === null || value === undefined) return <span className="wv-none">—</span>;
  const tone = typeof value === "string" ? tones?.get(value) : undefined;
  if (tone !== undefined) return <span className={`wv-kind is-${tone}`}>{String(value)}</span>;
  const quantity = typeof value === "object" && !Array.isArray(value) && "unit" in value;
  const unit = quantity ? value.unit : isNumberField(field) ? field.unit : undefined;
  if (unit !== undefined && unit !== "") {
    return (
      <>
        {quantity ? value.value : String(value)} <span className="wv-unit">{unit}</span>
      </>
    );
  }
  return (
    <>
      {formatRecordValue(value, locale, {
        fieldType: field.type,
        ...(field.unit !== undefined ? { unit: field.unit } : {}),
        timeZone,
      })}
    </>
  );
}
