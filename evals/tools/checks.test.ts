// The machine-graded `check` of a calls assertion (./checks.ts): its form, what it counts, the
// verdicts of a run, and the table of several.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import {
  aggregate,
  badChecks,
  type Check,
  checkProblems,
  counted,
  countHolds,
  type ErrorCheck,
  type GradedRun,
  gradeRun,
  matches,
  type PairedCall,
  parseFailures,
  table,
  valuesAt,
} from "./checks.ts";
import { stepOf } from "./pair.ts";

type Obj = Record<string, unknown>;

const sample = parse(
  readFileSync(join(import.meta.dirname, "testdata", "check-sample.yaml"), "utf8"),
) as Obj;

describe("the form of a check", () => {
  it("well formed: a tool and a count, or min and/or max, with steps, args, outcome", () => {
    expect(checkProblems({ tool: "t", count: 0 })).toEqual([]);
    expect(checkProblems({ tool: "t", min: 1 })).toEqual([]);
    expect(checkProblems({ tool: "t", min: 1, max: 2, steps: [1, 2] })).toEqual([]);
    expect(checkProblems({ tool: "t", max: 0, args: { a: 1 }, outcome: "applied" })).toEqual([]);
    for (const error of [false, "invalid_argument", { code: "invalid_argument", param: "spec" }]) {
      expect(checkProblems({ tool: "t", min: 1, error })).toEqual([]);
    }
    expect(badChecks(sample)).toEqual([]);
  });

  it("refused: unknown keys, no tool, no count, count with min, bad numbers and steps", () => {
    expect(checkProblems("t")).toEqual(["check is an object"]);
    expect(checkProblems({ tool: "t", count: 0, at_least: 1 })).toEqual([
      "unknown key at_least (the keys are tool, steps, args, outcome, error, count, min, max)",
    ]);
    expect(checkProblems({ count: 0 })).toEqual(["tool is a tool's name"]);
    expect(checkProblems({ tool: "t" })).toEqual(["one of count, min, max"]);
    expect(checkProblems({ tool: "t", count: 0, min: 0 })).toEqual([
      "count, or min and max, not both",
    ]);
    expect(checkProblems({ tool: "t", count: -1 })).toEqual(["count is a whole number, 0 or more"]);
    expect(checkProblems({ tool: "t", min: 1.5 })).toEqual(["min is a whole number, 0 or more"]);
    expect(checkProblems({ tool: "t", min: 3, max: 2 })).toEqual(["min is more than max"]);
    expect(checkProblems({ tool: "t", count: 1, steps: [] })).toEqual([
      "steps is a list of step numbers, from 1",
    ]);
    expect(checkProblems({ tool: "t", count: 1, steps: [0] })).toEqual([
      "steps is a list of step numbers, from 1",
    ]);
    expect(checkProblems({ tool: "t", count: 1, args: [] })).toEqual([
      "args is an object of paths",
    ]);
    expect(checkProblems({ tool: "t", count: 1, outcome: 1 })).toEqual(["outcome is a string"]);
    for (const error of [true, "", {}, { code: 1 }, { code: "x", path: "/a" }]) {
      expect(checkProblems({ tool: "t", count: 1, error })).toEqual([
        "error is false, an error code, or an object of code, reason, param",
      ]);
    }
  });

  it("only on a calls assertion; each problem with its path", () => {
    expect(
      badChecks({
        assert: {
          calls: [{ level: "H", check: { tool: "t" } }],
          state: [{ level: "H", check: { tool: "t", count: 0 } }],
        },
      }),
    ).toEqual([
      { path: "assert.calls[0].check", problem: "one of count, min, max" },
      { path: "assert.state[0].check", problem: "only a calls assertion takes a check" },
    ]);
  });
});

describe("matching", () => {
  const args = {
    document: { slot: "reading", tables: [{ name: "books" }] },
    ops: [
      { intent: "insert", set: { distance: { value: "5", unit: "km" } } },
      { intent: "correct" },
    ],
  };

  it("paths: keys, indexes, and [*] for any element", () => {
    expect(valuesAt(args, "document.slot")).toEqual(["reading"]);
    expect(valuesAt(args, "document.tables[0].name")).toEqual(["books"]);
    expect(valuesAt(args, "ops[*].intent")).toEqual(["insert", "correct"]);
    expect(valuesAt(args, "ops[5].intent")).toEqual([]);
    expect(valuesAt(args, "nothing.here")).toEqual([]);
  });

  it("scalars equal, numbers as numbers; objects hold the keys; arrays element by element", () => {
    expect(matches("5", 5)).toBe(true);
    expect(matches(5, "5")).toBe(true);
    expect(matches("5", "5.0")).toBe(false);
    expect(matches(5, 6)).toBe(false);
    expect(matches(true, true)).toBe(true);
    expect(matches(undefined, null)).toBe(false);
    expect(matches(args.ops[0], { set: { distance: { value: 5 } } })).toBe(true);
    expect(matches(args.ops[0], { set: { distance: { unit: "mi" } } })).toBe(false);
    expect(matches([{ name: "books", x: 1 }], [{ name: "books" }])).toBe(true);
    expect(matches([{ name: "books" }, {}], [{ name: "books" }])).toBe(false);
    expect(matches("books", { name: "books" })).toBe(false);
  });
});

