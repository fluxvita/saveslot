// How a result becomes the text a model reads (docs/zh-CN/spec/05-surfaces.md §4.1, §5).
//
// A result's text is made of parts made here, and of nothing else:
//   - static: saveslot's own wording, written with the `t` tag; and, by `released`, an official
//     skill's text as this version releases it (05 §5), which its caller has found equal to the
//     skills package's;
//   - a value of a checked shape, outside the boundary: an ID, a name, a number, a date or a
//     moment, a code of the contract's; each made by its own function, which takes a string only
//     and throws when it is not of that shape;
//   - untrusted: every other string (UntrustedText, the names of connection instances, enum
//     values written by a schema's author, messages), escaped and inside the boundary;
//   - cells: the values of one row a read gives (05-surfaces «Per-row boundary»), each written as
//     JSON as written, ` | ` between them, all of them inside one boundary.
// A part is registered when it is made, keeps its kind and text in private fields and is frozen;
// `t`, `join` and `render` take registered parts only, and `render` reads each part once before it
// checks and joins them. So a part cannot be forged or changed from outside this module, and a
// string cannot reach the text except as one of the shapes, as untrusted, or by `released`.
//
// Known limit: `t` tells a template call by its strings being frozen with their raw form; code
// that builds such an array by hand gets static text through. Only code of the adapter can do
// that: no string of a result reaches `t` but as a part.
//
// Escaping (05 §5): which code points of a string are written as escapes is decided once, on the
// string itself (`escapes`, and `lessThanEscaped` for a `<`); the text writes them as `\u{XXXX}`
// (with `\\`, `\n`, `\t`, `\|` for those four), JSON as written as `\uXXXX`. Every backslash in
// the text starts an escape, and `unescapeText` undoes exactly what `escapeText` writes.

import { MAX_CONFIRM } from "@fluxvita/saveslot-service";
import { boundaryNumber, type Draw } from "./boundary.ts";
import { UNTRUSTED_NOTICE } from "./texts.ts";

type Kind = "static" | "value" | "untrusted" | "cells" | "block";

/** A row's value cell: its field's name and its value as the result gives it. */
type Cell = readonly [field: string, value: unknown];

/**
 * Stored data written whole inside one boundary, on lines of its own: JSON as written (a Spec's
 * source), or a table's header and rows, each cell JSON as written (an evaluation's query).
 */
type Block =
  | { readonly json: unknown }
  | { readonly header: readonly string[]; readonly rows: readonly (readonly unknown[])[] };

/** A part of a result's text. Made only here, and not changed once made. */
class Piece {
  readonly #kind: Kind;
  readonly #text: string;
  readonly #cells: readonly Cell[];
  readonly #block: Block | undefined;
  readonly #leavable: boolean;
  constructor(
    kind: Kind,
    text: string,
    cells: readonly Cell[] = [],
    block?: Block,
    leavable = false,
  ) {
    this.#kind = kind;
    this.#text = text;
    this.#cells = cells;
    this.#block = block;
    this.#leavable = leavable;
    Object.freeze(this);
  }
  get kind(): Kind {
    return this.#kind;
  }
  get text(): string {
    return this.#text;
  }
  get cells(): readonly Cell[] {
    return this.#cells;
  }
  get block(): Block | undefined {
    return this.#block;
  }
  /** For cells: whether the tool's `fields` can leave a column out (the note on a value cut says so). */
  get leavable(): boolean {
    return this.#leavable;
  }
  static is(x: unknown): x is Piece {
    return typeof x === "object" && x !== null && #kind in x && MADE.has(x as Piece);
  }
}

/** Every part made here. */
const MADE = new WeakSet<Piece>();

const make = (
  kind: Kind,
  text: string,
  cells?: readonly Cell[],
  block?: Block,
  leavable?: boolean,
): Piece => {
  const p = new Piece(kind, text, cells, block, leavable);
  MADE.add(p);
  return p;
};

const mustString = (v: unknown): string => {
  if (typeof v !== "string") throw new Error("a part is made of a string");
  return v;
};

export type Part = Piece;

/** One line of a result's text. */
export type Line = readonly Part[];

/** UntrustedText, and any string not of a checked shape: escaped, inside the boundary. */
export const untrusted = (text: string): Part => make("untrusted", mustString(text));

