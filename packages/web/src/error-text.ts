// What a browsing page says when a read fails: a sentence on what happened and what to do, and the
// code after it, for whoever is asked for help.

import { WebError } from "./client.ts";
import { getStrings, type ViewerLocale } from "./i18n.ts";

export function errorText(
  err: unknown,
  locale: ViewerLocale,
  /** What a person typed for the read, which may be what was refused. */
  typed?: "filters" | "moment",
): string {
  const t = getStrings(locale).browse;
  // `fetch` rejects with a TypeError when no answer came.
  if (!(err instanceof WebError)) return err instanceof TypeError ? t.errorNetwork : t.errorOther;
  const code = err.reason === undefined ? err.code : `${err.code} / ${err.reason}`;
  return t.errorWithCode(sentence(err, locale, typed), code);
}

function sentence(
  err: WebError,
  locale: ViewerLocale,
  typed: "filters" | "moment" | undefined,
): string {
  const t = getStrings(locale).browse;
  switch (err.code) {
    case "rate_limited":
      return t.errorBusy(err.retryAfter);
    case "unavailable":
      return t.errorUnavailable;
    case "not_found":
      return t.errorNotFound;
    case "insufficient_scope":
      return t.errorScope;
    case "invalid_argument":
      return typed === "filters"
        ? t.errorQuery
        : typed === "moment"
          ? t.errorMoment(err.message)
          : t.errorOther;
    case "handle_expired":
      return t.errorExpired;
    default:
      return err.status === 502 || err.status === 503 || err.status === 504
        ? t.errorUnavailable
        : t.errorOther;
  }
}
