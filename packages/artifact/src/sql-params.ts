// The positional parameters `$n` a query's SQL uses (01-spec-format «Queries»): their number must
// be that of `args`. A `$n` inside a string, a quoted identifier, a comment or a dollar-quoted
// string is not a parameter. This reads only as much SQL as that takes; whether the statement is
// restricted SQL is for the kernel to say at the trial run.

/** A character an identifier or a keyword can hold (PostgreSQL: letters, digits, `_`, `$`). */
const IDENT = /^[\p{L}\p{N}_$]$/u;

/** The distinct parameter numbers the SQL uses, in ascending order. */
export const positionalParams = (sql: string): number[] => {
  const found = new Set<number>();
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const c = sql.charAt(i);
    if (c === "'" || c === '"') {
      // A string ('…', with '' for a quote; E'…' takes backslash escapes) or an identifier ("…").
      // An `e` that ends a keyword or an identifier (`LIKE'…'`) makes no E string.
      const escapes = c === "'" && /[eE]/.test(sql.charAt(i - 1)) && !IDENT.test(sql.charAt(i - 2));
      i++;
      while (i < n) {
        const d = sql.charAt(i);
        if (escapes && d === "\\") i += 2;
        else if (d === c && sql.charAt(i + 1) === c) i += 2;
        else if (d === c) break;
        else i++;
      }
      i++;
    } else if (sql.startsWith("--", i)) {
      const end = sql.indexOf("\n", i);
      i = end < 0 ? n : end + 1;
    } else if (sql.startsWith("/*", i)) {
      // Block comments nest in PostgreSQL.
      let depth = 0;
      while (i < n) {
        if (sql.startsWith("/*", i)) {
          depth++;
          i += 2;
        } else if (sql.startsWith("*/", i)) {
          depth--;
          i += 2;
          if (depth === 0) break;
        } else i++;
      }
    } else if (c === "$") {
      const num = /^\$([0-9]+)/.exec(sql.slice(i));
      if (num !== null && !/[A-Za-z0-9_]/.test(sql.charAt(i - 1))) {
        found.add(Number(num[1]));
        i += num[0].length;
        continue;
      }
      const tag = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i));
      if (tag !== null && !/[A-Za-z0-9_]/.test(sql.charAt(i - 1))) {
        const end = sql.indexOf(tag[0], i + tag[0].length);
        i = end < 0 ? n : end + tag[0].length;
        continue;
      }
      i++;
    } else i++;
  }
  return [...found].sort((a, b) => a - b);
};

/** Whether the SQL uses exactly `$1` … `$count`, each at least once. */
export const paramsMatch = (sql: string, count: number): boolean => {
  const used = positionalParams(sql);
  return used.length === count && used.every((v, k) => v === k + 1);
};
