// The result budget (docs/zh-CN/spec/05-surfaces.md §3 «Result budget», MCP only): a result's text is at
// most 36,000 UTF-8 bytes, so that a host puts it in the model's context whole: a host may save a
// longer result to a file for the model to search, or cut it.
//   - A page of a list (query's rows, history's entries or rows, pending items, the catalog's
//     tables): as many as fit are shown, and the cut is the page's end: the operation is called
//     again for that many, so that the next page starts at the first not shown and nothing is
//     skipped. The result says `truncated: {shown, total}`.
//   - A result of a read that is no page, over the budget: `too_large` (`result_budget`), with how
//     to ask for less. Nothing was recorded but the read; reading less is the way.
//   - A deletion preview: no page in this version (its rows are given whole, 07-scope-v1 §7), so
//     over the budget it is `too_large`, to preview fewer sources.
//   - A receipt (write, resolve, schema_draft, delete): the operation took effect, so it is never
//     refused for its size. A deletion's keeps the deletion, its operation number and each row's
//     target and new ver; it loses the rows' details first, then the later entries of its lists. A write's keeps its operation number, each op's target and new ver, and the
//     items made; it loses each field's result first, then the later entries of its lists. A
//     schema draft's keeps the slot, its version and the draft; it loses the list of changes
//     first, then the document with its IDs filled in, its text within the budget. Each says
//     what it lost in `omitted`.

import { ContractError, type Operation } from "@fluxvita/saveslot-service";
import { RESULT_KIND, type ResultKind, type ToolName } from "./names.ts";
import { renderResult } from "./render.ts";
import { SHORTENED } from "./result-budget.ts";

export { BUDGET } from "./result-budget.ts";

/** The kind of result a tool gives, which says how it is held to the budget. */
const kindOf = (tool: ToolName): ResultKind => RESULT_KIND[tool];

/** The room the line giving the next page's handle takes: a handle is at most 1,024 ASCII characters. */
const HANDLE_ROOM = 1_200;

type R = Record<string, unknown>;

/** The list a tool's result is a page of, if it is one. */
function listOf(tool: ToolName, r: R): string | undefined {
  if (kindOf(tool) === "query" || kindOf(tool) === "sql") return "rows";
  if (kindOf(tool) === "history")
    return r["mode"] === "as_of" ? "rows" : r["mode"] === "changes" ? "changes" : "entries";
  if (kindOf(tool) === "pending" && r["id"] === undefined) return "items";
  if (kindOf(tool) === "sources" && r["mode"] !== "get") return "sources";
  if (kindOf(tool) === "catalog" && r["level"] === "list") return "slots";
  // A lookup's latest rows (05 §6 `record_lookup`): inside `rows`, with its columns.
  if (kindOf(tool) === "lookup" && isRows(r["rows"])) return "rows";
  return undefined;
}

const isRows = (x: unknown): x is { rows: unknown[] } =>
  typeof x === "object" && x !== null && Array.isArray((x as R)["rows"]);

/** How many entries the page has: the catalog's tables, or the list's entries. */
function sizeOf(tool: ToolName, r: R, list: string): number {
  if (kindOf(tool) === "lookup") return isRows(r["rows"]) ? r["rows"].rows.length : 0;
  const xs = Array.isArray(r[list]) ? (r[list] as unknown[]) : [];
  if (kindOf(tool) !== "catalog") return xs.length;
  return xs.reduce<number>((n, s) => n + ((s as { tables?: unknown[] }).tables?.length ?? 0), 0);
}

/** The page cut to its first `k` entries, without a next page of its own. */
function cut(tool: ToolName, r: R, list: string, k: number): R {
  const xs = Array.isArray(r[list]) ? (r[list] as R[]) : [];
  const { next_cursor: _, ...rest } = r;
  if (kindOf(tool) === "lookup" && isRows(r["rows"]))
    return { ...rest, rows: { ...r["rows"], rows: r["rows"].rows.slice(0, k) } };
  if (kindOf(tool) !== "catalog") return { ...rest, [list]: xs.slice(0, k) };
  const slots: R[] = [];
  let left = k;
  for (const s of xs) {
    if (left <= 0) break;
    const tables = Array.isArray(s["tables"]) ? (s["tables"] as unknown[]) : [];
    slots.push({ ...s, tables: tables.slice(0, left) });
    left -= tables.length;
  }
  return { ...rest, [list]: slots };
}

