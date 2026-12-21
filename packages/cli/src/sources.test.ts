// The text of `saveslot source find` (06-cli §4.7): a page that has another after it gives the
// handle to fetch it, as every other list command does.

import type { SourcesListResult } from "@fluxvita/saveslot-client";
import { describe, expect, it } from "vitest";
import { sourcesList } from "./render/sources.ts";
import { type Boundary, render } from "./render/text.ts";

const terminal: Boundary = { kind: "terminal", color: false };
const cursor = `cur_eyJzIjoxfQ.${"a".repeat(43)}`;
const LIST = {
  mode: "list",
  total: 3,
  sources: [
    {
      id: "s_2KJ7M3Q9R5T1V8W4",
      kind: "user_message",
      slot: "plan",
      recorded_at: "2026-11-10T04:41:00.000Z",
      actor: { kind: "connection", id: `ci_${"1".repeat(26)}`, name: "MacBook · Codex" },
      excerpt: "no, lunch was 54",
    },
  ],
} as unknown as SourcesListResult;

describe("source find (06 §4.7)", () => {
  it("another page: its --cursor, the last line", () => {
    const lines = render(sourcesList({ ...LIST, next_cursor: cursor } as never), terminal).split(
      "\n",
    );
    expect(lines.at(-1)).toBe(`next page: the same command with --cursor ${cursor}`);
  });

  it("the last page: no next page", () => {
    expect(render(sourcesList(LIST), terminal)).not.toContain("--cursor");
  });

  it('the first line: the count, of the total when it differs, latest first when more follow; never "the latest n"', () => {
    const first = (r: unknown) => render(sourcesList(r as never), terminal).split("\n")[0];
    expect(first({ ...LIST, total: 340, next_cursor: cursor })).toBe(
      "1 of 340 sources, latest first (more on the next page)",
    );
    // The last of several pages: the count of the total, nothing more to come.
    expect(first({ ...LIST, total: 340 })).toBe("1 of 340 sources");
    expect(first({ ...LIST, total: 1 })).toBe("1 sources");
    // A search whose matches are not all counted: no total.
    expect(first({ ...LIST, mode: "search", total: undefined, next_cursor: cursor })).toBe(
      "1 sources, latest first (more on the next page)",
    );
    expect(render(sourcesList({ ...LIST, next_cursor: cursor } as never), terminal)).not.toContain(
      "the latest",
    );
  });
});
