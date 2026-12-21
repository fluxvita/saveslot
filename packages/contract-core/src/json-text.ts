// JSON as written in a text an Agent reads (05-surfaces §5 «JSON source»): every string with the
// code points the text escapes written in JSON's own escapes, so that a host normalizing the text
// cannot make a boundary tag, an escape or a key where the writing put none, and it parses to the
// same value. The MCP surface writes stored data so, and the result budget of a schema document is
// measured by the same writing (`schemaDocumentBytes`), so that the two cannot drift apart.

/**
 * How much of one untrusted part, or of one string in JSON as written, the text shows (05 §3):
 * past it, the first part only, and a note of the service's saying how long the whole is and
 * that over MCP no more of it can be read: the whole is read through the CLI or HTTP.
 */
export const SHOWN_CHARS = 2_000;

// The set written as escapes (05 §5): controls, lone surrogates, default ignorable code points,
// bidi controls, noncharacters, and a few that are none of these.
const PROPERTY =
  /^[\p{Cc}\p{Cs}\p{Default_Ignorable_Code_Point}\p{Bidi_Control}\p{Noncharacter_Code_Point}]$/v;
const MORE = new Set([0x2028, 0x2029, 0xfff9, 0xfffa, 0xfffb, 0xfffc, 0x2800]);
const SPACE = /^\p{White_Space}$/v;
const EMOJI = /^[\p{Emoji}\p{Extended_Pictographic}]$/v;
const COMBINING = /^[\p{M}\p{Emoji_Modifier}]$/v;
const KEYCAP = 0x20e3;

export const cpOf = (c: string | undefined) => c?.codePointAt(0) ?? -1;

/**
 * What the writing gives a meaning to: the escape, the quote of JSON, the cell separator, and the
 * `<` of a boundary tag.
 */