const UTF8 = new TextEncoder();
/** The size the budget counts: a text's UTF-8 bytes (05 §3). */
export const sizeOfText = (text: string): number => UTF8.encode(text).length;

const fits = (tool: ToolName, r: R, budget: number) => sizeOfText(renderResult(tool, r)) <= budget;

/** A read result within the budget: its text. */
const within = (tool: ToolName, r: R, budget: number) => fits(tool, r, budget);

/** The lists a receipt may cut, and the objects whose lists it may cut (05 §3). */
const LISTS = ["derived", "superseded", "warnings"] as const;
const NESTED = ["affected_reads", "premise_affected"] as const;
/** What a cut list keeps of its first entries. */
const KEPT = 3;

/** A write receipt shortened, step by step, until its text fits; it says what it lost. */
function shortenWrite(w: R, fitsAs: (w: R) => boolean): R {
  const omitted = new Set<string>(Array.isArray(w["omitted"]) ? (w["omitted"] as string[]) : []);
  const done = (x: R): R => ({ ...x, omitted: [...omitted] });
  // 1. Each op keeps its target, intent and new ver; its fields' results go.
  let out: R = {
    ...w,
    ops: Array.isArray(w["ops"]) ? (w["ops"] as R[]).map(({ fields: _, ...op }) => op) : w["ops"],
  };
  omitted.add("field_results");
  if (fitsAs(done(out))) return done(out);
  // 2. The later entries of its lists, and of the lists in its objects.
  for (const list of LISTS) {
    const xs = out[list];
    if (Array.isArray(xs) && xs.length > KEPT) {
      out = { ...out, [list]: xs.slice(0, KEPT) };
    }
  }
  for (const key of NESTED) {
    const o = out[key];
    if (typeof o !== "object" || o === null || Array.isArray(o)) continue;
    const kept: R = Object.fromEntries(
      Object.entries(o as R).map(([k, v]) => {
        if (Array.isArray(v) && v.length > KEPT) return [k, v.slice(0, KEPT)];
        return [k, v];
      }),
    );
    out = { ...out, [key]: kept };
  }
  // From here on something is cut: a list here, or the ops below.
  omitted.add("lists");
  if (fitsAs(done(out))) return done(out);
  // 3. The first ops only, as many as fit, the rest counted.
  const ops = Array.isArray(out["ops"]) ? (out["ops"] as R[]) : [];
  let lo = 0;
  let hi = ops.length;
  const withOps = (k: number): R =>
    done({ ...out, ops: ops.slice(0, k), ops_omitted: ops.length - k });
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fitsAs(withOps(mid))) lo = mid;
    else hi = mid - 1;
  }
  if (fitsAs(withOps(lo))) return withOps(lo);
  // 4. The operation number, whether it was a replay or its original deleted, the counts, and
  // the first of its items that fit: that it was shortened, and nothing it did not see.
  const pending = Array.isArray(out["pending"]) ? (out["pending"] as unknown[]) : [];
  const least = (k: number): R =>
    done({
      status: out["status"],
      sv: out["sv"],
      ...(out["seq"] !== undefined ? { seq: out["seq"] } : {}),
      ...(out["replayed"] !== undefined ? { replayed: out["replayed"] } : {}),
      ...(out["original_deleted"] !== undefined
        ? { original_deleted: out["original_deleted"] }
        : {}),
      ops: [],
      ops_omitted: ops.length,
      pending: pending.slice(0, k),
      pending_omitted: pending.length - k,
    });
  let a = 0;
  let b = pending.length;
  while (a < b) {
    const mid = Math.ceil((a + b) / 2);
    if (fitsAs(least(mid))) a = mid;
    else b = mid - 1;
  }
  return least(a);
}

