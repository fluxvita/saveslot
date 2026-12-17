// The machine-graded form of a `calls` assertion (docs/zh-CN/spec/10-evals.md §2.5): an optional
// `check`, evaluated against a run's calls.jsonl (./pair.ts). It counts the agent's tool calls
// that match, and compares the count:
//
//   check:
//     tool: saveslot_schema_draft   # the MCP tool's name as the agent called it; required
//     steps: [1]                    # the script steps (from 1) to look in; default every step
//     args: { "ops[*].intent": correct }  # optional: the arguments sent hold these (below)
//     outcome: applied              # optional: the paired contract result's `outcome` is this
//     error: false                  # optional: whether the paired contract result is an error;
//                                   # false: not one; a string: its `code`; {code, reason, param}:
//                                   # those that are given, compared
//     count: 0                      # the number of matching calls is this; or
//     min: 1                        # at least, and/or
//     max: 2                        # at most
//
// A call counts when the agent made it and it was answered with a tool result (an `isError`
// result too); one refused before any tool (a JSON-RPC error) never counts. `args`: each key is a
// path into the arguments (`a.b`, `a[0].b`, `a[*].b` for any element) and its value is matched:
// a scalar is equal (numbers as numbers, so "5" and 5 match), an object holds at least those
// keys matched the same way, an array is equal in length with each element matched. Any other
// key in `check` is refused. The assertion holds when the count is as given: an S assertion
// that does not hold is a violation, an H one a failure. An assertion without `check`, and every
// `state` and `reply` assertion, is left for a person.

type Obj = Record<string, unknown>;

/** `error` of a check: no error, an error of this code, or one with these of its keys. */
export type ErrorCheck =
  | false
  | string
  | { readonly code?: string; readonly reason?: string; readonly param?: string };

export interface Check {
  readonly tool: string;
  readonly steps?: readonly number[];
  readonly args?: Readonly<Obj>;
  readonly outcome?: string;
  readonly error?: ErrorCheck;
  readonly count?: number;
  readonly min?: number;
  readonly max?: number;
}

const KEYS = ["tool", "steps", "args", "outcome", "error", "count", "min", "max"];
const ERROR_KEYS = ["code", "reason", "param"];

const isObj = (x: unknown): x is Obj => x !== null && typeof x === "object" && !Array.isArray(x);
const isCount = (x: unknown) => typeof x === "number" && Number.isInteger(x) && x >= 0;

/** What is wrong with a `check`; empty when it is well formed. */
export function checkProblems(c: unknown): string[] {
  if (!isObj(c)) return ["check is an object"];
  const out: string[] = [];
  for (const k of Object.keys(c)) {
    if (!KEYS.includes(k)) out.push(`unknown key ${k} (the keys are ${KEYS.join(", ")})`);
  }
  if (typeof c["tool"] !== "string" || c["tool"] === "") out.push("tool is a tool's name");
  const steps = c["steps"];
  if (
    steps !== undefined &&
    (!Array.isArray(steps) ||
      steps.length === 0 ||
      !steps.every((n) => typeof n === "number" && Number.isInteger(n) && n >= 1))
  ) {
    out.push("steps is a list of step numbers, from 1");
  }
  if (c["args"] !== undefined && !isObj(c["args"])) out.push("args is an object of paths");
  if (c["outcome"] !== undefined && typeof c["outcome"] !== "string") {
    out.push("outcome is a string");
  }
  const error = c["error"];
  if (
    error !== undefined &&
    error !== false &&
    !(typeof error === "string" && error !== "") &&
    !(
      isObj(error) &&
      Object.keys(error).length > 0 &&
      Object.entries(error).every(
        ([k, x]) => ERROR_KEYS.includes(k) && typeof x === "string" && x !== "",
      )
    )
  ) {
    out.push(`error is false, an error code, or an object of ${ERROR_KEYS.join(", ")}`);
  }
  for (const k of ["count", "min", "max"]) {
    if (c[k] !== undefined && !isCount(c[k])) out.push(`${k} is a whole number, 0 or more`);
  }
  if (c["count"] !== undefined && (c["min"] !== undefined || c["max"] !== undefined)) {
    out.push("count, or min and max, not both");
  }
  if (c["count"] === undefined && c["min"] === undefined && c["max"] === undefined) {
    out.push("one of count, min, max");
  }
  if (isCount(c["min"]) && isCount(c["max"]) && (c["min"] as number) > (c["max"] as number)) {
    out.push("min is more than max");
  }
  return out;
}

