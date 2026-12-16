// A file encoded as text, in a text value or an evidence segment (docs/spec/03-data-model/
// 10-types-and-units.md, the type text; 04-contract.md §1 and §3): refused, so that what is stored
// as text is text people read. Only what can be nothing else is refused (thresholds: initial values
// in 08-open-questions, numeric values of the interface):
//
// A. a `data:` URI with `;base64,` followed by at least 4,096 base64 characters (about 3 KiB);
// B. one run of base64 characters (the standard or the URL-safe alphabet, `=` padding at its end)
//    at least 16,384 characters long (about 12 KiB) holding upper case letters, lower case letters
//    and digits; lines of one length (64 or 76, as MIME and PEM wrap) count as one run.
//
// Not refused: tokens, keys and hashes (far shorter), code (spaces and punctuation break runs), hex
// (no upper case beside lower case), and a long text with a small embedded data URI or token.

/** Base64 characters after a data URI's `;base64,` at which it is refused. */
export const DATA_URI_BASE64_CHARS = 4096;
/** Characters of one base64 run at which it is refused. */
export const BASE64_RUN_CHARS = 16_384;

const DATA_URI = /data:[\w.+-]+\/[\w.+-]+(?:;[^,;\s]+)*;base64,([A-Za-z0-9+/_-]*)/gi;
const RUN = /[A-Za-z0-9+/_-]+=*/g;
/** Wrapped lines of one run: each line of 64 or 76 base64 characters, the last one shorter. */
const WRAPPED = /(?:[A-Za-z0-9+/_-]{64}\r?\n)+|(?:[A-Za-z0-9+/_-]{76}\r?\n)+/g;

const mixed = (s: string) => /[A-Z]/.test(s) && /[a-z]/.test(s) && /[0-9]/.test(s);

/** Whether `text` holds a file encoded as base64, by criterion A or B. */
export function binaryPayload(text: string): boolean {
  if (text.length < DATA_URI_BASE64_CHARS) return false;
  for (const m of text.matchAll(DATA_URI)) {
    if ((m[1]?.length ?? 0) >= DATA_URI_BASE64_CHARS) return true;
  }
  if (text.length < BASE64_RUN_CHARS) return false;
  // Wrapped lines are joined (with the line after the last full one) before runs are measured.
  const joined = text.replace(WRAPPED, (lines) => lines.replace(/\r?\n/g, ""));
  for (const m of joined.matchAll(RUN)) {
    if (m[0].length >= BASE64_RUN_CHARS && mixed(m[0])) return true;
  }
  return false;
}
