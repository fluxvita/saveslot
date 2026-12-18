// How a read can ask for less (04-contract-types §9 `narrow_by`), by kind of result and case: the
// parameters a `too_large` refusal names, and the ones a page's closing line names. One list for
// both, so that a page never suggests a parameter its tool does not take.

import type { ResultKind } from "./names.ts";

type R = Record<string, unknown>;

const isObj = (v: unknown): v is R => typeof v === "object" && v !== null && !Array.isArray(v);

/** Whether a result is a deletion preview's. */
export const isPreview = (r: R): boolean =>
  typeof r["confirm"] === "string" && typeof r["totals"] === "object";

/** How a read over the budget can ask for less (04-contract-types §9 `narrow_by`), by tool and case. */
export function narrowBy(kind: ResultKind, r: R, page: boolean): string[] {
  switch (kind) {
    case "query":
      return page ? ["fields"] : ["fields", "where", "valid_from", "limit"];
    // A row too long to show: the statement itself selects less.
    case "sql":
      return ["sql"];
    // The summary, the words matched and the statements always stay: fewer rows, a shorter period.
    case "lookup":
      return ["period", "rows"];
    case "history":
      return r["mode"] === "as_of"
        ? ["valid_at"]
        : r["mode"] === "changes"
          ? ["limit"]
          : ["expand_sources", "limit"];
    case "catalog":
      return r["level"] === "schema" ? ["level"] : r["level"] === "table" ? ["tables"] : ["slot"];
    case "pending":
      return r["id"] === undefined ? ["slot", "type"] : [];
    case "sources":
      return isPreview(r)
        ? ["sources"]
        : r["mode"] === "get"
          ? []
          : ["slot", "kind", "from", "to", "limit"];
    case "artifact_catalog":
      return ["block_type"];
    // Not limit: MCP does not take it for these two (05 §2).
    case "artifact_list":
      return ["slot"];
    case "artifact_get":
      return isObj(r["evaluation"]) ? ["evaluate"] : [];
    default:
      return [];
  }
}