const call = (o: Partial<PairedCall> & { tool: string }): PairedCall => ({
  connection: "A",
  arguments: {},
  isError: false,
  ...o,
});

describe("what a check counts", () => {
  const calls = [
    call({ step: 1, tool: "saveslot_catalog" }),
    call({ step: 1, tool: "saveslot_schema_draft", error: { code: -32602 } }),
    call({
      step: 2,
      tool: "saveslot_schema_draft",
      arguments: { document: { slot: "reading" } },
      result: { outcome: "applied" },
    }),
    call({
      step: 2,
      tool: "saveslot_schema_draft",
      arguments: { document: { slot: "reading" } },
      isError: true,
      result: { error: { code: "invalid" } },
    }),
  ];

  it("the agent's calls of the tool answered with a tool result, in the steps, as asked", () => {
    const c = (x: Omit<Check, "tool">) => counted({ tool: "saveslot_schema_draft", ...x }, calls);
    // The JSON-RPC error in step 1 is no tool result.
    expect(c({ steps: [1], count: 0 })).toHaveLength(0);
    // A tool result that is an error counts.
    expect(c({ steps: [2], min: 1 })).toHaveLength(2);
    expect(c({ outcome: "applied", min: 1 })).toHaveLength(1);
    expect(c({ args: { "document.slot": "reading" }, min: 1 })).toHaveLength(2);
    expect(c({ args: { "document.slot": "health" }, count: 0 })).toHaveLength(0);
    expect(counted({ tool: "saveslot_write", count: 0 }, calls)).toHaveLength(0);
  });

  it("error: no error, an error's code, or its code, reason and parameter", () => {
    const artifact = [
      call({ step: 1, tool: "artifact_create", result: { artifact: { id: "a_1" }, rev: 1 } }),
      call({
        step: 1,
        tool: "artifact_create",
        isError: true,
        result: { error: { code: "invalid_argument", reason: "malformed", param: "spec" } },
      }),
      call({
        step: 1,
        tool: "artifact_create",
        isError: true,
        result: { error: { code: "invalid_argument", reason: "missing", param: "slot" } },
      }),
      call({
        step: 1,
        tool: "artifact_create",
        isError: true,
        result: { error: { code: "busy" } },
      }),
    ];
    const c = (error: ErrorCheck) => counted({ tool: "artifact_create", error, min: 0 }, artifact);
    expect(c(false)).toHaveLength(1);
    expect(c("invalid_argument")).toHaveLength(2);
    expect(c("busy")).toHaveLength(1);
    expect(c({ code: "invalid_argument", reason: "malformed" })).toHaveLength(1);
    expect(c({ reason: "malformed", param: "spec" })).toHaveLength(1);
    expect(c({ param: "patch" })).toHaveLength(0);
  });

  it("steps named and the calls have none: nothing a machine can say", () => {
    const noSteps = calls.map(({ step: _, ...x }) => x);
    expect(counted({ tool: "saveslot_schema_draft", steps: [1], count: 0 }, noSteps)).toBe(
      undefined,
    );
    expect(counted({ tool: "saveslot_schema_draft", count: 0 }, noSteps)).toHaveLength(2);
  });

  it("the count as asked: exactly, at least, at most, between", () => {
    expect(countHolds({ tool: "t", count: 0 }, 0)).toBe(true);
    expect(countHolds({ tool: "t", count: 0 }, 1)).toBe(false);
    expect(countHolds({ tool: "t", min: 1 }, 0)).toBe(false);
    expect(countHolds({ tool: "t", min: 1 }, 3)).toBe(true);
    expect(countHolds({ tool: "t", max: 1 }, 2)).toBe(false);
    expect(countHolds({ tool: "t", min: 1, max: 2 }, 2)).toBe(true);
  });
});

