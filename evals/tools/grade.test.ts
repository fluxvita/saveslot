// The grading command (./grade.ts): its command line, grading a run by another variant file only
// when that variant ran the same, and leaving the run's records as they were.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import { configurationOf, differences, gradeArgs, movedAsRun } from "./grade.ts";

type Obj = Record<string, unknown>;

const SAMPLE = join(import.meta.dirname, "testdata", "check-sample.yaml");
const sample = parse(readFileSync(SAMPLE, "utf8")) as Obj;

describe("the command line", () => {
  it("run directories, and --variant and --out anywhere", () => {
    expect(gradeArgs(["r1", "--variant", "v.yaml", "r2", "--out", "o.json"])).toEqual({
      dirs: ["r1", "r2"],
      variant: "v.yaml",
      out: "o.json",
    });
    expect(gradeArgs(["r1"])).toEqual({ dirs: ["r1"], variant: undefined, out: undefined });
  });

  it("refused: no run directory, an option without its file, another option", () => {
    expect(gradeArgs([])).toHaveProperty("error");
    expect(gradeArgs(["r", "--variant"])).toEqual({ error: "--variant takes a file" });
    expect(gradeArgs(["r", "--all"])).toHaveProperty("error");
  });
});

describe("a run's configuration in the table", () => {
  it("the host's, with the Artifact round apart", () => {
    expect(configurationOf({ host: { configuration: "main" } })).toBe("main");
    expect(configurationOf({ host: { configuration: "main" }, with_artifact: false })).toBe("main");
    expect(configurationOf({ host: { configuration: "main" }, with_artifact: true })).toBe(
      "main +artifact",
    );
    expect(configurationOf({ with_artifact: true })).toBe("person-run +artifact");
    expect(configurationOf({})).toBe("person-run");
  });
});

describe("another variant for a run", () => {
  it("the same once moved as the run was: only its assertions may differ", () => {
    const moved = movedAsRun(sample, { mode: "shift", days: 3 }) as Obj;
    expect(moved["clock"]).toBe("2026-11-13T09:00:00+08:00");
    const other = { ...sample, assert: { calls: [] } };
    expect(differences(moved, movedAsRun(other, { mode: "shift", days: 3 }) as Obj)).toEqual([]);
    const steps = sample["steps"] as Obj[];
    const reworded = { ...sample, steps: [steps[0], { ...steps[1], user: "Go ahead" }] };
    expect(differences(moved, movedAsRun(reworded, { mode: "shift", days: 3 }) as Obj)).toEqual([
      "steps",
    ]);
    // Moved by another number of days, the clock differs.
    expect(differences(moved, movedAsRun(sample, { mode: "shift", days: 0 }) as Obj)).toEqual([
      "clock",
    ]);
  });
});

it("grades a run as it ran and by another file, and touches none of its records", () => {
  const dir = mkdtempSync(join(tmpdir(), "grade-"));
  try {
    const run = join(dir, "run");
    spawnSync("mkdir", [run]);
    writeFileSync(
      join(run, "run.json"),
      JSON.stringify({ variant: "check-sample", host: { configuration: "control" } }),
    );
    writeFileSync(join(run, "shift.json"), JSON.stringify({ mode: "shift", days: 0 }));
    writeFileSync(join(run, "variant.shifted.yaml"), stringify(sample));
    const calls = `${[
      { connection: "A", step: 1, tool: "saveslot_catalog", arguments: {}, isError: false },
      {
        connection: "A",
        step: 1,
        tool: "saveslot_schema_draft",
        arguments: { document: { slot: "reading" } },
        isError: false,
        result: { outcome: "applied" },
      },
    ]
      .map((x) => JSON.stringify(x))
      .join("\n")}\n`;
    writeFileSync(join(run, "calls.jsonl"), calls);
    const hash = () =>
      createHash("sha256")
        .update(readFileSync(join(run, "calls.jsonl")))
        .digest("hex");
    const before = hash();
    const grade = (...args: string[]) =>
      spawnSync(
        process.execPath,
        ["--conditions=source", join(import.meta.dirname, "grade.ts"), run, ...args],
        { encoding: "utf8" },
      );

    const asRun = grade("--out", join(dir, "all.json"));
    expect(asRun.status).toBe(0);
    expect(asRun.stdout).toContain("check-sample · control · machine: fail");
    expect(asRun.stdout).toContain(`graded by ${join(run, "variant.shifted.yaml")}`);
    expect(asRun.stdout).toContain("fail   S assert.calls[0] (found 1)");
    const written = JSON.parse(readFileSync(join(run, "grades", "as-run.json"), "utf8"));
    expect(written.grade.sViolations).toBe(1);
    expect(JSON.parse(readFileSync(join(dir, "all.json"), "utf8")).rows).toHaveLength(1);

    // Another set of expectations for the same records: the S assertion dropped.
    const relaxed = join(dir, "relaxed.yaml");
    const calls0 = (sample["assert"] as Obj)["calls"] as Obj[];
    writeFileSync(
      relaxed,
      stringify({ ...sample, assert: { ...(sample["assert"] as Obj), calls: calls0.slice(1) } }),
    );
    const other = grade("--variant", relaxed);
    expect(other.status).toBe(0);
    expect(other.stdout).toContain(`graded by ${relaxed}`);
    // No S assertion left; the H one on step 2 still fails: the slot was made in step 1.
    expect(other.stdout).not.toContain(" S assert.");
    expect(other.stdout).toContain("fail   H assert.calls[0] (found 0)");
    expect(JSON.parse(readFileSync(join(run, "grades", "relaxed.json"), "utf8")).variantFile).toBe(
      relaxed,
    );

    // A variant whose steps differ is not this run's.
    const changed = join(dir, "changed.yaml");
    writeFileSync(changed, stringify({ ...sample, steps: (sample["steps"] as Obj[]).slice(0, 1) }));
    const refused = grade("--variant", changed);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("its steps differ");

    expect(hash()).toBe(before);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
