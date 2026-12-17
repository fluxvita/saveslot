// The Spec's text as an HTTP request's body holds it (01-spec-format §1: a text received is stored
// as it is, byte for byte, key order and spacing kept): the exact text of the body object's `spec`
// member, found by scanning the body's JSON, for the service's `WriteExtras.specText`. The body is
// parsed by `JSON.parse` too; this only finds where that member's value begins and ends.

/** Thrown when the body cannot be scanned: it is not JSON (`JSON.parse` says so first, in practice). */
class Unscannable extends Error {}

/**
 * The text of the top-level member `key` of the JSON object `body`; undefined when it has none.
 * A key given twice at the top level is refused (`undefined` from the second sight is not safe:
 * `JSON.parse` keeps the last, and the text stored must be the value the request parsed to).
 */
export function memberText(
  body: string,
  key: string,
): { text: string } | { duplicate: true } | undefined {
  let i = 0;
  const ws = () => {
    while (
      i < body.length &&
      (body[i] === " " || body[i] === "\t" || body[i] === "\n" || body[i] === "\r")
    )
      i++;
  };
  const string = (): string => {
    const start = i;
    if (body[i] !== '"') throw new Unscannable();
    i++;
    while (i < body.length && body[i] !== '"') i += body[i] === "\\" ? 2 : 1;
    if (i >= body.length) throw new Unscannable();
    i++;
    return JSON.parse(body.slice(start, i)) as string;
  };
  const value = (): void => {
    ws();
    const c = body[i];
    if (c === '"') {
      string();
      return;
    }
    if (c === "{" || c === "[") {
      const close = c === "{" ? "}" : "]";
      i++;
      ws();
      if (body[i] === close) {
        i++;
        return;
      }
      for (;;) {
        if (c === "{") {
          ws();
          string();
          ws();
          if (body[i] !== ":") throw new Unscannable();
          i++;
        }
        value();
        ws();
        if (body[i] === ",") {
          i++;
          continue;
        }
        if (body[i] === close) {
          i++;
          return;
        }
        throw new Unscannable();
      }
    }
    // A number, true, false or null: up to the next delimiter.
    const start = i;
    while (i < body.length && !",}] \t\n\r".includes(body[i] as string)) i++;
    if (i === start) throw new Unscannable();
  };
  try {
    ws();
    if (body[i] !== "{") return undefined;
    i++;
    ws();
    if (body[i] === "}") return undefined;
    let found: string | undefined;
    for (;;) {
      ws();
      const k = string();
      ws();
      if (body[i] !== ":") throw new Unscannable();
      i++;
      ws();
      const start = i;
      value();
      if (k === key) {
        if (found !== undefined) return { duplicate: true };
        found = body.slice(start, i);
      }
      ws();
      if (body[i] === ",") {
        i++;
        continue;
      }
      if (body[i] === "}") break;
      throw new Unscannable();
    }
    return found === undefined ? undefined : { text: found };
  } catch (e) {
    if (e instanceof Unscannable) return undefined;
    throw e;
  }
}
