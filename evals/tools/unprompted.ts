// Direct-API runner for measuring unprompted saveslot reads and writes (docs/zh-CN/spec/10-evals.md).
//
// Calls a model API directly (no agent host in between) against the repository's real saveslot
// MCP server and tool texts, across five server presentations (each with and without
// `saveslot snippet`), and prints read and write measures per presentation.
//
// Usage:
//   node --conditions=source evals/tools/unprompted.ts --model <model> [options]
//
// Options:
//   --model <id>                 Model identifier sent to the API (required)
//   --provider openai|anthropic  API wire format (default: openai)
//   --base-url <url>             API base URL (defaults: https://api.openai.com/v1 or https://api.anthropic.com)
//   --api-key-env <VAR>          Env var holding the API key (default: OPENAI_API_KEY or ANTHROPIC_API_KEY)
//   --cases <path>               YAML file or directory of profiles (default: evals/unprompted;
//                                  conversations others can read: evals/unprompted/shared;
//                                  values written in rows, run with --hints on and off:
//                                  evals/unprompted/values)
//   --split dev|holdout|all      Which profiles to run (default: dev). Tune wording on dev; run
//                                  holdout only to accept a change (10-evals §14.5)
//   --presentations <list>       Comma-separated subset of:
//                                  instructions_descriptions, descriptions_only,
//                                  names_and_titles, slot_list_only (the default: these four),
//                                  tool_search (only when named; needs --max-turns 12 or more)
//   --snippet both|with|without  Run with and/or without saveslot snippet (default: both)
//   --snippet-lang en|zh-CN|case Snippet language (default: en, matching 10-evals §2.2)
//   --instructions-file <path>   Override static guidance in server instructions for A/B
//                                  comparison while keeping each profile's live slot list,
//                                  appended at the end, or where {{SLOT_LIST}} stands. Refused:
//                                  a file that already holds a slot list (for example a copy
//                                  of the full live instructions, slot-list lead line included),
//                                  text after {{SLOT_LIST}}, or {{SLOT_LIST}} more than once
//   --hints on|off               The slot list's hints and lookup's matching of text values
//                                  (default: on). Run once with each to compare (10-evals);
//                                  a switch of this runner only, not a product setting
//   --repeat <n>                 Repetitions per (case, presentation) (default: 1)
//   --concurrency <n>            Max concurrent API calls (default: 4)
//   --max-turns <n>              Max model/tool turns per case (default: 6)
//   --temperature <n>            Optional temperature passed to the API
//   --out <dir>                  Directory to write summary.json and runs.jsonl
//   --json                       Print JSON summary to stdout instead of the table

import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setHintsForEvals } from "../../packages/kernel/src/read/hints.ts";
import { type ApiProvider, createModelClient, type ModelClient } from "./unprompted-api.ts";
import { ProfileHarness } from "./unprompted-harness.ts";
import {
  type CaseRunRecord,
  formatSummaryTable,
  type PresentationSummary,
  profilesOfSplit,
  summarizeRuns,
} from "./unprompted-metrics.ts";
import {
  allPresentations,
  applyInstructionsOverride,
  BASE_PRESENTATIONS,
  type BasePresentation,
  buildSystemPrompt,
  DEFAULT_PRESENTATIONS,
  instructionsOverrideProblem,
  type PresentationConfig,
  presentTools,
  type SnippetLangMode,
  TOOL_SEARCH_MIN_TURNS,
} from "./unprompted-presentations.ts";
import { loadProfiles, type UnpromptedProfile } from "./unprompted-schema.ts";
import { deferredExecutor } from "./unprompted-tool-search.ts";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const DEFAULT_CASES_DIR = join(REPO, "evals", "unprompted");

export interface UnpromptedCliArgs {
  readonly model: string;
  readonly provider: ApiProvider;
  readonly baseUrl: string;
  readonly apiKeyEnv: string;
  readonly casesPath: string;
  readonly split: "dev" | "holdout" | "all";
  readonly bases: readonly BasePresentation[];
  readonly snippetMode: "both" | "with" | "without";
  readonly snippetLangMode: SnippetLangMode;
  readonly instructionsOverride?: string;
  readonly hints: boolean;
  readonly repeat: number;
  readonly concurrency: number;
  readonly maxTurns: number;
  readonly temperature?: number;
  readonly outDir?: string;
  readonly json: boolean;
}

