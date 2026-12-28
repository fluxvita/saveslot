// What of a Spec another account is given (12-artifacts/06-sharing
// «4. What the other account sees»). Fictional data.

import { describe, expect, it } from "vitest";
import type { ArtifactSpec } from "./schema.ts";
import { sharedColumns, sharedView } from "./share.ts";

const spec = {
  spec_version: 1,
  title: "Spending",
  queries: {
    unused: { sql: "SELECT 1" },
    daily: { sql: "SELECT day, total, secret FROM d" },
    total: { sql: "SELECT total, note FROM t" },
    kept_back: { sql: "SELECT x FROM k" },
  },
  blocks: [
    { id: "top", type: "hero", query: "kept_back", title: "Hello" },
    { id: "trend", type: "chart", query: "daily", kind: "bar", x: "day", y: ["total"] },
    { id: "say", type: "insight", body: "{{total.total}}", based_on: ["total", "kept_back"] },
    { id: "own", type: "list", query: "kept_back", column: "x", hidden: true },
    { id: "whisper", type: "text", body: "{{total.note}}", hidden: true },
  ],
} as unknown as ArtifactSpec;

describe("a Spec given to another account", () => {
  it("binds the columns of the blocks given, a body's references among them; not a hidden block's", () => {
    expect([...sharedColumns(spec)]).toEqual([
      ["daily", ["day", "total"]],
      ["total", ["total"]],
    ]);
  });

  it("has no queries, no hidden block, and no name of a query not given", () => {
    const v = sharedView(spec);
    expect(v.blocks.map((b) => b.id)).toEqual(["top", "trend", "say"]);
    expect(v.blocks[2]).toMatchObject({ based_on: ["total"] });
    const text = JSON.stringify(v);
    for (const s of ["SELECT", "kept_back", "unused", "secret", "note", "whisper"])
      expect(text).not.toContain(s);
    // The Spec itself is as it was.
    expect(spec.blocks).toHaveLength(5);
    expect(spec.blocks[0]).toHaveProperty("query", "kept_back");
  });

  it("a field the Spec is not known to have is not given", () => {
    expect(Object.keys(sharedView({ ...spec, later: "x" } as ArtifactSpec)).sort()).toEqual([
      "blocks",
      "spec_version",
      "title",
    ]);
  });

  it("shown again, a hidden block binds its columns", () => {
    const shown = {
      ...spec,
      blocks: spec.blocks.map((b) => ({ ...b, hidden: false })),
    } as ArtifactSpec;
    expect(sharedColumns(shown).get("kept_back")).toEqual(["x"]);
    expect(sharedColumns(shown).get("total")).toEqual(["note", "total"]);
    expect(sharedView(shown).blocks).toHaveLength(5);
  });
});
