// The Spec's text found in a request body (./spec-text.ts), for any JSON value with any spacing:
// the text found is the value as written, and parses to the value `JSON.parse` gives the body.

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { memberText } from "./spec-text.ts";

describe("memberText, any value", () => {
  it("for any JSON value written with any spacing, the text found parses to the value JSON.parse gives", () => {
    fc.assert(
      fc.property(fc.jsonValue(), fc.integer({ min: 0, max: 4 }), (v, indent) => {
        const text = JSON.stringify(v, null, indent);
        const body = `{ "before": [1, "}"], "spec" :${text} , "after": {"spec": 0} }`;
        const found = memberText(body, "spec");
        expect(found).toEqual({ text });
        expect(JSON.parse(text)).toEqual((JSON.parse(body) as { spec: unknown }).spec);
      }),
      { numRuns: 300 },
    );
  });
});
