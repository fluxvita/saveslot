// Grading and summary metrics for the unprompted read/write eval (docs/zh-CN/spec/10-evals.md).
// Measures reads and writes separately:
//   - unprompted call rate
//   - right slot & table rate
//   - spurious call rate (calls made when none was due)

import type { CaseKind, UnpromptedCase, UnpromptedProfile } from "./unprompted-schema.ts";
import { profileTableMap } from "./unprompted-schema.ts";

export const READ_TOOLS = new Set([
  "saveslot_catalog",
  "saveslot_query",
  "saveslot_sql",
  "saveslot_history",
  "saveslot_sources",
  "saveslot_pending",
]);

export const DATA_READ_TOOLS = new Set(["saveslot_query", "saveslot_sql", "saveslot_history"]);

export const WRITE_TOOLS = new Set([
  "saveslot_write",
  "saveslot_schema_draft",
  "saveslot_resolve",
  "saveslot_delete",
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
  readonly reads: {
    readonly unprompted: Ratio;
    readonly rightTarget: Ratio;
    readonly spurious: Ratio;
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

/** Grades one case run deterministically from its recorded tool calls. */
export function judgeCaseRun(
  profile: UnpromptedProfile,
  testCase: UnpromptedCase,
  calls: readonly RecordedToolCall[],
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
      if (c.tool === "saveslot_query" || c.tool === "saveslot_history") {
        const raw = c.arguments["table"];
        if (typeof raw === "string" && matchesExpect(resolveTableRef(raw, tables), expected)) {
          reachedRightReadTarget = true;
          break;
        }
      } else if (c.tool === "saveslot_sql") {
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
      if (c.tool !== "saveslot_write" || c.isError) continue;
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
}

type RatioKey =
  | "readUnprompted"
  | "readRight"
  | "readSpurious"
  | "writeUnprompted"
  | "writeRight"
  | "writeSpurious"
  | "writeSpuriousNone"
  | "writeSpuriousRead";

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
  };
}

function addJudgement(t: Tally, j: CaseJudgement): void {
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

/** Summarizes all runs grouped by presentation, preserving `presentationOrder`. */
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

  const byPres = new Map<string, CaseRunRecord[]>();
  for (const id of presentationOrder) byPres.set(id, []);
  for (const r of runs) {
    const list = byPres.get(r.presentationId);
    if (list !== undefined) list.push(r);
    else byPres.set(r.presentationId, [r]);
  }

  const summaries: PresentationSummary[] = [];
  for (const [presentationId, group] of byPres) {
    const all = emptyTally();
    const byRepeat = new Map<number, Tally>();
    let errorCount = 0;

    for (const r of group) {
      if (r.error !== undefined) {
        errorCount += 1;
        continue;
      }
      const entry = caseById.get(`${r.profileId}:${r.caseId}`);
      if (entry === undefined) {
        const p = profileById.get(r.profileId);
        throw new Error(
          `unknown case ${r.profileId}:${r.caseId} (profile found: ${p !== undefined})`,
        );
      }
      const j = judgeCaseRun(entry.profile, entry.c, r.calls);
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
      reads: {
        unprompted: ratioOf(all, perRepeat, "readUnprompted"),
        rightTarget: ratioOf(all, perRepeat, "readRight"),
        spurious: ratioOf(all, perRepeat, "readSpurious"),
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
    "Read:unprompted",
    "Read:right-table",
    "Read:spurious",
    "Write:unprompted",
    "Write:right-table",
    "Write:spurious",
    "Errors",
  ];
  const rows = summaries.map((s) => [
    s.presentationId,
    fmtRatio(s.reads.unprompted),
    fmtRatio(s.reads.rightTarget),
    fmtRatio(s.reads.spurious),
    fmtRatio(s.writes.unprompted),
    fmtRatio(s.writes.rightTarget),
    fmtRatio(s.writes.spurious),
    String(s.errorCount),
  ]);
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)));
  const pad = (cells: readonly string[]) =>
    cells.map((c, i) => c.padEnd(widths[i] ?? 0)).join("  ");
  const sep = widths.map((w) => "-".repeat(w)).join("  ");
  return [pad(headers), sep, ...rows.map(pad)].join("\n");
}
