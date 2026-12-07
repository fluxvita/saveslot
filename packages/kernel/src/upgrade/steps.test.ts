// The kernel's upgrade steps chain from the oldest upgradable format to its own, one each.

import { describe, expect, it } from "vitest";
import { STORAGE_FORMAT_VERSION } from "../store/format-v1.ts";
import { OLDEST_UPGRADABLE_FORMAT, upgradePath } from "../store/upgrade.ts";
import { UPGRADE_STEPS } from "./index.ts";

describe("the kernel's upgrade steps", () => {
  it("go from the oldest upgradable format to its own, one each", () => {
    expect(
      upgradePath(OLDEST_UPGRADABLE_FORMAT, STORAGE_FORMAT_VERSION, UPGRADE_STEPS),
    ).toHaveLength(STORAGE_FORMAT_VERSION - OLDEST_UPGRADABLE_FORMAT);
    expect(UPGRADE_STEPS.every((s) => s.from >= OLDEST_UPGRADABLE_FORMAT)).toBe(true);
  });
});
