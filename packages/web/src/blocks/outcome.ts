// Pure query outcome normalization, marks aggregation, timeline sorting, and plain-text template interpolation (no JSX / DOM globals).

import type { Block } from "@fluxvita/saveslot-artifact";
import type { ArtifactColumn, ArtifactEvaluation, QueryOutcome } from "@fluxvita/saveslot-contract";
import { formatValue, getStrings, type MarksSummaryInput, type ViewerLocale } from "../i18n.ts";

export type CellValue = string | number | boolean | null;
export type QueryRow = Record<string, CellValue>;

export interface ParsedOutcome {
  readonly status: QueryOutcome["status"] | "missing";
  readonly columns: readonly ArtifactColumn[];
  readonly colMap: ReadonlyMap<string, ArtifactColumn>;
  readonly rows: readonly QueryRow[];
  readonly truncated: boolean;
  readonly truncatedBy: "response_size" | undefined;
  readonly marks: MarksSummaryInput | undefined;
  readonly error: { readonly code: string; readonly reason?: string } | undefined;
}

const rowKeys = new WeakMap<QueryRow, string>();
let rowKeySeq = 0;

/** Returns a stable React key for a parsed QueryRow without relying on array indices. */
export function rowKey(row: QueryRow): string {
  let k = rowKeys.get(row);
  if (k === undefined) {
    rowKeySeq += 1;
    k = `row_${rowKeySeq}`;
    rowKeys.set(row, k);
  }
  return k;
}

export type LeadingHeroMode = "full" | "omit_title" | "skip";

/**
 * Deduplicates a leading `hero` block when its title repeats the page `<h1>` (`spec.title`):
 * - `"skip"`: no unique note AND either no value, or its value column is already shown by an
 *   immediately following `stats` block on the same healthy 1-row query (never hides errors/marks).
 * - `"omit_title"`: title duplicates `pageTitle`, but the hero carries a unique value, note, or
 *   non-ok state that must remain visible.
 * - `"full"`: distinct title or non-hero leading block.
 */
export function resolveLeadingHeroMode(
  firstBlock: Block | undefined,
  secondBlock: Block | undefined,
  pageTitle: string | undefined,
  evaluation: ArtifactEvaluation,
): LeadingHeroMode {
  if (firstBlock === undefined || firstBlock.type !== "hero") return "full";
  const normPage = pageTitle?.trim().toLowerCase() ?? "";
  const normHero = firstBlock.title?.trim().toLowerCase() ?? "";
  if (normPage === "" || (normHero !== "" && normHero !== normPage)) return "full";

  const hasNote = firstBlock.note !== undefined && firstBlock.note.trim() !== "";
  if (hasNote) return "omit_title";

  if (firstBlock.value === undefined) return "skip";

  if (
    secondBlock !== undefined &&
    secondBlock.type === "stats" &&
    firstBlock.query !== undefined &&
    secondBlock.query === firstBlock.query &&
    secondBlock.items.some((it) => it.column === firstBlock.value?.column)
  ) {
    const out = outcomeToObjects(evaluation.queries[firstBlock.query]);
    if (out.status === "ok" && out.rows.length === 1) return "skip";
  }

  return "omit_title";
}

export function outcomeToObjects(outcome: QueryOutcome | undefined): ParsedOutcome {
  if (outcome === undefined) {
    return {
      status: "missing",
      columns: [],
      colMap: new Map(),
      rows: [],
      truncated: false,
      truncatedBy: undefined,
      marks: undefined,
      error: undefined,
    };
  }
  if (outcome.status !== "ok") {
    return {
      status: outcome.status,
      columns: [],
      colMap: new Map(),
      rows: [],
      truncated: false,
      truncatedBy: undefined,
      marks: undefined,
      error: outcome.status === "failed" ? outcome.error : undefined,
    };
  }
  const colMap = new Map<string, ArtifactColumn>(outcome.columns.map((c) => [c.name, c]));
  const rows: QueryRow[] = outcome.rows.map((arr, idx) => {
    const obj: QueryRow = {};
    for (let i = 0; i < outcome.columns.length; i++) {
      const col = outcome.columns[i];
      if (col !== undefined) {
        obj[col.name] = arr[i] ?? null;
      }
    }
    rowKeySeq += 1;
    rowKeys.set(obj, `r_${rowKeySeq}_${idx}`);
    return obj;
  });
  return {
    status: "ok",
    columns: outcome.columns,
    colMap,
    rows,
    truncated: outcome.truncated === true,
    truncatedBy: outcome.truncated_by,
    marks: outcome.marks_summary,
    error: undefined,
  };
}

/** Extracts unique query names referenced via `{{query.col}}` in a plain-text body (skipping `\{{`). */
export function extractReferencedQueries(body: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  let i = 0;
  while (i < body.length) {
    if (body.startsWith("\\{{", i)) {
      i += 3;
      continue;
    }
    if (!body.startsWith("{{", i)) {
      i += 1;
      continue;
    }
    const end = body.indexOf("}}", i + 2);
    if (end < 0) break;
    const inner = body.slice(i + 2, end);
    const dot = inner.indexOf(".");
    if (dot > 0) {
      const qName = inner.slice(0, dot);
      const colName = inner.slice(dot + 1);
      if (/^[a-z][a-z0-9_]{0,31}$/.test(qName) && colName !== "" && colName.trim() === colName) {
        if (!seen.has(qName)) {
          seen.add(qName);
          out.push(qName);
        }
      }
    }
    i = end + 2;
  }
  return out;
}