export function parseCliArgs(
  argv: readonly string[],
): UnpromptedCliArgs | { readonly error: string } {
  let model = "";
  let provider: ApiProvider = "openai";
  let baseUrl: string | undefined;
  let apiKeyEnv: string | undefined;
  let casesPath = DEFAULT_CASES_DIR;
  let split: "dev" | "holdout" | "all" = "dev";
  let bases: BasePresentation[] = [...DEFAULT_PRESENTATIONS];
  let snippetMode: "both" | "with" | "without" = "both";
  let snippetLangMode: SnippetLangMode = "en";
  let instructionsFile: string | undefined;
  let hints = true;
  let repeat = 1;
  let concurrency = 4;
  let maxTurns = 6;
  let temperature: number | undefined;
  let outDir: string | undefined;
  let json = false;

  const next = (i: number, flag: string): string => {
    const v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) throw new Error(`${flag} requires a value`);
    return v;
  };

  try {
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === undefined) continue;
      switch (a) {
        case "--model":
          model = next(i, a);
          i += 1;
          break;
        case "--provider": {
          const p = next(i, a);
          if (p !== "openai" && p !== "anthropic") {
            return { error: `--provider must be openai or anthropic, got "${p}"` };
          }
          provider = p;
          i += 1;
          break;
        }
        case "--base-url":
          baseUrl = next(i, a);
          i += 1;
          break;
        case "--api-key-env":
          apiKeyEnv = next(i, a);
          i += 1;
          break;
        case "--split": {
          const v = next(i, a);
          if (v !== "dev" && v !== "holdout" && v !== "all") {
            return { error: "--split must be dev, holdout or all" };
          }
          split = v;
          i += 1;
          break;
        }
        case "--cases":
          casesPath = next(i, a);
          i += 1;
          break;
        case "--presentations": {
          const items = next(i, a)
            .split(",")
            .map((x) => x.trim())
            .filter((x) => x !== "");
          if (items.length === 0) return { error: "--presentations cannot be empty" };
          for (const item of items) {
            if (!(BASE_PRESENTATIONS as readonly string[]).includes(item)) {
              return {
                error: `unknown presentation "${item}" (expected one of: ${BASE_PRESENTATIONS.join(", ")})`,
              };
            }
          }
          bases = items as BasePresentation[];
          i += 1;
          break;
        }
        case "--snippet": {
          const s = next(i, a);
          if (s !== "both" && s !== "with" && s !== "without") {
            return { error: `--snippet must be both, with or without, got "${s}"` };
          }
          snippetMode = s;
          i += 1;
          break;
        }
        case "--snippet-lang": {
          const l = next(i, a);
          if (l !== "en" && l !== "zh-CN" && l !== "case") {
            return { error: `--snippet-lang must be en, zh-CN or case, got "${l}"` };
          }
          snippetLangMode = l;
          i += 1;
          break;
        }
        case "--instructions-file":
          instructionsFile = next(i, a);
          i += 1;
          break;
        case "--hints": {
          const h = next(i, a);
          if (h !== "on" && h !== "off") return { error: `--hints must be on or off, got "${h}"` };
          hints = h === "on";
          i += 1;
          break;
        }
        case "--repeat":
          repeat = Number(next(i, a));
          if (!Number.isInteger(repeat) || repeat < 1)
            return { error: "--repeat must be an integer >= 1" };
          i += 1;
          break;
        case "--concurrency":
          concurrency = Number(next(i, a));
          if (!Number.isInteger(concurrency) || concurrency < 1) {
            return { error: "--concurrency must be an integer >= 1" };
          }
          i += 1;
          break;
        case "--max-turns":
          maxTurns = Number(next(i, a));
          if (!Number.isInteger(maxTurns) || maxTurns < 1) {
            return { error: "--max-turns must be an integer >= 1" };
          }
          i += 1;
          break;
        case "--temperature":
          temperature = Number(next(i, a));
          if (!Number.isFinite(temperature))
            return { error: "--temperature must be a finite number" };
          i += 1;
          break;
        case "--out":
          outDir = next(i, a);
          i += 1;
          break;
        case "--json":
          json = true;
          break;
        default:
          return { error: `unknown option: ${a}` };
      }
    }
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }

  if (model.trim() === "") {
    return { error: "--model is required" };
  }
  if (bases.includes("tool_search") && maxTurns < TOOL_SEARCH_MIN_TURNS) {
    return {
      error: `tool_search needs --max-turns ${TOOL_SEARCH_MIN_TURNS} or more: searching before calling takes turns, and fewer run out before the write tool is found`,
    };
  }

  const resolvedBaseUrl =
    baseUrl ??
    (provider === "anthropic" ? "https://api.anthropic.com" : "https://api.openai.com/v1");
  const resolvedKeyEnv =
    apiKeyEnv ?? (provider === "anthropic" ? "ANTHROPIC_API_KEY" : "OPENAI_API_KEY");
  const instructionsOverride =
    instructionsFile !== undefined ? readFileSync(resolve(instructionsFile), "utf8") : undefined;
  if (instructionsOverride !== undefined) {
    const problem = instructionsOverrideProblem(instructionsOverride);
    if (problem !== undefined) {
      return { error: `--instructions-file ${instructionsFile}: ${problem}` };
    }
  }

  return {
    model,
    provider,
    baseUrl: resolvedBaseUrl,
    apiKeyEnv: resolvedKeyEnv,
    casesPath,
    split,
    bases,
    snippetMode,
    snippetLangMode,
    ...(instructionsOverride !== undefined ? { instructionsOverride } : {}),
    hints,
    repeat,
    concurrency,
    maxTurns,
    ...(temperature !== undefined ? { temperature } : {}),
    ...(outDir !== undefined ? { outDir } : {}),
    json,
  };
}

