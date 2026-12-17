// `{{query_name.column_name}}` in the bodies of `text`, `callout` and `insight`
// (02-blocks «Dynamic values in text»): the rest of a body is plain text, and `\{{` writes a
// literal `{{`.

import { NAME } from "./schema.ts";

export interface TemplateRef {
  query: string;
  column: string;
}

/** The references in a body, in order; `undefined` when a `{{` is not closed or not `q.c`. */
export const templateRefs = (body: string): TemplateRef[] | undefined => {
  const refs: TemplateRef[] = [];
  for (let i = 0; i < body.length; ) {
    if (body.startsWith("\\{{", i)) {
      i += 3;
      continue;
    }
    if (!body.startsWith("{{", i)) {
      i++;
      continue;
    }
    const end = body.indexOf("}}", i + 2);
    if (end < 0) return undefined;
    const inner = body.slice(i + 2, end);
    const dot = inner.indexOf(".");
    const query = inner.slice(0, dot);
    const column = inner.slice(dot + 1);
    if (
      dot < 0 ||
      !NAME.test(query) ||
      column === "" ||
      /[{}]/.test(column) ||
      column.trim() !== column
    )
      return undefined;
    refs.push({ query, column });
    i = end + 2;
  }
  return refs;
};

/** A body with its references and escaped `{{` taken out: the text a reader sees as written. */
export const literalText = (body: string): string =>
  body.replaceAll("\\{{", "").replace(/\{\{[^}]*\}\}/g, "");
