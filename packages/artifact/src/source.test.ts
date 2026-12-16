// Reading a Spec's JSON text (01-spec-format «Top level»): the size limit and a key twice.

import { describe, expect, it } from "vitest";
import { parseSpecSource, SPEC_MAX_BYTES, SPEC_MAX_DEPTH, specBytes } from "./source.ts";

describe("parseSpecSource", () => {
  it("reads JSON as JSON.parse does, keeping the order of keys", () => {
    const text = '{"b": [1, 2.5e1, -0, true, null], "a": {"x": "\\u00e9\\n\\"q\\""}}';
    const r = parseSpecSource(text);
    expect(r).toEqual({ ok: true, value: JSON.parse(text) });
    expect(r.ok && Object.keys(r.value as object)).toEqual(["b", "a"]);
  });

  it("an object with a key twice is malformed, at that object", () => {
    expect(parseSpecSource('{"queries": {"q": {"sql": "a", "sql": "b"}}}')).toEqual({
      ok: false,
      details: [{ path: "/queries/q", code: "malformed" }],
    });
    expect(parseSpecSource('{"a": 1, "a": 1}')).toEqual({
      ok: false,
      details: [{ path: "", code: "malformed" }],
    });
  });

  it("a key twice is told by its decoded text", () => {
    expect(parseSpecSource('{"blocks": [{"id": "x", "\\u0069d": "y"}]}')).toEqual({
      ok: false,
      details: [{ path: "/blocks/0", code: "malformed" }],
    });
  });

  it.each([
    ["not JSON", "{title: 1}"],
    ["trailing text", '{"a": 1} x'],
    ["a raw control character in a string", '{"a": "x\ny"}'],
    ["a bad escape", '{"a": "\\x41"}'],
    ["a leading zero", '{"a": 01}'],
    ["empty", ""],
  ])("%s is malformed at the top", (_, text) => {
    expect(parseSpecSource(text)).toEqual({
      ok: false,
      details: [{ path: "", code: "malformed" }],
    });
  });

  it("64 KiB of UTF-8 is the limit, counted in bytes", () => {
    const pad = (n: number) => `{"a":"${"é".repeat(n)}"}`;
    const at = (SPEC_MAX_BYTES - 8) / 2;
    expect(specBytes(pad(at))).toBe(SPEC_MAX_BYTES);
    expect(parseSpecSource(pad(at)).ok).toBe(true);
    expect(parseSpecSource(`${pad(at)} `)).toEqual({
      ok: false,
      details: [{ path: "", code: "out_of_bounds", max: "65536" }],
    });
  });

  it("a key named __proto__ is an own member", () => {
    const r = parseSpecSource('{"__proto__": {"x": 1}}');
    expect(r.ok && Object.hasOwn(r.value as object, "__proto__")).toBe(true);
  });

  it("nesting deeper than the limit is malformed at the place the limit is reached, not a crash", () => {
    const deep = (n: number) => `${"[".repeat(n)}${"]".repeat(n)}`;
    expect(parseSpecSource(deep(SPEC_MAX_DEPTH)).ok).toBe(true);
    expect(parseSpecSource(deep(SPEC_MAX_DEPTH + 1))).toEqual({
      ok: false,
      details: [{ path: "/0".repeat(SPEC_MAX_DEPTH), code: "malformed" }],
    });
    // About 60 KB: within the size limit, far beyond the depth.
    expect(parseSpecSource(deep(30_000))).toEqual({
      ok: false,
      details: [{ path: "/0".repeat(SPEC_MAX_DEPTH), code: "malformed" }],
    });
  });
});
