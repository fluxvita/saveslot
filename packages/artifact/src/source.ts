// Reading a Spec from the JSON text received (01-spec-format «Top level»): the size limit, and an
// object with a key twice, which `JSON.parse` would settle silently by keeping the last. Only the
// HTTP channel has the text; the others hand over a value already parsed.

import { pointer, type SpecDetail } from "./details.ts";

/** The largest Spec, in UTF-8 bytes of the stored text. */
export const SPEC_MAX_BYTES = 64 * 1024;

/**
 * The deepest a Spec nests, objects and arrays counted, the Spec itself being the first
 * (01-spec-format «Top level»). A valid Spec nests about 6 deep.
 */
export const SPEC_MAX_DEPTH = 32;

const utf8 = new TextEncoder();
/** The UTF-8 size of a Spec's stored text. The package runs in the viewer too: no `Buffer`. */
export const specBytes = (text: string): number => utf8.encode(text).length;

class Failed extends Error {
  readonly path: string;
  constructor(path: string) {
    super("malformed");
    this.path = path;
  }
}

/**
 * Parses the JSON text of a Spec. A text over the limit is `out_of_bounds` at `""`; text that is
 * not JSON is `malformed` at `""`; an object with a key twice is `malformed` at that object; an
 * object or array deeper than `SPEC_MAX_DEPTH` is `malformed` where it begins.
 */
export const parseSpecSource = (
  text: string,
): { ok: true; value: unknown } | { ok: false; details: SpecDetail[] } => {
  if (specBytes(text) > SPEC_MAX_BYTES)
    return {
      ok: false,
      details: [{ path: "", code: "out_of_bounds", max: String(SPEC_MAX_BYTES) }],
    };
  try {
    const p = new Parser(text);
    const value = p.document();
    return { ok: true, value };
  } catch (e) {
    if (e instanceof Failed) return { ok: false, details: [{ path: e.path, code: "malformed" }] };
    throw e;
  }
};

const NUMBER = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
const ESCAPES: Record<string, string> = {
  '"': '"',
  "\\": "\\",
  "/": "/",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
};

/** RFC 8259 JSON, read as `JSON.parse` reads it, refusing an object with a key twice. */
class Parser {
  private i = 0;
  private readonly path: Array<string | number> = [];
  private readonly s: string;
  constructor(s: string) {
    this.s = s;
  }

  document(): unknown {
    const v = this.value();
    this.ws();
    if (this.i !== this.s.length) throw new Failed("");
    return v;
  }

  private ws(): void {
    while (this.i < this.s.length && " \t\n\r".includes(this.s.charAt(this.i))) this.i++;
  }

  private value(): unknown {
    this.ws();
    const c = this.s.charAt(this.i);
    // The containers above this one are `path`'s length: one more would pass the limit. Read
    // recursively, one level a call, so the limit also bounds the stack.
    if ((c === "{" || c === "[") && this.path.length >= SPEC_MAX_DEPTH)
      throw new Failed(pointer(this.path));
    if (c === "{") return this.object();
    if (c === "[") return this.array();
    if (c === '"') return this.string();
    for (const [word, v] of [
      ["true", true],
      ["false", false],
      ["null", null],
    ] as const) {
      if (this.s.startsWith(word, this.i)) {
        this.i += word.length;
        return v;
      }
    }
    NUMBER.lastIndex = this.i;
    const m = NUMBER.exec(this.s);
    if (m === null) throw new Failed("");
    this.i += m[0].length;
    return Number(m[0]);
  }

  private object(): Record<string, unknown> {
    this.i++;
    const o: Record<string, unknown> = {};
    const seen = new Set<string>();
    this.ws();
    if (this.s.charAt(this.i) === "}") {
      this.i++;
      return o;
    }
    for (;;) {
      this.ws();
      if (this.s.charAt(this.i) !== '"') throw new Failed("");
      const k = this.string();
      if (seen.has(k)) throw new Failed(pointer(this.path));
      seen.add(k);
      this.ws();
      if (this.s.charAt(this.i) !== ":") throw new Failed("");
      this.i++;
      this.path.push(k);
      // An own property even for "__proto__", as JSON.parse makes it.
      Object.defineProperty(o, k, {
        value: this.value(),
        enumerable: true,
        writable: true,
        configurable: true,
      });
      this.path.pop();
      this.ws();
      const c = this.s.charAt(this.i++);
      if (c === "}") return o;
      if (c !== ",") throw new Failed("");
    }
  }

  private array(): unknown[] {
    this.i++;
    const a: unknown[] = [];
    this.ws();
    if (this.s.charAt(this.i) === "]") {
      this.i++;
      return a;
    }
    for (;;) {
      this.path.push(a.length);
      a.push(this.value());
      this.path.pop();
      this.ws();
      const c = this.s.charAt(this.i++);
      if (c === "]") return a;
      if (c !== ",") throw new Failed("");
    }
  }

  private string(): string {
    this.i++;
    let out = "";
    for (;;) {
      if (this.i >= this.s.length) throw new Failed("");
      const c = this.s.charAt(this.i++);
      if (c === '"') return out;
      if (c < " ") throw new Failed("");
      if (c !== "\\") {
        out += c;
        continue;
      }
      const e = this.s.charAt(this.i++);
      if (e === "u") {
        const hex = this.s.slice(this.i, this.i + 4);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new Failed("");
        out += String.fromCharCode(Number.parseInt(hex, 16));
        this.i += 4;
      } else if (e in ESCAPES) out += ESCAPES[e];
      else throw new Failed("");
    }
  }
}
