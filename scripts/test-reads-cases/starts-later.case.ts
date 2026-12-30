// Starts a program whose address is put together, through `promisify`.
import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, it } from "vitest";

it("starts, and is told when it ends", async () => {
  const program = join(import.meta.dirname, `${"program"}.ts`);
  expect((await promisify(execFile)(process.execPath, [program])).stdout).toBe("");
});
