// The document a draft is measured by (04-contract `schema_draft` «too_large»): its `base_version`
// the larger of the two `slot_definition` may give for it (the slot's version now while the draft
// waits, its own once it took effect), so the measure is never the shorter at a version 9 → 10.

import { describe, expect, it } from "vitest";
import { compile, ledger } from "../schema/documents.fixture.ts";
import { documentAfter } from "./schema-document-budget.ts";

describe("the document a draft is measured by", () => {
  const r = compile(ledger());
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  const at = (sv: number, current: number | undefined) =>
    documentAfter({ ...r.compiled, sv }, sv, current, () => undefined)["base_version"];
  it("holds the larger version of the two: the draft's own, or the slot's now", () => {
    expect(at(10, 9)).toBe(10);
    expect(at(9, 10)).toBe(10);
    expect(at(1, undefined)).toBe(1);
  });
});
