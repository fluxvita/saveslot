// Reads and loads only what it imports, and a file that is not the repository's.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { started } from "./program.ts";

it("reads what it imports", () => {
  expect(started).toBe(true);
  expect(readFileSync(new URL("./program.ts", import.meta.url), "utf8")).toContain("started");
  expect(readFileSync(process.execPath).length).toBeGreaterThan(0);
});