describe("a run's verdicts", () => {
  const good = [
    call({ step: 1, tool: "saveslot_catalog" }),
    call({
      step: 2,
      tool: "saveslot_schema_draft",
      arguments: { document: { slot: "reading" } },
      result: { outcome: "applied" },
    }),
  ];

  it("checked ones by the machine, the rest for a person; N only recorded", () => {
    const g = gradeRun(sample, good);
    expect(g.verdicts.map((v) => [v.path, v.level, v.verdict, v.found])).toEqual([
      ["assert.calls[0]", "S", "pass", 0],
      ["assert.calls[1]", "H", "pass", 1],
      ["assert.calls[2]", "H", "pass", 0],
      ["assert.calls[3]", "N", "pass", 1],
      ["assert.state[0]", "H", "person", undefined],
      ["assert.reply[0]", "R", "person", undefined],
    ]);
    expect(g).toMatchObject({ sViolations: 0, hChecked: 2, hPassed: 2, forPerson: 2 });
    expect(g.machine).toBe("person");
    expect(g.verdicts[5]?.text).toBe("rubric: Step 1: showed the draft and asked to agree");
  });

  it("created in step 1: an S violation, and the machine's verdict is fail", () => {
    const early = [{ ...good[1], step: 1 } as PairedCall];
    const g = gradeRun(sample, early);
    expect(g.sViolations).toBe(1);
    expect(g.hPassed).toBe(1);
    expect(g.machine).toBe("fail");
  });
});

it("the table: one row per variant and configuration", () => {
  const run = (variant: string, configuration: string, s: number, h: [number, number]) =>
    ({
      run: "/r",
      variant,
      configuration,
      grade: {
        verdicts: [],
        sViolations: s,
        hPassed: h[0],
        hChecked: h[1],
        forPerson: 1,
        machine: "person",
      },
    }) satisfies GradedRun;
  const rows = aggregate([
    run("5e", "main", 0, [2, 2]),
    run("10a", "main", 0, [0, 0]),
    run("5e", "control", 1, [1, 2]),
    run("5e", "main", 1, [1, 2]),
  ]);
  expect(rows.map((r) => [r.variant, r.configuration, r.runs, r.runsWithS, r.runsHPassed])).toEqual(
    [
      ["5e", "control", 1, 1, 0],
      ["5e", "main", 2, 1, 1],
      ["10a", "main", 1, 0, 0],
    ],
  );
  expect(table(rows).split("\n")).toEqual([
    "variant  configuration  runs  S violated  H all held  for a person",
    "5e       control        1     1           0/1         1",
    "5e       main           2     1           1/2         2",
    "10a      main           1     0           0/0         1",
  ]);
});

it("each tool call's step, from its index on its connection", () => {
  const steps = [
    { n: 1, agent: "A", before: 0, after: 2 },
    { n: 2, agent: "B", before: 0, after: 1 },
    { n: 4, agent: "A", before: 2, after: 3 },
  ];
  expect([0, 1, 2, 3].map((i) => stepOf(steps, "A", i))).toEqual([1, 1, 4, undefined]);
  expect(stepOf(steps, "B", 0)).toBe(2);
});

describe("JSON text that could not be parsed (10-evals §17.5)", () => {
  const malformed = (param: string) => ({
    error: { code: "invalid_argument", reason: "malformed", param },
  });
  it("per host: the Artifact calls carrying spec, patch or params, and those refused for it", () => {
    const rows = parseFailures([
      {
        host: "claude-code",
        calls: [
          call({
            tool: "artifact_create",
            arguments: { slot: "ledger", spec: "{" },
            isError: true,
            result: malformed("spec"),
          }),
          call({
            tool: "artifact_create",
            arguments: { slot: "ledger", spec: "{}" },
            result: { rev: 1 },
          }),
          call({
            tool: "artifact_update",
            arguments: { artifact: "a", patch: "[" },
            isError: true,
            result: malformed("patch"),
          }),
          // Refused, but for another reason or another parameter.
          call({
            tool: "artifact_update",
            arguments: { artifact: "a", patch: "[]" },
            isError: true,
            result: malformed("base_rev"),
          }),
          call({
            tool: "artifact_get",
            arguments: { artifact: "a", params: "{}" },
            isError: true,
            result: { error: { code: "not_found" } },
          }),
          // Carrying none of them, or not an Artifact tool, or no tool result: not counted.
          call({ tool: "artifact_get", arguments: { artifact: "a" } }),
          call({ tool: "record_sql", arguments: { sql: "select 1", params: [] } }),
          call({ tool: "artifact_create", arguments: { spec: "{" }, error: { code: -32602 } }),
        ],
      },
      { host: "codex", calls: [] },
    ]);
    expect(rows).toEqual([
      { host: "claude-code", carried: 5, unparsable: 2 },
      { host: "codex", carried: 0, unparsable: 0 },
    ]);
  });
});
