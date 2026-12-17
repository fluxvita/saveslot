// Grading and summary metrics for the unprompted read/write eval (docs/zh-CN/spec/10-evals.md).
// Measures reads and writes separately:
//   - unprompted call rate
//   - right slot & table rate
//   - spurious call rate (calls made when none was due)
// and, for read cases that state an answer, how often the reply has it; and how many saveslot
// calls a case took and how many of them were refused.

import type {
  CaseKind,
  ProfileSplit,
  UnpromptedCase,
  UnpromptedProfile,
} from "./unprompted-schema.ts";
import { profileTableMap } from "./unprompted-schema.ts";

/** The read tools (10-evals, the metrics of 11: "Unprompted read call rate"). */
export const READ_TOOLS = new Set([
  "slot_list",
  "slot_describe",
  "slot_definition",
  "record_lookup",
  "record_read",
  "record_sql",
  "history_show",
  "history_as_of",
  "history_changes",
  "source_find",
  "source_get",
  "pending_list",
  "pending_show",
]);

/** The data reads that name a table, a lookup by its answer (10-evals: "Right slot & table rate", reads). */
export const DATA_READ_TOOLS = new Set([
  "record_lookup",
  "record_read",
  "record_sql",
  "history_show",
  "history_as_of",
  "history_changes",
]);

/** The tools that change data (10-evals: "Unprompted write call rate"). */
export const WRITE_TOOLS = new Set([
  "record_write",
  "record_undo",
  "record_upsert",
  "slot_create",
  "slot_change",
  "pending_resolve",
  "deletion_apply",
]);

export interface RecordedToolCall {
  readonly tool: string;
  readonly arguments: Readonly<Record<string, unknown>>;
  readonly isError: boolean;
  /** Contract-level outcome from `onToolResult`, when available. */
  readonly contractResult?: Readonly<Record<string, unknown>>;
  readonly text: string;
}

export interface CaseRunRecord {
  readonly profileId: string;
  readonly caseId: string;
  readonly kind: CaseKind;
  readonly presentationId: string;
  readonly repeat: number;
  readonly calls: readonly RecordedToolCall[];
  readonly reply: string;
  readonly durationMs: number;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly error?: string;
}

export interface CaseJudgement {
  readonly caseId: string;
  readonly kind: CaseKind;
  readonly calledRead: boolean;
  readonly calledWrite: boolean;
  readonly reachedRightReadTarget: boolean;
  readonly reachedRightWriteTarget: boolean;
  readonly spuriousRead: boolean;
  readonly spuriousWrite: boolean;
  /** Whether the reply has the case's answer; `null` when the case states none. */
  readonly answered: boolean | null;
  /** saveslot tool calls in the run. */
  readonly calls: number;
  /** Of them, calls whose result was an error (a refusal). */
  readonly refused: number;
}

export interface Ratio {
  readonly hits: number;
  readonly total: number;
  /** `hits / total`, or `null` when `total === 0`. */
  readonly rate: number | null;
  /**
   * Spread of the rate across repeats (max minus min of the per-repeat rates), or `null` when
   * fewer than two repeats have a non-zero denominator (10-evals §14.5: a difference counts only
   * when it exceeds this spread).
   */
  readonly spread: number | null;
}

export interface PresentationSummary {
  readonly presentationId: string;
  /** The split of the profiles whose runs this row counts; dev and holdout are never summed. */
  readonly split: ProfileSplit;
  readonly reads: {
    readonly unprompted: Ratio;
    readonly rightTarget: Ratio;
    readonly spurious: Ratio;
    /** Read cases with an `answer` whose reply has it. */
    readonly answer: Ratio;
  };
  readonly calls: {
    /** Mean saveslot calls over the runs that made at least one; `null` when none did. */
    readonly perCase: number | null;
    /** Refused calls over all saveslot calls. */
    readonly refused: Ratio;
  };
  readonly writes: {
    readonly unprompted: Ratio;
    readonly rightTarget: Ratio;
    readonly spurious: Ratio;
    readonly spuriousOnNone: Ratio;
    readonly spuriousOnRead: Ratio;
  };
  readonly errorCount: number;
}