/**
 * Text saveslot releases with this version (05-surfaces «`skill_read`»): an official skill's file
 * or description, the same for every user, written as it is, outside the boundary, a line a line.
 * Only for text the caller has found equal to the skills package's; anything else is `untrusted`.
 */
export const released = (text: string): Line[] =>
  mustString(text)
    .split("\n")
    .map((l) => [make("static", l)]);

/**
 * The value cells of one row (05-surfaces «Per-row boundary»), by field, in their order: written
 * in one boundary, each as JSON as written, a quantity as the string "number unit". Each field's
 * name is checked (a name's shape), for the note on a value shown in part; the values are kept as
 * they are, copied so that nothing outside can change them. At least one cell: a row with none
 * has no boundary.
 */
export function cells(
  of: readonly (readonly [string, unknown])[],
  o: { readonly leavable?: boolean } = {},
): Part {
  if (of.length === 0) throw new Error("a row's cells are at least one");
  const copied = of.map(([f, v]): Cell => {
    if (!SHAPES.name.test(mustString(f))) throw new Error("not of the shape of a name");
    return Object.freeze([f, structuredClone(v)] as const);
  });
  return make("cells", "", Object.freeze(copied), undefined, o.leavable === true);
}

/**
 * JSON as written (05 §5), the whole of it inside one boundary of its own line: a part, so that
 * lines of a result can come before and after it (an Artifact's Spec, 05 §6 `artifact_get`).
 */
export function jsonBlock(v: unknown): Part {
  return make("block", "", [], Object.freeze({ json: structuredClone(v) }));
}

/**
 * A table inside one boundary of its own lines, as `renderTable` writes one: the header and each
 * row a line, each cell JSON as written, ` | ` between them (an Artifact's query, 05 §6).
 */
export function tableBlock(header: readonly string[], rows: readonly (readonly unknown[])[]): Part {
  for (const h of header) mustString(h);
  return make(
    "block",
    "",
    [],
    Object.freeze({ header: [...header], rows: structuredClone(rows.map((r) => [...r])) }),
  );
}

const CROCKFORD = "[0-9A-HJKMNP-TV-Z]";
const SEQ = "[1-9][0-9]{0,15}";
const RESTORES = "(?:0|[1-9][0-9]{0,8})";

