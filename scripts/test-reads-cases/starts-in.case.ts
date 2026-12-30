// Starts a program in a directory that READS names for it.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { expect, it } from "vitest";

it("starts", () => {
  const program = join(import.meta.dirname, `${"program"}.ts`);
  expect(spawnSync(process.execPath, [program]).status).toBe(0);
});
