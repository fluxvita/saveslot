// The time zones of what a page shows (13-web-viewer/05-browsing «The time zone of what is shown»):
// a slot's content and its history in the slot's, every other instant in the reader's device's.

import type { FieldType, Marks, Value } from "@fluxvita/saveslot-contract";
import {
  deviceTimeZone,
  formatInstantFull,
  formatInstantShort,
  getStrings,
  instantHover,
  otherTimeZone,
  type ViewerLocale,
} from "../i18n.ts";
import { isDeletedValue } from "../record-format.ts";

/** The line naming the slot's time zone, when it is not the device's. */
export function ZoneNote({
  timeZone,
  dataOnly = false,
  locale,
}: {
  readonly timeZone: string | undefined;
  /** The page has no instant shown in the device's time zone. */
  readonly dataOnly?: boolean;
  readonly locale: ViewerLocale;
}) {
  const zone = otherTimeZone(timeZone);
  if (zone === undefined) return null;
  const s = getStrings(locale);
  return (
    <p className="wv-zone-note">
      {dataOnly ? s.timesInZone(zone) : s.timesInZones(zone, deviceTimeZone())}
    </p>
  );
}

/** An instant with its year; hovering gives the whole of it. Without `timeZone`, in the device's. */
export function InstantText({
  at,
  timeZone,
  locale,
}: {
  readonly at: string;
  readonly timeZone?: string | undefined;
  readonly locale: ViewerLocale;
}) {
  return (
    <time dateTime={at} title={formatInstantFull(at, locale, timeZone)}>
      {formatInstantShort(at, locale, {
        includeYear: true,
        ...(timeZone !== undefined ? { timeZone } : {}),
      })}
    </time>
  );
}

/**
 * Until when something can be done, in the device's time zone, which is named beside it unless it
 * is known to be the slot's too: read in the wrong zone, a deadline is missed.
 */
export function deadlineText(
  at: string,
  locale: ViewerLocale,
  slotTimeZone: string | undefined,
): string {
  const text = formatInstantShort(at, locale, { includeYear: true });
  return slotTimeZone !== undefined && otherTimeZone(slotTimeZone) === undefined
    ? text
    : getStrings(locale).timeInZone(text, deviceTimeZone());
}

/** An end of a period of valid time: a date as it is, an instant in the slot's time zone. */
export const bizTime = (
  value: string,
  locale: ViewerLocale,
  timeZone: string | undefined,
): string =>
  value.includes("T")
    ? formatInstantShort(value, locale, {
        includeYear: true,
        ...(timeZone !== undefined ? { timeZone } : {}),
      })
    : value;

/** What stands in place of a value a deletion took. */
export function DeletedValue({ locale }: { readonly locale: ViewerLocale }) {
  const s = getStrings(locale);
  return (
    <span className="wv-deleted-value" title={s.valueDeletedHint}>
      {s.valueDeleted}
    </span>
  );
}

/** The words for a period of valid time. An end a deletion took is not an open one. */
export function segmentText(
  valid: {
    readonly valid_from?: string | null | undefined;
    readonly valid_to?: string | null | undefined;
    readonly valid_to_inclusive?: string | undefined;
    readonly marks?: Pick<Marks, "partially_deleted"> | undefined;
  },
  locale: ViewerLocale,
  timeZone: string | undefined,
): string {
  const s = getStrings(locale);
  const { valid_from: from, valid_to: to, marks } = valid;
  return s.rowSegmentHeading(
    isDeletedValue(from, marks)
      ? s.valueDeleted
      : from === null || from === undefined
        ? "—"
        : bizTime(from, locale, timeZone),
    isDeletedValue(to, marks)
      ? s.valueDeleted
      : to === null || to === undefined
        ? s.spansOngoing
        : (valid.valid_to_inclusive ?? bizTime(to, locale, timeZone)),
  );
}

/** The hover text of a record's value: the whole of an instant, nothing for any other. */
export const valueHover = (
  value: Value | undefined,
  fieldType: FieldType | undefined,
  locale: ViewerLocale,
  timeZone: string | undefined,
): string | undefined =>
  fieldType === "zoned_datetime" && typeof value === "string"
    ? instantHover(
        value,
        { name: "", type: fieldType, ...(timeZone !== undefined ? { timeZone } : {}) },
        locale,
      )
    : undefined;
