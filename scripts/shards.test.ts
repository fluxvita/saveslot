// shards.ts: every test file in exactly one shard, of about the same time; and what test-times.ts
// reads in a log and keeps of the table.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import type { TestSpecification, Vitest } from "vitest/node";
import { ByTime, longestFirst, shardsByTime, TIMES_FILE, type Times, UNKNOWN } from "./shards.ts";
import { testFilesOf } from "./test-postgres.ts";
import { merged, timesIn } from "./test-times.ts";

const ROOT = join(import.meta.dirname, "..");
const TIMES: Times = JSON.parse(readFileSync(TIMES_FILE, "utf8"));

describe("shardsByTime", () => {
  it("gives the longest first, each to the shard with the least; one not in the table counts for UNKNOWN", () => {
    const times = { a: 80, b: 70, c: 20, d: 20 };
    expect(shardsByTime(["d", "c", "b", "a"], times, 2)).toEqual([
      ["a", "d"],
      ["b", "c"],
    ]);
    expect(longestFirst(["c", "new", "b"], times)).toEqual(["b", "new", "c"]);
    expect(UNKNOWN).toBeGreaterThan(20);
    expect(UNKNOWN).toBeLessThan(70);
  });

  it("does not depend on the order the files come in: each shard works the division out for itself", () => {
    const files = Array.from({ length: 40 }, (_, i) => `f${i}`);
    const times = Object.fromEntries(files.map((f, i) => [f, i % 7]));
    expect(shardsByTime(files.toReversed(), times, 5)).toEqual(shardsByTime(files, times, 5));
  });

  it("leaves no shard empty while there are files enough, also of files that take no time", () => {
    const files = ["a", "b", "c", "d", "e"];
    const none = Object.fromEntries(files.map((f) => [f, 0]));
    expect(shardsByTime(files, none, 5).map((s) => s.length)).toEqual([1, 1, 1, 1, 1]);
    expect(shardsByTime(["a"], none, 3)).toEqual([["a"], [], []]);
  });
});

describe("the shards Vitest is given", () => {
  /** The sequencer of shard `index` of `count`, with what it asks of Vitest. */
  const sequencer = (index: number, count: number) =>
    new ByTime({ config: { root: ROOT, shard: { index, count } } } as unknown as Vitest);
  const specs = (files: readonly string[]) =>
    files.map((f) => ({ moduleId: join(ROOT, f) }) as unknown as TestSpecification);

  it.each([3, 5])(
    "of %d, together, are every test file of the repository, each once",
    async (count) => {
      const files = specs(testFilesOf(ROOT));
      expect(files.length).toBeGreaterThan(900);
      const shards = await Promise.all(
        Array.from({ length: count }, (_, i) => {
          // In another order in each, as nothing says that Vitest finds them in one.
          const order = i % 2 === 0 ? files : files.toReversed();
          return sequencer(i + 1, count).shard(order);
        }),
      );
      const all = shards.flat().map((s) => s.moduleId);
      expect(all.length).toBe(files.length);
      expect(new Set(all)).toEqual(new Set(files.map((s) => s.moduleId)));
      for (const s of shards) expect(s.length).toBeGreaterThan(0);
    },
  );

  it("run the longest file first", async () => {
    const [long, short] = Object.entries(TIMES.pglite).sort((a, b) => b[1] - a[1]);
    const names = [long?.[0], short?.[0]] as string[];
    const sorted = await sequencer(1, 2).sort(specs(names.toReversed()));
    expect(sorted.map((s) => s.moduleId)).toEqual(names.map((f) => join(ROOT, f)));
  });

  it("Vitest itself takes them: its two shards of three files are the three, each once", () => {
    const three = ["mark-bins", "count-requests", "copy-web"].map((f) => `scripts/${f}.test.ts`);
    const dir = mkdtempSync(join(tmpdir(), "saveslot-shards-"));
    try {
      const ran = [1, 2].map((n) => {
        const out = join(dir, `${n}.json`);
        const vitest = join(ROOT, "node_modules/vitest/vitest.mjs");
        const args = [`--shard=${n}/2`, "--reporter=json", `--outputFile=${out}`];
        execFileSync(process.execPath, [vitest, "run", ...three, ...args], {
          cwd: ROOT,
          stdio: "pipe",
        });
        const report: { testResults: { name: string }[] } = JSON.parse(readFileSync(out, "utf8"));
        return report.testResults.map((r) => relative(ROOT, r.name)).sort();
      });
      expect(ran).toEqual(shardsByTime(three, TIMES.pglite, 2).map((s) => s.sort()));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("test-times.ts", () => {
  it("reads the seconds of each file in a job's log, the first run of a file that runs twice", () => {
    const log = [
      "2026-01-02T03:04:05.0000000Z  \u001b[32m✓\u001b[39m packages/a/src/x.test.ts \u001b[2m(\u001b[22m3 tests\u001b[2m | 1 skipped)\u001b[22m 2509\u001b[2mms\u001b[22m",
      "2026-01-02T03:04:05.0000000Z    ✓ one of its groups (3) 2400ms",
      "2026-01-02T03:04:05.0000000Z  ↓ scripts/y.test.ts (1 test | 1 skipped)",
      "2026-01-02T03:04:06.0000000Z  ✓ packages/a/src/x.test.ts (3 tests) 9000ms",
    ].join("\n");
    expect([...timesIn(log)]).toEqual([
      ["packages/a/src/x.test.ts", 2.509],
      ["scripts/y.test.ts", 0],
    ]);
  });

  it("writes the medians, keeps what no run has, and leaves out a file that is gone", () => {
    const seen = [
      new Map([["b", 10]]),
      new Map([["b", 31.6]]),
      new Map([
        ["b", 12.4],
        ["a", 0.2],
      ]),
    ];
    const table = merged({ b: 1, c: 7, gone: 5 }, seen, (f) => f !== "gone");
    expect(Object.entries(table)).toEqual([
      ["a", 0],
      ["b", 12],
      ["c", 7],
    ]);
  });
});
