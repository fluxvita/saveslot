// Opens a source file it does not import.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";

it("reads", async () => {
  expect(await readFile(join(import.meta.dirname, "..", "gen-currencies.ts"), "utf8")).not.toBe("");
});
