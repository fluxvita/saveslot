// A table's or a field's display name, by language (07-schema-evolution «Display names»): only for
// people to read. It is not a name and not an alias: nothing resolves or matches by it.

/** A display name by language tag: canonical tags (`labelTag`), each value in NFC. */
export type Label = Readonly<Record<string, string>>;

/** At most this many languages in one `label` (07 «Display names»). */
export const LABEL_LANGUAGES_MAX = 4;
/** At most this many code points in one value (07 «Display names»). */
export const LABEL_LENGTH_MAX = 40;

/**
 * The form a tag takes (07 «Display names»): a language of 2–3 letters, an optional script of 4
 * letters, an optional region of 2 letters or 3 digits; no variant, extension or private use. Only
 * the form is checked, not the subtag registry.
 */
const TAG = /^([A-Za-z]{2,3})(?:-([A-Za-z]{4}))?(?:-([A-Za-z]{2}|[0-9]{3}))?$/;

/** A subtag's case as 07 «Display names» books it: language lower, script title, region upper. */
function subtagCase(s: string, first: boolean): string {
  if (first) return s.toLowerCase();
  if (/^[A-Za-z]{4}$/.test(s)) return s[0]?.toUpperCase() + s.slice(1).toLowerCase();
  if (/^[A-Za-z]{2}$/.test(s)) return s.toUpperCase();
  return s.toLowerCase();
}

/**
 * A tag in its booked case (`zh-hant-tw` → `zh-Hant-TW`), or undefined when it is not of the form
 * `label` takes. Only the case changes: no deprecated subtag is replaced, no script dropped.
 */
export function labelTag(tag: string): string | undefined {
  if (!TAG.test(tag)) return undefined;
  return tag
    .split("-")
    .map((s, i) => subtagCase(s, i === 0))
    .join("-");
}

/**
 * The display name for a reader's language (07 «Display names», how a reader picks one): the tag
 * the same as `language` (its case made as booked; subtags beyond the form `label` takes are kept,
 * and dropped below); else `language` with its last subtag dropped, again and again (RFC 4647
 * lookup: `zh-Hant-TW` → `zh-Hant` → `zh`); else undefined, and the reader shows the name. Never
 * across to another language.
 */
export function pickLabel(label: Label | undefined, language: string): string | undefined {
  if (label === undefined) return undefined;
  const parts = language
    .split("-")
    .filter((s) => s !== "")
    .map((s, i) => subtagCase(s, i === 0));
  for (let n = parts.length; n > 0; n--) {
    const tag = parts.slice(0, n).join("-");
    if (Object.hasOwn(label, tag)) return label[tag];
  }
  return undefined;
}
