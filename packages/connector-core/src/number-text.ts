// The numbers of a write as they were written (04-contract §1 «The encoding of values»: a JSON
// number is parsed from its original text, not through a double).
//
// A number a double holds exactly stays a plain number: what is kept of it, its digest and an
// idempotency key's are what they always were. Any other becomes a `NumberText`, which is judged by
// its text and goes into JSON as a string of it: the form the contract recommends for a decimal,
// which the database, a host reading the records, a linked read and the service all take, and which
// no reader of JSON rounds.

/** A decimal original, as a string or a JSON number writes it. */
export const DECIMAL = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?$/;
/** At most this many characters in a decimal original. */
export const DECIMAL_CHARS = 100;

/** A JSON number that a double does not hold, or that is longer than a decimal original may be. */
export class NumberText {
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
  /** In JSON, and so in the database, in a digest and on the way to the service: its text. */
  toJSON(): string {
    return this.text;
  }
}

/** `JSON.parse` of a write's body, a number that a double does not hold kept as its text. */
export function parseWrite(body: string): unknown {
  return JSON.parse(body, exactNumber);
}

/** The reviver of `parseWrite`: Node passes a primitive value's text as `context.source`. */
function exactNumber(
  this: unknown,
  _key: string,
  value: unknown,
  context?: { source?: string },
): unknown {
  const text = context?.source;
  if (typeof value !== "number" || typeof text !== "string") return value;
  return text.length <= DECIMAL_CHARS && holds(value, text) ? value : new NumberText(text);
}

/** Whether `value`, as JSON writes it, is the number `text` writes. */
function holds(value: number, text: string): boolean {
  if (!Number.isFinite(value)) return false;
  const written = JSON.stringify(value);
  return written === text || plain(written) === plain(text);
}

/** A decimal original as its sign, its digits without zeros at either end, and a power of ten. */
function plain(text: string): string {
  const m = DECIMAL.exec(text);
  if (!m) return text;
  const fraction = (m[2] ?? "").slice(1);
  const digits = `${m[1]}${fraction}`.replace(/^0+/, "");
  const kept = digits.replace(/0+$/, "");
  if (kept === "") return "0";
  const exp = Number((m[3] ?? "e0").slice(1)) - fraction.length + digits.length - kept.length;
  return `${text.startsWith("-") ? "-" : ""}${kept}e${exp}`;
}
