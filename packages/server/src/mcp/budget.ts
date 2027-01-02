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
//     first, then the document with its IDs filled in, then the titles of the boards it affects,
//     then the boards past those that fit, counted. Each says what it lost in `omitted`.

import { ContractError, type Operation } from "@fluxvita/saveslot-service";
import { RESULT_KIND, type ResultKind, type ToolName } from "./names.ts";
import { narrowBy } from "./narrow.ts";
import { type RenderFor, renderResult } from "./render.ts";
import { CUT_LENGTHS, SHORTENED } from "./result-budget.ts";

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
  // The Artifacts (05 §2: `limit` withheld, a page is what the budget lets it show).
  if (kindOf(tool) === "artifact_list") return "artifacts";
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

/**
 * Whether the text of `r` fits: measured as it is written for `who`, whose text depends on it (a
 * local Artifact's `saveslot open /artifacts/{id}`, 13-web-viewer/01-origins §2).
 */
const fits = (tool: ToolName, r: R, budget: number, who?: RenderFor) =>
  sizeOfText(renderResult(tool, r, undefined, who)) <= budget;

/** A read result within the budget: its text. */
const within = (tool: ToolName, r: R, budget: number, who?: RenderFor) =>
  fits(tool, r, budget, who);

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
      // Its link is never left out (05 §6 «The link in a receipt»).
      ...(out["link"] !== undefined ? { link: out["link"] } : {}),
      ...(out["path"] !== undefined ? { path: out["path"] } : {}),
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
    if (isObj(head["cancelled"])) return shortenCancel(tool, head, budget);
    if (typeof w !== "object" || w === null) return head;
    return {
      ...head,
      write: shortenWrite(w as R, (x) => fits(tool, { ...head, write: x }, budget)),
    };
  }
  return shortenWrite(r, (x) => fits(tool, x, budget));
}

const isObj = (x: unknown): x is R => typeof x === "object" && x !== null && !Array.isArray(x);

/** The lists of a deletion's `cancel` (04-contract-types `ResolveResult.cancelled`). */
const CANCEL_LISTS = [
  "rows",
  "reverted",
  "restored",
  "kept_superseded",
  "kept_effective",
  "rejudged",
  "derived",
] as const;

/**
 * A deletion's `cancel` receipt shortened (05 §3; `omitted: "lists"`, #1142): its lists keep their
 * first entries, the largest cut first, only until the text fits; then the premise rows the same
 * (their `count` stays whole). Each list cut keeps its length before the cut (`CUT_LENGTHS`). The
 * item, the decision and its version always stay.
 */
function shortenCancel(tool: ToolName, r: R, budget: number): R {
  const ok = (x: R) => fits(tool, x, budget);
  const omitted = new Set<string>(Array.isArray(r["omitted"]) ? (r["omitted"] as string[]) : []);
  // Each list cut keeps its length before the cut, for the text to count what it leaves out.
  const before: Record<string, number> = {};
  // Marked before it is measured, so that the text measured is the text sent.
  const done = (c: R): R => {
    const out = { ...r, cancelled: c, omitted: [...omitted] };
    SHORTENED.add(out);
    CUT_LENGTHS.set(out, { ...before });
    return out;
  };
  let c = r["cancelled"] as R;
  const size = (x: unknown) => JSON.stringify(x ?? null).length;
  const lists = CANCEL_LISTS.filter((k) => Array.isArray(c[k]) && (c[k] as unknown[]).length > KEPT)
    .map((k) => ({ k, size: size(c[k]) }))
    .sort((a, b) => b.size - a.size);
  for (const { k } of lists) {
    before[k] = (c[k] as unknown[]).length;
    c = { ...c, [k]: (c[k] as unknown[]).slice(0, KEPT) };
    omitted.add("lists");
    if (ok(done(c))) return done(c);
  }
  const pa = c["premise_affected"];
  if (isObj(pa) && Array.isArray(pa["rows"]) && pa["rows"].length > KEPT) {
    c = { ...c, premise_affected: { ...pa, rows: pa["rows"].slice(0, KEPT) } };
    omitted.add("lists");
  }
  return done(c);
}

/**
 * An Artifact read with an evaluation over the budget (05 §6 `artifact_get`): its queries' rows
 * cut, the largest first (by the bytes of the rows it keeps, not their number: a few long rows
 * may outweigh many short ones), to the most of its first rows that fit; each so cut says how
 * many it shows of how many (`budget_cut`). The rest of it is never cut here (its revisions are
 * the page, kept by `fit`): when it does not fit with no row of any query, the read is too large.
 */
