import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PROP_TIME } from "./doc-tests.ts";
import { deadlineOf, holdTo, limitAt } from "./prop-deadline.ts";

describe("a property's time limit in CI", () => {
  const before = fc.readConfigureGlobal();
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    fc.configureGlobal({ interruptAfterTimeLimit: 1_100_000 });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    fc.configureGlobal(before ?? {});
  });
  /** What a property of 60 runs of 20 ms each says when it fails; undefined when it passes. */
  const saying = (holds = true, numRuns = 60) =>
    fc
      .assert(
        fc.asyncProperty(fc.nat(), async () => {
          await new Promise((r) => setTimeout(r, 20));
          return holds;
        }),
        { seed: 42, numRuns },
      )
      .then(
        () => undefined,
        (e: Error) => e.message,
      );

  it("is its own, or what is left when that is less; none when next to nothing is left", () => {
    expect(limitAt(550_000, 2_000_000, 1_000_000)).toBe(550_000);
    expect(limitAt(550_000, 1_300_000, 1_000_000)).toBe(300_000);
    expect(limitAt(undefined, 1_300_000, 1_000_000)).toBe(300_000);
    expect(limitAt(550_000, 1_010_000, 1_000_000)).toBe(0);
    expect(limitAt(550_000, 900_000, 1_000_000)).toBe(0);
  });

  it("stopped for time: a failure, with how many runs it made, its seed and no counterexample", async () => {
    // A file's own limit, short, so that the test does not wait: a deadline stops it the same way.
    fc.configureGlobal({ interruptAfterTimeLimit: 200 });
    holdTo(fc, Date.now() + 60_000);
    const said = await saying();
    expect(said).toMatch(/^Property interrupted after [1-9]\d* tests\n\{ seed: 42 \}/);
    expect(said).not.toContain("Counterexample");
  });

  it("the deadline near or past: a failure before the first run, with its seed", async () => {
    for (const left of [10_000, -1]) {
      holdTo(fc, Date.now() + left);
      expect(await saying()).toMatch(/^Property interrupted after 0 tests\n\{ seed: 42 \}/);
      fc.configureGlobal({ interruptAfterTimeLimit: 1_100_000 });
    }
  });

  it("worked out at each assert, not once: a second one after the deadline is stopped", async () => {
    const now = vi.spyOn(Date, "now");
    now.mockReturnValue(1_000_000);
    holdTo(fc, 1_100_000);
    expect(await saying(true, 2)).toBeUndefined();
    now.mockReturnValue(1_100_000);
    expect(await saying(true, 2)).toMatch(/^Property interrupted after 0 tests/);
  });

  it("a counterexample is told as one, with its seed and path", async () => {
    holdTo(fc, Date.now() + 60_000);
    expect(await saying(false)).toMatch(
      /^Property failed after 1 tests\n\{ seed: 42, path: "[\d:]+".*\}\nCounterexample: /,
    );
  });

  it("no deadline, or one that is no time: none", () => {
    for (const none of [undefined, "", "soon", "12"]) expect(deadlineOf(none)).toBeUndefined();
    expect(deadlineOf("1766700000000")).toBe(1_766_700_000_000);
  });

  // Vitest itself prints an error once the whole run has ended, which a job stopped at its timeout
  // never reaches: the cases that are no property go on after the deadline.
  it("the seed is out as soon as the property fails, with cases still to run", async () => {
    vi.restoreAllMocks();
    const root = join(import.meta.dirname, "..");
    const dir = mkdtempSync(join(tmpdir(), "saveslot-prop-deadline-"));
    try {
      symlinkSync(join(root, "node_modules"), join(dir, "node_modules"));
      const setup = JSON.stringify(join(import.meta.dirname, "prop-deadline.ts"));
      writeFileSync(
        join(dir, "vitest.config.mjs"),
        `export default { test: { include: ["*.test.ts"], setupFiles: [${setup}] } };\n`,
      );
      writeFileSync(
        join(dir, "a.test.ts"),
        `import fc from "fast-check";
import { it } from "vitest";
it("holds", () => fc.assert(fc.property(fc.nat(), () => true), { seed: 42 }));
it("takes a while", async () => {
  await new Promise((r) => setTimeout(r, 300));
  console.log("the next case has run");
});
`,
      );
      const { status, out } = await new Promise<{ status: unknown; out: string }>((done) => {
        execFile(
          join(root, "node_modules/.bin/vitest"),
          ["run", "--root", dir, "--reporter=default", "--silent=false"],
          { cwd: dir, env: { ...process.env, PROP_DEADLINE: String(Date.now()) } },
          (e, stdout) => done({ status: e?.code ?? 0, out: stdout }),
        );
      });
      expect(status).toBe(1);
      const next = out.indexOf("the next case has run");
      expect(next).toBeGreaterThan(-1);
      expect(out.slice(0, next)).toMatch(
        /holds: Property interrupted after 0 tests\n\{ seed: 42 \}/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("comes at least 5 minutes before the job's own timeout", () => {
    const ci = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
    const job = ci.slice(ci.indexOf("\n  check-prop-shard:"));
    const minutes = Number(/timeout-minutes: (\d+)/.exec(job)?.[1]);
    expect(minutes * 60_000 - PROP_TIME).toBeGreaterThanOrEqual(5 * 60_000);
  });
});
