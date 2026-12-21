// How a read can ask for less (04-contract-types §9 `narrow_by`), by kind of result and case: the
// parameters a `too_large` refusal names, and the ones a page's closing line names. One list for
// both, so that a page never suggests a parameter its tool does not take.

import type { ResultKind } from "./names.ts";

type R = Record<string, unknown>;

const isObj = (v: unknown): v is R => typeof v === "object" && v !== null && !Array.isArray(v);

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Whether a timeline carries the evidence text `expand_sources: true` adds. */
const evidenceShown = (r: R): boolean =>
  arr(r["entries"]).some(
    (e) =>
      isObj(e) &&
      isObj(e["fields"]) &&
      Object.values(e["fields"]).some((f) =>
        (Array.isArray(f) ? f : [f]).some(
          (c) =>
            isObj(c) &&
            isObj(c["sources"]) &&
            arr(c["sources"]["value"]).some((v) => isObj(v) && v["text"] !== undefined),
        ),
      ),
  );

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
    // valid_at only where the table takes it: a state table's rows carry their interval, an event
    // table refuses it (04-contract `event_table_valid_at`). expand_sources only when the evidence
    // text is there, false being the default.
    case "history":
      return r["mode"] === "as_of"
        ? arr(r["rows"]).some((x) => isObj(x) && Object.hasOwn(x, "valid_from"))
          ? ["valid_at"]
          : []
        : r["mode"] === "changes"
          ? ["limit"]
          : [...(evidenceShown(r) ? ["expand_sources"] : []), "limit"];
    // A slot's whole document takes no parameter that narrows it: it is read whole through the CLI
    // or HTTP instead (05 §3).
    case "catalog":
      return r["level"] === "schema" ? [] : r["level"] === "table" ? ["tables"] : ["slot"];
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

/**
 * What a page's closing line names to narrow the request: a page of changes by its span of
 * operations (05 §3), any other by what a refusal for its size names; not a smaller limit, which
 * gives a smaller page, not a narrower request.
 */
export function pageNarrowBy(kind: ResultKind, r: R): string[] {
  if (kind === "history" && r["mode"] === "changes") return ["since", "until"];
  return narrowBy(kind, r, false).filter((n) => n !== "limit");
}