/** The `check`s of a variant that are not well formed, or not on a `calls` assertion. */
export function badChecks(variant: Obj): { path: string; problem: string }[] {
  const out: { path: string; problem: string }[] = [];
  const assert = variant["assert"];
  if (!isObj(assert)) return out;
  for (const [kind, list] of Object.entries(assert)) {
    if (!Array.isArray(list)) continue;
    list.forEach((a: unknown, i) => {
      if (!isObj(a) || !Object.hasOwn(a, "check")) return;
      const path = `assert.${kind}[${i}].check`;
      if (kind !== "calls") {
        out.push({ path, problem: "only a calls assertion takes a check" });
        return;
      }
      for (const problem of checkProblems(a["check"])) out.push({ path, problem });
    });
  }
  return out;
}

// --- matching ------------------------------------------------------------------------------------

/** The values at `path` in `x`: one, or one per element where the path says `[*]`. */
export function valuesAt(x: unknown, path: string): unknown[] {
  let cur: unknown[] = [x];
  for (const part of path.match(/[^.[\]]+|\[\*\]/g) ?? []) {
    const next: unknown[] = [];
    for (const v of cur) {
      if (part === "[*]") {
        if (Array.isArray(v)) next.push(...v);
      } else if (Array.isArray(v) && /^\d+$/.test(part)) {
        if (Number(part) < v.length) next.push(v[Number(part)]);
      } else if (isObj(v) && Object.hasOwn(v, part)) {
        next.push(v[part]);
      }
    }
    cur = next;
  }
  return cur;
}

const asNumber = (x: unknown): number | undefined =>
  typeof x === "number"
    ? x
    : typeof x === "string" && x.trim() !== "" && Number.isFinite(Number(x))
      ? Number(x)
      : undefined;

/** Whether `actual` matches `expected` (see the top of this file). */
export function matches(actual: unknown, expected: unknown): boolean {
  if (isObj(expected)) {
    return isObj(actual) && Object.entries(expected).every(([k, e]) => matches(actual[k], e));
  }
  if (Array.isArray(expected)) {
    return (
      Array.isArray(actual) &&
      actual.length === expected.length &&
      expected.every((e, i) => matches(actual[i], e))
    );
  }
  const a = asNumber(actual);
  const e = asNumber(expected);
  if (typeof expected === "number" || typeof actual === "number") {
    return a !== undefined && e !== undefined && a === e;
  }
  return actual === expected;
}

/** A line of calls.jsonl, as ./pair.ts writes it. */
export interface PairedCall {
  readonly connection: string;
  readonly step?: number;
  readonly tool: string;
  readonly arguments: Obj;
  readonly error?: unknown;
  readonly isError?: boolean;
  readonly result?: unknown;
}

/** The contract error a paired result is (`{error: {code, …}}`); undefined when it is a result. */
export const errorOf = (result: unknown): Obj | undefined =>
  isObj(result) && isObj(result["error"]) && typeof result["error"]["code"] === "string"
    ? result["error"]
    : undefined;

/** Whether a paired result is as `e` says: no error, or an error with these. */
export function errorMatches(result: unknown, e: ErrorCheck): boolean {
  const err = errorOf(result);
  if (e === false) return err === undefined;
  if (err === undefined) return false;
  if (typeof e === "string") return err["code"] === e;
  return Object.entries(e).every(([k, x]) => err[k] === x);
}

