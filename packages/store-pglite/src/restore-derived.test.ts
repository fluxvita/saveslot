// A restore that carries out again a deletion on a table a derived rule reads (02-architecture §8;
// 03-deletion «Absent at restore»): the deletion's derived writes evaluate the rule, so the restore
// must have the restricted SQL parser loaded, as a host's restore runs in a process that has not
// opened the tenant to serve. Each step runs in a process of its own
// (testing/restore-derived.fixture.ts): this test file's module graph may have loaded the parser.

import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, it } from "vitest";

const run = promisify(execFile);
const FIXTURE = join(import.meta.dirname, "testing", "restore-derived.fixture.ts");
const root = mkdtempSync(join(tmpdir(), "saveslot-restore-derived-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

async function fixture(...args: string[]): Promise<Record<string, unknown>> {
  const { stdout } = await run(
    process.execPath,
    // Wasm code GC off, as the test forks have it (vitest.config.ts, nodejs/node#66366).
    ["--no-wasm-code-gc", "--conditions=source", "--no-warnings", FIXTURE, ...args],
    { timeout: 120_000 },
  );
  return JSON.parse(stdout.trim().split("\n").at(-1) as string);
}

describe("a restore carrying out again a deletion on a table a derived rule reads", () => {
  it("loads the parser itself: the deletion is carried out again and the derived table refreshed", async () => {
    const set = await fixture(root, "setup");
    expect(set["setup"]).toBe("ok");
    expect(await fixture(root, "restore")).toEqual({
      before: false,
      outcome: "ok",
      executed: [set["deletion"]],
      meals: ["500"],
      daily: ["500"],
    });
  }, 240_000);
});