/** Merges `marks_summary` across multiple referenced queries for text/callout/insight blocks. */
export function mergeQueryMarks(
  queryNames: readonly string[],
  evaluation: ArtifactEvaluation,
): MarksSummaryInput | undefined {
  let found = false;
  let disputed = 0;
  let awaiting = 0;
  let flagged = 0;
  let premiseChanged = 0;
  let possiblyAffected = 0;
  let partiallyDeleted = false;
  const itemSet = new Set<NonNullable<MarksSummaryInput>["items"][number]>();

  const uniqueNames = new Set(queryNames);
  for (const qName of uniqueNames) {
    const outcome = evaluation.queries[qName];
    if (outcome?.status !== "ok" || outcome.marks_summary === undefined) continue;
    const m = outcome.marks_summary;
    found = true;
    disputed += m.disputed || 0;
    awaiting += m.awaiting || 0;
    flagged += m.flagged || 0;
    premiseChanged += m.premise_changed || 0;
    possiblyAffected += m.possibly_affected || 0;
    if (m.partially_deleted) partiallyDeleted = true;
    if (Array.isArray(m.items)) {
      for (const id of m.items) itemSet.add(id);
    }
  }

  if (!found) return undefined;
  return {
    disputed,
    awaiting,
    flagged,
    premise_changed: premiseChanged,
    ...(possiblyAffected > 0 ? { possibly_affected: possiblyAffected } : {}),
    ...(partiallyDeleted ? { partially_deleted: true as const } : {}),
    items: [...itemSet],
  };
}

/** Returns true if any of the given queries was truncated due to the 4 MiB response size limit. */
export function hasResponseSizeTruncation(
  queryNames: readonly string[],
  evaluation: ArtifactEvaluation,
): boolean {
  for (const qName of queryNames) {
    const outcome = evaluation.queries[qName];
    if (outcome?.status === "ok" && outcome.truncated_by === "response_size") {
      return true;
    }
  }
  return false;
}

function parseTimeSortValue(raw: CellValue | undefined): number {
  if (raw === null || raw === undefined) return Number.NaN;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : Number.NaN;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed === "") return Number.NaN;
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return Date.parse(`${trimmed}T00:00:00Z`);
    }
    return Date.parse(trimmed);
  }
  return Number.NaN;
}

/**
 * Sorts timeline rows chronologically by `timeColumn` (ascending, stable for equal timestamps),
 * placing rows with missing or unparseable timestamps last.
 */
export function sortTimelineRows(rows: readonly QueryRow[], timeColumn: string): QueryRow[] {
  return rows
    .map((row, index) => ({ row, index, ts: parseTimeSortValue(row[timeColumn]) }))
    .sort((a, b) => {
      const aValid = Number.isFinite(a.ts);
      const bValid = Number.isFinite(b.ts);
      if (aValid && bValid) {
        if (a.ts !== b.ts) return a.ts - b.ts;
        return a.index - b.index;
      }
      if (aValid) return -1;
      if (bValid) return 1;
      return a.index - b.index;
    })
    .map((entry) => entry.row);
}

/**
 * Interpolates `{{query.col}}` references in text/callout/insight bodies as plain text.
 * Escaped `\{{` renders as literal `{{` (12-artifacts/02-blocks «Dynamic values in text»).
 * Per §3 & §4: "No record yet" is used only for null values / empty scalar results;
 * failed/skipped/source_removed queries and multi-row results show their distinct state.
 */
export function interpolateText(
  body: string,
  evaluation: ArtifactEvaluation,
  locale: ViewerLocale,
): string {
  const s = getStrings(locale);
  let out = "";
  let i = 0;
  while (i < body.length) {
    if (body.startsWith("\\{{", i)) {
      out += "{{";
      i += 3;
      continue;
    }
    if (!body.startsWith("{{", i)) {
      out += body[i] ?? "";
      i += 1;
      continue;
    }
    const end = body.indexOf("}}", i + 2);
    if (end < 0) {
      out += body.slice(i);
      break;
    }
    const inner = body.slice(i + 2, end);
    const dot = inner.indexOf(".");
    if (dot > 0) {
      const qName = inner.slice(0, dot);
      const colName = inner.slice(dot + 1);
      if (/^[a-z][a-z0-9_]{0,31}$/.test(qName) && colName !== "" && colName.trim() === colName) {
        const res = outcomeToObjects(evaluation.queries[qName]);
        if (res.status === "ok") {
          const row0 = res.rows[0];
          if (res.rows.length === 1 && row0 !== undefined) {
            out += formatValue(row0[colName], res.colMap.get(colName), { locale });
          } else if (res.rows.length === 0) {
            out += s.noRecords;
          } else {
            out += `[${s.blockUnavailable} (binding_shape)]`;
          }
        } else if (res.status === "source_removed") {
          out += `[${s.sourceRemoved}]`;
        } else if (res.status === "skipped") {
          out += `[${s.skippedTimeout}]`;
        } else {
          const detail = res.error
            ? ` (${res.error.code}${res.error.reason ? `: ${res.error.reason}` : ""})`
            : "";
          out += `[${s.blockUnavailable}${detail}]`;
        }
        i = end + 2;
        continue;
      }
    }
    out += body.slice(i, end + 2);
    i = end + 2;
  }
  return out;
}