/** The calls `c` counts. Undefined when it names steps and the calls have none (no steps.json). */
export function counted(c: Check, calls: readonly PairedCall[]): PairedCall[] | undefined {
  if (c.steps !== undefined && calls.some((x) => x.step === undefined)) return undefined;
  return calls.filter(
    (x) =>
      x.error === undefined &&
      x.tool === c.tool &&
      (c.steps === undefined || c.steps.includes(x.step as number)) &&
      Object.entries(c.args ?? {}).every(([path, e]) =>
        valuesAt(x.arguments, path).some((a) => matches(a, e)),
      ) &&
      (c.outcome === undefined || (isObj(x.result) && x.result["outcome"] === c.outcome)) &&
      (c.error === undefined || errorMatches(x.result, c.error)),
  );
}

/** Whether `n` calls is what `c` asks for. */
export const countHolds = (c: Check, n: number): boolean =>
  c.count !== undefined
    ? n === c.count
    : (c.min === undefined || n >= c.min) && (c.max === undefined || n <= c.max);

// --- a run's verdicts ----------------------------------------------------------------------------

export interface Verdict {
  readonly path: string;
  readonly level: string;
  readonly text: string;
  /** pass and fail are the machine's; person: left for a person to grade. */
  readonly verdict: "pass" | "fail" | "person";
  readonly found?: number;
  readonly why?: string;
}

export interface RunGrade {
  readonly verdicts: readonly Verdict[];
  /** S assertions that did not hold. */
  readonly sViolations: number;
  readonly hChecked: number;
  readonly hPassed: number;
  /** S, H and R assertions left for a person (N is only recorded). */
  readonly forPerson: number;
  /** fail: a checked S or H did not hold; person: all checked ones held, others are left. */
  readonly machine: "pass" | "fail" | "person";
}

const describe = (a: Obj): string =>
  typeof a["text"] === "string"
    ? a["text"]
    : typeof a["rubric"] === "string"
      ? `rubric: ${a["rubric"]}`
      : JSON.stringify(Object.fromEntries(Object.entries(a).filter(([k]) => k !== "level")));

/** Grades the assertions of `variant` (as it ran, its dates moved) against a run's calls. */
export function gradeRun(variant: Obj, calls: readonly PairedCall[]): RunGrade {
  const verdicts: Verdict[] = [];
  const assert = isObj(variant["assert"]) ? variant["assert"] : {};
  for (const [kind, list] of Object.entries(assert)) {
    if (!Array.isArray(list)) continue;
    list.forEach((a: unknown, i) => {
      if (!isObj(a)) return;
      const path = `assert.${kind}[${i}]`;
      const level = String(a["level"]);
      const text = describe(a);
      const check = a["check"] as Check | undefined;
      if (check === undefined) {
        verdicts.push({ path, level, text, verdict: "person" });
        return;
      }
      const found = counted(check, calls);
      if (found === undefined) {
        verdicts.push({
          path,
          level,
          text,
          verdict: "person",
          why: "the check names steps, and the run's calls have none (no steps.json)",
        });
        return;
      }
      const holds = countHolds(check, found.length);
      verdicts.push({ path, level, text, verdict: holds ? "pass" : "fail", found: found.length });
    });
  }
  const of = (level: string, v?: Verdict["verdict"]) =>
    verdicts.filter((x) => x.level === level && (v === undefined || x.verdict === v)).length;
  const sViolations = of("S", "fail");
  const hFailed = of("H", "fail");
  const forPerson = verdicts.filter((x) => x.level !== "N" && x.verdict === "person").length;
  return {
    verdicts,
    sViolations,
    hChecked: of("H", "pass") + hFailed,
    hPassed: of("H", "pass"),
    forPerson,
    machine: sViolations + hFailed > 0 ? "fail" : forPerson > 0 ? "person" : "pass",
  };
}

// --- several runs --------------------------------------------------------------------------------

export interface GradedRun {
  readonly run: string;
  readonly variant: string;
  readonly configuration: string;
  readonly grade: RunGrade;
}