/** The receipt shortened to fit (05 §3): a write's, or the write in a resolve's. */
function shorten(tool: ToolName, r: R, budget: number): R {
  if (kindOf(tool) === "resolve") {
    const w = r["write"];
    const { warnings: _, ...head } = r;
    if (typeof w !== "object" || w === null) return head;
    return {
      ...head,
      write: shortenWrite(w as R, (x) => fits(tool, { ...head, write: x }, budget)),
    };
  }
  return shortenWrite(r, (x) => fits(tool, x, budget));
}

/** How a read over the budget can ask for less (04-contract-types §9 `narrow_by`), by tool and case. */
function narrowBy(tool: ToolName, r: R, page: boolean): string[] {
  switch (kindOf(tool)) {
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

const isObj = (x: unknown): x is R => typeof x === "object" && x !== null && !Array.isArray(x);

/**
 * An Artifact read with an evaluation over the budget (05 §6 `artifact_get`): its queries' rows
 * cut, the longest first, one row at a time from its end, until the text fits; each so cut says
 * how many it shows of how many (`budget_cut`). The rest of it is never cut: when it does not fit
 * with no row of any query, the read is too large.
 */
function shortenGet(tool: ToolName, r: R, budget: number): R {
  const e = r["evaluation"];
  if (!isObj(e) || !isObj(e["queries"])) throw tooLarge(tool, r, false);
  const queries = Object.entries(e["queries"] as R).map(([k, q]) => {
    const rows = isObj(q) && Array.isArray(q["rows"]) ? (q["rows"] as unknown[]) : undefined;
    return { k, q, rows, keep: rows?.length ?? 0 };
  });
  const build = (): R => ({
    ...r,
    evaluation: {
      ...e,
      queries: Object.fromEntries(
        queries.map(({ k, q, rows, keep }) =>
          rows === undefined || keep === rows.length
            ? [k, q]
            : [
                k,
                {
                  ...(q as R),
                  rows: rows.slice(0, keep),
                  budget_cut: { shown: keep, total: rows.length },
                },
              ],
        ),
      ),
    },
  });
  // The query with the most rows kept is cut first, to the most of its first rows that fit with
  // the others as they are (05 §3: "the first rows that fit"); none fit, it keeps none, and the
  // next is cut.
  for (;;) {
    if (within(tool, build(), budget)) return build();
    const longest = queries.reduce<(typeof queries)[number] | undefined>(
      (m, x) => (x.keep > (m?.keep ?? 0) ? x : m),
      undefined,
    );
    if (longest === undefined) throw tooLarge(tool, r, false);
    let lo = 0;
    let hi = longest.keep - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      longest.keep = mid;
      if (within(tool, build(), budget)) lo = mid;
      else hi = mid - 1;
    }
    longest.keep = lo;
  }
}

/** A deletion preview (04-contract-types `DeletionPreviewResult`): its handle and totals. */
const isPreview = (r: R) => typeof r["confirm"] === "string" && typeof r["totals"] === "object";

const tooLarge = (tool: ToolName, r: R, page: boolean) => {
  const narrow = narrowBy(tool, r, page);
  return new ContractError("too_large", "the result is larger than a result may be", {
    reason: "result_budget",
    narrow_by: narrow,
    // An Artifact with nothing to leave out: read whole through the CLI or HTTP (05 §3).
    ...(narrow.length === 0 && kindOf(tool) === "artifact_get" ? { read_whole: "artifact" } : {}),
  } as never);
};

/** A result as plain JSON: what is measured and written is what JSON would give. */
export const plain = (r: unknown): R => JSON.parse(JSON.stringify(r)) as R;

/** The text of `r` with one more line's room kept, should it be cut: does it fit? */
const fitsCut = (tool: ToolName, r: R, budget: number) => within(tool, r, budget - HANDLE_ROOM);

/**
 * The budget of one call: `fit` for the operation, measuring its result as the contract gives it
 * and saying how many entries to keep (undefined: all; a result that does not fit and is no
 * page, or of which no entry fits, is too large); `finish` for the result given back, which
 * marks a page cut as truncated and shortens a receipt.
 */
/** The tools whose results are receipts: never refused for their size, shortened (05 §3). */
const RECEIPTS: ReadonlySet<ResultKind> = new Set(["write", "resolve", "schema_draft", "delete"]);

/**
 * The lists of a deletion receipt, each cut to its first entries (05 §3). Not `now_awaiting`: its
 * entries carry the items the deletion generated, which a receipt always gives.
 */
const DELETE_LISTS = [
  "now_effective",
  "now_removes_others",
  "superseded",
  "dangling_refs",
  "orphaned_sources",
  "warnings",
] as const;

/**
 * A deletion's receipt shortened (05 §3; 04-contract-types `DeleteResult.omitted`): each row keeps
 * its target, its result and its new ver; then the lists keep their first entries, the largest
 * cut first and only until the text fits; then the rows are the first that fit, the rest counted.
 * The deletion, its operation number, its totals and the items it generated (`now_awaiting`)
 * always stay.
 */
function shortenDelete(r: R, budget: number): R {
  const ok = (x: R) => fits("deletion_apply", x, budget);
  const omitted = new Set<string>(Array.isArray(r["omitted"]) ? (r["omitted"] as string[]) : []);
  // Marked before it is measured, so that the text measured is the text sent.
  const done = (x: R): R => {
    const out = { ...x, omitted: [...omitted] };
    SHORTENED.add(out);
    return out;
  };
  const rows = Array.isArray(r["rows"]) ? (r["rows"] as R[]) : [];
  let out: R = {
    ...r,
    rows: rows.map((x) => ({
      target: x["target"],
      ...(x["result"] !== undefined ? { result: x["result"] } : {}),
      ...(x["ver"] !== undefined ? { ver: x["ver"] } : {}),
    })),
  };
  omitted.add("rows");
  if (ok(done(out))) return done(out);
  // The lists one at a time, the largest text first, until the receipt fits.
  const size = (x: unknown) => JSON.stringify(x ?? null).length;
  const cuts: { size: number; cut: (x: R) => R }[] = [];
  for (const list of DELETE_LISTS) {
    const xs = out[list];
    if (!Array.isArray(xs) || xs.length <= KEPT) continue;
    cuts.push({
      size: size(xs),
      cut: (x) => ({
        ...x,
        [list]: xs.slice(0, KEPT),
        [`${list}_total`]: typeof x[`${list}_total`] === "number" ? x[`${list}_total`] : xs.length,
      }),
    });
  }
  const pa = out["premise_affected"];
  if (typeof pa === "object" && pa !== null && !Array.isArray(pa)) {
    const p = pa as R;
    if (Array.isArray(p["rows"]) && p["rows"].length > KEPT) {
      const kept = p["rows"].slice(0, KEPT);
      cuts.push({
        size: size(p["rows"]),
        cut: (x) => {
          omitted.add("premise_affected");
          return { ...x, premise_affected: { ...p, rows: kept } };
        },
      });
    }
  }
  for (const { cut } of cuts.sort((a, b) => b.size - a.size)) {
    out = cut(out);
    omitted.add("lists");
    if (ok(done(out))) return done(out);
  }
  const kept = out["rows"] as R[];
  let lo = 0;
  let hi = kept.length;
  const withRows = (k: number): R => done({ ...out, rows: kept.slice(0, k) });
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ok(withRows(mid))) lo = mid;
    else hi = mid - 1;
  }
  return withRows(lo);
}

