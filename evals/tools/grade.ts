// Grades run directories by the `check`s of their variant (./checks.ts; docs/zh-CN/spec/10-evals.md
// §2.4, §2.5): per run, each assertion's verdict (pass, fail, or for a person), and a table of all
// the runs given, one row per variant and configuration.
//
//   node --conditions=source evals/tools/grade.ts <run directory>… [--variant <variant.yaml>]
//     [--out <file.json>]
//
// By default a run is graded by the variant it ran (its variant.shifted.yaml). With --variant, by
// that file instead, so that the same records can be graded under another set of expectations:
// its dates are moved as the run's were (shift.json), and it is refused unless its clock, fixture
// and steps are then the same as the run's. Grading reads the records and writes only its own
// files: <run>/grades/<name>.json (`as-run`, or the given file's name), and --out when given (the
// verdicts of every run and the table). The output says which variant file each verdict used.
//
// When runs of eval 12 are among them, it also gives, per host, how many of their calls carried a
// parameter that is JSON text on MCP (`spec`, `patch`, `params` of the Artifact tools) and how many
// of those were refused as `invalid_argument` (`malformed`) naming it: the share 10-evals §17.5
// records, with no pass line.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { parse } from "yaml";
import { anchored } from "./anchors.ts";
import {
  aggregate,
  badChecks,
  type GradedRun,
  gradeRun,
  type PairedCall,
  parseFailures,
  table,
} from "./checks.ts";
import { badLevels } from "./levels.ts";
import { dayOf, shiftVariant } from "./shift.ts";

type Obj = Record<string, unknown>;

/** `x` as JSON with every object's keys sorted. */
export const canonical = (x: unknown): string =>
  JSON.stringify(x, (_, v) =>
    v !== null && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Obj).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );

/** What of a variant must be the same for one run to be graded by it: clock, fixture, steps. */
export function differences(ran: Obj, given: Obj): string[] {
  return ["clock", "fixture", "steps"].filter((k) => canonical(ran[k]) !== canonical(given[k]));
}

/** A variant given for a run, moved as the run's was; or why it cannot be. */
export function movedAsRun(given: Obj, shift: Obj): Obj | { error: string } {
  if (shift["mode"] === "anchors") {
    const a = anchored(given, dayOf(String(shift["today"])));
    if (a.unknown.length > 0) return { error: "dates that are not anchors in the given variant" };
    return a.variant;
  }
  const m = shiftVariant(given, Number(shift["days"]));
  if (m.unknown.length > 0) return { error: "dates the shift cannot move in the given variant" };
  return m.variant;
}

export function gradeArgs(
  args: readonly string[],
): { dirs: string[]; variant: string | undefined; out: string | undefined } | { error: string } {
  const usage = "usage: grade.ts <run directory>… [--variant <variant.yaml>] [--out <file.json>]";
  const dirs: string[] = [];
  let variant: string | undefined;
  let out: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a === "--variant" || a === "--out") {
      const v = args[i + 1];
      if (v === undefined || v.startsWith("--")) return { error: `${a} takes a file` };
      if (a === "--variant") variant = v;
      else out = v;
      i++;
    } else if (a.startsWith("--")) return { error: usage };
    else dirs.push(a);
  }
  if (dirs.length === 0) return { error: usage };
  return { dirs, variant, out };
}

const read = (file: string) => readFileSync(file, "utf8");
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/**
 * A run's configuration in the table: the host's, or `person-run` when no host recorded one, with
 * ` +artifact` when the run added `saveslot.artifact` to its agent steps (`--with-artifact`), so the
 * round with the Artifact tools and the round without them are separate rows (10-evals §17.6).
 */
export function configurationOf(run: Obj): string {
  const host = run["host"] as Obj | undefined;
  const base = String(host?.["configuration"] ?? "person-run");
  return run["with_artifact"] === true ? `${base} +artifact` : base;
}

