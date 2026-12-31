// How blocks, columns, and parameters are named where an owner reviews what sharing exposes
// (docs/spec/13-web-viewer/05-browsing.md «Sharing one's own Artifact»).

import type { ArtifactEvaluation, ShareGives } from "@fluxvita/saveslot-contract";
import type { ViewerLocale } from "./i18n.ts";
import { pickDisplayName } from "./labels.ts";

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);

const TEMPLATE_REF = /\{\{([a-z][a-z0-9_]*)\.([a-zA-Z0-9_]+)\}\}/g;

function templateCols(body: string): Array<{ query: string; column: string }> {
  const out: Array<{ query: string; column: string }> = [];
  for (const m of body.matchAll(TEMPLATE_REF)) {
    const query = m[1];
    const column = m[2];
    if (query !== undefined && column !== undefined) out.push({ query, column });
  }
  return out;
}

/**
 * The titles of the blocks that use `query`, as its own, in their text or as what they are based on:
 * what a person knows it by on the page. One without a title is not in it.
 */
export function titlesOf(query: string, blocks: readonly unknown[]): string[] {
  const shown = blocks.filter(
    (b): b is Obj => isObj(b) && b["hidden"] !== true && str(b["title"]) !== undefined,
  );
  const named = shown.filter(
    ({ query: own, based_on, body }) =>
      own === query ||
      (Array.isArray(based_on) && based_on.includes(query)) ||
      (typeof body === "string" && body.includes(`{{${query}.`)),
  );
  return [...new Set(named.map((b) => b["title"] as string))];
}

/** One entry in the block-first "What they will see" list. */
export interface SharedBlockSummary {
  readonly key: string;
  /** Block title, or a localized block-type label when untitled, or the query name as fallback. */
  readonly title: string;
  /** True when `title` fell back to a generic block type name rather than an authored title. */
  readonly untitled?: true;
  /** True when no visible block matched this query (e.g. Spec changed since load). */
  readonly fallbackQuery?: true;
  /** Human-readable display labels as shown on the page (deduplicated, in page order). */
  readonly labels: readonly string[];
}

export interface SharedRawQuery {
  readonly query: string;
  readonly blockTitles: readonly string[];
  readonly columns: readonly string[];
}

export interface SharedGivesView {
  readonly blocks: readonly SharedBlockSummary[];
  readonly rawQueries: readonly SharedRawQuery[];
}

interface BoundColSpec {
  readonly query: string;
  readonly column: string;
  /** Explicit label written on the block (e.g. table column header, stat item label). */
  readonly label?: string | undefined;
  /** Visual-only modifier (e.g. tone, highlight, polarity): shown in real names, not as a label. */
  readonly modifier?: true;
}

/** Extracts the columns a visible block reads, along with any block-level display labels. */
function blockCols(b: Obj): BoundColSpec[] {
  const type = str(b["type"]);
  const query = str(b["query"]);
  const out: BoundColSpec[] = [];
  const push = (column: string | undefined, label?: string, modifier?: true) => {
    if (query === undefined || column === undefined) return;
    out.push({ query, column, label, ...(modifier ? { modifier } : {}) });
  };

  switch (type) {
    case "hero": {
      if (isObj(b["value"])) push(str(b["value"]["column"]), str(b["value"]["label"]));
      break;
    }
    case "stats": {
      if (Array.isArray(b["items"])) {
        for (const item of b["items"]) {
          if (!isObj(item)) continue;
          const lbl = str(item["label"]);
          push(str(item["column"]), lbl);
          push(str(item["target_column"]), undefined, true);
          push(str(item["delta_column"]), undefined, true);
          push(str(item["context_column"]), undefined, true);
        }
      }
      break;
    }
    case "chart": {
      push(str(b["x"]));
      if (Array.isArray(b["y"])) {
        for (const y of b["y"]) {
          if (typeof y === "string") push(y);
          else if (isObj(y)) push(str(y["column"]), str(y["label"]));
        }
      }
      push(str(b["highlight_column"]), undefined, true);
      if (isObj(b["band"])) {
        const bandLbl = str(b["band"]["label"]);
        push(str(b["band"]["from_column"]), bandLbl, bandLbl === undefined ? true : undefined);
        push(str(b["band"]["to_column"]), bandLbl, bandLbl === undefined ? true : undefined);
      }
      break;
    }
    case "table": {
      if (Array.isArray(b["columns"])) {
        for (const c of b["columns"]) {
          if (!isObj(c)) continue;
          push(str(c["column"]), str(c["label"]));
          push(str(c["tone_column"]), undefined, true);
        }
      }
      push(str(b["bar_column"]), undefined, true);
      break;
    }
    case "cards": {
      push(str(b["title_column"]));
      push(str(b["subtitle_column"]));
      if (Array.isArray(b["fields"])) {
        for (const f of b["fields"]) {
          if (isObj(f)) push(str(f["column"]), str(f["label"]));
        }
      }
      break;
    }
    case "list": {
      push(str(b["column"]));
      push(str(b["secondary_column"]));
      break;
    }
    case "timeline": {
      push(str(b["time_column"]));
      push(str(b["title_column"]));
      push(str(b["detail_column"]));
      break;
    }
    case "goals": {
      push(str(b["label_column"]));
      push(str(b["current_column"]));
      push(str(b["target_column"]));
      push(str(b["start_column"]));
      push(str(b["polarity_column"]), undefined, true);
      break;
    }
    case "calendar": {
      push(str(b["date_column"]));
      push(str(b["value_column"]));
      break;
    }
    case "board": {
      push(str(b["group_column"]));
      push(str(b["title_column"]));
      push(str(b["value_column"]));
      push(str(b["meta_column"]));
      break;
    }
    case "spans": {
      push(str(b["label_column"]));
      push(str(b["stage_column"]));
      push(str(b["start_column"]));
      push(str(b["end_column"]));
      break;
    }
    case "funnel": {
      push(str(b["stage_column"]));
      push(str(b["value_column"]));
      break;
    }
    case "text":
    case "callout":
    case "insight": {
      if (typeof b["body"] === "string") {
        for (const ref of templateCols(b["body"])) out.push(ref);
      }
      break;
    }
  }
  return out;
}