const SYNTAX = /[\\"|<]/;

/**
 * Whether a character is of the set written as escapes, its context aside. With the set by
 * property: the characters a compatibility normalization (NFKC) turns into a backslash, a quote,
 * a vertical bar or a `<`, so that a host normalizing the text cannot make one where the writing
 * put none (an escape that is none, a JSON string that ends, a cell that splits, a tag's start).
 */
export function inEscapedSet(c: string): boolean {
  return (
    PROPERTY.test(c) || MORE.has(cpOf(c)) || (!SYNTAX.test(c) && SYNTAX.test(c.normalize("NFKC")))
  );
}

/**
 * A base an emoji presentation selector may follow: an emoji character not of the set; one that
 * is ASCII (a digit, `#`, `*`) only in a keycap sequence (selector, then U+20E3).
 */
function emojiBase(cs: readonly string[], j: number): boolean {
  const c = cs[j];
  if (c === undefined || inEscapedSet(c) || !EMOJI.test(c)) return false;
  return cpOf(c) >= 0x80 || cpOf(cs[j + 2]) === KEYCAP;
}

const TAG = "untrusted-data";
/** What is skipped when reading on from a `<`: ASCII white space and default ignorable code points. */
const SKIPPED = /[\t\n\f\r \p{Default_Ignorable_Code_Point}]/gv;
const MARK = /^\p{M}$/v;

/**
 * What follows the `<` at `i`, as a model may read it: normalized (NFKC) as one text, lower case,
 * without what is skipped. Read up to the first character past the name's length that is no mark
 * (a mark composes with what is before it, so it is read with it); further on cannot change
 * whether it begins the name.
 */
function readOn(cs: readonly string[], i: number): string {
  let raw = "";
  let seen = 0;
  for (let j = i + 1; j < cs.length; j++) {
    const c = cs[j] as string;
    if (seen > TAG.length && !MARK.test(c)) break;
    raw += c;
    seen += c.normalize("NFKC").toLowerCase().replace(SKIPPED, "").length;
  }
  return raw.normalize("NFKC").toLowerCase().replace(SKIPPED, "");
}

/**
 * Whether the `<` at `i` of `cs` is written as an escape (05 §5): one that what follows it, read
 * after NFKC with case folded and ASCII white space and default ignorable code points skipped,
 * begins `untrusted-data` or `/untrusted-data` (with or without the dash and a number), or could
 * still begin it when the string ends first (what follows is not the string's to decide; a `<`
 * last is one). So a stored value holds nothing a model would read as a boundary tag, whatever its
 * number, case or spacing. The CLI escapes the same `<` (cli/src/untrusted.ts); a table of the
 * contract's testing fixtures holds the two to one another.
 */
export function lessThanEscaped(cs: readonly string[], i: number): boolean {
  if (cs[i] !== "<") return false;
  const ahead = readOn(cs, i);
  const name = ahead.startsWith("/") ? ahead.slice(1) : ahead;
  return name.startsWith(TAG) || TAG.startsWith(name);
}

/**
 * Which code points of `cs` are written as escapes (05 §5): those of the set but for the two
 * exceptions, and combining characters with nothing written as it is before them.
 *   - Exception 2: one U+FE0E or U+FE0F right after an emoji base. Every other variation
 *     selector is escaped.
 *   - Exception 1: one U+200C or U+200D with, right before and after it, a character not of the
 *     set and not white space, or a selector kept by exception 2.
 *   - A combining character is kept only right after a character written as it is; first in the
 *     string, or after one written as an escape (`short` tells which characters the writing
 *     escapes besides the set), it is escaped, and the ones after it follow.
 */
export function escapes(cs: readonly string[], short: (c: string) => boolean): boolean[] {
  const out = cs.map((c) => inEscapedSet(c));
  const kept = cs.map((c, i) => (cpOf(c) === 0xfe0e || cpOf(c) === 0xfe0f) && emojiBase(cs, i - 1));
  const neighbour = (j: number) => {
    const c = cs[j];
    return c !== undefined && ((!inEscapedSet(c) && !SPACE.test(c)) || kept[j] === true);
  };
  cs.forEach((c, i) => {
    if (kept[i]) out[i] = false;
    const p = cpOf(c);
    if ((p === 0x200c || p === 0x200d) && neighbour(i - 1) && neighbour(i + 1)) out[i] = false;
  });
  cs.forEach((c, i) => {
    if (out[i] || !COMBINING.test(c)) return;
    const before = cs[i - 1];
    if (before === undefined || out[i - 1] === true || short(before)) out[i] = true;
  });
  return out;
}

/**
 * A JSON string with the code points `escapes` decides on written as `\uXXXX`. A key that a
 * compatibility normalization (NFKC) would change has every code point past ASCII written so too
 * (05 §5 «JSON source»): a host normalizing the text cannot then make two keys one (U+FF1C and
 * U+FE64 both become `<`), and it parses to the key it was.
 */
function jsonString(
  s: string,
  o: { readonly key?: boolean; readonly cut?: { n: number } | undefined } = {},
): string {
  const cs = Array.from(s);
  const cut = o.cut;
  if (cut !== undefined && cs.length > SHOWN_CHARS) {
    cut.n++;
    cs.length = SHOWN_CHARS;
  }
  const lt = cs.map((_, i) => lessThanEscaped(cs, i));
  const set = escapes(cs, (c) => c === '"' || c === "\\");
  const whole = o.key === true && s.normalize("NFKC") !== s;
  const e = cs.map((c, i) => set[i] === true || lt[i] === true || (whole && cpOf(c) >= 0x80));
  const body = cs
    .map((c, i) => {
      if (e[i]) {
        return Array.from({ length: c.length }, (_, k) => c.charCodeAt(k))
          .map((u) => `\\u${u.toString(16).padStart(4, "0")}`)
          .join("");
      }
      return c === '"' ? '\\"' : c === "\\" ? "\\\\" : c;
    })
    .join("");
  return `"${body}"`;
}

/**
 * JSON as written (05 §5): the value as JSON, every string (keys too) with the code points the
 * text would escape written in JSON's own escapes, so that it parses to the same value. With
 * `cut`, a string past SHOWN_CHARS shows its first SHOWN_CHARS characters, and is counted there.
 */
export function writeJson(v: unknown, cut?: { n: number }): string {
  if (v === null || typeof v === "boolean") return JSON.stringify(v);
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error("not a JSON value");
    return JSON.stringify(v);
  }
  if (typeof v === "string") return jsonString(v, { cut });
  // Plain JSON only (a result is made so before it is written): no holes, no other objects.
  if (Array.isArray(v)) {
    if (Object.getPrototypeOf(v) !== Array.prototype) throw new Error("not a JSON value");
    const out: string[] = [];
    // A hole reads as undefined, which is no JSON value.
    for (let i = 0; i < v.length; i++) out.push(writeJson(v[i], cut));
    return `[${out.join(",")}]`;
  }
  const proto = typeof v === "object" ? Object.getPrototypeOf(v) : undefined;
  if (typeof v === "object" && (proto === Object.prototype || proto === null)) {
    const entries = Object.entries(v as Record<string, unknown>);
    return `{${entries.map(([k, x]) => `${jsonString(k, { key: true, cut })}:${writeJson(x, cut)}`).join(",")}}`;
  }
  throw new Error("not a JSON value");
}
