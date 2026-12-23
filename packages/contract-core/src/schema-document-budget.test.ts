// The measure of a schema document and when a draft is refused (04-contract `schema_draft`
// «too_large», `schema_document`): the measure is the document's alone; a draft is refused only
// when it takes the document past the budget; a slot already past it is not held to it.

import { describe, expect, it } from "vitest";
import {
  documentTooLarge,
  RESULT_BUDGET,
  SCHEMA_DOCUMENT_ALLOWANCE,
  schemaDocumentBytes,
} from "./schema-document-budget.ts";

describe("a schema document's measure", () => {
  it("is the document as written plus the allowance", () => {
    expect(schemaDocumentBytes({ slot: "a" })).toBe(
      new TextEncoder().encode('{"slot":"a"}').length + SCHEMA_DOCUMENT_ALLOWANCE,
    );
  });
});

describe("when a draft is refused", () => {
  const over = RESULT_BUDGET + 1;
  it("within the budget: never", () => {
    expect(documentTooLarge(RESULT_BUDGET, undefined)).toBe(false);
    expect(documentTooLarge(RESULT_BUDGET, RESULT_BUDGET - 100)).toBe(false);
  });
  it("past it, for a new slot: always", () => {
    expect(documentTooLarge(over, undefined)).toBe(true);
  });
  it("past it, for a slot now within it: always", () => {
    expect(documentTooLarge(over, RESULT_BUDGET)).toBe(true);
    expect(documentTooLarge(over, 1)).toBe(true);
  });
  it("past it, for a slot already past it: never, larger, the same or trimmed", () => {
    expect(documentTooLarge(over + 10, over)).toBe(false);
    expect(documentTooLarge(over, over)).toBe(false);
    expect(documentTooLarge(over, over + 10)).toBe(false);
  });
});
