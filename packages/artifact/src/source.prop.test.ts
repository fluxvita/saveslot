// The reader of a Spec's text reads any JSON without a key twice as JSON.parse does.

import { runInNewContext } from "node:vm";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseSpecSource } from "./source.ts";

/**
 * `JSON.parse` in a context of its own (see contract-core's jcs.prop.test.ts: some V8 versions
 * parse an escaped key wrongly after an earlier parse in the same context).
 */
const parseApart = (text: string): unknown =>
  structuredClone(runInNewContext("JSON.parse(text)", { text }) as unknown);

describe("parseSpecSource (properties)", () => {
  it("agrees with JSON.parse, key order included", () => {
    fc.assert(
      fc.property(
        fc.jsonValue({ maxDepth: 4 }),
        fc.integer({ min: 0, max: 2 }),
        (value, indent) => {
          const text = JSON.stringify(value, null, indent);
          const r = parseSpecSource(text);
          expect(r.ok).toBe(true);
          if (r.ok) expect(JSON.stringify(r.value)).toBe(JSON.stringify(parseApart(text)));
        },
      ),
      { numRuns: 500 },
    );
  });
});