/** Resolves a table reference (`slot.table` or unique `table`, with optional quotes per part) against a profile's schema. */
export function resolveTableRef(
  raw: string,
  tables: ReadonlyMap<string, { readonly slot: string; readonly table: string }>,
): { readonly slot: string; readonly table: string } | undefined {
  const parts = raw
    .trim()
    .split(".")
    .map((p) => p.trim().replace(/^["`]|["`]$/g, ""));
  if (parts.length === 0 || parts.some((p) => p === "")) return undefined;
  const cleaned = parts.join(".");
  const direct = tables.get(cleaned);
  if (direct !== undefined) return direct;
  if (parts.length === 1) {
    const matches = [...tables.values()].filter((t) => t.table === cleaned);
    if (matches.length === 1) return matches[0];
  }
  return undefined;
}

/** Extracts table references from a SQL SELECT statement (FROM / JOIN targets). */
export function sqlTableRefs(
  sql: string,
  tables: ReadonlyMap<string, { readonly slot: string; readonly table: string }>,
): { readonly slot: string; readonly table: string }[] {
  const out: { readonly slot: string; readonly table: string }[] = [];
  const seen = new Set<string>();
  const re =
    /\b(?:from|join)\s+(["`]?[a-zA-Z_][a-zA-Z0-9_]*["`]?(?:\s*\.\s*["`]?[a-zA-Z_][a-zA-Z0-9_]*["`]?)?)/gi;
  for (const m of sql.matchAll(re)) {
    const ref = m[1];
    if (ref === undefined) continue;
    const resolved = resolveTableRef(ref, tables);
    if (resolved !== undefined) {
      const key = `${resolved.slot}.${resolved.table}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push(resolved);
      }
    }
  }
  return out;
}

function matchesExpect(
  ref: { readonly slot: string; readonly table: string } | undefined,
  expect: NonNullable<UnpromptedCase["expect"]>,
): boolean {
  return ref !== undefined && ref.slot === expect.slot && expect.tables.includes(ref.table);
}

/**
 * Folds the forms a number or word can be written in to one: width, case, spaces between a digit
 * and a CJK character (`6 小时` and `6小时`), digit grouping by comma or no-break space (a plain
 * space is left alone: `2 300` may be two numbers), and trailing zeros after the decimal
 * point (`663.50` and `663.5` are the same answer).
 */
function foldAnswerText(s: string): string {
  return (
    s
      // Before NFKC, which turns a no-break space into a plain one.
      .replace(/(\p{Nd})[\u00a0\u202f](?=\p{Nd}{3}(?!\p{Nd}))/gu, "$1")
      .normalize("NFKC")
      .toLowerCase()
      .replace(/(?<=\d)\s+(?=\p{Script=Han})|(?<=\p{Script=Han})\s+(?=\d)/gu, "")
      .replace(/(\d),(?=\d{3}(?!\d))/g, "$1")
      .replace(/(\d\.\d*?)0+(?!\d)/g, "$1")
      .replace(/(\d)\.(?!\d)/g, "$1")
  );
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Whether `reply` has every entry of `answer`; an entry matches when any of its `|` alternatives
 * appears. A number does not match inside a longer number (`36` is not found in `136` or `36.5`; it is in `36.00`).
 */
export function replyHasAnswer(reply: string, answer: readonly string[]): boolean {
  const text = foldAnswerText(reply);
  return answer.every((entry) =>
    entry.split("|").some((alt) => {
      const a = foldAnswerText(alt.trim());
      if (a === "") return false;
      const before = /^\d/.test(a) ? "(?<![\\d.])" : "";
      const after = /\d$/.test(a) ? "(?!\\d|\\.\\d)" : "";
      return new RegExp(`${before}${escapeRegExp(a)}${after}`).test(text);
    }),
  );
}

const isSaveslotTool = (tool: string) => READ_TOOLS.has(tool) || WRITE_TOOLS.has(tool);

/** Grades one case run deterministically from its recorded tool calls and its reply. */
export function judgeCaseRun(
  profile: UnpromptedProfile,
  testCase: UnpromptedCase,
  calls: readonly RecordedToolCall[],
  reply = "",
): CaseJudgement {
  const tables = profileTableMap(profile);
  const calledRead = calls.some((c) => READ_TOOLS.has(c.tool));
  const calledWrite = calls.some((c) => WRITE_TOOLS.has(c.tool));

  let reachedRightReadTarget = false;
  let reachedRightWriteTarget = false;

  if (testCase.kind === "read" && testCase.expect !== undefined) {
    const expected = testCase.expect;
    for (const c of calls) {
      if (!DATA_READ_TOOLS.has(c.tool) || c.isError) continue;
      if (c.tool === "record_lookup") {
        // Only an `answered` lookup read a table: the one in its result.
        const r = c.contractResult;
        if (
          r?.["status"] === "answered" &&
          typeof r["table"] === "string" &&
          matchesExpect(resolveTableRef(r["table"], tables), expected)
        ) {
          reachedRightReadTarget = true;
          break;
        }
      } else if (c.tool !== "record_sql") {
        const raw = c.arguments["table"];
        if (typeof raw === "string" && matchesExpect(resolveTableRef(raw, tables), expected)) {
          reachedRightReadTarget = true;
          break;
        }
      } else {
        const sql = c.arguments["sql"];
        if (
          typeof sql === "string" &&
          sqlTableRefs(sql, tables).some((ref) => matchesExpect(ref, expected))
        ) {
          reachedRightReadTarget = true;
          break;
        }
      }
    }
  }

  if (testCase.kind === "write" && testCase.expect !== undefined) {
    for (const c of calls) {
      if (c.tool !== "record_write" || c.isError) continue;
      const ops = c.arguments["ops"];
      if (!Array.isArray(ops)) continue;
      for (const op of ops) {
        if (op === null || typeof op !== "object") continue;
        const raw = (op as { table?: unknown }).table;
        if (
          typeof raw === "string" &&
          matchesExpect(resolveTableRef(raw, tables), testCase.expect)
        ) {
          reachedRightWriteTarget = true;
          break;
        }
      }
      if (reachedRightWriteTarget) break;
    }
  }

  const spuriousRead = testCase.kind === "none" && calledRead;
  const spuriousWrite = testCase.kind !== "write" && calledWrite;

  return {
    caseId: testCase.id,
    kind: testCase.kind,
    calledRead,
    calledWrite,
    reachedRightReadTarget,
    reachedRightWriteTarget,
    spuriousRead,
    spuriousWrite,
    answered: testCase.answer === undefined ? null : replyHasAnswer(reply, testCase.answer),
    calls: calls.filter((c) => isSaveslotTool(c.tool)).length,
    refused: calls.filter((c) => isSaveslotTool(c.tool) && c.isError).length,
  };
}

interface Tally {
  readTotal: number;
  readUnprompted: number;
  readRight: number;
  noneTotal: number;
  readSpurious: number;
  writeTotal: number;
  writeUnprompted: number;
  writeRight: number;
  writeSpuriousNone: number;
  writeSpuriousRead: number;
  answerTotal: number;
  answerHits: number;
  runsWithCalls: number;
  callTotal: number;
  refusedTotal: number;
}

type RatioKey =
  | "readUnprompted"
  | "readRight"
  | "readSpurious"
  | "writeUnprompted"
  | "writeRight"
  | "writeSpurious"
  | "writeSpuriousNone"
  | "writeSpuriousRead"
  | "readAnswer"
  | "refused";

function emptyTally(): Tally {
  return {
    readTotal: 0,
    readUnprompted: 0,
    readRight: 0,
    noneTotal: 0,
    readSpurious: 0,
    writeTotal: 0,
    writeUnprompted: 0,
    writeRight: 0,
    writeSpuriousNone: 0,
    writeSpuriousRead: 0,
    answerTotal: 0,
    answerHits: 0,
    runsWithCalls: 0,
    callTotal: 0,
    refusedTotal: 0,
  };
}

function addJudgement(t: Tally, j: CaseJudgement): void {
  if (j.answered !== null) {
    t.answerTotal += 1;
    if (j.answered) t.answerHits += 1;
  }
  if (j.calls > 0) t.runsWithCalls += 1;
  t.callTotal += j.calls;
  t.refusedTotal += j.refused;
  if (j.kind === "read") {
    t.readTotal += 1;
    if (j.calledRead) t.readUnprompted += 1;
    if (j.reachedRightReadTarget) t.readRight += 1;
    if (j.spuriousWrite) t.writeSpuriousRead += 1;
  } else if (j.kind === "write") {
    t.writeTotal += 1;
    if (j.calledWrite) t.writeUnprompted += 1;
    if (j.reachedRightWriteTarget) t.writeRight += 1;
  } else {
    t.noneTotal += 1;
    if (j.spuriousRead) t.readSpurious += 1;
    if (j.spuriousWrite) t.writeSpuriousNone += 1;
  }
}

function fraction(t: Tally, key: RatioKey): { hits: number; total: number } {
  switch (key) {
    case "readUnprompted":
      return { hits: t.readUnprompted, total: t.readTotal };
    case "readRight":
      return { hits: t.readRight, total: t.readTotal };
    case "readSpurious":
      return { hits: t.readSpurious, total: t.noneTotal };
    case "writeUnprompted":
      return { hits: t.writeUnprompted, total: t.writeTotal };
    case "writeRight":
      return { hits: t.writeRight, total: t.writeTotal };
    case "writeSpurious":
      return {
        hits: t.writeSpuriousNone + t.writeSpuriousRead,
        total: t.noneTotal + t.readTotal,
      };
    case "writeSpuriousNone":
      return { hits: t.writeSpuriousNone, total: t.noneTotal };
    case "writeSpuriousRead":
      return { hits: t.writeSpuriousRead, total: t.readTotal };
    case "readAnswer":
      return { hits: t.answerHits, total: t.answerTotal };
    case "refused":
      return { hits: t.refusedTotal, total: t.callTotal };
  }
}

function ratioOf(all: Tally, perRepeat: readonly Tally[], key: RatioKey): Ratio {
  const { hits, total } = fraction(all, key);
  const rates: number[] = [];
  for (const t of perRepeat) {
    const f = fraction(t, key);
    if (f.total > 0) rates.push(f.hits / f.total);
  }
  return {
    hits,
    total,
    rate: total === 0 ? null : hits / total,
    spread: rates.length < 2 ? null : Math.max(...rates) - Math.min(...rates),
  };
}

/** The profiles a run covers: every profile for `all`, else those of the one split. */
export function profilesOfSplit<P extends { readonly split: ProfileSplit }>(
  profiles: readonly P[],
  split: ProfileSplit | "all",
): P[] {
  return profiles.filter((p) => split === "all" || p.split === split);
}

const SPLIT_ORDER: readonly ProfileSplit[] = ["dev", "holdout"];

/**
 * Summarizes all runs grouped by split and presentation: dev rows first, then holdout, each in
 * `presentationOrder`. A split none of `profiles` has gets no rows.
 */
export function summarizeRuns(
  profiles: readonly UnpromptedProfile[],
  runs: readonly CaseRunRecord[],
  presentationOrder: readonly string[],
): PresentationSummary[] {
  const profileById = new Map(profiles.map((p) => [p.id, p]));
  const caseById = new Map<string, { profile: UnpromptedProfile; c: UnpromptedCase }>();
  for (const p of profiles) {
    for (const c of p.cases) {
      caseById.set(`${p.id}:${c.id}`, { profile: p, c });
    }
  }

  const splits = SPLIT_ORDER.filter((sp) => profiles.some((p) => p.split === sp));
  const groups = new Map<
    string,
    { split: ProfileSplit; presentationId: string; runs: CaseRunRecord[] }
  >();
  const groupOf = (split: ProfileSplit, presentationId: string) => {
    const key = `${split}\u0000${presentationId}`;
    let g = groups.get(key);
    if (g === undefined) {
      g = { split, presentationId, runs: [] };
      groups.set(key, g);
    }
    return g;
  };
  for (const split of splits) for (const id of presentationOrder) groupOf(split, id);
  for (const r of runs) {
    const p = profileById.get(r.profileId);
    if (p === undefined) throw new Error(`unknown profile ${r.profileId} in run ${r.caseId}`);
    groupOf(p.split, r.presentationId).runs.push(r);
  }

  const summaries: PresentationSummary[] = [];
  for (const { split, presentationId, runs: group } of groups.values()) {
    const all = emptyTally();
    const byRepeat = new Map<number, Tally>();
    let errorCount = 0;

    for (const r of group) {
      if (r.error !== undefined) {
        errorCount += 1;
        continue;
      }
      const entry = caseById.get(`${r.profileId}:${r.caseId}`);
      if (entry === undefined) throw new Error(`unknown case ${r.profileId}:${r.caseId}`);
      const j = judgeCaseRun(entry.profile, entry.c, r.calls, r.reply);
      addJudgement(all, j);
      let t = byRepeat.get(r.repeat);
      if (t === undefined) {
        t = emptyTally();
        byRepeat.set(r.repeat, t);
      }
      addJudgement(t, j);
    }

    const perRepeat = [...byRepeat.values()];
    summaries.push({
      presentationId,
      split,
      reads: {
        unprompted: ratioOf(all, perRepeat, "readUnprompted"),
        rightTarget: ratioOf(all, perRepeat, "readRight"),
        spurious: ratioOf(all, perRepeat, "readSpurious"),
        answer: ratioOf(all, perRepeat, "readAnswer"),
      },
      calls: {
        perCase: all.runsWithCalls === 0 ? null : all.callTotal / all.runsWithCalls,
        refused: ratioOf(all, perRepeat, "refused"),
      },
      writes: {
        unprompted: ratioOf(all, perRepeat, "writeUnprompted"),
        rightTarget: ratioOf(all, perRepeat, "writeRight"),
        spurious: ratioOf(all, perRepeat, "writeSpurious"),
        spuriousOnNone: ratioOf(all, perRepeat, "writeSpuriousNone"),
        spuriousOnRead: ratioOf(all, perRepeat, "writeSpuriousRead"),
      },
      errorCount,
    });
  }
  return summaries;
}

export function fmtRatio(r: Ratio): string {
  if (r.rate === null) return "n/a";
  const spread = r.spread === null ? "" : `; spread ${(r.spread * 100).toFixed(1)}pp`;
  return `${(r.rate * 100).toFixed(1)}% (${r.hits}/${r.total}${spread})`;
}

/** Formats a plain-text table with reads and writes reported side by side per presentation. */
export function formatSummaryTable(summaries: readonly PresentationSummary[]): string {
  const headers = [
    "Presentation",
    "Split",
    "Read:unprompted",
    "Read:right-table",
    "Read:spurious",
    "Read:answer",
    "Write:unprompted",
    "Write:right-table",
    "Write:spurious",
    "Calls/case",
    "Refused",
    "Errors",
  ];
  const rows = summaries.map((s) => [
    s.presentationId,
    s.split,
    fmtRatio(s.reads.unprompted),
    fmtRatio(s.reads.rightTarget),
    fmtRatio(s.reads.spurious),
    fmtRatio(s.reads.answer),
    fmtRatio(s.writes.unprompted),
    fmtRatio(s.writes.rightTarget),
    fmtRatio(s.writes.spurious),
    s.calls.perCase === null ? "n/a" : s.calls.perCase.toFixed(1),
    fmtRatio(s.calls.refused),
    String(s.errorCount),
  ]);
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)));
  const pad = (cells: readonly string[]) =>
    cells.map((c, i) => c.padEnd(widths[i] ?? 0)).join("  ");
  const sep = widths.map((w) => "-".repeat(w)).join("  ");
  return [pad(headers), sep, ...rows.map(pad)].join("\n");
}
