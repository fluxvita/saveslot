// Pure query outcome normalization and plain-text template interpolation (no JSX / DOM globals).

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

export function outcomeToObjects(outcome: QueryOutcome | undefined): ParsedOutcome {
  if (outcome === undefined) {
    return {
      status: "missing",
      columns: [],
      colMap: new Map(),
      rows: [],
      truncated: false,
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
    marks: outcome.marks_summary,
    error: undefined,
  };
}

/**
 * Interpolates `{{query.col}}` references in text/callout/insight bodies as plain text.
 * Escaped `\{{` renders as literal `{{` (12-artifacts/02-blocks «Dynamic values in text»).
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
        const row0 = res.rows[0];
        if (res.status === "ok" && res.rows.length === 1 && row0 !== undefined) {
          out += formatValue(row0[colName], res.colMap.get(colName), { locale });
        } else {
          out += s.noRecords;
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