if (import.meta.main) {
  const say = (s = "") => process.stdout.write(`${s}\n`);
  const stop = (message: string): never => {
    process.stderr.write(`error: ${message}\n`);
    process.exit(1);
  };
  const parsed = gradeArgs(process.argv.slice(2));
  if ("error" in parsed) stop(parsed.error);
  const { dirs, variant: variantFile, out } = parsed as Exclude<typeof parsed, { error: string }>;
  let given: Obj | undefined;
  let givenText = "";
  if (variantFile !== undefined) {
    givenText = read(variantFile);
    given = parse(givenText) as Obj;
    const bad = [
      ...badLevels(given).map((b) => `${b.path}: level ${JSON.stringify(b.level)}`),
      ...badChecks(given).map((b) => `${b.path}: ${b.problem}`),
    ];
    if (bad.length > 0) stop(`${variantFile}:\n  ${bad.join("\n  ")}`);
  }
  const graded: (GradedRun & { variantFile: string; variantSha256: string })[] = [];
  const eval12: { host: string; calls: PairedCall[] }[] = [];
  for (const d of dirs) {
    const dir = resolve(d);
    for (const f of ["run.json", "shift.json", "variant.shifted.yaml", "calls.jsonl"]) {
      if (!existsSync(join(dir, f))) stop(`${dir}: no ${f}; is it a finished run?`);
    }
    const run = JSON.parse(read(join(dir, "run.json"))) as Obj;
    const ranText = read(join(dir, "variant.shifted.yaml"));
    const ran = parse(ranText) as Obj;
    let variant = ran;
    let usedFile = join(dir, "variant.shifted.yaml");
    let usedSha = sha256(ranText);
    if (given !== undefined) {
      const moved = movedAsRun(given, JSON.parse(read(join(dir, "shift.json"))) as Obj);
      if ("error" in moved) stop(`${variantFile} for ${dir}: ${moved.error}`);
      const diff = differences(ran, moved as Obj);
      if (diff.length > 0) {
        stop(
          `${variantFile} is not the variant ${dir} ran: its ${diff.join(", ")} differ (after its dates moved as the run's)`,
        );
      }
      variant = moved as Obj;
      usedFile = resolve(variantFile as string);
      usedSha = sha256(givenText);
    }
    const calls = read(join(dir, "calls.jsonl"))
      .split("\n")
      .filter((l) => l.trim() !== "")
      .map((l) => JSON.parse(l) as PairedCall);
    const grade = gradeRun(variant, calls);
    const host = run["host"] as Obj | undefined;
    if (/^12[a-z]/.test(String(run["variant"]))) {
      eval12.push({ host: String(host?.["name"] ?? "host not recorded"), calls });
    }
    const g = {
      run: dir,
      variant: String(run["variant"]),
      configuration: configurationOf(run),
      grade,
      variantFile: usedFile,
      variantSha256: usedSha,
    };
    graded.push(g);
    mkdirSync(join(dir, "grades"), { recursive: true });
    const name =
      variantFile === undefined ? "as-run" : basename(variantFile).replace(/\.ya?ml$/, "");
    writeFileSync(join(dir, "grades", `${name}.json`), `${JSON.stringify(g, null, 2)}\n`);
    say(`${dir}  ${g.variant} · ${g.configuration} · machine: ${grade.machine}`);
    say(`  graded by ${usedFile}`);
    for (const v of grade.verdicts) {
      const found = v.found !== undefined ? ` (found ${v.found})` : "";
      say(
        `  ${v.verdict.padEnd(6)} ${v.level} ${v.path}${found}: ${v.text}${v.why ? ` [${v.why}]` : ""}`,
      );
    }
  }
  const rows = aggregate(graded);
  say("");
  say(table(rows));
  const parsing = parseFailures(eval12);
  if (parsing.length > 0) {
    say("");
    say("JSON text that could not be parsed, eval 12 (10-evals §17.5; recorded only):");
    for (const p of parsing) {
      const share = p.carried > 0 ? `${((100 * p.unparsable) / p.carried).toFixed(1)}%` : "-";
      say(
        `  ${p.host}: ${p.unparsable} of ${p.carried} calls carrying spec, patch or params (${share})`,
      );
    }
  }
  if (out !== undefined) {
    writeFileSync(out, `${JSON.stringify({ runs: graded, rows, parsing }, null, 2)}\n`);
    say(`written: ${resolve(out)}`);
  }
}