export interface RunEvalOptions {
  readonly profiles: readonly UnpromptedProfile[];
  readonly presentations: readonly PresentationConfig[];
  readonly client: ModelClient;
  readonly snippetLangMode: SnippetLangMode;
  readonly instructionsOverride?: string;
  readonly repeat: number;
  readonly concurrency: number;
  readonly maxTurns: number;
  readonly onProgress?: (done: number, total: number, record: CaseRunRecord) => void;
}

export interface RunEvalOutput {
  readonly runs: readonly CaseRunRecord[];
  readonly summaries: readonly PresentationSummary[];
}

/** Runs every (profile, case, presentation, repeat) against real in-process saveslot instances. */
export async function runUnpromptedEval(o: RunEvalOptions): Promise<RunEvalOutput> {
  interface Job {
    readonly profile: UnpromptedProfile;
    readonly testCase: UnpromptedProfile["cases"][number];
    readonly presentation: PresentationConfig;
    readonly repeat: number;
  }

  const jobs: Job[] = [];
  for (const presentation of o.presentations) {
    for (const profile of o.profiles) {
      for (const testCase of profile.cases) {
        for (let r = 1; r <= o.repeat; r++) {
          jobs.push({ profile, testCase, presentation, repeat: r });
        }
      }
    }
  }

  const harnesses = new Map<string, ProfileHarness>();
  const results: CaseRunRecord[] = new Array(jobs.length);
  let completed = 0;

  try {
    for (const profile of o.profiles) {
      harnesses.set(profile.id, await ProfileHarness.create(profile));
    }

    let nextIndex = 0;
    const workerCount = Math.min(o.concurrency, jobs.length);
    const workers = Array.from({ length: workerCount }, async () => {
      while (true) {
        const idx = nextIndex;
        nextIndex += 1;
        if (idx >= jobs.length) return;
        const job = jobs[idx];
        if (job === undefined) return;
        const harness = harnesses.get(job.profile.id);
        if (harness === undefined) {
          throw new Error(`missing harness for profile "${job.profile.id}"`);
        }
        const serverInstructions =
          o.instructionsOverride !== undefined
            ? applyInstructionsOverride(harness.serverInfo.instructions, o.instructionsOverride)
            : harness.serverInfo.instructions;
        const system = buildSystemPrompt({
          base: job.presentation.base,
          withSnippet: job.presentation.withSnippet,
          clock: job.profile.clock,
          timezone: job.profile.timezone,
          language: job.profile.language,
          serverInstructions,
          snippetLangMode: o.snippetLangMode,
          ...(job.profile.context !== undefined ? { context: job.profile.context } : {}),
        });
        const tools = presentTools(harness.serverInfo.tools, job.presentation.base);
        const started = performance.now();
        let record: CaseRunRecord;
        try {
          const res = await harness.withExecutor((executor) =>
            o.client.run({
              system,
              user: job.testCase.user,
              tools,
              executor:
                job.presentation.base === "tool_search"
                  ? deferredExecutor(harness.serverInfo.tools, executor)
                  : executor,
              maxTurns: o.maxTurns,
            }),
          );
          record = {
            profileId: job.profile.id,
            caseId: job.testCase.id,
            kind: job.testCase.kind,
            presentationId: job.presentation.id,
            repeat: job.repeat,
            calls: res.calls,
            reply: res.reply,
            durationMs: Math.round(performance.now() - started),
            ...(res.inputTokens !== undefined ? { inputTokens: res.inputTokens } : {}),
            ...(res.outputTokens !== undefined ? { outputTokens: res.outputTokens } : {}),
          };
        } catch (e) {
          record = {
            profileId: job.profile.id,
            caseId: job.testCase.id,
            kind: job.testCase.kind,
            presentationId: job.presentation.id,
            repeat: job.repeat,
            calls: [],
            reply: "",
            durationMs: Math.round(performance.now() - started),
            error: e instanceof Error ? e.message : String(e),
          };
        }
        results[idx] = record;
        completed += 1;
        o.onProgress?.(completed, jobs.length, record);
      }
    });
    await Promise.all(workers);
  } finally {
    await Promise.all([...harnesses.values()].map((h) => h.close()));
  }

  const summaries = summarizeRuns(
    o.profiles,
    results,
    o.presentations.map((p) => p.id),
  );
  return { runs: results, summaries };
}

