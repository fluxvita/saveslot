// Pure query outcome normalization, marks aggregation, timeline sorting, and plain-text template interpolation (no JSX / DOM globals).

import type {
  ArtifactColumn,
  ArtifactEvaluation,
  QueryOutcome,
  SharedEvaluation,
  SharedOutcome,
} from "@fluxvita/saveslot-contract";
import {
  formatValue,
  getStrings,
  instantDate,
  knownTimeZone,
  type MarksSummaryInput,
  type ShownColumn,
  type ViewerLocale,
} from "../i18n.ts";

/**
 * What the components show: the owner's own evaluation, or that of an Artifact shared with the
 * person who looks (12-artifacts/06-sharing «4. What the other account sees»), which has less in it.
 */
export type ShownEvaluation =
  | ArtifactEvaluation
  // The person's own preview has no share, and a public Artifact no parameters either.
  | (Omit<SharedEvaluation, "share" | "etag" | "params"> &
      Partial<Pick<SharedEvaluation, "params">>);
export type ShownOutcome = QueryOutcome | SharedOutcome;

/** A query's marks; of a shared Artifact only that there are some. */
function marksOf(outcome: Extract<ShownOutcome, { status: "ok" }>): MarksSummaryInput {
  if ("marked" in outcome && outcome.marked === true)
    return { disputed: 0, awaiting: 0, flagged: 0, premise_changed: 0, items: [], marked: true };
  return "marks_summary" in outcome ? outcome.marks_summary : undefined;
}

export type CellValue = string | number | boolean | null;
export type QueryRow = Record<string, CellValue>;

export interface ParsedOutcome {
  /** `unknown`: a state a newer version returns (12-artifacts/01-spec-format §7). */
  readonly status: QueryOutcome["status"] | "missing" | "unknown";
  readonly columns: readonly ArtifactColumn[];
  readonly colMap: ReadonlyMap<string, ShownColumn>;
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

/** The states of a query's outcome these components know. */
const KNOWN_STATUSES: ReadonlySet<string> = new Set(["ok", "failed", "skipped", "source_removed"]);

/**
 * A query's outcome as rows of objects. A state these components do not know is `unknown`; a cell
 * whose encoding they do not know (not a string, number, boolean or null) becomes `unknownCell`,
 * the localized "This value needs an update to be shown", so it shows as that text
 * (12-artifacts/01-spec-format §7). Its columns carry `timeZone`, the evaluation's `timezone`: the
 * zone their instants are shown in (12-artifacts/02-blocks «Shared data semantics»). Without it, or
 * with one this browser does not have, that is the reader's device's.
 */
export function outcomeToObjects(
  outcome: ShownOutcome | undefined,
  unknownCell = "",
  timeZone?: string,
): ParsedOutcome {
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
  if (!KNOWN_STATUSES.has(outcome.status as string)) {
    return {
      status: "unknown",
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
      error: outcome.status === "failed" && "error" in outcome ? outcome.error : undefined,
    };
  }
  const zone = knownTimeZone(timeZone);
  const colMap = new Map<string, ShownColumn>(
    outcome.columns.map((c) => [c.name, zone === undefined ? c : { ...c, timeZone: zone }]),
  );
  const rows: QueryRow[] = outcome.rows.map((arr, idx) => {
    const obj: QueryRow = {};
    for (let i = 0; i < outcome.columns.length; i++) {
      const col = outcome.columns[i];
      if (col !== undefined) {
        const cell = arr[i] ?? null;
        obj[col.name] = typeof cell === "object" && cell !== null ? unknownCell : cell;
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
    marks: marksOf(outcome),
    error: undefined,
  };
}

/** Extracts what a plain-text body refers to via `{{query.col}}`, as `query.col`, each once (skipping `\{{`). */
export function extractReferencedColumns(body: string): string[] {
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
        if (!seen.has(inner)) {
          seen.add(inner);
          out.push(inner);
        }
      }
    }
    i = end + 2;
  }
  return out;
}

/** The names of the queries a plain-text body refers to, each once. */
export function extractReferencedQueries(body: string): string[] {
  return [...new Set(extractReferencedColumns(body).map((c) => c.slice(0, c.indexOf("."))))];
}

/** Merges `marks_summary` across multiple referenced queries for text/callout/insight blocks. */
export function mergeQueryMarks(
  queryNames: readonly string[],
  evaluation: ShownEvaluation,
): MarksSummaryInput | undefined {
  let found = false;
  let disputed = 0;
  let awaiting = 0;
  let flagged = 0;
  let premiseChanged = 0;
  let possiblyAffected = 0;
  let partiallyDeleted = false;
  let marked = false;
  const itemSet = new Set<NonNullable<MarksSummaryInput>["items"][number]>();

  const uniqueNames = new Set(queryNames);
  for (const qName of uniqueNames) {
    const outcome = evaluation.queries[qName];
    const m = outcome?.status === "ok" ? marksOf(outcome) : undefined;
    if (m === undefined) continue;
    found = true;
    if (m.marked === true) marked = true;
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
    ...(marked ? { marked: true as const } : {}),
    items: [...itemSet],
  };
}

/** Returns true if any of the given queries was truncated due to the 4 MiB response size limit. */
export function hasResponseSizeTruncation(
  queryNames: readonly string[],
  evaluation: ShownEvaluation,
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
    return instantDate(trimmed).getTime();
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
  evaluation: ShownEvaluation,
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
        const res = outcomeToObjects(
          evaluation.queries[qName],
          getStrings(locale).valueNeedsUpdate,
          evaluation.timezone,
        );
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
        } else if (res.status === "unknown") {
          // A state a newer version returns (12-artifacts/01-spec-format §7), as the other blocks say it.
          out += `[${s.valueNeedsUpdate}]`;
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
