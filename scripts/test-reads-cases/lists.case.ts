// Lists a directory of code.
import { readdirSync } from "node:fs";
import { expect, it } from "vitest";

it("lists", () => {
  expect(readdirSync(import.meta.dirname)).toContain("program.ts");
});
