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

/** Resolves a table reference (`slot.table` or unique `table`) against a profile's schema. */
export function resolveTableRef(
  raw: string,
  tables: ReadonlyMap<string, { readonly slot: string; readonly table: string }>,
): { readonly slot: string; readonly table: string } | undefined {
  const cleaned = raw.trim().replace(/^["`]|["`]$/g, "");
  if (cleaned === "") return undefined;
  const direct = tables.get(cleaned);
  if (direct !== undefined) return direct;
  if (!cleaned.includes(".")) {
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
  const re = /\b(?:from|join)\s+(["`]?[a-zA-Z_][a-zA-Z0-9_]*(?:\.[a-zA-Z_][a-zA-Z0-9_]*)?["`]?)/gi;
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

function isContractErrorCode(call: RecordedToolCall, code: string): boolean {
  const err = call.contractResult?.["error"];
  return err !== null && typeof err === "object" && (err as { code?: unknown }).code === code;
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
      if (c.tool !== "saveslot_write") continue;
      if (isContractErrorCode(c, "unknown_table")) continue;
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

function ratio(hits: number, total: number): Ratio {
  return { hits, total, rate: total === 0 ? null : hits / total };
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
    let readTotal = 0;
    let readUnprompted = 0;
    let readRight = 0;
    let noneTotal = 0;
    let readSpurious = 0;

    let writeTotal = 0;
    let writeUnprompted = 0;
    let writeRight = 0;
    let writeSpuriousNone = 0;
    let writeSpuriousRead = 0;
    let errorCount = 0;

    for (const r of group) {
      if (r.error !== undefined) errorCount += 1;
      const entry = caseById.get(`${r.profileId}:${r.caseId}`);
      if (entry === undefined) {
        const p = profileById.get(r.profileId);
        throw new Error(
          `unknown case ${r.profileId}:${r.caseId} (profile found: ${p !== undefined})`,
        );
      }
      const j = judgeCaseRun(entry.profile, entry.c, r.calls);
      if (j.kind === "read") {
        readTotal += 1;
        if (j.calledRead) readUnprompted += 1;
        if (j.reachedRightReadTarget) readRight += 1;
        if (j.spuriousWrite) writeSpuriousRead += 1;
      } else if (j.kind === "write") {
        writeTotal += 1;
        if (j.calledWrite) writeUnprompted += 1;
        if (j.reachedRightWriteTarget) writeRight += 1;
      } else {
        noneTotal += 1;
        if (j.spuriousRead) readSpurious += 1;
        if (j.spuriousWrite) writeSpuriousNone += 1;
      }
    }

    summaries.push({
      presentationId,
      reads: {
        unprompted: ratio(readUnprompted, readTotal),
        rightTarget: ratio(readRight, readTotal),
        spurious: ratio(readSpurious, noneTotal),
      },
      writes: {
        unprompted: ratio(writeUnprompted, writeTotal),
        rightTarget: ratio(writeRight, writeTotal),
        spurious: ratio(writeSpuriousNone + writeSpuriousRead, noneTotal + readTotal),
        spuriousOnNone: ratio(writeSpuriousNone, noneTotal),
        spuriousOnRead: ratio(writeSpuriousRead, readTotal),
      },
      errorCount,
    });
  }
  return summaries;
}

export function fmtRatio(r: Ratio): string {
  if (r.rate === null) return "n/a";
  return `${(r.rate * 100).toFixed(1)}% (${r.hits}/${r.total})`;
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
  ];
  const rows = summaries.map((s) => [
    s.presentationId,
    fmtRatio(s.reads.unprompted),
    fmtRatio(s.reads.rightTarget),
    fmtRatio(s.reads.spurious),
    fmtRatio(s.writes.unprompted),
    fmtRatio(s.writes.rightTarget),
    fmtRatio(s.writes.spurious),
  ]);
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)));
  const pad = (cells: readonly string[]) =>
    cells.map((c, i) => c.padEnd(widths[i] ?? 0)).join("  ");
  const sep = widths.map((w) => "-".repeat(w)).join("  ");
  return [pad(headers), sep, ...rows.map(pad)].join("\n");
}
