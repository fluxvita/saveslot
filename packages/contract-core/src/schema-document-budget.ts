// Whether a slot's schema document fits a result over MCP (04-contract `schema_draft`
// «too_large»; 05-surfaces §3 «Result budget»): `slot_definition` gives it whole, never in pages,
// so a document past the budget could not be read back, nor changed, by an Agent that has only
// MCP. A draft whose document would not fit, and is larger than the slot's now, is refused, from
// every entry alike. The measure is fixed, and never less than the text MCP gives: the document
// written as the text writes it (./json-text.ts, the same writing), and an allowance for what
// leads and follows it there.

import { SHOWN_CHARS, writeJson } from "./json-text.ts";

/** The most a result over MCP may be, in UTF-8 bytes (05 §3 «Result budget»). */
export const RESULT_BUDGET = 36_000;

/**
 * What `slot_definition`'s text has besides the document and the names below, at most, in bytes:
 * the notice on stored data, the line naming the slot, its version and a draft, the note on
 * dropping a table, the note on strings shown in part, the boundary's two tags, the slot
 * policy's lines with their numbers and moment, and the notices a read of the slot may carry (at
 * most three: an overdue deletion, the schema updated, a migration's progress, its pending items,
 * each of its longest). server/src/mcp/budget-schema-document.test.ts
 * renders every combination of them and holds each to this.
 */
export const SCHEMA_DOCUMENT_ALLOWANCE = 4_400;

/**
 * At most this many bytes per code point of a name the text shows as untrusted text: an escape
 * `\u{10FFFF}` at the most, inside the boundary's tags (counted in the allowance).
 */
const UNTRUSTED_BYTES_PER_CODE_POINT = 10;

const UTF8 = new TextEncoder();

/**
 * The measure of a schema document's `slot_definition` text, in bytes: the document as the text
 * writes it, a string past SHOWN_CHARS in part as there; the allowance; and each name the text
 * shows beside it (the principal who set the slot's policy) at its most.
 */
export function schemaDocumentBytes(document: unknown, names: readonly string[] = []): number {
  const body = UTF8.encode(writeJson(document, { n: 0 })).length;
  const named = names.reduce(
    (n, s) => n + UNTRUSTED_BYTES_PER_CODE_POINT * Math.min(Array.from(s).length, SHOWN_CHARS),
    0,
  );
  return body + SCHEMA_DOCUMENT_ALLOWANCE + named;
}
