// The measure of a schema document and when a draft is refused (04-contract `schema_draft`
// «too_large», `schema_document`): the measure is the document's alone; a draft is refused only past
// the budget and larger than now, so a slot already past it can be trimmed.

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
  it("past it, for a slot already past it: only when it grows; trimmed or the same is taken", () => {
    expect(documentTooLarge(over + 10, over)).toBe(true);
    expect(documentTooLarge(over, over)).toBe(false);
    expect(documentTooLarge(over, over + 10)).toBe(false);
  });
});
