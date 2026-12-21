// JSON as written (05-surfaces §5), moved here from the MCP surface: for a corpus of every kind of
// code point it escapes or keeps, it writes what the surface wrote before the move, byte for byte
// (the golden file was made by the surface's own writing then), and it parses back to the value.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CORPUS } from "./json-text.corpus.fixture.ts";
import { SHOWN_CHARS, writeJson } from "./json-text.ts";

const GOLDEN = JSON.parse(
  readFileSync(new URL("./__golden__/json-text.json", import.meta.url), "utf8"),
) as string[];

describe("JSON as written", () => {
  it("writes what the MCP surface wrote before the move, for every input of the corpus", () => {
    expect(CORPUS.map((v) => writeJson(v))).toEqual(GOLDEN);
  });

  it("parses back to the value, uncut", () => {
    for (const v of CORPUS) expect(JSON.parse(writeJson(v))).toEqual(v);
  });

  it("with a cut, a string past SHOWN_CHARS shows its first SHOWN_CHARS characters, counted", () => {
    const cut = { n: 0 };
    const long = "x".repeat(SHOWN_CHARS + 10);
    expect(writeJson([long, "short", long], cut)).toBe(
      `["${"x".repeat(SHOWN_CHARS)}","short","${"x".repeat(SHOWN_CHARS)}"]`,
    );
    expect(cut.n).toBe(2);
  });
});
