// A file encoded as text, in a text value or an evidence segment (docs/spec/03-data-model/
// 10-types-and-units.md, the type text; 04-contract.md §1 and §3): refused, so that what is stored
// as text is text people read. Only what can be nothing else is refused (thresholds: initial values
// in 08-open-questions, numeric values of the interface):
//
// A. a `data:<type>/<subtype>[;parameters];base64,` URI followed by at least 4,096 base64
//    characters (about 3 KiB);
// B. one run of base64 characters (the standard or the URL-safe alphabet, `=` padding at its end)
//    at least 16,384 characters long (about 12 KiB) holding upper case letters, lower case letters
//    and digits. A run may go on over line breaks when every line of it but the last has the same
//    length, 64 or 76 characters (as PEM and MIME wrap).
//
// Not refused: tokens, keys and hashes shorter than these lengths, code (spaces and punctuation
// break runs), hex (no upper case beside lower case), and a long text with a shorter embedded data
// URI or run.
//
// Linear in the length of the text, without a backtracking regular expression: it runs on what a
// caller sends, before any length limit.

/** Base64 characters after a data URI's `;base64,` at which it is refused. */
export const DATA_URI_BASE64_CHARS = 4096;
/** Characters of one base64 run at which it is refused. */
export const BASE64_RUN_CHARS = 16_384;
/** The line lengths at which a wrapped run goes on over a line break. */
const WRAP_WIDTHS = [64, 76];
/** How far before `;base64,` the `data:` of its URI is looked for (type, subtype and parameters). */
const DATA_URI_HEAD = 256;

const MARK = ";base64,";

/** Whether the character at code `c` is in either base64 alphabet (without `=`). */
function isBase64(c: number): boolean {
  return (
    (c >= 65 && c <= 90) || // A-Z
    (c >= 97 && c <= 122) || // a-z
    (c >= 48 && c <= 57) || // 0-9
    c === 43 || // +
    c === 47 || // /
    c === 45 || // -
    c === 95 // _
  );
}

/** Whether `head` (what comes before a `;base64,`) ends in `data:<type>/<subtype>[;parameters]`. */
function endsInDataUri(head: string): boolean {
  const at = head.lastIndexOf("data:");
  if (at < 0) return false;
  const rest = head.slice(at + 5);
  const [media, ...params] = rest.split(";");
  const slash = media?.indexOf("/") ?? -1;
  if (media === undefined || slash <= 0 || slash === media.length - 1) return false;
  const token = (s: string) => /^[\w.+-]+$/.test(s);
  if (!token(media.slice(0, slash)) || !token(media.slice(slash + 1))) return false;
  return params.every((p) => p !== "" && !/[\s,;]/.test(p));
}

/** Criterion A: a data URI whose base64 is at least `DATA_URI_BASE64_CHARS` long. */
function dataUri(text: string): boolean {
  let from = 0;
  for (;;) {
    const at = text.indexOf(MARK, from);
    if (at < 0) return false;
    const start = at + MARK.length;
    let end = start;
    while (end < text.length && isBase64(text.charCodeAt(end))) end++;
    if (
      end - start >= DATA_URI_BASE64_CHARS &&
      endsInDataUri(text.slice(Math.max(0, at - DATA_URI_HEAD), at))
    )
      return true;
    // The next mark lies after this one's base64: what was counted is not counted again.
    from = Math.max(end, start);
  }
}

/** Criterion B: one run at least `BASE64_RUN_CHARS` long, of all three classes of characters. */
function base64Run(text: string): boolean {
  let length = 0;
  let upper = false;
  let lower = false;
  let digit = false;
  let line = 0;
  let width = 0;
  const done = () => length >= BASE64_RUN_CHARS && upper && lower && digit;
  const reset = () => {
    length = 0;
    upper = lower = digit = false;
    line = 0;
    width = 0;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (isBase64(c)) {
      length++;
      line++;
      if (c >= 65 && c <= 90) upper = true;
      else if (c >= 97 && c <= 122) lower = true;
      else if (c >= 48 && c <= 57) digit = true;
      continue;
    }
    if (c === 61) {
      // `=` padding ends the run.
      if (done()) return true;
      while (i + 1 < text.length && text.charCodeAt(i + 1) === 61) i++;
      reset();
      continue;
    }
    if (c === 10 || (c === 13 && text.charCodeAt(i + 1) === 10)) {
      // A line break inside a wrapped run: every full line of one width, 64 or 76.
      if (c === 13) i++;
      if (line > 0 && (width === 0 ? WRAP_WIDTHS.includes(line) : line === width)) {
        width = line;
        line = 0;
        continue;
      }
    }
    if (done()) return true;
    reset();
  }
  return done();
}

/** Whether `text` holds a file encoded as base64, by criterion A or B. */
export function binaryPayload(text: string): boolean {
  if (text.length < DATA_URI_BASE64_CHARS) return false;
  // `data:` and `;base64,` in any case (RFC 2397): looked for in a copy with the ASCII letters in
  // lower case, which keeps every position (and base64 counts the same in either case).
  const lower = text.replace(/[A-Z]+/g, (s) => s.toLowerCase());
  return dataUri(lower) || (text.length >= BASE64_RUN_CHARS && base64Run(text));
}
