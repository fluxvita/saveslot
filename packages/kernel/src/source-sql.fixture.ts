// The SQL in source text, for the tests that hold which code reads which log table
// (content-readers.test.ts, old-log-tables.test.ts): the text with its comments taken out, and its
// string and template literals. Parsed by TypeScript itself, so that a quote inside a string of the
// other kind, a regular expression or a `//` in a string cannot make a literal start or end in the
// wrong place (a hand-written scanner did, and missed literals after it).

import ts from "typescript";

/**
 * The text without its comments, each replaced by spaces with its line breaks kept (so positions and
 * line numbers hold). The comments are those TypeScript finds around every token, so a `//` or `/*`
 * inside a string or a regular expression is not taken for one.
 */
export function code(text: string): string {
  const file = ts.createSourceFile(
    "source.ts",
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const ranges = new Map<number, number>();
  const note = (rs: readonly ts.CommentRange[] | undefined) => {
    for (const r of rs ?? []) ranges.set(r.pos, r.end);
  };
  const visit = (node: ts.Node): void => {
    note(ts.getLeadingCommentRanges(text, node.getFullStart()));
    note(ts.getTrailingCommentRanges(text, node.getEnd()));
    for (const child of node.getChildren(file)) visit(child);
  };
  visit(file);
  let out = text;
  for (const [pos, end] of ranges)
    out = out.slice(0, pos) + text.slice(pos, end).replace(/[^\n]/g, " ") + out.slice(end);
  return out;
}

/**
 * The string and template literals of `c`, each with where it starts, outermost only: a template's
 * `${…}` parts are kept in its text, with the literals nested in them, and not listed again.
 */
export function literals(c: string): { at: number; text: string }[] {
  const file = ts.createSourceFile("source.ts", c, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const out: { at: number; text: string }[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateExpression(node)
    ) {
      const at = node.getStart(file);
      out.push({ at, text: c.slice(at, node.getEnd()) });
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return out;
}
