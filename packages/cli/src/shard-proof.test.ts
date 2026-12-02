// Temporary: fails on purpose, to show that one shard of test:unit failing fails the check that
// stands for both. Reverted in the next commit.

import { expect, it } from "vitest";

it("fails on purpose", () => {
  expect(1).toBe(2);
});
