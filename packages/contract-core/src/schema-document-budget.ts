// Whether a slot's schema document fits a result over MCP (04-contract `schema_draft`
// «too_large»; 05-surfaces §3 «Result budget»): `slot_definition` gives it whole, never in pages,
// so a document past the budget could not be read back, nor changed, by an Agent that has only
// MCP. A draft that would take a slot's document past the budget is refused, from every entry
// alike; a slot past it already is not held to it. The measure is fixed, and never less than the text MCP gives: the document
// written as the text writes it (./json-text.ts, the same writing), and an allowance for what
// leads and follows it there.

import { writeJson } from "./json-text.ts";

/** The most a result over MCP may be, in UTF-8 bytes (05 §3 «Result budget»). */
export const RESULT_BUDGET = 36_000;

/**
 * How much of the name of who set a slot's policy its `slot_definition` text shows, in characters
 * (code points): a name past it is shown in part. So what the policy's lines take does not depend
 * on who set it nor what they are called later, and the allowance below covers them.
 */
export const POLICY_SETTER_SHOWN = 64;

/**
 * What `slot_definition`'s text has besides the document, at most, in bytes: the notice on stored
 * data, the line naming the slot, its version and a draft, the note on dropping a table, the note
 * on strings shown in part, the boundary's two tags, the slot policy's lines with their numbers,
 * moment and setter (POLICY_SETTER_SHOWN characters at the most, each escaped at the most), and
 * the notices a read of the slot may carry (at most three: an overdue deletion, the schema updated,
 * a migration's progress, its pending items, each of its longest). The policy's high-impact line
 * is the defaults' in this version (event format `high_impact` is always empty); a version that
 * lets it list tables and fields measures them here too. server/src/mcp/budget-schema-document.test.ts
 * renders every combination of them and holds each to this.
 */
export const SCHEMA_DOCUMENT_ALLOWANCE = 5_000;

const UTF8 = new TextEncoder();

/**
 * The measure of a schema document's `slot_definition` text, in bytes: the document as the text
 * writes it, a string past SHOWN_CHARS in part as there, and the allowance. It depends on the
 * document alone: not on who reads, who set the policy, nor anything else the log may hold.
 */
export function schemaDocumentBytes(document: unknown): number {
  return UTF8.encode(writeJson(document, { n: 0 })).length + SCHEMA_DOCUMENT_ALLOWANCE;
}

/**
 * Whether a draft is refused (04-contract `schema_draft` «too_large», `schema_document`): the
 * document it would make measures past the budget, and the slot's now (`before`, none for a slot it
 * creates) does not. A slot already past it has nothing left to keep: its drafts are taken, larger
 * or smaller.
 */
export const documentTooLarge = (after: number, before: number | undefined): boolean =>
  after > RESULT_BUDGET && (before === undefined || before <= RESULT_BUDGET);