/** Looks up the schema display name for `column` in `evaluation.queries[query]`, falling back to `column`. */
function schemaColumnLabel(
  evaluation: ArtifactEvaluation | undefined,
  query: string,
  column: string,
  locale: ViewerLocale,
): string {
  const outcome = evaluation?.queries[query];
  if (outcome?.status !== "ok") return column;
  const found = outcome.columns.find((c) => c.name === column);
  return found === undefined ? column : pickDisplayName(found.label, column, locale);
}

/**
 * Turns `gives.columns` into two complementary views:
 * 1. `blocks`: one row per visible block in page order, showing its title and the display labels
 *    the page uses for its columns (never silently dropping any query/column from `gives.columns`).
 * 2. `rawQueries`: the authoritative map of every query and underlying column name from `gives.columns`,
 *    so the owner can always verify what is actually sent beyond Agent-written titles and labels.
 */
export function givesByBlock(
  gives: Pick<ShareGives, "columns">,
  blocks: readonly unknown[],
  opts: {
    readonly evaluation?: ArtifactEvaluation | undefined;
    readonly locale: ViewerLocale;
    readonly blockTypes: Readonly<Record<string, string>>;
  },
): SharedGivesView {
  const { evaluation, locale, blockTypes } = opts;
  const allowed = new Map<string, Set<string>>();
  for (const [q, cols] of Object.entries(gives.columns)) allowed.set(q, new Set(cols));

  const covered = new Map<string, Set<string>>();
  const markCovered = (query: string, column: string) => {
    let set = covered.get(query);
    if (set === undefined) {
      set = new Set();
      covered.set(query, set);
    }
    set.add(column);
  };

  const summaries: SharedBlockSummary[] = [];

  blocks.forEach((raw, idx) => {
    if (!isObj(raw) || raw["hidden"] === true) return;
    const type = str(raw["type"]);
    const id = str(raw["id"]) ?? `block_${idx}`;
    const title = str(raw["title"]);
    const specs = blockCols(raw).filter((c) => allowed.get(c.query)?.has(c.column) === true);

    // An insight block may be based_on a shared query even without {{query.col}} references in body.
    const basedOn =
      type === "insight" && Array.isArray(raw["based_on"])
        ? raw["based_on"].filter((q): q is string => typeof q === "string" && allowed.has(q))
        : [];
    if (specs.length === 0 && basedOn.length === 0) return;

    const labels: string[] = [];
    const seenLabels = new Set<string>();
    for (const c of specs) {
      markCovered(c.query, c.column);
      if (c.modifier) continue;
      const display = c.label ?? schemaColumnLabel(evaluation, c.query, c.column, locale);
      if (!seenLabels.has(display)) {
        seenLabels.add(display);
        labels.push(display);
      }
    }
    // If every bound column of this block was marked modifier-only, still surface their labels.
    if (labels.length === 0 && specs.length > 0) {
      for (const c of specs) {
        const display = c.label ?? schemaColumnLabel(evaluation, c.query, c.column, locale);
        if (!seenLabels.has(display)) {
          seenLabels.add(display);
          labels.push(display);
        }
      }
    }

    const fallbackTitle = (type !== undefined ? blockTypes[type] : undefined) ?? id;
    summaries.push({
      key: `${id}:${idx}`,
      title: title ?? fallbackTitle,
      ...(title === undefined ? { untitled: true } : {}),
      labels,
    });
  });

  // Safety net: any query/column present in `gives.columns` that no visible block claimed is still listed.
  for (const [query, cols] of Object.entries(gives.columns)) {
    const seen = covered.get(query);
    const missing = cols.filter((c) => !seen?.has(c));
    if (missing.length === 0) continue;
    const titles = titlesOf(query, blocks);
    summaries.push({
      key: `query:${query}`,
      title: titles.length > 0 ? titles.join(", ") : query,
      ...(titles.length === 0 ? { fallbackQuery: true } : {}),
      labels: missing.map((c) => schemaColumnLabel(evaluation, query, c, locale)),
    });
  }

  const rawQueries: SharedRawQuery[] = Object.entries(gives.columns).map(([query, columns]) => ({
    query,
    blockTitles: titlesOf(query, blocks),
    columns,
  }));

  return { blocks: summaries, rawQueries };
}

/** Resolves each parameter name in `gives.params` to its Spec label when declared. */
export function paramLabels(
  names: readonly string[],
  specParams: unknown,
): Array<{ readonly name: string; readonly label: string }> {
  const map = isObj(specParams) ? specParams : undefined;
  return names.map((name) => {
    const decl = map?.[name];
    const label = isObj(decl) ? str(decl["label"]) : undefined;
    return { name, label: label ?? name };
  });
}
