// Starts a program whose address is put together.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { expect, it } from "vitest";

it("starts", () => {
  const program = join(import.meta.dirname, `${"program"}.ts`);
  expect(spawnSync(process.execPath, [program]).status).toBe(0);
});