function shortenGet(tool: ToolName, r: R, budget: number, who?: RenderFor): R {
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
  // The query whose kept rows are the largest is cut first, to the most of its first rows that
  // fit with the others as they are (05 §3: "the first rows that fit"); none fit, it keeps none,
  // and the next is cut.
  const bytesOf = (x: (typeof queries)[number]) =>
    x.keep === 0 ? 0 : sizeOfText(JSON.stringify(x.rows?.slice(0, x.keep) ?? []));
  for (;;) {
    if (within(tool, build(), budget, who)) return build();
    const longest = queries.reduce<(typeof queries)[number] | undefined>(
      (m, x) => (bytesOf(x) > (m === undefined ? 0 : bytesOf(m)) ? x : m),
      undefined,
    );
    if (longest === undefined) throw tooLarge(tool, r, false);
    let lo = 0;
    let hi = longest.keep - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      longest.keep = mid;
      if (within(tool, build(), budget, who)) lo = mid;
      else hi = mid - 1;
    }
    longest.keep = lo;
  }
}

/**
 * How many of an Artifact read's revisions (05 §6 `artifact_get`: its page, by `cursor`) fit
 * with the rest as it is, room kept for the line giving the next page's handle: the most that
 * do, at least the first; undefined, all. With an evaluation, what does not fit with one
 * revision is then cut from its queries' rows (`shortenGet`): the rows asked for weigh more than
 * the earlier revisions, which the next page gives.
 */
function revisionsKept(tool: ToolName, r: R, budget: number, who?: RenderFor): number | undefined {
  const revisions = Array.isArray(r["revisions"]) ? (r["revisions"] as unknown[]) : [];
  const n = revisions.length;
  const ok = (k: number) => fitsCut(tool, { ...r, revisions: revisions.slice(0, k) }, budget, who);
  let lo = 1;
  let hi = n;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ok(mid)) lo = mid;
    else hi = mid - 1;
  }
  if (lo >= n) return undefined;
  // Without an evaluation there are no rows to cut: one revision that does not fit is too large.
  if (lo === 1 && !ok(1) && !isObj(r["evaluation"])) throw tooLarge(tool, r, true);
  return lo;
}

/** A deletion preview (04-contract-types `DeletionPreviewResult`): its handle and totals. */
const tooLarge = (tool: ToolName, r: R, page: boolean, who?: RenderFor) => {
  // A page of which not even the first entry fits: a smaller limit gives no smaller page (it takes
  // at least one), so it is not named (05 §3).
  const narrow = narrowBy(kindOf(tool), r, page).filter((n) => !(page && n === "limit"));
  return new ContractError("too_large", "the result is larger than a result may be", {
    reason: "result_budget",
    narrow_by: narrow,
    ...(narrow.length === 0 ? readWhole(tool, r, who) : {}),
  } as never);
};

/**
 * Where a result with nothing to leave out is read whole, through the CLI or HTTP (05 §3): an
 * Artifact; a slot's document, one item's detail and one source, which take no parameter that
 * narrows them, by what to read (`whole_of`: the slot's name, the item's or the source's ID).
 * A slot's document, for a credential that can submit a draft, also gives it without its `tables`
 * (`whole_head`): on that one a table is added with slot_change, the tables not listed staying as
 * they are (05 §3 «Result budget»).
 */
function readWhole(tool: ToolName, r: R, who?: RenderFor): R {
  if (kindOf(tool) === "artifact_get") return { read_whole: "artifact" };
  const of = (kind: string, id: unknown) =>
    typeof id === "string" && id !== "" ? { read_whole: kind, whole_of: id } : {};
  // With `draft`, the document that draft would make: over HTTP only, no command reads it; its
  // path takes the slot in the query (05 §11), so the slot's name goes with it.
  if (tool === "slot_definition" && typeof r["draft"] === "string" && typeof r["slot"] === "string")
    return { ...of("draft", r["draft"]), whole_slot: r["slot"] };
  if (tool === "slot_definition") {
    const doc = r["document"];
    if (who?.schema !== true || !isObj(doc)) return of("slot", r["slot"]);
    const { tables: _, ...head } = doc;
    return { ...of("slot", r["slot"]), whole_head: head };
  }
  if (tool === "pending_show") return of("item", r["id"]);
  if (tool === "source_get") return of("source", r["id"]);
  // A history read of which one entry alone is past the budget: the same read, on the command line
  // or over HTTP (05 §3), by its action.
  if (tool === "history_show") return { read_whole: "history", whole_of: "show" };
  if (tool === "history_as_of") return { read_whole: "history", whole_of: "as-of" };
  if (tool === "history_changes") return { read_whole: "history", whole_of: "changes" };
  return {};
}

/** A result as plain JSON: what is measured and written is what JSON would give. */
export const plain = (r: unknown): R => JSON.parse(JSON.stringify(r)) as R;

/**
 * The text of `r` with room kept for the next page's handle, should it be cut: does it fit? Not
 * for record_sql, which gives no handle over MCP (its `cursor` is withheld, 05 §6).
 */