/**
 * A schema draft's receipt shortened (05 §3): its changes go first, then the lists that grow with
 * the slot (the boards it affects, the derived tables that change, its warnings), then the
 * document with its IDs filled in; the slot, its version, the version it was written on and the
 * draft stay. Its text within `budget`.
 */
function shortenDraft(r: R, budget: number): R {
  const ok = (x: R) => fits("slot_create", x, budget);
  const omitted = new Set<string>(Array.isArray(r["omitted"]) ? (r["omitted"] as string[]) : []);
  const done = (x: R): R => ({ ...x, omitted: [...omitted] });
  let out: R = { ...r, changes: [] };
  omitted.add("changes");
  if (ok(done(out))) return done(out);
  const cuts: Array<[string, (x: R) => R]> = [
    ["affected_artifacts", ({ affected_artifacts: _, ...x }) => x],
    ["derived_changed", (x) => ({ ...x, impact: { ...(x["impact"] as R), derived_changed: [] } })],
    ["warnings", (x) => ({ ...x, warnings: [] })],
  ];
  for (const [name, cut] of cuts) {
    const had =
      name === "derived_changed"
        ? (out["impact"] as R | undefined)?.["derived_changed"]
        : out[name];
    if (!Array.isArray(had) || had.length === 0) continue;
    out = cut(out);
    omitted.add(name);
    if (ok(done(out))) return done(out);
  }
  // The version it was written on stays for the receipt's head (render.ts `schemaChange`).
  const { document: doc, ...rest } = out;
  const base = (doc as R | undefined)?.["base_version"];
  out = base !== undefined ? { ...rest, base_version: base } : rest;
  omitted.add("document");
  return done(out);
}

