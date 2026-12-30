// What a record says, made to be read: what is short in a grid, then the texts. In a column, as beside
// a list, or in two on a page of its own: the texts at the left, the facts at the right.

import type { Row } from "@fluxvita/saveslot-contract";
import { type ReactNode, useState } from "react";
import type { BrowsingCatalogTable } from "../browsing-contract.ts";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { pickDisplayName } from "../labels.ts";
import { isDeletedValue } from "../record-format.ts";
import {
  fieldsInOrder,
  isNumberField,
  type KindTones,
  textWidth,
  webAddress,
} from "../record-view.ts";
import { RecordValue } from "./RecordValue.tsx";
import { valueHover } from "./Zones.tsx";

type Field = BrowsingCatalogTable["fields"][number];

/** A text longer than this is read as one: the full width, with the line height of a text. */
const LONG_TEXT = 40;

/** A text that would push the others out of sight: its start, and the rest when asked for. */
const FOLDED_TEXT = 700;

function LongText({
  text,
  locale,
  children,
}: {
  readonly text: string;
  readonly locale: ViewerLocale;
  readonly children: ReactNode;
}) {
  const t = getStrings(locale).browse;
  const [whole, setWhole] = useState(false);
  if (textWidth(text) <= FOLDED_TEXT) return children;
  return (
    <>
      <div className={whole ? undefined : "wv-folded"}>{children}</div>
      <button
        type="button"
        className="wv-btn wv-btn-sm wv-btn-ghost wv-unfold"
        aria-expanded={whole}
        onClick={() => setWhole((w) => !w)}
      >
        {whole ? t.foldText : t.wholeText}
      </button>
    </>
  );
}

export function RecordReading({
  table,
  row,
  titleField,
  kinds,
  columns = false,
  locale,
  wasThere = () => true,
  foot,
}: {
  readonly table: BrowsingCatalogTable;
  readonly row: Row;
  /** Shown above already. */
  readonly titleField: Field | undefined;
  /** The colors of what says of what kind a record is. */
  readonly kinds: KindTones;
  readonly columns?: boolean;
  readonly locale: ViewerLocale;
  /** Whether a field without a value was in the record, and its value deleted. */
  readonly wasThere?: (field: string) => boolean;
  /** After what is short: what only identifies the record. */
  readonly foot?: ReactNode;
}) {
  const t = getStrings(locale).browse;
  const isKey = (f: Field) => table.external_key?.includes(f.name) === true;
  const isEmpty = (f: Field) =>
    (row.values[f.name] ?? null) === null && !isDeletedValue(row.values[f.name], row.marks);
  const isLong = (f: Field) => {
    const v = row.values[f.name];
    return typeof v === "string" && webAddress(v) === undefined && textWidth(v) > LONG_TEXT;
  };
  const rest = fieldsInOrder(table, titleField);
  const filled = rest.filter((f) => !isEmpty(f));
  const long = filled.filter(isLong);
  const keys = filled.filter((f) => isKey(f) && !isLong(f));
  const short = filled.filter((f) => !isKey(f) && !isLong(f));
  const empty = rest.filter(isEmpty);
  const label = (f: Field) => pickDisplayName(f.label, f.name, locale);
  const pairs = (fields: readonly Field[], className: string) =>
    fields.length > 0 && (
      <dl className={className}>
        {fields.map((f) => (
          <div
            key={`${row.row ?? row.entity ?? ""}-${f.name}`}
            className={webAddress(row.values[f.name]) === undefined ? undefined : "is-wide"}
          >
            <dt title={f.name}>{label(f)}</dt>
            <dd
              className={isNumberField(f) ? "num" : undefined}
              title={valueHover(row.values[f.name], f.type, locale, table.timezone)}
            >
              <LongText text={String(row.values[f.name])} locale={locale}>
                <RecordValue
                  value={row.values[f.name]}
                  field={f}
                  marks={row.marks}
                  locale={locale}
                  timeZone={table.timezone}
                  mayBeAbsent={!wasThere(f.name)}
                  tones={kinds.get(f.name)}
                />
              </LongText>
            </dd>
          </div>
        ))}
      </dl>
    );
  const facts = pairs(short, "wv-peek-facts");
  const texts = pairs(long, "wv-peek-texts");
  const under = (keys.length > 0 || foot !== undefined || empty.length > 0) && (
    <div className="wv-peek-foot">
      {pairs(keys, "wv-peek-keys")}
      {foot}
      {empty.length > 0 && <p>{t.emptyFields(empty.map(label))}</p>}
    </div>
  );
  if (!columns)
    return (
      <>
        {facts}
        {texts}
        {under}
      </>
    );
  return (
    <div className={`wv-reading ${long.length === 0 ? "is-facts" : ""}`}>
      {long.length > 0 && <div className="wv-reading-texts">{texts}</div>}
      <div className="wv-reading-facts">
        {facts}
        {under}
      </div>
    </div>
  );
}