const fitsCut = (tool: ToolName, r: R, budget: number, who?: RenderFor) =>
  within(tool, r, kindOf(tool) === "sql" ? budget : budget - HANDLE_ROOM, who);

/**
 * The budget of one call: `fit` for the operation, measuring its result as the contract gives it
 * and saying how many entries to keep (undefined: all; a result that does not fit and is no
 * page, or of which no entry fits, is too large); `finish` for the result given back, which
 * marks a page cut as truncated and shortens a receipt.
 */
/** The tools whose results are receipts: never refused for their size, shortened (05 §3). */
const RECEIPTS: ReadonlySet<ResultKind> = new Set(["write", "resolve", "schema_draft", "delete"]);

/**
 * The lists of a deletion receipt, each cut to its first entries (05 §3), with what `omitted` then
 * says (04-contract-types `DeleteResult.omitted`: `derived` for the derived values, `lists` for
 * the others). Each keeps its count in the `_total` the contract gives it; `warnings` has none. Not `now_awaiting`: its
 * entries carry the items the deletion generated, which a receipt always gives. Nor
 * `now_overridden`, `group_keys_cleared`, `affected_artifacts` and `not_deleted`: the contract gives them no limit
 * and no total, so a receipt keeps them whole and never names fewer than there are.
 */
const DELETE_LISTS = [
  ["now_effective", "lists"],
  ["now_removes_others", "lists"],
  ["now_shorter", "lists"],
  ["history_erased", "lists"],
  ["superseded", "lists"],
  ["dangling_refs", "lists"],
  ["orphaned_sources", "lists"],
  ["derived", "derived"],
  ["warnings", "lists"],
] as const;

/** The lists the contract gives a `_total` (04-contract-types `DeleteResult`); `warnings` has none. */
const DELETE_TOTALS: ReadonlySet<string> = new Set(
  DELETE_LISTS.map(([l]) => l).filter((l) => l !== "warnings"),
);

/**
 * A deletion's receipt shortened (05 §3; 04-contract-types `DeleteResult.omitted`): each row keeps
 * its target, its result (with `absent_before`) and its new ver; then the lists keep their first entries, the largest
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
      ...(x["absent_before"] === true ? { absent_before: true } : {}),
      ...(x["ver_unknown"] === true ? { ver_unknown: true } : {}),
      ...(x["ver"] !== undefined ? { ver: x["ver"] } : {}),
    })),
  };
  omitted.add("rows");
  if (ok(done(out))) return done(out);
  // The lists one at a time, the largest text first, until the receipt fits.
  const size = (x: unknown) => JSON.stringify(x ?? null).length;
  const cuts: { size: number; cut: (x: R) => R }[] = [];
  for (const [list, said] of DELETE_LISTS) {
    const xs = out[list];
    if (!Array.isArray(xs) || xs.length <= KEPT) continue;
    cuts.push({
      size: size(xs),
      cut: (x) => {
        omitted.add(said);
        const cut = { ...x, [list]: xs.slice(0, KEPT) };
        if (!DELETE_TOTALS.has(list)) return cut;
        return {
          ...cut,
          [`${list}_total`]:
            typeof x[`${list}_total`] === "number" ? x[`${list}_total`] : xs.length,
        };
      },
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
 * A schema draft's receipt shortened (05 §3): its changes go first, then the document with its IDs
 * filled in, then the titles of the boards it affects (their IDs stay), then the IDs past the
 * first that fit, counted in `artifacts_omitted`. The slot, its version, the version it was
 * written on and the draft stay, and so do the derived tables that change and its warnings: at
 * most one each per table, they fit within the budget (a test holds the worst case). Measured as
 * it is written for `who`, whose text on the boards depends on it.
 */
function shortenDraft(tool: ToolName, r: R, budget: number, who?: RenderFor): R {
  const ok = (x: R) => fits(tool, x, budget, who);
  const omitted = new Set<string>(Array.isArray(r["omitted"]) ? (r["omitted"] as string[]) : []);
  const done = (x: R): R => ({ ...x, omitted: [...omitted] });
  let out: R = { ...r, changes: [] };
  omitted.add("changes");
  if (ok(done(out))) return done(out);
  // The version it was written on stays for the receipt's head (render.ts `schemaChange`).
  const { document: doc, ...rest } = out;
  const base = (doc as R | undefined)?.["base_version"];
  out = base !== undefined ? { ...rest, base_version: base } : rest;
  omitted.add("document");
  if (ok(done(out))) return done(out);
  const boards = Array.isArray(out["affected_artifacts"]) ? (out["affected_artifacts"] as R[]) : [];
  if (boards.length === 0) return done(out);
  // An ID is what the caller acts on (`artifact_get`); the titles go first.
  const ids = boards.map(({ title: _, ...a }) => a);
  out = { ...out, affected_artifacts: ids };
  omitted.add("affected_artifacts");
  if (ok(done(out))) return done(out);
  const withFirst = (k: number): R =>
    done({ ...out, affected_artifacts: ids.slice(0, k), artifacts_omitted: ids.length - k });
  let lo = 0;
  let hi = ids.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ok(withFirst(mid))) lo = mid;
    else hi = mid - 1;
  }
  return withFirst(lo);
}