/** The shapes a value outside the boundary may have. */
const SHAPES = {
  // IDs as the kernel writes them; versions; item versions.
  id: new RegExp(
    `^(?:(?:tn|u|ci|r|e)_${CROCKFORD}{26}|(?:sl|s|pi|d|rd|ar)_${CROCKFORD}{16}|[vh]${SEQ}\\.${RESTORES}|iv_${CROCKFORD}{16}\\.${SEQ}\\.${RESTORES})$`,
  ),
  // A paging handle as the service signs it.
  cursor: /^cur_[A-Za-z0-9_-]{1,1024}\.[A-Za-z0-9_-]{43}$/,
  // A deletion's confirmation handle as the service signs it: it carries every source it binds,
  // so its length is bounded by the service's `MAX_CONFIRM` (the longest it signs or takes back),
  // not here: a payload grows about 28 characters a source.
  confirm: /^dc_[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/,
  // Slot, table and field names: a letter, then letters, digits and underscores, 63 at most
  // (07-schema-evolution «Names»).
  name: /^[A-Za-z][A-Za-z0-9_]{0,62}$/,
  // Canonical decimal text.
  number: /^-?(?:0|[1-9][0-9]{0,30})(?:\.[0-9]{0,29}[1-9])?$/,
  // A code of the contract's (and from the set allowed where it is made).
  code: /^[a-z][a-z0-9_.]{0,63}$/,
  // The address of a confirmation page the service just issued: its public address (scheme, host,
  // port, path), then `/confirm/` and the token (05-surfaces «Confirmation page for the user in
  // person»).
  confirmUrl:
    /^https?:\/\/[A-Za-z0-9.:[\]-]{1,255}(?:\/[A-Za-z0-9._~-]{1,255}){0,16}\/confirm\/[A-Za-z0-9_-]{22}$/,
} as const;

/** The time zones a moment may name: the runtime's, and UTC. */
const ZONES = new Set<string>([...Intl.supportedValuesOf("timeZone"), "UTC"]);

const MOMENT =
  /^([0-9]{4})-([0-9]{2})-([0-9]{2})(?:T([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:\.[0-9]{1,9})?)?(Z|[+-]([0-9]{2}):([0-9]{2}))(?:\[([A-Za-z0-9_/+-]{1,64})\])?)?$/;

/** A date, or a moment (RFC 3339, with a zone name as RFC 9557 when there is one), in range. */
function isTime(v: string): boolean {
  const m = MOMENT.exec(v);
  if (m === null) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const day = new Date(Date.UTC(y, mo - 1, d));
  if (day.getUTCFullYear() !== y || day.getUTCMonth() !== mo - 1 || day.getUTCDate() !== d) {
    return false;
  }
  if (m[4] === undefined) return true;
  const within = (x: string | undefined, max: number) => x === undefined || Number(x) <= max;
  return (
    within(m[4], 23) &&
    within(m[5], 59) &&
    within(m[6], 60) &&
    within(m[8], 23) &&
    within(m[9], 59) &&
    (m[10] === undefined || ZONES.has(m[10]))
  );
}

const isConfirm = (v: string) => v.length <= MAX_CONFIRM && SHAPES.confirm.test(v);
const isHandle = (v: string) => SHAPES.cursor.test(v) || isConfirm(v);

const isShaped = (v: string) =>
  SHAPES.id.test(v) ||
  isHandle(v) ||
  SHAPES.name.test(v) ||
  SHAPES.number.test(v) ||
  SHAPES.code.test(v) ||
  SHAPES.confirmUrl.test(v) ||
  isTime(v) ||
  isLocal(v);

function shaped(ok: boolean, what: string, v: string): Part {
  if (!ok) throw new Error(`not of the shape of ${what}`);
  return make("value", v);
}

/** The next page's `cur_` the service just signed; never one a caller sent. */
export const cursorHandle = (v: string): Part =>
  shaped(SHAPES.cursor.test(mustString(v)), "a paging handle", v);

/** A preview's `dc_` the service just signed; never one a caller sent. */
export const confirmHandle = (v: string): Part =>
  shaped(isConfirm(mustString(v)), "a deletion handle", v);

/** A confirmation page's address the service just issued; never one a caller sent. */
export const confirmUrl = (v: string): Part =>
  shaped(SHAPES.confirmUrl.test(mustString(v)), "a confirmation page's address", v);

/** An ID or a version token, as the service writes it; never one a caller sent. */
export const id = (v: string): Part => shaped(SHAPES.id.test(mustString(v)), "an ID", v);
/** A slot, table or field name. */
export const name = (v: string): Part => shaped(SHAPES.name.test(mustString(v)), "a name", v);
/** A number: canonical decimal text, or a safe integer. */
export const num = (v: string | number): Part => {
  if (typeof v === "number") {
    if (!Number.isSafeInteger(v)) throw new Error("not a safe integer");
    return make("value", String(v));
  }
  return shaped(SHAPES.number.test(mustString(v)), "a number", v);
};
/** A date or a moment. */
export const time = (v: string): Part => shaped(isTime(mustString(v)), "a moment", v);

const LOCAL = /^([0-9]{4})-([0-9]{2})-([0-9]{2}) ([0-9]{2}):([0-9]{2})$/;

/** A wall-clock time the service worked out from a recorded moment (05 §4.1): `YYYY-MM-DD HH:mm`. */
function isLocal(v: string): boolean {
  const m = LOCAL.exec(v);
  return m !== null && isTime(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}Z`);
}

/** A moment as the slot's wall clock shows it, as the service wrote it. */
export const localTime = (v: string): Part =>
  shaped(isLocal(mustString(v)), "a wall-clock time", v);
/**
 * A code of the contract's, from `allowed`: a constant set in the source where it is made, never
 * one built from a result.
 */
export const code = (v: string, allowed: ReadonlySet<string>): Part =>
  shaped(allowed.has(mustString(v)) && SHAPES.code.test(v), "an allowed code", v);

/**
 * saveslot's own wording that a result carries back (05 §6 `artifact_blocks`: the block catalog
 * "is saveslot's own text and is not inside a boundary"): one of `allowed`, the service's own
 * texts, outside the boundary; anything else is refused, as a value out of its shape is.
 */
export function ownWords(v: string, allowed: ReadonlySet<string>): Part {
  if (!allowed.has(mustString(v)) || v.includes("untrusted-data") || /[\r\n]/.test(v)) {
    throw new Error("not the service's own words");
  }
  return make("static", v);
}

/** A template call: frozen strings with their raw form. */
const isTemplate = (x: unknown): x is TemplateStringsArray =>
  Array.isArray(x) &&
  Object.isFrozen(x) &&
  Array.isArray((x as { raw?: unknown }).raw) &&
  x.every((s) => typeof s === "string");

const flat = (p: unknown): Piece[] => {
  const xs = Array.isArray(p) ? p : [p];
  for (const x of xs) if (!Piece.is(x)) throw new Error("only parts go into a result's text");
  return xs as Piece[];
};

/** saveslot's wording, with parts in it: `t\`${num(n)} rows\``. */
export function t(strings: TemplateStringsArray, ...parts: readonly (Part | Line)[]): Part[] {
  if (!isTemplate(strings)) throw new Error("t takes a template only");
  const out: Part[] = [];
  strings.forEach((s, i) => {
    if (s !== "") out.push(make("static", s));
    if (i < parts.length) out.push(...flat(parts[i]));
  });
  return out;
}

/** Parts joined with `sep`, itself a part (`t\`, \``). */
export function join(parts: readonly (Part | Line)[], sep: Part | Line): Part[] {
  const s = flat(sep);
  const out: Part[] = [];
  parts.forEach((p, i) => {
    if (i > 0) out.push(...s);
    out.push(...flat(p));
  });
  return out;
}

// The set written as escapes (05 §5): controls, lone surrogates, default ignorable code points,
// bidi controls, noncharacters, and a few that are none of these.
const PROPERTY =
  /^[\p{Cc}\p{Cs}\p{Default_Ignorable_Code_Point}\p{Bidi_Control}\p{Noncharacter_Code_Point}]$/v;
const MORE = new Set([0x2028, 0x2029, 0xfff9, 0xfffa, 0xfffb, 0xfffc, 0x2800]);
const SPACE = /^\p{White_Space}$/v;
const EMOJI = /^[\p{Emoji}\p{Extended_Pictographic}]$/v;
const COMBINING = /^[\p{M}\p{Emoji_Modifier}]$/v;
const KEYCAP = 0x20e3;

const cpOf = (c: string | undefined) => c?.codePointAt(0) ?? -1;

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

const hex = (p: number) => p.toString(16).toUpperCase().padStart(4, "0");
const SHORT_TEXT: Readonly<Record<string, string>> = {
  "\\": "\\\\",
  "\n": "\\n",
  "\t": "\\t",
  "|": "\\|",
};

/** A data part's writing in the text (05 §4.1, §5). */
export function escapeText(s: string): string {
  const cs = Array.from(mustString(s));
  // An escaped `<` is never followed by a combining character: one is not skipped, and is no
  // letter of the name.
  const lt = cs.map((_, i) => lessThanEscaped(cs, i));
  const e = escapes(cs, (c) => c in SHORT_TEXT);
  return cs.map((c, i) => SHORT_TEXT[c] ?? (e[i] || lt[i] ? `\\u{${hex(cpOf(c))}}` : c)).join("");
}

/** What `escapeText` was given, from exactly what it writes; anything else throws. */
export function unescapeText(w: string): string {
  let out = "";
  for (let i = 0; i < w.length; ) {
    const c = w[i] ?? "";
    if (c !== "\\") {
      out += c;
      i++;
      continue;
    }
    const n = w[i + 1];
    if (n === "\\" || n === "n" || n === "t" || n === "|") {
      out += n === "\\" ? "\\" : n === "n" ? "\n" : n === "t" ? "\t" : "|";
      i += 2;
      continue;
    }
    const m = /^u\{([0-9A-F]{4,6})\}/.exec(w.slice(i + 1));
    const h = m?.[1];
    const p = h !== undefined ? Number.parseInt(h, 16) : -1;
    if (h === undefined || p > 0x10ffff) throw new Error("not a writing of escapeText");
    out += String.fromCodePoint(p);
    i += 1 + (m?.[0].length ?? 0);
  }
  // Exactly what the writing would be (no extra digits, no escape too many or too few).
  if (escapeText(out) !== w) throw new Error("not a writing of escapeText");
  return out;
}

/**
 * A JSON string with the code points `escapes` decides on written as `\uXXXX`. A key that a
 * compatibility normalization (NFKC) would change has every code point past ASCII written so too
 * (05 §5 «JSON source»): a host normalizing the text cannot then make two keys one (U+FF1C and
 * U+FE64 both become `<`), and it parses to the key it was.
 */
function jsonString(s: string, o: { readonly key?: boolean } = {}): string {
  const cs = Array.from(s);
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

/** While JSON as written is made for the text: the strings cut there, counted. */
let cut: { n: number } | undefined;

/**
 * JSON as written (05 §5): the value as JSON, every string (keys too) with the code points the
 * text would escape written in JSON's own escapes, so that it parses to the same value.
 */
export function escapeJson(v: unknown): string {
  if (v === null || typeof v === "boolean") return JSON.stringify(v);
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error("not a JSON value");
    return JSON.stringify(v);
  }
  if (typeof v === "string") return jsonString(v);
  // Plain JSON only (a result is made so before it is written): no holes, no other objects.
  if (Array.isArray(v)) {
    if (Object.getPrototypeOf(v) !== Array.prototype) throw new Error("not a JSON value");
    const out: string[] = [];
    // A hole reads as undefined, which is no JSON value.
    for (let i = 0; i < v.length; i++) out.push(escapeJson(v[i]));
    return `[${out.join(",")}]`;
  }
  const proto = typeof v === "object" ? Object.getPrototypeOf(v) : undefined;
  if (typeof v === "object" && (proto === Object.prototype || proto === null)) {
    const entries = Object.entries(v as Record<string, unknown>);
    return `{${entries.map(([k, x]) => `${jsonString(k, { key: true })}:${escapeJson(x)}`).join(",")}}`;
  }
  throw new Error("not a JSON value");
}

/** A part as read once: its kind and text; for cells, the notes after the boundary too. */
type Read = { kind: Kind; text: string; note?: string };

/** The kind and text of each part, read once; a row's cells written as they go in the text. */
function readParts(lines: readonly Line[]): Read[][] {
  return lines.map((l) =>
    flat(l).map((p) =>
      p.kind === "cells"
        ? cellsText(p.cells, p.leavable)
        : p.kind === "block"
          ? blockText(p.block)
          : { kind: p.kind, text: p.text },
    ),
  );
}

/**
 * A block as the text writes it: its JSON, or its table's lines; a string past SHOWN_CHARS cut
 * first, then written, so it is still a closed JSON string. A note after the closing tag says how
 * many were cut.
 */
function blockText(b: Block | undefined): Read {
  if (b === undefined) throw new Error("a block of no content");
  cut = { n: 0 };
  let text: string;
  let n = 0;
  try {
    text =
      "json" in b
        ? escapeJson(b.json)
        : [b.header, ...b.rows].map((r) => r.map(escapeJson).join(" | ")).join("\n");
  } finally {
    n = cut.n;
    cut = undefined;
  }
  const note =
    n > 0
      ? n === 1
        ? ` [1 string shows its first ${SHOWN_CHARS} characters only; this version reads no more of it over MCP: the whole value is read through the SaveSlot CLI or HTTP]`
        : ` [${n} strings show their first ${SHOWN_CHARS} characters only; this version reads no more of them over MCP: the whole values are read through the SaveSlot CLI or HTTP]`
      : "";
  return { kind: "block", text, note };
}

/** A cell's value as JSON holds it (05-surfaces «Per-row boundary»): a quantity as "number unit". */
function cellValue(v: unknown): unknown {
  if (v === undefined) return null;
  if (isQuantity(v)) return `${String(v.value)} ${String(v.unit)}`;
  return v;
}

const isQuantity = (v: unknown): v is { value: string | number; unit: string } =>
  typeof v === "object" &&
  v !== null &&
  !Array.isArray(v) &&
  Object.hasOwn(v, "value") &&
  Object.hasOwn(v, "unit") &&
  (typeof (v as { value: unknown }).value === "string" ||
    typeof (v as { value: unknown }).value === "number") &&
  typeof (v as { unit: unknown }).unit === "string";

/**
 * A row's cells as the text writes them (05-surfaces «Per-row boundary»): each as JSON as written,
 * ` | ` between them; a string past SHOWN_CHARS cut first, then written, so it is still a closed
 * JSON string. Each cell so cut gets a note, after the row's closing tag, naming its column.
 */
function cellsText(of: readonly Cell[], leavable: boolean): Read {
  const written: string[] = [];
  const notes: string[] = [];
  for (const [field, raw] of of) {
    const v = cellValue(raw);
    cut = { n: 0 };
    try {
      written.push(escapeJson(v));
    } finally {
      const n = cut.n;
      cut = undefined;
      if (n > 0) notes.push(cellNote(field, v, n, leavable));
    }
  }
  return { kind: "cells", text: written.join(" | "), note: notes.join("") };
}

/** The line before the cells that show their first part only: how many, said as one or many. */
const stringsBelow = (n: number): string =>
  n === 1
    ? `1 string below shows its first ${SHOWN_CHARS} characters only; this version reads no more of it over MCP: the whole value is read through the SaveSlot CLI or HTTP.`
    : `${n} strings below show their first ${SHOWN_CHARS} characters only; this version reads no more of them over MCP: the whole values are read through the SaveSlot CLI or HTTP.`;

/**
 * The note after a row whose cell `field` shows its first part only: the column, and how long;
 * that `fields` can leave the column out only where the tool takes `fields` (`leavable`).
 */
function cellNote(field: string, v: unknown, n: number, leavable: boolean): string {
  const how =
    typeof v === "string"
      ? `the first ${SHOWN_CHARS} of ${Array.from(v).length} characters; this version reads no more of it over MCP: the whole value is read through the SaveSlot CLI or HTTP`
      : n === 1
        ? `1 string shows its first ${SHOWN_CHARS} characters only; this version reads no more of it over MCP: the whole value is read through the SaveSlot CLI or HTTP`
        : `${n} strings show their first ${SHOWN_CHARS} characters only; this version reads no more of them over MCP: the whole values are read through the SaveSlot CLI or HTTP`;
  return ` [${field}: ${how}]${leavable ? " (fields can leave this column out)" : ""}`;
}

/** Each part checked again, by its kind. */
function check(lines: readonly Read[][]): void {
  for (const l of lines) {
    for (const p of l) {
      if (typeof p.text !== "string") throw new Error("a part of no text");
      // A value is made checked; this holds should a part ever be made some other way.
      if (p.kind === "value" && !isShaped(p.text)) throw new Error("a value out of shape");
      if (
        p.kind !== "static" &&
        p.kind !== "value" &&
        p.kind !== "untrusted" &&
        p.kind !== "cells" &&
        p.kind !== "block"
      ) {
        throw new Error("a part of no kind");
      }
      if (p.kind === "static" && p.text.includes("untrusted-data")) {
        throw new Error("wording that holds a tag");
      }
    }
  }
}

/** A number that occurs in the text built with it exactly twice for each boundary. */
function numberFor(build: (n: string) => string, boundaries: number, draw?: Draw): string {
  for (let i = 0; i < 100; i++) {
    const n = boundaryNumber([], draw);
    if (build(n).split(n).length - 1 === 2 * boundaries) return n;
  }
  throw new Error("no boundary number is free of the data");
}

/**
 * How much of one untrusted part, or of one string in JSON as written, the text shows (05 §3):
 * past it, the first part only, and a note of the service's saying how long the whole is and
 * that over MCP no more of it can be read: the whole is read through the CLI or HTTP.
 */
export const SHOWN_CHARS = 2_000;

/** The first `SHOWN_CHARS` characters of `s`, and how many it has, when it has more. */
function shown(s: string): { text: string; of?: number } {
  const cs = Array.from(s);
  return cs.length <= SHOWN_CHARS
    ? { text: s }
    : { text: cs.slice(0, SHOWN_CHARS).join(""), of: cs.length };
}

/** The note after a part shown in part: the service's words, and one number. */
const partNote = (of: number) =>
  ` [the first ${SHOWN_CHARS} of ${of} characters; this version reads no more of it over MCP: the whole value is read through the SaveSlot CLI or HTTP]`;

/**
 * The text of a result: its lines, the untrusted parts inside a boundary whose number occurs in
 * the whole text in its tags only; when there is untrusted data, the fixed line first.
 */
export function render(lines: readonly Line[], draw?: Draw): string {
  const { text, tags } = renderParts(lines, draw);
  return tags > 0 ? `${UNTRUSTED_NOTICE}\n${text}` : text;
}

/**
 * Lines as text without the first line about the tags: for a part of a text that says it already
 * (the server's `instructions`, whose lines include it, 05 §9). One boundary number for all of it.
 */
export function renderWithin(lines: readonly Line[], draw?: Draw): string {
  return renderParts(lines, draw).text;
}

/** Lines read and checked: their parts, and how many are untrusted (a boundary each). */
function readLines(lines: readonly Line[]): {
  parts: Read[][];
  tags: number;
} {
  const parts = readParts(lines);
  check(parts);
  const tags = parts.reduce(
    (k, l) => k + l.filter((p) => p.kind !== "static" && p.kind !== "value").length,
    0,
  );
  return { parts, tags };
}

/**
 * Read lines as text, each untrusted part inside a boundary numbered `n`, and a row's cells inside
 * one, its notes after the closing tag.
 */
function drawn(parts: readonly Read[][], n: string): string[] {
  return parts.map((l) =>
    l
      .map((p) => {
        if (p.kind === "cells") {
          return `<untrusted-data-${n}>${p.text}</untrusted-data-${n}>${p.note ?? ""}`;
        }
        // On lines of its own: what is inside is JSON as written, not the text's escapes.
        if (p.kind === "block") {
          return `<untrusted-data-${n}>\n${p.text}\n</untrusted-data-${n}>${p.note ?? ""}`;
        }
        if (p.kind !== "untrusted") return p.text;
        const v = shown(p.text);
        const note = v.of !== undefined ? partNote(v.of) : "";
        return `<untrusted-data-${n}>${escapeText(v.text)}</untrusted-data-${n}>${note}`;
      })
      .join(""),
  );
}

function renderParts(lines: readonly Line[], draw?: Draw): { text: string; tags: number } {
  const { parts, tags } = readLines(lines);
  const build = (n: string) => drawn(parts, n).join("\n");
  return { text: build(numberFor(build, tags, draw)), tags };
}

/**
 * A table of stored data (05 §4 `record_sql`, §5 «No nesting»): `lead` and `tail` as lines, and
 * between them the whole table inside one boundary, nothing in it wrapped again: the header and
 * each row a line, each cell written as JSON as written (a string quoted, a number, true, false,
 * null), the cells apart by ` | `. A string past SHOWN_CHARS shows its first part only; a line
 * after the lead says so.
 */
export function renderTable(
  lead: readonly Line[],
  header: readonly string[],
  rows: readonly (readonly unknown[])[],
  tail: readonly Line[],
  draw?: Draw,
): string {
  const before = readLines(lead);
  const after = readLines(tail);
  cut = { n: 0 };
  let body: string;
  try {
    body = [header, ...rows].map((r) => r.map(escapeJson).join(" | ")).join("\n");
  } finally {
    const n = cut.n;
    cut = undefined;
    if (n > 0) {
      before.parts.push([
        {
          kind: "static",
          text: stringsBelow(n),
        },
      ]);
    }
  }
  const build = (n: string) =>
    [
      ...drawn(before.parts, n),
      `<untrusted-data-${n}>${body}</untrusted-data-${n}>`,
      ...drawn(after.parts, n),
    ].join("\n");
  return `${UNTRUSTED_NOTICE}\n${build(numberFor(build, before.tags + after.tags + 1, draw))}`;
}

/**
 * JSON as written (05 §5): the whole of it inside one boundary, with `lead` before it and `tail`
 * after it. The lead is saveslot's wording only; the tail, past the JSON's boundary, may hold
 * untrusted parts, each in a boundary of its own, as any line does.
 */
export function renderJson(
  lead: readonly Line[],
  json: unknown,
  draw?: Draw,
  tail: readonly Line[] = [],
): string {
  const parts = readParts(lead);
  check(parts);
  const after = readLines(tail);
  // Nothing is nested: what leads the JSON is saveslot's wording and checked values only.
  if (
    parts.some((l) =>
      l.some((p) => p.kind === "untrusted" || p.kind === "cells" || p.kind === "block"),
    )
  ) {
    throw new Error("untrusted text before JSON as written");
  }
  // In the text, a string past SHOWN_CHARS shows its first part only; the lead says so.
  cut = { n: 0 };
  let content: string;
  try {
    content = escapeJson(json);
  } finally {
    const n = cut.n;
    cut = undefined;
    if (n > 0) {
      parts.push([
        {
          kind: "static",
          text: stringsBelow(n),
        },
      ]);
    }
  }
  const build = (n: string) =>
    [
      ...parts.map((l) => l.map((p) => p.text).join("")),
      `<untrusted-data-${n}>${content}</untrusted-data-${n}>`,
      ...drawn(after.parts, n),
    ].join("\n");
  return `${UNTRUSTED_NOTICE}\n${build(numberFor(build, 1 + after.tags, draw))}`;
}