export function budgetFor(tool: ToolName, budget: number, operation?: Operation) {
  let cutAt: { readonly shown: number; readonly total: number } | undefined;
  const fit = (raw: unknown): number | undefined => {
    const result = plain(raw);
    // A receipt is never refused for its size: finish shortens it.
    if (RECEIPTS.has(kindOf(tool))) return undefined;
    if (within(tool, result, budget)) return undefined;
    const list = listOf(tool, result);
    if (list === undefined) throw tooLarge(tool, result, false);
    const n = sizeOf(tool, result, list);
    const total = typeof result["total"] === "number" ? result["total"] : n;
    // The most entries whose text, cut there, fits with room for the line giving the next
    // page's handle (the cut page has one).
    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (
        fitsCut(tool, { ...cut(tool, result, list, mid), truncated: { shown: mid, total } }, budget)
      )
        lo = mid;
      else hi = mid - 1;
    }
    if (lo === 0) throw tooLarge(tool, result, true);
    const keep = Math.min(lo, n - 1);
    if (keep < 1) throw tooLarge(tool, result, true);
    cutAt = { shown: keep, total };
    return keep;
  };
  const finish = (result: R): R => {
    // A preview records nothing, and has no page in this version: over the budget, fewer sources.
    if (operation === "deletion_preview") {
      if (within(tool, result, budget)) return result;
      throw tooLarge(tool, result, false);
    }
    if (kindOf(tool) === "delete") {
      return within(tool, result, budget) ? result : shortenDelete(result, budget);
    }
    if (kindOf(tool) === "schema_draft") {
      return within(tool, result, budget) ? result : shortenDraft(result, budget);
    }
    if (kindOf(tool) === "write" || kindOf(tool) === "resolve") {
      return fits(tool, result, budget) ? result : shorten(tool, result, budget);
    }
    // The Artifact operations take no `fit`: what they give is measured here (05 §3, §6). A
    // receipt is short (no Spec, no rows) and never refused; a read that is no page of a
    // contract list is too large, or has its evaluation's rows cut.
    if (kindOf(tool) === "artifact_write" || kindOf(tool) === "artifact_delete") return result;
    if (kindOf(tool) === "artifact_get") {
      return within(tool, result, budget) ? result : shortenGet(tool, result, budget);
    }
    if (kindOf(tool) === "artifact_list" || kindOf(tool) === "artifact_catalog") {
      if (within(tool, result, budget)) return result;
      throw tooLarge(tool, result, false);
    }
    if (cutAt === undefined) return result;
    // Shown of the page's own total: the first computation's numbers are not this result's.
    const list = listOf(tool, result);
    const shown = list === undefined ? cutAt.shown : sizeOf(tool, result, list);
    const total = typeof result["total"] === "number" ? result["total"] : undefined;
    const out = { ...result, truncated: total !== undefined ? { shown, total } : { shown } };
    // Computed in the same read as it was measured, with room kept: it fits. Should it not, the
    // read is already recorded, so this is the adapter's fault, reported as such (an internal
    // error, with a warning that holds no data), not a refusal of the caller's.
    if (!within(tool, out, budget)) throw new Error("a page kept to fit did not fit");
    return out;
  };
  return { fit, finish };
}
