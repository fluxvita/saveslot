// The Spec's text found in a request body (./spec-text.ts): exactly the member's value as written,
// whatever its spacing, key order, escapes and nesting, and the same value `JSON.parse` gives.

import { describe, expect, it } from "vitest";
import { memberText } from "./spec-text.ts";

describe("memberText", () => {
  it("the value's text as written: spacing, key order, escapes, numbers as written", () => {
    const spec = `{ "title" : "Caf\\u00e9 \\"plans\\"",  "spec_version":1, "n": 1.0, "a": [ {}, [ ], "]}" ] }`;
    const body = `{"slot": "money", "spec":${spec}  , "note": null}`;
    expect(memberText(body, "spec")).toEqual({ text: spec });
    expect(JSON.parse((memberText(body, "spec") as { text: string }).text)).toEqual(
      (JSON.parse(body) as { spec: unknown }).spec,
    );
  });

  it("a key written with escapes is the key; a nested member of that name is not", () => {
    expect(memberText(`{"\\u0073pec": {"x": 1}}`, "spec")).toEqual({ text: `{"x": 1}` });
    expect(memberText(`{"other": {"spec": 1}}`, "spec")).toBeUndefined();
  });

  it("none, not an object, or not JSON: undefined; the key twice: duplicate", () => {
    expect(memberText(`{}`, "spec")).toBeUndefined();
    expect(memberText(`[{"spec": 1}]`, "spec")).toBeUndefined();
    expect(memberText(`{"spec": `, "spec")).toBeUndefined();
    expect(memberText(`{"spec": 1, "spec": 2}`, "spec")).toEqual({ duplicate: true });
  });
});