/**
 * The channels of linked tables shortened (05 §3): the service takes no `fit` for them, and
 * neither tool takes a parameter that asks for less, so `too_large` would leave nothing to do.
 * A channel's tables keep, each, the link, target, time field and structure version a draft
 * copies: its fields' details go first (descriptions, aliases, values), then its fields, then the
 * tables past those that fit, counted. The list of channels leaves out each one's tables (which
 * `channel_tables` gives), then the channels past those that fit, counted.
 */
function shortenChannels(r: R, budget: number, who?: RenderFor): R {
  const ok = (x: R) => within("channel_tables", x, budget, who);
  const omitted: string[] = [];
  const done = (x: R): R => ({ ...x, omitted: [...omitted] });
  const key = Array.isArray(r["tables"]) ? "tables" : "channels";
  let out: R = r;
  const cuts: Array<[string, (x: R) => R]> =
    key === "tables"
      ? [
          [
            "field_details",
            (x) => ({
              ...x,
              tables: (x["tables"] as R[]).map((t) => ({
                ...t,
                fields: (Array.isArray(t["fields"]) ? (t["fields"] as R[]) : []).map(
                  ({ description: _d, aliases: _a, values: _v, ...f }) => f,
                ),
              })),
            }),
          ],
          [
            "fields",
            (x) => ({ ...x, tables: (x["tables"] as R[]).map(({ fields: _, ...t }) => t) }),
          ],
        ]
      : [
          [
            "tables",
            (x) => ({ ...x, channels: (x["channels"] as R[]).map(({ tables: _, ...c }) => c) }),
          ],
        ];
  for (const [name, cut] of cuts) {
    out = cut(out);
    omitted.push(name);
    if (ok(done(out))) return done(out);
  }
  const kept = out[key] as R[];
  let lo = 0;
  let hi = kept.length;
  const withFirst = (k: number): R =>
    done({ ...out, [key]: kept.slice(0, k), truncated: { shown: k, total: kept.length } });
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ok(withFirst(mid))) lo = mid;
    else hi = mid - 1;
  }
  return withFirst(lo);
}

export function budgetFor(tool: ToolName, budget: number, operation?: Operation, who?: RenderFor) {
  let cutAt: { readonly shown: number; readonly total: number } | undefined;
  const fit = (raw: unknown): number | undefined => {
    const result = plain(raw);
    // A receipt is never refused for its size: finish shortens it.
    if (RECEIPTS.has(kindOf(tool))) return undefined;
    if (within(tool, result, budget, who)) return undefined;
    if (kindOf(tool) === "artifact_get") return revisionsKept(tool, result, budget, who);
    const list = listOf(tool, result);
    if (list === undefined) throw tooLarge(tool, result, false, who);
    const n = sizeOf(tool, result, list);
    const total = typeof result["total"] === "number" ? result["total"] : n;
    // The most entries whose text, cut there, fits with room for the line giving the next
    // page's handle (the cut page has one).
    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (
        fitsCut(
          tool,
          { ...cut(tool, result, list, mid), truncated: { shown: mid, total } },
          budget,
          who,
        )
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
      return within(tool, result, budget, who) ? result : shortenDraft(tool, result, budget, who);
    }
    if (kindOf(tool) === "write" || kindOf(tool) === "resolve") {
      return fits(tool, result, budget) ? result : shorten(tool, result, budget);
    }
    // An Artifact receipt is short and never refused: no Spec and no rows, only the summary (a
    // title of at most 60 characters) and a warning for at most each of a Spec's 8 queries and 24
    // blocks (12-artifacts/01-spec-format), well within the budget.
    if (kindOf(tool) === "artifact_write" || kindOf(tool) === "artifact_delete") return result;
    // An Artifact read: its revisions kept by `fit` (the page), then its evaluation's rows cut.
    if (kindOf(tool) === "artifact_get") {
      return within(tool, result, budget, who) ? result : shortenGet(tool, result, budget, who);
    }
    // The block catalog is no page: one kind of block at a time is the way to read less.
    if (kindOf(tool) === "artifact_catalog") {
      if (within(tool, result, budget, who)) return result;
      throw tooLarge(tool, result, false);
    }
    if (kindOf(tool) === "channels") {
      return within(tool, result, budget, who) ? result : shortenChannels(result, budget, who);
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
    if (!within(tool, out, budget, who)) throw new Error("a page kept to fit did not fit");
    return out;
  };
  return { fit, finish };
}
