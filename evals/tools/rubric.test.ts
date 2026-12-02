import { describe, expect, it } from "vitest";
import { sameModel } from "./rubric.ts";

describe("the judge model against the host's", () => {
  it("is the same for one ID, a suffixed ID, or an alias naming the other's family", () => {
    expect(sameModel("claude-opus-5-5", "claude-opus-5-5")).toBe(true);
    expect(sameModel("claude-opus-5-5[1m]", "claude-opus-5-5")).toBe(true);
    expect(sameModel("claude-opus-5-5", "opus")).toBe(true);
    expect(sameModel("opus", "claude-opus-5-5")).toBe(true);
  });
  it("differs across families, and between two full IDs of one family", () => {
    expect(sameModel("claude-opus-5-5", "sonnet")).toBe(false);
    expect(sameModel("claude-opus-5-5", "claude-sonnet-5-5")).toBe(false);
    expect(sameModel("claude-opus-5-5", "claude-opus-4-1")).toBe(false);
  });
});