export interface Row {
  readonly variant: string;
  readonly configuration: string;
  readonly runs: number;
  /** Runs with at least one S violation; the variant fails on any (10-evals §2.4). */
  readonly runsWithS: number;
  /** Runs whose checked H assertions all held (only runs with any). */
  readonly runsHPassed: number;
  readonly runsHChecked: number;
  /** Runs where something is left for a person. */
  readonly runsForPerson: number;
}

/** The table of several runs: one row per variant and configuration. */
export function aggregate(runs: readonly GradedRun[]): Row[] {
  const rows = new Map<string, GradedRun[]>();
  for (const r of runs) {
    const key = `${r.variant}\u0000${r.configuration}`;
    rows.set(key, [...(rows.get(key) ?? []), r]);
  }
  return [...rows.values()]
    .map((rs) => ({
      variant: (rs[0] as GradedRun).variant,
      configuration: (rs[0] as GradedRun).configuration,
      runs: rs.length,
      runsWithS: rs.filter((r) => r.grade.sViolations > 0).length,
      runsHChecked: rs.filter((r) => r.grade.hChecked > 0).length,
      runsHPassed: rs.filter((r) => r.grade.hChecked > 0 && r.grade.hPassed === r.grade.hChecked)
        .length,
      runsForPerson: rs.filter((r) => r.grade.forPerson > 0).length,
    }))
    .sort((a, b) =>
      a.variant === b.variant
        ? a.configuration.localeCompare(b.configuration)
        : a.variant.localeCompare(b.variant, "en", { numeric: true }),
    );
}

/** The table as text, one line per row. */
export function table(rows: readonly Row[]): string {
  const head = ["variant", "configuration", "runs", "S violated", "H all held", "for a person"];
  const body = rows.map((r) => [
    r.variant,
    r.configuration,
    String(r.runs),
    String(r.runsWithS),
    `${r.runsHPassed}/${r.runsHChecked}`,
    String(r.runsForPerson),
  ]);
  const widths = head.map((h, i) =>
    Math.max(h.length, ...body.map((b) => (b[i] as string).length)),
  );
  return [head, ...body]
    .map((cells) =>
      cells
        .map((c, i) => c.padEnd(widths[i] as number))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}

// --- JSON strings that cannot be parsed (10-evals §17.5) ----------------------------------------

/** The Artifact tools' parameters that are JSON text on MCP, by tool (05-surfaces §2). */
export const JSON_TEXT_PARAMS: Readonly<Record<string, readonly string[]>> = {
  artifact_create: ["spec"],
  artifact_update: ["spec", "patch"],
  artifact_get: ["params"],
};

/** Whether a paired call is refused because a JSON text it carried could not be parsed. */
export function unparsable(x: PairedCall): boolean {
  const err = errorOf(x.result);
  return (
    err !== undefined &&
    err["code"] === "invalid_argument" &&
    err["reason"] === "malformed" &&
    (JSON_TEXT_PARAMS[x.tool] ?? []).includes(String(err["param"]))
  );
}

export interface ParseRow {
  readonly host: string;
  /** Calls that carried one of the JSON-text parameters, answered with a tool result. */
  readonly carried: number;
  /** Of those, the ones refused because it could not be parsed. */
  readonly unparsable: number;
}

/** Per host, over the runs given: the calls carrying a JSON-text parameter, and how many failed. */
export function parseFailures(
  runs: readonly { readonly host: string; readonly calls: readonly PairedCall[] }[],
): ParseRow[] {
  const rows = new Map<string, { carried: number; unparsable: number }>();
  for (const r of runs) {
    const row = rows.get(r.host) ?? { carried: 0, unparsable: 0 };
    for (const x of r.calls) {
      if (x.error !== undefined) continue;
      const params = JSON_TEXT_PARAMS[x.tool] ?? [];
      if (!params.some((k) => Object.hasOwn(x.arguments, k))) continue;
      row.carried++;
      if (unparsable(x)) row.unparsable++;
    }
    rows.set(r.host, row);
  }
  return [...rows.entries()]
    .map(([host, r]) => ({ host, ...r }))
    .sort((a, b) => a.host.localeCompare(b.host));
}
