// The SQL in source text, for the tests that hold which code reads which log table
// (content-readers.test.ts, old-log-tables.test.ts): the text with its comments taken out, and its
// string and template literals.

/** The text without comments, line breaks kept (so line numbers hold). */
export function code(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/\/\/[^\n]*/g, "");
}

/**
 * The string and template literals of `c` (comments already taken out), each with where it starts.
 * A template's `${…}` parts are kept in its text, nested literals and braces included.
 */
export function literals(c: string): { at: number; text: string }[] {
  const out: { at: number; text: string }[] = [];
  let i = 0;
  while (i < c.length) {
    const q = c[i];
    if (q !== "`" && q !== '"' && q !== "'") {
      i++;
      continue;
    }
    const at = i;
    i++;
    let depth = 0;
    while (i < c.length) {
      const ch = c[i];
      if (ch === "\\") i += 2;
      else if (q === "`" && ch === "$" && c[i + 1] === "{") {
        depth++;
        i += 2;
      } else if (depth > 0 && ch === "}") {
        depth--;
        i++;
      } else if (depth === 0 && ch === q) break;
      else i++;
    }
    out.push({ at, text: c.slice(at, i + 1) });
    i++;
  }
  return out;
}