function currentCommit(): string {
  try {
    return execFileSync("git", ["-C", REPO, "rev-parse", "--short", "HEAD"], {
      encoding: "utf8",
    }).trim();
  } catch {
    return "unknown";
  }
}

if (import.meta.main) {
  const parsed = parseCliArgs(process.argv.slice(2));
  if ("error" in parsed) {
    process.stderr.write(`error: ${parsed.error}\n`);
    process.exit(2);
  }
  setHintsForEvals(parsed.hints);
  const apiKey = process.env[parsed.apiKeyEnv];
  if (apiKey === undefined || apiKey.trim() === "") {
    process.stderr.write(
      `error: environment variable ${parsed.apiKeyEnv} is not set (required for --provider ${parsed.provider})\n`,
    );
    process.exit(2);
  }

  const profiles = profilesOfSplit(loadProfiles(parsed.casesPath), parsed.split);
  if (profiles.length === 0) {
    process.stderr.write(`error: no profile with split ${parsed.split} in ${parsed.casesPath}\n`);
    process.exit(2);
  }
  const presentations = allPresentations(parsed.bases, parsed.snippetMode);
  const client = createModelClient({
    provider: parsed.provider,
    model: parsed.model,
    apiKey,
    baseUrl: parsed.baseUrl,
    ...(parsed.temperature !== undefined ? { temperature: parsed.temperature } : {}),
  });

  const startedAt = new Date().toISOString();
  const totalCases = profiles.reduce((acc, p) => acc + p.cases.length, 0);
  const totalRuns = totalCases * presentations.length * parsed.repeat;
  process.stderr.write(
    `Running unprompted eval: model=${parsed.model} (${parsed.provider}), temperature=${parsed.temperature ?? "provider-default"}, profiles=${profiles.length}, cases=${totalCases}, presentations=${presentations.length}, repeat=${parsed.repeat} (${totalRuns} runs, concurrency=${parsed.concurrency})\n`,
  );

  const output = await runUnpromptedEval({
    profiles,
    presentations,
    client,
    snippetLangMode: parsed.snippetLangMode,
    ...(parsed.instructionsOverride !== undefined
      ? { instructionsOverride: parsed.instructionsOverride }
      : {}),
    repeat: parsed.repeat,
    concurrency: parsed.concurrency,
    maxTurns: parsed.maxTurns,
    onProgress: (done, total, r) => {
      if (done === total || done % 10 === 0 || r.error !== undefined) {
        const errTag = r.error !== undefined ? ` ERROR: ${r.error}` : "";
        process.stderr.write(
          `[${done}/${total}] ${r.presentationId} ${r.caseId} calls=${r.calls.length} (${r.durationMs}ms)${errTag}\n`,
        );
      }
    },
  });

  const report = {
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    saveslot_commit: currentCommit(),
    model: parsed.model,
    provider: parsed.provider,
    base_url: parsed.baseUrl,
    snippet_lang: parsed.snippetLangMode,
    hints: parsed.hints ? "on" : "off",
    temperature: parsed.temperature ?? null,
    repeat: parsed.repeat,
    split: parsed.split,
    profiles: profiles.map((p) => ({
      id: p.id,
      language: p.language,
      split: p.split,
      cases: p.cases.length,
    })),
    summaries: output.summaries,
  };

  if (parsed.outDir !== undefined) {
    const out = resolve(parsed.outDir);
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "summary.json"), `${JSON.stringify(report, null, 2)}\n`);
    writeFileSync(
      join(out, "runs.jsonl"),
      `${output.runs.map((r) => JSON.stringify(r)).join("\n")}\n`,
    );
    writeFileSync(join(out, "summary.txt"), `${formatSummaryTable(output.summaries)}\n`);
    process.stderr.write(`Wrote report to ${out}\n`);
  }

  if (parsed.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`\n${formatSummaryTable(output.summaries)}\n`);
  }
}
