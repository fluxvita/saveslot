// A field's literal result and level over its evidence segments (04-contract-types §4.1 `RowDetail`).

import { describe, expect, it } from "vitest";
import { literalOf } from "./detail.ts";

const seg = (
  result: "hit" | "miss" | "na",
  level: "user_stated" | "agent_inferred" | null,
  kind = "user_message",
) => ({ result, level, kind });

describe("the level of a field", () => {
  it("is the highest of the segments that hit, and none without a hit", () => {
    expect(literalOf([seg("hit", "agent_inferred"), seg("hit", "user_stated")])).toEqual({
      literal: "hit",
      level: "user_stated",
    });
    expect(literalOf([seg("hit", "agent_inferred"), seg("miss", "user_stated")])).toEqual({
      literal: "hit",
      level: "agent_inferred",
    });
    expect(literalOf([seg("miss", "user_stated")])).toEqual({ literal: "miss" });
    expect(literalOf([seg("na", "agent_inferred", "api_call")])).toEqual({ literal: "na" });
    expect(literalOf([])).toEqual({ literal: "na" });
  });

  it("counts a page_action's without a hit, and leaves the literal result as it is", () => {
    const page = seg("na", "user_stated", "page_action");
    expect(literalOf([page])).toEqual({ literal: "na", level: "user_stated" });
    expect(literalOf([page, seg("miss", "agent_inferred")])).toEqual({
      literal: "miss",
      level: "user_stated",
    });
    expect(literalOf([page, seg("hit", "agent_inferred")])).toEqual({
      literal: "hit",
      level: "user_stated",
    });
  });
});
