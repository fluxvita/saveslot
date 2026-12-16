// How deep JSON text nests, read in one pass before it is parsed (05-surfaces §13): objects and
// arrays counted, brackets inside strings not, escapes inside strings skipped.

import { describe, expect, it } from "vitest";
import { MAX_JSON_DEPTH, nestsDeeperThan } from "./json-depth.ts";

const nested = (n: number) => `${"[".repeat(n)}${"]".repeat(n)}`;

describe("nestsDeeperThan", () => {
  it("counts objects and arrays: at the limit is not deeper, one more is", () => {
    expect(nestsDeeperThan(nested(64), 64)).toBe(false);
    expect(nestsDeeperThan(nested(65), 64)).toBe(true);
    expect(nestsDeeperThan('{"a":{"b":[{"c":1}]}}', 4)).toBe(false);
    expect(nestsDeeperThan('{"a":{"b":[{"c":1}]}}', 3)).toBe(true);
  });

  it("brackets inside a string are no nesting, an escaped quote does not end it", () => {
    const s = JSON.stringify({ a: `${"[".repeat(100)}\\"{{{` });
    expect(nestsDeeperThan(s, 1)).toBe(false);
    expect(nestsDeeperThan(`["\\\\", ${nested(3)}]`, 3)).toBe(true);
  });

  it("deep nesting is told without recursing: 200,000 levels", () => {
    expect(nestsDeeperThan(nested(200_000), MAX_JSON_DEPTH)).toBe(true);
  });

  it("depth comes back down after a closing bracket", () => {
    expect(nestsDeeperThan(`[${nested(60)},${nested(60)},${nested(60)}]`, 64)).toBe(false);
  });

  it("the limit is 64", () => {
    expect(MAX_JSON_DEPTH).toBe(64);
  });
});
